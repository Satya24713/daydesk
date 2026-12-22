import test from "node:test";
import assert from "node:assert/strict";
import { assistantTimeContext, localizeTaskTimes, preserveRequestedTaskTime, zonedDateTime } from "../lib/assistant-time.ts";
import { readProposal } from "../lib/assistant-contract.ts";
import { formatDue } from "../lib/dates.ts";

test("Planning gets actual local send date and current clock in both India timezone aliases", () => {
  for (const timezone of ["Asia/Kolkata", "Asia/Calcutta"]) {
    const context = assistantTimeContext({ sent_at: "2026-09-30T18:29:59.500Z", timezone }, undefined, new Date("2026-09-30T18:31:00Z"));
    assert.equal(context.message_sent_at, "2026-09-30T18:29:59.500Z");
    assert.equal(context.message_local_datetime, "2026-09-30T23:59:59+05:30");
    assert.equal(context.message_local_date, "2026-09-30");
    assert.equal(context.current_local_datetime, "2026-10-01T00:01:00+05:30");
    assert.equal(context.now, "2026-09-30T18:31:00.000Z");
  }
});

test("Local clocks use the selected planning timezone and its date-specific offset", () => {
  assert.equal(zonedDateTime("2026-01-15T12:00:00Z", "America/New_York"), "2026-01-15T07:00:00-05:00");
  assert.equal(zonedDateTime("2026-07-15T12:00:00Z", "America/New_York"), "2026-07-15T08:00:00-04:00");
  assert.equal(zonedDateTime("2026-09-30T12:00:00Z", "Asia/Kathmandu"), "2026-09-30T17:45:00+05:45");
  assert.equal(zonedDateTime("2026-09-30T12:00:00Z", "UTC"), "2026-09-30T12:00:00+00:00");
  const now = new Date("2026-09-30T08:00:00Z");
  assert.equal(assistantTimeContext({}, "Asia/Calcutta", now).message_local_datetime, "2026-09-30T13:30:00+05:30");
  assert.equal(assistantTimeContext({ timezone: "invalid" }, undefined, now).timezone, "Asia/Kolkata");
});

test("Saved workspace timezone wins over a different request timezone, matching Upcoming", () => {
  const now = new Date("2026-10-02T13:30:00Z");
  const planning = assistantTimeContext({ timezone: "UTC" }, "Asia/Kolkata", now);
  assert.equal(planning.timezone, "Asia/Kolkata");
  assert.equal(planning.current_local_datetime, "2026-10-02T19:00:00+05:30");
  assert.equal(planning.message_local_datetime, "2026-10-02T19:00:00+05:30");
  const requestFallback = assistantTimeContext({ timezone: "America/New_York" }, undefined, now);
  assert.equal(requestFallback.timezone, "America/New_York");
  assert.equal(requestFallback.current_local_datetime, "2026-10-02T09:30:00-04:00");
});

test("Saved Raj Bhai task at 13:30 UTC has an authoritative 7 PM India clock for timing lookups", () => {
  const saved = [{ id: "raj", title: "Call Raj Bhai", due_at: "2026-10-02T13:30:00.000Z", done: 0 }];
  const original = structuredClone(saved);
  for (const timezone of ["Asia/Kolkata", "Asia/Calcutta"]) {
    const task = localizeTaskTimes(saved, timezone)[0];
    assert.equal(task.due_at, "2026-10-02T13:30:00.000Z");
    assert.equal(task.due_at_local, "2026-10-02T19:00:00+05:30");
    assert.equal(task.due_date_local, "2026-10-02");
    assert.equal(task.due_time_local, "7:00 PM");
    assert.deepEqual(saved, original);
  }
});

test("Saved task local dates follow timezone boundaries and date-specific daylight saving offsets", () => {
  const saved = [{ id: "midnight", due_at: "2026-10-02T20:00:00Z" }];
  const india = localizeTaskTimes(saved, "Asia/Kolkata")[0];
  assert.equal(india.due_date_local, "2026-10-03");
  assert.equal(india.due_time_local, "1:30 AM");
  assert.equal(india.due_at_local, "2026-10-03T01:30:00+05:30");
  const west = localizeTaskTimes([{ due_at: "2026-10-02T01:00:00Z" }], "America/New_York")[0];
  assert.equal(west.due_date_local, "2026-10-01");
  assert.equal(west.due_time_local, "9:00 PM");
  assert.equal(west.due_at_local, "2026-10-01T21:00:00-04:00");
  assert.equal(localizeTaskTimes([{ due_at: "2026-01-15T12:00:00Z" }], "America/New_York")[0].due_at_local, "2026-01-15T07:00:00-05:00");
});

test("Undated or unreadable saved tasks receive no invented local date or time", () => {
  const records = [{ due_at: null }, {}, { due_at: "invalid" }, { due_at: 123 }];
  const original = structuredClone(records);
  for (const task of localizeTaskTimes(records, "Asia/Kolkata")) {
    assert.equal(task.due_at_local, null);
    assert.equal(task.due_date_local, null);
    assert.equal(task.due_time_local, null);
  }
  assert.deepEqual(records, original);
});

test("1:30 PM request is preserved when the model labels the local clock as UTC", () => {
  const message = "Your next task today is to call Raj Bhai at 1:30 PM.";
  for (const timezone of ["Asia/Kolkata", "Asia/Calcutta"]) {
    const proposed = readProposal([{ type: "task", title: "Call Raj Bhai", due_at: "2026-09-30T13:30:00Z" }]).actions;
    const original = structuredClone(proposed);
    const corrected = preserveRequestedTaskTime(proposed, message, timezone);
    assert.equal(corrected[0].due_at, "2026-09-30T08:00:00.000Z");
    assert.equal(zonedDateTime(corrected[0].due_at, timezone), "2026-09-30T13:30:00+05:30");
    assert.match(formatDue(corrected[0].due_at, timezone), /1:30 PM/);
    assert.deepEqual(proposed, original);
    assert.deepEqual(readProposal(corrected).actions, corrected);
  }
});

test("Correct offset timestamps and explicit dates remain intact", () => {
  const correct = readProposal([{ type: "task", title: "Call Raj Bhai", due_at: "2026-10-02T13:30:00+05:30" }]).actions;
  assert.equal(preserveRequestedTaskTime(correct, "On October 2, call Raj Bhai at 1:30 PM", "Asia/Kolkata"), correct);
  const mistaken = [{ type: "task_update", id: "call", due_at: "2026-10-02T13:30:00Z" }];
  assert.equal(preserveRequestedTaskTime(mistaken, "On October 2, call Raj Bhai at 1:30 PM", "Asia/Kolkata")[0].due_at, "2026-10-02T08:00:00.000Z");
  assert.equal(preserveRequestedTaskTime(mistaken, "Call Raj Bhai at 1:30 PM", "America/New_York")[0].due_at, "2026-10-02T17:30:00.000Z");
});

test("Ambiguous requests, named zones, multiple tasks and other record timestamps are never rewritten", () => {
  const action = [{ type: "task", title: "Call Raj Bhai", due_at: "2026-09-30T13:30:00Z" }];
  for (const message of [
    "Call Raj Bhai at 1:30 PM UTC", "Using GMT, call Raj Bhai at 1:30 PM",
    "In London, call Raj Bhai at 1:30 PM", "Call Raj Bhai at 1:30 PM London time",
    "Using America/New_York, call Raj Bhai at 1:30 PM", "Call Raj Bhai at 1:30 PM +00:00",
    "Call Raj Bhai at 1:30 PM or 2:30 PM", "At 10:00, prepare to call Raj Bhai at 1:30 PM",
    "Do not call Raj Bhai at 1:30 PM", "Call Raj Bhai before 1:30 PM", "Call Raj Bhai at 13:30",
  ]) assert.equal(preserveRequestedTaskTime(action, message, "Asia/Kolkata"), action, message);
  const many = [...action, { ...action[0], title: "Call Sam" }];
  assert.equal(preserveRequestedTaskTime(many, "Call Raj Bhai at 1:30 PM", "Asia/Kolkata"), many);
  const entry = [{ type: "metric_entry", metric_id: "sleep", value: 7, recorded_at: "2026-09-30T13:30:00Z" }];
  assert.equal(preserveRequestedTaskTime(entry, "Log sleep at 1:30 PM", "Asia/Kolkata"), entry);
});

test("Clock safeguard does not guess repeated or nonexistent daylight-saving times", () => {
  const repeated = [{ type: "task", title: "Call", due_at: "2026-11-01T01:30:00Z" }];
  assert.equal(preserveRequestedTaskTime(repeated, "Call at 1:30 AM", "America/New_York"), repeated);
  const missing = [{ type: "task", title: "Call", due_at: "2026-03-08T02:30:00Z" }];
  assert.equal(preserveRequestedTaskTime(missing, "Call at 2:30 AM", "America/New_York"), missing);
});
