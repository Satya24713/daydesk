import React from "react";
import ReactDOM from "react-dom/client";
import Workspace from "@/components/workspace";
import WorkspaceErrorBoundary from "@/components/product/workspace-error-boundary";
import "@/app/tokens.css";
import "@/app/globals.css";
import "@/app/task-workspace.css";
import "@/app/motion.css";
import "@/app/chat.css";
import "@/app/splash.css";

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
