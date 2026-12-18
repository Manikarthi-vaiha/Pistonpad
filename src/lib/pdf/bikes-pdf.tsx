import "server-only";
import { Document, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { sql } from "../db";
import { PDF_FONT } from "./fonts";

const INK = "#0f1a17", MUTED = "#5b6b66", LINE = "#d5ddd9", SOFT = "#f2f6f4", GOOD = "#0b6e4f", BAD = "#c0362c";

const s = StyleSheet.create({
  page: { paddingTop: 36, paddingBottom: 48, paddingHorizontal: 36, fontFamily: PDF_FONT, fontSize: 8.5, color: INK },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", paddingBottom: 10, borderBottomWidth: 2, borderBottomColor: INK, marginBottom: 12 },
  logoWrap: { flexDirection: "row", alignItems: "center", gap: 8 },
  shopName: { fontSize: 14, fontWeight: 700 },
  muted: { color: MUTED, fontSize: 7.5, marginTop: 1 },
  titleBlock: { alignItems: "flex-end" },
  title: { fontSize: 13, fontWeight: 700 },
  row: { flexDirection: "row" },
  th: { fontSize: 6.5, fontWeight: 700, color: MUTED, textTransform: "uppercase", letterSpacing: 0.5, paddingVertical: 4, paddingHorizontal: 3 },
  td: { paddingVertical: 4, paddingHorizontal: 3, fontSize: 8 },
  right: { textAlign: "right" },
  bold: { fontWeight: 700 },
  stripe: { backgroundColor: SOFT },
  foot: { flexDirection: "row", borderTopWidth: 1.5, borderTopColor: INK, marginTop: 2 },
  good: { color: GOOD }, bad: { color: BAD },
  pageNo: { position: "absolute", bottom: 24, right: 36, fontSize: 7, color: MUTED },
});

type BikeSaleRow = {
  sold_on: string; reg_no: string; make: string; model: string; mfg_year: number | null;
  purchase_date: string | null; purchase_price: number; refurb: number; loan: number;
  total_cost: number; sold_price: number; profit: number; days_in_stock: number | null;
  sold_to: string; sold_phone: string; sold_payment_mode: string;
};

const money = (n: number) =>
  Number(n).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 0 });

const fdate = (d: string | null) =>
  d ? new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

const W = {
  no: "4%", soldOn: "9%", reg: "10%", bike: "14%",
  boughtOn: "9%", boughtFor: "8%", service: "7%", totalCost: "8%",
  soldFor: "8%", profit: "8%", buyer: "10%", payMode: "5%",
};

function BikeSalesPdf({
  rows, from, to, shop, logo,
}: {
  rows: BikeSaleRow[];
  from: string; to: string;
  shop: { shop_name: string; address: string; phone: string };
  logo: { data: Buffer; format: "png" | "jpg" } | null;
}) {
  const totalRevenue = rows.reduce((s, r) => s + r.sold_price, 0);
  const totalCost = rows.reduce((s, r) => s + r.total_cost, 0);
  const totalProfit = rows.reduce((s, r) => s + r.profit, 0);

  return (
    <Document>
      <Page size="A4" orientation="landscape" style={s.page}>
        {/* Header */}
        <View style={s.header}>
          <View style={s.logoWrap}>
            {/* eslint-disable-next-line jsx-a11y/alt-text */}
            {logo ? <Image src={logo} style={{ width: 46, height: 46, borderRadius: 23 }} /> : null}
            <View>
              <Text style={s.shopName}>{shop.shop_name}</Text>
              {shop.address ? <Text style={s.muted}>{shop.address}</Text> : null}
              {shop.phone ? <Text style={s.muted}>{shop.phone}</Text> : null}
            </View>
          </View>
          <View style={s.titleBlock}>
            <Text style={s.title}>Bike Sales Report</Text>
            <Text style={[s.muted, { marginTop: 3 }]}>
              {fdate(from)} – {fdate(to)}
            </Text>
            <Text style={[s.muted, { marginTop: 2 }]}>
              {rows.length} bike{rows.length === 1 ? "" : "s"} sold · Revenue ₹{money(totalRevenue)} · Profit ₹{money(totalProfit)}
            </Text>
          </View>
        </View>

        {/* Table header */}
        <View style={[s.row, { backgroundColor: SOFT, borderBottomWidth: 0.5, borderBottomColor: LINE }]}>
          <Text style={[s.th, { width: W.no }]}>#</Text>
          <Text style={[s.th, { width: W.soldOn }]}>Sold on</Text>
          <Text style={[s.th, { width: W.reg }]}>Reg no</Text>
          <Text style={[s.th, { width: W.bike }]}>Bike</Text>
          <Text style={[s.th, { width: W.boughtOn }]}>Bought on</Text>
          <Text style={[s.th, { width: W.boughtFor, textAlign: "right" }]}>Bought ₹</Text>
          <Text style={[s.th, { width: W.service, textAlign: "right" }]}>Service ₹</Text>
          <Text style={[s.th, { width: W.totalCost, textAlign: "right" }]}>Cost ₹</Text>
          <Text style={[s.th, { width: W.soldFor, textAlign: "right" }]}>Sold ₹</Text>
          <Text style={[s.th, { width: W.profit, textAlign: "right" }]}>Profit ₹</Text>
          <Text style={[s.th, { width: W.buyer }]}>Buyer</Text>
          <Text style={[s.th, { width: W.payMode }]}>Paid by</Text>
        </View>

        {/* Rows */}
        {rows.map((r, i) => (
          <View key={i} style={[s.row, { borderBottomWidth: 0.4, borderBottomColor: LINE }, i % 2 === 1 ? s.stripe : {}]}>
            <Text style={[s.td, { width: W.no, color: MUTED }]}>{i + 1}</Text>
            <Text style={[s.td, { width: W.soldOn }]}>{fdate(r.sold_on)}</Text>
            <Text style={[s.td, { width: W.reg, fontWeight: 700 }]}>{r.reg_no}</Text>
            <Text style={[s.td, { width: W.bike }]}>{[r.make, r.model, r.mfg_year].filter(Boolean).join(" ")}</Text>
            <Text style={[s.td, { width: W.boughtOn, color: MUTED }]}>{fdate(r.purchase_date)}</Text>
            <Text style={[s.td, s.right, { width: W.boughtFor }]}>{money(r.purchase_price)}</Text>
            <Text style={[s.td, s.right, { width: W.service, color: MUTED }]}>{r.refurb > 0 ? money(r.refurb) : "—"}</Text>
            <Text style={[s.td, s.right, { width: W.totalCost }]}>{money(r.total_cost)}</Text>
            <Text style={[s.td, s.right, s.bold, { width: W.soldFor }]}>{money(r.sold_price)}</Text>
            <Text style={[s.td, s.right, s.bold, { width: W.profit }, r.profit >= 0 ? s.good : s.bad]}>
              {r.profit >= 0 ? "" : "−"}{money(Math.abs(r.profit))}
            </Text>
            <Text style={[s.td, { width: W.buyer }]}>{r.sold_to}</Text>
            <Text style={[s.td, { width: W.payMode, color: MUTED }]}>{r.sold_payment_mode}</Text>
          </View>
        ))}

        {/* Totals footer */}
        <View style={[s.foot, s.row]}>
          <Text style={[s.td, s.bold, { width: `${100 - parseFloat(W.boughtFor) - parseFloat(W.service) - parseFloat(W.totalCost) - parseFloat(W.soldFor) - parseFloat(W.profit) - parseFloat(W.payMode)}%` }]}>
            Total ({rows.length} bikes)
          </Text>
          <Text style={[s.td, s.right, s.bold, { width: W.boughtFor }]}>{money(rows.reduce((s, r) => s + r.purchase_price, 0))}</Text>
          <Text style={[s.td, s.right, { width: W.service, color: MUTED }]}>{money(rows.reduce((s, r) => s + r.refurb, 0))}</Text>
          <Text style={[s.td, s.right, s.bold, { width: W.totalCost }]}>{money(totalCost)}</Text>
          <Text style={[s.td, s.right, s.bold, { width: W.soldFor }]}>{money(totalRevenue)}</Text>
          <Text style={[s.td, s.right, s.bold, { width: W.profit }, totalProfit >= 0 ? s.good : s.bad]}>
            {totalProfit >= 0 ? "" : "−"}{money(Math.abs(totalProfit))}
          </Text>
          <Text style={[s.td, { width: W.payMode }]} />
        </View>

        <Text style={s.pageNo} render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} fixed />
      </Page>
    </Document>
  );
}

export async function renderBikesSalesPdf(from: string, to: string, branchId: number | null): Promise<Buffer> {
  const vbf = branchId != null ? sql`and v.branch_id = ${branchId}` : sql``;

  const [rows, shopRow] = await Promise.all([
    sql<BikeSaleRow[]>`
      select to_char(v.sold_on, 'YYYY-MM-DD') as sold_on, v.reg_no, v.make, v.model, v.mfg_year,
        to_char(v.purchase_date, 'YYYY-MM-DD') as purchase_date,
        coalesce(v.purchase_price, 0) as purchase_price,
        coalesce((select sum(e.cost) from vehicle_events e where e.vehicle_id = v.id and e.kind in ('service','repair','parts','other')), 0) as refurb,
        coalesce((select sum(e.cost) from vehicle_events e where e.vehicle_id = v.id and e.kind = 'loan_closure'), 0) as loan,
        coalesce(v.purchase_price, 0)
          + coalesce((select sum(e.cost) from vehicle_events e where e.vehicle_id = v.id and e.kind in ('service','repair','parts','other')), 0)
          + coalesce((select sum(e.cost) from vehicle_events e where e.vehicle_id = v.id and e.kind = 'loan_closure'), 0) as total_cost,
        v.sold_price, v.sold_price - (
          coalesce(v.purchase_price, 0)
          + coalesce((select sum(e.cost) from vehicle_events e where e.vehicle_id = v.id and e.kind in ('service','repair','parts','other')), 0)
          + coalesce((select sum(e.cost) from vehicle_events e where e.vehicle_id = v.id and e.kind = 'loan_closure'), 0)
        ) as profit,
        v.sold_on - v.purchase_date as days_in_stock,
        coalesce(v.sold_to, '') as sold_to,
        coalesce(v.sold_phone, '') as sold_phone,
        coalesce(v.sold_payment_mode, '') as sold_payment_mode
      from vehicles v
      where v.status = 'sold' and v.sold_on between ${from}::date and ${to}::date ${vbf}
      order by v.sold_on, v.id`,

    sql<{ shop_name: string; address: string; phone: string; logo: Buffer | null; logo_type: string | null }[]>`
      select s.shop_name, coalesce(b.address, s.address, '') as address,
             coalesce(b.phone, s.phone, '') as phone,
             coalesce(b.logo, s.logo) as logo,
             coalesce(b.logo_type, s.logo_type) as logo_type
      from settings s
      left join branches b on b.id = ${branchId ?? null}
      where s.id = 1`,
  ]);

  const shop = shopRow[0] ?? { shop_name: "Shop", address: "", phone: "", logo: null, logo_type: null };
  const logo = shop.logo && (shop.logo_type === "image/png" || shop.logo_type === "image/jpeg")
    ? { data: Buffer.from(shop.logo), format: shop.logo_type === "image/png" ? "png" as const : "jpg" as const }
    : null;

  return renderToBuffer(<BikeSalesPdf rows={rows} from={from} to={to} shop={shop} logo={logo} />);
}
