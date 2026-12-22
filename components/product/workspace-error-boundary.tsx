"use client";

import { Component, Fragment, type CSSProperties, type ReactNode } from "react";

type Props = { children: ReactNode };
type State = { failed: boolean; attempt: number };

const buttonStyle: CSSProperties = {
  minHeight: 44,
  padding: "12px 18px",
  border: "1px solid #dce0e7",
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
          background: "#f7f8fa",
          color: "#252832",
          fontFamily: "Inter, Arial, sans-serif",
        }}
      >
        <section
          role="alert"
          aria-labelledby="workspace-recovery-title"
          style={{
            width: "100%",
            maxWidth: 420,
            border: "1px solid #e6e8ed",
            borderRadius: 20,
            background: "#fff",
            padding: 28,
            boxShadow: "0 8px 32px #2528320a",
          }}
        >
          <h1 id="workspace-recovery-title" style={{ fontSize: 24, lineHeight: 1.25, fontWeight: 700, margin: "0 0 12px" }}>
            Let’s get you back in
          </h1>
          <p style={{ fontSize: 15, lineHeight: 1.6, color: "#68717e", margin: "0 0 24px" }}>
            Something couldn’t be displayed. Try again, or open the app without loading your chat history.
            Your saved chats, tasks, trackers, and memories will stay intact.
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <button type="button" onClick={this.retry} style={{ ...buttonStyle, color: "#fff", background: "#2563eb", borderColor: "#2563eb" }}>
              Try again
            </button>
            <button type="button" onClick={this.openWithoutChatHistory} style={{ ...buttonStyle, color: "#252832", background: "#fff" }}>
              Open without chat history
            </button>
          </div>
        </section>
      </main>
    );
  }
}
