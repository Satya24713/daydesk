"use client";

import { memo, useCallback, useMemo, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";

import {
  isSafeMarkdownUrl,
  normalizeMarkdownForRender,
} from "@/lib/markdown-utils";

const REMARK_PLUGINS = [remarkGfm];

function extractTextContent(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractTextContent).join("");
  }
  if (node && typeof node === "object" && "props" in node) {
    const props = (node as { props?: { children?: ReactNode } }).props;
    return extractTextContent(props?.children);
  }
  return "";
}

async function copyPlainText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below for restricted WebView contexts.
    }
  }
  if (typeof document !== "undefined") {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
  return false;
}

function CodeBlock({
  language,
  codeText,
  children,
}: {
  language: string;
  codeText: string;
  children: ReactNode;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(async () => {
    const ok = await copyPlainText(codeText);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }, [codeText]);

  return (
    <div className="md-code-block">
      <div className="md-code-header">
        <span className="md-code-lang">{language || "code"}</span>
        <button
          type="button"
          className={`md-code-copy ${copied ? "is-copied" : ""}`}
          onClick={handleCopy}
          aria-label={copied ? "Copied code" : "Copy code"}
          title={copied ? "Copied" : "Copy code"}
        >
          {copied ? (
            <>
              <Check size={12} strokeWidth={2.2} aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy size={12} strokeWidth={2} aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="md-code-pre">{children}</pre>
    </div>
  );
}

const MARKDOWN_COMPONENTS: Components = {
  pre({ children }) {
    let language = "";
    if (
      children &&
      typeof children === "object" &&
      "props" in children
    ) {
      const className = (children as { props?: { className?: string } }).props
        ?.className;
      const match = className?.match(/language-([a-zA-Z0-9_+-]+)/);
      if (match) language = match[1].toLowerCase();
    }
    const codeText = extractTextContent(children).replace(/\n$/, "");
    return (
      <CodeBlock language={language} codeText={codeText}>
        {children}
      </CodeBlock>
    );
  },
  code({ className, children, ...props }) {
    const isBlock = Boolean(className?.includes("language-"));
    return (
      <code
        className={isBlock ? `md-code-content ${className}` : "md-inline-code"}
        {...props}
      >
        {children}
      </code>
    );
  },
  table({ children, ...props }) {
    return (
      <div className="md-table-wrap">
        <table className="md-table" {...props}>
          {children}
        </table>
      </div>
    );
  },
  a({ href, children, ...props }) {
    if (!isSafeMarkdownUrl(href)) {
      return <span className="md-link-disabled">{children}</span>;
    }
    const isHash = href?.trim().startsWith("#");
    return (
      <a
        href={href}
        className="md-link"
        target={isHash ? undefined : "_blank"}
        rel={isHash ? undefined : "noopener noreferrer"}
        {...props}
      >
        {children}
      </a>
    );
  },
  input({ type, checked, ...props }) {
    if (type === "checkbox") {
      return (
        <input
          type="checkbox"
          checked={Boolean(checked)}
          readOnly
          tabIndex={-1}
          aria-hidden="true"
          className="md-task-checkbox"
        />
      );
    }
    return <input type={type} {...props} />;
  },
  hr() {
    return <hr className="md-hr" />;
  },
};

export const AssistantMarkdown = memo(function AssistantMarkdown({
  content,
  streaming = false,
  compact = false,
}: {
  content: string;
  streaming?: boolean;
  compact?: boolean;
}) {
  const normalized = useMemo(
    () => normalizeMarkdownForRender(content, streaming),
    [content, streaming],
  );

  if (!normalized) return null;

  return (
    <div
      className={`md-root ${compact ? "md-compact" : ""} ${
        streaming ? "is-streaming" : ""
      }`}
    >
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        components={MARKDOWN_COMPONENTS}
      >
        {normalized}
      </ReactMarkdown>
      {streaming && <span className="stream-cursor" aria-hidden="true" />}
    </div>
  );
});
