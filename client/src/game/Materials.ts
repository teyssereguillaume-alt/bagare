/**
 * Matériaux « toon » et textures générées procéduralement (aucun asset
 * externe : pas de problème de licence).
 */
import * as THREE from 'three';

let gradient: THREE.DataTexture | null = null;

/** Rampe d'ombrage en 3 paliers pour l'effet cartoon. */
export function toonGradient(): THREE.DataTexture {
  if (gradient) return gradient;
  const data = new Uint8Array([90, 90, 90, 255, 175, 175, 175, 255, 255, 255, 255, 255]);
  gradient = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  gradient.minFilter = THREE.NearestFilter;
  gradient.magFilter = THREE.NearestFilter;
  gradient.generateMipmaps = false;
  gradient.needsUpdate = true;
  return gradient;
}

const toonCache = new Map<string, THREE.MeshToonMaterial>();

export function toon(color: number, opts: { map?: THREE.Texture; emissive?: number; key?: string } = {}): THREE.MeshToonMaterial {
  const key = `${color}|${opts.key ?? opts.map?.uuid ?? ''}|${opts.emissive ?? 0}`;
  let m = toonCache.get(key);
  if (!m) {
    m = new THREE.MeshToonMaterial({ color, gradientMap: toonGradient(), map: opts.map ?? null });
    if (opts.emissive) {
      m.emissive = new THREE.Color(opts.emissive);
      m.emissiveIntensity = 1;
    }
    toonCache.set(key, m);
  }
  return m;
}

let outlineMat: THREE.MeshBasicMaterial | null = null;
export function outlineMaterial(): THREE.MeshBasicMaterial {
  outlineMat ??= new THREE.MeshBasicMaterial({ color: 0x1d1b3a, side: THREE.BackSide });
  return outlineMat;
}

/** Ajoute un contour noir (technique de la coque inversée). */
export function addOutline(mesh: THREE.Mesh, thickness = 0.04): THREE.Mesh {
  const o = new THREE.Mesh(mesh.geometry, outlineMaterial());
  const g = mesh.geometry;
  g.computeBoundingBox();
  const size = new THREE.Vector3();
  g.boundingBox!.getSize(size);
  o.scale.set(1 + (2 * thickness) / Math.max(size.x, 0.01), 1 + (2 * thickness) / Math.max(size.y, 0.01), 1 + (2 * thickness) / Math.max(size.z, 0.01));
  o.userData.isOutline = true;
  o.castShadow = false;
  o.receiveShadow = false;
  mesh.add(o);
  return o;
}

// ---------------------------------------------------------------- Textures
const texCache = new Map<string, THREE.CanvasTexture>();

function canvasTexture(key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void, repeat = true): THREE.CanvasTexture {
  const cached = texCache.get(key);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  texCache.set(key, t);
  return t;
}

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

/** Clone une texture mise en cache avec une répétition propre. */
export function repeated(tex: THREE.Texture, rx: number, ry: number): THREE.Texture {
  const t = tex.clone();
  t.repeat.set(rx, ry);
  t.needsUpdate = true;
  return t;
}

export function floorTexture(): THREE.CanvasTexture {
  return canvasTexture('floor', 256, 256, (ctx) => {
    ctx.fillStyle = '#a8b3c2';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#97a2b3';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillRect(128, 128, 128, 128);
    ctx.strokeStyle = '#7c879a';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 252, 252);
    ctx.strokeRect(128, 0, 0, 256);
    ctx.beginPath();
    ctx.moveTo(128, 0);
    ctx.lineTo(128, 256);
    ctx.moveTo(0, 128);
    ctx.lineTo(256, 128);
    ctx.stroke();
    // petites taches d'usure
    ctx.fillStyle = 'rgba(60,70,90,0.08)';
    for (let i = 0; i < 30; i++) {
      ctx.beginPath();
      ctx.arc(Math.random() * 256, Math.random() * 256, 4 + Math.random() * 14, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

export function brickTexture(): THREE.CanvasTexture {
  return canvasTexture('brick', 256, 256, (ctx) => {
    ctx.fillStyle = '#e9e1d3';
    ctx.fillRect(0, 0, 256, 256);
    const bh = 32;
    for (let row = 0; row < 8; row++) {
      const off = row % 2 ? 32 : 0;
      for (let col = -1; col < 5; col++) {
        const x = col * 64 + off;
        const shade = 230 + Math.floor(Math.random() * 25);
        ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
        ctx.fillRect(x + 3, row * bh + 3, 58, bh - 6);
      }
    }
  });
}

export function woodTexture(): THREE.CanvasTexture {
  return canvasTexture('wood', 128, 128, (ctx) => {
    ctx.fillStyle = '#d99a52';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#c4823d';
    for (let i = 0; i < 4; i++) ctx.fillRect(0, i * 32 + 28, 128, 4);
    ctx.strokeStyle = '#7a4a1f';
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, 118, 118);
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(10, 10);
    ctx.lineTo(118, 118);
    ctx.stroke();
  }, false);
}

export function hazardTexture(): THREE.CanvasTexture {
  return canvasTexture('hazard', 128, 128, (ctx) => {
    ctx.fillStyle = '#ffd23f';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#1d1b3a';
    for (let i = -2; i < 6; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 32, 0);
      ctx.lineTo(i * 32 + 16, 0);
      ctx.lineTo(i * 32 + 16 + 128, 128);
      ctx.lineTo(i * 32 + 128, 128);
      ctx.fill();
    }
  });
}

export function grateTexture(): THREE.CanvasTexture {
  return canvasTexture('grate', 128, 128, (ctx) => {
    ctx.fillStyle = '#5c6b80';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = '#46546a';
    ctx.lineWidth = 6;
    for (let i = 0; i <= 128; i += 16) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 128);
      ctx.moveTo(0, i);
      ctx.lineTo(128, i);
      ctx.stroke();
    }
  });
}

export function beltTexture(): THREE.CanvasTexture {
  return canvasTexture('belt', 128, 64, (ctx) => {
    ctx.fillStyle = '#2b2d42';
    ctx.fillRect(0, 0, 128, 64);
    ctx.fillStyle = '#3d405b';
    for (let i = 0; i < 128; i += 16) ctx.fillRect(i, 0, 6, 64);
  });
}

export function corrugatedTexture(): THREE.CanvasTexture {
  return canvasTexture('corrugated', 128, 128, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 16, 0);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.5, '#cfd6e0');
    g.addColorStop(1, '#ffffff');
    for (let x = 0; x < 128; x += 16) {
      ctx.save();
      ctx.translate(x, 0);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 16, 128);
      ctx.restore();
    }
  });
}

export function letterTexture(letter: string, color: number): THREE.CanvasTexture {
  return canvasTexture(`letter-${letter}-${color}`, 128, 128, (ctx) => {
    ctx.fillStyle = hex(color);
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, 108, 108);
    ctx.font = 'bold 84px "Luckiest Guy", "Fredoka", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#1d1b3a';
    ctx.strokeText(letter, 64, 70);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(letter, 64, 70);
  }, false);
}

export function textTexture(text: string, bg: number, fg = '#ffffff', w = 512, h = 128): THREE.CanvasTexture {
  return canvasTexture(`text-${text}-${bg}-${fg}`, w, h, (ctx) => {
    ctx.fillStyle = hex(bg);
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#1d1b3a';
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, w - 14, h - 14);
    let size = Math.floor(h * 0.55);
    ctx.font = `${size}px "Luckiest Guy", "Fredoka", sans-serif`;
    while (ctx.measureText(text).width > w * 0.88 && size > 12) {
      size -= 2;
      ctx.font = `${size}px "Luckiest Guy", "Fredoka", sans-serif`;
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#1d1b3a';
    ctx.strokeText(text, w / 2, h / 2 + 4);
    ctx.fillStyle = fg;
    ctx.fillText(text, w / 2, h / 2 + 4);
  }, false);
}

export function stripeTexture(a: number, b: number): THREE.CanvasTexture {
  return canvasTexture(`stripe-${a}-${b}`, 64, 64, (ctx) => {
    ctx.fillStyle = hex(a);
    ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = hex(b);
    ctx.fillRect(0, 20, 64, 24);
  });
}

/** Petite texture ronde douce pour les particules. */
export function softDotTexture(): THREE.CanvasTexture {
  return canvasTexture('softdot', 64, 64, (ctx) => {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.8)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }, false);
}

export function starTexture(): THREE.CanvasTexture {
  return canvasTexture('star', 128, 128, (ctx) => {
    ctx.translate(64, 64);
    ctx.fillStyle = '#fff6b0';
    ctx.strokeStyle = '#ff9f1c';
    ctx.lineWidth = 6;
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const r = i % 2 === 0 ? 60 : 26;
      const a = (i / 16) * Math.PI * 2;
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }, false);
}

/** Bulle « BD » (POW !, BOUM !) pour les impacts. */
export function comicTexture(word: string, color: string): THREE.CanvasTexture {
  return canvasTexture(`comic-${word}-${color}`, 256, 160, (ctx) => {
    ctx.translate(128, 80);
    ctx.fillStyle = color;
    ctx.strokeStyle = '#1d1b3a';
    ctx.lineWidth = 8;
    ctx.beginPath();
    for (let i = 0; i < 24; i++) {
      const r = i % 2 === 0 ? 76 : 54;
      const a = (i / 24) * Math.PI * 2;
      ctx.lineTo(Math.cos(a) * r * 1.5, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.font = '54px "Luckiest Guy", "Fredoka", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 8;
    ctx.strokeText(word, 0, 6);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(word, 0, 6);
  }, false);
}

// ---------------------------------------------------------------- Textures des arènes
// Les tirages aléatoires utilisent un générateur à graine fixe : la même
// texture est produite à chaque chargement.
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Asphalte de la ville. */
export function asphaltTexture(): THREE.CanvasTexture {
  return canvasTexture('asphalt', 256, 256, (ctx) => {
    const r = rng(11);
    ctx.fillStyle = '#5d6470';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 900; i++) {
      const v = 70 + Math.floor(r() * 50);
      ctx.fillStyle = `rgb(${v},${v + 4},${v + 12})`;
      ctx.fillRect(r() * 256, r() * 256, 2 + r() * 3, 2 + r() * 3);
    }
  });
}

/** Façade d'immeuble : mur coloré, une fenêtre par tuile, bandeau d'étage. */
export function facadeTexture(color: number): THREE.CanvasTexture {
  return canvasTexture(`facade-${color}`, 128, 128, (ctx) => {
    ctx.fillStyle = hex(color);
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(0, 118, 128, 10);
    ctx.fillStyle = '#1d1b3a';
    ctx.fillRect(30, 26, 68, 70);
    const g = ctx.createLinearGradient(0, 30, 0, 92);
    g.addColorStop(0, '#bfe9ff');
    g.addColorStop(1, '#6fb6e8');
    ctx.fillStyle = g;
    ctx.fillRect(36, 32, 56, 58);
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillRect(42, 38, 10, 30);
    ctx.fillStyle = '#1d1b3a';
    ctx.fillRect(62, 32, 4, 58);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(26, 96, 76, 6);
  });
}

/** Béton clair (passerelles, échafaudages, rampes de la ville). */
export function concreteTexture(): THREE.CanvasTexture {
  return canvasTexture('concrete', 128, 128, (ctx) => {
    const r = rng(23);
    ctx.fillStyle = '#e3e6ea';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = '#b8bec8';
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, 125, 125);
    ctx.fillStyle = 'rgba(80,90,110,0.08)';
    for (let i = 0; i < 25; i++) {
      ctx.beginPath();
      ctx.arc(r() * 128, r() * 128, 2 + r() * 8, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

/** Marches (rampes de la ville) : bandes alternées. */
export function stepsTexture(): THREE.CanvasTexture {
  return canvasTexture('steps', 64, 64, (ctx) => {
    ctx.fillStyle = '#d9dde3';
    ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = '#aab1bd';
    ctx.fillRect(0, 0, 64, 10);
    ctx.fillRect(0, 32, 64, 10);
  });
}

/** Sol de la station : grandes plaques rivetées. */
export function metalPanelTexture(): THREE.CanvasTexture {
  return canvasTexture('metal-panel', 256, 256, (ctx) => {
    ctx.fillStyle = '#9aa7bd';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#8b98af';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillRect(128, 128, 128, 128);
    ctx.strokeStyle = '#5c6880';
    ctx.lineWidth = 4;
    for (const o of [0, 128]) {
      ctx.strokeRect(o + 2, 2, 124, 124);
      ctx.strokeRect(o + 2, 130, 124, 124);
    }
    ctx.fillStyle = '#4f5a70';
    for (const x of [12, 116, 140, 244])
      for (const y of [12, 116, 140, 244]) {
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
  });
}

/** Coque de la station : panneaux avec liseré lumineux. */
export function hullTexture(): THREE.CanvasTexture {
  return canvasTexture('hull', 128, 128, (ctx) => {
    ctx.fillStyle = '#e8edf6';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#d3dbe9';
    ctx.fillRect(0, 64, 128, 64);
    ctx.strokeStyle = '#8f9bb3';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 124, 124);
    ctx.beginPath();
    ctx.moveTo(0, 64);
    ctx.lineTo(128, 64);
    ctx.stroke();
    ctx.fillStyle = '#4cc9f0';
    ctx.fillRect(10, 54, 40, 6);
  });
}

/** Caisse métallique de la station. */
export function metalCrateTexture(): THREE.CanvasTexture {
  return canvasTexture('metal-crate', 128, 128, (ctx) => {
    ctx.fillStyle = '#b8c2d6';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#ff9f1c';
    ctx.fillRect(0, 0, 128, 18);
    ctx.fillRect(0, 110, 128, 18);
    ctx.strokeStyle = '#3d4a63';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, 120, 120);
    ctx.fillStyle = '#3d4a63';
    ctx.font = 'bold 40px "Luckiest Guy", "Fredoka", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('DZ', 64, 66);
  }, false);
}

/** Sable avec petites ondulations. */
export function sandTexture(): THREE.CanvasTexture {
  return canvasTexture('sand', 256, 256, (ctx) => {
    const r = rng(37);
    ctx.fillStyle = '#efcf96';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = 'rgba(190,140,80,0.35)';
    ctx.lineWidth = 3;
    for (let y = 8; y < 256; y += 22) {
      ctx.beginPath();
      for (let x = 0; x <= 256; x += 8) ctx.lineTo(x, y + Math.sin(x / 20 + y) * 4);
      ctx.stroke();
    }
    for (let i = 0; i < 300; i++) {
      ctx.fillStyle = r() < 0.5 ? 'rgba(255,240,210,0.6)' : 'rgba(170,120,60,0.35)';
      ctx.fillRect(r() * 256, r() * 256, 2, 2);
    }
  });
}

/** Roche stratifiée des falaises (bandes horizontales). */
export function rockTexture(): THREE.CanvasTexture {
  return canvasTexture('rock', 256, 256, (ctx) => {
    const r = rng(41);
    const bands = ['#d68c55', '#c77a46', '#e09b62', '#b96d3c', '#d99a63', '#c4733f'];
    // Strates ondulées d'épaisseur variable (raccord horizontal : période 256)
    const edges: number[] = [0];
    while (edges[edges.length - 1]! < 256) edges.push(edges[edges.length - 1]! + 18 + Math.floor(r() * 34));
    const phase = edges.map(() => r() * Math.PI * 2);
    const amp = edges.map(() => 2 + r() * 5);
    const wave = (k: number, x: number) => (k === 0 ? 0 : edges[k]! + Math.sin((x / 256) * Math.PI * 2 * 2 + phase[k]!) * amp[k]!);
    for (let k = 0; k < edges.length - 1; k++) {
      ctx.fillStyle = bands[k % bands.length]!;
      ctx.beginPath();
      ctx.moveTo(0, wave(k, 0));
      for (let x = 0; x <= 256; x += 8) ctx.lineTo(x, wave(k, x));
      for (let x = 256; x >= 0; x -= 8) ctx.lineTo(x, wave(k + 1, x) + 1);
      ctx.closePath();
      ctx.fill();
      // Ombre douce sous chaque strate
      ctx.strokeStyle = 'rgba(90,45,20,0.28)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = 0; x <= 256; x += 8) ctx[x ? 'lineTo' : 'moveTo'](x, wave(k + 1, x) - 1);
      ctx.stroke();
    }
    // Taches claires et sombres irrégulières
    for (let k = 0; k < 70; k++) {
      ctx.fillStyle = r() < 0.5 ? 'rgba(255,230,190,0.18)' : 'rgba(90,45,20,0.14)';
      ctx.beginPath();
      ctx.ellipse(r() * 256, r() * 256, 3 + r() * 14, 2 + r() * 6, r() * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
    // Fissures
    ctx.strokeStyle = 'rgba(70,35,15,0.4)';
    ctx.lineWidth = 1.5;
    for (let k = 0; k < 7; k++) {
      let x = r() * 256;
      let y = r() * 256;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let st = 0; st < 4; st++) {
        x += (r() - 0.5) * 14;
        y += 6 + r() * 10;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  });
}

/** Planches de bois (tour de guet, rampes du désert). */
export function plankTexture(): THREE.CanvasTexture {
  return canvasTexture('planks', 128, 128, (ctx) => {
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = i % 2 ? '#c08552' : '#b07444';
      ctx.fillRect(0, i * 32, 128, 32);
      ctx.fillStyle = '#6b3e1e';
      ctx.fillRect(0, i * 32 + 29, 128, 3);
      ctx.fillRect(((i * 53) % 100) + 10, i * 32, 3, 29);
    }
  });
}

/** Sol du pénitencier : grandes dalles de béton ciré, joints sombres, traces d'usure. */
export function prisonFloorTexture(): THREE.CanvasTexture {
  return canvasTexture('prison-floor', 256, 256, (ctx) => {
    const r = rng(71);
    ctx.fillStyle = '#b4b9bf';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#a7adb4';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillRect(128, 128, 128, 128);
    for (let i = 0; i < 700; i++) {
      const v = 150 + Math.floor(r() * 50);
      ctx.fillStyle = `rgba(${v},${v + 3},${v + 8},0.5)`;
      ctx.fillRect(r() * 256, r() * 256, 2, 2);
    }
    ctx.strokeStyle = '#7d848d';
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, 253, 253);
    ctx.beginPath();
    ctx.moveTo(128, 0);
    ctx.lineTo(128, 256);
    ctx.moveTo(0, 128);
    ctx.lineTo(256, 128);
    ctx.stroke();
  });
}

/** Grillage (losanges) sur fond transparent : à utiliser avec alphaTest. */
export function chainLinkTexture(): THREE.CanvasTexture {
  return canvasTexture('chain-link', 64, 64, (ctx) => {
    ctx.clearRect(0, 0, 64, 64);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (const o of [-64, 0, 64]) {
      ctx.moveTo(o, 0);
      ctx.lineTo(o + 64, 64);
      ctx.moveTo(o + 64, 0);
      ctx.lineTo(o, 64);
    }
    ctx.stroke();
  });
}

/** Marquages au sol (décalques). */
export function decalTexture(type: string): THREE.CanvasTexture {
  return canvasTexture(`decal-${type}`, 256, 256, (ctx) => {
    const r = rng(53);
    switch (type) {
      case 'road': {
        ctx.fillStyle = '#4a505b';
        ctx.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 600; i++) {
          const v = 60 + Math.floor(r() * 40);
          ctx.fillStyle = `rgb(${v},${v + 4},${v + 10})`;
          ctx.fillRect(r() * 256, r() * 256, 3, 3);
        }
        ctx.fillStyle = '#f8f9fa';
        ctx.fillRect(0, 6, 256, 8);
        ctx.fillRect(0, 242, 256, 8);
        ctx.fillStyle = '#ffd23f';
        ctx.fillRect(20, 122, 100, 12);
        ctx.fillRect(148, 122, 100, 12);
        break;
      }
      case 'crosswalk':
        ctx.fillStyle = 'rgba(0,0,0,0)';
        ctx.clearRect(0, 0, 256, 256);
        ctx.fillStyle = '#f8f9fa';
        ctx.fillRect(10, 64, 236, 128);
        break;
      case 'sidewalk':
        ctx.fillStyle = '#cfd4dc';
        ctx.fillRect(0, 0, 256, 256);
        ctx.strokeStyle = '#a9b0bc';
        ctx.lineWidth = 6;
        ctx.strokeRect(3, 3, 250, 250);
        break;
      case 'grass':
        ctx.fillStyle = '#7bc96f';
        ctx.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 500; i++) {
          ctx.fillStyle = r() < 0.5 ? '#5fae55' : '#9bdc8a';
          ctx.fillRect(r() * 256, r() * 256, 3, 7);
        }
        break;
      case 'water': {
        const g = ctx.createLinearGradient(0, 0, 256, 256);
        g.addColorStop(0, '#48cae4');
        g.addColorStop(1, '#0096c7');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 256, 256);
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx.lineWidth = 5;
        for (let i = 0; i < 10; i++) {
          const x = r() * 220;
          const y = r() * 240;
          ctx.beginPath();
          ctx.arc(x + 18, y, 18, Math.PI * 0.15, Math.PI * 0.85);
          ctx.stroke();
        }
        break;
      }
      case 'helipad':
        ctx.fillStyle = '#3d4a63';
        ctx.fillRect(0, 0, 256, 256);
        ctx.strokeStyle = '#ffd23f';
        ctx.lineWidth = 14;
        ctx.beginPath();
        ctx.arc(128, 128, 104, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 150px "Luckiest Guy", "Fredoka", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('H', 128, 140);
        break;
      case 'stripes':
        ctx.fillStyle = '#ffd23f';
        ctx.fillRect(0, 0, 256, 256);
        ctx.fillStyle = '#1d1b3a';
        for (let i = -4; i < 8; i++) {
          ctx.beginPath();
          ctx.moveTo(i * 64, 0);
          ctx.lineTo(i * 64 + 32, 0);
          ctx.lineTo(i * 64 + 32 + 256, 256);
          ctx.lineTo(i * 64 + 256, 256);
          ctx.fill();
        }
        break;
      case 'court': {
        // Terrain de basket de la cour (long selon X) : fond vert, raquettes ocre, lignes blanches.
        ctx.fillStyle = '#4f7f6c';
        ctx.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 500; i++) {
          ctx.fillStyle = r() < 0.5 ? 'rgba(40,70,58,0.35)' : 'rgba(140,180,160,0.25)';
          ctx.fillRect(r() * 256, r() * 256, 2, 2);
        }
        ctx.fillStyle = '#c8794a';
        ctx.fillRect(8, 98, 50, 60);
        ctx.fillRect(198, 98, 50, 60);
        ctx.strokeStyle = '#f8f9fa';
        ctx.lineWidth = 5;
        ctx.strokeRect(8, 8, 240, 240);
        ctx.beginPath();
        ctx.moveTo(128, 8);
        ctx.lineTo(128, 248);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(128, 128, 30, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeRect(8, 98, 50, 60);
        ctx.strokeRect(198, 98, 50, 60);
        ctx.beginPath();
        ctx.arc(8, 128, 92, -Math.PI / 2, Math.PI / 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(248, 128, 92, Math.PI / 2, (Math.PI * 3) / 2);
        ctx.stroke();
        break;
      }
      case 'sand':
      default:
        ctx.fillStyle = '#e2b97a';
        ctx.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 400; i++) {
          ctx.fillStyle = r() < 0.5 ? 'rgba(160,110,60,0.35)' : 'rgba(255,235,200,0.5)';
          ctx.fillRect(r() * 256, r() * 256, 3, 3);
        }
    }
  });
}

/** Herbe des îles de l'Archipel : vert tendre, touffes plus claires et plus sombres. */
export function grassTexture(): THREE.CanvasTexture {
  return canvasTexture('grass', 256, 256, (ctx) => {
    const r = rng(83);
    ctx.fillStyle = '#7ccf5a';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 60; i++) {
      ctx.fillStyle = r() < 0.5 ? 'rgba(160,230,110,0.35)' : 'rgba(60,140,50,0.25)';
      ctx.beginPath();
      ctx.ellipse(r() * 256, r() * 256, 8 + r() * 22, 6 + r() * 14, r() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(50,120,40,0.55)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 260; i++) {
      const x = r() * 256;
      const y = r() * 256;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (r() - 0.5) * 4, y - 4 - r() * 5);
      ctx.stroke();
    }
    // Quelques fleurs
    for (let i = 0; i < 14; i++) {
      ctx.fillStyle = ['#fff3b0', '#ffffff', '#ffafcc'][i % 3]!;
      ctx.beginPath();
      ctx.arc(r() * 256, r() * 256, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

/** Terre et roche sous les îles (couches brunes). */
export function earthTexture(): THREE.CanvasTexture {
  return canvasTexture('earth', 256, 256, (ctx) => {
    const r = rng(89);
    const bands = ['#8d6748', '#7a583c', '#9a7452', '#6e4f36'];
    let y = 0;
    let k = 0;
    while (y < 256) {
      const hgt = 20 + Math.floor(r() * 30);
      ctx.fillStyle = bands[k++ % bands.length]!;
      ctx.fillRect(0, y, 256, hgt);
      y += hgt;
    }
    for (let i = 0; i < 90; i++) {
      ctx.fillStyle = r() < 0.5 ? 'rgba(180,170,160,0.5)' : 'rgba(60,40,25,0.35)';
      ctx.beginPath();
      ctx.ellipse(r() * 256, r() * 256, 3 + r() * 9, 2 + r() * 6, r() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}
