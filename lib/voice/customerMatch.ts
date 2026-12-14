// find_customer: match what was said ("P C C Kirkland", "store twenty three",
// "Port Townsend") to the locations that order. Pure, so it can be tested.

import { digitsFromWords, joinSpelled } from "./words";

export type MatchCustomer = {
  id: string;
  name: string;
  parent_customer_id: string | null;
  active: boolean;
  /** Invoice code, when set ("PCC23"). */
  code?: string | null;
};

export type CustomerHit = { location_id: string; name: string; chain: string | null };

function norm(s: string): string {
  return digitsFromWords(joinSpelled(s.toLowerCase()))
    .replace(/[#.,'’]/g, " ")
    .replace(/\b(store|number|no|location|the)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
const tokens = (s: string) => norm(s).split(" ").filter(Boolean);
/** "#05 View Ridge" -> 5; "PCC23" -> 23. */
function numberIn(s: string): number | null {
  const m = s.match(/#\s*0*(\d+)/) ?? s.match(/^[A-Z]+0*(\d+)$/);
  return m ? Number(m[1]) : null;
}

/** "PCC #23 Kirkland": the chain's name and the store's, for saying back. */
export function spokenName(c: MatchCustomer, byId: Map<string, MatchCustomer>): string {
  const parent = c.parent_customer_id ? byId.get(c.parent_customer_id) : undefined;
  return parent ? `${parent.name} ${c.name}` : c.name;
}

/**
 * Up to 5 locations that order (active, and not a chain whose stores order),
 * best first. Empty when nothing matches well enough: never a guess.
 */
export function findCustomers(query: string, all: MatchCustomer[], limit = 5): CustomerHit[] {
  const byId = new Map(all.map((c) => [c.id, c]));
  const chainsWithStores = new Set(all.filter((c) => c.active && c.parent_customer_id).map((c) => c.parent_customer_id as string));
  const ordering = all.filter((c) => c.active && !chainsWithStores.has(c.id));

  const q = tokens(query);
  if (!q.length) return [];
  const qNumbers = q.filter((t) => /^\d+$/.test(t)).map(Number);
  const qWords = q.filter((t) => !/^\d+$/.test(t));

  const scored: { c: MatchCustomer; score: number }[] = [];
  for (const c of ordering) {
    const parent = c.parent_customer_id ? byId.get(c.parent_customer_id) : undefined;
    const own = tokens(c.name).filter((t) => !/^\d+$/.test(t));
    const chain = parent ? tokens(parent.name) : [];
    const code = (c.code ?? "").toLowerCase();
    const storeNo = numberIn(c.name) ?? (c.code ? numberIn(c.code) : null);

    let score = 0;
    let ownHits = 0;
    for (const w of qWords) {
      if (own.includes(w)) {
        score += 3;
        ownHits++;
      } else if (own.some((t) => w.length >= 3 && (t.startsWith(w) || w.startsWith(t)))) {
        score += 2;
        ownHits++;
      } else if (chain.includes(w) || (code && code === w)) score += 1;
      else if (!chain.some((t) => t.startsWith(w))) score -= 1;
    }
    // The whole name said, word for word.
    if (own.length && own.every((t) => qWords.includes(t))) score += 2;
    // A store number: only counts for a store that has one.
    for (const n of qNumbers) {
      if (storeNo !== null && n === storeNo) score += 4;
      else if (storeNo !== null) score -= 2;
    }
    // Only the chain's name ("PCC") matches every store equally: not enough.
    const onlyChain = ownHits === 0 && !(qNumbers.length && storeNo !== null && qNumbers.includes(storeNo));
    if (score > 0 && !onlyChain) scored.push({ c, score });
  }
  scored.sort((a, b) => b.score - a.score || spokenName(a.c, byId).localeCompare(spokenName(b.c, byId)));
  // Keep the clear winners: anything far behind the best is noise.
  const best = scored[0]?.score ?? 0;
  return scored
    .filter((s) => s.score >= best - 2)
    .slice(0, limit)
    .map(({ c }) => ({
      location_id: c.id,
      name: spokenName(c, byId),
      chain: c.parent_customer_id ? (byId.get(c.parent_customer_id)?.name ?? null) : null,
    }));
}
