import test from "node:test";
import assert from "node:assert/strict";
import {
  animateSpring,
  SHEET_SNAP_SPRING,
  SHEET_DISMISS_SPRING,
} from "../lib/spring.ts";
import {
  captureMorphOrigin,
  consumeMorphOrigin,
} from "../lib/shared-transition.ts";

function installFakeRaf() {
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;
  let nextId = 1;
  let now = 0;
  const queue = new Map();

  globalThis.requestAnimationFrame = (cb) => {
    const id = nextId++;
    queue.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    queue.delete(id);
  };

  function flushFrames(count, stepMs = 16) {
    for (let i = 0; i < count; i++) {
      now += stepMs;
      const pending = Array.from(queue.entries());
      queue.clear();
      for (const [, cb] of pending) {
        cb(now);
      }
      if (queue.size === 0) break;
    }
  }

  function restore() {
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancel;
  }

  return { flushFrames, restore };
}

test("animateSpring converges to target value with preset configs", () => {
  const raf = installFakeRaf();
  try {
    const updates = [];
    let completed = false;
    animateSpring({
      from: 200,
      to: 0,
      velocity: -100,
      ...SHEET_SNAP_SPRING,
      onUpdate: (v) => updates.push(v),
      onComplete: () => {
        completed = true;
      },
    });
    raf.flushFrames(120, 16);
    assert.equal(completed, true);
    assert.equal(updates.at(-1), 0);
    assert.ok(updates.length > 2);

    const dismissUpdates = [];
    let dismissDone = false;
    animateSpring({
      from: 100,
      to: 600,
      velocity: 800,
      ...SHEET_DISMISS_SPRING,
      onUpdate: (v) => dismissUpdates.push(v),
      onComplete: () => {
        dismissDone = true;
      },
    });
    raf.flushFrames(120, 16);
    assert.equal(dismissDone, true);
    assert.equal(dismissUpdates.at(-1), 600);
  } finally {
    raf.restore();
  }
});

test("animateSpring cancel stops in-flight updates immediately", () => {
  const raf = installFakeRaf();
  try {
    const updates = [];
    let completed = false;
    const handle = animateSpring({
      from: 300,
      to: 0,
      ...SHEET_SNAP_SPRING,
      onUpdate: (v) => updates.push(v),
      onComplete: () => {
        completed = true;
      },
    });

    raf.flushFrames(3, 16);
    const countBeforeCancel = updates.length;
    assert.ok(countBeforeCancel > 0);
    assert.equal(completed, false);

    handle.cancel();
    raf.flushFrames(60, 16);
    assert.equal(updates.length, countBeforeCancel);
    assert.equal(completed, false);
  } finally {
    raf.restore();
  }
});

test("captureMorphOrigin and consumeMorphOrigin store, clear, and expire after 600ms", () => {
  const prevNow = Date.now;
  let fakeNow = 10000;
  Date.now = () => fakeNow;

  try {
    const el = {
      getBoundingClientRect: () => ({
        left: 20,
        top: 120,
        width: 320,
        height: 64,
      }),
    };

    captureMorphOrigin(el);
    const origin = consumeMorphOrigin();
    assert.ok(origin);
    assert.deepEqual(origin.rect, {
      left: 20,
      top: 120,
      width: 320,
      height: 64,
    });
    // Cleared after consume
    assert.equal(consumeMorphOrigin(), null);

    // Expires after 600ms
    captureMorphOrigin(el);
    fakeNow += 601;
    assert.equal(consumeMorphOrigin(), null);
  } finally {
    Date.now = prevNow;
  }
});
