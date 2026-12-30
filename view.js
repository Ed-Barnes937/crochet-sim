// 3D view of a shape from shape.js: a small V for every stitch, over a skin
// that hides the far side.
import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { tall as tallOf } from './shape.js';

const MAX_STEPS = 1500, SETTLED = 1e-3;

// One V: two plump legs that meet at the bottom.
function stitchGeometry() {
  const legs = [-1, 1].map((side) => new THREE.SphereGeometry(1, 10, 8).scale(0.24, 0.62, 0.2).rotateZ(-side * 0.4).translate(side * 0.24, 0, 0));
  const g = new THREE.BufferGeometry(), n = legs[0].attributes.position.count;
  for (const k of ['position', 'normal']) g.setAttribute(k, new THREE.Float32BufferAttribute(legs.flatMap((l) => [...l.attributes[k].array]), 3));
  g.setIndex(legs.flatMap((l, i) => [...l.index.array].map((v) => v + i * n)));
  return g;
}

// A round tube along the strand, reused while the yarn moves.
const SIDES = 7, turn = (j) => (j / SIDES) * 2 * Math.PI;
const COS = Array.from({ length: SIDES }, (_, j) => Math.cos(turn(j))), SIN = Array.from({ length: SIDES }, (_, j) => Math.sin(turn(j)));
function tubeGeometry(owner, cuts) {
  const n = owner.length, g = new THREE.BufferGeometry(), index = new Uint32Array((n - 1) * SIDES * 6);
  for (const k of ['position', 'normal', 'color']) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(n * SIDES * 3), 3));
  // Nothing joins the end of one strand to the start of the next.
  for (let i = 0, k = 0; i < n - 1; i++, cuts.has(i - 1) && (k += SIDES * 6)) if (!cuts.has(i)) for (let j = 0; j < SIDES; j++) {
    const a = i * SIDES + j, b = i * SIDES + ((j + 1) % SIDES);
    index.set([a, b, a + SIDES, b, b + SIDES, a + SIDES], k); k += 6;
  }
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}
// Rebuilds the tube from one point to another. The last point closes to a tip.
function shapeTube(g, pos, radius, from, to, cuts) {
  const P = g.attributes.position.array, N = g.attributes.normal.array;
  let ax = 0, ay = 1, az = 0;
  if (from > 0) { const k = (from - 1) * SIDES * 3; ax = N[k]; ay = N[k + 1]; az = N[k + 2]; }
  for (let i = from; i <= to; i++) {
    const p = (i && !cuts.has(i - 1) ? i - 1 : i) * 3, q = (i < to && !cuts.has(i) ? i + 1 : i) * 3;
    let tx = pos[q] - pos[p], ty = pos[q + 1] - pos[p + 1], tz = pos[q + 2] - pos[p + 2];
    const l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l;
    // Carry the last sideways direction along, so the tube doesn't twist.
    let d = ax * tx + ay * ty + az * tz;
    if (Math.abs(d) > 0.95) { ax = ty; ay = tz; az = tx; d = ax * tx + ay * ty + az * tz; }
    ax -= tx * d; ay -= ty * d; az -= tz * d;
    const m = Math.hypot(ax, ay, az) || 1; ax /= m; ay /= m; az /= m;
    const bx = ty * az - tz * ay, by = tz * ax - tx * az, bz = tx * ay - ty * ax, r = i === to || cuts.has(i) ? radius * 0.15 : radius;
    for (let j = 0; j < SIDES; j++) {
      const c = COS[j], s = SIN[j], k = (i * SIDES + j) * 3;
      N[k] = ax * c + bx * s; N[k + 1] = ay * c + by * s; N[k + 2] = az * c + bz * s;
      for (let e = 0; e < 3; e++) P[k + e] = pos[i * 3 + e] + N[k + e] * r;
    }
  }
  for (const a of [g.attributes.position, g.attributes.normal]) {
    a.addUpdateRange(from * SIDES * 3, (to - from + 1) * SIDES * 3); a.needsUpdate = true;
  }
  g.setDrawRange(0, Math.max(0, to) * SIDES * 6);
  g.boundingSphere = null;
}

export function createView(canvas, { onHover, colours }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, 1, 0.1, 2000);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false; controls.enableDamping = true;
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(-0.6, 1, 0.8); camera.add(key); scene.add(camera, new THREE.HemisphereLight(0xffffff, 0xb08a98, 1.6));
  const geometry = stitchGeometry();
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let shape = null, result = null, mesh = null, skin = null, steps = 0, zoomed = false, frame = 0, on = false;
  let tube = null, owner = null, yarnOn = false, sink = 0.1;
  // laid: where the whole strand ends up. tip: how much of it is threaded, 0 to 1.
  let laid = null, settled = null, cuts = null, ends = null, radius = 0.12, tip = 1, drawn = -1;
  let lit = () => true, hot = null;
  camera.position.set(0.5, 0.35, 1);
  controls.addEventListener('change', wake);
  canvas.addEventListener('wheel', () => { zoomed = true; }, { passive: true });
  canvas.addEventListener('touchstart', (e) => { if (e.touches.length > 1) zoomed = true; }, { passive: true });

  function set(next, makeShape) {
    result = next; steps = 0; zoomed = false; hot = null; lit = () => true;
    for (const m of [mesh, skin]) if (m) { scene.remove(m); m.material.dispose(); }
    mesh?.dispose(); skin?.geometry.dispose(); mesh = skin = null;
    setYarn(null);
    shape = next.stitches.length ? makeShape(next) : null;
    if (shape) {
      mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ roughness: 0.85 }), next.stitches.length);
      mesh.frustumCulled = false;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(shape.pos.length), 3));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(shape.pos.length), 3));
      g.setIndex(shape.drawn(false));
      skin = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ roughness: 1, side: THREE.DoubleSide, vertexColors: true }));
      skin.frustumCulled = false;
      scene.add(skin, mesh);
      if (calm.matches) while (steps < 400 && shape.step() > SETTLED) steps++;
      place(); paint();
    }
    wake();
  }

  function setYarn(data) {
    if (!data) {
      if (tube) { scene.remove(tube); tube.geometry.dispose(); tube.material.dispose(); }
      tube = owner = laid = settled = null; drawn = -1;
    } else {
      setYarn(null);
      laid = data.pos; radius = data.radius; owner = data.owner; settled = data.shape; cuts = new Set(data.cuts);
      // The last point of each stitch, and of each seam after them.
      ends = new Int32Array(result.stitches.length + result.sews.length);
      owner.forEach((o, i) => { if (o >= 0) ends[o] = i; });
      tube = new THREE.Mesh(tubeGeometry(owner, cuts), new THREE.MeshStandardMaterial({ roughness: 0.9, vertexColors: true }));
      tube.frustumCulled = false; scene.add(tube); paint();
    }
    layers(); drawYarn(); wake();
  }

  // The strand is laid straight into its finished place, up to the tip.
  function drawYarn() {
    if (!tube?.visible) return;
    const at = tip * (owner.length - 1);
    let end = Math.max(1, Math.ceil(at - 1e-6));
    if (cuts.has(end - 1)) end++; // the first point of a strand is nothing to look at yet
    if (at !== drawn) {
      // Part-way between two points, the tip sits part-way too, so it glides.
      const k = end * 3, keep = laid.slice(k, k + 3), f = Math.max(0.02, Math.min(1, at - end + 1));
      for (let e = 0; e < 3; e++) laid[k + e] = laid[k + e - 3] + (keep[e] - laid[k + e - 3]) * f;
      shapeTube(tube.geometry, laid, radius, Math.max(0, Math.min(end, Math.floor(drawn)) - 2), end, cuts);
      laid.set(keep, k);
    }
    drawn = at;
    // The stuffing goes in once the threading is done.
    if (sink > 0.1) skin.visible = tip >= 1;
  }
  // The markers stay up until there is yarn to show in their place. Then the
  // skin sinks to where the stuffing begins, and shows through any gaps.
  function layers() {
    const yarn = yarnOn && !!tube;
    if (tube) tube.visible = yarn;
    if (!mesh) return;
    mesh.visible = !yarn; skin.visible = !yarn || (tip >= 1);
    if (sink !== (yarn ? 0.52 : 0.1)) { sink = yarn ? 0.52 : 0.1; skin.geometry.setIndex(shape.drawn(yarn)); place(); paint(); }
  }

  // A chain's V lies along the strand, from the stitch before it to the one after.
  const before = (s) => (s.id > result.parts[s.part].first ? s.id - 1 : s.id), after = (s) => (s.id < result.parts[s.part].last ? s.id + 1 : s.id);
  const up = new THREE.Vector3(), out = new THREE.Vector3(), side = new THREE.Vector3(), at = new THREE.Vector3(), m4 = new THREE.Matrix4();
  function place() {
    const pos = (sink > 0.1 && settled) || shape.pos, g = skin.geometry, sp = g.attributes.position;
    sp.array.set(pos); g.computeVertexNormals();
    const nor = g.attributes.normal;
    let far = 0;
    for (const s of result.stitches) {
      const chain = s.kind === 'ch', ps = chain ? [before(s)] : s.into.length ? s.into : [shape.ringOf.get(s.part)];
      at.fromArray(pos, s.id * 3); far = Math.max(far, at.length());
      up.set(0, 0, 0);
      for (const p of ps) up.add(side.fromArray(pos, p * 3).divideScalar(ps.length));
      if (chain && before(s) === s.id) up.fromArray(pos, after(s) * 3).sub(at); else up.subVectors(at, up);
      out.fromBufferAttribute(nor, s.id);
      const tall = Math.min(chain ? 1 : s.st === 'sl' ? 0.55 : Math.max(1.15, tallOf(s) * 1.1), up.length()) || 1;
      at.addScaledVector(up, chain ? -0.5 : -0.45);
      up.normalize(); side.crossVectors(up, out).normalize(); out.crossVectors(side, up);
      if (!side.lengthSq()) { side.set(1, 0, 0); out.set(0, 0, 1); }
      at.addScaledVector(out, 0.04);
      if (chain) side.multiplyScalar(0.8);
      m4.makeBasis(side, up.multiplyScalar(tall), out).setPosition(at);
      mesh.setMatrixAt(s.id, m4);
    }
    mesh.instanceMatrix.needsUpdate = true; mesh.boundingSphere = null;
    // Sink the skin a little so the stitches stand proud of it.
    for (let i = 0; i < sp.count; i++) sp.setXYZ(i, sp.getX(i) - nor.getX(i) * sink, sp.getY(i) - nor.getY(i) * sink, sp.getZ(i) - nor.getZ(i) * sink);
    sp.needsUpdate = true;
    if (!zoomed) {
      const fit = (far + 0.8) / Math.sin((camera.fov * Math.PI) / 360) / Math.min(1, camera.aspect);
      camera.position.setLength(fit);
    }
  }

  function paint() {
    if (!shape) return wake();
    const c = colours(), base = new THREE.Color(c.thread), mix = new THREE.Color();
    const known = new Map(), mark = new THREE.Color(c.mark);
    const own = (s) => { const k = c.of(s); if (!known.has(k)) known.set(k, new THREE.Color(k)); return known.get(k); };
    for (const s of result.stitches) mesh.setColorAt(s.id, s.id === hot ? mark : mix.copy(own(s)).lerp(base, lit(s) ? 0 : 0.72));
    if (tube) {
      const a = tube.geometry.attributes.color, seen = new Map();
      let coming = 0;
      for (let i = 0; i < owner.length; i++) {
        const o = owner[i];
        if (o >= 0) coming = o + 1;
        // Yarn before a strand's first stitch goes with that stitch. A seam is
        // sewn with the end of the piece it holds on.
        const id = o < 0 ? coming : o, seam = result.sews[id - result.stitches.length], s = seam ? result.stitches[result.parts[seam.part].last] : result.stitches[id];
        if (!seen.has(id)) seen.set(id, id === hot ? mark : mix.copy(own(s)).lerp(base, lit(seam ? { id, round: result.rounds.length + id - result.stitches.length } : s) ? 0 : 0.72).clone());
        const q = seen.get(id);
        for (let j = 0; j < SIDES; j++) a.setXYZ(i * SIDES + j, q.r, q.g, q.b);
      }
      a.needsUpdate = true;
    }
    mesh.instanceColor.needsUpdate = true; 
    const under = skin.geometry.attributes.color, firsts = new Map([...shape.ringOf].map(([part, node]) => [node, result.stitches[result.parts[part].first]]));
    for (let i = 0; i < under.count; i++) {
      if (sink > 0.1) mix.set(c.stuffing); else if (c.plain) mix.copy(own(result.stitches[i] ?? firsts.get(i))).multiplyScalar(0.55); else mix.copy(base);
      under.setXYZ(i, mix.r, mix.g, mix.b);
    }
    under.needsUpdate = true;
    wake();
  }

  function tick() {
    frame = 0;
    if (!on) return;
    let more = false;
    if (shape && steps < MAX_STEPS && shape.motion > SETTLED) {
      const end = performance.now() + 9;
      // A couple of steps a frame, so you can watch it fill out.
      for (let k = 0; k < (shape.apart || !shape.seams.length ? 2 : 5) && performance.now() < end; k++) { shape.step(); steps++; }
      place(); more = true;
    }
    if (controls.update()) more = true;
    renderer.render(scene, camera);
    if (more) wake();
  }
  function wake() { if (on && !frame) frame = requestAnimationFrame(tick); }

  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
  function pick(e) {
    if (!shape || (e.type === 'pointermove' && e.buttons)) return;
    const b = canvas.getBoundingClientRect();
    ray.setFromCamera(mouse.set(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2), camera);
    if (tube?.visible) {
      const hit = ray.intersectObject(tube)[0], o = hit ? owner[Math.floor(hit.face.a / SIDES)] : -1;
      return onHover(o < 0 || o >= result.stitches.length ? null : o);
    }
    const hit = ray.intersectObjects([mesh, skin])[0];
    onHover(hit?.object === mesh ? hit.instanceId : null);
  }
  canvas.addEventListener('pointermove', pick);
  canvas.addEventListener('pointerdown', pick);

  return {
    set, paint, setYarn,
    yarn(v) { yarnOn = v; layers(); drawYarn(); wake(); },
    // Same stitches, new colours: keep the yarn that is already there.
    swap(next) { result = next; hot = null; lit = () => true; paint(); },
    // How much of the strand is threaded.
    thread(v) { if (v !== tip) { tip = v; drawYarn(); wake(); } },
    // The stitch the tip is in, or about to start. Seams are numbered after the stitches.
    get tipStitch() {
      if (!owner) return null;
      let i = Math.max(0, Math.min(owner.length - 1, Math.round(tip * (owner.length - 1))));
      while (owner[i] < 0) i++;
      return owner[i];
    },
    // Where the tip is once a stitch or a seam is finished, as a share of all the yarn.
    after: (id) => (id < 0 || !owner ? 0 : id >= ends.length - 1 ? 1 : ends[id] / (owner.length - 1)),
    light(id, test) { hot = id; lit = test; paint(); },
    resize() {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.setSize(w, h, false);
      camera.aspect = w / h; camera.updateProjectionMatrix();
      if (shape) place(); wake();
    },
    show(v) { on = v; wake(); },
  };
}
