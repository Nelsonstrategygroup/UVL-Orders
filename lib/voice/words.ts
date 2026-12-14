// Numbers and names as they're said out loud, for the voice tools. Pure.

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

/** 12 -> "twelve", 2.5 -> "two and a half", 125 -> "one hundred twenty-five". Above 999 or odd fractions: digits. */
export function numberWords(n: number): string {
  if (!Number.isFinite(n) || n < 0 || n > 999) return String(n);
  const whole = Math.floor(n);
  const frac = Math.round((n - whole) * 100) / 100;
  const half = frac === 0.5 ? " and a half" : frac === 0.25 ? " and a quarter" : frac === 0.75 ? " and three quarters" : null;
  if (frac !== 0 && half === null) return String(n);
  let w: string;
  if (whole < 20) w = ONES[whole];
  else if (whole < 100) w = TENS[Math.floor(whole / 10)] + (whole % 10 ? `-${ONES[whole % 10]}` : "");
  else w = `${ONES[Math.floor(whole / 100)]} hundred${whole % 100 ? ` ${numberWords(whole % 100)}` : ""}`;
  if (whole === 0 && half) return half.replace(" and ", "");
  return w + (half ?? "");
}

const WORD_VALUE: Record<string, number> = Object.fromEntries([
  ...ONES.map((w, i) => [w, i] as const),
  ...TENS.map((w, i) => [w, i * 10] as const).filter(([w]) => w),
  ["oh", 0],
  ["o", 0],
  ["a", 1],
  ["an", 1],
  ["dozen", 12],
]);

/**
 * Turn number words into digits inside a phrase: "store twenty three" ->
 * "store 23", "oh nine" -> "09", "a dozen" -> "12". Digits are left alone.
 */
export function digitsFromWords(text: string): string {
  const words = text.toLowerCase().replace(/-/g, " ").split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === "a" || w === "an") {
      // Only "a dozen" is a number; "a" on its own is a word.
      if (words[i + 1] === "dozen") {
        out.push("12");
        i++;
      } else out.push(w);
      continue;
    }
    if (!(w in WORD_VALUE) || w === "dozen") {
      out.push(w);
      continue;
    }
    // "oh nine" / "zero nine": a store number with a leading zero.
    if ((w === "oh" || w === "o" || w === "zero") && words[i + 1] && WORD_VALUE[words[i + 1]] !== undefined && WORD_VALUE[words[i + 1]] < 10) {
      out.push(`0${WORD_VALUE[words[i + 1]]}`);
      i++;
      continue;
    }
    if (w === "o") {
      out.push(w);
      continue;
    }
    let v = WORD_VALUE[w];
    if (v >= 20 && v % 10 === 0 && words[i + 1] && WORD_VALUE[words[i + 1]] > 0 && WORD_VALUE[words[i + 1]] < 10) {
      v += WORD_VALUE[words[i + 1]];
      i++;
    }
    out.push(String(v));
  }
  return out.join(" ");
}

/** "p c c kirkland" -> "pcc kirkland": single letters said one by one run together. */
export function joinSpelled(text: string): string {
  return text.replace(/\b([a-z])(?:[\s.]+([a-z])\b)+/gi, (m) => m.replace(/[\s.]+/g, ""));
}

/** A quantity as said: a number, a numeric string, or number words ("twelve"). Null when it isn't one. */
export function spokenQty(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  const t = raw.trim().toLowerCase();
  if (!t) return null;
  const half = /\b(and a half|½)$/.test(t) ? 0.5 : 0;
  const base = t.replace(/\b(and a half|½)$/, "").trim();
  const asDigits = digitsFromWords(base).replace(/\s+/g, "");
  if (/^\d+(\.\d+)?$/.test(asDigits)) return Number(asDigits) + half;
  if (!base && half) return 0.5;
  return null;
}
