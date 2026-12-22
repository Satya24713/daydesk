import test from "node:test";
import assert from "node:assert/strict";
import { StreamChannel, smoothRevealIndex } from "../lib/stream-channel.ts";

test("StreamChannel notifies subscribers for thinking and reply updates without leaking stale state", () => {
  const channel = new StreamChannel();
  let calls = 0;
  const unsub = channel.subscribe(() => {
    calls++;
  });

  channel.start();
  channel.appendThinking("Checking schedule...");
  channel.appendThinking(" looks clear.");
  channel.setReply("Today looks light.");

  const snap = channel.getSnapshot();
  assert.equal(snap.active, true);
  assert.equal(snap.thinking, "Checking schedule... looks clear.");
  assert.equal(snap.reply, "Today looks light.");
  assert.equal(snap.hasProgress, true);
  assert.equal(calls, 4);

  channel.finish();
  assert.equal(channel.getSnapshot().active, false);
  assert.equal(channel.getSnapshot().reply, "");
  assert.equal(channel.getSnapshot().thinking, "");
  unsub();
});

test("smoothRevealIndex paces around 100 chars/sec, catches up on bursts, and never splits emojis", () => {
  const text = "Hello 😀 world!".repeat(20);
  const step = smoothRevealIndex(0, text.length, 16, text, 100);
  assert.ok(step >= 1 && step <= 25);

  // Surrogate pair boundary check: index 6 is high surrogate of 😀.
  const emojiText = "Hello 😀 world";
  const afterEmoji = smoothRevealIndex(5.9, emojiText.length, 10, emojiText, 100);
  assert.notEqual(Math.floor(afterEmoji), 7); // lands cleanly past pair or before it
});
