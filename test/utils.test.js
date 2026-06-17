import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { extractHashtagsFromText } from "../src/extractors.js";
import {
  ROOT_DIR,
  normalizeAccountHomepageUrl,
  normalizeStatusUrl,
  outputRootsFromConfig,
  resolveConfiguredPath,
  splitDateWindows,
  toRelativePath
} from "../src/utils.js";

test("normalizes x and twitter status urls", () => {
  assert.deepEqual(
    normalizeStatusUrl("https://twitter.com/OpenAI/status/1234567890?s=20"),
    {
      postId: "1234567890",
      handle: "OpenAI",
      canonicalUrl: "https://x.com/OpenAI/status/1234567890"
    }
  );
});

test("normalizes account homepage inputs", () => {
  assert.deepEqual(normalizeAccountHomepageUrl("https://x.com/OpenAI"), {
    handle: "OpenAI",
    homepageUrl: "https://x.com/OpenAI"
  });
  assert.deepEqual(normalizeAccountHomepageUrl("@OpenAI"), {
    handle: "OpenAI",
    homepageUrl: "https://x.com/OpenAI"
  });
  assert.throws(() => normalizeAccountHomepageUrl("https://x.com/OpenAI/status/123"));
});

test("splits date windows with exclusive until", () => {
  assert.deepEqual(splitDateWindows("2026-06-01", "2026-06-11", 5), [
    { since: "2026-06-01", until: "2026-06-06" },
    { since: "2026-06-06", until: "2026-06-11" }
  ]);
});

test("extracts unicode hashtags", () => {
  assert.deepEqual(extractHashtagsFromText("hello #AI #中文 #AI"), ["#AI", "#中文"]);
});
test("resolves configured output paths without corrupting external drive paths", () => {
  assert.equal(resolveConfiguredPath("exports/markdown", "fallback"), path.join(ROOT_DIR, "exports/markdown"));
  assert.equal(
    resolveConfiguredPath("E:\\00_Phil\\Philthink\\Clippings\\Xketch", "fallback"),
    path.normalize("E:\\00_Phil\\Philthink\\Clippings\\Xketch")
  );
  assert.equal(toRelativePath(path.join(ROOT_DIR, "data", "archive.sqlite")), "data/archive.sqlite");
  assert.equal(
    toRelativePath("E:\\00_Phil\\Philthink\\Clippings\\Xketch\\openai\\2026-06-12_1.md"),
    "E:/00_Phil/Philthink/Clippings/Xketch/openai/2026-06-12_1.md"
  );
});

test("derives all archive roots from a custom save root", () => {
  const roots = outputRootsFromConfig({ "save-root": "tmp/xketch-out" });
  assert.equal(roots.dataRoot, path.join(ROOT_DIR, "tmp/xketch-out/data"));
  assert.equal(roots.jsonRoot, path.join(ROOT_DIR, "tmp/xketch-out/data/json"));
  assert.equal(roots.rawHtmlRoot, path.join(ROOT_DIR, "tmp/xketch-out/data/raw_html"));
  assert.equal(roots.screenshotsRoot, path.join(ROOT_DIR, "tmp/xketch-out/data/screenshots"));
  assert.equal(roots.mediaRoot, path.join(ROOT_DIR, "tmp/xketch-out/data/media"));
  assert.equal(roots.mediaRootExplicit, false);
  assert.equal(roots.markdownRoot, path.join(ROOT_DIR, "tmp/xketch-out/exports/markdown"));
  assert.equal(roots.rankingRoot, path.join(ROOT_DIR, "tmp/xketch-out/exports/rankings"));
});

test("marks media root explicit only when configured directly", () => {
  const roots = outputRootsFromConfig({
    "save-root": "tmp/xketch-out",
    "media-root": "tmp/custom-media"
  });
  assert.equal(roots.mediaRoot, path.join(ROOT_DIR, "tmp/custom-media"));
  assert.equal(roots.mediaRootExplicit, true);
});
