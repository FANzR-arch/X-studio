const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const extension = path.resolve(__dirname, "../x-native-scheduler-test-plugin");
const content = fs.readFileSync(path.join(extension, "content.js"), "utf8");
const background = fs.readFileSync(path.join(extension, "background.js"), "utf8");
const popup = fs.readFileSync(path.join(extension, "popup.js"), "utf8");
const html = fs.readFileSync(path.join(extension, "popup.html"), "utf8");

function functionSource(source, name, nextName) {
  const start = source.indexOf(`function ${name}(`);
  const end = source.indexOf(`function ${nextName}(`, start);
  assert.ok(start >= 0 && end > start, `${name} source range`);
  return source.slice(start, end);
}

test("original scheduling accepts only an explicit Schedule action", () => {
  const source = functionSource(content, "publishScheduledPost", "saveDraftPost");
  assert.match(source, /XnsReply\.isSafeScheduleAction/);
  assert.doesNotMatch(source, /tweetButtonInline|tweetButton\"/);
});

test("original scheduling verifies the composer closed after the final action", () => {
  const source = functionSource(content, "publishScheduledPost", "saveDraftPost");
  assert.match(source, /!document\.contains\(editable\)|!isVisible\(editable\)/);
});

test("reply alarm failures are persisted through a guarded dispatcher", () => {
  assert.match(background, /dispatchReplySafely\(\(\) => navigateToCurrentReply\(\)\)/);
});

test("reply queue start uses an in-memory lock before asynchronous storage checks", () => {
  assert.match(background, /if \(replyStartInProgress\)/);
  assert.match(background, /replyStartInProgress = true/);
});

test("skipped reply cleanup requires the editor to close", () => {
  const source = functionSource(content, "discardReplyComposer", "replyError");
  assert.match(source, /if \(document\.contains\(editable\) && isVisible\(editable\)\) \{/);
});

test("timezone combobox supports directional keyboard navigation", () => {
  assert.match(popup, /event\.key === "ArrowDown"/);
  assert.match(popup, /aria-activedescendant/);
});

test("dynamic status is announced and the composer keeps visible focus", () => {
  assert.match(html, /id="status"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.doesNotMatch(html, /\.source-input:focus\s*\{\s*outline:\s*0/);
});

test("multiple X tabs are resolved explicitly instead of choosing the first match", () => {
  const source = functionSource(popup, "getActiveXTab", "ensureContentScript");
  assert.match(source, /xns-get-target-x-tab/);
  assert.doesNotMatch(source, /matches\[0\]/);
});

test("manual content-script injection loads the shared run guard first", () => {
  const source = functionSource(popup, "ensureContentScript", "parseSource");
  assert.match(source, /files:\s*\["run-core\.js",\s*"reply-core\.js",\s*"content\.js"\]/);
});

test("background event promises are caught instead of becoming unhandled rejections", () => {
  assert.match(background, /runEventTask\(failOriginalRunForTab/);
  assert.match(background, /runEventTask\(failReplyRunForClosedTab/);
  assert.match(background, /function runEventTask\(/);
});

test("an original queue unlocks if its initial state cannot be persisted", () => {
  const source = functionSource(content, "acceptOriginalQueue", "executeOriginalQueue");
  assert.match(source, /catch \(error\)/);
  assert.match(source, /state\.running = false/);
  assert.match(source, /state\.status = "failed"/);
});
