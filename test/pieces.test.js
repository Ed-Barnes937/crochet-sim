import test from 'node:test';
import assert from 'node:assert/strict';
import { readPattern, fabricsOf, cutOut } from '../pattern.js';
import { createShape, STUFFING } from '../shape.js';
import { threadYarn, loose } from '../path.js';
import { threadFabric, assemble } from '../assemble.js';
import { createYarn } from '../yarn.js';

const UP = 'R1: MR 6SC\nR2: 6inc\nR3: [1SC, 1inc]x6\nR4: [2SC, 1inc]x6\n';
const BALL = UP + 'R5-9: 24SC\nR10: [2SC, 1dec]x6\nR11: [1SC, 1dec]x6\n';
const LIMB = 'MR 8SC\nR2-6: 8SC\n';
const LEGS = 'Leg, make 2\nMR 6SC\n6inc\nR3-5: 12SC\n';
const TOY = `Head\n${BALL}Body\n${BALL}Arm, make 2\n${LIMB}Leg, make 2\n${LIMB}Sew Head to Body\nSew Arms to Body at R9, left and right\nSew Legs to Body at R4, front left and front right`;
const messages = (t) => readPattern(t).problems.map((p) => p.message);
const names = (t) => readPattern(t).parts.map((p) => p.name);

test('names start pieces, and copies are numbered', () => {
  for (const t of ['Arm, make 2', 'Arm x2', 'ARM (make 2):', 'Arm ×2', 'Arms - make 2']) {
    const p = readPattern(`Head\n6SC\n${t}\nR1: 6SC\nR2: 6inc`);
    assert.deepEqual([t, p.problems, p.parts.map((q) => q.name.toLowerCase())], [t, [], ['head', 'arm 1', 'arm 2']]);
    assert.equal(p.stitches.length, 6 + 18 * 2);
    p.stitches.forEach((s, i) => { assert.equal(s.id, i); for (const q of s.into) assert.equal(p.stitches[q].part, s.part); });
  }
  assert.deepEqual(names('6SC\n6inc'), ['']);
  assert.deepEqual(names('Leg 1\n6SC\nLeg 2\n6SC'), ['Leg 1', 'Leg 2']);
  assert.deepEqual(messages('Head\n6SC\nFasten off, leaving a tail\nStuff firmly'), []);
  assert.match(messages('Haed\nHead\n6SC')[0], /no rounds/);
});

test('a mistake in one piece leaves the others alone', () => {
  const p = readPattern('Head\n6SC\n5SC\nArm\n6SC\n6inc');
  assert.equal(p.problems.length, 1);
  assert.deepEqual(p.rounds.map((r) => r.mapped), [true, false, true, true]);
});

test('colours stay inside their piece, unless set before the first', () => {
  const p = readPattern('Colour: red\nHead\n6SC\nColour: blue\n6inc\nArm\n6SC');
  assert.deepEqual(p.rounds.map((r) => r.colour), ['#c92a35', '#3167c9', '#c92a35']);
});

test('sewing lines say what goes where', () => {
  const p = readPattern(TOY);
  assert.deepEqual(p.problems, []);
  assert.deepEqual(p.sews.map((s) => [p.parts[s.part].name, p.parts[s.to].name, s.edge, s.rounds?.map((r) => p.rounds[r].number)[0], s.side]), [
    ['Head', 'Body', true, undefined, null], ['Arm 1', 'Body', false, 9, [-1, 0]], ['Arm 2', 'Body', false, 9, [1, 0]],
    ['Leg 1', 'Body', false, 4, [-1, 1]], ['Leg 2', 'Body', false, 4, [1, 1]]]);
  const two = 'Head\n6SC\nBody\n6SC\n6inc\nArm, make 2\n6SC\n';
  assert.match(messages(two + 'Sew Hed to Body')[0], /can't find a piece called "Hed"/);
  assert.match(messages(two + 'Sew Head to Body at R9')[0], /no round 9/);
  assert.match(messages(two + 'Sew Head to Body at nose')[0], /where "nose" is/);
  assert.match(messages(two + 'Sew Head to Arms')[0], /which one, such as Arm 1/);
  assert.match(messages(two + 'Sew Arms to Body at R2, left')[0], /same place/);
  assert.match(messages(two + 'Sew Head to Head')[0], /itself/);
  assert.match(messages(two + 'Sew Head to Body\nSew Body to Head')[0], /already sewn together/);
  assert.match(messages(two + 'Sew Head to Body\nSew Head to Arm 1')[0], /already sewn to something/);
  assert.match(messages(two + 'Sew Head')[0], /what to sew to what/);
});

test('joined pieces share a round', () => {
  const p = readPattern(LEGS + 'Body\nJoin Leg 1 and Leg 2\nR6: 24SC (24)\nR7: 24SC');
  assert.deepEqual(p.problems, []);
  const first = p.stitches.filter((s) => s.part === 2 && s.round === p.parts[2].rounds[0]);
  assert.deepEqual([...new Set(first.map((s) => p.stitches[s.into[0]].part))], [0, 1]);
  assert.equal(fabricsOf(p).length, 1);
  assert.deepEqual(messages(LEGS + 'Body\nJoin the Legs\n24SC'), []);
  assert.match(messages(LEGS + 'Body\nJoin Legs\n20SC')[0], /20 of the 24 stitches that the joined pieces have, leaving 4 unworked.*skip 4/);
  assert.match(messages(LEGS + 'Body\nJoin Feet\n20SC')[0], /can't find/);
  assert.match(messages(LEGS + 'Join Legs\n24SC')[0], /Start a new piece first/);
  assert.match(messages(LEGS + 'Body\nJoin Legs\n24SC\nTail\n6SC\nSew Leg 1 to Tail')[0], /already crocheted into/);
  assert.match(messages(LEGS + 'Body\nJoin Legs\n24SC\nTop\nJoin Leg 1\n12SC')[0], /already joined/);
});

test('stitches can be skipped', () => {
  for (const r of ['5SC, skip 2, 5SC', '5SC, 2skip, 5SC', '5SC, sk 2 sts, 5SC (10)']) assert.deepEqual([r, messages('6SC\n6inc\n' + r), readPattern('6SC\n6inc\n' + r).rounds[2].makes], [r, [], 10]);
  assert.match(messages('skip 2, 6SC')[0], /nothing to skip/);
  assert.match(messages('6SC\nskip 6')[0], /makes nothing/);
});

const settle = (t, stuffing = STUFFING) => { const p = readPattern(t), s = createShape(p); assert.deepEqual(p.problems, []); let k = 0; while (k < 2500 && s.step(stuffing) > 1e-3) k++; return { p, s, k, P: (i) => [...s.pos.slice(i * 3, i * 3 + 3)] }; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mid = (P, ids) => ids.reduce((m, i) => m.map((v, e) => v + P(i)[e] / ids.length), [0, 0, 0]);
// Is a point inside a closed skin?
function inside(o, skin, P) {
  let w = 0;
  for (let q = 0; q < skin.length; q += 3) {
    const [A, B, C] = [0, 1, 2].map((e) => P(skin[q + e]).map((v, x) => v - o[x])), d = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2], [x, y, z] = [A, B, C].map((v) => Math.sqrt(d(v, v)));
    const det = A[0] * (B[1] * C[2] - B[2] * C[1]) + A[1] * (B[2] * C[0] - B[0] * C[2]) + A[2] * (B[0] * C[1] - B[1] * C[0]);
    w += 2 * Math.atan2(det, x * y * z + d(A, B) * z + d(B, C) * x + d(A, C) * y);
  }
  return Math.abs(w) > 2 * Math.PI;
}

test('sewn pieces meet at their seams, stay solid and face the right way', () => {
  const { p, s, P, k } = settle(TOY);
  assert.ok(k < 2500, 'settles');
  const point = (w) => w.reduce((v, [i, g]) => v.map((c, e) => c + P(i)[e] * g), [0, 0, 0]);
  for (const q of s.seams) if (!q.brace) assert.ok(dist(point(q.a), point(q.b)) < 1.6);
  const seam = s.seams.filter((q) => !q.brace).map((q) => point(q.a)), nodes = p.stitches.map((q) => q.id);
  let least = Infinity;
  for (const i of nodes) for (const j of nodes) if (j < i && s.fabOf[i] !== s.fabOf[j] && !seam.some((c) => dist(c, P(i)) < 2 || dist(c, P(j)) < 2)) least = Math.min(least, dist(P(i), P(j)));
  assert.ok(least > 0.9, `closest away from a seam ${least}`);
  s.fabrics.forEach((f, a) => s.fabrics.forEach((g, b) => { if (a !== b) for (const i of f.nodes) if (!seam.some((c) => dist(c, P(i)) < 2)) assert.ok(!inside(P(i), g.skin, P), `${a} in ${b}`); }));
  const at = Object.fromEntries(p.parts.map((q) => [q.name, mid(P, nodes.slice(q.first, q.last + 1))]));
  assert.ok(at.Head[1] > at.Body[1] + 5);
  assert.ok(at['Arm 1'][0] < at.Body[0] - 3 && at['Arm 2'][0] > at.Body[0] + 3);
  assert.ok(at['Leg 1'][1] < at.Body[1] - 2 && at['Leg 1'][2] > at.Body[2] + 1 && at['Leg 1'][0] < at.Body[0] && at['Leg 2'][0] > at.Body[0]);
});

test('left and right limbs mirror each other', () => {
  const ways = [['MR 8SC\nR2-6: 8SC', 'R7, left and right'], ['MR 6SC\nR2-8: 6SC', 'R8, left and right'], ['MR 8SC\nR2-6: 8SC', 'R4, front left and front right']];
  for (const [limb, where] of ways) for (const head of ['', 'Sew Head to Body\n']) {
    const { p, s, P, k } = settle(`Body\n${BALL}Limb, make 2\n${limb}\n${head && 'Head\n' + BALL}${head}Sew Limbs to Body at ${where}`);
    assert.ok(k < 1500, 'settles');
    const way = (q) => { const a = mid(P, s.edges[q.id]), b = P(s.ringOf.get(q.id)), l = dist(a, b); return b.map((v, e) => (v - a[e]) / l); };
    const [l, r] = [1, 2].map((i) => way(p.parts[i])), off = Math.acos(Math.min(1, -l[0] * r[0] + l[1] * r[1] + l[2] * r[2])) * 180 / Math.PI;
    assert.ok(off < 15, `${where} ${head}: ${off.toFixed(0)} degrees apart`);
  }
});

test('joined and skipped skins are closed', () => {
  for (const t of [LEGS + 'Body\nJoin Legs\n24SC\n24SC', LEGS.replace('2', '4') + 'Body\nJoin Legs\n48SC\n48SC', LEGS + 'Body\nJoin Legs\n5SC, skip 2, 10SC, skip 2, 5SC\n20SC', UP + '6SC, skip 4, 14SC\n20SC', 'Base\n6SC\n6inc\nTop\nJoin Base\n12SC']) {
    const s = createShape(readPattern(t)), i = [...s.tris, ...s.cap], seen = new Set();
    for (let k = 0; k < i.length; k += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const e = i[k + a] + '>' + i[k + b]; assert.ok(!seen.has(e), t + e); seen.add(e); }
    for (const e of seen) assert.ok(seen.has(e.split('>').reverse().join('>')), t + ' ' + e);
  }
});

test('strands of joined pieces are looped through each other', () => {
  for (const t of [LEGS + 'Body\nJoin Legs\n24SC\n24SC\n[2SC, 1dec]x6', LEGS + 'Body\nJoin Leg 2 and Leg 1\n[4SC, 1dec]x4\n20SC', LEGS + 'Body\nJoin Legs\n5SC, skip 2, 10SC, skip 2, 5SC\n20SC', 'Base\n6SC\n6inc\n12SC\nTop\nJoin Base\n12SC\n12SC', 'Leg\n6SC\n6inc\nR3-5: 12SC\nFoot\n5SC\n5SC\n5SC\nBody\nJoin Leg and Foot\n17SC\n17SC']) {
    const p = readPattern(t), m = cutOut(p, fabricsOf(p)[0]), s = createShape(m);
    assert.deepEqual(p.problems, []);
    for (let i = 0; i < 400; i++) s.step();
    const path = threadYarn(m, s);
    assert.equal(path.cuts.length, p.parts.length);
    assert.deepEqual([t, loose(path.points, m, path.marks)], [t, []]);
  }
});

test('copies share their yarn, and it is carried to where each piece is sewn', () => {
  const p = readPattern('Ball\n6SC\n6inc\n12SC\n12SC\nBump, make 2\n6SC\n6SC\nSew Bumps to Ball at R3, left and right');
  const cut = fabricsOf(p).map((f) => cutOut(p, f)), yarns = new Map();
  assert.equal(JSON.stringify(cut[1]), JSON.stringify(cut[2]));
  for (const c of cut) { const k = JSON.stringify(c); if (!yarns.has(k)) yarns.set(k, threadFabric(c)); }
  const o = assemble(p, cut.map((c) => yarns.get(JSON.stringify(c))));
  assert.equal(o.cuts.length, 5); // three pieces and two seams
  assert.equal(o.cuts.at(-1), o.owner.length - 1);
  assert.ok(o.pos.every(Number.isFinite));
  // Stitches in order, then the seams.
  const order = [...o.owner].filter((v) => v >= 0);
  assert.ok(order.every((v, i) => !i || v >= order[i - 1]) && order.at(-1) === p.stitches.length + 1);
  // Every point stays near its own stitch.
  const shape = (i) => [...o.shape.slice(i * 3, i * 3 + 3)], near = (i) => dist([...o.pos.slice(i * 3, i * 3 + 3)], shape(o.owner[i]));
  for (let i = 0; i < o.owner.length; i++) if (o.owner[i] >= 0 && o.owner[i] < p.stitches.length) assert.ok(near(i) < 2.8, `${i} ${near(i)}`);
  const cs = new Set(o.cuts);
  let jump = 0;
  for (let i = 1; i < o.owner.length; i++) if (!cs.has(i - 1)) jump = Math.max(jump, dist([...o.pos.slice(i * 3, i * 3 + 3)], [...o.pos.slice(i * 3 - 3, i * 3)]));
  assert.ok(jump < 0.45, `a jump of ${jump}`);
  // The sewing is drawn up against the pieces' yarn without running into it, and
  // it holds both: pulled really tight round yarn that can't move, any turn that
  // had not gone right round some of a piece's yarn would slide off it.
  const point = (i) => [...o.pos.slice(i * 3, i * 3 + 3)], range = (k) => [k ? o.cuts[k - 1] + 1 : 0, o.cuts[k] + 1];
  for (const seam of [0, 1]) {
    const points = [], cuts = [], pinned = [], ends = [];
    for (const k of [0, 1 + seam, 3 + seam]) {
      const [a, b] = range(k);
      for (let i = a; i < b; i++) { points.push(...point(i)); pinned.push(k < 3 || i < a + 2 || i >= b - 2 ? 1 : 0); }
      cuts.push(pinned.length - 1); ends.push(pinned.length);
    }
    const y = createYarn({ points: Float64Array.from(points), owner: new Int32Array(pinned.length), cuts }, { radius: 0.03, draw: [1, 1, 0.15], pinned: Uint8Array.from(pinned), hurry: 3 });
    const at = (i) => points.slice(i * 3, i * 3 + 3), now = (i) => [...y.pos.slice(i * 3, i * 3 + 3)];
    let least = Infinity;
    for (let i = ends[1]; i < ends[2]; i++) for (let j = 0; j < ends[1]; j++) least = Math.min(least, dist(at(i), at(j)));
    assert.ok(least > 0.17, `closest ${least}`);
    for (let i = 0; i < 160; i++) y.step();
    const holds = (from, to) => {
      let times = 0, last = -99;
      for (let i = ends[1]; i < ends[2]; i++) for (let j = from; j < to; j++) if (dist(now(i), now(j)) < 0.12) { if (i - last > 7) times++; last = i; break; }
      return times;
    };
    const held = [holds(0, ends[0]), holds(ends[0], ends[1])];
    assert.ok(held[0] >= 5 && held[1] >= 5, `seam ${seam} holds ${held}`);
  }
});
