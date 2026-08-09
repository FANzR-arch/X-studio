import { DatabaseSync } from "node:sqlite";
import { DEFAULT_PATHS, ensureDir, isoNow } from "./utils.js";
import path from "node:path";

function json(value) {
  if (value === undefined || value === null) {
    return null;
  }
  return JSON.stringify(value, null, 2);
}

function parseJson(value, fallback) {
  if (!value) {
    return fallback;
  }
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export class ArchiveDb {
  constructor(dbPath = DEFAULT_PATHS.db) {
    ensureDir(path.dirname(dbPath));
    this.dbPath = dbPath;
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec("PRAGMA busy_timeout = 5000");
    this.init();
  }

  init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS posts (
        post_id TEXT PRIMARY KEY,
        canonical_url TEXT NOT NULL UNIQUE,
        author_handle TEXT,
        author_name TEXT,
        created_at TEXT,
        full_text TEXT,
        expanded_text TEXT,
        thread_context_json TEXT,
        comments_json TEXT,
        quoted_post_json TEXT,
        reply_to_json TEXT,
        media_json TEXT,
        external_links_json TEXT,
        hashtags_json TEXT,
        metrics_json TEXT,
        json_path TEXT,
        raw_html_path TEXT,
        screenshot_path TEXT,
        markdown_path TEXT,
        collected_at TEXT,
        parse_status TEXT,
        error_message TEXT,
        source TEXT,
        original_url TEXT,
        discovered_at TEXT,
        updated_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_posts_author_created
        ON posts(author_handle, created_at);

      CREATE TABLE IF NOT EXISTS jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url TEXT NOT NULL UNIQUE,
        post_id TEXT,
        handle TEXT,
        source TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        error_message TEXT,
        discovered_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_run_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_jobs_status
        ON jobs(status, updated_at);

      CREATE INDEX IF NOT EXISTS idx_jobs_handle
        ON jobs(handle, status);

      CREATE TABLE IF NOT EXISTS runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        command TEXT NOT NULL,
        args_json TEXT,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        error_message TEXT
      );
    `);
    this.addColumnIfMissing("posts", "json_path", "TEXT");
    this.addColumnIfMissing("posts", "comments_json", "TEXT");
  }

  addColumnIfMissing(table, column, definition) {
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all();
    if (!columns.some((item) => item.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  beginRun(command, args) {
    const now = isoNow();
    const result = this.db.prepare(`
      INSERT INTO runs(command, args_json, status, started_at)
      VALUES (?, ?, 'running', ?)
    `).run(command, json(args), now);
    return result.lastInsertRowid;
  }

  finishRun(runId, status, errorMessage = null) {
    if (!runId) {
      return;
    }
    this.db.prepare(`
      UPDATE runs
      SET status = ?, finished_at = ?, error_message = ?
      WHERE id = ?
    `).run(status, isoNow(), errorMessage, runId);
  }

  upsertJob({ url, postId, handle, source }) {
    const now = isoNow();
    this.db.prepare(`
      INSERT INTO jobs(url, post_id, handle, source, status, discovered_at, updated_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?)
      ON CONFLICT(url) DO UPDATE SET
        post_id = COALESCE(excluded.post_id, jobs.post_id),
        handle = COALESCE(excluded.handle, jobs.handle),
        source = COALESCE(excluded.source, jobs.source),
        updated_at = excluded.updated_at
    `).run(url, postId || null, handle || null, source || null, now, now);
  }

  getJobByUrl(url) {
    return this.db.prepare("SELECT * FROM jobs WHERE url = ?").get(url);
  }

  markJob(url, status, errorMessage = null) {
    this.db.prepare(`
      UPDATE jobs
      SET status = ?, error_message = ?, updated_at = ?, last_run_at = ?
      WHERE url = ?
    `).run(status, errorMessage, isoNow(), isoNow(), url);
  }

  incrementJobAttempt(url) {
    this.db.prepare(`
      UPDATE jobs
      SET attempts = attempts + 1, status = 'running', updated_at = ?, last_run_at = ?
      WHERE url = ?
    `).run(isoNow(), isoNow(), url);
  }

  listJobs({ handle, statuses = ["pending"], limit = 20, includeExceeded = true, maxRetries = 2 } = {}) {
    const statusPlaceholders = statuses.map(() => "?").join(", ");
    const params = [...statuses];
    let sql = `SELECT * FROM jobs WHERE status IN (${statusPlaceholders})`;
    if (handle) {
      sql += " AND lower(handle) = lower(?)";
      params.push(handle);
    }
    if (!includeExceeded) {
      sql += " AND attempts <= ?";
      params.push(maxRetries);
    }
    sql += " ORDER BY discovered_at ASC, id ASC LIMIT ?";
    params.push(limit);
    return this.db.prepare(sql).all(...params);
  }

  savePost(post) {
    const now = isoNow();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare(`
        INSERT INTO posts(
          post_id,
          canonical_url,
          author_handle,
          author_name,
          created_at,
          full_text,
          expanded_text,
          thread_context_json,
          comments_json,
          quoted_post_json,
          reply_to_json,
          media_json,
          external_links_json,
          hashtags_json,
          metrics_json,
          json_path,
          raw_html_path,
          screenshot_path,
          markdown_path,
          collected_at,
          parse_status,
          error_message,
          source,
          original_url,
          discovered_at,
          updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(post_id) DO UPDATE SET
          canonical_url = excluded.canonical_url,
          author_handle = excluded.author_handle,
          author_name = excluded.author_name,
          created_at = COALESCE(excluded.created_at, posts.created_at),
          full_text = excluded.full_text,
          expanded_text = excluded.expanded_text,
          thread_context_json = excluded.thread_context_json,
          comments_json = excluded.comments_json,
          quoted_post_json = excluded.quoted_post_json,
          reply_to_json = excluded.reply_to_json,
          media_json = excluded.media_json,
          external_links_json = excluded.external_links_json,
          hashtags_json = excluded.hashtags_json,
          metrics_json = excluded.metrics_json,
          json_path = excluded.json_path,
          raw_html_path = excluded.raw_html_path,
          screenshot_path = excluded.screenshot_path,
          markdown_path = COALESCE(excluded.markdown_path, posts.markdown_path),
          collected_at = excluded.collected_at,
          parse_status = excluded.parse_status,
          error_message = excluded.error_message,
          source = excluded.source,
          original_url = excluded.original_url,
          updated_at = excluded.updated_at
      `).run(
        post.post_id,
        post.canonical_url,
        post.author_handle || null,
        post.author_name || null,
        post.created_at || null,
        post.full_text || null,
        post.expanded_text || null,
        json(post.thread_context),
        json(post.comments),
        json(post.quoted_post),
        json(post.reply_to),
        json(post.media),
        json(post.external_links),
        json(post.hashtags),
        json(post.metrics),
        post.json_path || null,
        post.raw_html_path || null,
        post.screenshot_path || null,
        post.markdown_path || null,
        post.collected_at || now,
        post.parse_status || "ok",
        post.error_message || null,
        post.source || null,
        post.original_url || null,
        post.discovered_at || now,
        now
      );
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  updatePostMarkdownPath(postId, markdownPath) {
    this.db.prepare(`
      UPDATE posts
      SET markdown_path = ?, updated_at = ?
      WHERE post_id = ?
    `).run(markdownPath, isoNow(), postId);
  }

  getPost(postId) {
    return this.hydratePost(this.db.prepare("SELECT * FROM posts WHERE post_id = ?").get(postId));
  }

  listPostsByHandle(handle) {
    return this.db.prepare(`
      SELECT * FROM posts
      WHERE lower(author_handle) = lower(?)
      ORDER BY COALESCE(created_at, collected_at) DESC
    `).all(handle).map((row) => this.hydratePost(row));
  }

  samplePosts({ handle, limit = 10 } = {}) {
    const params = [];
    let sql = "SELECT * FROM posts";
    if (handle) {
      sql += " WHERE lower(author_handle) = lower(?)";
      params.push(handle);
    }
    sql += " ORDER BY RANDOM() LIMIT ?";
    params.push(limit);
    return this.db.prepare(sql).all(...params).map((row) => this.hydratePost(row));
  }

  counts() {
    const postCount = this.db.prepare("SELECT COUNT(*) AS count FROM posts").get().count;
    const jobRows = this.db.prepare("SELECT status, COUNT(*) AS count FROM jobs GROUP BY status").all();
    return {
      posts: postCount,
      jobs: Object.fromEntries(jobRows.map((row) => [row.status, row.count]))
    };
  }

  hydratePost(row) {
    if (!row) {
      return null;
    }
    return {
      ...row,
      thread_context: parseJson(row.thread_context_json, []),
      comments: parseJson(row.comments_json, []),
      quoted_post: parseJson(row.quoted_post_json, null),
      reply_to: parseJson(row.reply_to_json, null),
      media: parseJson(row.media_json, []),
      external_links: parseJson(row.external_links_json, []),
      hashtags: parseJson(row.hashtags_json, []),
      metrics: parseJson(row.metrics_json, {})
    };
  }

  close() {
    this.db.close();
  }
}
