export const PROFILE_MD_MAX_CHARS = 2000;
export const PROFILE_MINIMAL_THRESHOLD = 120;

export const PROFILE_MD_TEMPLATE = [
  "## About Me",
  "",
  "## Daily Rhythm",
  "",
  "## Current Focus & Goals",
  "",
  "## Preferences & Setup",
  "",
].join("\n");

export type ProfileState = "empty" | "minimal" | "populated";

export type ProfileClassification = {
  state: ProfileState;
  pillLabel: "Empty" | "Minimal" | "Ready";
  realChars: number;
};

/**
 * Strips Markdown headings, HTML comments, horizontal rules, and blank lines
 * to measure real user-written content in Profile.md.
 */
export function stripProfileBoilerplate(profileMd: string | null | undefined): string {
  if (!profileMd) return "";
  const withoutComments = profileMd.replace(/<!--[\s\S]*?-->/g, "");
  const lines = withoutComments
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      if (/^#{1,6}\s+.*$/.test(line)) return false;
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) return false;
      return true;
    });
  return lines.join("\n").trim();
}

export function classifyProfileMd(profileMd: string | null | undefined): ProfileClassification {
  const realText = stripProfileBoilerplate(profileMd);
  const realChars = realText.length;
  if (realChars === 0) {
    return { state: "empty", pillLabel: "Empty", realChars: 0 };
  }
  if (realChars < PROFILE_MINIMAL_THRESHOLD) {
    return { state: "minimal", pillLabel: "Minimal", realChars };
  }
  return { state: "populated", pillLabel: "Ready", realChars };
}

/**
 * One-time zero-loss migration from legacy structured profile fields (role, context, goals)
 * into the 4-section Profile.md starter template.
 */
export function migrateLegacyProfileToMarkdown(legacy: {
  role?: string | null;
  context?: string | null;
  goals?: string | null;
}): string {
  const role = (legacy.role || "").trim();
  const context = (legacy.context || "").trim();
  const goals = (legacy.goals || "").trim();
  if (!role && !context && !goals) return "";

  const aboutLines: string[] = [];
  if (role) aboutLines.push(`- Role: ${role}`);
  if (context) {
    for (const line of context.replace(/\r\n/g, "\n").split("\n")) {
      const trimmed = line.trim();
      if (trimmed) aboutLines.push(trimmed.startsWith("-") ? trimmed : `- ${trimmed}`);
    }
  }

  const goalLines: string[] = [];
  if (goals) {
    for (const line of goals.replace(/\r\n/g, "\n").split("\n")) {
      const trimmed = line.trim();
      if (trimmed) goalLines.push(trimmed.startsWith("-") ? trimmed : `- ${trimmed}`);
    }
  }

  const sections = [
    "## About Me",
    ...(aboutLines.length ? aboutLines : [""]),
    "",
    "## Daily Rhythm",
    "",
    "## Current Focus & Goals",
    ...(goalLines.length ? goalLines : [""]),
    "",
    "## Preferences & Setup",
    "",
  ];

  const built = sections.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return built.length > PROFILE_MD_MAX_CHARS ? built.slice(0, PROFILE_MD_MAX_CHARS).trimEnd() : built;
}

export function normalizeSectionHeading(section: string): string {
  return section.trim().replace(/^#{1,6}\s+/, "").trim();
}

export function applyProfileMdPatch(
  current: string,
  oldText: string,
  newText: string,
): { ok: true; next: string } | { ok: false; error: string } {
  const source = (current || "").replace(/\r\n/g, "\n");
  const target = (oldText || "").replace(/\r\n/g, "\n");
  const replacement = (newText || "").replace(/\r\n/g, "\n");
  if (!target) {
    return { ok: false, error: "patch mode requires a non-empty old_text." };
  }
  const firstIdx = source.indexOf(target);
  if (firstIdx === -1) {
    return { ok: false, error: "Could not find old_text in Profile.md." };
  }
  if (source.indexOf(target, firstIdx + 1) !== -1) {
    return {
      ok: false,
      error: "old_text matched multiple places in Profile.md; provide a more specific snippet.",
    };
  }
  const next = source.slice(0, firstIdx) + replacement + source.slice(firstIdx + target.length);
  if (next.length > PROFILE_MD_MAX_CHARS) {
    return {
      ok: false,
      error: `Updated Profile.md exceeds ${PROFILE_MD_MAX_CHARS.toLocaleString()} characters.`,
    };
  }
  return { ok: true, next };
}

export function applyProfileMdAppendSection(
  current: string,
  section: string,
  content: string,
): { ok: true; next: string } | { ok: false; error: string } {
  const cleanSection = normalizeSectionHeading(section);
  const rawContent = (content || "").replace(/\r\n/g, "\n").trim();
  if (!cleanSection) {
    return { ok: false, error: "append_section mode requires a section heading." };
  }
  if (!rawContent) {
    return { ok: false, error: "append_section mode requires non-empty content." };
  }
  const formattedLines = rawContent
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (/^([-*+]|\d+\.)\s+/.test(line) ? line : `- ${line}`))
    .join("\n");

  const source = ((current || "").trim() ? current : PROFILE_MD_TEMPLATE).replace(/\r\n/g, "\n");
  const lines = source.split("\n");
  const targetLower = cleanSection.toLowerCase();

  let headingIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].trim().match(/^##\s+(.+)$/);
    if (m && m[1].trim().toLowerCase() === targetLower) {
      headingIdx = i;
      break;
    }
  }

  let next: string;
  if (headingIdx === -1) {
    const base = source.trimEnd();
    next = `${base}${base ? "\n\n" : ""}## ${cleanSection}\n${formattedLines}`;
  } else {
    let nextHeadingIdx = lines.length;
    for (let i = headingIdx + 1; i < lines.length; i++) {
      if (/^##\s+/.test(lines[i].trim())) {
        nextHeadingIdx = i;
        break;
      }
    }
    let insertAt = nextHeadingIdx;
    while (insertAt > headingIdx + 1 && lines[insertAt - 1].trim() === "") {
      insertAt--;
    }
    const before = lines.slice(0, insertAt);
    const after = lines.slice(insertAt);
    const merged = [...before, formattedLines, ...after];
    next = merged.join("\n").replace(/\n{3,}/g, "\n\n");
  }

  if (next.length > PROFILE_MD_MAX_CHARS) {
    return {
      ok: false,
      error: `Updated Profile.md exceeds ${PROFILE_MD_MAX_CHARS.toLocaleString()} characters.`,
    };
  }
  return { ok: true, next };
}
