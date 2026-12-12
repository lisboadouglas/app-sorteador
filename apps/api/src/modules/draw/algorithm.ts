import { randomInt } from 'node:crypto';
import { MIN_PARTICIPANTS } from '@amigo/shared';

export type Exclusions = ReadonlyArray<readonly [number, number]>;

export type DrawResult =
  | { ok: true; pairs: Array<{ giverId: number; receiverId: number }> }
  | { ok: false; reason: 'too_few' | 'impossible' };

/** Minimum number of possible receivers every giver must keep (privacy of the draw). */
export const MIN_RECEIVER_OPTIONS = 2;

/** Each person may appear in at most one excluded pair (covers couples). */
export const MAX_EXCLUSIONS_PER_PERSON = 1;

const MAX_REJECTION_ATTEMPTS = 200;

const defaultRng = (): number => randomInt(0, 2 ** 32) / 2 ** 32;

function shuffle<T>(items: T[], rng: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rng() * (i + 1)));
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
  return items;
}

function indexIds(ids: readonly number[]): Map<number, number> {
  const index = new Map<number, number>();
  for (const id of ids) {
    if (index.has(id)) throw new Error(`Duplicate participant id: ${id}`);
    index.set(id, index.size);
  }
  return index;
}

/** allowed[i][j] = participant i may draw participant j. */
function buildAllowed(index: Map<number, number>, exclusions: Exclusions): boolean[][] {
  const n = index.size;
  const allowed = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => i !== j),
  );
  for (const [a, b] of exclusions) {
    const i = index.get(a);
    const j = index.get(b);
    if (i === undefined || j === undefined) continue;
    allowed[i]![j] = false;
    allowed[j]![i] = false;
  }
  return allowed;
}

/**
 * Tries to give `start` a receiver, re-routing already matched givers
 * (Kuhn augmenting path). Receivers with `blocked[j]` are never touched.
 */
function augment(
  start: number,
  allowed: boolean[][],
  matchR: Int32Array,
  matchG: Int32Array,
  blocked: Uint8Array,
  visited: Uint8Array,
): boolean {
  const row = allowed[start]!;
  for (let j = 0; j < row.length; j++) {
    if (!row[j] || blocked[j] || visited[j]) continue;
    visited[j] = 1;
    const owner = matchR[j]!;
    if (owner === -1 || augment(owner, allowed, matchR, matchG, blocked, visited)) {
      matchR[j] = start;
      matchG[start] = j;
      return true;
    }
  }
  return false;
}

/** Builds a perfect matching in the given giver order, or null if none exists. */
function perfectMatching(
  allowed: boolean[][],
  order: number[],
): { matchG: Int32Array; matchR: Int32Array } | null {
  const n = allowed.length;
  const matchG = new Int32Array(n).fill(-1);
  const matchR = new Int32Array(n).fill(-1);
  const blocked = new Uint8Array(n);
  for (const g of order) {
    if (!augment(g, allowed, matchR, matchG, blocked, new Uint8Array(n))) return null;
  }
  return { matchG, matchR };
}

export function isFeasible(participantIds: readonly number[], exclusions: Exclusions): boolean {
  const index = indexIds(participantIds);
  const n = index.size;
  if (n < MIN_PARTICIPANTS) return false;
  const allowed = buildAllowed(index, exclusions);
  return perfectMatching(allowed, Array.from({ length: n }, (_, i) => i)) !== null;
}

/** Fewest allowed receivers (excluding self) any giver has. 0 for an empty list. */
export function minOptionsPerGiver(
  participantIds: readonly number[],
  exclusions: Exclusions,
): number {
  const index = indexIds(participantIds);
  if (index.size === 0) return 0;
  const allowed = buildAllowed(index, exclusions);
  let min = Infinity;
  for (const row of allowed) {
    let count = 0;
    for (const ok of row) if (ok) count++;
    if (count < min) min = count;
  }
  return min;
}

export type ExclusionValidation =
  | { ok: true }
  | { ok: false; reason: 'too_few_participants' | 'too_few_options' | 'too_many_per_person' };

/**
 * Number of receivers each giver can actually get in at least one valid draw
 * (edges lying in some perfect matching), or null when no valid draw exists.
 * Given one perfect matching, edge (g, r) is in some perfect matching iff g and
 * the current giver of r share a strongly connected component of the graph
 * g -> matchR[r] over allowed edges.
 */
function viableOptionCounts(allowed: boolean[][]): number[] | null {
  const n = allowed.length;
  const m = perfectMatching(allowed, Array.from({ length: n }, (_, i) => i));
  if (!m) return null;
  const { matchR } = m;
  const idx = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const comp = new Int32Array(n).fill(-1);
  const stack: number[] = [];
  const onStack = new Uint8Array(n);
  let counter = 0;
  let comps = 0;
  const visit = (v: number): void => {
    idx[v] = low[v] = counter++;
    stack.push(v);
    onStack[v] = 1;
    for (let r = 0; r < n; r++) {
      if (!allowed[v]![r]) continue;
      const w = matchR[r]!;
      if (idx[w] === -1) {
        visit(w);
        low[v] = Math.min(low[v]!, low[w]!);
      } else if (onStack[w]) {
        low[v] = Math.min(low[v]!, idx[w]!);
      }
    }
    if (low[v] === idx[v]) {
      let w: number;
      do {
        w = stack.pop()!;
        onStack[w] = 0;
        comp[w] = comps;
      } while (w !== v);
      comps++;
    }
  };
  for (let v = 0; v < n; v++) if (idx[v] === -1) visit(v);
  return allowed.map((row, g) => {
    let count = 0;
    for (let r = 0; r < n; r++) if (row[r] && comp[g] === comp[matchR[r]!]) count++;
    return count;
  });
}

/**
 * Official validation of organizer exclusions: each person is in at most
 * MAX_EXCLUSIONS_PER_PERSON excluded pairs and every giver keeps at least
 * MIN_RECEIVER_OPTIONS receivers that can really occur in a valid draw.
 */
export function validateExclusions(
  participantIds: readonly number[],
  exclusions: Exclusions,
): ExclusionValidation {
  const index = indexIds(participantIds);
  if (index.size < MIN_PARTICIPANTS) return { ok: false, reason: 'too_few_participants' };
  const pairs = new Set<string>();
  const perPerson = new Map<number, number>();
  for (const [a, b] of exclusions) {
    const i = index.get(a);
    const j = index.get(b);
    if (i === undefined || j === undefined || i === j) continue;
    const key = i < j ? `${i}:${j}` : `${j}:${i}`;
    if (pairs.has(key)) continue;
    pairs.add(key);
    for (const p of [i, j]) {
      const c = (perPerson.get(p) ?? 0) + 1;
      if (c > MAX_EXCLUSIONS_PER_PERSON) return { ok: false, reason: 'too_many_per_person' };
      perPerson.set(p, c);
    }
  }
  const counts = viableOptionCounts(buildAllowed(index, exclusions));
  if (!counts || counts.some((c) => c < MIN_RECEIVER_OPTIONS)) {
    return { ok: false, reason: 'too_few_options' };
  }
  return { ok: true };
}

export function drawAssignments(input: {
  participantIds: number[];
  exclusions: Exclusions;
  rng?: () => number;
}): DrawResult {
  const rng = input.rng ?? defaultRng;
  const index = indexIds(input.participantIds);
  const n = index.size;
  if (n < MIN_PARTICIPANTS) return { ok: false, reason: 'too_few' };

  // Uniform path: rejection sampling over uniformly shuffled permutations.
  const allowed = buildAllowed(index, input.exclusions);
  const ids = [...index.keys()];
  const perm = Array.from({ length: n }, (_, i) => i);
  for (let attempt = 0; attempt < MAX_REJECTION_ATTEMPTS; attempt++) {
    shuffle(perm, rng);
    if (perm.every((r, g) => allowed[g]![r])) {
      return { ok: true, pairs: ids.map((giverId, i) => ({ giverId, receiverId: ids[perm[i]!]! })) };
    }
  }

  // Heavily constrained (or impossible): matching-based randomized method.
  return drawByMatchingOnly({ ...input, rng });
}

/**
 * Matching-based draw (always valid, but not uniform). Exported only so tests can
 * prove the uniformity check detects its bias; use `drawAssignments` instead.
 * @internal
 */
export function drawByMatchingOnly(input: {
  participantIds: number[];
  exclusions: Exclusions;
  rng?: () => number;
}): DrawResult {
  const rng = input.rng ?? defaultRng;
  const index = indexIds(input.participantIds);
  const n = index.size;
  if (n < MIN_PARTICIPANTS) return { ok: false, reason: 'too_few' };

  const allowed = buildAllowed(index, input.exclusions);
  const order = shuffle(Array.from({ length: n }, (_, i) => i), rng);
  const base = perfectMatching(allowed, order);
  if (!base) return { ok: false, reason: 'impossible' };

  // Randomize: fix each giver (random order) to a random receiver that still
  // leaves a perfect matching for the remaining givers.
  let { matchG, matchR } = base;
  const blocked = new Uint8Array(n); // receivers already fixed
  for (const g of shuffle(Array.from({ length: n }, (_, i) => i), rng)) {
    const candidates = shuffle(
      Array.from({ length: n }, (_, j) => j).filter((j) => allowed[g]![j] && !blocked[j]),
      rng,
    );
    let chosen = -1;
    for (const r of candidates) {
      if (matchG[g] === r) {
        chosen = r;
        break;
      }
      const sG = Int32Array.from(matchG);
      const sR = Int32Array.from(matchR);
      const displaced = sR[r]!; // giver currently holding r (never fixed: r is not blocked)
      sG[displaced] = -1;
      sG[g] = r;
      sR[r] = g;
      // g's previous receiver is now free; g and r are fixed during the search
      const prev = matchG[g]!;
      sR[prev] = -1;
      blocked[r] = 1;
      const ok = augment(displaced, allowed, sR, sG, blocked, new Uint8Array(n));
      if (ok) {
        matchG = sG;
        matchR = sR;
        chosen = r;
        break;
      }
      blocked[r] = 0;
    }
    if (chosen === -1) return { ok: false, reason: 'impossible' }; // unreachable: matching exists
    blocked[chosen] = 1;
  }

  const ids = [...index.keys()];
  return {
    ok: true,
    pairs: ids.map((giverId, i) => ({ giverId, receiverId: ids[matchG[i]!]! })),
  };
}
