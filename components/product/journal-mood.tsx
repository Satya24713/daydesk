"use client";
import { useMemo, useState, type ReactNode } from "react";

export const JOURNAL_MOODS = [
  "Workout",
  "Study",
  "Idea",
  "Reflection",
  "Win",
] as const;

export type JournalMood = string;

const MOOD_TAG_RE = /^\[([^\]\n]{1,28})\]\s*\n?/;

export function normalizeJournalTag(raw: string): string {
  return raw.replace(/[[\]\r\n]+/g, "").trim().slice(0, 28);
}

export function parseJournalMood(raw: string): {
  mood: JournalMood | null;
  content: string;
} {
  const match = raw.match(MOOD_TAG_RE);
  if (!match) return { mood: null, content: raw };
  const rawTag = normalizeJournalTag(match[1]);
  if (!rawTag) return { mood: null, content: raw };
  const canonical =
    JOURNAL_MOODS.find((m) => m.toLowerCase() === rawTag.toLowerCase()) ||
    rawTag;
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
  const cleanMood = mood ? normalizeJournalTag(mood) : "";
  if (!cleanMood) return trimmed;
  if (MOOD_TAG_RE.test(trimmed)) {
    return trimmed.replace(MOOD_TAG_RE, `[${cleanMood}]\n`);
  }
  return `[${cleanMood}]\n${trimmed}`;
}

export function collectJournalTags(
  entries: Array<{ body: string }>,
  extra?: string | null,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (tag: string | null | undefined) => {
    const clean = tag ? normalizeJournalTag(tag) : "";
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };
  for (const preset of JOURNAL_MOODS) add(preset);
  for (const entry of entries) {
    const { mood } = parseJournalMood(entry.body || "");
    if (mood) add(mood);
  }
  add(extra);
  return out;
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

export function JournalMarkdown({ text }: { text: string }) {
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
