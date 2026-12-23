import test from "node:test";
import assert from "node:assert/strict";
import { buildZip, parseZip, readBackupZip } from "../lib/backup.ts";
import { createReplyStreamParser, partialReply } from "../lib/assistant-stream.ts";
import { buildSearchIndex, querySearchIndex } from "../lib/search-index.ts";
import { computeAllTagColors, tagColors } from "../lib/task-display.ts";
import { zonedDateTime } from "../lib/assistant-time.ts";
import { animateSpring } from "../lib/spring.ts";
import { buildDistribution } from "../lib/tracker-helpers.ts";

test("backup: neutralizes multi-pass Zip Slip and rejects CRC-32 tampering", async () => {
  const zip = buildZip([
    { name: "....//memories/evil.md", content: "secret" },
    { name: "../../memories/clean.md", content: "ok" },
    { name: "workspace.json", content: JSON.stringify({ tasks: [], memories: [{ id: "m1", filename: "../evil.md" }] }) },
  ]);
  const files = await parseZip(zip);
  for (const key of files.keys()) {
    assert.ok(!key.split("/").includes(".."), `path traversal segment leaked: ${key}`);
  }
  assert.ok(!files.has("../memories/evil.md"), "must not allow ../ path traversal");
  assert.ok(files.has("memories/clean.md"), "normalized safe path retained");

  const restored = await readBackupZip(zip);
  assert.equal(restored.memories[0].content, undefined, "invalid memory filename must not load content");

  // Flip a byte inside the stored payload to break CRC-32
  const tampered = new Uint8Array(zip);
  const idx = tampered.findIndex((_, i) =>
    tampered[i] === 115 && tampered[i + 1] === 101 && tampered[i + 2] === 99, // "sec"
  );
  assert.ok(idx >= 0);
  tampered[idx] ^= 0xff;
  await assert.rejects(parseZip(tampered), /integrity check/i);
});

test("assistant-stream: incremental parser handles chunked escapes, emojis, and invalid \\u without blanking", () => {
  const parser = createReplyStreamParser();
  const payload = '{"reply":"Hello \\"world\\" \\uD83D\\uDE00\\nNext line","actions":[]}';
  let last = "";
  for (let i = 0; i < payload.length; i += 2) {
    const next = parser.push(payload.slice(i, i + 2));
    assert.ok(next.length >= last.length, "streamed reply must be monotonic");
    last = next;
  }
  assert.equal(last, 'Hello "world" 😀\nNext line');

  // Invalid \\uXXXX must stop decoding cleanly without wiping prior decoded text
  const p2 = createReplyStreamParser();
  assert.equal(p2.push('{"reply":"Keep this '), "Keep this ");
  assert.equal(p2.push('\\uZZZZ'), "Keep this ");
  assert.equal(partialReply('{"reply":"Hi\\nThere"}'), "Hi\nThere");
});

test("search-index: supports Damerau-Levenshtein transpositions and scoped fallback", () => {
  const now = new Date("2026-12-23T12:00:00Z");
  const tasks = Array.from({ length: 15 }, (_, i) => ({
    id: `t${i}`,
    title: `Project task ${i}`,
    notes: "",
    tag: "work",
    kind: "task",
    priority: "normal",
    done: 0,
    due_at: null,
    completed_at: null,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  }));
  const journal = [
    {
      id: "j1",
      body: "Reflection on project architecture",
      summary: "Project reflection",
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    },
  ];
  const index = buildSearchIndex(tasks, journal, [], "Asia/Kolkata", now);

  // Transposition typo: "taks" -> "task" (1 Damerau-Levenshtein edit)
  const typoRes = querySearchIndex(index, "taks", "task");
  assert.ok(typoRes.tasks.length > 0, "single transposition typo should match tasks");

  // Scoped note search must not be suppressed by 15 matching tasks
  const noteRes = querySearchIndex(index, "projcet", "note");
  assert.equal(noteRes.notes.length, 1, "scoped note fuzzy fallback must run despite >12 task matches");
});

test("task-display: single-pass computeAllTagColors matches tagColors deterministically", () => {
  const tags = ["study", "college", "fitness", "health", "work", "personal"];
  const map = computeAllTagColors(tags);
  assert.equal(map.size, tags.length);
  for (const tag of tags) {
    assert.deepEqual(tagColors(tag, tags), map.get(tag));
  }
});

test("assistant-time: zonedDateTime guards invalid dates without throwing RangeError", () => {
  assert.equal(zonedDateTime("not-a-date", "Asia/Kolkata"), "");
  assert.ok(zonedDateTime("2026-12-23T13:30:00Z", "Asia/Kolkata").startsWith("2026-12-23T19:00:00+05:30"));
});

test("spring: invalid mass or damping settles immediately instead of looping infinitely", () => {
  let finalValue = 0;
  let completed = false;
  animateSpring({
    from: 0,
    to: 100,
    stiffness: 400,
    damping: 0,
    mass: 0,
    onUpdate: (v) => { finalValue = v; },
    onComplete: () => { completed = true; },
  });
  assert.equal(finalValue, 100);
  assert.equal(completed, true);
});

test("tracker-helpers: single-pass buildDistribution buckets accurately", () => {
  const entries = [0, 2, 4, 6, 8, 10].map((value, i) => ({
    id: `e${i}`,
    metric_id: "m1",
    value,
    recorded_at: "2026-12-23T10:00:00Z",
    end_at: null,
    notes: "",
    tags: "",
  }));
  const bins = buildDistribution(entries);
  assert.equal(bins.length, 5);
  assert.equal(bins.reduce((s, b) => s + b.count, 0), entries.length);
});
