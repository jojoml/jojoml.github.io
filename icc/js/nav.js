// Routing over the wayfinder graph (nodes / edges / stops reused from Sydney-Wayfinder.html) and
// conversion of a node sequence into a smooth eye-level walking path.
import * as THREE from 'three';

export class Nav {
  constructor(nav, elevations, connectors, tracks = {}) {
    this.nodes = nav.nodes; this.stops = nav.stops; this.E = elevations;
    this.connectors = connectors; this.tracks = tracks;
    this.adj = {};
    for (const k of Object.keys(this.nodes)) this.adj[k] = [];
    for (const [a, b, basis] of nav.edges) {
      const pts = this.edgePoints(a, b);
      let len = 0;
      for (let i = 1; i < pts.length; i++) len += pts[i].distanceTo(pts[i - 1]);
      const cost = len + (this.nodes[a].level !== this.nodes[b].level ? 18 : 0);
      this.adj[a].push({ to: b, cost, basis }); this.adj[b].push({ to: a, cost, basis });
    }
  }

  pos(k) { const n = this.nodes[k]; return new THREE.Vector3(n.xz[0], this.E[n.level], n.xz[1]); }

  // Floor-height polyline for one edge, a -> b. Recovered camera track if the footage covers it.
  edgePoints(a, b) {
    const t = this.tracks[a + '|' + b];
    if (t) return t.map(p => new THREE.Vector3(p[0], p[1], p[2]));
    const r = this.tracks[b + '|' + a];
    if (r) return r.map(p => new THREE.Vector3(p[0], p[1], p[2])).reverse();
    const c = this.connectors[a + '|' + b];
    if (c) return c.map(p => p.clone());
    return [this.pos(a), this.pos(b)];
  }

  edgeSource(a, b) { return (this.tracks[a + '|' + b] || this.tracks[b + '|' + a]) ? 'video' : 'plan'; }

  shortest(from, targets) {
    const goal = new Set(targets);
    const dist = { [from]: 0 }, prev = {}, done = new Set();
    const open = [from];
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (dist[open[i]] < dist[open[bi]]) bi = i;
      const u = open.splice(bi, 1)[0];
      if (done.has(u)) continue;
      done.add(u);
      if (goal.has(u)) {
        const keys = [u];
        while (prev[keys[0]] !== undefined) keys.unshift(prev[keys[0]]);
        return { keys, dist: dist[u] };
      }
      for (const e of this.adj[u]) {
        const nd = dist[u] + e.cost;
        if (dist[e.to] === undefined || nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = u; open.push(e.to); }
      }
    }
    return null;
  }

  nearestNode(p, level) {
    let best = null, bd = Infinity;
    for (const [k, n] of Object.entries(this.nodes)) {
      const d = Math.hypot(n.xz[0] - p.x, n.xz[1] - p.z) + (n.level === level ? 0 : 60 * Math.abs(n.level - level));
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }

  levelOfY(y) {
    let best = 0;
    for (let i = 0; i < this.E.length; i++) if (Math.abs(this.E[i] - y) < Math.abs(this.E[best] - y)) best = i;
    return best;
  }

  // keys: node sequence; startPos: optional Vector3 (floor height) to walk in from.
  buildPath(keys, startPos = null) {
    const raw = [], meta = [];           // points + {a, b, source, level}
    const push = (p, m) => { if (!raw.length || raw[raw.length - 1].distanceToSquared(p) > 1e-4) { raw.push(p); meta.push(m); } };
    if (startPos) push(startPos.clone(), { a: null, b: keys[0], source: 'plan' });
    for (let i = 0; i < keys.length - 1; i++) {
      const a = keys[i], b = keys[i + 1];
      // a change of floor is "stairs" on the flight itself; the few steps to its foot and from its head are ordinary floor
      const cross = this.nodes[a].level !== this.nodes[b].level, pts = this.edgePoints(a, b);
      const m = { a, b, source: this.edgeSource(a, b), stairs: false }, ms = cross ? { ...m, stairs: true } : m;
      const onFloor = (p, q) => Math.abs(p.y - q.y) < 0.02 && this.E.some(e => Math.abs(e - p.y) < 0.02);
      pts.forEach((p, j) => push(p, onFloor(p, pts[j ? j - 1 : Math.min(1, pts.length - 1)]) ? m : ms));
    }
    if (keys.length === 1) push(this.pos(keys[0]), { a: keys[0], b: keys[0], source: 'plan' });
    if (raw.length >= 2) {               // arrive two steps in front of the destination
      let L = 0;
      for (let i = 1; i < raw.length; i++) L += raw[i].distanceTo(raw[i - 1]);
      const a = raw[raw.length - 2], b = raw[raw.length - 1], seg = a.distanceTo(b), cut = Math.min(2.0, seg - 0.6);
      if (L > 8 && cut > 0.2) b.lerp(a, cut / seg);
    }
    return new RoutePath(raw, meta, keys, this);
  }
}

export class RoutePath {
  constructor(raw, meta, keys, nav) {
    this.keys = keys; this.nav = nav;
    // Round corners: resample a centripetal Catmull-Rom through the raw points at ~0.3 m.
    let pts = raw, m = meta;
    if (raw.length >= 3) {
      const curve = new THREE.CatmullRomCurve3(raw, false, 'centripetal', 0.5);
      let L = 0;
      for (let i = 1; i < raw.length; i++) L += raw[i].distanceTo(raw[i - 1]);
      const n = Math.max(8, Math.min(6000, Math.round(L / 0.3)));
      // parameterise by raw index so metadata can follow
      const cum = [0];
      for (let i = 1; i < raw.length; i++) cum.push(cum[i - 1] + raw[i].distanceTo(raw[i - 1]));
      pts = []; m = [];
      let j = 0;
      for (let i = 0; i <= n; i++) {
        const d = (i / n) * L;
        while (j < raw.length - 2 && cum[j + 1] < d) j++;
        const u = (j + (cum[j + 1] > cum[j] ? (d - cum[j]) / (cum[j + 1] - cum[j]) : 0)) / (raw.length - 1);
        pts.push(curve.getPoint(Math.min(1, u)));
        m.push(meta[Math.min(meta.length - 1, j + 1)]);
      }
    }
    this.pts = pts; this.meta = m;
    this.cum = [0];
    for (let i = 1; i < pts.length; i++) this.cum.push(this.cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
    this.length = this.cum[this.cum.length - 1];
  }

  index(s) {
    s = Math.max(0, Math.min(this.length, s));
    let lo = 0, hi = this.cum.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (this.cum[mid] <= s) lo = mid; else hi = mid; }
    const span = this.cum[hi] - this.cum[lo];
    return { i: lo, t: span > 0 ? (s - this.cum[lo]) / span : 0 };
  }

  at(s, out = new THREE.Vector3()) {
    if (this.pts.length === 1) return out.copy(this.pts[0]);
    const { i, t } = this.index(s);
    return out.lerpVectors(this.pts[i], this.pts[Math.min(i + 1, this.pts.length - 1)], t);
  }

  metaAt(s) { const { i } = this.index(s); return this.meta[Math.min(i + 1, this.meta.length - 1)]; }

  // Heading from a look-ahead point (keeps the view steady through small wiggles of the path).
  heading(s, ahead = 4) {
    const p = this.at(s), q = this.at(Math.min(this.length, s + ahead));
    if (p.distanceToSquared(q) < 1e-4) { const r = this.at(Math.max(0, s - ahead)); return { yaw: Math.atan2(-(p.x - r.x), -(p.z - r.z)), pitch: 0 }; }
    const dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z;
    return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) * 0.6 };
  }

  // Human-readable steps for the itinerary panel.
  steps() {
    const out = [], N = this.nav.nodes;
    for (let i = 0; i < this.keys.length; i++) {
      const k = this.keys[i], n = N[k];
      const prev = i ? N[this.keys[i - 1]] : null;
      const src = i ? this.nav.edgeSource(this.keys[i - 1], k) : null;
      out.push({ key: k, name: n.name, level: n.level, change: prev && prev.level !== n.level ? [prev.level, n.level] : null, source: src });
    }
    return out;
  }
}
