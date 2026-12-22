import type { AppData, Memory } from "./types";

export type ZipEntry = {
  name: string;
  content: string | Uint8Array;
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date: Date) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >>> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

function safeEntryName(raw: string): string {
  return raw
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\.\.(\/|$)/g, "")
    .trim();
}

/** Builds a standards-compliant PKZIP (STORE) archive with valid CRC-32 checksums. */
export function buildZip(entries: ZipEntry[], now = new Date()): Uint8Array {
  const encoder = new TextEncoder();
  const { dosTime, dosDate } = dosDateTime(now);
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = safeEntryName(entry.name);
    if (!cleanName) continue;
    const nameBytes = encoder.encode(cleanName);
    const data =
      typeof entry.content === "string"
        ? encoder.encode(entry.content)
        : entry.content;
    const checksum = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // STORE
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    locals.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centrals.push(central);

    offset += local.length;
  }

  const centralSize = centrals.reduce((sum, c) => sum + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, centrals.length, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const out = new Uint8Array(offset + centralSize + eocd.length);
  let pos = 0;
  for (const part of locals) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centrals) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

/** Reads entries from a PKZIP archive (STORE or DEFLATE). */
export async function parseZip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocdOffset = -1;
  const searchStart = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= searchStart; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("This file is not a valid .zip backup.");
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder();
  const files = new Map<string, Uint8Array>();

  let pos = cdOffset;
  for (let i = 0; i < entryCount; i++) {
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) {
      throw new Error("Backup archive directory is corrupted.");
    }
    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = safeEntryName(decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen)));
    pos += 46 + nameLen + extraLen + commentLen;

    if (!name || name.endsWith("/")) continue;
    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error("Backup archive entry is corrupted.");
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = bytes.subarray(dataStart, dataStart + compressedSize);

    if (method === 0) {
      files.set(name, rawSlice);
    } else if (method === 8) {
      if (typeof DecompressionStream === "undefined") {
        throw new Error("Compressed zip entries are not supported in this browser.");
      }
      const ds = new DecompressionStream("deflate-raw");
      const writer = ds.writable.getWriter();
      const copy = new Uint8Array(rawSlice.byteLength);
      copy.set(rawSlice);
      void writer.write(copy).then(() => writer.close());
      const buf = await new Response(ds.readable).arrayBuffer();
      files.set(name, new Uint8Array(buf));
    } else {
      throw new Error("Unsupported compression format inside backup.");
    }
  }
  return files;
}

export async function readBackupZip(fileBytes: Uint8Array): Promise<Record<string, unknown>> {
  const files = await parseZip(fileBytes);
  const wsBytes = files.get("workspace.json");
  if (!wsBytes) {
    throw new Error("Backup archive is missing workspace.json.");
  }
  const decoder = new TextDecoder();
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoder.decode(wsBytes));
  } catch {
    throw new Error("workspace.json inside backup is unreadable.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid workspace backup format.");
  }
  const obj = parsed as Record<string, unknown>;
  if (Array.isArray(obj.memories)) {
    obj.memories = obj.memories.map((m) => {
      if (!m || typeof m !== "object") return m;
      const mem = m as Record<string, unknown>;
      const name = typeof mem.filename === "string" ? mem.filename : "";
      const mdBytes = name ? files.get(`memories/${name}`) : undefined;
      return mdBytes ? { ...mem, content: decoder.decode(mdBytes) } : mem;
    });
  }
  return obj;
}

export function backupFilename(now = new Date()): string {
  const iso = now.toISOString().slice(0, 10);
  return `daydesk-backup-${iso}.zip`;
}

export function buildBackupManifest(data: AppData, now = new Date()) {
  return {
    app: "Daydesk",
    format_version: 1,
    exported_at: now.toISOString(),
    timezone: data.profile.timezone,
    includes_api_key: false,
    counts: {
      tasks: data.tasks.length,
      journal: data.journal.length,
      messages: data.messages.length,
      metrics: data.metrics.length,
      metric_entries: data.metricEntries.length,
      memories: data.memories.length,
    },
  };
}

/**
 * Exports a local backup archive.
 * On Android WebView with native SAF support, delegates to AndroidBridge.exportBackupFile()
 * so the real SQLite database + Markdown memories are saved via ACTION_CREATE_DOCUMENT.
 * On web/preview, bundles workspace JSON + Markdown memories into a downloadable .zip.
 */
export async function exportWorkspaceBackup(
  data: AppData,
  fetchMemory?: (id: string) => Promise<Memory>,
): Promise<{ mode: "native" | "download"; filename: string }> {
  const filename = backupFilename();
  if (typeof window !== "undefined" && window.AndroidBridge?.exportBackupFile) {
    window.AndroidBridge.exportBackupFile();
    return { mode: "native", filename };
  }

  const fullMemories = await Promise.all(
    (data.memories || []).map(async (m) => {
      if (!fetchMemory) return m;
      try {
        return await fetchMemory(m.id);
      } catch {
        return m;
      }
    }),
  );

  const entries: ZipEntry[] = [
    {
      name: "manifest.json",
      content: JSON.stringify(buildBackupManifest(data), null, 2),
    },
    {
      name: "workspace.json",
      content: JSON.stringify({ ...data, memories: fullMemories }, null, 2),
    },
    ...fullMemories.map((m) => ({
      name: `memories/${m.filename || `${m.id}.md`}`,
      content: m.content ?? "",
    })),
  ];

  const zipBytes = buildZip(entries);
  const blob = new Blob([zipBytes as BlobPart], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { mode: "download", filename };
}
