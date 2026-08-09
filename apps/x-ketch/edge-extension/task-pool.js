function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function createTaskPool(options = {}) {
  const concurrency = positiveInteger(options.concurrency, 1);
  const maxPending = Math.max(concurrency, positiveInteger(options.maxPending, concurrency));
  const queue = [];
  const capacityWaiters = [];
  const idleWaiters = [];
  let active = 0;

  function pendingCount() {
    return active + queue.length;
  }

  function notifyWaiters() {
    if (pendingCount() < maxPending) {
      for (const resolve of capacityWaiters.splice(0)) {
        resolve();
      }
    }
    if (pendingCount() === 0) {
      for (const resolve of idleWaiters.splice(0)) {
        resolve();
      }
    }
  }

  function pump() {
    while (active < concurrency && queue.length > 0) {
      const entry = queue.shift();
      active += 1;
      Promise.resolve()
        .then(entry.task)
        .then(entry.resolve, entry.reject)
        .finally(() => {
          active -= 1;
          pump();
          notifyWaiters();
        });
    }
  }

  return {
    get pendingCount() {
      return pendingCount();
    },

    waitForCapacity() {
      if (pendingCount() < maxPending) {
        return Promise.resolve();
      }
      return new Promise((resolve) => capacityWaiters.push(resolve));
    },

    submit(task) {
      if (typeof task !== "function") {
        throw new TypeError("task must be a function");
      }
      if (pendingCount() >= maxPending) {
        throw new Error("task pool is at capacity");
      }
      const result = new Promise((resolve, reject) => {
        queue.push({ task, resolve, reject });
      });
      pump();
      return result;
    },

    onIdle() {
      if (pendingCount() === 0) {
        return Promise.resolve();
      }
      return new Promise((resolve) => idleWaiters.push(resolve));
    }
  };
}
