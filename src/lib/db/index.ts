import "server-only";
import { randomUUID } from "crypto";
import { Cell, WriteOp, getDriver, withRetry } from "./driver";
import { APPEND_ONLY, ColType, Row, TABLES, TableName, columnsOf, headerOf } from "./schema";

export type { Row, TableName } from "./schema";
export { DbBusyError, isQuotaError } from "./driver";

/**
 * Lapisan akses data di atas Google Sheets.
 *
 * Sheets tidak punya constraint atau transaksi, jadi aturan integritas ERD
 * (unik, tidak bertabrakan, data terkunci) dijaga di kode aplikasi. Semua
 * penulisan ke satu tabel diantrikan (mutex per tabel).
 *
 * Hemat kuota (Google membatasi ±60 permintaan/menit per service account):
 * - Baca: semua tabel dibaca sekaligus dalam satu batchGet (kecuali log besar),
 *   lalu disimpan di memori server.
 * - Cache 60 detik; tulisan sendiri langsung diterapkan ke cache (tanpa baca
 *   ulang). `fresh` berarti data paling tua beberapa detik, bukan selalu baca.
 * - Tulis: baris data dan audit log dikirim dalam satu batchUpdate.
 * - Data lewat 60 detik ditampilkan dulu sambil diperbarui di belakang.
 * - Kena kuota: dicoba ulang dengan jeda; bacaan biasa memakai cache lama
 *   bila ada, supaya pengguna tidak terlempar ke login/setup.
 */

const CACHE_TTL_MS = Number(process.env.DB_CACHE_TTL_MS ?? 60_000);
const FRESH_MS = Number(process.env.DB_FRESH_MS ?? 3_000);
/** Batas umur data lama yang masih boleh ditampilkan sambil diperbarui di belakang. */
const MAX_STALE_MS = 10 * 60_000;
/** Jeda setelah kena kuota sebelum mencoba pembaruan latar lagi. */
const BUSY_COOLDOWN_MS = 20_000;
/** Tabel besar yang jarang dibaca: tidak ikut diperbarui otomatis. */
const LAZY = new Set<TableName>(["audit_logs", "api_sync_logs"]);

/** exact = urutan baris sama dengan di sheet (aman untuk update per indeks baris). */
type Cached = { at: number; rows: Row<TableName>[]; exact: boolean; wroteAt: number };
type Waiter = { resolve: (r: Row<TableName>[]) => void; reject: (e: unknown) => void };

// Next.js bisa memuat modul ini lebih dari sekali (bundel server action,
// halaman, dan route handler). Cache dan kunci disimpan di globalThis supaya
// semuanya memakai satu salinan yang sama dalam satu proses server.
const g = globalThis as unknown as {
  __hlDbCache?: Map<TableName, Cached>;
  __hlDbLocks?: Map<string, Promise<unknown>>;
  __hlDbQueue?: {
    waiters: Map<TableName, Waiter[]>;
    inflight: Map<TableName, Promise<Row<TableName>[]>>;
    timer: ReturnType<typeof setTimeout> | null;
    busyUntil: number;
  };
};
const cache = (g.__hlDbCache ??= new Map<TableName, Cached>());
const debug = (msg: string) => {
  if (process.env.DB_DEBUG) console.info(`[db] ${msg}`);
};
const locks = (g.__hlDbLocks ??= new Map<string, Promise<unknown>>());
const q = (g.__hlDbQueue ??= { waiters: new Map(), inflight: new Map(), timer: null, busyUntil: 0 });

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

function storeRead(table: TableName, rows: Row<TableName>[], startedAt: number) {
  const c = cache.get(table);
  // Bacaan yang dimulai sebelum tulisan terakhir tidak memuat tulisan itu.
  if (c && c.wroteAt > startedAt) return c.rows;
  cache.set(table, { at: startedAt, rows, exact: true, wroteAt: c?.wroteAt ?? 0 });
  return rows;
}

async function flushReads() {
  q.timer = null;
  const waiters = new Map<TableName, Waiter[]>(q.waiters);
  q.waiters.clear();
  const requested = [...waiters.keys()];
  const now = Date.now();
  // Model "snapshot": tabel lain yang belum ada atau hampir kedaluwarsa ikut dibaca di
  // permintaan yang sama, supaya satu halaman cukup satu panggilan API per menit.
  const extra = (Object.keys(TABLES) as TableName[]).filter((t) => {
    if (waiters.has(t) || LAZY.has(t) || q.inflight.has(t)) return false;
    const c = cache.get(t);
    // Sekalian perbarui semua tabel yang tidak segar: satu panggilan API melayani
    // semua pengecekan `fresh` berikutnya dalam aksi yang sama.
    return !c || now - c.at > FRESH_MS;
  });
  const tables = [...requested, ...extra];
  try {
    debug(`baca ${tables.length} tabel (diminta: ${requested.join(", ")})`);
    const raw = await withRetry(() => getDriver().readMany(tables), "read");
    tables.forEach((t, i) => {
      const rows = storeRead(t, raw[i].map((r) => toRow(t, r)) as Row<TableName>[], now);
      waiters.get(t)?.forEach((w) => w.resolve(rows));
    });
  } catch (e) {
    if (e instanceof Error && e.name === "DbBusyError") q.busyUntil = Date.now() + BUSY_COOLDOWN_MS;
    for (const ws of waiters.values()) ws.forEach((w) => w.reject(e));
  } finally {
    for (const t of requested) q.inflight.delete(t);
  }
}

/** Meminta tabel dibaca; permintaan dalam satu putaran digabung jadi satu panggilan API. */
function requestRead(table: TableName): Promise<Row<TableName>[]> {
  const inf = q.inflight.get(table);
  if (inf) return inf;
  const p = new Promise<Row<TableName>[]>((resolve, reject) => {
    const list = q.waiters.get(table) ?? [];
    list.push({ resolve, reject });
    q.waiters.set(table, list);
  });
  q.inflight.set(table, p);
  if (!q.timer) q.timer = setTimeout(flushReads, 0);
  return p;
}

async function rowsOf<T extends TableName>(table: T, maxAge: number, allowStale: boolean): Promise<Row<T>[]> {
  const c = cache.get(table);
  const age = c ? Date.now() - c.at : Infinity;
  if (c && age < maxAge) return c.rows as Row<T>[];
  // Data agak lama: tampilkan langsung, perbarui di belakang (pengguna tidak menunggu).
  if (allowStale && c && age < MAX_STALE_MS) {
    if (Date.now() > q.busyUntil) requestRead(table).catch(() => undefined);
    return c.rows as Row<T>[];
  }
  try {
    return (await requestRead(table)) as Row<T>[];
  } catch (e) {
    if (allowStale && c) {
      console.warn(`[db] memakai cache lama untuk ${table}:`, (e as Error)?.message);
      return c.rows as Row<T>[];
    }
    throw e;
  }
}

/** Baris dengan urutan persis seperti di sheet, untuk update per indeks. Dipanggil di dalam kunci tabel. */
async function exactRows<T extends TableName>(table: T): Promise<Row<T>[]> {
  const c = cache.get(table);
  if (c && c.exact && Date.now() - c.at < FRESH_MS) return c.rows as Row<T>[];
  const startedAt = Date.now();
  // Tabel lain yang tidak segar ikut dibaca di panggilan yang sama (hemat kuota).
  const others = (Object.keys(TABLES) as TableName[]).filter((t) => {
    if (t === table || LAZY.has(t) || q.inflight.has(t)) return false;
    const x = cache.get(t);
    return !x || startedAt - x.at > FRESH_MS;
  });
  debug(`baca ulang ${table} sebelum ubah (+${others.length} tabel)`);
  const raw = await withRetry(() => getDriver().readMany([table, ...others]), "read");
  others.forEach((t, i) => storeRead(t, raw[i + 1].map((r) => toRow(t, r)) as Row<TableName>[], startedAt));
  const rows = raw[0].map((r) => toRow(table, r)) as Row<TableName>[];
  cache.set(table, { at: startedAt, rows, exact: true, wroteAt: c?.wroteAt ?? 0 });
  return rows as Row<T>[];
}

type CacheOp = { table: TableName; append?: Row<TableName>[]; updates?: { rowIndex: number; row: Row<TableName> }[] };

/** Satu kali tulis ke Sheets untuk semua operasi + audit, lalu terapkan ke cache. */
async function commit(ops: CacheOp[], actor: Actor, audits: AuditEntry[]) {
  const auditRows = auditRowsOf(actor, audits);
  const all = auditRows.length ? [...ops, { table: "audit_logs" as TableName, append: auditRows }] : ops;
  const driverOps: WriteOp[] = all.map((op) => ({
    table: op.table,
    append: op.append?.map((r) => toCells(op.table, r)),
    updates: op.updates?.map((u) => ({ rowIndex: u.rowIndex, values: toCells(op.table, u.row) })),
  }));
  debug(`tulis ${driverOps.map((o) => `${o.table}+${o.append?.length ?? 0}/~${o.updates?.length ?? 0}`).join(", ")}`);
  await withRetry(() => getDriver().commit(driverOps), "write");
  const now = Date.now();
  for (const op of all) {
    const c = cache.get(op.table);
    if (!c) continue;
    const rows = [...c.rows];
    for (const u of op.updates ?? []) rows[u.rowIndex] = toRow(op.table, toCells(op.table, u.row)) as Row<TableName>;
    for (const r of op.append ?? []) rows.push(toRow(op.table, toCells(op.table, r)) as Row<TableName>);
    // Baris yang ditambahkan mungkin bukan di posisi terakhir sheet (instance lain ikut menulis).
    cache.set(op.table, { ...c, rows, exact: c.exact && !op.append?.length, wroteAt: now });
  }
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
  // `fresh` dipakai untuk pengecekan sebelum menulis: tidak boleh memakai cache lama saat gagal.
  const rows = await rowsOf(table, opts.fresh ? FRESH_MS : CACHE_TTL_MS, !opts.fresh);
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

export async function findOrThrow<T extends TableName>(table: T, id: string, opts?: { fresh?: boolean }): Promise<Row<T>> {
  const r = await find(table, id, opts);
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

function auditRowsOf(actor: Actor, entries: AuditEntry[]): Row<TableName>[] {
  const list = entries.filter((e) => e.entitas !== "audit_logs" && e.entitas !== "notifications");
  const ts = nowIso();
  return list.map(
    (e) =>
      ({
        id: newId("audit_logs"),
        created_at: ts,
        updated_at: "",
        created_by: actor?.id ?? "system",
        deleted_at: "",
        aktor_id: actor?.id ?? "system",
        entitas: e.entitas,
        entitas_id: e.entitas_id,
        aksi: e.aksi,
        data_sebelum: e.before ?? null,
        data_sesudah: e.after ?? null,
        waktu: ts,
        ip: actor?.ip ?? "",
      }) as unknown as Row<TableName>,
  );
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
  await withLock(table, () =>
    commit(
      [{ table, append: rows as Row<TableName>[] }],
      actor,
      rows.map((r) => ({ entitas: table, entitas_id: r.id, aksi: "buat", before: null, after: stripSecret(table, r) })),
    ),
  );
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
    const rows = await exactRows(table);
    const updates: { rowIndex: number; row: Row<TableName> }[] = [];
    rows.forEach((row, rowIndex) => {
      if (!idSet.has(row.id)) return;
      const patch = fn(row);
      if (!patch) return;
      const after = { ...row, ...patch, id: row.id, updated_at: nowIso() } as Row<T>;
      updates.push({ rowIndex, row: after as Row<TableName> });
      changes.push({ before: row, after });
    });
    if (!updates.length) return;
    await commit(
      [{ table, updates }],
      actor,
      changes.map((c) => ({ entitas: table, entitas_id: c.after.id, aksi, before: stripSecret(table, c.before), after: stripSecret(table, c.after) })),
    );
  });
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
