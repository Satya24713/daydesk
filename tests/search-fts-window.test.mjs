import test from "node:test";
import assert from "node:assert/strict";
import { safeWorkspaceData } from "../lib/assistant-contract.ts";
import {
  buildSearchIndex,
  mergeSearchResults,
  querySearchIndex,
  sanitizeFtsQuery,
} from "../lib/search-index.ts";

test("sanitizeFtsQuery strips FTS operators and adds prefix wildcards", () => {
  assert.equal(sanitizeFtsQuery(""), "");
  assert.equal(sanitizeFtsQuery("   ***()\"^  "), "");
  assert.equal(sanitizeFtsQuery("read book"), "read* book*");
  assert.equal(sanitizeFtsQuery("task: \"physics\" AND NOT math"), "task* physics* math*");
  assert.equal(sanitizeFtsQuery("cafe-latte NEAR 2026"), "cafe* latte* 2026*");
  assert.equal(sanitizeFtsQuery("or and not near"), "");
});

test("mergeSearchResults deduplicates local matches and appends archived remote matches", () => {
  const now = new Date("2026-12-23T10:00:00.000Z");
  const tz = "Asia/Kolkata";
  const localTasks = [
    {
      id: "t-local",
      title: "Buy milk",
      notes: "",
      tag: "errands",
      kind: "task",
      priority: "normal",
      due_at: null,
      done: 0,
      completed_at: null,
      created_at: "2026-12-22T10:00:00.000Z",
      updated_at: "2026-12-22T10:00:00.000Z",
    },
  ];
  const localJournal = [
    {
      id: "j-local",
      body: "Milk run notes",
      summary: "Errands",
      created_at: "2026-12-21T10:00:00.000Z",
    },
  ];
  const index = buildSearchIndex(localTasks, localJournal, [], tz, now);
  const local = querySearchIndex(index, "milk", "all");

  const merged = mergeSearchResults(
    local,
    {
      tasks: [
        { ...localTasks[0], title: "Duplicate should be skipped" },
        {
          id: "t-archived",
          title: "Milk delivery setup",
          notes: "Old archived task",
          tag: "home",
          kind: "task",
          priority: "low",
          due_at: null,
          done: true,
          completed_at: "2026-10-01T10:00:00.000Z",
          created_at: "2026-09-20T10:00:00.000Z",
          updated_at: "2026-10-01T10:00:00.000Z",
        },
      ],
      notes: [
        { ...localJournal[0], body: "Duplicate note" },
        {
          id: "j-old",
          body: "Old reflection about milk farm trip",
          summary: null,
          created_at: "2026-05-10T10:00:00.000Z",
        },
      ],
    },
    "all",
    tz,
    now,
  );

  assert.deepEqual(
    merged.tasks.map((r) => r.task.id),
    ["t-local", "t-archived"],
  );
  assert.equal(merged.tasks[1].task.done, 1);
  assert.deepEqual(
    merged.notes.map((r) => r.note.id),
    ["j-local", "j-old"],
  );
  assert.equal(merged.total, 4);

  const taskOnly = mergeSearchResults(
    querySearchIndex(index, "milk", "task"),
    {
      tasks: [{ id: "t-archived", title: "Archived milk task", done: true }],
      notes: [{ id: "j-old", body: "Should be ignored" }],
    },
    "task",
    tz,
    now,
  );
  assert.equal(taskOnly.tasks.length, 2);
  assert.equal(taskOnly.notes.length, 0);
  assert.equal(taskOnly.memories.length, 0);
});

test("mergeSearchResults merges remote Brain memories, deduplicates, and honors brain scope", () => {
  const now = new Date("2026-12-26T10:00:00.000Z");
  const tz = "Asia/Kolkata";
  const localMemories = [
    {
      id: "m-local",
      title: "Morning Cardio",
      filename: "morning-cardio.md",
      summary: "Park sprints and incline walks",
      area: "note",
      pinned: false,
      updated_at: "2026-12-26T09:00:00.000Z",
    },
  ];
  const index = buildSearchIndex([], [], [], tz, now, localMemories);
  const localAll = querySearchIndex(index, "cardio", "all");
  const merged = mergeSearchResults(
    localAll,
    {
      memories: [
        { ...localMemories[0], title: "Duplicate should be skipped" },
        {
          id: "m-remote",
          title: "Running Recovery Plan",
          filename: "running-recovery.md",
          summary: "Mobility and stretching",
          area: "solution",
          pinned: true,
          matched_snippet: "Stretch calves after aerobic pacing",
          updated_at: "2026-12-25T09:00:00.000Z",
        },
      ],
    },
    "all",
    tz,
    now,
  );
  assert.deepEqual(
    merged.memories.map((r) => r.memory.id),
    ["m-local", "m-remote"],
  );
  assert.equal(merged.memories[1].memory.area, "solution");
  assert.equal(merged.memories[1].snippet, "Stretch calves after aerobic pacing");
  assert.equal(merged.total, 2);

  const brainOnly = mergeSearchResults(
    querySearchIndex(index, "cardio", "brain"),
    {
      tasks: [{ id: "t-1", title: "Cardio task", done: false }],
      notes: [{ id: "j-1", body: "Cardio note" }],
      memories: [{ id: "m-remote", title: "Cardio fix", area: "solution" }],
    },
    "brain",
    tz,
    now,
  );
  assert.equal(brainOnly.tasks.length, 0);
  assert.equal(brainOnly.notes.length, 0);
  assert.equal(brainOnly.memories.length, 2);
});

test("safeWorkspaceData preserves valid windowMeta and ignores malformed windowMeta", () => {
  const withMeta = safeWorkspaceData({
    profile: { name: "Satya", timezone: "Asia/Kolkata", onboarded: true },
    windowMeta: {
      archivedTaskCount: 12,
      totalJournalCount: 84,
      metricEntriesWindowDays: 35,
    },
  });
  assert.deepEqual(withMeta.windowMeta, {
    archivedTaskCount: 12,
    totalJournalCount: 84,
    metricEntriesWindowDays: 35,
  });

  const withNegative = safeWorkspaceData({
    profile: { name: "Satya", timezone: "Asia/Kolkata", onboarded: true },
    windowMeta: {
      archivedTaskCount: -3,
      totalJournalCount: 40.9,
      metricEntriesWindowDays: 35,
    },
  });
  assert.deepEqual(withNegative.windowMeta, {
    archivedTaskCount: 0,
    totalJournalCount: 40,
    metricEntriesWindowDays: 35,
  });

  const withInvalid = safeWorkspaceData({
    profile: { name: "Satya", timezone: "Asia/Kolkata", onboarded: true },
    windowMeta: {
      archivedTaskCount: "12",
      totalJournalCount: 84,
      metricEntriesWindowDays: 35,
    },
  });
  assert.equal("windowMeta" in withInvalid, false);
});
