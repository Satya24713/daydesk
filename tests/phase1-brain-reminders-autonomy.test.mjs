import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { safeWorkspaceData } from "../lib/assistant-contract.ts";
import { memorySchema, reminderSchema } from "../lib/record-schemas.ts";
import { actionSchema } from "../lib/validation.ts";
import { DEFAULT_MODEL, HORIZONS, loadSavedModel } from "../lib/workspace-helpers.ts";

test("Brain area and Reminder schemas validate expected payloads", () => {
  const sol = memorySchema.parse({
    filename: "gradle-fix.md",
    title: "Gradle Cache Fix",
    area: "solution",
    summary: "How to fix broken gradle wrapper",
    content: "# Fix\nUse cached Gradle 8.14.3.",
    pinned: true,
  });
  assert.equal(sol.area, "solution");

  const rem = reminderSchema.parse({
    section: "Birthdays",
    title: "Mom's Birthday",
    notes: "Order cake",
    next_trigger_at: "2026-08-14T09:00:00Z",
    repeat_rule: "yearly",
    lead_time_mins: 60,
    enabled: true,
  });
  assert.equal(rem.section, "Birthdays");
  assert.equal(rem.repeat_rule, "yearly");

  assert.equal(
    actionSchema.safeParse({
      type: "reminder",
      section: "Birthdays",
      title: "Alex's Birthday",
      next_trigger_at: "2026-09-01T09:00",
      repeat_rule: "yearly",
    }).success,
    true,
  );
  assert.equal(
    actionSchema.safeParse({
      type: "reminder_update",
      id: "rem-1",
      enabled: false,
    }).success,
    true,
  );
  assert.equal(
    actionSchema.safeParse({
      type: "reminder_delete",
      id: "rem-1",
    }).success,
    true,
  );
});

test("safeWorkspaceData normalizes Brain area and Reminders list", () => {
  const ws = safeWorkspaceData({
    profile: { name: "Satya", timezone: "Asia/Kolkata", profile_md: "", onboarded: 1 },
    tasks: [],
    journal: [],
    messages: [],
    metrics: [],
    metricEntries: [],
    memories: [
      { id: "m1", filename: "a.md", title: "Note A", summary: "s" },
      { id: "m2", filename: "b.md", title: "Fix B", area: "solution", summary: "s", pinned: true },
    ],
    reminders: [
      {
        id: "r1",
        section: "Birthdays",
        title: "Mom's Birthday",
        notes: "",
        next_trigger_at: "2026-08-14T03:30:00Z",
        repeat_rule: "yearly",
        lead_time_mins: 0,
        enabled: true,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ],
    aiConfigured: true,
    keyStorageReady: true,
  });

  assert.equal(ws.memories[0].area, "note");
  assert.equal(ws.memories[1].area, "solution");
  assert.equal(ws.reminders.length, 1);
  assert.equal(ws.reminders[0].section, "Birthdays");
  assert.equal(ws.reminders[0].repeat_rule, "yearly");
});

test("Manual model selection eliminates legacy 'auto' default", () => {
  assert.notEqual(DEFAULT_MODEL.toLowerCase(), "auto");
  assert.equal(loadSavedModel(), DEFAULT_MODEL);
  assert.ok(HORIZONS.includes("reminders"));
});

test("Brain UI renders Markdown via AssistantMarkdown and Settings includes AI Autonomy", () => {
  const brainSrc = fs.readFileSync(path.resolve("components/product/memory-manager.tsx"), "utf8");
  assert.match(brainSrc, /AssistantMarkdown/);
  assert.match(brainSrc, /viewMode === "read"/);
  assert.match(brainSrc, /Solutions/);

  const settingsSrc = fs.readFileSync(path.resolve("components/product/settings-sheet.tsx"), "utf8");
  assert.match(settingsSrc, /SettingsAutonomyTab/);
  assert.match(settingsSrc, /AI Autonomy/);

  const upcomingSrc = fs.readFileSync(path.resolve("components/views/upcoming-view.tsx"), "utf8");
  assert.match(upcomingSrc, /RemindersPanel/);
  assert.match(upcomingSrc, /\["reminders", "Reminders"\]/);
});
