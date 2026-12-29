"use client";

// Scan a box first, then say what happens to it (Lucas, 12/29/26; SPEC 34).
// Reading a label saves nothing: the card says what the box is and where it
// is, and offers only what makes sense. Only a tap on a button saves. Works
// from the phone's copy with no signal; older boxes are looked up with signal.

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCan, useMe } from "@/components/CurrentUser";
import { getDb } from "@/components/data/db";
import { BoxCard, countWord, freezerProducts, UnknownLabel } from "@/components/freezer/FreezerBits";
import FreezerScanner, { type ScanMode } from "@/components/freezer/FreezerScanner";
import GrindInto from "@/components/freezer/GrindInto";
import { keepGrind, readGrind } from "@/components/freezer/openGrind";
import ReturnBox, { sendReturn } from "@/components/freezer/ReturnBox";
import { useFreezerBundle } from "@/components/freezer/useFreezerBundle";
import OfflineStatus from "@/components/offline/OfflineStatus";
import { useOutbox } from "@/components/offline/OutboxProvider";
import ScanCatcher from "@/components/scan/ScanCatcher";
import { asksCount } from "@/lib/calc/boxReturn";
import { boxStatus, grindText, grindTotals, heldFor, olderBox, setAsideFor, takeWhy, type BoxRecords, type OpenGrind, type TakenBox } from "@/lib/calc/boxStatus";
import { countsByDefault, REMOVE_CHOICES } from "@/lib/calc/freezer";
import { startingCount } from "@/lib/calc/freezerScan";
import { boxCount, daysIn } from "@/lib/calc/freezerView";
import { fmt } from "@/lib/calc/num";
import { currentWeek, niceDate, pacificDate, todayISO } from "@/lib/dates";
import { findBoxRecords, type FreezerBoxRow, type FreezerProduct } from "@/lib/db/freezer";
import { formatWhen } from "@/lib/format";
import type { Action } from "@/lib/offline/outbox";
import { badScan, goodScan } from "@/lib/scan/feedback";
import { LOT_PATTERN, lotKey } from "@/lib/scan/flow";
import { parseLabel, type Gs1Box } from "@/lib/scan/gs1";
import { handOver, takeOver } from "@/lib/scan/handoff";
import { lookInTime, needsLookup } from "@/lib/scan/lookup";

type Card = {
  /** A new one for each scan, so nothing typed on the last card is left. */
  key: number;
  raw: string;
  box: Gs1Box;
  /** What the server had on a label this phone doesn't know. */
  found: BoxRecords | null;
  /** The phone doesn't have it, and the server couldn't be asked. */
  unsure: boolean;
  /** Picked for a label the app doesn't know. */
  picked: { id: string; confirmed: boolean } | null;
};
type View = "card" | "grind" | "aside" | "why" | "in" | "return";
type Shown = { ok: boolean; title: string; detail?: string } | null;

const MODE_KEY = "uvl-scan-a-box-mode";
/** The camera keeps seeing the same label: not read again until it's been out of view this long. */
const SAME_LABEL_MS = 6000;

/** "Mon, Dec 28" */
const dayName = (iso: string) => `${new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })}, ${niceDate(iso)}`;

function readMode(): ScanMode {
  try {
    const v = typeof window === "undefined" ? null : localStorage.getItem(MODE_KEY);
    return v === "bluetooth" || v === "camera" ? v : "";
  } catch {
    return "";
  }
}

export default function ScanBoxScreen() {
  const me = useMe();
  const isAdmin = me.role === "admin";
  const canFreezer = useCan("freezer").change;
  const canPack = useCan("packing").change;
  const { enqueue, online } = useOutbox();
  const bundle = useFreezerBundle();
  const data = bundle.data;

  const [mode, setModeState] = useState<ScanMode>(() => readMode());
  const setMode = (m: ScanMode) => {
    setModeState(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      // Storage off: it lasts until the page is closed.
    }
  };
  const [card, setCard] = useState<Card | null>(null);
  const [view, setView] = useState<View>("card");
  const [shown, setShown] = useState<Shown>(null);
  const [checking, setChecking] = useState(false);
  /** Another box scanned while something was typed on this card. */
  const [next, setNext] = useState<string | null>(null);
  const [grind, setGrindState] = useState<OpenGrind | null>(() => readGrind());
  const setGrind = (g: OpenGrind | null) => {
    setGrindState(g);
    keepGrind(g);
  };
  const [noting, setNoting] = useState<string | null>(null);
  /** The lot typed from the label, when the box has none. */
  const [lot, setLot] = useState("");
  const typed = useRef(false);
  const seq = useRef(0);
  const saving = useRef(false);
  const seen = useRef({ raw: "", at: 0 });
  const area = useRef<HTMLDivElement>(null);

  const products = useMemo(() => new Map((data?.products ?? []).map((p) => [p.id, p])), [data]);

  const show = () => area.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  function openCard(c: Omit<Card, "key">) {
    typed.current = false;
    setLot("");
    setView("card");
    setCard({ ...c, key: seq.current });
    setTimeout(show, 50);
  }
  function close(s: Shown) {
    typed.current = false;
    setCard(null);
    setNext(null);
    setView("card");
    setShown(s);
  }

  /** Saved. A box scanned meanwhile keeps its card; the line shows above it. */
  const finish = (mine: number, s: Shown) => (seq.current === mine ? close(s) : setShown(s));

  /** A label, from the scanner, the camera or typed. Saves nothing. */
  function onRead(raw: string) {
    if (!data) return;
    const now = Date.now();
    const again = raw === seen.current.raw && now - seen.current.at < SAME_LABEL_MS;
    seen.current = { raw, at: now };
    if (mode === "camera" && again) return;
    if (card && typed.current && raw !== card.raw) {
      badScan();
      setNext(raw);
      setTimeout(show, 50);
      return;
    }
    void read(raw);
  }

  async function read(raw: string) {
    if (!data) return;
    const mine = ++seq.current;
    setNext(null);
    setNoting(null);
    const r = parseLabel(raw);
    if (!r.ok) {
      badScan();
      setChecking(false);
      return close({ ok: false, title: r.message, detail: " Scan it again." });
    }
    const box = r.box;
    const today = todayISO();
    let found: BoxRecords | null = null;
    let unsure = false;
    if (boxStatus(box, records(data, null), today).kind === "none" && needsLookup(box, { today, inFreezer: false })) {
      setCard(null);
      setShown(null);
      setChecking(true);
      const l = await lookInTime(online && !bundle.fromPhone, (signal) => findBoxRecords(getDb(), box.gtin, box.serial!, signal));
      // Another box was scanned meanwhile: that one is the card.
      if (mine !== seq.current) return;
      setChecking(false);
      found = l.checked ? l.found : null;
      unsure = !l.checked;
    }
    setChecking(false);
    goodScan();
    setShown(null);
    openCard({ raw, box, found, unsure, picked: null });
  }

  // Opened from "Not for an order" on Scan boxes: that box, already read.
  const ready = !!data;
  const readRef = useRef(read);
  useEffect(() => {
    readRef.current = read;
  });
  useEffect(() => {
    if (!ready) return;
    const h = takeOver("box");
    if (h) void readRef.current(h.raw);
  }, [ready]);

  if (bundle.error && !data)
    return (
      <p className="note bad">
        Couldn&apos;t load the freezer, and this phone has no copy yet. Find signal and open Scan a box once. ({bundle.error})
      </p>
    );
  if (!data) return <div className="empty">Loading...</div>;

  const today = todayISO();
  const scan = data.scan;
  const status = card ? boxStatus(card.box, records(data, card.found), today) : null;
  const known = status && status.kind !== "none" ? knownProduct(status) : null;
  const gtinProduct = card ? data.gtins.find((g) => g.gtin === card.box.gtin)?.product_id : undefined;
  const productId = known ?? gtinProduct ?? card?.picked?.id ?? null;
  const product = productId ? products.get(productId) : undefined;
  const totals = grind ? grindTotals(scan.takes, grind.id) : null;
  const labelLot = card ? (card.box.lot ?? data.lots.find((l) => lotKey(l.gtin, l.pack_date) === lotKey(card.box.gtin, card.box.packDate))?.lot ?? null) : null;

  /** Save one thing on the phone, then ready for the next box. Two quick taps save once. */
  async function save(a: Action, ok: Shown) {
    if (saving.current) return false;
    saving.current = true;
    const mine = seq.current;
    const had = typed.current;
    typed.current = false;
    try {
      await enqueue(a);
    } catch {
      typed.current = had;
      badScan();
      setShown({ ok: false, title: "Couldn't save on this phone.", detail: " Try again." });
      return false;
    } finally {
      saving.current = false;
    }
    goodScan();
    finish(mine, ok);
    return true;
  }

  const says = (b: { weight_lb: number | null; serial: string | null }) => [b.weight_lb ? `${fmt(b.weight_lb)} lb` : "", b.serial ? `Serial ${b.serial}` : ""].filter(Boolean).join(" · ");
  const typedLot = lot.trim();
  const lotOk = !typedLot || LOT_PATTERN.test(typedLot);

  function take(box: FreezerBoxRow, how: { reason: string; note: string; grind: OpenGrind | null }) {
    if (!lotOk) return setShown({ ok: false, title: "A lot is 6 digits." });
    const g = how.grind;
    const aside = setAside(box);
    return save(
      {
        type: "freezer-take",
        client_id: crypto.randomUUID(),
        box,
        reason: how.reason,
        note: how.note,
        lot: box.lot ? null : typedLot || labelLot,
        grind: g ? { id: g.id, into: g.into, note: g.note } : null,
        release: !!aside?.named,
        by: me.displayName,
        at: new Date().toISOString(),
      },
      { ok: true, title: g ? `Out for ${g.into}: ${product?.name ?? "box"}` : `Taken out: ${product?.name ?? "box"}`, detail: ` ${says(box)}` },
    );
  }
  const setAside = (box: FreezerBoxRow) =>
    setAsideFor(box, { pulls: scan.pulls, holds: scan.holds, needs: scan.needs, onHand: data.onHand });

  async function startGrind(box: FreezerBoxRow, into: string, note: string) {
    // The same thing again today: these boxes go on the same record.
    const g: OpenGrind = grind && grind.into.toLowerCase() === into.toLowerCase() ? { ...grind, note: note || grind.note } : { id: crypto.randomUUID(), into, note, day: today };
    if (await take(box, { reason: "combined", note: "", grind: g })) {
      setGrind(g);
      if (grind?.id === g.id && note) void enqueue({ type: "grind-note", id: g.id, note });
    }
  }

  const putBack = (t: TakenBox) =>
    save(
      { type: "freezer-put-back", client_id: crypto.randomUUID(), take: t, at: new Date().toISOString() },
      t.reason === "sold"
        ? { ok: true, title: `It came back: ${product?.name ?? "box"}`, detail: ` ${says(t.box)}. In the freezer. The invoice may need a credit. Tell Raven.` }
        : { ok: true, title: `Put back in the freezer: ${product?.name ?? "box"}`, detail: ` ${says(t.box)}` },
    );

  /** A label the app has no box for goes in as a new one: the same rules as Add to freezer. */
  const putIn = (v: { qty: number; count: number | null; weightLb: number | null; lot: string | null }) => {
    if (!card || !productId) return;
    const b = card.box;
    void save(
      {
        type: "freezer-add",
        via: "scanned in (Scan a box)",
        box: {
          client_id: crypto.randomUUID(),
          product_id: productId,
          qty: v.qty,
          count_in_box: v.count,
          weight_lb: v.weightLb,
          gtin: b.gtin,
          serial: b.serial,
          serial_date: b.serialDate,
          case_no: b.caseNo,
          pack_date: b.packDate,
          lot: v.lot,
          raw_scan: card.raw,
          product_confirmed: !!gtinProduct || !!card.picked?.confirmed,
          source: "scan",
          reason: "added_manually",
          note: "",
          added_on: today,
          week_id: null,
          counts_as_income: isAdmin && countsByDefault({ reason: "added_manually", packDate: b.packDate, addedOn: today }),
          at: new Date().toISOString(),
        },
      },
      { ok: true, title: `Put in the freezer: ${product?.name ?? "box"}`, detail: ` ${says({ weight_lb: v.weightLb, serial: b.serial })}` },
    );
  };

  const packLink = (label: string, main: boolean) => (
    <a href="/packing/scan" className={`bigbtn mt-0! grid place-items-center text-center no-underline ${main ? "" : "alt"}`} onClick={() => card && handOver("pack", card.raw, mode)}>
      {label}
    </a>
  );
  const btn = (label: string, main: boolean, go: () => void) => (
    <button type="button" className={`bigbtn mt-0! ${main ? "" : "alt"}`} onClick={go}>
      {label}
    </button>
  );

  /** The card's facts: the same on every card. */
  const facts = () => {
    if (!card || !status) return null;
    const b = card.box;
    const rec = status.kind === "in" ? status.box : "take" in status && status.take ? status.take.box : null;
    const pack = status.kind === "packed" || status.kind === "shipped" || status.kind === "loose" ? status.box : null;
    const lb = rec?.weight_lb ?? pack?.weight ?? b.weightLb;
    const count = rec ? (status.kind === "in" ? boxCount(rec) : rec.count_in_box) : null;
    const theLot = pack?.lot ?? rec?.lot ?? labelLot;
    const packed = rec?.pack_date ?? pack?.packDate ?? b.packDate;
    return (
      <>
        <h3 className="m-0 text-[1.4rem]">{product?.name ?? "Product not known"}</h3>
        <dl className="dup-facts mt-1!">
          <dt>Weight</dt>
          <dd>{lb ? `${fmt(lb)} lb` : "Not weighed"}</dd>
          {count != null && (
            <>
              <dt>Count</dt>
              <dd>
                {fmt(count)} {countWord(product)}
              </dd>
            </>
          )}
          <dt>Serial</dt>
          <dd>{b.serial ?? "None on the label"}</dd>
          <dt>Lot</dt>
          <dd>{theLot ?? "Lot not recorded"}</dd>
          <dt>Packed</dt>
          <dd>{packed ? niceDate(packed) : "Not recorded"}</dd>
        </dl>
      </>
    );
  };

  const where = (text: React.ReactNode, tone: "ok" | "warn" = "ok") => (
    <p className={`mt-3 mb-0 rounded-lg px-3 py-2 text-[1.15rem] ${tone === "ok" ? "bg-ok" : "bg-warn"}`}>{text}</p>
  );
  const actions = (...a: (React.ReactNode | false | null)[]) => {
    const list = a.filter(Boolean);
    return list.length ? (
      <div className="mt-3 grid gap-2">
        {list.map((x, i) => (
          <div key={i}>{x}</div>
        ))}
      </div>
    ) : null;
  };
  const takenOut = (t: TakenBox) => `Taken out ${dayName(t.taken_on)}${t.by ? ` by ${t.by}` : ""}${takeWhy(t)}`;

  const cardBody = () => {
    if (!card || !status) return null;
    switch (status.kind) {
      case "in": {
        const box = status.box;
        const days = daysIn(box.added_on, today);
        const who = heldFor(box.product_id, scan.holds, scan.needs);
        const aside = setAside(box);
        const older = olderBox(box, data.boxes);
        const part = box.qty_left < box.qty;
        const missing = !box.lot && !labelLot;
        if (view === "grind") return <GrindInto start={grind?.into} onBack={() => setView("card")} onSave={(into, note) => void startGrind(box, into, note)} />;
        if (view === "why") return <WhyOut onBack={() => setView("card")} onSave={(reason, note) => void take(box, { reason, note, grind: null })} />;
        if (view === "aside")
          return (
            <>
              {where(
                aside?.named ? `This box is set aside for ${aside.who}. Use it anyway?` : `${product?.name ?? "This product"} is held for ${aside?.who ?? "an order"}, with none to spare. Use it anyway?`,
                "warn",
              )}
              {actions(
                btn("Use it anyway", true, () => (grind ? void take(box, { reason: "combined", note: "", grind }) : setView("grind"))),
                btn("No, leave it in the freezer", false, () => close({ ok: true, title: "Left in the freezer.", detail: " Nothing was saved." })),
              )}
            </>
          );
        return (
          <>
            {where(
              <>
                <b>In the freezer</b>, {days === 0 ? "in today" : `${days} ${days === 1 ? "day" : "days"} in`}.{aside?.named ? ` Set aside for ${aside.who}.` : who.length ? ` Held for ${who.join(", ")}.` : ""}
                {part && " Part of it was taken out."}
              </>,
            )}
            {older && (
              <p className="scanwarn mb-0">
                An older box of this is in the freezer: {older.pack_date ? `packed ${niceDate(older.pack_date)}` : `in ${niceDate(older.added_on)}`}
                {older.serial ? `, serial ${older.serial}` : ""}.
              </p>
            )}
            {missing && canFreezer && (
              <>
                <label className="lbl" htmlFor="sb-lot">
                  Lot, if you can read it
                </label>
                <input id="sb-lot" className="field" inputMode="numeric" maxLength={6} placeholder="6 digits" value={lot} onChange={(e) => setLot(e.target.value.replace(/\D/g, ""))} />
                {!lotOk && <p className="note bad mt-1 mb-0">A lot is 6 digits.</p>}
              </>
            )}
            {grind && canFreezer
              ? actions(
                  btn("Add to this grind", true, () => (aside ? setView("aside") : void take(box, { reason: "combined", note: "", grind }))),
                  canPack && packLink("Pack for an order", false),
                  btn("Take out for another reason", false, () => setView("why")),
                )
              : actions(
                  canPack && packLink("Pack for an order", true),
                  canFreezer && btn("Grind or combine", !canPack, () => setView(aside ? "aside" : "grind")),
                  canFreezer && btn("Take out for another reason", false, () => setView("why")),
                )}
          </>
        );
      }
      case "out":
        return (
          <>
            {where(
              <>
                <b>Not in the freezer.</b> {takenOut(status.take)}.
              </>,
              "warn",
            )}
            {canFreezer && actions(btn("Put it back in the freezer", true, () => void putBack(status.take)))}
          </>
        );
      case "sold":
        return (
          <>
            {where(
              <>
                <b>Sold</b>
                {status.take.note.trim() ? ` to ${status.take.note.trim()}` : ", with no name saved"}, {niceDate(status.take.taken_on)}
                {status.take.by ? `, by ${status.take.by}` : ""}.
              </>,
              "warn",
            )}
            {canFreezer && (
              <>
                {actions(btn("It came back", true, () => void putBack(status.take)))}
                <p className="small muted mt-2 mb-0">It goes back in the freezer. The sale stays as it is, so the invoice may need a credit. Tell Raven.</p>
              </>
            )}
          </>
        );
      case "fixed":
        return where(
          status.take.source_log_id && status.take.reason !== "half_whole" ? (
            <>
              <b>Not in the freezer.</b> It came out with an Add or take out entry on {niceDate(status.take.taken_on)}
              {status.take.note.trim() ? ` (${status.take.note.trim()})` : ""}. To put it back, remove that entry in Recent changes on the Freezer page.
            </>
          ) : (
            <>
              <b>Not in the freezer.</b> It went to a half or whole order on {niceDate(status.take.taken_on)}
              {status.take.note.trim() ? ` (${status.take.note.trim()})` : ""}. To put it back, change that order on Half and whole.
            </>
          ),
          "warn",
        );
      case "packed":
        return (
          <>
            {where(
              <>
                <b>Packed for {status.box.customer}</b> today{status.box.pallet ? `, pallet ${status.box.pallet}` : ""}
                {status.box.week_id ? `; week of ${niceDate(status.box.week_id)}` : ""}.
              </>,
              "warn",
            )}
            {canPack && actions(packLink("Open in Scan boxes", true))}
          </>
        );
      case "shipped":
        if (view === "return")
          return (
            <ReturnBox
              b={status.back}
              product={product}
              onCancel={() => setView("card")}
              onReturn={(count) => {
                const mine = seq.current;
                sendReturn(enqueue, status.back, product, count, "Scan a box")
                  .then(() => {
                    goodScan();
                    finish(mine, { ok: true, title: `Returned to inventory: ${product?.name ?? "box"}`, detail: ` ${fmt(status.back.weight)} lb · From ${status.back.customer} · Serial ${status.back.serial}` });
                  })
                  .catch(() => close({ ok: false, title: "Couldn't save on this phone.", detail: " Scan it again." }));
              }}
            />
          );
        return (
          <>
            {where(
              <>
                <b>Packed for {status.box.customer}</b>, {niceDate(pacificDate(status.back.at))}
                {status.box.week_id ? `; week of ${niceDate(status.box.week_id)}` : ""}
                {status.box.invoice ? `, INV ${status.box.invoice}` : ""}.
              </>,
              "warn",
            )}
            {(canFreezer || canPack) && actions(btn("Return to inventory", true, () => setView("return")))}
          </>
        );
      case "loose": {
        const from = !!status.take;
        const l = status.box;
        if (view === "in")
          return (
            <CountIn
              product={product}
              onBack={() => setView("card")}
              onSave={(count) => putLooseIn(l, count)}
            />
          );
        return (
          <>
            {where(
              <>
                <b>Not assigned to a store.</b>
                {from ? " It came from the freezer." : ""}
              </>,
              "warn",
            )}
            {actions(
              (canFreezer || canPack) && btn(from ? "Put it back in the freezer" : "Put in freezer", true, () => (!from && asksCount(product) ? setView("in") : putLooseIn(l, null))),
              canPack && packLink("Pack for an order", false),
            )}
          </>
        );
      }
      case "none": {
        if (!productId)
          return canFreezer ? (
            <UnknownLabel
              products={freezerProducts(data.products)}
              isAdmin={isAdmin}
              onSkip={() => close({ ok: true, title: "Skipped.", detail: " Nothing was saved." })}
              onPick={(pid) => {
                // An admin teaches the label; the app knows it from now on.
                if (isAdmin) void enqueue({ type: "gtin-map", gtin: card.box.gtin, product_id: pid, via: "barcode taught (Scan a box)" });
                typed.current = false;
                setCard({ ...card, picked: { id: pid, confirmed: isAdmin } });
              }}
            />
          ) : (
            where("This product isn't known.", "warn")
          );
        if (view === "in") {
          const start = startingCount(product, card.box.weightLb, undefined);
          return (
            <BoxCard
              product={product}
              weightLb={card.box.weightLb}
              lot={labelLot}
              qtyIsWeight={start.isWeight}
              serial={card.box.serial}
              confirmed={!!gtinProduct || !!card.picked?.confirmed}
              addLabel="Put in freezer"
              onAdd={putIn}
              onCancel={() => setView("card")}
            />
          );
        }
        const byWeight = product?.unit === "lb" && !!card.box.weightLb;
        return (
          <>
            {where(
              card.unsure ? "This phone doesn't have this box. It may be older, or new. Check again with signal." : !card.box.serial ? "No serial number on this label, so the app can't tell which box it is." : <b>Not in the app yet.</b>,
              "warn",
            )}
            {actions(
              canFreezer &&
                btn("Put in freezer", true, () => (byWeight ? putIn({ qty: card.box.weightLb!, count: null, weightLb: card.box.weightLb, lot: labelLot }) : setView("in"))),
              canPack && packLink("Pack for an order", !canFreezer),
            )}
          </>
        );
      }
    }
  };

  /** Off Packing and into the freezer, in one step: the same as Leftover? Put in freezer there. */
  function putLooseIn(l: Extract<NonNullable<typeof status>, { kind: "loose" }>["box"], count: number | null) {
    const back = status?.kind === "loose" && !!status.take;
    void save(
      {
        type: "box-to-freezer",
        via: back ? "put back in the freezer (Scan a box)" : "leftover put in the freezer (Scan a box)",
        ...(l.weightId.startsWith("local:") ? { weight_client_id: l.clientId ?? "" } : { weight_id: l.weightId }),
        box: {
          client_id: crypto.randomUUID(),
          product_id: l.productId,
          qty: product?.unit === "lb" ? l.weight : (count ?? 1),
          count_in_box: product?.unit === "lb" ? null : count,
          weight_lb: l.weight,
          gtin: l.gtin,
          serial: l.serial,
          serial_date: null,
          case_no: l.caseNo,
          pack_date: l.packDate,
          lot: l.lot,
          raw_scan: null,
          product_confirmed: true,
          source: "packing",
          reason: "leftover",
          note: "",
          added_on: today,
          week_id: l.week || currentWeek(),
          counts_as_income: !back,
          at: new Date().toISOString(),
        },
      },
      { ok: true, title: `${back ? "Put back" : "Put"} in the freezer: ${product?.name ?? "box"}`, detail: ` ${fmt(l.weight)} lb · Serial ${l.serial}` },
    );
  }

  return (
    <>
      {mode === "bluetooth" && <ScanCatcher onRead={onRead} />}
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <h2 className="mr-auto">Scan a box</h2>
        <Link className="btn ghost" href="/freezer">
          Freezer
        </Link>
      </div>
      <OfflineStatus savedAt={bundle.savedAt} fromPhone={bundle.fromPhone} />

      {grind && totals && (
        <div className="scanmode mt-3 bg-ok!" role="status">
          <span className="min-w-0 flex-1 text-[1.1rem] [overflow-wrap:anywhere]">
            <b>Out for {grind.into}:</b> {grindText(totals)}
            {canFreezer && noting == null && totals.boxes.length > 0 && (
              <button type="button" className="copy block min-h-[44px] p-0 text-left" onClick={() => setNoting(scan.grinds.find((g) => g.id === grind.id)?.note ?? grind.note)}>
                {(scan.grinds.find((g) => g.id === grind.id)?.note ?? grind.note) || "Anything else going in?"}
              </button>
            )}
          </span>
          <button type="button" className="btn min-h-[52px] px-6" onClick={() => (setGrind(null), setNoting(null))}>
            Done
          </button>
          {noting != null && (
            <form
              className="flex w-full flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void enqueue({ type: "grind-note", id: grind.id, note: noting.trim() });
                setGrind({ ...grind, note: noting.trim() });
                setNoting(null);
              }}
            >
              <label className="grid flex-1 gap-1">
                <span className="lbl m-0">Anything else going in?</span>
                <input className="field" maxLength={300} value={noting} placeholder="Kathy's legs, about 40 lb" onChange={(e) => setNoting(e.target.value)} />
              </label>
              <button type="submit" className="btn">
                Save
              </button>
            </form>
          )}
        </div>
      )}

      <div ref={area} className="scan-area">
        {checking && (
          <p className="note mt-3" role="status">
            Checking this label...
          </p>
        )}
        {shown && (
          <div className={`scanresult mt-3 ${shown.ok ? "ok" : "bad"}`} role="status" aria-live="assertive">
            <b>{shown.title}</b>
            {shown.detail}
          </div>
        )}
        {next && (
          <div className="scanq" role="alertdialog" aria-label="Another box was scanned">
            <b className="block text-lg">You scanned another box.</b>
            <p className="mt-1 mb-2">What you typed on this one isn&apos;t saved. Leave it?</p>
            <div className="grid gap-2">
              {btn("Stay on this box", true, () => setNext(null))}
              {btn("Leave it, show the new box", false, () => void read(next))}
            </div>
          </div>
        )}
        {card && status && (
          <div key={card.key} className={view === "return" && status.kind === "shipped" ? "" : "route-card"} role="dialog" aria-label="This box" onInput={() => (typed.current = true)}>
            {!(view === "return" && status.kind === "shipped") && facts()}
            {cardBody()}
            {bundle.fromPhone && !card.unsure && (
              <p className="small muted mt-3 mb-0">No signal. This is what this phone knew{bundle.savedAt ? ` at ${formatWhen(bundle.savedAt)}` : ""}.</p>
            )}
          </div>
        )}
        {!card && !checking && mode && <p className="mt-3 mb-0 text-[1.1rem]">Scan any box to see what it is and where it is. Nothing is saved until you tap a button.</p>}
        <FreezerScanner quiet mode={mode} setMode={setMode} paused={false} onRead={onRead} />
      </div>
    </>
  );
}

/** What the phone has, and what the server found for this label. */
function records(data: NonNullable<ReturnType<typeof useFreezerBundle>["data"]>, found: BoxRecords | null): BoxRecords {
  const mine = { boxes: data.boxes, takes: data.scan.takes, held: data.held, loose: data.scan.loose };
  if (!found) return mine;
  return { boxes: [...mine.boxes, ...found.boxes], takes: [...mine.takes, ...found.takes], held: [...mine.held, ...found.held], loose: [...mine.loose, ...found.loose] };
}

function knownProduct(s: Exclude<ReturnType<typeof boxStatus>, { kind: "none" }>): string | null {
  switch (s.kind) {
    case "in":
      return s.box.product_id;
    case "packed":
    case "shipped":
    case "loose":
      return s.box.productId ?? null;
    default:
      return s.take.box.product_id;
  }
}

/** Take out for another reason: today's choices, one tap each. */
function WhyOut({ onSave, onBack }: { onSave: (reason: string, note: string) => void; onBack: () => void }) {
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const ok = !!reason && (reason !== "other" || !!note.trim());
  return (
    <div>
      <h3 className="mt-3 mb-2 text-[1.35rem]">Why is it coming out?</h3>
      <div className="grid gap-2" role="group" aria-label="Why is it coming out?">
        {REMOVE_CHOICES.filter(([v]) => v !== "not_found").map(([v, label]) => (
          <button key={v} type="button" className={`bigbtn mt-0! ${reason === v ? "" : "alt"}`} aria-pressed={reason === v} onClick={() => setReason(v)}>
            {label}
          </button>
        ))}
      </div>
      {reason && (
        <>
          <label className="lbl" htmlFor="why-note">
            {reason === "sold" ? "Who bought it?" : reason === "other" ? "What happened?" : "Note (optional)"}
          </label>
          <input id="why-note" className="field" value={note} onChange={(e) => setNote(e.target.value)} />
        </>
      )}
      <p className="small muted mt-2 mb-0">The box comes out of the freezer. No order or invoice changes.</p>
      <div className="mt-3 grid gap-2">
        <button type="button" className="bigbtn mt-0!" disabled={!ok} onClick={() => onSave(reason, note.trim())}>
          Take the box out
        </button>
        <button type="button" className="bigbtn alt mt-0!" onClick={onBack}>
          Back
        </button>
      </div>
    </div>
  );
}

/** How many are in a leftover box, if someone counted. Skip is as easy as typing. */
function CountIn({ product, onSave, onBack }: { product: FreezerProduct | undefined; onSave: (count: number | null) => void; onBack: () => void }) {
  const [count, setCount] = useState("");
  const n = Number(count);
  return (
    <div>
      <p className="mt-3 mb-0">It comes off Packing and counts as this week&apos;s freezer income.</p>
      <label className="lbl big" htmlFor="in-count">
        How many {countWord(product)} in this box? <span className="font-normal">(if you know)</span>
      </label>
      <input id="in-count" className="field big" inputMode="decimal" value={count} onChange={(e) => setCount(e.target.value.replace(/[^0-9.]/g, ""))} />
      <div className="mt-3 grid gap-2">
        <button type="button" className="bigbtn mt-0!" disabled={count !== "" && !(n > 0)} onClick={() => onSave(n > 0 ? n : null)}>
          Put in freezer
        </button>
        <button type="button" className="bigbtn alt mt-0!" onClick={onBack}>
          Back
        </button>
      </div>
    </div>
  );
}
