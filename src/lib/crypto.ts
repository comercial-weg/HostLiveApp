import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";

/**
 * Enkripsi data sensitif (nomor rekening, NPWP, NIK) sesuai ERD aturan 11.
 * Nilai terenkripsi disimpan di sheet sebagai "enc:<iv>.<tag>.<data>" (base64url),
 * sehingga isi sheet tidak bisa dibaca tanpa ENCRYPTION_KEY.
 * Nilai lama yang belum terenkripsi tetap terbaca apa adanya.
 */

function key() {
  const k = process.env.ENCRYPTION_KEY ?? process.env.AUTH_SECRET;
  if (!k) {
    if (process.env.NODE_ENV === "production") throw new Error("ENCRYPTION_KEY belum diisi.");
    return createHash("sha256").update("dev-encryption-key").digest();
  }
  return createHash("sha256").update(k).digest();
}

export function encrypt(plain: string | null | undefined): string {
  if (!plain) return "";
  if (plain.startsWith("enc:")) return plain;
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `enc:${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${data.toString("base64url")}`;
}

export function decrypt(v: string | null | undefined): string {
  if (!v) return "";
  if (!v.startsWith("enc:")) return v;
  try {
    const [iv, tag, data] = v.slice(4).split(".").map((p) => Buffer.from(p, "base64url"));
    const d = createDecipheriv("aes-256-gcm", key(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString("utf8");
  } catch {
    return "(tidak bisa didekripsi)";
  }
}

/** Untuk tampilan: 1234567890 → ••••••7890 */
export function mask(v: string | null | undefined): string {
  const p = decrypt(v);
  return p.length > 4 ? "•".repeat(Math.min(6, p.length - 4)) + p.slice(-4) : p;
}

/** SHA-256 untuk cek duplikat (misalnya NIK pelamar). */
export function hashValue(v: string) {
  return createHash("sha256").update(v.trim()).digest("hex");
}
