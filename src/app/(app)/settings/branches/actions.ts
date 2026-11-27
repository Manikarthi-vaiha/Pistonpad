"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { SESSION_COOKIE, SESSION_HOURS, signSession } from "@/lib/session";
import { audit } from "@/lib/audit";

/** Owner switches their active branch; rewrites the session cookie. */
export async function switchBranch(branchId: number) {
  const user = await requireUser("owner");
  const [b] = await sql<{ id: number; name: string }[]>`
    select id, name from branches where id = ${branchId} and active`;
  if (!b) return;
  const jar = await cookies();
  jar.set(SESSION_COOKIE, await signSession({ uid: user.uid, name: user.name, role: user.role, branchId: b.id }), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_HOURS * 3600,
  });
  revalidatePath("/", "layout");
}

/** Owner sets branchId=null to see all branches (cross-branch reports). */
export async function switchToAllBranches() {
  const user = await requireUser("owner");
  const jar = await cookies();
  jar.set(SESSION_COOKIE, await signSession({ uid: user.uid, name: user.name, role: user.role, branchId: null }), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_HOURS * 3600,
  });
  revalidatePath("/", "layout");
}

export type BranchFormState = { error?: string; ok?: boolean };

const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];

/** Create or update a branch. */
export async function saveBranch(id: number | null, _: BranchFormState, form: FormData): Promise<BranchFormState> {
  const user = await requireUser("owner");
  const name = String(form.get("name") ?? "").trim();
  const address = String(form.get("address") ?? "").trim();
  const phone = String(form.get("phone") ?? "").trim();
  const email = String(form.get("email") ?? "").trim();
  const invoice_prefix = String(form.get("invoice_prefix") ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) || null;
  if (!name) return { error: "Enter a branch name." };
  if (id) {
    await sql`update branches set name = ${name}, address = ${address}, phone = ${phone}, email = ${email}, invoice_prefix = ${invoice_prefix} where id = ${id}`;
    audit("settings", "update_branch", `Updated branch "${name}"`, { entityId: id, userId: user.uid, userName: user.name });
  } else {
    const [b] = await sql<{ id: number }[]>`
      insert into branches (name, address, phone, email, invoice_prefix) values (${name}, ${address}, ${phone}, ${email}, ${invoice_prefix}) returning id`;
    audit("settings", "add_branch", `Added branch "${name}"`, { entityId: b.id, userId: user.uid, userName: user.name });
  }
  revalidatePath("/settings/branches");
  return { ok: true };
}

/** Upload a logo for a specific branch. */
export async function uploadBranchLogo(branchId: number, _: BranchFormState, form: FormData): Promise<BranchFormState> {
  await requireUser("owner");
  const file = form.get("logo");
  if (!(file instanceof File) || !file.size) return { error: "Choose an image file." };
  if (!LOGO_TYPES.includes(file.type)) return { error: "Use a PNG, JPG or WebP image." };
  if (file.size > 500 * 1024) return { error: "The logo must be under 500 KB." };
  const bytes = Buffer.from(await file.arrayBuffer());
  await sql`update branches set logo = ${bytes}, logo_type = ${file.type}, logo_version = logo_version + 1 where id = ${branchId}`;
  revalidatePath("/settings/branches");
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Toggle a branch active/inactive. */
export async function setBranchActive(id: number, active: boolean) {
  const user = await requireUser("owner");
  const [b] = await sql<{ name: string }[]>`update branches set active = ${active} where id = ${id} returning name`;
  if (b) audit("settings", active ? "enable_branch" : "disable_branch", `${active ? "Enabled" : "Disabled"} branch "${b.name}"`, { entityId: id, userId: user.uid, userName: user.name });
  revalidatePath("/settings/branches");
}

/** Assign a staff member to a branch. */
export async function assignUserToBranch(userId: number, branchId: number) {
  await requireUser("owner");
  await sql`insert into user_branches (user_id, branch_id) values (${userId}, ${branchId}) on conflict do nothing`;
  revalidatePath("/settings/branches");
}

/** Remove a staff member from a branch. */
export async function removeUserFromBranch(userId: number, branchId: number) {
  await requireUser("owner");
  await sql`delete from user_branches where user_id = ${userId} and branch_id = ${branchId}`;
  revalidatePath("/settings/branches");
}
