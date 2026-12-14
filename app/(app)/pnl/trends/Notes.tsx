"use client";

// P&L Trends notes (stage 4; plan section G). A note is pinned to a week and
// shows on the chart (a small flag) in that week, month, quarter and year.
// Anyone who can see Trends adds notes; the author edits their own; the author
// or an owner deletes one, with a copy kept in Deleted records. With "Show
// adjustment and reopen reasons" on, those reasons show too (faint dots).

import { useCallback, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useMe } from "@/components/CurrentUser";
import { getDb } from "@/components/data/StaffData";
import { useLive } from "@/components/data/useLive";
import { useToast } from "@/components/Toast";
import type { TrendPeriod } from "@/lib/calc/pnlTrends";

export const NOTE_CATEGORIES = ["Price change", "Kill volume", "Freezer", "Customer", "Cost change", "Correction", "Other"] as const;

export type Note = { id: string; week_id: string; category: string; body: string; created_by: string; created_by_name: string; created_at: string; updated_at: string | null };
export type Reason = { id: string; week_id: string; kind: "adjustment" | "reopened"; text: string; by: string; at: string };

async function loadNotes(db: SupabaseClient): Promise<Note[]> {
  const { data } = await db.from("pl_notes").select("id, week_id, category, body, created_by, created_by_name, created_at, updated_at").order("created_at");
  return (data ?? []) as Note[];
}

async function loadReasons(db: SupabaseClient): Promise<Reason[]> {
  const [adj, ev] = await Promise.all([
    db.from("pnl_adjustments").select("id, week_id, kind, label, reason, amount, created_by_name, created_at").is("voided_at", null),
    db.from("pnl_week_events").select("id, week_id, reason, by_name, at").eq("action", "reopened"),
  ]);
  const a = ((adj.data ?? []) as { id: string; week_id: string; kind: string; label: string; reason: string; amount: string; created_by_name: string; created_at: string }[]).map(
    (r): Reason => ({
      id: r.id,
      week_id: r.week_id,
      kind: "adjustment",
      text: `${r.kind === "one_off" ? `One-off ${r.label}` : "Adjustment"} ${Number(r.amount) < 0 ? "-" : ""}$${Math.abs(Number(r.amount)).toFixed(2)}: ${r.reason}`,
      by: r.created_by_name,
      at: r.created_at,
    }),
  );
  const e = ((ev.data ?? []) as { id: string; week_id: string; reason: string; by_name: string; at: string }[]).map(
    (r): Reason => ({ id: r.id, week_id: r.week_id, kind: "reopened", text: `Reopened: ${r.reason || "no reason given"}`, by: r.by_name, at: r.at }),
  );
  return [...a, ...e].sort((x, y) => x.at.localeCompare(y.at));
}

/** Every note, kept up to date. */
export function useNotes(): { notes: Note[]; refresh: () => void } {
  const load = useCallback((d: SupabaseClient) => loadNotes(d), []);
  const { data, refresh } = useLive("pl-notes", load, ["pl_notes"]);
  return { notes: data ?? [], refresh };
}

/** Adjustment and reopen reasons, only when asked for. */
export function useReasons(on: boolean): Reason[] {
  const load = useCallback((d: SupabaseClient) => (on ? loadReasons(d) : Promise.resolve([] as Reason[])), [on]);
  const { data } = useLive(`pl-reasons-${on}`, load, ["pnl_adjustments", "pnl_week_events"]);
  return data ?? [];
}

const niceWeek = (w: string) => new Date(`${w}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export function NotesPanel({ period, notes, reasons, owner, refresh }: { period: TrendPeriod; notes: Note[]; reasons: Reason[]; owner: boolean; refresh: () => void }) {
  const db = getDb();
  const me = useMe();
  const toast = useToast();
  const inPeriod = notes.filter((n) => period.weeks.includes(n.week_id));
  const why = reasons.filter((r) => period.weeks.includes(r.week_id));
  const [week, setWeek] = useState(period.weeks[period.weeks.length - 1]);
  const [category, setCategory] = useState<string>("Other");
  const [body, setBody] = useState("");
  const [editing, setEditing] = useState<{ id: string; body: string; category: string } | null>(null);
  const weekToUse = period.weeks.includes(week) ? week : period.weeks[period.weeks.length - 1];

  const add = async () => {
    if (!body.trim()) return toast("Type the note first");
    const { error } = await db.from("pl_notes").insert({ week_id: weekToUse, category, body: body.trim() });
    if (error) return toast(`Couldn't save: ${error.message}`);
    toast("Note added");
    setBody("");
    refresh();
  };
  const save = async () => {
    if (!editing) return;
    if (!editing.body.trim()) return toast("A note can't be blank");
    const { error } = await db.from("pl_notes").update({ body: editing.body.trim(), category: editing.category }).eq("id", editing.id);
    if (error) return toast(`Couldn't save: ${error.message}`);
    setEditing(null);
    refresh();
  };
  const remove = async (n: Note) => {
    const reason = window.prompt("Delete this note? A copy is kept in Deleted records. Why? (optional)");
    if (reason === null) return;
    const { error } = await db.rpc("delete_pl_note", { p_id: n.id, p_reason: reason.trim() || null });
    if (error) return toast(`Couldn't delete: ${error.message}`);
    toast("Note deleted");
    refresh();
  };

  return (
    <div className="mt-3 border-t border-line pt-2">
      <h4 className="m-0">Notes</h4>
      {inPeriod.length === 0 && why.length === 0 && <p className="small muted mt-1">No notes for {period.kind === "week" ? "this week" : `this ${period.kind}`} yet.</p>}
      <ul className="m-0 list-none p-0">
        {inPeriod.map((n) => (
          <li key={n.id} className="border-b border-line py-2">
            {editing?.id === n.id ? (
              <div className="grid gap-2">
                <select className="field w-auto!" value={editing.category} onChange={(e) => setEditing({ ...editing, category: e.target.value })}>
                  {NOTE_CATEGORIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <textarea className="field" rows={3} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
                <div className="flex gap-2">
                  <button type="button" className="btn" onClick={() => void save()}>
                    Save
                  </button>
                  <button type="button" className="btn ghost" onClick={() => setEditing(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="small muted">
                  {period.kind === "week" ? "" : `Week of ${niceWeek(n.week_id)} · `}
                  <b className="text-ink">{n.category}</b> · {n.created_by_name}, {new Date(n.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                  {n.updated_at && " (edited)"}
                </div>
                <p className="m-0 mt-0.5 whitespace-pre-wrap">{n.body}</p>
                {(n.created_by === me.id || owner) && (
                  <div className="mt-1 flex gap-3">
                    {n.created_by === me.id && (
                      <button type="button" className="copy min-h-[44px] px-2" onClick={() => setEditing({ id: n.id, body: n.body, category: n.category })}>
                        Edit
                      </button>
                    )}
                    <button type="button" className="copy min-h-[44px] px-2" onClick={() => void remove(n)}>
                      Delete
                    </button>
                  </div>
                )}
              </>
            )}
          </li>
        ))}
        {why.map((r) => (
          <li key={r.id} className="small muted border-b border-line py-1.5">
            {period.kind === "week" ? "" : `Week of ${niceWeek(r.week_id)} · `}
            {r.text} <span>({r.by})</span>
          </li>
        ))}
      </ul>

      <form
        className="mt-2 grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <div className="flex flex-wrap gap-2">
          {period.weeks.length > 1 && (
            <label className="grid gap-1">
              <span className="lbl m-0">Week</span>
              <select className="field" value={weekToUse} onChange={(e) => setWeek(e.target.value)}>
                {period.weeks.map((w) => (
                  <option key={w} value={w}>
                    Week of {niceWeek(w)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="grid gap-1">
            <span className="lbl m-0">Kind of note</span>
            <select className="field" value={category} onChange={(e) => setCategory(e.target.value)}>
              {NOTE_CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        </div>
        <label className="grid gap-1">
          <span className="lbl m-0">Add a note</span>
          <textarea className="field" rows={2} value={body} placeholder="What happened this week, for anyone looking back" onChange={(e) => setBody(e.target.value)} />
        </label>
        <div>
          <button type="submit" className="btn" disabled={!body.trim()}>
            Add note
          </button>
        </div>
      </form>
    </div>
  );
}
