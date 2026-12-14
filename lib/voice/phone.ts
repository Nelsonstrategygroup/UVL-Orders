// Phone numbers and names for the staff phone line. Safe in the browser
// (the Users screen formats numbers with it); PIN hashing is in pin.ts.

/** A US phone number as 10 digits ("+1 (541) 555-0100" -> "5415550100"), or "" when it isn't one. */
export function cleanPhone(raw: unknown): string {
  if (typeof raw !== "string" && typeof raw !== "number") return "";
  let d = String(raw).replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  return d.length === 10 ? d : "";
}

/** "5415550100" -> "(541) 555-0100", for screens. */
export function showPhone(digits: string | null | undefined): string {
  const d = digits ?? "";
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d;
}

/** The first word of a display name ("Kathy Panner" -> "Kathy"). */
export function firstName(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] ?? "";
}
