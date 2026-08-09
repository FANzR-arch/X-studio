(function initRunCore(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.XnsRun = api;
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  "use strict";

  const ACTIVE_STATUSES = new Set(["running", "stopping"]);
  const TERMINAL_ITEM_STATUSES = new Set(["scheduled", "drafted", "skipped"]);

  function assertStartAllowed(existingState, queueSignature, { resume = false } = {}) {
    const signature = String(queueSignature || "");
    if (!signature) throw runError("RUN_SIGNATURE_MISSING", "队列签名缺失，无法安全开始。");
    if (!existingState) {
      if (resume) throw runError("RUN_RESUME_UNAVAILABLE", "没有可恢复的队列。");
      return { mode: "new" };
    }
    if (ACTIVE_STATUSES.has(existingState.status)) {
      throw runError("RUN_ALREADY_ACTIVE", "已有队列正在运行，请勿重复开始。");
    }
    if (resume) {
      if (existingState.queueSignature !== signature) {
        throw runError("RUN_QUEUE_CHANGED", "当前队列与中断时不同，无法安全恢复。");
      }
      if (!["failed", "error", "stopped"].includes(existingState.status)) {
        throw runError("RUN_RESUME_UNAVAILABLE", "当前队列没有可恢复的失败项。");
      }
      return { mode: "resume" };
    }
    if (existingState.queueSignature !== signature) return { mode: "new" };
    if (existingState.status === "done") {
      throw runError("RUN_ALREADY_COMPLETED", "相同队列已经完成。如需再次执行，请先重置或修改队列。");
    }
    if ((existingState.items || []).some((item) => TERMINAL_ITEM_STATUSES.has(item.status))) {
      throw runError("RUN_REQUIRES_RESUME", "队列已有完成项，请使用“从失败项继续”以避免重复排期。");
    }
    return { mode: "new" };
  }

  function stableQueueSignature(items) {
    if (!Array.isArray(items)) throw runError("RUN_QUEUE_INVALID", "队列格式无效。");
    const normalized = items.map((item) => ({
      id: String(item?.id || ""),
      text: String(item?.text || ""),
      dateMs: Number.isFinite(Number(item?.dateMs)) ? Number(item.dateMs) : null,
      deliveryMode: String(item?.deliveryMode || "schedule"),
      targetStatusId: String(item?.targetStatusId || ""),
      media: (item?.media || item?.mediaFiles || []).map((media) => ({
        name: String(media?.name || ""),
        size: Number(media?.size || 0),
        type: String(media?.type || "")
      }))
    }));
    return stableHash(JSON.stringify(normalized)).toString(16).padStart(8, "0");
  }

  function createRunId(prefix = "run", now = Date.now()) {
    const random = Math.random().toString(36).slice(2, 9);
    return `${prefix}-${Number(now).toString(36)}-${random}`;
  }

  function stableHash(value) {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function runError(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
  }

  return {
    assertStartAllowed,
    stableQueueSignature,
    createRunId
  };
});
