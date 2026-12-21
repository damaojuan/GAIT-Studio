import { lazy, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  BrowserRouter,
  Routes,
  Route,
  useLocation,
  Navigate,
  Link,
} from "react-router-dom";
import { ArrowLeft, Maximize, Minimize } from "lucide-react";
import "@fontsource-variable/inter/wght.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "./style.css";
import { settings, cache, useText } from "./core";
import { IconBtn, Pending, DisplayControls } from "./ui";
import Agent from "./Agent";

const Review = lazy(() => import("./Review"));

function TaskReview() {
  const { pathname } = useLocation(),
    t = useText(),
    { lang } = settings();
  const [full, fullscreen] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const change = () => fullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);
  useEffect(() => {
    document.title = t("overview") + " · GAIT";
  }, [lang]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return (
    <div className="reviewPage">
      <header className="rHeader">
        <div className="rIdentity">
          <Link
            to="/"
            className="backToChat"
            aria-label={t("返回会话", "Back to agent")}
            title={t("返回会话", "Back to agent")}
          >
            <ArrowLeft size={16} />
            <span>{t("返回会话", "Back to agent")}</span>
          </Link>
          <i />
          <img src="/logo.svg" alt="GAIT" />
          <strong>{t("overview")}</strong>
        </div>
        <div className="row tools">
          <DisplayControls />
          {document.fullscreenEnabled && (
            <IconBtn
              label={t("全屏", "Fullscreen")}
              onClick={() =>
                full
                  ? document.exitFullscreen()
                  : document.documentElement.requestFullscreen()
              }
            >
              {full ? <Minimize /> : <Maximize />}
            </IconBtn>
          )}
        </div>
      </header>
      <main>
        <Suspense fallback={<Pending />}>
          <Routes>
            <Route path="/overview/:id?" element={<Review />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}

function App() {
  const { lang, dark } = settings(),
    { pathname } = useLocation();
  useEffect(() => {
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
    document.documentElement.classList.toggle("dark", dark);
  }, [lang, dark]);
  return pathname === "/" ? <Agent /> : <TaskReview />;
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={cache}>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </QueryClientProvider>,
);
