import "server-only";
import { Document, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { sql } from "../db";
import { PDF_FONT } from "./fonts";

const INK = "#0f1a17", MUTED = "#5b6b66", LINE = "#d5ddd9", SOFT = "#f2f6f4", GOOD = "#0b6e4f", BAD = "#c0362c";

const s = StyleSheet.create({
  page: { paddingTop: 32, paddingBottom: 48, paddingHorizontal: 36, fontFamily: PDF_FONT, fontSize: 9, color: INK },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", paddingBottom: 10, borderBottomWidth: 2, borderBottomColor: INK, marginBottom: 14 },
  logoWrap: { flexDirection: "row", alignItems: "center", gap: 8 },
  shopName: { fontSize: 15, fontWeight: 700 },
  muted: { color: MUTED, fontSize: 7.5, marginTop: 2 },
  title: { fontSize: 13, fontWeight: 700, textAlign: "right" },
  pageNo: { position: "absolute", bottom: 24, right: 36, fontSize: 7, color: MUTED },

  // Table
  table: { borderWidth: 1, borderColor: INK },
  tHead: { flexDirection: "row", backgroundColor: SOFT, borderBottomWidth: 1, borderBottomColor: INK },
  th: { fontSize: 7, fontWeight: 700, color: MUTED, textTransform: "uppercase", letterSpacing: 0.5, paddingVertical: 5, paddingHorizontal: 5 },
  tRow: { flexDirection: "row", borderBottomWidth: 0.4, borderBottomColor: LINE },
  tRowLast: { flexDirection: "row", borderBottomWidth: 0 },
  tRowTotal: { flexDirection: "row", borderTopWidth: 1.5, borderTopColor: INK, backgroundColor: SOFT },
  td: { paddingVertical: 4, paddingHorizontal: 5, fontSize: 8.5 },
  right: { textAlign: "right" },
  bold: { fontWeight: 700 },
  divider: { width: 1, backgroundColor: INK },
  netRow: { flexDirection: "row", borderTopWidth: 1.5, borderTopColor: INK, marginTop: 2, paddingTop: 2 },
});

const money = (n: number) =>
  n === 0 ? "—" : Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fdate = (d: string) =>
  new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });

type ExpRow = { label: string; amount: number };
type IncomeData = {
  bikeSalesProfit: number;
  financeDC: number;
  insurance: number;
  rtoCharge: number;
  misc: number;
};

const INCOME_ROWS = (d: IncomeData): ExpRow[] => [
  { label: "Bike Sales Income", amount: d.bikeSalesProfit },
  { label: "Finance D/C", amount: d.financeDC },
  { label: "Insurance", amount: d.insurance },
  { label: "RTO Charge", amount: d.rtoCharge },
  { label: "Misc", amount: d.misc },
];

// Column widths within each half
const W = { no: "10%", label: "62%", amt: "28%" };

function PLPdf({
  income,
  expenses,
  from,
  to,
  shop,
  logo,
}: {
  income: IncomeData;
  expenses: ExpRow[];
  from: string;
  to: string;
  shop: { shop_name: string; address: string; phone: string };
  logo: { data: Buffer; format: "png" | "jpg" } | null;
}) {
  const incRows = INCOME_ROWS(income);
  const totalCredit = incRows.reduce((s, r) => s + r.amount, 0);
  const totalDebit = expenses.reduce((s, r) => s + r.amount, 0);
  const netProfit = totalCredit - totalDebit;

  // Pad to same length
  const maxRows = Math.max(incRows.length, expenses.length);
  const incPadded = [...incRows, ...Array(Math.max(0, maxRows - incRows.length)).fill({ label: "", amount: 0 })];
  const expPadded = [...expenses, ...Array(Math.max(0, maxRows - expenses.length)).fill({ label: "", amount: 0 })];

  return (
    <Document>
      <Page size="A4" style={s.page}>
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
          <View style={{ alignItems: "flex-end" }}>
            <Text style={s.title}>Profit and Loss</Text>
            <Text style={[s.muted, { marginTop: 3 }]}>{fdate(from)} – {fdate(to)}</Text>
          </View>
        </View>

        {/* Table */}
        <View style={s.table}>
          {/* Header row */}
          <View style={s.tHead}>
            {/* Credit side */}
            <Text style={[s.th, { width: W.no }]}>Sl.</Text>
            <Text style={[s.th, { width: W.label }]}>Particulars</Text>
            <Text style={[s.th, { width: W.amt, textAlign: "right" }]}>Credit (₹)</Text>
            {/* Divider */}
            <View style={s.divider} />
            {/* Debit side */}
            <Text style={[s.th, { width: W.label, paddingLeft: 8 }]}>Particulars</Text>
            <Text style={[s.th, { width: W.amt, textAlign: "right" }]}>Debit (₹)</Text>
          </View>

          {/* Data rows */}
          {incPadded.map((inc, i) => {
            const exp = expPadded[i];
            const isLast = i === maxRows - 1;
            return (
              <View key={i} style={isLast ? s.tRowLast : s.tRow}>
                {/* Credit */}
                <Text style={[s.td, { width: W.no, color: MUTED }]}>{inc.label ? `${i + 1}.` : ""}</Text>
                <Text style={[s.td, { width: W.label }]}>{inc.label}</Text>
                <Text style={[s.td, s.right, { width: W.amt }]}>{inc.label && inc.amount > 0 ? money(inc.amount) : inc.label ? "—" : ""}</Text>
                {/* Divider */}
                <View style={s.divider} />
                {/* Debit */}
                <Text style={[s.td, { width: W.label, paddingLeft: 8 }]}>{exp?.label ?? ""}</Text>
                <Text style={[s.td, s.right, { width: W.amt }]}>{exp?.label && exp.amount > 0 ? money(exp.amount) : ""}</Text>
              </View>
            );
          })}

          {/* Totals row */}
          <View style={s.tRowTotal}>
            <Text style={[s.td, s.bold, { width: W.no }]} />
            <Text style={[s.td, s.bold, { width: W.label }]}>Total</Text>
            <Text style={[s.td, s.right, s.bold, { width: W.amt, color: GOOD }]}>{money(totalCredit)}</Text>
            <View style={s.divider} />
            <Text style={[s.td, s.bold, { width: W.label, paddingLeft: 8 }]}>Total</Text>
            <Text style={[s.td, s.right, s.bold, { width: W.amt, color: BAD }]}>{money(totalDebit)}</Text>
          </View>
        </View>

        {/* Net profit */}
        <View style={[s.netRow, { marginTop: 10, justifyContent: "flex-end", gap: 24 }]}>
          <Text style={[s.bold, { fontSize: 10 }]}>Net {netProfit >= 0 ? "Profit" : "Loss"}</Text>
          <Text style={[s.bold, { fontSize: 10, color: netProfit >= 0 ? GOOD : BAD }]}>
            ₹{money(Math.abs(netProfit))}
          </Text>
        </View>

        <Text style={s.pageNo} render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} fixed />
      </Page>
    </Document>
  );
}

export async function renderPLPdf(from: string, to: string, branchId: number | null): Promise<Buffer> {
  const vbf = branchId != null ? sql`and v.branch_id = ${branchId}` : sql``;
  const ebf = branchId != null ? sql`and branch_id = ${branchId}` : sql``;

  const [incomeRow, expenseRows, shopRow] = await Promise.all([
    // Income: bike sales gross profit + finance D/C commissions
    sql<{ bike_profit: number; finance_dc: number }[]>`
      select
        coalesce(sum(
          v.sold_price
          - coalesce(v.purchase_price, 0)
          - coalesce((select sum(e.cost) from vehicle_events e where e.vehicle_id = v.id and e.kind in ('service','repair','parts','other')), 0)
          - coalesce((select sum(e.cost) from vehicle_events e where e.vehicle_id = v.id and e.kind = 'loan_closure'), 0)
        ), 0) as bike_profit,
        coalesce(sum(coalesce(inv.buyer_doc_charge, 0) + coalesce(inv.buyer_processing_fee, 0)), 0) as finance_dc
      from vehicles v
      left join lateral (
        select buyer_doc_charge, buyer_processing_fee
        from vehicle_invoices where vehicle_id = v.id and kind = 'sale' and status = 'issued' limit 1
      ) inv on true
      where v.status = 'sold' and v.sold_on between ${from}::date and ${to}::date ${vbf}`,

    // Expenses grouped by category
    sql<{ label: string; amount: number }[]>`
      select category as label, coalesce(sum(amount), 0) as amount
      from expenses
      where expense_date between ${from}::date and ${to}::date and business = 'vehicles' ${ebf}
      group by category order by amount desc`,

    sql<{ shop_name: string; address: string; phone: string; logo: Buffer | null; logo_type: string | null }[]>`
      select s.shop_name, coalesce(b.address, s.address, '') as address,
             coalesce(b.phone, s.phone, '') as phone,
             coalesce(b.logo, s.logo) as logo,
             coalesce(b.logo_type, s.logo_type) as logo_type
      from settings s
      left join branches b on b.id = ${branchId ?? null}
      where s.id = 1`,
  ]);

  const inc = incomeRow[0] ?? { bike_profit: 0, finance_dc: 0 };
  const income: IncomeData = {
    bikeSalesProfit: Number(inc.bike_profit),
    financeDC: Number(inc.finance_dc),
    insurance: 0,
    rtoCharge: 0,
    misc: 0,
  };

  const shop = shopRow[0] ?? { shop_name: "Shop", address: "", phone: "", logo: null, logo_type: null };
  const logo = shop.logo && (shop.logo_type === "image/png" || shop.logo_type === "image/jpeg")
    ? { data: Buffer.from(shop.logo), format: shop.logo_type === "image/png" ? "png" as const : "jpg" as const }
    : null;

  return renderToBuffer(
    <PLPdf income={income} expenses={expenseRows} from={from} to={to} shop={shop} logo={logo} />
  );
}
