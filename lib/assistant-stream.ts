const HEX4_RE = /^[0-9a-fA-F]{4}$/;

export type ReplyStreamParser = {
  push(chunk: string): string;
  current(): string;
};

/**
 * O(N) incremental parser that extracts only the top-level `"reply"` JSON string
 * from streaming model output without rescanning or reparsing the entire buffer
 * on every chunk. Holds incomplete escape sequences and trailing high surrogates
 * until the next chunk completes them.
 */
const SIMPLE_JSON_ESCAPES: Record<string, string> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

function findJsonStringEnd(raw: string, start: number): number {
  let i = start + 1;
  while (i < raw.length) {
    if (raw[i] === "\\") {
      i += 2;
      continue;
    }
    if (raw[i] === '"') return i;
    i++;
  }
  return -1;
}

function skipJsonWhitespace(raw: string, pos: number): number {
  let p = pos;
  while (p < raw.length && /\s/.test(raw[p])) p++;
  return p;
}

function decodeJsonEscapeAt(
  raw: string,
  pos: number,
): { status: "ok"; char: string; nextPos: number } | { status: "incomplete" } | { status: "invalid" } {
  if (pos + 1 >= raw.length) return { status: "incomplete" };
  const esc = raw[pos + 1];
  const mapped = SIMPLE_JSON_ESCAPES[esc];
  if (mapped !== undefined) {
    return { status: "ok", char: mapped, nextPos: pos + 2 };
  }
  if (esc !== "u") return { status: "invalid" };
  if (pos + 6 > raw.length) return { status: "incomplete" };
  const hex = raw.slice(pos + 2, pos + 6);
  if (!HEX4_RE.test(hex)) return { status: "invalid" };
  return { status: "ok", char: String.fromCharCode(parseInt(hex, 16)), nextPos: pos + 6 };
}

function scanSafeJsonRunEnd(raw: string, start: number): number {
  let runEnd = start + 1;
  while (runEnd < raw.length) {
    const c = raw.charCodeAt(runEnd);
    if (c === 34 || c === 92 || c < 0x20) break;
    runEnd++;
  }
  return runEnd;
}

function trimTrailingHighSurrogate(decoded: string): string {
  if (!decoded) return "";
  const last = decoded.charCodeAt(decoded.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) return decoded.slice(0, -1);
  return decoded;
}

export function createReplyStreamParser(): ReplyStreamParser {
  let raw = "";
  let mode: "unknown" | "json" | "plain" = "unknown";
  let depth = 0;
  let scanPos = 0;
  let valueStart = -1;
  let decodePos = -1;
  let decoded = "";
  let finished = false;
  let invalid = false;

  const detectMode = (): "unknown" | "json" | "plain" => {
    if (mode !== "unknown") return mode;
    const firstNonWs = skipJsonWhitespace(raw, 0);
    if (firstNonWs >= raw.length) return "unknown";
    mode = raw[firstNonWs] === "{" ? "json" : "plain";
    return mode;
  };

  const findReplyValueStart = () => {
    while (scanPos < raw.length) {
      const ch = raw[scanPos];
      if (ch === "{" || ch === "}") {
        depth += ch === "{" ? 1 : -1;
        scanPos++;
        continue;
      }
      if (ch !== '"') {
        scanPos++;
        continue;
      }
      const endQuote = findJsonStringEnd(raw, scanPos);
      if (endQuote === -1) return;
      if (depth !== 1 || raw.slice(scanPos, endQuote + 1) !== '"reply"') {
        scanPos = endQuote + 1;
        continue;
      }
      const colonPos = skipJsonWhitespace(raw, endQuote + 1);
      if (colonPos >= raw.length) return;
      if (raw[colonPos] !== ":") {
        scanPos = colonPos;
        continue;
      }
      const valQuotePos = skipJsonWhitespace(raw, colonPos + 1);
      if (valQuotePos >= raw.length) return;
      if (raw[valQuotePos] !== '"') {
        scanPos = valQuotePos;
        continue;
      }
      valueStart = valQuotePos + 1;
      decodePos = valueStart;
      return;
    }
  };

  const decodeAvailable = () => {
    if (valueStart === -1 || finished || invalid) return;
    while (decodePos < raw.length) {
      const ch = raw[decodePos];
      if (ch === '"') {
        finished = true;
        return;
      }
      if (ch === "\\") {
        const res = decodeJsonEscapeAt(raw, decodePos);
        if (res.status === "incomplete") return;
        if (res.status === "invalid") {
          invalid = true;
          return;
        }
        decoded += res.char;
        decodePos = res.nextPos;
        continue;
      }
      if (raw.charCodeAt(decodePos) < 0x20) {
        invalid = true;
        return;
      }
      const runEnd = scanSafeJsonRunEnd(raw, decodePos);
      decoded += raw.slice(decodePos, runEnd);
      decodePos = runEnd;
    }
  };

  const current = () =>
    mode === "plain" ? trimTrailingHighSurrogate(raw) : trimTrailingHighSurrogate(decoded);

  return {
    push(chunk: string): string {
      if (!chunk) return current();
      if (mode === "plain") {
        raw += chunk;
        return current();
      }
      if (finished || invalid) return current();
      raw += chunk;
      const resolved = detectMode();
      if (resolved === "plain") return current();
      if (resolved === "json") {
        if (valueStart === -1) findReplyValueStart();
        if (valueStart !== -1) decodeAvailable();
      }
      return current();
    },
    current,
  };
}

// Read only the top-level reply string from incomplete structured JSON. Never
// expose proposal JSON or incomplete escape sequences in the chat bubble.
export function partialReply(raw: string): string {
  return createReplyStreamParser().push(raw);
}

// SSE boundaries can span network chunks, including UTF-8 characters and CRLF.
export async function* readSSE(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let data: string[] = [];
  function line(value: string) {
    if (value.endsWith("\r")) value = value.slice(0, -1);
    if (value === "") {
      const event = data.join("\n");
      data = [];
      return event;
    }
    if (value.startsWith("data:")) {
      data.push(value.charCodeAt(5) === 32 ? value.slice(6) : value.slice(5));
    }
  }
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      let start = 0;
      let newline;
      while ((newline = pending.indexOf("\n", start)) >= 0) {
        const event = line(pending.slice(start, newline));
        start = newline + 1;
        if (event) yield event;
      }
      if (start > 0) pending = pending.slice(start);
      if (done) break;
    }
    if (pending) line(pending);
    if (data.length) yield data.join("\n");
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
