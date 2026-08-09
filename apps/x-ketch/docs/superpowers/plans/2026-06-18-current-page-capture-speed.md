# Current-page Capture Speed Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Decouple current-page discovery from archive writes and remove unnecessary fixed waits while preserving capture completeness.

**Architecture:** Add a browser-compatible bounded async task pool used by the extension background worker. Keep content extraction in the current tab, but collapse repeated expansion waits and replace fixed scrolling delay with new-content detection plus a timeout.

**Tech Stack:** Edge Manifest V3, JavaScript ES modules, Node.js test runner

---

### Task 1: Bounded save queue

**Files:**
- Create: `edge-extension/task-pool.js`
- Create: `test/task-pool.test.js`
- Modify: `edge-extension/background.js`
- Modify: `edge-extension/manifest.json`

- [ ] Write tests proving the pool caps concurrent tasks, waits when its backlog is full, surfaces task errors, and resolves idle only after all work settles.
- [ ] Run `node --test test/task-pool.test.js` and confirm it fails because `task-pool.js` does not exist.
- [ ] Implement `createTaskPool({ concurrency, maxPending })` with `waitForCapacity()`, `submit()`, `onIdle()`, and `pendingCount`.
- [ ] Run `node --test test/task-pool.test.js` and confirm all pool tests pass.
- [ ] Convert the extension service worker to a module, import the pool, and submit current-page saves with concurrency `3` and maximum pending work `18`.
- [ ] Ensure current-page completion awaits `onIdle()` and each task updates saved/skipped/failed counters independently.

### Task 2: Timeline expansion and adaptive scrolling

**Files:**
- Modify: `edge-extension/content.js`

- [ ] Limit timeline `Show more` clicks to visible article elements and replace per-button waits with one settle wait.
- [ ] Capture the visible status IDs before scrolling, then poll for a new ID every `100ms`.
- [ ] Resolve scrolling as soon as new content appears, but preserve the configured delay plus jitter as the maximum wait.
- [ ] Keep detail-page expansion and comment capture behavior unchanged.

### Task 3: Version alignment and verification

**Files:**
- Modify: `edge-extension/manifest.json`
- Modify: `edge-extension/background.js`
- Modify: `edge-extension/content.js`

- [ ] Bump manifest version to `0.1.2` and both script markers to `0.4.2`.
- [ ] Run `node --check edge-extension/background.js`, `node --check edge-extension/content.js`, and `node --check edge-extension/task-pool.js`.
- [ ] Run `npm test` and confirm zero failures.
- [ ] Review `git diff --check` and `git diff` for unintended execution paths or formatting errors.
