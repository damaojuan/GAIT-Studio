import { useEffect, useRef, type ReactNode, type ComponentProps } from "react";
import { X, LoaderCircle, WifiOff, Languages, Sun, Moon } from "lucide-react";
import { Slot } from "@radix-ui/react-slot";
import { cva } from "class-variance-authority";
import { twMerge } from "tailwind-merge";
import { useText, settings } from "./core";
const styles = cva(
  "btn inline-flex items-center justify-center gap-2 rounded-lg transition-colors disabled:opacity-40",
  {
    variants: {
      variant: { primary: "primary", outline: "outlineBtn", ghost: "ghost" },
    },
    defaultVariants: { variant: "outline" },
  },
);
export function Button({
  children,
  asChild,
  variant,
  className,
  ...props
}: ComponentProps<"button"> & {
  asChild?: boolean;
  variant?: "primary" | "outline" | "ghost";
}) {
  const C = asChild ? Slot : "button";
  return (
    <C className={twMerge(styles({ variant }), className)} {...props}>
      {children}
    </C>
  );
}
export function IconBtn({
  label,
  children,
  ...props
}: ComponentProps<"button"> & { label: string }) {
  return (
    <Button
      variant="ghost"
      className="icon"
      title={label}
      aria-label={label}
      {...props}
    >
      {children}
    </Button>
  );
}
export function DisplayControls({ onLanguage }: { onLanguage?: () => void }) {
  const t = useText(),
    { lang, dark, set } = settings();
  return (
    <>
      <button
        aria-label="中文 / English"
        className="language row"
        onClick={() => {
          set({ lang: lang === "zh" ? "en" : "zh" });
          onLanguage?.();
        }}
      >
        <Languages size={17} />
        {lang === "zh" ? "中文" : "EN"}
      </button>
      <IconBtn
        label={t("切换主题", "Toggle theme")}
        onClick={() => set({ dark: !dark })}
      >
        {dark ? <Sun /> : <Moon />}
      </IconBtn>
    </>
  );
}
export function Pending({ error = false }: { error?: boolean }) {
  const t = useText();
  return (
    <div className="center empty">
      {error ? (
        <>
          <WifiOff />
          {t(
            "无法读取数据，请检查本地服务和任务编号。",
            "Unable to load data. Check the local service and task ID.",
          )}
          <Button onClick={() => location.reload()}>
            {t("重试", "Retry")}
          </Button>
        </>
      ) : (
        <>
          <LoaderCircle className="animate-spin" />
          {t("正在读取数据", "Loading data")}
        </>
      )}
    </div>
  );
}
export function Modal({
  title,
  children,
  close,
  className,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    t = useText();
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={className}
      onCancel={close}
      aria-label={title}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="p-6 space-y-4">
        <div className="between">
          <h2>{title}</h2>
          <IconBtn label={t("关闭", "Close")} onClick={close}>
            <X />
          </IconBtn>
        </div>
        {children}
      </div>
    </dialog>
  );
}
