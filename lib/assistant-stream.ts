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
export function createReplyStreamParser(): ReplyStreamParser {
  let raw = "";
  let depth = 0;
  let scanPos = 0;
  let valueStart = -1;
  let decodePos = -1;
  let decoded = "";
  let finished = false;
  let invalid = false;

  const findStringEnd = (start: number): number => {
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
  };

  const skipWhitespace = (pos: number): number => {
    let p = pos;
    while (p < raw.length && /\s/.test(raw[p])) p++;
    return p;
  };

  const findReplyValueStart = () => {
    while (scanPos < raw.length) {
      const ch = raw[scanPos];
      if (ch === "{") {
        depth++;
        scanPos++;
        continue;
      }
      if (ch === "}") {
        depth--;
        scanPos++;
        continue;
      }
      if (ch !== '"') {
        scanPos++;
        continue;
      }
      const endQuote = findStringEnd(scanPos);
      if (endQuote === -1) return; // Wait for more chunks to complete this string literal.
      const isReplyKey = depth === 1 && raw.slice(scanPos, endQuote + 1) === '"reply"';
      if (!isReplyKey) {
        scanPos = endQuote + 1;
        continue;
      }
      const colonPos = skipWhitespace(endQuote + 1);
      if (colonPos >= raw.length) return;
      if (raw[colonPos] !== ":") {
        scanPos = colonPos;
        continue;
      }
      const valQuotePos = skipWhitespace(colonPos + 1);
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
        if (decodePos + 1 >= raw.length) return; // Incomplete escape
        const esc = raw[decodePos + 1];
        switch (esc) {
          case '"':
            decoded += '"';
            decodePos += 2;
            break;
          case "\\":
            decoded += "\\";
            decodePos += 2;
            break;
          case "/":
            decoded += "/";
            decodePos += 2;
            break;
          case "b":
            decoded += "\b";
            decodePos += 2;
            break;
          case "f":
            decoded += "\f";
            decodePos += 2;
            break;
          case "n":
            decoded += "\n";
            decodePos += 2;
            break;
          case "r":
            decoded += "\r";
            decodePos += 2;
            break;
          case "t":
            decoded += "\t";
            decodePos += 2;
            break;
          case "u": {
            if (decodePos + 6 > raw.length) return; // Wait for 4 hex digits
            const hex = raw.slice(decodePos + 2, decodePos + 6);
            if (!HEX4_RE.test(hex)) {
              invalid = true;
              return;
            }
            decoded += String.fromCharCode(parseInt(hex, 16));
            decodePos += 6;
            break;
          }
          default:
            invalid = true;
            return;
        }
      } else {
        const code = raw.charCodeAt(decodePos);
        if (code < 0x20) {
          invalid = true;
          return;
        }
        // Fast-path: copy contiguous unescaped safe run in one slice.
        let runEnd = decodePos + 1;
        while (runEnd < raw.length) {
          const c = raw.charCodeAt(runEnd);
          if (c === 34 || c === 92 || c < 0x20) break; // '"' or '\\' or control
          runEnd++;
        }
        decoded += raw.slice(decodePos, runEnd);
        decodePos = runEnd;
      }
    }
  };

  const current = () => {
    if (!decoded) return "";
    // Hold a trailing high surrogate until the following chunk completes the emoji.
    const last = decoded.charCodeAt(decoded.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) return decoded.slice(0, -1);
    return decoded;
  };

  return {
    push(chunk: string): string {
      if (!chunk || finished || invalid) return current();
      raw += chunk;
      if (valueStart === -1) findReplyValueStart();
      if (valueStart !== -1) decodeAvailable();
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
