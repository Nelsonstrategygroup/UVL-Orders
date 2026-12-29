"use client";

// Add to freezer (Lucas, 11/19/26): put boxes in freezer inventory that
// didn't come through packing or an order. Scan them (same labels as
// Packing) or type them in. Several in one go, saved on the phone first, so it
// works in the freezer with no signal. Each add is in the audit log.

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { useCan, useMe } from "@/components/CurrentUser";
import OfflineStatus from "@/components/offline/OfflineStatus";
import { useOutbox } from "@/components/offline/OutboxProvider";
import FreezerScanner, { type ScanMode } from "@/components/freezer/FreezerScanner";
import { BoxCard, countWord, freezerProducts, ProductSelect, Stepper, UnknownLabel } from "@/components/freezer/FreezerBits";
import ReturnBox, { sendReturn } from "@/components/freezer/ReturnBox";
import { useFreezerBundle } from "@/components/freezer/useFreezerBundle";
import { ADD_REASONS, countsByDefault } from "@/lib/calc/freezer";
import { decideFreezerScan, freezerKey, type FreezerScanStep } from "@/lib/calc/freezerScan";
import { num } from "@/lib/calc/num";
import { getDb } from "@/components/data/db";
import { foundReturnable, hasShipped, type ReturnableBox } from "@/lib/calc/boxReturn";
import { findShippedBox } from "@/lib/db/scanning";
import { todayISO, niceDate } from "@/lib/dates";
import { isLocalBox } from "@/lib/offline/freezerQueue";
import type { FreezerAdd } from "@/lib/offline/outbox";
import { LOT_PATTERN, lotKey } from "@/lib/scan/flow";
import { badScan, goodScan } from "@/lib/scan/feedback";
import type { Gs1Box } from "@/lib/scan/gs1";
import { lookInTime, needsLookup, notCheckedNote } from "@/lib/scan/lookup";
import { boxStatus, takeWhy, type TakenBox } from "@/lib/calc/boxStatus";
import { findBoxRecords } from "@/lib/db/freezer";

type Shown = { ok: boolean; title: string; detail?: string } | null;
/** `note`: the box is older than the phone's copy, and the server couldn't be asked if it shipped. */
type Ready = Extract<FreezerScanStep, { kind: "ready" }> & { raw: string; note?: string | null };

export default function AddScreen() {
  const me = useMe();
  const isAdmin = me.role === "admin";
  const canChange = useCan("freezer").change;
  const { enqueue, online } = useOutbox();
  const bundle = useFreezerBundle();
  const data = bundle.data;

  const [reason, setReason] = useState("added_manually");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(() => todayISO());
  // Admins: Automatic counts a box packed the week it goes in (Lucas, 12/8/26); or always / never.
  const [income, setIncome] = useState<"auto" | "yes" | "no">("auto");
  const [tab, setTab] = useState<"scan" | "type">("scan");
  const [mode, setMode] = useState<ScanMode>("");
  const [shown, setShown] = useState<Shown>(null);
  const [ready, setReady] = useState<Ready | null>(null);
  /** A box that shipped, scanned here: it can be returned to inventory (12/22/26). */
  const [back, setBack] = useState<ReturnableBox | null>(null);
  /** A box that was taken out, scanned here: its own record goes back, not a second one (12/29/26). */
  const [out, setOut] = useState<{ take: TakenBox; kind: "out" | "sold" } | null>(null);
  const [unknown, setUnknown] = useState<{ raw: string; box: Gs1Box; note: string | null } | null>(null);
  /** Asking the server about a label the phone doesn't know (12/29/26). */
  const [checking, setChecking] = useState(false);
  const busy = useRef(false);
  // This time: the boxes added (by client_id) and the last count per product.
  const [added, setAdded] = useState<string[]>([]);
  const [lastCount, setLastCount] = useState<Map<string, number>>(new Map());

  const products = useMemo(() => (data ? freezerProducts(data.products) : []), [data]);
  const productById = useMemo(() => new Map((data?.products ?? []).map((p) => [p.id, p])), [data]);

  if (bundle.error && !data)
    return (
      <p className="note bad">
        Couldn&apos;t load the freezer, and this phone has no copy yet. Find signal and open Add to freezer once. ({bundle.error})
      </p>
    );
  if (!data) return <div className="empty">Loading...</div>;
  if (!canChange)
    return (
      <p className="note">
        You can&apos;t add to the freezer. Ask an admin if you need to. <Link href="/freezer">Back to Freezer</Link>
      </p>
    );

  const reasonOk = reason !== "other" || note.trim() !== "";
  const thisTime = added.map((id) => data.boxes.find((b) => b.client_id === id)).filter((b) => !!b);

  const ctx = () => ({
    products: productById,
    gtinMap: new Map(data.gtins.map((g) => [g.gtin, g.product_id])),
    lots: new Map(data.lots.map((l) => [lotKey(l.gtin, l.pack_date), l.lot])),
    inFreezer: new Map(data.boxes.map((b) => [freezerKey(b.gtin, b.serial), b.product_id] as const).filter((x): x is [string, string] => !!x[0])),
    held: new Map(data.held.map((h) => [freezerKey(h.gtin, h.serial)!, h.customer])),
    scannedNow: new Set<string>(),
    lastCount,
  });

  async function save(v: Omit<FreezerAdd, "client_id" | "reason" | "note" | "added_on" | "week_id" | "counts_as_income" | "at">, warning?: string | null) {
    const client_id = crypto.randomUUID();
    try {
      await enqueue({
        type: "freezer-add",
        box: {
          ...v,
          client_id,
          reason,
          note: note.trim(),
          added_on: date,
          week_id: null,
          counts_as_income:
            isAdmin && (income === "auto" ? countsByDefault({ reason, packDate: v.pack_date, addedOn: date }) : income === "yes"),
          at: new Date().toISOString(),
        },
      });
    } catch {
      badScan();
      setShown({ ok: false, title: "Couldn't save on this phone.", detail: "Try again." });
      return false;
    }
    setAdded((a) => [client_id, ...a]);
    if (v.count_in_box && v.count_in_box > 0) setLastCount((m) => new Map(m).set(v.product_id, v.count_in_box!));
    goodScan();
    const p = productById.get(v.product_id);
    setShown({
      ok: true,
      title: `Added: ${p?.name ?? "box"}`,
      detail: [v.weight_lb ? `${v.weight_lb} lb` : "", v.count_in_box ? `${v.count_in_box} ${countWord(p)}` : "", v.lot ? `Lot ${v.lot}` : "", v.serial ? `Serial ${v.serial}` : ""]
        .filter(Boolean)
        .join(" · ") + (warning ? `. ${warning}` : ""),
    });
    return true;
  }

  function fromLabel(r: Ready, v: { qty: number; count: number | null; weightLb: number | null; lot: string | null }) {
    const b = r.box;
    return save({
      product_id: r.productId,
      qty: v.qty,
      count_in_box: v.count,
      weight_lb: v.weightLb,
      gtin: b.gtin,
      serial: b.serial,
      serial_date: b.serialDate,
      case_no: b.caseNo,
      pack_date: b.packDate,
      lot: v.lot,
      raw_scan: r.raw,
      product_confirmed: r.confirmed,
      source: "scan",
    }, r.note);
  }

  /** Taken out before? Show it, instead of adding it again. */
  function showOut(box: Gs1Box, rec: Parameters<typeof boxStatus>[1]): boolean {
    const s = boxStatus(box, rec, todayISO());
    if (s.kind === "out" || s.kind === "sold") {
      badScan();
      setShown(null);
      setReady(null);
      setOut({ take: s.take, kind: s.kind });
      return true;
    }
    if (s.kind !== "fixed") return false;
    badScan();
    setShown({ ok: false, title: "This box was taken out before. It isn't added.", detail: " Scan it on Scan a box to see where it went." });
    return true;
  }

  function onRead(raw: string) {
    // The last label is still being checked: this one isn't read, so don't let it pass quietly.
    if (busy.current) return badScan();
    busy.current = true;
    void handle(raw).finally(() => {
      busy.current = false;
    });
  }

  /** `note` given: the server was asked about this label already. */
  async function handle(raw: string, answers: { productId?: string; confirmed?: boolean; note?: string | null } = {}) {
    if (!reasonOk) {
      badScan();
      return setShown({ ok: false, title: "Write a note for Other first." });
    }
    const step = decideFreezerScan(raw, ctx(), answers);
    if ((step.kind === "ready" || step.kind === "unknown-gtin") && showOut(step.box, { boxes: data!.boxes, takes: data!.scan.takes, held: data!.held, loose: [] })) return;
    let note = answers.note ?? null;
    // It looks new. One not packed today may have shipped before the phone's copy starts, so ask the server (12/29/26).
    if ((step.kind === "ready" || step.kind === "unknown-gtin") && answers.note === undefined && needsLookup(step.box, { today: todayISO(), inFreezer: false })) {
      setReady(null);
      setChecking(true);
      const r = await lookInTime(online, async (signal) => {
        const [shipped, rec] = await Promise.all([findShippedBox(getDb(), step.box.gtin, step.box.serial!, signal), findBoxRecords(getDb(), step.box.gtin, step.box.serial!, signal)]);
        return shipped || rec ? { shipped, rec } : null;
      });
      setChecking(false);
      if (r.checked && !r.found?.shipped && r.found?.rec && showOut(step.box, r.found.rec)) return;
      if (!r.checked) note = notCheckedNote(step.box.packDate, todayISO());
      else if (r.found?.shipped) {
        const shipped = r.found.shipped;
        badScan();
        const b = foundReturnable(shipped, productById.get(shipped.productId), todayISO());
        if (b) {
          setShown(null);
          return setBack(b);
        }
        return setShown(
          shipped.customer
            ? { ok: false, title: `Packed for ${shipped.customer}. It isn't added.` }
            : { ok: false, title: "This box is in Not assigned on Packing.", detail: 'Use "Leftover? Put in freezer" there.' },
        );
      }
    }
    if (step.kind === "ready") {
      setUnknown(null);
      const r = { ...step, raw, note };
      // Pounds with a weight on the label: added straight away, ready for the next box.
      if (step.qtyIsWeight && step.box.weightLb) return void fromLabel(r, { qty: step.box.weightLb, count: null, weightLb: step.box.weightLb, lot: step.lot });
      setShown(null);
      return setReady(r);
    }
    badScan();
    if (step.kind === "held") {
      const h = data!.held.find((x) => x.gtin === step.box.gtin && x.serial === step.box.serial);
      if (h?.weightId && h.productId && h.weight && h.at && hasShipped(h.at, todayISO())) {
        setShown(null);
        return setBack({
          weightId: h.weightId,
          productId: h.productId,
          gtin: h.gtin,
          serial: h.serial,
          weight: h.weight,
          lot: h.lot ?? null,
          packDate: h.packDate ?? null,
          customer: h.customer,
          week: h.week_id,
          at: h.at,
        });
      }
    }
    if (step.kind === "unknown-gtin") {
      setShown(null);
      return setUnknown({ raw, box: step.box, note });
    }
    setShown({ ok: false, title: step.message, detail: step.kind === "misread" ? "Scan it again." : undefined });
  }

  return (
    <>
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <h2 className="mr-auto">Add to freezer</h2>
        <Link className="btn ghost" href="/freezer">
          Back to Freezer
        </Link>
      </div>
      <OfflineStatus savedAt={bundle.savedAt} fromPhone={bundle.fromPhone} />

      <section className="panel mt-3">
        <label className="lbl" htmlFor="add-reason">
          Why
        </label>
        <select
          id="add-reason"
          className="field"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        >
          {ADD_REASONS.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
        <label className="lbl" htmlFor="add-note">
          Note{reason === "other" ? "" : " (optional)"}
        </label>
        <input id="add-note" className="field" value={note} onChange={(e) => setNote(e.target.value)} placeholder={reason === "other" ? "What happened?" : ""} />
        {!reasonOk && <p className="note bad mt-1">Write a note for Other.</p>}
        <label className="lbl" htmlFor="add-date">
          Date
        </label>
        <input id="add-date" type="date" className="field" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value || todayISO())} />
        {isAdmin && (
          <>
            <label className="lbl" htmlFor="add-income">
              This week&apos;s freezer income
            </label>
            <select id="add-income" className="field" value={income} onChange={(e) => setIncome(e.target.value as "auto" | "yes" | "no")}>
              <option value="auto">Automatic: counts if packed this week</option>
              <option value="yes">Count it</option>
              <option value="no">Don&apos;t count it</option>
            </select>
            <p className="small muted m-0 mt-1">
              Automatic: a box packed the week it goes in counts (this week&apos;s lambs). Product from an earlier week doesn&apos;t: it&apos;s
              freezer stock already. Found in freezer and Other never count. Admins only.
            </p>
          </>
        )}
      </section>

      <div className="sizes mt-3" role="group" aria-label="Scan or type">
        <button type="button" aria-pressed={tab === "scan"} onClick={() => setTab("scan")}>
          Scan boxes
        </button>
        <button
          type="button"
          aria-pressed={tab === "type"}
          onClick={() => {
            setTab("type");
            setMode("");
          }}
        >
          Type it in
        </button>
      </div>

      <div className="scan-area">
        {checking && (
          <p className="note" role="status">
            Checking this label...
          </p>
        )}
        {shown && (
          <div className={`scanresult ${shown.ok ? "ok" : "bad"}`} role="status" aria-live="assertive">
            <b>{shown.title}</b>
            {shown.detail}
          </div>
        )}
        {tab === "scan" && back && (
          <>
            <p className="note bad mt-0">Packed for {back.customer}. It isn&apos;t added as a new box.</p>
            <ReturnBox
              b={back}
              product={productById.get(back.productId)}
              onCancel={() => {
                setBack(null);
                setShown({ ok: false, title: "Not added", detail: "Scan the next box." });
              }}
              onReturn={(count) => {
                const b = back;
                const p = productById.get(b.productId);
                sendReturn(enqueue, b, p, count, "Add to freezer")
                  .then((id) => {
                    setBack(null);
                    setAdded((a) => [id, ...a]);
                    goodScan();
                    setShown({ ok: true, title: `Returned to inventory: ${p?.name ?? "box"}`, detail: `${b.weight} lb · From ${b.customer} · Serial ${b.serial}` });
                  })
                  .catch(() => {
                    setBack(null);
                    setShown({ ok: false, title: "Couldn't save on this phone.", detail: "Scan it again." });
                  });
              }}
            />
          </>
        )}
        {tab === "scan" && out && (
          <div className="route-card" role="alertdialog" aria-label="Taken out before">
            <h3 className="m-0 text-[1.4rem]">{productById.get(out.take.box.product_id)?.name ?? "Box"}</h3>
            <p className="mt-2 mb-0 text-[1.05rem]">
              {out.kind === "sold"
                ? `This box was sold${out.take.note.trim() ? ` to ${out.take.note.trim()}` : ""} on ${niceDate(out.take.taken_on)}. If it came back, the sale stays and the invoice may need a credit. Tell Raven.`
                : `This box was taken out ${niceDate(out.take.taken_on)}${out.take.by ? ` by ${out.take.by}` : ""}${takeWhy(out.take)}. Putting it back uses the same record, not a new one.`}
            </p>
            <div className="mt-3 grid gap-2">
              <button
                type="button"
                className="bigbtn mt-0!"
                onClick={() => {
                  const o = out;
                  setOut(null);
                  enqueue({ type: "freezer-put-back", client_id: crypto.randomUUID(), take: o.take, at: new Date().toISOString(), via: "put back in the freezer (Add to freezer)" }).then(
                    () => {
                      goodScan();
                      setShown({ ok: true, title: `${o.kind === "sold" ? "It came back" : "Put back"}: ${productById.get(o.take.box.product_id)?.name ?? "box"}`, detail: o.take.box.serial ? ` Serial ${o.take.box.serial}` : "" });
                    },
                    () => setShown({ ok: false, title: "Couldn't save on this phone.", detail: " Scan it again." }),
                  );
                }}
              >
                {out.kind === "sold" ? "It came back" : "Put it back in the freezer"}
              </button>
              <button type="button" className="bigbtn alt mt-0!" onClick={() => (setOut(null), setShown({ ok: false, title: "Not added", detail: " Scan the next box." }))}>
                Cancel
              </button>
            </div>
          </div>
        )}
        {tab === "scan" && unknown && (
          <UnknownLabel
            products={products}
            isAdmin={isAdmin}
            onSkip={() => {
              setUnknown(null);
              setShown({ ok: false, title: "Not added", detail: "Scan the next box." });
            }}
            onPick={(pid) => {
              const u = unknown;
              // An admin teaches the label; it uploads with the box.
              if (isAdmin) void enqueue({ type: "gtin-map", gtin: u.box.gtin, product_id: pid, via: "barcode taught (Add to freezer)" });
              void handle(u.raw, { productId: pid, confirmed: isAdmin, note: u.note });
            }}
          />
        )}
        {tab === "scan" && ready && (
          <BoxCard
            key={ready.raw}
            product={productById.get(ready.productId)}
            weightLb={ready.box.weightLb}
            lot={ready.lot}
            lastCount={lastCount.get(ready.productId)}
            qtyIsWeight={ready.qtyIsWeight}
            serial={ready.box.serial}
            confirmed={ready.confirmed}
            addLabel="Add to freezer"
            onCancel={() => {
              setReady(null);
              setShown({ ok: false, title: "Not added", detail: "Scan the next box." });
            }}
            onAdd={(v) => {
              const r = ready;
              setReady(null);
              void fromLabel(r, v);
            }}
          />
        )}
        {tab === "scan" && <FreezerScanner mode={mode} setMode={setMode} paused={!!ready || !!unknown || !!back || !!out || checking} onRead={onRead} />}
        {tab === "type" && <TypeIn products={products} disabled={!reasonOk} onSave={(v) => save(v)} />}
      </div>

      <section className="panel mt-4">
        <h3>Added this time ({thisTime.length})</h3>
        {thisTime.length ? (
          <table className="simple">
            <tbody>
              {thisTime.map((b) => {
                const p = productById.get(b.product_id);
                return (
                  <tr key={b.client_id}>
                    <td>
                      {p?.name ?? b.product_id}
                      {!b.product_confirmed && <span className="small muted block">Product not confirmed</span>}
                    </td>
                    <td className="num">{p?.unit === "lb" ? "" : b.count_in_box != null ? `${b.count_in_box} ${countWord(p)}` : <span className="small muted">Not counted</span>}</td>
                    <td className="num">{b.weight_lb ? `${b.weight_lb} lb` : ""}</td>
                    <td className="small muted">{isLocalBox(b) ? "Waiting to upload" : "Saved"}</td>
                    <td>
                      <button
                        type="button"
                        className="copy min-h-[44px]"
                        onClick={() => {
                          if (!window.confirm(`Take ${p?.name ?? "this box"} back out? It was added by mistake.`)) return;
                          void enqueue({ type: "freezer-remove", client_id: b.client_id! });
                          setAdded((a) => a.filter((x) => x !== b.client_id));
                        }}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="empty">Nothing added yet.</div>
        )}
        <p className="small muted mb-0">
          Dated {niceDate(date)}. Each box is saved on this phone first and uploads when there&apos;s signal.
        </p>
      </section>
    </>
  );
}

/** Typing a box in: product, how many (in its unit), weight, pack date, lot if known. */
function TypeIn({
  products,
  disabled,
  onSave,
}: {
  products: ReturnType<typeof freezerProducts>;
  disabled: boolean;
  onSave: (v: Omit<FreezerAdd, "client_id" | "reason" | "note" | "added_on" | "week_id" | "counts_as_income" | "at">) => Promise<boolean>;
}) {
  const [pid, setPid] = useState("");
  const [qty, setQty] = useState("");
  const [weight, setWeight] = useState("");
  const [packDate, setPackDate] = useState("");
  const [lot, setLot] = useState("");
  const [error, setError] = useState<string | null>(null);
  const p = products.find((x) => x.id === pid);
  const byWeight = p?.unit === "lb";
  return (
    <form
      className="panel mt-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const w = num(weight) > 0 ? num(weight) : null;
        // A count is optional (Lucas, 11/30/26): a box not counted goes in as 1 box.
        const count = !byWeight && num(qty) > 0 ? num(qty) : null;
        const q = byWeight ? (w ?? 0) : (count ?? 1);
        if (!pid) return setError("Choose a product.");
        if (!(q > 0)) return setError("Enter the weight.");
        if (lot.trim() && !LOT_PATTERN.test(lot.trim())) return setError("A lot is 6 digits.");
        setError(null);
        const ok = await onSave({
          product_id: pid,
          qty: q,
          count_in_box: count,
          weight_lb: w,
          gtin: null,
          serial: null,
          serial_date: null,
          case_no: null,
          pack_date: packDate || null,
          lot: lot.trim() || null,
          raw_scan: null,
          product_confirmed: true,
          source: "manual",
        });
        if (ok) {
          setWeight("");
          setLot("");
          setQty("");
        }
      }}
    >
      <label className="lbl" htmlFor="ti-product">
        Product
      </label>
      <ProductSelect id="ti-product" products={products} value={pid} onChange={setPid} />
      {!byWeight && (
        <>
          <label className="lbl" htmlFor="ti-qty">
            How many {countWord(p) || "pieces"} in the box? <span className="font-normal">(leave blank if not counted)</span>
          </label>
          <Stepper id="ti-qty" value={qty} onChange={setQty} />
        </>
      )}
      <label className="lbl" htmlFor="ti-weight">
        Weight (lb){byWeight ? "" : ", if known"}
      </label>
      <input id="ti-weight" className="field" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value.replace(/[^0-9.]/g, ""))} />
      <label className="lbl" htmlFor="ti-pack">
        Pack date, if known
      </label>
      <input id="ti-pack" type="date" className="field" value={packDate} onChange={(e) => setPackDate(e.target.value)} />
      <label className="lbl" htmlFor="ti-lot">
        Lot, if known
      </label>
      <input id="ti-lot" className="field" inputMode="numeric" maxLength={6} value={lot} onChange={(e) => setLot(e.target.value.replace(/\D/g, ""))} />
      {error && <p className="note bad mt-2">{error}</p>}
      <div className="mt-3 flex justify-end">
        <button type="submit" className="btn" disabled={disabled}>
          Add to freezer
        </button>
      </div>
    </form>
  );
}
