// Footage-derived geometry, stored as plain textured surfaces (see pipeline/07_surfaces.py):
//   floors   flat orthophoto tiles (5 cm / px, transparent where nothing was filmed)
//   ceilings height fields seen from below (40 cm cells) with a top-down texture
//   walls    "reliefs": for every walked stretch, the first surface to its left and right as a depth map
//            along the path (20 cm steps) with a 2.5 cm / px texture; stretches of glass are clear panes, no picture
//   overview one small photo of each level's floor (32 cm / px): on screen at once, under the tiles and from far above
//   fascia   the outline of the filmed ceiling: a band from its edge to the plan ceiling beside it
// Pieces load nearest-first around the viewer and are freed again when far away, so a phone holds only what it can see.
import * as THREE from 'three';

const MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 900);
const NEAR = MOBILE ? 110 : 170, FAR = NEAR + 45;            // m: load inside NEAR, free beyond FAR
const BUDGET = (MOBILE ? 72 : 220) * 1048576;                // texture bytes held at once
const PARALLEL = MOBILE ? 3 : 6;                             // downloads in flight
// Pictures are decoded away from the main thread where the browser does that well (no stutter as pieces arrive on a walk).
const OLD_SAFARI = /^((?!chrome|android|crios|fxios).)*safari/i.test(navigator.userAgent) && +(/Version\/(\d+)/.exec(navigator.userAgent) || [0, 0])[1] < 17;
const BITMAPS = typeof createImageBitmap === 'function' && !OLD_SAFARI && !/[?&]img=1/.test(location.search);

// Scanned walls and ceilings win the depth test against plan-based surfaces standing a little in front of them
// (0.35 m, or 6% of the distance): the plan is approximate, the scan is where things really are.
function biased(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      { float zb = min(mvPosition.z + max(0.35, -0.06 * mvPosition.z), -0.05);
        vec4 cb = projectionMatrix * vec4(mvPosition.xy, zb, 1.0);
        gl_Position.z = cb.z / cb.w * gl_Position.w; }`);
  };
  return mat;
}

const lin = (hex, a) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b, a]; };
const PANE = lin(0x9fd0e6, 0.2), BAR = lin(0x5b666e, 1);       // glass like the plan's: a faint blue pane, grey metal

export class Scan {
  constructor(scene) {
    this.group = new THREE.Group(); this.group.name = 'scan';
    scene.add(this.group);
    this.manifest = null; this.items = []; this.bins = {}; this.level = null;
    this.bytes = 0; this.busy = 0; this.triangles = 0; this.last = null;
    this.onChange = () => {};                                 // something new is on screen: redraw
    this.loader = new THREE.TextureLoader();
    this.bitmaps = BITMAPS ? new THREE.ImageBitmapLoader().setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none' }) : null;
    this.near = NEAR; this.reach = NEAR;                      // m: pieces load inside reach (0: none, the far view from above)
    this.over = false;                                        // seen from above: ceilings are not wanted
    this.extra = {};                                          // level -> [mesh]: the floor photo and the ceiling-edge band
    this.planCeiling = null;                                  // (level, x, z) -> height of the plan ceiling there, or null
    this.glassMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  }

  async init(url = 'data/scan/manifest.json') {
    try {
      const r = await fetch(url, { cache: 'no-cache' });          // small; always the current build
      if (!r.ok) return false;
      const m = await r.json();
      if (m.version !== 3) return false;
      this.base = url.replace(/[^/]+$/, '');
      this.v = m.build ? '?v=' + m.build : '';                    // a rebuild changes every file's address, so nothing stale is shown
      this.packed = m.packed === 'gzip' && typeof DecompressionStream === 'function';      // published on a host that does not compress geometry on the way out: a gzip copy lies beside each file (publish.py)
      // coverage grids (1 m cells): bit 1 scanned floor, 2 floor well inside the scan, 4 scanned ceiling, 8 near the scan
      await Promise.all(Object.values(m.coverage || {}).map(async (c) => { c.data = new Uint8Array(await this.pull(c.file)); }));
      const add = (kind, def, cx, cz, r, px) => this.items.push({ kind, def, level: def.level, cx, cz, r, bytes: px * 4 * 1.34, state: 0, mesh: null });
      for (const f of m.floors || []) add('floor', f, f.x0 + f.size / 2, f.z0 + f.size / 2, f.size * 0.71, 512 * 512);
      for (const c of m.ceils || []) add('ceil', c, c.x0 + c.size / 2, c.z0 + c.size / 2, c.size * 0.71, 256 * 256);
      for (const w of m.reliefs || []) { const b = w.bbox; add('wall', w, (b[0] + b[3]) / 2, (b[2] + b[5]) / 2, Math.hypot(b[3] - b[0], b[5] - b[2]) / 2, w.file ? (w.tw || 1024) * (w.th || 256) : 0); }
      this.manifest = m;
      return true;
    } catch (e) { console.warn('scan manifest', e); return false; }
  }

  get available() { return !!this.manifest; }

  // Where a file of the scan is fetched from, and a geometry file as bytes.
  address(file) { return this.base + file + (this.packed && file.endsWith('.bin') ? '.gz' : '') + this.v; }
  async pull(file) {
    if (this.packed) {
      try {
        const r = await fetch(this.address(file));
        if (r.ok) return await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      } catch (e) { /* the plain file below */ }
    }
    return (await fetch(this.base + file + this.v)).arrayBuffer();
  }

  // The level being walked: fetch its two geometry files once (a few hundred kB), then pieces appear as update() asks.
  async showLevel(level) {
    if (!this.manifest) return;
    this.level = level; this.last = null;
    for (const [l, list] of Object.entries(this.extra)) for (const m of list) m.visible = +l === level;
    this.photo(level);
    const need = ['ceil' + level, 'wall' + level, 'fascia' + level].filter(k => this.manifest.files[k] && !this.bins[k]);
    await Promise.all(need.map(async (k) => {
      this.bins[k] = this.pull(this.manifest.files[k]);
      this.bins[k] = await this.bins[k];
    }));
    this.fascia(level);
    this.last = null; this.onChange();
  }

  // A picture as a texture. A decoded bitmap is handed to the graphics card and then let go: it is not held twice.
  texture(url, ok, fail) {
    if (!this.bitmaps) return this.loader.load(url, ok, undefined, fail);
    this.bitmaps.load(url, (bmp) => {
      const tex = new THREE.Texture(bmp);
      tex.flipY = false; tex.needsUpdate = true;                 // already turned the right way up while decoding
      tex.onUpdate = () => { tex.onUpdate = null; if (bmp.close) bmp.close(); };
      ok(tex);
    }, undefined, fail);
  }

  // The level's floor as one small picture.
  photo(level) {
    const o = this.manifest.overview && this.manifest.overview[level];
    if (!o || o.asked) return;
    o.asked = true;
    this.texture(this.base + o.file + this.v, (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = MOBILE ? 2 : 4;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(o.w, o.h), new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
      mesh.rotation.x = -Math.PI / 2; mesh.position.set(o.x0 + o.w / 2, o.y + 0.015, o.z0 + o.h / 2);
      mesh.matrixAutoUpdate = false; mesh.updateMatrix();
      this.addExtra(level, mesh);
    });
  }

  addExtra(level, mesh) {
    mesh.userData = { level, source: 'scan' }; mesh.visible = this.level === level;
    (this.extra[level] = this.extra[level] || []).push(mesh); this.group.add(mesh); this.onChange();
  }

  // Where the filmed ceiling stops, a band joins its edge to the plan ceiling beside it: a bulkhead, not a floating rim.
  fascia(level) {
    const bin = this.bins['fascia' + level], c = this.manifest.ceils.find(x => x.level === level);
    if (!(bin instanceof ArrayBuffer) || !c || !this.planCeiling || this['f' + level]) return;
    this['f' + level] = true;
    const F = new Float32Array(bin), pos = [], col = [], k = new THREE.Color();
    for (let i = 0; i + 7 < F.length; i += 4) {
      if (Number.isNaN(F[i]) || Number.isNaN(F[i + 4])) continue;               // the end of a loop
      const ax = F[i], az = F[i + 1], bx = F[i + 4], bz = F[i + 5], ay = c.y + F[i + 2], by = c.y + F[i + 6];
      const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz) || 1;
      // the plan ceiling just outside the outline (either side is tried: the loop may run either way round)
      let top = null;
      for (const s of [1, -1]) { top = this.planCeiling(level, (ax + bx) / 2 + s * dz / L * 0.9, (az + bz) / 2 - s * dx / L * 0.9); if (top !== null) break; }
      if (top === null || Math.abs(top - (ay + by) / 2) < 0.08 || Math.abs(top - (ay + by) / 2) > 6) continue;
      pos.push(ax, ay, az, bx, by, bz, ax, top, az, bx, by, bz, bx, top, bz, ax, top, az);
      for (const j of [i, i + 4, i, i + 4, i + 4, i]) { const v = F[j + 3]; k.setRGB((v % 256) / 255, (Math.floor(v / 256) % 256) / 255, Math.floor(v / 65536) / 255, THREE.SRGBColorSpace); col.push(k.r, k.g, k.b); }
    }
    if (!pos.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(geo, biased(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
    mesh.matrixAutoUpdate = false;
    this.addExtra(level, mesh);
  }

  // Call every frame with the viewer's position: loads what is near, frees what is far. Cheap unless the viewer moved.
  update(x, z, force = false) {
    if (!this.manifest || this.level === null) return;
    const mode = this.reach + (this.over ? 'o' : '');
    if (!force && this.last && Math.hypot(x - this.last[0], z - this.last[1]) < 3 && !this.dirty && mode === this.mode) return;
    this.last = [x, z]; this.dirty = false; this.mode = mode;
    const want = [];
    for (const it of this.items) {
      const d = it.level === this.level && !(this.over && it.kind === 'ceil') ? Math.max(0, Math.hypot(it.cx - x, it.cz - z) - it.r) : Infinity;
      it.d = d;
      if (it.state === 2 && d > this.reach + 45) this.free(it);
      else if (it.state === 0 && d < this.reach) want.push(it);
    }
    want.sort((a, b) => a.d - b.d);
    this.full = false;
    for (const it of want) {
      if (this.busy >= PARALLEL) { this.dirty = true; break; }
      if (this.bytes + it.bytes > BUDGET && !this.evict(it.d)) { this.full = true; break; }
      this.load(it);
    }
  }

  // Everything near (x, z) is on screen (used by the MP4 capture, which must not shoot half-loaded scenes).
  async settle(x, z, within = NEAR) {
    for (let i = 0; i < 400; i++) {
      this.update(x, z, true);
      if (!this.busy && (this.full || !this.items.some(it => it.state === 0 && it.d < within))) return;
      await new Promise(r => setTimeout(r, 25));
    }
  }

  evict(d) {                                                   // make room by dropping the farthest loaded piece beyond d
    let far = null;
    for (const it of this.items) if (it.state === 2 && it.d > d + 20 && (!far || it.d > far.d)) far = it;
    if (far) this.free(far);
    return !!far;
  }

  free(it) {
    if (it.mesh) { this.group.remove(it.mesh); it.mesh.geometry.dispose(); it.mesh.material.map.dispose(); it.mesh.material.dispose(); }
    if (it.glass) { this.group.remove(it.glass); it.glass.geometry.dispose(); }
    if (it.state === 2) this.triangles -= it.tris;
    it.mesh = it.glass = null; it.state = 0; this.bytes -= it.bytes;
  }

  load(it) {
    const bin = it.kind === 'floor' ? null : this.bins[it.kind + it.level];
    if (it.kind !== 'floor' && !(bin instanceof ArrayBuffer)) return;       // geometry file still on its way
    it.state = 1; this.busy++; this.bytes += it.bytes;
    const done = () => { this.busy--; this.dirty = true; this.onChange(); };
    const build = (tex) => {
      if (it.state !== 1) { if (tex) { if (tex.image && tex.image.close) tex.image.close(); tex.dispose(); } return done(); }
      it.tris = 0;
      if (tex) {
        tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = (it.kind === 'floor' ? 8 : 4) / (MOBILE ? 2 : 1);      // a phone's small screen does not show the difference, its GPU feels it
        const geo = it.kind === 'floor' ? this.floorGeo(it.def) : it.kind === 'ceil' ? this.ceilGeo(it.def, bin) : this.wallGeo(it.def, bin);
        let mat;
        if (it.kind === 'floor') mat = new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
        else mat = biased(new THREE.MeshBasicMaterial({ map: tex, side: THREE.FrontSide, alphaTest: it.kind === 'ceil' ? 0.5 : 0 }));
        const mesh = new THREE.Mesh(geo, mat);
        if (it.kind === 'floor') { mesh.rotation.x = -Math.PI / 2; mesh.position.set(it.cx, it.def.y + 0.03, it.cz); }
        if (it.kind === 'wall') { const b = it.def.bbox; mesh.position.set(b[0], b[1], b[2]); mesh.scale.set(b[3] - b[0], b[4] - b[1], b[5] - b[2]); }
        mesh.matrixAutoUpdate = false; mesh.updateMatrix();
        mesh.userData = { level: it.level, source: 'scan' };
        it.tris += geo.index ? geo.index.count / 3 : 2;
        it.mesh = mesh; this.group.add(mesh);
      }
      const panes = it.kind === 'wall' ? this.glassGeo(it.def, bin) : null;
      if (panes) {
        it.glass = new THREE.Mesh(panes, this.glassMat);
        it.glass.matrixAutoUpdate = false; it.glass.userData = { level: it.level, source: 'scan' };
        it.tris += panes.attributes.position.count / 3; this.group.add(it.glass);
      }
      this.triangles += it.tris; it.state = 2;
      done();
    };
    if (!it.def.file) return build(null);                                   // a piece that is all glass: nothing to fetch
    this.texture(this.base + it.def.file + this.v, build, () => { it.state = 3; this.bytes -= it.bytes; done(); });
  }

  floorGeo(f) { return new THREE.PlaneGeometry(f.size, f.size); }

  ceilGeo(c, bin) {
    const n = c.n, m = n + 1, H = new Uint8Array(bin, c.off, m * m);
    const pos = new Float32Array(m * m * 3), uv = new Float32Array(m * m * 2), idx = [];
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
      const k = j * m + i;
      pos[k * 3] = c.x0 + (i + 0.5) * c.cell; pos[k * 3 + 1] = c.y + c.h0 + H[k] * c.hstep; pos[k * 3 + 2] = c.z0 + (j + 0.5) * c.cell;
      uv[k * 2] = (i + 0.5) / n; uv[k * 2 + 1] = 1 - (j + 0.5) / n;
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = j * m + i, b = a + 1, d = a + m, e = d + 1;
      const lo = Math.min(H[a], H[b], H[d], H[e]), hi = Math.max(H[a], H[b], H[d], H[e]);
      if (lo === 0 || (hi - lo) * c.hstep > 1.5) continue;        // a tall step between two ceilings is left open, not draped
      idx.push(a, b, d, b, e, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    return geo;
  }

  wallGeo(w, bin) {
    const nu = w.nu, nv = w.nv, P = new Uint16Array(bin, w.off, nu * nv * 3), Q = new Uint8Array(bin, w.off + nu * nv * 6, (nu - 1) * (nv - 1));
    const uv = new Float32Array(nu * nv * 2), idx = [];
    const u0 = w.u0 || 0, du = w.un ? 1 / w.un : w.du;         // the picture spans steps u0 .. u0 + un
    for (let i = 0; i < nu; i++) for (let r = 0; r < nv; r++) {
      const k = i * nv + r;
      uv[k * 2] = (i - u0) * du; uv[k * 2 + 1] = r / (nv - 1);   // texture: along the path, floor to top
    }
    const flip = (w.side || 1) > 0;                            // faces the walked line it was seen from
    for (let i = 0; i < nu - 1; i++) for (let r = 0; r < nv - 1; r++) {
      if (Q[i * (nv - 1) + r] !== 1) continue;                 // 0 nothing, 1 wall, 2 glass
      const a = i * nv + r, b = a + nv, c = a + 1, d = b + 1;
      if (flip) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3, true));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.boundingBox = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0.5, 0.5, 0.5), 0.87);
    return geo;
  }

  // The stretches of a wall that are glass. A video never shows the pane, only what is behind it and what is mirrored in
  // it, so there is no picture to put there: a clear pane with posts, a rail at the floor and one at head height.
  glassGeo(w, bin) {
    const nu = w.nu, nv = w.nv, P = new Uint16Array(bin, w.off, nu * nv * 3), Q = new Uint8Array(bin, w.off + nu * nv * 6, (nu - 1) * (nv - 1));
    const b = w.bbox, sx = (b[3] - b[0]) / 65535, sy = (b[4] - b[1]) / 65535, sz = (b[5] - b[2]) / 65535;
    const at = (i, r) => { const k = (i * nv + r) * 3; return [b[0] + P[k] * sx, b[1] + P[k + 1] * sy, b[2] + P[k + 2] * sz]; };
    const pos = [], col = [];
    const quad = (A, B, C, D, c) => { pos.push(...A, ...B, ...C, ...B, ...D, ...C); for (let k = 0; k < 6; k++) col.push(...c); };     // A B along the floor, C D above them
    const up = (p, h) => [p[0], p[1] + h, p[2]];
    const post = (A, C, to) => {                               // 9 cm wide, from the station at A towards `to`
      const dx = to[0] - A[0], dz = to[2] - A[2], L = Math.hypot(dx, dz) || 1, ox = dx / L * 0.09, oz = dz / L * 0.09;
      quad(A, [A[0] + ox, A[1], A[2] + oz], C, [C[0] + ox, C[1], C[2] + oz], BAR);
    };
    for (let i = 0; i < nu - 1;) {
      if (Q[i * (nv - 1)] !== 2) { i++; continue; }
      let j = i; while (j < nu - 1 && Q[j * (nv - 1)] === 2) j++;               // steps i .. j - 1 are one glass front
      let run = 0, next = 0;
      for (let k = i; k < j; k++) {
        const A = at(k, 0), B = at(k + 1, 0), C = at(k, nv - 1), D = at(k + 1, nv - 1);
        quad(A, B, C, D, PANE);
        quad(A, B, up(A, 0.12), up(B, 0.12), BAR);
        if (C[1] - A[1] > 3.1 && D[1] - B[1] > 3.1) quad(up(A, 2.66), up(B, 2.66), up(A, 2.74), up(B, 2.74), BAR);
        quad(up(C, -0.1), up(D, -0.1), C, D, BAR);
        if (run >= next) { post(A, C, B); next = run + 2.4; }
        run += Math.hypot(B[0] - A[0], B[2] - A[2]);
      }
      post(at(j, 0), at(j, nv - 1), at(j - 1, 0));
      i = j;
    }
    if (!pos.length) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    geo.computeBoundingSphere();
    return geo;
  }

  setViewport() {}

  // Coverage lookup: was this spot reconstructed from the footage?
  covered(level, x, z) {
    const c = this.manifest && this.manifest.coverage && this.manifest.coverage[level];
    if (!c || !c.data) return false;
    const i = Math.floor((x - c.x0) / c.cell), j = Math.floor((z - c.z0) / c.cell);
    if (i < 0 || j < 0 || i >= c.w || j >= c.h) return false;
    return (c.data[j * c.w + i] & 1) === 1;
  }

  // Does a filmed wall stand between two spots on a level? (no, as far as is known, while that level's walls are not loaded)
  wallsKnown(level) { return this.bins['wall' + level] instanceof ArrayBuffer || !(this.manifest && this.manifest.files['wall' + level]); }
  wallBetween(level, ax, az, bx, bz) {
    const bin = this.bins['wall' + level];
    if (!(bin instanceof ArrayBuffer)) return false;
    const rx = bx - ax, rz = bz - az;
    for (const w of this.manifest.reliefs) {
      if (w.level !== level || w.kind !== 'wall') continue;
      const b = w.bbox, nu = w.nu, nv = w.nv, P = new Uint16Array(bin, w.off, nu * nv * 3), Q = new Uint8Array(bin, w.off + nu * nv * 6, (nu - 1) * (nv - 1));
      const sx = (b[3] - b[0]) / 65535, sz = (b[5] - b[2]) / 65535;
      for (let i = 0; i < nu - 1; i++) {
        let any = 0;
        for (let r = 0; r < nv - 1; r++) any |= Q[i * (nv - 1) + r];
        if (!any) continue;                                    // a gap in the wall
        const k = i * nv * 3, n = k + nv * 3, x0 = b[0] + P[k] * sx, z0 = b[2] + P[k + 2] * sz, tx = b[0] + P[n] * sx - x0, tz = b[2] + P[n + 2] * sz - z0;
        const den = rx * tz - rz * tx;
        if (Math.abs(den) < 1e-9) continue;
        const u = ((x0 - ax) * tz - (z0 - az) * tx) / den, v = ((x0 - ax) * rz - (z0 - az) * rx) / den;
        if (u > 0 && u < 1 && v >= 0 && v <= 1) return true;
      }
    }
    return false;
  }

  // Coverage as a texture for the plan materials: R = on or near scanned floor, G = scanned ceiling, B = scanned floor.
  coverTexture(level) {
    const c = this.manifest && this.manifest.coverage && this.manifest.coverage[level];
    if (!c || !c.data) return null;
    if (!c.tex) {
      const d = new Uint8Array(c.w * c.h * 4);
      for (let k = 0; k < c.w * c.h; k++) {
        const b = c.data[k];
        d[k * 4] = b & 8 ? 255 : 0; d[k * 4 + 1] = b & 4 ? 255 : 0; d[k * 4 + 2] = b & 1 ? 255 : 0; d[k * 4 + 3] = 255;
      }
      c.tex = new THREE.DataTexture(d, c.w, c.h, THREE.RGBAFormat);
      c.tex.magFilter = c.tex.minFilter = THREE.NearestFilter; c.tex.needsUpdate = true;
    }
    return { tex: c.tex, rect: new THREE.Vector4(c.x0, c.z0, 1 / (c.w * c.cell), 1 / (c.h * c.cell)) };
  }
}
