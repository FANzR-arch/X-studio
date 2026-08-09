(function initTimezoneCore(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.XnsTimezone = api;
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  "use strict";

  const CURATED_TIMEZONE_OPTIONS = [
    { id: "Asia/Shanghai", city: "北京", aliases: ["上海", "中国", "beijing", "shanghai", "utc+8"] },
    { id: "America/Los_Angeles", city: "旧金山", aliases: ["洛杉矶", "san francisco", "los angeles", "pacific"] },
    { id: "America/New_York", city: "纽约", aliases: ["new york", "eastern"] },
    { id: "Europe/London", city: "伦敦", aliases: ["london", "英国"] },
    { id: "Europe/Paris", city: "巴黎", aliases: ["paris", "法国"] },
    { id: "Asia/Tokyo", city: "东京", aliases: ["tokyo", "日本"] },
    { id: "Asia/Singapore", city: "新加坡", aliases: ["singapore"] },
    { id: "Asia/Hong_Kong", city: "香港", aliases: ["hong kong"] },
    { id: "Australia/Sydney", city: "悉尼", aliases: ["sydney", "澳大利亚"] },
    { id: "UTC", city: "协调世界时", aliases: ["gmt", "utc+0"] }
  ];
  const TIMEZONE_OPTIONS = buildTimezoneOptions();

  const formatterCache = new Map();
  const timezoneSearchOffsetCache = new Map();

  function buildTimezoneOptions() {
    let supported = [];
    try {
      supported = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
    } catch (_error) {
      supported = [];
    }

    const curatedById = new Map(CURATED_TIMEZONE_OPTIONS.map((option) => [option.id, option]));
    const runtimeIds = supported.length
      ? supported
      : CURATED_TIMEZONE_OPTIONS.map((option) => option.id);
    const ids = [...new Set([...runtimeIds, "UTC"])]
      .sort((left, right) => left.localeCompare(right, "en"));
    return ids.map((id) => {
      const curated = curatedById.get(id);
      if (curated) return { ...curated, aliases: [...curated.aliases] };
      const parts = id.split("/");
      const city = (parts.at(-1) || id).replaceAll("_", " ");
      return {
        id,
        city,
        aliases: [city, parts[0] || "", id.replaceAll("_", " ")].filter(Boolean)
      };
    });
  }

  function assertTimeZone(timeZone) {
    const value = String(timeZone || "").trim();
    if (!value) throw new Error("请选择目标时区。");
    try {
      new Intl.DateTimeFormat("en", { timeZone: value }).format(0);
    } catch (_error) {
      throw new Error(`无效的目标时区：${value}`);
    }
    return value;
  }

  function getPartsFormatter(timeZone) {
    const zone = assertTimeZone(timeZone);
    if (!formatterCache.has(zone)) {
      formatterCache.set(zone, new Intl.DateTimeFormat("en-CA", {
        timeZone: zone,
        calendar: "gregory",
        numberingSystem: "latn",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23"
      }));
    }
    return formatterCache.get(zone);
  }

  function getEpochParts(epochMs, timeZone) {
    const epoch = Number(epochMs);
    if (!Number.isFinite(epoch)) throw new Error("时间戳无效。");
    const values = {};
    for (const part of getPartsFormatter(timeZone).formatToParts(new Date(epoch))) {
      if (part.type !== "literal") values[part.type] = Number(part.value);
    }
    if (values.hour === 24) values.hour = 0;
    return {
      year: values.year,
      month: values.month,
      day: values.day,
      hour: values.hour,
      minute: values.minute,
      second: values.second
    };
  }

  function getWallParts(wallDate) {
    if (!(wallDate instanceof Date) || Number.isNaN(wallDate.getTime())) {
      throw new Error("目标时区时间无效。");
    }
    return {
      year: wallDate.getFullYear(),
      month: wallDate.getMonth() + 1,
      day: wallDate.getDate(),
      hour: wallDate.getHours(),
      minute: wallDate.getMinutes(),
      second: wallDate.getSeconds(),
      millisecond: wallDate.getMilliseconds()
    };
  }

  function getOffsetMinutes(epochMs, timeZone) {
    const epoch = Number(epochMs);
    const parts = getEpochParts(epoch, timeZone);
    const representedAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );
    const epochWithoutMilliseconds = Math.trunc(epoch / 1000) * 1000;
    return Math.round((representedAsUtc - epochWithoutMilliseconds) / 60_000);
  }

  function epochToWallDate(epochMs, timeZone) {
    const epoch = Number(epochMs);
    const parts = getEpochParts(epoch, timeZone);
    return new Date(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
      ((epoch % 1000) + 1000) % 1000
    );
  }

  function wallDateToEpoch(wallDate, timeZone) {
    const zone = assertTimeZone(timeZone);
    const target = getWallParts(wallDate);
    const approximate = Date.UTC(
      target.year,
      target.month - 1,
      target.day,
      target.hour,
      target.minute,
      target.second,
      target.millisecond
    );
    const offsets = new Set();
    for (const hours of [-48, -36, -24, -12, 0, 12, 24, 36, 48]) {
      offsets.add(getOffsetMinutes(approximate + hours * 3_600_000, zone));
    }

    const matches = [];
    for (const offset of offsets) {
      const candidate = approximate - offset * 60_000;
      const actual = getEpochParts(candidate, zone);
      if (sameWallParts(target, actual)) matches.push(candidate);
    }
    const uniqueMatches = [...new Set(matches)].sort((a, b) => a - b);
    if (uniqueMatches.length === 0) {
      throw new Error(`该时区中不存在这个本地时间：${formatWallDate(wallDate)}`);
    }
    if (uniqueMatches.length > 1) {
      throw new Error(`该时区中这个本地时间重复出现：${formatWallDate(wallDate)}`);
    }
    return uniqueMatches[0];
  }

  function sameWallParts(expected, actual) {
    return expected.year === actual.year
      && expected.month === actual.month
      && expected.day === actual.day
      && expected.hour === actual.hour
      && expected.minute === actual.minute
      && expected.second === actual.second;
  }

  function formatEpochInZone(epochMs, timeZone) {
    const parts = getEpochParts(epochMs, timeZone);
    return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}`;
  }

  function formatWallDate(wallDate) {
    const parts = getWallParts(wallDate);
    return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}`;
  }

  function formatZoneLabel(timeZone, epochMs = Date.now()) {
    const zone = assertTimeZone(timeZone);
    const offset = getOffsetMinutes(epochMs, zone);
    const sign = offset < 0 ? "−" : "+";
    const absolute = Math.abs(offset);
    const hours = Math.floor(absolute / 60);
    const minutes = absolute % 60;
    const city = TIMEZONE_OPTIONS.find((option) => option.id === zone)?.city
      || zone.split("/").pop().replaceAll("_", " ");
    return `UTC${sign}${pad(hours)}:${pad(minutes)} · ${city}`;
  }

  function searchTimezoneOptions(query, { limit = 12, epochMs = Date.now() } = {}) {
    const needle = normalizeTimezoneSearchText(query);
    if (!needle) return [];
    const includeOffset = needle.startsWith("utc");
    const ranked = [];
    for (const option of TIMEZONE_OPTIONS) {
      const values = [
        option.id,
        option.city,
        ...(option.aliases || []),
        ...(includeOffset ? [getCachedTimezoneOffsetLabel(option.id, epochMs)] : [])
      ].map(normalizeTimezoneSearchText);
      const exact = values.some((value) => value === needle);
      const starts = values.some((value) => value.startsWith(needle));
      const includes = values.some((value) => value.includes(needle));
      if (!includes) continue;
      const curatedIndex = CURATED_TIMEZONE_OPTIONS.findIndex((candidate) => candidate.id === option.id);
      ranked.push({ option, score: exact ? 0 : starts ? 1 : 2, preferred: curatedIndex < 0 ? 999 : curatedIndex });
    }
    return ranked
      .sort((left, right) => left.score - right.score || left.preferred - right.preferred || left.option.id.localeCompare(right.option.id, "en"))
      .slice(0, Math.max(1, Number(limit) || 12))
      .map(({ option }) => option);
  }

  function getCachedTimezoneOffsetLabel(timeZone, epochMs) {
    const bucket = Math.floor(Number(epochMs) / 3_600_000);
    const cached = timezoneSearchOffsetCache.get(timeZone);
    if (cached?.bucket === bucket) return cached.label;
    const label = formatZoneLabel(timeZone, epochMs);
    timezoneSearchOffsetCache.set(timeZone, { bucket, label });
    return label;
  }

  function normalizeTimezoneSearchText(value) {
    return String(value || "")
      .trim()
      .toLowerCase()
      .replaceAll("−", "-")
      .replace(/utc([+-])0(\d)/g, "utc$1$2")
      .replace(/[_\s]+/g, " ");
  }

  function resolveDefaultAutomaticStart(nowWallDate, options = {}) {
    if (!(nowWallDate instanceof Date) || Number.isNaN(nowWallDate.getTime())) {
      throw new Error("目标时区当前时间无效。");
    }
    const dailyStartMinutes = normalizeMinuteOfDay(options.dailyStartMinutes, 8 * 60, "每日开始");
    const dailyEndMinutes = normalizeMinuteOfDay(options.dailyEndMinutes, 23 * 60, "每日结束");
    if (dailyStartMinutes >= dailyEndMinutes) throw new Error("每日结束时间必须晚于每日开始时间。");

    const mode = options.mode === "fixed" ? "fixed" : "adaptive";
    const leadMinutes = Math.max(1, Math.floor(Number(options.leadMinutes || 10)));
    const todayStart = wallDateAtMinute(nowWallDate, dailyStartMinutes);
    const todayEnd = wallDateAtMinute(nowWallDate, dailyEndMinutes);

    if (mode === "fixed") {
      if (todayStart.getTime() > nowWallDate.getTime() + 60_000) return todayStart;
      return wallDateAtMinute(addWallDays(nowWallDate, 1), dailyStartMinutes);
    }

    const adaptiveStart = roundWallDateUpToMinute(new Date(nowWallDate.getTime() + leadMinutes * 60_000));
    if (adaptiveStart.getTime() <= todayStart.getTime()) return todayStart;
    if (adaptiveStart.getTime() <= todayEnd.getTime()) return adaptiveStart;
    return wallDateAtMinute(addWallDays(nowWallDate, 1), dailyStartMinutes);
  }

  function deterministicJitterMinutes(seed, minMinutes = 5, maxMinutes = 20) {
    const minimum = Math.floor(Number(minMinutes));
    const maximum = Math.floor(Number(maxMinutes));
    if (!Number.isInteger(minimum) || !Number.isInteger(maximum) || minimum < 1 || minimum > maximum) {
      throw new Error("时间波动范围无效。");
    }
    const magnitudeHash = stableHash(String(seed || ""));
    const directionHash = stableHash(`${seed}|direction`);
    const magnitude = minimum + (magnitudeHash % (maximum - minimum + 1));
    return directionHash % 2 === 0 ? magnitude : -magnitude;
  }

  function resolveEffectiveRange({ configuredStart, configuredEnd = null, minimumStart }) {
    assertDate(configuredStart, "排期开始时间");
    assertDate(minimumStart, "当前可用开始时间");
    if (configuredEnd) assertDate(configuredEnd, "排期结束时间");
    const start = new Date(Math.max(configuredStart.getTime(), minimumStart.getTime()));
    const end = configuredEnd ? new Date(configuredEnd) : null;
    if (end && end.getTime() <= start.getTime()) {
      throw new Error("排期结束时间必须晚于当前可用开始时间。");
    }
    return { start, end };
  }

  function applyBoundedJitter(baseDate, offsetMinutes, window, previousDate = null) {
    assertDate(baseDate, "自动排期时间");
    assertDate(window?.start, "排期窗口开始");
    assertDate(window?.end, "排期窗口结束");
    if (window.end.getTime() < window.start.getTime()) throw new Error("排期窗口无效。");
    let epoch = baseDate.getTime() + Number(offsetMinutes || 0) * 60_000;
    epoch = Math.max(window.start.getTime(), Math.min(window.end.getTime(), epoch));
    if (previousDate) {
      assertDate(previousDate, "上一条自动排期时间");
      const nextMinute = previousDate.getTime() + 60_000;
      if (nextMinute > window.end.getTime()) throw new Error("排期窗口容量不足，无法保持任务顺序。");
      epoch = Math.max(epoch, nextMinute);
    }
    return new Date(epoch);
  }

  function assertDate(value, label) {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) throw new Error(`${label}无效。`);
  }

  function stableHash(value) {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function normalizeMinuteOfDay(value, fallback, label) {
    const minutes = value === undefined || value === null || value === "" ? fallback : Number(value);
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1439) throw new Error(`${label}时间无效。`);
    return minutes;
  }

  function wallDateAtMinute(date, minuteOfDay) {
    const next = new Date(date);
    next.setHours(Math.floor(minuteOfDay / 60), minuteOfDay % 60, 0, 0);
    return next;
  }

  function addWallDays(date, amount) {
    const next = new Date(date);
    next.setDate(next.getDate() + amount);
    return next;
  }

  function roundWallDateUpToMinute(date) {
    const next = new Date(date);
    if (next.getSeconds() || next.getMilliseconds()) next.setMinutes(next.getMinutes() + 1);
    next.setSeconds(0, 0);
    return next;
  }

  function pad(value) {
    return String(value).padStart(2, "0");
  }

  return {
    TIMEZONE_OPTIONS,
    assertTimeZone,
    epochToWallDate,
    wallDateToEpoch,
    formatEpochInZone,
    formatZoneLabel,
    searchTimezoneOptions,
    getOffsetMinutes,
    resolveDefaultAutomaticStart,
    deterministicJitterMinutes,
    resolveEffectiveRange,
    applyBoundedJitter
  };
});
