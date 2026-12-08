// Recognisable details modelled from the walkthrough frames (not from the plans): red theatre ceiling,
// black canopy over the outdoor link, numbered timber registration desks, carpet changes, Parkside portals.
// Positions come from data/details.json, which the pipeline fills from the aligned reconstruction.
import * as THREE from 'three';
import { Batch, BatchSet } from './batch.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TEX, signTexture, numeralTexture } from './textures.js';

function mats() {
  const L = (o) => new THREE.MeshLambertMaterial(o);
  const B = (o) => new THREE.MeshBasicMaterial(o);
  return {
    timber: L({ map: TEX.timber, side: THREE.DoubleSide }), timberFloor: L({ map: TEX.timber, color: 0xb9a48f }),
    carpetYellow: L({ map: TEX.carpetYellow }), tileGrey: L({ map: TEX.tileGrey }), carpetConv: L({ map: TEX.carpetConv }),
    slat: B({ map: TEX.slat, side: THREE.DoubleSide }), white: L({ color: 0xf0efea }), light: B({ color: 0xfff6e0 }),
    concrete: L({ map: TEX.concrete }), black: L({ color: 0x1b1c1f, side: THREE.DoubleSide }), steel: L({ color: 0x2a2c30 }),
    red: L({ color: 0xc8161d, side: THREE.DoubleSide }), redCeil: B({ map: TEX.redCeil, side: THREE.DoubleSide }),
    redGlow: B({ color: 0xff2a2a }), counter: L({ color: 0x66727a }), dark: L({ color: 0x24262a, side: THREE.DoubleSide }),
    railTimber: L({ color: 0x8c3f2c }), bars: L({ color: 0x1d1f22, transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
    stone: L({ color: 0xe6e1d6 }), palm: L({ color: 0x3f7d3a, side: THREE.DoubleSide }), trunk: L({ color: 0x6f5a45 }),
    screen: B({ color: 0x2b3fae }), green: L({ color: 0x7fbf2f }), ceilBlack: B({ color: 0x141416, side: THREE.DoubleSide }),
    paver: L({ map: TEX.paver }), glassDark: L({ color: 0x30404a, transparent: true, opacity: 0.45, side: THREE.DoubleSide }),
  };
}

function plane(w, h, tex, { transparent = false } = {}) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent, side: THREE.DoubleSide }));
  m.userData.sign = true;                                   // small and one of a kind: drawn only from nearby (see main.js)
  return m;
}

// yaw so that a PlaneGeometry (facing +Z) faces direction (nx, nz)
const faceYaw = (nx, nz) => Math.atan2(nx, nz);

export function buildDetails(world, D) {
  const root = new THREE.Group(); root.name = 'frame-details';
  const M = mats();
  const bs = new BatchSet();
  const add = (mesh, level) => { mesh.userData = { source: 'frames', level }; root.add(mesh); return mesh; };
  const tile = (k) => (TEX[k] && TEX[k].userData.metres) || 1;

  // ---- Exhibition concourse, Level 2: carpet change, timber desks 1-4, columns --------------------------------
  const C = D.concourse;
  if (C) {
    const y = C.y;
    for (const ring of C.carpet || []) bs.get('carpetYellow').poly(ring, y + 0.015, tile('carpetYellow'), true);
    for (const ring of C.tile || []) bs.get('tileGrey').poly(ring, y + 0.012, tile('tileGrey'), true);
    for (const d of C.desks || []) {
      const w = d.w || 17, zw = d.zWall, s = d.side || 1;        // s=+1: desk faces +Z (concourse on the +Z side)
      const x0 = d.x - w / 2, x1 = d.x + w / 2, H = d.h || 4.3;
      bs.get('timber').wall(x0, zw, x1, zw, y, y + H, tile('timber'));
      // return walls of the alcove
      bs.get('timber').wall(x0, zw, x0, zw + s * 1.2, y, y + H, tile('timber')).wall(x1, zw, x1, zw + s * 1.2, y, y + H, tile('timber'));
      // timber floor in front of the wall, then the long counter with white banding
      const zc = zw + s * (d.counter || 3.6);
      bs.get('timberFloor').poly([[x0, zw], [x1, zw], [x1, zc + s * 1.0], [x0, zc + s * 1.0]], y + 0.02, tile('timber'), true);
      const cl = w * 0.66, cx = d.x + (d.counterShift || 1.2);
      bs.get('timber').box(cx, y + 0.55, zc, cl, 1.1, 0.85, 0, tile('timber'));
      for (let i = 0; i < 5; i++) bs.get('white').box(cx, y + 0.16 + i * 0.2, zc + s * 0.44, cl, 0.035, 0.03);
      bs.get('white').box(cx + cl / 2 + 1.0, y + 0.55, zc, 1.6, 1.1, 0.85);            // white end counter
      // slatted timber ceiling with long warm light lines
      const zs0 = zw, zs1 = zw + s * (d.slatDepth || 9), ys = y + (d.slatH || 3.75);
      bs.get('slat').poly([[x0 - 2, zs0], [x1 + 2, zs0], [x1 + 2, zs1], [x0 - 2, zs1]], ys, tile('slat'), false);
      for (let i = 0; i < 4; i++) {
        const zz = zw + s * (1.6 + i * 2.1), bow = 0.5 + i * 0.25, n = 10;
        for (let k = 0; k < n; k++) {
          const t0 = k / n, t1 = (k + 1) / n, xa = x0 - 1 + (w + 2) * t0, xb = x0 - 1 + (w + 2) * t1;
          const za = zz + s * bow * Math.sin(Math.PI * t0), zb = zz + s * bow * Math.sin(Math.PI * t1);
          bs.get('light').box((xa + xb) / 2, ys - 0.03, (za + zb) / 2, Math.hypot(xb - xa, zb - za) + 0.02, 0.03, 0.07, Math.atan2(-(zb - za), xb - xa));
        }
      }
      // big back-lit numeral on the timber wall
      const num = plane(1.9, 2.4, numeralTexture(String(d.n), d.glow === false ? { fg: '#33312f', glow: 'rgba(0,0,0,0)' } : undefined), { transparent: true });
      num.position.set(d.x + (d.numShift !== undefined ? d.numShift : -w / 2 + 3.2) * 1, y + 2.35, zw + s * 0.06);
      num.rotation.y = faceYaw(0, s);
      add(num, 2);
      if (d.screen) {
        const sc = plane(2.0, 0.9, signTexture(d.screen, { bg: '#2437a8', w: 512, h: 230, font: '700 64px Helvetica, Arial, sans-serif', align: 'center' }));
        sc.position.set(d.x - w / 2 + 3.0, y + 3.1, zw + s * 4.6); sc.rotation.y = faceYaw(d.screenFace || -1, 0.0001);
        add(sc, 2);
      }
    }
    for (const c of C.columns || []) bs.get('concrete').cylinder(c[0], y, c[1], c[2] || 0.45, C.columnH || 4.6, 16, tile('concrete'));
  }

  // ---- red theatre foyer, Level 2 ---------------------------------------------------------------------------------
  // The ceiling is the underside of the seating rake: low at the curved auditorium wall, rising toward the glass.
  // T.wall / T.outer are matching polylines (auditorium wall, outer edge of the red ceiling); T.profile is the measured
  // ceiling height against distance from the wall.
  const T = D.theatre;
  if (T) {
    const y = T.y, prof = T.profile;
    const hOf = (d) => {
      if (d <= prof[0][0]) return prof[0][1];
      for (let i = 1; i < prof.length; i++) if (d <= prof[i][0]) { const [d0, h0] = prof[i - 1], [d1, h1] = prof[i]; return h0 + (h1 - h0) * (d - d0) / (d1 - d0); }
      return prof[prof.length - 1][1];
    };
    // stations every ~1.7 m along the wall
    const st = [];
    let acc = 0;
    for (let i = 0; i < T.wall.length - 1; i++) {
      const a = T.wall[i], b = T.wall[i + 1], oa = T.outer[i], ob = T.outer[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(L / 1.7));
      for (let k = (i ? 1 : 0); k <= n; k++) {
        const t = k / n, w = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], o = [oa[0] + (ob[0] - oa[0]) * t, oa[1] + (ob[1] - oa[1]) * t];
        const len = Math.hypot(o[0] - w[0], o[1] - w[1]);
        st.push({ w, len, dir: [(o[0] - w[0]) / len, (o[1] - w[1]) / len], s: acc + L * t });
      }
      acc += L;
    }
    const rows = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 20, 26];
    const at = (S, d) => { const dd = Math.min(d, S.len); return new THREE.Vector3(S.w[0] + S.dir[0] * dd, y + hOf(dd), S.w[1] + S.dir[1] * dd); };
    {
      const b = new Batch(), tm = tile('redCeil');
      for (let i = 0; i < st.length - 1; i++) for (let j = 0; j < rows.length - 1; j++) {
        if (rows[j] >= Math.max(st[i].len, st[i + 1].len)) break;
        const A = at(st[i], rows[j]), B = at(st[i + 1], rows[j]), C = at(st[i + 1], rows[j + 1]), Dd = at(st[i], rows[j + 1]);
        const u0 = st[i].s / tm, u1 = st[i + 1].s / tm, v0 = rows[j] / 6, v1 = rows[j + 1] / 6;      // battens run from the wall outward
        b.quad(A, B, C, Dd, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
      }
      add(b.build(M.redCeil, 'red-ceiling'), 2);
    }
    // light lines under the battens: white every T.lights metres, red glow in between
    const every = T.lights || 3.4;
    let next = every / 2, kk = 0;
    for (const S of st) {
      if (S.s < next) continue;
      next += every / 2; kk++;
      const mat = kk % 2 ? 'light' : 'redGlow', wd = kk % 2 ? 0.1 : 0.07;
      for (let j = 0; j < rows.length - 1; j++) {
        const d0 = Math.max(0.6, rows[j]), d1 = Math.min(rows[j + 1], S.len - 0.4);
        if (d1 - d0 < 0.3) continue;
        const A = at(S, d0), B = at(S, d1), len = A.distanceTo(B);
        const m = new THREE.Mesh(new THREE.BoxGeometry(len, 0.04, wd), M[mat]);
        m.position.copy(A).lerp(B, 0.5); m.position.y -= 0.1;
        m.rotation.order = 'YZX';
        m.rotation.y = Math.atan2(-(B.z - A.z), B.x - A.x); m.rotation.z = Math.atan2(B.y - A.y, Math.hypot(B.x - A.x, B.z - A.z));
        add(m, 2);
      }
    }
    // the curved red wall itself, and the black fascia where the red ceiling stops
    for (let i = 0; i < st.length - 1; i++) {
      bs.get('red').wall(st[i].w[0], st[i].w[1], st[i + 1].w[0], st[i + 1].w[1], y, y + hOf(0) + 0.05);
      if (T.fascia) {
        const A = at(st[i], 1e9), B = at(st[i + 1], 1e9);
        bs.get('black').wall(A.x, A.z, B.x, B.z, y + T.fascia, Math.max(A.y, B.y) + 0.05);
      }
    }
    for (const w of T.redWalls || []) bs.get('red').wall(w[0], w[1], w[2], w[3], y, y + (w[4] || 4.2));
    for (const w of T.darkWalls || []) bs.get('black').wall(w[0], w[1], w[2], w[3], y + (w[5] || 0), y + (w[4] || 4.2));
    const hNear = (x, z) => { let best = 1e9, h = 6; for (const S of st) { const dx = x - S.w[0], dz = z - S.w[1], d = Math.hypot(dx, dz); if (d < best) { best = d; h = hOf(Math.max(0, dx * S.dir[0] + dz * S.dir[1])); } } return h; };
    for (const c of T.columns || []) bs.get('concrete').cylinder(c[0], y, c[1], c[2] || 0.5, hNear(c[0], c[1]) + 0.1, 16, tile('concrete'));
    for (const d of T.doors || []) {                              // hanging door markers 1-4 and the dark door recess behind
      const sign = plane(0.62, 0.78, signTexture(String(d.n), { bg: '#17181b', w: 128, h: 160, font: '700 110px Helvetica, Arial, sans-serif', align: 'center' }));
      sign.position.set(d.x, y + 2.55, d.z); sign.rotation.y = faceYaw(d.face[0], d.face[1]);
      add(sign, 2);
      const back = sign.clone(); back.rotation.y += Math.PI; back.position.x -= d.face[0] * 0.02; back.position.z -= d.face[1] * 0.02; add(back, 2);
      if (d.recess) bs.get('dark').box(d.recess[0], y + 1.25, d.recess[1], 2.6, 2.5, 0.5, d.recess[2] || 0);
    }
    for (const c of T.counters || []) {                           // black bar counters with blue menu screens over them
      for (let i = 0; i < c.line.length - 1; i++) {
        const a = c.line[i], b2 = c.line[i + 1], len = Math.hypot(b2[0] - a[0], b2[1] - a[1]), rot = Math.atan2(-(b2[1] - a[1]), b2[0] - a[0]);
        const mx = (a[0] + b2[0]) / 2, mz = (a[1] + b2[1]) / 2, nx = -(b2[1] - a[1]) / len * (c.side || 1), nz = (b2[0] - a[0]) / len * (c.side || 1);
        bs.get('black').box(mx, y + 0.55, mz, len, 1.1, 0.8, rot);
        bs.get('dark').box(mx + nx * 2.6, y + 1.6, mz + nz * 2.6, len, 3.2, 0.2, rot);                 // back wall of the bar
        bs.get('black').box(mx + nx * 1.2, y + 3.1, mz + nz * 1.2, len, 0.5, 3.2, rot);                // low black soffit
        const n = Math.max(1, Math.round(len / 4));
        for (let k = 0; k < n; k++) { const t = (k + 0.5) / n; bs.get('screen').box(a[0] + (b2[0] - a[0]) * t + nx * 0.6, y + 2.5, a[1] + (b2[1] - a[1]) * t + nz * 0.6, 1.1, 0.62, 0.06, rot); }
      }
    }
    const m = T.merch;
    if (m) {
      bs.get('counter').box(m.x, y + 0.55, m.z, m.w, 1.1, 0.9, m.rot);
      const sg = plane(4.2, 0.62, signTexture('Merchandise', { bg: '#4b5257', w: 768, h: 112, font: '700 84px Helvetica, Arial, sans-serif' }));
      sg.position.set(m.x - Math.sin(m.rot) * 0.5 * m.side, y + 2.6, m.z - Math.cos(m.rot) * 0.5 * m.side);
      sg.rotation.y = m.rot + (m.side > 0 ? 0 : Math.PI);
      add(sg, 2);
    }
  }

  // ---- black canopy over the outdoor link -----------------------------------------------------------------------
  const K = D.canopy;
  if (K) {
    const y = K.y, [ax, az] = K.from, [bx, bz] = K.to;
    const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L, nx = -uz, nz = ux;
    const rot = Math.atan2(-dz, dx), half = K.width / 2, top = K.height || 3.7;
    if (K.floor) bs.get('paver').poly(K.floor, y + 0.012, tile('paver'), true);
    const n = Math.max(2, Math.round(L / (K.bay || 5.5)));
    for (let i = 0; i <= n; i++) {
      const px = ax + dx * (i / n), pz = az + dz * (i / n);
      for (const s of [1, -1]) bs.get('steel').box(px + nx * half * s, y + top / 2, pz + nz * half * s, 0.28, top, 0.28, rot);
      bs.get('steel').box(px, y + top + 0.14, pz, 0.3, 0.3, K.width + 0.3, rot);
    }
    bs.get('black').box((ax + bx) / 2, y + top + 0.42, (az + bz) / 2, L + 1.2, 0.26, K.width + 1.4, rot);
    for (const s of K.rails || [1, -1]) {                          // balustrade: dark bars + red timber handrail
      const o = half - 0.35;
      bs.get('bars').wall(ax + nx * o * s, az + nz * o * s, bx + nx * o * s, bz + nz * o * s, y, y + 1.05);
      bs.get('railTimber').box((ax + bx) / 2 + nx * o * s, y + 1.1, (az + bz) / 2 + nz * o * s, L, 0.1, 0.16, rot);
    }
    for (const p of K.palms || []) {
      bs.get('trunk').cylinder(p[0], y - 6, p[1], 0.22, 6 + (p[2] || 3), 8);
      for (let k = 0; k < 9; k++) {
        const a = (k / 9) * Math.PI * 2, r = 2.6, yt = y + (p[2] || 3);
        const A = new THREE.Vector3(p[0], yt, p[1]);
        const Bp = new THREE.Vector3(p[0] + Math.cos(a) * r, yt - 0.9, p[1] + Math.sin(a) * r);
        const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(0.45);
        const mid = A.clone().lerp(Bp, 0.5).setY(yt + 0.5);
        bs.get('palm').quad(A, mid.clone().add(side), Bp, mid.clone().sub(side));
      }
    }
    const P = K.portal;
    if (P) {                                                       // pale stone portal into the Exhibition Centre
      const pr = Math.atan2(-P.t[1], P.t[0]);
      const pd = P.d || 1.3;
      for (const s of [1, -1]) bs.get('stone').box(P.x + P.t[0] * (P.w / 2) * s, y + P.h / 2, P.z + P.t[1] * (P.w / 2) * s, 0.5, P.h, pd, pr);
      bs.get('stone').box(P.x, y + P.h + 0.25, P.z, P.w + 0.5, 0.5, pd, pr);
    }
  }

  // ---- Parkside Ballroom timber portals -------------------------------------------------------------------------
  for (const p of D.parkside || []) {
    const y = p.y, [nx, nz] = p.n, tx = -nz, tz = nx, rot = Math.atan2(-tz, tx), w = p.w || 6.4, h = p.h || 3.5;
    const at = (a, b) => [p.x + tx * a + nx * b, p.z + tz * a + nz * b];
    const r = p.recess || 1.6;                                                // timber-lined recess set into the white wall
    let q = at(0, -r / 2 + 0.06);
    bs.get('timber').box(q[0], y + h - 0.45, q[1], w, 0.9, r + 0.12, rot, tile('timber'));           // deep lintel
    for (const s of [1, -1]) { q = at((w / 2 - 0.2) * s, -r / 2 + 0.06); bs.get('timber').box(q[0], y + h / 2, q[1], 0.4, h, r + 0.12, rot, tile('timber')); }
    q = at(0, -r); bs.get('timber').box(q[0], y + (h - 0.9) / 2, q[1], w - 0.8, h - 0.9, 0.08, rot, tile('timber'));   // door leaves
    for (const s of [-1.5, 0, 1.5]) { q = at(s, -r + 0.06); bs.get('dark').box(q[0], y + 1.3, q[1], 0.04, 2.6, 0.04, rot); }
    q = at(0, -r / 2); bs.get('timberFloor').box(q[0], y + 0.02, q[1], w - 0.8, 0.03, r, rot, tile('timber'));
    const sg = plane(1.7, 0.66, signTexture(['Parkside', 'Ballroom  ' + p.num], { bg: '#3d4247', w: 420, h: 164, font: '500 58px Helvetica, Arial, sans-serif' }));
    q = at(-w / 2 + 1.0, 0.14); sg.position.set(q[0], y + h - 0.42, q[1]); sg.rotation.y = faceYaw(nx, nz); add(sg, 2);
    const sc = plane(0.95, 1.6, signTexture(['Parkside ' + p.num, 'NeurIPS 2026'], { bg: '#182a66', w: 240, h: 400, font: '600 34px Helvetica, Arial, sans-serif' }));
    q = at(-w / 2 - 1.6, 0.07); sc.position.set(q[0], y + 1.75, q[1]); sc.rotation.y = faceYaw(nx, nz); add(sc, 2);
  }

  // ---- overhead way-finding signs, level totems, misc ------------------------------------------------------------
  for (const s of D.signs || []) {
    const lines = Array.isArray(s.text) ? s.text : [s.text];
    const m = plane(s.w, s.h, signTexture(lines, { bg: s.bg || '#2c3136', w: 1024, h: Math.round(1024 * s.h / s.w), font: `600 ${s.px || 64}px Helvetica, Arial, sans-serif`, accent: s.accent }));
    m.position.set(s.x, s.y, s.z); m.rotation.y = faceYaw(s.n[0], s.n[1]);
    add(m, s.level);
    // readable from behind too (a double-sided plane would show the text mirrored)
    const back = m.clone(); back.material = m.material.clone(); back.material.side = THREE.FrontSide; m.material.side = THREE.FrontSide;
    back.rotation.y += Math.PI; back.position.x -= s.n[0] * 0.03; back.position.z -= s.n[1] * 0.03; add(back, s.level);
    if (s.hang) bs.get('steel').box(s.x, s.y + s.h / 2 + s.hang / 2, s.z, 0.04, s.hang, 0.04);
  }
  for (const t of D.totems || []) {
    bs.get('dark').box(t.x, t.y + 1.3, t.z, 0.95, 2.6, 0.28, t.rot || 0);
    bs.get('green').box(t.x, t.y + 1.3, t.z, 0.1, 2.6, 0.3, t.rot || 0);
    const m = plane(0.5, 0.62, numeralTexture(String(t.n), { fg: '#9fdc3a', glow: 'rgba(0,0,0,0)' }), { transparent: true });
    m.position.set(t.x + Math.sin(t.rot || 0) * 0.16, t.y + 2.15, t.z + Math.cos(t.rot || 0) * 0.16); m.rotation.y = t.rot || 0; add(m, t.level);
  }
  for (const c of D.columns || []) bs.get('concrete').cylinder(c[0], c[3], c[1], c[2] || 0.45, c[4] || 4.6, 16, tile('concrete'));
  for (const g of D.crossLights || []) {                          // The Gallery: black soffit with X-shaped light fittings
    bs.get('ceilBlack').poly(g.ring, g.y, 1, false);
    for (const c of g.at) for (const r of [Math.PI / 4, -Math.PI / 4]) bs.get('light').box(c[0], g.y - 0.06, c[1], 3.2, 0.05, 0.12, r);
  }
  for (const f of D.floors || []) bs.get(f.mat).poly(f.ring, f.y, tile(f.mat), true);
  for (const b of D.boxes || []) bs.get(b.mat).box(b.x, b.y, b.z, b.sx, b.sy, b.sz, b.rot || 0, tile(b.mat));
  for (const w of D.walls || []) bs.get(w.mat).wall(w.a[0], w.a[1], w.b[0], w.b[1], w.y0, w.y1, tile(w.mat));

  bs.build(M, root, { source: 'frames' });
  compact(root);
  return root;
}

// Hundreds of small things (columns, bars, door frames, desks) share a few materials: draw each material once.
function compact(root) {
  root.updateMatrixWorld(true);
  const by = new Map();
  for (const o of root.children) {
    const g = o.geometry, m = o.material;
    if (!o.isMesh || o.children.length || !o.visible || o.renderOrder !== 0 || Array.isArray(m) || m.transparent) continue;
    if (!g.attributes.position || !g.attributes.normal || !g.attributes.uv || o.matrixWorld.determinant() < 0) continue;
    const key = m.uuid + (g.index ? '|i' : '|n');
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(o);
  }
  for (const list of by.values()) {
    if (list.length < 2) continue;
    const geos = list.map(o => {
      const g = o.geometry.clone();
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
      return g.applyMatrix4(o.matrixWorld);
    });
    const merged = mergeGeometries(geos, false);
    geos.forEach(g => g.dispose());
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, list[0].material);
    mesh.userData = { source: 'frames' };
    for (const o of list) root.remove(o);
    root.add(mesh);
  }
}
