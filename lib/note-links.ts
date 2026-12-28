export type NoteLinkKind =
  | "youtube"
  | "github"
  | "docs"
  | "drive"
  | "notion"
  | "figma"
  | "reddit"
  | "social"
  | "music"
  | "code"
  | "wiki"
  | "pdf"
  | "web";

export interface ParsedNoteLink {
  raw: string;
  href: string;
  host: string;
  label: string;
  customLabel?: boolean;
  kind: NoteLinkKind;
  faviconUrl: string;
  monogram: string;
  monogramHue: number;
}

export type NoteSegment =
  | { type: "text"; value: string }
  | { type: "link"; link: ParsedNoteLink };

// Matches either markdown links `[Label](url)` or bare/full URLs.
const COMBINED_LINK_PATTERN =
  /\[([^\]\n]{1,80})\]\(((?:https?:\/\/[^\s)<>"]+)|(?:(?:www\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,24}(?:\/[^\s)<>"]*)?))\)|(?:https?:\/\/[^\s<>()[\]{}"']+)|(?:\b(?:www\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.(?:com|org|net|io|ai|dev|app|co|edu|gov|in|uk|me|gg|tv|be|ly|so|xyz|tech|site|info|page|live|fm|sh|to|ca|de|fr|jp|au|us|eu|cc|news|blog|store|cloud|pro|study|academy)(?:\/[^\s<>()[\]{}"']*)?)/gi;

const TRAILING_PUNCT = /[.,;:!?]+$/;

const TRACKING_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "ref_src",
  "ref_url",
]);

const MULTI_PART_TLDS = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "co.in",
  "org.in",
  "ac.in",
  "edu.in",
  "gov.in",
  "net.in",
  "com.au",
  "org.au",
  "edu.au",
  "co.jp",
  "co.nz",
  "com.br",
  "com.mx",
  "com.sg",
  "com.hk",
  "co.za",
  "co.kr",
]);

const IGNORED_SUBDOMAINS = new Set(["www", "m", "mobile", "app", "en", "web", "l", "lm"]);

function trimTrailingPunctuation(raw: string): { clean: string; trailing: string } {
  const match = raw.match(TRAILING_PUNCT);
  if (!match) return { clean: raw, trailing: "" };
  const trailing = match[0];
  return { clean: raw.slice(0, raw.length - trailing.length), trailing };
}

function truncateLabel(value: string, max = 36): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

function hashHue(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  }
  return hash % 360;
}

function cleanHref(rawUrl: string): string {
  const withScheme = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  try {
    const parsed = new URL(withScheme);
    let mutated = false;
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (TRACKING_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
        mutated = true;
      }
    }
    if (!mutated) return withScheme;
    return parsed.toString();
  } catch {
    return withScheme;
  }
}

function capitalizeWord(word: string): string {
  if (!word) return "";
  if (word.length <= 3 && /^[a-z]+$/i.test(word) && ["bbc", "cnn", "mit", "aws", "gcp", "mdn", "npm", "api", "ai", "ibm", "espn"].includes(word.toLowerCase())) {
    return word.toUpperCase();
  }
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function extractBrandFromHost(host: string): { brand: string; subdomain: string } {
  const cleanHost = host.replace(/^www\./i, "").toLowerCase();
  const parts = cleanHost.split(".").filter(Boolean);
  if (parts.length === 0) return { brand: cleanHost, subdomain: "" };
  if (parts.length === 1) return { brand: capitalizeWord(parts[0]), subdomain: "" };

  const lastTwo = parts.slice(-2).join(".");
  const tldLen = MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3 ? 2 : 1;
  const sldIndex = parts.length - tldLen - 1;
  const sld = parts[sldIndex] || parts[0];
  const subParts = parts.slice(0, sldIndex).filter((p) => !IGNORED_SUBDOMAINS.has(p));

  const brand = sld
    .split("-")
    .filter(Boolean)
    .map(capitalizeWord)
    .join(" ");
  const subdomain = subParts.length > 0 ? capitalizeWord(subParts[0]) : "";
  return { brand: brand || cleanHost, subdomain };
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function extractReadableSlug(pathname: string): string {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length === 0) return "";
  // Walk backwards to find the most descriptive human-readable slug.
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    let seg = safeDecodeURIComponent(segments[i]);
    seg = seg.replace(/\.(html?|php|aspx?|jsp)$/i, "");
    // Skip short opaque segments, pure numbers, UUIDs, or high-entropy hashes.
    if (seg.length < 3 || seg.length > 64) continue;
    if (/^\d+$/.test(seg)) continue;
    if (/^[0-9a-f]{8,}$/i.test(seg)) continue;
    if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(seg)) continue;
    if (/^(index|home|watch|view|edit|share|login|signup|search|p|s|r|u|d|v)$/i.test(seg)) {
      continue;
    }
    // Strip trailing random IDs like "how-to-study-9f3a12bc"
    const cleaned = seg
      .replace(/[-_][0-9a-f]{6,}$/i, "")
      .replace(/[-_]+/g, " ")
      .trim();
    if (cleaned.length < 3) continue;
    // Require at least one letter and not mostly digits/symbols
    const letters = (cleaned.match(/[a-z]/gi) || []).length;
    if (letters / cleaned.length < 0.55) continue;
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }
  return "";
}

function buildFaviconAndMonogram(host: string, fallbackLabel: string): {
  faviconUrl: string;
  monogram: string;
  monogramHue: number;
} {
  const cleanHost = host.replace(/^www\./i, "").toLowerCase();
  const faviconUrl = cleanHost
    ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(cleanHost)}&sz=64`
    : "";
  const { brand } = extractBrandFromHost(cleanHost);
  const monogramSource = (brand || fallbackLabel || cleanHost || "?").replace(/[^a-z0-9]/gi, "");
  const monogram = (monogramSource.charAt(0) || "?").toUpperCase();
  const monogramHue = hashHue(cleanHost || fallbackLabel || "link");
  return { faviconUrl, monogram, monogramHue };
}

export function normalizeLinkInput(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname || !parsed.hostname.includes(".")) return null;
    return cleanHref(candidate);
  } catch {
    return null;
  }
}

export function formatNoteLinkMarkdown(url: string, label?: string): string {
  const normalized = normalizeLinkInput(url) || cleanHref(url.trim());
  const cleanLabel = (label || "").trim().replace(/[\r\n]+/g, " ").replace(/[[\]]/g, "");
  if (!cleanLabel) return normalized;
  return `[${cleanLabel}](${normalized})`;
}

export function appendLinkToNotes(notes: string, url: string, label?: string): string {
  const token = formatNoteLinkMarkdown(url, label);
  const trimmed = notes.trimEnd();
  if (!trimmed) return token;
  return `${trimmed}\n${token}`;
}

export function removeLinkFromNotes(notes: string, raw: string): string {
  return notes
    .replace(raw, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function classifyNoteLink(
  rawUrl: string,
  options?: { rawToken?: string; customLabel?: string },
): ParsedNoteLink {
  const href = cleanHref(rawUrl);
  const raw = options?.rawToken || rawUrl;
  const customLabelText = options?.customLabel?.trim() || "";

  let host = "";
  let pathname = "";
  try {
    const parsed = new URL(href);
    host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    pathname = parsed.pathname.replace(/\/+$/, "");
  } catch {
    host = rawUrl.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0]?.toLowerCase() || rawUrl;
  }

  let autoLabel = "";
  let kind: NoteLinkKind = "web";

  if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") {
    const isVideo =
      host === "youtu.be" ||
      pathname.startsWith("/watch") ||
      pathname.startsWith("/shorts") ||
      pathname.startsWith("/live") ||
      pathname.startsWith("/embed");
    autoLabel = isVideo ? "YouTube Video" : "YouTube";
    kind = "youtube";
  } else if (host === "github.com" || host.endsWith(".github.com")) {
    const parts = pathname.split("/").filter(Boolean);
    const repoLabel =
      parts.length >= 2 ? `GitHub · ${parts[0]}/${parts[1]}` : parts[0] ? `GitHub · ${parts[0]}` : "GitHub";
    autoLabel = truncateLabel(repoLabel);
    kind = "github";
  } else if (host === "docs.google.com") {
    autoLabel = pathname.startsWith("/spreadsheets")
      ? "Google Sheets"
      : pathname.startsWith("/presentation")
        ? "Google Slides"
        : pathname.startsWith("/forms")
          ? "Google Forms"
          : "Google Docs";
    kind = "docs";
  } else if (host === "drive.google.com") {
    autoLabel = "Google Drive";
    kind = "drive";
  } else if (host === "notion.so" || host.endsWith(".notion.site")) {
    const slug = extractReadableSlug(pathname);
    autoLabel = truncateLabel(slug ? `Notion · ${slug}` : "Notion");
    kind = "notion";
  } else if (host === "figma.com" || host.endsWith(".figma.com")) {
    const slug = extractReadableSlug(pathname);
    autoLabel = truncateLabel(slug ? `Figma · ${slug}` : "Figma");
    kind = "figma";
  } else if (host === "reddit.com" || host.endsWith(".reddit.com") || host === "redd.it") {
    const parts = pathname.split("/").filter(Boolean);
    const sub = parts[0] === "r" && parts[1] ? `Reddit · r/${parts[1]}` : "Reddit";
    autoLabel = truncateLabel(sub);
    kind = "reddit";
  } else if (host === "x.com" || host === "twitter.com") {
    const parts = pathname.split("/").filter(Boolean);
    autoLabel = parts[0] && parts[0] !== "i" ? truncateLabel(`X · @${parts[0]}`) : "X Post";
    kind = "social";
  } else if (host === "instagram.com") {
    autoLabel = "Instagram";
    kind = "social";
  } else if (host === "linkedin.com" || host.endsWith(".linkedin.com")) {
    autoLabel = "LinkedIn";
    kind = "social";
  } else if (host === "spotify.com" || host === "open.spotify.com") {
    autoLabel = "Spotify";
    kind = "music";
  } else if (host === "stackoverflow.com") {
    const slug = extractReadableSlug(pathname);
    autoLabel = truncateLabel(slug ? `Stack Overflow · ${slug}` : "Stack Overflow");
    kind = "code";
  } else if (host === "wikipedia.org" || host.endsWith(".wikipedia.org")) {
    const parts = pathname.split("/").filter(Boolean);
    const article =
      parts[0] === "wiki" && parts[1]
        ? `Wikipedia · ${safeDecodeURIComponent(parts[1]).replace(/_/g, " ")}`
        : "Wikipedia";
    autoLabel = truncateLabel(article);
    kind = "wiki";
  } else if (/\.pdf$/i.test(pathname)) {
    const file = safeDecodeURIComponent(pathname.split("/").pop() || "Document.pdf");
    autoLabel = truncateLabel(`PDF · ${file}`);
    kind = "pdf";
  } else {
    const { brand, subdomain } = extractBrandFromHost(host);
    const slug = extractReadableSlug(pathname);
    const base = subdomain && subdomain.toLowerCase() !== brand.toLowerCase()
      ? `${brand} ${subdomain}`
      : brand;
    autoLabel = truncateLabel(slug ? `${base} · ${slug}` : base || host);
    kind = "web";
  }

  const label = customLabelText ? truncateLabel(customLabelText, 42) : autoLabel;
  const { faviconUrl, monogram, monogramHue } = buildFaviconAndMonogram(host, label);

  return {
    raw,
    href,
    host,
    label,
    customLabel: Boolean(customLabelText),
    kind,
    faviconUrl,
    monogram,
    monogramHue,
  };
}

export function parseNoteSegments(text: string): NoteSegment[] {
  if (!text) return [];
  const segments: NoteSegment[] = [];
  let lastIndex = 0;
  COMBINED_LINK_PATTERN.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = COMBINED_LINK_PATTERN.exec(text)) !== null) {
    const start = match.index;
    const rawMatch = match[0];
    const mdLabel = match[1];
    const mdUrl = match[2];

    if (mdLabel !== undefined && mdUrl !== undefined) {
      if (start > lastIndex) {
        segments.push({ type: "text", value: text.slice(lastIndex, start) });
      }
      segments.push({
        type: "link",
        link: classifyNoteLink(mdUrl, { rawToken: rawMatch, customLabel: mdLabel }),
      });
      lastIndex = start + rawMatch.length;
      continue;
    }

    // Avoid matching emails like user@domain.com
    if (start > 0 && text[start - 1] === "@") continue;

    const { clean, trailing } = trimTrailingPunctuation(rawMatch);
    if (!clean) continue;

    if (start > lastIndex) {
      segments.push({ type: "text", value: text.slice(lastIndex, start) });
    }
    segments.push({ type: "link", link: classifyNoteLink(clean) });
    lastIndex = start + rawMatch.length - trailing.length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: "text", value: text.slice(lastIndex) });
  }
  return segments;
}

export function extractNoteLinks(text: string): ParsedNoteLink[] {
  const seen = new Set<string>();
  const links: ParsedNoteLink[] = [];
  for (const seg of parseNoteSegments(text)) {
    if (seg.type === "link") {
      const dedupeKey = `${seg.link.href}|${seg.link.label}`;
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        links.push(seg.link);
      }
    }
  }
  return links;
}
