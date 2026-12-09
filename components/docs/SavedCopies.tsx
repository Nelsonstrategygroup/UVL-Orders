"use client";

// Saving a PDF counts as sending it (12/8/26): the server keeps a copy. These
// are the pieces both PDF pages share: a Save button that waits for the file
// and says what went wrong, and "PDF saved [name], [time]" with earlier copies.

import { useState } from "react";
import { formatDateTime } from "@/lib/format";
import type { SavedCopy } from "@/lib/db/documentPackages";

/** Download a file from the server; on a problem, say what the server said. */
async function saveFile(url: string): Promise<string | null> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store" });
  } catch {
    return "Couldn't reach the server. This needs signal.";
  }
  if (!res.ok) return (await res.text().catch(() => "")) || "Couldn't make the PDF.";
  const cd = res.headers.get("Content-Disposition") ?? "";
  const star = /filename\*=UTF-8''([^;]+)/.exec(cd);
  const plain = /filename="([^"]+)"/.exec(cd);
  const name = star ? decodeURIComponent(star[1]) : (plain?.[1] ?? "Document.pdf");
  const href = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
  return null;
}

/** Save buttons that wait for the file and show a problem. */
export function useSaver() {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async (key: string, url: string) => {
    setBusy(key);
    setProblem(null);
    const p = await saveFile(url);
    setBusy(null);
    setProblem(p);
  };
  return { busy, problem, save };
}
export type Saver = ReturnType<typeof useSaver>;

const savedUrl = (id: string) => `/api/shipping-docs?saved=${id}`;

/** "PDF saved Raven, Tue, Dec 8, 3:32 PM", "(Revised)" after a change, and a link to the kept file. */
export function SavedLine({ latest, canOpen }: { latest: SavedCopy | undefined; canOpen: boolean }) {
  if (!latest) return null;
  return (
    <div className="small">
      <b>PDF saved{latest.version > 1 ? " (Revised)" : ""}</b> {latest.saved_by_name || "someone"}, {formatDateTime(latest.saved_at)}
      {canOpen && (
        <>
          {" "}
          <a className="copy" href={savedUrl(latest.id)} download>
            Saved copy
          </a>
        </>
      )}
    </div>
  );
}

/** Earlier saved copies, folded away. */
export function EarlierCopies({ older, canOpen }: { older: SavedCopy[]; canOpen: boolean }) {
  if (!older.length) return null;
  return (
    <details className="mt-2 small">
      <summary className="cursor-pointer">Earlier saved copies ({older.length})</summary>
      <ul className="m-0 mt-1 grid gap-1 pl-5">
        {older.map((c) => (
          <li key={c.id}>
            {c.version > 1 ? `Version ${c.version} (Revised)` : "Version 1"}: {c.saved_by_name || "someone"}, {formatDateTime(c.saved_at)}
            {c.summary ? ` · ${c.summary}` : ""}
            {canOpen && (
              <>
                {" "}
                <a className="copy" href={savedUrl(c.id)} download>
                  PDF
                </a>
              </>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
