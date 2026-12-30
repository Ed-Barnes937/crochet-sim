// Shape solver: turns the stitch map from pattern.js into a rough 3D form.
//
// Each stitch is a point. Springs hold it one stitch-width from its neighbours
// along the yarn and one stitch-height from the stitches it is worked into.
// Stuffing pushes outwards on the fabric between them. The unit of length is
// one stitch-width. There is no yarn at this stage.
//
// Every fabric first settles by itself. Then the ones that are sewn together
// fly into place and are pulled tight along their seams. Stitches that aren't
// near neighbours can't come closer than the fabric is thick, so pieces rest
// against each other, and against themselves, and never sink in.

import { fabricsOf } from './pattern.js';

export const HEIGHT = 0.95; // six increases a round then lie almost flat, as they do in real work
// How tall each stitch is next to an SC. A chain has no height of its own.
export const TALL = { ch: 1, sl: 0.4, sc: 1, hdc: 1.45, dc: 1.95, tr: 2.7 };
export const tall = (s) => TALL[s.st] ?? 1;
const THICK = 1.1, SELF = 0.9; // how close two pieces, or two parts of one piece, can get
export const STUFFING = 0.7; // how firmly pieces are stuffed, from 0 to 1: full, but not enough to pull joins out of shape
const SEAM = 0.5, GLIDE = 45, HOLD = 0.4;

// Small repeatable noise, so extra stitches have a way to buckle into ruffles.
const noise = (i) => { const x = Math.sin(i * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x) - 0.5; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.sqrt(dot(a, a)) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mean = (list) => list.reduce((a, b) => add(a, b), [0, 0, 0]).map((v) => v / list.length);

// Takes out any turning of a group of points about a centre since the last step.
function unspin(pos, old, nodes, [cx, cy, cz]) {
  let xx = 0, yy = 0, zz = 0, xy = 0, xz = 0, yz = 0, lx = 0, ly = 0, lz = 0;
  for (const n of nodes) {
    const i = n * 3, x = old[i] - cx, y = old[i + 1] - cy, z = old[i + 2] - cz, u = pos[i] - old[i], v = pos[i + 1] - old[i + 1], w = pos[i + 2] - old[i + 2];
    xx += y * y + z * z; yy += x * x + z * z; zz += x * x + y * y; xy -= x * y; xz -= x * z; yz -= y * z;
    lx += y * w - z * v; ly += z * u - x * w; lz += x * v - y * u;
  }
  const a = yy * zz - yz * yz, b = xz * yz - xy * zz, c = xy * yz - xz * yy, det = xx * a + xy * b + xz * c;
  if (!(det > 1e-9)) return;
  const wx = (a * lx + b * ly + c * lz) / det;
  const wy = (b * lx + (xx * zz - xz * xz) * ly + (xy * xz - xx * yz) * lz) / det;
  const wz = (c * lx + (xy * xz - xx * yz) * ly + (xx * yy - xy * xy) * lz) / det;
  for (const n of nodes) {
    const i = n * 3, x = old[i] - cx, y = old[i + 1] - cy, z = old[i + 2] - cz;
    pos[i] -= wy * z - wz * y; pos[i + 1] -= wz * x - wx * z; pos[i + 2] -= wx * y - wy * x;
  }
}

// The turn that takes one set of axes to another, as an axis and an angle.
function turnBetween(from, to) {
  const m = [0, 1, 2].map((r) => [0, 1, 2].map((c) => from.reduce((t, f, k) => t + to[k][r] * f[c], 0)));
  const w = Math.sqrt(Math.max(0, 1 + m[0][0] + m[1][1] + m[2][2])) / 2;
  const q = [0, 1, 2].map((k) => Math.sqrt(Math.max(0, 1 + 2 * m[k][k] - m[0][0] - m[1][1] - m[2][2])) / 2);
  if (w > 1e-4) [[2, 1], [0, 2], [1, 0]].forEach(([r, c], k) => { if (m[r][c] < m[c][r]) q[k] = -q[k]; });
  else { const k = q.indexOf(Math.max(...q)); for (let j = 0; j < 3; j++) if (j !== k && m[k][j] + m[j][k] < 0) q[j] = -q[j]; }
  return { axis: unit(q), angle: 2 * Math.atan2(Math.sqrt(dot(q, q)), w) };
}
const rotate = (v, { axis, angle }) => { const c = Math.cos(angle), s = Math.sin(angle), x = cross(axis, v), d = dot(axis, v) * (1 - c); return [0, 1, 2].map((k) => v[k] * c + x[k] * s + axis[k] * d); };

// The nearest place to p on a set of triangles: { d, w: [[node, weight], ...] }
function nearest(p, tris, P) {
  let best = { d: Infinity };
  for (let k = 0; k < tris.length; k += 3) {
    const id = [tris[k], tris[k + 1], tris[k + 2]], [a, b, c] = id.map(P);
    const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap), bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp), cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
    const va = d3 * d6 - d5 * d4, vb = d5 * d2 - d1 * d6, vc = d1 * d4 - d3 * d2;
    let w;
    if (d1 <= 0 && d2 <= 0) w = [1, 0, 0]; else if (d3 >= 0 && d4 <= d3) w = [0, 1, 0]; else if (d6 >= 0 && d5 <= d6) w = [0, 0, 1];
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3 || 1); w = [1 - v, v, 0]; }
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) { const v = d2 / (d2 - d6 || 1); w = [1 - v, 0, v]; }
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const v = (d4 - d3) / (d4 - d3 + d5 - d6 || 1); w = [0, 1 - v, v]; }
    else { const t = va + vb + vc || 1; w = [va / t, vb / t, vc / t]; }
    const q = [0, 1, 2].map((i) => a[i] * w[0] + b[i] * w[1] + c[i] * w[2]), e = sub(p, q), d = Math.sqrt(dot(e, e));
    if (d < best.d) best = { d, q, n: cross(ab, ac), w: id.map((i, j) => [i, w[j]]).filter((x) => x[1] > 1e-6) };
  }
  return best;
}

export function createShape({ parts, rounds, stitches, sews = [] }) {
  const n = stitches.length;
  // The points after the stitches are the magic rings.
  const ringOf = new Map();
  for (const p of parts) if (!p.onto.length && !p.chain && p.last >= p.first) ringOf.set(p.id, n + ringOf.size);
  const count = n + ringOf.size, ring = n;
  const pos = new Float64Array(count * 3), vel = new Float64Array(count * 3);
  const old = new Float64Array(count * 3), push = new Float64Array(count * 3);
  const P = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
  const isChain = (s) => s.kind === 'ch', high = (s) => HEIGHT * tall(s);
  const parents = (s) => (s.into.length ? s.into : isChain(s) ? [] : [ringOf.get(s.part)]);
  const lastRound = (p) => { const r = p.rounds.at(-1), out = []; for (let k = p.first; k <= p.last; k++) if (stitches[k].round === r) out.push(k); return out; };

  // Start from a stack of circles, each as wide as its stitch count. Rounds run
  // anticlockwise seen from the outside, the way a right-hander works them.
  // Parts that a later one is crocheted onto stand in a circle under it, each
  // turned so that its first stitch is in the middle. Returns the height reached.
  function stand(p, cx, cz, turn) {
    let y = 0, last = 0;
    const turns = [];
    if (p.onto.length) {
      const kids = p.onto.map((id) => parts[id]), wide = kids.map((k) => rounds[k.rounds.at(-1)].makes), all = wide.reduce((a, b) => a + b) + p.chain * kids.length;
      const big = Math.max(...kids.flatMap((k) => k.rounds.map((r) => rounds[r].makes))) / (2 * Math.PI) + 0.55;
      let done = 0;
      kids.forEach((k, i) => {
        const a = turn + ((done + wide[i] / 2) / all) * 2 * Math.PI, d = kids.length < 2 ? 0 : kids.length === 2 ? big + p.chain / 2 : big / Math.sin(Math.PI / kids.length);
        done += wide[i] + p.chain;
        y = Math.max(y, stand(k, cx + d * Math.cos(a), cz + d * Math.sin(a), kids.length < 2 ? turn : a + Math.PI));
      });
      last = rounds[p.rounds[0]].makes / (2 * Math.PI);
      // A chain between two of them hangs across the gap.
      for (let k = 0; k < p.chain; k++) {
        const a = turn + (wide[0] / 2 / all) * 2 * Math.PI, d = ((k + 1) / (p.chain + 1) - 0.5) * (p.chain + 1);
        pos.set([cx + d * Math.cos(a), y + noise(k) * 0.04, cz + d * Math.sin(a)], (p.first + k) * 3);
      }
    } else if (!p.chain) pos.set([cx, 0, cz], ringOf.get(p.id) * 3);
    // Worked round a chain, the rounds are ovals: two straight sides and two ends.
    const long = p.chain && !p.onto.length ? new Set(stitches.slice(p.first, p.last + 1).filter((s) => s.way).flatMap((s) => s.into)).size - 1 : 0;
    const oval = (r, f) => {
      const all = 2 * long + 2 * Math.PI * r, t = f * all, bend = Math.PI * r;
      let x, z;
      if (t < long) { x = long / 2 - t; z = r; } else if (t < long + bend) { const a = Math.PI / 2 + (t - long) / r; x = -long / 2 + r * Math.cos(a); z = r * Math.sin(a); }
      else if (t < 2 * long + bend) { x = -long / 2 + t - long - bend; z = -r; } else { const a = -Math.PI / 2 + (t - 2 * long - bend) / r; x = long / 2 + r * Math.cos(a); z = r * Math.sin(a); }
      return [x, z];
    };
    if (long) for (let k = 0; k < p.chain; k++) pos.set([cx + k - long / 2, noise(k) * 0.04, cz], (p.first + k) * 3);
    const base = { y, radius: last };
    for (const r of p.rounds) {
      const { makes } = rounds[r];
      let radius = Math.max(0.2, (makes - 2 * long) / (2 * Math.PI)), up = 0, held = 0;
      for (let k = p.first; k <= p.last; k++) if (stitches[k].round === r && !isChain(stitches[k])) { up += high(stitches[k]); held++; }
      up = held ? up / held : HEIGHT;
      if (turns.length || long) radius = Math.max(last - up * 0.98, Math.min(last + up * 0.98, radius));
      y += Math.sqrt(Math.max(0.03, up ** 2 - (radius - last) ** 2));
      turns.push({ y, radius, makes });
      last = radius;
    }
    for (let k = p.first + p.chain; k <= p.last; k++) {
      const s = stitches[k], at = s.round - p.rounds[0], t = turns[at], before = turns[at - 1] ?? base, f = (s.index + 1) / t.makes;
      const a = turn + f * 2 * Math.PI, r = before.radius + (t.radius - before.radius) * (0.5 + f / 2), j = s.id - p.first;
      if (long) { const [x, z] = oval(r, (s.index + 0.5) / t.makes); pos.set([cx + x + noise(j) * 0.04, before.y + (t.y - before.y) * (0.5 + f / 2) + noise(j + 0.5) * 0.04, cz + z], s.id * 3); }
      else pos.set([cx + r * Math.cos(a) + noise(j) * 0.04, before.y + (t.y - before.y) * (0.5 + f / 2) + noise(j + 0.5) * 0.04, cz + r * Math.sin(a)], s.id * 3);
    }
    return y;
  }

  // [a, b, length, resistance to stretching, resistance to squashing]
  const springs = [], tris = [], cap = [], edges = parts.map(() => []), shut = parts.map(() => false);
  const across = new Map(); // the stitches on the first side of each starting chain
  for (const s of stitches) {
    const ps = parents(s), home = ringOf.get(s.part), { first, last, chain } = parts[s.part], start = s.id < first + chain;
    // The two legs of an inc, and the two of a dec, lean, so they are a little longer.
    // The magic ring opens up when a lot of stitches go into it.
    for (const p of ps) springs.push([s.id, p, p === home ? Math.max(high(s), rounds[parts[s.part].rounds[0]].makes / (2 * Math.PI)) : s.kind === 'sc' || s.kind === 'sl' ? high(s) : high(s) * 1.08, 1, 0.5]);
    for (let k = 1; k < ps.length; k++) if (ps[k] !== ps[k - 1]) tris.push(s.id, ps[k], ps[k - 1]);
    if (s.id < last) {
      // The chain a piece starts from ends beside its first stitch, not in line with it.
      // Next to a much taller one, or at the step up to a round of tall ones, the yarn has further to go.
      const to = stitches[s.id + 1], step = isChain(s) || isChain(to) ? 0 : Math.max(0, (to.round === s.round ? Math.abs(tall(to) - tall(s)) : tall(to)) - 1);
      springs.push([s.id, s.id + 1, s.id === first + chain - 1 && parts[s.part].onto.length ? 1.35 : Math.hypot(1, step), 1, 0.5]);
      const next = parents(stitches[s.id + 1])[0], mine = ps.at(-1);
      // Chains have nothing under them. The holes they leave are filled in below.
      if (next !== undefined && mine !== undefined) {
        tris.push(s.id, s.id + 1, next);
        if (next !== mine) tris.push(s.id, next, mine);
      }
    }
    // Weak springs across two stitches make the fabric resist sharp folds.
    if (s.id + 2 <= last && (start ? s.id + 2 < first + chain : true)) springs.push([s.id, s.id + 2, 2, 0, 0.06]);
    // Worked into one loop only, it hinges on that loop, so it has none of that.
    const up = !ps.length || ps[0] >= n || s.loop ? undefined : parents(stitches[ps[0]])[0];
    if (up !== undefined) springs.push([s.id, up, high(s) + high(stitches[ps[0]]), 0, 0.06]);
    if (s.way > 0 && !s.loop) for (const o of across.get(ps[0]) ?? []) springs.push([s.id, o, high(s) + high(stitches[o]), 0, 0.06]);
    if (s.way < 0) across.set(ps[0], [...(across.get(ps[0]) ?? []), s.id]);
    if (s.id === last) {
      const edge = (edges[s.part] = lastRound(parts[s.part]));
      if ((parts[s.part].rounds.length > 1 || parts[s.part].onto.length || chain) && ps.length && !isChain(stitches[edge[0]])) tris.push(last, edge[0], ps.at(-1));
    }
  }

  // The end of an oval's chain lies against the side of the round worked from it.
  for (const p of parts) if (p.chain && !p.onto.length && p.last > p.first + p.chain) {
    const end = p.first + p.chain - 1, one = stitches.filter((s) => s.part === p.id && s.round === p.rounds[0]);
    springs.push([end, one.at(-1).id, 0.8, 0.5, 0.2], [end, one[0].id, 0.8, 0.5, 0.2]);
  }

  // Where joined parts meet, their edges are drawn together.
  for (const { onto, chain, first } of parts) if (chain && onto.length) {
    const [a, b] = onto.map((id) => edges[id]), end = first + chain - 1;
    springs.push([b.at(-1), first, 1, 0.8, 0.3], [first, b[0], 1, 0.8, 0.3], [end, a[0], 1, 0.8, 0.3], [a.at(-1), end, 1, 0.8, 0.3]);
  } else if (onto.length > 1) onto.forEach((id, k) => {
    const mine = edges[id], next = edges[onto[(k + 1) % onto.length]];
    springs.push([mine.at(-1), next[0], 0.8, 0.6, 0.2]);
  });

  const fabrics = fabricsOf({ parts }).map((ids) => ({ parts: ids, nodes: [], skin: [], pressure: 0 })), fabOf = new Int32Array(count);
  fabrics.forEach((f, k) => {
    for (const id of f.parts) {
      for (let i = parts[id].first; i <= parts[id].last; i++) f.nodes.push(i);
      if (ringOf.has(id)) f.nodes.push(ringOf.get(id));
    }
    for (const i of f.nodes) fabOf[i] = k;
    // The last round is the edge of the opening. The stuffing always acts on a
    // closed skin, or it would push an open piece around. The wider the opening
    // is for the piece, the less stuffing it can hold, unless it's sewn to another.
    const free = f.parts.filter((id) => !parts[id].used);
    const loose = free.filter((id) => !parts[id].sealed).reduce((t, id) => t + edges[id].length, 0);
    f.hold = Math.max(0, 1 - loose / Math.max(1, ...f.parts.flatMap((id) => parts[id].rounds.map((r) => rounds[r].makes))));
    f.closed = true;
    for (const id of free) {
      const edge = edges[id];
      for (let i = 1; i + 1 < edge.length; i++) cap.push(edge[0], edge[i + 1], edge[i]);
      // A small last round is pulled shut with the yarn end, like a drawstring.
      if (parts[id].sealed) { // fastened off with its last stitch drawn down to the first
        if (edge.length > 3) springs.push([edge.at(-1), edge[0], 1, 0.4, 0]);
        continue;
      }
      shut[id] = parts[id].rounds.length + (parts[id].onto.length ? 2 : 0) > 2 && edge.length <= 8 && f.hold > 0;
      if (!shut[id]) { f.closed = false; continue; }
      const rim = new Set(edge), half = edge.length >> 1;
      for (const q of springs) if (rim.has(q[0]) && rim.has(q[1])) q[4] = 0;
      for (let i = 0; i < half; i++) springs.push([edge[i], edge[i + half], 0.7, 0.5, 0.2]);
    }
    stand(parts[free[0]], 0, 0, parts[free[0]].onto.length ? Math.PI / 2 : -Math.PI / 2); // rounds start at the back
  });

  const holes = new Set(); // triangles, by where they start in tris, over open holes
  // Skipped stitches, and the place where joined parts meet, leave small holes.
  // Fill them in, so that the stuffing still has a closed skin to press on.
  {
    const open = new Map(), firsts = new Set(parts.flatMap((p) => Array.from({ length: p.chain }, (_, k) => p.first + k))), all = [...tris, ...cap], edge = new Set();
    for (let k = 0; k < all.length; k += 3) for (let j = 0; j < 3; j++) {
      const a = all[k + j], b = all[k + ((j + 1) % 3)], back = open.get(b);
      edge.add(a * count + b).add(b * count + a);
      if (back?.includes(a)) { back.splice(back.indexOf(a), 1); if (!back.length) open.delete(b); } else open.set(a, [...(open.get(a) ?? []), b]);
    }
    const fill = (loop) => {
      // Two chains or more leave a hole you can see.
      const gap = loop.filter((i) => i < n && isChain(stitches[i]) && !firsts.has(i)).length > 1;
      // Start the fan where none of its lines doubles one that is there already.
      const start = loop.findIndex((a, i) => loop.every((b, j) => { const d = (j - i + loop.length) % loop.length; return d < 2 || d === loop.length - 1 || !edge.has(a * count + b); }));
      if (start > 0) loop.push(...loop.splice(0, start));
      for (let i = 1; i + 1 < loop.length; i++) { if (gap) holes.add(tris.length); tris.push(loop[0], loop[i + 1], loop[i]); }
    };
    while (open.size) {
      const loop = [open.keys().next().value];
      for (;;) {
        const a = loop.at(-1), to = open.get(a);
        if (!to) break;
        const b = to.pop(), met = loop.indexOf(b); if (!to.length) open.delete(a);
        if (!met) break;
        // Two holes can meet at a stitch. Fill the one that has been gone round.
        if (met > 0) fill(loop.splice(met + 1).concat(b)); else loop.push(b);
      }
      fill(loop);
    }
  }
  for (const list of [tris, cap]) for (let k = 0; k < list.length; k += 3) fabrics[fabOf[list[k]]].skin.push(list[k], list[k + 1], list[k + 2]);
  // Stuffing presses evenly on an opening that will be sewn. Pressing on the
  // triangles that close it would push hardest where they meet, and tip a limb.
  const walls = new Map(); // the seam each opening is sewn on by, once it is
  const lids = new Map(parts.filter((p) => p.sealed && edges[p.id].length > 2).map((p) => [p.id, edges[p.id]]));
  {
    const fans = new Set([...lids.values()].map((e) => e[0]));
    const isLid = (a, b, c) => fans.has(a) && lids.get(stitches[a].part)?.includes(b) && lids.get(stitches[a].part)?.includes(c);
    for (const f of fabrics) f.pressed = f.skin.filter((_, k) => { const t = k - (k % 3); return !isLid(f.skin[t], f.skin[t + 1], f.skin[t + 2]); });
  }
  // What there is to see: open ends stay open. `full` leaves out fabrics that aren't closed.
  const drawn = (full) => {
    const out = [];
    for (const [list, isCap] of [[tris, false], [cap, true]]) for (let k = 0; k < list.length; k += 3) {
      const f = fabrics[fabOf[list[k]]], p = stitches[list[k]]?.part;
      if (full ? f.closed : isCap ? shut[p] : !holes.has(k)) out.push(list[k], list[k + 1], list[k + 2]);
    }
    return out;
  };

  springs.sort((a, b) => b[3] - a[3]); // the fabric's own springs first
  const main = springs.filter((q) => q[3] === 1).length;
  for (const f of fabrics) f.main = 0;
  for (let q = 0; q < main; q++) fabrics[fabOf[springs[q][0]]].main++;

  // Groups are what gets kept centred and upright: first each fabric, then each
  // set of fabrics that are sewn together. They stand in a row.
  let groups = fabrics.map((f) => ({ nodes: f.nodes, centre: [0, 0, 0] }));
  function row(lists) {
    let x = 0;
    const out = lists.map((nodes) => {
      let lo = Infinity, hi = -Infinity, c = [0, 0, 0];
      for (const i of nodes) { lo = Math.min(lo, pos[i * 3]); hi = Math.max(hi, pos[i * 3]); c = add(c, P(i), 1 / nodes.length); }
      if (x) x += 2.5;
      const at = x + c[0] - lo; x += hi - lo;
      return { nodes, from: c, centre: [at, 0, 0] };
    });
    if (out.length < 2) { out.forEach((g) => { g.centre = [0, 0, 0]; }); return out; }
    for (const g of out) g.centre[0] -= x / 2;
    return out;
  }
  if (fabrics.length > 1) {
    groups = row(fabrics.map((f) => f.nodes));
    for (const g of groups) for (const i of g.nodes) for (let k = 0; k < 3; k++) pos[i * 3 + k] += g.centre[k] - g.from[k];
  }

  // --- Contact -------------------------------------------------------------
  const seams = []; // { a: [[node, weight]...], b: [[node, weight]...], sew }
  const partOf = (i) => (i < n ? stitches[i].part : -1);
  const joined = new Set(sews.flatMap((s) => { const [a, b] = [fabOf[parts[s.part].first], fabOf[parts[s.to].first]], k = fabrics.length; return [a * k + b, b * k + a]; }));
  let links = null, known = new Map(), touch = new Int32Array(4096), gaps = new Float64Array(2048), touching = 0;
  function near(i, j) { // are these within three stitches of each other, along the fabric or over a seam?
    // Two pieces that aren't sewn to each other always collide, even if both are sewn to a third.
    if (fabOf[i] !== fabOf[j] && !joined.has(fabOf[i] * fabrics.length + fabOf[j])) return false;
    if (!links) {
      links = Array.from({ length: count }, () => []);
      for (let q = 0; q < main; q++) { const [a, b] = springs[q]; links[a].push(b); links[b].push(a); }
      for (const s of seams) if (!s.brace) for (const [a] of s.a) for (const [b] of s.b) { links[a].push(b); links[b].push(a); }
    }
    const key = i * count + j, was = known.get(key);
    if (was !== undefined) return was;
    let ring_ = [i], found = false;
    const seen = new Set(ring_);
    for (let h = 0; h < 3 && !found; h++) {
      const next = [];
      for (const a of ring_) for (const b of links[a]) if (!seen.has(b)) { seen.add(b); next.push(b); if (b === j) found = true; }
      ring_ = next;
    }
    known.set(key, found);
    return found;
  }
  function findTouching() {
    const cell = THICK + 0.25, grid = new Map(), key = (x, y, z) => (x + 512) * 1048576 + (y + 512) * 1024 + z + 512;
    const at = new Int32Array(count * 3);
    touching = 0;
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 3; k++) at[i * 3 + k] = Math.floor(pos[i * 3 + k] / cell);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
        const list = grid.get(key(at[i * 3] + a, at[i * 3 + 1] + b, at[i * 3 + 2] + c));
        if (list) for (const j of list) {
          const x = pos[i * 3] - pos[j * 3], y = pos[i * 3 + 1] - pos[j * 3 + 1], z = pos[i * 3 + 2] - pos[j * 3 + 2];
          if (x * x + y * y + z * z > cell * cell || near(j, i)) continue;
          if (touching * 2 + 2 > touch.length) { const t = new Int32Array(touch.length * 2), g = new Float64Array(gaps.length * 2); t.set(touch); g.set(gaps); touch = t; gaps = g; }
          touch[touching * 2] = i; touch[touching * 2 + 1] = j; gaps[touching++] = partOf(i) === partOf(j) ? SELF : THICK;
        }
      }
      const h = key(at[i * 3], at[i * 3 + 1], at[i * 3 + 2]), mine = grid.get(h);
      if (mine) mine.push(i); else grid.set(h, [i]);
    }
  }

  // --- Sewing --------------------------------------------------------------
  const outward = (skin) => { let v = [0, 0, 0]; for (let k = 0; k < skin.length; k += 3) { const [a, b, c] = [P(skin[k]), P(skin[k + 1]), P(skin[k + 2])]; v = add(v, cross(sub(b, a), sub(c, a))); } return unit(v); };
  const capOf = (id) => { const e = edges[id], out = []; for (let i = 1; i + 1 < e.length; i++) out.push(e[0], e[i + 1], e[i]); return out; };
  // Where on a round a side is, seen from the front, as a place and the way out.
  function spot(to, sew) {
    const f = fabrics[fabOf[to.first]], onSkin = (p) => { const r = nearest(p, f.skin, P); return { c: r.q, near: r.w }; };
    const roundNodes = (r) => { const out = []; for (let k = to.first; k <= to.last; k++) if (stitches[k].round === r) out.push(k); return out; };
    const normalAt = (c) => { // averaged over a few stitches, so one odd one doesn't tilt the piece
      let v = [0, 0, 0];
      for (let k = 0; k < f.skin.length; k += 3) { const t = [P(f.skin[k]), P(f.skin[k + 1]), P(f.skin[k + 2])], d = sub(mean(t), c), w = Math.exp(-dot(d, d) / 2); v = add(v, cross(sub(t[1], t[0]), sub(t[2], t[0])), w); }
      return unit(v);
    };
    let ends = to.rounds;
    if (sew.end === 'top' || sew.end === 'bottom') {
      const high = (r) => mean(roundNodes(r).map(P))[1], up = high(ends.at(-1)) >= high(ends[0]);
      if (up !== (sew.end === 'top')) ends = [...ends].reverse(); // now the wanted end comes last
      if (!sew.side && !sew.stitch) { const c = onSkin(mean(roundNodes(ends.at(-1)).map(P))).c; return { c, n: normalAt(c) }; }
    } else if (sew.end === 'last') { const e = edges[to.id], c = mean(e.map(P)); return { c, n: e.length > 2 ? outward(capOf(to.id)) : [0, 1, 0] }; }
    const use = sew.rounds ?? [ends[Math.min(ends.length - 1, Math.floor(ends.length * (sew.end ? 0.72 : 0.5)))]];
    const found = [...new Set(use)].map((r) => {
      const ids = roundNodes(r), ps = ids.map(P), m = mean(ps);
      if (sew.stitch) return ps[Math.min(ps.length, sew.stitch) - 1];
      let axis = [0, 0, 0];
      ps.forEach((p, i) => { axis = add(axis, cross(sub(p, m), sub(ps[(i + 1) % ps.length], m))); });
      axis = unit(axis);
      let want = [sew.side[0], 0, sew.side[1]];
      want = add(want, axis, -dot(want, axis));
      if (dot(want, want) < 0.05) want = add([0, 1, 0], axis, -axis[1]);
      want = unit(want);
      const across = cross(axis, want);
      let best = ps[0], far = -Infinity;
      ps.forEach((p, i) => { // where the line outwards from the middle crosses the round
        const a = sub(p, m), b = sub(ps[(i + 1) % ps.length], m), da = dot(a, across), db = dot(b, across);
        if (da * db > 0 || da === db) return;
        const q = add(a, sub(b, a), da / (da - db)), h = dot(q, want);
        if (h > far) { far = h; best = add(q, m); }
      });
      return best;
    });
    const c = onSkin(mean(found)).c;
    return { c, n: normalAt(c) };
  }

  // Which way a piece's open end faces. The edge is a step higher at its end than
  // at its start, so it slants. Only when two edges meet does the slant matter;
  // otherwise go by the way the last few rounds have been heading.
  function facing(p, edge) {
    const flat = outward(capOf(p.id));
    if (edge || p.rounds.length < 3) return flat;
    const mid = (r) => { const ids = []; for (let k = p.first; k <= p.last; k++) if (stitches[k].round === r) ids.push(P(k)); return mean(ids); };
    const v = unit(sub(mid(p.rounds.at(-1)), mid(p.rounds.at(-Math.min(5, p.rounds.length)))));
    return dot(v, flat) > 0.7 ? v : flat;
  }

  let phase = 0, glide = 0, moves = null, settling = 0;
  // Moves each sewn fabric to its place, a little way off, and marks its seam.
  function place() {
    const before = pos.slice(), at = new Map(), order = [], reached = new Set();
    const isFrom = new Set(sews.map((s) => fabOf[parts[s.part].first]));
    const next = fabrics.map((_, i) => i).filter((i) => !isFrom.has(i));
    const cluster = new Map(next.map((i) => [i, i]));
    while (next.length) {
      const f = next.shift(); reached.add(f);
      sews.forEach((s, k) => { if (fabOf[parts[s.to].first] === f) { const g = fabOf[parts[s.part].first]; order.push(k); cluster.set(g, cluster.get(f)); next.push(g); } });
    }
    const turns = fabrics.map(() => null);
    for (const k of order) {
      const sew = sews[k], from = parts[sew.part], to = parts[sew.to], f = fabOf[from.first], mine = edges[from.id];
      const { c, n: up } = spot(to, sew), me = mean(mine.map(P)), out = mine.length > 2 ? facing(from, sew.edge) : [0, 1, 0];
      // Turn it so its open end faces the spot. A spiral ends a round higher than
      // it began, so its last stitch leans the piece. Put that step on top, so
      // that a left and a right arm hang the same way, at the back for a neck,
      // or next to the other piece's own step when two openings meet.
      const down = up.map((v) => -v), frame = (a, hint) => { const x = unit(cross(hint, a)); return [x, cross(a, x), a]; };
      const other = (a, v) => (Math.abs(dot(unit(v), a)) < 0.95 && dot(v, v) > 1e-6 ? v : Math.abs(a[2]) < 0.9 ? [0, 0, -1] : [0, 1, 0]);
      const turn = turnBetween(frame(out, other(out, sub(P(mine.at(-1)), me))), frame(down, other(down, sew.edge ? sub(P(edges[to.id].at(-1)), c) : Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [0, 0, -1])));
      const move = (gap) => { for (const i of fabrics[f].nodes) pos.set(add(add(rotate(sub([before[i * 3], before[i * 3 + 1], before[i * 3 + 2]], me), turn), c), up, gap), i * 3); };
      move(SEAM);
      const skin = fabrics[fabOf[to.first]].skin;
      if (sew.edge) {
        // Edge to edge: both run anticlockwise from outside, so one goes backwards.
        const a = [...mine].reverse(), b = edges[to.id], m = Math.max(a.length, b.length);
        const along = (list, t) => { const i = Math.floor(t) % list.length, g = t - Math.floor(t); return g < 1e-6 ? [[list[i], 1]] : [[list[i], 1 - g], [list[(i + 1) % list.length], g]]; };
        const pairs = (off) => Array.from({ length: m }, (_, i) => ({ a: along(a, ((i / m) * a.length + off) % a.length), b: along(b, (i / m) * b.length), sew: k }));
        const spread = (list) => list.reduce((t, s) => { const [x, y] = [s.a, s.b].map((w) => w.reduce((v, [i, g]) => add(v, P(i), g), [0, 0, 0])), d = sub(x, y); return t + dot(d, d); }, 0);
        let best = null;
        for (let off = 0; off < a.length; off += 0.25) { const p = pairs(off), d = spread(p); if (!best || d < best.d) best = { p, d }; }
        seams.push(...best.p);
      } else for (const i of mine) {
        // The sewing takes up the slant, with longer stitches where the edge is short.
        const slant = dot(sub(P(i), c), up) - SEAM;
        seams.push({ a: [[i, 1]], b: nearest(add(P(i), up, -SEAM), skin, P).w, sew: k, far: Math.max(0.3, Math.min(1, SEAM + slant)) });
      }
      move(SEAM + 1.2);
      turns[f] = { turn };
    }
    // Through an edge-to-edge seam the two pieces share their stuffing, so
    // nothing presses on the openings any more.
    // Through any other seam a limb's stuffing presses on the piece it is sewn
    // to, which draws the seam taut and holds the limb straight out from it.
    sews.forEach((sew, k) => { if (!sew.edge) walls.set(sew.part, seams.filter((s) => s.sew === k && !s.brace)); });
    for (const sew of sews) if (sew.edge) { lids.delete(sew.part); lids.delete(sew.to); }
    links = null; known = new Map();
    const lists = [...new Set(cluster.values())].map((r) => fabrics.flatMap((f, i) => (cluster.get(i) === r ? f.nodes : [])));
    groups = row(lists);
    for (const g of groups) for (const i of g.nodes) for (let k = 0; k < 3; k++) pos[i * 3 + k] += g.centre[k] - g.from[k];
    moves = fabrics.map((f, i) => { // each fabric's path: a turn, and a straight move of its middle
      const mid = (p) => mean(f.nodes.map((j) => [p[j * 3], p[j * 3 + 1], p[j * 3 + 2]]));
      return { from: mid(before), to: mid(pos), turn: turns[i]?.turn ?? { axis: [0, 1, 0], angle: 0 } };
    });
    pos.set(before);
    old.set(before);
    phase = 1; glide = 0;
  }
  function fly() {
    glide++;
    const t = Math.min(1, glide / GLIDE), e = t * t * (3 - 2 * t);
    fabrics.forEach((f, k) => {
      const m = moves[k], turn = { axis: m.turn.axis, angle: m.turn.angle * e }, c = add(m.from, sub(m.to, m.from), e);
      for (const i of f.nodes) pos.set(add(rotate(sub([old[i * 3], old[i * 3 + 1], old[i * 3 + 2]], m.from), turn), c), i * 3);
    });
    if (t === 1) { phase = 2; vel.fill(0); holdLimbs(); }
  }

  // Sewn all the way round, a limb keeps to the way it was put on, measured
  // against the piece that carries it. Without this it can tip about its seam,
  // and the spiral of the stitches then turns a left and a right limb the same
  // way instead of mirroring them. Contact still pushes it aside.
  const holds = [];
  const heading = (h) => unit(sub(mean(h.nodes.map(P)), mean(h.edge.map(P))));
  const frameOf = (h) => { // which way the carrying piece is turned, from its halves
    const [up, down, right, left] = h.halves.map((ids) => mean(ids.map(P))), y = unit(sub(up, down)), across = sub(right, left), x = unit(add(across, y, -dot(across, y)));
    return [x, y, cross(x, y)];
  };
  const split = (nodes) => { const mid = mean(nodes.map(P)); return [[1, 1], [1, -1], [0, 1], [0, -1]].map(([e, sign]) => nodes.filter((i) => (P(i)[e] - mid[e]) * sign > 0)); };
  function holdLimbs() {
    for (const sew of sews) {
      const nodes = fabrics[fabOf[parts[sew.part].first]].nodes, host = fabrics[fabOf[parts[sew.to].first]].nodes;
      const all = new Set([fabOf[parts[sew.part].first]]);
      for (let grew = true; grew;) { grew = false; for (const s of sews) { const [a, b] = [fabOf[parts[s.to].first], fabOf[parts[s.part].first]]; if (all.has(a) && !all.has(b)) { all.add(b); grew = true; } } }
      const h = { nodes, edge: edges[sew.part], moving: [...all].flatMap((f) => fabrics[f].nodes), halves: split(host) };
      const f = frameOf(h), d = heading(h);
      // A head is held all ways round, so that it doesn't turn on its neck.
      if (sew.edge) { h.own = { halves: split(nodes) }; h.want = frameOf(h.own).map((v) => f.map((axis) => dot(axis, v))); }
      else h.want = f.map((axis) => dot(axis, d));
      holds.push(h);
    }
  }
  function steady() {
    for (const h of holds) {
      const f = frameOf(h), out = (w) => f.reduce((v, axis, k) => add(v, axis, w[k]), [0, 0, 0]);
      let turn;
      if (h.own) turn = turnBetween(frameOf(h.own), h.want.map(out));
      else { const want = out(h.want), is = heading(h), axis = cross(is, want), s = Math.sqrt(dot(axis, axis)); turn = { axis: unit(axis), angle: Math.atan2(s, dot(is, want)) }; }
      if (turn.angle < 1e-4) continue;
      turn.angle = Math.min(0.08, turn.angle * HOLD);
      const c = mean(h.edge.map(P));
      for (const i of h.moving) pos.set(add(rotate(sub(P(i), c), turn), c), i * 3);
    }
  }

  let motion = Infinity, since = 0;
  const sum = new Float64Array(fabrics.length);
  function step(stuffing = STUFFING) {
    if (!n) return (motion = 0);
    if (phase === 1) { fly(); return (motion = 1); }
    // Sewn pieces lean on each other, and can rock for a long time. Calm them
    // down as they go, and call it done after a while.
    if (phase === 2 && ++since > 700) return (motion = 0);
    const keep = phase ? 0.6 * Math.max(0, 1 - since / 350) : 0.85;
    push.fill(0);
    for (const { pressed } of fabrics) for (let k = 0; k < pressed.length; k += 3) {
      const a = pressed[k] * 3, b = pressed[k + 1] * 3, c = pressed[k + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      push[a] += nx; push[a + 1] += ny; push[a + 2] += nz; push[b] += nx; push[b + 1] += ny; push[b + 2] += nz; push[c] += nx; push[c + 1] += ny; push[c + 2] += nz;
    }
    for (const [id, e] of lids) {
      let x = 0, y = 0, z = 0;
      for (let i = 0; i < e.length; i++) { // the opening's area and the way it faces
        const a = e[(i + 1) % e.length] * 3, b = e[i] * 3;
        x += pos[a + 1] * pos[b + 2] - pos[a + 2] * pos[b + 1]; y += pos[a + 2] * pos[b] - pos[a] * pos[b + 2]; z += pos[a] * pos[b + 1] - pos[a + 1] * pos[b];
      }
      const f = 3 / e.length;
      const wall = walls.get(id);
      if (wall) for (const { b } of wall) for (const [i, w] of b) { push[i * 3] += x * f * w; push[i * 3 + 1] += y * f * w; push[i * 3 + 2] += z * f * w; }
      else for (const i of e) { push[i * 3] += x * f; push[i * 3 + 1] += y * f; push[i * 3 + 2] += z * f; }
    }
    old.set(pos);
    // Stuff until the fabric is stretched by the right amount on average. A fixed
    // pressure would barely fill a small piece and burst a big one.
    sum.fill(0);
    for (let q = 0; q < main; q++) { const i = springs[q][0] * 3, j = springs[q][1] * 3; sum[fabOf[springs[q][0]]] += Math.hypot(pos[i] - pos[j], pos[i + 1] - pos[j + 1], pos[i + 2] - pos[j + 2]) / springs[q][2]; }
    let filling = false;
    fabrics.forEach((f, k) => {
      const gain = 1 + 0.2 * stuffing * f.hold - sum[k] / f.main;
      f.pressure = stuffing * f.hold > 0 ? Math.max(0, Math.min(1, f.pressure + gain * 0.1)) : 0;
      if (f.pressure > 0 && f.pressure < 1 && Math.abs(gain) > 0.004) filling = true;
      for (const node of f.nodes) for (let i = node * 3; i < node * 3 + 3; i++) { vel[i] = vel[i] * keep + Math.max(-0.9, Math.min(0.9, push[i] * f.pressure)); pos[i] += vel[i]; }
    });
    steady();
    findTouching();
    for (let it = 0; it < 10; it++) {
      for (let q = 0; q < springs.length; q++) {
        // Sweep back and forth, so the order of the springs doesn't twist the piece.
        const [a, b, len, stretch, squash] = springs[it % 2 ? springs.length - 1 - q : q];
        const i = a * 3, j = b * 3;
        const x = pos[j] - pos[i], yy = pos[j + 1] - pos[i + 1], z = pos[j + 2] - pos[i + 2];
        const d = Math.sqrt(x * x + yy * yy + z * z) || 1e-9;
        const g = ((d - len) / d) * 0.5 * (d > len ? stretch : squash);
        if (!g) continue;
        pos[i] += x * g; pos[i + 1] += yy * g; pos[i + 2] += z * g;
        pos[j] -= x * g; pos[j + 1] -= yy * g; pos[j + 2] -= z * g;
      }
      for (const { a, b, far = SEAM, brace = 1 } of seams) { // the sewing yarn, pulled snug
        let x = 0, y = 0, z = 0, share = 0;
        for (const [i, w] of a) { x -= pos[i * 3] * w; y -= pos[i * 3 + 1] * w; z -= pos[i * 3 + 2] * w; share += w * w; }
        for (const [i, w] of b) { x += pos[i * 3] * w; y += pos[i * 3 + 1] * w; z += pos[i * 3 + 2] * w; share += w * w; }
        const d = Math.sqrt(x * x + y * y + z * z) || 1e-9, g = ((d - far) / d / share) * 0.6 * brace * Math.min(1, 0.6 / Math.abs(d - far || 1));
        for (const [i, w] of a) { pos[i * 3] += x * g * w; pos[i * 3 + 1] += y * g * w; pos[i * 3 + 2] += z * g * w; }
        for (const [i, w] of b) { pos[i * 3] -= x * g * w; pos[i * 3 + 1] -= y * g * w; pos[i * 3 + 2] -= z * g * w; }
      }
      for (let q = 0; q < touching; q++) {
        const i = touch[q * 2] * 3, j = touch[q * 2 + 1] * 3, x = pos[i] - pos[j], y = pos[i + 1] - pos[j + 1], z = pos[i + 2] - pos[j + 2], d2 = x * x + y * y + z * z, g0 = gaps[q];
        if (d2 >= g0 * g0) continue;
        const d = Math.sqrt(d2) || 1e-9, g = ((g0 - d) / d) * 0.25;
        pos[i] += x * g; pos[i + 1] += y * g; pos[i + 2] += z * g; pos[j] -= x * g; pos[j + 1] -= y * g; pos[j + 2] -= z * g;
      }
    }
    // Keep each group centred, and measure how far it still moves.
    for (const { nodes, centre } of groups) {
      let mx = 0, my = 0, mz = 0;
      for (const i of nodes) { mx += pos[i * 3]; my += pos[i * 3 + 1]; mz += pos[i * 3 + 2]; }
      mx = mx / nodes.length - centre[0]; my = my / nodes.length - centre[1]; mz = mz / nodes.length - centre[2];
      for (const i of nodes) { pos[i * 3] -= mx; pos[i * 3 + 1] -= my; pos[i * 3 + 2] -= mz; }
      unspin(pos, old, nodes, centre);
    }
    motion = 0;
    for (let i = 0; i < pos.length; i += 3) {
      let q = 0;
      for (let k = 0; k < 3; k++) { vel[i + k] = Math.max(-0.2, Math.min(0.2, pos[i + k] - old[i + k])); q += vel[i + k] ** 2; }
      motion = Math.max(motion, q);
    }
    if (step.first) { vel.fill(0); step.first = false; motion = 1; }
    motion = Math.sqrt(motion);
    // Not finished while the stuffing is still going in.
    if (filling) motion = Math.max(motion, 0.002);
    if (phase === 0 && sews.length) {
      if (++settling > 400 || motion < 3e-3) place();
      motion = 1;
    }
    return motion;
  }
  step.first = true; // the first step only recentres and must not add speed

  return {
    pos, springs, tris, cap, holes, ring, step, drawn, fabrics, edges, ringOf, seams, fabOf,
    edge: edges.at(-1) ?? [], closed: fabrics.length > 0 && fabrics.every((f) => f.closed),
    get motion() { return motion; }, get apart() { return phase < 2; },
  };
}
