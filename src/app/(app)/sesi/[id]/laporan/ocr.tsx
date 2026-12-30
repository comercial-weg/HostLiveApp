"use client";

/**
 * Revisi #1 & #7 — isi laporan dari foto dashboard live.
 * Baca otomatis hanya pembantu: semua isian tetap bisa diketik/diubah, hasil baca
 * baru masuk ke form setelah pengguna menekan "Isi ke form", dan isian yang tidak
 * terbaca tidak pernah dikosongkan. Isian yang nilainya masih sama dengan hasil baca
 * diberi tanda "OCR" dan dicatat saat disimpan (kolom ocr_fields) untuk audit.
 */

import { ChangeEvent, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, createContext, useContext, useEffect, useRef, useState } from "react";
import { btn, cx } from "@/components/ui";

type Vals = Record<string, string>;

type Ctx = {
  ocr: Vals;
  cur: Vals;
  rendah: Set<string>;
  root: () => HTMLElement | null;
  apply: (vals: Vals, rendah: string[]) => string[];
  attachPhotos: (files: File[] | null) => void;
  pendingPhotos: number;
};

const OcrCtx = createContext<Ctx | null>(null);

function useOcr() {
  return useContext(OcrCtx);
}

function isOcrField(c: Ctx | null, name: string) {
  return Boolean(c && c.ocr[name] !== undefined && c.cur[name] === c.ocr[name]);
}

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** Pembungkus isian form laporan: melacak nilai dan menyimpan hasil baca yang diterapkan. */
export function OcrProvider({ children, initial, evidenceCount }: { children: ReactNode; initial: Vals; evidenceCount: number }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Nilai OCR tersimpan hanya berisi isian yang nilai akhirnya sama dengan OCR,
  // jadi nilai awal isian = nilai OCR tersimpan.
  const [ocr, setOcr] = useState<Vals>(initial);
  const [cur, setCur] = useState<Vals>(initial);
  const [rendah, setRendah] = useState<Set<string>>(new Set());
  const [pendingPhotos, setPendingPhotos] = useState(0);
  const [seenEvidence, setSeenEvidence] = useState(evidenceCount);
  if (seenEvidence !== evidenceCount) {
    // Bukti baru tersimpan di server → foto yang tadi dilampirkan sudah terunggah.
    setSeenEvidence(evidenceCount);
    setPendingPhotos(0);
  }
  useEffect(() => {
    // Kosongkan input file setelah tersimpan supaya tidak terunggah dua kali.
    if (fileRef.current) fileRef.current.value = "";
    const shot = rootRef.current?.querySelector<HTMLInputElement>('input[type="file"][name="screenshot"]');
    if (shot) shot.value = "";
  }, [evidenceCount]);

  const track = (e: { target: EventTarget }) => {
    const t = e.target as Field;
    if (!t.name || t.type === "file") return;
    setCur((p) => (p[t.name] === t.value ? p : { ...p, [t.name]: t.value }));
  };

  const ctx: Ctx = {
    ocr,
    cur,
    rendah,
    pendingPhotos,
    root: () => rootRef.current,
    apply: (vals, low) => {
      const form = rootRef.current;
      if (!form) return [];
      const done: Vals = {};
      for (const [name, val] of Object.entries(vals)) {
        const el = form.querySelector<Field>(`[name="${name}"]`);
        if (!el) continue;
        el.value = val;
        if (el.value !== val) continue; // mis. produk tidak ada di pilihan
        done[name] = val;
        const det = el.closest("details");
        if (det) det.open = true;
      }
      setOcr((p) => ({ ...p, ...done }));
      setCur((p) => ({ ...p, ...done }));
      setRendah(new Set(low));
      return Object.keys(done);
    },
    attachPhotos: (files) => {
      const el = fileRef.current;
      if (!el) return;
      if (!files?.length) {
        el.value = "";
        setPendingPhotos(0);
        return;
      }
      try {
        const dt = new DataTransfer();
        files.forEach((f) => dt.items.add(f));
        el.files = dt.files;
        setPendingPhotos(files.length);
      } catch {
        setPendingPhotos(0);
      }
    },
  };

  return (
    <OcrCtx.Provider value={ctx}>
      <div ref={rootRef} onInput={track} onChange={track} className="space-y-4">
        <input type="hidden" name="ocr_values" value={JSON.stringify(ocr)} />
        <input ref={fileRef} type="file" name="foto_dashboard" multiple className="hidden" tabIndex={-1} aria-hidden />
        {children}
      </div>
    </OcrCtx.Provider>
  );
}

const markCls = "border-violet-400 bg-violet-50 ring-1 ring-violet-200";

export function OcrInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement> & { name: string }) {
  const mark = isOcrField(useOcr(), props.name);
  return <input {...props} className={cx(className, mark && markCls)} />;
}

export function OcrSelect({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { name: string }) {
  const mark = isOcrField(useOcr(), props.name);
  return <select {...props} className={cx(className, mark && markCls)} />;
}

/** Tanda kecil di label: "OCR" (dari foto) atau "OCR · cek" (terbaca kurang jelas). */
export function OcrTag({ names }: { names: string[] }) {
  const c = useOcr();
  const on = names.filter((n) => isOcrField(c, n));
  if (!on.length) return null;
  const low = on.some((n) => c!.rendah.has(n));
  return (
    <span
      title={low ? "Diisi dari foto, tetapi angkanya kurang jelas — mohon dicek." : "Diisi dari foto dashboard. Ubah bila tidak sesuai."}
      className={cx("ml-1 inline-flex rounded px-1 py-px align-middle text-[10px] font-semibold", low ? "bg-amber-100 text-amber-800" : "bg-violet-100 text-violet-700")}
    >
      {low ? "OCR · cek" : "OCR"}
    </span>
  );
}

// ── Panel unggah foto ─────────────────────────────────────────────────────

const MAX_OCR_BYTES = 5 * 1024 * 1024;
const MAX_EVIDENCE_BYTES = 3 * 1024 * 1024;
const OK_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const MAX_EDGE = 2000;

/** Perkecil foto di browser (JPEG, sisi terpanjang 2000px). Gagal → file asli. */
async function shrink(file: File): Promise<File> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size <= 1024 * 1024 && OK_TYPES.includes(file.type)) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    const g = canvas.getContext("2d");
    if (!g) return file;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.86));
    if (!blob || (blob.size >= file.size && OK_TYPES.includes(file.type))) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

type OcrResponse =
  | { ok: false; error: string }
  | {
      ok: true;
      values: Record<string, number>;
      rendah: string[];
      kosong: string[];
      produk: { product_id: string; nama_katalog: string; nama_dashboard: string; qty: number | null; gmv: number | null }[];
      tak_cocok: string[];
      peringatan?: string;
    };

const fmt = (n: number) => n.toLocaleString("id-ID");

export function OcrPanel({
  sessionId,
  enabled,
  labels,
  evidenceSlots,
}: {
  sessionId: string;
  enabled: boolean;
  labels: Record<string, string>;
  evidenceSlots: number;
}) {
  const c = useOcr();
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [res, setRes] = useState<Extract<OcrResponse, { ok: true }> | null>(null);
  const [applied, setApplied] = useState("");
  const [keep, setKeep] = useState(true);

  const syncEvidence = (list: File[], on: boolean) => {
    const ok = list.filter((f) => f.size <= MAX_EVIDENCE_BYTES && f.type.startsWith("image/")).slice(0, Math.max(0, evidenceSlots));
    c?.attachPhotos(on ? ok : null);
  };

  const onPick = async (e: ChangeEvent<HTMLInputElement>) => {
    setErr("");
    setRes(null);
    setApplied("");
    const picked = Array.from(e.target.files ?? []);
    if (picked.length > 5) {
      setErr("Maksimal 5 foto sekali unggah.");
      e.target.value = "";
      setFiles([]);
      syncEvidence([], false);
      return;
    }
    const small = await Promise.all(picked.map(shrink));
    const bad = small.find((f) => !OK_TYPES.includes(f.type));
    const big = small.find((f) => f.size > MAX_OCR_BYTES);
    if (bad) setErr(`Format foto "${bad.name}" tidak didukung. Pakai JPG/PNG (screenshot), atau isi manual.`);
    else if (big) setErr(`Foto "${big.name}" lebih dari 5 MB. Perkecil/crop foto, atau isi manual.`);
    setFiles(small);
    syncEvidence(small, keep);
  };

  const read = async () => {
    if (!files.length || busy) return;
    setBusy(true);
    setErr("");
    setRes(null);
    setApplied("");
    try {
      const fd = new FormData();
      fd.set("session_id", sessionId);
      files.forEach((f) => fd.append("foto", f, f.name));
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 70_000);
      let body: OcrResponse;
      try {
        const r = await fetch("/api/laporan/ocr", { method: "POST", body: fd, signal: ctrl.signal });
        body = (await r.json().catch(() => ({ ok: false, error: `Baca otomatis gagal (kode ${r.status}). Silakan isi manual.` }))) as OcrResponse;
      } finally {
        clearTimeout(timer);
      }
      if (!body.ok) setErr(body.error);
      else setRes(body);
    } catch (e) {
      setErr(e instanceof DOMException && e.name === "AbortError" ? "Waktu baca foto habis. Silakan isi manual atau coba lagi." : "Tidak bisa menghubungi server. Silakan isi manual atau coba lagi.");
    } finally {
      setBusy(false);
    }
  };

  const applyRes = (onlyEmpty: boolean) => {
    if (!res || !c) return;
    const root = c.root();
    const val = (name: string) => root?.querySelector<Field>(`[name="${name}"]`)?.value ?? "";
    const vals: Vals = {};
    for (const [k, v] of Object.entries(res.values)) if (!onlyEmpty || val(k) === "") vals[k] = String(v);
    res.produk.forEach((p, i) => {
      const n = i + 1;
      if (onlyEmpty && val(`produk_${n}`) !== "") return;
      vals[`produk_${n}`] = p.product_id;
      if (p.qty !== null) vals[`qty_${n}`] = String(p.qty);
      if (p.gmv !== null) vals[`gmvp_${n}`] = String(p.gmv);
    });
    const done = c.apply(vals, res.rendah);
    setApplied(done.length ? `${done.length} isian diisi dari foto (bertanda OCR). Periksa lagi dan ubah bila tidak sesuai.` : "Tidak ada isian yang diubah (semua sudah terisi).");
  };

  const n = res ? Object.keys(res.values).length : 0;

  return (
    <div className="rounded-lg border border-violet-200 bg-violet-50/40 p-3">
      <div className="text-sm font-medium text-slate-800">Isi dari foto dashboard (opsional)</div>
      <p className="mt-0.5 text-xs text-slate-500">
        Unggah minimal 2 screenshot halaman dashboard sesi: ringkasan angka dan daftar produk (bila produk banyak, tambah foto scroll lanjutannya; maks. 5). Foto harus tajam, lurus, tidak terpotong, tanpa pop-up — foto buram akan diminta ulang. Angka yang terbaca bisa diisikan ke form lalu tetap bisa diubah. Form tetap bisa diisi manual.
      </p>
      {!enabled && (
        <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs text-amber-800">
          Baca otomatis belum aktif (ANTHROPIC_API_KEY belum diisi). Silakan isi manual.
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input type="file" accept="image/*" multiple onChange={onPick} aria-label="Foto dashboard live" className="block min-w-0 flex-1 text-sm" />
        {enabled && (
          <button type="button" onClick={read} disabled={!files.length || busy} className={btn.secondary}>
            {busy ? "Membaca foto…" : "Baca angka dari foto"}
          </button>
        )}
      </div>
      {files.length > 0 && (
        <label className="mt-2 flex items-center gap-2 text-xs text-slate-600">
          <input
            type="checkbox"
            checked={keep}
            onChange={(e) => {
              setKeep(e.target.checked);
              syncEvidence(files, e.target.checked);
            }}
            className="h-4 w-4 accent-link"
          />
          Simpan foto ini sebagai bukti screenshot laporan (dilihat Koordinator saat verifikasi)
          {c && c.pendingPhotos > 0 ? ` — ${c.pendingPhotos} foto akan terunggah saat disimpan` : ""}
        </label>
      )}
      {files.length > 0 && evidenceSlots < files.length && keep && (
        <p className="mt-1 text-xs text-amber-700">Slot bukti tersisa {Math.max(0, evidenceSlots)} dari 5; hanya {Math.max(0, evidenceSlots)} foto pertama yang disimpan.</p>
      )}
      {busy && <p className="mt-2 text-xs text-slate-500">Membaca foto… biasanya 10–30 detik. Anda tetap bisa mengisi form selama menunggu.</p>}
      {err && (
        <div role="alert" className="mt-2 rounded-md border border-rose-200 bg-rose-50 px-2 py-1.5 text-xs text-rose-800">
          {err} <span className="text-rose-600">Isian form tidak diubah.</span>
        </div>
      )}
      {res && (
        <div className="mt-2 space-y-1.5 rounded-md border border-violet-200 bg-white px-2 py-2 text-xs text-slate-700">
          <div>
            Terbaca <b>{n}</b> angka{res.produk.length ? <> dan <b>{res.produk.length}</b> produk terlaris</> : null}.
            {res.kosong.length > 0 && <span className="text-slate-500"> Tidak terbaca (isi manual bila perlu): {res.kosong.map((k) => labels[k] ?? k).join(", ")}.</span>}
          </div>
          {n > 0 && (
            <ul className="grid grid-cols-2 gap-x-3">
              {Object.entries(res.values).map(([k, v]) => (
                <li key={k} className={cx(res.rendah.includes(k) && "text-amber-700")}>
                  {labels[k] ?? k}: <b className="tabular-nums">{fmt(v)}</b>
                  {res.rendah.includes(k) ? " (cek)" : ""}
                </li>
              ))}
            </ul>
          )}
          {res.produk.length > 0 && (
            <ol className="list-decimal pl-4">
              {res.produk.map((p) => (
                <li key={p.product_id}>
                  {p.nama_katalog}
                  {p.nama_katalog !== p.nama_dashboard && <span className="text-slate-400"> (di foto: {p.nama_dashboard})</span>} · {p.qty ?? "-"} pcs · Rp{p.gmv === null ? "-" : fmt(p.gmv)}
                </li>
              ))}
            </ol>
          )}
          {res.tak_cocok.length > 0 && <div className="text-amber-700">Tidak ditemukan di katalog brand: {res.tak_cocok.join(", ")} — pilih manual.</div>}
          {res.peringatan && <div className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-amber-800">{res.peringatan}</div>}
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" onClick={() => applyRes(false)} className={btn.primary}>Isi ke form</button>
            <button type="button" onClick={() => applyRes(true)} className={btn.secondary}>Isi yang masih kosong saja</button>
          </div>
          {applied && <div className="text-emerald-700">{applied}</div>}
        </div>
      )}
    </div>
  );
}
