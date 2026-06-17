import fs from "node:fs";
import path from "node:path";
import { DEFAULT_PATHS, ensureDir, runTimestamp } from "./utils.js";

export class Logger {
  constructor({ logDir = DEFAULT_PATHS.logs, command = "run" } = {}) {
    ensureDir(logDir);
    this.logPath = path.join(logDir, `run-${runTimestamp()}-${command}.log`);
    this.stream = fs.createWriteStream(this.logPath, { flags: "a" });
  }

  line(level, message, data) {
    const entry = {
      ts: new Date().toISOString(),
      level,
      message
    };
    if (data !== undefined) {
      entry.data = data;
    }
    const text = JSON.stringify(entry);
    this.stream.write(`${text}\n`);
    const display = data === undefined ? message : `${message} ${JSON.stringify(data)}`;
    if (level === "error") {
      console.error(`[${level}] ${display}`);
    } else if (level === "warn") {
      console.warn(`[${level}] ${display}`);
    } else {
      console.log(`[${level}] ${display}`);
    }
  }

  info(message, data) {
    this.line("info", message, data);
  }

  warn(message, data) {
    this.line("warn", message, data);
  }

  error(message, data) {
    this.line("error", message, data);
  }

  debug(message, data) {
    this.line("debug", message, data);
  }

  close() {
    return new Promise((resolve) => {
      this.stream.end(resolve);
    });
  }
}

