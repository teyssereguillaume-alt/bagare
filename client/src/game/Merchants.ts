/**
 * Bedwars : marchands et forges de l'Archipel. Chaque île a un marchand
 * (comptoir à auvent et vendeur) et une forge (anneau de pierre où les pièces
 * s'empilent) ; au centre, un anneau doré au pied du rocher marque la forge
 * centrale. Le contenu des forges vient du serveur à chaque instantané.
 */
import * as THREE from 'three';
import { ECONOMY } from '@shared/constants/bedwars';
import type { MapDef } from '@shared/maps/types';
import type { BedwarsSnap } from '@shared/types/protocol';
import { slotColor } from './Characters';
import { addOutline, stripeTexture, textTexture, toon, woodTexture } from './Materials';

const GOLD = 0xffc83d;
const NEUTRAL = 0xb8b4c8;

interface ShopSite {
  merchant: THREE.Group;
  awning: THREE.MeshToonMaterial;
  keeper: THREE.Group;
  forge: THREE.Group;
  coins: THREE.InstancedMesh;
  glow: THREE.Mesh;
  owner: number;
  stock: number;
}

export class MerchantsView {
  readonly group = new THREE.Group();
  private readonly sites: ShopSite[] = [];
  private readonly centerCoin: THREE.Mesh;
  private readonly centerRing: THREE.Mesh;
  private time = 0;
  private readonly coinGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.05, 14);
  private readonly coinMat = toon(GOLD, { emissive: 0x5a3c00 });

  constructor(map: MapDef) {
    this.group.name = 'merchants';
    (map.bases ?? []).forEach((b, i) => this.sites.push(this.build(i, b.merchant.pos, b.merchant.yaw, b.forge)));
    // Forge centrale : anneau doré au sol autour du rocher, grosse pièce qui tourne au-dessus.
    this.centerRing = new THREE.Mesh(
      new THREE.RingGeometry(ECONOMY.centerRadius - 0.25, ECONOMY.centerRadius, 48),
      new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.centerRing.rotation.x = -Math.PI / 2;
    this.centerRing.position.y = 0.03;
    this.centerRing.name = 'center-forge';
    this.group.add(this.centerRing);
    this.centerCoin = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.16, 28), toon(GOLD, { emissive: 0x6a4800 }));
    this.centerCoin.rotation.x = Math.PI / 2;
    this.centerCoin.position.set(0, 6.6, 0);
    addOutline(this.centerCoin, 0.04);
    this.group.add(this.centerCoin);
  }

  /** Propriétaires des bases (couleur de l'auvent) et pièces dans chaque forge. */
  sync(bw: BedwarsSnap | null | undefined): void {
    const owners = new Map<number, number>();
    if (bw) bw.b.forEach((base, slot) => base >= 0 && owners.set(base, slot));
    this.sites.forEach((site, i) => {
      const owner = owners.get(i) ?? -1;
      if (owner !== site.owner) {
        site.owner = owner;
        site.keeper.visible = owner >= 0;
      }
      // Couleur du propriétaire (ou de son équipe) : recalculée à chaque fois, elle peut changer d'un match à l'autre.
      site.awning.color.setHex(owner >= 0 ? slotColor(owner) : NEUTRAL);
      const stock = bw?.f[i] ?? 0;
      if (stock !== site.stock) {
        site.stock = stock;
        site.coins.count = Math.min(stock, ECONOMY.forgeMax);
      }
      site.glow.visible = owner >= 0;
    });
  }

  /** Pièces dans la forge d'une base (débogage). */
  forgeStock(base: number): number {
    return this.sites[base]?.stock ?? 0;
  }

  get merchantCount(): number {
    return this.sites.filter((s) => s.keeper.visible).length;
  }

  update(dt: number): void {
    this.time += dt;
    this.centerCoin.rotation.z = this.time * 1.6;
    this.centerCoin.position.y = 6.6 + Math.sin(this.time * 2) * 0.15;
    (this.centerRing.material as THREE.MeshBasicMaterial).opacity = 0.45 + Math.sin(this.time * 3) * 0.15;
    for (const s of this.sites) {
      if (!s.keeper.visible) continue;
      // Le vendeur se balance un peu (vivant) ; la forge luit.
      s.keeper.rotation.y = Math.sin(this.time * 1.3 + s.owner) * 0.25;
      (s.glow.material as THREE.MeshBasicMaterial).opacity = 0.35 + Math.sin(this.time * 4 + s.owner) * 0.15;
    }
  }

  private build(index: number, pos: readonly number[], yaw: number, forgePos: readonly number[]): ShopSite {
    // ---- Marchand : comptoir face au lit (avant local : -Z), vendeur derrière, auvent rayé.
    const m = new THREE.Group();
    m.name = `merchant-${index}`;
    m.position.set(pos[0]!, pos[1]!, pos[2]!);
    m.rotation.y = yaw;
    const wood = toon(0xffffff, { map: woodTexture() });
    const counter = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.95, 0.5), wood);
    counter.position.set(0, 0.475, -0.3);
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.08, 0.62), toon(0x8a5a3b));
    top.position.set(0, 0.99, -0.3);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.3), toon(0xffffff, { map: textTexture('BOUTIQUE', 0xffc83d, '#ffffff', 512, 128) }));
    sign.position.set(0, 0.6, -0.556);
    sign.rotation.y = Math.PI;
    const awning = toon(NEUTRAL, { map: stripeTexture(0xffffff, 0xe8e4f4), key: `awning-${index}` }).clone();
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.1, 1.3), awning);
    roof.position.set(0, 2.25, -0.05);
    roof.rotation.x = -0.18;
    const poles = new THREE.CylinderGeometry(0.05, 0.05, 2.2, 6);
    for (const sx of [-0.75, 0.75]) for (const sz of [-0.6, 0.5]) {
      const pole = new THREE.Mesh(poles, toon(0x6b4a33));
      pole.position.set(sx, 1.1, sz);
      m.add(pole);
    }
    for (const mesh of [counter, top, roof]) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      addOutline(mesh, 0.03);
      m.add(mesh);
    }
    m.add(sign);
    // Vendeur : corps, tablier, tête et casquette (silhouette simple).
    const keeper = new THREE.Group();
    keeper.position.set(0, 0, 0.3);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 0.6, 4, 10), toon(0x4f9d69));
    body.position.y = 0.95;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 14, 10), toon(0xffd1a6));
    head.position.y = 1.62;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.23, 0.14, 12), toon(0xd94f4f));
    cap.position.y = 1.8;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.18), toon(0xd94f4f));
    visor.position.set(0, 1.75, -0.22);
    for (const mesh of [body, head, cap, visor]) {
      mesh.castShadow = true;
      addOutline(mesh, 0.025);
      keeper.add(mesh);
    }
    for (const sx of [-0.08, 0.08]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 6), toon(0x1d1b3a));
      eye.position.set(sx, 1.65, -0.2);
      keeper.add(eye);
    }
    keeper.visible = false;
    m.add(keeper);
    this.group.add(m);

    // ---- Forge : anneau de pierre, lueur dorée, pièces empilées (une par pièce en attente).
    const f = new THREE.Group();
    f.name = `forge-${index}`;
    f.position.set(forgePos[0]!, forgePos[1]!, forgePos[2]!);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.12, 8, 20), toon(0x8d8a99));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.1;
    addOutline(ring, 0.02);
    const glow = new THREE.Mesh(
      new THREE.CircleGeometry(0.55, 20),
      new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.4, depthWrite: false }),
    );
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.04;
    glow.visible = false;
    const coins = new THREE.InstancedMesh(this.coinGeo, this.coinMat, ECONOMY.forgeMax);
    const dummy = new THREE.Object3D();
    // Quatre piles de cinq pièces.
    for (let k = 0; k < ECONOMY.forgeMax; k++) {
      const pile = k % 4;
      const level = Math.floor(k / 4);
      dummy.position.set((pile % 2 ? 0.17 : -0.17), 0.06 + level * 0.055, (pile < 2 ? 0.17 : -0.17));
      dummy.rotation.y = k * 0.7;
      dummy.updateMatrix();
      coins.setMatrixAt(k, dummy.matrix);
    }
    coins.count = 0;
    coins.castShadow = true;
    f.add(ring, glow, coins);
    this.group.add(f);
    return { merchant: m, awning, keeper, forge: f, coins, glow, owner: -1, stock: 0 };
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh && o.geometry !== this.coinGeo) o.geometry.dispose();
    });
    this.coinGeo.dispose();
    this.group.clear();
  }
}
