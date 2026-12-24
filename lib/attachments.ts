export const MAX_ATTACHED_FILES = 4;
export const MAX_TEXT_FILE_BYTES = 200 * 1024; // 200 KB
export const MAX_PDF_FILE_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_PDF_PAGES = 6;
export const MAX_CUSTOM_INSTRUCTIONS_LEN = 2000;
export const CONTEXT_INDICATOR_THRESHOLD = 0.6;
export const IMAGE_TOKEN_BUDGET = 1200;

export type ChatDocumentPayload = {
  name: string;
  content: string;
};

export type RenderedPdfPage = {
  page: number;
  mimeType: string;
  data: string;
};

export type AttachedFileItem = {
  id: string;
  name: string;
  kind: "text" | "pdf";
  mimeType: string;
  sizeBytes: number;
  textContent?: string;
  pageCount?: number;
  renderedPages?: RenderedPdfPage[];
};

export type MessageStatus = "complete" | "streaming" | "stopped" | "error";

const TEXT_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".markdown",
  ".json",
  ".csv",
  ".tsv",
  ".xml",
  ".yaml",
  ".yml",
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".mjs",
  ".cjs",
  ".py",
  ".java",
  ".kt",
  ".kts",
  ".go",
  ".rs",
  ".c",
  ".cpp",
  ".h",
  ".hpp",
  ".css",
  ".scss",
  ".html",
  ".htm",
  ".sql",
  ".sh",
  ".bash",
  ".bat",
  ".ps1",
  ".toml",
  ".ini",
  ".cfg",
  ".conf",
  ".log",
  ".env",
  ".gradle",
]);

const TEXT_MIME_PREFIXES = [
  "text/",
  "application/json",
  "application/xml",
  "application/yaml",
  "application/x-yaml",
  "application/javascript",
  "application/typescript",
  "application/x-sh",
  "application/sql",
];

export const DOCUMENT_FILE_ACCEPT =
  ".pdf,.txt,.md,.markdown,.json,.csv,.tsv,.xml,.yaml,.yml,.js,.jsx,.ts,.tsx,.mjs,.py,.java,.kt,.go,.rs,.c,.cpp,.h,.css,.html,.sql,.sh,.bat,.toml,.ini,.log,text/*,application/pdf,application/json,application/xml";

function fileExtension(name: string): string {
  const trimmed = name.trim().toLowerCase();
  const dot = trimmed.lastIndexOf(".");
  return dot >= 0 ? trimmed.slice(dot) : "";
}

export function classifyAttachmentFile(
  name: string,
  mimeType?: string | null,
): "image" | "text" | "pdf" | "unsupported" {
  const mime = (mimeType || "").trim().toLowerCase();
  const ext = fileExtension(name);
  if (mime.startsWith("image/") || [".jpg", ".jpeg", ".png", ".webp", ".gif"].includes(ext)) {
    return "image";
  }
  if (mime === "application/pdf" || ext === ".pdf") {
    return "pdf";
  }
  if (
    TEXT_EXTENSIONS.has(ext) ||
    TEXT_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix))
  ) {
    return "text";
  }
  return "unsupported";
}

export function validateTextAttachment(
  name: string,
  content: string,
  sizeBytes?: number,
): { ok: true; name: string; content: string; sizeBytes: number } | { ok: false; error: string } {
  const cleanName = (name || "document.txt").trim().slice(0, 160) || "document.txt";
  const measuredBytes =
    typeof sizeBytes === "number" && Number.isFinite(sizeBytes)
      ? sizeBytes
      : new TextEncoder().encode(content).byteLength;
  if (measuredBytes > MAX_TEXT_FILE_BYTES || content.length > MAX_TEXT_FILE_BYTES) {
    return {
      ok: false,
      error: `${cleanName} is too large (max 200 KB for text/code files).`,
    };
  }
  if (!content.trim()) {
    return { ok: false, error: `${cleanName} is empty.` };
  }
  // Reject obvious binary files disguised with a text extension.
  if (content.includes("\u0000")) {
    return { ok: false, error: `${cleanName} appears to be a binary file and cannot be attached as text.` };
  }
  return { ok: true, name: cleanName, content, sizeBytes: measuredBytes };
}

export function validatePdfAttachment(
  name: string,
  sizeBytes: number,
): { ok: true; name: string } | { ok: false; error: string } {
  const cleanName = (name || "document.pdf").trim().slice(0, 160) || "document.pdf";
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { ok: false, error: `${cleanName} is empty.` };
  }
  if (sizeBytes > MAX_PDF_FILE_BYTES) {
    return { ok: false, error: `${cleanName} is too large (max 15 MB for PDFs).` };
  }
  return { ok: true, name: cleanName };
}

export function serializeAttachedDocuments(docs: ChatDocumentPayload[]): string {
  if (!docs.length) return "";
  return docs
    .map((doc) => {
      const safeName = (doc.name || "document.txt")
        .replace(/["\r\n]/g, " ")
        .trim()
        .slice(0, 160);
      const safeContent = (doc.content || "").replace(
        /<\/attached_document>/gi,
        "&lt;/attached_document&gt;",
      );
      return `<attached_document name="${safeName}">\n${safeContent}\n</attached_document>`;
    })
    .join("\n\n");
}

export function validateCustomInstructions(
  raw: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = (raw || "").trim();
  if (trimmed.length > MAX_CUSTOM_INSTRUCTIONS_LEN) {
    return {
      ok: false,
      error: `Custom instructions must be ${MAX_CUSTOM_INSTRUCTIONS_LEN.toLocaleString()} characters or fewer.`,
    };
  }
  return { ok: true, value: trimmed };
}

export function buildEffectiveSystemPrompt(
  basePrompt: string,
  customInstructions?: string | null,
): string {
  const trimmed = (customInstructions || "").trim();
  if (!trimmed) return basePrompt;
  const bounded = trimmed.slice(0, MAX_CUSTOM_INSTRUCTIONS_LEN);
  const safe = bounded.replace(
    /<\/user_custom_instructions>/gi,
    "&lt;/user_custom_instructions&gt;",
  );
  return (
    `${basePrompt}\n\n<user_custom_instructions>\n` +
    `The user provided the following standing preferences for tone, focus, and formatting. ` +
    `Follow them whenever they do not conflict with the workspace safety rules, grounding rules, or required JSON/tool schemas above (which always take precedence):\n` +
    `${safe}\n</user_custom_instructions>`
  );
}

/**
 * Mirrors Agora's RunRecoveryPolicy.recoverMessageStatus and DatabaseHelper.recoverInterruptedStreamingMessages:
 * any assistant message left in 'streaming' when no generation is active transitions to 'stopped'.
 */
export function recoverMessageStatus(
  role: "user" | "assistant",
  status?: string | null,
): MessageStatus {
  const normalized: MessageStatus =
    status === "streaming" || status === "stopped" || status === "error"
      ? status
      : "complete";
  if (role === "assistant" && normalized === "streaming") {
    return "stopped";
  }
  return normalized;
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

export function estimateModelContextCeiling(modelId?: string | null): number {
  const lower = (modelId || "").toLowerCase();
  if (lower.startsWith("gemma-")) return 32_000;
  if (lower.startsWith("gemini-") || lower === "auto" || !lower) return 128_000;
  if (
    lower.startsWith("gpt-4o") ||
    lower.startsWith("gpt-5") ||
    lower.startsWith("o1") ||
    lower.startsWith("o3") ||
    lower.startsWith("o4") ||
    lower.includes("claude")
  ) {
    return 128_000;
  }
  return 32_000;
}

export type ComposerContextEstimate = {
  usedTokens: number;
  budgetTokens: number;
  ratio: number;
  percent: number;
  showIndicator: boolean;
  level: "normal" | "warn" | "high";
};

export function estimateComposerContextUsage(input: {
  modelId?: string | null;
  messages?: { content?: string; thinking?: string }[];
  prompt?: string;
  attachedImagesCount?: number;
  attachedFiles?: { textContent?: string; renderedPages?: unknown[] }[];
  attachedMemoriesCount?: number;
  customInstructions?: string;
}): ComposerContextEstimate {
  const budgetTokens = estimateModelContextCeiling(input.modelId);
  // Base system prompt + workspace context + tool overhead (~3,500 tokens).
  let usedTokens = 3500;
  if (input.customInstructions) {
    usedTokens += estimateTokens(input.customInstructions);
  }
  if (input.prompt) {
    usedTokens += estimateTokens(input.prompt);
  }
  if (input.attachedImagesCount) {
    usedTokens += input.attachedImagesCount * IMAGE_TOKEN_BUDGET;
  }
  if (input.attachedMemoriesCount) {
    usedTokens += input.attachedMemoriesCount * 800;
  }
  if (input.attachedFiles?.length) {
    for (const file of input.attachedFiles) {
      if (file.textContent) {
        usedTokens += estimateTokens(file.textContent);
      }
      if (file.renderedPages?.length) {
        usedTokens += file.renderedPages.length * IMAGE_TOKEN_BUDGET;
      }
    }
  }
  if (input.messages?.length) {
    // History sent to model is capped at recent 12 turns (1500 chars each in DB)
    const recent = input.messages.slice(-12);
    for (const msg of recent) {
      if (msg.content) usedTokens += estimateTokens(msg.content.slice(0, 1500)) + 12;
    }
  }
  const ratio = budgetTokens > 0 ? Math.min(1, usedTokens / budgetTokens) : 0;
  const percent = Math.round(ratio * 100);
  const showIndicator = ratio >= CONTEXT_INDICATOR_THRESHOLD;
  const level: "normal" | "warn" | "high" =
    ratio >= 0.85 ? "high" : ratio >= CONTEXT_INDICATOR_THRESHOLD ? "warn" : "normal";
  return { usedTokens, budgetTokens, ratio, percent, showIndicator, level };
}
