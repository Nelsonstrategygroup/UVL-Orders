"use client";

// This week's routes (Lucas, 12/2/26): each location ordering this week, the
// route it rides (its default from Setup > Routes, or this week's change),
// and "Change for this week" with a note. Saved straight away, so it needs
// signal; Scan boxes picks up the change when Packing reloads. Pallets
// already started keep their route.

import { useState } from "react";
import { getDb } from "@/components/data/db";
import type { PackingBundle } from "@/components/offline/usePackingBundle";
import { useToast } from "@/components/Toast";
import { setWeekRoute } from "@/lib/db/routes";

export default function WeekRoutes({
  week,
  data,
  canChange,
  onSaved,
}: {
  week: string;
  data: PackingBundle;
  canChange: boolean;
  onSaved: () => void;
}) {
  const toast = useToast();
  const p = data.packing;
  const [editing, setEditing] = useState<string | null>(null);
  const [routeId, setRouteId] = useState<string>("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  // Before routes are set up (or a copy kept before 12/2/26): nothing to show.
  if (!p.routes || !p.orders.length) return null;

  const routes = p.routes;
  const name = (id: string | null | undefined) => (id ? (routes.find((r) => r.id === id)?.name ?? "Route") : "Direct");
  const changes = new Map((p.weekRoutes ?? []).map((w) => [w.customer_id, w]));
  const groups = new Map<string, typeof p.orders>();
  for (const o of p.orders) {
    const k = o.routeId ?? "";
    groups.set(k, [...(groups.get(k) ?? []), o]);
  }
  const order = [...routes.map((r) => r.id), ""].filter((k) => groups.has(k));

  const save = async (customerId: string, change: { routeId: string | null; note: string } | null) => {
    setSaving(true);
    const err = await setWeekRoute(getDb(), week, customerId, change);
    setSaving(false);
    if (err) return toast(/fetch|network/i.test(err) ? "This needs signal. Try again with signal." : `Couldn't save: ${err}`);
    toast(change ? "Changed for this week" : "Back to its usual route");
    setEditing(null);
    onSaved();
  };

  return (
    <details className="panel mt-3">
      <summary className="flex min-h-[44px] cursor-pointer items-center gap-2 font-semibold">
        Routes this week
        {changes.size > 0 && <span className="tag callback">{changes.size} changed this week</span>}
      </summary>
      <p className="small muted mt-1">
        Each location rides its route from Setup &gt; Routes. To send one another way this week only, change it here with a note.
      </p>
      {order.map((k) => (
        <div key={k || "direct"} className="mt-2">
          <h4 className="m-0">{name(k || null)}</h4>
          <ul className="m-0 mt-1 grid list-none gap-1 p-0">
            {groups.get(k)!.map((o) => {
              const ch = changes.get(o.customerId);
              const open = editing === o.customerId;
              return (
                <li key={o.customerId} className="rounded border border-line p-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span>{o.labelCustomer}</span>
                    {ch && (
                      <span className="small">
                        <span className="tag callback">This week only</span> {ch.note}
                      </span>
                    )}
                    {canChange && !open && (
                      <span className="ml-auto flex gap-2">
                        {ch && (
                          <button type="button" className="btn ghost" disabled={saving} onClick={() => void save(o.customerId, null)}>
                            Back to usual
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn ghost"
                          onClick={() => {
                            setEditing(o.customerId);
                            setRouteId(o.routeId ?? "");
                            setNote(ch?.note ?? "");
                          }}
                        >
                          Change for this week
                        </button>
                      </span>
                    )}
                  </div>
                  {open && (
                    <form
                      className="mt-2 flex flex-wrap items-end gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!note.trim()) return toast("Add a note: why it goes another way this week.");
                        void save(o.customerId, { routeId: routeId || null, note });
                      }}
                    >
                      <label className="grid gap-1">
                        <span className="lbl m-0">Route this week</span>
                        <select className="field w-auto!" value={routeId} onChange={(e) => setRouteId(e.target.value)}>
                          <option value="">Direct</option>
                          {routes
                            .filter((r) => r.active || r.id === routeId)
                            .map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label className="grid gap-1">
                        <span className="lbl m-0">Note (why)</span>
                        <input className="field w-72!" value={note} onChange={(e) => setNote(e.target.value)} placeholder="On UVL's truck this week" />
                      </label>
                      <button type="submit" className="btn" disabled={saving}>
                        Save
                      </button>
                      <button type="button" className="btn ghost" onClick={() => setEditing(null)}>
                        Cancel
                      </button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      <p className="small muted">Pallets already started keep their route. Move boxes on Pallets if they need to go another way.</p>
    </details>
  );
}
