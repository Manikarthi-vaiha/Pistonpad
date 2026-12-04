import "server-only";
import { cache } from "react";
import { sql } from "./db";

export type Shop = {
  shop_name: string; address: string; phone: string; email: string; gstin: string; state_code: string;
  invoice_prefix: string; invoice_footer: string; logo_url: string | null;
};

/** Shop details for headers and invoices. Branch fields override global when set. */
export const getShop = cache(async (branchId?: number | null): Promise<Shop> => {
  const [g] = await sql<(Omit<Shop, "logo_url"> & { has_logo: boolean; logo_version: number })[]>`
    select shop_name, address, phone, email, gstin, state_code, invoice_prefix, invoice_footer,
           logo is not null as has_logo, logo_version
    from settings where id = 1`;

  if (!branchId) {
    const { has_logo, logo_version, ...rest } = g;
    return { ...rest, logo_url: has_logo ? `/api/shop-logo?v=${logo_version}` : null };
  }

  const [b] = await sql<{
    address: string | null; phone: string | null; email: string | null;
    invoice_prefix: string | null; has_logo: boolean; logo_version: number;
  }[]>`
    select address, phone, email, invoice_prefix,
           logo is not null as has_logo, logo_version
    from branches where id = ${branchId}`;

  const logo_url = b?.has_logo
    ? `/api/shop-logo?branch=${branchId}&v=${b.logo_version}`
    : g.has_logo ? `/api/shop-logo?v=${g.logo_version}` : null;

  return {
    shop_name: g.shop_name,
    address:        b?.address        || g.address,
    phone:          b?.phone          || g.phone,
    email:          b?.email          || g.email,
    gstin:          g.gstin,
    state_code:     g.state_code,
    invoice_prefix: b?.invoice_prefix || g.invoice_prefix,
    invoice_footer: g.invoice_footer,
    logo_url,
  };
});
