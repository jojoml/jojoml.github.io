// Plan-based venue shell built from the ICC plan outlines (codex_trial_1/data/scene.json -> venue.json).
// Everything created here is tagged source:'plan' and carries the blueprint hatch = "approximate".
import * as THREE from 'three';
import { Batch, BatchSet, pointInRing, nearestOnRing } from './batch.js';
import { TEX, signTexture } from './textures.js';

export const EYE = 1.6;
export const approxUniform = { value: 0.16 };

const WALKABLE = new Set(['foyer', 'outdoor']);
const ROOMLIKE = new Set(['room', 'ballroom', 'hall', 'theatre', 'tier', 'stage']);

// Coverage of the video scan on the level being viewed (set by main.js): R = floor seen well inside, G = ceiling seen.
export const coverUniforms = {
  uCov: { value: new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1) },
  uCovRect: { value: new THREE.Vector4(0, 0, 1, 1) },          // x0, z0, 1/width, 1/depth (metres)
  uCovY: { value: new THREE.Vector3(0, 0, 0) },                // floor y, top y, enabled (2: seen from that floor, at eye level)
};
coverUniforms.uCov.value.needsUpdate = true;

// Blueprint hatch = "plan-based, approximate". yieldTo: 1 = wall-like, 2 = ceiling: such surfaces step aside where the
// footage shows open floor / a real ceiling, so the plan never stands in front of reconstructed geometry.
// 3 = a stair: the plan draws one wherever two of its levels meet; seen from a floor the footage shows running on
// there, it is not there (from above it stays: it is how the map says the levels connect).
export function markApprox(mat, yieldTo = 0, lift = false) {
  if (yieldTo) mat.defines = { ...(mat.defines || {}), YIELD: yieldTo };
  if (lift) mat.defines = { ...(mat.defines || {}), LIFT: 1 };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uApprox = approxUniform;
    Object.assign(shader.uniforms, coverUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #ifdef LIFT
        { float zb = min(mvPosition.z + max(0.35, -0.06 * mvPosition.z), -0.05);      // as scan.js does for filmed walls: a plate hung on one is not swallowed by it
          vec4 cb = projectionMatrix * vec4(mvPosition.xy, zb, 1.0);
          gl_Position.z = cb.z / cb.w * gl_Position.w; }
        #endif
        #ifdef BACKSTOP
        { vec4 cb = projectionMatrix * vec4(mvPosition.xy, min(mvPosition.z, -0.05) - 60.0, 1.0);      // as if 60 m further off: behind whatever was filmed
          gl_Position.z = cb.z / cb.w * gl_Position.w; }                                                // near it, in front of the horizon
        #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uApprox; uniform sampler2D uCov; uniform vec4 uCovRect; uniform vec3 uCovY; varying vec3 vWPos;')
      .replace('void main() {', `void main() {
        #ifdef YIELD
        bool filmed = false;
        if (uCovY.z > 0.5 && vWPos.y > uCovY.x - 0.3 && vWPos.y < uCovY.y) {
          vec2 cuv = (vWPos.xz - uCovRect.xy) * uCovRect.zw;
          if (cuv.x > 0.0 && cuv.x < 1.0 && cuv.y > 0.0 && cuv.y < 1.0) {
            vec4 cov = texture2D(uCov, cuv);
            #if YIELD == 3
            filmed = uCovY.z > 1.5 && cov.b > 0.5;
            #else
            filmed = (YIELD == 1 ? cov.r : cov.g) > 0.5;
            #endif
          }
        }
        #ifdef BACKSTOP
        if (!filmed) discard;
        #else
        if (filmed) discard;
        #endif
        #endif`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        float hz = step(0.70, fract((gl_FragCoord.x + gl_FragCoord.y) / 16.0));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.16, 0.47, 1.0), uApprox * (0.30 + 0.70 * hz));`);
  };
  mat.userData.approx = true;
  return mat;
}

function lambert(opts, approx = true, yieldTo = 0) {
  const m = new THREE.MeshLambertMaterial(opts);
  return approx ? markApprox(m, yieldTo) : m;
}
const wall = (opts) => lambert(opts, true, 1);

export function makeMaterials() {
  const t = (name) => ({ map: TEX[name] });
  const M = {
    // plan-based surfaces
    carpetYellow: lambert(t('carpetYellow')), tileGrey: lambert(t('tileGrey')), carpetCharcoal: lambert(t('carpetCharcoal')),
    carpetConv: lambert(t('carpetConv')), paver: lambert(t('paver')), floorPlan: lambert(t('floorPlan')),
    hallFloor: lambert({ color: 0x9a9892 }), roomFloor: lambert({ color: 0x6f747c }),
    wallWhite: wall({ color: 0xe9e7e2, side: THREE.DoubleSide }), wallHall: wall({ color: 0x55595e, side: THREE.DoubleSide }),
    wallDark: wall({ color: 0x2b2a2c, side: THREE.DoubleSide }), wallTimber: wall({ ...t('timber'), side: THREE.DoubleSide }),
    ceiling: markApprox(new THREE.MeshBasicMaterial({ map: TEX.ceilWhite, side: THREE.DoubleSide }), 2),
    glass: markApprox(new THREE.MeshLambertMaterial({ color: 0x9fd0e6, transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false }), 1),
    mullion: wall({ color: 0x3a4046 }), rail: wall({ color: 0x8d9399 }), stair: lambert({ color: 0x5d6168 }, true, 3),
    stairTimber: lambert({ ...t('timber') }, true, 3), doorTimber: wall({ ...t('timber') }), doorDark: wall({ color: 0x26282c }),   // drawn doors give way to the filmed ones; the name plate beside them stays
    escalator: lambert({ color: 0x33363b }, true, 3), wallYellow: lambert({ color: 0xe6c531 }, true, 3),
    slab: lambert({ color: 0xc9c7c1, side: THREE.DoubleSide }),
    ground: lambert({ color: 0xa7a59e }), water: lambert({ color: 0x3f7a94 }), park: lambert({ color: 0x5c8a4a }),
    boulevard: lambert({ color: 0xb8b3a8 }), mass: lambert({ color: 0xcfd3d6, side: THREE.DoubleSide }),
    city: lambert({ color: 0x9aa6b2 }),
  };
  return M;
}

function tileOf(key) { return (TEX[key] && TEX[key].userData.metres) || 1; }

function floorKey(f) {
  if (f.id === 'theatre-link' || f.kind === 'outdoor') return 'paver';
  if (f.b === 'T') return 'carpetCharcoal';
  if (f.b === 'E') return f.level === 2 ? 'tileGrey' : 'carpetYellow';
  if (f.b === 'C') return 'carpetConv';
  return 'floorPlan';
}

function roomWallKey(f) {
  if (f.kind === 'hall') return f.id === 'gallery' ? 'wallWhite' : 'wallHall';
  if (f.b === 'T') return 'wallDark';
  if (f.id === 'dht' || f.id === 'dht-upper') return 'wallTimber';
  return 'wallWhite';
}

function signedArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}

function rectRing(ax, az, bx, bz, halfW) {
  const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz) || 1;
  const nx = (-dz / L) * halfW, nz = (dx / L) * halfW;
  return [[ax + nx, az + nz], [bx + nx, bz + nz], [bx - nx, bz - nz], [ax - nx, az - nz]];
}

function segIntersect(p, p2, q, q2) {
  const r = [p2[0] - p[0], p2[1] - p[1]], s = [q2[0] - q[0], q2[1] - q[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((q[0] - p[0]) * s[1] - (q[1] - p[1]) * s[0]) / den;
  const u = ((q[0] - p[0]) * r[1] - (q[1] - p[1]) * r[0]) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? u : null;
}

export function buildWorld(venue, nav, details) {
  const M = makeMaterials();
  const E = venue.elevations;
  const storey = (l) => (l + 1 < E.length ? E[l + 1] - E[l] : 6);
  const root = new THREE.Group();
  root.name = 'plan-world';
  const levelGroups = {};
  const G = (l) => {
    if (!levelGroups[l]) { levelGroups[l] = new THREE.Group(); levelGroups[l].name = 'L' + l; root.add(levelGroups[l]); }
    return levelGroups[l];
  };
  const feats = venue.features.map(f => ({ ...f, ring: (details.rings && details.rings[f.id]) || f.ring }));
  const byLevel = {};
  for (const f of feats) (byLevel[f.level] = byLevel[f.level] || []).push(f);
  const walk = (l) => (byLevel[l] || []).filter(f => WALKABLE.has(f.kind));
  const rooms = (l) => (byLevel[l] || []).filter(f => ROOMLIKE.has(f.kind));
  const isOutdoor = (f) => f.kind === 'outdoor' || f.id === 'theatre-link';
  const footprints = feats.filter(f => f.kind === 'base');
  const node = (k) => nav.nodes[k];
  const nodeY = (k) => E[node(k).level];
  const walkableAt = (l, x, z) => walk(l).find(f => pointInRing(x, z, f.ring));
  const spanning = (l, x, z) => feats.find(f => ROOMLIKE.has(f.kind) && f.y <= E[l] + 0.5 && f.y + (f.h || 4) > E[l] + 1 && pointInRing(x, z, f.ring));

  // ---- level connectors (stairs / escalators), all approximate -------------------------------------------
  const connectors = {};            // "a|b" -> [Vector3] path at floor height (a -> b)
  const holes = {};                 // level -> [ring]  cut from that level's floors and from the ceiling below
  const flights = [];               // the stairs and escalators found on site (pipeline/08_plan_fit.py, STAIRS), drawn as measured
  const sameLevelEdges = [];
  // Across a flight, seen going up: the steps (if any) in the middle, escalators beside them. Offsets are to the right.
  const ESC = 1.2;
  const lanes = (st) => {
    const w = st.stair || 0, out = [];
    if (!w) { for (let i = 0; i < st.esc; i++) out.push((i - (st.esc - 1) / 2) * ESC); return out; }
    for (let i = 0; i < st.esc; i++) {
      const s = st.side === 'both' ? (i % 2 ? 1 : -1) : st.side === 'l' ? -1 : 1, k = st.side === 'both' ? i >> 1 : i;
      out.push(s * (w / 2 + ESC * (k + 0.5)));
    }
    return out;
  };
  for (const [a, b] of nav.edges) {
    const A = node(a), B = node(b);
    if (A.level === B.level) { sameLevelEdges.push([a, b]); continue; }
    const lo = A.level < B.level ? a : b, hi = lo === a ? b : a;
    const L = node(lo), H = node(hi), y0 = E[L.level], y1 = E[H.level], rise = y1 - y0;
    const dx = H.xz[0] - L.xz[0], dz = H.xz[1] - L.xz[1], d = Math.hypot(dx, dz);
    let pts;
    const st = (details.stairs || {})[lo + '|' + hi];
    if (st) {
      // to the foot over the lower floor, up the flight, from its head over the upper floor
      const F = new THREE.Vector3(st.foot[0], y0, st.foot[1]), T = new THREE.Vector3(st.head[0], y1, st.head[1]);
      const run = Math.hypot(T.x - F.x, T.z - F.z), ux = (T.x - F.x) / run, uz = (T.z - F.z) / run, rx = -uz, rz = ux;       // u: up the flight, r: to its right
      // (a step on the level before the first tread and after the last, so that the walk meets the flight square on;
      // lo_way, hi_way: where a filmed wall stands between a spot and its flight, the way round it)
      const way = (list, y) => (list || []).map(p => new THREE.Vector3(p[0], y, p[1]));
      pts = [new THREE.Vector3(L.xz[0], y0, L.xz[1]), ...way(st.lo_way, y0), new THREE.Vector3(F.x - ux * 0.9, y0, F.z - uz * 0.9), F,
             T, new THREE.Vector3(T.x + ux * 0.9, y1, T.z + uz * 0.9), ...way(st.hi_way, y1).reverse(), new THREE.Vector3(H.xz[0], y1, H.xz[1])];
      pts = pts.filter((p, i) => !i || p.distanceTo(pts[i - 1]) > 0.3);
      const off = lanes(st), half = (st.stair || 0) / 2;
      const lo_ = Math.min(-half, ...off.map(o => o - ESC / 2)), hi_ = Math.max(half, ...off.map(o => o + ESC / 2)), mid = (lo_ + hi_) / 2;
      flights.push({ st, F, T, run, ux, uz, rx, rz, off, lo: lo_, hi: hi_, low: L.level, high: H.level });
      const cut = Math.min(1, 3.2 / rise);      // the opening in the upper floor: over the part of the flight with less than ~3 m of headroom
      (holes[H.level] = holes[H.level] || []).push(rectRing(T.x - ux * run * cut + rx * mid, T.z - uz * run * cut + rz * mid, T.x - ux * 0.15 + rx * mid, T.z - uz * 0.15 + rz * mid, (hi_ - lo_) / 2 + 0.15));
    } else if (d >= 1.45 * rise) {
      pts = [new THREE.Vector3(L.xz[0], y0, L.xz[1]), new THREE.Vector3(H.xz[0], y1, H.xz[1])];
      const cut = Math.min(1, 3.2 / rise);      // part of the run with < ~3 m headroom under the upper slab
      const sx = H.xz[0] - dx * cut, sz = H.xz[1] - dz * cut;
      (holes[H.level] = holes[H.level] || []).push(rectRing(sx, sz, H.xz[0] - dx * 0.04, H.xz[1] - dz * 0.04, 1.7));
    } else {
      // Dog-leg stair: two flights with a half landing, starting beside the lower node.
      const flights = Math.max(2, 2 * Math.round(rise / 5.5));
      const run = (rise / flights) / Math.tan(THREE.MathUtils.degToRad(31));
      let ux = 1, uz = 0;
      if (d > 0.5) { ux = -dz / d; uz = dx / d; }
      const vx = -uz, vz = ux, w = 1.9;
      pts = [new THREE.Vector3(L.xz[0], y0, L.xz[1])];
      let px = L.xz[0], pz = L.xz[1], y = y0;
      for (let i = 0; i < flights; i++) {
        const s = i % 2 === 0 ? 1 : -1;
        const qx = px + ux * run * s, qz = pz + uz * run * s;
        y += rise / flights;
        pts.push(new THREE.Vector3(qx, y, qz));
        if (i < flights - 1) { px = qx + vx * w * (i % 2 === 0 ? 1 : -1); pz = qz + vz * w * (i % 2 === 0 ? 1 : -1); pts.push(new THREE.Vector3(px, y, pz)); }
        else { px = qx; pz = qz; }
      }
      pts.push(new THREE.Vector3(H.xz[0], y1, H.xz[1]));
      const n = pts.length;
      const P = pts[n - 3], Q = pts[n - 2];
      (holes[H.level] = holes[H.level] || []).push(rectRing(P.x, P.z, Q.x - (Q.x - P.x) * 0.05, Q.z - (Q.z - P.z) * 0.05, 1.0));
    }
    connectors[lo + '|' + hi] = pts;
    connectors[hi + '|' + lo] = pts.slice().reverse();
  }

  // ---- per-level construction ---------------------------------------------------------------------------------
  const levelsUsed = Object.keys(byLevel).map(Number).sort((a, b) => a - b);
  for (const l of levelsUsed) {
    const g = G(l), y = E[l], H = storey(l);
    const bs = new BatchSet();
    const tag = { source: 'plan', level: l };
    const cutHoles = (ring, list) => (list || []).filter(h => h.every(p => pointInRing(p[0], p[1], ring)));

    for (const f of byLevel[l]) {
      if (WALKABLE.has(f.kind)) {
        const key = floorKey(f);
        bs.get(key).poly(f.ring, f.y, tileOf(key), true, cutHoles(f.ring, holes[l]));
        bs.get('slab').poly(f.ring, f.y - 0.35, 1, false, cutHoles(f.ring, holes[l]));
        const skipCeil = isOutdoor(f) || (details.noCeiling || []).includes(f.id);
        if (!skipCeil) bs.get('ceiling').poly(f.ring, f.y + H - 0.4, tileOf('ceilWhite'), false, cutHoles(f.ring, holes[l + 1]));
      } else if (ROOMLIKE.has(f.kind)) {
        const h = f.h || (f.kind === 'room' ? 3.2 : Math.min(H, 6));
        const key = roomWallKey(f), b = bs.get(key), tl = tileOf(key === 'wallTimber' ? 'timber' : '');
        for (let i = 0; i < f.ring.length; i++) {
          const p = f.ring[i], q = f.ring[(i + 1) % f.ring.length];
          b.wall(p[0], p[1], q[0], q[1], f.y, f.y + Math.max(h, H - 0.4), tl);
        }
        bs.get(f.kind === 'hall' ? 'hallFloor' : 'roomFloor').poly(f.ring, f.y + 0.01, 1, true);
        if (f.kind === 'hall') bs.get('slab').poly(f.ring, f.y + h, 1, false);
      } else if (f.kind === 'water') bs.get('water').poly(f.ring, 0.02, 1, true);
      else if (f.kind === 'park') bs.get('park').poly(f.ring, 0.03, 1, true);
      else if (f.kind === 'site') bs.get('boulevard').poly(f.ring, 0.04, 1, true);
    }

    // Perimeter of walkable areas: open to neighbours, glass to the outside, solid elsewhere.
    const navHere = sameLevelEdges.filter(([a, b]) => node(a).level === l).map(([a, b]) => [node(a).xz, node(b).xz]);
    for (const f of walk(l)) {
      const ccw = signedArea(f.ring) > 0;
      for (let i = 0; i < f.ring.length; i++) {
        const p = f.ring[i], q = f.ring[(i + 1) % f.ring.length];
        const dx = q[0] - p[0], dz = q[1] - p[1], L = Math.hypot(dx, dz);
        if (L < 0.3) continue;
        let nx = dz / L, nz = -dx / L;                  // right-hand normal
        if (!ccw) { nx = -nx; nz = -nz; }               // -> outward
        const n = Math.max(1, Math.round(L / 3));
        let run = null;
        const flush = () => {
          if (!run || run.type === 'open') { run = null; return; }
          const a = [p[0] + dx * run.t0, p[1] + dz * run.t0], b = [p[0] + dx * run.t1, p[1] + dz * run.t1];
          // door gaps where a walking edge crosses this run
          const gaps = [];
          for (const [u, v] of navHere) { const s = segIntersect(u, v, a, b); if (s !== null) gaps.push(s); }
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const cuts = gaps.map(s => [Math.max(0, s - 2 / len), Math.min(1, s + 2 / len)]).sort((x, y2) => x[0] - y2[0]);
          let t = 0;
          const pieces = [];
          for (const [c0, c1] of cuts) { if (c0 > t) pieces.push([t, c0]); t = Math.max(t, c1); }
          if (t < 1) pieces.push([t, 1]);
          for (const [s0, s1] of pieces) {
            const a2 = [a[0] + (b[0] - a[0]) * s0, a[1] + (b[1] - a[1]) * s0], b2 = [a[0] + (b[0] - a[0]) * s1, a[1] + (b[1] - a[1]) * s1];
            emitEdge(bs, run.type, a2, b2, f, y, H);
          }
          for (const [c0, c1] of cuts) {   // door header above the gap
            const a2 = [a[0] + (b[0] - a[0]) * c0, a[1] + (b[1] - a[1]) * c0], b2 = [a[0] + (b[0] - a[0]) * c1, a[1] + (b[1] - a[1]) * c1];
            if (run.type !== 'rail') bs.get(run.type === 'glass' ? 'glass' : 'wallWhite').wall(a2[0], a2[1], b2[0], b2[1], y + 2.7, y + H - 0.4);
          }
          run = null;
        };
        for (let k = 0; k < n; k++) {
          const tm = (k + 0.5) / n, sx = p[0] + dx * tm + nx * 0.7, sz = p[1] + dz * tm + nz * 0.7;
          const other = walk(l).find(o => o !== f && pointInRing(sx, sz, o.ring));
          let type;
          if (other) type = isOutdoor(f) !== isOutdoor(other) ? 'glass' : 'open';
          else if (spanning(l, sx, sz)) type = 'open';             // the room's own wall stands here
          else if (isOutdoor(f)) type = 'rail';
          else {
            const fx = p[0] + dx * tm + nx * 4, fz = p[1] + dz * tm + nz * 4;
            type = footprints.some(b => pointInRing(fx, fz, b.ring)) && !(details.glassEdges || []).includes(f.id) ? 'solid' : 'glass';
          }
          if (run && run.type === type) run.t1 = (k + 1) / n;
          else { flush(); run = { type, t0: k / n, t1: (k + 1) / n }; }
        }
        flush();
      }
    }

    // Floors under walking edges / nodes that fall outside every plan outline (so routes never float).
    for (const [a, b] of sameLevelEdges) {
      const A = node(a), B = node(b);
      if (A.level !== l) continue;
      const mx = (A.xz[0] + B.xz[0]) / 2, mz = (A.xz[1] + B.xz[1]) / 2;
      const inA = walkableAt(l, A.xz[0], A.xz[1]), inB = walkableAt(l, B.xz[0], B.xz[1]), inM = walkableAt(l, mx, mz);
      if (inA && inB && inM) continue;
      bs.get('floorPlan').poly(rectRing(A.xz[0], A.xz[1], B.xz[0], B.xz[1], 2.2), y - 0.012, tileOf('floorPlan'), true);
    }
    for (const [k, n] of Object.entries(nav.nodes)) {
      if (n.level !== l || walkableAt(l, n.xz[0], n.xz[1])) continue;
      const r = 3.2;
      bs.get('floorPlan').poly([[n.xz[0] - r, n.xz[1] - r], [n.xz[0] + r, n.xz[1] - r], [n.xz[0] + r, n.xz[1] + r], [n.xz[0] - r, n.xz[1] + r]], y - 0.014, tileOf('floorPlan'), true);
    }
    bs.build(M, g, tag);
  }

  function emitEdge(bs, type, a, b, f, y, H) {
    const top = y + H - 0.4;
    if (type === 'solid') { bs.get('wallWhite').wall(a[0], a[1], b[0], b[1], y, top); return; }
    if (type === 'rail') {
      bs.get('glass').wall(a[0], a[1], b[0], b[1], y, y + 1.05);
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]), rot = Math.atan2(-(b[1] - a[1]), b[0] - a[0]);
      bs.get('rail').box((a[0] + b[0]) / 2, y + 1.1, (a[1] + b[1]) / 2, len, 0.06, 0.08, rot);
      return;
    }
    // glass facade with mullions and a transom
    bs.get('glass').wall(a[0], a[1], b[0], b[1], y, top);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), rot = Math.atan2(-(b[1] - a[1]), b[0] - a[0]);
    const n = Math.max(1, Math.round(len / 2.6));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      bs.get('mullion').box(a[0] + (b[0] - a[0]) * t, (y + top) / 2, a[1] + (b[1] - a[1]) * t, 0.09, top - y, 0.14, rot);
    }
    bs.get('mullion').box((a[0] + b[0]) / 2, y + 2.7, (a[1] + b[1]) / 2, len, 0.08, 0.12, rot);
    bs.get('mullion').box((a[0] + b[0]) / 2, y + 0.06, (a[1] + b[1]) / 2, len, 0.12, 0.16, rot);
  }

  // ---- stairs geometry ------------------------------------------------------------------------------------------
  {
    const bs = new BatchSet();
    const done = new Set();
    for (const [key, pts] of Object.entries(connectors)) {
      const [a, b] = key.split('|');
      if (done.has(b + '|' + a)) continue;
      done.add(key);
      const timber = (details.timberStairs || []).some(k => key.includes(k));
      if ((details.stairs || {})[key] || (details.stairs || {})[b + '|' + a]) continue;          // drawn below, as measured
      for (let i = 0; i < pts.length - 1; i++) {
        const P = pts[i], Q = pts[i + 1];
        const dx = Q.x - P.x, dz = Q.z - P.z, dy = Q.y - P.y, d = Math.hypot(dx, dz);
        if (d < 0.05) continue;
        const rot = Math.atan2(-dz, dx), width = 2.4;
        if (Math.abs(dy) < 0.02) { bs.get(timber ? 'stairTimber' : 'stair').box((P.x + Q.x) / 2, P.y - 0.1, (P.z + Q.z) / 2, d + 1.2, 0.2, width, rot); continue; }
        const steps = Math.max(2, Math.round(Math.abs(dy) / 0.17));
        for (let s = 0; s < steps; s++) {
          const t = (s + 0.5) / steps;
          bs.get(timber ? 'stairTimber' : 'stair').box(P.x + dx * t, P.y + dy * ((s + 1) / steps) - 0.09, P.z + dz * t, d / steps + 0.02, 0.18, width, rot, 1);
        }
        // glass balustrades with a handrail on both sides
        const nx = (-dz / d) * (width / 2), nz = (dx / d) * (width / 2);
        for (const s of [1, -1]) {
          const A = new THREE.Vector3(P.x + nx * s, P.y, P.z + nz * s), B = new THREE.Vector3(Q.x + nx * s, Q.y, Q.z + nz * s);
          const C = B.clone().setY(B.y + 1.0), D = A.clone().setY(A.y + 1.0);
          bs.get('glass').quad(A, B, C, D).quad(B, A, D, C);
          bs.get('rail').quad(D.clone().setY(D.y - 0.03), C.clone().setY(C.y - 0.03), C.clone().setY(C.y + 0.03), D.clone().setY(D.y + 0.03))
            .quad(C.clone().setY(C.y - 0.03), D.clone().setY(D.y - 0.03), D.clone().setY(D.y + 0.03), C.clone().setY(C.y + 0.03));
        }
      }
    }
    // The flights found on site: steps of the measured width between foot and head, the escalators beside them, a
    // landing where the plan has no floor to step off onto, and at the halls the yellow wall the stair runs along.
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    for (const f of flights) {
      const { st, F, T, run, ux, uz, rx, rz } = f, y0 = F.y, y1 = T.y, rise = y1 - y0, rot = Math.atan2(-uz, ux);
      const at = (t, o, dy = 0) => V(F.x + ux * run * t + rx * o, y0 + rise * Math.min(1, Math.max(0, t)) + dy, F.z + uz * run * t + rz * o);
      const ribbon = (key, o0, o1, t0, t1, dy0 = 0, dy1 = dy0) => {                          // a strip along the flight between two offsets
        const A = at(t0, o0, dy0), B = at(t1, o0, dy0), C = at(t1, o1, dy1), D = at(t0, o1, dy1);
        bs.get(key).quad(A, B, C, D).quad(B, A, D, C);
      };
      const mat = st.look === 'timber' ? 'stairTimber' : 'stair';
      if (st.stair) {
        const steps = Math.max(2, Math.round(rise / 0.17)), w = st.stair;
        for (let k = 0; k < steps; k++) {
          const t = (k + 0.5) / steps;
          bs.get(mat).box(F.x + ux * run * t, y0 + rise * ((k + 1) / steps) - 0.09, F.z + uz * run * t, run / steps + 0.02, 0.18, w, rot, 1);
        }
        for (const s of [-1, 1]) {                                                           // a glass balustrade with a handrail on each open side
          if (f.off.some(o => Math.sign(o) === s)) continue;
          ribbon('glass', s * w / 2, s * w / 2, 0, 1, 0, 1.0);
          ribbon('rail', s * w / 2, s * w / 2, 0, 1, 0.97, 1.03);
        }
      }
      for (const o of f.off) {                                                               // an escalator: dark steps between two glass sides, black handrails, a plate at each end
        for (const [t0, t1] of [[-1.1 / run, 0], [0, 1], [1, 1 + 1.1 / run]]) {
          ribbon('escalator', o - 0.32, o + 0.32, t0, t1, 0.02);
          for (const s of [-1, 1]) {
            ribbon('escalator', o + s * 0.42, o + s * 0.42, t0, t1, -0.7, 0.05);
            ribbon('glass', o + s * 0.42, o + s * 0.42, t0, t1, 0.05, 0.92);
            ribbon('escalator', o + s * 0.34, o + s * 0.5, t0, t1, 0.94);
          }
        }
      }
      for (const [P, lvl, dir] of [[F, f.low, -1], [T, f.high, 1]]) {                        // somewhere to stand at either end
        const q = [P.x + ux * dir * 1.5, P.z + uz * dir * 1.5];
        if (walkableAt(lvl, q[0], q[1])) continue;
        const mid = (f.lo + f.hi) / 2, len = 3.2;
        bs.get('stair').box(P.x + ux * dir * len / 2 + rx * mid, P.y - 0.13, P.z + uz * dir * len / 2 + rz * mid, len, 0.2, f.hi - f.lo + 0.6, rot);
      }
      if (st.yellow) {
        const o = st.yellow === 'l' ? f.lo - 0.25 : f.hi + 0.25, a0 = at(-0.4 / run, o), a1 = at(1 + 1.2 / run, o);
        bs.get('wallYellow').wall(a0.x, a0.z, a1.x, a1.z, y0, y1 + 3.6);
      }
    }
    // the way from a flight's head to the spot it serves, where the plan has no floor under it
    for (const [key, pts] of Object.entries(connectors)) {
      const [a, b] = key.split('|');
      if (!(details.stairs || {})[key]) continue;
      for (let i = 0; i < pts.length - 1; i++) {
        const P = pts[i], Q = pts[i + 1], lvl = E.findIndex(e => Math.abs(e - P.y) < 0.02);
        if (Math.abs(Q.y - P.y) > 0.02 || lvl < 0 || walkableAt(lvl, (P.x + Q.x) / 2, (P.z + Q.z) / 2)) continue;
        const d = Math.hypot(Q.x - P.x, Q.z - P.z);
        bs.get('stair').box((P.x + Q.x) / 2, P.y - 0.13, (P.z + Q.z) / 2, d + 1.2, 0.2, 2.4, Math.atan2(-(Q.z - P.z), Q.x - P.x));
      }
    }
    const g = new THREE.Group(); g.name = 'connectors'; root.add(g);
    bs.build(M, g, { source: 'plan' });
  }

  // ---- room doors + name signs at every routed stop ----------------------------------------------------------
  {
    const bs = new BatchSet();
    const signs = new THREE.Group(); signs.name = 'room-signs'; root.add(signs);
    // one door and one name plate per way into a room: stops that share a room, or a room's corner, do not add more
    const cand = [];
    for (const stop of Object.values(nav.stops)) {
      for (const fid of stop.features) {
        const f = feats.find(x => x.id === fid);
        if (!f || !ROOMLIKE.has(f.kind)) continue;
        for (const nk of stop.nodes) {
          const n = node(nk);
          if (!n || Math.abs(E[n.level] - f.y) > 1) continue;
          const hit = nearestOnRing(n.xz[0], n.xz[1], f.ring);
          if (hit.d <= 30) cand.push({ f, nk, hit, own: stop.features.length * stop.nodes.length });
        }
      }
    }
    cand.sort((p, q) => p.own - q.own || p.hit.d - q.hit.d);            // a room's own stop first, then stops that share it
    const kept = [];
    for (const { f, nk, hit } of cand) {
      if (kept.some(k => k.f === f && Math.hypot(k.hit.x - hit.x, k.hit.z - hit.z) < 6)) continue;
      kept.push({ f, hit });
      const rot = Math.atan2(-hit.tz, hit.tx), big = f.kind !== 'room';
      const w = big ? 3.6 : 2.0, h = big ? 3.0 : 2.4;
      const ox = hit.x + hit.nx * 0.06, oz = hit.z + hit.nz * 0.06;
      bs.get('doorTimber').box(ox, f.y + h / 2, oz, w, h, 0.12, rot, tileOf('timber'));
      bs.get('doorDark').box(ox + hit.nx * 0.05, f.y + h / 2, oz + hit.nz * 0.05, 0.05, h * 0.96, 0.05, rot);
      const label = (details.doorLabels && details.doorLabels[f.id]) || f.name;
      const tex = signTexture(label, { w: 512, h: 128, font: '600 60px Helvetica, Arial, sans-serif' });
      const sm = new THREE.Mesh(new THREE.PlaneGeometry(big ? 2.4 : 1.5, big ? 0.6 : 0.375), markApprox(new THREE.MeshBasicMaterial({ map: tex }), 0, true));
      // beside the door; at a room's corner, on the corner. Where the wall was filmed the plate hangs just in front of
      // the filmed wall (measured by pipeline/08_plan_fit.py), since the drawn front and the filmed one differ by a hand or two.
      const along = hit.t < 0.02 || hit.t > 0.98 ? 0 : w / 2 + (big ? 1.5 : 1.0);
      const out = (details.plates && details.plates[f.id + '@' + nk]) ?? 0.14;
      sm.position.set(hit.x + hit.nx * out + hit.tx * along, f.y + 2.05, hit.z + hit.nz * out + hit.tz * along);
      sm.rotation.y = Math.atan2(hit.nx, hit.nz);
      sm.userData = { source: 'plan', level: f.level };
      signs.add(sm);
    }
    const g = new THREE.Group(); g.name = 'doors'; root.add(g);
    bs.build(M, g, { source: 'plan' });
  }

  // ---- ground + far context -------------------------------------------------------------------------------------
  {
    const b = new Batch();
    b.poly([[-700, -400], [700, -400], [700, 600], [-700, 600]], -0.05, 1, true);
    const gm = b.build(M.ground, 'ground'); gm.userData = { source: 'plan' }; root.add(gm);
    const c = new Batch();
    let s = 11;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 46; i++) {            // schematic skyline across Cockle Bay and behind the venue
      const east = i < 30;
      const x = east ? 330 + rnd() * 240 : -330 + rnd() * 560, z = east ? -120 + rnd() * 520 : -320 + rnd() * 150;
      const w = 22 + rnd() * 30, h = 30 + rnd() * (east ? 150 : 70);
      c.box(x, h / 2, z, w, h, 20 + rnd() * 26, rnd() * 0.5);
    }
    const cm = c.build(M.city, 'skyline'); cm.userData = { source: 'plan' }; root.add(cm);
  }

  // Height of the plan-based ceiling over a spot, or null where there is none (outdoors, an atrium, a stair opening).
  const ceilingAt = (l, x, z) => {
    const f = walkableAt(l, x, z);
    if (!f || isOutdoor(f) || (details.noCeiling || []).includes(f.id)) return null;
    if ((holes[l + 1] || []).some(h => pointInRing(x, z, h))) return null;
    return f.y + storey(l) - 0.4;
  };
  // Where the footage was shot the plan's walls give way to the filmed ones. The scan has gaps, though, and through a gap
  // one saw the sky from inside a corridor. So each such wall is drawn once more, as if it stood 60 m further off: it
  // shows only where nothing was filmed in front of it or near behind it.
  {
    const twin = new Map(), walls = [];
    root.traverse(o => { if (o.isMesh && o.material && o.material.defines && o.material.defines.YIELD === 1 && !o.material.transparent) walls.push(o); });
    for (const o of walls) {
      if (!twin.has(o.material)) { const m = markApprox(o.material.clone(), 1); m.defines.BACKSTOP = 1; twin.set(o.material, m); }
      const b = new THREE.Mesh(o.geometry, twin.get(o.material));
      b.name = o.name + '-backstop'; b.userData = { ...o.userData }; b.renderOrder = 5; b.frustumCulled = o.frustumCulled;
      b.position.copy(o.position); b.quaternion.copy(o.quaternion); b.scale.copy(o.scale);
      o.parent.add(b);
    }
  }
  return { root, levelGroups, materials: M, connectors, feats, elevations: E, storey, walkableAt, ceilingAt };
}

export function makeSky() {
  const geo = new THREE.SphereGeometry(900, 24, 12);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 vP; void main(){ float h = normalize(vP).y; vec3 top = vec3(0.36,0.58,0.86), hor = vec3(0.86,0.91,0.95), low = vec3(0.70,0.72,0.72);
      vec3 c = h > 0.0 ? mix(hor, top, pow(h, 0.55)) : mix(hor, low, min(1.0, -h * 4.0)); gl_FragColor = vec4(c, 1.0); }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.name = 'sky'; m.renderOrder = -10; m.frustumCulled = false;
  return m;
}
