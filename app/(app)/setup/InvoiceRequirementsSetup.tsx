"use client";

// Setup > Invoicing > Invoice requirements (12/9/26): what a customer needs
// on its invoices, set on the customer (a chain, for all its stores, or a
// customer on its own). A store's name and number are set on each store.
// The item code table: the customer's own item number and name for each of
// our products (list, add, change, turn off). Admins change these; everyone
// who sees Invoicing can look. Every change is in the audit log; the latest
// show at the bottom.

import { useCallback, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useMe } from "@/components/CurrentUser";
import { LOT_MODE_LABEL, type LotMode } from "@/lib/calc/invoiceLots";
import { getDb, useStaffData } from "@/components/data/StaffData";
import { useLive } from "@/components/data/useLive";
import { useToast } from "@/components/Toast";
import { displayName, sortByDisplayName } from "@/lib/calc/customers";
import {
  cleanItemCode,
  DEFAULT_SUPPLIER,
  resolveRequirements,
  ROUNDING_LABEL,
  type ItemCodeRow,
  type RequirementsRow,
} from "@/lib/calc/invoiceRequirements";
import { addItemCode, loadItemCodes, loadRequirementRows, saveRequirements, updateItemCode } from "@/lib/db/invoiceRequirements";


async function load(db: SupabaseClient, isAdmin: boolean) {
  const [rows, codes, audit] = await Promise.all([
    loadRequirementRows(db),
    loadItemCodes(db),
    isAdmin
      ? db
          .from("audit_log")
          .select("id, table_name, action, at, user_id, old_data, new_data")
          .in("table_name", ["customer_invoice_requirements", "customer_item_codes"])
          .order("id", { ascending: false })
          .limit(25)
      : Promise.resolve({ data: null, error: null }),
  ]);
  type AuditRow = { id: number; table_name: string; action: string; at: string; user_id: string | null; old_data: Record<string, unknown> | null; new_data: Record<string, unknown> | null };
  let changes: (AuditRow & { who: string })[] | null = null;
  if (audit.data) {
    const list = audit.data as AuditRow[];
    const ids = [...new Set(list.map((r) => r.user_id).filter(Boolean))] as string[];
    const people = ids.length ? await db.from("profiles").select("id, display_name").in("id", ids) : { data: [] };
    const names = new Map(((people.data ?? []) as { id: string; display_name: string }[]).map((p) => [p.id, p.display_name]));
    changes = list.map((r) => ({ ...r, who: r.user_id ? (names.get(r.user_id) ?? "Someone") : "Setup" }));
  }
  return { rows, codes, changes };
}

const SKIP = new Set(["updated_at", "created_at", "created_by", "updated_by", "id", "customer_id"]);
const shown = (v: unknown) => (v == null || v === "" ? "blank" : v === true ? "on" : v === false ? "off" : String(v));

export default function InvoiceRequirementsSetup() {
  const db = getDb();
  const toast = useToast();
  const isAdmin = useMe().role === "admin";
  const { customers, catalog } = useStaffData();
  const loader = useCallback((d: SupabaseClient) => load(d, isAdmin), [isAdmin]);
  const { data, refresh, error } = useLive("invoice-requirements", loader, ["customer_invoice_requirements", "customer_item_codes"]);
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState({ productId: "", no: "", name: "" });
  const [showOff, setShowOff] = useState(false);

  if (error) return <p className="small">Couldn&apos;t load invoice requirements: {error}</p>;
  if (!data || !customers || !catalog) return <p className="small muted">Loading...</p>;

  const after = (err: string | null) => {
    toast(err ? `Couldn't save: ${err}` : "Saved");
    refresh();
  };
  // Who has settings: chains and customers on their own (not a chain's stores).
  const tops = sortByDisplayName(
    customers.list.filter((c) => !c.parent_customer_id && (c.active || data.rows.has(c.id))),
    customers.byId,
  );
  const chosenId = picked ?? tops.find((c) => data.rows.has(c.id))?.id ?? tops[0]?.id ?? null;
  const chosen = chosenId ? customers.byId.get(chosenId) : undefined;
  if (!chosen) return null;
  const own: RequirementsRow | undefined = data.rows.get(chosen.id);
  const eff = resolveRequirements(data.rows, data.codes, chosen.id, null);
  const stores = sortByDisplayName(
    customers.list.filter((c) => c.parent_customer_id === chosen.id && (c.active || data.rows.has(c.id))),
    customers.byId,
  );
  const productName = (id: string) => catalog.products.find((p) => p.id === id)?.name ?? id;
  const products = [...catalog.products].filter((p) => p.active).sort((a, b) => a.name.localeCompare(b.name));
  const codes = data.codes.filter((k) => k.customer_id === chosen.id && (showOff || k.active)).sort((a, b) => a.item_no.localeCompare(b.item_no, undefined, { numeric: true }));
  // Two of our products may share one of their numbers (PCC's shanks, 12/15/26).
  const sharedNo = new Map<string, number>();
  for (const k of data.codes) if (k.customer_id === chosen.id && k.active) sharedNo.set(k.item_no, (sharedNo.get(k.item_no) ?? 0) + 1);
  const coded = new Set(data.codes.filter((k) => k.customer_id === chosen.id && k.active).map((k) => k.product_id));
  const name = displayName(chosen, customers.byId);

  const save = (customerId: string, patch: Partial<Omit<RequirementsRow, "customer_id">>) => void saveRequirements(db, customerId, patch).then(after);

  const toggle = (key: "use_item_codes" | "print_store" | "origin_on" | "origin_highlight" | "show_cases" | "received_by", label: string, hint?: string) => (
    <label className="flex min-h-[44px] items-start gap-2">
      <input
        type="checkbox"
        className="mt-1 h-6 w-6 accent-forest"
        checked={eff[key]}
        disabled={!isAdmin}
        onChange={(e) => save(chosen.id, { [key]: e.target.checked })}
      />
      <span>
        {label}
        {hint && <span className="small muted block">{hint}</span>}
      </span>
    </label>
  );
  const text = (key: "vendor_number" | "origin_text" | "supplier" | "bill_to_name", label: string, placeholder = "", width = "w-56!") => {
    const v = own?.[key] ?? "";
    return (
      <label className="grid gap-1">
        <span className="lbl m-0">{label}</span>
        <input
          key={`${chosen.id}:${key}:${v}`}
          className={`field ${width}`}
          defaultValue={v}
          placeholder={placeholder}
          disabled={!isAdmin}
          onBlur={(e) => {
            const nv = e.target.value.trim();
            if (nv !== v) save(chosen.id, { [key]: nv || null });
          }}
        />
      </label>
    );
  };

  const addCode = () => {
    const c = cleanItemCode(adding.no, adding.name);
    if (!adding.productId) return after("Pick our product.");
    if (!c) return after("Type the item number and the item name.");
    void addItemCode(db, { customerId: chosen.id, productId: adding.productId, no: c.no, name: c.name }).then((err) => {
      if (!err) setAdding({ productId: "", no: "", name: "" });
      after(err);
    });
  };

  return (
    <section className="panel mt-3">
      <h3>Invoice requirements</h3>
      <p className="small muted mt-1">
        What a customer needs on its invoices. Set it on the customer: a chain&apos;s settings cover all its stores. Everyone
        else&apos;s invoices print with these off.{!isAdmin && " Only an admin can change these."}
      </p>
      <label className="mt-2 grid max-w-sm gap-1">
        <span className="lbl m-0">Customer</span>
        <select className="field" value={chosen.id} onChange={(e) => setPicked(e.target.value)}>
          {tops.map((c) => (
            <option key={c.id} value={c.id}>
              {displayName(c, customers.byId)}
              {data.rows.has(c.id) ? " (has settings)" : ""}
            </option>
          ))}
        </select>
      </label>

      <div className="mt-3 grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {toggle("use_item_codes", "Use customer item codes", "Each line prints their item number and name, never ours.")}
        {toggle("print_store", "Print store name and number", "Set on each store below.")}
        {toggle("origin_on", "Country of origin line")}
        {toggle("origin_highlight", "Highlight the origin line")}
        {toggle("show_cases", "Show cases per line, Total Cases, Total LBS")}
        {toggle("received_by", "Received by line")}
      </div>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        {text("origin_text", "Origin line wording", "C.O. USA", "w-40!")}
        {text("vendor_number", "Our vendor number with them", "None", "w-40!")}
        {text("supplier", "Supplier shown", DEFAULT_SUPPLIER, "w-32!")}
        {text("bill_to_name", "Name after TO:", name)}
        <label className="grid gap-1">
          <span className="lbl m-0">Rounding</span>
          <select className="field w-56!" value={eff.rounding} disabled>
            <option value="line">{ROUNDING_LABEL.line}</option>
          </select>
        </label>
        <label className="grid gap-1">
          <span className="lbl m-0">Lot numbers on invoice</span>
          <select
            className="field w-72!"
            value={own?.lot_mode === "header" ? "" : (own?.lot_mode ?? "")}
            disabled={!isAdmin}
            onChange={(e) => save(chosen.id, { lot_mode: (e.target.value || null) as LotMode | null })}
          >
            {/* Blank is the default for everyone: header, lines only when different (12/15/26). */}
            <option value="">{LOT_MODE_LABEL.header}</option>
            <option value="every_line">{LOT_MODE_LABEL.every_line}</option>
            <option value="none">{LOT_MODE_LABEL.none}</option>
          </select>
        </label>
      </div>

      {stores.length > 0 && (
        <>
          <h4 className="mt-4">Each store</h4>
          <p className="small muted">The store name and number as {name} prints them, for example GREENLAKE and 009.</p>
          <table className="simple mt-1">
            <thead>
              <tr>
                <th>Store</th>
                <th>Store name on the invoice</th>
                <th>Store number</th>
              </tr>
            </thead>
            <tbody>
              {stores.map((s) => {
                const r = data.rows.get(s.id);
                const cell = (key: "store_name" | "store_number", width: string) => {
                  const v = r?.[key] ?? "";
                  return (
                    <input
                      key={`${s.id}:${key}:${v}`}
                      className={`field ${width}`}
                      defaultValue={v}
                      aria-label={`${key === "store_name" ? "Store name" : "Store number"} for ${s.name}`}
                      disabled={!isAdmin}
                      onBlur={(e) => {
                        const nv = e.target.value.trim();
                        if (nv !== v) save(s.id, { [key]: nv || null });
                      }}
                    />
                  );
                };
                return (
                  <tr key={s.id}>
                    <td>{s.name}</td>
                    <td>{cell("store_name", "w-48! uppercase")}</td>
                    <td>{cell("store_number", "w-24!")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}

      <h4 className="mt-4">Item codes</h4>
      <p className="small muted">
        {name}&apos;s own item number and name for each of our products, printed exactly as typed.
        {eff.use_item_codes ? "" : " These print only when Use customer item codes is on."}
      </p>
      {codes.length > 0 ? (
        <table className="simple mt-1">
          <thead>
            <tr>
              <th>Item #</th>
              <th>Their item name</th>
              <th>Our product</th>
              <th>Note (not printed)</th>
              <th>In use</th>
            </tr>
          </thead>
          <tbody>
            {codes.map((k: ItemCodeRow) => (
              <tr key={k.id} className={k.active ? "" : "bg-field"}>
                <td>
                  <input
                    key={`${k.id}:no:${k.item_no}`}
                    className="field w-24!"
                    defaultValue={k.item_no}
                    aria-label={`Item number for ${productName(k.product_id)}`}
                    disabled={!isAdmin}
                    onBlur={(e) => {
                      const c = cleanItemCode(e.target.value, k.item_name);
                      if (!c) {
                        e.target.value = k.item_no;
                        return after("Type an item number.");
                      }
                      if (c.no !== k.item_no) void updateItemCode(db, k.id, { item_no: c.no }).then(after);
                    }}
                  />
                </td>
                <td>
                  <input
                    key={`${k.id}:name:${k.item_name}`}
                    className="field min-w-[16rem]"
                    defaultValue={k.item_name}
                    aria-label={`Item name for ${productName(k.product_id)}`}
                    disabled={!isAdmin}
                    onBlur={(e) => {
                      const c = cleanItemCode(k.item_no, e.target.value);
                      if (!c) {
                        e.target.value = k.item_name;
                        return after("Type the item name.");
                      }
                      if (c.name !== k.item_name) void updateItemCode(db, k.id, { item_name: c.name }).then(after);
                    }}
                  />
                </td>
                <td>
                  {productName(k.product_id)}
                  {k.active && (sharedNo.get(k.item_no) ?? 0) > 1 && <span className="small muted block">Shares this number</span>}
                </td>
                <td>
                  <input
                    key={`${k.id}:note:${k.note ?? ""}`}
                    className="field min-w-[14rem]"
                    defaultValue={k.note ?? ""}
                    title={k.note || undefined}
                    maxLength={300}
                    aria-label={`Note for ${productName(k.product_id)}`}
                    disabled={!isAdmin}
                    onBlur={(e) => {
                      const nv = e.target.value.trim().replace(/\s+/g, " ");
                      if (nv !== (k.note ?? "")) void updateItemCode(db, k.id, { note: nv }).then(after);
                    }}
                  />
                </td>
                <td>
                  <input
                    type="checkbox"
                    className="h-6 w-6 accent-forest"
                    checked={k.active}
                    aria-label={`${productName(k.product_id)} code in use`}
                    disabled={!isAdmin}
                    onChange={(e) => void updateItemCode(db, k.id, { active: e.target.checked }).then(after)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="small muted">No item codes yet.</p>
      )}
      <label className="small mt-1 flex items-center gap-2">
        <input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Show codes that are turned off
      </label>
      {isAdmin && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="grid gap-1">
            <span className="lbl m-0">Our product</span>
            <select className="field w-56!" value={adding.productId} onChange={(e) => setAdding({ ...adding, productId: e.target.value })}>
              <option value="">Pick one</option>
              {products.map((p) => (
                <option key={p.id} value={p.id} disabled={coded.has(p.id)}>
                  {p.name}
                  {coded.has(p.id) ? " (has a code)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            <span className="lbl m-0">Item #</span>
            <input className="field w-24!" value={adding.no} onChange={(e) => setAdding({ ...adding, no: e.target.value })} />
          </label>
          <label className="grid gap-1">
            <span className="lbl m-0">Their item name</span>
            <input className="field min-w-[16rem]" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
          </label>
          <button type="button" className="btn" onClick={addCode}>
            Add code
          </button>
        </div>
      )}

      {data.changes && data.changes.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer">Recent changes</summary>
          <ul className="small m-0 mt-1 pl-5">
            {data.changes.map((r) => {
              const cust = String(r.new_data?.customer_id ?? r.old_data?.customer_id ?? "");
              const who = customers.byId.get(cust);
              const label = who ? displayName(who, customers.byId) : "";
              const what =
                r.old_data && r.new_data
                  ? Object.keys(r.new_data)
                      .filter((k) => !SKIP.has(k) && JSON.stringify(r.old_data?.[k]) !== JSON.stringify(r.new_data?.[k]))
                      .map((k) => `${k.replace(/_/g, " ")}: ${shown(r.old_data?.[k])} → ${shown(r.new_data?.[k])}`)
                      .join("; ")
                  : r.table_name === "customer_item_codes"
                    ? `added code ${shown(r.new_data?.item_no)} ${shown(r.new_data?.item_name)}`
                    : "added settings";
              return (
                <li key={r.id}>
                  {new Date(r.at).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })} ·{" "}
                  {r.who} · {label}
                  {r.table_name === "customer_item_codes" && r.old_data ? ` (${productName(String(r.new_data?.product_id ?? ""))})` : ""}: {what}
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </section>
  );
}

