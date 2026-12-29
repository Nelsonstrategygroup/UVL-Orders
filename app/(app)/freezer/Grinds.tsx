"use client";

// "Out for grinding or combining" (Lucas, 12/29/26): the last 30 days of what
// freezer boxes were pulled to go into. Put boxes back lists them, none
// ticked; only ticked boxes go back. Nobody marks a grind as finished.

import { useState } from "react";
import Sheet from "@/components/Sheet";
import { getDb } from "@/components/data/StaffData";
import { useToast } from "@/components/Toast";
import { GRIND_DAYS } from "@/lib/calc/boxStatus";
import { fmt } from "@/lib/calc/num";
import { addDays, niceDate, pacificDate, todayISO } from "@/lib/dates";
import { putBack, type FreezerScreenData, type GrindRow } from "@/lib/db/freezer";

type Box = FreezerScreenData["boxes"][number];
type Take = FreezerScreenData["takes"][number];

export default function Grinds({ data, nameOf, canChange, refresh }: { data: FreezerScreenData; nameOf: (id: string) => string; canChange: boolean; refresh: () => void }) {
  const [open, setOpen] = useState<GrindRow | null>(null);
  const boxById = new Map(data.boxes.map((b) => [b.id, b]));
  const from = addDays(todayISO(), -GRIND_DAYS);
  const rows = data.grinds
    .filter((g) => pacificDate(g.started_at) >= from)
    .map((g) => {
      const takes = data.takes.filter((t) => t.grind_id === g.id);
      const list = (ts: Take[]) => ts.map((t) => ({ take: t, box: boxById.get(t.box_id)! })).filter((x) => x.box);
      const out = list(takes.filter((t) => !t.put_back_at));
      return { g, out, back: new Set(takes.map((t) => t.box_id)).size - out.length, lb: Math.round(out.reduce((s, x) => s + (x.box.weight_lb ?? 0), 0) * 100) / 100 };
    });
  if (!rows.length) return null;
  const shown = rows.find((r) => r.g.id === open?.id);
  return (
    <section className="panel mt-4">
      <h3>Out for grinding or combining</h3>
      <ul className="fz-boxes mt-2">
        {rows.map(({ g, out, back, lb }) => (
          <li key={g.id}>
            <div className="fz-boxline">
              <b>{g.going_into}</b>
              <span>{out.length ? `${out.length} ${out.length === 1 ? "box" : "boxes"}, ${fmt(lb)} lb` : "All boxes put back"}</span>
              <span className="muted">
                {niceDate(pacificDate(g.started_at))}
                {g.started_by_name ? `, ${g.started_by_name}` : ""}
              </span>
            </div>
            {g.note && <div className="small muted">Also in it: {g.note}</div>}
            {back > 0 && out.length > 0 && (
              <div className="small muted">
                {back} {back === 1 ? "box" : "boxes"} put back
              </div>
            )}
            {out.length > 0 && (
              <details className="small">
                <summary className="min-h-[44px] cursor-pointer py-2">Boxes in it</summary>
                {out.map(({ take, box }) => (
                  <div key={take.id} className="py-1">
                    {boxLine(box, nameOf)}
                  </div>
                ))}
              </details>
            )}
            {canChange && out.length > 0 && (
              <button type="button" className="btn ghost mt-1" onClick={() => setOpen(g)}>
                Put boxes back
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="small muted mb-0">The last {GRIND_DAYS} days. This only says which boxes came out. The ground lamb goes in the freezer when its boxes are scanned in.</p>
      {shown && <PutBoxesBack into={shown.g.going_into} boxes={shown.out} nameOf={nameOf} onClose={() => setOpen(null)} refresh={refresh} />}
    </section>
  );
}

const boxLine = (b: Box, nameOf: (id: string) => string) =>
  [nameOf(b.product_id), b.weight_lb != null ? `${fmt(b.weight_lb)} lb` : "Not weighed", b.serial ? `Serial ${b.serial}` : "No label scanned", b.lot ? `Lot ${b.lot}` : "Lot not recorded", b.pack_date ? `Packed ${niceDate(b.pack_date)}` : ""].filter(Boolean).join(" · ");

function PutBoxesBack({ into, boxes, nameOf, onClose, refresh }: { into: string; boxes: { take: Take; box: Box }[]; nameOf: (id: string) => string; onClose: () => void; refresh: () => void }) {
  const toast = useToast();
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const all = boxes.length > 0 && boxes.every((b) => ticked.has(b.take.id));
  const chosen = boxes.filter((b) => ticked.has(b.take.id));
  async function save() {
    setBusy(true);
    const bad: string[] = [];
    let done = 0;
    for (const { take, box } of chosen) {
      const err = await putBack(getDb(), take.id, crypto.randomUUID());
      if (err) bad.push(`${box.serial ? `Serial ${box.serial}` : nameOf(box.product_id)}: ${err}`);
      else done++;
    }
    setBusy(false);
    setProblems(bad);
    setTicked(new Set());
    refresh();
    if (done) toast(`${done} ${done === 1 ? "box" : "boxes"} put back in the freezer`);
    if (!bad.length) onClose();
  }
  return (
    <Sheet title={`Put boxes back: ${into}`} onClose={onClose}>
      <p className="mt-0">Tick the boxes that weren&apos;t used. Only those go back in the freezer.</p>
      <label className="flex min-h-[52px] items-center gap-3 border-b text-[1.05rem]">
        <input type="checkbox" className="h-6 w-6" checked={all} onChange={() => setTicked(all ? new Set() : new Set(boxes.map((b) => b.take.id)))} />
        <b>Tick all</b>
      </label>
      {boxes.map(({ take, box }) => (
        <label key={take.id} className="flex min-h-[56px] items-center gap-3 border-b py-2">
          <input
            type="checkbox"
            className="h-6 w-6 shrink-0"
            checked={ticked.has(take.id)}
            onChange={() =>
              setTicked((s) => {
                const n = new Set(s);
                if (!n.delete(take.id)) n.add(take.id);
                return n;
              })
            }
          />
          <span>{boxLine(box, nameOf)}</span>
        </label>
      ))}
      {problems.map((p) => (
        <p key={p} className="note bad mt-2 mb-0">
          Not put back. {p}
        </p>
      ))}
      <div className="mt-4 grid gap-2">
        <button type="button" className="bigbtn mt-0!" disabled={busy || !chosen.length} onClick={() => void save()}>
          {busy ? "Saving..." : chosen.length ? `Put ${chosen.length} ${chosen.length === 1 ? "box" : "boxes"} back` : "Put boxes back"}
        </button>
        <button type="button" className="bigbtn alt mt-0!" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Sheet>
  );
}
