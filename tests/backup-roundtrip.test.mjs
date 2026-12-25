import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildBackupManifest, buildZip, readBackupZip } from "../lib/backup.ts";

test("export -> save .zip -> delete all data -> import .zip restores workspace cleanly", async () => {
  // 1. Seed initial workspace
  const store = {
    profile: {
      name: "Satya",
      role: "Student",
      context: "Semester 4",
      goals: "Stay consistent",
      profile_md: "## About Me\n- Role: Student\n- Semester 4\n\n## Daily Rhythm\n\n## Current Focus & Goals\n- Stay consistent\n\n## Preferences & Setup",
      timezone: "Asia/Kolkata",
      onboarded: 1,
    },
    tasks: [
      { id: "t1", title: "Finish physics", tag: "college", priority: "high", done: 0 },
      { id: "t2", title: "Morning run", tag: "health", priority: "normal", done: 1 },
    ],
    journal: [
      { id: "j1", body: "Productive morning", summary: "Good start", created_at: "2026-12-21T08:00:00Z" },
    ],
    messages: [],
    metrics: [
      { id: "water", title: "Water", type: "quantity", unit: "ml", goal: 2000 },
      { id: "weight", title: "Weight", type: "quantity", unit: "kg", goal: 68 },
    ],
    metricEntries: [
      { id: "e1", metric_id: "water", value: 750, recorded_at: "2026-12-21T09:00:00+05:30" },
      { id: "e2", metric_id: "weight", value: 71.4, recorded_at: "2026-12-21T07:00:00+05:30" },
    ],
    memories: [
      {
        id: "m1",
        filename: "study.md",
        title: "Study prefs",
        summary: "Pomodoro",
        content: "# Study\n25-min blocks.",
      },
    ],
  };

  // 2. Export to real .zip file on disk
  const tempFile = path.join(os.tmpdir(), `daydesk-roundtrip-${Date.now()}.zip`);
  try {
    const manifest = buildBackupManifest(store);
    const zipBytes = buildZip([
      { name: "manifest.json", content: JSON.stringify(manifest, null, 2) },
      { name: "workspace.json", content: JSON.stringify(store, null, 2) },
      ...store.memories.map((m) => ({ name: `memories/${m.filename}`, content: m.content })),
    ]);
    await fs.writeFile(tempFile, zipBytes);

    // 3. Delete all data inside the app
    const snapshot = structuredClone(store);
    store.tasks = [];
    store.journal = [];
    store.metrics = [];
    store.metricEntries = [];
    store.memories = [];
    assert.equal(store.tasks.length, 0);
    assert.equal(store.metrics.length, 0);
    assert.equal(store.metricEntries.length, 0);
    assert.equal(store.journal.length, 0);
    assert.equal(store.memories.length, 0);

    // 4. Read saved .zip back & import
    const diskBytes = new Uint8Array(await fs.readFile(tempFile));
    const restored = await readBackupZip(diskBytes);
    Object.assign(store, restored);

    // 5. Verify exact restoration
    assert.deepEqual(store.profile, snapshot.profile);
    assert.deepEqual(store.tasks, snapshot.tasks);
    assert.deepEqual(store.journal, snapshot.journal);
    assert.deepEqual(store.metrics, snapshot.metrics);
    assert.deepEqual(store.metricEntries, snapshot.metricEntries);
    assert.deepEqual(store.memories, snapshot.memories);
    assert.equal(store.memories[0].content, "# Study\n25-min blocks.");
  } finally {
    await fs.unlink(tempFile).catch(() => {});
  }
});

test("readBackupZip rejects invalid zip and missing workspace.json", async () => {
  await assert.rejects(
    () => readBackupZip(new TextEncoder().encode("not a zip")),
    /not a valid \.zip/,
  );
  const badZip = buildZip([{ name: "manifest.json", content: "{}" }]);
  await assert.rejects(
    () => readBackupZip(badZip),
    /missing workspace\.json/,
  );
});

test("live preview server export -> delete all -> import restores exact data", async () => {
  const BASE = "http://127.0.0.1:4173";
  const alive = await fetch(`${BASE}/api/workspace`).then((r) => r.ok, () => false);
  if (!alive) return; // skip when preview server isn't running

  const req = async (p, method = "GET", body) => {
    const res = await fetch(`${BASE}${p}`, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    assert.equal(res.ok, true, `${method} ${p} failed: ${res.status} ${JSON.stringify(json)}`);
    return json;
  };

  // 1. Export
  const before = await req("/api/workspace");
  const fullMemories = await Promise.all(
    before.memories.map((m) => req(`/api/memories/${m.id}`)),
  );
  const zipBytes = buildZip([
    { name: "manifest.json", content: JSON.stringify(buildBackupManifest(before), null, 2) },
    { name: "workspace.json", content: JSON.stringify({ ...before, memories: fullMemories }, null, 2) },
    ...fullMemories.map((m) => ({ name: `memories/${m.filename}`, content: m.content ?? "" })),
  ]);
  const tempFile = path.join(os.tmpdir(), `daydesk-live-${Date.now()}.zip`);

  try {
    await fs.writeFile(tempFile, zipBytes);

    // 2. Delete all data inside the live app
    for (const t of before.tasks) await req(`/api/tasks/${t.id}`, "DELETE");
    for (const m of before.metrics) await req(`/api/metrics/${m.id}`, "DELETE");
    for (const mem of before.memories) await req(`/api/memories/${mem.id}`, "DELETE");
    const wiped = await req("/api/workspace");
    assert.equal(wiped.tasks.length, 0);
    assert.equal(wiped.metrics.length, 0);
    assert.equal(wiped.metricEntries.length, 0);
    assert.equal(wiped.memories.length, 0);

    // 3. Read saved .zip back & import into live app
    const diskBytes = new Uint8Array(await fs.readFile(tempFile));
    const payload = await readBackupZip(diskBytes);
    await req("/api/backup/import", "POST", payload);

    // 4. Verify exact restoration
    const after = await req("/api/workspace");
    const afterMemories = await Promise.all(
      after.memories.map((m) => req(`/api/memories/${m.id}`)),
    );
    assert.equal(after.tasks.length, before.tasks.length);
    assert.equal(after.metrics.length, before.metrics.length);
    assert.equal(after.metricEntries.length, before.metricEntries.length);
    assert.equal(after.memories.length, fullMemories.length);
    assert.deepEqual(after.tasks.map((t) => t.id), before.tasks.map((t) => t.id));
    assert.deepEqual(after.metrics.map((m) => m.id), before.metrics.map((m) => m.id));
    assert.deepEqual(after.metricEntries.map((e) => e.id), before.metricEntries.map((e) => e.id));
    assert.equal(afterMemories[0].content, fullMemories[0].content);
  } finally {
    await fs.unlink(tempFile).catch(() => {});
  }
});
