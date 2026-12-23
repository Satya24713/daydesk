export function isSafeMarkdownUrl(href?: string): boolean {
  if (!href) return false;
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("#")) return true;
  try {
    const parsed = new URL(trimmed, "https://daydesk.local");
    return (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "mailto:"
    );
  } catch {
    return false;
  }
}

export function normalizeMarkdownForRender(
  raw: string,
  streaming = false,
): string {
  const text = raw.replace(/\r\n?/g, "\n");
  if (!streaming) return text;

  // Gracefully close an unclosed fenced code block while streaming so it
  // renders as a styled code block instead of flashing raw backticks.
  let openFenceChar: string | null = null;
  let openFenceLen = 0;
  for (const line of text.split("\n")) {
    const match = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (!match) continue;
    const marker = match[1];
    const rest = match[2].trim();
    if (!openFenceChar) {
      openFenceChar = marker[0];
      openFenceLen = marker.length;
    } else if (
      marker[0] === openFenceChar &&
      marker.length >= openFenceLen &&
      rest.length === 0
    ) {
      openFenceChar = null;
      openFenceLen = 0;
    }
  }
  if (openFenceChar) {
    return `${text}\n${openFenceChar.repeat(openFenceLen)}`;
  }
  return text;
}
