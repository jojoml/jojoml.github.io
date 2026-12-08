// Tiny geometry batcher: accumulate quads / boxes / polygons, emit one mesh per material.
import * as THREE from 'three';

export class Batch {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.idx = []; }

  get empty() { return this.idx.length === 0; }

  // Four corners in order (counter-clockwise seen from the front). uvs optional [[u,v] x4].
  quad(a, b, c, d, uvs = null) {
    const i = this.pos.length / 3;
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(d, a)).normalize();
    for (const p of [a, b, c, d]) { this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); }
    const u = uvs || [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (const t of u) this.uv.push(t[0], t[1]);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    return this;
  }

  // Vertical wall from (x0,z0) to (x1,z1), y0..y1. UVs in metres / tile. Faces left of the travel direction.
  wall(x0, z0, x1, z1, y0, y1, tile = 1, both = true) {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const u = [[0, y0 / tile], [len / tile, y0 / tile], [len / tile, y1 / tile], [0, y1 / tile]];
    const A = new THREE.Vector3(x0, y0, z0), B = new THREE.Vector3(x1, y0, z1);
    const C = new THREE.Vector3(x1, y1, z1), D = new THREE.Vector3(x0, y1, z0);
    this.quad(A, B, C, D, u);
    if (both) this.quad(B, A, D, C, [u[1], u[0], u[3], u[2]]);
    return this;
  }

  // Axis-aligned box rotated about Y by `rot`, centred at (cx,cy,cz).
  box(cx, cy, cz, sx, sy, sz, rot = 0, tile = 1) {
    const c = Math.cos(rot), s = Math.sin(rot);
    const P = (x, y, z) => new THREE.Vector3(cx + x * c + z * s, cy + y, cz - x * s + z * c);
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const f = (a, b, c2, d, w, h) => this.quad(a, b, c2, d, [[0, 0], [w / tile, 0], [w / tile, h / tile], [0, h / tile]]);
    f(P(-hx, -hy, hz), P(hx, -hy, hz), P(hx, hy, hz), P(-hx, hy, hz), sx, sy);      // +z
    f(P(hx, -hy, -hz), P(-hx, -hy, -hz), P(-hx, hy, -hz), P(hx, hy, -hz), sx, sy);  // -z
    f(P(hx, -hy, hz), P(hx, -hy, -hz), P(hx, hy, -hz), P(hx, hy, hz), sz, sy);      // +x
    f(P(-hx, -hy, -hz), P(-hx, -hy, hz), P(-hx, hy, hz), P(-hx, hy, -hz), sz, sy);  // -x
    f(P(-hx, hy, hz), P(hx, hy, hz), P(hx, hy, -hz), P(-hx, hy, -hz), sx, sz);      // top
    f(P(-hx, -hy, -hz), P(hx, -hy, -hz), P(hx, -hy, hz), P(-hx, -hy, hz), sx, sz);  // bottom
    return this;
  }

  // Horizontal polygon (ring of [x,z], optional holes) at height y. up=true faces +Y.
  poly(ring, y, tile = 1, up = true, holes = []) {
    const contour = ring.map(p => new THREE.Vector2(p[0], p[1]));
    const hs = holes.map(h => h.map(p => new THREE.Vector2(p[0], p[1])));
    if (THREE.ShapeUtils.isClockWise(contour)) contour.reverse();
    hs.forEach(h => { if (!THREE.ShapeUtils.isClockWise(h)) h.reverse(); });
    const tris = THREE.ShapeUtils.triangulateShape(contour, hs);
    const all = contour.concat(...hs);
    const base = this.pos.length / 3;
    for (const p of all) {
      this.pos.push(p.x, y, p.y); this.nor.push(0, up ? 1 : -1, 0); this.uv.push(p.x / tile, p.y / tile);
    }
    // Contour is CCW in (x,z) which is clockwise seen from +Y, so flip for an up-facing surface.
    for (const t of tris) up ? this.idx.push(base + t[0], base + t[2], base + t[1]) : this.idx.push(base + t[0], base + t[1], base + t[2]);
    return this;
  }

  // Vertical cylinder (columns).
  cylinder(cx, y0, cz, r, h, seg = 14, tile = 1) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const base = this.pos.length / 3;
      const pts = [[a0, y0], [a1, y0], [a1, y0 + h], [a0, y0 + h]];
      for (const [a, y] of pts) {
        this.pos.push(cx + Math.cos(a) * r, y, cz - Math.sin(a) * r);
        this.nor.push(Math.cos(a), 0, -Math.sin(a));
        this.uv.push((a * r) / tile, y / tile);
      }
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    return this;
  }

  build(material, name = '') {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, material);
    m.name = name;
    return m;
  }
}

// Keyed collection of batches -> meshes.
export class BatchSet {
  constructor() { this.map = new Map(); }
  get(key) { if (!this.map.has(key)) this.map.set(key, new Batch()); return this.map.get(key); }
  build(materials, group, tag = {}) {
    for (const [key, b] of this.map) {
      if (b.empty) continue;
      const mesh = b.build(materials[key], key);
      Object.assign(mesh.userData, tag);
      group.add(mesh);
    }
  }
}

export function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function ringCentroid(ring) {
  let x = 0, z = 0;
  for (const p of ring) { x += p[0]; z += p[1]; }
  return [x / ring.length, z / ring.length];
}

// Nearest point on a ring's boundary: returns {x, z, nx, nz (outward-ish normal toward the query), d}.
export function nearestOnRing(x, z, ring) {
  let best = null;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const L2 = dx * dx + dz * dz || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L2));
    const px = a[0] + t * dx, pz = a[1] + t * dz, d = Math.hypot(x - px, z - pz);
    if (!best || d < best.d) best = { x: px, z: pz, d, tx: dx / Math.sqrt(L2), tz: dz / Math.sqrt(L2), t, i };
  }
  let nx = x - best.x, nz = z - best.z;
  const n = Math.hypot(nx, nz);
  if (n < 1e-6) { nx = -best.tz; nz = best.tx; } else { nx /= n; nz /= n; }
  return { ...best, nx, nz };
}
