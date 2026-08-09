import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ArchiveDb } from "../src/db.js";

test("persists captured comments as structured JSON", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xketch-db-"));
  const db = new ArchiveDb(path.join(dir, "archive.sqlite"));
  try {
    db.savePost({
      post_id: "1",
      canonical_url: "https://x.com/openai/status/1",
      author_handle: "openai",
      full_text: "Main post",
      expanded_text: "Main post",
      thread_context: [],
      comments: [
        {
          position: 1,
          post_id: "2",
          canonical_url: "https://x.com/user/status/2",
          author_handle: "user",
          author_name: "Comment User",
          created_at: "2026-06-14T00:00:00.000Z",
          text: "Comment body"
        }
      ],
      media: [],
      external_links: [],
      hashtags: [],
      metrics: {}
    });

    const post = db.getPost("1");
    assert.equal(post.comments.length, 1);
    assert.equal(post.comments[0].author_name, "Comment User");
    assert.equal(post.comments[0].author_handle, "user");
    assert.equal(post.comments[0].text, "Comment body");
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
