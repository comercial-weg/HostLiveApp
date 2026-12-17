/** Membuat semua tab tabel + header di spreadsheet (sama dengan tombol di /setup). */
import { bootstrap } from "../src/lib/bootstrap";
import { driverKind } from "../src/lib/db/driver";

bootstrap()
  .then((r) => {
    console.log(`Driver: ${driverKind()}`);
    console.log(`Tab baru: ${r.created.length ? r.created.join(", ") : "-"}`);
    console.log(`Header diperbarui: ${r.updated.length ? r.updated.join(", ") : "-"}`);
    console.log(`Peran ditambahkan: ${r.rolesAdded}`);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
