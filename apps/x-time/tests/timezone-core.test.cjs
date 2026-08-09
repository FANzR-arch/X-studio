const test = require("node:test");
const assert = require("node:assert/strict");
const tz = require("../x-native-scheduler-test-plugin/timezone-core.js");

test("converts Los Angeles summer wall time to the correct instant", () => {
  const wall = new Date(2026, 5, 19, 9, 0);
  assert.equal(
    tz.wallDateToEpoch(wall, "America/Los_Angeles"),
    Date.UTC(2026, 5, 19, 16, 0)
  );
});

test("uses the winter Los Angeles offset", () => {
  const wall = new Date(2026, 11, 19, 9, 0);
  assert.equal(
    tz.wallDateToEpoch(wall, "America/Los_Angeles"),
    Date.UTC(2026, 11, 19, 17, 0)
  );
});

test("rejects nonexistent DST wall time", () => {
  const wall = new Date(2026, 2, 8, 2, 30);
  assert.throws(
    () => tz.wallDateToEpoch(wall, "America/Los_Angeles"),
    /不存在/
  );
});

test("rejects ambiguous DST wall time", () => {
  const wall = new Date(2026, 10, 1, 1, 30);
  assert.throws(
    () => tz.wallDateToEpoch(wall, "America/Los_Angeles"),
    /重复/
  );
});

test("round-trips Beijing and Los Angeles wall dates", () => {
  const epoch = Date.UTC(2026, 5, 19, 16, 30);
  for (const zone of ["Asia/Shanghai", "America/Los_Angeles"]) {
    const wall = tz.epochToWallDate(epoch, zone);
    assert.equal(tz.wallDateToEpoch(wall, zone), epoch);
  }
});

test("formats dynamic UTC offset and city", () => {
  const summer = tz.formatZoneLabel("America/Los_Angeles", Date.UTC(2026, 5, 19));
  const winter = tz.formatZoneLabel("America/Los_Angeles", Date.UTC(2026, 11, 19));
  assert.match(summer, /^UTC−07:00 · 旧金山$/);
  assert.match(winter, /^UTC−08:00 · 旧金山$/);
});

test("uses the runtime IANA timezone catalog with curated city aliases", () => {
  assert.ok(tz.TIMEZONE_OPTIONS.length > 100);
  assert.equal(tz.TIMEZONE_OPTIONS.find(option => option.id === "America/Los_Angeles")?.city, "旧金山");
  assert.ok(tz.TIMEZONE_OPTIONS.some(option => ![
    "Asia/Shanghai", "America/Los_Angeles", "America/New_York", "Europe/London", "Europe/Paris",
    "Asia/Tokyo", "Asia/Singapore", "Asia/Hong_Kong", "Australia/Sydney", "UTC"
  ].includes(option.id)));
  const ids = tz.TIMEZONE_OPTIONS.map(option => option.id);
  assert.deepEqual(ids, [...ids].sort((left, right) => left.localeCompare(right, "en")));
});

test("searches timezones by Chinese city, English alias, IANA id, and UTC offset", () => {
  const epochMs = Date.UTC(2026, 5, 18);
  for (const query of ["旧金山", "San Francisco", "Los Angeles", "America/Los_Angeles", "UTC-7"]) {
    const matches = tz.searchTimezoneOptions(query, { epochMs });
    assert.equal(matches[0]?.id, "America/Los_Angeles", query);
    assert.ok(matches.length <= 12);
  }
  assert.equal(tz.searchTimezoneOptions("UTC+8", { epochMs })[0]?.id, "Asia/Shanghai");
});

test("adaptive first-day scheduling starts today from target-zone now plus ten minutes", () => {
  const now = new Date(2026, 5, 18, 14, 23, 20);
  const start = tz.resolveDefaultAutomaticStart(now, {
    mode: "adaptive",
    dailyStartMinutes: 8 * 60,
    dailyEndMinutes: 23 * 60,
    leadMinutes: 10
  });
  assert.equal(formatWall(start), "2026-06-18 14:34");
});

test("adaptive first-day scheduling rolls to tomorrow after today's window", () => {
  const now = new Date(2026, 5, 18, 22, 55, 0);
  const start = tz.resolveDefaultAutomaticStart(now, {
    mode: "adaptive",
    dailyStartMinutes: 8 * 60,
    dailyEndMinutes: 23 * 60,
    leadMinutes: 10
  });
  assert.equal(formatWall(start), "2026-06-19 08:00");
});

test("fixed first-day scheduling uses today's fixed time or the next day when passed", () => {
  const before = tz.resolveDefaultAutomaticStart(new Date(2026, 5, 18, 7, 0, 0), {
    mode: "fixed",
    dailyStartMinutes: 8 * 60,
    dailyEndMinutes: 23 * 60
  });
  const after = tz.resolveDefaultAutomaticStart(new Date(2026, 5, 18, 9, 0, 0), {
    mode: "fixed",
    dailyStartMinutes: 8 * 60,
    dailyEndMinutes: 23 * 60
  });
  assert.equal(formatWall(before), "2026-06-18 08:00");
  assert.equal(formatWall(after), "2026-06-19 08:00");
});

test("creates deterministic signed jitter between five and twenty minutes", () => {
  const values = Array.from({ length: 50 }, (_, index) => tz.deterministicJitterMinutes(`post-${index}`, 5, 20));
  assert.deepEqual(values, Array.from({ length: 50 }, (_, index) => tz.deterministicJitterMinutes(`post-${index}`, 5, 20)));
  assert.ok(values.every(value => Math.abs(value) >= 5 && Math.abs(value) <= 20));
  assert.ok(values.some(value => value < 0));
  assert.ok(values.some(value => value > 0));
});

test("rejects an effective range whose end is already before the adjusted start", () => {
  assert.throws(() => tz.resolveEffectiveRange({
    configuredStart: new Date(2026, 5, 18, 8, 0),
    configuredEnd: new Date(2026, 5, 18, 12, 0),
    minimumStart: new Date(2026, 5, 18, 16, 1)
  }), /结束时间必须晚于当前可用开始时间/);
});

test("keeps jitter inside the effective scheduling window", () => {
  const base = new Date(2026, 5, 19, 8, 5);
  const result = tz.applyBoundedJitter(base, 20, {
    start: new Date(2026, 5, 19, 8, 0),
    end: new Date(2026, 5, 19, 8, 10)
  });
  assert.equal(formatWall(result), "2026-06-19 08:10");
});

test("does not let negative jitter erase the adaptive lead time", () => {
  const base = new Date(2026, 5, 19, 16, 10);
  const result = tz.applyBoundedJitter(base, -20, {
    start: new Date(2026, 5, 19, 16, 10),
    end: new Date(2026, 5, 19, 23, 0)
  });
  assert.equal(formatWall(result), "2026-06-19 16:10");
});

function formatWall(date) {
  const pad = value => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
