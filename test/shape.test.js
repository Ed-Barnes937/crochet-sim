import test from 'node:test';
import assert from 'node:assert/strict';
import { readPattern } from '../pattern.js';
import { createShape, STUFFING } from '../shape.js';

const UP = 'MR 6SC\n6inc\n[1SC, 1inc]x6\n[2SC, 1inc]x6\n';
const BALL = UP + 'R5-9: 24SC\n[2SC, 1dec]x6\n[1SC, 1dec]x6\n6dec';
function settle(text, stuffing = STUFFING, max = 1500) {
  const p = readPattern(text); assert.ok(p.rounds.every((r) => r.mapped));
  const s = createShape(p); let k = 0;
  while (k < max && s.step(stuffing) > 1e-3) k++;
  const at = (i) => [...s.pos.slice(i * 3, i * 3 + 3)];
  const pts = [...p.stitches.keys()].map(at);
  const size = [0, 1, 2].map((a) => Math.max(...pts.map((q) => q[a])) - Math.min(...pts.map((q) => q[a])));
  const strain = s.springs.filter((x) => x[3] === 1).map(([a, b, l]) => Math.hypot(...at(a).map((v, i) => v - at(b)[i])) / l);
  return { s, p, k, pts, size, max: Math.max(...strain), min: Math.min(...strain), mean: strain.reduce((a, b) => a + b) / strain.length };
}
const show = (n, r) => console.log(n, { steps: r.k, size: r.size.map((v) => +v.toFixed(2)), max: +r.max.toFixed(3), min: +r.min.toFixed(3), mean: +r.mean.toFixed(3) });

test('a ball comes out round', () => {
  const r = settle(BALL); show('ball', r);
  assert.ok(r.k < 1500, 'settles');
  assert.ok(Math.max(...r.size) / Math.min(...r.size) < 1.25);
  assert.ok(r.max < 1.5 && Math.abs(r.mean - 1) < 0.15);
});
const EGG = UP + 'R5-7: 24SC\n[6SC, 1dec]x3\n21SC\n[5SC, 1dec]x3\n[4SC, 1dec]x3\n[3SC, 1dec]x3\n[2SC, 1dec]x3\n[1SC, 1dec]x3';
test('an egg has a round fat end and tapers smoothly to a closed narrow end', () => {
  const r = settle(EGG); show('egg', r);
  const round = (k) => r.p.stitches.filter((s) => s.round === k).map((s) => r.pts[s.id]);
  const mid = (q) => [0, 1, 2].map((a) => q.reduce((t, v) => t + v[a], 0) / q.length);
  const ends = [round(0), round(13)].map(mid), axis = ends[1].map((v, i) => v - ends[0][i]), tall = Math.hypot(...axis);
  const u = axis.map((v) => v / tall);
  const prof = r.p.rounds.map((_, k) => { const m = round(k).map((q) => { const v = q.map((c, i) => c - ends[0][i]), h = v.reduce((t, c, i) => t + c * u[i], 0); return [h, Math.sqrt(Math.max(0, Math.hypot(...v) ** 2 - h * h))]; }); return mid(m.map((q) => [...q, 0])); });
  const wide = Math.max(...prof.map((q) => q[1])), at = prof.find((q) => q[1] === wide)[0] / tall;
  console.log('egg tall/wide', (tall / wide / 2).toFixed(2), 'widest at', at.toFixed(2), 'end radius', prof[13][1].toFixed(2));
  assert.ok(tall / wide / 2 > 1.1 && tall / wide / 2 < 1.6 && at > 0.2 && at < 0.48 && prof[13][1] < 0.8);
  for (let k = 9; k < 14; k++) assert.ok(prof[k][1] < prof[k - 1][1]);
});
test('six increases a round stay nearly flat', () => {
  const r = settle(UP + '[3SC, 1inc]x6\n[4SC, 1inc]x6', 0); show('flat', r);
  assert.ok(Math.min(...r.size) < Math.max(...r.size) * 0.3);
});
test('a tube is as tall as its rounds', () => {
  const r = settle('MR 6SC\n6inc\nR3-14: 12SC'); show('tube', r);
  assert.ok(r.size[1] > 11 && r.size[1] < 13 && !r.s.closed);
});
test('doubling every round ruffles without blowing up', () => {
  const r = settle('MR 6SC\n6inc\n12inc\n24inc\n48inc', 0); show('ruffle', r);
  assert.ok(r.pts.flat().every(Number.isFinite) && Math.max(...r.size) < 14 && Math.min(...r.size) > 2);
});
test('increases on one side bend the piece', () => {
  const r = settle(UP + 'R5-7: 24SC\n6inc, 6SC, 6dec\nR9-10: 24SC\n[2SC, 1dec]x6\n[1SC, 1dec]x6\n6dec'); show('bent', r);
  const c = (k) => { const q = r.p.stitches.filter((s) => s.round === k).map((s) => r.pts[s.id]); return [0, 2].map((a) => q.reduce((t, v) => t + v[a], 0) / q.length); };
  assert.ok(Math.hypot(...c(0).map((v, i) => v - c(7)[i])) > 0.5);
});
test('the skin is closed: every edge is shared by two triangles, in opposite directions', () => {
  for (const t of [BALL, UP, '5SC\n5inc', UP + '[1SC, 1dec, 3SC]x4']) {
    const s = createShape(readPattern(t)), i = [...s.tris, ...s.cap], seen = new Set();
    for (let k = 0; k < i.length; k += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const e = i[k + a] + '>' + i[k + b]; assert.ok(!seen.has(e), e); seen.add(e); }
    for (const e of seen) assert.ok(seen.has(e.split('>').reverse().join('>')), t + ' ' + e);
  }
});
test('one stitch, and no stitches', () => {
  for (const t of ['1SC', '']) { const s = createShape(readPattern(t)); for (let i = 0; i < 50; i++) s.step(1); assert.ok([...s.pos].every(Number.isFinite)); }
});
test('stuffing pushes outwards', () => {
  const vol = (t, f) => { const { s } = settle(t, f); let v = 0; const i = [...s.tris, ...s.cap], p = s.pos;
    for (let k = 0; k < i.length; k += 3) { const [a, b, c] = [i[k], i[k + 1], i[k + 2]].map((q) => p.subarray(q * 3, q * 3 + 3)); v += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]); } return v / 6; };
  const a = vol(BALL, 0), b = vol(BALL, 1); console.log('volume', a, b); assert.ok(a > 0 && b > a);
});
