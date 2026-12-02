import { describe, expect, test } from "vitest";
import {
  defaultShipDate,
  destination,
  isSharedShipKey,
  legShipDate,
  moveItem,
  normalizeShipKey,
  routeIdFor,
  routeLine,
  routeOfParty,
  routeShipDate,
  shipDayWords,
  shipKeyFor,
  shipToFor,
  type Route,
  type RouteLeg,
} from "./routes";

const WEEK = "2026-11-30"; // packing Monday, week 3005
const leg = (n: number, party: string, extra: Partial<RouteLeg> = {}): RouteLeg => ({
  id: `l${n}`,
  route_id: "r",
  leg_no: n,
  to_party_id: party,
  role: "carrier",
  ship_weekday: null,
  ship_days_after: null,
  freight_category_id: null,
  note: "",
  ...extra,
});
const route = (id: string, legs: RouteLeg[], extra: Partial<Route> = {}): Route => ({
  id,
  name: id,
  code: "",
  short_name: "",
  color: "#3B5E27",
  sort: 0,
  active: true,
  note: "",
  legs,
  ...extra,
});

const plymouth = route("plymouth", [
  leg(3, "plymouth-poultry", { role: "distributor" }),
  leg(1, "heritage", { role: "cross_dock", ship_weekday: "Tuesday" }),
  leg(2, "peterson", { ship_weekday: "Tuesday" }),
]);

describe("dates", () => {
  test("a leg's ship day: weekday or days after packing", () => {
    expect(legShipDate({ ship_weekday: "Tuesday", ship_days_after: null }, WEEK)).toBe("2026-12-01");
    expect(legShipDate({ ship_weekday: "Monday", ship_days_after: null }, WEEK)).toBe("2026-11-30");
    expect(legShipDate({ ship_weekday: null, ship_days_after: 2 }, WEEK)).toBe("2026-12-02");
    expect(legShipDate({ ship_weekday: null, ship_days_after: null }, WEEK)).toBeNull();
  });
  test("the route ships on its first leg's day (Tue Dec 1 for week 3005)", () => {
    expect(routeShipDate(plymouth, WEEK)).toBe("2026-12-01");
    expect(routeShipDate(route("x", [leg(1, "a"), leg(2, "b", { ship_days_after: 3 })]), WEEK)).toBe("2026-12-03");
    expect(routeShipDate(route("x", [leg(1, "a")]), WEEK)).toBeNull();
  });
  test("a new pallet's ship date: the route's, else the Tuesday after packing", () => {
    expect(defaultShipDate(route("x", [leg(1, "a", { ship_weekday: "Wednesday" })]), WEEK)).toBe("2026-12-02");
    expect(defaultShipDate(route("x", []), WEEK)).toBe("2026-12-01");
    expect(defaultShipDate(null, WEEK)).toBe("2026-12-01");
  });
  test("ship day in words", () => {
    expect(shipDayWords({ ship_weekday: "Tuesday", ship_days_after: null })).toBe("Tuesday");
    expect(shipDayWords({ ship_weekday: null, ship_days_after: 1 })).toBe("1 day after packing");
    expect(shipDayWords({ ship_weekday: null, ship_days_after: 0 })).toBe("Packing day");
  });
});

describe("a location's route", () => {
  const customers = new Map<string, { route_id: string | null; parent_customer_id: string | null }>([
    ["pcc", { route_id: null, parent_customer_id: null }],
    ["kirkland", { route_id: "plymouth", parent_customer_id: "pcc" }],
    ["bothell", { route_id: null, parent_customer_id: "pcc" }],
    ["emerson", { route_id: null, parent_customer_id: null }],
  ]);
  test("its own default", () => {
    expect(routeIdFor("kirkland", customers)).toBe("plymouth");
    expect(routeIdFor("emerson", customers)).toBeNull();
  });
  test("a store with none uses its chain's", () => {
    const withChain = new Map(customers);
    withChain.set("pcc", { route_id: "plymouth", parent_customer_id: null });
    expect(routeIdFor("bothell", withChain)).toBe("plymouth");
  });
  test("this week's change wins, Direct included", () => {
    expect(routeIdFor("emerson", customers, [{ customer_id: "emerson", route_id: "corfini", note: "with Newport" }])).toBe("corfini");
    expect(routeIdFor("kirkland", customers, [{ customer_id: "kirkland", route_id: null, note: "UVL truck" }])).toBeNull();
  });
});

describe("shipment keys", () => {
  test("by route, or the location for Direct", () => {
    expect(shipKeyFor("kirkland", "plymouth")).toBe("route:plymouth");
    expect(shipKeyFor("emerson", null)).toBe("customer:emerson");
    expect(isSharedShipKey("route:plymouth")).toBe(true);
    expect(isSharedShipKey("point:x")).toBe(true);
    expect(isSharedShipKey("customer:emerson")).toBe(false);
  });
  test("a shipment from before routes goes on the route ending at its distributor", () => {
    const corfini = route("corfini", [leg(1, "corfini-gourmet")], { sort: 2 });
    const routeOf = routeOfParty([corfini, { ...plymouth, sort: 1 }]);
    expect(destination(plymouth)).toBe("plymouth-poultry");
    expect(normalizeShipKey("point:plymouth-poultry", routeOf)).toBe("route:plymouth");
    expect(normalizeShipKey("point:corfini-gourmet", routeOf)).toBe("route:corfini");
    expect(normalizeShipKey("point:unknown", routeOf)).toBe("point:unknown");
    expect(normalizeShipKey("customer:emerson", routeOf)).toBe("customer:emerson");
  });
  test("an active route is chosen over an inactive one ending at the same party", () => {
    const old = route("old", [leg(1, "plymouth-poultry")], { sort: 0, active: false });
    expect(routeOfParty([old, plymouth]).get("plymouth-poultry")).toBe("plymouth");
  });
  test("start_pallet's ship-to", () => {
    expect(shipToFor("route:r1")).toEqual({ ship_to_customer_id: null, ship_to_point_id: null, route_id: "r1" });
    expect(shipToFor("point:p1")).toEqual({ ship_to_customer_id: null, ship_to_point_id: "p1", route_id: null });
    expect(shipToFor("customer:c1")).toEqual({ ship_to_customer_id: "c1", ship_to_point_id: null, route_id: null });
  });
});

test("the route in one line, legs in order", () => {
  const names: Record<string, string> = { heritage: "Heritage", peterson: "Peterson", "plymouth-poultry": "Plymouth Poultry" };
  expect(routeLine(plymouth, (id) => names[id])).toBe("Heritage → Peterson → Plymouth Poultry");
});

test("moving a leg up, down, or by dragging", () => {
  expect(moveItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
  expect(moveItem(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
  expect(moveItem(["a", "b", "c"], 0, 5)).toEqual(["a", "b", "c"]);
});
