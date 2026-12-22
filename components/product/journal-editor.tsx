"use client";
import { useMemo, useState, type ReactNode } from "react";
import { Modal } from "./primitives";
import { api } from "@/lib/client";
import type { Journal } from "@/lib/types";

export const JOURNAL_MOODS = [
  "Workout",
  "Study",
  "Idea",
  "Reflection",
  "Win",
] as const;

export type JournalMood = (typeof JOURNAL_MOODS)[number];

const MOOD_TAG_RE = /^\[(Workout|Study|Idea|Reflection|Win)\]\s*\n?/i;

export function parseJournalMood(raw: string): {
  mood: JournalMood | null;
  content: string;
} {
  const match = raw.match(MOOD_TAG_RE);
  if (!match) return { mood: null, content: raw };
  const canonical =
    JOURNAL_MOODS.find((m) => m.toLowerCase() === match[1].toLowerCase()) ||
    null;
  return {
    mood: canonical,
    content: raw.slice(match[0].length),
  };
}

export function attachJournalMood(
  body: string,
  mood: JournalMood | null,
): string {
  const trimmed = body.trim();
  if (!mood) return trimmed;
  if (MOOD_TAG_RE.test(trimmed)) {
    return trimmed.replace(MOOD_TAG_RE, `[${mood}]\n`);
  }
  return `[${mood}]\n${trimmed}`;
}

function renderInline(text: string): ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#111827]">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-[#f1f5f9] px-1 py-0.5 text-[12.5px] font-mono text-[#334155]"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    return token;
  });
}

function JournalMarkdown({ text }: { text: string }) {
  const blocks = useMemo(() => {
    const lines = text.split("\n");
    const out: Array<
      | { type: "heading"; level: number; text: string }
      | { type: "ul"; items: string[] }
      | { type: "ol"; items: string[] }
      | { type: "p"; lines: string[] }
    > = [];

    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }
      const heading = line.match(/^(#{1,3})\s+(.+)$/);
      if (heading) {
        out.push({
          type: "heading",
          level: heading[1].length,
          text: heading[2].trim(),
        });
        i++;
        continue;
      }
      if (/^\s*[-*•]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*•]\s+/, ""));
          i++;
        }
        out.push({ type: "ul", items });
        continue;
      }
      if (/^\s*\d+[.)]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ""));
          i++;
        }
        out.push({ type: "ol", items });
        continue;
      }
      const para: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,3})\s+/.test(lines[i]) &&
        !/^\s*([-*•]|\d+[.)])\s+/.test(lines[i])
      ) {
        para.push(lines[i]);
        i++;
      }
      out.push({ type: "p", lines: para });
    }
    return out;
  }, [text]);

  return (
    <div className="space-y-2 text-[14px] leading-[1.6] text-[#1f2937]">
      {blocks.map((block, idx) => {
        if (block.type === "heading") {
          const cls =
            block.level === 1
              ? "text-[16px] font-semibold tracking-tight text-[#111827] pt-0.5"
              : "text-[14.5px] font-semibold text-[#111827] pt-0.5";
          return (
            <h4 key={idx} className={cls}>
              {renderInline(block.text)}
            </h4>
          );
        }
        if (block.type === "ul") {
          return (
            <ul key={idx} className="list-disc pl-5 space-y-1">
              {block.items.map((item, j) => (
                <li key={j}>{renderInline(item)}</li>
              ))}
            </ul>
          );
        }
        if (block.type === "ol") {
          return (
            <ol key={idx} className="list-decimal pl-5 space-y-1">
              {block.items.map((item, j) => (
                <li key={j}>{renderInline(item)}</li>
              ))}
            </ol>
          );
        }
        return (
          <p key={idx} className="m-0">
            {block.lines.map((line, j) => (
              <span key={j}>
                {j > 0 && <br />}
                {renderInline(line)}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}

const COLLAPSE_LINE_LIMIT = 6;

export function JournalEntryBody({ body }: { body: string }) {
  const [expanded, setExpanded] = useState(false);
  const { mood, content } = useMemo(() => parseJournalMood(body), [body]);
  const lines = useMemo(() => content.split("\n"), [content]);
  const isLong = lines.length > COLLAPSE_LINE_LIMIT;
  const visibleText =
    isLong && !expanded
      ? lines.slice(0, COLLAPSE_LINE_LIMIT).join("\n")
      : content;

  return (
    <div className="space-y-2">
      {mood && (
        <span className="inline-flex items-center rounded-full bg-[#f1f5f9] border border-[#e2e8f0] px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-[#475569]">
          {mood}
        </span>
      )}
      <div className={isLong && !expanded ? "relative" : undefined}>
        <JournalMarkdown text={visibleText} />
        {isLong && !expanded && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-white to-transparent"
          />
        )}
      </div>
      {isLong && (
        <button
          type="button"
          className="text-[12px] font-medium text-[#2563eb] hover:text-[#1d4ed8] cursor-pointer"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "Show less" : `Show more (${lines.length - COLLAPSE_LINE_LIMIT} more lines)`}
        </button>
      )}
    </div>
  );
}

export function JournalEditor({
  entry,
  onClose,
  onSaved,
}: {
  entry: Journal;
  onClose: () => void;
  onSaved: (m: string) => Promise<void>;
}) {
  const [body, setBody] = useState(entry.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  async function save(remove = false) {
    const trimmed = body.trim();
    if (!remove && !trimmed) {
      setError("Write a thought before saving.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api(
        `journal/${entry.id}`,
        remove ? "DELETE" : "PATCH",
        remove ? undefined : { body: trimmed },
      );
      await onSaved(remove ? "Thought deleted" : "Thought updated");
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onOpenChange={(v) => {
        if (!v && !busy) onClose();
      }}
      title="Your thought"
      description="Keep the words that matter to you."
    >
      <form
        className="editor-form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label>
          Journal entry
          <textarea
            className="resize-none"
            rows={8}
            maxLength={12000}
            required
            autoFocus
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              if (error) setError("");
            }}
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button
            className={`button ${confirm ? "danger" : "quiet"}`}
            type="button"
            disabled={busy}
            onClick={() => (confirm ? save(true) : setConfirm(true))}
          >
            {confirm ? "Confirm delete" : "Delete"}
          </button>
          <button
            className="button secondary"
            type="button"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
