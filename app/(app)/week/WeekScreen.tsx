"use client";

// This week (SPEC 5.4), the weekly overview: how many lambs to order and
// whether the carcass balances, the week's steps (orders, cut sheet, box
// labels, packing) each tapping through to its page, then the planning.

import { useCan } from "@/components/CurrentUser";
import ViewOnly from "@/components/ViewOnly";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getDb, useStaffData } from "@/components/data/StaffData";
import { useLive } from "@/components/data/useLive";
import { useWeekData } from "@/components/data/useWeekData";
import { useToast } from "@/components/Toast";
import { useWeek, WEEK_CHANGED, WeekBar } from "@/components/Week";
import { customerRank, displayName, isDone, orderingCustomers } from "@/lib/calc/customers";
import { addDays, niceDate, todayISO } from "@/lib/dates";
import { loadDueFollowUps, type DueFollowUp } from "@/lib/db/load";
import { packRows, packStats, type PackLine } from "@/lib/calc/packing";
import { packedWith } from "@/lib/calc/packTogether";
import { fmt, num } from "@/lib/calc/num";
import { legBreakdown, legBreakdownText, shortParts, weekNumbers } from "@/lib/calc/summary";
import { packPartIncludes, partPackSizes } from "@/lib/calc/packs";
import { plannedExtras, sharedNote, sharedTakes, wholeLeft, wholeNeed, type PartRow } from "@/lib/calc/week";
import { firmLines, weekCalc, willGetLines } from "@/lib/weekCalc";
import { useFreezerStock } from "@/components/freezer/useFreezerStock";
import { cutSheetFreezerLines } from "@/lib/calc/fromFreezer";
import { countWord } from "@/lib/calc/freezerView";
import ExtrasPanel from "./ExtrasPanel";
import VoiceOrdersBanner from "@/components/VoiceOrdersBanner";
import { qtyWords } from "@/lib/calc/carcassReport";
import Working from "./Working";
import { leTrimCutLines, leTrimShortText } from "@/lib/calc/leTrim";
import { labelCustomer, labelList } from "@/lib/calc/labels";
import { cantConvert, notWholePacks, unitWord } from "@/lib/calc/units";
import { formatDateTime } from "@/lib/format";
import { addExtraLambs, removeExtraLambs, saveWeek, setFollowUpDone } from "@/lib/db/save";
import { loadCutSheet } from "@/lib/db/cutsheet";
import { sheetProblems, sheetStatus, specMapOf } from "@/lib/cutsheetView";
import type { ExtraLambReason, ExtraLambRow, WeekRow } from "@/lib/db/types";

export default function WeekScreen() {
  const { week } = useWeek();
  const { catalog, customers, error: loadError } = useStaffData();
  const { data, error, refresh } = useWeekData(week);
  const toast = useToast();
  const db = getDb();
  const canChange = useCan("week").change;
  const seeCutSheet = useCan("cutsheet").view;
  const seeNotes = useCan("callnotes").view;
  const seeFreezer = useCan("freezer").view;
  const seeHalfWhole = useCan("halfwhole").view;
  const seePacking = useCan("packing").view;
  const seeCalls = useCan("calls").view;
  const seeOrders = useCan("orders").view;
  // Order lines From freezer (12/11/26): what's free, to warn when more is promised than there is.
  const stock = useFreezerStock();

  if (loadError || error) return <p className="note bad">Couldn&apos;t load this week: {loadError || error}</p>;
  if (!catalog || !customers || !data)
    return (
      <>
        <WeekBar />
        <div className="empty">Loading this week...</div>
      </>
    );

  const w = data.weekRow;
  // The week's ONE lamb count is worked out in calcWeek (lib/weekCalc.ts): your
  // number, else the cut sheet total, else the count from orders. Every lamb
  // number on this screen comes from `n` (see lib/calc/oneLambCount.test.ts).
  // Requested lines count too; the saved Le Trim plan takes from the extras.
  const { c, cs, short, requested, leTrim: lt, extras: fills, extraLines } = weekCalc(data, catalog, { rank: customerRank(customers.byId) });
  const n = weekNumbers(c, cs, w?.process_date ?? null);
  const message = n.message;
  const balanceGroups = [
    { title: "Main cuts", sub: "You plan for these.", rows: c.rows.filter((r) => r.planned) },
    { title: "Comes with every lamb", sub: "No need to plan.", rows: c.rows.filter((r) => !r.planned) },
  ];
  // What's still spare after "Only if extra" lines take theirs (11/8/26).
  const extras = plannedExtras(extraLines.length ? c.rows.map((r) => (fills.left.has(r.part.id) ? { ...r, left: fills.left.get(r.part.id)! } : r)) : c.rows);
  // Le Trim by weight (10/29/26): from what's spare, and about how many extra average-size lambs if that's short.
  const leTrim = lt.ordered;
  const leTrimPlanned = data.leTrim != null;
  const leTrimShort = leTrim.lb > 0 ? leTrimShortText(lt.need) : null;
  // Extra lambs once there's a cut sheet: Kathy puts them in her sets (Lucas, 10/29/26).
  const cutSheetShort = c.source === "cut sheet" && c.extra > 0 && c.cutSheetLambs < c.recommended;
  // The box label list, to say whether it needs printing again (SPEC 12.5).
  const labels = labelList(
    [...data.orders.values()].map((o) => {
      const cu = customers.byId.get(o.customer_id);
      const parent = cu?.parent_customer_id ? customers.byId.get(cu.parent_customer_id) : undefined;
      const name = cu ? labelCustomer(cu.name, parent?.name) : "";
      // What it goes out as ("Only if extra" lines: what they'll get), as Packing prints it.
      return { customer: name, sortKey: name, ...willGetLines(o, catalog.productById) };
    }),
    catalog.productById,
    catalog.boxes,
  );
  const noBoxCount = labels.noBoxProducts.length;
  const legs = legBreakdownText(legBreakdown(c.withShort, catalog.products));
  // Lines in pounds for a product with no weight per piece count as nothing.
  const uncounted = [...data.orders.values()].flatMap((o) => cantConvert(firmLines(o), o.units, catalog.productById));
  // Lines in single pieces that don't make whole packs ("15 Mixed Shanks" at 2 a pack; 11/10/26).
  const oddPacks = [...data.orders.entries()].flatMap(([cid, o]) => {
    const c = customers.byId.get(cid);
    return notWholePacks(o.lines, o.units, catalog.productById).map((x) => ({ ...x, customer: c ? displayName(c, customers.byId) : "A customer" }));
  });

  // From freezer (12/11/26): listed so it's clear they aren't missing from the count, and a warning when more is promised than is free.
  const fzLines = cutSheetFreezerLines(
    [...data.orders.values()].map((o) => {
      const cu = customers.byId.get(o.customer_id);
      return { customer: cu ? displayName(cu, customers.byId) : "A customer", lines: o.lines, units: o.units, freezer: o.freezer };
    }),
    catalog.productById,
  ).map((t) => t.replace("From freezer (not cut): ", ""));
  const fzOver = (stock.view?.rows ?? []).filter((r) => (r.heldOrders ?? 0) > 0 && r.free != null && r.free < 0);

  const ordering = orderingCustomers(customers.list);
  const answered = ordering.filter((cu) => isDone(data.orders.get(cu.id)?.status)).length;
  // A line is packed once it has a weight or is marked not filled.
  const { done: linesPacked, total: linesTotal } = packStats(
    [...data.orders.values()].map((o) => ({ o, ...willGetLines(o, catalog.productById) })).map(({ o, lines, units }) => ({
      // Products packed in one box (Heart, Liver, Kidney) are one line, as on Packing (11/10/26).
      lines: packRows(
        Object.entries(lines)
          .filter(([, q]) => q > 0)
          .map(([pid, q]): [string, PackLine] => [
            pid,
            {
              ordered: q,
              unit: units[pid] ?? catalog.productById.get(pid)?.unit ?? "each",
              // A box of any of them counts for each.
              weight: packedWith(pid, catalog.products).reduce((sum, id) => sum + (data.packed.get(o.id)?.[id] ?? 0), 0),
              count: null,
              shorted: !!data.shorted.get(o.id)?.has(pid),
              flagged: false,
              flagNote: "",
            },
          ]),
        (pid) => packedWith(pid, catalog.products),
        (pid) => catalog.productById.get(pid)?.name ?? pid,
      ).map((r) => r.line),
    })),
  );
  const shortCount = Object.values(short).reduce((a, b) => a + b, 0);
  const unconfirmed = catalog.parts.filter((p) => !p.confirmed).length;
  const processor = catalog.settings?.processor_name || "Mohawk";

  async function save(patch: Partial<Omit<WeekRow, "id">>) {
    const err = await saveWeek(db, week, patch);
    if (err) toast("Couldn't save. Check the internet connection.");
    else toast("Saved");
    refresh();
    // Every week bar on screen reads the week again ("No processing this week").
    if ("no_processing" in patch) window.dispatchEvent(new Event(WEEK_CHANGED));
  }

  // A holiday week (11/11/26): no orders, cutting or packing. Nothing is deleted; it can be turned back on.
  const off = !!w?.no_processing;
  const ordersIn = [...data.orders.values()].filter((o) => o.status === "ordered").length;
  function markNoProcessing() {
    const note = window.prompt(
      `No orders, cutting or packing for the week of ${niceDate(week)}?\n\nWhy, in a few words (it shows on every screen for this week):`,
      "",
    );
    if (note == null) return;
    void save({ no_processing: true, no_processing_note: note.trim() });
  }

  const unit = (row: PartRow) => (row.part.unit === "lb" ? " lb" : "");

  // Shanks are ordered in packs, so they show in packs here (the math stays in shanks).
  const packSizes = partPackSizes(catalog.products);
  const shortLine = shortParts(c.rows, packSizes);
  const packIncludes = [...packSizes].flatMap(([id, size]) =>
    packPartIncludes(id, catalog.parts.find((p) => p.id === id)?.name ?? id, size, catalog.products, c.withShort),
  );
  const labelsChanged = !!w?.labels_hash && w.labels_hash !== labels.hash;

  return (
    <>
      <WeekBar processDate={w?.process_date} schedule />
      <VoiceOrdersBanner />
      {!canChange && <ViewOnly what="this week's settings" />}
      {off && (
        <section className="panel mt-2">
          <h3>No processing this week</h3>
          <p className="mt-1 mb-0">
            {w?.no_processing_note ? <b>{w.no_processing_note}. </b> : null}
            Nobody is called, nothing is cut or packed, and this week&apos;s steps are left off. Truck and driver costs are $0 on the Weekly P&amp;L. The next week is the week of{" "}
            {niceDate(addDays(week, 7))}.
          </p>
          {ordersIn > 0 && (
            <p className="note bad mt-2 mb-0">
              {ordersIn} order{ordersIn === 1 ? " is" : "s are"} already entered for this week. Move {ordersIn === 1 ? "it" : "them"} to another
              week on Orders, or turn processing back on.
            </p>
          )}
          {canChange && (
            <button type="button" className="btn ghost mt-3" onClick={() => void save({ no_processing: false, no_processing_note: "" })}>
              Turn processing back on
            </button>
          )}
        </section>
      )}

      {unconfirmed > 0 && (
        <p className="note small">
          {unconfirmed} of the parts-per-lamb numbers are still starting guesses. The lamb count is only as good as
          those numbers.{" "}
          <Link href="/setup/parts" className="copy text-[.85rem]">
            Review them in Setup
          </Link>
        </p>
      )}

      {/* The weekly overview (change request 10/21/26): the count and the balance, the week's steps, then planning. */}
      <div className="grid2">
        <div className="panel">
          <div className="count">
            <div className="big num">{n.headline}</div>
            <div className="max-w-[34ch] pb-1.5">
              <h2>lambs to order</h2>
              {n.sourceLine && <div className="font-semibold">{n.sourceLine}.</div>}
              {n.carcassLine && <div className="font-semibold">{n.carcassLine}.</div>}
              {c.recommended > 0 && <div className="small muted">Average-size lambs. Smaller or bigger lambs need more or fewer.</div>}
              {requested.length > 0 && (
                <div className="small">
                  Includes {requested.length} requested line{requested.length === 1 ? "" : "s"} not confirmed yet.
                </div>
              )}
              <div className="muted">
                {c.recommended === 0
                  ? "No orders entered for this week yet."
                  : c.driver
                    ? `${c.source === "orders" ? "Set" : "Orders: set"} by ${c.driver.part.name.toLowerCase()}. ${fmt(wholeNeed(c.driver))}${unit(c.driver)} needed, ${fmt(c.driver.part.per_lamb)}${unit(c.driver)} per lamb.`
                    : "Only carcass lambs so far."}
              </div>
            </div>
          </div>
          <Working c={c} parts={catalog.parts} products={catalog.products} extraLambs={data.extraLambs ?? []} leTrim={lt} />

          <fieldset disabled={!canChange} className="m-0 min-w-0 border-0 p-0">
            <OverrideField
              key={`${week}:${w?.lamb_override ?? ""}`}
              value={w?.lamb_override ?? null}
              fallback={c.cutSheetLambs > 0 ? c.cutSheetLambs : c.recommended}
              fallbackFrom={c.cutSheetLambs > 0 ? "the cut sheet" : c.extra ? "orders and extra lambs" : "orders"}
              onSave={(v) => void save({ lamb_override: v })}
            />
          </fieldset>

          {leTrimShort && (
            <p className="note warn mt-2 mb-0" role="status">
              <b>{leTrimShort}</b> Add them under Extra lambs below if you want them.{" "}
              <Link href="/week/le-trim" className="copy">
                Le Trim
              </Link>
            </p>
          )}
          {cutSheetShort && (
            <p className="note warn mt-2 mb-0" role="status">
              The cut sheet has {c.cutSheetLambs} lambs. Orders need approximately {c.orderLambs + c.carcass} average-size lambs, plus the{" "}
              {c.extra} extra you added: {c.recommended}. Add the extra lambs to the cut sheet&apos;s sets.
            </p>
          )}

          <ExtraLambs week={week} rows={data.extraLambs ?? []} canChange={canChange} onSaved={refresh} />

          <div className={`balsum ${shortLine.length ? "short" : "ok"}`}>
            {c.recommended === 0 ? (
              "The carcass balance shows once orders are in."
            ) : shortLine.length ? (
              shortLine.join(" · ")
            ) : (
              "Every part comes out even or extra."
            )}
          </div>
        </div>
        {fzLines.length > 0 && (
          <p className="small mt-2 mb-0">
            <span className="tag freezer">From freezer</span> not counted or cut: {fzLines.join("; ")}.
          </p>
        )}
        {fzOver.map((r) => (
          <p key={r.key} className="note warn small mt-2 mb-0">
            From freezer: {r.name}, {fmt(-r.free!)} {countWord(r.unit, -r.free!)} more than is free in the freezer
            {r.heldFor?.length ? ` (${r.heldFor.join(", ")})` : ""}. Cut the rest fresh, or check the freezer.
          </p>
        ))}

        <BalanceDetails>
          <p className="small muted mt-1 mb-2">
            What this week&apos;s orders need from each part, against what {n.balanceLambs} lambs will give you.
            {c.carcass > 0 && <> The {fmt(c.carcass)} carcass lamb{c.carcass === 1 ? "" : "s"} go out uncut and aren&apos;t in this table.</>}
          </p>
          <table className="bal">
            <thead>
              <tr>
                <th>Part</th>
                <th className="num">Need</th>
                <th className="num">Get</th>
                <th className="w-[30%]">
                  <span className="sr-only">Bar</span>
                </th>
                <th>
                  <span className="sr-only">Status</span>
                </th>
              </tr>
            </thead>
            {balanceGroups.map(
              (g) =>
                g.rows.length > 0 && (
                  <tbody key={g.title}>
                    <tr className="bal-group">
                      <th colSpan={5} scope="rowgroup">
                        {g.title} <span className="font-normal">{g.sub}</span>
                      </th>
                    </tr>
                    {g.rows.map((r) => {
                      const pack = packSizes.get(r.part.id) ?? 1;
                      return (
                        <tr key={r.part.id} className={r.parent ? "bal-sub" : undefined}>
                          <td>
                            {r.parent ? (
                              <span title={`Cut from ${catalog.parts.find((x) => x.id === r.parent)?.name.toLowerCase() ?? r.parent}s`}>
                                <span aria-hidden="true">↳ </span>
                                {r.part.name}
                              </span>
                            ) : (
                              <b>{r.part.name}</b>
                            )}{" "}
                            <span className="small muted">{pack > 1 ? "packs" : r.part.unit === "lb" ? "lb" : ""}</span>
                            {r.sharedOut?.map((s) => (
                              <span key={s.product} className="small block">
                                Need includes {fmt(s.n / pack)} for {s.product}
                              </span>
                            ))}
                          </td>
                          <td className="num">{fmt(wholeNeed(r) / pack)}</td>
                          <td className="num">{fmt(r.supply / pack)}</td>
                          <td>
                            <div className={`bar ${r.status === "short" ? "short" : ""}`} title={`${fmt(wholeNeed(r) / pack)} of ${fmt(r.supply / pack)}`}>
                              <i style={{ width: `${Math.min(100, r.supply ? (r.need / r.supply) * 100 : r.need ? 100 : 0)}%` }} />
                            </div>
                          </td>
                          <td>
                            <StatusTag row={r} pack={pack} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                ),
            )}
            {/* Mixed Shanks (11/11/26): cut from front or hind shanks, so its own row against what both have left. */}
            {c.shared.length > 0 && (
              <tbody>
                <tr className="bal-group">
                  <th colSpan={5} scope="rowgroup">
                    From more than one part <span className="font-normal">takes what&apos;s left in the rows above</span>
                  </th>
                </tr>
                {c.shared.map((r) => (
                  <tr key={r.product.id}>
                    <td>
                      <b>{r.product.name}</b> <span className="small muted">{r.per > 1 ? "packs" : ""}</span>
                      <br />
                      <span className="small">
                        {sharedNote(r)}
                        {sharedTakes(r) ? ` This week: ${sharedTakes(r)}.` : ""}
                      </span>
                    </td>
                    <td className="num">{fmt(r.need / r.per)}</td>
                    <td className="num">{fmt(Math.floor(r.available / r.per + 1e-9))}</td>
                    <td>
                      <div className={`bar ${r.status === "short" ? "short" : ""}`} title={`${fmt(r.need / r.per)} of ${fmt(Math.floor(r.available / r.per + 1e-9))}`}>
                        <i style={{ width: `${Math.min(100, r.available ? (r.need / r.available) * 100 : 100)}%` }} />
                      </div>
                    </td>
                    <td>
                      {r.status === "short" ? (
                        <span className="tag short">Short {fmt(Math.ceil(-r.left / r.per - 1e-9))}</span>
                      ) : r.status === "even" ? (
                        <span className="tag even">Even</span>
                      ) : (
                        <span className="tag plain">{fmt(Math.floor(r.left / r.per + 1e-9))} left</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            )}
          </table>
          {c.shared.length > 0 && (
            <p className="small muted mt-2 mb-0">
              &quot;Get&quot; for {c.shared.map((r) => r.product.name).join(", ")} is what the parts it draws from have left over after their
              own orders, added together. What it takes is in those parts&apos; Need above. A customer who wants only front shanks is
              entered as Front Shanks.
            </p>
          )}
          {packIncludes.map((t) => (
            <p key={t} className="mt-2 mb-0">
              {t}
            </p>
          ))}
          {legs && <p className="mt-3 mb-0 font-medium">{legs}</p>}
          <p className="mt-2 mb-0">
            <Link href="/print/report/carcass-balance" className="copy">
              Carcass balance report
            </Link>{" "}
            <span className="small muted">where every piece goes, part by part, to print for the cut sheet</span>
          </p>
          {oddPacks.length > 0 && (
            <p className="note bad small mt-3">
              Not whole packs: {oddPacks.map((x) => `${x.customer} ${fmt(x.qty)} ${x.name} (${fmt(x.per)} to a pack)`).join(", ")}. Check
              what was ordered, and enter it in packs.
            </p>
          )}
          {uncounted.length > 0 && (
            <p className="note bad small mt-3">
              Not counted: {uncounted.map((u) => `${u.name} ${fmt(u.qty)} ${unitWord(u.unit, u.qty)}`).join(", ")}. Add a weight
              per piece in Setup so these count.
            </p>
          )}
        </BalanceDetails>
      </div>

      {requested.length > 0 && data.cutSheet?.sent_at && (
        <p className="note bad mt-4" role="status">
          The cut sheet was sent with {requested.length} requested line{requested.length === 1 ? "" : "s"} still not confirmed.
          Confirm or drop {requested.length === 1 ? "it" : "them"} on Calls.
        </p>
      )}

      <section className="panel mt-4" aria-labelledby="steps-h" hidden={off}>
        <h3 id="steps-h">This week&apos;s steps</h3>
        <ul className="steps">
          {(seeCalls || seeOrders) && (
            <Step
              href={seeCalls ? "/calls" : "/orders"}
              title="Orders"
              tone={ordering.length > 0 && answered === ordering.length ? "done" : "todo"}
            >
              {answered} of {ordering.length} customers answered
              {requested.length > 0 && ` · ${requested.length} requested to confirm`}
            </Step>
          )}
          {leTrim.lb > 0 && (
            <Step href="/week/le-trim" title="Le Trim" tone={leTrimPlanned ? "done" : "todo"}>
              {data.leTrim
                ? leTrimCutLines({ shoulders: data.leTrim.shoulders, halfLegs: data.leTrim.half_legs }).join(" · ") ||
                  `${fmt(data.leTrim.trim_lb)} lb trim`
                : `Not planned yet · ${fmt(leTrim.lb)} lb ordered${lt.need.shortLb > 0 ? ` · short approximately ${fmt(Math.round(lt.need.shortLb))} lb` : ""}`}
            </Step>
          )}
          {seeCutSheet && <CutSheetStep week={week} processor={processor} />}
          {seePacking && (
            <Step href="/packing/labels" title="Box labels" tone={labelsChanged ? "warn" : w?.labels_printed_at ? "done" : "todo"}>
              {labels.total === 0
                ? "Nothing to label yet"
                : labelsChanged
                  ? "Orders changed since you printed"
                  : w?.labels_printed_at
                    ? `Printed ${formatDateTime(w.labels_printed_at)}`
                    : "Not printed"}
              {noBoxCount > 0 && ` · ${noBoxCount} ${noBoxCount === 1 ? "product has" : "products have"} no box size yet`}
            </Step>
          )}
          {seePacking && (
            <Step href="/packing" title="Packing" tone={linesTotal > 0 && linesPacked === linesTotal ? "done" : "todo"}>
              {linesTotal ? `${linesPacked} of ${linesTotal} lines packed` : "No orders to pack yet"}
            </Step>
          )}
        </ul>
      </section>

      <section className="panel mt-4">
        <h3>Planning</h3>
        <fieldset disabled={!canChange} className="m-0 min-w-0 border-0 p-0">
          <div className="mt-2 flex flex-wrap gap-3">
            <div className="min-w-[180px] flex-1">
              <label className="lbl" htmlFor="producer">
                Producer bringing lambs
              </label>
              <input
                id="producer"
                key={`p-${week}-${w?.producer ?? ""}`}
                className="field"
                defaultValue={w?.producer ?? ""}
                placeholder="Name"
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v !== (w?.producer ?? "")) void save({ producer: v });
                }}
              />
            </div>
            <div className="min-w-[160px] flex-1">
              <label className="lbl" htmlFor="pdate">
                Processing day at {processor}
              </label>
              <input
                id="pdate"
                type="date"
                className="field"
                value={w?.process_date ?? ""}
                onChange={(e) => void save({ process_date: e.target.value || null })}
              />
            </div>
          </div>
        </fieldset>

        <div className="msg">
          <span>{message}</span>
          <button
            type="button"
            className="btn noprint"
            onClick={() =>
              (navigator.clipboard ? navigator.clipboard.writeText(message) : Promise.reject()).then(
                () => toast("Message copied"),
                () => toast("Select the message and copy it"),
              )
            }
          >
            Copy message
          </button>
        </div>

        {leTrim.lb > 0 && !leTrimPlanned && (
          <div className="note warn mt-3">
            Le Trim isn&apos;t planned yet. The balance counts approximately{" "}
            {[lt.need.shoulders ? `${lt.need.shoulders} shoulders` : "", lt.need.legs ? `${lt.need.legs} legs` : "", `${fmt(Math.round(lt.need.trimLb))} lb trim`]
              .filter(Boolean)
              .join(", ")}{" "}
            going to it.{" "}
            <Link href="/week/le-trim" className="copy">
              Plan Le Trim
            </Link>
          </div>
        )}
        {extras.length > 0 && (
          <div className="note mt-3">
            <b>Extra cuts to plan for:</b> {extras.map((r) => `${r.part.name} ${qtyWords(wholeLeft(r), packSizes.get(r.part.id) ? { kind: "packs", size: packSizes.get(r.part.id)! } : r.part.unit === "lb" ? { kind: "lb" } : { kind: "pieces" }, r.part)}`).join(", ")}.
            {(seeFreezer || seeCutSheet || seeHalfWhole) && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="small">Decide where they go:</span>
                {seeFreezer && (
                  <Link href="/freezer" className="btn">
                    Freezer
                  </Link>
                )}
                {seeCutSheet && (
                  <Link href="/cut-sheet" className="btn">
                    Grind (on the cut sheet)
                  </Link>
                )}
                {seeHalfWhole && (
                  <Link href="/half-whole" className="btn">
                    Half and whole orders
                  </Link>
                )}
              </div>
            )}
          </div>
        )}
        {extraLines.length > 0 && (
          <ExtrasPanel
            week={week}
            lines={extraLines}
            result={fills}
            everyoneAnswered={answered === ordering.length}
            onSaved={refresh}
          />
        )}
        {shortCount > 0 && (
          <p className="mt-3 mb-0">{fmt(shortCount)} cuts added to this week for half and whole orders the freezer can&apos;t cover.</p>
        )}
        <p className="small muted mt-2.5 mb-0">Extras are estimates until the cut sheet comes back from {processor}.</p>
      </section>

      {seeNotes && <FollowUps week={week} />}

      {/* A holiday week: one quiet way to say so (11/11/26). */}
      {!off && canChange && (
        <p className="small muted mt-4 noprint">
          No orders, cutting or packing this week (a holiday)?{" "}
          <button type="button" className="copy" onClick={markNoProcessing}>
            Mark &quot;No processing this week&quot;
          </button>
        </p>
      )}
    </>
  );
}

/** The full balance table: starts closed on phones, open on wide screens. */
function BalanceDetails({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (ref.current && window.matchMedia("(min-width: 900px)").matches) ref.current.open = true;
  }, []);
  return (
    <details ref={ref} className="panel baldetails">
      <summary>
        <h3 className="inline">Show the full balance</h3>
      </summary>
      {children}
    </details>
  );
}

type Tone = "done" | "todo" | "warn";

/** One row of the weekly checklist: the step, how it stands, and a tap through to its page. */
function Step({ href, title, tone, children }: { href: string; title: string; tone: Tone; children: React.ReactNode }) {
  return (
    <li>
      <Link href={href} className={`step ${tone}`}>
        <span className="step-mark" aria-hidden="true">
          {tone === "done" ? "✓" : tone === "warn" ? "!" : "○"}
        </span>
        <span className="min-w-0 flex-1">
          <b>{title}</b>
          <span className="step-status">{children}</span>
        </span>
        <span aria-hidden="true" className="step-go">
          &#8250;
        </span>
      </Link>
    </li>
  );
}

/** The cut sheet step: not started, in progress, or sent (and whether it changed since). Same checks as the Cut sheet screen. */
function CutSheetStep({ week, processor }: { week: string; processor: string }) {
  const { catalog } = useStaffData();
  const load = useCallback((d: SupabaseClient) => loadCutSheet(d, week), [week]);
  const { data } = useLive(`weekcard-${week}`, load, ["cut_sheets", "cut_sets", "cut_set_lines"]);
  if (!data || !catalog)
    return (
      <Step href="/cut-sheet" title="Cut sheet" tone="todo">
        Checking...
      </Step>
    );
  if (!data.sheet)
    return (
      <Step href="/cut-sheet" title="Cut sheet" tone="todo">
        Not started
      </Step>
    );
  const specs = specMapOf(catalog);
  const problems = sheetProblems(data, catalog, specs).length;
  const status = sheetStatus(data, catalog, specs);
  const lambs = data.sets.reduce((t, x) => t + num(x.lambs), 0);
  const when = data.sheet.sent_at ? formatDateTime(data.sheet.sent_at) : "";
  const tone: Tone = status.kind === "changed" || problems ? "warn" : status.kind === "sent" ? "done" : "todo";
  return (
    <Step href="/cut-sheet" title="Cut sheet" tone={tone}>
      {status.kind === "sent" ? `Sent to ${processor} ${when}` : status.kind === "changed" ? `Changed since you sent it ${when}` : "In progress"}
      {` · ${lambs} lambs in ${data.sets.length} set${data.sets.length === 1 ? "" : "s"}`}
      {problems > 0 && ` · ${problems} set${problems > 1 ? "s don't" : " doesn't"} add up`}
    </Step>
  );
}

/** Follow-ups due this week or overdue, with Done buttons (SPEC 5.4). */
function FollowUps({ week }: { week: string }) {
  const { customers } = useStaffData();
  const canMark = useCan("callnotes").change;
  const toast = useToast();
  const db = getDb();
  const [state, setState] = useState<{ week: string; list: DueFollowUp[] } | null>(null);

  const reload = useCallback(async () => {
    try {
      const list = await loadDueFollowUps(db, week);
      setState({ week, list });
    } catch {
      setState({ week, list: [] });
    }
  }, [db, week]);

  useEffect(() => {
    let live = true;
    loadDueFollowUps(db, week).then(
      (list) => live && setState({ week, list }),
      () => live && setState({ week, list: [] }),
    );
    return () => {
      live = false;
    };
  }, [db, week]);

  const list = state?.week === week ? state.list : [];
  if (!list.length || !customers) return null;
  const today = todayISO();

  async function done(id: string, value: boolean) {
    const err = await setFollowUpDone(db, id, value);
    if (err) return toast("Couldn't save. Check the internet connection.");
    await reload();
    if (value) toast("Follow-up done", () => void done(id, false));
  }

  return (
    <section className="panel mt-4">
      <h3>Follow-ups</h3>
      <ul className="m-0 list-none p-0">
        {list.map((f) => {
          const c = customers.byId.get(f.customer_id);
          const late = f.follow_up_date < today;
          return (
            <li key={f.id} className="flex items-center gap-3 border-b border-line py-2 last:border-0">
              <div className="min-w-0 flex-1">
                <Link href={`/customers/${f.customer_id}`} className="font-semibold text-ink no-underline hover:underline">
                  {c ? displayName(c, customers.byId) : "A customer"}
                </Link>
                <div className="small">{f.follow_up_note || f.summary}</div>
              </div>
              <span className={`small ${late ? "font-semibold text-barn" : "muted"}`}>
                {late ? "Overdue, " : ""}
                {niceDate(f.follow_up_date)}
              </span>
              <button type="button" className="btn ghost shrink-0" disabled={!canMark} onClick={() => void done(f.id, true)}>
                Done
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Short, even, extra or available; in packs for parts ordered in packs (pack > 1). */
function StatusTag({ row, pack = 1 }: { row: PartRow; pack?: number }) {
  const left = wholeLeft(row) / pack;
  switch (row.status) {
    case "short":
      return <span className="tag short">Short {fmt(-left)}</span>;
    case "sets":
      return <span className="tag sets">Sets count</span>;
    case "even":
      return <span className="tag even">Even</span>;
    case "extra":
      // Main cuts stand out; what comes with every lamb stays quiet.
      if (row.availableOnly) return <span className="tag plain">{fmt(left)} available</span>;
      return <span className={row.planned ? "tag extra" : "tag plain"}>{fmt(left)} extra</span>;
    default:
      return null;
  }
}

function OverrideField({
  value,
  fallback,
  fallbackFrom,
  onSave,
}: {
  value: number | null;
  /** The count used when "Your number" is blank. */
  fallback: number;
  fallbackFrom: string;
  onSave: (v: number | null) => void;
}) {
  const [text, setText] = useState(value == null ? "" : String(value));
  const commit = () => {
    const t = text.trim();
    const v = t === "" ? null : Math.max(0, Math.round(num(t)));
    if (v !== value) onSave(v);
  };
  return (
    <div className="noprint mt-4 flex flex-wrap items-center gap-2">
      <label htmlFor="override" className="small muted">
        Your number
      </label>
      <input
        id="override"
        className="field num w-28!"
        inputMode="numeric"
        placeholder={String(fallback)}
        value={text}
        onChange={(e) => setText(e.target.value.replace(/[^0-9]/g, ""))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
        }}
      />
      {value != null ? (
        <button type="button" className="btn ghost" onClick={() => onSave(null)}>
          Use {fallback} from {fallbackFrom}
        </button>
      ) : (
        <span className="small muted">Leave blank to use {fallback} from {fallbackFrom}.</span>
      )}
    </div>
  );
}

const REASONS: { value: ExtraLambReason; label: string }[] = [
  { value: "le_trim", label: "Le Trim" },
  { value: "freezer", label: "Freezer stock" },
  { value: "small_lambs", label: "Small lambs" },
  { value: "half_whole", label: "Half/whole orders" },
  { value: "other", label: "Other" },
];
const reasonLabel = (r: ExtraLambReason) => REASONS.find((x) => x.value === r)?.label ?? r;

/**
 * Extra lambs (10/29/26): lambs added to the week for any reason, on top of
 * the count from orders. One number and a reason; a note if wanted. Their
 * parts are supply in the balance, so Le Trim uses them before saying it's
 * short; what nothing uses shows as extra.
 */
function ExtraLambs({ week, rows, canChange, onSaved }: { week: string; rows: ExtraLambRow[]; canChange: boolean; onSaved: () => void }) {
  const db = getDb();
  const toast = useToast();
  const [lambs, setLambs] = useState("");
  const [reason, setReason] = useState<ExtraLambReason>("le_trim");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const total = rows.reduce((t, r) => t + r.lambs, 0);

  async function add() {
    const n = Math.round(num(lambs));
    if (!(n >= 1 && n <= 500)) return toast("Type how many lambs, like 16");
    setBusy(true);
    const err = await addExtraLambs(db, week, { lambs: n, reason, note: note.trim() });
    setBusy(false);
    if (err) return toast(`Couldn't save: ${err}`);
    toast(`${n} extra lamb${n === 1 ? "" : "s"} added`);
    setLambs("");
    setNote("");
    onSaved();
  }

  return (
    <div className="mt-3">
      <h3 className="m-0">Extra lambs{total > 0 ? `: ${total}` : ""}</h3>
      {rows.length > 0 ? (
        <ul className="m-0 mt-1 grid list-none gap-1 p-0">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3">
              <b className="num">{r.lambs}</b>
              <span>{reasonLabel(r.reason)}</span>
              {r.note && <span className="small muted">{r.note}</span>}
              {canChange && (
                <button
                  type="button"
                  className="copy min-h-[44px] px-2"
                  onClick={() => {
                    if (!confirm(`Take off the ${r.lambs} extra lamb${r.lambs === 1 ? "" : "s"} (${reasonLabel(r.reason)})?`)) return;
                    void removeExtraLambs(db, r.id).then((err) => {
                      toast(err ? `Couldn't save: ${err}` : "Taken off");
                      onSaved();
                    });
                  }}
                >
                  Take off
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted mt-1 mb-0">Lambs on top of what orders need: for Le Trim, freezer stock, small lambs, and so on.</p>
      )}
      {canChange && (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <label className="grid gap-1">
            <span className="lbl m-0">Lambs</span>
            <input className="field num w-24!" inputMode="numeric" value={lambs} onChange={(e) => setLambs(e.target.value.replace(/[^0-9]/g, ""))} />
          </label>
          <label className="grid gap-1">
            <span className="lbl m-0">Why</span>
            <select className="field" value={reason} onChange={(e) => setReason(e.target.value as ExtraLambReason)}>
              {REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid min-w-[10rem] flex-1 gap-1">
            <span className="lbl m-0">Note (if you want)</span>
            <input className="field" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button type="submit" className="btn" disabled={busy || !lambs}>
            Add
          </button>
        </form>
      )}
    </div>
  );
}
