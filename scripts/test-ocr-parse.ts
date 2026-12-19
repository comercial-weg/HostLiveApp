// Tes cepat fungsi murni baca foto dashboard (revisi #7): npx tsx scripts/test-ocr-parse.ts
import assert from "node:assert/strict";
import { parseAngkaId, toCount, matchTopProducts, normalizeOcr } from "../src/lib/ocr-parse";
const cases: [unknown, number | null][] = [
  ["1.456.000", 1456000], ["Rp1.456.000", 1456000], ["Rp 1.456.000", 1456000], ["1,2rb", 1200], ["1,5jt", 1500000],
  ["37,8%", 37.8], ["12", 12], ["1.234,5", 1234.5], ["1,234,567", 1234567], ["2.5K", 2500], ["3 rb", 3000],
  ["", null], ["-", null], ["abc", null], ["1,2M", null], [4521, 4521], [null, null], ["37.8", 37.8],
];
for (const [i, o] of cases) { assert.equal(parseAngkaId(i), o, `parseAngkaId(${JSON.stringify(i)})`); console.log(JSON.stringify(i), "→", parseAngkaId(i)); }
assert.equal(toCount("-5"), null); assert.equal(toCount("1,26rb"), 1260);
const cat = [{ id: "a", nama: "Serum Vitamin C 20ml Brightening", sku: "SRM-VC20" }, { id: "b", nama: "Toner Hydrating 100ml" }, { id: "c", nama: "Sunscreen SPF 50 PA++++" }, { id: "d", nama: "Masker Tidur Lavender" }];
const r = matchTopProducts([
  { nama: "Toner Hydrating 100 ml", terjual: 10, penjualan: "Rp1.200.000" },
  { nama: "Serum Vitamin C 20ml Bri...", terjual: "25", penjualan: "Rp3.450.000" },
  { nama: "Produk Lain Banget", terjual: 3, penjualan: "Rp9.000.000" },
  { nama: "SUNSCREEN SPF50 PA++++", terjual: 5, penjualan: 500000 },
  { nama: "Masker tidur lavender", terjual: 1, penjualan: 10000 },
], cat);
console.log(JSON.stringify(r, null, 1));
assert.deepEqual(r.top.map((p) => p.product_id), ["a", "b", "c"]);
assert.deepEqual(r.unmatched, ["Produk Lain Banget"]);
const n = normalizeOcr({ metrik: { views: 5000, peak_viewers: 6000, gmv: "Rp1.456.000", pesanan: 10, pembeli: 8, likes: -3 }, kurang_yakin: ["gmv", "bogus"], produk: null }, cat);
console.log(JSON.stringify(n));
assert.equal(n.values.gmv, 1456000); assert.equal(n.values.likes, undefined); assert.ok(n.rendah.includes("peak_viewers") && n.rendah.includes("gmv"));
console.log("SEMUA TES LULUS");
