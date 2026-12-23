/** Set matching. Port of reference/match.py, plus "any colour" handling and choosing which pieces to pull. */
import { isAnyColor, type Data, type Needs } from './data.ts';

/** part index -> colour -> quantity */
export type Owned = Map<number, Map<number, number>>;

export function addOwned(own: Owned, part: number, color: number, qty = 1) {
  let m = own.get(part);
  if (!m) own.set(part, m = new Map());
  m.set(color, (m.get(color) ?? 0) + qty);
}

export interface Completion { exact: number; shape: number; total: number }

/** Pieces owned in the right part and colour, and in the right part whatever the colour. Counts, not shares. */
export function completion(own: Owned, needs: Needs): Completion {
  let exact = 0, shape = 0, total = 0;
  for (let i = 0; i < needs.length;) {
    const part = needs[i], have = own.get(part);
    let need = 0, needAny = 0, matched = 0;
    for (; i < needs.length && needs[i] === part; i += 3) {
      const q = needs[i + 2];
      need += q;
      if (isAnyColor(needs[i + 1])) needAny += q;
      else if (have) matched += Math.min(q, have.get(needs[i + 1]) ?? 0);
    }
    total += need;
    if (!have) continue;
    let owned = 0, ownedAny = 0;
    for (const [c, q] of have) { owned += q; if (isAnyColor(c)) ownedAny += q; }
    const viaOwnedAny = Math.min(need - needAny - matched, ownedAny);
    exact += matched + viaOwnedAny + Math.min(needAny, owned - matched - viaOwnedAny);
    shape += Math.min(need, owned);
  }
  return { exact, shape, total };
}

/** Turns a list of part, colour, quantity into sorted triples, leaving out what never counts. */
export function toNeeds(data: Data, list: [string, number, number][]): Needs {
  const own: Owned = new Map();
  for (const [part, color, qty] of list) if (data.counts(part)) addOwned(own, data.partIndex(part), color, qty);
  return [...own].sort((a, b) => a[0] - b[0]).flatMap(([p, colors]) => [...colors].flatMap(([c, q]) => [p, c, q]));
}

export interface Candidate { id: string; section: string; part: number; color: number }
export interface Pick { need: number; piece: Candidate; rightColor: boolean } // need = position of the triple in needs

/**
 * Which physical pieces to use: right colour first, then the sections holding the most needed pieces.
 * `done` holds how many of each need are already pulled. No piece is offered twice.
 */
export function choosePieces(needs: Needs, pieces: Candidate[], ignoreColor: boolean, done = new Map<number, number>()): Pick[] {
  const picks: Pick[] = [], used = new Set<string>();
  const left = new Map<number, number>();
  const byPart = new Map<number, number[]>();
  for (let i = 0; i < needs.length; i += 3) {
    left.set(i, needs[i + 2] - (done.get(i) ?? 0));
    byPart.set(needs[i], [...byPart.get(needs[i]) ?? [], i]);
  }
  const sections = Map.groupBy(pieces.filter(p => byPart.has(p.part)), p => p.section);

  const round = (fits: (need: number, piece: number) => boolean, rightColor: boolean) => {
    const plan = (list: Candidate[]) => {
      const room = new Map(left), out: Pick[] = [];
      for (const piece of list) {
        if (used.has(piece.id)) continue;
        const need = byPart.get(piece.part)!.find(i => room.get(i)! > 0 && fits(needs[i + 1], piece.color));
        if (need === undefined) continue;
        room.set(need, room.get(need)! - 1);
        out.push({ need, piece, rightColor });
      }
      return out;
    };
    const open = new Map(sections);
    while (open.size) {
      let best = '', bestPlan: Pick[] = [];
      for (const [id, list] of open) {
        const p = plan(list);
        if (p.length > bestPlan.length) [best, bestPlan] = [id, p];
      }
      if (!bestPlan.length) break;
      for (const p of bestPlan) { used.add(p.piece.id); left.set(p.need, left.get(p.need)! - 1); picks.push(p); }
      open.delete(best);
    }
  };
  round((n, p) => n === p, true);
  round((n, p) => isAnyColor(n) || isAnyColor(p), true);
  if (ignoreColor) round(() => true, false);
  return picks;
}
