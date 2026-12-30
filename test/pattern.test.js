import test from 'node:test';
import assert from 'node:assert/strict';
import { readPattern, MAX_STITCHES } from '../pattern.js';

const BALL = `R1: MR 6SC (6)
R2: 6inc (12)
R3: [1SC, 1inc]x6 (18)
R4: [2SC, 1inc]x6 (24)
R5-8: 24SC (24)
R9: [2SC, 1dec]x6 (18)
R10: [1SC, 1dec]x6 (12)
R11: 6dec (6)`;
const TO_30 = `6SC\n6inc\n[1SC, 1inc]x6\n[2SC, 1inc]x6\n[3SC, 1inc]x6\n`;
const makes = (t) => readPattern(t).rounds.map((r) => r.makes);
const messages = (t) => readPattern(t).problems.map((p) => p.message);

test('a whole ball reads cleanly', () => {
  const p = readPattern(BALL);
  assert.deepEqual(p.problems, []);
  assert.deepEqual(p.rounds.map((r) => r.makes), [6, 12, 18, 24, 24, 24, 24, 24, 18, 12, 6]);
  assert.equal(p.stitches.length, 192);
});

test('every stitch is worked into, in order, and exactly as often as it should be', () => {
  const { rounds, stitches } = readPattern(BALL);
  stitches.forEach((s, i) => assert.equal(s.id, i));
  for (let r = 1; r < rounds.length; r++) {
    const prev = stitches.filter((s) => s.round === r - 1).map((s) => s.id);
    const here = stitches.filter((s) => s.round === r);
    const order = here.flatMap((s) => s.into);
    assert.deepEqual([...new Set(order)], prev);
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
    for (const s of here) assert.equal(s.into.length, s.kind === 'dec' ? 2 : 1);
  }
  assert.ok(stitches.slice(0, 6).every((s) => s.into.length === 0));
});

test("A round with increases works into 30 and makes 36, and says so", () => {
  const p = readPattern(TO_30 + '6SC, [2SC, 1inc]x6, 6SC (30)');
  const r = p.rounds.at(-1);
  assert.deepEqual([r.uses, r.makes, r.stated, r.status, r.mapped], [30, 36, 30, 'warning', true]);
  assert.equal(p.problems.length, 1);
  assert.match(p.problems[0].message, /count says 30, but this round makes 36 stitches\. 30 is how many it works into/);
  assert.deepEqual(readPattern(TO_30 + '6SC, [2SC, 1inc]x6, 6SC (36)').problems, []);
});

test('the same round written different ways', () => {
  for (const r of ['[1SC, 1inc]x6', '(sc, inc) x 6', '[1sc 1inc]*6', '[SC, INC] × 6 (18)', '[[SC, inc]x2]x3 [18]', '(1 sc, 1 inc)x6 (18 sts)', '6sc, 6inc.']) {
    const p = readPattern('6SC\n6inc\n' + r);
    assert.deepEqual([r, p.rounds[2].makes, p.problems], [r, 18, []]);
  }
  for (const r of ['MR 6', 'MR 6SC', '6SC in MR', '6SC in magic ring', '6SC in a magic circle', 'magic ring, 6SC (6)', 'Rnd 1: 6SC', 'Round 1 - 6SC', '1. 6SC', 'SC x6', '6SC # a comment'])
    assert.deepEqual([r, makes(r), messages(r)], [r, [6], []]);
});

test('rounds that do not fit the one before', () => {
  assert.match(messages('6SC\n7inc')[0], /needs 7 stitches.*has 6.*1 too many/);
  assert.match(messages('6SC\n5SC')[0], /5 of the 6.*1 unworked/);
  const p = readPattern('6SC\n7SC\n7inc');
  assert.equal(p.stitches.length, 6);
  assert.deepEqual(p.rounds.map((r) => [r.status, r.mapped]), [['ok', true], ['error', false], ['ok', false]]);
  assert.equal(messages('6SC\nR2-9: 7SC').length, 2 - 1);
});

test('mistakes point at the right place', () => {
  const at = (t) => { const p = readPattern(t).problems[0]; const l = t.split('\n')[p.line]; return [l.slice(p.start, p.end), p.message]; };
  assert.equal(at('6SC\n[2SC, 1inc x6')[0], '[');
  assert.equal(at('6SC\n6foo')[0], 'foo');
  assert.match(at('6SC\n6dtr')[1], /treble.*isn't supported/);
  assert.equal(at('6SC\n6SC]')[0], ']');
  assert.equal(at('6SC\n[6SC)')[0], ')');
  assert.match(at('6SC\n6')[1], /6 of what/);
  assert.match(at('6SC\n[]x6')[1], /empty/);
  assert.match(at('6SC\nx6')[1], /has to follow/);
  assert.match(at('6SC\n6SC x')[1], /needs a number/);
  assert.match(at('6SC\nSC around')[1], /number of stitches/);
  assert.match(at('3dec')[1], /nothing to decrease/);
  assert.match(at('6SC\nMR 6SC')[1], /Only the first/);
  assert.match(at('6SC\nR3: 6SC')[1], /labelled round 3/);
  assert.match(at('6constructor')[1], /don't know the stitch/);
  assert.match(at('6SC\n0SC')[1], /at least 1/);
  assert.match(at('6SC @')[1], /"@"/);
});

test('UK dc is read as SC, with a note', () => {
  const p = readPattern('6dc');
  assert.equal(p.stitches[0].kind, 'sc');
  assert.match(p.problems[0].message, /UK/);
});

test('huge or odd input is refused quickly', () => {
  const t = performance.now();
  assert.match(messages('999999999SC')[0], new RegExp(MAX_STITCHES.toLocaleString('en-GB')));
  assert.match(messages('[[[SC]x99999]x99999]x99999')[0], /more than/);
  assert.match(messages('['.repeat(5000))[0], /nested/);
  assert.deepEqual(readPattern('').rounds, []);
  assert.deepEqual(readPattern('\n\n# just a note').rounds, []);
  assert.ok(performance.now() - t < 500);
});

test('colour changes apply from the next round on', () => {
  const p = readPattern('6SC\nColour: blue\n6inc\n12SC\nchange to #F0a\n12SC\nwith light blue yarn\n12SC');
  assert.deepEqual(p.problems, []);
  assert.deepEqual(p.rounds.map((r) => r.colour), [null, '#3167c9', '#3167c9', '#ff00aa', '#8fc1e8']);
  assert.deepEqual(p.rounds.map((r) => r.number), [1, 2, 3, 4, 5]);
  const q = readPattern('Color: gray\n6SC\nColour: sparkly\n6inc');
  assert.deepEqual(q.rounds.map((r) => r.colour), ['#8d9096', '#8d9096']);
  assert.match(q.problems[0].message, /don't know the colour "sparkly"/);
  assert.equal(q.rounds[1].mapped, true);
});
