import test from 'node:test';
import assert from 'node:assert/strict';
import { readPattern } from '../pattern.js';
import { createShape } from '../shape.js';
import { threadYarn, loose } from '../path.js';
import { createYarn } from '../yarn.js';

const UP = 'MR 6SC\n6inc\n[1SC, 1inc]x6\n';
const thread = (text) => { const m = readPattern(text), s = createShape(m); for (let i = 0; i < 400; i++) s.step(); return { m, path: threadYarn(m, s) }; };

test('one strand is looped through every stitch, for SC, inc and dec', () => {
  for (const t of [UP, UP + 'R4-6: 18SC', UP + '[2SC, 1inc]x6\nR5-9: 24SC\n[2SC, 1dec]x6\n[1SC, 1dec]x6\n6dec', '8SC\n8inc\n[1SC, 1inc]x8', '12SC\n12SC', '5SC\n5inc\n10SC']) {
    const { m, path } = thread(t);
    assert.deepEqual([t, loose(path.points, m, path.marks)], [t, []]);
    let long = 0;
    for (let i = 3; i < path.points.length; i += 3) long = Math.max(long, Math.hypot(...[0, 1, 2].map((k) => path.points[i + k] - path.points[i - 3 + k])));
    assert.ok(long < 0.15, 'no jumps in the strand');
  }
});

test('yarn cannot be dragged through itself', () => {
  // A flat hairpin: the end lies just above the start, and is dragged down onto it hard.
  const pts = [];
  for (let i = 0; i < 60; i++) pts.push(i * 0.1, 0, 0);
  for (let i = 1; i < 16; i++) pts.push(6 + Math.sin((i / 16) * Math.PI) * 0.5, 0.25 - Math.cos((i / 16) * Math.PI) * 0.25, 0);
  for (let i = 0; i < 40; i++) pts.push(6 - i * 0.1 * 0.8, 0.5, (i - 20) * 0.03);
  const y = createYarn({ points: Float64Array.from(pts), owner: new Int32Array(pts.length / 3) }, { radius: 0.1, tighten: 1 });
  const n = pts.length / 3;
  for (let i = 0; i < 300; i++) {
    for (let k = 78; k < n; k++) y.force[k * 3 + 1] = -0.02;
    for (let k = 0; k < 55; k++) y.force[k * 3 + 1] = 0.02;
    y.step();
  }
  for (let k = 85; k < n; k++) for (let j = 0; j < 55; j++)
    if (Math.hypot(y.pos[k * 3] - y.pos[j * 3], y.pos[k * 3 + 2] - y.pos[j * 3 + 2]) < 0.05) assert.ok(y.pos[k * 3 + 1] > y.pos[j * 3 + 1], `${k} over ${j}`);
  assert.ok(y.closest > 0);
});

test('a small patch tightens without overlaps, and no strand crosses another on the way', () => {
  const { path } = thread('MR 6SC\n6inc'), y = createYarn(path, { radius: 0.12, tighten: 0.72 });
  const n = y.pos.length / 3, g = (p, i, q, j, f) => [0, 1, 2].map((k) => p[i * 3 + k] * (1 - f) + q[j * 3 + k] * f);
  const old = new Float64Array(y.pos.length);
  let least = Infinity;
  for (let s = 0; s < 240; s++) {
    old.set(y.pos); y.step();
    if (s % 8) continue;
    // Follow midpoints of nearby pieces through the step and watch the gap.
    for (let i = 0; i < n - 1; i += 3) for (let j = i + 9; j < n; j++) {
      if (Math.abs(old[i * 3] - old[j * 3]) > 0.2 || Math.abs(old[i * 3 + 1] - old[j * 3 + 1]) > 0.2) continue;
      for (const f of [0, 0.5, 1]) { const a = g(old, i, y.pos, i, f), b = g(old, j, y.pos, j, f); least = Math.min(least, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])); }
    }
  }
  console.log('least gap', least.toFixed(4), 'final closest / thickness', (y.closest / 0.24).toFixed(2));
  assert.ok(least > 0.005 && y.closest > 0.24 * 0.75);
});

test('the looping check notices a stitch that was never hooked in', () => {
  const { m, path } = thread(UP), [a, b] = path.marks[20].loop, p = Float64Array.from(path.points);
  // Straighten one working loop, so nothing goes through it or it through anything.
  for (let i = a - 5; i <= b + 5; i++) for (let k = 0; k < 3; k++) p[i * 3 + k] = path.points[(a - 5) * 3 + k] + ((path.points[(b + 5) * 3 + k] - path.points[(a - 5) * 3 + k]) * (i - a + 5)) / (b - a + 10);
  assert.ok(loose(p, m, path.marks).includes(20));
});
