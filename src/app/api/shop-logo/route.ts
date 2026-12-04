import { type NextRequest } from "next/server";
import { sql } from "@/lib/db";

/** Shop logo. Serves branch logo if ?branch=N is set (falls back to global). Public; cached. */
export async function GET(req: NextRequest) {
  const branchId = req.nextUrl.searchParams.get("branch");

  if (branchId && /^\d+$/.test(branchId)) {
    const [b] = await sql<{ logo: Buffer | null; logo_type: string | null }[]>`
      select logo, logo_type from branches where id = ${Number(branchId)} and logo is not null`;
    if (b?.logo) {
      return new Response(new Uint8Array(b.logo), {
        headers: { "Content-Type": b.logo_type ?? "image/png", "Cache-Control": "public, max-age=31536000, immutable" },
      });
    }
  }

  const [s] = await sql<{ logo: Buffer | null; logo_type: string | null }[]>`select logo, logo_type from settings where id = 1`;
  if (!s?.logo) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(s.logo), {
    headers: { "Content-Type": s.logo_type ?? "image/png", "Cache-Control": "public, max-age=31536000, immutable" },
  });
}
