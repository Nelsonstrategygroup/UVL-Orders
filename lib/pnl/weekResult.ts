// One week's P&L, worked out in one place, so the Weekly P&L page, its line
// detail, the printed P&L detail and P&L Trends always agree: income from
// invoices and packing, producer cost, charges, expenses, results, every
// line's "how this was calculated", and the checks on what's missing.
// A closed week is the P&L saved when it was closed.
//
// No React here: the Weekly P&L's hook (app/(app)/pnl/usePnlWeek.ts) and the
// server (P&L Trends) both call these functions with their own database client.

import type { SupabaseClient } from "@supabase/supabase-js";
import { displayName } from "@/lib/calc/customers";
import { sheetPay, weekPay, type WeekPay } from "@/lib/calc/lambCost";
import { groupLead } from "@/lib/calc/packTogether";
import { invoiceIncome, weekPnl, type ExpenseCategory } from "@/lib/calc/pnl";
import { pnlChecks, pnlDetails } from "@/lib/calc/pnlDetail";
import { fromSnapshot, toSnapshot } from "@/lib/calc/pnlSnapshot";
import { freezerBack, freezerIn, freezerOut } from "@/lib/calc/freezer";
import { donatedBoxes, type FreezerRate } from "@/lib/calc/donations";
import { runPay } from "@/lib/calc/truck";
import { loadWeekBoxes } from "@/lib/db/invoices";
import { loadCharges, loadBillingPrices, loadFreight } from "@/lib/db/invoicing";
import { loadLambCostSetup } from "@/lib/db/lambCost";
import { loadCatalog, loadCustomers, loadWeek as loadWeekOrders } from "@/lib/db/load";
import { loadPnlSetup, loadWeekAdjustments, loadWeekEntries, loadWeekExpenseFiles, loadWeekFreezer, loadWeekInvoiceData, loadWeekStatus } from "@/lib/db/pnl";
import { loadDrivers, loadWeekRuns } from "@/lib/db/trucks";
import { loadWeekSheets } from "@/lib/db/weighSheets";
import type { Catalog, CustomersData, WeekData } from "@/lib/db/types";
import { weekCalc } from "@/lib/weekCalc";

/** Tables a week's P&L is worked out from. Invoices, packing and prices too: projected income follows packing as it happens. */
export const PNL_WEEK_TABLES = [
  "pnl_expenses",
  "pnl_income",
  "kill_sheets",
  "kill_lambs",
  "kill_adjustments",
  "producers",
  "invoices",
  "packing_weights",
  "packing_lines",
  "order_lines",
  "prices",
  "carcass_charges",
  "freight_charges",
  "pnl_adjustments",
  "pnl_expense_files",
  "truck_runs",
  "truck_run_stops",
  "truck_drivers",
  "truck_driver_rates",
  "weeks",
  "pallets",
  "freezer_boxes",
  "freezer_takes",
];
export const PNL_SETUP_TABLES = ["expense_categories", "expense_category_rates"];
export const PNL_STATUS_TABLES = ["pnl_closed_weeks", "pnl_week_reviews", "pnl_week_events"];
export const LAMB_COST_TABLES = ["producers", "lamb_cost_settings", "producer_rates"];

/** Everything entered or recorded for the week that its P&L reads. */
export async function loadPnlWeekInputs(db: SupabaseClient, week: string) {
  const [entries, sheets, inv, invoiceData, prices, charges, freight, boxes, people, adjustments, expenseFiles, weekRuns, drivers, pallets, freezer, freezerRates] = await Promise.all([
    loadWeekEntries(db, week),
    loadWeekSheets(db, week),
    db.from("weeks").select("invoice_number, no_processing").eq("id", week).maybeSingle(),
    loadWeekInvoiceData(db, week),
    loadBillingPrices(db),
    loadCharges(db),
    loadFreight(db),
    loadWeekBoxes(db, week),
    db.from("profiles").select("id, display_name"),
    loadWeekAdjustments(db, week),
    loadWeekExpenseFiles(db, week),
    loadWeekRuns(db, week),
    loadDrivers(db),
    db.from("pallets").select("id, tag, number").eq("week_id", week),
    loadWeekFreezer(db, week),
    // The freezer percent, for a donation's cost basis (12/15/26).
    db.from("freezer_value_rates").select("effective_from, percent"),
  ]);
  return {
    ...entries,
    sheets,
    inv: (inv.data as { invoice_number?: number | null } | null)?.invoice_number ?? null,
    noProcessing: !!(inv.data as { no_processing?: boolean } | null)?.no_processing,
    invoiceData,
    prices,
    charges,
    freight,
    boxes,
    freezer,
    freezerRates: ((freezerRates.data ?? []) as FreezerRate[]),
    adjustments,
    expenseFiles,
    runs: weekRuns.runs.map((r) => runPay(r, weekRuns.stops, drivers.drivers, drivers.rates)),
    pallets: ((pallets.data ?? []) as { id: string; tag: string | null; number: number | null }[]).map((p) => ({ id: p.id, tag: p.tag || (p.number ? `Pallet ${p.number}` : "Pallet") })),
    people: new Map(((people.data ?? []) as { id: string; display_name: string }[]).map((x) => [x.id, x.display_name])),
  };
}

export type PnlWeekInputs = Awaited<ReturnType<typeof loadPnlWeekInputs>>;
export type PnlSetupData = Awaited<ReturnType<typeof loadPnlSetup>>;
export type LambCostSetupData = Awaited<ReturnType<typeof loadLambCostSetup>>;
export type PnlWeekStatusData = Awaited<ReturnType<typeof loadWeekStatus>>;

/** A closed week's P&L, as saved. */
export type PnlSnapshot = {
  version: 1;
  inv: PnlWeekInputs["inv"];
  income: PnlWeekInputs["income"];
  expenses: PnlWeekInputs["expenses"];
  expenseFiles: PnlWeekInputs["expenseFiles"];
  categories: ExpenseCategory[];
  pays: ReturnType<typeof sheetPay>[];
  pay: ReturnType<typeof weekPay>;
  ii: ReturnType<typeof invoiceIncome>;
  p: ReturnType<typeof weekPnl>;
  details: ReturnType<typeof pnlDetails>;
  checks: ReturnType<typeof pnlChecks>;
  producerNames: Record<string, string>;
};

export type PnlWeekResultInput = {
  week: string;
  data: PnlWeekInputs;
  setup: PnlSetupData;
  lc: LambCostSetupData;
  customers: CustomersData;
  catalog: Catalog;
  status: PnlWeekStatusData;
  /** The week's orders (for the lamb count This week shows, in the checks); null while loading. */
  weekData: WeekData | null;
};

/** The week's P&L from what was loaded: the saved one for a closed week, otherwise worked out now. */
export function pnlWeekResult({ week, data, setup, lc, customers, catalog, status, weekData }: PnlWeekResultInput) {
  // Closed: everything as it was saved when the week was closed.
  if (status.closed) {
    const s = fromSnapshot<PnlSnapshot>(status.closed.snapshot);
    return {
      closed: true,
      data: { ...data, inv: s.inv, income: s.income, expenses: s.expenses, expenseFiles: s.expenseFiles },
      setup: { ...setup, categories: s.categories },
      pays: s.pays,
      pay: s.pay,
      ii: s.ii,
      p: s.p,
      details: s.details,
      checks: s.checks,
      producerName: (id: string) => s.producerNames[id] ?? "Unknown producer",
      // What if: a closed week is as saved, so only the pay difference moves its profit.
      profitWith: (other: WeekPay) => (s.p.profit == null ? null : s.p.profit - (other.cents - s.pay.cents)),
      snapshot: null,
    } as const;
  }

  const pays = data.sheets.sheets.map((s) => sheetPay(s, data.sheets.lambs, data.sheets.adjustments));
  const pay = weekPay(pays);
  const productName = (id: string) => catalog.productById.get(id)?.name ?? id;
  const nameOf = (id: string) => {
    const c = customers.byId.get(id);
    return c ? displayName(c, customers.byId) : "Unknown customer";
  };
  const ii = invoiceIncome({
    week,
    locations: data.invoiceData.locationIds
      .map((id) => {
        const c = customers.byId.get(id);
        return { id, name: c ? displayName(c, customers.byId) : "Unknown customer", chainId: c?.parent_customer_id ?? null };
      })
      .sort((a, b) => a.name.localeCompare(b.name)),
    invoices: data.invoiceData.invoices,
    packed: data.invoiceData.packed,
    prices: data.prices,
    charges: data.charges,
    productName,
    freight: data.freight,
    boxes: data.boxes,
    nameOf,
    donations: data.invoiceData.donations,
  });
  const pnlFor = (forPay: WeekPay) =>
    weekPnl({
      week,
      pay: forPay,
      income: data.income,
      expenses: data.expenses,
      categories: setup.categories,
      rates: setup.rates,
      invoices: ii,
      adjustments: data.adjustments,
      noProcessing: data.noProcessing,
      runs: data.runs,
      freight: {
        boxes: data.boxes.map((b) => ({ customer_id: b.customer_id, weight: b.weight, pallet_id: b.pallet_id ?? null })),
        pallets: data.pallets,
        chainOf: Object.fromEntries(customers.list.map((c) => [c.id, c.parent_customer_id ?? null])),
      },
      lbShipped: data.boxes.reduce((s, b) => s + Number(b.weight), 0).toFixed(2),
      freezer: { in: freezerIn(week, data.freezer.boxes), out: freezerOut(week, data.freezer.takes, data.freezer.boxes), back: freezerBack(week, data.freezer.takes, data.freezer.boxes) },
    });
  const p = pnlFor(pay);
  const producerName = (id: string) => lc.producers.find((x) => x.id === id)?.name ?? "Unknown producer";
  const details = pnlDetails({
    week,
    p,
    ii,
    pays,
    pay,
    settings: lc.settings,
    rates: lc.rates,
    income: data.income,
    expenses: data.expenses,
    categories: setup.categories,
    prices: data.prices,
    charges: data.charges,
    boxes: data.boxes,
    producerName,
    customerName: (id) => {
      const c = customers.byId.get(id);
      return c ? displayName(c, customers.byId) : "a customer no longer listed";
    },
    lead: (id) => groupLead(id, catalog.products),
    userName: (id) => (id ? (data.people.get(id) ?? "someone no longer listed") : "unknown"),
    expenseFiles: data.expenseFiles,
    productName,
    donations: donationDetail(week, data, ii, (id) => groupLead(id, catalog.products)),
  });
  const lambCount = weekData ? weekCalc(weekData, catalog).c.final : null;
  const checks = pnlChecks({ p, ii, lambCount, week, productName });
  // What closing the week saves (and the closed week shows).
  const snapshot = () =>
    toSnapshot({
      version: 1,
      inv: data.inv,
      income: data.income,
      expenses: data.expenses,
      expenseFiles: data.expenseFiles,
      categories: setup.categories,
      pays,
      pay,
      ii,
      p,
      details,
      checks,
      producerNames: Object.fromEntries(pay.producers.map((r) => [r.producerId, producerName(r.producerId)])),
    } satisfies PnlSnapshot);
  const profitWith = (other: WeekPay) => pnlFor(other).profit;
  return { closed: false, data, setup, pays, pay, ii, p, details, checks, producerName, profitWith, snapshot } as const;
}

export type PnlWeekResult = ReturnType<typeof pnlWeekResult>;

/**
 * Each donation's boxes, value and cost basis (12/14-15/26): the boxes packed
 * on its order, the price on its receipt, and for a box from the freezer the
 * value its take-out came out at.
 */
function donationDetail(week: string, data: PnlWeekInputs, ii: ReturnType<typeof invoiceIncome>, lead: (id: string) => string) {
  const out = new Map<string, bigint | null>();
  const fo = freezerOut(week, data.freezer.takes, data.freezer.boxes);
  for (const t of data.freezer.takes) {
    if (!t.packing_weight_id) continue;
    const row = fo.rows.find((r) => r.id === t.id);
    out.set(t.packing_weight_id, row?.cents == null ? null : -row.cents);
  }
  return ii.rows
    .filter((r) => r.donation && r.status !== "not_packed")
    .map((r) => {
      const d = donatedBoxes({
        boxes: data.boxes.filter((b) => b.customer_id === r.customerId),
        lines: r.lines.map((l) => ({ product_id: l.product_id, price: l.price, price_unit: l.price_unit })),
        lead,
        date: r.date,
        prices: data.prices,
        rates: data.freezerRates,
        freezerOut: out,
      });
      return { customerId: r.customerId, note: data.invoiceData.donationNotes?.get(r.customerId) ?? "", ...d };
    });
}

/** What every week shares: load once for many weeks. */
export type PnlShared = { setup: PnlSetupData; lc: LambCostSetupData; customers: CustomersData; catalog: Catalog };

export async function loadPnlShared(db: SupabaseClient): Promise<PnlShared> {
  const [setup, lc, customers, catalog] = await Promise.all([loadPnlSetup(db), loadLambCostSetup(db), loadCustomers(db), loadCatalog(db)]);
  return { setup, lc, customers, catalog };
}

/** Load and work out one week's P&L (the server's path; the page's hook loads the same pieces live). */
export async function loadPnlWeekResult(db: SupabaseClient, week: string, shared?: PnlShared) {
  const [s, data, status, weekData] = await Promise.all([
    shared ?? loadPnlShared(db),
    loadPnlWeekInputs(db, week),
    loadWeekStatus(db, week),
    loadWeekOrders(db, week),
  ]);
  return { status, result: pnlWeekResult({ week, data, status, weekData, ...s }) };
}
