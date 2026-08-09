import test from "node:test";
import assert from "node:assert/strict";
import { computeScore, rankPosts } from "../src/ranking.js";
import { lookbackDateWindow, parseMetricCount } from "../src/utils.js";

test("parses metric counts with suffixes", () => {
  assert.equal(parseMetricCount("1,234"), 1234);
  assert.equal(parseMetricCount("1.2K"), 1200);
  assert.equal(parseMetricCount("3.4M"), 3400000);
  assert.equal(parseMetricCount("2.3万"), 23000);
  assert.equal(parseMetricCount("1亿"), 100000000);
  assert.equal(parseMetricCount(56), 56);
  assert.equal(parseMetricCount(null), null);
  assert.equal(parseMetricCount("not-a-number"), null);
});

test("computes traffic score from mixed metrics", () => {
  const { score, parsed, hasAnyMetric } = computeScore({
    views: "10K",
    likes: "100",
    reposts: "5",
    replies: "10",
    raw_labels: ["ignored"]
  });
  assert.equal(hasAnyMetric, true);
  assert.deepEqual(parsed, { views: 10000, likes: 100, reposts: 5, replies: 10 });
  assert.equal(score, 10000 * 1 + 100 * 8 + 5 * 20 + 10 * 12);
});

test("ranks posts by score descending and limits results", () => {
  const posts = [
    { post_id: "low", metrics: { likes: "1" } },
    { post_id: "high", metrics: { views: "1M" } },
    { post_id: "mid", metrics: { likes: "100" } }
  ];
  const ranked = rankPosts(posts, 2);
  assert.deepEqual(ranked.map((item) => item.post.post_id), ["high", "mid"]);
});

test("lookback window includes today via exclusive until", () => {
  const now = new Date("2026-06-11T08:00:00.000Z");
  assert.deepEqual(lookbackDateWindow(10, now), {
    since: "2026-06-01",
    until: "2026-06-12"
  });
});
