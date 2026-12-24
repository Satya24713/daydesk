import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSearchIndex,
  getHighlightRanges,
  querySearchIndex,
} from "../lib/search-index.ts";
import { entryControlForMetric } from "../lib/tracker-entry-controls.ts";
import { buildZip, parseZip } from "../lib/backup.ts";

test("querySearchIndex supports exact, prefix, fuzzy typo, and scoped queries", () => {
  const now = new Date("2026-12-23T10:00:00.000Z");
  const tz = "Asia/Kolkata";
  const tasks = [
    {
      id: "t-1",
      title: "Prepare chemistry lab report",
      notes: "Titration data and error bars",
      tag: "study",
      kind: "task",
      priority: "high",
      due_at: "2026-12-24T09:00:00.000Z",
      done: 0,
      completed_at: null,
      created_at: "2026-12-22T08:00:00.000Z",
      updated_at: "2026-12-22T08:00:00.000Z",
    },
    {
      id: "t-2",
      title: "Buy groceries",
      notes: "Spinach and oats",
      tag: "home",
      kind: "task",
      priority: "normal",
      due_at: null,
      done: 0,
      completed_at: null,
      created_at: "2026-12-22T08:00:00.000Z",
      updated_at: "2026-12-22T08:00:00.000Z",
    },
  ];
  const notes = [
    {
      id: "n-1",
      body: "Reviewed organic chemistry notes before sleep.",
      summary: "Chemistry study log",
      created_at: "2026-12-22T20:00:00.000Z",
    },
  ];
  const index = buildSearchIndex(tasks, notes, [], tz, now);

  // Prefix search across all scopes
  const prefixRes = querySearchIndex(index, "chem", "all");
  assert.equal(prefixRes.tasks.length, 1);
  assert.equal(prefixRes.tasks[0].task.id, "t-1");
  assert.equal(prefixRes.notes.length, 1);
  assert.equal(prefixRes.notes[0].note.id, "n-1");

  // Single-character typo fuzzy match ("chemstry" -> "chemistry")
  const fuzzyRes = querySearchIndex(index, "chemstry", "task");
  assert.equal(fuzzyRes.tasks.length, 1);
  assert.equal(fuzzyRes.tasks[0].task.id, "t-1");
  assert.equal(fuzzyRes.notes.length, 0);

  // Highlight ranges match token substring cleanly
  const ranges = getHighlightRanges("Prepare chemistry lab report", "chem");
  assert.deepEqual(ranges, [[8, 12]]);
});

test("entryControlForMetric returns calibrated controls across metric types and units", () => {
  const base = {
    id: "m-1",
    title: "Metric",
    type: "quantity",
    unit: "",
    goal: null,
    frequency: "daily",
    aggregation: "sum",
    icon: null,
    category: null,
    pinned: 0,
    created_at: "2026-12-23T00:00:00.000Z",
    updated_at: "2026-12-23T00:00:00.000Z",
  };

  const yesNo = entryControlForMetric({ ...base, type: "yes_no", title: "Meditate" });
  assert.equal(yesNo.kind, "yes_no");

  const score = entryControlForMetric({ ...base, type: "score", title: "Mood", goal: 9 });
  assert.equal(score.kind, "score");
  assert.equal(score.max, 9);

  const duration = entryControlForMetric({ ...base, type: "duration", unit: "min", goal: 45 });
  assert.equal(duration.kind, "ruler");
  assert.ok(duration.chips.values.length >= 3);

  const waterMl = entryControlForMetric({ ...base, type: "quantity", unit: "ml", goal: 2500 });
  assert.equal(waterMl.kind, "ruler");
  assert.ok(waterMl.ruler.max >= 500);
  assert.ok(waterMl.chips.values.some((v) => v === 250 || v === 500));

  const distanceKm = entryControlForMetric({ ...base, type: "quantity", unit: "km", goal: 10 });
  assert.equal(distanceKm.kind, "ruler");
  assert.ok(distanceKm.ruler.step > 0 && distanceKm.ruler.step <= 1);
});

test("buildZip and parseZip roundtrip entries and reject corrupt or unsafe archives", async () => {
  const dec = new TextDecoder();
  const payload = JSON.stringify({ hello: "daydesk", count: 42 });
  const zipBytes = buildZip([
    { name: "manifest.json", content: payload },
    { name: "memories/note.md", content: "# Title\nBody text" },
  ]);

  const parsed = await parseZip(zipBytes);
  assert.equal(parsed.size, 2);
  assert.equal(dec.decode(parsed.get("manifest.json")), payload);
  assert.equal(dec.decode(parsed.get("memories/note.md")), "# Title\nBody text");

  // Reject truncated / invalid zip
  await assert.rejects(() => parseZip(new Uint8Array([1, 2, 3, 4])), /zip|archive|corrupt|invalid|end/i);

  // Neutralize path traversal entry names cleanly
  const evilZip = buildZip([{ name: "../escape.txt", content: "bad" }]);
  const evilParsed = await parseZip(evilZip);
  assert.equal(evilParsed.has("../escape.txt"), false);
  assert.equal(dec.decode(evilParsed.get("escape.txt")), "bad");
});
