/** Hitung ROAS dari item yang dicentang (dipakai di peramban dan di uji). Tanpa akses server. */
export type ItemNilai = { kode: string; label: string; nilai: number | null };

export function hitungRoas(gmv: number, items: ItemNilai[], dicentang: Set<string>) {
  const ikut = items.filter((i) => dicentang.has(i.kode));
  const total = ikut.reduce((t, i) => t + (i.nilai ?? 0), 0);
  // Bagian 4.6: tanpa item dicentang → "-". Total 0 juga tidak bisa dibagi.
  const roas = ikut.length && total > 0 ? gmv / total : null;
  const rasio = ikut.length && gmv > 0 ? (total / gmv) * 100 : null;
  return { total, roas, rasio, ikut: ikut.map((i) => i.label) };
}

export const fmtRoas = (v: number | null) => (v === null ? "-" : (Math.round(v * 10) / 10).toLocaleString("id-ID", { maximumFractionDigits: 1 }));
export const fmtRasio = (v: number | null) => (v === null ? "-" : `${(Math.round(v * 10) / 10).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`);
