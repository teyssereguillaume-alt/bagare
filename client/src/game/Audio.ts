/**
 * Audio synthétisé en temps réel avec la Web Audio API : aucun fichier son,
 * donc aucune question de licence et un poids nul. Howler.js n'est pas
 * nécessaire (pas de fichiers à charger ni de formats à gérer).
 *
 * Bus : master -> (sfx, music). Volumes réglables indépendamment.
 */
import type { WeaponId } from '@shared/constants/weapons';

type Vec3 = { x: number; y: number; z: number };

export interface Listener {
  pos: Vec3;
  yaw: number;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private music!: GainNode;
  private noiseBuf!: AudioBuffer;
  private musicTimer: number | null = null;
  private musicStep = 0;
  private musicNext = 0;
  private volumes = { master: 0.8, sfx: 0.9, music: 0.5 };
  listener: Listener = { pos: { x: 0, y: 0, z: 0 }, yaw: 0 };
  private wantMusic = false;

  /** Doit être appelé suite à une interaction utilisateur (politique des navigateurs). */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.sfx = this.ctx.createGain();
    this.music = this.ctx.createGain();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.sfx.connect(this.master);
    this.music.connect(this.master);
    this.master.connect(comp);
    comp.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 1.5;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.applyVolumes();
    if (this.wantMusic) this.startMusic();
  }

  setVolumes(master: number, sfx: number, music: number): void {
    this.volumes = { master, sfx, music };
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.volumes.master, t, 0.05);
    this.sfx.gain.setTargetAtTime(this.volumes.sfx, t, 0.05);
    this.music.gain.setTargetAtTime(this.volumes.music * 0.35, t, 0.05);
  }

  // ------------------------------------------------------------ Primitives
  /** Gain + panoramique selon la position de la source par rapport à l'auditeur. */
  private spatial(pos: Vec3 | null, base = 1): AudioNode | null {
    const ctx = this.ctx;
    if (!ctx) return null;
    const g = ctx.createGain();
    let vol = base;
    let pan = 0;
    if (pos) {
      const dx = pos.x - this.listener.pos.x;
      const dy = pos.y - this.listener.pos.y;
      const dz = pos.z - this.listener.pos.z;
      const dist = Math.hypot(dx, dy, dz);
      vol *= 1 / (1 + dist * 0.07);
      // Vecteur droite de l'auditeur
      const rx = Math.cos(this.listener.yaw);
      const rz = -Math.sin(this.listener.yaw);
      pan = dist > 0.1 ? Math.max(-1, Math.min(1, (dx * rx + dz * rz) / dist)) * 0.8 : 0;
    }
    g.gain.value = vol;
    if (pan !== 0 && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      g.connect(p);
      p.connect(this.sfx);
    } else {
      g.connect(this.sfx);
    }
    return g;
  }

  private noise(out: AudioNode, t: number, dur: number, gain: number, filter: BiquadFilterType, freq: number, q = 1, endFreq?: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = filter;
    f.frequency.setValueAtTime(freq, t);
    if (endFreq) f.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  private tone(out: AudioNode, t: number, dur: number, type: OscillatorType, f0: number, f1: number, gain: number, attack = 0.002): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    g.connect(out);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  // ------------------------------------------------------------ Armes
  shot(weapon: WeaponId, pos: Vec3 | null): void {
    const out = this.spatial(pos, pos ? 1.2 : 0.9);
    if (!out) return;
    const t = this.ctx!.currentTime;
    switch (weapon) {
      case 'pistol':
        this.noise(out, t, 0.12, 0.9, 'bandpass', 2400, 0.8, 600);
        this.tone(out, t, 0.1, 'square', 520, 120, 0.25);
        break;
      case 'rifle':
        this.noise(out, t, 0.09, 0.8, 'bandpass', 1800, 0.9, 500);
        this.tone(out, t, 0.08, 'sawtooth', 300, 80, 0.25);
        break;
      case 'shotgun':
        this.noise(out, t, 0.35, 1.2, 'lowpass', 3000, 0.7, 200);
        this.tone(out, t, 0.25, 'sine', 140, 40, 0.8);
        this.noise(out, t + 0.32, 0.06, 0.3, 'highpass', 3000); // pompe
        this.noise(out, t + 0.42, 0.06, 0.3, 'highpass', 2500);
        break;
      case 'sniper':
        this.noise(out, t, 0.5, 1.2, 'lowpass', 5000, 0.5, 300);
        this.tone(out, t, 0.4, 'triangle', 900, 60, 0.6);
        this.tone(out, t + 0.02, 0.6, 'sine', 70, 35, 0.7);
        break;
      case 'launcher':
        this.noise(out, t, 0.45, 0.6, 'bandpass', 900, 1.2, 3000);
        this.tone(out, t, 0.3, 'square', 180, 600, 0.2, 0.02); // « fwoosh » cartoon
        break;
    }
  }

  dryFire(): void {
    const out = this.spatial(null, 0.5);
    if (!out) return;
    this.tone(out, this.ctx!.currentTime, 0.05, 'square', 1800, 1500, 0.2);
  }

  reload(weapon: WeaponId): void {
    const out = this.spatial(null, 0.6);
    if (!out) return;
    const t = this.ctx!.currentTime;
    const clicks = weapon === 'shotgun' ? [0.1, 0.5, 0.9, 1.3, 1.9] : weapon === 'sniper' ? [0.2, 1.4, 2.2] : [0.15, 0.8];
    for (const c of clicks) {
      this.noise(out, t + c, 0.05, 0.6, 'highpass', 2500);
      this.tone(out, t + c, 0.05, 'square', 900, 500, 0.15);
    }
  }

  switchWeapon(): void {
    const out = this.spatial(null, 0.5);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.noise(out, t, 0.08, 0.4, 'highpass', 3000);
    this.tone(out, t + 0.05, 0.06, 'triangle', 700, 900, 0.15);
  }

  // ------------------------------------------------------------ Mouvement
  footstep(pos: Vec3 | null, sprint: boolean): void {
    const out = this.spatial(pos, pos ? 0.9 : 0.35);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.noise(out, t, 0.07, sprint ? 0.7 : 0.5, 'lowpass', 900 + Math.random() * 300);
    this.tone(out, t, 0.05, 'sine', 120 + Math.random() * 30, 70, 0.25);
  }

  jump(): void {
    const out = this.spatial(null, 0.5);
    if (!out) return;
    this.tone(out, this.ctx!.currentTime, 0.18, 'sine', 300, 700, 0.25); // « boing »
  }

  land(pos: Vec3 | null = null): void {
    const out = this.spatial(pos, 0.6);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.noise(out, t, 0.12, 0.7, 'lowpass', 500);
    this.tone(out, t, 0.1, 'sine', 90, 50, 0.4);
  }

  // ------------------------------------------------------------ Combat
  impact(pos: Vec3): void {
    const out = this.spatial(pos, 0.5);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.noise(out, t, 0.08, 0.5, 'bandpass', 3000 + Math.random() * 2000, 2);
  }

  hitmarker(headshot: boolean, kill: boolean): void {
    const out = this.spatial(null, 0.7);
    if (!out) return;
    const t = this.ctx!.currentTime;
    if (kill) {
      this.tone(out, t, 0.15, 'square', 880, 880, 0.25);
      this.tone(out, t + 0.1, 0.3, 'square', 1320, 1320, 0.25);
    } else if (headshot) {
      this.tone(out, t, 0.12, 'triangle', 1500, 2200, 0.4);
      this.noise(out, t, 0.05, 0.3, 'highpass', 6000);
    } else {
      this.tone(out, t, 0.06, 'triangle', 1100, 1000, 0.35);
    }
  }

  hurt(): void {
    const out = this.spatial(null, 0.8);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.tone(out, t, 0.22, 'sawtooth', 220, 110, 0.3);
    this.noise(out, t, 0.1, 0.4, 'lowpass', 600);
  }

  explosion(pos: Vec3): void {
    const out = this.spatial(pos, 1.6);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.noise(out, t, 1.1, 1.4, 'lowpass', 2200, 0.6, 80);
    this.tone(out, t, 0.7, 'sine', 120, 30, 1.0);
    this.tone(out, t, 0.2, 'square', 60, 30, 0.3);
  }

  /** Cache-cache : détonation sèche de la flashbang. */
  flashBang(pos: Vec3 | null): void {
    const out = this.spatial(pos, 1.4);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.noise(out, t, 0.35, 1.5, 'highpass', 1800, 0.7, 600);
    this.tone(out, t, 0.18, 'square', 220, 90, 0.5);
  }

  /** Chercheur aveuglé : sifflement aigu dans les oreilles, qui s'éteint. */
  tinnitus(dur: number): void {
    const out = this.spatial(null, 0.5);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.tone(out, t, dur, 'sine', 3900, 3600, 0.22, 0.02);
  }

  // ------------------------------------------------------------ Grenades, atouts, soins
  /** Lancer de grenade (sifflement + « clic » de la goupille). */
  grenadeThrow(pos: Vec3 | null): void {
    const out = this.spatial(pos, pos ? 0.9 : 0.6);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.tone(out, t, 0.05, 'square', 2400, 2000, 0.15);
    this.noise(out, t + 0.04, 0.25, 0.5, 'bandpass', 900, 1.5, 2500);
  }

  /** Corps à corps : coup de couteau (« fffit » de l'air fendu), plus un choc mat s'il touche. */
  slash(pos: Vec3 | null, hit: boolean): void {
    const out = this.spatial(pos, pos ? 0.9 : 0.6);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.noise(out, t, 0.16, 0.55, 'bandpass', 2600, 2.5, 5200);
    if (hit) {
      this.noise(out, t + 0.07, 0.09, 0.8, 'lowpass', 900);
      this.tone(out, t + 0.07, 0.08, 'triangle', 220, 110, 0.35);
    }
  }

  /** Piégeur : pose d'une mine (« clac » magnétique, discret). */
  minePlace(): void {
    const out = this.spatial(null, 0.55);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.tone(out, t, 0.06, 'square', 900, 500, 0.2);
    this.noise(out, t, 0.08, 0.35, 'bandpass', 1800, 2);
    this.tone(out, t + 0.07, 0.1, 'sine', 1500, 1500, 0.12);
  }

  /** Mine déclenchée : bips d'alerte rapides, juste avant l'explosion. */
  mineBeep(pos: Vec3 | null): void {
    const out = this.spatial(pos, 1.1);
    if (!out) return;
    const t = this.ctx!.currentTime;
    for (let i = 0; i < 3; i++) this.tone(out, t + i * 0.07, 0.05, 'square', 2600, 2600, 0.3);
  }

  /** Activation (ou fin) d'un atout. */
  ability(cls: 'stealth' | 'support' | 'action' | 'trapper', on: boolean, pos: Vec3 | null): void {
    const out = this.spatial(pos, pos ? 1 : 0.7);
    if (!out) return;
    const t = this.ctx!.currentTime;
    if (!on) {
      this.tone(out, t, 0.25, 'sine', 700, 300, 0.25);
      return;
    }
    if (cls === 'stealth') {
      this.noise(out, t, 0.5, 0.6, 'bandpass', 4000, 1, 400);
      this.tone(out, t, 0.45, 'sine', 900, 180, 0.3);
    } else if (cls === 'trapper') {
      // Détonation : bip de télécommande.
      this.tone(out, t, 0.08, 'square', 1700, 1700, 0.25);
      this.tone(out, t + 0.1, 0.12, 'square', 2300, 2300, 0.25);
    } else if (cls === 'support') {
      this.tone(out, t, 0.12, 'sine', 1200, 1200, 0.3);
      this.tone(out, t + 0.15, 0.3, 'sine', 1600, 1600, 0.25);
    } else {
      this.tone(out, t, 0.4, 'sawtooth', 110, 220, 0.35);
      this.noise(out, t, 0.3, 0.5, 'lowpass', 900);
      this.tone(out, t + 0.05, 0.35, 'square', 440, 660, 0.15);
    }
  }

  /** Cache-cache : changement de déguisement (« pouf »). */
  disguise(pos: Vec3 | null): void {
    const out = this.spatial(pos, pos ? 0.9 : 0.6);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.noise(out, t, 0.35, 0.6, 'bandpass', 2500, 1.2, 300);
    this.tone(out, t + 0.02, 0.25, 'sine', 300, 900, 0.25);
  }

  /** Cache-cache : onde de l'indice (sonar), entendue depuis la cachette. */
  hintWave(pos: Vec3 | null): void {
    const out = this.spatial(pos, 1.2);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.tone(out, t, 0.5, 'sine', 1400, 700, 0.4, 0.01);
    this.tone(out, t + 0.35, 0.5, 'sine', 1400, 700, 0.25, 0.01);
  }

  /** Signal du radar sonore. */
  radarPing(): void {
    const out = this.spatial(null, 0.35);
    if (!out) return;
    this.tone(out, this.ctx!.currentTime, 0.12, 'sine', 1800, 1500, 0.25);
  }

  /** Tir encaissé par le Blindage (impact métallique). */
  armorHit(pos: Vec3 | null): void {
    const out = this.spatial(pos, 0.8);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.tone(out, t, 0.18, 'triangle', 1800, 1200, 0.35);
    this.noise(out, t, 0.08, 0.4, 'highpass', 5000);
  }

  /** Ramassage d'une trousse de soin. */
  pickup(pos: Vec3 | null): void {
    const out = this.spatial(pos, pos ? 0.8 : 0.7);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.tone(out, t, 0.12, 'triangle', 660, 660, 0.3);
    this.tone(out, t + 0.1, 0.12, 'triangle', 880, 880, 0.3);
    this.tone(out, t + 0.2, 0.25, 'triangle', 1320, 1320, 0.3);
  }

  // ------------------------------------------------------------ Interface
  click(): void {
    const out = this.spatial(null, 0.4);
    if (!out) return;
    this.tone(out, this.ctx!.currentTime, 0.06, 'triangle', 660, 990, 0.3);
  }

  countdown(final: boolean): void {
    const out = this.spatial(null, 0.6);
    if (!out) return;
    const t = this.ctx!.currentTime;
    if (final) {
      this.tone(out, t, 0.5, 'square', 880, 880, 0.25);
      this.tone(out, t, 0.5, 'square', 1320, 1320, 0.15);
    } else this.tone(out, t, 0.18, 'square', 440, 440, 0.25);
  }

  private melody(notes: [number, number, number][], type: OscillatorType = 'square', vol = 0.22): void {
    const out = this.spatial(null, 1);
    if (!out) return;
    const t = this.ctx!.currentTime + 0.05;
    for (const [start, freq, dur] of notes) this.tone(out, t + start, dur, type, freq, freq, vol, 0.01);
  }

  roundWin(): void {
    this.melody([
      [0, 523, 0.12],
      [0.12, 659, 0.12],
      [0.24, 784, 0.25],
    ]);
  }

  roundLose(): void {
    this.melody([
      [0, 392, 0.15],
      [0.15, 330, 0.15],
      [0.3, 262, 0.3],
    ], 'triangle', 0.3);
  }

  victory(): void {
    this.melody([
      [0, 523, 0.15],
      [0.15, 523, 0.15],
      [0.3, 523, 0.15],
      [0.45, 659, 0.4],
      [0.85, 587, 0.15],
      [1.0, 659, 0.15],
      [1.15, 784, 0.7],
      [1.15, 523, 0.7],
    ]);
  }

  defeat(): void {
    this.melody([
      [0, 392, 0.3],
      [0.3, 370, 0.3],
      [0.6, 349, 0.3],
      [0.9, 330, 0.9],
    ], 'triangle', 0.3);
  }

  /** Bedwars : pièces ramassées (tintement). */
  coin(): void {
    const out = this.spatial(null, 0.45);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.tone(out, t, 0.08, 'square', 1568, 1568, 0.18);
    this.tone(out, t + 0.07, 0.16, 'square', 2093, 2093, 0.18);
  }

  /** Bedwars : un bloc est posé (petit choc mat). */
  blockPlace(pos: Vec3 | null): void {
    const out = this.spatial(pos, 0.5);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.noise(out, t, 0.06, 0.7, 'lowpass', 900, 0.6, 300);
    this.tone(out, t, 0.06, 'triangle', 220, 140, 0.3);
  }

  /** Bedwars : un bloc se brise (laine étouffée, pierre plus sèche). */
  blockBreak(pos: Vec3 | null, stone: boolean): void {
    const out = this.spatial(pos, 0.7);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.noise(out, t, stone ? 0.22 : 0.16, stone ? 0.9 : 0.6, 'lowpass', stone ? 2600 : 900, 0.7, stone ? 600 : 200);
    if (stone) this.tone(out, t, 0.1, 'square', 320, 120, 0.2);
  }

  /** Bedwars : un lit vole en éclats (craquement de bois + souffle). */
  bedBreak(pos: Vec3 | null): void {
    const out = this.spatial(pos, pos ? 1.2 : 0.8);
    if (!out) return;
    const t = this.ctx!.currentTime;
    this.noise(out, t, 0.5, 1.1, 'lowpass', 1400, 0.8, 200);
    this.tone(out, t, 0.25, 'triangle', 180, 60, 0.5);
    this.tone(out, t + 0.12, 0.2, 'square', 110, 55, 0.25);
  }

  /** Bedwars : alarme quand c'est TON lit qui tombe. */
  bedAlarm(): void {
    this.melody([
      [0, 880, 0.15],
      [0.18, 660, 0.15],
      [0.36, 880, 0.15],
      [0.54, 660, 0.3],
    ], 'square', 0.18);
  }

  suddenDeath(): void {
    this.melody([
      [0, 220, 0.2],
      [0.2, 220, 0.2],
      [0.4, 233, 0.5],
    ], 'sawtooth', 0.2);
  }

  // ------------------------------------------------------------ Musique du menu
  startMusic(): void {
    this.wantMusic = true;
    if (!this.ctx || this.musicTimer !== null) return;
    this.musicNext = this.ctx.currentTime + 0.1;
    this.musicStep = 0;
    this.musicTimer = window.setInterval(() => this.scheduleMusic(), 100);
  }

  stopMusic(): void {
    this.wantMusic = false;
    if (this.musicTimer !== null) window.clearInterval(this.musicTimer);
    this.musicTimer = null;
  }

  private scheduleMusic(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const stepDur = 0.15;
    // Petite boucle joyeuse : basse + arpège (do - la - fa - sol)
    const chords = [
      [262, 330, 392],
      [220, 262, 330],
      [175, 220, 262],
      [196, 247, 294],
    ];
    while (this.musicNext < ctx.currentTime + 0.4) {
      const s = this.musicStep;
      const chord = chords[Math.floor(s / 16) % 4]!;
      const t = this.musicNext;
      if (s % 4 === 0) this.tone(this.music, t, 0.3, 'triangle', chord[0]! / 2, chord[0]! / 2, 0.5, 0.01);
      if (s % 8 === 4) {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.15, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
        const f = ctx.createBiquadFilter();
        f.type = 'highpass';
        f.frequency.value = 5000;
        src.connect(f);
        f.connect(g);
        g.connect(this.music);
        src.start(t);
        src.stop(t + 0.1);
      }
      const note = chord[[0, 1, 2, 1][s % 4]!]! * (s % 16 >= 8 ? 2 : 1);
      this.tone(this.music, t, 0.12, 'square', note, note, 0.12, 0.005);
      this.musicNext += stepDur;
      this.musicStep++;
    }
  }
}
