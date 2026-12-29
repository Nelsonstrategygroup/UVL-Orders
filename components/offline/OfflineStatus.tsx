"use client";

// The big "Online, all saved" / "Offline, 12 things waiting" line on Packing
// and Scan boxes (SPEC 11.7), when the data was last loaded with signal, and
// anything the server refused (kept, with Try again or Remove).

import { niceDate } from "@/lib/dates";
import { formatWhen } from "@/lib/format";
import { statusLine, type Queued } from "@/lib/offline/outbox";
import { useOutbox } from "./OutboxProvider";

function describe(q: Queued): string {
  const a = q.action;
  switch (a.type) {
    case "weight-add":
      return `A weight of ${a.weight} lb`;
    case "weight-unassigned":
      return `A box with no store yet, ${a.weight} lb`;
    case "weight-edit":
      return `A weight changed to ${a.weight} lb`;
    case "weight-remove":
      return "Taking off a weight";
    case "weight-extra-ok":
      return a.ok ? "An extra box checked as correct" : "An extra box check undone";
    case "weight-move":
      return a.order_id ? "Moving a box to another store" : "Unassigning a box";
    case "weight-pallet":
      return "Moving a box to another pallet";
    case "mark":
      return "A line mark";
    case "pallet-text":
      return `Pallet note "${a.pallet}"`;
    case "box":
      return `A box, ${a.box.weight} lb, lot ${a.box.lot}${a.box.serial ? `, serial ${a.box.serial}` : ""}`;
    case "day-lot":
      return `The lot for ${niceDate(a.day)}, ${a.lot}`;
    case "gtin-map":
      return `GTIN ${a.gtin}`;
    case "pallet-add":
      return `Pallet ${a.number}`;
    case "pallet-start":
      return `New pallet ${a.tag}`;
    case "pallet-delete":
      return `Deleting pallet ${a.tag}`;
    case "pallet-customer":
      return a.on ? "A store put on a pallet" : "A store taken off a pallet";
    case "pallet-status":
      return `A pallet marked ${a.status}`;
    case "freezer-add":
      return `A box for the freezer${a.box.weight_lb ? `, ${a.box.weight_lb} lb` : ""}${a.box.serial ? `, serial ${a.box.serial}` : ""}`;
    case "freezer-remove":
      return "Taking a box back out of the freezer";
    case "box-return":
      return `A box returned to inventory, serial ${a.box.serial}`;
    case "freezer-take":
      return `${a.grind ? `A box for ${a.grind.into}` : "Taking a box out of the freezer"}${a.box.serial ? `, serial ${a.box.serial}` : ""}`;
    case "freezer-put-back":
      return `Putting a box back in the freezer${a.take.box.serial ? `, serial ${a.take.box.serial}` : ""}`;
    case "grind-note":
      return `The note "${a.note}"`;
    case "freezer-label":
      return `Matching a freezer box to serial ${a.serial}`;
    case "freezer-skip":
      return "A newer freezer box used, the older one let go";
    case "box-to-freezer":
      return `A leftover box for the freezer${a.box.weight_lb ? `, ${a.box.weight_lb} lb` : ""}`;
    case "count-start":
      return "Starting a freezer count";
    case "count-item":
      return `A box in the freezer count${a.item.serial ? `, serial ${a.item.serial}` : ""}`;
    case "count-item-set":
      return "A change in the freezer count";
  }
}

export default function OfflineStatus({ savedAt, fromPhone }: { savedAt: string | null; fromPhone: boolean }) {
  const o = useOutbox();
  const offline = !o.online || fromPhone;
  const line = statusLine({ online: !offline, waiting: o.waiting, stuck: o.stuck.length, needLogin: o.needLogin, syncing: o.syncing });
  const tone = o.stuck.length || o.needLogin ? "bad" : offline || o.waiting ? "wait" : "ok";

  return (
    <div className={`netstatus ${tone}`} role="status" aria-live="polite">
      <div className="flex flex-wrap items-center gap-x-2">
        <b>{line}</b>
        {savedAt && (
          <span className="small mr-auto">
            {fromPhone ? "Showing the copy on this phone. " : ""}Updated {formatWhen(savedAt)}.
          </span>
        )}
        {o.waiting > 0 && !offline && (
          <button type="button" className="btn ghost ml-auto" onClick={o.syncNow}>
            Upload now
          </button>
        )}
      </div>
      {o.needLogin && <div className="small">Nothing is lost. Log in again (with signal) and it uploads.</div>}
      {o.notes.map((n, i) => (
        <div key={i} className="small mt-1">
          ⚠ {n}{" "}
          {i === o.notes.length - 1 && (
            <button type="button" className="copy text-[.85rem]" onClick={o.clearNotes}>
              OK
            </button>
          )}
        </div>
      ))}
      {o.stuck.map((q) => (
        <div key={q.seq} className="small mt-1">
          ✕ {describe(q)} couldn&apos;t upload: {q.lastError}{" "}
          <button type="button" className="copy text-[.85rem]" onClick={() => o.retry(q.seq)}>
            Try again
          </button>{" "}
          <button
            type="button"
            className="copy text-[.85rem]"
            onClick={() => window.confirm(`Remove this from the phone? ${describe(q)} will not be saved.`) && o.discard(q.seq)}
          >
            Remove
          </button>
        </div>
      ))}
    </div>
  );
}
