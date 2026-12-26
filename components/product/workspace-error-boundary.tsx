"use client";

import { Component, Fragment, type CSSProperties, type ErrorInfo, type ReactNode } from "react";

type Props = { children: ReactNode };
type State = { failed: boolean; attempt: number };

const buttonStyle: CSSProperties = {
  minHeight: 44,
  padding: "12px 18px",
  border: "1px solid var(--border-strong, #d6cfc3)",
  borderRadius: 12,
  font: "inherit",
  fontWeight: 600,
  cursor: "pointer",
};

/** Keeps a malformed saved message from leaving the entire app blank. */
export default class WorkspaceErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, attempt: 0 };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[Daydesk:WorkspaceErrorBoundary]", error, info.componentStack);
  }

  private retry = () => {
    this.setState(({ attempt }) => ({ failed: false, attempt: attempt + 1 }));
  };

  private openWithoutChatHistory = () => {
    const url = new URL(window.location.href);
    url.searchParams.set("recovery", "1");
    window.location.replace(url.href);
  };

  render() {
    if (!this.state.failed) {
      return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
    }

    return (
      <main
        style={{
          minHeight: "100dvh",
          display: "grid",
          placeItems: "center",
          padding: "max(24px, env(safe-area-inset-top)) 24px max(24px, env(safe-area-inset-bottom))",
          background: "var(--bg-canvas, #f7f5f0)",
          color: "var(--text-primary, #18181b)",
          fontFamily: "var(--font-sans, Inter, Arial, sans-serif)",
        }}
      >
        <section
          role="alert"
          aria-labelledby="workspace-recovery-title"
          style={{
            width: "100%",
            maxWidth: 420,
            border: "1px solid var(--border-subtle, #e5e0d8)",
            borderRadius: 20,
            background: "var(--bg-surface, #fff)",
            padding: 28,
            boxShadow: "var(--shadow-md, 0 8px 32px rgba(24, 24, 27, 0.06))",
          }}
        >
          <h1 id="workspace-recovery-title" style={{ fontSize: 24, lineHeight: 1.25, fontWeight: 700, margin: "0 0 12px" }}>
            Let’s get you back in
          </h1>
          <p style={{ fontSize: 15, lineHeight: 1.6, color: "var(--text-muted, #615c56)", margin: "0 0 24px" }}>
            Something couldn’t be displayed. Try again, or open the app without loading your chat history.
            Your saved chats, tasks, trackers, and memories will stay intact.
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <button type="button" onClick={this.retry} style={{ ...buttonStyle, color: "var(--primary-foreground, #faf9f6)", background: "var(--primary, #18181b)", borderColor: "var(--primary, #18181b)" }}>
              Try again
            </button>
            <button type="button" onClick={this.openWithoutChatHistory} style={{ ...buttonStyle, color: "var(--text-primary, #18181b)", background: "var(--bg-surface, #fff)" }}>
              Open without chat history
            </button>
          </div>
        </section>
      </main>
    );
  }
}

type PanelProps = {
  panelName: string;
  children: ReactNode;
};

/** Isolates a single tab/panel crash without unmounting the rest of Daydesk. */
export class PanelErrorBoundary extends Component<PanelProps, State> {
  state: State = { failed: false, attempt: 0 };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[Daydesk:Panel:${this.props.panelName}]`, error, info.componentStack);
  }

  private retry = () => {
    this.setState(({ attempt }) => ({ failed: false, attempt: attempt + 1 }));
  };

  render() {
    if (!this.state.failed) {
      return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
    }
    return (
      <section
        role="alert"
        style={{
          margin: "24px auto",
          maxWidth: 420,
          border: "1px solid var(--border-subtle, #e5e0d8)",
          borderRadius: 16,
          background: "var(--bg-surface, #fff)",
          padding: 20,
        }}
      >
        <h2 style={{ fontSize: 17, fontWeight: 600, margin: "0 0 8px" }}>
          Couldn’t display {this.props.panelName}
        </h2>
        <p style={{ fontSize: 14, lineHeight: 1.5, color: "var(--text-muted, #615c56)", margin: "0 0 16px" }}>
          Your saved data is safe. Retry loading this panel without leaving the app.
        </p>
        <button
          type="button"
          onClick={this.retry}
          style={{ ...buttonStyle, color: "var(--primary-foreground, #faf9f6)", background: "var(--primary, #18181b)", borderColor: "var(--primary, #18181b)" }}
        >
          Reload {this.props.panelName}
        </button>
      </section>
    );
  }
}
