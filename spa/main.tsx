import React from "react";
import ReactDOM from "react-dom/client";
import Workspace from "@/components/workspace";
import WorkspaceErrorBoundary from "@/components/product/workspace-error-boundary";
import { applyTheme, readThemePreference } from "@/lib/theme";
import "@/app/tokens.css";
import "@/app/globals.css";
import "@/app/task-workspace.css";
import "@/app/motion.css";
import "@/app/chat.css";
import "@/app/splash.css";
import "@/app/theme.css";

// Apply saved Light / Dark / System theme synchronously before first React paint
applyTheme(readThemePreference());
if (typeof window !== "undefined" && window.matchMedia) {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  mq.addEventListener("change", () => {
    if (readThemePreference() === "system") {
      applyTheme("system");
    }
  });
}

const rootElement = document.getElementById("root");
if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <WorkspaceErrorBoundary>
        <Workspace />
      </WorkspaceErrorBoundary>
    </React.StrictMode>
  );
}
