import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const manifest = JSON.parse(fs.readFileSync("edge-extension/manifest.json", "utf8"));
const background = fs.readFileSync("edge-extension/background.js", "utf8");
const content = fs.readFileSync("edge-extension/content.js", "utf8");

test("extension speed release uses a module worker and aligned versions", () => {
  assert.equal(manifest.version, "0.1.2");
  assert.equal(manifest.background.service_worker, "background.js");
  assert.equal(manifest.background.type, "module");
  assert.match(background, /CONTENT_SCRIPT_VERSION = "0\.4\.2"/);
  assert.match(content, /SCRIPT_VERSION = "0\.4\.2"/);
});
