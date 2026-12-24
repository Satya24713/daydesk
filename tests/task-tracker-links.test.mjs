import test from "node:test";
import assert from "node:assert/strict";
import { safeWorkspaceData } from "../lib/assistant-contract.ts";
import {
  TASK_TRACKER_LINKS_KEY,
  clearLegacyLocalStorageTaskTrackerLinks,
  getLinkedTrackerId,
  hydrateTaskTrackerLinks,
  loadTaskTrackerLinks,
  readLegacyLocalStorageTaskTrackerLinks,
  setLinkedTrackerId,
} from "../lib/task-tracker-links.ts";
import {
  mergeTaskTrackerLinksApi,
  replaceTaskTrackerLinksApi,
  setTaskTrackerLinkApi,
} from "../lib/client.ts";

function installMockWindow(initialStorage = {}) {
  const store = new Map(Object.entries(initialStorage));
  const calls = [];
  const prevWindow = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        store.set(k, String(v));
      },
      removeItem: (k) => {
        store.delete(k);
      },
    },
    AndroidBridge: {
      handleApiAsync: (reqId, path, method, body) => {
        calls.push({ reqId, path, method, body: body ? JSON.parse(body) : null });
        Promise.resolve().then(() => {
          globalThis.window.onAndroidApiEvent?.(reqId, {
            type: "done",
            result: { "task-1": "metric-1" },
          });
        });
      },
    },
  };
  return {
    store,
    calls,
    restore() {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
    },
  };
}

test("safeWorkspaceData preserves sanitized taskTrackerLinks map", () => {
  const ws = safeWorkspaceData({
    profile: { name: "Satya", timezone: "Asia/Kolkata" },
    tasks: [],
    journal: [],
    messages: [],
    metrics: [],
    metricEntries: [],
    memories: [],
    taskTrackerLinks: {
      "task-1": "metric-1",
      "task-empty": "",
      "task-num": 42,
    },
    aiConfigured: false,
    keyStorageReady: true,
  });
  assert.deepEqual({ ...ws.taskTrackerLinks }, { "task-1": "metric-1" });
});

test("task-tracker-links hydrates from SQLite, migrates legacy localStorage, and clears legacy key", () => {
  const env = installMockWindow({
    [TASK_TRACKER_LINKS_KEY]: JSON.stringify({ "legacy-task": "metric-legacy" }),
  });
  try {
    assert.deepEqual(readLegacyLocalStorageTaskTrackerLinks(), {
      "legacy-task": "metric-legacy",
    });

    hydrateTaskTrackerLinks({ "sql-task": "metric-sql" });
    assert.equal(getLinkedTrackerId("sql-task"), "metric-sql");
    assert.deepEqual(loadTaskTrackerLinks(), { "sql-task": "metric-sql" });

    clearLegacyLocalStorageTaskTrackerLinks();
    assert.deepEqual(readLegacyLocalStorageTaskTrackerLinks(), {});
    assert.equal(env.store.has(TASK_TRACKER_LINKS_KEY), false);

    // Updating a link while hydrated updates in-memory map without resurrecting localStorage
    setLinkedTrackerId("sql-task-2", "metric-2");
    assert.equal(getLinkedTrackerId("sql-task-2"), "metric-2");
    assert.equal(env.store.has(TASK_TRACKER_LINKS_KEY), false);
  } finally {
    env.restore();
  }
});

test("task-tracker-links API helpers route through AndroidBridge.handleApiAsync", async () => {
  const env = installMockWindow();
  try {
    await setTaskTrackerLinkApi("task-1", "metric-1");
    await replaceTaskTrackerLinksApi({ "task-1": "metric-1" });
    await mergeTaskTrackerLinksApi({ "task-2": "metric-2" });

    assert.equal(env.calls.length, 3);
    assert.equal(env.calls[0].path, "task-tracker-links/task-1");
    assert.equal(env.calls[0].method, "PUT");
    assert.deepEqual(env.calls[0].body, { metricId: "metric-1" });

    assert.equal(env.calls[1].path, "task-tracker-links/replace");
    assert.equal(env.calls[1].method, "POST");
    assert.deepEqual(env.calls[1].body, { links: { "task-1": "metric-1" } });

    assert.equal(env.calls[2].path, "task-tracker-links/merge");
    assert.equal(env.calls[2].method, "POST");
    assert.deepEqual(env.calls[2].body, { links: { "task-2": "metric-2" } });
  } finally {
    env.restore();
  }
});
