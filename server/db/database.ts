import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import type { CaptureRecord, SecurityEventRecord } from '../../shared/schemas.js';
import type { DeviceCategory, DevicePreset } from '../../shared/devices.js';

export interface InsertCaptureInput {
  id: string;
  url: string;
  normalizedUrl: string;
  pageTitle: string;
  deviceId: string;
  deviceName: string;
  category: string;
  width: number;
  height: number;
  outputWidth: number;
  outputHeight: number;
  dpr: number;
  orientation: 'portrait' | 'landscape';
  mode: 'viewport' | 'fullpage' | 'selector' | 'clip';
  format: 'png' | 'webp' | 'jpeg' | 'pdf';
  selector: string | null;
  clipJson: string | null;
  framed: boolean;
  foldCreaseApplied?: boolean;
  fileName: string;
  fileSize: number;
  sha256: string;
  durationMs: number;
}

export interface InsertCustomPresetInput {
  id: string;
  name: string;
  category: DeviceCategory;
  width: number;
  height: number;
  dpr: number;
  isMobile: boolean;
  hasTouch: boolean;
  isFoldable: boolean;
  foldAxis: 'vertical' | 'horizontal' | null;
}

export interface ListCapturesOptions {
  limit?: number;
  offset?: number;
  category?: string;
  search?: string;
}

export interface PaginatedCapturesResult {
  captures: CaptureRecord[];
  total: number;
  limit: number;
  offset: number;
}

interface CaptureRow {
  id: string;
  url: string;
  normalized_url: string;
  page_title: string;
  device_id: string;
  device_name: string;
  category: string;
  width: number;
  height: number;
  output_width: number;
  output_height: number;
  dpr: number;
  orientation: 'portrait' | 'landscape';
  mode: 'viewport' | 'fullpage' | 'selector' | 'clip';
  format: 'png' | 'webp' | 'jpeg' | 'pdf';
  selector: string | null;
  clip_json: string | null;
  framed: number;
  fold_crease_applied: number;
  file_name: string;
  file_size: number;
  sha256: string;
  duration_ms: number;
  created_at: string;
}

interface SecurityEventRow {
  id: number;
  event_type: string;
  severity: 'info' | 'warn' | 'blocked' | 'critical';
  target_url: string | null;
  detail: string;
  created_at: string;
}

interface CustomPresetRow {
  id: string;
  name: string;
  category: DeviceCategory;
  width: number;
  height: number;
  dpr: number;
  is_mobile: number;
  has_touch: number;
  is_foldable: number;
  fold_axis: 'vertical' | 'horizontal' | null;
}

export class ScrennerDatabase {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
    }
    this.db = new DatabaseSync(dbPath);
    this.initialize();
  }

  private initialize(): void {
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS captures (
        id TEXT PRIMARY KEY NOT NULL,
        url TEXT NOT NULL CHECK (length(url) <= 2048),
        normalized_url TEXT NOT NULL CHECK (length(normalized_url) <= 2048),
        page_title TEXT NOT NULL DEFAULT '',
        device_id TEXT NOT NULL,
        device_name TEXT NOT NULL,
        category TEXT NOT NULL,
        width INTEGER NOT NULL CHECK (width >= 200 AND width <= 8192),
        height INTEGER NOT NULL CHECK (height >= 200 AND height <= 8192),
        output_width INTEGER NOT NULL CHECK (output_width >= 1),
        output_height INTEGER NOT NULL CHECK (output_height >= 1),
        dpr REAL NOT NULL CHECK (dpr >= 1 AND dpr <= 4),
        orientation TEXT NOT NULL CHECK (orientation IN ('portrait', 'landscape')),
        mode TEXT NOT NULL CHECK (mode IN ('viewport', 'fullpage', 'selector', 'clip')),
        format TEXT NOT NULL CHECK (format IN ('png', 'webp', 'jpeg', 'pdf')),
        selector TEXT,
        clip_json TEXT,
        framed INTEGER NOT NULL DEFAULT 0 CHECK (framed IN (0, 1)),
        fold_crease_applied INTEGER NOT NULL DEFAULT 0 CHECK (fold_crease_applied IN (0, 1)),
        file_name TEXT NOT NULL UNIQUE,
        file_size INTEGER NOT NULL CHECK (file_size >= 0),
        sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
        duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );

      CREATE INDEX IF NOT EXISTS idx_captures_created_at ON captures(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_captures_category ON captures(category);
      CREATE INDEX IF NOT EXISTS idx_captures_category_created_at ON captures(category, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_captures_device_id ON captures(device_id);
      CREATE INDEX IF NOT EXISTS idx_captures_normalized_url ON captures(normalized_url);

      CREATE TABLE IF NOT EXISTS security_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_type TEXT NOT NULL,
        severity TEXT NOT NULL CHECK (severity IN ('info', 'warn', 'blocked', 'critical')),
        target_url TEXT,
        detail TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );

      CREATE INDEX IF NOT EXISTS idx_security_events_created_at ON security_events(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_security_events_severity ON security_events(severity);

      CREATE TABLE IF NOT EXISTS custom_presets (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL UNIQUE CHECK (length(name) >= 2 AND length(name) <= 60),
        category TEXT NOT NULL CHECK (category IN ('foldable', 'mobile', 'tablet', 'laptop', 'desktop', 'tv-social')),
        width INTEGER NOT NULL CHECK (width >= 200 AND width <= 4096),
        height INTEGER NOT NULL CHECK (height >= 200 AND height <= 4096),
        dpr REAL NOT NULL CHECK (dpr >= 1 AND dpr <= 4),
        is_mobile INTEGER NOT NULL DEFAULT 0 CHECK (is_mobile IN (0, 1)),
        has_touch INTEGER NOT NULL DEFAULT 0 CHECK (has_touch IN (0, 1)),
        is_foldable INTEGER NOT NULL DEFAULT 0 CHECK (is_foldable IN (0, 1)),
        fold_axis TEXT CHECK (fold_axis IS NULL OR fold_axis IN ('vertical', 'horizontal')),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );

      CREATE INDEX IF NOT EXISTS idx_custom_presets_category ON custom_presets(category);
    `);

    // Idempotent schema migration for pre-existing local databases
    const captureCols = this.db
      .prepare('PRAGMA table_info(captures)')
      .all() as Array<{ name: string }>;
    if (!captureCols.some((c) => c.name === 'fold_crease_applied')) {
      this.db.exec(
        'ALTER TABLE captures ADD COLUMN fold_crease_applied INTEGER NOT NULL DEFAULT 0 CHECK (fold_crease_applied IN (0, 1))',
      );
    }
  }

  public insertCapture(input: InsertCaptureInput): CaptureRecord {
    const stmt = this.db.prepare(`
      INSERT INTO captures (
        id, url, normalized_url, page_title, device_id, device_name, category,
        width, height, output_width, output_height, dpr, orientation, mode, format,
        selector, clip_json, framed, fold_crease_applied, file_name, file_size, sha256, duration_ms
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?
      )
    `);
    stmt.run(
      input.id,
      input.url,
      input.normalizedUrl,
      input.pageTitle,
      input.deviceId,
      input.deviceName,
      input.category,
      input.width,
      input.height,
      input.outputWidth,
      input.outputHeight,
      input.dpr,
      input.orientation,
      input.mode,
      input.format,
      input.selector,
      input.clipJson,
      input.framed ? 1 : 0,
      input.foldCreaseApplied ? 1 : 0,
      input.fileName,
      input.fileSize,
      input.sha256,
      input.durationMs,
    );
    const created = this.getCaptureById(input.id);
    if (!created) {
      throw new Error('Failed to load inserted capture record');
    }
    return created;
  }

  public getCaptureById(id: string): CaptureRecord | null {
    const stmt = this.db.prepare(`
      SELECT
        id, url, normalized_url, page_title, device_id, device_name, category,
        width, height, output_width, output_height, dpr, orientation, mode, format,
        selector, clip_json, framed, fold_crease_applied, file_name, file_size, sha256, duration_ms, created_at
      FROM captures
      WHERE id = ?
    `);
    const row = stmt.get(id) as CaptureRow | undefined;
    return row ? this.mapCaptureRow(row) : null;
  }

  private escapeLikePattern(term: string): string {
    return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
  }

  private normalizePagination(options?: Pick<ListCapturesOptions, 'limit' | 'offset'>): { limit: number; offset: number } {
    const rawLimit = options?.limit;
    const limit =
      typeof rawLimit === 'number' && Number.isFinite(rawLimit)
        ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200)
        : 60;

    const rawOffset = options?.offset;
    const offset =
      typeof rawOffset === 'number' && Number.isFinite(rawOffset)
        ? Math.max(Math.trunc(rawOffset), 0)
        : 0;

    return { limit, offset };
  }

  private buildCaptureWhereClause(options?: Pick<ListCapturesOptions, 'category' | 'search'>): {
    whereClause: string;
    params: string[];
  } {
    const conditions: string[] = [];
    const params: string[] = [];

    if (options?.category && options.category !== 'all') {
      conditions.push('category = ?');
      params.push(options.category);
    }

    if (options?.search && options.search.trim().length > 0) {
      conditions.push(
        "(url LIKE ? ESCAPE '\\' OR normalized_url LIKE ? ESCAPE '\\' OR device_name LIKE ? ESCAPE '\\' OR page_title LIKE ? ESCAPE '\\')",
      );
      const pattern = `%${this.escapeLikePattern(options.search.trim())}%`;
      params.push(pattern, pattern, pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return { whereClause, params };
  }

  public listCapturesPaginated(options?: ListCapturesOptions): PaginatedCapturesResult {
    const { limit, offset } = this.normalizePagination(options);
    const { whereClause, params } = this.buildCaptureWhereClause(options);

    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM captures ${whereClause}`)
      .get(...params) as { cnt: number } | undefined;
    const total = Number(countRow?.cnt ?? 0);

    const stmt = this.db.prepare(`
      SELECT
        id, url, normalized_url, page_title, device_id, device_name, category,
        width, height, output_width, output_height, dpr, orientation, mode, format,
        selector, clip_json, framed, fold_crease_applied, file_name, file_size, sha256, duration_ms, created_at
      FROM captures
      ${whereClause}
      ORDER BY created_at DESC, rowid DESC
      LIMIT ? OFFSET ?
    `);
    const rows = stmt.all(...params, limit, offset) as unknown as CaptureRow[];

    return {
      captures: rows.map((r) => this.mapCaptureRow(r)),
      total,
      limit,
      offset,
    };
  }

  public listCaptures(options?: ListCapturesOptions): CaptureRecord[] {
    return this.listCapturesPaginated(options).captures;
  }

  public getCapturesByIds(ids: string[]): CaptureRecord[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(', ');
    const stmt = this.db.prepare(`
      SELECT
        id, url, normalized_url, page_title, device_id, device_name, category,
        width, height, output_width, output_height, dpr, orientation, mode, format,
        selector, clip_json, framed, fold_crease_applied, file_name, file_size, sha256, duration_ms, created_at
      FROM captures
      WHERE id IN (${placeholders})
      ORDER BY created_at DESC
    `);
    const rows = stmt.all(...ids) as unknown as CaptureRow[];
    return rows.map((r) => this.mapCaptureRow(r));
  }

  public deleteCapture(id: string): CaptureRecord | null {
    const existing = this.getCaptureById(id);
    if (!existing) return null;
    this.db.prepare('DELETE FROM captures WHERE id = ?').run(id);
    return existing;
  }

  public purgeAllCaptures(): CaptureRecord[] {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const rows = this.db
        .prepare(`
          SELECT
            id, url, normalized_url, page_title, device_id, device_name, category,
            width, height, output_width, output_height, dpr, orientation, mode, format,
            selector, clip_json, framed, fold_crease_applied, file_name, file_size, sha256, duration_ms, created_at
          FROM captures
          ORDER BY created_at DESC, rowid DESC
        `)
        .all() as unknown as CaptureRow[];
      const all = rows.map((r) => this.mapCaptureRow(r));
      this.db.prepare('DELETE FROM captures').run();
      this.db.exec('COMMIT');
      return all;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public getCaptureStats(): { totalCaptures: number; storageBytes: number } {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(file_size), 0) AS bytes FROM captures')
      .get() as { cnt: number; bytes: number };
    return {
      totalCaptures: Number(row.cnt ?? 0),
      storageBytes: Number(row.bytes ?? 0),
    };
  }

  public logSecurityEvent(
    eventType: string,
    severity: 'info' | 'warn' | 'blocked' | 'critical',
    detail: string,
    targetUrl?: string | null,
  ): void {
    const sanitizedUrl = targetUrl ? targetUrl.slice(0, 500) : null;
    const sanitizedDetail = detail.slice(0, 500);
    this.db
      .prepare('INSERT INTO security_events (event_type, severity, target_url, detail) VALUES (?, ?, ?, ?)')
      .run(eventType, severity, sanitizedUrl, sanitizedDetail);
  }

  public listSecurityEvents(limit = 50): SecurityEventRecord[] {
    const safeLimit = Math.min(Math.max(limit, 1), 200);
    const rows = this.db
      .prepare(
        'SELECT id, event_type, severity, target_url, detail, created_at FROM security_events ORDER BY id DESC LIMIT ?',
      )
      .all(safeLimit) as unknown as SecurityEventRow[];

    return rows.map((r) => ({
      id: r.id,
      eventType: r.event_type,
      severity: r.severity,
      targetUrl: r.target_url,
      detail: r.detail,
      createdAt: r.created_at,
    }));
  }

  public countBlockedSecurityEvents(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM security_events WHERE severity IN ('blocked', 'critical')")
      .get() as { cnt: number };
    return Number(row.cnt ?? 0);
  }

  public insertCustomPreset(input: InsertCustomPresetInput): DevicePreset {
    this.db
      .prepare(`
        INSERT INTO custom_presets (
          id, name, category, width, height, dpr, is_mobile, has_touch, is_foldable, fold_axis
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.id,
        input.name,
        input.category,
        input.width,
        input.height,
        input.dpr,
        input.isMobile ? 1 : 0,
        input.hasTouch ? 1 : 0,
        input.isFoldable ? 1 : 0,
        input.foldAxis,
      );

    const created = this.getCustomPresetById(input.id);
    if (!created) {
      throw new Error('Failed to load custom preset');
    }
    return created;
  }

  public getCustomPresetById(id: string): DevicePreset | null {
    const row = this.db
      .prepare(
        'SELECT id, name, category, width, height, dpr, is_mobile, has_touch, is_foldable, fold_axis FROM custom_presets WHERE id = ?',
      )
      .get(id) as CustomPresetRow | undefined;
    return row ? this.mapCustomPresetRow(row) : null;
  }

  public listCustomPresets(): DevicePreset[] {
    const rows = this.db
      .prepare(
        'SELECT id, name, category, width, height, dpr, is_mobile, has_touch, is_foldable, fold_axis FROM custom_presets ORDER BY created_at DESC',
      )
      .all() as unknown as CustomPresetRow[];
    return rows.map((r) => this.mapCustomPresetRow(r));
  }

  public deleteCustomPreset(id: string): boolean {
    const res = this.db.prepare('DELETE FROM custom_presets WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  public close(): void {
    this.db.close();
  }

  private mapCaptureRow(r: CaptureRow): CaptureRecord {
    return {
      id: r.id,
      url: r.url,
      normalizedUrl: r.normalized_url,
      pageTitle: r.page_title,
      deviceId: r.device_id,
      deviceName: r.device_name,
      category: r.category,
      width: r.width,
      height: r.height,
      outputWidth: r.output_width,
      outputHeight: r.output_height,
      dpr: r.dpr,
      orientation: r.orientation,
      mode: r.mode,
      format: r.format,
      selector: r.selector,
      clipJson: r.clip_json,
      framed: r.framed === 1,
      foldCreaseApplied: r.fold_crease_applied === 1,
      fileName: r.file_name,
      fileSize: r.file_size,
      sha256: r.sha256,
      durationMs: r.duration_ms,
      createdAt: r.created_at,
    };
  }

  private mapCustomPresetRow(r: CustomPresetRow): DevicePreset {
    return {
      id: r.id,
      name: r.name,
      shortName: r.name.slice(0, 18),
      category: r.category,
      width: r.width,
      height: r.height,
      defaultDpr: r.dpr,
      isMobile: r.is_mobile === 1,
      hasTouch: r.has_touch === 1,
      isFoldable: r.is_foldable === 1,
      foldConfig:
        r.is_foldable === 1 && r.fold_axis
          ? {
              axis: r.fold_axis,
              foldPositionPercent: 50,
              state: 'unfolded',
              hingeWidthPx: 12,
            }
          : undefined,
      userAgent:
        r.is_mobile === 1
          ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1'
          : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
      aspectRatio: `${r.width}:${r.height}`,
      specLabel: `Custom ${r.width}×${r.height} @${r.dpr}x`,
      isCustom: true,
    };
  }
}
