import { createTaskPool } from "./task-pool.js";

const LOCAL = "http://127.0.0.1:3040";
const CONTENT_SCRIPT_VERSION = "0.4.2";

const captureState = {
  id: null,
  running: false,
  stopRequested: false,
  mode: null,
  sourceUrl: "",
  startedAt: null,
  stoppedAt: null,
  saved: 0,
  skipped: 0,
  failed: 0,
  seen: [],
  activeTabs: [],
  logs: [],
  lastError: null
};

function log(line) {
  captureState.logs.push({ ts: new Date().toISOString(), line });
  if (captureState.logs.length > 300) {
    captureState.logs.splice(0, captureState.logs.length - 300);
  }
  try {
    const result = chrome.storage.local.set({ "xketch.backgroundCaptureState": publicCaptureState() });
    if (result?.catch) {
      result.catch(() => {});
    }
  } catch {
    // Storage is best-effort; the in-memory run state is still authoritative while active.
  }
}

function storageGet(keys) {
  return new Promise((resolve) => {
    chrome.storage.local.get(keys, (value) => resolve(value || {}));
  });
}

function storageSet(value) {
  return new Promise((resolve) => {
    chrome.storage.local.set(value, () => resolve());
  });
}

function persistManagedTabs() {
  storageSet({ "xketch.managedTabIds": captureState.activeTabs.slice() }).catch(() => {});
}

function publicCaptureState() {
  return {
    id: captureState.id,
    running: captureState.running,
    mode: captureState.mode,
    sourceUrl: captureState.sourceUrl,
    startedAt: captureState.startedAt,
    stoppedAt: captureState.stoppedAt,
    saved: captureState.saved,
    skipped: captureState.skipped,
    failed: captureState.failed,
    seen: captureState.seen.length,
    logs: captureState.logs.slice(-80),
    lastError: captureState.lastError
  };
}

function resetCaptureState(config) {
  captureState.id = String(Date.now());
  captureState.running = true;
  captureState.stopRequested = false;
  captureState.mode = config.mode || config.kind || "capture";
  captureState.sourceUrl = config.url || "";
  captureState.startedAt = new Date().toISOString();
  captureState.stoppedAt = null;
  captureState.saved = 0;
  captureState.skipped = 0;
  captureState.failed = 0;
  captureState.seen = [];
  captureState.activeTabs = [];
  captureState.logs = [];
  captureState.lastError = null;
}

function finishCapture(status, error = null) {
  if (captureState.stopRequested && status !== "stopped") {
    status = "stopped";
    error = null;
  }
  captureState.running = false;
  captureState.stopRequested = false;
  captureState.stoppedAt = new Date().toISOString();
  captureState.lastError = error ? String(error.message || error) : null;
  log(status);
}

function addActiveTab(tabId) {
  if (tabId && !captureState.activeTabs.includes(tabId)) {
    captureState.activeTabs.push(tabId);
    persistManagedTabs();
  }
}

function removeActiveTab(tabId) {
  captureState.activeTabs = captureState.activeTabs.filter((id) => id !== tabId);
  persistManagedTabs();
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runtimeFetch(path, options = {}) {
  return fetch(`${LOCAL}${path}`, {
    headers: { "content-type": "application/json" },
    cache: "no-store",
    ...options
  });
}

function waitForTabComplete(tabId, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error("tab load timeout"));
    }, timeoutMs);

    function done() {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }

    function listener(updatedTabId, changeInfo) {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        done();
      }
    }

    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId, (tab) => {
      if (!chrome.runtime.lastError && tab?.status === "complete") {
        done();
      }
    });
  });
}

async function ensureContentScript(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: "xketch-page-info" });
    if (response?.ok && response.version === CONTENT_SCRIPT_VERSION) {
      return;
    }
    if (response?.ok) {
      log(`refreshing stale content script: ${response.version || "unknown"} -> ${CONTENT_SCRIPT_VERSION}`);
      await chrome.tabs.reload(tabId);
      await waitForTabComplete(tabId).catch(async () => delay(2500));
      await delay(900);
    }
  } catch {
    // inject below
  }
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"]
  });
  const injected = await chrome.tabs.sendMessage(tabId, { type: "xketch-page-info" }).catch(() => null);
  if (injected?.ok && injected.version !== CONTENT_SCRIPT_VERSION) {
    throw new Error(`content script version mismatch: ${injected.version || "unknown"}`);
  }
}

async function sendToTab(tabId, message) {
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await ensureContentScript(tabId);
      const response = await chrome.tabs.sendMessage(tabId, message);
      if (!response?.ok) {
        throw new Error(response?.error || "content script returned no result");
      }
      return response;
    } catch (error) {
      lastError = error;
      await delay(500 * attempt);
    }
  }
  throw lastError;
}

async function savePost(post, pageUrl, options) {
  const response = await runtimeFetch("/api/extension/post", {
    method: "POST",
    body: JSON.stringify({
      page_url: pageUrl || post?.canonical_url || "",
      screenshot_data_url: null,
      options,
      post
    })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result.error || `HTTP ${response.status}`);
  }
  return result;
}

function uniquePostUrls(posts) {
  const seen = new Set();
  const urls = [];
  for (const post of posts || []) {
    const url = post?.canonical_url || post?.url;
    if (!url || seen.has(url)) {
      continue;
    }
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

function isStatusUrl(input) {
  try {
    const url = new URL(input || "");
    return /^\/[^/]+\/status(?:es)?\/\d+/i.test(url.pathname);
  } catch {
    return false;
  }
}

function rememberSeen(url) {
  if (!captureState.seen.includes(url)) {
    captureState.seen.push(url);
  }
}

async function createInactiveTab(url, windowId) {
  const createOptions = { url, active: false };
  if (Number.isInteger(windowId)) {
    createOptions.windowId = windowId;
  }
  const tab = await chrome.tabs.create(createOptions);
  addActiveTab(tab.id);
  await waitForTabComplete(tab.id).catch(async () => delay(2500));
  await delay(900);
  return tab;
}

async function closeManagedTab(tabId) {
  removeActiveTab(tabId);
  await chrome.tabs.remove(tabId).catch(() => {});
}

async function closeAllManagedTabs() {
  const saved = await storageGet(["xketch.managedTabIds"]).catch(() => ({}));
  const ids = new Set([
    ...captureState.activeTabs,
    ...(Array.isArray(saved["xketch.managedTabIds"]) ? saved["xketch.managedTabIds"] : [])
  ]);
  for (const tabId of ids) {
    await closeManagedTab(tabId);
  }
  await storageSet({ "xketch.managedTabIds": [] }).catch(() => {});
}

async function collectCandidateUrls(tabId) {
  const [postsResponse, rawResponse] = await Promise.all([
    sendToTab(tabId, { type: "xketch-visible-posts" }).catch((error) => ({
      posts: [],
      error: error.message
    })),
    sendToTab(tabId, { type: "xketch-status-urls" }).catch((error) => ({
      urls: [],
      diagnostics: { error: error.message }
    }))
  ]);
  const urls = uniquePostUrls(postsResponse.posts || []);
  for (const url of rawResponse.urls || []) {
    if (!urls.includes(url)) {
      urls.push(url);
    }
  }
  return {
    urls,
    posts: postsResponse.posts || [],
    diagnostics: rawResponse.diagnostics || null,
    error: postsResponse.error || rawResponse.error || null
  };
}

async function waitForCandidateUrls(tabId, timeoutMs = 25000) {
  const started = Date.now();
  let last = { urls: [], diagnostics: null, error: null };
  while (!captureState.stopRequested && Date.now() - started < timeoutMs) {
    last = await collectCandidateUrls(tabId);
    if (last.urls.length > 0) {
      return last;
    }
    await delay(1000);
  }
  return last;
}

async function extractDetailPost(tabId, url, options = {}, timeoutMs = 25000) {
  const started = Date.now();
  let lastError = null;
  while (!captureState.stopRequested && Date.now() - started < timeoutMs) {
    try {
      const response = await sendToTab(tabId, {
        type: "xketch-current-post",
        options
      });
      if (response.post) {
        const currentTab = await chrome.tabs.get(tabId).catch(() => ({ url }));
        return { post: response.post, pageUrl: currentTab?.url || url };
      }
      lastError = new Error(response.error || "detail page did not return a post");
    } catch (error) {
      lastError = error;
    }
    await delay(1000);
  }
  throw lastError || new Error("detail page did not return a post");
}

async function captureDetailUrl(url, config) {
  let tab = null;
  try {
    tab = await createInactiveTab(url, config.windowId);
    const { post, pageUrl } = await extractDetailPost(tab.id, url, config.options || {});
    const result = await savePost(post, pageUrl, config.options || {});
    if (result.skipped) {
      captureState.skipped += 1;
      log(`skipped ${result.postId || post.post_id}: ${result.reason}`);
    } else {
      captureState.saved += 1;
      log(`saved ${result.postId}: ${result.markdownPath}`);
    }
    await delay(550);
  } catch (error) {
    if (captureState.stopRequested) {
      log(`stopped detail: ${url}`);
    } else {
      captureState.failed += 1;
      log(`failed ${url}: ${error.message}`);
    }
  } finally {
    if (tab?.id) {
      await closeManagedTab(tab.id);
    }
  }
}

async function captureCurrentStatus(config) {
  const tabId = config.sourceTabId;
  const response = await sendToTab(tabId, {
    type: "xketch-current-post",
    options: config.options || {}
  });
  if (!response.post) {
    throw new Error("current tab did not return a post");
  }
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const result = await savePost(response.post, tab?.url || config.url, config.options || {});
  if (result.skipped) {
    captureState.skipped += 1;
    log(`skipped ${result.postId || response.post.post_id}: ${result.reason}`);
  } else {
    captureState.saved += 1;
    log(`saved ${result.postId}: ${result.markdownPath}`);
  }
}

async function saveExtractedPost(post, pageUrl, options) {
  const url = post?.canonical_url || post?.url;
  if (!url || captureState.seen.includes(url)) {
    return;
  }
  rememberSeen(url);
  const result = await savePost(post, pageUrl, options || {});
  if (result.skipped) {
    captureState.skipped += 1;
    log(`skipped ${result.postId || post.post_id}: ${result.reason}`);
  } else {
    captureState.saved += 1;
    log(`saved ${result.postId}: ${result.markdownPath}`);
  }
}

async function captureCurrentPage(config) {
  const tabId = config.sourceTabId;
  if (!tabId) {
    throw new Error("missing source tab");
  }
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const url = tab?.url || config.url || "";
  if (isStatusUrl(url)) {
    const { post, pageUrl } = await extractDetailPost(tabId, url, config.options || {});
    await saveExtractedPost(post, pageUrl, config.options || {});
    return;
  }
  const maxScrolls = Math.max(0, Number(config.maxScrolls) || 0);
  const savePool = createTaskPool({ concurrency: 3, maxPending: 18 });
  log(`capturing current tab only: ${url}`);
  for (let index = 0; !captureState.stopRequested && index <= maxScrolls; index += 1) {
    const currentTab = await chrome.tabs.get(tabId).catch(() => null);
    const currentUrl = currentTab?.url || url;
    const collected = await collectCandidateUrls(tabId);
    const postsByUrl = new Map((collected.posts || []).map((post) => [post.canonical_url || post.url, post]));
    const urls = collected.urls.filter((item) => !captureState.seen.includes(item));
    log(`current page scan ${index + 1}: found ${urls.length} new posts`);
    for (const itemUrl of urls) {
      if (captureState.stopRequested) {
        break;
      }
      const post = postsByUrl.get(itemUrl);
      if (!post) {
        log(`skipped ${itemUrl}: visible post data unavailable`);
        continue;
      }
      await savePool.waitForCapacity();
      if (captureState.stopRequested) {
        break;
      }
      rememberSeen(itemUrl);
      savePool.submit(async () => {
        try {
          const result = await savePost(post, currentUrl, config.options || {});
          if (result.skipped) {
            captureState.skipped += 1;
            log(`skipped ${result.postId || post.post_id}: ${result.reason}`);
          } else {
            captureState.saved += 1;
            log(`saved ${result.postId}: ${result.markdownPath}`);
          }
        } catch (error) {
          captureState.failed += 1;
          log(`failed ${itemUrl}: ${error.message || String(error)}`);
        }
      }).catch(() => {});
    }
    if (!captureState.stopRequested) {
      await sendToTab(tabId, { type: "xketch-scroll-once", delayMs: config.delayMs || 1200 });
    }
  }
  if (savePool.pendingCount > 0) {
    log(`waiting for ${savePool.pendingCount} queued saves`);
    await savePool.onIdle();
  }
}

async function captureAccount(config) {
  let accountTab = null;
  try {
    accountTab = await createInactiveTab(config.url, config.windowId);
    const maxScrolls = Math.max(0, Number(config.maxScrolls) || 0);
    log(`opened background tab: ${config.url}`);
    const firstBatch = await waitForCandidateUrls(accountTab.id);
    if (firstBatch.urls.length === 0) {
      log(`no posts detected: ${JSON.stringify(firstBatch.diagnostics || firstBatch.error || {})}`);
    }
    for (let index = 0; index <= maxScrolls; index += 1) {
      if (captureState.stopRequested) {
        break;
      }
      const collected = index === 0 ? firstBatch : await collectCandidateUrls(accountTab.id);
      const urls = collected.urls.filter((url) => !captureState.seen.includes(url));
      log(`scan ${index + 1}/${maxScrolls + 1}: found ${urls.length} new posts`);
      for (const url of urls) {
        if (captureState.stopRequested) {
          break;
        }
        rememberSeen(url);
        await captureDetailUrl(url, config);
      }
      if (index < maxScrolls && !captureState.stopRequested) {
        await sendToTab(accountTab.id, { type: "xketch-scroll-once", delayMs: config.delayMs || 2200 });
        await delay(800);
      }
    }
  } finally {
    if (accountTab?.id) {
      await closeManagedTab(accountTab.id);
    }
  }
}

async function runBackgroundCapture(config) {
  try {
    if (config.kind === "current-page") {
      await captureCurrentPage(config);
    } else if (config.kind === "status") {
      await captureCurrentStatus(config);
    } else {
      throw new Error("extension capture only supports the current Edge tab; use kind=current-page");
    }
    finishCapture(captureState.stopRequested ? "stopped" : "done");
  } catch (error) {
    finishCapture("failed", error);
  } finally {
    await closeAllManagedTabs();
  }
}

async function startBackgroundCapture(config) {
  if (captureState.running) {
    return publicCaptureState();
  }
  resetCaptureState(config);
  log(`started ${captureState.mode}: ${captureState.sourceUrl}`);
  runBackgroundCapture(config);
  return publicCaptureState();
}

async function stopBackgroundCapture() {
  captureState.stopRequested = true;
  captureState.running = false;
  captureState.stoppedAt = new Date().toISOString();
  log("stop requested");
  await closeAllManagedTabs();
  log("stopped");
  return publicCaptureState();
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (message?.type === "xketch-save-post") {
      const response = await runtimeFetch("/api/extension/post", {
        method: "POST",
        body: JSON.stringify({
          page_url: message.page_url || sender.tab?.url || "",
          screenshot_data_url: null,
          options: message.options || {},
          post: message.post
        })
      });
      const result = await response.json().catch(() => ({}));
      sendResponse({
        ok: response.ok,
        result,
        error: response.ok ? null : result.error || `HTTP ${response.status}`
      });
      return;
    }

    if (message?.type === "xketch-service-state") {
      const response = await runtimeFetch("/api/state");
      const result = await response.json().catch(() => ({}));
      sendResponse({ ok: response.ok, result, error: response.ok ? null : result.error || `HTTP ${response.status}` });
      return;
    }

    if (message?.type === "xketch-start-background-capture") {
      const state = await startBackgroundCapture(message.config || {});
      sendResponse({ ok: true, state });
      return;
    }

    if (message?.type === "xketch-stop-background-capture") {
      const state = await stopBackgroundCapture();
      sendResponse({ ok: true, state });
      return;
    }

    if (message?.type === "xketch-background-capture-state") {
      sendResponse({ ok: true, state: publicCaptureState() });
      return;
    }

    sendResponse({ ok: false, error: "unknown background message" });
  })().catch((error) => {
    sendResponse({ ok: false, error: error.message || String(error) });
  });
  return true;
});
