import "server-only";
import { promises as fs } from "fs";
import path from "path";
import { Readable } from "stream";
import { createHash, randomUUID } from "crypto";
import { drive as driveApi } from "@googleapis/drive";
import { driverKind, googleAuth } from "./db/driver";

/**
 * Penyimpanan file (foto absen, screenshot, PDF). Di produksi memakai Google
 * Drive (folder di Shared Drive, karena service account tidak punya kuota
 * penyimpanan sendiri). Database hanya menyimpan alamat dan hash file.
 * File tidak dibuka publik; aplikasi menyajikannya lewat /api/files/<id>.
 */

export function sha256(buf: Buffer) {
  return createHash("sha256").update(buf).digest("hex");
}

function localDir() {
  return path.resolve(process.env.LOCAL_DATA_DIR ?? ".data", "files");
}

let driveClient: ReturnType<typeof driveApi> | null = null;
function drive() {
  driveClient ??= driveApi({
    version: "v3",
    auth: googleAuth(["https://www.googleapis.com/auth/drive"]),
  });
  return driveClient;
}

/** Menyimpan file dan mengembalikan alamat internal "/api/files/<id>". */
export async function saveFile(buf: Buffer, name: string, mime: string): Promise<string> {
  if (driverKind() === "sheets" && process.env.GOOGLE_DRIVE_FOLDER_ID) {
    const res = await drive().files.create({
      requestBody: { name, parents: [process.env.GOOGLE_DRIVE_FOLDER_ID], mimeType: mime },
      media: { mimeType: mime, body: Readable.from(buf) },
      fields: "id",
      supportsAllDrives: true,
    });
    return `/api/files/g_${res.data.id}`;
  }
  const id = `${randomUUID()}${path.extname(name) || ""}`;
  await fs.mkdir(localDir(), { recursive: true });
  await fs.writeFile(path.join(localDir(), id), buf);
  await fs.writeFile(path.join(localDir(), id + ".mime"), mime);
  return `/api/files/l_${id}`;
}

export async function readFile(fileId: string): Promise<{ buf: Buffer; mime: string } | null> {
  if (fileId.startsWith("g_")) {
    const id = fileId.slice(2);
    const meta = await drive().files.get({ fileId: id, fields: "mimeType", supportsAllDrives: true });
    const res = await drive().files.get(
      { fileId: id, alt: "media", supportsAllDrives: true },
      { responseType: "arraybuffer" },
    );
    return { buf: Buffer.from(res.data as ArrayBuffer), mime: meta.data.mimeType ?? "application/octet-stream" };
  }
  if (fileId.startsWith("l_")) {
    const id = path.basename(fileId.slice(2));
    try {
      const buf = await fs.readFile(path.join(localDir(), id));
      const mime = await fs.readFile(path.join(localDir(), id + ".mime"), "utf8").catch(() => "application/octet-stream");
      return { buf, mime };
    } catch {
      return null;
    }
  }
  return null;
}

/** Membaca data URL (dari kamera/canvas) menjadi buffer. */
export function dataUrlToBuffer(dataUrl: string): { buf: Buffer; mime: string } {
  const m = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!m) throw new Error("Format gambar tidak valid");
  return { mime: m[1], buf: Buffer.from(m[2], "base64") };
}
