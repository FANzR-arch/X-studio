const test = require("node:test");
const assert = require("node:assert/strict");
const run = require("../x-native-scheduler-test-plugin/run-core.js");

test("rejects a second start while a queue is active", () => {
  const existing = { status: "running", queueSignature: "same", items: [] };
  assert.throws(
    () => run.assertStartAllowed(existing, "same"),
    error => error.code === "RUN_ALREADY_ACTIVE"
  );
});

test("requires resume instead of restarting a partially completed queue", () => {
  const existing = {
    status: "failed",
    queueSignature: "same",
    items: [{ status: "scheduled" }, { status: "failed" }]
  };
  assert.throws(
    () => run.assertStartAllowed(existing, "same"),
    error => error.code === "RUN_REQUIRES_RESUME"
  );
  assert.deepEqual(run.assertStartAllowed(existing, "same", { resume: true }), { mode: "resume" });
});

test("prevents an identical completed queue from being started again", () => {
  const existing = {
    status: "done",
    queueSignature: "same",
    items: [{ status: "scheduled" }]
  };
  assert.throws(
    () => run.assertStartAllowed(existing, "same"),
    error => error.code === "RUN_ALREADY_COMPLETED"
  );
});

test("refuses to resume when the queue contents changed", () => {
  const existing = { status: "failed", queueSignature: "old", items: [{ status: "failed" }] };
  assert.throws(
    () => run.assertStartAllowed(existing, "new", { resume: true }),
    error => error.code === "RUN_QUEUE_CHANGED"
  );
});

test("creates a stable signature from execution-relevant queue fields", () => {
  const first = run.stableQueueSignature([{ id: "a", text: "hello", dateMs: 1, media: [{ name: "A.png", size: 2 }] }]);
  const second = run.stableQueueSignature([{ id: "a", text: "hello", dateMs: 1, media: [{ name: "A.png", size: 2 }] }]);
  const changed = run.stableQueueSignature([{ id: "a", text: "changed", dateMs: 1, media: [{ name: "A.png", size: 2 }] }]);
  assert.equal(first, second);
  assert.notEqual(first, changed);
});
