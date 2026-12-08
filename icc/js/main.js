// ICC Sydney for NeurIPS 2026: the schedule comes first; tapping an entry shows where it is in the venue, seen from above
// with the roof off. From there, two buttons: look around at its door (where it was filmed), or walk there from the entrance.
import * as THREE from 'three';
import { buildTextures } from './textures.js';
import { buildWorld, makeSky, EYE, approxUniform, coverUniforms } from './world.js';
import { buildDetails } from './details.js';
import { Nav } from './nav.js';
import { Scan } from './scan.js';
import { Search, dayName, clock } from './search.js';
import { qrSvg } from './qr.js';

const Q = new URLSearchParams(location.search);
const RENDER = Q.has('render') && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);      // clips are rendered through serve.py, on this computer only
const TOUCH = matchMedia('(pointer: coarse)').matches;
const SMALL = () => matchMedia('(max-width: 760px), (max-height: 520px) and (pointer: coarse)').matches;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const json = async (url, fallback) => { try { const r = await fetch(url); if (!r.ok) throw 0; return await r.json(); } catch (e) { if (fallback !== undefined) return fallback; throw new Error('missing ' + url); } };

// The official calendar's colours (neurips.cc/virtual/2026/loc/sydney/calendar): one per kind of event.
const TYPE_COLOR = {
  'Oral Session': '#fdbb02', 'Oral': '#fdbb02', 'Sydney Invited Talk': '#ef5f5f', 'Workshop': '#52ad0d', 'Tutorial': 'rgba(113,180,194,.3)',
  'Expo Talk Panel': '#c8dde7', 'Expo Demonstration': '#fcaff5', 'Expo Workshop': 'rgba(250,151,72,.8)', 'Competition': '#c1f197', 'Social': '#c1f197',
  'Affinity Event': 'rgba(53,147,144,.3)', 'Affinity Poster Session': 'rgba(154,203,119,.3)', 'Award': '#ffd700', 'Test Of Time': '#ffd700',
  'Break': '#d7d6d3', 'Registration Desk': '#d7d6d3', 'Remarks': '#6a6d6f', 'Town Hall': 'rgba(155,232,181,.7)', 'Place': '#367cff',
};
const START = 'desk4';           // walks begin at the poster pickup (Desk 4, Level 2): nobody has to say where they are
const CUT = 2.6;                 // the map is the venue with everything above this height (m over the floor) taken off

const S = {
  mode: 'explore', playing: false, path: null, s: 0, speed: 1.35, mult: 2,
  anchor: new THREE.Vector3(), off: new THREE.Vector3(), yaw: 0, pitch: 0, yawOff: 0, pitchOff: 0, baseYaw: null,
  keys: new Set(), dragging: false, level: 2, dest: null, overview: false, orbit: { az: 0.6, pol: 0.95, r: 260 },
  showScan: true, showModel: true, hatch: false, arrived: false, selected: null, joy: { x: 0, y: 0 }, settle: 0,
  map: null,        // map mode (the camera looks down on one level): { level, cur, target, r, pol, fly, label, labelPos, item }
  browse: null,     // the session whose posters / talks the list is showing
};
// Nothing is drawn while nothing changes (a still view costs no battery): whatever changes the picture calls invalidate().
let dirty = 4;
const invalidate = (n = 2) => { dirty = Math.max(dirty, n); };
const PR = { max: Math.min(window.devicePixelRatio || 1, 2), min: Math.min(window.devicePixelRatio || 1, 1), now: Math.min(window.devicePixelRatio || 1, 2), ema: 16, n: 0, drops: 0 };
let renderer, scene, camera, mini, world, details, navi, scan, search, glb, routeMeshes = [], marker, DET = {};
let mapPins = [];
const signs = [];
function cullSigns() {
  const c = camera.position, at = cullSigns.at || (cullSigns.at = new THREE.Vector3(1e9, 0, 0));
  if (at.distanceToSquared(c) < 9) return;                  // the viewer has not moved 3 m
  at.copy(c);
  for (const s of signs) s.m.visible = s.p.distanceToSquared(c) < 6400;
}
const clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6);      // keeps what is below it; lowered onto the level shown by the map
const W = () => (RENDER ? +(Q.get('w') || 1280) : window.innerWidth), H = () => (RENDER ? +(Q.get('h') || 720) : window.innerHeight);

boot().catch(e => { $('loading').textContent = 'Failed to load: ' + e.message; console.error(e); });

async function boot() {
  const eventsP = json('data/events.json', { keys: [], rows: [] });      // the schedule (small) arrives while the venue is already on screen
  const [venue, nav, D, tracks, fit] = await Promise.all([json('data/venue.json'), json('data/nav.json'), json('data/details.json', {}), json('data/tracks.json', {}), json('data/fit.json', {})]);
  // nodes filmed in the walkthroughs sit on the recovered camera path, not on the approximate plan position
  for (const [k, xz] of Object.entries(tracks.nodes || {})) if (nav.nodes[k]) nav.nodes[k].xz = xz;
  // ... and where the drawn plan and the scan disagree the plan gives way (pipeline/08_plan_fit.py): rooms slid onto the
  // filmed walls, the spot to stand at for a room in front of its door, ways led around filmed walls
  if (Q.get('fit') !== '0') {
    for (const f of venue.features) if (fit.features && fit.features[f.id]) f.ring = fit.features[f.id];
    for (const [k, xz] of Object.entries(fit.nodes || {})) if (nav.nodes[k]) nav.nodes[k].xz = xz;
    for (const [k, l] of Object.entries(fit.levels || {})) if (nav.nodes[k]) nav.nodes[k].level = l;      // a door the footage shows on another floor than the plan
    tracks.edges = tracks.edges || {};
    D.plates = fit.plates || {};
    for (const [k, pts] of Object.entries(fit.edges || {})) { const [a, b] = k.split('|'); if (!tracks.edges[k] && !tracks.edges[b + '|' + a]) tracks.edges[k] = pts; }
    // the stairs and escalators found on site: the walking graph changes floor at those, and world.js draws them there
    const gone = new Set(fit.drop || []);
    nav.edges = nav.edges.filter(([a, b]) => !gone.has(a + '|' + b) && !gone.has(b + '|' + a));
    for (const e of fit.add || []) if (nav.nodes[e[0]] && nav.nodes[e[1]]) nav.edges.push(e);
    D.stairs = fit.stairs || {};
  }
  buildTextures();
  renderer = new THREE.WebGLRenderer({ canvas: $('gl'), antialias: true, preserveDrawingBuffer: RENDER, powerPreference: 'high-performance' });
  renderer.setPixelRatio(RENDER ? 1 : PR.now);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.autoClear = false;
  renderer.clippingPlanes = [clip];
  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xcfd8de, 60, 420);
  camera = new THREE.PerspectiveCamera(72, 1, 0.08, 1500);
  camera.rotation.order = 'YXZ';
  mini = new THREE.OrthographicCamera(-70, 70, 70, -70, 1, 600);
  mini.up.set(0, 0, -1); mini.layers.set(1); mini.layers.enable(2);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x9a968c, 2.1), sun = new THREE.DirectionalLight(0xfff3dc, 1.1);
  sun.position.set(120, 260, 180);
  for (const l of [hemi, sun]) { l.layers.enableAll(); scene.add(l); }
  scene.add(makeSky());

  world = buildWorld(venue, nav, D);
  scene.add(world.root);
  details = buildDetails(world, D); DET = D;
  scene.add(details);
  navi = new Nav(nav, venue.elevations, world.connectors, tracks.edges || {});
  scan = new Scan(scene);
  scan.planCeiling = world.ceilingAt;
  await scan.init(`data/${(Q.get('scan') || 'scan').replace(/[^\w-]/g, '')}/manifest.json`);
  scan.onChange = () => invalidate();
  search = new Search({ keys: [], rows: [] }, nav.stops);                  // places first; sessions and posters when the program has loaded

  // The small corner map: the plan's outlines, flat and pale, one mesh a level (grounds first, rooms on top).
  {
    const TINT = { base: 0xe3e6ea, site: 0xefe9dc, water: 0xbcd9ea, park: 0xcfe3c2, outdoor: 0xdfe9d8, foyer: 0xfaf8f3, hall: 0xd5dae1, tier: 0xcdd3da, stage: 0xc6ccd4, room: 0xd9dee5, ballroom: 0xd9dee5, theatre: 0xd9dee5 };
    const ORDER = Object.keys(TINT), by = {}, c = new THREE.Color();
    for (const f of world.feats) if (f.ring && f.ring.length > 2 && TINT[f.kind] !== undefined) (by[f.level] = by[f.level] || []).push(f);
    glb = new THREE.Group(); glb.name = 'corner-map';
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false });
    for (const [l, list] of Object.entries(by)) {
      const pos = [], col = [];
      for (const f of list) {
        const sh = new THREE.Shape(f.ring.map(q => new THREE.Vector2(q[0], q[1])));
        for (const h of f.holes || []) if (h.length > 2) sh.holes.push(new THREE.Path(h.map(q => new THREE.Vector2(q[0], q[1]))));
        const g = new THREE.ShapeGeometry(sh).toNonIndexed(), a = g.attributes.position, y = venue.elevations[l] + ORDER.indexOf(f.kind) * 0.03;
        c.set(TINT[f.kind]);
        for (let i = 0; i < a.count; i++) { pos.push(a.getX(i), y, a.getY(i)); col.push(c.r, c.g, c.b); }
        g.dispose();
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      const mesh = new THREE.Mesh(geo, mat); mesh.layers.set(2); mesh.frustumCulled = false;
      const grp = new THREE.Group(); grp.name = 'Level_' + l; grp.add(mesh); glb.add(grp);
    }
    scene.add(glb);
    setGlbLevels();
  }
  marker = new THREE.Mesh(new THREE.ConeGeometry(3.2, 9, 3), new THREE.MeshBasicMaterial({ color: 0xffd23c }));
  marker.geometry.rotateX(-Math.PI / 2); marker.layers.set(1); scene.add(marker);

  // Signs are small and each has a picture of its own (one draw call apiece): they are drawn within 80 m only.
  scene.updateMatrixWorld(true);
  const sg = world.root.getObjectByName('room-signs');
  for (const m of sg ? sg.children : []) m.userData.sign = true;
  scene.traverse((m) => { if (m.isMesh && m.userData.sign) signs.push({ m, p: m.getWorldPosition(new THREE.Vector3()) }); });

  initUI(nav);
  initNames();
  resize();
  window.addEventListener('resize', resize);
  // start: Level 2 concourse by Desk 4, or ?at=node
  const at = Q.get('at') && nav.nodes[Q.get('at')] ? Q.get('at') : 'desk4';
  standAt(at);
  const deep = RENDER || Q.has('at') || Q.has('to');
  if (!deep) { enterMap({ level: 2, target: new THREE.Vector3(-40, venue.elevations[2], 98), r: SMALL() ? 300 : 250, snap: true }); if (SMALL()) initUI.sheet(true); }
  $('loading').remove();
  window.ICC = { S, navi, world, scan, search, walkTo, standAt, startRoute, renderer, invalidate, PR, scene, camera, THREE, select, locate, enterMap, exitMap, lookAround, walkThere, render, update };     // for automation / debugging
  if (RENDER) document.body.classList.add('render'); else requestAnimationFrame(loop);
  search = new Search(await eventsP, nav.stops); window.ICC.search = search;
  initUI.days(); initUI.run();
  // the 6,000 posters come after the schedule is up: searching finds them once they are in
  search.pending = true;
  const posters = json('data/posters.json', { keys: [], rows: [] }).then((p) => { search.add(p); search.pending = false; initUI.run(); if (S.selected) renderDetail(); });
  let linked = Q.get('e') && findByLink(Q.get('e'));
  if (Q.get('to') || (Q.get('e') && !linked)) { await posters; linked = Q.get('e') && findByLink(Q.get('e')); }
  if (linked) select(linked);
  if (Q.get('to')) autoRoute();
  if (RENDER) runCapture(); else keepOffline();
}

// The network in the venue is often too busy: after the first visit everything is kept on the device (see sw.js), and once
// the page is up the rest of the scan is fetched quietly too, so every filmed place can be looked at without a connection.
async function keepOffline() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  const sw = navigator.serviceWorker, had = sw.controller;
  sw.addEventListener('controllerchange', () => { if (had) location.reload(); });       // a newer publication has replaced the kept one: show it, whole
  try { await sw.register('sw.js'); await sw.ready; } catch (e) { return; }
  const m = scan.manifest, slow = navigator.connection && navigator.connection.saveData;
  if (!m || slow || !window.caches || Q.has('scan')) return;
  await new Promise(r => setTimeout(r, 5000));
  if (!sw.controller) return;                                                             // a forced reload goes round the keeper: nothing would be kept
  const files = [...m.floors, ...m.ceils, ...m.reliefs, ...Object.values(m.overview || {}), ...Object.values(m.coverage || {})].map(x => x.file).filter(Boolean).concat(Object.values(m.files));       // a wall that is all glass has no picture
  for (const f of files) {
    const url = scan.address(f);
    try { if (!(await caches.match(url))) await (await fetch(url)).arrayBuffer(); } catch (e) { return; }       // asked for through sw.js, which keeps it; offline or out of room: try again next visit
  }
}

// Plan-based walls / ceilings step aside where the scan of the level on screen shows open floor / a real ceiling.
function setCover() {
  const l = S.map ? S.map.level : S.level;
  const c = S.showScan && !render.stairs ? scan.coverTexture(l) : null;
  const E = world.elevations, y0 = E[l];
  if (c) { coverUniforms.uCov.value = c.tex; coverUniforms.uCovRect.value.copy(c.rect); }
  coverUniforms.uCovY.value.set(y0, y0 + world.storey(l) + 3, c ? (S.map ? 1 : 2) : 0);
}

function setGlbLevels() {          // the corner map shows the level being walked
  if (glb) glb.children.forEach(c => { const m = /^Level_(\d)/.exec(c.name); if (m) c.visible = +m[1] === S.level || +m[1] === 0; });
}

function standAt(key, yaw = null) {
  const p = navi.pos(key);
  clearRoute();
  S.anchor.copy(p);
  if (yaw !== null) S.yaw = yaw;
  else { const e = navi.adj[key][0]; if (e) { const q = navi.pos(e.to); S.yaw = Math.atan2(-(q.x - p.x), -(q.z - p.z)); } }
  S.pitch = 0;
}

function clearRoute() {
  for (const m of routeMeshes) { scene.remove(m); m.geometry.dispose(); }
  routeMeshes = [];
  if (S.path) { const p = S.path.at(S.s); S.anchor.copy(p).add(S.off); S.anchor.y = p.y; S.yaw = (S.baseYaw ?? S.yaw) + S.yawOff; S.pitch = S.pitchOff; }
  S.mode = 'explore'; S.path = null; S.playing = false; S.off.set(0, 0, 0); S.yawOff = 0; S.pitchOff = 0; S.baseYaw = null; S.arrived = false; S.settle = 0;
  $('progress').firstElementChild.style.width = '0';
}

// ---- the map: the venue itself seen from above, cut open at one level; the chosen room lit and named ---------------------
function enterMap(o = {}) {
  const was = S.map, target = (o.target || currentFloorPos()).clone();
  S.map = { level: o.level ?? S.level, cur: was ? was.cur : target.clone(), target, r: o.r || (was ? S.orbit.r : 240), pol: 0.62, fly: true,
            label: o.label || '', labelPos: o.labelPos || null, item: o.item || null, home: o.level ?? S.level };
  if (!was) { S.orbit.az = 0; S.orbit.pol = 0.62; S.orbit.r = o.snap ? S.map.r : Math.max(S.map.r * 1.6, 300); }
  S.overview = true; S.playing = false;
  document.body.classList.add('map');
  if (was && was.off) S.map.off = was.off;
  syncBar(); mapInset(); invalidate(4);
}

// How much of the picture the schedule and the bar cover: the lit room is centred in what is left.
function mapInset() {
  const m = S.map;
  if (!m) return;
  const w = W(), h = H(), p = $('panel').getBoundingClientRect(), bar = $('bar').getBoundingClientRect();
  const barTop = bar.height ? bar.top : h;
  const left = SMALL() ? 0 : Math.max(0, p.right), top = SMALL() ? Math.min(barTop, p.top) : barTop;
  m.inset = { x: Math.min(left, w * 0.5) / 2, y: Math.max(0, Math.min(h - top, h * 0.62)) / 2 };
  invalidate(3);
}

function exitMap() {
  if (!S.map) return;
  clearLit();
  S.map = null; S.overview = false; S.settle = 0;
  camera.clearViewOffset();
  document.body.classList.remove('map');
  $('maplabel').hidden = true;
  syncBar(); renderDetail(); invalidate(4);
}

function clearLit() {
  for (const p of mapPins) { scene.remove(p); p.geometry.dispose(); p.material.dispose(); }
  mapPins = [];
}

// Show where a programme entry (or a place) is: its level from above, the room lit, its name pinned on it, a pin at each door.
function locate(item) {
  const tg = resolveTargets(item);
  clearLit();
  if (!tg) { if (S.map) { S.map.label = ''; S.map.item = null; syncBar(); } return false; }
  const node = navi.nodes[tg.nodes[0]], lvl = node ? node.level : S.level, y = world.elevations[lvl];
  const box = new THREE.Box3();
  for (const id of tg.stop.features || []) {           // the room's own outline, in amber, lying on its floor
    const f = world.feats.find(x => x.id === id);
    if (!f || !f.ring || f.ring.length < 3) continue;
    const fy = f.y < y - 1 && f.y + (f.h || 4) > y + 1 ? y : f.y;        // a hall entered from a gallery: lit at the level of the door
    const g = new THREE.ShapeGeometry(new THREE.Shape(f.ring.map(p => new THREE.Vector2(p[0], -p[1])))); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xffc531, transparent: true, opacity: 0.62, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    m.position.y = fy + 0.14; m.renderOrder = 4; scene.add(m); mapPins.push(m);
    for (const p of f.ring) box.expandByPoint(new THREE.Vector3(p[0], fy, p[1]));
  }
  const doors = tg.nodes.map(k => navi.pos(k));
  if (box.isEmpty()) { for (const p of doors) box.expandByPoint(p); box.expandByScalar(8); }
  for (const p of doors) {
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 0.5, 20), new THREE.MeshBasicMaterial({ color: 0xff5a3c, fog: false }));
    pin.position.set(p.x, p.y + 0.4, p.z); pin.renderOrder = 5; scene.add(pin); mapPins.push(pin);
  }
  const c = box.getCenter(new THREE.Vector3()), sz = box.getSize(new THREE.Vector3());
  enterMap({ level: lvl, target: new THREE.Vector3(c.x, y, c.z), r: Math.max(110, Math.min(460, Math.max(sz.x, sz.z) * 1.7 + 80)),
             label: tg.stop.name, labelPos: new THREE.Vector3(c.x, y + CUT + 1, c.z), item });
  return true;
}

// The one bar under the picture. On the map: what can be done with the room that is lit. At eye level: the way back.
function syncBar() {
  const m = S.map, e = m ? m.item : null, tg = e ? resolveTargets(e) : null, route = !m && S.mode === 'route';
  if (m) {
    for (const b of $('lvl').children) { b.classList.toggle('on', +b.dataset.l === m.level); b.classList.toggle('has', !!e && +b.dataset.l === m.home); }
    for (const p of mapPins) p.visible = m.level === m.home;            // another floor: the room's outline and pins would hang in the air
    $('maplabel').textContent = m.label || '';
  }
  const loc = $('loc');
  loc.hidden = !e;
  if (e) {
    loc.firstElementChild.textContent = e.title;
    loc.lastElementChild.textContent = [e.kind === 'place' ? '' : search.when(e), e.kind === 'place' ? '' : e.room, `Level ${m.home}`].filter(Boolean).join(' · ');
  }
  $('look').hidden = !(tg && lookKey(tg));
  $('walk').hidden = !fromStart(tg);
  $('map').hidden = !!m;
  $('play').hidden = $('progress').hidden = $('dist').hidden = !route;
  $('hint').hidden = !!m || route;
  if (route) $('play').textContent = S.playing ? 'Pause' : S.arrived ? 'Again' : 'Resume';
  $('bar').hidden = !!m && !e;
  requestAnimationFrame(mapInset);
}

// Tapping an entry: show where it is.
function select(e) {
  if (!e) return;
  S.selected = e;
  for (const c of $('results').children) c.classList.toggle('sel', c.dataset.id === String(e.id));
  if (S.mode === 'route') clearRoute();
  const ok = locate(e);
  renderDetail();
  if (!RENDER) try { history.replaceState(null, '', linkOf(e)); } catch (_) { /* a file:// page */ }
  if (SMALL()) { if (ok) initUI.sheet(false); else $('detail').scrollIntoView({ block: 'end' }); }
}

// The door of a place that the video walked past: only there is there something real to look at from eye level.
function lookKey(tg) {
  return tg ? tg.nodes.find(k => { const n = navi.nodes[k]; return n && scan.covered(n.level, n.xz[0], n.xz[1]); }) : null;
}

// Stand at the door of the chosen place, at eye level, facing it.
function lookAround() {
  const tg = S.selected && resolveTargets(S.selected);
  const aim = S.map ? S.map.target.clone() : null;
  if (!tg) return;
  const key = lookKey(tg) || tg.nodes[0], p = navi.pos(key), lvl = navi.nodes[key].level, c = aim || p;
  const stand = () => {
    standAt(key);
    // a few steps back along the way in (where that was filmed too), so the doors are in view rather than under your nose
    let best = null, far = 1;
    for (const e of navi.adj[key]) { if (navi.nodes[e.to].level !== lvl) continue; const q = navi.pos(e.to), d = Math.hypot(q.x - c.x, q.z - c.z) - Math.hypot(p.x - c.x, p.z - c.z); if (d > far) { far = d; best = q; } }
    // (never through a filmed wall, nor up against one: from behind it there is nothing to see)
    const clear = (q, s) => { const m = (s + 1) / s; return scan.covered(lvl, q.x, q.z) && !scan.wallBetween(lvl, p.x, p.z, p.x + (q.x - p.x) * m, p.z + (q.z - p.z) * m); };
    if (best) { const d = Math.hypot(best.x - p.x, best.z - p.z), s = Math.min(0.8 * d, 5), q = p.clone().lerp(best, s / d); if (clear(q, s)) S.anchor.copy(q); }
    else if (aim) {                                             // no way in to step back along: straight back from the place, as far as the filmed floor goes
      const dx = p.x - aim.x, dz = p.z - aim.z, L = Math.hypot(dx, dz) || 1;
      for (let s = 4; s >= 1; s--) { const q = p.clone(); q.x += dx / L * s; q.z += dz / L * s; if (clear(q, s)) { S.anchor.copy(q); break; } }
    }
    const a = S.anchor;
    if (aim && Math.hypot(aim.x - a.x, aim.z - a.z) > 2) S.yaw = Math.atan2(-(aim.x - a.x), -(aim.z - a.z));
  };
  stand();
  exitMap();
  initUI.sheet(false);
  // the walls of a level arrive a moment after it is first shown: where they were not known yet, stand again once they
  // are (unless one has moved or turned by then)
  const sel = S.selected, at = S.anchor.clone(), yaw = S.yaw;
  const again = (n) => {
    if (S.selected !== sel || S.map || S.mode !== 'explore' || S.anchor.distanceTo(at) > 0.01 || S.yaw !== yaw) return;
    if (scan.wallsKnown(lvl)) { stand(); invalidate(4); }
    else if (n > 0) setTimeout(() => again(n - 1), 200);
  };
  if (!scan.wallsKnown(lvl)) again(40);
}

// Walk to the chosen place from the poster pickup.
const fromStart = (tg) => !!tg && !(tg.nodes.length === 1 && tg.nodes[0] === START);     // the pickup itself is no walk
function walkThere() {
  const e = S.selected;
  if (!e || !fromStart(resolveTargets(e))) return;
  if (!walkTo(e, START)) return;
  exitMap();
  initUI.sheet(false);
}

// ---- routing -----------------------------------------------------------------------------------------------------------
function resolveTargets(item) {
  const stop = item.kind === 'place' ? navi.stops[item.stop] : navi.stops[item.room];
  return stop ? { stop, nodes: stop.nodes } : null;
}

function walkTo(item, originKey = 'here') {
  const tg = resolveTargets(item);
  if (!tg) return null;
  let from = originKey, startPos = null;
  if (originKey === 'here') {
    const cur = currentFloorPos();
    from = navi.nearestNode(cur, S.level);
    if (cur.distanceTo(navi.pos(from)) > 0.5 && Math.abs(cur.y - navi.pos(from).y) < 1) startPos = cur;
  }
  const r = navi.shortest(from, tg.nodes);
  if (!r) return null;
  const path = navi.buildPath(r.keys, startPos);
  startRoute(path, item, tg.stop);
  return path;
}

function startRoute(path, item, stop) {
  clearRoute();
  S.mode = 'route'; S.path = path; S.s = 0; S.playing = true; S.dest = { item, stop }; S.arrived = false;
  drawRoute(path);
  renderDetail();
  syncBar();
}

function drawRoute(path) {
  // floor ribbon in the walk view (layer 0) + bold ribbon for the corner map / overview (layer 1)
  for (const [width, layer, lift, alpha] of [[0.28, 0, 0.05, 0.55], [2.4, 1, 0.6, 1]]) {
    const pos = [], col = [], idx = [];
    const cV = new THREE.Color(0x35c486), cP = new THREE.Color(0x3f8bff);
    for (let i = 0; i < path.pts.length; i++) {
      const p = path.pts[i], q = path.pts[Math.min(i + 1, path.pts.length - 1)], o = path.pts[Math.max(i - 1, 0)];
      const dx = q.x - o.x, dz = q.z - o.z, L = Math.hypot(dx, dz) || 1, nx = (-dz / L) * width / 2, nz = (dx / L) * width / 2;
      pos.push(p.x + nx, p.y + lift, p.z + nz, p.x - nx, p.y + lift, p.z - nz);
      const c = path.meta[i].source === 'video' ? cV : cP;
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
      if (i < path.pts.length - 1) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: alpha < 1, opacity: alpha, side: THREE.DoubleSide, depthWrite: false, fog: false }));
    m.layers.set(layer); m.renderOrder = 5; m.frustumCulled = false;
    scene.add(m); routeMeshes.push(m);
  }
  const end = path.pts[path.pts.length - 1];
  const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 0.06, 28), new THREE.MeshBasicMaterial({ color: 0xffd23c, transparent: true, opacity: 0.85, fog: false }));
  pin.position.set(end.x, end.y + 0.07, end.z); scene.add(pin); routeMeshes.push(pin);
  const pin2 = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 0.5, 20), new THREE.MeshBasicMaterial({ color: 0xff5a3c }));
  pin2.position.set(end.x, end.y + 0.9, end.z); pin2.layers.set(1); scene.add(pin2); routeMeshes.push(pin2);
}

function currentFloorPos() {
  if (S.mode === 'route' && S.path) { const p = S.path.at(S.s); return new THREE.Vector3(p.x + S.off.x, p.y, p.z + S.off.z); }
  return S.anchor.clone();
}

// ---- simulation step -----------------------------------------------------------------------------------------------------
const tmp = new THREE.Vector3();
function update(dt) {
  const k = S.keys, still = !!S.map;               // on the map the keys and the stick move nothing
  const fwd = still ? 0 : (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0) - S.joy.y, side = still ? 0 : (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0) + S.joy.x;
  let yaw, pitch, floor;
  if (S.mode === 'route' && S.path) {
    const P = S.path;
    if (S.playing) { S.s += S.speed * S.mult * dt; if (S.s >= P.length) { S.s = P.length; S.playing = false; S.arrived = true; syncBar(); } }
    if (fwd) { S.s = Math.max(0, Math.min(P.length, S.s + fwd * 2.2 * S.mult * dt)); if (S.s < P.length) S.arrived = false; }
    const h = P.heading(S.s);
    if (S.baseYaw === null) S.baseYaw = h.yaw;
    let d = h.yaw - S.baseYaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    S.baseYaw += d * Math.min(1, dt * 3.2); S.settle = Math.abs(d) > 0.004 ? 1 : 0;
    yaw = S.baseYaw + S.yawOff; pitch = h.pitch + S.pitchOff;
    if (side) { S.off.x += Math.cos(yaw) * side * 1.5 * dt; S.off.z += -Math.sin(yaw) * side * 1.5 * dt; const L = Math.hypot(S.off.x, S.off.z); if (L > 5) S.off.multiplyScalar(5 / L); }
    if (S.playing && !side && !S.dragging && !S.script) { const e = Math.exp(-dt * 1.6); S.off.multiplyScalar(e); S.yawOff *= e; S.pitchOff *= e; }
    floor = P.at(S.s, tmp); floor.x += S.off.x; floor.z += S.off.z;
    $('progress').firstElementChild.style.width = (100 * S.s / Math.max(1e-6, P.length)).toFixed(2) + '%';
  } else {
    yaw = S.yaw; pitch = S.pitch;
    const v = 3 * dt;
    S.anchor.x += (-Math.sin(yaw) * fwd + Math.cos(yaw) * side) * v;
    S.anchor.z += (-Math.cos(yaw) * fwd - Math.sin(yaw) * side) * v;
    if (!Number.isFinite(S.anchor.x + S.anchor.z)) S.anchor.copy(update.good || navi.pos('desk4'));       // never let a bad input lose the viewer
    floor = tmp.copy(S.anchor);
    (update.good || (update.good = new THREE.Vector3())).copy(S.anchor);
  }
  const lv = navi.levelOfY(floor.y), sl = S.map ? S.map.level : lv;            // sl: the level whose scan is on screen
  if (lv !== S.level || sl !== update.sl) { S.level = lv; update.sl = sl; setGlbLevels(); if (S.showScan) scan.showLevel(sl); setCover(); }
  S.view = { x: floor.x, y: floor.y, z: floor.z, yaw, pitch };
  // from far above the level's one small photo of its floor is enough; closer in, the pieces around the middle of the picture load
  if (S.map) { scan.over = true; scan.reach = S.orbit.r < 330 ? scan.near : 0; scan.update(S.map.cur.x, S.map.cur.z); }
  else { scan.over = false; scan.reach = scan.near; scan.update(floor.x, floor.z); }
  const near = S.map ? Math.max(1, S.orbit.r * 0.2) : 0.08;
  if (camera.near !== near) { camera.near = near; camera.far = S.map ? 4000 : 1500; camera.updateProjectionMatrix(); }
  if (!S.overview) {
    camera.position.set(floor.x, floor.y + EYE, floor.z);
    camera.rotation.set(Math.max(-1.3, Math.min(1.3, pitch)), yaw, 0);
  } else {
    const o = S.orbit, m = S.map, k = 1 - Math.exp(-dt * 7);
    m.cur.lerp(m.target, k);
    if (m.fly) { o.r += (m.r - o.r) * k; o.pol += (m.pol - o.pol) * k; }
    const ins = m.inset || (m.inset = { x: 0, y: 0 }), off = m.off || (m.off = { x: ins.x, y: ins.y });
    off.x += (ins.x - off.x) * k; off.y += (ins.y - off.y) * k;
    camera.setViewOffset(W(), H(), -off.x, off.y, W(), H());
    const moving = m.cur.distanceTo(m.target) > 0.05 || (m.fly && Math.abs(m.r - o.r) > 0.5) || Math.abs(ins.x - off.x) + Math.abs(ins.y - off.y) > 0.5;
    if (!moving) m.fly = false;
    S.settle = moving ? 1 : 0;
    const c = m.cur;
    camera.position.set(c.x + o.r * Math.sin(o.pol) * Math.sin(o.az), c.y + o.r * Math.cos(o.pol), c.z + o.r * Math.sin(o.pol) * Math.cos(o.az));
    camera.lookAt(c.x, c.y, c.z);
  }
  marker.position.set(floor.x, floor.y + 3, floor.z); marker.rotation.y = yaw;
}

function hudText() {
  if (S.map) return { cov: false, map: true, chip: `Map · Level ${S.map.level}`, place: '', src: '' };
  const v = S.view;
  const onStairs = S.mode === 'route' && S.path && S.path.metaAt(S.s).stairs;
  const cov = !onStairs && scan.covered(S.level, v.x, v.z);
  const near = navi.nearestNode(new THREE.Vector3(v.x, v.y, v.z), S.level);
  const node = navi.nodes[near] || { name: '' };
  const b = { T: 'TikTok Entertainment Centre', E: 'Exhibition Centre', C: 'Convention Centre' }[node.b] || '';
  return { cov, chip: cov ? 'Reconstructed from video filmed on site' : (onStairs ? 'Level change · plan-based, approximate' : 'Plan-based · approximate'),
           src: cov ? 'filmed on site' : 'approximate · from the floor plan', place: `Level ${S.level} · ${b} · ${node.name}` };
}

function render() {
  const sz = renderer.getSize(render.v || (render.v = new THREE.Vector2())), w = sz.x, h = sz.y;   // CSS px; three applies the pixel ratio
  const ov = S.overview;
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, w, h);
  renderer.setClearColor(0xe9eef3, 1);
  renderer.clear();
  cullSigns();
  // The map is the same venue as the walk, from above: everything over head height on the chosen level is cut away.
  clip.constant = ov ? world.elevations[S.map.level] + CUT : 1e6;
  if (render.ov !== ov) {            // from above the surroundings are held back, pale and plain, so the filmed parts stand out
    render.ov = ov;
    const M = world.materials, look = { ground: [0xa7a59e, 0xdfe4e8], hallFloor: [0x9a9892, 0xd4d8dd], roomFloor: [0x6f747c, 0xc6cbd2], wallHall: [0x55595e, 0x9aa1a9], boulevard: [0xb8b3a8, 0xd3d2cc], slab: [0xc9c7c1, 0xd9dcdf] };
    for (const [k, c] of Object.entries(look)) M[k].color.setHex(c[ov ? 1 : 0]);
    const sky = world.root.getObjectByName('skyline'); if (sky) sky.visible = !ov;
  }
  for (const [l, g] of Object.entries(world.levelGroups)) g.visible = !ov || +l <= S.map.level;
  world.root.visible = details.visible = S.showModel;
  // On a level change the walk follows the plan's stairs, which the footage did not: the scan of the level being left
  // would have the camera sink through its filmed floor. It steps aside for those few metres.
  const stairs = !S.map && S.mode === 'route' && !!S.path && !!S.path.metaAt(S.s).stairs;
  if (render.stairs !== stairs) { render.stairs = stairs; setCover(); }        // ... and the plan's walls stand whole again meanwhile
  scan.group.visible = S.showScan && !stairs;
  approxUniform.value = S.hatch ? 0.16 : 0;
  camera.layers.set(0); if (ov) camera.layers.enable(1);
  scene.fog.near = ov ? 5000 : 60; scene.fog.far = ov ? 9000 : 420;
  renderer.render(scene, camera);
  if (!ov) {            // corner map: schematic plan of the current level, route and position
    const small = SMALL(), size = Math.round(Math.min(w, h) * (small ? 0.27 : 0.3)), pad = small ? 8 : Math.round(h * 0.02);
    const x = w - size - pad, y = h - size - pad - (resize.sat || 0);
    renderer.setScissorTest(true); renderer.setScissor(x, y, size, size); renderer.setViewport(x, y, size, size);
    renderer.setClearColor(0xf6f7f9, 1); renderer.clear();
    const v = S.view; mini.position.set(v.x, v.y + 300, v.z); mini.lookAt(v.x, v.y, v.z);
    const fog = scene.fog; scene.fog = null;
    scan.group.visible = false;
    renderer.render(scene, mini);
    scene.fog = fog;
  }
  placeLabel(w, h);
  placeNames(w, h);
}

// The name of the room that is lit on the map, pinned above it.
function placeLabel(w, h) {
  const el = $('maplabel'), m = S.map;
  if (!m || !m.label || !m.labelPos || m.level !== m.home) { if (!el.hidden) el.hidden = true; return; }
  const v = (placeLabel.v || (placeLabel.v = new THREE.Vector3())).copy(m.labelPos).project(camera);
  const off = v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1;
  if (el.hidden !== off) el.hidden = off;
  if (!off) el.style.transform = `translate(${((v.x * 0.5 + 0.5) * w).toFixed(1)}px, ${((-v.y * 0.5 + 0.5) * h).toFixed(1)}px) translate(-50%, -100%)`;
}

// Names on the view from above: every room, hall and foyer of the level shown (and the park, the bay, the buildings from
// far off), written wherever its shape is wide enough on screen to hold the words, so nothing is an unnamed blank.
const names = [];
function initNames() {
  const box = $('names'), KIND = { room: 'room', ballroom: 'room', hall: 'room', theatre: 'room', foyer: 'area', outdoor: 'area', water: 'ctx', park: 'ctx', site: 'ctx', base: 'far' };
  for (const f of world.feats) {
    const kind = KIND[f.kind];
    if (!kind || !f.name || !f.ring || f.ring.length < 3) continue;
    let A = 0, cx = 0, cz = 0, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < f.ring.length; i++) {
      const p = f.ring[i], q = f.ring[(i + 1) % f.ring.length], c = p[0] * q[1] - q[0] * p[1];
      A += c; cx += (p[0] + q[0]) * c; cz += (p[1] + q[1]) * c;
      x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]);
    }
    if (Math.abs(A) < 1) continue;
    const text = f.name.replace(/ footprint$/, '').replace(/ and registration.*$/, '');
    const el = document.createElement('div'); el.className = kind; el.textContent = text; el.hidden = true; box.appendChild(el);
    const ground = kind === 'ctx' || kind === 'far';
    names.push({ el, kind, id: f.id, level: ground ? -1 : f.level, pos: new THREE.Vector3(cx / (3 * A), ground ? 0 : (f.y ?? world.elevations[f.level]) + 0.4, cz / (3 * A)),
                 size: Math.max(x1 - x0, z1 - z0), w: text.length * (kind === 'ctx' || kind === 'far' ? 7.4 : 6.7) + 8, on: false, tf: '' });
  }
  const order = { room: 0, area: 1, far: 2, ctx: 3 };
  names.sort((a, b) => order[a.kind] - order[b.kind] || b.size - a.size);
}
function placeNames(w, h) {
  const m = S.map, v = placeNames.v || (placeNames.v = new THREE.Vector3());
  const mpp = m ? 1.45 * S.orbit.r / h : 0, lit = m && m.item && m.level === m.home ? (resolveTargets(m.item) || { stop: {} }).stop.features || [] : [];
  const taken = [], same = m && m.label ? m.label.toLowerCase() : '';      // the lit room already carries this name
  if (m && m.label && !$('maplabel').hidden) { const r = $('maplabel').getBoundingClientRect(); taken.push([r.left, r.top, r.right, r.bottom]); }
  for (const n of names) {
    let show = !!m && (n.level === m.level || n.level === -1) && n.size / mpp > n.w * 1.15 && !lit.includes(n.id) && !(n.kind === 'far' && mpp < 0.25) && n.el.textContent.toLowerCase() !== same;
    let x = 0, y = 0;
    if (show) {
      v.copy(n.pos); if (n.level === -1 && n.kind === 'far') v.y = world.elevations[m.level];
      v.project(camera);
      x = (v.x * 0.5 + 0.5) * w; y = (-v.y * 0.5 + 0.5) * h;
      const r = [x - n.w / 2, y - 9, x + n.w / 2, y + 9];
      show = v.z < 1 && r[2] > 0 && r[0] < w && r[3] > 0 && r[1] < h && !taken.some(t => r[0] < t[2] && r[2] > t[0] && r[1] < t[3] && r[3] > t[1]);
      if (show) taken.push(r);
    }
    if (n.on !== show) { n.on = show; n.el.hidden = !show; }
    if (show) { const tf = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`; if (tf !== n.tf) { n.tf = tf; n.el.style.transform = tf; } }
  }
}

const setText = (el, v) => { if (el._v !== v) { el._v = v; el.textContent = v; } };
function loop(t) {
  requestAnimationFrame(loop);
  const gap = t - (loop.t || t), dt = Math.min(0.05, (gap / 1000) || 0.016); loop.t = t;
  const busy = S.playing || S.keys.size > 0 || S.dragging || S.joy.x || S.joy.y || S.settle;
  if (!busy && dirty <= 0) { loop.drew = false; return; }
  if (dirty > 0) dirty--;
  update(dt);
  const hud = hudText();
  const pl = $('place'), cls = hud.cov ? 'video' : '';
  setText(pl.firstElementChild, hud.place); setText(pl.lastElementChild, hud.src); if (pl.className !== cls) pl.className = cls;
  if (S.path) setText($('dist'), S.arrived ? 'You are there' : `${Math.round(S.path.length - S.s)} m to go`);
  render();
  if (loop.drew && gap < 120) adapt(gap);
  loop.drew = true;
}

// Resolution follows the device: if frames take too long the picture is drawn a little coarser, and finer again when there is room.
function adapt(ms) {
  PR.ema += (ms - PR.ema) * 0.06;
  if (++PR.n < 50) return;
  let to = PR.now;
  if (PR.ema > 23 && PR.now > PR.min) { to = Math.max(PR.min, PR.now - 0.25); PR.drops++; }
  else if (PR.ema < 12.5 && PR.now < PR.max && PR.drops < 3) to = Math.min(PR.max, PR.now + 0.25);
  if (to !== PR.now) { PR.now = to; PR.n = 0; PR.ema = 16; renderer.setPixelRatio(to); resize(); }
}

function resize() {
  const w = W(), h = H();
  renderer.setSize(w, h, !RENDER);
  if (RENDER) { renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%'; renderer.domElement.style.objectFit = 'contain'; }
  camera.aspect = w / h; camera.updateProjectionMatrix();
  const cs = getComputedStyle(document.documentElement);
  resize.sat = parseFloat(cs.getPropertyValue('--sat')) || 0;
  mapInset();
  invalidate();
}

// ---- UI --------------------------------------------------------------------------------------------------------------------
// The address of an entry, for sharing: the tail of its official page (poster/123, session/456, 789) or the place's key.
const linkKey = (e) => (e.kind === 'place' ? 'place/' + e.stop : String(e.url || '').replace(/^\/virtual\/\d+\//, ''));
const linkOf = (e) => { const u = new URL(location.href); u.search = ''; u.hash = ''; u.searchParams.set('e', linkKey(e)); return u.href.replace(/%2F/g, '/'); };
function findByLink(key) {
  if (key.startsWith('place/')) return search.places.find(p => p.stop === key.slice(6)) || null;
  return search.top.find(e => linkKey(e) === key) || search.items.find(e => linkKey(e) === key) || null;
}

function initUI(nav) {
  let day = '', first = true;
  const days = $('days'), list = $('results');
  const now = () => Search.now(Q.get('now'));
  const mark = () => { for (const c of days.children) c.classList.toggle('on', c.dataset.d === String(day)); };
  initUI.days = () => {
    const n = now(), today = n.y === 2026 && n.mo === 12 && search.days.includes(n.day) ? n.day : null;
    day = today ?? (search.days.includes(8) ? 8 : (search.days[0] ?? ''));
    days.innerHTML = search.days.map(d => `<button data-d="${d}"${d === today ? ' class="today"' : ''}>${dayName(d).replace(' Dec', '')}</button>`).join('');
    mark();
    const on = days.querySelector('.on'); if (on) days.scrollLeft = on.offsetLeft - 40;
  };
  // One entry, the way the official calendar draws it: a bar in the colour of its kind, "Kind: title", when it ends.
  const row = (e, n, sched) => {
    const st = e.kind === 'place' ? '' : search.state(e, n);
    const when = e.kind === 'place' ? '' : sched ? (e.end ? `ends ${clock(e.end, true)}` : '') : search.when(e);
    const bits = [e.board, when, e.kind === 'place' ? '' : e.room].filter(Boolean).map(esc).join(' · ');
    const kids = e.kids ? `<button class="kids" data-kids="${e.id}">${e.kids.length.toLocaleString()} ${e.kids[0].kind === 'poster' ? 'posters' : 'talks'} ›</button>` : '';
    return `<li data-id="${e.id}" class="${S.selected && S.selected.id === e.id ? 'sel ' : ''}${st}" style="--c:${TYPE_COLOR[e.type] || '#212529'}"><div class="t">${st === 'now' ? '<span class="live">Now</span>' : ''}<span class="ty">${esc(e.type)}:</span> ${esc(e.title)}</div>${bits ? `<div class="s">${bits}</div>` : ''}${kids}</li>`;
  };
  const run = () => {
    const text = $('q').value.trim(), n = now();
    const searching = !!(text || S.browse);
    $('panel').classList.toggle('searching', searching);
    let html = '', rows, note = '';
    if (!searching) {                      // the day as it happens, under its start times
      rows = search.schedule(day);
      let last = null;
      for (const e of rows) { if (e.start !== last) { html += `<li class="hd">${esc(clock(e.start))}</li>`; last = e.start; } html += row(e, n, true); }
      if (!rows.length) note = search.items.length ? 'Nothing listed for this day' : 'Loading the programme…';
    } else {                               // search looks through every day; inside a session, through what it holds
      const r = search.query(text, { session: S.browse }, 80);
      rows = r.list;
      if (S.browse) html += `<li class="back" data-back="1">‹ ${esc(S.browse.title)}</li>`;
      html += rows.map(e => row(e, n, false)).join('');
      note = `${r.total.toLocaleString()} ${S.browse ? 'in this session' : r.total === 1 ? 'match' : 'matches'}${r.total > rows.length ? ` · first ${rows.length} shown, type to narrow` : ''}${search.pending ? ' · posters still loading' : ''}`;
    }
    $('count').textContent = note;
    list.innerHTML = html;
    run.list = rows;
    if (!searching && first && rows.length) {                // open today at what is on now
      first = false;
      const li = list.querySelector('li.now, li.next');
      if (li) { const hd = li.previousElementSibling && li.previousElementSibling.classList.contains('hd') ? li.previousElementSibling : li; list.scrollTop = hd.offsetTop - list.offsetTop; }
    }
  };
  $('q').addEventListener('input', () => { run(); list.scrollTop = 0; });
  days.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (!b) return; day = +b.dataset.d; S.browse = null; $('q').value = ''; mark(); first = true; list.scrollTop = 0; run(); });
  initUI.browse = (e) => { S.browse = e; $('q').value = ''; run(); list.scrollTop = 0; };
  list.addEventListener('click', (ev) => {
    const k = ev.target.closest('[data-kids]');
    if (k) return initUI.browse(search.items[+k.dataset.kids]);
    if (ev.target.closest('[data-back]')) { S.browse = null; $('q').value = ''; first = true; run(); return; }
    const li = ev.target.closest('li[data-id]');
    if (li) select(run.list.find(e => String(e.id) === li.dataset.id));
  });
  // the card of the chosen entry: its talks or posters, and sharing it
  $('detail').addEventListener('click', (ev) => {
    const k = ev.target.closest('[data-kids]');
    if (k) { initUI.browse(search.items[+k.dataset.kids]); return; }
    const sh = ev.target.closest('[data-share]');
    if (sh && S.selected) share(S.selected, sh);
  });
  // phone: the schedule is a sheet that slides up from the bottom edge
  const sheet = (open) => { document.body.classList.toggle('sheet', open); if (!open) $('q').blur(); if (S.map) { mapInset(); setTimeout(mapInset, 380); } };
  initUI.sheet = sheet;
  $('q').addEventListener('focus', () => { if (SMALL()) sheet(true); });
  const flip = () => sheet(!document.body.classList.contains('sheet'));
  $('grab').addEventListener('click', flip);
  $('tog').addEventListener('click', flip);
  // ... and it follows the finger: swipe the closed strip up from anywhere on it, pull the handle down to put it away
  const panel = $('panel');
  let pull = null, pulled = -1e9;
  const shut = () => { const cs = getComputedStyle(panel); return panel.offsetHeight - (parseFloat(cs.getPropertyValue('--peek')) || 62) - Math.max(0, parseFloat(cs.paddingBottom) - 8); };
  panel.addEventListener('pointerdown', (e) => {
    if (!SMALL() || pull || (e.pointerType === 'mouse' && e.button)) return;
    const open = document.body.classList.contains('sheet');
    if (open && !e.target.closest('#grab')) return;                 // open: the list scrolls and the buttons work as usual
    const max = shut();
    pull = { id: e.pointerId, y0: e.clientY, from: open ? 0 : max, max, y: open ? 0 : max, v: 0, ly: e.clientY, lt: e.timeStamp, on: false };
  });
  addEventListener('pointermove', (e) => {
    if (!pull || e.pointerId !== pull.id) return;
    const dy = e.clientY - pull.y0;
    if (!pull.on) {
      if (Math.abs(dy) < 8) return;
      pull.on = true; panel.classList.add('drag'); document.body.classList.add('sheetdrag'); $('q').blur();
      try { panel.setPointerCapture(e.pointerId); } catch (err) { /* the pointer is already gone */ }
    }
    pull.y = Math.max(0, Math.min(pull.max, pull.from + dy));
    panel.style.transform = `translateY(${pull.y}px)`;
    const dt = e.timeStamp - pull.lt;
    if (dt > 0) { pull.v = 0.5 * pull.v + 0.5 * (e.clientY - pull.ly) / dt; pull.ly = e.clientY; pull.lt = e.timeStamp; }
  });
  const drop = (e) => {
    if (!pull || e.pointerId !== pull.id) return;
    const d = pull;
    pull = null;
    if (!d.on) return;
    panel.classList.remove('drag'); document.body.classList.remove('sheetdrag'); panel.style.transform = '';
    pulled = performance.now();
    sheet(e.type === 'pointercancel' ? d.from === 0 : Math.abs(d.v) > 0.3 ? d.v < 0 : d.y < d.max * 0.6);   // a flick decides; a slow drag opens once it is 40% up
  };
  addEventListener('pointerup', drop);
  addEventListener('pointercancel', drop);
  panel.addEventListener('click', (e) => { if (performance.now() - pulled < 400) { e.preventDefault(); e.stopPropagation(); } }, true);   // the click that ends a drag is not a tap
  panel.addEventListener('click', (e) => { if (SMALL() && !document.body.classList.contains('sheet') && !e.target.closest('input, button, a')) sheet(true); });   // closed: a tap beside the search box opens it too
  // floors (map), and the bar
  $('lvl').innerHTML = [0, 1, 2, 3, 4, 5].map(l => `<button data-l="${l}" title="${l === 0 ? 'Ground' : 'Level ' + l}">${l === 0 ? 'G' : l}</button>`).join('');
  $('lvl').addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (!b || !S.map) return; S.map.level = +b.dataset.l; S.map.target.y = world.elevations[S.map.level]; syncBar(); });
  $('loc').addEventListener('click', () => { sheet(true); $('detail').scrollIntoView({ block: 'end' }); });
  $('look').addEventListener('click', lookAround);
  $('walk').addEventListener('click', walkThere);
  $('map').addEventListener('click', toggleOverview);
  $('play').addEventListener('click', togglePlay);
  $('progress').addEventListener('click', (e) => { if (!S.path) return; const r = e.currentTarget.getBoundingClientRect(); S.s = S.path.length * (e.clientX - r.left) / r.width; S.arrived = false; syncBar(); });
  run();
  initUI.run = run;
  setInterval(() => { if (!document.hidden && !$('panel').classList.contains('searching')) { const y = list.scrollTop; run(); list.scrollTop = y; } }, 60000);   // keep 'now' and 'next' current

  const cv = $('gl');
  const pts = new Map();           // fingers / mouse on the picture: one drags (look around, or move the map), two pinch and turn the map
  let pinch = null, moved = 0;
  const gap = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, a: Math.atan2(b[1] - a[1], b[0] - a[0]) }; };
  cv.addEventListener('pointerdown', (e) => {
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    try { cv.setPointerCapture(e.pointerId); } catch (_) { /* a pointer that is already gone */ }
    if (pts.size === 1) { S.dragging = true; moved = 0; cv.classList.add('drag'); if (!TOUCH) cv.focus(); if (!S.map) sheet(false); }
    pinch = pts.size === 2 ? { ...gap(), r: S.orbit.r, az: S.orbit.az } : null;
    if (S.map) S.map.fly = false;
  });
  cv.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p[0], dy = e.clientY - p[1]; p[0] = e.clientX; p[1] = e.clientY;
    moved += Math.abs(dx) + Math.abs(dy);
    if (S.map) {
      const o = S.orbit, m = S.map;
      if (pinch && pts.size === 2) { const g = gap(); let da = g.a - pinch.a; da = Math.atan2(Math.sin(da), Math.cos(da)); o.r = Math.max(40, Math.min(900, pinch.r * pinch.d / g.d)); o.az = pinch.az + da; return; }
      if (pts.size > 1) return;
      if (e.shiftKey || e.buttons === 2) { o.az -= dx * 0.005; o.pol = Math.max(0.12, Math.min(1.35, o.pol - dy * 0.005)); return; }
      const s = 1.45 * o.r / H(), f = s / Math.max(0.3, Math.cos(o.pol));           // metres of ground per pixel, across and up the picture
      m.target.x += -Math.cos(o.az) * dx * s - Math.sin(o.az) * dy * f;
      m.target.z += Math.sin(o.az) * dx * s - Math.cos(o.az) * dy * f;
      m.cur.copy(m.target);
      return;
    }
    if (pts.size > 1) return;
    if (S.mode === 'route') { S.yawOff += dx * 0.0034; S.pitchOff = Math.max(-1.2, Math.min(1.2, S.pitchOff + dy * 0.0034)); }
    else { S.yaw += dx * 0.0034; S.pitch = Math.max(-1.2, Math.min(1.2, S.pitch + dy * 0.0034)); }
  });
  const up = (e) => { if (!pts.delete(e.pointerId)) return; pinch = null; if (pts.size === 0) { S.dragging = false; cv.classList.remove('drag'); if (S.map && moved < 6) sheet(false); } };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  // touch: a stick for moving. Free look: walk and strafe. On a route: up / down moves along it, left / right steps sideways.
  const joy = $('joy'), knob = joy.firstElementChild;
  const unstick = () => { S.joy.x = S.joy.y = 0; knob.style.transform = ''; };
  const stick = (e) => {
    const r = joy.getBoundingClientRect(), R = r.width / 2;
    if (!(R > 4)) return unstick();                 // hidden (sheet open): no size to measure against
    let x = (e.clientX - r.left - R) / (R * 0.72), y = (e.clientY - r.top - R) / (R * 0.72);
    const L = Math.hypot(x, y); if (L > 1) { x /= L; y /= L; }
    S.joy.x = Math.abs(x) < 0.18 ? 0 : x; S.joy.y = Math.abs(y) < 0.18 ? 0 : y;
    knob.style.transform = `translate(${x * R * 0.55}px, ${y * R * 0.55}px)`;
  };
  joy.addEventListener('pointerdown', (e) => { joy.setPointerCapture(e.pointerId); stick(e); e.preventDefault(); });
  joy.addEventListener('pointermove', (e) => { if (joy.hasPointerCapture(e.pointerId)) stick(e); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) joy.addEventListener(ev, unstick);
  document.addEventListener('contextmenu', (e) => { if (TOUCH) e.preventDefault(); });
  for (const ev of ['pointerdown', 'pointerup', 'keydown', 'keyup', 'wheel', 'click', 'input', 'change']) window.addEventListener(ev, () => invalidate(3), { passive: true, capture: true });
  cv.addEventListener('pointermove', () => { if (S.dragging) invalidate(); }, { passive: true });
  document.addEventListener('visibilitychange', () => invalidate(3));
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (S.map) { S.map.fly = false; S.orbit.r = Math.max(40, Math.min(900, S.orbit.r * Math.exp(e.deltaY * 0.0012))); return; }
    if (S.mode === 'route' && S.path) S.s = Math.max(0, Math.min(S.path.length, S.s - e.deltaY * 0.02));
  }, { passive: false });
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    if (k === ' ') { e.preventDefault(); togglePlay(); }
    else if (k === 'm') toggleOverview();
    else if (k === 'escape') { if (S.mode === 'route') { clearRoute(); syncBar(); } }
    else S.keys.add(k);
  });
  window.addEventListener('keyup', (e) => S.keys.delete(e.key.toLowerCase()));
  window.addEventListener('blur', () => S.keys.clear());
  syncBar();
}

function togglePlay() {
  if (S.map || S.mode !== 'route' || !S.path) return;
  if (S.arrived) { S.s = 0; S.arrived = false; }
  S.playing = !S.playing; syncBar();
}
function toggleOverview() { if (S.map) exitMap(); else if (!(S.selected && locate(S.selected))) enterMap({ level: S.level, target: currentFloorPos(), r: 220 }); }

// The card of the chosen entry: what, when, where. What to do with it is in the bar under the picture.
function renderDetail() {
  const box = $('detail'), e = S.selected;
  if (!e) { box.hidden = true; return; }
  box.hidden = false;
  const tg = resolveTargets(e);
  const node = tg ? navi.nodes[tg.nodes[0]] : null;
  const where = node ? `Level ${node.level} · ${{ T: 'TikTok Entertainment Centre', E: 'Exhibition Centre', C: 'Convention Centre' }[node.b] || 'ICC Sydney'}` : '';
  let h = `<div class="kind" style="--c:${TYPE_COLOR[e.type] || '#212529'}">${esc(e.type)}</div><h2>${esc(e.title)}</h2>`;
  if (e.kind === 'poster') {
    h += `<div class="meta">${esc(e.authors || '')}</div><div class="meta"><b>${esc(e.session)}</b> · ${esc(search.when(e))}</div><div class="board">Board ${esc(e.board || '—')}</div><div class="meta">${esc(e.room)}${where ? ' · ' + where : ''}</div>`;
    h += `<div class="note">The programme gives the board number, not where each board stands: look for ${esc(e.board || 'the number')} on the aisle signs in the hall.</div>`;
  } else if (e.kind === 'session') {
    h += `<div class="meta">${esc(search.when(e))}</div><div class="meta"><b>${esc(e.room || 'No room listed')}</b>${where ? ' · ' + where : ''}</div>`;
    if (tg && tg.stop.hint) h += `<div class="note">${esc(tg.stop.hint)}</div>`;
    if (e.kids) {
      const posters = e.kids[0].kind === 'poster';
      if (!posters) h += `<ol>${e.kids.slice(0, 8).map(k => `<li><span class="muted">${esc(clock(k.start))}</span> ${esc(k.title)}</li>`).join('')}</ol>`;
      if (posters || e.kids.length > 8) h += `<button class="kids" data-kids="${e.id}">${posters ? `Browse the ${e.kids.length.toLocaleString()} posters` : `All ${e.kids.length} talks`} ›</button>`;
    }
  } else { if (where) h += `<div class="meta">${where}</div>`; if (e.hint) h += `<div class="note">${esc(e.hint)}</div>`; }
  if (!tg) h += `<div class="note">The programme gives no room for this entry, so it cannot be shown in the venue.</div>`;
  h += `<div class="links"><button data-share="1">Share</button>${e.url ? `<a href="https://neurips.cc${esc(e.url)}" target="_blank" rel="noopener">Official page ↗</a>` : ''}</div><div id="sharebox" hidden></div>`;
  box.innerHTML = h;
}

// Sharing an entry: the phone's own share sheet where there is one, and always the link with its QR code to show or copy.
async function share(e, btn) {
  const url = linkOf(e), box = $('sharebox');
  if (!box.hidden) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = `<div class="qr">${qrSvg(url)}</div><div class="url">${esc(url)}</div><div class="row"><button data-copy="1" class="primary">Copy link</button>${navigator.share ? '<button data-native="1">Share…</button>' : ''}</div>`;
  box.querySelector('[data-copy]').addEventListener('click', async (ev) => {
    try { await navigator.clipboard.writeText(url); ev.target.textContent = 'Copied'; }
    catch (_) { const r = document.createRange(); r.selectNodeContents(box.querySelector('.url')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); ev.target.textContent = 'Select and copy'; }
  });
  const nat = box.querySelector('[data-native]');
  if (nat) nat.addEventListener('click', () => { navigator.share({ title: e.title, text: `${e.title} · ICC Sydney`, url }).catch(() => {}); });
  box.scrollIntoView({ block: 'nearest' });
}

function autoRoute() {
  const q = Q.get('to').toLowerCase();
  const { list } = search.query(q, {}, 5);
  const item = list[0];
  if (!item) return;
  S.selected = item;
  if (Q.get('from') && navi.nodes[Q.get('from')]) standAt(Q.get('from'));
  walkTo(item, Q.get('from') && navi.nodes[Q.get('from')] ? Q.get('from') : 'here');
  if (!Q.has('autoplay') && !RENDER) { S.playing = false; syncBar(); }
  $('q').value = Q.get('to'); initUI.run();
}

// ---- MP4 capture: deterministic frames posted to serve.py ---------------------------------------------------------
async function runCapture() {
  const fps = +(Q.get('fps') || 30), name = Q.get('name') || 'icc-walk', dt = 1 / fps;
  const w = W(), h = H();
  const comp = document.createElement('canvas'); comp.width = w; comp.height = h;
  const g = comp.getContext('2d');
  await fetch('/capture/start', { method: 'POST' });
  S.mult = +(Q.get('speed') || 2);
  if (S.showScan) { for (const lv of new Set(S.path ? S.path.pts.map(p => navi.levelOfY(p.y)) : [S.level])) await scan.showLevel(lv); }
  update(dt); await scan.showLevel(S.level); await scan.settle(S.view.x, S.view.z);
  // Script: walk; at each cue distance pause, look around, step sideways (parallax), then carry on.
  let cues = (Q.get('cues') || '0.18,0.55').split(',').map(Number).filter(x => x > 0 && x < 1).map(f => f * (S.path ? S.path.length : 0));
  const cols = [...((DET.theatre || {}).columns || []), ...((DET.concourse || {}).columns || [])];
  const clearance = (s) => { const p = S.path.at(s); let d = 1e9; for (const c of cols) d = Math.min(d, Math.hypot(c[0] - p.x, c[1] - p.z)); return d; };
  cues = cues.map(c => { let best = c, bd = clearance(c); for (let s = c; s < Math.min(c + 12, S.path.length - 3); s += 0.5) { const d = clearance(s); if (d > bd + 0.3) { bd = d; best = s; } if (bd > 4.5) break; } return best; });
  const ease = (u) => u * u * (3 - 2 * u);
  const acts = [];
  const look = (yaw, pitch, sec) => { let y0, p0; acts.push({ n: Math.round(sec * fps), f: (u, i) => { if (i === 0) { y0 = S.yawOff; p0 = S.pitchOff; } S.yawOff = y0 + (yaw - y0) * ease(u); S.pitchOff = p0 + (pitch - p0) * ease(u); } }); };
  const strafe = (m, sec) => { let o0; acts.push({ n: Math.round(sec * fps), f: (u, i) => { if (i === 0) o0 = S.off.clone(); const yw = S.baseYaw + S.yawOff; S.off.set(o0.x + Math.cos(yw) * m * ease(u), 0, o0.z - Math.sin(yw) * m * ease(u)); } }); };
  const walk = (until) => acts.push({ until });
  for (const c of cues) { walk(c); look(0.9, 0.05, 1.6); look(-0.9, 0.05, 2.6); look(0, 0, 1.4); strafe(1.6, 1.6); strafe(-3.2, 2.6); strafe(1.6, 1.6); }
  walk(Infinity);
  S.script = true;
  let frame = 0;
  const shoot = async () => {
    update.capture = true; render();
    g.drawImage(renderer.domElement, 0, 0, w, h);
    const hud = hudText();
    g.font = '600 20px Helvetica, Arial, sans-serif'; g.textBaseline = 'middle';
    const tw = g.measureText(hud.chip).width + 28;
    g.fillStyle = 'rgba(14,14,20,.78)'; g.beginPath(); g.roundRect(24, 22, tw, 36, 18); g.fill();
    g.strokeStyle = hud.cov ? '#35c486' : '#3f8bff'; g.lineWidth = 2; g.stroke();
    g.fillStyle = hud.cov ? '#8be8bf' : '#a9c8ff'; g.fillText(hud.chip, 38, 41);
    g.font = '600 18px Helvetica, Arial, sans-serif'; g.fillStyle = '#fff'; g.shadowColor = 'rgba(0,0,0,.9)'; g.shadowBlur = 6;
    g.fillText(hud.place, 26, 80);
    if (S.dest) g.fillText('Walking to: ' + (S.dest.item.board ? S.dest.item.board + ' · ' : '') + S.dest.item.title.slice(0, 70), 26, h - 28);
    g.shadowBlur = 0;
    // Synchronous encode: toBlob waits for idle time, which a background tab only gets about once a second.
    const url = comp.toDataURL('image/jpeg', 0.92), bin = atob(url.slice(url.indexOf(',') + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    await fetch('/capture/frame?i=' + frame++, { method: 'POST', body: bytes });
  };
  const maxFrames = +(Q.get('max') || 5400);
  for (const a of acts) {
    if (a.until !== undefined) {
      S.playing = true;
      while (S.playing && S.s < a.until && frame < maxFrames) {
        update(dt);
        if (frame % 15 === 0) await scan.settle(S.view.x, S.view.z, 80);      // nothing pops in mid-shot
        await shoot();
      }
    } else {
      S.playing = false;
      for (let i = 0; i < a.n && frame < maxFrames; i++) { a.f((i + 1) / a.n, i); update(dt); await shoot(); }
    }
  }
  for (let i = 0; i < fps && frame < maxFrames; i++) { update(dt); await shoot(); }
  const r = await (await fetch(`/capture/finish?fps=${fps}&name=${encodeURIComponent(name)}`, { method: 'POST' })).json();
  document.title = r.ok ? 'CAPTURE DONE' : 'CAPTURE FAILED';
  window.CAPTURE = r;
  console.log('capture', JSON.stringify(r));
}
