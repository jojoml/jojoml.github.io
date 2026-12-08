// Procedural textures matched to colours seen in the walkthrough frames (no photo assets needed).
import * as THREE from 'three';

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function canvasTex(w, h, draw, { repeat = [1, 1], srgb = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(...repeat);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function speckle(g, w, h, r, n, cols, size = [1, 3], alpha = [0.15, 0.5]) {
  for (let i = 0; i < n; i++) {
    g.globalAlpha = alpha[0] + r() * (alpha[1] - alpha[0]);
    g.fillStyle = cols[(r() * cols.length) | 0];
    const s = size[0] + r() * (size[1] - size[0]);
    g.fillRect(r() * w, r() * h, s, s);
  }
  g.globalAlpha = 1;
}

function blotches(g, w, h, r, n, col, rad = [10, 40], alpha = 0.12) {
  for (let i = 0; i < n; i++) {
    const x = r() * w, y = r() * h, R = rad[0] + r() * (rad[1] - rad[0]);
    for (const [dx, dy] of [[0, 0], [w, 0], [-w, 0], [0, h], [0, -h]]) {
      const gr = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, R);
      gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalAlpha = alpha * (0.5 + r());
      g.fillStyle = gr;
      g.fillRect(x + dx - R, y + dy - R, 2 * R, 2 * R);
    }
  }
  g.globalAlpha = 1;
}

// One texture tile covers `metres` of floor; meshes use world-space UVs divided by that.
export const TEX = {};
export function buildTextures() {
  const r = rng(7);
  // Mossy yellow-green carpet of the Exhibition Centre concourse and mezzanines.
  TEX.carpetYellow = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#a9a41f'; g.fillRect(0, 0, w, h);
    blotches(g, w, h, r, 70, '#7f8a17', [14, 60], 0.35);
    blotches(g, w, h, r, 40, '#c4bb2e', [10, 50], 0.3);
    blotches(g, w, h, r, 26, '#5f7412', [6, 22], 0.4);
    speckle(g, w, h, r, 9000, ['#8c8f18', '#bdb42a', '#6f7d14'], [1, 2.5], [0.1, 0.35]);
  });
  TEX.carpetYellow.userData = { metres: 6 };
  // Grey-brown floor of the outer concourse lane (large stone-look tiles).
  TEX.tileGrey = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#6f6862'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, r, 7000, ['#787069', '#655f59', '#7d756d'], [1, 3], [0.1, 0.3]);
    g.strokeStyle = 'rgba(40,36,33,.55)'; g.lineWidth = 2;
    for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(0, i * 128); g.lineTo(w, i * 128); g.stroke(); }
    for (let j = 0; j < 4; j++) for (let i = 0; i <= 2; i++) {
      const x = i * 256 + (j % 2 ? 128 : 0);
      g.beginPath(); g.moveTo(x % w, j * 128); g.lineTo(x % w, j * 128 + 128); g.stroke();
    }
  });
  TEX.tileGrey.userData = { metres: 4.8 };
  // Dark charcoal carpet of the red theatre foyer.
  TEX.carpetCharcoal = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#4a4744'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, r, 9000, ['#57534f', '#3f3c3a', '#625d58', '#35312f'], [1, 2], [0.2, 0.6]);
  });
  TEX.carpetCharcoal.userData = { metres: 2 };
  // Pale streaked grey carpet of the Convention Centre foyers.
  TEX.carpetConv = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#9d9c98'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) {
      g.globalAlpha = 0.12 + r() * 0.3;
      g.fillStyle = ['#c9c8c4', '#75746f', '#b5b4af', '#5f5e5a', '#dad9d4'][(r() * 5) | 0];
      g.fillRect(r() * w, r() * h, 8 + r() * 38, 1.5 + r() * 2.5);
    }
    g.globalAlpha = 1;
  });
  TEX.carpetConv.userData = { metres: 4 };
  // Outdoor pavers on the covered link.
  TEX.paver = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#b9b7b2'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, r, 3000, ['#c6c4be', '#a9a7a2', '#b0aea9'], [1, 3], [0.15, 0.4]);
    g.strokeStyle = 'rgba(95,92,88,.6)'; g.lineWidth = 2;
    for (let i = 0; i <= 2; i++) { g.beginPath(); g.moveTo(0, i * 128); g.lineTo(w, i * 128); g.stroke(); }
    for (let j = 0; j < 2; j++) for (let i = 0; i <= 2; i++) {
      const x = i * 128 + (j % 2 ? 64 : 0);
      g.beginPath(); g.moveTo(x, j * 128); g.lineTo(x, j * 128 + 128); g.stroke();
    }
  });
  TEX.paver.userData = { metres: 1.6 };
  // Generic plan-based floor for levels without footage.
  TEX.floorPlan = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#8f9499'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, r, 5000, ['#9aa0a5', '#858a8f'], [1, 2.5], [0.15, 0.4]);
  });
  TEX.floorPlan.userData = { metres: 2 };
  // Vertical timber panelling (desk walls, Parkside portals, theatre walls).
  TEX.timber = canvasTex(512, 256, (g, w, h) => {
    const cols = ['#8a5a36', '#93603a', '#7f5231', '#9a673f', '#875736'];
    for (let x = 0; x < w; x += 32) {
      g.fillStyle = cols[(r() * cols.length) | 0]; g.fillRect(x, 0, 32, h);
      for (let k = 0; k < 14; k++) {
        g.globalAlpha = 0.08 + r() * 0.12; g.fillStyle = r() > 0.5 ? '#5d3a20' : '#b07a4d';
        g.fillRect(x + r() * 30, 0, 1 + r() * 2, h);
      }
      g.globalAlpha = 0.55; g.fillStyle = '#4a2e19'; g.fillRect(x, 0, 1.5, h); g.globalAlpha = 1;
    }
  });
  TEX.timber.userData = { metres: 2.4 };
  // Dark timber slat ceiling above the registration desks.
  TEX.slat = canvasTex(256, 64, (g, w, h) => {
    g.fillStyle = '#1b1512'; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 16) { g.fillStyle = ['#5d4029', '#684730', '#553a25'][(r() * 3) | 0]; g.fillRect(x + 2, 0, 9, h); }
  });
  TEX.slat.userData = { metres: 0.9 };
  // Red theatre ceiling: dark battens over a red-lit soffit.
  TEX.redCeil = canvasTex(256, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#d0121a'); gr.addColorStop(0.5, '#8f0a12'); gr.addColorStop(1, '#d0121a');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 32) { g.fillStyle = '#17100f'; g.fillRect(x, 0, 19, h); g.fillStyle = '#2a1b19'; g.fillRect(x + 19, 0, 2, h); }
  });
  TEX.redCeil.userData = { metres: 2.2 };
  // Board-marked concrete for the round columns.
  TEX.concrete = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#b9b6ae'; g.fillRect(0, 0, w, h);
    blotches(g, w, h, r, 30, '#a5a29a', [10, 50], 0.3);
    speckle(g, w, h, r, 260, ['#7d7a74', '#8c8982'], [1, 3.5], [0.3, 0.8]);
  });
  TEX.concrete.userData = { metres: 2 };
  // White ceiling tile grid with downlights.
  TEX.ceilWhite = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#e6e5e1'; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(160,160,155,.35)'; g.lineWidth = 1;
    g.strokeRect(0.5, 0.5, w - 1, h - 1);
    const gr = g.createRadialGradient(128, 128, 0, 128, 128, 16);
    gr.addColorStop(0, '#fffdf2'); gr.addColorStop(0.5, '#fff6d0'); gr.addColorStop(1, 'rgba(230,229,225,0)');
    g.fillStyle = gr; g.fillRect(100, 100, 56, 56);
  });
  TEX.ceilWhite.userData = { metres: 3 };
  // Blueprint hatch used to flag plan-based (approximate) surfaces.
  TEX.hatch = canvasTex(64, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.strokeStyle = 'rgba(40,120,255,.55)'; g.lineWidth = 5;
    for (let i = -64; i < 128; i += 32) { g.beginPath(); g.moveTo(i, 64); g.lineTo(i + 64, 0); g.stroke(); }
  });
  TEX.hatch.userData = { metres: 1.2 };
  return TEX;
}

// Text / signage rendered to a texture. Returns a mesh-ready material + aspect ratio.
export function signTexture(lines, { bg = '#22262b', fg = '#ffffff', w = 512, h = 160, font = '600 54px Helvetica, Arial, sans-serif', align = 'left', pad = 26, accent = null } = {}) {
  const t = canvasTex(w, h, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    if (accent) { g.fillStyle = accent; g.fillRect(0, 0, 14, h); }
    g.fillStyle = fg; g.font = font; g.textBaseline = 'middle'; g.textAlign = align;
    const arr = Array.isArray(lines) ? lines : [lines];
    arr.forEach((ln, i) => {
      let size = parseInt(font.match(/(\d+)px/)[1], 10);
      g.font = font;
      while (g.measureText(ln).width > w - 2 * pad && size > 12) { size -= 2; g.font = font.replace(/\d+px/, size + 'px'); }
      const x = align === 'center' ? w / 2 : pad + (accent ? 8 : 0);
      g.fillText(ln, x, h * (i + 0.5) / arr.length);
    });
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// Large numeral with a soft back-glow, as on the timber desk walls.
export function numeralTexture(ch, { fg = '#3a3633', glow = 'rgba(255,236,200,.85)' } = {}) {
  const t = canvasTex(256, 320, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.font = '700 300px Helvetica, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = glow; g.shadowBlur = 26; g.fillStyle = glow; g.fillText(ch, w / 2 + 5, h / 2 + 14);
    g.shadowBlur = 0; g.fillStyle = fg; g.fillText(ch, w / 2, h / 2 + 10);
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
