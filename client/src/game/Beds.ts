/**
 * Bedwars : lits des joueurs, dessinés à leur base (couleur du propriétaire,
 * ou de son équipe ; un seul lit par base en équipes).
 * L'état (base de chacun, lit debout ou détruit) vient du serveur à chaque
 * instantané ; un lit détruit disparaît dans un nuage de plumes.
 */
import * as THREE from 'three';
import { BEDWARS } from '@shared/constants/bedwars';
import type { MapDef } from '@shared/maps/types';
import type { BedwarsSnap } from '@shared/types/protocol';
import { slotColor } from './Characters';
import { addOutline, toon, woodTexture } from './Materials';

interface BedView {
  group: THREE.Group;
  blanket: THREE.Mesh;
  beam: THREE.Mesh;
  owner: number;
  base: number;
}

export class BedsView {
  readonly group = new THREE.Group();
  private readonly beds: BedView[] = [];
  private time = 0;
  /** Lit visé par le joueur local et avancement de sa destruction (tremblement). */
  private shake: { owner: number; p: number } = { owner: -1, p: 0 };

  constructor(
    private readonly map: MapDef,
    /** Plumes au moment de la destruction (effets du jeu). */
    private readonly onBroken: (pos: THREE.Vector3, color: number) => void,
  ) {
    this.group.name = 'beds';
  }

  /** Lits debout de chaque base, d'après l'instantané du serveur (null : pas de Bedwars). */
  sync(bw: BedwarsSnap | null | undefined): void {
    const bases = this.map.bases ?? [];
    if (!bw || bases.length === 0) {
      this.clear();
      return;
    }
    // En équipes, les coéquipiers partagent un lit : un seul est dessiné par base (le premier emplacement).
    const shown = new Set<number>();
    for (let slot = 0; slot < bw.b.length; slot++) {
      const base = bw.b[slot]!;
      const alive = bw.a[slot] === 1 && base >= 0 && base < bases.length && !shown.has(base);
      if (alive) shown.add(base);
      const idx = this.beds.findIndex((b) => b.owner === slot);
      const cur = idx >= 0 ? this.beds[idx]! : null;
      if (alive && (!cur || cur.base !== base)) {
        if (cur) this.remove(idx, false);
        this.beds.push(this.build(slot, base));
      } else if (!alive && cur) {
        this.remove(idx, true);
      }
    }
    this.shake = { owner: bw.p > 0 ? bw.t : -1, p: bw.p };
  }

  /** Centre du lit d'un joueur (pour les effets et le HUD), null s'il n'en a plus. */
  bedPosition(owner: number): THREE.Vector3 | null {
    const b = this.beds.find((x) => x.owner === owner);
    return b ? b.group.position.clone() : null;
  }

  get count(): number {
    return this.beds.length;
  }

  /** Couleur de chaque lit affiché (couverture), pour les tests. */
  get colors(): number[] {
    return this.beds.map((b) => (b.blanket.material as THREE.MeshToonMaterial).color.getHex());
  }

  update(dt: number): void {
    this.time += dt;
    for (const b of this.beds) {
      // Faisceau au-dessus du lit : repère visible de loin, qui pulse doucement.
      const m = b.beam.material as THREE.MeshBasicMaterial;
      m.opacity = 0.16 + Math.sin(this.time * 2 + b.owner) * 0.05;
      const shaking = this.shake.owner === b.owner && this.shake.p > 0;
      b.group.children[0]!.position.x = shaking ? Math.sin(this.time * 60) * 0.03 * (0.5 + this.shake.p) : 0;
    }
  }

  private build(owner: number, base: number): BedView {
    const def = this.map.bases![base]!;
    const color = slotColor(owner);
    const [w, h, l] = BEDWARS.bedSize;
    const g = new THREE.Group();
    g.name = `bed-${owner}`;
    g.position.set(def.bed.pos[0], def.bed.pos[1] - h / 2, def.bed.pos[2]);
    g.rotation.y = def.bed.yaw;
    const body = new THREE.Group();
    g.add(body);
    const wood = toon(0xffffff, { map: woodTexture() });
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w, 0.32, l), wood);
    frame.position.y = 0.16;
    const legs = new THREE.BoxGeometry(0.14, 0.16, 0.14);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(legs, wood);
      leg.position.set(sx * (w / 2 - 0.1), 0.02, sz * (l / 2 - 0.1));
      body.add(leg);
    }
    const mattress = new THREE.Mesh(new THREE.BoxGeometry(w - 0.1, 0.16, l - 0.12), toon(0xf8f9fa));
    mattress.position.y = 0.4;
    const blanket = new THREE.Mesh(new THREE.BoxGeometry(w - 0.04, 0.12, l * 0.62), toon(color));
    blanket.position.set(0, h - 0.17, -l * 0.17);
    const pillow = new THREE.Mesh(new THREE.BoxGeometry(w * 0.7, 0.14, 0.42), toon(0xffffff));
    pillow.position.set(0, h - 0.13, l / 2 - 0.35);
    const head = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.9, 0.12), toon(color));
    head.position.set(0, 0.45, l / 2 + 0.02);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.55, 0.1), wood);
    foot.position.set(0, 0.27, -l / 2 - 0.01);
    for (const m of [frame, mattress, blanket, pillow, head, foot]) {
      m.castShadow = true;
      m.receiveShadow = true;
      addOutline(m, 0.03);
      body.add(m);
    }
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.35, 0.35, 24, 12, 1, true),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }),
    );
    beam.position.y = 12.6;
    beam.name = 'bed-beam';
    g.add(beam);
    this.group.add(g);
    return { group: g, blanket, beam, owner, base };
  }

  private remove(idx: number, broken: boolean): void {
    const b = this.beds[idx]!;
    this.beds.splice(idx, 1);
    if (broken) this.onBroken(b.group.position.clone().add(new THREE.Vector3(0, 0.5, 0)), slotColor(b.owner));
    this.group.remove(b.group);
    b.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }

  clear(): void {
    while (this.beds.length) this.remove(0, false);
  }

  dispose(): void {
    this.clear();
  }
}
