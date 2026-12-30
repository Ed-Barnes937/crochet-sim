import test from 'node:test';
import assert from 'node:assert/strict';
import { readPattern, fabricsOf, cutOut } from '../pattern.js';
import { createShape, tall } from '../shape.js';
import { threadYarn, loose } from '../path.js';
import { threadFabric, assemble } from '../assemble.js';

const LEGS = 'Leg, make 2\nMR 6SC\n6inc\nR3-4: 12SC\n', UP = 'MR 6SC\n6inc\n[1SC, 1inc]x6\n';
const OVAL = 'Ch 7\n5SC, 3SC in last ch, 4SC, inc\ninc, 4SC, 3inc, 4SC, 2inc\n';
const PATTERNS = {
  oval: OVAL + 'R3-4: 20SC',
  'chain between legs': LEGS + 'Body\nJoin Legs with ch 3\nR5: 12SC, 3SC, 12SC, 3SC\nR6-7: 30SC',
  'chains in a joining round': LEGS + 'Body\nJoin Legs\nR5: 12SC, ch 3, 12SC, ch 3\nR6: 30SC',
  'a hole': UP + '6SC, ch 4, skip 4, 8SC\n18SC\nch 2, skip 2, 14SC, ch 2, skip 2\n18SC',
  'slip stitches': UP + '9sl st, 9SC\n18SC\n18sl st',
  loops: UP + 'BLO: 18SC\n18SC\nFLO: 18SC\n[5SC, inc]x3 in BLO',
  hdc: '8HDC\n8HDC inc\n16HDC\n8hdc2tog',
  dc: 'US terms\n12DC\n12DC inc\n24DC\n12dc2tog',
  tr: '12TR\n12TR inc\n24TR',
  mixed: UP + '6SC, 6HDC, 6DC\n6sl st, 6SC, 6HDC\n[HDC, sc2tog]x6',
};
const messages = (t) => readPattern(t).problems.map((p) => p.message);
const last = (t) => readPattern(t).rounds.at(-1);
const kinds = (t, r) => { const p = readPattern(t); return p.stitches.filter((s) => s.round === r).map((s) => (s.kind === 'sc' ? s.st : s.kind === s.st || s.st === 'sc' ? s.kind : `${s.st} ${s.kind}`) + (s.loop ? ' ' + s.loop : '')); };

test('chains, slip stitches and tall stitches count as they should', () => {
  for (const [r, uses, makes] of [['ch 2, skip 2, 4SC', 6, 6], ['6SC, ch3', 6, 9], ['3ch, 6SC', 6, 9], ['6 sl st', 6, 6], ['sl st in next 6 sts', 6, 6], ['6HDC', 6, 6], ['6 HDC inc', 6, 12], ['hdc-inc, 5SC', 6, 7],
    ['3hdc2tog', 6, 3], ['2sc3tog', 6, 2], ['3SC in next st, 5SC', 6, 8], ['2SC in each of the next 6 sts', 6, 12], ['SC in next 6', 6, 6], ['6TR', 6, 6]])
    assert.deepEqual([r, last('6SC\n' + r).uses, last('6SC\n' + r).makes, messages('6SC\n' + r)], [r, uses, makes, []]);
  assert.match(messages('6SC\nch 6, skip 6')[0], /only chains/);
  assert.match(messages('6SC\n2SC in next 3, 3SC')[0], /each of the next 3/);
  assert.match(messages('6SC\n6SC in ch-3 space')[0], /chain space/);
  assert.match(messages('6SC\n6SC, turn')[0], /flat rows/);
  assert.match(messages('6SC\n6SC, ch 2 (6)')[0], /makes 8 stitches\. That counts its 2 chains too/);
});

test('US and UK names', () => {
  assert.deepEqual(kinds('6SC\n6DC', 1), Array(6).fill('dc'));
  assert.deepEqual([kinds('6dc\n6htr\n6tr\n6dtr', 0)[0], kinds('6dc\n6htr\n6tr\n6dtr', 1)[0], kinds('6dc\n6htr\n6tr\n6dtr', 2)[0], kinds('6dc\n6htr\n6tr\n6dtr', 3)[0]], ['sc', 'hdc', 'dc', 'tr']);
  assert.deepEqual([kinds('US terms\n6dc', 0)[0], messages('US terms\n6dc')], ['dc', []]);
});

test('front and back loops', () => {
  const all = Array(6).fill('sc back');
  for (const r of ['BLO: 6SC', '6SC in BLO', '6SC BLO', 'BLO 6SC', '(BLO) 6SC', 'in back loops only, 6SC', '2SC, 4SC, in BLO', '6SC through the back loop only']) assert.deepEqual([r, kinds('6SC\n' + r, 1), messages('6SC\n' + r)], [r, all, []]);
  assert.deepEqual(kinds('6SC\n2SC, FLO 2SC, 2SC', 1), ['sc', 'sc', 'sc front', 'sc front', 'sc', 'sc']);
  assert.match(messages('6SC\nBLO 2SC, 4SC')[0], /only the stitches right after it/);
});

test('an oval goes along one side of its chain and back along the other', () => {
  for (const t of [OVAL, OVAL.replace('\n5SC', ', start in 2nd ch from hook, 5SC'), OVAL.replace('5SC', 'R1: starting in the second chain from the hook: 5SC').replace('4SC, inc', 'on the other side of the chain, 4SC, 2SC in last st')]) {
    const p = readPattern(t), one = p.stitches.filter((s) => s.round === 1);
    assert.deepEqual([t, p.problems, p.rounds.map((r) => r.makes), p.parts[0].chain, p.parts[0].rounds], [t, [], [7, 14, 20], 7, [1, 2]]);
    assert.deepEqual(one.map((s) => s.into[0]), [5, 4, 3, 2, 1, 0, 0, 0, 1, 2, 3, 4, 5, 5]);
    assert.deepEqual(one.map((s) => s.way), [-1, -1, -1, -1, -1, -1, -1, 1, 1, 1, 1, 1, 1, 1]);
  }
  assert.match(messages('Ch 7\n6SC')[0], /takes 11 stitches.*Flat rows/);
  assert.match(messages('Ch 2\n6SC')[0], /too short/);
  assert.deepEqual([readPattern('Ch 7').stitches, messages('Ch 7')], [[], []]);
});

test('a chain between two pieces is worked on both sides', () => {
  const p = readPattern(PATTERNS['chain between legs']), body = p.parts[2];
  assert.deepEqual(p.problems, []);
  const into = p.stitches.filter((s) => s.round === body.rounds[0]).map((s) => s.into[0] - body.first);
  assert.deepEqual([into.slice(12, 15), into.slice(27)], [[2, 1, 0], [0, 1, 2]]);
  assert.match(messages(LEGS.replace('2', '4') + 'Body\nJoin Legs with ch 3\n54SC')[0], /between two pieces/);
});

test('joined rounds are worked as a spiral, and that is said once', () => {
  const p = readPattern('MR, ch 1, 6SC, sl st to join\nch 1, 6inc, join with sl st to first st (12)\nch 1, 12SC, sl st in first SC, fasten off');
  assert.deepEqual([p.rounds.map((r) => r.makes), p.problems.length], [[6, 12, 12], 1]);
  assert.match(p.problems[0].message, /spiral/);
});

const settled = (t) => { const p = readPattern(t); assert.deepEqual(p.problems.filter((q) => q.level === 'error'), []); const s = createShape(p); let k = 0; while (k < 2500 && s.step() > 1e-3) k++; return { p, s, k, P: (i) => [...s.pos.slice(i * 3, i * 3 + 3)] }; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test('every shape is closed, settles, and is as tall as its stitches', () => {
  for (const [name, t] of Object.entries(PATTERNS)) {
    const { p, s, k, P } = settled(t), i = [...s.tris, ...s.cap], seen = new Set();
    for (let q = 0; q < i.length; q += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const e = i[q + a] + '>' + i[q + b]; assert.ok(!seen.has(e), `${name} ${e}`); seen.add(e); }
    for (const e of seen) assert.ok(seen.has(e.split('>').reverse().join('>')), `${name} ${e}`);
    assert.ok(k < 2500 && s.pos.every(Number.isFinite), name);
    for (const q of p.stitches) if (q.kind === 'sc' && q.into.length) assert.ok(Math.abs(dist(P(q.id), P(q.into[0])) / tall(q) - 0.95) < 0.35, `${name} ${q.id}`);
  }
});

test('an oval is longer than it is wide, by its chain', () => {
  const { p, P } = settled('Ch 9\n7SC, 3SC in last ch, 6SC, inc\ninc, 6SC, 3inc, 6SC, 2inc'), ends = p.stitches.map((s) => P(s.id));
  const a = P(0), b = P(7), l = dist(a, b), u = b.map((v, i) => (v - a[i]) / l), along = ends.map((q) => q.reduce((t, v, i) => t + v * u[i], 0));
  const off = ends.map((q, i) => Math.sqrt(Math.max(0, q.reduce((t, v) => t + v * v, 0) - along[i] ** 2)));
  assert.ok(Math.max(...along) - Math.min(...along) > 2 * Math.max(...off) + 4);
});

const thread = (t) => { const p = readPattern(t), m = cutOut(p, fabricsOf(p)[0]), s = createShape(m); for (let i = 0; i < 600; i++) s.step(); return { m, path: threadYarn(m, s) }; };

for (const [name, t] of Object.entries(PATTERNS)) test(`yarn is looped through every stitch: ${name}`, () => {
  const { m, path } = thread(t);
  assert.deepEqual(loose(path.points, m, path.marks), []);
  // The check has to notice when a stitch is not hooked in.
  const id = m.stitches.findLast((s) => s.kind !== 'inc' && s.id < m.stitches.length - 3 && s.id > 20).id, [a, b] = path.marks[id].loop, p = Float64Array.from(path.points);
  for (let i = a - 8; i <= b + 8; i++) for (let k = 0; k < 3; k++) p[i * 3 + k] = path.points[(a - 8) * 3 + k] + ((path.points[(b + 8) * 3 + k] - path.points[(a - 8) * 3 + k]) * (i - a + 8)) / (b - a + 16);
  assert.ok(loose(p, m, path.marks).some((q) => Math.abs(q - id) < 2));
});

test('a stitch in one loop leaves the other free', () => {
  const { m, path } = thread(PATTERNS.loops), as = (loop) => ({ stitches: m.stitches.map((s) => (s.loop ? { ...s, loop } : s)) });
  const those = m.stitches.filter((s) => s.loop).length;
  assert.ok(loose(path.points, as(null), path.marks).length > those * 0.9);
  assert.ok(loose(path.points, as('front'), path.marks).length > those * 0.5);
});

test('the yarn of new stitches tightens and is put in place', () => {
  const p = readPattern('Ch 4\n2SC, 3HDC in last ch, 1SC, inc\n4SC, 4sl st'), cut = cutOut(p, fabricsOf(p)[0]), y = threadFabric(cut), o = assemble(p, [y]);
  assert.equal(y.missed, 0);
  assert.ok(o.pos.every(Number.isFinite));
  for (let i = 0; i < o.owner.length; i++) if (o.owner[i] >= 0 && o.owner[i] < p.stitches.length - 1) assert.ok(dist([...o.pos.slice(i * 3, i * 3 + 3)], [...o.shape.slice(o.owner[i] * 3, o.owner[i] * 3 + 3)]) < 2.8);
});
