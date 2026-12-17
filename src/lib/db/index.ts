import "server-only";
import { randomUUID } from "crypto";
import { Cell, getDriver } from "./driver";
import { APPEND_ONLY, ColType, Row, TableName, columnsOf, headerOf } from "./schema";

export type { Row, TableName } from "./schema";

/**
 * Lapisan akses data di atas Google Sheets.
 *
 * Sheets tidak punya constraint atau transaksi, jadi aturan integritas ERD
 * (unik, tidak bertabrakan, data terkunci) dijaga di kode aplikasi. Semua
 * penulisan ke satu tabel diantrikan (mutex per tabel) dan selalu membaca
 * ulang data terbaru sebelum menulis.
 */

const CACHE_TTL_MS = Number(process.env.DB_CACHE_TTL_MS ?? 10_000);

type Cached = { at: number; rows: Row<TableName>[] };

// Next.js bisa memuat modul ini lebih dari sekali (bundel server action,
// halaman, dan route handler). Cache dan kunci disimpan di globalThis supaya
// semuanya memakai satu salinan yang sama dalam satu proses server.
const g = globalThis as unknown as {
  __hlDbCache?: Map<TableName, Cached>;
  __hlDbLocks?: Map<string, Promise<unknown>>;
};
const cache = (g.__hlDbCache ??= new Map<TableName, Cached>());
const locks = (g.__hlDbLocks ??= new Map<string, Promise<unknown>>());

export function nowIso() {
  return new Date().toISOString();
}

function parseCell(v: Cell | undefined, t: ColType): unknown {
  if (v === undefined || v === null || v === "") {
    if (t === "b") return false;
    if (t === "n") return null;
    if (t === "j") return null;
    return "";
  }
  switch (t) {
    case "n": {
      const n = typeof v === "number" ? v : Number(v);
      return Number.isFinite(n) ? n : null;
    }
    case "b":
      return v === true || v === "TRUE" || v === "true" || v === 1 || v === "1";
    case "j":
      if (typeof v !== "string") return v;
      try {
        return JSON.parse(v);
      } catch {
        return v;
      }
    default:
      return String(v);
  }
}

function serializeCell(v: unknown, t: ColType): Cell {
  if (v === undefined || v === null) return "";
  switch (t) {
    case "n":
      return v === "" ? "" : Number(v);
    case "b":
      return Boolean(v);
    case "j":
      return JSON.stringify(v);
    default:
      return String(v);
  }
}

function toRow<T extends TableName>(table: T, cells: Cell[]): Row<T> {
  const cols = columnsOf(table);
  const out: Record<string, unknown> = {};
  Object.entries(cols).forEach(([k, t], i) => {
    out[k] = parseCell(cells[i], t);
  });
  return out as Row<T>;
}

function toCells<T extends TableName>(table: T, row: Partial<Row<T>>): Cell[] {
  const cols = columnsOf(table);
  return Object.entries(cols).map(([k, t]) => serializeCell((row as Record<string, unknown>)[k], t));
}

async function withLock<R>(key: string, fn: () => Promise<R>): Promise<R> {
  const prev = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((r) => (release = r));
  const chained = prev.then(() => next);
  locks.set(key, chained);
  try {
    await prev.catch(() => undefined);
    return await fn();
  } finally {
    release();
    if (locks.get(key) === chained) locks.delete(key);
  }
}

async function loadFresh<T extends TableName>(table: T): Promise<Row<T>[]> {
  const raw = await getDriver().read(table);
  const rows = raw.map((r) => toRow(table, r));
  cache.set(table, { at: Date.now(), rows: rows as Row<TableName>[] });
  return rows;
}

export function invalidate(table?: TableName) {
  if (table) cache.delete(table);
  else cache.clear();
}

/** Semua baris aktif (belum dihapus lunak). */
export async function all<T extends TableName>(
  table: T,
  opts: { includeDeleted?: boolean; fresh?: boolean } = {},
): Promise<Row<T>[]> {
  const c = cache.get(table);
  const rows =
    !opts.fresh && c && Date.now() - c.at < CACHE_TTL_MS
      ? (c.rows as Row<T>[])
      : await loadFresh(table);
  return opts.includeDeleted ? rows : rows.filter((r) => !r.deleted_at);
}

export async function where<T extends TableName>(
  table: T,
  pred: (r: Row<T>) => boolean,
  opts?: { includeDeleted?: boolean; fresh?: boolean },
): Promise<Row<T>[]> {
  return (await all(table, opts)).filter(pred);
}

export async function find<T extends TableName>(
  table: T,
  id: string | null | undefined,
  opts?: { includeDeleted?: boolean; fresh?: boolean },
): Promise<Row<T> | undefined> {
  if (!id) return undefined;
  return (await all(table, { includeDeleted: true, ...opts })).find(
    (r) => r.id === id && (opts?.includeDeleted || !r.deleted_at),
  );
}

export async function findOrThrow<T extends TableName>(table: T, id: string): Promise<Row<T>> {
  const r = await find(table, id);
  if (!r) throw new NotFoundError(`${table} ${id} tidak ditemukan`);
  return r;
}

export class NotFoundError extends Error {}
export class RuleError extends Error {}

export type Actor = { id: string; ip?: string } | null;

function newId(table: TableName) {
  const prefix = table
    .split("_")
    .map((p) => p[0])
    .join("")
    .slice(0, 3);
  return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

type AuditEntry = { entitas: TableName; entitas_id: string; aksi: string; before: unknown; after: unknown };

/** Mencatat banyak perubahan dalam satu kali tulis (hemat kuota Sheets API). */
async function auditMany(actor: Actor, entries: AuditEntry[]) {
  const list = entries.filter((e) => e.entitas !== "audit_logs" && e.entitas !== "notifications");
  if (!list.length) return;
  const ts = nowIso();
  const rows = list.map((e) =>
    toCells("audit_logs", {
      id: newId("audit_logs"),
      created_at: ts,
      updated_at: "",
      created_by: actor?.id ?? "system",
      aktor_id: actor?.id ?? "system",
      entitas: e.entitas,
      entitas_id: e.entitas_id,
      aksi: e.aksi,
      data_sebelum: e.before ?? null,
      data_sesudah: e.after ?? null,
      waktu: ts,
      ip: actor?.ip ?? "",
    } as Partial<Row<"audit_logs">>),
  );
  await withLock("audit_logs", async () => {
    await getDriver().append("audit_logs", rows);
    invalidate("audit_logs");
  });
}

function stripSecret(table: TableName, row: unknown) {
  if (!row || typeof row !== "object") return row;
  const copy = { ...(row as Record<string, unknown>) };
  if (table === "users") delete copy.password_hash;
  return copy;
}

export type NewRow<T extends TableName> = Partial<Omit<Row<T>, "id" | "created_at" | "updated_at">> & {
  id?: string;
};

export async function insert<T extends TableName>(
  table: T,
  data: NewRow<T>,
  actor: Actor,
): Promise<Row<T>> {
  const [r] = await insertMany(table, [data], actor);
  return r;
}

export async function insertMany<T extends TableName>(
  table: T,
  list: NewRow<T>[],
  actor: Actor,
): Promise<Row<T>[]> {
  if (!list.length) return [];
  const ts = nowIso();
  const rows = list.map(
    (data) =>
      ({
        ...data,
        id: data.id ?? newId(table),
        created_at: ts,
        updated_at: ts,
        created_by: data.created_by ?? actor?.id ?? "system",
        deleted_at: "",
      }) as unknown as Row<T>,
  );
  await withLock(table, async () => {
    await getDriver().append(table, rows.map((r) => toCells(table, r)));
    invalidate(table);
  });
  await auditMany(actor, rows.map((r) => ({ entitas: table, entitas_id: r.id, aksi: "buat", before: null, after: stripSecret(table, r) })));
  return rows.map((r) => toRow(table, toCells(table, r)));
}

/**
 * Mengubah beberapa baris sekaligus. `fn` menerima baris terbaru (dibaca ulang
 * di dalam kunci) dan mengembalikan perubahan, atau null untuk melewati.
 */
export async function updateWhere<T extends TableName>(
  table: T,
  ids: string[],
  fn: (current: Row<T>) => Partial<Row<T>> | null,
  actor: Actor,
  aksi = "ubah",
): Promise<Row<T>[]> {
  if (APPEND_ONLY.has(table)) throw new RuleError(`${table} hanya bisa ditambah`);
  const idSet = new Set(ids);
  const changes: { before: Row<T>; after: Row<T> }[] = [];
  await withLock(table, async () => {
    const rows = await loadFresh(table);
    const updates: { rowIndex: number; values: Cell[] }[] = [];
    rows.forEach((row, rowIndex) => {
      if (!idSet.has(row.id)) return;
      const patch = fn(row);
      if (!patch) return;
      const after = { ...row, ...patch, id: row.id, updated_at: nowIso() } as Row<T>;
      updates.push({ rowIndex, values: toCells(table, after) });
      changes.push({ before: row, after });
    });
    await getDriver().update(table, updates);
    invalidate(table);
  });
  await auditMany(
    actor,
    changes.map((c) => ({ entitas: table, entitas_id: c.after.id, aksi, before: stripSecret(table, c.before), after: stripSecret(table, c.after) })),
  );
  return changes.map((c) => c.after);
}

export async function update<T extends TableName>(
  table: T,
  id: string,
  patch: Partial<Row<T>> | ((current: Row<T>) => Partial<Row<T>> | null),
  actor: Actor,
  aksi = "ubah",
): Promise<Row<T>> {
  const fn = typeof patch === "function" ? patch : () => patch;
  const [r] = await updateWhere(table, [id], fn, actor, aksi);
  if (!r) {
    const exists = await find(table, id, { fresh: true, includeDeleted: true });
    if (!exists) throw new NotFoundError(`${table} ${id} tidak ditemukan`);
    return exists;
  }
  return r;
}

/** Hapus lunak: tidak ada hapus permanen untuk data operasional. */
export async function softDelete<T extends TableName>(table: T, id: string, actor: Actor) {
  return update(table, id, { deleted_at: nowIso() } as Partial<Row<T>>, actor, "hapus");
}

/** Menjalankan fungsi dengan kunci global bernama, untuk aturan lintas tabel (misalnya tabrakan jadwal). */
export function serialize<R>(key: string, fn: () => Promise<R>) {
  return withLock(`global:${key}`, fn);
}

export async function ensureSchema() {
  const res = await getDriver().ensureSchema();
  invalidate();
  return res;
}

export { headerOf };
