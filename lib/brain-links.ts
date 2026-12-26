import type { Memory } from "./types.ts";

export type BrainHealthReport = {
  totalPages: number;
  noteCount: number;
  solutionCount: number;
  pinnedCount: number;
  linkCount: number;
  healthScore: number;
  brokenLinks: Array<{ sourceId: string; sourceTitle: string; target: string }>;
  duplicates: Array<{
    firstId: string;
    firstTitle: string;
    secondId: string;
    secondTitle: string;
    similarity: number;
  }>;
  missingSummaries: Array<{ id: string; title: string; filename: string }>;
  orphanPages: Array<{ id: string; title: string; filename: string }>;
  backlinks: Record<
    string,
    Array<{ id: string; title: string; filename: string; area: "note" | "solution" }>
  >;
};

export const BRAIN_LINK_PREFIX = "#brain-link:";

const WIKILINK_RE = /\[\[([^[\]\n|]{1,160})(?:\|([^[\]\n]{1,160}))?\]\]/g;

export function normalizeBrainKey(raw: string): string {
  let s = (raw || "").trim().toLowerCase();
  if (s.endsWith(".md")) s = s.slice(0, -3);
  return s.replace(/[^a-z0-9]+/g, " ").trim();
}

export function findMemoryByWikiTarget(
  memories: Memory[],
  target: string,
): Memory | undefined {
  const key = normalizeBrainKey(target);
  if (!key) return undefined;
  return memories.find(
    (m) =>
      normalizeBrainKey(m.title) === key ||
      normalizeBrainKey(m.filename) === key,
  );
}

/**
 * Converts [[Target]] and [[Target|Alias]] outside fenced/inline code blocks into
 * safe internal Markdown links `[Alias](#brain-link:Target)` for Brain Read Mode.
 */
export function resolveWikiLinksForRender(markdown: string): string {
  if (!markdown || !markdown.includes("[[")) return markdown;
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      return seg.replace(WIKILINK_RE, (_match, rawTarget: string, rawAlias?: string) => {
        const target = rawTarget.trim();
        if (!target) return _match;
        const label = (rawAlias || target).trim();
        return `[${label}](${BRAIN_LINK_PREFIX}${encodeURIComponent(target)})`;
      });
    })
    .join("");
}
