const LOCAL = "http://127.0.0.1:3040";

const els = {
  serviceState: document.getElementById("serviceState"),
  pageState: document.getElementById("pageState"),
  runState: document.getElementById("runState"),
  minViews: document.getElementById("minViews"),
  minReplies: document.getElementById("minReplies"),
  startContinuous: document.getElementById("startContinuous"),
  stopContinuous: document.getElementById("stopContinuous"),
  openConsole: document.getElementById("openConsole"),
  status: document.getElementById("status"),
  log: document.getElementById("log")
};

const DISALLOWED_ACCOUNT_PATHS = new Set([
  "home",
  "explore",
  "search",
  "i",
  "messages",
  "settings",
  "notifications"
]);

let activeTab = null;
let currentPageIsX = false;
let busy = false;
let refreshTimer = null;
let lastCaptureState = null;

init();

async function init() {
  bindEvents();
  await restoreOptions();
  activeTab = await getActiveTab();
  await autoStartServiceOnOpen();
  await checkPage();
  await refreshCaptureStatus();
  refreshTimer = setInterval(refreshCaptureStatus, 1800);
}

function bindEvents() {
  els.minViews.addEventListener("input", persistOptions);
  els.minViews.addEventListener("change", normalizeMinViewsInput);
  els.minReplies.addEventListener("input", persistOptions);
  els.minReplies.addEventListener("change", normalizeMinRepliesInput);
  els.openConsole.addEventListener("click", () => chrome.tabs.create({ url: LOCAL }));
  els.startContinuous.addEventListener("click", () => runCapture());
  els.stopContinuous.addEventListener("click", stopCapture);
}

async function restoreOptions() {
  const saved = await chrome.storage.local.get([
    "xketch.minViews",
    "xketch.minReplies"
  ]);
  if (saved["xketch.minViews"] !== undefined) {
    els.minViews.value = saved["xketch.minViews"];
  }
  if (saved["xketch.minReplies"] !== undefined) {
    els.minReplies.value = saved["xketch.minReplies"];
  }
}

async function persistOptions() {
  await chrome.storage.local.set({
    "xketch.simplePopup": true,
    "xketch.minViews": String(getMinViews()),
    "xketch.minReplies": String(getMinReplies())
  });
}

function getNumericInput(input) {
  const parsed = Number.parseInt(input.value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function getMinViews() {
  return getNumericInput(els.minViews);
}

function getMinReplies() {
  return getNumericInput(els.minReplies);
}

function normalizeMinViewsInput() {
  els.minViews.value = String(getMinViews());
  persistOptions();
}

function normalizeMinRepliesInput() {
  els.minReplies.value = String(getMinReplies());
  persistOptions();
}

function captureOptions() {
  return {
    minViews: getMinViews(),
    minReplies: getMinReplies()
  };
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

function isXUrl(url) {
  return /^https:\/\/(x|twitter)\.com\//i.test(url || "");
}

function normalizeXUrl(input) {
  const url = new URL(input || "", "https://x.com");
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!["x.com", "twitter.com", "mobile.twitter.com"].includes(host)) {
    throw new Error("不是 X 页面");
  }
  return url;
}

function statusUrlFromUrl(input) {
  try {
    const url = normalizeXUrl(input);
    const match = url.pathname.match(/^\/([^/]+)\/status(?:es)?\/(\d+)/i);
    if (!match) {
      return null;
    }
    const handle = decodeURIComponent(match[1]).replace(/^@+/, "");
    return {
      handle,
      postId: match[2],
      canonicalUrl: `https://x.com/${handle}/status/${match[2]}`
    };
  } catch {
    return null;
  }
}

function accountFromUrl(input) {
  try {
    const url = normalizeXUrl(input);
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length !== 1) {
      return null;
    }
    const handle = decodeURIComponent(parts[0]).replace(/^@+/, "");
    if (!/^[A-Za-z0-9_]{1,15}$/.test(handle) || DISALLOWED_ACCOUNT_PATHS.has(handle.toLowerCase())) {
      return null;
    }
    return { handle, homepageUrl: `https://x.com/${handle}` };
  } catch {
    return null;
  }
}

function setStatus(message, type = "info") {
  els.status.classList.toggle("ok", type === "ok");
  els.status.classList.toggle("error", type === "error");
  els.status.textContent = message;
}

function appendLog(line) {
  const stamp = new Date().toLocaleTimeString();
  els.log.textContent = `[${stamp}] ${line}\n${els.log.textContent}`.slice(0, 5000);
}

function setControls(running) {
  const disabled = busy || running || !currentPageIsX;
  els.startContinuous.disabled = disabled;
  els.stopContinuous.disabled = busy || !running;
}

function setBusy(value) {
  busy = value;
  setControls(Boolean(lastCaptureState?.running));
}

async function api(path, options = {}) {
  const response = await fetch(`${LOCAL}${path}`, {
    headers: { "content-type": "application/json" },
    cache: "no-store",
    ...options
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `HTTP ${response.status}`);
  }
  return data;
}

async function checkService({ silent = false } = {}) {
  try {
    const state = await api("/api/state");
    els.serviceState.textContent = `已连接，本地库 ${state.counts?.posts ?? 0} 帖`;
    els.serviceState.style.color = "var(--ok)";
    return true;
  } catch (error) {
    els.serviceState.textContent = "未运行";
    els.serviceState.style.color = "var(--danger)";
    if (!silent) {
      setStatus("本地服务未运行；点击按钮时会自动启动。", "error");
      appendLog(`本地服务不可用：${error.message}`);
    }
    return false;
  }
}

async function ensureServiceRunning() {
  if (await checkService({ silent: true })) {
    return true;
  }
  setStatus("正在启动本地服务...");
  appendLog("调用 xketch://start");
  await chrome.tabs.create({ url: "xketch://start", active: false });
  for (let attempt = 1; attempt <= 20; attempt += 1) {
    await delay(700);
    if (await checkService({ silent: true })) {
      appendLog("本地服务已启动");
      return true;
    }
  }
  throw new Error("本地服务没有启动成功，请检查 logs/protocol-start.log");
}

async function autoStartServiceOnOpen() {
  setBusy(true);
  try {
    await ensureServiceRunning();
  } catch (error) {
    await checkService({ silent: true });
    setStatus(error.message, "error");
    appendLog(`自动启动失败：${error.message}`);
  } finally {
    setBusy(false);
  }
}

async function checkPage() {
  activeTab = await getActiveTab();
  if (!activeTab || !isXUrl(activeTab.url)) {
    currentPageIsX = false;
    els.pageState.textContent = "不是 X 页面";
    els.pageState.style.color = "var(--danger)";
    setControls(Boolean(lastCaptureState?.running));
    return false;
  }
  const status = statusUrlFromUrl(activeTab.url);
  if (status) {
    currentPageIsX = true;
    els.pageState.textContent = `单帖 @${status.handle}`;
    els.pageState.style.color = "var(--ok)";
    setControls(Boolean(lastCaptureState?.running));
    return true;
  }
  const account = accountFromUrl(activeTab.url);
  if (account) {
    currentPageIsX = true;
    els.pageState.textContent = `账号主页 @${account.handle}`;
    els.pageState.style.color = "var(--ok)";
    setControls(Boolean(lastCaptureState?.running));
    return true;
  }
  currentPageIsX = true;
  els.pageState.textContent = "X 页面";
  els.pageState.style.color = "var(--ok)";
  setControls(Boolean(lastCaptureState?.running));
  return true;
}

function captureConfig(mode) {
  if (!activeTab || !isXUrl(activeTab.url)) {
    throw new Error("请先打开 X 页面");
  }
  return {
    kind: "current-page",
    mode: "continuous",
    url: activeTab.url,
    sourceTabId: activeTab.id,
    windowId: activeTab.windowId,
    maxScrolls: 100000,
    delayMs: 1200,
    options: captureOptions()
  };
}

function sendRuntime(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!response?.ok) {
        reject(new Error(response?.error || "扩展后台没有返回成功状态"));
        return;
      }
      resolve(response);
    });
  });
}

async function runCapture() {
  setBusy(true);
  try {
    activeTab = await getActiveTab();
    await persistOptions();
    await ensureServiceRunning();
    const config = captureConfig();
    const response = await sendRuntime({ type: "xketch-start-background-capture", config });
    renderCaptureState(response.state);
    await notifyOverlay("xketch-monitor-extension-run");
    setStatus("已在当前标签页启动后台自动抓取。", "ok");
  } catch (error) {
    setStatus(error.message, "error");
    appendLog(`启动失败：${error.message}`);
  } finally {
    setBusy(false);
  }
}

async function stopCapture() {
  setBusy(true);
  try {
    const response = await sendRuntime({ type: "xketch-stop-background-capture" });
    renderCaptureState(response.state);
    await notifyOverlay("xketch-hide-monitor-run");
    setStatus("已请求停止后台抓取。");
  } catch (error) {
    setStatus(error.message, "error");
    appendLog(`停止失败：${error.message}`);
  } finally {
    setBusy(false);
  }
}

async function refreshCaptureStatus() {
  await checkService({ silent: true });
  try {
    const response = await sendRuntime({ type: "xketch-background-capture-state" });
    renderCaptureState(response.state);
  } catch {
    // Keep status polling quiet if the service worker is waking up.
  }
}

function renderCaptureState(state) {
  lastCaptureState = state || null;
  const running = Boolean(state?.running);
  setControls(running);
  if (!state?.id) {
    els.runState.textContent = "未运行";
    return;
  }
  els.runState.textContent = running ? "运行中" : "已停止";
  const lines = (state.logs || []).slice(-8);
  els.log.textContent = lines.map((entry) => `[${new Date(entry.ts).toLocaleTimeString()}] ${entry.line}`).join("\n");
  if (running) {
    setStatus(`运行中：保存 ${state.saved}，跳过 ${state.skipped}，失败 ${state.failed}`, "ok");
  } else if (state.lastError) {
    setStatus(`已停止：${state.lastError}`, "error");
  }
}

async function notifyOverlay(type) {
  try {
    activeTab = await getActiveTab();
    if (!activeTab?.id || !isXUrl(activeTab.url)) {
      return;
    }
    await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      files: ["content.js"]
    }).catch(() => {});
    await chrome.tabs.sendMessage(activeTab.id, { type }).catch(() => {});
  } catch {
    // Overlay is only a visual aid.
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

window.addEventListener("unload", () => {
  if (refreshTimer) {
    clearInterval(refreshTimer);
  }
});
