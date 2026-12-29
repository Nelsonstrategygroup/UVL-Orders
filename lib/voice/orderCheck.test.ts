import { describe, expect, it } from "vitest";
import { checkOrder, matchProduct, misheardPair, sayProduct, usualAmounts, type Alias, type CatalogProduct, type CheckContext } from "./orderCheck";

const P = (id: string, name: string, unit: string, more: Partial<CatalogProduct> = {}): CatalogProduct => ({
  id, name, short_name: null, unit, alt_unit: null, order_step: 1, pieces_per_pack: null, lb_per_unit: null, packed_with: null, active: true, ...more,
});
// As in the app on 12/13/26.
const CATALOG: CatalogProduct[] = [
  P("cp-short-loin", "Short Loin", "each"),
  P("whole-loin", "Whole Loin", "each"),
  P("cp-boneless-loins", "BNLS Loins", "each"),
  P("cp-chops", "Chops 4 pk", "pack", { alt_unit: "lb", pieces_per_pack: 4 }),
  P("cp-thick-chops", "Thick Chops", "lb"),
  P("cp-cap-on-rack", "Racks", "each"),
  P("cp-french-rack", "French Rack", "each"),
  P("cp-hind-shanks", "Hind Shanks", "pack", { alt_unit: "each", pieces_per_pack: 2 }),
  P("cp-front-shanks", "Front Shanks", "pack", { alt_unit: "each", pieces_per_pack: 2 }),
  P("cp-bls-legs", "BNLS Legs", "each"),
  P("cp-bi-legs", "BI Legs", "each"),
  P("cp-bls-shoulder", "BNLS Shoulder", "each", { alt_unit: "lb", lb_per_unit: 4 }),
  P("cp-le-trim", "Le Trim", "lb", { order_step: 10 }),
  P("cp-ground-1", "Ground Lamb 1 lb", "pack"),
  P("cp-ground-5", "Ground Lamb 5 lb", "pack", { alt_unit: "lb" }),
  P("cp-heart", "Heart", "pack", { packed_with: "HLK", pieces_per_pack: 2 }),
  P("cp-liver", "Liver", "pack", { packed_with: "HLK" }),
  P("cp-kidney", "Kidney", "pack", { packed_with: "HLK", pieces_per_pack: 4 }),
  P("old", "Old Thing", "each", { active: false }),
];
const ALIASES: Alias[] = [
  { product_id: "cp-bi-legs", alias: "bone-in legs" },
  { product_id: "cp-bls-legs", alias: "boneless legs" },
  { product_id: "cp-short-loin", alias: "bone-in loin" },
  { product_id: "cp-cap-on-rack", alias: "cap-on racks" },
];
const ctx = (over: Partial<CheckContext> = {}): CheckContext => ({
  location: "PCC #23 Kirkland", weekLabel: "week of INV 3006", voiceCheck: false, hasHistory: true, usual: new Map(), ...over,
});
const id = (said: string) => {
  const m = matchProduct(said, CATALOG, ALIASES);
  return "product" in m ? m.product.id : "choices" in m ? m.choices.map((p) => p.id) : null;
};

describe("matching spoken products", () => {
  it("knows Kathy's short names (12/5 test 2)", () => {
    expect(id("BI legs")).toBe("cp-bi-legs");
    expect(id("boneless legs")).toBe("cp-bls-legs");
    expect(id("BLS legs")).toBe("cp-bls-legs");
    expect(id("short loins")).toBe("cp-short-loin");
    expect(id("bone-in loin")).toBe("cp-short-loin");
    expect(id("cap-on racks")).toBe("cp-cap-on-rack");
    expect(id("cap on rack")).toBe("cp-cap-on-rack");
    expect(id("Le Trim")).toBe("cp-le-trim");
    expect(id("front shanks")).toBe("cp-front-shanks");
    expect(id("kidneys")).toBe("cp-kidney");
  });

  it("asks when several fit, and never guesses an unknown one", () => {
    expect(id("shanks")).toEqual(["cp-hind-shanks", "cp-front-shanks"]);
    expect(id("ground lamb")).toEqual(["cp-ground-1", "cp-ground-5"]);
    expect(id("HLK")).toEqual(["cp-heart", "cp-liver", "cp-kidney"]);
    expect(id("goat chops")).toBeNull();
    expect(id("old thing")).toBeNull();
  });
});

describe("check_order", () => {
  it("cleans up an order and reads it back", () => {
    const r = checkOrder(
      [
        { product: "cap-on racks", quantity: 6 },
        { product: "front shanks", quantity: "12", unit: "packs" },
        { product: "Le Trim", quantity: 20, unit: "pounds" },
      ],
      CATALOG, ALIASES, ctx(),
    );
    expect(r.ok).toBe(true);
    expect(r.lines).toEqual([
      { product_id: "cp-cap-on-rack", product: "Racks", qty: 6, unit: "each" },
      { product_id: "cp-front-shanks", product: "Front Shanks", qty: 12, unit: "pack" },
      { product_id: "cp-le-trim", product: "Le Trim", qty: 20, unit: "lb" },
    ]);
    expect(r.readback).toBe("For PCC #23 Kirkland, week of INV 3006: six Racks, twelve packs Front Shanks, twenty pounds Le Trim.");
    expect(r.problems).toEqual([]);
  });

  it("Le Trim of 25 lb is flagged; 20 lb is fine (12/5 test 3)", () => {
    const bad = checkOrder([{ product: "le trim", quantity: 25, unit: "lb" }], CATALOG, ALIASES, ctx());
    // Asked about, not refused (12/21/26).
    expect(bad.ok).toBe(true);
    expect(bad.questions[0]).toMatch(/ten-pound steps\. Twenty or thirty pounds, or is twenty-five right\?/);
    expect(checkOrder([{ product: "le trim", quantity: 20, unit: "lb" }], CATALOG, ALIASES, ctx()).ok).toBe(true);
  });

  it("50 where they usually order about 15 comes back with a question (12/5 test 4)", () => {
    const usual = new Map([["cp-front-shanks", 15]]);
    const r = checkOrder([{ product: "front shanks", quantity: 50 }], CATALOG, ALIASES, ctx({ usual }));
    expect(r.ok).toBe(true);
    expect(r.questions).toContain("Front Shanks: did they say fifty or fifteen?");
    // 15 when they usually order 15: nothing to ask.
    expect(checkOrder([{ product: "front shanks", quantity: 15 }], CATALOG, ALIASES, ctx({ usual })).questions).toEqual([]);
  });

  it("asks about amounts far from usual", () => {
    const usual = new Map([["cp-bi-legs", 4]]);
    expect(checkOrder([{ product: "BI legs", quantity: 13 + 1 }], CATALOG, ALIASES, ctx({ usual })).questions[0]).toMatch(/a lot more/);
    expect(checkOrder([{ product: "BI legs", quantity: 1 }], CATALOG, ALIASES, ctx({ usual })).questions[0]).toMatch(/a lot less/);
  });

  it("refuses units a product isn't sold in, part packs, and unknown products", () => {
    const r = checkOrder(
      [
        { product: "BI legs", quantity: 10, unit: "pounds" },
        { product: "front shanks", quantity: 2.5, unit: "packs" },
        { product: "goat chops", quantity: 3 },
        { product: "racks", quantity: 0 },
        { product: "racks", quantity: 2, unit: "bushels" },
      ],
      CATALOG, ALIASES, ctx(),
    );
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual([
      "bone-in Legs comes in pieces, not pounds.",
      "Front Shanks: whole packs only, not 2.5.",
      `I don't know the product "goat chops". Ask what it is, or leave it out.`,
      "How much Racks? The amount wasn't a number.",
      `"bushels" isn't a unit Racks is sold in.`,
    ]);
  });

  it("takes a product's other unit, and asks single pieces or packs", () => {
    const r = checkOrder([{ product: "BNLS shoulder", quantity: 40, unit: "lb" }, { product: "hind shanks", quantity: 6, unit: "each" }], CATALOG, ALIASES, ctx());
    expect(r.ok).toBe(true);
    expect(r.lines.map((l) => l.unit)).toEqual(["lb", "each"]);
    expect(r.questions).toContain("Is that six single Hind Shanks, or six packs?");
  });

  it("flags a new location and customers Kathy checks herself", () => {
    const r = checkOrder([{ product: "racks", quantity: 2 }], CATALOG, ALIASES, ctx({ location: "Emerson", hasHistory: false, voiceCheck: true }));
    expect(r.questions).toEqual([
      "Emerson hasn't ordered before. Make sure it's the right store.",
      "Kathy checks Emerson's orders herself. Tell the caller, and leave her a note with flag_for_kathy.",
    ]);
  });

  it("adds up a product said twice", () => {
    const r = checkOrder([{ product: "racks", quantity: 2 }, { product: "cap on racks", quantity: 3 }], CATALOG, ALIASES, ctx());
    expect(r.lines).toEqual([{ product_id: "cp-cap-on-rack", product: "Racks", qty: 5, unit: "each" }]);
    expect(r.questions[0]).toMatch(/said twice/);
  });

  it("refuses an empty order", () => {
    expect(checkOrder([], CATALOG, ALIASES, ctx())).toMatchObject({ ok: false, problems: ["No products were given."] });
  });
});

describe("helpers", () => {
  it("pairs fifteen and fifty", () => {
    expect(misheardPair(15)).toBe(50);
    expect(misheardPair(50)).toBe(15);
    expect(misheardPair(12)).toBeNull();
    expect(misheardPair(55)).toBeNull();
  });
  it("works out the usual amount in the product's own unit", () => {
    const u = usualAmounts(
      [
        { product_id: "cp-front-shanks", qty: 12, unit: null },
        { product_id: "cp-front-shanks", qty: 16, unit: null },
        { product_id: "cp-front-shanks", qty: 28, unit: "each" },
        { product_id: "cp-bls-shoulder", qty: 20, unit: "lb" },
      ],
      CATALOG,
    );
    expect(u.get("cp-front-shanks")).toBe(14);
    expect(u.get("cp-bls-shoulder")).toBe(5);
  });
});

describe("spoken names (Setup > Products, 12/14/26)", () => {
  const cat = CATALOG.map((p) => (p.id === "cp-bls-legs" ? { ...p, spoken_name: "Boneless Legs" } : p));
  it("reads back the spoken name when it's set, and the name with abbreviations said in full when it isn't", () => {
    const r = checkOrder(
      [
        { product: "BNLS Legs", quantity: 4 },
        { product: "BI Legs", quantity: 2 },
        { product: "Chops 4 pk", quantity: 3 },
      ],
      cat,
      [],
      ctx(),
    );
    expect(r.readback).toBe("For PCC #23 Kirkland, week of INV 3006: four Boneless Legs, two bone-in Legs, three packs Chops 4-pack.");
    expect(r.lines.map((l) => l.product)).toEqual(["BNLS Legs", "BI Legs", "Chops 4 pk"]);
  });
  it("hears the spoken name too", () => {
    const m = matchProduct("Boneless Legs", cat, []);
    expect("product" in m && m.product.id).toBe("cp-bls-legs");
  });
  it("says AO as H-out, as Lucas gave it", () => {
    expect(sayProduct({ name: "AO Legs", spoken_name: "" })).toBe("H-out Legs");
    expect(sayProduct({ name: "AO Legs", spoken_name: "  Hind Legs " })).toBe("Hind Legs");
  });
});

describe("Pet Mix is Organ Grind (12/28/26)", () => {
  const cat: CatalogProduct[] = [
    ...CATALOG,
    P("cp-pet", "Pet Mix", "lb", { active: false }),
    P("og", "Organ Grind", "lb", { alt_unit: "each", lb_per_unit: 18 }),
  ];
  const names: Alias[] = [...ALIASES, { product_id: "og", alias: "Pet Mix" }, { product_id: "og", alias: "Petmix" }];
  it("said by the old name, it's saved and read back as Organ Grind", () => {
    for (const s of ["Pet Mix", "pet mix", "petmix", "Organ Grind"]) {
      const r = checkOrder([{ product: s, quantity: 18, unit: "pounds" }], cat, names, ctx());
      expect(r.problems).toEqual([]);
      expect(r.lines).toEqual([{ product_id: "og", product: "Organ Grind", qty: 18, unit: "lb" }]);
      expect(r.readback).toMatch(/Organ Grind/);
      expect(r.readback).not.toMatch(/pet/i);
    }
  });
});

describe("ground lamb by the case (12/22/26)", () => {
  const cat: CatalogProduct[] = [
    P("g1", "Ground Lamb 1 lb", "pack", { lb_per_unit: 1, spoken_name: "one-pound Ground Lamb", hide_from_orders: true }),
    P("g1-18", "Ground Lamb 1 lb, 18 lb case", "case", { lb_per_unit: 18, case_of: "g1", spoken_name: "one-pound Ground Lamb, 18-pound case" }),
    P("g1-36", "Ground Lamb 1 lb, 36 lb case", "case", { lb_per_unit: 36, case_of: "g1", spoken_name: "one-pound Ground Lamb, 36-pound case" }),
    P("g5", "Ground Lamb 5 lb", "pack", { alt_unit: "lb", lb_per_unit: 5, spoken_name: "five-pound Ground Lamb", hide_from_orders: true }),
    P("g5-30", "Ground Lamb 5 lb, 30 lb case", "case", { lb_per_unit: 30, case_of: "g5", spoken_name: "five-pound Ground Lamb, 30-pound case" }),
    P("whole", "BI Legs", "each"),
  ];
  const find = (said: string) => {
    const m = matchProduct(said, cat, []);
    return "product" in m ? m.product.id : "choices" in m ? m.choices.map((p) => p.id) : null;
  };
  const check = (product: string, quantity: number, unit?: string) => checkOrder([{ product, quantity, unit }], cat, [], ctx());

  it("matches the case however it's said; asks when the size isn't", () => {
    for (const s of ["Ground Lamb 1 lb, 36 lb case", "36-pound case of ground lamb", "thirty-six pound ground lamb", "one-pound ground lamb, 36 pound cases"]) expect(find(s)).toBe("g1-36");
    expect(find("18 lb ground lamb")).toBe("g1-18");
    for (const s of ["five pound ground lamb", "5 lb ground lamb", "30 pound case of five-pound ground lamb"]) expect(find(s)).toBe("g5-30");
    expect(find("one pound ground lamb")).toEqual(["g1-18", "g1-36"]);
    expect(find("ground lamb")).toEqual(["g1-18", "g1-36", "g5-30"]);
  });

  it("3 cases is 3 cases; pounds and packs become whole cases", () => {
    const three = check("36-pound case of ground lamb", 3, "cases");
    expect(three).toMatchObject({ ok: true, lines: [{ product_id: "g1-36", qty: 3, unit: "case" }] });
    expect(three.readback).toContain("three cases one-pound Ground Lamb, 36-pound case");
    expect(check("five-pound ground lamb", 30, "lb").lines).toMatchObject([{ product_id: "g5-30", qty: 1, unit: "case" }]);
    expect(check("five-pound ground lamb", 60, "lb").lines).toMatchObject([{ product_id: "g5-30", qty: 2, unit: "case" }]);
    expect(check("five-pound ground lamb", 12, "packs").lines).toMatchObject([{ product_id: "g5-30", qty: 2, unit: "case" }]);
  });

  it("not a whole number of cases: asks, saves nothing", () => {
    const r = check("five-pound ground lamb", 40, "lb");
    expect(r.ok).toBe(false);
    expect(r.problems[0]).toMatch(/whole cases.*Ask: one or two cases\?/);
  });
});
