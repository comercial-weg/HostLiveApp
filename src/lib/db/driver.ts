import "server-only";
import { promises as fs } from "fs";
import path from "path";
import { sheets as sheetsApi, auth as sheetsAuth } from "@googleapis/sheets";
import { TableName, headerOf, TABLES } from "./schema";

/** Satu sel mentah dari sheet. */
export type Cell = string | number | boolean | null;

export type WriteOp = {
  table: TableName;
  append?: Cell[][];
  /** rowIndex = indeks baris data (0 = baris pertama setelah header). */
  updates?: { rowIndex: number; values: Cell[] }[];
};

export interface Driver {
  /** Membaca beberapa tabel sekaligus (satu permintaan API untuk Sheets). */
  readMany(tables: TableName[]): Promise<Cell[][][]>;
  /** Menulis ke beberapa tabel sekaligus (satu permintaan API untuk Sheets). */
  commit(ops: WriteOp[]): Promise<void>;
  /** Membuat tab yang belum ada dan memastikan header sesuai skema. */
  ensureSchema(): Promise<{ created: string[]; updated: string[] }>;
}

/** Google menolak karena kuota/beban; aman dicoba lagi sebentar kemudian. */
export class DbBusyError extends Error {
  constructor(cause?: unknown) {
    super("Database (Google Sheets) sedang sibuk karena batas kuota. Tunggu sebentar lalu coba lagi.");
    this.name = "DbBusyError";
    this.cause = cause;
  }
}

function errStatus(e: unknown): number {
  const x = e as { code?: unknown; status?: unknown; response?: { status?: unknown } };
  const v = x?.response?.status ?? x?.status ?? x?.code;
  return typeof v === "number" ? v : Number(v) || 0;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Mencoba ulang saat kena kuota (429). Untuk baca, error server sementara
 * (5xx/koneksi putus) juga dicoba ulang; untuk tulis tidak, karena bisa jadi
 * sudah diterapkan dan mengulang akan menggandakan baris.
 */
export async function withRetry<R>(fn: () => Promise<R>, kind: "read" | "write"): Promise<R> {
  // Kuota Sheets dihitung per menit, jadi jeda dibuat cukup panjang (total ±30 detik)
  // supaya permintaan berikutnya jatuh di jendela menit yang baru.
  const quotaDelays = [1000, 2500, 5000, 9000, 13000];
  const transientDelays = [600, 1500, 3000];
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const st = errStatus(e);
      const code = (e as { code?: string })?.code;
      const quota = isQuotaError(e) || st === 429;
      const transient = kind === "read" && (st >= 500 || code === "ECONNRESET" || code === "ETIMEDOUT");
      if (!(quota || transient)) throw e;
      const delays = quota ? quotaDelays : transientDelays;
      if (quota) {
        g.__hlQuotaHits = (g.__hlQuotaHits ?? 0) + 1;
        console.warn(`[kuota] Google Sheets menolak (${kind}), percobaan ${i + 1}; total kejadian di instance ini: ${g.__hlQuotaHits}`);
      }
      if (i >= delays.length) throw quota ? new DbBusyError(e) : e;
      await sleep(delays[i] + Math.floor(Math.random() * 600));
    }
  }
}

const g = globalThis as unknown as { __hlQuotaHits?: number };

/** Galat kuota/rate limit dari Google (apa pun bentuk objeknya). */
export function isQuotaError(e: unknown): boolean {
  if (!e) return false;
  if (e instanceof Error && e.name === "DbBusyError") return true;
  return errStatus(e) === 429 || /quota exceeded|rate limit|RESOURCE_EXHAUSTED|too many requests/i.test(String((e as Error)?.message ?? e));
}

// ── Google Sheets ──────────────────────────────────────────────────────────

function colLetter(n: number): string {
  let s = "";
  n += 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/**
 * Menormalkan private key dari env. Menerima: nilai private_key apa adanya
 * (dengan \\n), dengan atau tanpa tanda kutip, baris baru asli, isi file JSON
 * lengkap, atau versi base64 dari salah satunya.
 */
export function normalizePrivateKey(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let v = raw.trim();
  if (!v.includes("-----BEGIN") && !v.startsWith("{") && /^[A-Za-z0-9+/=\s]+$/.test(v)) {
    try {
      const dec = Buffer.from(v, "base64").toString("utf8");
      if (dec.includes("-----BEGIN") || dec.trim().startsWith("{")) v = dec.trim();
    } catch {
      /* bukan base64 */
    }
  }
  if (v.startsWith("{")) {
    try {
      v = String(JSON.parse(v).private_key ?? "");
    } catch {
      /* bukan JSON */
    }
  }
  v = v.replace(/^['"]+|['",]+$/g, "").trim();
  v = v.replace(/\\r/g, "").replace(/\\n/g, "\n").replace(/\r/g, "");
  const m = /-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/.exec(v);
  if (!m) return v;
  const body = m[2].replace(/\s+/g, "");
  const lines = body.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${m[1]}-----\n${lines.join("\n")}\n-----END ${m[1]}-----\n`;
}

export function googleAuth(scopes: string[]) {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim().replace(/^['"]|['"]$/g, "");
  const key = normalizePrivateKey(process.env.GOOGLE_PRIVATE_KEY);
  if (key && !/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(key)) {
    throw new Error(
      "GOOGLE_PRIVATE_KEY tidak valid: harus berisi teks dari '-----BEGIN PRIVATE KEY-----' sampai '-----END PRIVATE KEY-----' (nilai private_key di file JSON).",
    );
  }
  if (!email || !key) {
    throw new Error(
      "GOOGLE_SERVICE_ACCOUNT_EMAIL dan GOOGLE_PRIVATE_KEY belum diisi. Lihat README bagian Setup Google.",
    );
  }
  return new sheetsAuth.JWT({ email, key, scopes });
}

class SheetsDriver implements Driver {
  private api = sheetsApi({
    version: "v4",
    auth: googleAuth(["https://www.googleapis.com/auth/spreadsheets"]),
  });
  constructor(private spreadsheetId: string) {}

  private range(table: TableName, from = "A1") {
    const last = colLetter(headerOf(table).length - 1);
    return `'${table}'!${from}:${last}`;
  }

  private sheetIds: Map<string, number> | null = null;
  private colCounts = new Map<string, number>();

  private async loadMeta() {
    const meta = await withRetry(
      () => this.api.spreadsheets.get({ spreadsheetId: this.spreadsheetId, fields: "sheets.properties(sheetId,title,gridProperties.columnCount)" }),
      "read",
    );
    this.sheetIds = new Map((meta.data.sheets ?? []).map((s) => [s.properties?.title ?? "", s.properties?.sheetId ?? 0]));
    this.colCounts = new Map((meta.data.sheets ?? []).map((s) => [s.properties?.title ?? "", s.properties?.gridProperties?.columnCount ?? 26]));
  }

  private async sheetId(table: TableName): Promise<number> {
    if (!this.sheetIds || !this.sheetIds.has(table)) await this.loadMeta();
    const id = this.sheetIds!.get(table);
    if (id === undefined) throw new Error(`Tab "${table}" belum ada di spreadsheet. Jalankan setup.`);
    return id;
  }

  /**
   * Permintaan untuk melebarkan tab yang kolomnya kurang dari skema (kolom baru
   * selalu di akhir) sekaligus menulis judul kolom barunya. Tanpa ini, baca/tulis
   * ke kolom di luar batas grid ditolak Google ("exceeds grid limits").
   */
  private async widenRequests(tables: TableName[]): Promise<object[]> {
    const out: object[] = [];
    for (const t of new Set(tables)) {
      const sheetId = await this.sheetId(t);
      const want = headerOf(t);
      const have = this.colCounts.get(t) ?? 26;
      if (have >= want.length) continue;
      out.push({ appendDimension: { sheetId, dimension: "COLUMNS", length: want.length - have } });
      out.push({
        updateCells: {
          start: { sheetId, rowIndex: 0, columnIndex: have },
          rows: [{ values: want.slice(have).map((h) => ({ userEnteredValue: { stringValue: h } })) }],
          fields: "userEnteredValue",
        },
      });
      this.colCounts.set(t, want.length);
      console.warn(`[skema] Tab "${t}" dilebarkan dari ${have} ke ${want.length} kolom.`);
    }
    return out;
  }

  private async widen(tables: TableName[]) {
    await this.loadMeta();
    const requests = await this.widenRequests(tables);
    if (requests.length) await this.api.spreadsheets.batchUpdate({ spreadsheetId: this.spreadsheetId, requestBody: { requests } });
    return requests.length > 0;
  }

  async readMany(tables: TableName[]): Promise<Cell[][][]> {
    if (!tables.length) return [];
    const get = () =>
      this.api.spreadsheets.values.batchGet({
        spreadsheetId: this.spreadsheetId,
        ranges: tables.map((t) => this.range(t, "A2")),
        valueRenderOption: "UNFORMATTED_VALUE",
      });
    let res;
    try {
      res = await get();
    } catch (e) {
      if (!/exceeds grid limits/i.test(String((e as Error)?.message ?? e))) throw e;
      if (!(await this.widen(tables))) throw e;
      res = await get();
    }
    return tables.map((_, i) => (res.data.valueRanges?.[i]?.values ?? []) as Cell[][]);
  }

  async commit(ops: WriteOp[]) {
    const cell = (v: Cell) =>
      v === null || v === "" || v === undefined
        ? {}
        : typeof v === "number"
          ? { userEnteredValue: { numberValue: v } }
          : typeof v === "boolean"
            ? { userEnteredValue: { boolValue: v } }
            : { userEnteredValue: { stringValue: String(v) } };
    const requests: object[] = await this.widenRequests(ops.map((o) => o.table));
    for (const op of ops) {
      const sheetId = await this.sheetId(op.table);
      if (op.append?.length) {
        requests.push({
          appendCells: { sheetId, rows: op.append.map((r) => ({ values: r.map(cell) })), fields: "userEnteredValue" },
        });
      }
      for (const u of op.updates ?? []) {
        requests.push({
          updateCells: {
            start: { sheetId, rowIndex: u.rowIndex + 1, columnIndex: 0 },
            rows: [{ values: u.values.map(cell) }],
            fields: "userEnteredValue",
          },
        });
      }
    }
    if (!requests.length) return;
    await this.api.spreadsheets.batchUpdate({ spreadsheetId: this.spreadsheetId, requestBody: { requests } });
  }

  async ensureSchema() {
    const meta = await this.api.spreadsheets.get({ spreadsheetId: this.spreadsheetId });
    const existing = new Set((meta.data.sheets ?? []).map((s) => s.properties?.title));
    const tables = Object.keys(TABLES) as TableName[];
    const missing = tables.filter((t) => !existing.has(t));
    if (missing.length) {
      await this.api.spreadsheets.batchUpdate({
        spreadsheetId: this.spreadsheetId,
        requestBody: {
          requests: missing.map((title) => ({
            addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } },
          })),
        },
      });
    }
    // Lebarkan tab yang kolomnya kurang dari skema sebelum header ditulis.
    await this.widen(tables);
    // Header: tulis ulang jika kosong atau ada kolom baru di skema (kolom hanya boleh ditambah di akhir).
    const headers = await this.api.spreadsheets.values.batchGet({
      spreadsheetId: this.spreadsheetId,
      ranges: tables.map((t) => `'${t}'!1:1`),
    });
    const updated: string[] = [];
    const data: { range: string; values: string[][] }[] = [];
    tables.forEach((t, i) => {
      const current = (headers.data.valueRanges?.[i]?.values?.[0] ?? []) as string[];
      const want = headerOf(t);
      const prefixOk = current.every((c, j) => c === want[j]);
      if (!prefixOk) {
        throw new Error(
          `Header tab "${t}" tidak cocok dengan skema. Kolom hanya boleh ditambah di akhir; perbaiki manual.`,
        );
      }
      if (current.length !== want.length) {
        data.push({ range: `'${t}'!A1`, values: [want] });
        if (current.length) updated.push(t);
      }
    });
    if (data.length) {
      await this.api.spreadsheets.values.batchUpdate({
        spreadsheetId: this.spreadsheetId,
        requestBody: { valueInputOption: "RAW", data },
      });
    }
    this.sheetIds = null;
    return { created: missing, updated };
  }
}

// ── Lokal (file JSON) untuk pengembangan dan pengujian ─────────────────────

class LocalDriver implements Driver {
  private dir: string;
  private mem = new Map<TableName, { mtime: number; rows: Cell[][] }>();
  constructor(dir: string) {
    this.dir = path.resolve(dir);
  }
  private file(t: TableName) {
    return path.join(this.dir, `${t}.json`);
  }
  /** Memuat dari memori, atau dari file jika file diubah proses lain. */
  private async load(t: TableName): Promise<Cell[][]> {
    let mtime = 0;
    try {
      mtime = (await fs.stat(this.file(t))).mtimeMs;
    } catch {
      mtime = 0;
    }
    const cached = this.mem.get(t);
    if (cached && cached.mtime === mtime) return cached.rows;
    let rows: Cell[][] = [];
    if (mtime) {
      try {
        rows = JSON.parse(await fs.readFile(this.file(t), "utf8"));
      } catch {
        rows = [];
      }
    }
    this.mem.set(t, { mtime, rows });
    return rows;
  }
  private async save(t: TableName, rows: Cell[][]) {
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(this.file(t), JSON.stringify(rows));
    const mtime = (await fs.stat(this.file(t))).mtimeMs;
    this.mem.set(t, { mtime, rows });
  }
  async readMany(tables: TableName[]) {
    return Promise.all(tables.map(async (t) => (await this.load(t)).map((r) => [...r])));
  }
  async commit(ops: WriteOp[]) {
    for (const op of ops) {
      const data = [...(await this.load(op.table))];
      for (const u of op.updates ?? []) data[u.rowIndex] = [...u.values];
      for (const r of op.append ?? []) data.push([...r]);
      await this.save(op.table, data);
    }
  }
  async ensureSchema() {
    await fs.mkdir(this.dir, { recursive: true });
    return { created: [], updated: [] };
  }
}

const gd = globalThis as unknown as { __hlDriver?: Driver };
let driver: Driver | null = gd.__hlDriver ?? null;

export function getDriver(): Driver {
  if (driver) return driver;
  const kind = process.env.DATA_DRIVER ?? (process.env.GOOGLE_SHEET_ID ? "sheets" : "local");
  if (kind === "sheets") {
    const id = process.env.GOOGLE_SHEET_ID;
    if (!id) throw new Error("GOOGLE_SHEET_ID belum diisi.");
    driver = new SheetsDriver(id);
  } else {
    if (process.env.VERCEL) {
      throw new Error(
        "Database Google Sheets belum terbaca: env GOOGLE_SHEET_ID tidak ada di deployment ini. " +
          "Isi env di Vercel (centang Production dan Preview), lalu Redeploy.",
      );
    }
    driver = new LocalDriver(process.env.LOCAL_DATA_DIR ?? ".data");
  }
  gd.__hlDriver = driver;
  return driver;
}

export function driverKind(): "sheets" | "local" {
  return (process.env.DATA_DRIVER ?? (process.env.GOOGLE_SHEET_ID ? "sheets" : "local")) as
    | "sheets"
    | "local";
}
