// Yarn path: one continuous strand, looped the way SC, inc and dec are made.
//
// Each stitch pulls up a loop through its parent (the "post"), then pulls the
// next working loop through that post and through the previous working loop.
// Working loops lie along the top of the round. The V on top of stitch p is
// the working loop that was on the hook when p was begun, so it runs from
// stitch p-1 to stitch p, and that is what later stitches are worked under.
//
// A chain is a working loop pulled through the one before, with no post. A slip
// stitch is a working loop pulled through its parent as well. Taller stitches
// are built in stages: the yarn is first wrapped round the hook, and each stage
// is one more loop pulled through the last, with a wrap where the real stitch
// has one. The last stage is always the same as an SC.
//
// threadYarn(fabric, shape) -> { points: Float64Array, owner: Int32Array, marks, cuts }
//   owner[i] is the stitch that point i belongs to (-1 for the starting ring)
//   marks[s] = { posts: [[from, to]...], loop: [from, to] } as point ranges, and
//     `start` on a part's first stitch, for the loop that was on the hook before it
//     `holds`, pairs of ranges [hoop, yarn that has to run through it]
//   cuts lists the last point of each strand

import { tall } from './shape.js';

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a, b) => add(a, b, -1);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.sqrt(dot(a, a));
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a, b, f) => add(a, sub(b, a), f);

export const SPACING = 0.14;
const STAGES = { hdc: 1, dc: 2, tr: 3 }, WRAPS = { hdc: 1, dc: 1, tr: 2 };
const SWING = 0.12, RETRIES = [[1], [2], [3], [-1], [-2], [0, -0.25], [0, 0.25], [0, -0.4], [0, 0.4], [1.5, -0.2], [1.5, 0.2], [3, -0.25], [3, 0.25], [1, 0, 1], [0, -0.15, 1], [0, 0.15, 1], [2, 0, 1], [2, -0.3, 1], [2, 0.3, 1], [1, 0.12], [1, -0.12]]; // how much wider, how far to the side, and whether to stand it straight

// A fabric can have several parts, each with a strand of its own. A part that
// is crocheted onto others has no ring: its first loop is pulled up through the
// stitch its first SC goes into, and its first round is worked through the tops
// of theirs, so the strands hold each other.
export function threadYarn({ stitches, parts }, shape) {
  const n = stitches.length, P = (i) => [...shape.pos.subarray(i * 3, i * 3 + 3)], count = shape.pos.length / 3;
  if (!n) return { points: new Float64Array(0), owner: new Int32Array(0), marks: [], cuts: [] };

  // Outward direction at every point, from the skin.
  const normals = Array.from({ length: count }, () => [0, 0, 0]);
  for (let k = 0; k < shape.tris.length; k += 3) {
    const [a, b, c] = shape.tris.slice(k, k + 3), m = cross(sub(P(b), P(a)), sub(P(c), P(a)));
    // What fills an open hole says little about which way its edge faces.
    for (const i of [a, b, c]) normals[i] = add(normals[i], m, shape.holes.has(k) ? 0.01 : 1);
  }
  // The end of a starting chain isn't part of the skin, so it faces the way its neighbour does.
  parts.forEach((p) => { for (let i = p.first + p.chain - 1; i > p.first; i--) if (dot(normals[i], normals[i]) < 1e-12) normals[i] = normals[i - 1]; });
  const N = normals.map(unit), H = stitches.map(tall), isChain = (i) => stitches[i].kind === 'ch', tops = stitches.map((s) => P(s.id));

  // The tops of a part's stitches make one long spiral line. q runs along it:
  // whole numbers are stitches, and it starts half a stitch early, with the first loop.
  const lines = parts.map((p) => {
    const { first: a, last: b } = p, here = tops.slice(a, b + 1), m = here.length, start = a - 0.5;
    const tail = (k) => (m > 1 ? add(here[m - 1], sub(here[m - 1], here[m - 2]), k) : null);
    const L = { a, b, start, ring: null, base: a + (p.chain || 0) }; // base: the first stitch after any starting chain
    if (!p.onto.length && !p.chain) {
      const C = P(shape.ringOf.get(p.id)), ringN = N[shape.ringOf.get(p.id)], first = stitches.filter((s) => s.part === p.id && s.round === stitches[a].round).length;
      const RING = Math.max(0.32, first / (2 * Math.PI) - 0.63); // a ring with many stitches in it is wider
      const flat = (v) => add(v, ringN, -dot(ringN, v)), x0 = unit(flat(sub(here[0], C))), y0 = cross(ringN, x0);
      const hand = m > 1 && dot(y0, sub(here[1], here[0])) < 0 ? -1 : 1, each = (hand * 2 * Math.PI) / Math.max(3, first);
      const dir = (q) => add(x0.map((v) => v * Math.cos((q - a) * each)), y0, Math.sin((q - a) * each));
      L.ring = { C, ringN, RING, dir, first };
      L.before = add(C, dir(start), RING + 0.43); L.outBefore = ringN;
      if (H[a] > 1) L.before = add(add(C, dir(start), RING + 0.43 + (H[a] - 1) * 0.9), ringN, dot(sub(here[0], C), ringN));
      L.after = tail(1) ?? add(here[0], y0, hand);
    } else {
      L.before = m > 1 ? add(here[0], sub(here[1], here[0]), -0.5) : add(here[0], [0.5, 0, 0]); L.outBefore = N[a];
      L.after = tail(1) ?? add(here[0], [1, 0, 0]);
    }
    // Other yarn goes where the next stitch would be, so the last loop is short.
    L.neat = p.used || p.sealed;
    if (L.neat) L.after = mix(here[m - 1], L.after, 0.55);
    const along = (list, before, after) => (q) => {
      if (q < a) return mix(list[a], before, Math.min(1, (a - q) / 0.5));
      const i = Math.min(b, Math.floor(q));
      return mix(list[i], i < b ? list[i + 1] : after, q - i);
    };
    L.way = (q) => unit(sub(L.T(Math.min(b + 0.6, q + 0.3)), L.T(Math.max(a - 0.4, q - 0.3)))); // along the line
    L.T = along(tops, L.before, L.after); L.out = along(N, L.outBefore, N[b]);
    return L;
  });
  const lineOf = (s) => lines[stitches[s].part];

  // Which place on the line below lies under each place on the line. Later
  // stitches go in midway between two posts, so the whole fabric leans by half
  // a stitch and nothing has to squeeze past anything else.
  const children = stitches.map(() => 0), used = stitches.map(() => 0);
  for (const s of stitches) for (const p of s.into) children[p]++;
  // The stitch that a joining part's first loop is pulled up through. If it begins
  // with a chain, that hangs from the last stitch of the pieces it joins.
  const ties = parts.map((p) => (!p.onto.length ? null : stitches[p.first].into[0] ?? parts[p.onto.at(-1)].last));
  for (const t of ties) if (t !== null) children[t]++;
  const knots = parts.map(() => []);
  const hook = (part, q, p) => {
    const from = lineOf(p).a === p ? p - 0.5 : p - 1;
    knots[part].push({ q, u: from + (0.5 + 0.52 * ((used[p]++ + 0.5) / children[p] - 0.5)) * (p - from), on: stitches[p].part });
  };
  const bases = stitches.map((s) => {
    if (s.id === parts[s.part].first && ties[s.part] !== null) hook(s.part, s.id - 0.5, ties[s.part]);
    if (isChain(s.id)) return [];
    if (!s.into.length) return [s.id];
    return s.into.map((p, k) => {
      const m = s.into.length, q = m === 1 ? s.id : s.id + (m === 2 ? 0.2 : 0.28) * ((2 * k) / (m - 1) - 1);
      hook(s.part, q, p);
      return q;
    });
  });
  // One or two places below, with how much each counts. There are two where the
  // work crosses from one joined part to the next.
  const below = (part, q) => {
    const list = knots[part];
    if (q >= list.at(-1).q) return [{ u: list.at(-1).u + q - list.at(-1).q, on: list.at(-1).on, w: 1 }];
    if (list.length < 2) return [{ u: list[0].u + (q - list[0].q) * 0.5, on: list[0].on, w: 1 }];
    let k = 0;
    while (k < list.length - 2 && list[k + 1].q < q) k++;
    const a = list[k], b = list[k + 1], f = (q - a.q) / (b.q - a.q);
    // The first side of a starting chain is worked backwards along it.
    const chained = (x) => x.on === part && x.u < lines[part].base;
    if (a.on === b.on && Math.abs(b.u - a.u) < 6 && (b.u > a.u || (chained(a) && chained(b)))) return [{ u: a.u + f * (b.u - a.u), on: a.on, w: 1 }];
    const t = Math.max(0, Math.min(1, (f - 0.3) / 0.4)), g = t * t * (3 - 2 * t);
    return [{ u: a.u + (q - a.q) * 0.5, on: a.on, w: 1 - g }, { u: b.u - (b.q - q) * 0.5, on: b.on, w: g }];
  };
  const blend = (list, what) => list.reduce((v, { u, on, w }) => add(v, lines[on][what](u), w), [0, 0, 0]);

  // The same place, but on the axes of the round below even when it's above its V.
  const beneath = (s, q, y, o) => {
    if (!stitches[s].into.length) return inFabric(s, q, y, o);
    const under = below(stitches[s].part, q), { u, on } = under.length > 1 && under[1].w > 0.5 ? under[1] : under[0], M = lines[on];
    // Each side of a starting chain goes in from its own side.
    if (stitches[s].way && u < M.base) { const n = M.out(u); return add(add(M.T(u), unit(cross(M.way(u).map((c) => c * stitches[s].way), n)), y), n, o); }
    const low = Math.max(M.a, Math.min(M.b, Math.floor(u)));
    return at(low, u, H[low] + y, o);
  };

  // Beside a tall stitch the line can step steeply up or down, and the fabric
  // turns on the way up. The stitch itself stands straight, on axes of its own:
  // along the line, up and out from its foot.
  const posts = new Map();
  const upright = (s, q, y, o) => {
    if (!posts.has(s)) {
      const L = lineOf(s), foot = stitches[s].into.length ? blend(below(stitches[s].part, s), 'T') : add(L.ring.C, L.ring.dir(s), L.ring.RING), up = unit(sub(tops[s], foot));
      const n = L.out(s), out = unit(add(n, up, -dot(n, up))), side = cross(out, up), w = L.way(s);
      posts.set(s, { foot, out, along: dot(side, w) < 0 ? side.map((v) => -v) : side });
    }
    const { foot, out, along } = posts.get(s);
    return add(add(mix(foot, tops[s], y / H[s]), along, q - s), out, o);
  };
  // A place in the fabric: q along the line, y up from the line below, o outwards,
  // all in stitch-widths, so this line is at y = H. Below 0 it carries on into
  // the round below.
  const inFabric = (s, q, y, o) => {
    const L = lineOf(s), v = y / H[s];
    if (isChain(s)) { // nothing below it: up is across the line
      const n = L.out(q);
      return add(add(L.T(q), unit(cross(L.way(q), n)), y - 1), n, o);
    }
    if (!stitches[s].into.length) {
      const { C, ringN, RING, dir } = L.ring, low = add(C, dir(q), RING + Math.min(0, y) * 0.54);
      return add(y < 0 ? low : mix(low, L.T(q), v), y < 0 ? ringN : unit(mix(ringN, L.out(q), v)), v < 0.5 ? o * (0.7 + 0.6 * Math.max(0, v)) : o);
    }
    if (y < 0) return beneath(s, q, y, o);
    const under = below(stitches[s].part, q);
    return add(mix(blend(under, 'T'), L.T(q), v), unit(mix(unit(blend(under, 'out')), L.out(q), Math.min(1, v))), o);
  };
  const at = (s, q, y, o) => {
    const p = inFabric(s, q, y, o);
    if ((H[s] <= 1 && !wide.get(s)?.[2]) || y <= 0.1) return p;
    const f = Math.min(1, (y - 0.1) / 0.4) * Math.max(0, Math.min(1, (0.5 - Math.abs(q - s)) * 5));
    return f ? mix(p, upright(s, q, y, o), f) : p;
  };

  // Where the fabric turns a sharp corner, a stitch can miss one strand of the
  // V it goes under. Give those a wider swing round the outside and try again,
  // and if that isn't enough, go in a little to one side and less deep.
  const wide = new Map();
  let path = lay();
  for (let tries = 0, missed = loose(path.points, { stitches }, path.marks); missed.length && tries < RETRIES.length; tries++) {
    for (const id of missed) wide.set(id, RETRIES[tries]);
    const next = lay(), left = loose(next.points, { stitches }, next.marks);
    if (left.length < missed.length) { path = next; missed = left; }
  }
  return path;

  function lay() {
  const strands = parts.map((p) => strand(p, lines[p.id]));
  const total = strands.reduce((t, s) => t + s.owner.length, 0);
  const path = { points: new Float64Array(total * 3), owner: new Int32Array(total), marks: [], cuts: [], at: new Float64Array(total * 3), out: new Float64Array(total * 3) };
  let from = 0;
  strands.forEach((s, k) => {
    path.points.set(s.points, from * 3); path.owner.set(s.owner, from);
    const move = ([a, b]) => [a + from, b + from];
    for (const m of s.marks) path.marks.push({ posts: m.posts.map(move), loop: move(m.loop), holds: m.holds.map((h) => h.map(move)), ...(m.up && { up: move(m.up) }), ...(m.start && { start: move(m.start) }) });
    from += s.owner.length;
    path.cuts.push(from - 1); // the last point of each strand
    // The fabric's surface at each point's own stitch, for the stuffing to press on.
    for (let i = from - s.owner.length; i < from; i++) { const o = path.owner[i]; path.at.set(o < 0 ? lines[k].before : tops[o], i * 3); path.out.set(o < 0 ? lines[k].outBefore : N[o], i * 3); }
  });
  return path;
  }

  function strand(p, L) {
    const { a, b, start } = L, ctrl = [], tag = [], marks = [];
    let who = -1;
    const go = (...ps) => { for (const q of ps) { ctrl.push(q); tag.push(who); } return ctrl.length - 1; };
    // The V: out along the front to the next stitch, round its loop, and back behind.
    const vee = (s, q) => {
      const e = s + 1, on = Math.min(e, b), m = (q + e) / 2, over = e > b ? s : on, own = Math.max(s, a);
      const h = H[own], g = H[over];
      go(at(own, m, h + 0.07, 0.2), at(over, e, g, 0.19), at(over, e + 0.19, g, 0.02), at(over, e, g, -0.17), at(own, m, h + 0.07, -0.2));
    };
    // The first working loop, drawn up through the ring, or through a stitch.
    if (L.ring) {
      const { C, ringN, RING, dir, first } = L.ring, lap = start - 0.27, turns = Math.max(3, first);
      go(add(add(C, dir(lap - 0.6), RING + 0.48), ringN, -1.3), add(add(C, dir(lap - 0.3), RING + 0.28), ringN, -0.6));
      for (let k = 0; k <= 14; k++) go(add(add(C, dir(lap + (k / 14) * turns), RING), ringN, -0.07 + 0.14 * (k / 14)));
      go(at(a, start - 0.12, 0.3, -0.1), at(a, start - 0.09, 0.1, -0.42));
    } else if (p.onto.length) go(at(a, start - 0.3, 0.7, -1.5), at(a, start - 0.15, 0.3, -0.9));
    let s0, s1;
    const T0 = H[a] - 1;
    if (!L.ring && !p.onto.length) {
      // A slip knot: the end goes round in a circle, and the first loop comes up through it.
      const turn = (k) => { const w = Math.PI * (1 + (k / 8) * 2); return at(a, start + 0.2 * Math.cos(w), 0.62 - k * 0.006, 0.2 * Math.sin(w)); };
      go(at(a, start - 1.3, 0.75, -0.2), at(a, start - 0.7, 0.68, -0.05));
      for (let k = 0; k <= 9; k++) go(turn(k));
      go(at(a, start + 0.12, 0.36, 0.3), at(a, start - 0.02, 0.3, 0.12));
      s0 = go(at(a, start - 0.05, 0.42, 0));
      go(at(a, start - 0.05, 0.7, 0), at(a, start - 0.03, 0.95, 0.03));
      vee(a - 1, start);
      go(at(a, start + 0.05, 0.95, 0), at(a, start + 0.05, 0.7, 0));
      s1 = go(at(a, start + 0.05, 0.42, -0.02));
      go(at(a, start + 0.12, 0.34, -0.25));
    } else if (isChain(a) && p.onto.length) {
      // Its first loop comes up through the last stitch of the piece it hangs from.
      const t = ties[p.id], h = (d, y, o) => at(t, t - 0.5 + d, H[t] + y, o), c = at(a, start, 1, 0);
      s0 = go(h(-0.09, -0.25, -0.42));
      go(h(-0.09, -0.28, 0), h(-0.09, -0.1, 0.42), add(mix(h(-0.03, 0.1, 0.32), c, 0.5), N[a], 0.1));
      vee(a - 1, start);
      go(add(mix(h(0.08, 0.1, 0.2), c, 0.5), N[a], -0.02), h(0.09, -0.08, 0.36), h(0.09, -0.27, 0));
      s1 = go(h(0.09, -0.24, -0.42));
    } else {
      s0 = go(at(a, start - 0.09, -0.25, -0.42));
      go(at(a, start - 0.09, -0.28, 0), at(a, start - 0.09, -0.1, 0.42), at(a, start - 0.03, T0 + 0.75, 0.32));
      vee(a - 1, start);
      go(at(a, start + 0.08, T0 + 0.8, 0.12), at(a, start + 0.09, -0.08, 0.36), at(a, start + 0.09, -0.27, 0));
      s1 = go(at(a, start + 0.09, -0.24, -0.42));
    }

    for (let i = a; i <= b; i++) {
      who = i;
      const m = { posts: [], loop: null, holds: [] }, legs = bases[i].length, { st, loop } = stitches[i];
      marks.push(m);
      const [wider = 0, side = 0] = wide.get(i) ?? [], low = side ? -0.17 : -0.27, swing = wider * SWING;
      const top = H[i] - 1; // everything near the top of an SC sits this much higher
      // In from behind and out at the front: under both strands of the V, or one.
      const into = (c) => (loop === 'back' ? [[-0.22, -0.42], [-0.19, -0.18], [0.03, 0], [0.22, 0.02]].map(([y, o]) => beneath(i, c, y, o))
        : loop === 'front' ? [[0.24, -0.42], [0.24, -0.17], [0, 0.01], [-0.2, 0.14], [-0.14, 0.38 + swing]].map(([y, o]) => beneath(i, c, y, o))
        : [at(i, c, low + 0.03, -0.42), at(i, c, low, 0), at(i, c, -0.08, 0.42 + swing)]);
      if (st === 'ch') {
        // Up through the loop before, and that is all.
        const from = go(at(i, i - 0.4, 0.9, -0.3), at(i, i - 0.06, 0.78, -0.24), at(i, i - 0.06, 0.8, 0.02), at(i, i - 0.05, 1, 0.04), at(i, i, 1.13, 0.12));
        vee(i, i);
        m.loop = [from, go(at(i, i + 0.07, 1.13, -0.05), at(i, i + 0.06, 1, -0.01), at(i, i + 0.06, 0.8, 0), at(i, i + 0.08, 0.78, -0.22), at(i, i + 0.4, 0.9, -0.3))];
        continue;
      }
      if (st === 'sl') {
        // Through the V and straight on through the loop before.
        const c = bases[i][0] + side, from = ctrl.length; go(...into(c - 0.09));
        m.up = [from, go(at(i, i - 0.07, H[i] - 0.16, 0.05), at(i, i - 0.05, H[i], 0.04), at(i, i, H[i] + 0.13, 0.12))];
        vee(i, i);
        go(at(i, i + 0.07, H[i] + 0.13, -0.05), at(i, i + 0.06, H[i], -0.01), at(i, i + 0.07, H[i] - 0.16, 0.03));
        m.loop = [from, go(...into(c + 0.09).reverse())];
        continue;
      }
      const stages = STAGES[st] ?? 1, wraps = WRAPS[st] ?? 0, level = (j) => 0.95 + (stages > 1 ? (j * top) / (stages - 1) : top);
      const BACK = wraps ? -0.58 : -0.42, tops = [];
      bases[i].forEach((base, k) => {
        const c = base + side, w = legs > 1 ? 0.07 : 0.09, h = 0.16, f = legs > 1 ? k / (legs - 1) : 0;
        const deep = wraps ? -0.08 - 0.18 * k : legs === 1 ? -0.08 : legs === 2 ? (k ? -0.13 : -0.04) : -0.16 + 0.14 * (1 - f), belly = (loop ? 0.12 : legs > 1 ? 0.34 - 0.17 * f : 0.28) + swing;
        // Yarn over: wrapped round the hook before it goes in, last wrap lowest.
        const over = [];
        for (let j = wraps - 1; j >= 0; j--) {
          const y = level(j), o = deep - 0.12 - 0.03 * wider, r = 0.2 + 0.04 * wider;
          const from = ctrl.length; go(at(i, i - r - 0.04, y - 0.42, -0.38), at(i, i - r, y - 0.1, o));
          go(at(i, i, y + 0.03, o));
          over[j] = [from, go(at(i, i + r, y - 0.1, o), at(i, i + r + 0.04, y - 0.42, -0.38))];
        }
        if (wraps) go(at(i, i + 0.05, 0.3, -0.38));
        // The loop pulled up through the parent, and each loop pulled up through that.
        const first = level(0), mid = (first - 0.05) / 2, start = into(c - w), from = go(start[0]);
        go(...start.slice(1), at(i, (c + i) / 2 - w - 0.03, mid, belly), at(i, i - h, first - 0.09, deep), at(i, i, first, deep), at(i, i + h, first - 0.09, deep), at(i, (c + i) / 2 + w + 0.03, mid, belly));
        const end = into(c + w).reverse(), to = go(...end);
        m.posts.push([from, to]);
        let hoop = [from, to];
        for (let j = 1; j < stages; j++) {
          const y = level(j - 1), z = level(j);
          go(at(i, i - 0.03, y - 0.5, BACK));
          const a = ctrl.length; go(at(i, i - 0.06, y - 0.2, BACK + 0.06), at(i, i - 0.06, y - 0.13, 0.06), at(i, i - 0.1, (y + z) / 2, 0.16), at(i, i - h, z - 0.09, deep));
          go(at(i, i, z, deep));
          const b = go(at(i, i + h, z - 0.09, deep), at(i, i + 0.1, (y + z) / 2, 0.14), at(i, i + 0.06, y - 0.13, 0.04), at(i, i + 0.08, y - 0.2, BACK + 0.06));
          m.holds.push([hoop, [a, b]]); if (over[j - 1]) m.holds.push([over[j - 1], [a, b]]);
          hoop = [a, b];
        }
        tops.push(hoop); if (over[stages - 1]) tops.push(over[stages - 1]);
      });
      go(at(i, i - 0.03, top + 0.4, BACK));
      const from = go(at(i, i - 0.06, top + 0.76, wraps ? BACK + 0.06 : -0.3), at(i, i - 0.06, top + 0.82, wraps ? 0.08 : 0.02), at(i, i - 0.05, top + 1, 0.04), at(i, i, top + 1.13, 0.12));
      vee(i, i);
      m.loop = [from, go(at(i, i + 0.07, top + 1.13, -0.05), at(i, i + 0.06, top + 1, -0.01), at(i, i + 0.06, top + 0.82, wraps ? 0.06 : 0), at(i, i + 0.08, top + 0.76, wraps ? BACK + 0.06 : -0.3))];
      for (const t of tops) m.holds.push([t, m.loop]);
    }
    marks[0].start = [s0, s1];
    const Z = H[b] - 1;
    // Fasten off: the end comes up through the last working loop. If other yarn
    // goes on top, it is tucked away inside.
    go(at(b, b + 0.95, Z + 0.7, -0.25), at(b, b + 1, Z + 0.95, 0));
    if (L.neat) go(at(b, b + 1, Z + 1.24, -0.02), at(b, b + 1, Z + 1.22, -0.42), at(b, b + 0.8, Z + 0.8, -0.9), at(b, b + 0.6, Z + 0.4, -1.3));
    else go(at(b, b + 1.05, Z + 1.4, 0.05), at(b, b + 1.1, Z + 1.9, 0.1));
    return resample(ctrl, tag, marks);
  }
}

// Centripetal Catmull-Rom through the control points, then even spacing.
export function resample(c, tag, marks) {
  const fine = [], own = [], start = [];
  for (let i = 0; i + 1 < c.length; i++) {
    const p1 = c[i], p2 = c[i + 1], p0 = c[i - 1] ?? add(p1, sub(p1, p2)), p3 = c[i + 2] ?? add(p2, sub(p2, p1));
    const d1 = Math.sqrt(len(sub(p1, p0))) || 1e-4, d2 = Math.sqrt(len(sub(p2, p1))) || 1e-4, d3 = Math.sqrt(len(sub(p3, p2))) || 1e-4;
    const m1 = [0, 1, 2].map((k) => d2 * ((p1[k] - p0[k]) / d1 - (p2[k] - p0[k]) / (d1 + d2) + (p2[k] - p1[k]) / d2));
    const m2 = [0, 1, 2].map((k) => d2 * ((p2[k] - p1[k]) / d2 - (p3[k] - p1[k]) / (d2 + d3) + (p3[k] - p2[k]) / d3));
    start.push(fine.length);
    for (let j = 0; j < 12; j++) {
      const t = j / 12, t2 = t * t, t3 = t2 * t;
      fine.push([0, 1, 2].map((k) => (2 * t3 - 3 * t2 + 1) * p1[k] + (t3 - 2 * t2 + t) * m1[k] + (3 * t2 - 2 * t3) * p2[k] + (t3 - t2) * m2[k]));
      own.push(tag[i]);
    }
  }
  start.push(fine.length); fine.push(c.at(-1)); own.push(tag.at(-1));
  const at = [0]; for (let i = 1; i < fine.length; i++) at.push(at[i - 1] + len(sub(fine[i], fine[i - 1])));
  const count = Math.max(2, Math.round(at.at(-1) / SPACING) + 1), step = at.at(-1) / (count - 1);
  const points = new Float64Array(count * 3), owner = new Int32Array(count);
  for (let i = 0, j = 0; i < count; i++) {
    while (j < fine.length - 2 && at[j + 1] < i * step) j++;
    points.set(mix(fine[j], fine[j + 1], Math.min(1, (i * step - at[j]) / (at[j + 1] - at[j] || 1))), i * 3);
    owner[i] = own[j];
  }
  const map = ([a, b]) => [Math.round(at[start[a]] / step), Math.round(at[start[b]] / step)];
  return { points, owner, marks: marks.map((m) => ({ posts: m.posts.map(map), loop: map(m.loop), holds: (m.holds ?? []).map((h) => h.map(map)), ...(m.up && { up: map(m.up) }), ...(m.start && { start: map(m.start) }) })) };
}

// How many times one stretch of yarn passes through the hoop made by another,
// counting one direction as +1 and the other as -1. The hoop is closed with a
// straight line and filled in like a drum skin.
export function passes(pos, [h0, h1], [y0, y1]) {
  const P = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], hoop = [];
  for (let i = h0; i <= h1; i++) hoop.push(P(i));
  const mid = hoop.reduce((a, b) => add(a, b), [0, 0, 0]).map((v) => v / hoop.length);
  let count = 0;
  for (let i = y0; i < y1; i++) {
    const a = P(i), d = sub(P(i + 1), a);
    for (let k = 0; k < hoop.length; k++) {
      const e1 = sub(hoop[k], mid), e2 = sub(hoop[(k + 1) % hoop.length], mid), h = cross(d, e2), det = dot(e1, h);
      if (Math.abs(det) < 1e-12) continue;
      const s = sub(a, mid), u = dot(s, h) / det, q = cross(s, e1), v = dot(d, q) / det, t = dot(e2, q) / det;
      if (u >= 0 && v >= 0 && u + v <= 1 && t >= 0 && t < 1) count += Math.sign(det);
    }
  }
  return count;
}

// Checks every stitch is really looped in. Its own working loop must run
// through the top of its post, and its yarn must go right round both strands
// of the V it was worked under. Returns the ids of stitches where it doesn't.
export function loose(pos, { stitches }, marks) {
  const through = (hoop, [a, b]) => {
    const m = (a + b) >> 1, go = passes(pos, hoop, [a, m]), back = passes(pos, hoop, [m, b]);
    return Math.abs(go) === 1 && back === -go;
  };
  // A hoop is only a rough outline, so a strand can graze its closing line.
  // Try a few outlines; yarn that isn't looped in passes through none of them.
  const span = (length) => Math.round(length / SPACING);
  const any = (hoops, ...yarn) => hoops.some((h) => yarn.some((y) => through(h, y)));
  // The loop on the hook before a stitch was begun, which is the V on top of it.
  const over = (id) => marks[id].start ?? marks[id - 1].loop;
  const wider = ([a, b], f = 1) => [Math.max(0, a - span(1.1 * f)), b + span(0.9 * f)];
  return stitches.filter(({ id, into, st, loop: only }) => {
    const { loop, posts, start, holds, up } = marks[id], before = start ? null : id ? marks[id - 1].loop[1] : null;
    // Chains and slip stitches: straight through the loop before.
    if ((st === 'ch' || st === 'sl') && !any([0, 0.06, 0.12, 0.2].map((f) => { const [a, b] = over(id), t = Math.round((b - a) * f); return [a + t, b - t]; }), wider(loop), wider(loop, 0.6), loop)) return true;
    if (st === 'ch') return false;
    if (holds.some(([[a, b], yarn]) => !any([0.22, 0.1, 0.34, 0].map((f) => { const t = Math.round((b - a) * f); return [a + t, b - t]; }), wider(yarn), wider(yarn, 0.75), wider(yarn, 0.5), yarn))) return true;
    // Down the back and up the front, or the other way for the last post. It
    // has to go round both strands of the V, or only the one it was worked into.
    const caught = (hoop, [a, b]) => {
      const m = (a + b) >> 1, front = passes(pos, hoop, [a, m]), back = passes(pos, hoop, [m, b]);
      return only === 'front' ? Math.abs(front) === 1 && !back : only === 'back' ? Math.abs(back) === 1 && !front : Math.abs(front) === 1 && back === -front;
    };
    const legs = st === 'sl' ? [loop] : posts;
    return legs.some(([a, b], k) => {
      const m = up ? up[1] : (a + b) >> 1, last = k === legs.length - 1, next = st === 'sl' ? b : last && holds.length > legs.length ? b + span(0.7) : loop[0];
      // A leg between two others goes round together with the one before it.
      if (k && !last) { const [c, d] = legs[k - 1]; return !caught([(c + d) >> 1, m], over(into[k])); }
      const ends = [-0.45, 0, 0.45, -0.9, -0.7, -0.2, 0.2, 0.7].map(span), start_ = st === 'sl' || holds.length > legs.length ? a : before ?? a, round = [];
      // Closed from the top of the stitch, or from lower down where it leans a lot.
      for (const f of only ? [1, 0.75, 0.6, 0.45, 0.35] : [1, 0.75, 0.6]) for (const e of ends) {
        if (last) round.push([Math.round(b + (m - b) * f), next + e]);
        if (k === 0) round.push([Math.max(0, start_ + e), Math.round(a + (m - a) * f)]);
      }
      return into[k] > 0 && !round.some((h) => caught(h, over(into[k])));
    });
  }).map((s) => s.id);
}
