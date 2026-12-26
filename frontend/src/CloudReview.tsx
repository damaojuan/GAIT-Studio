import {
  Cloud,
  LockKeyhole,
  FileSpreadsheet,
  FileText,
  Check,
  ShieldCheck,
  ChevronRight,
} from "lucide-react";
import { isPaid, paidModels, modelName } from "./agentData";
import { useText } from "./core";
import { Button, Modal } from "./ui";
import "./cloud.css";

export type CloudPreview = {
  model: string;
  ticket: string;
  message: string;
  files: string[];
  sheets?: Record<string, string>;
  suggestions?: string[];
  max_calls: number;
  expires_in: number;
};

export function FileModels({
  available,
  disabled,
  selected,
  choose,
}: {
  available: Record<string, boolean>;
  disabled: boolean;
  selected: string;
  choose: (model: string) => void;
}) {
  const t = useText();
  return (
    <>
      {Object.entries(paidModels).map(([name, label]) => (
        <button
          className="aCloud fileModel"
          key={name}
          disabled={disabled || !available[name]}
          onClick={() => choose(name)}
        >
          <Cloud size={16} />
          <span>{label}</span>
          <small>
            {available[name]
              ? t("按量计费", "Paid")
              : t("未配置", "Not configured")}
          </small>
          {isPaid(selected) && selected === name && <Check size={15} />}
        </button>
      ))}
      <details className="providerSetup">
        <summary>
          {t("如何连接云端模型", "How to connect a provider")}{" "}
          <ChevronRight size={14} />
        </summary>
        <p>
          {t(
            "请在服务端为所需模型设置环境变量，再重启 GAIT。请勿将密钥粘贴到对话中。",
            "Set the required server environment variable and restart GAIT. Never paste keys into chat.",
          )}
        </p>
        <div>
          DeepSeek <code>DEEPSEEK_API_KEY</code>
        </div>
        <div>
          OpenAI <code>OPENAI_API_KEY</code>
        </div>
      </details>
      <hr />
    </>
  );
}

export function CloudReview({
  review,
  confirm,
  busy,
  close,
  chooseFiles,
  attach,
  resuming,
}: {
  review: CloudPreview;
  confirm: () => void;
  busy: boolean;
  close: () => void;
  chooseFiles: () => void;
  attach: (name: string) => void;
  resuming: boolean;
}) {
  const t = useText();
  const label = modelName(review.model);
  const csv = review.files.some((f) => /\.(csv|xlsx)$/i.test(f));
  const other = review.files.some((f) => !/\.(csv|xlsx)$/i.test(f));
  return (
    <Modal
      className="shareDialog"
      title={t("确认发送范围", "Review what will be sent")}
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="shareTitle">
        <Cloud size={18} />
        <b>{label}</b>
        <span>{t("按量计费", "Paid")}</span>
      </div>
      <div className="shareRequest">
        <b>{t("本轮指令", "Current instruction")}</b>
        <p>{review.message}</p>
      </div>
      <section>
        <div className="shareLine">
          <b>
            {t("允许读取的文件", "Approved inputs")} · {review.files.length}
          </b>
          {!resuming && (
            <button onClick={chooseFiles} disabled={busy}>
              {t("选择文件", "Select files")}
            </button>
          )}
        </div>
        {review.files.length > 0 ? (
          <ol className="shareFiles">
            {review.files.map((name) => (
              <li key={name}>
                {/\.(csv|xlsx)$/i.test(name) ? (
                  <FileSpreadsheet size={15} />
                ) : (
                  <FileText size={15} />
                )}
                <span>
                  {name}
                  {/\.xlsx$/i.test(name) &&
                    " · " +
                      (review.sheets?.[name] ||
                        t("首个可见工作表", "First visible sheet"))}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="noInputs">
            {t(
              "仅发送指令，模型无法读取本地文件。如需分析，请先选择文件。",
              "Only your instruction will be shared. Select files first if you need analysis.",
            )}
          </p>
        )}
        {!resuming && !!review.suggestions?.length && (
          <div className="shareSuggested">
            <small>
              {t(
                "在本机找到你提到的文件，尚未添加",
                "Found on this device, not attached",
              )}
            </small>
            {review.suggestions.map((name) => (
              <button disabled={busy} key={name} onClick={() => attach(name)}>
                {t("＋ 添加 ", "＋ Attach ")}
                {name}
              </button>
            ))}
          </div>
        )}
      </section>
      <section className="shareRules">
        {csv && (
          <p>
            {t(
              "CSV 和 Excel 会发送相对路径、所选工作表名、列名、行数、分组值和统计结果。原始行与逐条对账差异留在本机。",
              "CSV and Excel sharing includes relative paths, selected sheet names, column names, row counts, group labels and statistics. Raw rows and individual reconciliation differences stay local.",
            )}
          </p>
        )}
        {other && (
          <p>
            {t(
              "所选文本、Word 和 PDF 的相对路径、内容片段和差异可能发送到云端，短文件可能包含全文。",
              "Relative paths, excerpts and diffs of selected text, Word and PDF files may be sent. Short files may be sent in full.",
            )}
          </p>
        )}
        <div>
          <LockKeyhole size={15} />
          <span>
            {t(
              "不会附带目录清单和以往对话。文件名、汇总值和指令中请勿包含隐私信息。",
              "No folder index or previous chats. Keep private information out of file names, summaries and instructions.",
            )}
          </span>
        </div>
        <div>
          <ShieldCheck size={15} />
          <span>
            {t(
              "写入仍需单独批准。本轮最多 ",
              "Separate approval is required for writes. Up to ",
            )}
            {review.max_calls}
            {t(" 次 API 请求。", " API requests this turn.")}
          </span>
        </div>
      </section>
      <div className="shareActions">
        <Button disabled={busy} onClick={close}>
          {t("取消", "Cancel")}
        </Button>
        <Button disabled={busy} variant="primary" onClick={confirm}>
          {t("发送给 ", "Send to ")}
          {label}
        </Button>
      </div>
    </Modal>
  );
}
