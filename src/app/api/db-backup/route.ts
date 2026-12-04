import { type NextRequest, NextResponse } from "next/server";
import { execFile } from "child_process";
import { currentUser } from "@/lib/auth";

export async function GET(_req: NextRequest) {
  const user = await currentUser();
  if (!user || (user.role !== "owner" && user.role !== "super_admin")) {
    return NextResponse.json({ error: "Owner access required." }, { status: 403 });
  }

  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) return NextResponse.json({ error: "DATABASE_URL not configured." }, { status: 500 });

  const date = new Date().toISOString().slice(0, 10);
  const filename = `pistonpad-backup-${date}.sql`;

  const sql = await new Promise<Buffer>((resolve, reject) => {
    execFile(
      "pg_dump",
      ["--dbname", dbUrl, "--no-password", "--format=plain", "--encoding=UTF8"],
      { maxBuffer: 100 * 1024 * 1024 }, // 100 MB
      (err, stdout) => {
        if (err) reject(err);
        else resolve(Buffer.from(stdout));
      },
    );
  }).catch((err) => {
    console.error("pg_dump failed:", err);
    return null;
  });

  if (!sql) return NextResponse.json({ error: "Backup failed. Check server logs." }, { status: 500 });

  return new Response(new Uint8Array(sql), {
    headers: {
      "Content-Type": "application/sql",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(sql.byteLength),
    },
  });
}
