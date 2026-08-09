const state = {
  selectedRunId: null,
  runs: []
};

const $ = (id) => document.getElementById(id);

function dateOnly(date) {
  return date.toISOString().slice(0, 10);
}

function setDefaultDates() {
  dateOnly(new Date());
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "content-type": "application/json" },
    ...options
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || response.statusText);
  }
  return data;
}

function compactOptions(options) {
  return Object.fromEntries(Object.entries(options).filter(([, value]) => value !== "" && value !== null && value !== undefined));
}

function commonOptions() {
  const includeComments = $("include-comments").checked;
  return compactOptions({
    "browser-channel": "msedge",
    "profile-dir": $("profile-dir").value,
    "slow-mo-ms": $("slow-mo-ms").value,
    "min-views": $("min-views").value,
    "save-root": $("save-root").value,
    "skip-media": $("download-media").checked ? false : true,
    "include-first-comment": includeComments,
    "include-comments": includeComments,
    "max-comments": includeComments ? $("max-comments").value : "",
    headless: $("headless").checked
  });
}

async function startRun(command, options = {}) {
  const run = await api("/api/run", {
    method: "POST",
    body: JSON.stringify({ command, options: compactOptions({ ...commonOptions(), ...options }) })
  });
  state.selectedRunId = run.id;
  await refresh();
}

function selectedRun() {
  return state.runs.find((run) => run.id === state.selectedRunId) || state.runs[0] || null;
}

function renderStats(data) {
  const jobs = data.counts.jobs || {};
  const jobTotal = Object.values(jobs).reduce((sum, count) => sum + count, 0);
  $("stats").innerHTML = `
    <span>posts ${data.counts.posts || 0}</span>
    <span>jobs ${jobTotal}</span>
    <span>pending ${jobs.pending || 0}</span>
    <span>done ${jobs.done || 0}</span>
  `;
}

function renderRuns() {
  const list = $("run-list");
  list.innerHTML = "";
  for (const run of state.runs) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = `run-item ${run.id === state.selectedRunId ? "selected" : ""}`;
    item.innerHTML = `
      <span>
        <strong>${run.command}</strong>
        <span>${run.startedAt || ""}</span>
      </span>
      <span class="status ${run.status}">${run.status}</span>
    `;
    item.addEventListener("click", () => {
      state.selectedRunId = run.id;
      renderRuns();
      renderLog();
    });
    list.appendChild(item);
  }
}

function renderLog() {
  const run = selectedRun();
  if (!run) {
    $("selected-run").textContent = "未选择";
    $("log-output").textContent = "";
    return;
  }
  $("selected-run").textContent = `#${run.id} ${run.command}`;
  $("log-output").textContent = run.logs.map((entry) => {
    const level = entry.stream === "stderr" ? "err" : entry.stream;
    return `[${entry.ts}] ${level}: ${entry.line}`;
  }).join("\n");
}

async function refresh() {
  const data = await api("/api/state");
  state.runs = data.runs || [];
  if (!state.selectedRunId && state.runs.length) {
    state.selectedRunId = state.runs[0].id;
  }
  renderStats(data);
  renderRuns();
  renderLog();
}

function handleFromAccountUrl() {
  const value = $("account-url").value.trim();
  const match = value.match(/(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/([^/?#]+)/i);
  return match ? match[1].replace(/^@+/, "") : value.replace(/^@+/, "").trim();
}

function homepageOptions() {
  return {
    "account-url": $("account-url").value,
    "min-views": $("min-views").value,
    "lookback-days": $("lookback-days").value,
    limit: $("limit").value,
    "window-days": $("window-days").value,
    top: $("limit").value
  };
}

function bind() {
  $("refresh").addEventListener("click", refresh);
  $("include-comments").addEventListener("change", syncCommentControls);
  $("init-profile").addEventListener("click", () => startRun("init-profile"));
  $("crawl-url").addEventListener("click", () => startRun("crawl-url", { url: $("post-url").value }));
  $("crawl-homepage").addEventListener("click", () => startRun("crawl-homepage", homepageOptions()));
  $("auto").addEventListener("click", () => startRun("auto", { top: $("limit").value }));
  $("resume").addEventListener("click", () => startRun("resume", { handle: handleFromAccountUrl(), limit: $("limit").value }));
  $("rank").addEventListener("click", () => startRun("rank-account", { handle: handleFromAccountUrl(), top: $("limit").value }));
  $("verify").addEventListener("click", () => startRun("verify", { handle: handleFromAccountUrl(), limit: $("limit").value }));
  $("send-enter").addEventListener("click", async () => {
    const run = selectedRun();
    if (run) {
      await api(`/api/runs/${run.id}/input`, { method: "POST", body: "{}" });
      await refresh();
    }
  });
  $("kill-run").addEventListener("click", async () => {
    const run = selectedRun();
    if (run) {
      await api(`/api/runs/${run.id}/kill`, { method: "POST", body: "{}" });
      await refresh();
    }
  });
}

function syncCommentControls() {
  $("max-comments").disabled = !$("include-comments").checked;
}

setDefaultDates();
bind();
syncCommentControls();
refresh();
setInterval(refresh, 1500);
