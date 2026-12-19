import "server-only";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { randomBytes } from "crypto";
import { all, insert } from "./db";
import { getSettings } from "./settings";
import { fmtDate, fmtDateTime } from "./time";

/**
 * Pembuat PDF bersama. Prinsip 6: setiap PDF digenerate dari data yang sudah
 * disetujui, dengan kop, nomor dokumen, kode QR verifikasi, dan footer
 * "dibuat otomatis oleh sistem pada <tanggal jam>".
 */

export type PdfCol = { key: string; label: string; width: number; align?: "left" | "right" | "center" };

const SATUAN = ["", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan", "sepuluh", "sebelas"];

/** 1355000 → "satu juta tiga ratus lima puluh lima ribu rupiah" */
export function terbilang(n: number): string {
  n = Math.floor(Math.abs(n));
  const f = (x: number): string => {
    if (x < 12) return SATUAN[x];
    if (x < 20) return f(x - 10) + " belas";
    if (x < 100) return f(Math.floor(x / 10)) + " puluh" + (x % 10 ? " " + f(x % 10) : "");
    if (x < 200) return "seratus" + (x - 100 ? " " + f(x - 100) : "");
    if (x < 1000) return f(Math.floor(x / 100)) + " ratus" + (x % 100 ? " " + f(x % 100) : "");
    if (x < 2000) return "seribu" + (x - 1000 ? " " + f(x - 1000) : "");
    if (x < 1e6) return f(Math.floor(x / 1000)) + " ribu" + (x % 1000 ? " " + f(x % 1000) : "");
    if (x < 1e9) return f(Math.floor(x / 1e6)) + " juta" + (x % 1e6 ? " " + f(x % 1e6) : "");
    if (x < 1e12) return f(Math.floor(x / 1e9)) + " miliar" + (x % 1e9 ? " " + f(x % 1e9) : "");
    return f(Math.floor(x / 1e12)) + " triliun" + (x % 1e12 ? " " + f(x % 1e12) : "");
  };
  return (n === 0 ? "nol" : f(n)).replace(/\s+/g, " ").trim() + " rupiah";
}

export function rp(n: number) {
  return "Rp" + Math.round(n || 0).toLocaleString("id-ID");
}

export class Pdf {
  doc: PDFKit.PDFDocument;
  private chunks: Buffer[] = [];
  private done: Promise<Buffer>;
  readonly kode: string;
  readonly nomor: string;
  private footerText = "";

  constructor(opts: { nomor: string; landscape?: boolean }) {
    this.doc = new PDFDocument({ size: "A4", layout: opts.landscape ? "landscape" : "portrait", margin: 36, bufferPages: true });
    this.doc.on("data", (c: Buffer) => this.chunks.push(c));
    this.done = new Promise((res) => this.doc.on("end", () => res(Buffer.concat(this.chunks))));
    this.kode = randomBytes(5).toString("hex").toUpperCase();
    this.nomor = opts.nomor;
  }

  get width() {
    return this.doc.page.width - this.doc.page.margins.left - this.doc.page.margins.right;
  }
  get left() {
    return this.doc.page.margins.left;
  }

  async kop(judul: string, subjudul?: string) {
    const s = await getSettings();
    const d = this.doc;
    const top = d.y;
    d.font("Helvetica-Bold").fontSize(13).text(s.nama_perusahaan, this.left, top);
    if (s.alamat_perusahaan) d.font("Helvetica").fontSize(8).fillColor("#555").text(s.alamat_perusahaan);
    d.fillColor("#000");
    const qr = await QRCode.toBuffer(`${process.env.APP_URL ?? ""}/verifikasi/${this.kode}`, { margin: 0, width: 120 });
    d.image(qr, this.left + this.width - 56, top, { width: 56 });
    d.font("Helvetica").fontSize(7).text(`Kode: ${this.kode}`, this.left + this.width - 110, top + 58, { width: 110, align: "right" });
    d.moveTo(this.left, top + 70).lineTo(this.left + this.width, top + 70).lineWidth(1).stroke();
    d.y = top + 80;
    d.font("Helvetica-Bold").fontSize(14).text(judul, this.left, d.y, { width: this.width, align: "center" });
    if (subjudul) d.font("Helvetica").fontSize(9).text(subjudul, { width: this.width, align: "center" });
    d.font("Helvetica").fontSize(9).text(`Nomor: ${this.nomor}`, { width: this.width, align: "center" });
    d.moveDown(0.8);
    this.footerText = `Dibuat otomatis oleh sistem pada ${fmtDateTime(new Date().toISOString())} · ${this.nomor} · kode verifikasi ${this.kode}`;
  }

  /** Pasangan label: nilai. */
  info(rows: [string, string][]) {
    const d = this.doc;
    d.fontSize(9);
    for (const [k, v] of rows) {
      const y = d.y;
      d.font("Helvetica").text(k, this.left, y, { width: 130 });
      d.text(":", this.left + 130, y, { width: 10 });
      d.font("Helvetica-Bold").text(v || "-", this.left + 140, y, { width: this.width - 140 });
    }
    d.font("Helvetica").moveDown(0.6);
  }

  text(t: string, opts: { bold?: boolean; size?: number; align?: "left" | "center" | "right" } = {}) {
    this.doc
      .font(opts.bold ? "Helvetica-Bold" : "Helvetica")
      .fontSize(opts.size ?? 9)
      .text(t, this.left, this.doc.y, { width: this.width, align: opts.align ?? "left" });
  }

  ensureSpace(h: number) {
    if (this.doc.y + h > this.doc.page.height - this.doc.page.margins.bottom - 20) {
      this.doc.addPage();
      this.doc.y = this.doc.page.margins.top;
    }
  }

  /** Tabel sederhana dengan header berulang di halaman baru. Lebar kolom relatif. */
  table(cols: PdfCol[], rows: Record<string, string | number>[], opts: { totalRow?: Record<string, string | number>; rowHeight?: (r: Record<string, string | number>) => number; drawCell?: (key: string, r: Record<string, string | number>, x: number, y: number, w: number, h: number) => boolean } = {}) {
    const d = this.doc;
    const total = cols.reduce((a, c) => a + c.width, 0);
    const widths = cols.map((c) => (c.width / total) * this.width);
    const header = () => {
      const y = d.y;
      d.rect(this.left, y, this.width, 18).fill("#eef2ff").fillColor("#000");
      let x = this.left;
      d.font("Helvetica-Bold").fontSize(8);
      cols.forEach((c, i) => {
        d.text(c.label, x + 3, y + 5, { width: widths[i] - 6, align: c.align ?? "left" });
        x += widths[i];
      });
      d.y = y + 18;
    };
    header();
    const all = opts.totalRow ? [...rows, opts.totalRow] : rows;
    all.forEach((r, idx) => {
      const isTotal = opts.totalRow && idx === all.length - 1;
      d.font(isTotal ? "Helvetica-Bold" : "Helvetica").fontSize(8);
      const textH = Math.max(
        ...cols.map((c, i) => d.heightOfString(String(r[c.key] ?? ""), { width: widths[i] - 6 })),
      );
      const h = Math.max(16, textH + 6, opts.rowHeight?.(r) ?? 0);
      if (d.y + h > d.page.height - d.page.margins.bottom - 20) {
        d.addPage();
        d.y = d.page.margins.top;
        header();
        d.font(isTotal ? "Helvetica-Bold" : "Helvetica").fontSize(8);
      }
      const y = d.y;
      let x = this.left;
      cols.forEach((c, i) => {
        const custom = opts.drawCell?.(c.key, r, x, y, widths[i], h);
        if (!custom) d.text(String(r[c.key] ?? ""), x + 3, y + 3, { width: widths[i] - 6, align: c.align ?? "left" });
        x += widths[i];
      });
      d.moveTo(this.left, y + h).lineTo(this.left + this.width, y + h).lineWidth(0.3).strokeColor("#ccc").stroke().strokeColor("#000");
      d.y = y + h;
    });
    d.x = this.left;
    d.moveDown(0.6);
  }

  /** Blok tanda tangan: persetujuan digital dicetak sebagai nama, jabatan, dan waktu setuju. */
  signatures(blocks: { peran: string; nama: string; jabatan: string; waktu?: string; keputusan?: string; jalur?: "sistem" | "basah" }[]) {
    const d = this.doc;
    const perRow = Math.min(blocks.length, 3) || 1;
    const w = this.width / perRow;
    for (let i = 0; i < blocks.length; i += perRow) {
      this.ensureSpace(95);
      const y = d.y;
      blocks.slice(i, i + perRow).forEach((b, j) => {
        const x = this.left + j * w;
        d.font("Helvetica").fontSize(8).text(b.peran, x, y, { width: w - 10, align: "center" });
        const status = !b.waktu
          ? ""
          : b.jalur === "basah"
            ? `TANDA TANGAN BASAH\n${fmtDate(b.waktu)} (berkas di sistem)`
            : `${b.keputusan === "tolak" ? "DITOLAK" : "DISETUJUI"} DIGITAL\n${fmtDateTime(b.waktu)}`;
        d.fontSize(7).fillColor(b.keputusan === "tolak" ? "#b91c1c" : "#047857").text(status, x, y + 18, { width: w - 10, align: "center" });
        d.fillColor("#000");
        d.font("Helvetica-Bold").fontSize(8).text(b.nama || "(………………)", x, y + 50, { width: w - 10, align: "center", underline: true });
        d.font("Helvetica").fontSize(7).text(b.jabatan || "", x, y + 62, { width: w - 10, align: "center" });
      });
      d.y = y + 85;
    }
    d.x = this.left;
  }

  async finish(meta: { jenis: string; sumber_tabel: string; sumber_id: string; actorId?: string }): Promise<Buffer> {
    const d = this.doc;
    const range = d.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      d.switchToPage(i);
      const bottom = d.page.margins.bottom;
      d.page.margins.bottom = 0;
      d.font("Helvetica").fontSize(7).fillColor("#666").text(
        `${this.footerText} · Hal. ${i + 1}/${range.count}`,
        this.left,
        d.page.height - 24,
        { width: this.width, align: "center" },
      );
      d.page.margins.bottom = bottom;
      d.fillColor("#000");
    }
    d.end();
    const buf = await this.done;
    await insert(
      "generated_documents",
      {
        jenis: meta.jenis,
        nomor: this.nomor,
        sumber_tabel: meta.sumber_tabel,
        sumber_id: meta.sumber_id,
        file_pdf: "",
        kode_verifikasi: this.kode,
        dibuat_at: new Date().toISOString(),
      },
      meta.actorId ? { id: meta.actorId } : null,
    );
    return buf;
  }
}

export function pdfResponse(buf: Buffer, filename: string) {
  return new Response(new Uint8Array(buf), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="${filename.replace(/[^\w.-]+/g, "_")}"`,
    },
  });
}

/** Nomor dokumen generik untuk PDF non-pembayaran (misalnya SP/2026/12/001). */
export async function nextDocNumber(prefix: string, date: string) {
  const docs = await all("generated_documents");
  const [y, m] = date.split("-");
  const base = `${prefix}/${y}/${m}/`;
  const max = docs
    .filter((x) => x.nomor.startsWith(base))
    .map((x) => parseInt(x.nomor.slice(base.length), 10))
    .filter(Number.isFinite)
    .reduce((a, b) => Math.max(a, b), 0);
  return base + String(max + 1).padStart(3, "0");
}
