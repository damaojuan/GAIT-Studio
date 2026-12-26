import { useEffect } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Check,
  Cpu,
  Layers3,
  LoaderCircle,
  Play,
  ShieldCheck,
} from "lucide-react";
import { api, cache, useText } from "./core";
import { Button } from "./ui";
import type {
  ControllerStatus,
  Decision,
  Locales,
  Options,
  Row,
} from "./agentData";
import "./controller.css";

export function useController(
  options: Options | undefined,
  running: boolean,
  open: boolean,
) {
  const status = useQuery({
    queryKey: ["agent/controller"],
    queryFn: () => api<ControllerStatus>("agent/controller"),
    enabled: !!options?.controller_status,
    refetchInterval: (query) =>
      running || open || query.state.data?.status === "loading" ? 1400 : 15000,
    retry: false,
    staleTime: 0,
  });
  useEffect(() => {
    if (!running || open)
      void cache.invalidateQueries({ queryKey: ["agent/controller"] });
  }, [running, open]);
  const check = useMutation({
    mutationFn: () =>
      api<ControllerStatus & { decision: Decision }>(
        "agent/controller/check",
        {},
      ),
    onSuccess: ({ status, issue }) =>
      cache.setQueryData(["agent/controller"], { status, issue }),
    onSettled: () =>
      cache.invalidateQueries({ queryKey: ["agent/controller"] }),
  });
  const info: ControllerStatus = check.isPending
    ? { status: "loading" }
    : status.isError
      ? { status: "fallback", issue: "connection" }
      : status.data || options?.controller_status || { status: "unconfigured" };
  return { info, check };
}

function state(info: ControllerStatus, t: Locales) {
  return {
    loading: t("推理中", "Running"),
    configured: t("待验证", "Not checked"),
    unconfigured: t("规则模式", "Rules"),
    ready: t("就绪", "Ready"),
    fallback:
      info.issue === "connection"
        ? t("无法连接", "Offline")
        : t("规则回退", "Fallback"),
    idle: t("已休眠", "Idle"),
  }[info.status];
}

function issue(code: string | undefined | null, t: Locales) {
  const reasons: Record<string, string> = {
    missing: t(
      "找不到模型、适配器或解释器，请检查本机路径。",
      "Check the local paths for the weights, adapter and interpreter.",
    ),
    incompatible: t(
      "模型或适配器与 GAIT 7B 的四动作配置不匹配。",
      "The model or adapter does not match the GAIT 7B action contract.",
    ),
    config: t(
      "请检查本机控制器配置，保存后重启 Studio。",
      "Check your local controller configuration and restart Studio.",
    ),
    timeout: t(
      "推理超时。检查本地推理环境后重试。",
      "Inference timed out. Check the local runtime and retry.",
    ),
    dependencies: t(
      "推理环境缺少必要的依赖。",
      "A package is missing from the inference environment.",
    ),
    memory: t(
      "可用显存不足。请释放显存后重试。",
      "Insufficient GPU memory. Free memory and retry.",
    ),
    invalid_output: t(
      "模型返回的分数未通过校验。",
      "Model scores did not pass validation.",
    ),
    connection: t(
      "无法读取控制器状态。请确认 Studio 正在运行。",
      "Cannot reach the controller status endpoint. Check Studio.",
    ),
  };
  return (
    reasons[code || ""] ||
    t(
      "推理进程不可用。请检查 Python 环境、模型和显卡。",
      "Check the inference environment, weights and GPU.",
    )
  );
}

export function decisionSource(d: Decision, t: Locales) {
  return d.source === "controller"
    ? "GAIT 7B"
    : d.source === "fallback"
      ? t("规则回退", "Fallback")
      : t("规则", "Rules");
}

export function ControllerBadge({
  info,
  open,
}: {
  info: ControllerStatus;
  open: () => void;
}) {
  const t = useText();
  const name = info.status === "unconfigured" ? "GAIT" : "GAIT 7B";
  return (
    <button
      onClick={open}
      className={"gBadge " + info.status}
      aria-label={
        t("执行粒度控制器", "Execution controller") +
        " · " +
        name +
        " · " +
        state(info, t)
      }
      title={t("查看执行粒度控制器", "Inspect execution controller")}
    >
      <i aria-hidden />
      {name}
      <span>{state(info, t)}</span>
    </button>
  );
}

export function DecisionView({
  data: d,
  diagnostic = false,
}: {
  data: Decision;
  diagnostic?: boolean;
}) {
  const t = useText();
  return (
    <section className="policyView">
      <div className="between">
        <strong>
          {diagnostic ? t("自检样本", "Test input") : t(d.category)}
        </strong>
        <span>{decisionSource(d, t)}</span>
      </div>
      <div className="policyResult">{t(d.action)}</div>
      {d.source === "fallback" && <p className="gWarn">{issue(d.issue, t)}</p>}
      {Object.entries(d.scores)
        .sort(([, a], [, b]) => b - a)
        .map(([k, v]) => {
          const blocked = !d.allowed.includes(k),
            chosen = k === d.action;
          return (
            <div
              key={k}
              className={
                "policyScore" +
                (blocked ? " blocked" : "") +
                (chosen ? " chosen" : "")
              }
            >
              <div className="between">
                <span>
                  {chosen && <Check size={13} />} {t(k)}{" "}
                  {blocked && t("· 已屏蔽", "· Masked")}
                </span>
                <span>{(v * 100).toFixed(1)}%</span>
              </div>
              <div>
                <i
                  style={{
                    width: v * 100 + "%",
                    background: chosen ? "var(--accent)" : "var(--pending)",
                  }}
                />
              </div>
            </div>
          );
        })}
      {d.raw_action && d.raw_action !== d.action && (
        <p>
          {t(
            "最高分动作不适用于当前步骤，已在允许的动作中重新选择。",
            "The top score was masked. The best allowed action was selected.",
          )}
        </p>
      )}
      {d.expanded != null && (
        <p>
          {d.unit === "page"
            ? t("自动续读，页索引", "Auto-read page index")
            : t("自动续读，起始行", "Auto-read from line")}{" "}
          {d.expanded}
        </p>
      )}
      {d.refined && (
        <p>
          {t(
            "列名只有大小写不同，已按唯一匹配的原始列名重新查询。",
            "Retried the read with the unique matching column name from the file.",
          )}
        </p>
      )}
      {d.verified_page && (
        <p>
          {t(
            "已再次读取首个非空来源的首页，内容一致。",
            "Rechecked the first non-empty source page. Its contents matched.",
          )}
        </p>
      )}
      {d.verified && (
        <p>{t("已复核本地文件版本。", "Local file versions rechecked.")}</p>
      )}
      {!diagnostic && d.category === "pre_commit" && (
        <p>{t("执行仍需你批准。", "Approval is still required.")}</p>
      )}
      {d.latency_ms != null && (
        <small>
          {t("模型推理", "Inference")} · {Math.round(d.latency_ms)} ms ·{" "}
          {d.prompt_tokens} tokens
        </small>
      )}
    </section>
  );
}

export function ControllerPanel({
  controller: { info, check },
  locked,
  rows,
}: {
  controller: ReturnType<typeof useController>;
  locked: boolean;
  rows: Row[];
}) {
  const t = useText(),
    decisions = rows
      .flatMap((r) => [r.prior_decision, r.decision])
      .filter((d): d is Decision => !!d);
  const calls = decisions.filter((d) => d.source === "controller").length;
  const off = info.status === "unconfigured";
  return (
    <div className="gPanel">
      <header>
        <div className="gMark">
          <Cpu size={21} />
        </div>
        <div>
          <strong>GAIT 7B</strong>
          <small>
            {t("本机推理 · 四动作选择", "Local inference · Four actions")}
          </small>
        </div>
        <span className={"gState " + info.status} role="status">
          {state(info, t)}
        </span>
      </header>
      <p>
        {t(
          "主模型规划任务。遇到分页、错误、审批或预算压力时，控制器根据已完成的步骤决定继续、核验、细化或收尾。",
          "The planner proposes tasks. On pagination, errors, approvals or budget pressure, the controller decides whether to continue, verify, refine or finish.",
        )}
      </p>
      <div className="gCount">
        <Layers3 size={16} />
        {t("本次会话", "This chat")}
        <strong>7B × {calls}</strong>
        <span>
          {t("规则", "Rules")} × {decisions.length - calls}
        </span>
      </div>
      {off ? (
        <p>
          {t(
            "尚未配置 7B，当前使用规则。请按 README 设置",
            "Rules are active. Follow the README to configure",
          )}{" "}
          <code>outputs/agent-runtime.local.json</code>{" "}
          {t("并重启 Studio。", "and restart Studio.")}
        </p>
      ) : (
        <>
          {info.status === "fallback" && (
            <p className="gWarn">{issue(info.issue, t)}</p>
          )}
          {info.status === "idle" && (
            <p>
              {t(
                "模型已释放显存，下次决策时会重新加载。",
                "Weights will reload on the next decision.",
              )}
            </p>
          )}
          <div className="gCheck">
            <Button
              variant="primary"
              disabled={locked || info.status === "loading"}
              onClick={() => check.mutate()}
            >
              {check.isPending ? (
                <LoaderCircle className="animate-spin" size={15} />
              ) : (
                <Play size={15} />
              )}
              {check.isPending
                ? t("正在自检", "Checking")
                : t("运行自检", "Run self-test")}
            </Button>
            <small>
              {t(
                "用固定输入跑一次本机推理。首次加载可能需要一些时间，不读取你的文件。",
                "Runs one fixed input locally. Cold starts take longer. No workspace files are read.",
              )}
            </small>
          </div>
          {check.isError && (
            <p className="gWarn" role="alert">
              {check.error.message === "409"
                ? t(
                    "当前有任务运行中，请稍后再试。",
                    "Another task is active. Retry later.",
                  )
                : t(
                    "自检未完成。请检查服务后重试。",
                    "Check failed. Verify the service and retry.",
                  )}
            </p>
          )}
          {check.data?.decision.source === "controller" && (
            <DecisionView diagnostic data={check.data.decision} />
          )}
        </>
      )}
      <footer>
        <ShieldCheck size={16} />
        {t(
          "每次写入都需确认。直接使用「本地工具」时不调用模型。",
          "Writes always require approval. Direct local tools run without models.",
        )}
      </footer>
    </div>
  );
}
