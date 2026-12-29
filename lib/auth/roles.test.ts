import { describe, expect, it } from "vitest";
import { ALL_ACCESS, currentMenuItem, menuFor, can, canOpen, currentSection, withTrends, effectivePerms, homeFor, navFor, NO_ACCESS, onlyPacking, permsFrom, shippingDocsAccess, tabFor, type Perms } from "./roles";

const packing: Perms = { ...NO_ACCESS, packing: 2 };
// The role defaults as of 11/17/26 (migration 20261122000100).
const lead: Perms = {
  ...NO_ACCESS,
  week: 2,
  calls: 2,
  orders: 2,
  cutsheet: 2,
  packing: 2,
  freezer: 2,
  customers: 2,
  callnotes: 2,
  halfwhole: 2,
  setup: 2,
  downloads: 1,
  trucks: 2,
  // Prices to look at (Lucas, 11/30/26).
  prices: 1,
};
const accountant: Perms = { ...NO_ACCESS, orders: 1, downloads: 1, pnl: 1, carcass: 1, invoices: 2, trucks: 2, prices: 2 };
const viewer: Perms = { ...permsFrom(Object.fromEntries(Object.keys(NO_ACCESS).map((a) => [a, 1]))), setup: 0, invoices: 0, prices: 0, pnl: 0, carcass: 0 };
const tabs = (p: Perms, role: Parameters<typeof navFor>[1]) => navFor(p, role).map((n) => `${n.label}: ${n.sections.map((s) => s.label).join(", ")}`);

describe("the six tabs (Lucas, 11/17/26)", () => {
  it("gives an admin all six, in order, each with its sections", () => {
    expect(tabs(ALL_ACCESS, "admin")).toEqual([
      "This week: This week, Cut sheet",
      "Sales: Calls, Incoming calls, Customers, Half and whole",
      "Orders: Orders",
      "Packing: Packing, Freezer",
      "Office: Invoices, Shipping documents, Weekly P&L, Carcass weights, Fuel charges",
      "Reports: Reports",
      "Setup: Setup, Users",
    ]);
    expect(homeFor(ALL_ACCESS, "admin")).toBe("/week");
    expect(navFor(ALL_ACCESS, "admin").find((n) => n.key === "sales")!.href).toBe("/calls");
  });

  it("phone bar: This week, Orders, Packing, Reports; the rest under More", () => {
    const nav = navFor(ALL_ACCESS, "admin");
    expect(nav.filter((n) => n.bottom).map((n) => n.short)).toEqual(["Week", "Orders", "Packing", "Reports"]);
    expect(nav.filter((n) => !n.bottom).map((n) => n.label)).toEqual(["Sales", "Office", "Setup"]);
  });

  it("gives an operations lead the week, sales, orders, packing, trucks, operations setup and prices to look at; no other money screens", () => {
    expect(tabs(lead, "office")).toEqual([
      "This week: This week, Cut sheet",
      "Sales: Calls, Incoming calls, Customers, Half and whole",
      "Orders: Orders",
      "Packing: Packing, Freezer",
      "Office: Shipping documents, Fuel charges",
      "Reports: Reports",
      "Setup: Setup",
    ]);
    for (const p of ["/pnl", "/pnl/entries", "/carcass-weights", "/weigh-sheets/abc", "/users", "/setup/lamb-cost", "/setup/records", "/invoices"])
      expect(canOpen(lead, "office", p), p).toBe(false);
    for (const p of ["/setup/products", "/setup/parts", "/setup/boxes", "/cut-sheet", "/freezer", "/print", "/setup/prices", "/print/pricing"]) expect(canOpen(lead, "office", p), p).toBe(true);
    expect(can(lead, "setup", "change")).toBe(true);
    expect(can(lead, "prices", "change")).toBe(false);
  });

  it("gives an accountant orders, print, invoices, the P&L, carcass weights and fuel charges; nothing operational", () => {
    expect(tabs(accountant, "billing")).toEqual(["Orders: Orders", "Office: Invoices, Shipping documents, Weekly P&L, Carcass weights, Fuel charges", "Reports: Reports", "Setup: Setup"]);
    for (const p of ["/pnl", "/pnl/detail", "/carcass-weights/abc", "/print", "/invoices/x", "/setup/invoicing", "/setup/prices", "/print/pricing"]) expect(canOpen(accountant, "billing", p), p).toBe(true);
    for (const p of ["/half-whole", "/customers", "/customers/abc", "/calls", "/week", "/packing", "/freezer", "/setup/products", "/pnl/activity", "/users"])
      expect(canOpen(accountant, "billing", p), p).toBe(false);
    expect(can(accountant, "orders", "change")).toBe(false);
    expect(homeFor(accountant, "billing")).toBe("/orders");
  });

  it("gives a plain packer only the Packing screen, with no navigation", () => {
    expect(navFor(packing, "packing").map((n) => n.href)).toEqual(["/packing"]);
    expect(onlyPacking(packing, "packing")).toBe(true);
    expect(homeFor(packing, "packing")).toBe("/packing");
    for (const p of ["/calls", "/users", "/pnl", "/invoices", "/half-whole", "/print", "/print/pricing"]) expect(canOpen(packing, "packing", p), p).toBe(false);
    expect(canOpen(packing, "packing", "/packingx")).toBe(true); // not a screen; the page itself 404s
    // Everyone can change their own password, read the help, and see the no-access page.
    for (const p of ["/password", "/help", "/no-access"]) expect(canOpen(packing, "packing", p)).toBe(true);
  });

  it("lets a packer with overrides see orders and the cut sheet too", () => {
    const withMore: Perms = { ...packing, orders: 1, cutsheet: 1 };
    expect(navFor(withMore, "packing").map((n) => n.href)).toEqual(["/cut-sheet", "/orders", "/packing"]);
    expect(onlyPacking(withMore, "packing")).toBe(false);
    expect(canOpen(withMore, "packing", "/cut-sheet")).toBe(true);
    expect(canOpen(withMore, "packing", "/week")).toBe(false);
  });

  it("shows a viewer everything but Setup, Users and the money screens", () => {
    const keys = navFor(viewer, "viewer").map((n) => n.key);
    expect(keys).toEqual(["week", "sales", "orders", "packing", "office", "reports"]);
    expect(navFor(viewer, "viewer").find((n) => n.key === "office")!.sections.map((s) => s.label)).toEqual(["Shipping documents", "Fuel charges"]);
    expect(canOpen(viewer, "viewer", "/setup")).toBe(false);
  });

  it("keeps every old address working, under its new tab", () => {
    expect(tabFor("/cut-sheet")).toBe("week");
    expect(tabFor("/calls")).toBe("sales");
    expect(tabFor("/freezer")).toBe("packing");
    expect(tabFor("/pnl/entries")).toBe("office");
    expect(tabFor("/weigh-sheets/abc")).toBe("office");
    expect(tabFor("/users")).toBe("setup");
    expect(canOpen(ALL_ACCESS, "admin", "/downloads")).toBe(true);
    expect(canOpen(accountant, "billing", "/downloads")).toBe(true);
    expect(tabFor("/print")).toBe("reports");
    expect(navFor({ ...accountant, downloads: 0 }, "billing").some((n) => n.key === "reports")).toBe(false);
  });

  it("reads permissions from the database safely", () => {
    expect(permsFrom({ orders: 2, calls: "1", setup: 7, pnl: 1 })).toMatchObject({ orders: 2, calls: 1, setup: 0, packing: 0, pnl: 1 });
    expect(permsFrom(null)).toEqual(NO_ACCESS);
  });
});

describe("effective access", () => {
  const defaults = { office: lead, packing, viewer, billing: accountant };
  it("uses the role default unless the person has their own setting", () => {
    expect(effectivePerms("packing", defaults, {}).orders).toBe(0);
    expect(effectivePerms("packing", defaults, { orders: 1, cutsheet: 1 })).toMatchObject({ orders: 1, cutsheet: 1, packing: 2 });
    expect(effectivePerms("office", defaults, { calls: 0 }).calls).toBe(0);
    expect(effectivePerms("billing", defaults, { prices: 2 })).toMatchObject({ prices: 2, invoices: 2, pnl: 1 });
  });
  it("lets Operations setup be changed, keeps Print at View, and gives admins everything", () => {
    expect(effectivePerms("office", defaults, { setup: 2, downloads: 2 })).toMatchObject({ setup: 2, downloads: 1 });
    expect(effectivePerms("admin", defaults, { orders: 0 }).orders).toBe(2);
  });
});

describe("shipping documents (12/8/26)", () => {
  it("Accountant changes, Operations lead and Viewer look without invoices, Packing is off", () => {
    expect(shippingDocsAccess(accountant)).toEqual({ view: true, invoices: true, change: true });
    expect(shippingDocsAccess(lead)).toEqual({ view: true, invoices: false, change: false });
    expect(shippingDocsAccess(viewer)).toEqual({ view: true, invoices: false, change: false });
    expect(shippingDocsAccess(packing)).toEqual({ view: false, invoices: false, change: false });
    expect(canOpen(lead, "office", "/shipping-docs")).toBe(true);
    expect(canOpen(packing, "packing", "/shipping-docs")).toBe(false);
  });
});

describe("P&L Trends in the menu", () => {
  it("shows after Weekly P&L only when it's open to the person", () => {
    const office = (on: boolean) => withTrends(navFor(ALL_ACCESS, "admin"), on).find((t) => t.key === "office")!.sections.map((s) => s.label);
    expect(office(false)).not.toContain("P&L Trends");
    const on = office(true);
    expect(on[on.indexOf("Weekly P&L") + 1]).toBe("P&L Trends");
  });
  it("highlights P&L Trends, not Weekly P&L, on its page", () => {
    const sections = withTrends(navFor(ALL_ACCESS, "admin"), true).find((t) => t.key === "office")!.sections;
    expect(currentSection(sections, "/pnl/trends")).toBe("/pnl/trends");
    expect(currentSection(sections, "/pnl/detail")).toBe("/pnl");
    expect(currentSection(sections, "/weigh-sheets/x")).toBe("/carcass-weights");
  });
});

describe("desktop menus (12/15/26)", () => {
  const menus = (perms: Perms, role: Parameters<typeof navFor>[1], trends = false) =>
    Object.fromEntries(withTrends(navFor(perms, role), trends).map((t) => [t.key, menuFor(t).map((s) => s.label)]));

  it("lists each tab's pages, with Reports' tabs and Setup's pages in their place", () => {
    const m = menus(ALL_ACCESS, "admin", true);
    expect(m.week).toEqual(["This week", "Cut sheet"]);
    expect(m.orders).toEqual([]); // one page: no menu
    expect(m.packing).toEqual(["Packing", "Freezer"]);
    expect(m.office).toEqual(["Invoices", "Shipping documents", "Weekly P&L", "P&L Trends", "Carcass weights", "Fuel charges"]);
    expect(m.reports).toEqual(["This week", "Reports", "Setup checks"]);
    expect(m.setup[0]).toBe("Products");
    expect(m.setup.at(-1)).toBe("Users");
    expect(m.setup).toContain("Order sheets");
  });

  it("hides what the person can't open", () => {
    const m = menus(lead, "office");
    expect(m.setup).not.toContain("Users");
    expect(m.setup).not.toContain("P&L Setup");
    expect(m.setup).not.toContain("Deleted boxes");
    expect(m.setup).toContain("Products");
    expect(m.office ?? []).not.toContain("P&L Trends");
  });

  it("knows the current page and tab", () => {
    const reports = menuFor(navFor(ALL_ACCESS, "admin").find((t) => t.key === "reports")!);
    expect(currentMenuItem(reports, "/print", "reports")).toBe("/print?tab=reports");
    expect(currentMenuItem(reports, "/print", null)).toBeNull();
    const office = menuFor(withTrends(navFor(ALL_ACCESS, "admin"), true).find((t) => t.key === "office")!);
    expect(currentMenuItem(office, "/pnl/trends", null)).toBe("/pnl/trends");
    expect(currentMenuItem(office, "/weigh-sheets/abc", null)).toBe("/carcass-weights");
    const setup = menuFor(navFor(ALL_ACCESS, "admin").find((t) => t.key === "setup")!);
    expect(currentMenuItem(setup, "/setup/routes", null)).toBe("/setup/routes");
  });
});
