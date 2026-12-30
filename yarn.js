// Yarn physics: one strand that tightens, bends and presses against itself.
//
// The strand is a chain of short straight pieces. Every step pulls it towards
// its natural length, smooths its bends and pushes apart pieces that overlap.
// No point may then move more than 45% of the way to the nearest other piece,
// so two pieces can never swap sides: yarn cannot pass through yarn, and the
// loops made in path.js can only come undone by sliding out at a free end.

const APART = 5; // pieces this close along the strand don't collide

export function createYarn(path, { radius = 0.13, tighten = 0.6, core = null, draw = null, pinned = null, hurry = 1 } = {}) {
  const pos = Float64Array.from(path.points), n = pos.length / 3, segs = n - 1;
  const start = new Float64Array(pos.length), move = new Float64Array(pos.length), hits = new Float64Array(n);
  const ease = new Float64Array(n), reach = new Float64Array(n), force = new Float64Array(pos.length);
  // Several strands can lie end to end in the list, with no yarn between them.
  const cut = new Uint8Array(n);
  for (const i of path.cuts ?? []) cut[i] = 1;
  let rest = 0, real = 0;
  for (let i = 0; i < segs; i++) if (!cut[i]) real++;
  for (let i = 0; i < segs; i++) if (!cut[i]) rest += Math.hypot(pos[i * 3] - pos[i * 3 + 3], pos[i * 3 + 1] - pos[i * 3 + 4], pos[i * 3 + 2] - pos[i * 3 + 5]) / real;
  const natural = rest;
  // draw: how far each strand is drawn up, when they aren't all the same. Each
  // then keeps its own length, and pinned points stay where they are.
  const own = draw && new Float64Array(n), goal = draw && new Float64Array(n), still = draw && new Uint8Array(n); // still: already has its shape, so isn't smoothed
  if (draw) for (let i = 0, k = 0, from = 0; i < n; i++) if (cut[i] || i === n - 1) {
    let t = 0;
    for (let j = from; j < i; j++) t += Math.hypot(pos[j * 3] - pos[j * 3 + 3], pos[j * 3 + 1] - pos[j * 3 + 4], pos[j * 3 + 2] - pos[j * 3 + 5]);
    // Yarn that isn't drawn up keeps the length of every piece, so it stays put.
    for (let j = from; j < i; j++) { own[j] = draw[k] < 1 ? t / (i - from) : Math.hypot(pos[j * 3] - pos[j * 3 + 3], pos[j * 3 + 1] - pos[j * 3 + 4], pos[j * 3 + 2] - pos[j * 3 + 5]); goal[j] = own[j] * draw[k]; }
    if (draw[k] >= 1) still.fill(1, from, i + 1);
    from = i + 1; k++;
  }
  let drawing = true;
  // core: { at, out, depth }, where the stuffing starts under each point, or null.
  let active = new Int32Array(0), activeCount = 0;
  let thick = 0.02, pairs = new Int32Array(0), pairCount = 0, drift = Infinity, margin = 0.12, closest = Infinity, steps = 0, moved = Infinity;

  // Pairs of pieces near enough to touch soon, found with a grid.
  function findPairs() {
    const far = 2 * thick + margin, cell = far + rest * 1.6, grid = new Map();
    const key = (x, y, z) => (x + 512) * 1048576 + (y + 512) * 1024 + (z + 512);
    const mx = (i, k) => (pos[i * 3 + k] + pos[i * 3 + 3 + k]) / 2;
    const cells = new Int32Array(segs * 3);
    for (let i = 0; i < segs; i++) {
      if (cut[i]) continue;
      for (let k = 0; k < 3; k++) cells[i * 3 + k] = Math.floor(mx(i, k) / cell);
      const h = key(cells[i * 3], cells[i * 3 + 1], cells[i * 3 + 2]), c = grid.get(h);
      if (c) c.push(i); else grid.set(h, [i]);
    }
    pairCount = 0;
    for (let i = 0; i < segs; i++) if (!cut[i]) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const list = grid.get(key(cells[i * 3] + a, cells[i * 3 + 1] + b, cells[i * 3 + 2] + c));
      if (!list) continue;
      for (const j of list) {
        if (j < i + APART) continue;
        const dx = mx(i, 0) - mx(j, 0), dy = mx(i, 1) - mx(j, 1), dz = mx(i, 2) - mx(j, 2);
        if (dx * dx + dy * dy + dz * dz > cell * cell || near(i, j) > far) continue;
        if (pairCount * 2 + 2 > pairs.length) { const g = new Int32Array(Math.max(4096, pairs.length * 2)); g.set(pairs); pairs = g; }
        pairs[pairCount * 2] = i; pairs[pairCount++ * 2 + 1] = j;
      }
    }
    drift = 0;
  }

  // Shortest distance between two pieces; leaves where and which way in w.
  const w = new Float64Array(5);
  function near(i, j) {
    const a = i * 3, b = j * 3;
    const ux = pos[a + 3] - pos[a], uy = pos[a + 4] - pos[a + 1], uz = pos[a + 5] - pos[a + 2];
    const vx = pos[b + 3] - pos[b], vy = pos[b + 4] - pos[b + 1], vz = pos[b + 5] - pos[b + 2];
    const rx = pos[a] - pos[b], ry = pos[a + 1] - pos[b + 1], rz = pos[a + 2] - pos[b + 2];
    const A = ux * ux + uy * uy + uz * uz || 1e-12, E = vx * vx + vy * vy + vz * vz || 1e-12, F = vx * rx + vy * ry + vz * rz;
    const C = ux * rx + uy * ry + uz * rz, B = ux * vx + uy * vy + uz * vz, D = A * E - B * B;
    let s = D > 1e-9 * A * E ? Math.max(0, Math.min(1, (B * F - C * E) / D)) : 0.5, t = (B * s + F) / E;
    if (t < 0) { t = 0; s = Math.max(0, Math.min(1, -C / A)); } else if (t > 1) { t = 1; s = Math.max(0, Math.min(1, (B - C) / A)); }
    const x = rx + ux * s - vx * t, y = ry + uy * s - vy * t, z = rz + uz * s - vz * t;
    w[0] = s; w[1] = t; w[2] = x; w[3] = y; w[4] = z;
    return Math.sqrt(x * x + y * y + z * z);
  }
  const shift = (i, x, y, z) => { const k = i * 3; move[k] += x; move[k + 1] += y; move[k + 2] += z; hits[i]++; };

  function step() {
    if (n < 3) return (moved = 0);
    if (drift > margin * 0.25) findPairs();
    start.set(pos);
    // How far each point may go: 45% of the gap to the nearest piece.
    reach.fill(margin * 0.25);
    ease.fill(1);
    closest = Infinity;
    activeCount = 0;
    if (active.length < pairs.length) active = new Int32Array(pairs.length);
    for (let q = 0; q < pairCount; q++) {
      const i = pairs[q * 2], j = pairs[q * 2 + 1], d = near(i, j), m = d * 0.45;
      if (d < closest) closest = d;
      if (d < 1.8 * thick) { // squeezed hard: let the yarn give here until it is free
        const e = Math.max(0, (d / thick - 1.2) / 0.6);
        if (e < ease[i]) ease[i] = e; if (e < ease[i + 1]) ease[i + 1] = e; if (e < ease[j]) ease[j] = e; if (e < ease[j + 1]) ease[j + 1] = e;
      }
      if (d < 2 * thick + 0.05) { active[activeCount * 2] = i; active[activeCount++ * 2 + 1] = j; } // near enough to touch this step
      if (m < reach[i]) reach[i] = m; if (m < reach[i + 1]) reach[i + 1] = m;
      if (m < reach[j]) reach[j] = m; if (m < reach[j + 1]) reach[j + 1] = m;
    }
    for (let i = 0; i < pos.length; i++) pos[i] += force[i];
    for (let it = 0; it < 4; it++) {
      for (let g = 0; g < segs; g++) { // length, sweeping both ways
        const i = it % 2 ? segs - 1 - g : g, a = i * 3;
        if (cut[i]) continue;
        const x = pos[a + 3] - pos[a], y = pos[a + 4] - pos[a + 1], z = pos[a + 5] - pos[a + 2], d = Math.sqrt(x * x + y * y + z * z) || 1e-9;
        // Yarn has some give: past a point it stretches instead of pulling harder.
        const rest_ = own ? own[i] : rest, f = (Math.min(d - rest_, rest_ * 0.06 * Math.min(ease[i], ease[i + 1])) / d) * 0.4;
        pos[a] += x * f; pos[a + 1] += y * f; pos[a + 2] += z * f; pos[a + 3] -= x * f; pos[a + 4] -= y * f; pos[a + 5] -= z * f;
      }
      for (let i = 1; i < n - 1; i++) { // bending
        if (cut[i] || cut[i - 1] || still?.[i]) continue;
        const a = i * 3, k = 0.12 * ease[i];
        for (let c = 0; c < 3; c++) {
          const v = (pos[a - 3 + c] + pos[a + 3 + c]) / 2 - pos[a + c];
          pos[a + c] += v * k; pos[a - 3 + c] -= (v * k) / 2; pos[a + 3 + c] -= (v * k) / 2;
        }
      }
      if (core) for (let i = 0; i < n; i++) { // stuffing
        if (path.owner[i] < 0) continue; // the starting end is tucked inside
        const a = i * 3, d = (pos[a] - core.at[a]) * core.out[a] + (pos[a + 1] - core.at[a + 1]) * core.out[a + 1] + (pos[a + 2] - core.at[a + 2]) * core.out[a + 2] + core.depth - thick;
        if (d < 0) for (let c = 0; c < 3; c++) pos[a + c] += core.out[a + c] * Math.min(0.01, -d * 0.3) * ease[i];
      }
      for (let c2 = 0; c2 < 2; c2++) {
        move.fill(0); hits.fill(0);
        for (let q = 0; q < activeCount; q++) { // contact
          const i = active[q * 2], j = active[q * 2 + 1], d = near(i, j);
          if (d >= 2 * thick) continue;
          const s = w[0], t = w[1], den = (1 - s) ** 2 + s * s + (1 - t) ** 2 + t * t, f = (2 * thick - d) / (d || 1e-9) / den;
          const x = w[2] * f, y = w[3] * f, z = w[4] * f;
          shift(i, x * (1 - s), y * (1 - s), z * (1 - s)); shift(i + 1, x * s, y * s, z * s);
          shift(j, -x * (1 - t), -y * (1 - t), -z * (1 - t)); shift(j + 1, -x * t, -y * t, -z * t);
        }
        for (let i = 0; i < n; i++) if (hits[i]) { const f = 2 / Math.max(2, hits[i]); for (let c = 0; c < 3; c++) pos[i * 3 + c] += move[i * 3 + c] * f; }
      }
    }
    moved = 0;
    for (let i = 0; i < n; i++) {
      const a = i * 3, x = pos[a] - start[a], y = pos[a + 1] - start[a + 1], z = pos[a + 2] - start[a + 2], d = Math.sqrt(x * x + y * y + z * z);
      const f = pinned?.[i] ? 0 : d > reach[i] ? reach[i] / d : 1;
      pos[a] = start[a] + x * f; pos[a + 1] = start[a + 1] + y * f; pos[a + 2] = start[a + 2] + z * f;
      moved = Math.max(moved, d * f);
    }
    drift += moved;
    steps++;
    // Draw the yarn up while it is thin and slides easily, then fatten it.
    const slim = radius * 0.5;
    if (thick < slim) thick = Math.min(slim, thick + 0.002 * hurry);
    else if (own && drawing) { drawing = false; for (let i = 0; i < n; i++) if (own[i] > goal[i]) { own[i] = Math.max(goal[i], own[i] * (1 - 0.006 * hurry)); drawing = true; } }
    else if (!own && rest > natural * tighten) rest = Math.max(natural * tighten, rest * 0.994);
    else if (thick < radius) thick = Math.min(radius, thick + 0.0008 * hurry);
    return moved;
  }

  return {
    pos, force, step, owner: path.owner, cuts: path.cuts ?? [],
    get radius() { return thick; }, get closest() { return closest; }, get steps() { return steps; }, get rest() { return rest; },
    get stretch() { let t = 0; for (let i = 0; i < segs; i++) if (!cut[i]) t += Math.hypot(pos[i * 3] - pos[i * 3 + 3], pos[i * 3 + 1] - pos[i * 3 + 4], pos[i * 3 + 2] - pos[i * 3 + 5]); return t / real / rest; },
    get ready() { return thick >= radius && rest <= natural * tighten * 1.0001; },
  };
}
