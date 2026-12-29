"use client";

// Catches a Bluetooth scanner's typing anywhere on the screen (Scan a box,
// 12/29/26). While it's on, Enter never presses a button, and a label scanned
// while a note has the focus is taken back out of the note.

import { useEffect, useRef } from "react";
import { addKey, isScan, NO_BURST, type Burst } from "@/lib/scan/catcher";

type Field = HTMLInputElement | HTMLTextAreaElement;
const fieldOf = (t: EventTarget | null): Field | null => (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement ? t : null);

/** Set a field's text the way typing does, so React sees it. */
function setText(el: Field, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

export default function ScanCatcher({ onRead }: { onRead: (text: string) => void }) {
  const read = useRef(onRead);
  useEffect(() => {
    read.current = onRead;
  });
  useEffect(() => {
    let burst: Burst = NO_BURST;
    let before: { el: Field; value: string } | null = null;
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const button = e.target instanceof Element && !!e.target.closest("button, a, summary");
      if (e.key === "Enter") {
        const scan = isScan(burst, performance.now());
        const text = burst.text;
        const field = before;
        burst = NO_BURST;
        before = null;
        if (scan) {
          e.preventDefault();
          e.stopPropagation();
          if (field) setText(field.el, field.value);
          read.current(text);
        } else if (button) e.preventDefault();
        return;
      }
      if (e.key.length !== 1) return;
      const next = addKey(burst, e.key, performance.now());
      if (next.text.length === 1) {
        const el = fieldOf(e.target);
        before = el ? { el, value: el.value } : null;
      }
      burst = next;
      // A space presses a button too.
      if (button) e.preventDefault();
    };
    document.addEventListener("keydown", down, true);
    return () => document.removeEventListener("keydown", down, true);
  }, []);
  return null;
}
