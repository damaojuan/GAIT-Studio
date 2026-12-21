import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Check,
  Folder,
  Globe2,
  Music2,
  Wallet,
  NotebookText,
  Files,
  MessageSquareText,
  Search,
  X,
} from "lucide-react";
import { api, settings, useText } from "./core";
import type { Options } from "./agentData";

type Catalog = Record<string, { zh?: string; en?: string }>;
export default function SpacePicker({
  space,
  options,
  choose,
  folderBtn,
  onlyWorld,
}: {
  space: string;
  options?: Options;
  choose: (value: string) => void;
  folderBtn: ReactNode;
  onlyWorld: boolean;
}) {
  const t = useText(),
    { lang } = settings();
  const [query, search] = useState(""),
    [group, chooseGroup] = useState("all");
  const worlds = options?.worlds || [];
  const catalog = useQuery({
    queryKey: ["agent/worlds"],
    queryFn: () => api<Catalog>("agent/worlds"),
    enabled: worlds.length > 0,
    staleTime: 300000,
    retry: false,
  });
  const matches = (s: string) =>
    query
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .every((v) => s.toLowerCase().includes(v));
  const folders = Object.entries(options?.folders || {}).filter(([, label]) =>
    matches(label),
  );
  const rows = worlds.map((id, index) => {
    const { zh, en } = catalog.data?.[id] || {};
    const text = (lang === "zh" ? zh : en) || en || zh;
    const hint = [zh, en].join(" ");
    const kind = /spotify/i.test(hint)
      ? "Spotify"
      : /venmo/i.test(hint)
        ? "Venmo"
        : /simple note/i.test(hint)
          ? "Simple Note"
          : /短信|\b(?:text messages?|sms)\b/i.test(hint)
            ? "messages"
            : /文件|(?:file system|files? in|~\/downloads)/i.test(hint)
              ? "files"
              : "other";
    return {
      id,
      index,
      text,
      kind,
      haystack: [id, index + 1, hint, "AppWorld"].join(" "),
    };
  });
  const groupName = (key: string) =>
    key === "all"
      ? t("全部", "All")
      : key === "other"
        ? t("其他", "Other")
        : key === "files"
          ? t("文件", "Files")
          : key === "messages"
            ? t("短信", "Messages")
            : key;
  const groups = [
    "Spotify",
    "Venmo",
    "Simple Note",
    "messages",
    "files",
    "other",
  ].filter((key) => rows.some((row) => row.kind === key));
  const filtered = rows.filter(
    (r) =>
      (group === "all" || r.kind === group) &&
      matches(r.haystack + " " + groupName(r.kind)),
  );
  const showFolders =
    !onlyWorld && group === "all" && (!query || !!folders.length);
  return (
    <div className="spaceBrowser">
      <div className="rSearch">
        <Search size={16} />
        <input
          autoFocus
          value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing || !query.trim())
              return;
            const ids = [
              ...(showFolders ? folders.map(([key]) => key) : []),
              ...filtered.map((r) => "world:" + r.id),
            ];
            if (ids.length === 1) {
              e.preventDefault();
              choose(ids[0]);
            }
          }}
          placeholder={t(
            "搜索任务、应用或环境编号…",
            "Search tasks, apps or environment IDs…",
          )}
          aria-label={t("搜索工作区和任务", "Search workspaces and tasks")}
        />
        {query && (
          <button onClick={() => search("")} aria-label={t("清空", "Clear")}>
            <X size={15} />
          </button>
        )}
      </div>
      {groups.length > 1 && (
        <div className="catalogTabs">
          {["all", ...groups].map((name) => (
            <button
              key={name}
              aria-pressed={group === name}
              onClick={() => chooseGroup(name)}
            >
              {groupName(name)}
            </button>
          ))}
        </div>
      )}
      <div className="aChoices" key={group + query}>
        {showFolders && (
          <>
            <h3>{t("本地目录", "Local folders")}</h3>
            {folders.map(([id, label]) => (
              <button key={id} onClick={() => choose(id)}>
                <Folder />
                {label}
                {id === space && <Check />}
              </button>
            ))}
            {!query && folderBtn}
          </>
        )}
        <h3>
          AppWorld{" "}
          <span>
            {filtered.length} / {worlds.length}
          </span>
        </h3>
        {filtered.map(({ id, index, kind, text }) => {
          const Icon =
            kind === "Spotify"
              ? Music2
              : kind === "Venmo"
                ? Wallet
                : kind === "Simple Note"
                  ? NotebookText
                  : kind === "files"
                    ? Files
                    : kind === "messages"
                      ? MessageSquareText
                      : Globe2;
          const active = space === "world:" + id;
          return (
            <button
              data-testid={"world-" + index}
              key={id}
              onClick={() => choose("world:" + id)}
              className={"catalogItem" + (active ? " active" : "")}
              aria-current={active}
            >
              <i data-app={kind}>
                <Icon />
              </i>
              <span>
                <small>
                  {kind === "other" ? "AppWorld" : groupName(kind)} · {id}
                </small>
                {text || t(`环境 ${index + 1}`, `Environment ${index + 1}`)}
              </span>
              {active && <Check />}
            </button>
          );
        })}
        {!worlds.length ? (
          <button onClick={() => choose("world:")}>
            <Globe2 /> AppWorld · {t("未连接", "Offline")}
          </button>
        ) : (
          !filtered.length && (
            <p>
              {catalog.isFetching
                ? t("正在读取任务…", "Loading tasks…")
                : t("没有找到匹配的任务。", "No tasks match your search.")}
            </p>
          )
        )}
        {catalog.isError && (
          <p>
            {t(
              "无法加载任务描述，仍可按编号选择。",
              "Descriptions unavailable. Select by ID.",
            )}
          </p>
        )}
      </div>
    </div>
  );
}
