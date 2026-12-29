"use client";

// "What's missing" (Lucas, 12/28/26; SPEC 23): what the ten-week trend still
// needs, with a link to where each thing is entered. An item drops off once
// it's entered. "Checked, this is right" is for what can't clear itself.

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { getDb } from "@/components/data/StaffData";
import { useToast } from "@/components/Toast";
import { useWeek } from "@/components/Week";
import { checkedNow, openSections, weeksText, type CheckedRow, type Item, type Missing } from "@/lib/calc/whatsMissing";
import { isISODate } from "@/lib/dates";

type Loaded = { missing: Missing; checked: CheckedRow[] };

const COLUMNS = "id, item_key, label, checked_by_name, checked_at";
const when = (at: string) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Los_Angeles" });

export default function WhatsMissingScreen() {
  const toast = useToast();
  const { setWeek } = useWeek();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    void fetch("/api/pnl-trends/whats-missing", { cache: "no-store" })
      .then(async (res) => {
        const body = (await res.json().catch(() => ({}))) as Partial<Loaded> & { error?: string };
        if (!res.ok || !body.missing) throw new Error(body.error ?? `The server said ${res.status}.`);
        setData(body as Loaded);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  /** The checks as they are now (someone else may have just checked one). */
  const reread = useCallback(async () => {
    const { data: rows, error: e } = await getDb().from("pnl_checked_items").select(COLUMNS).is("undone_at", null);
    if (e) throw new Error(e.message);
    setData((d) => d && { ...d, checked: (rows ?? []) as CheckedRow[] });
  }, []);

  const save = async (id: string, act: () => PromiseLike<{ error: { message: string; code?: string } | null }>, ok: string) => {
    setSaving(id);
    try {
      const { error: e } = await act();
      // 23505: someone else checked it (or one of its weeks) a moment ago.
      if (e && e.code !== "23505") throw new Error(e.message);
      await reread();
      toast(e ? "Someone else just checked this. The list is up to date now." : ok);
    } catch (e) {
      toast(`Couldn't save: ${(e as Error).message}`);
    } finally {
      setSaving(null);
    }
  };
  const check = (i: Item) => save(i.id, () => getDb().from("pnl_checked_items").insert(i.parts.map((p) => ({ item_key: p.key, label: p.label }))), "Marked as checked");
  const undo = (c: CheckedRow) =>
    save(c.id, () => getDb().from("pnl_checked_items").update({ undone_at: new Date().toISOString() }).eq("id", c.id), "Back on the list");

  const go = (href: string) => {
    const w = new URLSearchParams(href.split("?")[1] ?? "").get("week");
    if (w && isISODate(w)) setWeek(w);
  };

  const head = (
    <div className="mb-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0">What&apos;s missing</h2>
        <span className="noprint flex flex-wrap items-center gap-2">
          <a className="btn ghost" href="/api/pnl-trends/whats-missing?as=pdf" download>
            PDF for the accountant
          </a>
        </span>
      </div>
      <p className="mt-1 mb-0">What the ten-week trend still needs{data?.missing.span ? `, ${data.missing.span}` : ""}. An item goes away once it&apos;s entered.</p>
      <p className="small muted mt-1 mb-0">Invoices not finalized aren&apos;t listed. The app can&apos;t see a bill that was never entered, so check for those too.</p>
      <Link href="/pnl/trends/ten-weeks" className="small noprint underline">
        Back to the ten-week trend
      </Link>
    </div>
  );
  if (!data)
    return (
      <div className="max-w-[1000px]">
        {head}
        {error ? <p className="note bad">Couldn&apos;t load the report: {error}</p> : <p className="small muted">Loading... This can take a minute.</p>}
      </div>
    );

  const sections = openSections(data.missing, data.checked);
  const done = checkedNow(data.missing, data.checked);
  return (
    <div className="max-w-[1000px]">
      {head}
      {!sections.length && <p className="note">Nothing is missing that the app can see.</p>}
      {sections.map((s) => (
        <section key={s.id} className="panel mt-3" aria-labelledby={`miss-${s.id}`}>
          <h3 id={`miss-${s.id}`}>{s.title}</h3>
          {s.intro && <p className="small muted mt-1 mb-1">{s.intro}</p>}
          <ul className="m-0 list-none p-0">
            {s.items.map((i) => {
              const weeks = weeksText(i);
              return (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line py-2">
                  <div className="min-w-0 flex-[1_1_340px]">
                    {weeks && <b className="mr-2">{weeks}</b>}
                    {i.what}
                    {i.now && <div className="small muted">{i.now}</div>}
                  </div>
                  <div className="noprint flex flex-wrap items-center gap-3">
                    <Link href={i.href} className="inline-flex min-h-[44px] items-center underline" onClick={() => go(i.href)}>
                      {i.link}
                    </Link>
                    {i.canCheck && (
                      <button type="button" className="btn ghost" disabled={saving != null} aria-label={`Checked, this is right: ${weeks} ${i.what}`} onClick={() => void check(i)}>
                        {saving === i.id ? "Saving..." : "Checked, this is right"}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {done.length > 0 && (
        <section className="panel mt-3" aria-labelledby="miss-done">
          <h3 id="miss-done">Already checked</h3>
          <p className="small muted mt-1 mb-1">If an amount changes later, the item goes back on the list.</p>
          <ul className="m-0 list-none p-0">
            {done.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line py-2">
                <div className="min-w-0 flex-[1_1_340px]">
                  {c.label}
                  <div className="small muted">
                    {c.checked_by_name}, {when(c.checked_at)}
                  </div>
                </div>
                <button type="button" className="btn ghost noprint" disabled={saving != null} aria-label={`Undo: ${c.label}`} onClick={() => void undo(c)}>
                  {saving === c.id ? "Saving..." : "Undo"}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
