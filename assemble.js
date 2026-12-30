// Puts the yarn of all the pieces together.
//
// Each fabric's yarn is worked out once, by itself (threadFabric). Then the
// pieces are sewn up as shapes, and each strand is carried along with the
// stitches around it to where they end up (assemble). So moving an arm, or
// changing it, doesn't mean threading the head again.
import { fabricsOf, cutOut } from './pattern.js';
import { createShape } from './shape.js';
import { threadYarn, loose, resample } from './path.js';
import { createYarn } from './yarn.js';

const STEPS = 240, EVERY = 8, RADIUS = 0.12;
const DRAW = 0.7, HURRY = 3, SEW_STEPS = 64; // how far the sewing is drawn up, and how fast

function settle(shape) {
  for (let i = 0; i < 2500 && shape.step() > 1e-3; i++);
  return shape;
}

export function threadFabric(fabric, progress = () => {}) {
  const shape = settle(createShape(fabric));
  const path = threadYarn(fabric, shape), missed = loose(path.points, fabric, path.marks).length;
  const yarn = createYarn(path, {
    radius: RADIUS, tighten: 0.72,
    core: shape.closed ? { at: path.at, out: path.out, depth: 0.45 } : null,
  });
  for (let i = 1; i <= STEPS; i++) {
    yarn.step();
    if (i % EVERY === 0 && i < STEPS) progress(i / STEPS);
  }
  return { missed, radius: yarn.radius, owner: yarn.owner, cuts: yarn.cuts, pos: Float32Array.from(yarn.pos), shape: Float32Array.from(shape.pos) };
}

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a, b) => add(a, b, -1);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.sqrt(dot(a, a)) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// yarns: one result of threadFabric for each fabric, in the order of fabricsOf.
// The strands come out in the order they are worked, then the sewing yarn. A
// point's owner is its stitch, or for sewing, the number of stitches plus the
// number of the seam. Points before a strand's first stitch have -1.
export function assemble(model, yarns) {
  const { stitches, parts, sews } = model, n = stitches.length;
  const shape = settle(createShape(model)), groups = fabricsOf(model), { pos } = shape, count = pos.length / 3;
  // Where every stitch was when its yarn was worked out.
  const rest = new Float64Array(pos.length), maps = groups.map((ids, f) => {
    const map = ids.flatMap((id) => Array.from({ length: parts[id].last - parts[id].first + 1 }, (_, k) => parts[id].first + k));
    for (const id of ids) if (shape.ringOf.has(id)) map.push(shape.ringOf.get(id));
    map.forEach((g, i) => rest.set(yarns[f].shape.subarray(i * 3, i * 3 + 3), g * 3));
    return map;
  });
  const frames = (p) => {
    const P = (i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]], N = Array.from({ length: count }, () => [0, 0, 0]);
    for (let k = 0; k < shape.tris.length; k += 3) {
      const t = [shape.tris[k], shape.tris[k + 1], shape.tris[k + 2]], m = cross(sub(P(t[1]), P(t[0])), sub(P(t[2]), P(t[0])));
      for (const i of t) N[i] = add(N[i], m, shape.holes.has(k) ? 0.01 : 1);
    }
    for (const p of parts) for (let i = p.first + p.chain - 1; i > p.first; i--) if (dot(N[i], N[i]) < 1e-12) N[i] = N[i - 1];
    return N.map((v, i) => {
      const s = stitches[i], part = s && parts[s.part], a = s ? Math.max(part.first, i - 1) : i, b = s ? Math.min(part.last, i + 1) : parts.find((q) => shape.ringOf.get(q.id) === i).first;
      const z = unit(v), along = sub(P(b), P(a)), x = unit(add(along, z, -dot(along, z)));
      return [x, cross(z, x), z];
    });
  };
  const F0 = frames(rest), F1 = frames(pos);
  // How each stitch has turned, as rows of a matrix.
  const turn = F0.map((f, i) => [0, 1, 2].map((r) => [0, 1, 2].map((c) => f[0][c] * F1[i][0][r] + f[1][c] * F1[i][1][r] + f[2][c] * F1[i][2][r])));

  const strands = parts.map(() => null);
  groups.forEach((ids, f) => {
    const y = yarns[f], map = maps[f], total = y.owner.length, out = new Float32Array(total * 3);
    const REACH = 2.2, grid = new Map(), key = (a, b, c) => (a + 512) * 1048576 + (b + 512) * 1024 + c + 512;
    for (const g of map) { const k = key(...[0, 1, 2].map((e) => Math.floor(rest[g * 3 + e] / REACH))); if (grid.has(k)) grid.get(k).push(g); else grid.set(k, [g]); }
    let lastKey = null, around = [];
    for (let i = 0; i < total; i++) {
      const x = y.pos[i * 3], yy = y.pos[i * 3 + 1], z = y.pos[i * 3 + 2], ca = Math.floor(x / REACH), cb = Math.floor(yy / REACH), cc = Math.floor(z / REACH), k = key(ca, cb, cc);
      if (k !== lastKey) {
        lastKey = k; around = [];
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) around.push(...(grid.get(key(ca + a, cb + b, cc + c)) ?? []));
        if (!around.length) around = map;
      }
      let sum = 0, ox = 0, oy = 0, oz = 0;
      for (const g of around) {
        const dx = x - rest[g * 3], dy = yy - rest[g * 3 + 1], dz = z - rest[g * 3 + 2], w = Math.exp(-(dx * dx + dy * dy + dz * dz) / 0.64) + 1e-30, m = turn[g];
        sum += w;
        ox += w * (pos[g * 3] + m[0][0] * dx + m[0][1] * dy + m[0][2] * dz);
        oy += w * (pos[g * 3 + 1] + m[1][0] * dx + m[1][1] * dy + m[1][2] * dz);
        oz += w * (pos[g * 3 + 2] + m[2][0] * dx + m[2][1] * dy + m[2][2] * dz);
      }
      out[i * 3] = ox / sum; out[i * 3 + 1] = oy / sum; out[i * 3 + 2] = oz / sum;
    }
    let from = 0;
    ids.forEach((id, k) => {
      const to = y.cuts[k] + 1;
      strands[id] = { pos: out.subarray(from * 3, to * 3), owner: Int32Array.from(y.owner.subarray(from, to), (o) => (o < 0 ? -1 : map[o])) };
      from = to;
    });
  });
  const fabric = new Map(groups.flatMap((ids, f) => ids.map((id) => [id, f])));
  const pieces = join(strands.map((q, id) => q && { ...q, group: fabric.get(id) }).filter(Boolean));
  ease(pieces);
  const seams = sews.map((_, k) => ({ pos: whip(k), group: -1 - k })).map((q, k) => ({ ...q, owner: new Int32Array(q.pos.length / 3).fill(n + k) }));
  const radius = Math.min(...yarns.map((y) => y.radius));
  if (seams.length) tighten(pieces, seams, radius);
  const all = join([...pieces.each(), ...seams]);
  return { pos: all.pos, owner: all.owner, cuts: all.cuts, radius, shape: Float32Array.from(pos) };

  // The sewing yarn: over and over the seam, through both pieces each time.
  function whip(k) {
    const at = (w) => w.reduce((v, [i, g]) => [0, 1, 2].map((e) => v[e] + pos[i * 3 + e] * g), [0, 0, 0]);
    const pairs = shape.seams.filter((s) => s.sew === k && !s.brace).map((s) => ({ a: at(s.a), b: at(s.b) })), m = pairs.length;
    const mids = pairs.map(({ a, b }) => add(a, sub(b, a), 0.5)), centre = mids.reduce((a, b) => add(a, b, 1 / m), [0, 0, 0]);
    const from = fabric.get(sews[k].part), to = fabric.get(sews[k].to), close = nearby(pieces, mids, 1.6);
    // A piece sewn onto a surface needs wider turns to get right round its last round.
    const wide = sews[k].edge ? 0.42 : 0.7, highs = sews[k].edge ? [0.3, 0.42, 0.55] : [0.55];
    const turns = [];
    for (let i = 0; i < m; i++) {
      const { a, b } = pairs[i], c = mids[i], along = sub(mids[(i + 1) % m], c), u = unit(sub(a, b));
      let out = cross(unit(along), u);
      if (dot(out, sub(c, centre)) < 0) out = out.map((v) => -v);
      out = unit(out);
      // Go deep enough into each piece to catch some of its yarn.
      let best = null;
      for (const deep of [0.3, 0.42, 0.55]) for (const high of highs) {
        const loop = [add(add(c, out, -wide), along, -0.1), add(add(b, u, -deep), along, 0.12), add(add(c, out, wide), along, 0.38), add(add(a, u, high), along, 0.64)];
        const got = caught([...loop, add(add(c, out, -wide), along, 0.9)], close[i], pieces), score = Math.min(1, got.get(from) ?? 0) + Math.min(1, got.get(to) ?? 0) - (deep + high) * 0.1;
        if (!best || score > best.score) best = { loop, score };
      }
      turns.push(...best.loop);
      if (!i) turns.unshift(add(add(c, out, -wide - 0.78), along, -0.3));
      if (i === m - 1) turns.push(add(add(c, out, -wide - 0.13), along, 0.7), add(add(c, out, -wide - 0.88), along, 0.5));
    }
    return clear(resample(turns, turns.map(() => 0), []).points, pieces, [...new Set(close.flat())]);
  }
}

// Moves newly laid yarn off any yarn it was laid right across, since yarn that
// starts out touching has no room to be drawn up.
function clear(line, { pos }, segments, gap = 0.07) {
  const get = (p, i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
  for (let pass = 0; pass < 12; pass++) {
    let touching = false;
    for (let i = 0; i < line.length / 3 - 1; i++) for (const j of segments) {
      const x = line[i * 3] - pos[j * 3], y = line[i * 3 + 1] - pos[j * 3 + 1], z = line[i * 3 + 2] - pos[j * 3 + 2];
      if (x * x + y * y + z * z > 0.36) continue;
      const a = get(line, i), b = get(pos, j), r = [x, y, z];
      const u = sub(get(line, i + 1), a), v = sub(get(pos, j + 1), b), h = cross(u, v), size = Math.hypot(...h);
      const uu = dot(u, u) || 1e-9, vv = dot(v, v) || 1e-9, uv = dot(u, v), det = uu * vv - uv * uv, keep = (x) => Math.max(0, Math.min(1, x));
      let s = det > 1e-9 ? keep((uv * dot(v, r) - vv * dot(u, r)) / det) : 0.5;
      const t = keep((uv * s + dot(v, r)) / vv);
      s = keep((uv * t - dot(u, r)) / uu);
      const d = sub(add(a, u, s), add(b, v, t)), dist = Math.hypot(...d);
      if (dist >= gap) continue;
      touching = true;
      const way = dist > 1e-3 || size < 1e-9 ? d.map((x) => x / (dist || 1)) : h.map((x) => x / size), push = gap * 1.1 - dist;
      for (const q of [i, i + 1]) for (let e = 0; e < 3; e++) line[q * 3 + e] += way[e] * push;
    }
    if (!touching) break;
  }
  return line;
}

// Strands laid end to end in one list.
function join(list) {
  const total = list.reduce((t, s) => t + s.owner.length, 0), out = { pos: new Float32Array(total * 3), owner: new Int32Array(total), group: new Int32Array(total), cuts: [] };
  let from = 0;
  for (const s of list) { out.pos.set(s.pos, from * 3); out.owner.set(s.owner, from); out.group.fill(s.group, from, from + s.owner.length); from += s.owner.length; out.cuts.push(from - 1); }
  out.each = () => out.cuts.map((to, k) => { const a = k ? out.cuts[k - 1] + 1 : 0; return { pos: out.pos.subarray(a * 3, to * 3 + 3), owner: out.owner.subarray(a, to + 1), group: out.group[a] }; });
  return out;
}

// For each place, the pieces of yarn within reach of it.
function nearby({ pos, cuts }, places, reach) {
  const ends = new Set(cuts), found = places.map(() => []);
  for (let i = 0; i < pos.length / 3 - 1; i++) if (!ends.has(i)) places.forEach((c, k) => {
    const x = pos[i * 3] - c[0], y = pos[i * 3 + 1] - c[1], z = pos[i * 3 + 2] - c[2];
    if (x * x + y * y + z * z < reach * reach) found[k].push(i);
  });
  return found;
}

// How many times each piece's yarn runs through a loop. The loop is filled in like a drum skin.
function caught(loop, segments, { pos, group }) {
  const mid = loop.reduce((a, b) => add(a, b, 1 / loop.length), [0, 0, 0]), got = new Map();
  for (const i of segments) {
    const a = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], d = [pos[i * 3 + 3] - a[0], pos[i * 3 + 4] - a[1], pos[i * 3 + 5] - a[2]], s = sub(a, mid);
    for (let k = 0; k < loop.length; k++) {
      const e1 = sub(loop[k], mid), e2 = sub(loop[(k + 1) % loop.length], mid), h = cross(d, e2), det = dot(e1, h);
      if (Math.abs(det) < 1e-12) continue;
      const u = dot(s, h) / det, q = cross(s, e1), v = dot(d, q) / det, t = dot(e2, q) / det;
      if (u >= 0 && v >= 0 && u + v <= 1 && t >= 0 && t < 1) got.set(group[i], (got.get(group[i]) ?? 0) + 1);
    }
  }
  return got;
}

// Draws the sewing yarn up tight, with the physics the pieces were made with. It
// presses on the stitches it goes through, and they give a little. Only the
// yarn around the seams takes part, and it is held still further out.
function tighten(pieces, seams, radius) {
  const n = pieces.owner.length, cell = 0.95, grid = new Map(), key = (x, y, z) => (Math.floor(x / cell) + 512) * 1048576 + (Math.floor(y / cell) + 512) * 1024 + Math.floor(z / cell) + 512;
  for (const { pos } of seams) for (let i = 0; i < pos.length; i += 3) { const k = key(pos[i], pos[i + 1], pos[i + 2]), g = grid.get(k); if (g) g.push(pos[i], pos[i + 1], pos[i + 2]); else grid.set(k, [pos[i], pos[i + 1], pos[i + 2]]); }
  const far = new Float32Array(n).fill(9), { pos } = pieces, ends = new Set(pieces.cuts);
  for (let i = 0; i < n; i++) {
    const p = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const g = grid.get(key(p[0] + a * cell, p[1] + b * cell, p[2] + c * cell));
      if (g) for (let k = 0; k < g.length; k += 3) far[i] = Math.min(far[i], Math.hypot(p[0] - g[k], p[1] - g[k + 1], p[2] - g[k + 2]));
    }
  }
  // Runs of yarn near a seam.
  const runs = [];
  for (let i = 0, from = -1; i < n; i++) {
    if (far[i] < cell) { if (from < 0) from = i; if (i + 1 < n && far[i + 1] < cell && !ends.has(i)) continue; if (i - from > 3) runs.push([from, i + 1]); from = -1; }
  }
  const points = [], cuts = [], pinned = [], draw = [];
  for (const [a, b] of runs) { for (let i = a; i < b; i++) { points.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); pinned.push(i < a + 2 || i >= b - 2 || far[i] > 0.7 ? 1 : 0); } cuts.push(pinned.length - 1); draw.push(1); }
  for (const s of seams) { const m = s.pos.length / 3; for (let i = 0; i < m; i++) { points.push(s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2]); pinned.push(i < 2 || i >= m - 2 ? 1 : 0); } cuts.push(pinned.length - 1); draw.push(DRAW); }
  const yarn = createYarn({ points: Float64Array.from(points), owner: new Int32Array(pinned.length), cuts }, { radius, draw, pinned: Uint8Array.from(pinned), hurry: HURRY });
  for (let i = 0; i < SEW_STEPS; i++) yarn.step();
  let at = 0;
  for (const [a, b] of runs) { pos.set(yarn.pos.subarray(at * 3, (at + b - a) * 3), a * 3); at += b - a; }
  for (const s of seams) { s.pos = Float32Array.from(yarn.pos.subarray(at * 3, at * 3 + s.pos.length)); at += s.pos.length / 3; }
}

// Where pieces press together, their yarn can end up in the same place. Nudges
// it apart there, sharing each nudge along the strand.
function ease({ pos, cuts, group }, radius = RADIUS) {
  const n = pos.length / 3, ends = new Uint8Array(n), cell = 0.6;
  for (const i of cuts) ends[i] = 1;
  const key = (x, y, z) => (x + 512) * 1048576 + (y + 512) * 1024 + z + 512;
  // Only yarn that is near another piece can need it.
  const grid = new Map(), at = (i, e) => Math.floor(pos[i * 3 + e] / cell);
  for (let i = 0; i < n; i++) { const k = key(at(i, 0), at(i, 1), at(i, 2)), g = grid.get(k); if (g) g.push(i); else grid.set(k, [i]); }
  const pairs = [];
  const crowded = new Uint8Array(n);
  for (const own of [false, true]) for (let i = 0; i < n; i++) if (!own || crowded[i]) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
    for (const j of grid.get(key(at(i, 0) + a, at(i, 1) + b, at(i, 2) + c)) ?? []) {
      if (j >= i || (own ? !crowded[j] || group[i] !== group[j] || i - j < 8 : group[i] === group[j])) continue;
      const x = pos[i * 3] - pos[j * 3], y = pos[i * 3 + 1] - pos[j * 3 + 1], z = pos[i * 3 + 2] - pos[j * 3 + 2];
      if (x * x + y * y + z * z > 0.2) continue;
      pairs.push(i, j);
      if (!own) for (const m of [i, j]) crowded.fill(1, Math.max(0, m - 6), m + 7);
    }
  }
  if (!pairs.length) return;
  const move = new Float32Array(n * 3), hits = new Uint16Array(n), next = new Float32Array(n * 3), want = 2 * radius * 0.95;
  for (let it = 0; it < 24; it++) {
    move.fill(0); hits.fill(0);
    for (let q = 0; q < pairs.length; q += 2) {
      const i = pairs[q] * 3, j = pairs[q + 1] * 3, x = pos[i] - pos[j], y = pos[i + 1] - pos[j + 1], z = pos[i + 2] - pos[j + 2], d = Math.sqrt(x * x + y * y + z * z);
      if (d >= want || d < 1e-6) continue;
      const f = ((want - d) / d) * 0.5;
      move[i] += x * f; move[i + 1] += y * f; move[i + 2] += z * f; move[j] -= x * f; move[j + 1] -= y * f; move[j + 2] -= z * f;
      hits[pairs[q]]++; hits[pairs[q + 1]]++;
    }
    for (let i = 0; i < n; i++) if (hits[i] > 1) for (let e = 0; e < 3; e++) move[i * 3 + e] /= hits[i];
    for (let s = 0; s < 3; s++) {
      for (let i = 0; i < n; i++) for (let e = 0; e < 3; e++) {
        const k = i * 3 + e, a = i && !ends[i - 1] ? move[k - 3] : move[k], b = i < n - 1 && !ends[i] ? move[k + 3] : move[k];
        next[k] = Math.max(-0.06, Math.min(0.06, (a + b) * 0.25 + move[k] * 0.5));
      }
      move.set(next);
    }
    for (let k = 0; k < pos.length; k++) pos[k] += move[k] * 1.5;
  }
}

export { cutOut, fabricsOf };
