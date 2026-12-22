import test from "node:test";
import assert from "node:assert/strict";
import { createLatestRequest } from "../lib/request-order.ts";

test("A slow refresh cannot overwrite a goal fetched after its save", async () => {
  const begin = createLatestRequest();
  let finishOld;
  const oldFetch = new Promise(resolve => { finishOld = resolve; });
  let shownGoal = 2000;
  async function refresh(fetchResult) {
    const isCurrent = begin();
    const goal = await fetchResult;
    if (isCurrent()) shownGoal = goal;
  }
  const pending = refresh(oldFetch);
  await refresh(Promise.resolve(4000));
  finishOld(2000);
  await pending;
  assert.equal(shownGoal, 4000);
});

test("Obsolete failures cannot replace the status of a newer refresh", async () => {
  const begin = createLatestRequest();
  const previous = begin();
  const latest = begin();
  assert.equal(previous(), false);
  assert.equal(latest(), true);
  const next = begin();
  assert.equal(latest(), false);
  assert.equal(next(), true);
});
