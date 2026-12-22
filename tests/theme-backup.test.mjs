import test from "node:test";
import assert from "node:assert/strict";
import { backupFilename, buildBackupManifest, buildZip, crc32, readBackupZip } from "../lib/backup.ts";

test("crc32 computes standard IEEE checksum and buildZip writes valid PKZIP headers", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);

  const zip = buildZip(
    [
      { name: "manifest.json", content: '{"ok":true}' },
      { name: "memories/prefs.md", content: "# Study\n25m blocks" },
    ],
    new Date("2026-12-21T10:00:00Z"),
  );
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // Local file header signature
  assert.equal(view.getUint32(0, true), 0x04034b50);
  // End of central directory signature at tail (22 bytes)
  assert.equal(view.getUint32(zip.length - 22, true), 0x06054b50);
  // Entry count in EOCD
  assert.equal(view.getUint16(zip.length - 12, true), 2);
});

test("buildBackupManifest excludes API keys and reports record counts", () => {
  const manifest = buildBackupManifest(
    {
      profile: { name: "Test", role: "", context: "", goals: "", timezone: "Asia/Kolkata", onboarded: 1 },
      tasks: [{ id: "1" }],
      journal: [],
      messages: [],
      metrics: [{ id: "w" }, { id: "s" }],
      metricEntries: [{ id: "e1" }],
      memories: [{ id: "m1" }],
      aiConfigured: true,
      keyStorageReady: true,
    },
    new Date("2026-12-21T10:00:00Z"),
  );
  assert.equal(manifest.includes_api_key, false);
  assert.deepEqual(manifest.counts, {
    tasks: 1,
    journal: 0,
    messages: 0,
    metrics: 2,
    metric_entries: 1,
    memories: 1,
  });
  assert.equal(backupFilename(new Date("2026-12-21T10:00:00Z")), "daydesk-backup-2026-12-21.zip");
});

test("readBackupZip round-trips workspace.json and memory markdown files", async () => {
  const zip = buildZip([
    {
      name: "workspace.json",
      content: JSON.stringify({
        profile: { name: "Satya", timezone: "Asia/Kolkata" },
        tasks: [{ id: "t1", title: "Study" }],
        memories: [{ id: "m1", filename: "prefs.md", title: "Prefs" }],
      }),
    },
    { name: "memories/prefs.md", content: "# Prefs\nQuiet morning" },
  ]);
  const restored = await readBackupZip(zip);
  assert.equal(restored.profile.name, "Satya");
  assert.equal(restored.tasks.length, 1);
  assert.equal(restored.memories[0].content, "# Prefs\nQuiet morning");
});
