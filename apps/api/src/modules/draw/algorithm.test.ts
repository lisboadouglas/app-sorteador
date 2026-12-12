import { describe, expect, it } from 'vitest';
import { MIN_RECEIVER_OPTIONS, drawAssignments, drawByMatchingOnly, isFeasible, minOptionsPerGiver, validateExclusions } from './algorithm.js';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function permutations(n: number): number[][] {
  if (n === 0) return [[]];
  return permutations(n - 1).flatMap((p) =>
    Array.from({ length: n }, (_, i) => [...p.slice(0, i), n - 1, ...p.slice(i)]),
  );
}

const range = (n: number, start = 1) => Array.from({ length: n }, (_, i) => i + start);

function check(
  ids: number[],
  exclusions: Array<[number, number]>,
  pairs: Array<{ giverId: number; receiverId: number }>,
) {
  expect(pairs).toHaveLength(ids.length);
  expect(new Set(pairs.map((p) => p.giverId))).toEqual(new Set(ids));
  expect(new Set(pairs.map((p) => p.receiverId))).toEqual(new Set(ids));
  const banned = new Set(exclusions.flatMap(([a, b]) => [`${a}:${b}`, `${b}:${a}`]));
  for (const p of pairs) {
    expect(p.giverId).not.toBe(p.receiverId);
    expect(banned.has(`${p.giverId}:${p.receiverId}`)).toBe(false);
  }
}

describe('drawAssignments properties', () => {
  const cases: Array<[string, number, Array<[number, number]>]> = [
    ['3 people', 3, []],
    ['4 people', 4, []],
    ['5 people', 5, []],
    ['10 people', 10, []],
    ['50 people', 50, []],
    ['4 people, 2 couples', 4, [[1, 2], [3, 4]]],
    ['5 people, 2 couples', 5, [[1, 2], [3, 4]]],
    ['10 people, 5 couples', 10, [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10]]],
    ['50 people, 25 couples', 50, range(25).map((i) => [2 * i - 1, 2 * i] as [number, number])],
  ];
  for (const [name, n, exclusions] of cases) {
    it(`valid permutation over 1000 seeded runs: ${name}`, () => {
      const ids = range(n);
      for (let seed = 1; seed <= 1000; seed++) {
        const res = drawAssignments({ participantIds: ids, exclusions, rng: mulberry32(seed) });
        expect(res.ok).toBe(true);
        if (res.ok) check(ids, exclusions, res.pairs);
      }
    });
  }

  it('is deterministic for the same seed', () => {
    const ids = range(10);
    const a = drawAssignments({ participantIds: ids, exclusions: [[1, 2]], rng: mulberry32(7) });
    const b = drawAssignments({ participantIds: ids, exclusions: [[1, 2]], rng: mulberry32(7) });
    expect(a).toEqual(b);
  });

  it('works with default rng and non-contiguous ids', () => {
    const ids = [10, 99, 7, 1234];
    const res = drawAssignments({ participantIds: ids, exclusions: [[10, 99]] });
    expect(res.ok).toBe(true);
    if (res.ok) check(ids, [[10, 99]], res.pairs);
  });

  it('ignores exclusions referencing unknown ids and self exclusions', () => {
    const ids = range(4);
    const ex: Array<[number, number]> = [[1, 999], [888, 777], [2, 2]];
    const res = drawAssignments({ participantIds: ids, exclusions: ex, rng: mulberry32(3) });
    expect(res.ok).toBe(true);
    if (res.ok) check(ids, [], res.pairs);
  });

  it('throws on duplicate ids', () => {
    expect(() => drawAssignments({ participantIds: [1, 2, 2, 3], exclusions: [] })).toThrow();
    expect(() => isFeasible([1, 1, 2], [])).toThrow();
  });
});

describe('drawAssignments failures', () => {
  it('returns too_few under the minimum', () => {
    for (const ids of [[], [1], [1, 2]]) {
      expect(drawAssignments({ participantIds: ids, exclusions: [] })).toEqual({
        ok: false,
        reason: 'too_few',
      });
    }
  });

  it('returns impossible when exclusions leave no valid assignment', () => {
    // 3 people: 1 excludes 2 and 3 -> giver 1 has no receiver
    const ex: Array<[number, number]> = [[1, 2], [1, 3]];
    expect(drawAssignments({ participantIds: [1, 2, 3], exclusions: ex })).toEqual({
      ok: false,
      reason: 'impossible',
    });
    expect(isFeasible([1, 2, 3], ex)).toBe(false);
  });

  it('returns impossible for Hall violations not visible per person', () => {
    // 4 people: 1 and 2 can only give to 3 (both exclude 4 and each other)
    const ex: Array<[number, number]> = [[1, 2], [1, 4], [2, 4]];
    expect(isFeasible([1, 2, 3, 4], ex)).toBe(false);
    expect(drawAssignments({ participantIds: [1, 2, 3, 4], exclusions: ex }).ok).toBe(false);
  });
});

describe('isFeasible', () => {
  it('true for feasible setups, false below minimum', () => {
    expect(isFeasible([1, 2, 3], [])).toBe(true);
    expect(isFeasible([1, 2, 3, 4], [[1, 2], [3, 4]])).toBe(true);
    expect(isFeasible([1, 2], [])).toBe(false);
  });
});

describe('distribution and performance', () => {
  function frequencyRatio(
    n: number,
    draw: typeof drawAssignments,
    ex: Array<[number, number]>,
    runs = 24000,
  ): number {
    const ids = range(n);
    const valid = permutations(n).filter((p) =>
      p.every((r, g) => r !== g && !(ex.length > 0 && ((g === 0 && r === 1) || (g === 1 && r === 0)))),
    );
    const counts = new Map<string, number>(valid.map((p) => [p.join(','), 0]));
    const rng = mulberry32(12345);
    for (let i = 0; i < runs; i++) {
      const res = draw({ participantIds: ids, exclusions: ex, rng });
      if (!res.ok) throw new Error('draw failed');
      const key = res.pairs.map((p) => p.receiverId - 1).join(',');
      if (!counts.has(key)) throw new Error(`invalid permutation ${key}`);
      counts.set(key, counts.get(key)! + 1);
    }
    const freqs = [...counts.values()];
    const min = Math.min(...freqs);
    return min === 0 ? Infinity : Math.max(...freqs) / min;
  }

  // 44 derangements at n=5: 24000 runs leave sampling noise (~1.25) above the threshold.
  const runsNoExclusions = (n: number) => (n === 5 ? 200000 : 24000);

  for (const n of [4, 5]) {
    it(`drawAssignments is uniform over all valid permutations (n=${n}, one exclusion pair)`, () => {
      expect(frequencyRatio(n, drawAssignments, [[1, 2]])).toBeLessThan(1.15);
    });
    it(`drawAssignments is uniform with no exclusions (n=${n}, same scenario where matching-only fails)`, () => {
      expect(frequencyRatio(n, drawAssignments, [], runsNoExclusions(n))).toBeLessThan(1.15);
    });
    it(`the frequency check detects the bias of the matching-only method (n=${n}, no exclusions)`, () => {
      expect(frequencyRatio(n, drawByMatchingOnly, [], runsNoExclusions(n))).toBeGreaterThan(1.15);
    });
  }

  it('handles 200 participants with many exclusions quickly', () => {
    const ids = range(200);
    const ex = range(100).map((i) => [2 * i - 1, 2 * i] as [number, number]);
    const start = performance.now();
    const res = drawAssignments({ participantIds: ids, exclusions: ex, rng: mulberry32(42) });
    const elapsed = performance.now() - start;
    expect(res.ok).toBe(true);
    if (res.ok) check(ids, ex, res.pairs);
    expect(elapsed).toBeLessThan(2000);
  });
});

describe('minOptionsPerGiver', () => {
  it('exports the privacy threshold', () => {
    expect(MIN_RECEIVER_OPTIONS).toBe(2);
  });

  it('counts the fewest allowed receivers, excluding self', () => {
    expect(minOptionsPerGiver([1, 2, 3], [])).toBe(2);
    expect(minOptionsPerGiver([1, 2, 3, 4], [])).toBe(3);
    expect(minOptionsPerGiver([1, 2, 3, 4], [[1, 2], [3, 4]])).toBe(2);
    expect(minOptionsPerGiver([1, 2, 3, 4], [[1, 2], [1, 3]])).toBe(1);
    expect(minOptionsPerGiver([1, 2, 3], [[1, 2], [1, 3]])).toBe(0);
  });

  it('ignores unknown ids and duplicate exclusions; throws on duplicate ids', () => {
    expect(minOptionsPerGiver([1, 2, 3, 4], [[1, 9], [1, 2], [2, 1]])).toBe(2);
    expect(minOptionsPerGiver([], [])).toBe(0);
    expect(() => minOptionsPerGiver([1, 1], [])).toThrow();
  });
});

describe('validateExclusions', () => {
  it('rejects too few participants', () => {
    expect(validateExclusions([1, 2], [])).toEqual({ ok: false, reason: 'too_few_participants' });
  });

  it('accepts no exclusions at n>=3 and couples at n>=4', () => {
    expect(validateExclusions([1, 2, 3], [])).toEqual({ ok: true });
    expect(validateExclusions([1, 2, 3, 4], [[1, 2], [3, 4]])).toEqual({ ok: true });
  });

  it('rejects a single exclusion at n=3 (giver left with one option)', () => {
    expect(validateExclusions([1, 2, 3], [[1, 2]])).toEqual({ ok: false, reason: 'too_few_options' });
  });

  it('rejects infeasible exclusion sets', () => {
    expect(validateExclusions([1, 2, 3, 4], [[1, 2], [1, 3], [1, 4]])).toMatchObject({ ok: false });
  });

  it('caps exclusions per person and ignores duplicates, unknown ids and self pairs', () => {
    expect(validateExclusions(range(6), [[1, 2], [1, 3]])).toEqual({ ok: false, reason: 'too_many_per_person' });
    expect(validateExclusions(range(6), [[1, 2], [2, 1], [1, 2], [9, 1], [3, 3]])).toEqual({ ok: true });
  });

  it('rejects exclusion sets that the raw-degree rule accepted but that force a pair', () => {
    // Sock-puppet style attack (fake participants + many exclusions) in miniature: n=5.
    const n = 5;
    const ids = range(n);
    const pairList: Array<[number, number]> = [];
    for (let a = 1; a <= n; a++) for (let b = a + 1; b <= n; b++) pairList.push([a, b]);
    const perms = permutations(n);
    let oldRuleAcceptedButForced = 0;
    for (let mask = 0; mask < 1 << pairList.length; mask++) {
      const ex = pairList.filter((_, i) => mask & (1 << i));
      if (minOptionsPerGiver(ids, ex) < MIN_RECEIVER_OPTIONS) continue;
      const banned = new Set(ex.flatMap(([a, b]) => [`${a - 1}:${b - 1}`, `${b - 1}:${a - 1}`]));
      const valid = perms.filter((p) => p.every((r, g) => r !== g && !banned.has(`${g}:${r}`)));
      const forced = ids.some((_, g) => new Set(valid.map((p) => p[g])).size < 2);
      if (!forced) continue;
      oldRuleAcceptedButForced++;
      expect(validateExclusions(ids, ex).ok).toBe(false);
    }
    expect(oldRuleAcceptedButForced).toBeGreaterThan(0);
  });

  it('rejects a heavy exclusion set (18 exclusions) via the per-person cap', () => {
    const ids = range(8);
    const heavy: Array<[number, number]> = [];
    for (let a = 1; a <= 8 && heavy.length < 18; a++)
      for (let b = a + 1; b <= 8 && heavy.length < 18; b++) heavy.push([a, b]);
    expect(validateExclusions(ids, heavy)).toEqual({ ok: false, reason: 'too_many_per_person' });
  });

  it('exhaustively: no accepted exclusion set forces a pair (n=4..7)', () => {
    for (const n of [4, 5, 6, 7]) {
      const ids = range(n);
      const pairList: Array<[number, number]> = [];
      for (let a = 1; a <= n; a++) for (let b = a + 1; b <= n; b++) pairList.push([a, b]);
      const perms = permutations(n);
      let accepted = 0;
      let maxProb = 0;
      for (let mask = 0; mask < 1 << pairList.length; mask++) {
        const ex = pairList.filter((_, i) => mask & (1 << i));
        if (!validateExclusions(ids, ex).ok) continue;
        accepted++;
        const banned = new Set(ex.flatMap(([a, b]) => [`${a - 1}:${b - 1}`, `${b - 1}:${a - 1}`]));
        const valid = perms.filter((p) => p.every((r, g) => r !== g && !banned.has(`${g}:${r}`)));
        expect(valid.length).toBeGreaterThan(0);
        for (let g = 0; g < n; g++) {
          const tally = new Map<number, number>();
          for (const p of valid) tally.set(p[g]!, (tally.get(p[g]!) ?? 0) + 1);
          expect(tally.size).toBeGreaterThanOrEqual(2);
          maxProb = Math.max(maxProb, Math.max(...tally.values()) / valid.length);
        }
      }
      expect(accepted).toBeGreaterThan(0);
      // worst accepted case: a giver's receiver can be guessed with probability <= 1/2 (n=4), shrinking with n
      expect(maxProb).toBeLessThanOrEqual(0.5);
    }
  });

  it('validates 200 participants in under 500 ms', () => {
    const ids = range(200);
    const ex = range(100).map((i) => [2 * i - 1, 2 * i] as [number, number]);
    const start = performance.now();
    expect(validateExclusions(ids, ex)).toEqual({ ok: true });
    expect(performance.now() - start).toBeLessThan(500);
  });
});
