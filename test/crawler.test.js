import test from "node:test";
import assert from "node:assert/strict";
import { skipReasonForPost } from "../src/crawler.js";

test("skips video or gif posts before saving", () => {
  assert.equal(
    skipReasonForPost({ media: [{ type: "video_or_gif" }], metrics: { views: "100K" } }, { minViews: 5000 }),
    "video-or-gif"
  );
});

test("skips posts below configured view threshold", () => {
  assert.equal(
    skipReasonForPost({ media: [], metrics: { views: "4.9K" } }, { minViews: 5000 }),
    "views-4900-below-5000"
  );
  assert.equal(
    skipReasonForPost({ media: [], metrics: { views: "10K" } }, { minViews: 5000 }),
    null
  );
});

test("skips posts below configured reply threshold", () => {
  assert.equal(
    skipReasonForPost({ media: [], metrics: { replies: "9" } }, { minReplies: 10 }),
    "replies-9-below-10"
  );
  assert.equal(
    skipReasonForPost({ media: [], metrics: { replies: "1.2K" } }, { minReplies: 10 }),
    null
  );
});
