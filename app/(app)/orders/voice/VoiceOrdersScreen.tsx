"use client";

// Orders > Voice orders (12/5/26): drafts from the staff voice line waiting
// for review, each next to the saved order it would replace, with Approve,
// Edit then approve, and Reject; notes for Kathy with Done; and what was
// decided before. Only admins approve or reject (the database checks).

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { fmt } from "@/lib/calc/num";
import { unitWord } from "@/lib/calc/units";
import { weekName } from "@/lib/dates";
import { formatDateTime } from "@/lib/format";
import { approveDraft, rejectDraft, setFlagDone, type VoiceActionResult } from "./actions";

export type LineView = { productId: string; product: string; qty: number; unit: string };
export type DraftView = {
  id: string;
  week: string;
  inv: number | null;
  customerId: string;
  customer: string;
  lines: LineView[];
  readback: string;
  channel: string | null;
  saidBy: string;
  at: string;
  status: "pending" | "approved" | "rejected" | "replaced";
  edited: boolean;
  /** Pending: the saved order now. Decided: the saved order just before approval. Null: none. */
  before: LineView[] | null;
  decidedAt: string | null;
  decidedBy: string | null;
  reason: string | null;
};
export type FlagView = {
  id: string;
  week: string;
  inv: number | null;
  customer: string;
  note: string;
  channel: string | null;
  saidBy: string;
  at: string;
  doneAt: string | null;
  doneBy: string | null;
};

const weekText = (week: string, inv: number | null) => (inv ? `Week of ${weekName(week)} · INV ${inv}` : `Week of ${weekName(week)}`);
const by = (name: string, channel: string | null, at: string) =>
  `${name || "Someone"}${channel ? `, by ${channel === "phone" ? "phone" : "the app"}` : ""}, ${formatDateTime(at)}`;
const lineText = (l: LineView) => `${fmt(l.qty)}${l.unit === "each" ? "" : ` ${unitWord(l.unit, l.qty)}`}`;

type Row = { product: string; was: string | null; now: string | null; change: "same" | "changed" | "added" | "removed" };

/** The saved order and the draft side by side, product by product. */
function compare(before: LineView[] | null, after: LineView[]): Row[] {
  const was = new Map((before ?? []).map((l) => [l.productId, l]));
  const now = new Map(after.map((l) => [l.productId, l]));
  const ids = [...new Set([...after.map((l) => l.productId), ...(before ?? []).map((l) => l.productId)])];
  return ids.map((id) => {
    const a = was.get(id);
    const b = now.get(id);
    const product = (b ?? a)!.product;
    const wasT = a ? lineText(a) : null;
    const nowT = b ? lineText(b) : null;
    return { product, was: wasT, now: nowT, change: !a ? "added" : !b ? "removed" : wasT === nowT ? "same" : "changed" };
  });
}

const CHANGE_CLASS: Record<Row["change"], string> = {
  same: "",
  changed: "bg-[#fff4d6] font-semibold",
  added: "bg-[#e3f1dc] font-semibold",
  removed: "bg-[#fbe3e0] line-through",
};

function Compare({ before, after, beforeLabel, afterLabel }: { before: LineView[] | null; after: LineView[]; beforeLabel: string; afterLabel: string }) {
  const rows = compare(before, after);
  return (
    <table className="mt-2 w-full border-collapse text-[1rem]">
      <thead>
        <tr className="text-left">
          <th className="py-1 pr-2">Product</th>
          {before && <th className="py-1 pr-2">{beforeLabel}</th>}
          <th className="py-1">{afterLabel}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.product} className={`border-t border-line ${before ? CHANGE_CLASS[r.change] : ""}`}>
            <td className="py-1.5 pr-2">{r.product}</td>
            {before && <td className="py-1.5 pr-2">{r.was ?? "—"}</td>}
            <td className="py-1.5">{r.now ?? "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Result({ r }: { r: VoiceActionResult | null }) {
  if (!r) return null;
  return (
    <p className={`note ${r.ok ? "" : "bad"} mt-2 mb-0`} role="status">
      {r.message}
    </p>
  );
}

function PendingDraft({ d, canDecide }: { d: DraftView; canDecide: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<VoiceActionResult | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  return (
    <section className="panel mb-3">
      <h3 className="mt-0 mb-0">{d.customer}</h3>
      <p className="muted mt-0 mb-1">
        {weekText(d.week, d.inv)} · {by(d.saidBy, d.channel, d.at)}
      </p>
      <p className="mt-1 mb-0 text-[1.05rem]">&ldquo;{d.readback}&rdquo;</p>
      {d.before ? (
        <>
          <p className="small mt-2 mb-0">They already have an order this week. Approving replaces it. Changes are highlighted.</p>
          <Compare before={d.before} after={d.lines} beforeLabel="Saved now" afterLabel="Voice order" />
        </>
      ) : (
        <Compare before={null} after={d.lines} beforeLabel="" afterLabel="Voice order" />
      )}
      {canDecide ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="btn min-h-[52px] px-5 text-[1.05rem]" disabled={pending} onClick={() => start(async () => setResult(await approveDraft(d.id, false)))}>
            Approve
          </button>
          <button
            type="button"
            className="btn ghost min-h-[52px] px-5 text-[1.05rem]"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await approveDraft(d.id, true);
                setResult(r);
                if (r.ok) router.push(`/orders?w=${d.week}&c=${d.customerId}`);
              })
            }
          >
            Edit then approve
          </button>
          <button type="button" className="btn ghost danger min-h-[52px] px-5 text-[1.05rem]" disabled={pending} onClick={() => setRejecting(true)}>
            Reject
          </button>
        </div>
      ) : (
        <p className="small muted mt-2 mb-0">An admin approves or rejects voice orders.</p>
      )}
      {rejecting && (
        <div className="mt-3">
          <label className="lbl" htmlFor={`reason-${d.id}`}>
            Why? (optional)
          </label>
          <input id={`reason-${d.id}`} className="field big" value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="mt-2 flex gap-2">
            <button type="button" className="btn danger min-h-[52px] px-5" disabled={pending} onClick={() => start(async () => setResult(await rejectDraft(d.id, reason)))}>
              Reject this voice order
            </button>
            <button type="button" className="btn ghost min-h-[52px] px-5" disabled={pending} onClick={() => setRejecting(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      <Result r={result} />
    </section>
  );
}

function Flag({ f, canMarkDone }: { f: FlagView; canMarkDone: boolean }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<VoiceActionResult | null>(null);
  return (
    <li className={`panel mb-2 ${f.doneAt ? "opacity-70" : ""}`}>
      <p className="mt-0 mb-1 text-[1.05rem]">{f.note}</p>
      <p className="small muted my-0">
        {f.customer ? `${f.customer} · ` : ""}
        {weekText(f.week, f.inv)} · {by(f.saidBy, f.channel, f.at)}
        {f.doneAt ? ` · Done by ${f.doneBy ?? "someone"}, ${formatDateTime(f.doneAt)}` : ""}
      </p>
      {canMarkDone && (
        <button type="button" className={`btn ${f.doneAt ? "ghost" : ""} mt-2 min-h-[48px] px-5`} disabled={pending} onClick={() => start(async () => setResult(await setFlagDone(f.id, !f.doneAt)))}>
          {f.doneAt ? "Not done" : "Done"}
        </button>
      )}
      <Result r={result} />
    </li>
  );
}

const STATUS_TEXT: Record<DraftView["status"], string> = {
  pending: "Waiting",
  approved: "Approved",
  rejected: "Rejected",
  replaced: "Replaced by a newer voice order",
};

export default function VoiceOrdersScreen({
  drafts,
  flags,
  canDecide,
  canMarkDone,
}: {
  drafts: DraftView[];
  flags: FlagView[];
  canDecide: boolean;
  canMarkDone: boolean;
}) {
  const waiting = drafts.filter((d) => d.status === "pending").sort((a, b) => a.week.localeCompare(b.week) || a.at.localeCompare(b.at));
  const history = drafts.filter((d) => d.status !== "pending");
  const openFlags = flags.filter((f) => !f.doneAt);
  const doneFlags = flags.filter((f) => f.doneAt);

  return (
    <>
      <h3 className="mb-2">
        To review ({waiting.length})
      </h3>
      {waiting.length === 0 && <p className="panel empty">No voice orders waiting.</p>}
      {waiting.map((d) => (
        <PendingDraft key={d.id} d={d} canDecide={canDecide} />
      ))}

      <h3 className="mt-6 mb-2">Notes for Kathy ({openFlags.length})</h3>
      {openFlags.length === 0 && <p className="panel empty">No notes.</p>}
      <ul className="m-0 list-none p-0">
        {openFlags.map((f) => (
          <Flag key={f.id} f={f} canMarkDone={canMarkDone} />
        ))}
      </ul>

      {(history.length > 0 || doneFlags.length > 0) && (
        <details className="mt-6">
          <summary className="flex min-h-[44px] cursor-pointer items-center text-[1.1rem] font-semibold">
            Already decided (last 60 days)
          </summary>
          {history.map((d) => (
            <section key={d.id} className="panel mb-2">
              <p className="mt-0 mb-1">
                <b>{d.customer}</b> · {weekText(d.week, d.inv)}
              </p>
              <p className="small muted my-0">
                {STATUS_TEXT[d.status]}
                {d.status === "approved" && d.edited ? " (then edited on the order)" : ""}
                {d.decidedBy ? ` by ${d.decidedBy}` : ""}
                {d.decidedAt ? `, ${formatDateTime(d.decidedAt)}` : ""}
                {d.reason ? `: ${d.reason}` : ""}. Taken by {by(d.saidBy, d.channel, d.at)}.
              </p>
              {d.status === "approved" ? (
                <Compare before={d.before ?? []} after={d.lines} beforeLabel="Before" afterLabel="Approved" />
              ) : (
                <p className="small mt-1 mb-0">&ldquo;{d.readback}&rdquo;</p>
              )}
            </section>
          ))}
          {doneFlags.length > 0 && (
            <ul className="m-0 mt-3 list-none p-0">
              {doneFlags.map((f) => (
                <Flag key={f.id} f={f} canMarkDone={canMarkDone} />
              ))}
            </ul>
          )}
        </details>
      )}
    </>
  );
}
