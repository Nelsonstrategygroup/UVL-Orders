import { describe, expect, test } from "vitest";
import type { Route } from "./routes";
import {
  docFileName,
  docLine,
  docsUrl,
  nextVersion,
  packageSummary,
  nextWeekday,
  packageFileName,
  priceProblems,
  SHOWS_PRICES,
  shippingPackages,
  shippingWarnings,
  storeNumber,
  type SdBox,
  type SdInput,
  type SdParty,
  type ShipPackage,
} from "./shippingDocs";

// Week 3006 in miniature: Plymouth route Heritage -> Peterson -> Plymouth
// Poultry, Corfini route, Emerson Direct.
const WEEK = "2026-12-07";
const party = (id: string, name: string): [string, SdParty] => [id, { id, name, shortName: name, address: "", contacts: [], active: true }];
const leg = (route: string, n: number, to: string, role: "cross_dock" | "carrier" | "distributor", day: "Tuesday" | null) => ({
  id: `${route}-${n}`,
  route_id: route,
  leg_no: n,
  to_party_id: to,
  role,
  ship_weekday: day,
  ship_days_after: null,
  freight_category_id: null,
  note: "",
});
const ROUTES: Route[] = [
  { id: "PP", name: "Plymouth", code: "PP", short_name: "Plymouth", color: "#000000", sort: 1, active: true, note: "", legs: [leg("PP", 3, "PLY", "distributor", null), leg("PP", 1, "HER", "cross_dock", "Tuesday"), leg("PP", 2, "PET", "carrier", "Tuesday")] },
  { id: "CG", name: "Corfini", code: "CG", short_name: "Corfini", color: "#000000", sort: 2, active: true, note: "", legs: [leg("CG", 1, "COR", "carrier", "Tuesday")] },
];
let n = 0;
const box = (customerId: string | null, palletId: string | null, lb: number | null, product = "Racks"): SdBox => ({
  id: `b${++n}`,
  customerId,
  palletId,
  product,
  boxId: `26341100${String(n).padStart(2, "0")}`,
  lot: "112233",
  lb,
  at: "2026-12-07T18:00:00Z",
});

function input(over: Partial<SdInput> = {}): SdInput {
  n = 0;
  return {
    week: WEEK,
    inv: "3006",
    routes: ROUTES,
    parties: new Map([party("HER", "Heritage"), party("PET", "Peterson"), party("PLY", "Plymouth Poultry"), party("COR", "Corfini Gourmet")]),
    locations: [
      { id: "s2", name: "PCC #02 Kirkland", labelName: "PCC", labelLocation: "#02 Kirkland", chainId: "PCC", routeId: "PP", deliveryDay: "Saturday" },
      { id: "s10", name: "PCC #10 Issaquah", labelName: "PCC", labelLocation: "#10 Issaquah", chainId: "PCC", routeId: "PP", deliveryDay: "Saturday" },
      { id: "kc", name: "Key City", labelName: "Key City", labelLocation: "", routeId: "PP", deliveryDay: "Saturday" },
      { id: "nw", name: "Newport Ave", labelName: "Newport Ave", labelLocation: "", routeId: "CG", deliveryDay: "Thursday" },
      { id: "em", name: "Emerson", labelName: "Emerson", labelLocation: "", routeId: null, deliveryDay: null },
    ],
    boxes: [
      box("s10", "P1", 40),
      box("s10", "P1", 41.5, "Leg"),
      box("kc", "P1", 20.25),
      box("s2", "P2", 30),
      box("s2", "P2", null),
      box("nw", "P3", 12.4),
      box("em", "P4", 43.85),
    ],
    pallets: [
      { id: "P2", tag: "P2", shipDate: null, shipKeys: ["route:PP"] },
      { id: "P1", tag: "P1", shipDate: null, shipKeys: ["route:PP"] },
      { id: "P3", tag: "P3", shipDate: null, shipKeys: ["route:CG"] },
      { id: "P4", tag: "P4", shipDate: null, shipKeys: ["customer:em"] },
    ],
    invoices: ["s2", "s10", "kc", "nw", "em"].map((c) => ({ id: `i-${c}`, customerId: c, number: `3006-${c.toUpperCase()}`, status: "draft" })),
    choices: [{ partyId: "PET", customerId: null, kind: "pallet_labels", gets: true, reason: "" }],
    ...over,
  };
}

const pkgOf = (list: ShipPackage[], id: string) => list.find((p) => p.recipient.id === id);
const keys = (p: ShipPackage | undefined) => p?.docs.map((d) => d.key) ?? [];

describe("who gets what", () => {
  const pkgs = shippingPackages(input());

  test("Plymouth: the Peterson to Plymouth bill of lading, then packing lists for its route in pallet order, no invoices", () => {
    const p = pkgOf(pkgs, "PLY")!;
    expect(keys(p)).toEqual(["bol:PP:3:2026-12-08", "pl:s10", "pl:kc", "pl:s2"]);
    const bol = p.docs[0];
    if (bol.kind !== "bol") throw new Error("not a BOL");
    expect(bol.fromPartyId).toBe("PET");
    expect(bol.number).toBe("3006-PP-3");
    expect(bol.pallets.map((x) => [x.name, x.cases, x.lb])).toEqual([
      ["Plymouth 1", 3, 101.75],
      ["Plymouth 2", 2, 30],
    ]);
    expect([bol.cases, bol.lb, bol.missing]).toEqual([5, 131.75, 1]);
    expect(p.docs.some((d) => d.kind === "invoice")).toBe(false);
    expect(p.docs.some((d) => "customerId" in d && (d.customerId === "nw" || d.customerId === "em"))).toBe(false);
  });

  test("Heritage: only its bill of lading (leg 1, from UVL)", () => {
    const p = pkgOf(pkgs, "HER")!;
    expect(keys(p)).toEqual(["bol:PP:1:2026-12-08"]);
    expect(p.docs[0].kind === "bol" && p.docs[0].fromPartyId).toBe(null);
  });

  test("Peterson: its bill of lading and the pallet labels", () => {
    expect(keys(pkgOf(pkgs, "PET"))).toEqual(["bol:PP:2:2026-12-08", "labels:PP"]);
  });

  test("Corfini: its bill of lading and Newport's packing list", () => {
    expect(keys(pkgOf(pkgs, "COR"))).toEqual(["bol:CG:1:2026-12-08", "pl:nw"]);
  });

  test("each location: its packing list, then its invoice", () => {
    expect(keys(pkgOf(pkgs, "s10"))).toEqual(["pl:s10", "inv:i-s10"]);
    expect(keys(pkgOf(pkgs, "em"))).toEqual(["pl:em", "inv:i-em"]);
  });

  test("order: parties along the routes, then locations", () => {
    expect(pkgs.map((p) => p.recipient.id)).toEqual(["HER", "PET", "PLY", "COR", "s2", "s10", "kc", "nw", "em"]);
  });

  test("a location moved off the route this week leaves the Plymouth package", () => {
    const x = input();
    x.locations = x.locations.map((l) => (l.id === "kc" ? { ...l, routeId: null } : l));
    expect(keys(pkgOf(shippingPackages(x), "PLY"))).toEqual(["bol:PP:3:2026-12-08", "pl:s10", "pl:s2"]);
  });

  test("a party ticked off for its bill of lading gets nothing", () => {
    const x = input({ choices: [{ partyId: "HER", customerId: null, kind: "bol", gets: false, reason: "" }] });
    expect(pkgOf(shippingPackages(x), "HER")).toBeUndefined();
  });

  test("a party added later gets the documents ticked for it", () => {
    const x = input();
    x.parties.set("WIND", { id: "WIND", name: "Windy River", shortName: "", address: "", contacts: [], active: true });
    x.routes = [...ROUTES.map((r) => (r.id === "CG" ? { ...r, legs: [...r.legs, leg("CG", 2, "WIND", "carrier", null)] } : r))];
    expect(keys(pkgOf(shippingPackages(x), "WIND"))).toEqual(["bol:CG:2:2026-12-08", "pl:nw"]);
  });
});

describe("the price rule", () => {
  test("only invoices show prices", () => {
    expect(SHOWS_PRICES).toEqual({ bol: false, check_off: false, weight_summary: false, pallet_labels: false, packing_list: false, invoice: true });
  });

  test("no package of a shipper, carrier or cross dock holds a price", () => {
    for (const p of shippingPackages(input())) {
      if (p.recipient.kind === "party") expect(p.docs.filter((d) => SHOWS_PRICES[d.kind])).toEqual([]);
      expect(priceProblems(p)).toEqual([]);
    }
  });

  test("invoices ticked for a party with no reason are left out", () => {
    const x = input({ choices: [{ partyId: "PLY", customerId: null, kind: "invoices", gets: true, reason: "  " }] });
    expect(pkgOf(shippingPackages(x), "PLY")!.docs.some((d) => d.kind === "invoice")).toBe(false);
  });

  test("with a logged reason they go in, carrying the reason", () => {
    const x = input({ choices: [{ partyId: "PLY", customerId: null, kind: "invoices", gets: true, reason: "PCC asked for copies" }] });
    const p = pkgOf(shippingPackages(x), "PLY")!;
    const inv = p.docs.filter((d) => d.kind === "invoice");
    expect(inv.map((d) => d.key)).toEqual(["inv:i-s10", "inv:i-kc", "inv:i-s2"]);
    expect(priceProblems(p)).toEqual([]);
  });

  test("priceProblems catches an invoice to someone else with no reason", () => {
    const p = pkgOf(shippingPackages(input()), "s10")!;
    expect(priceProblems({ ...p, recipient: { kind: "party", id: "PLY", name: "Plymouth Poultry" } })).toHaveLength(1);
  });

  test("void invoices are on nothing", () => {
    const x = input();
    x.invoices = x.invoices.map((i) => (i.customerId === "s10" ? { ...i, status: "void" } : i));
    expect(keys(pkgOf(shippingPackages(x), "s10"))).toEqual(["pl:s10"]);
  });
});

describe("packing lists", () => {
  test("rows, totals, store number, pack and delivery dates", () => {
    const p = pkgOf(shippingPackages(input()), "s10")!;
    const pl = p.docs[0];
    if (pl.kind !== "packing_list") throw new Error("not a packing list");
    expect(pl.storeNumber).toBe("10");
    expect(pl.shipDate).toBe("2026-12-08");
    expect(pl.deliveryDate).toBe("2026-12-12");
    expect(pl.rows.map((r) => [r.product, r.lb, r.lot, r.packDate, r.pallet])).toEqual([
      ["Leg", 41.5, "112233", "2026-12-07", "P1"],
      ["Racks", 40, "112233", "2026-12-07", "P1"],
    ]);
    expect([pl.boxes, pl.lb]).toEqual([2, 81.5]);
    expect(pl.stops.map((s) => s.name)).toEqual(["Heritage", "Peterson", "Plymouth Poultry", "PCC #10 Issaquah"]);
  });

  test("a box with no store is on no packing list, and warned about", () => {
    const x = input();
    x.boxes.push(box(null, "P1", 10));
    const lists = new Map(shippingPackages(x).flatMap((p) => p.docs.flatMap((d) => (d.kind === "packing_list" ? [[d.key, d.boxes] as const] : []))));
    expect([...lists.values()].reduce((s, b) => s + b, 0)).toBe(7);
    expect(shippingWarnings(x)[0]).toMatch(/1 box isn't assigned/);
  });

  test("a pallet's own ship date wins over the route's", () => {
    const x = input();
    x.pallets = x.pallets.map((p) => (p.id === "P3" ? { ...p, shipDate: "2026-12-09" } : p));
    const p = pkgOf(shippingPackages(x), "COR")!;
    expect(keys(p)).toEqual(["bol:CG:1:2026-12-09", "pl:nw"]);
    expect(p.shipDate).toBe("2026-12-09");
  });
});

describe("warnings", () => {
  test("boxes on no pallet, and on a pallet of another route", () => {
    const x = input();
    x.boxes.push(box("s2", null, 5));
    x.boxes.push(box("nw", "P1", 5));
    expect(shippingWarnings(x)).toEqual([
      "PCC #02 Kirkland: 1 box is on no pallet, so not on any bill of lading.",
      "Newport Ave has boxes on P1, which isn't on its route this week.",
    ]);
  });
});

describe("names", () => {
  test("package file name, and Revised", () => {
    expect(packageFileName("3006", "Plymouth Poultry", "2026-12-08")).toBe("Inv 3006 - Plymouth Poultry - Shipping documents - 2026-12-08.pdf");
    expect(packageFileName("3006", "Plymouth Poultry", "2026-12-08", true)).toBe("Inv 3006 - Plymouth Poultry - Shipping documents - 2026-12-08 - Revised.pdf");
    expect(packageFileName("3006", "A/B: C", "2026-12-08")).toBe("Inv 3006 - A-B- C - Shipping documents - 2026-12-08.pdf");
  });

  test("one document's file name", () => {
    const p = pkgOf(shippingPackages(input()), "s10")!;
    expect(docFileName("3006", p.docs[0])).toBe("Inv 3006 - PCC #10 Issaquah - Packing list - 2026-12-08.pdf");
    expect(docFileName("3006", p.docs[1])).toBe("Inv 3006 - PCC #10 Issaquah - Invoice 3006-S10.pdf");
  });

  test("storeNumber and nextWeekday", () => {
    expect(storeNumber("#02 Kirkland")).toBe("02");
    expect(storeNumber("Key City")).toBe("");
    expect(nextWeekday("2026-12-08", "Tuesday")).toBe("2026-12-08");
    expect(nextWeekday("2026-12-08", "Thursday")).toBe("2026-12-10");
    expect(nextWeekday("2026-12-08", "Monday")).toBe("2026-12-14");
    expect(nextWeekday("2026-12-08", null)).toBe(null);
  });
});

describe("the Shipping documents page", () => {
  test("a line for each document", () => {
    const w = input();
    const name = (id: string | null) => (id ? (w.parties.get(id)?.name ?? "") : "Umpqua Valley Lamb");
    const ply = shippingPackages(w).find((p) => p.recipient.id === "PLY")!;
    expect(docLine(ply.docs[0], name)).toBe("Bill of lading 3006-PP-3: Peterson to Plymouth Poultry, Tuesday, Dec 8 · 2 pallets, 5 cases");
    expect(docLine(ply.docs[1], name)).toBe("Packing list: PCC #10 Issaquah · 2 boxes");
    const pet = shippingPackages(w).find((p) => p.recipient.id === "PET")!;
    expect(docLine(pet.docs[1], name)).toBe("Pallet labels: Plymouth, 2 pallets");
    const em = shippingPackages(w).find((p) => p.recipient.id === "em")!;
    expect(docLine(em.docs[1], name)).toBe("Invoice 3006-EM: Emerson (prices)");
  });
  test("the PDF addresses", () => {
    expect(docsUrl("2026-12-07", { to: { kind: "party", id: "PLY", name: "x" } })).toBe("/api/shipping-docs?week=2026-12-07&to=party%3APLY");
    expect(docsUrl("2026-12-07", { to: { kind: "location", id: "s2", name: "x" }, inline: true })).toBe("/api/shipping-docs?week=2026-12-07&to=location%3As2&inline=1");
    expect(docsUrl("2026-12-07", { doc: "pl:s2" })).toBe("/api/shipping-docs?week=2026-12-07&doc=pl%3As2");
    expect(docsUrl("2026-12-07", { all: true, asPdf: true, inline: true })).toBe("/api/shipping-docs?week=2026-12-07&all=1&as=pdf&inline=1");
  });
});

describe("saved copies", () => {
  test("a package in a few words", () => {
    const w = input();
    const pk = shippingPackages(w);
    expect(packageSummary(pk.find((p) => p.recipient.id === "PLY")!.docs)).toBe("Bill of lading 3006-PP-3, 3 packing lists");
    expect(packageSummary(pk.find((p) => p.recipient.id === "PET")!.docs)).toBe("Bill of lading 3006-PP-2, pallet labels");
    expect(packageSummary(pk.find((p) => p.recipient.id === "em")!.docs)).toBe("1 packing list, 1 invoice");
  });
  test("first save, the same again, then Revised after a change", () => {
    expect(nextVersion(null, "a")).toEqual({ version: 1, isNew: true, revised: false });
    expect(nextVersion({ version: 1, content_hash: "a" }, "a")).toEqual({ version: 1, isNew: false, revised: false });
    expect(nextVersion({ version: 1, content_hash: "a" }, "b")).toEqual({ version: 2, isNew: true, revised: true });
    expect(nextVersion({ version: 2, content_hash: "b" }, "b")).toEqual({ version: 2, isNew: false, revised: true });
  });
});

describe("the Plymouth package (12/21/26): one chain's invoices, and its weight summary", () => {
  const choices: SdInput["choices"] = [
    { partyId: "PLY", customerId: null, kind: "invoices", gets: true, reason: "PCC requested full invoices with deliveries (12/21/26)", onlyCustomerId: "PCC" },
    { partyId: "PLY", customerId: null, kind: "weight_summary", gets: true, reason: "", onlyCustomerId: "PCC" },
  ];
  const summary = (x: SdInput) => {
    const d = pkgOf(shippingPackages(x), "PLY")!.docs[1];
    if (d.kind !== "weight_summary") throw new Error("page 2 isn't the summary");
    return d;
  };

  test("bill of lading, summary, then each packing list with its invoice; Key City's invoice stays out", () => {
    const p = pkgOf(shippingPackages(input({ choices })), "PLY")!;
    expect(keys(p)).toEqual(["bol:PP:3:2026-12-08", "ws:PP:PCC", "pl:s10", "inv:i-s10", "pl:kc", "pl:s2", "inv:i-s2"]);
    expect(priceProblems(p)).toEqual([]);
  });

  test("nobody else gets a summary, an invoice or a price", () => {
    for (const p of shippingPackages(input({ choices }))) {
      if (p.recipient.id === "PLY") continue;
      expect(p.docs.some((d) => d.kind === "weight_summary")).toBe(false);
      if (p.recipient.kind === "party") expect(p.docs.some((d) => SHOWS_PRICES[d.kind])).toBe(false);
    }
  });

  test("by pallet and by delivery agree; the other customer's boxes are noted, not counted", () => {
    const d = summary(input({ choices }));
    expect(d.chain).toBe("PCC");
    expect(d.shipDate).toBe("2026-12-08");
    expect(d.pallets.map((x) => [x.tag, x.n, x.of, x.cases, x.lb, x.otherCases, x.otherLb])).toEqual([
      ["P1", 1, 2, 2, 81.5, 1, 20.25],
      ["P2", 2, 2, 2, 30, 0, 0],
    ]);
    expect(d.stores.map((x) => [x.customerId, x.storeNumber, x.deliveryDate, x.pallets, x.cases, x.lb])).toEqual([
      ["s10", "10", "2026-12-12", "P1", 2, 81.5],
      ["s2", "02", "2026-12-12", "P2", 2, 30],
    ]);
    expect([d.palletCases, d.palletLb, d.storeCases, d.storeLb, d.mismatch, d.missing]).toEqual([4, 111.5, 4, 111.5, "", 1]);
  });

  test("a box on no pallet: the totals differ, on the page and as a warning", () => {
    const x = input({ choices });
    x.boxes.push(box("s2", null, 5.5));
    expect(summary(x).mismatch).toBe("Totals don't match by 5.50 lb (1 case)");
    expect(shippingWarnings(x)).toContain("PCC weight summary: Totals don't match by 5.50 lb (1 case). By pallet 111.50 lb, by delivery 117.00 lb.");
  });

  test("a store moved off the route this week leaves the summary, with its boxes", () => {
    const x = input({ choices });
    x.locations = x.locations.map((l) => (l.id === "s2" ? { ...l, routeId: null } : l));
    x.boxes = x.boxes.filter((b) => b.customerId !== "s2");
    const d = summary(x);
    expect(d.stores.map((s) => s.customerId)).toEqual(["s10"]);
    expect([d.palletLb, d.storeLb, d.mismatch]).toEqual([81.5, 81.5, ""]);
  });

  test("no customer picked: no summary", () => {
    const x = input({ choices: [{ ...choices[1], onlyCustomerId: null }] });
    expect(pkgOf(shippingPackages(x), "PLY")!.docs.some((d) => d.kind === "weight_summary")).toBe(false);
  });
});

describe("the check-off sheet, and invoices instead of packing lists (12/22/26)", () => {
  const WHY = "Plymouth requested invoices, 12/22/26 (Lucas)";
  const choices: SdInput["choices"] = [
    { partyId: "PLY", customerId: null, kind: "check_off", gets: true, reason: "" },
    { partyId: "PLY", customerId: null, kind: "weight_summary", gets: false, reason: "", onlyCustomerId: null },
    { partyId: "PLY", customerId: null, kind: "packing_lists", gets: false, reason: WHY },
    { partyId: "PLY", customerId: null, kind: "invoices", gets: true, reason: WHY, onlyCustomerId: null },
  ];
  const sheet = (x: SdInput) => {
    const d = pkgOf(shippingPackages(x), "PLY")!.docs[1];
    if (d.kind !== "check_off") throw new Error("page 2 isn't the check-off sheet");
    return d;
  };
  const cells = (x: SdInput) => sheet(x).groups.map((g) => [g.tag, g.columns.map((c) => [c.storeNumber, c.store, c.weights])]);

  test("bill of lading, sheet, PCC's invoices in the sheet's order, then the rest by name; no packing lists", () => {
    const p = pkgOf(shippingPackages(input({ choices })), "PLY")!;
    // Key City is on pallet 1, ahead of #02 on pallet 2, but its invoice comes after PCC's.
    expect(keys(p)).toEqual(["bol:PP:3:2026-12-08", "co:PP", "inv:i-s10", "inv:i-s2", "inv:i-kc"]);
    expect(priceProblems(p)).toEqual([]);
    expect(p.docs.flatMap((d) => (d.kind === "invoice" ? [d.overrideReason] : []))).toEqual([WHY, WHY, WHY]);
    expect(packageSummary(p.docs)).toBe("Bill of lading 3006-PP-3, check-off sheet, 3 invoices");
  });

  test("everyone else's package is the same as before; no other company gets a price", () => {
    const rest = (x: SdInput) => shippingPackages(x).filter((p) => p.recipient.id !== "PLY");
    expect(rest(input({ choices }))).toEqual(rest(input({ choices: [] })));
    for (const p of rest(input({ choices }))) if (p.recipient.kind === "party") expect(p.docs.some((d) => SHOWS_PRICES[d.kind])).toBe(false);
  });

  const KC = ["", "Key City", [20.25]];
  test("every case on the pallets, whoever it's for: the same cases and pounds as the bill of lading", () => {
    const x = input({ choices });
    expect(cells(x)).toEqual([
      ["P1", [["10", "Issaquah", [41.5, 40]], KC]],
      ["P2", [["02", "Kirkland", [30, null]]]],
    ]);
    const d = sheet(x);
    const bol = pkgOf(shippingPackages(x), "PLY")!.docs[0];
    if (bol.kind !== "bol") throw new Error("page 1 isn't the bill of lading");
    expect(d.groups.map((g) => [g.tag, g.n, g.of, g.cases, g.lb])).toEqual(bol.pallets.map((p) => [p.tag, p.n, p.of, p.cases, p.lb]));
    expect([d.cases, d.lb, d.pallets, d.missing, d.unassigned, d.deliveryDates]).toEqual([bol.cases, bol.lb, 2, 1, 0, ["2026-12-12"]]);
    expect(d.groups[0].columns.map((c) => c.chain)).toEqual(["PCC", ""]);
    expect(shippingWarnings(x)).toContain("Check-off sheet: 1 box has no weight, so it prints with a blank line and the pounds are too low.");
    expect(docLine(d, () => "")).toBe("Check-off sheet · 2 pallets, 5 cases, 131.75 lb");
    expect(docFileName("3006", d)).toBe("Inv 3006 - Check-off sheet - 2026-12-08.pdf");
  });

  test("a store split across pallets, and a case on no pallet: every case once", () => {
    const x = input({ choices });
    x.boxes.push(box("s10", "P2", 12), box("s2", null, 5.5));
    expect(cells(x)).toEqual([
      ["P1", [["10", "Issaquah", [41.5, 40]], KC]],
      ["P2", [["10", "Issaquah", [12]], ["02", "Kirkland", [30, null]]]],
      ["", [["02", "Kirkland", [5.5]]]],
    ]);
    const d = sheet(x);
    expect([d.cases, d.pallets]).toEqual([7, 2]);
    expect(keys(pkgOf(shippingPackages(x), "PLY")).filter((k) => k.startsWith("inv:"))).toEqual(["inv:i-s10", "inv:i-s2", "inv:i-kc"]);
    expect(shippingWarnings(x)).toContain("PCC #02 Kirkland: 1 box is on no pallet, so not on any bill of lading.");
  });

  test("a store moved off the route this week: its invoice leaves, but its cases still on the pallet stay on the sheet", () => {
    const x = input({ choices });
    x.locations = x.locations.map((l) => (l.id === "s2" ? { ...l, routeId: null } : l));
    expect(cells(x).at(-1)).toEqual(["P2", [["02", "Kirkland", [30, null]]]]);
    expect(keys(pkgOf(shippingPackages(x), "PLY"))).toEqual(["bol:PP:3:2026-12-08", "co:PP", "inv:i-s10", "inv:i-kc"]);
    expect(shippingWarnings(x)).toContain("PCC #02 Kirkland has boxes on P2, which isn't on its route this week.");
    // Its boxes taken off too: it's gone from the sheet.
    x.boxes = x.boxes.filter((b) => b.customerId !== "s2");
    expect(cells(x)).toEqual([["P1", [["10", "Issaquah", [41.5, 40]], KC]]]);
  });

  test("a box on the pallet assigned to nobody is warned about", () => {
    const x = input({ choices });
    x.boxes.push(box(null, "P1", 9));
    expect(sheet(x).cases).toBe(5);
    expect(shippingWarnings(x)).toContain("Check-off sheet: 1 box on a Plymouth pallet isn't assigned to a store, so it's on neither the sheet nor the bill of lading.");
  });

  test("other routes' and direct pallets stay off", () => {
    expect(JSON.stringify(sheet(input({ choices })))).not.toMatch(/Newport|Emerson|12\.4|43\.85/);
  });

  test("a store moved onto the route joins the sheet and the invoices", () => {
    const x = input({ choices });
    x.locations = x.locations.map((l) => (l.id === "em" ? { ...l, chainId: "PCC", labelName: "PCC", labelLocation: "#99 Test", routeId: "PP" } : l));
    x.pallets = x.pallets.map((p) => (p.id === "P4" ? { ...p, shipKeys: ["route:PP"] } : p));
    expect(cells(x).at(-1)).toEqual(["P4", [["99", "Test", [43.85]]]]);
    expect(keys(pkgOf(shippingPackages(x), "PLY")).slice(2)).toEqual(["inv:i-s10", "inv:i-s2", "inv:i-em", "inv:i-kc"]);
  });

  test("finalized invoices are included, void ones aren't", () => {
    const x = input({ choices });
    x.invoices = x.invoices.map((i) => ({ ...i, status: i.customerId === "s10" ? "finalized" : i.customerId === "s2" ? "void" : "draft" }));
    expect(keys(pkgOf(shippingPackages(x), "PLY")).slice(2)).toEqual(["inv:i-s10", "inv:i-kc"]);
  });

  test("not ticked: no sheet", () => {
    const x = input({ choices: [] });
    expect(pkgOf(shippingPackages(x), "PLY")!.docs.some((d) => d.kind === "check_off")).toBe(false);
  });
});
