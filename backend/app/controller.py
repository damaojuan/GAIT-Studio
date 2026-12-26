"""Local NF4 controller. Score each action by its full suffix log likelihood."""

import hashlib
import json
import time
from pathlib import Path

# This is the wire contract of the four-action adapter. Keep ML imports in the worker.
CONTINUE, COMPRESS, EXPAND, PAUSE = (
    "CONTINUE_MACRO",
    "COMPRESS_AND_FINISH",
    "EXPAND_READ_VERIFY",
    "PAUSE_AND_REFINE",
)
ACTIONS = (CONTINUE, COMPRESS, EXPAND, PAUSE)
PROMPT_DIGEST = "1d6618410ecdba483e8c35f66a4ca3ed97a949a376c3d07177a4dd245516b000"
MAX_PROMPT = 1280


class IncompatibleAdapter(ValueError):
    pass


def load_recipe(adapter, base):
    manifest = json.loads(
        (adapter / "controller_config.json").read_text(encoding="utf8")
    )
    system = manifest.get("controller_system")
    if (
        manifest.get("actions") != [CONTINUE, PAUSE, EXPAND, COMPRESS]
        or manifest.get("max_prompt_length") != MAX_PROMPT
        or not isinstance(system, str)
        or hashlib.sha256(system.encode()).hexdigest() != PROMPT_DIGEST
    ):
        raise IncompatibleAdapter
    info = json.loads((base / "config.json").read_text(encoding="utf8"))
    if any(
        info.get(key) != value
        for key, value in {
            "model_type": "qwen2",
            "hidden_size": 3584,
            "vocab_size": 152064,
            "num_hidden_layers": 28,
        }.items()
    ):
        raise IncompatibleAdapter
    if (
        not (adapter / "adapter_model.safetensors").is_file()
        or not (adapter / "adapter_config.json").is_file()
    ):
        raise FileNotFoundError
    return system


class Controller:
    def __init__(self, adapter, model_path):
        adapter = Path(adapter).resolve(strict=True)
        model_path = Path(model_path).resolve(strict=True)
        self.system = load_recipe(adapter, model_path)
        import torch
        from peft import PeftModel
        from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

        tokenizer = AutoTokenizer.from_pretrained(model_path, local_files_only=True)
        quant = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_use_double_quant=True,
            bnb_4bit_compute_dtype=torch.bfloat16,
        )
        base = AutoModelForCausalLM.from_pretrained(
            model_path,
            local_files_only=True,
            use_safetensors=True,
            device_map={"": 0},
            dtype=torch.bfloat16,
            attn_implementation="sdpa",
            low_cpu_mem_usage=True,
            quantization_config=quant,
        )
        if not base.is_loaded_in_4bit:
            raise RuntimeError("4-bit backend unavailable")

        self.model = PeftModel.from_pretrained(
            base, str(adapter), local_files_only=True, is_trainable=False
        ).eval()
        self.tokenizer = tokenizer

    def request(self, packet):
        import torch

        model, tokenizer = self.model, self.tokenizer
        suffixes = {
            action: tokenizer.encode(action, add_special_tokens=False)
            for action in ACTIONS
        }
        action_prefix = tokenizer.encode('{"action":"', add_special_tokens=False)
        start = time.perf_counter()

        messages = [
            {"role": "system", "content": self.system},
            {
                "role": "user",
                "content": json.dumps(
                    packet, ensure_ascii=False, separators=(",", ":")
                ),
            },
        ]
        ids = tokenizer.apply_chat_template(
            messages, tokenize=True, add_generation_prompt=True
        )
        if len(ids) > MAX_PROMPT:
            raise ValueError("Controller input exceeds context")
        prefix = ids + action_prefix
        scores = []
        with torch.inference_mode():
            for suffix in suffixes.values():
                inp = torch.tensor([prefix + suffix], device="cuda")
                logits = (
                    model(
                        input_ids=inp, use_cache=False, logits_to_keep=len(suffix) + 1
                    )
                    .logits[0, :-1]
                    .float()
                )
                target = torch.tensor(suffix, device="cuda")
                scores.append(logits.log_softmax(-1).gather(-1, target[:, None]).sum())
            log_probs = torch.stack(scores)
            probabilities = log_probs.softmax(0)
            if not (
                torch.isfinite(log_probs).all() and torch.isfinite(probabilities).all()
            ):
                raise ValueError("Invalid scores")
            result = {
                "prompt_tokens": len(ids),
                "probabilities": dict(zip(ACTIONS, probabilities.tolist())),
                "latency_ms": (time.perf_counter() - start) * 1000,
            }

        return result
