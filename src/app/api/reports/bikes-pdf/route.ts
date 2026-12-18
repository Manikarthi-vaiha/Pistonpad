import { type NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { renderBikesSalesPdf } from "@/lib/pdf/bikes-pdf";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user || user.role !== "owner") {
    return NextResponse.json({ error: "Only the owner can download reports." }, { status: 403 });
  }
  const p = req.nextUrl.searchParams;
  const from = p.get("from") ?? "", to = p.get("to") ?? "";
  if (!DATE.test(from) || !DATE.test(to)) {
    return NextResponse.json({ error: "Choose a valid date range." }, { status: 400 });
  }
  const buf = await renderBikesSalesPdf(from, to, user.branchId);
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="bike-sales-${from}-to-${to}.pdf"`,
    },
  });
}
