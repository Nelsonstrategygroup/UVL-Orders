"use client";

// Setup > Routes (Lucas, 12/2/26; replaces Ships to). A route is a name and
// legs in order (each to a party: a cross dock, a carrier, a distributor, on
// a ship day). Freight rates and which locations they cover live in P&L
// Setup only (Lucas, 12/8/26: freight isn't tied to routes). Locations
// show as cards under their route; drag a card to another route, or use its
// Route list (phones). Legs reorder by drag and drop, or with ▲ ▼ (phones and
// keyboards). Parties: the companies, with their roles and contacts. Every
// change is in the audit log; admins see the latest here.

import { useCallback, useState, type DragEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getDb } from "@/components/data/StaffData";
import { useLive } from "@/components/data/useLive";
import { useToast } from "@/components/Toast";
import { DISTRIBUTOR_COLORS } from "@/lib/calc/distributorColors";
import {
  LEG_ROLES,
  moveItem,
  PARTY_ROLES,
  ROLE_WORDS,
  routeLine,
  shipDayWords,
  WEEKDAYS,
  type PartyRole,
  type Route,
  type RouteLeg,
} from "@/lib/calc/routes";
import { ago } from "@/lib/dates";
import {
  addLeg,
  addParty,
  addPartyContact,
  addRoute,
  deleteLeg,
  deletePartyContact,
  loadRoutes,
  setDefaultRoute,
  setLegOrder,
  setPartyRole,
  updateLeg,
  updateParty,
  updatePartyContact,
  updateRoute,
  loadPartyDocuments,
  setPartyDocument,
  type Party,
  type PartyDocRow,
} from "@/lib/db/routes";
import { DOC_TICKS, isCustomerDoc, partyGets, TICK_WORDS, type DocTick } from "@/lib/calc/shippingDocs";

type Loc = { id: string; name: string; active: boolean; parent_customer_id: string | null; route_id: string | null; delivery_day: string | null };
type Change = { id: number; table_name: string; action: string; at: string; who: string; what: string };

type Data = { parties: Party[]; routes: Route[]; locs: Loc[]; changes: Change[] | null; docs: PartyDocRow[] };

const TABLE_WORDS: Record<string, string> = {
  routes: "Route",
  route_legs: "Leg",
  parties: "Party",
  party_roles: "Role",
  party_contacts: "Contact",
  customers: "Location",
  week_routes: "This week's route",
  party_documents: "Documents they get",
};

async function load(db: SupabaseClient, isAdmin: boolean): Promise<Data> {
  const [rd, locs, changes, custChanges, docs] = await Promise.all([
    loadRoutes(db),
    db.from("customers").select("id, name, active, parent_customer_id, route_id, delivery_day").order("name"),
    isAdmin
      ? db
          .from("audit_log")
          .select("id, table_name, action, at, user_id, old_data, new_data")
          .in("table_name", ["routes", "route_legs", "parties", "party_roles", "party_contacts", "week_routes", "party_documents"])
          .order("id", { ascending: false })
          .limit(15)
      : Promise.resolve({ data: null, error: null }),
    // A location's default route: customer updates where route_id changed.
    isAdmin
      ? db
          .from("audit_log")
          .select("id, table_name, action, at, user_id, old_data, new_data")
          .eq("table_name", "customers")
          .eq("action", "update")
          .order("id", { ascending: false })
          .limit(200)
      : Promise.resolve({ data: null, error: null }),
    // Before its migration, no ticks: everyone gets the usual documents.
    loadPartyDocuments(db).catch(() => [] as PartyDocRow[]),
  ]);
  if (locs.error) throw new Error(locs.error.message);
  let list: Change[] | null = null;
  if (changes.data) {
    type AuditRow = { id: number; table_name: string; action: string; at: string; user_id: string | null; old_data: Record<string, unknown> | null; new_data: Record<string, unknown> | null };
    const routeNames = new Map(rd.routes.map((r) => [r.id, r.name]));
    const moved = ((custChanges.data ?? []) as AuditRow[])
      .filter((r) => (r.old_data?.route_id ?? null) !== (r.new_data?.route_id ?? null))
      .map((r) => ({
        ...r,
        old_data: { name: r.old_data?.name, route: routeNames.get(String(r.old_data?.route_id)) ?? "Direct" },
        new_data: { name: r.new_data?.name, route: routeNames.get(String(r.new_data?.route_id)) ?? "Direct" },
      }));
    const rows = [...(changes.data as AuditRow[]), ...moved].sort((a, b) => b.id - a.id).slice(0, 20) as { id: number; table_name: string; action: string; at: string; user_id: string | null; old_data: Record<string, unknown> | null; new_data: Record<string, unknown> | null }[];
    const ids = [...new Set(rows.map((r) => r.user_id).filter(Boolean))] as string[];
    const people = ids.length ? await db.from("profiles").select("id, display_name").in("id", ids) : { data: [] };
    const names = new Map(((people.data ?? []) as { id: string; display_name: string }[]).map((p) => [p.id, p.display_name]));
    list = rows.map((r) => ({
      id: r.id,
      table_name: r.table_name,
      action: r.action,
      at: r.at,
      who: r.user_id ? (names.get(r.user_id) ?? "Someone") : "Setup",
      what: r.table_name === "customers" ? `${String(r.new_data?.name ?? "")}: ${String(r.old_data?.route)} → ${String(r.new_data?.route)}` : changeWords(r.old_data, r.new_data),
    }));
  }
  return { ...rd, locs: (locs.data ?? []) as Loc[], changes: list, docs };
}

/** "name: Plymouth → Plymouth route" for an update; the name for an add or delete. */
function changeWords(oldRow: Record<string, unknown> | null, newRow: Record<string, unknown> | null): string {
  const skip = new Set(["updated_at", "created_at", "created_by", "id"]);
  if (oldRow && newRow) {
    const diffs = Object.keys(newRow)
      .filter((k) => !skip.has(k) && JSON.stringify(oldRow[k]) !== JSON.stringify(newRow[k]))
      .map((k) => `${k.replace(/_/g, " ")}: ${short(oldRow[k])} → ${short(newRow[k])}`);
    return diffs.join("; ");
  }
  const row = newRow ?? oldRow ?? {};
  return String(row.name ?? row.role ?? row.note ?? "");
}
const short = (v: unknown) => (v == null || v === "" ? "blank" : String(v).length > 40 ? `${String(v).slice(0, 37)}...` : String(v));

export default function RoutesSetup({ canEdit, isAdmin }: { canEdit: boolean; isAdmin: boolean }) {
  const db = getDb();
  const toast = useToast();
  const loader = useCallback((d: SupabaseClient) => load(d, isAdmin), [isAdmin]);
  const { data, refresh, error } = useLive("setup-routes", loader, ["routes", "route_legs", "parties", "party_roles", "party_contacts", "customers", "party_documents"]);
  const [newRoute, setNewRoute] = useState("");
  const [dragOver, setDragOver] = useState<string | null>(null);

  if (error) return <p className="small">Couldn&apos;t load routes: {error}</p>;
  if (!data) return <p className="small muted">Loading...</p>;

  const after = (ok: string) => (err: string | null) => {
    toast(err ? `Couldn't save: ${err}` : ok);
    refresh();
  };
  const partyName = (id: string) => data.parties.find((p) => p.id === id)?.name ?? "Party";
  const byId = new Map(data.locs.map((l) => [l.id, l]));
  const hasStores = new Set(data.locs.map((l) => l.parent_customer_id).filter(Boolean) as string[]);
  // Locations that get boxes: stores, and customers with no stores.
  const locations = data.locs.filter((l) => l.active && !hasStores.has(l.id));
  const routeName = (id: string | null) => (id ? (data.routes.find((r) => r.id === id)?.name ?? "Route") : "Direct");

  /** Cards in a column: a chain's stores together, everyone else on their own. */
  const cardsFor = (routeId: string | null) => {
    const here = locations.filter((l) => (l.route_id ?? null) === routeId);
    const chains = new Map<string, Loc[]>();
    const singles: Loc[] = [];
    for (const l of here) {
      if (l.parent_customer_id) chains.set(l.parent_customer_id, [...(chains.get(l.parent_customer_id) ?? []), l]);
      else singles.push(l);
    }
    return [
      ...[...chains.entries()].map(([chainId, stores]) => ({ key: `chain:${chainId}:${routeId}`, name: byId.get(chainId)?.name ?? "Chain", stores, chainId })),
      ...singles.map((l) => ({ key: l.id, name: l.name, stores: [l], chainId: null as string | null })),
    ].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  };

  const move = (ids: string[], routeId: string | null) => {
    if (!canEdit) return;
    void setDefaultRoute(db, ids, routeId).then(after(`${ids.length === 1 ? (byId.get(ids[0])?.name ?? "Location") : `${ids.length} locations`} now ${routeId ? `on ${routeName(routeId)}` : "Direct"}`));
  };
  const onDropLocs = (routeId: string | null) => (e: DragEvent) => {
    e.preventDefault();
    setDragOver(null);
    const raw = e.dataTransfer.getData("text/uvl-locations");
    if (raw) move(JSON.parse(raw) as string[], routeId);
  };
  const dropZone = (key: string, routeId: string | null) =>
    canEdit
      ? {
          onDragOver: (e: DragEvent) => {
            if (e.dataTransfer.types.includes("text/uvl-locations")) {
              e.preventDefault();
              setDragOver(key);
            }
          },
          onDragLeave: () => setDragOver((k) => (k === key ? null : k)),
          onDrop: onDropLocs(routeId),
        }
      : {};

  const column = (routeId: string | null) => {
    const cards = cardsFor(routeId);
    const key = routeId ?? "direct";
    return (
      <div
        className={`mt-2 grid min-h-[64px] gap-2 rounded-lg border-2 border-dashed p-2 ${dragOver === key ? "border-forest bg-[#eef4ea]" : "border-line"}`}
        aria-label={`Locations on ${routeName(routeId)}`}
        {...dropZone(key, routeId)}
      >
        {cards.length === 0 && <p className="small muted m-0">{canEdit ? "Drag a location here, or pick this route on its card." : "No locations."}</p>}
        {cards.map((c) => (
          <LocCard
            key={c.key}
            name={c.name}
            stores={c.stores}
            chainDay={c.chainId ? (byId.get(c.chainId)?.delivery_day ?? null) : null}
            routes={data.routes}
            routeId={routeId}
            canEdit={canEdit}
            onMove={move}
          />
        ))}
      </div>
    );
  };

  return (
    <>
      <h3 className="mt-0">Routes</h3>
      <p className="small muted mt-0">
        How boxes travel. Each leg goes to a cross dock, a carrier or a distributor, in order, on its ship day. A location with no
        route ships Direct.
      </p>

      <div className="grid gap-4">
        {data.routes.map((r) => (
          <RoutePanel
            key={r.id}
            route={r}
            parties={data.parties}
            canEdit={canEdit}
            partyName={partyName}
            after={after}
            locations={column(r.id)}
          />
        ))}

        <section className="rounded-lg border border-line p-3">
          <h4 className="m-0">Direct</h4>
          <p className="small muted m-0">Their own shipment, no route (Emerson, McClendons, Seven Feathers). Delivery day as set on each customer.</p>
          {column(null)}
        </section>
      </div>

      {canEdit && (
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newRoute.trim()) return;
            void addRoute(db, newRoute.trim(), (data.routes.at(-1)?.sort ?? 0) + 1).then((err) => {
              setNewRoute("");
              after("Route added")(err);
            });
          }}
        >
          <input className="field max-w-[22rem]" placeholder="New route's name" value={newRoute} onChange={(e) => setNewRoute(e.target.value)} />
          <button type="submit" className="btn ghost" disabled={!newRoute.trim()}>
            Add route
          </button>
        </form>
      )}

      <Parties parties={data.parties} canEdit={canEdit} after={after} routes={data.routes} docs={data.docs} locs={data.locs} />

      {data.changes && (
        <section className="mt-5">
          <h3>Recent changes</h3>
          {data.changes.length === 0 ? (
            <p className="small muted">None yet.</p>
          ) : (
            <table className="simple">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Who</th>
                  <th>What</th>
                </tr>
              </thead>
              <tbody>
                {data.changes.map((c) => (
                  <tr key={c.id}>
                    <td className="whitespace-nowrap">{ago(c.at)}</td>
                    <td>{c.who}</td>
                    <td>
                      {TABLE_WORDS[c.table_name] ?? c.table_name} {c.action === "insert" ? "added" : c.action === "delete" ? "removed" : "changed"}
                      {c.what ? <span className="small muted block">{c.what}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// One route: its details, legs (drag or ▲ ▼), and its locations.
// ---------------------------------------------------------------------------
function RoutePanel({
  route: r,
  parties,
  canEdit,
  partyName,
  after,
  locations,
}: {
  route: Route;
  parties: Party[];
  canEdit: boolean;
  partyName: (id: string) => string;
  after: (ok: string) => (err: string | null) => void;
  locations: React.ReactNode;
}) {
  const db = getDb();
  const [dragLeg, setDragLeg] = useState<number | null>(null);
  const [overLeg, setOverLeg] = useState<number | null>(null);
  const [addTo, setAddTo] = useState("");
  const legs = r.legs;
  const reorder = (from: number, to: number) => {
    const next = moveItem(legs, from, to);
    if (next === legs) return;
    void setLegOrder(
      db,
      r.id,
      next.map((l) => l.id),
    ).then(after("Legs reordered"));
  };
  const field = (key: "name" | "code" | "short_name", label: string, width: string) => (
    <label className="grid gap-1">
      <span className="lbl m-0">{label}</span>
      <input
        key={`${r.id}:${key}:${r[key]}`}
        className={`field ${width}`}
        defaultValue={r[key]}
        disabled={!canEdit}
        maxLength={key === "code" ? 5 : undefined}
        onBlur={(e) => {
          const v = key === "code" ? e.target.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "") : e.target.value.trim();
          if (key === "name" && !v) return;
          if (v !== r[key]) void updateRoute(db, r.id, { [key]: v }).then(after("Saved"));
        }}
      />
    </label>
  );
  const usable = parties.filter((p) => p.active && p.roles.some((x) => x.active && x.role !== "customer" && x.role !== "other"));

  return (
    <section className="rounded-lg border border-line p-3" style={{ borderLeft: `6px solid ${r.color}` }} aria-label={`Route ${r.name}`}>
      <div className="flex flex-wrap items-end gap-2">
        {field("name", "Route", "max-w-[14rem]")}
        {field("short_name", "Short name (pallet label)", "w-40!")}
        {field("code", "Code (bill of lading)", "w-24!")}
        <label className="flex min-h-[44px] items-center gap-2">
          <input type="checkbox" checked={r.active} disabled={!canEdit} onChange={(e) => void updateRoute(db, r.id, { active: e.target.checked }).then(after("Saved"))} />
          In use
        </label>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="lbl m-0">Color</span>
        {DISTRIBUTOR_COLORS.map((c) => (
          <button
            key={c.hex}
            type="button"
            className="swatch"
            style={{ background: c.hex }}
            aria-label={c.name}
            aria-pressed={r.color.toUpperCase() === c.hex.toUpperCase()}
            title={c.name}
            disabled={!canEdit}
            onClick={() => void updateRoute(db, r.id, { color: c.hex }).then(after("Saved"))}
          />
        ))}
      </div>

      <p className="mt-3 mb-1">
        <b>Ship-from</b> → {legs.length ? routeLine(r, partyName) : <span className="muted">no legs yet</span>} → <b>location</b>
      </p>
      <table className="simple">
        <thead>
          <tr>
            <th aria-label="Move" />
            <th>Leg</th>
            <th>To</th>
            <th>As</th>
            <th>Ships</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {legs.map((l, i) => (
            <tr
              key={l.id}
              draggable={canEdit}
              onDragStart={(e) => {
                setDragLeg(i);
                e.dataTransfer.setData("text/uvl-leg", String(i));
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                if (dragLeg != null) {
                  e.preventDefault();
                  setOverLeg(i);
                }
              }}
              onDragEnd={() => {
                setDragLeg(null);
                setOverLeg(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragLeg != null) reorder(dragLeg, i);
                setDragLeg(null);
                setOverLeg(null);
              }}
              className={overLeg === i && dragLeg !== i ? "bg-[#eef4ea]" : ""}
            >
              <td className={canEdit ? "cursor-grab select-none text-xl" : ""} title={canEdit ? "Drag to reorder" : undefined} aria-hidden>
                {canEdit ? "⠿" : ""}
              </td>
              <td>{i + 1}</td>
              <td>
                {canEdit ? (
                  <select
                    className="field w-auto!"
                    aria-label={`Leg ${i + 1} goes to`}
                    value={l.to_party_id}
                    onChange={(e) => void updateLeg(db, l.id, { to_party_id: e.target.value }).then(after("Saved"))}
                  >
                    {[...usable, ...parties.filter((p) => p.id === l.to_party_id && !usable.includes(p))].map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  partyName(l.to_party_id)
                )}
              </td>
              <td>
                {canEdit ? (
                  <select
                    className="field w-auto!"
                    aria-label={`Leg ${i + 1} role`}
                    value={l.role}
                    onChange={(e) => void updateLeg(db, l.id, { role: e.target.value as RouteLeg["role"] }).then(after("Saved"))}
                  >
                    {LEG_ROLES.map((x) => (
                      <option key={x} value={x}>
                        {ROLE_WORDS[x]}
                      </option>
                    ))}
                  </select>
                ) : (
                  ROLE_WORDS[l.role]
                )}
              </td>
              <td>
                {canEdit ? (
                  <select
                    className="field w-auto!"
                    aria-label={`Leg ${i + 1} ship day`}
                    value={l.ship_days_after != null ? `d:${l.ship_days_after}` : (l.ship_weekday ?? "")}
                    onChange={(e) => {
                      const v = e.target.value;
                      const patch = v.startsWith("d:")
                        ? { ship_weekday: null, ship_days_after: Number(v.slice(2)) }
                        : { ship_weekday: (v || null) as RouteLeg["ship_weekday"], ship_days_after: null };
                      void updateLeg(db, l.id, patch).then(after("Saved"));
                    }}
                  >
                    <option value="">Not set</option>
                    {WEEKDAYS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                    {[0, 1, 2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={`d:${n}`}>
                        {shipDayWords({ ship_weekday: null, ship_days_after: n })}
                      </option>
                    ))}
                  </select>
                ) : (
                  shipDayWords(l) || "Not set"
                )}
              </td>
              <td className="whitespace-nowrap">
                {canEdit && (
                  <>
                    <button type="button" className="btn ghost px-3!" aria-label={`Move leg ${i + 1} up`} disabled={i === 0} onClick={() => reorder(i, i - 1)}>
                      ▲
                    </button>
                    <button
                      type="button"
                      className="btn ghost px-3!"
                      aria-label={`Move leg ${i + 1} down`}
                      disabled={i === legs.length - 1}
                      onClick={() => reorder(i, i + 1)}
                    >
                      ▼
                    </button>
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={() => {
                        if (window.confirm(`Remove leg ${i + 1} (${partyName(l.to_party_id)}) from ${r.name}?`)) void deleteLeg(db, r, l.id).then(after("Leg removed"));
                      }}
                    >
                      Remove
                    </button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {canEdit && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="grid gap-1">
            <span className="lbl m-0">Add a leg to</span>
            <select className="field w-auto!" value={addTo} onChange={(e) => setAddTo(e.target.value)}>
              <option value="">Pick a company</option>
              {usable.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn ghost"
            disabled={!addTo}
            onClick={() => {
              const p = parties.find((x) => x.id === addTo);
              const role = (LEG_ROLES.find((x) => p?.roles.some((y) => y.role === x && y.active)) ?? "carrier") as RouteLeg["role"];
              void addLeg(db, r.id, legs.length + 1, addTo, role).then((err) => {
                setAddTo("");
                after("Leg added")(err);
              });
            }}
          >
            Add leg
          </button>
          {usable.length === 0 && <span className="small muted">Add a carrier, cross dock or distributor under Companies first.</span>}
        </div>
      )}

      <h4 className="mt-3 mb-0">Locations on {r.name}</h4>
      {locations}
    </section>
  );
}

// ---------------------------------------------------------------------------
// A location card (a chain's stores on one card).
// ---------------------------------------------------------------------------
function LocCard({
  name,
  stores,
  chainDay,
  routes,
  routeId,
  canEdit,
  onMove,
}: {
  name: string;
  stores: Loc[];
  chainDay: string | null;
  routes: Route[];
  routeId: string | null;
  canEdit: boolean;
  onMove: (ids: string[], routeId: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const chain = stores.length > 1 || stores[0]?.parent_customer_id != null;
  const ids = stores.map((s) => s.id);
  const day = (s: Loc) => s.delivery_day ?? chainDay;
  const days = [...new Set(stores.map(day))];
  const dayText = days.length === 1 ? (days[0] ? `Delivers ${days[0]}` : "No delivery day set") : "Delivery days differ";
  const picker = (forIds: string[], label: string) => (
    <select
      className="field w-auto!"
      aria-label={`Route for ${label}`}
      value={routeId ?? ""}
      disabled={!canEdit}
      onChange={(e) => onMove(forIds, e.target.value || null)}
    >
      <option value="">Direct</option>
      {routes
        .filter((r) => r.active || r.id === routeId)
        .map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
    </select>
  );
  return (
    <div
      className={`rounded-lg border border-line bg-white p-2 ${canEdit ? "cursor-grab" : ""}`}
      draggable={canEdit}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/uvl-locations", JSON.stringify(ids));
        e.dataTransfer.effectAllowed = "move";
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        {canEdit && (
          <span aria-hidden className="select-none text-lg text-muted">
            ⠿
          </span>
        )}
        <b>{chain ? `${name}: ${stores.length} ${stores.length === 1 ? "store" : "stores"}` : name}</b>
        <span className="small muted">{dayText}</span>
        <span className="ml-auto">{picker(ids, name)}</span>
      </div>
      {chain && (
        <>
          <button type="button" className="copy p-0 small" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? "Hide stores ▾" : "Show stores ▸"}
          </button>
          {open && (
            <ul className="m-0 mt-1 grid list-none gap-1 p-0">
              {stores.map((s) => (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center gap-2 rounded border border-line p-1"
                  draggable={canEdit}
                  onDragStart={(e) => {
                    e.stopPropagation();
                    e.dataTransfer.setData("text/uvl-locations", JSON.stringify([s.id]));
                  }}
                >
                  <span>{s.name}</span>
                  {s.delivery_day && <span className="small muted">Delivers {s.delivery_day}</span>}
                  <span className="ml-auto">{picker([s.id], s.name)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Companies (parties)
// ---------------------------------------------------------------------------
function Parties({
  parties,
  canEdit,
  after,
  routes,
  docs,
  locs,
}: {
  parties: Party[];
  canEdit: boolean;
  after: (ok: string) => (err: string | null) => void;
  routes: Route[];
  docs: PartyDocRow[];
  locs: Loc[];
}) {
  const db = getDb();
  const [name, setName] = useState("");
  const [role, setRole] = useState<PartyRole>("carrier");
  const [showInactive, setShowInactive] = useState(false);
  const onRoute = (id: string) => routes.filter((r) => r.legs.some((l) => l.to_party_id === id)).map((r) => r.name);
  const shown = parties.filter((p) => showInactive || p.active);
  const order = (p: Party) => (onRoute(p.id).length ? 0 : p.roles.some((r) => r.role === "customer" && r.active) ? 2 : 1);
  return (
    <section className="mt-5">
      <h3>Companies</h3>
      <p className="small muted mt-0">
        Customers, carriers, cross docks, distributors, and others billed for services. A company can have more than one role. Customer
        locations keep their own codes, bill-to and terms on the customer.
      </p>
      <label className="flex min-h-[44px] items-center gap-2 small">
        <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
        Show companies not in use
      </label>
      <ul className="m-0 grid list-none gap-2 p-0">
        {[...shown]
          .sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name))
          .map((p) => (
            <PartyRow key={p.id} p={p} canEdit={canEdit} after={after} routesOn={onRoute(p.id)} routes={routes} docs={docs} locs={locs} />
          ))}
      </ul>
      {canEdit && (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            void addParty(db, name.trim(), role).then((err) => {
              setName("");
              after("Company added")(err);
            });
          }}
        >
          <input className="field max-w-[18rem]" placeholder="New company's name" value={name} onChange={(e) => setName(e.target.value)} />
          <select className="field w-auto!" aria-label="Its role" value={role} onChange={(e) => setRole(e.target.value as PartyRole)}>
            {PARTY_ROLES.map((x) => (
              <option key={x} value={x}>
                {ROLE_WORDS[x]}
              </option>
            ))}
          </select>
          <button type="submit" className="btn ghost" disabled={!name.trim()}>
            Add company
          </button>
        </form>
      )}
    </section>
  );
}

function PartyRow({
  p,
  canEdit,
  after,
  routesOn,
  routes,
  docs,
  locs,
}: {
  p: Party;
  canEdit: boolean;
  after: (ok: string) => (err: string | null) => void;
  routesOn: string[];
  routes: Route[];
  docs: PartyDocRow[];
  locs: Loc[];
}) {
  const db = getDb();
  const save = (patch: Parameters<typeof updateParty>[2]) => void updateParty(db, p.id, patch).then(after("Saved"));
  const roleState = (r: PartyRole) => {
    const x = p.roles.find((y) => y.role === r);
    return x ? (x.active ? "on" : "inactive") : "off";
  };
  const roleWords = p.roles
    .map((r) => `${ROLE_WORDS[r.role]}${r.active ? "" : " (not in use)"}`)
    .join(", ");
  const text = (key: "name" | "short_name" | "code" | "vendor_number", label: string, width: string) => (
    <label className="grid gap-1">
      <span className="lbl m-0">{label}</span>
      <input
        key={`${p.id}:${key}:${p[key]}`}
        className={`field ${width}`}
        defaultValue={p[key]}
        disabled={!canEdit}
        maxLength={key === "code" ? 5 : undefined}
        onBlur={(e) => {
          const v = key === "code" ? e.target.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "") : e.target.value.trim();
          if (key === "name" && !v) return;
          if (v !== p[key]) save({ [key]: v });
        }}
      />
    </label>
  );
  return (
    <li>
      <details className="rounded-lg border border-line p-2">
        <summary className="flex min-h-[44px] cursor-pointer flex-wrap items-center gap-2">
          <b>{p.name}</b>
          {p.code && <span className="tag">{p.code}</span>}
          <span className="small muted">{roleWords || "No role"}</span>
          {routesOn.length > 0 && <span className="small muted">· on {routesOn.join(", ")}</span>}
          {!p.active && <span className="tag">Not in use</span>}
        </summary>
        <div className="mt-2 grid gap-3">
          <div className="flex flex-wrap items-end gap-2">
            {text("name", "Name", "max-w-[18rem]")}
            {text("short_name", "Short name", "w-40!")}
            {text("code", "Code", "w-24!")}
            <label className="flex min-h-[44px] items-center gap-2">
              <input type="checkbox" checked={p.active} disabled={!canEdit} onChange={(e) => save({ active: e.target.checked })} />
              In use
            </label>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            {PARTY_ROLES.map((r) => (
              <label key={r} className="grid gap-1">
                <span className="lbl m-0">{ROLE_WORDS[r]}</span>
                <select
                  className="field w-auto!"
                  value={roleState(r)}
                  disabled={!canEdit}
                  onChange={(e) => void setPartyRole(db, p.id, r, e.target.value as "on" | "inactive" | "off").then(after("Saved"))}
                >
                  <option value="off">No</option>
                  <option value="on">Yes</option>
                  <option value="inactive">Yes, not in use</option>
                </select>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-start gap-3">
            <label className="grid gap-1">
              <span className="lbl m-0">Address</span>
              <textarea
                key={`${p.id}:address:${p.address}`}
                className="field w-72!"
                rows={3}
                defaultValue={p.address}
                disabled={!canEdit}
                onBlur={(e) => e.target.value.trim() !== p.address && save({ address: e.target.value.trim() })}
              />
            </label>
            <label className="grid gap-1">
              <span className="lbl m-0">Email group (one address per line)</span>
              <textarea
                key={`${p.id}:emails:${p.email_group.join("|")}`}
                className="field w-72!"
                rows={3}
                defaultValue={p.email_group.join("\n")}
                disabled={!canEdit}
                onBlur={(e) => {
                  const list = e.target.value
                    .split(/[\n,;]+/)
                    .map((x) => x.trim())
                    .filter(Boolean);
                  if (list.join("|") !== p.email_group.join("|")) save({ email_group: list });
                }}
              />
            </label>
            <label className="grid gap-1">
              <span className="lbl m-0">Notes</span>
              <textarea
                key={`${p.id}:notes:${p.notes}`}
                className="field w-72!"
                rows={3}
                defaultValue={p.notes}
                disabled={!canEdit}
                onBlur={(e) => e.target.value.trim() !== p.notes && save({ notes: e.target.value.trim() })}
              />
            </label>
          </div>
          <PartyDocs partyId={p.id} canEdit={canEdit} after={after} routes={routes} docs={docs} locs={locs} />
          <div>
            <span className="lbl">Contacts</span>
            {p.contacts.length === 0 && <p className="small muted m-0">None yet.</p>}
            {p.contacts.map((c) => (
              <div key={c.id} className="mt-1 flex flex-wrap items-end gap-2">
                {(["name", "phone", "email"] as const).map((k) => (
                  <input
                    key={`${c.id}:${k}:${c[k]}`}
                    className="field w-56!"
                    aria-label={k === "name" ? "Contact name" : k === "phone" ? "Phone" : "Email"}
                    placeholder={k === "name" ? "Name" : k === "phone" ? "Phone" : "Email"}
                    inputMode={k === "phone" ? "tel" : k === "email" ? "email" : undefined}
                    defaultValue={c[k]}
                    disabled={!canEdit}
                    onBlur={(e) => e.target.value.trim() !== c[k] && void updatePartyContact(db, c.id, { [k]: e.target.value.trim() }).then(after("Saved"))}
                  />
                ))}
                {canEdit && (
                  <button type="button" className="btn ghost" onClick={() => void deletePartyContact(db, c.id).then(after("Contact removed"))}>
                    Remove
                  </button>
                )}
              </div>
            ))}
            {canEdit && (
              <button type="button" className="btn ghost mt-1" onClick={() => void addPartyContact(db, p.id, p.contacts.length + 1).then(after("Contact added"))}>
                Add contact
              </button>
            )}
          </div>
        </div>
      </details>
    </li>
  );
}

/**
 * The shipping documents a company gets (Office > Shipping documents), each
 * ticked by default as usual for its place on the routes. Invoices show
 * prices: ticking them asks why, and the reason is kept (12/2/26 price rule),
 * and whose, so one chain's invoices can go without everyone else's on the
 * route. The check-off sheet and the weight summary are always one customer's,
 * and are offered only for the last stop of a route (12/21/26, 12/22/26).
 */
function PartyDocs({
  partyId,
  canEdit,
  after,
  routes,
  docs,
  locs,
}: {
  partyId: string;
  canEdit: boolean;
  after: (ok: string) => (err: string | null) => void;
  routes: Route[];
  docs: PartyDocRow[];
  locs: Loc[];
}) {
  const db = getDb();
  const choices = docs.map((d) => ({ partyId: d.party_id, customerId: d.customer_id, kind: d.kind, gets: d.gets, reason: d.reason, onlyCustomerId: d.only_customer_id ?? null }));
  const [asking, setAsking] = useState<"invoices" | "check_off" | "weight_summary" | null>(null);
  const [reason, setReason] = useState("");
  const [whose, setWhose] = useState("");
  const state = (k: DocTick) => partyGets(partyId, k, { choices, routes });
  const invoices = state("invoices");
  const aboutOne = (["check_off", "weight_summary"] as const).map((k) => ({ k, ...state(k) })).filter((x) => x.gets);
  const save = (k: DocTick, gets: boolean, why = "", only: string | null = null) => void setPartyDocument(db, partyId, k, gets, why, only).then(after("Saved"));
  // The customers on its routes: a chain once, for all its stores.
  const mine = routes.filter((r) => r.active && r.legs.some((l) => l.to_party_id === partyId));
  const isLast = mine.some((r) => r.legs.reduce((a, b) => (b.leg_no > a.leg_no ? b : a)).to_party_id === partyId);
  const nameOf = (id: string | null) => locs.find((l) => l.id === id)?.name ?? "";
  const customers = [...new Set(locs.filter((l) => l.active && mine.some((r) => r.id === l.route_id)).map((l) => l.parent_customer_id ?? l.id))]
    .map((id) => ({ id, name: nameOf(id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const ready = !!whose && (asking !== "invoices" || !!reason.trim());
  const close = () => {
    setAsking(null);
    setReason("");
    setWhose("");
  };
  return (
    <div>
      <span className="lbl">Shipping documents they get</span>
      <div className="flex flex-wrap gap-x-4">
        {DOC_TICKS.filter((k) => !isCustomerDoc(k) || isLast || state(k).gets).map((k) => (
          <label key={k} className="flex min-h-[44px] items-center gap-2">
            <input
              type="checkbox"
              checked={state(k).gets || asking === k}
              disabled={!canEdit}
              onChange={(e) => {
                if (k !== "invoices" && !isCustomerDoc(k)) return save(k, e.target.checked);
                close();
                if (e.target.checked) return setAsking(k);
                save(k, false);
              }}
            />
            {TICK_WORDS[k]}
          </label>
        ))}
      </div>
      {invoices.gets && asking !== "invoices" && (
        <p className="small muted m-0">
          Gets {invoices.onlyCustomerId ? `only ${nameOf(invoices.onlyCustomerId)}` : "every location's"} invoices because: {invoices.reason}
        </p>
      )}
      {aboutOne.map(
        (x) =>
          asking !== x.k && (
            <p key={x.k} className="small muted m-0">
              {x.k === "check_off" ? "Check-off sheet" : "Weight summary"} for: {nameOf(x.onlyCustomerId)}
            </p>
          ),
      )}
      {asking && (
        <form
          className="mt-1 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ready) return;
            save(asking, true, asking === "invoices" ? reason : "", whose === "all" ? null : whose);
            close();
          }}
        >
          <label className="grid gap-1">
            <span className="lbl m-0">{asking === "invoices" ? "Whose invoices?" : "Whose weights?"}</span>
            <select className="field w-auto!" value={whose} onChange={(e) => setWhose(e.target.value)} autoFocus>
              <option value="">Choose</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              {asking === "invoices" && <option value="all">Every location on its routes</option>}
            </select>
          </label>
          {asking === "invoices" && (
            <label className="grid gap-1">
              <span className="lbl m-0">Invoices show prices. Why does this company get them?</span>
              <input className="field w-96!" value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
          )}
          <button type="submit" className="btn" disabled={!ready}>
            Save
          </button>
          <button type="button" className="btn ghost" onClick={close}>
            Cancel
          </button>
        </form>
      )}
    </div>
  );
}
