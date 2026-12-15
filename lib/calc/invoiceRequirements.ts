// Customer invoice requirements (12/9/26). Some customers need things on
// their invoices: their own item numbers and names, our vendor number, the
// store name and number, a country of origin line, cases and pounds totals,
// a Received by line. Each is a setting on the customer, used by the one
// invoice layout (InvoiceSheet.tsx, lib/pdf/invoice.ts). Nothing here is
// written for one customer.
//
// A location's blank setting uses its chain's; a chain's blank uses the
// default: all off, each line rounded to the cent, supplier UVL. The same
// rules as invoice_requirements_for() in the database, which keeps a copy on
// each invoice when it's finalized (invoices.requirements).

/** A customer's own item number and name for one of our products. */
export type ItemCode = { no: string; name: string };

/** One location's settings, worked out. */
export type InvoiceRequirements = {
  use_item_codes: boolean;
  vendor_number: string;
  print_store: boolean;
  store_name: string;
  store_number: string;
  origin_on: boolean;
  origin_text: string;
  origin_highlight: boolean;
  show_cases: boolean;
  /** Only one way so far: each line to the cent; the total is the sum of the lines. */
  rounding: "line";
  supplier: string;
  received_by: boolean;
  /** The name after TO:. Blank: the customer's name. */
  bill_to_name: string;
  /** Item codes by our product id (the location's own, else its chain's). */
  codes: Record<string, ItemCode>;
};

/** A customer_invoice_requirements row: blank (null) means "from the chain", or the default. */
export type RequirementsRow = {
  customer_id: string;
  use_item_codes: boolean | null;
  vendor_number: string | null;
  print_store: boolean | null;
  store_name: string | null;
  store_number: string | null;
  origin_on: boolean | null;
  origin_text: string | null;
  origin_highlight: boolean | null;
  show_cases: boolean | null;
  rounding: "line" | null;
  supplier: string | null;
  received_by: boolean | null;
  bill_to_name: string | null;
  updated_at?: string | null;
};

export type ItemCodeRow = {
  id: string;
  customer_id: string;
  product_id: string;
  item_no: string;
  item_name: string;
  /** For whoever keeps the codes: Setup only, never printed (12/15/26). */
  note?: string;
  active: boolean;
  created_at?: string;
  updated_at?: string | null;
};

export const DEFAULT_SUPPLIER = "UVL";

export const DEFAULT_REQUIREMENTS: InvoiceRequirements = {
  use_item_codes: false,
  vendor_number: "",
  print_store: false,
  store_name: "",
  store_number: "",
  origin_on: false,
  origin_text: "",
  origin_highlight: false,
  show_cases: false,
  rounding: "line",
  supplier: DEFAULT_SUPPLIER,
  received_by: false,
  bill_to_name: "",
  codes: {},
};

export const ROUNDING_LABEL: Record<InvoiceRequirements["rounding"], string> = {
  line: "Each line to the cent",
};

const filled = (v: string | null | undefined) => (v != null && v.trim() !== "" ? v.trim() : null);

/** One location's settings: its own, else its chain's, else the default. */
export function resolveRequirements(
  rows: Map<string, RequirementsRow>,
  codes: ItemCodeRow[],
  customerId: string,
  chainId: string | null,
): InvoiceRequirements {
  const l = rows.get(customerId);
  const c = chainId ? rows.get(chainId) : undefined;
  const flag = (k: "use_item_codes" | "print_store" | "origin_on" | "origin_highlight" | "show_cases" | "received_by") =>
    l?.[k] ?? c?.[k] ?? DEFAULT_REQUIREMENTS[k];
  const text = (k: "vendor_number" | "origin_text" | "supplier" | "bill_to_name") =>
    filled(l?.[k]) ?? filled(c?.[k]) ?? DEFAULT_REQUIREMENTS[k];
  const mine: Record<string, ItemCode> = {};
  // The chain's first, then the location's own on top.
  for (const who of [chainId, customerId])
    for (const k of codes) if (who && k.active && k.customer_id === who) mine[k.product_id] = { no: k.item_no, name: k.item_name };
  return {
    use_item_codes: flag("use_item_codes"),
    vendor_number: text("vendor_number"),
    print_store: flag("print_store"),
    store_name: filled(l?.store_name) ?? "",
    store_number: filled(l?.store_number) ?? "",
    origin_on: flag("origin_on"),
    origin_text: text("origin_text"),
    origin_highlight: flag("origin_highlight"),
    show_cases: flag("show_cases"),
    rounding: l?.rounding ?? c?.rounding ?? "line",
    supplier: text("supplier"),
    received_by: flag("received_by"),
    bill_to_name: text("bill_to_name"),
    codes: mine,
  };
}

/** The settings kept on a finalized invoice (invoices.requirements). None kept (finalized before 12/9/26): the default. */
export function keptRequirements(json: unknown): InvoiceRequirements {
  if (!json || typeof json !== "object") return { ...DEFAULT_REQUIREMENTS, codes: {} };
  const j = json as Partial<InvoiceRequirements>;
  return { ...DEFAULT_REQUIREMENTS, ...j, rounding: "line", codes: { ...(j.codes ?? {}) } };
}

/** Line kinds that are one of our products and so take the customer's item code. */
const PRODUCT_KINDS = new Set(["packed", "inventory", "shorted"]);

/**
 * What a line prints as. With item codes on, a product line prints the
 * customer's number and name, never our product name; a product with no
 * code prints our name for now (Lucas, 12/9/26) and is warned about before
 * printing. Charges, freight and added lines print as typed.
 */
export function lineItem(
  req: InvoiceRequirements,
  line: { kind: string; product_id: string | null; description: string },
): { itemNo: string; item: string; missing: boolean } {
  if (!req.use_item_codes || !line.product_id || !PRODUCT_KINDS.has(line.kind)) return { itemNo: "", item: line.description, missing: false };
  const code = req.codes[line.product_id];
  return code ? { itemNo: code.no, item: code.name, missing: false } : { itemNo: "", item: line.description, missing: true };
}

/** The store line: "GREENLAKE 009". Blank when it isn't printed or there's nothing to print. */
export function storeLine(req: InvoiceRequirements): { name: string; number: string } | null {
  if (!req.print_store || (!req.store_name && !req.store_number)) return null;
  return { name: req.store_name, number: req.store_number };
}

/** The terms in words, at the bottom of the invoice: "Payment is due 7 days after receipt of invoice." */
export function termsLine(days: number): string {
  if (days <= 0) return "Payment is due on receipt of invoice.";
  return `Payment is due ${days} day${days === 1 ? "" : "s"} after receipt of invoice.`;
}

/**
 * Each line's lot numbers (from its boxes, by line id), and the one lot for
 * the header when every box shares it. Several lots: none in the header,
 * each line lists its own.
 */
export function invoiceLots(
  lines: { id: string; kind: string; product_id: string | null }[],
  boxes: { product_id: string; lot: string | null }[],
  lead: (productId: string) => string,
): { header: string; byLine: Map<string, string[]> } {
  const byLine = new Map<string, string[]>();
  const all = new Set<string>();
  for (const l of lines) {
    if ((l.kind !== "packed" && l.kind !== "inventory") || !l.product_id) continue;
    const lots = [...new Set(boxes.filter((b) => lead(b.product_id) === l.product_id).map((b) => (b.lot ?? "").trim()).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true }),
    );
    if (lots.length) byLine.set(l.id, lots);
    for (const x of lots) all.add(x);
  }
  return { header: all.size === 1 ? [...all][0] : "", byLine: all.size > 1 ? byLine : new Map() };
}

/** An item code as typed: spaces trimmed (and runs of spaces made one); the number kept as text, leading zeros and all. */
export function cleanItemCode(no: string, name: string): { no: string; name: string } | null {
  const n = no.trim().replace(/\s+/g, " ");
  const m = name.trim().replace(/\s+/g, " ");
  if (!n || !m || n.length > 30 || m.length > 120) return null;
  return { no: n, name: m };
}

/** A warning on the print pages: a product line with no item code, for a customer that uses them. */
export type CodeWarning = { key: string; message: string; customerId: string; productId: string };

/**
 * Invoice lines with no customer item code, one per location and product:
 * "Invoice line with no customer item code: PCC · #09 Green Lake, Hind Shanks."
 * key is "<location id>:<product id>" (print_warning_overrides.key).
 */
export function missingCodeWarnings(
  lines: { customerId: string; kind: string; product_id: string | null; description: string }[],
  reqFor: (customerId: string) => InvoiceRequirements,
  customerName: (customerId: string) => string,
  productName: (productId: string) => string,
): CodeWarning[] {
  const out = new Map<string, CodeWarning>();
  for (const l of lines) {
    if (l.kind === "shorted" || !l.product_id) continue;
    if (!lineItem(reqFor(l.customerId), l).missing) continue;
    const key = `${l.customerId}:${l.product_id}`;
    if (!out.has(key))
      out.set(key, {
        key,
        customerId: l.customerId,
        productId: l.product_id,
        message: `Invoice line with no customer item code: ${customerName(l.customerId)}, ${productName(l.product_id)}.`,
      });
  }
  return [...out.values()];
}

/** The warnings for a set of invoices, each with its own settings (drafts: today's; finalized: as kept). Void ones are skipped. */
export function invoicesCodeWarnings(
  invoices: { customer_id: string; status: string; lines: { kind: string; product_id: string | null; description: string }[]; requirements: InvoiceRequirements }[],
  customerName: (customerId: string) => string,
  productName: (productId: string) => string,
): CodeWarning[] {
  const req = new Map<string, InvoiceRequirements>();
  const lines: { customerId: string; kind: string; product_id: string | null; description: string }[] = [];
  for (const i of invoices) {
    if (i.status === "void") continue;
    req.set(i.customer_id, i.requirements);
    for (const l of i.lines) lines.push({ customerId: i.customer_id, kind: l.kind, product_id: l.product_id, description: l.description });
  }
  return missingCodeWarnings(lines, (id) => req.get(id) ?? DEFAULT_REQUIREMENTS, customerName, productName);
}
