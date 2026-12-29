// "Export all data" (SPEC 5.10): every table as a CSV file, in one zip.
// The owners must always be able to take their records with them.

import { csvCell } from "./import/csv";

/**
 * Every table, in the order to load them into a new database (README,
 * "Moving to new accounts"): parents before the rows that point at them.
 * Each with its primary key, which keeps paging stable. lib/export.test.ts
 * checks this list against every table the migrations create, so a new table
 * must be added here.
 * parts, customers and invoices also point at other rows of their own table
 * (made_from, parent_customer_id, replaces_id): load those with that column blank,
 * then fill it in.
 */
export const EXPORT_TABLES: { table: string; order: string[] }[] = [
  { table: "profiles", order: ["id"] },
  { table: "app_settings", order: ["id"] },
  { table: "parts", order: ["id"] },
  { table: "cut_specs", order: ["id"] },
  { table: "size_classes", order: ["id"] },
  { table: "weeks", order: ["id"] },
  { table: "cut_sheets", order: ["week_id"] },
  { table: "cut_sheet_banners", order: ["id"] },
  { table: "saving_goals", order: ["id"] },
  { table: "cut_sets", order: ["id"] },
  { table: "cut_set_lines", order: ["id"] },
  { table: "half_whole_orders", order: ["id"] },
  { table: "role_permissions", order: ["role", "area"] },
  { table: "user_permissions", order: ["user_id", "area"] },
  { table: "pallet_groups", order: ["id"] },
  { table: "lots", order: ["id"] },
  { table: "day_lots", order: ["id"] },
  { table: "pallets", order: ["id"] },
  { table: "box_types", order: ["id"] },
  { table: "box_labels", order: ["week_id", "number"] },
  { table: "label_prints", order: ["id"] },
  { table: "le_trim_plans", order: ["week_id"] },
  { table: "consolidation_points", order: ["id"] },
  { table: "invoice_settings", order: ["id"] },
  { table: "week_extra_lambs", order: ["id"] },
  { table: "producers", order: ["id"] },
  { table: "lamb_cost_settings", order: ["id"] },
  { table: "producer_rates", order: ["id"] },
  { table: "kill_sheets", order: ["id"] },
  { table: "kill_lambs", order: ["id"] },
  { table: "kill_adjustments", order: ["id"] },
  { table: "kill_sheet_photos", order: ["id"] },
  { table: "expense_categories", order: ["id"] },
  { table: "pnl_expenses", order: ["id"] },
  { table: "pnl_income", order: ["id"] },
  { table: "pnl_adjustments", order: ["id"] },
  { table: "pnl_expense_files", order: ["id"] },
  { table: "pnl_closed_weeks", order: ["week_id"] },
  { table: "pnl_week_reviews", order: ["week_id", "user_id"] },
  { table: "pnl_week_events", order: ["id"] },
  { table: "expense_category_rates", order: ["id"] },
  { table: "truck_drivers", order: ["id"] },
  { table: "truck_driver_rates", order: ["id"] },
  { table: "truck_runs", order: ["id"] },
  { table: "fuel_charges", order: ["id"] },
  { table: "fuel_settings", order: ["id"] },
  { table: "pnl_owners", order: ["id"] },
  { table: "freezer_value_rates", order: ["id"] },
  { table: "freezer_counts", order: ["id"] },
  { table: "freezer_count_devices", order: ["count_id", "device_id"] },
  { table: "label_categories", order: ["id"] },
  { table: "products", order: ["id"] },
  { table: "product_part_uses", order: ["product_id", "part_id"] },
  { table: "half_whole_choices", order: ["order_id", "part_id", "slot"] },
  { table: "product_cut_specs", order: ["product_id", "cut_spec_id"] },
  { table: "gtin_products", order: ["gtin"] },
  { table: "product_box_limits", order: ["product_id", "box_type_id"] },
  { table: "freezer_count_items", order: ["id"] },
  { table: "freezer_boxes", order: ["id"] },
  { table: "freezer_box_values", order: ["box_id"] },
  { table: "parties", order: ["id"] },
  { table: "party_roles", order: ["party_id", "role"] },
  { table: "party_contacts", order: ["id"] },
  { table: "routes", order: ["id"] },
  { table: "customers", order: ["id"] },
  { table: "customer_contacts", order: ["id"] },
  { table: "contact_log", order: ["id"] },
  { table: "incoming_call_marks", order: ["id"] },
  { table: "incoming_call_hidden", order: ["id"] },
  { table: "incoming_call_skip_numbers", order: ["id"] },
  { table: "orders", order: ["id"] },
  { table: "order_lines", order: ["order_id", "product_id"] },
  { table: "packing_lines", order: ["order_id", "product_id"] },
  { table: "packing_orders", order: ["order_id"] },
  { table: "cut_set_customers", order: ["set_id", "customer_id"] },
  { table: "packing_weights", order: ["id"] },
  { table: "packing_conflicts", order: ["id"] },
  { table: "order_requests", order: ["id"] },
  { table: "shipments", order: ["id"] },
  { table: "pallet_shipments", order: ["pallet_id", "shipment_id"] },
  { table: "pallet_plan_lines", order: ["id"] },
  { table: "pallet_customers", order: ["pallet_id", "customer_id"] },
  { table: "customer_billing", order: ["customer_id"] },
  { table: "prices", order: ["id"] },
  { table: "invoices", order: ["id"] },
  { table: "invoice_lines", order: ["id"] },
  { table: "invoice_boxes", order: ["id"] },
  { table: "payments", order: ["id"] },
  { table: "customer_price_checks", order: ["customer_id"] },
  { table: "carcass_charges", order: ["id"] },
  { table: "truck_run_stops", order: ["id"] },
  { table: "freight_charges", order: ["id"] },
  { table: "freezer_grinds", order: ["id"] },
  { table: "freezer_takes", order: ["id"] },
  { table: "freezer_pulls", order: ["id"] },
  { table: "box_returns", order: ["id"] },
  { table: "freezer_log", order: ["id"] },
  { table: "route_legs", order: ["id"] },
  { table: "week_routes", order: ["id"] },
  { table: "deleted_records", order: ["id"] },
  { table: "party_documents", order: ["id"] },
  { table: "document_packages", order: ["id"] },
  { table: "customer_invoice_requirements", order: ["customer_id"] },
  { table: "customer_item_codes", order: ["id"] },
  { table: "print_warning_overrides", order: ["id"] },
  { table: "pl_trends_settings", order: ["id"] },
  { table: "pnl_week_summaries", order: ["week_id"] },
  { table: "pl_notes", order: ["id"] },
  { table: "pl_trends_prefs", order: ["user_id"] },
  { table: "pnl_checked_items", order: ["id"] },
  { table: "voice_pin_attempts", order: ["id"] },
  { table: "voice_unlocks", order: ["id"] },
  { table: "voice_calls", order: ["id"] },
  { table: "product_aliases", order: ["id"] },
  { table: "voice_drafts", order: ["id"] },
  { table: "voice_flags", order: ["id"] },
  { table: "audit_log", order: ["id"] },
];

/** Rows to CSV. Columns come from the first row's keys plus any later ones. */
export function toCsv(rows: Record<string, unknown>[]): string {
  const cols: string[] = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
  const cell = (v: unknown) =>
    v == null ? "" : typeof v === "object" ? csvCell(JSON.stringify(v)) : csvCell(v as string | number | boolean);
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n") + "\r\n";
}

export function exportReadme(date: string, counts: { table: string; rows: number }[]): string {
  return [
    "Umpqua Valley Lamb Orders: all data",
    `Exported ${date}.`,
    "",
    "One CSV file per table. Load them into a new database in the order below so links line up",
    "(see the README in the code, \"Moving to new accounts\"). parts, customers and invoices also",
    "point at rows of their own table (made_from, parent_customer_id, replaces_id): load those with",
    "that column blank, then fill it in. Photos and saved files are not included; they stay in",
    "Storage. Login emails and passwords are not included; people are added again from the Users screen.",
    "",
    ...counts.map((c, i) => `${String(i + 1).padStart(2)}. ${c.table}.csv  (${c.rows} row${c.rows === 1 ? "" : "s"})`),
    "",
  ].join("\r\n");
}

/** Rows to an Excel sheet. Objects become JSON text; true/false become TRUE/FALSE. */
export function toSheet(name: string, rows: Record<string, unknown>[]): { name: string; header: string[]; rows: (string | number | null)[][] } {
  const cols: string[] = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
  const cell = (v: unknown): string | number | null =>
    v == null
      ? null
      : typeof v === "number"
        ? v
        : typeof v === "boolean"
          ? v
            ? "TRUE"
            : "FALSE"
          : typeof v === "object"
            ? JSON.stringify(v)
            : String(v);
  return { name, header: cols, rows: rows.map((r) => cols.map((c) => cell(r[c]))) };
}
