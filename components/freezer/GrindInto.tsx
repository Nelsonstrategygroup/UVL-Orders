"use client";

// "What is it going into?" (Grind or combine, 12/29/26). Nobody has to know 1 lb or 5 lb.

import { useState } from "react";
import { GRIND_INTO } from "@/lib/calc/boxStatus";

export default function GrindInto({
  start,
  onSave,
  onBack,
}: {
  /** What the last one was, chosen to begin with. */
  start?: string;
  onSave: (into: string, note: string) => void;
  onBack: () => void;
}) {
  const known = (GRIND_INTO as readonly string[]).includes(start ?? "");
  const [pick, setPick] = useState(start ? (known ? start : "Other") : "");
  const [other, setOther] = useState(start && !known ? start : "");
  const [note, setNote] = useState("");
  const into = pick === "Other" ? other.trim() : pick;
  return (
    <div>
      <h3 className="mt-3 mb-2 text-[1.35rem]">What is it going into?</h3>
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="What is it going into?">
        {[...GRIND_INTO, "Other"].map((g, i) => (
          <button key={g} type="button" className={`bigbtn mt-0! ${pick === g ? "" : "alt"} ${i === 0 ? "col-span-2" : ""}`} aria-pressed={pick === g} onClick={() => setPick(g)}>
            {g}
          </button>
        ))}
      </div>
      {pick === "Other" && (
        <>
          <label className="lbl big" htmlFor="grind-other">
            What?
          </label>
          <input id="grind-other" className="field big" maxLength={80} value={other} onChange={(e) => setOther(e.target.value)} />
        </>
      )}
      <label className="lbl" htmlFor="grind-note">
        Anything else going in? (optional)
      </label>
      <input id="grind-note" className="field" maxLength={300} placeholder="Kathy's legs, about 40 lb" value={note} onChange={(e) => setNote(e.target.value)} />
      <p className="small muted mt-2 mb-0">The whole box comes out of the freezer. This doesn&apos;t add any ground lamb to the freezer.</p>
      <div className="mt-3 grid gap-2">
        <button type="button" className="bigbtn mt-0!" disabled={!into} onClick={() => onSave(into, note.trim())}>
          Save
        </button>
        <button type="button" className="bigbtn alt mt-0!" onClick={onBack}>
          Back
        </button>
      </div>
    </div>
  );
}
