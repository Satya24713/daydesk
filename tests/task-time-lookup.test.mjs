import test from "node:test";
import assert from "node:assert/strict";
import { taskTimeReply } from "../lib/task-time-lookup.ts";

const task = { title: "Call Raj Bhai", due_at: "2026-10-02T13:30:00Z", done: false };

test("The screenshot's task-time question returns the saved 7 PM India clock", () => {
  for (const zone of ["Asia/Kolkata", "Asia/Calcutta"]) {
    const saved = structuredClone(task);
    const reply = taskTimeReply("Upcoming tasks call Raj Bhai timing !", [task], zone);
    assert.match(reply, /Friday, October 2, 2026 at 7:00 PM/);
    assert.ok(!reply.includes("1:30 PM"));
    assert.deepEqual(task, saved);
    assert.match(taskTimeReply('What time is my task "Call Raj Bhai" scheduled for?', [task], zone), /7:00 PM/);
    assert.match(taskTimeReply('Could you tell me what time is Call Raj Bhai?', [task], zone), /7:00 PM/);
    assert.match(taskTimeReply('Please show me the timing of Call Raj Bhai', [task], zone), /7:00 PM/);
  }
});

test("Replies follow updated saved values and local date boundaries", () => {
  assert.match(taskTimeReply("Call Raj Bhai timing", [{ ...task, due_at: "2026-10-02T08:00:00Z" }], "Asia/Kolkata"), /1:30 PM/);
  assert.match(taskTimeReply("Call Raj Bhai timing", [{ ...task, due_at: "2026-10-02T19:00:00+05:30" }], "Asia/Kolkata"), /7:00 PM/);
  const late = taskTimeReply("When is Call Raj Bhai?", [{ ...task, due_at: "2026-10-02T23:30:00Z" }], "Asia/Kolkata");
  assert.match(late, /Saturday, October 3, 2026 at 5:00 AM/);
  assert.match(taskTimeReply("Call Raj Bhai timing", [task], "America/New_York"), /9:30 AM/);
});

test("Only one exact pending task can produce a direct time reply", () => {
  assert.equal(taskTimeReply("Raj timing", [task], "Asia/Kolkata"), null);
  assert.equal(taskTimeReply("Call Raj Bhai timing", [{ ...task, done: 1 }], "Asia/Kolkata"), null);
  assert.equal(taskTimeReply("Call Raj Bhai timing", [task, { ...task, due_at: null }], "Asia/Kolkata"), null);
  assert.equal(taskTimeReply("Call Raj Bhai timing", [task, { ...task, title: "Call Raj" }], "Asia/Kolkata"), null);
  assert.match(taskTimeReply("Call Raj Bhai timing", [task, { ...task, done: true }], "Asia/Kolkata"), /7:00 PM/);
  assert.match(taskTimeReply("Call Raj Bhai timing", [{ ...task, due_at: null }], "Asia/Kolkata"), /does not have a scheduled time/);
  assert.equal(taskTimeReply("Call Raj Bhai timing", [{ ...task, due_at: "not a date" }], "Asia/Kolkata"), null);
});

test("Editing, compound, timezone-qualified and unrelated questions remain with the AI", () => {
  for (const message of [
    "Move Call Raj Bhai time to 8 PM", "Change Call Raj Bhai timing", "Cancel Call Raj Bhai timing",
    "What time is Call Raj Bhai in UTC?", "Call Raj Bhai timing in London", "Call Raj Bhai timing tomorrow",
    "Call Raj Bhai timing and show my tasks", "Call Raj Bhai timing and add a task", "Call Raj Bhai",
    "What time is Call Raj Bhai? Show my upcoming tasks.", "Call Raj Bhai timing! Could you show my tasks?",
    "Don't call Raj Bhai on time", "Is Call Raj Bhai urgent?",
  ]) assert.equal(taskTimeReply(message, [task], "Asia/Kolkata"), null, message);
});
