import test from "node:test";
import assert from "node:assert/strict";
import { createTaskPool } from "../edge-extension/task-pool.js";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

test("task pool never exceeds configured concurrency", async () => {
  const gates = Array.from({ length: 4 }, () => deferred());
  const pool = createTaskPool({ concurrency: 2, maxPending: 4 });
  let active = 0;
  let peak = 0;

  const tasks = gates.map((gate, index) => pool.submit(async () => {
    active += 1;
    peak = Math.max(peak, active);
    await gate.promise;
    active -= 1;
    return index;
  }));

  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(peak, 2);
  gates[0].resolve();
  gates[1].resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(peak, 2);
  gates[2].resolve();
  gates[3].resolve();
  assert.deepEqual(await Promise.all(tasks), [0, 1, 2, 3]);
});

test("waitForCapacity blocks until pending work drops below the bound", async () => {
  const first = deferred();
  const second = deferred();
  const pool = createTaskPool({ concurrency: 1, maxPending: 2 });
  const firstTask = pool.submit(() => first.promise);
  const secondTask = pool.submit(() => second.promise);
  let capacityAvailable = false;
  const waiting = pool.waitForCapacity().then(() => {
    capacityAvailable = true;
  });

  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(capacityAvailable, false);
  first.resolve("first");
  await waiting;
  assert.equal(pool.pendingCount, 1);
  second.resolve("second");
  assert.deepEqual(await Promise.all([firstTask, secondTask]), ["first", "second"]);
});

test("task errors reject their task without preventing idle", async () => {
  const pool = createTaskPool({ concurrency: 2, maxPending: 4 });
  const failed = pool.submit(async () => {
    throw new Error("save failed");
  });
  const passed = pool.submit(async () => "saved");

  await assert.rejects(failed, /save failed/);
  assert.equal(await passed, "saved");
  await pool.onIdle();
  assert.equal(pool.pendingCount, 0);
});
