"use client";

// Setup > a product: other names people say for it, for voice orders
// ("BI legs", "cap-on racks"). Each name belongs to one product. Saved
// straight away; admins only (the database checks).

import { useEffect, useState } from "react";
import { getDb } from "@/components/data/StaffData";

type Row = { id: string; alias: string };

export default function ProductAliases({ productId, canChange }: { productId: string; canChange: boolean }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    getDb()
      .from("product_aliases")
      .select("id, alias")
      .eq("product_id", productId)
      .order("alias")
      .then(({ data, error }) => {
        if (!live) return;
        if (error) setMsg(`Couldn't load spoken names: ${error.message}`);
        else setRows((data ?? []) as Row[]);
      });
    return () => {
      live = false;
    };
  }, [productId]);

  async function add() {
    const alias = text.trim().replace(/\s+/g, " ");
    if (alias.length < 2) return;
    setBusy(true);
    const { data, error } = await getDb().from("product_aliases").insert({ product_id: productId, alias }).select("id, alias").single();
    setBusy(false);
    if (error) {
      setMsg(error.code === "23505" ? `"${alias}" is already a name for a product.` : `Couldn't save: ${error.message}`);
      return;
    }
    setRows((r) => [...(r ?? []), data as Row].sort((a, b) => a.alias.localeCompare(b.alias)));
    setText("");
    setMsg(null);
  }

  async function remove(id: string) {
    setBusy(true);
    const { error } = await getDb().from("product_aliases").delete().eq("id", id);
    setBusy(false);
    if (error) setMsg(`Couldn't remove: ${error.message}`);
    else setRows((r) => (r ?? []).filter((x) => x.id !== id));
  }

  return (
    <div className="mt-4">
      <p className="lbl mb-1">Other names people say (for voice orders)</p>
      {rows === null && !msg && <p className="small muted">Loading...</p>}
      {rows && rows.length === 0 && <p className="small muted mt-0">None yet. The product&apos;s name and short name always work.</p>}
      {rows && rows.length > 0 && (
        <ul className="m-0 mb-2 flex list-none flex-wrap gap-2 p-0">
          {rows.map((r) => (
            <li key={r.id} className="chip flex items-center gap-2">
              {r.alias}
              {canChange && (
                <button type="button" className="iconbtn" aria-label={`Remove ${r.alias}`} disabled={busy} onClick={() => remove(r.id)}>
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canChange && (
        <div className="flex gap-2">
          <input
            className="field"
            aria-label="Another name"
            placeholder="e.g. bone-in legs"
            value={text}
            maxLength={60}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void add();
              }
            }}
          />
          <button type="button" className="btn ghost" disabled={busy || text.trim().length < 2} onClick={add}>
            Add
          </button>
        </div>
      )}
      {msg && <p className="note bad mt-2">{msg}</p>}
    </div>
  );
}
