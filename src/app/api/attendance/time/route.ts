/** Waktu server (dipakai HP; absensi tidak memakai jam HP). */
export function GET() {
  return Response.json({ serverTime: new Date().toISOString() }, { headers: { "cache-control": "no-store" } });
}
