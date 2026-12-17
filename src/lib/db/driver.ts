import "server-only";
import { promises as fs } from "fs";
import path from "path";
import { sheets as sheetsApi, auth as sheetsAuth } from "@googleapis/sheets";
import { TableName, headerOf, TABLES } from "./schema";

/** Satu sel mentah dari sheet. */
export type Cell = string | number | boolean | null;

export interface Driver {
  /** Membaca semua baris data (tanpa header) sebagai array sel, sesuai urutan header. */
  read(table: TableName): Promise<Cell[][]>;
  append(table: TableName, rows: Cell[][]): Promise<void>;
  /** rowIndex = indeks baris data (0 = baris pertama setelah header). */
  update(table: TableName, updates: { rowIndex: number; values: Cell[] }[]): Promise<void>;
  /** Membuat tab yang belum ada dan memastikan header sesuai skema. */
  ensureSchema(): Promise<{ created: string[]; updated: string[] }>;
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

  async read(table: TableName): Promise<Cell[][]> {
    const res = await this.api.spreadsheets.values.get({
      spreadsheetId: this.spreadsheetId,
      range: this.range(table, "A2"),
      valueRenderOption: "UNFORMATTED_VALUE",
    });
    return (res.data.values ?? []) as Cell[][];
  }

  async append(table: TableName, rows: Cell[][]) {
    if (!rows.length) return;
    await this.api.spreadsheets.values.append({
      spreadsheetId: this.spreadsheetId,
      range: this.range(table),
      valueInputOption: "RAW",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values: rows },
    });
  }

  async update(table: TableName, updates: { rowIndex: number; values: Cell[] }[]) {
    if (!updates.length) return;
    const last = colLetter(headerOf(table).length - 1);
    await this.api.spreadsheets.values.batchUpdate({
      spreadsheetId: this.spreadsheetId,
      requestBody: {
        valueInputOption: "RAW",
        data: updates.map((u) => ({
          range: `'${table}'!A${u.rowIndex + 2}:${last}${u.rowIndex + 2}`,
          values: [u.values],
        })),
      },
    });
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
  async read(t: TableName) {
    return (await this.load(t)).map((r) => [...r]);
  }
  async append(t: TableName, rows: Cell[][]) {
    const data = [...(await this.load(t)), ...rows.map((r) => [...r])];
    await this.save(t, data);
  }
  async update(t: TableName, updates: { rowIndex: number; values: Cell[] }[]) {
    const data = [...(await this.load(t))];
    for (const u of updates) data[u.rowIndex] = [...u.values];
    await this.save(t, data);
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
