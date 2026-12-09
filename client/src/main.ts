/**
 * Point d'entrée du client : assemble le réseau, le moteur de jeu et les
 * écrans (menu, salon, combat, résultats, pause, paramètres).
 */
import { isClassId, type ClassId } from '@shared/constants/classes';
import '@fontsource/luckiest-guy/latin-400.css';
import '@fontsource/fredoka/latin-500.css';
import '@fontsource/fredoka/latin-600.css';
import '@fontsource/fredoka/latin-700.css';
import './styles/main.css';
import { mapForMode } from '@shared/maps';
import type { RoomStateDTO } from '@shared/types/protocol';
import { AudioEngine } from './game/Audio';
import { Game } from './game/Game';
import { InputManager } from './game/Input';
import { prefersTouch } from './game/touchMapping';
import { NetworkState } from './network/NetworkState';
import { SocketClient } from './network/SocketClient';
import { Toasts } from './ui/dom';
import { HUD } from './ui/HUD';
import { Lobby } from './ui/Lobby';
import { MainMenu } from './ui/MainMenu';
import { PauseMenu } from './ui/PauseMenu';
import { Results } from './ui/Results';
import { SettingsDialog, loadSettings, saveSettings } from './ui/Settings';
import { TouchControls } from './ui/TouchControls';
import { setTouchLabels } from './ui/keys';

type Screen = 'menu' | 'lobby' | 'game';

async function boot(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const root = document.getElementById('ui-root') as HTMLDivElement;
  const bootEl = document.getElementById('boot') as HTMLDivElement;

  if (!canvas.getContext('webgl2') && !canvas.getContext('webgl')) {
    bootEl.querySelector('.boot-text')!.textContent = 'Votre navigateur ne prend pas en charge WebGL : impossible de lancer le jeu.';
    return;
  }

  let settings = loadSettings();
  const audio = new AudioEngine();
  audio.setVolumes(settings.masterVolume, settings.sfxVolume, settings.musicVolume);
  const socket = new SocketClient();
  const net = new NetworkState();
  const input = new InputManager(canvas);
  const toasts = new Toasts(root);
  const hud = new HUD();
  hud.showFps = settings.showFps;
  // Commandes tactiles : bouton pause = même effet que Échap.
  const touchUi = new TouchControls(input, () => {
    if (screen === 'game' && game && room?.phase !== 'matchEnd') input.exitLock();
  });
  hud.attachTouch(touchUi);

  let screen: Screen = 'menu';
  let room: RoomStateDTO | null = null;
  let game: Game | null = null;

  const unlockAudio = () => audio.unlock();
  window.addEventListener('pointerdown', unlockAudio);
  window.addEventListener('keydown', unlockAudio);

  // ---------------------------------------------------------------- Écrans
  const params = new URLSearchParams(window.location.search);
  // ?tactile=1 : commandes tactiles forcées (essai sur ordinateur, tests).
  const forceTouch = params.get('tactile') === '1';
  const prefill = (params.get('salle') ?? '').toUpperCase().slice(0, 6);

  const setName = (raw: string): string => {
    const name = raw.trim().slice(0, 16);
    if (name && name !== settings.name) {
      settings = { ...settings, name };
      saveSettings(settings);
      menu.setName(name);
    }
    return name || 'Joueur';
  };

  const settingsDialog = new SettingsDialog(
    settings,
    (s) => {
      settings = s;
      saveSettings(s);
      game?.applySettings(s);
      audio.setVolumes(s.masterVolume, s.sfxVolume, s.musicVolume);
      hud.showFps = s.showFps;
      applyControls();
    },
    () => undefined,
  );

  const enterRoom = (state: RoomStateDTO) => {
    room = state;
    // Retire ?salle=... de l'adresse pour éviter de rejoindre à nouveau.
    if (window.location.search) history.replaceState(null, '', window.location.pathname);
    routeByState(state);
  };

  const menu = new MainMenu(
    settings.name,
    {
      create: async (name) => {
        const res = await socket.createRoom(setName(name));
        if (!res.ok) return res.error;
        enterRoom(res.state);
        return null;
      },
      join: async (code, name) => {
        const res = await socket.joinRoom(code, setName(name));
        if (!res.ok) return res.error;
        enterRoom(res.state);
        return null;
      },
      settings: () => settingsDialog.open(settings),
      click: () => audio.click(),
    },
    prefill,
  );

  const leaveRoom = async () => {
    await socket.leaveRoom();
    room = null;
    input.exitLock();
    showScreen('menu');
  };

  const lobby = new Lobby({
    ready: (r) => socket.setReady(r),
    selectMap: (id) => socket.setMap(id),
    selectMode: (mode) => socket.setMode(mode),
    selectTeams: (on) => socket.setTeams(on),
    selectTeam: (team) => socket.setTeam(team),
    selectClass: (cls) => {
      saveClass(cls);
      socket.setClass(cls);
    },
    leave: () => void leaveRoom(),
    copied: (ok) => toasts.show(ok ? 'Copié dans le presse-papiers !' : 'Copie impossible : sélectionne le code manuellement.', ok ? 'ok' : 'error'),
    click: () => audio.click(),
  });

  const results = new Results({
    rematch: () => socket.rematch(),
    changeMap: () => socket.backToLobby(),
    quit: () => void leaveRoom(),
    click: () => audio.click(),
  });

  const pause = new PauseMenu({
    resume: () => {
      pause.hide();
      game?.setPaused(false);
      input.requestLock();
    },
    settings: () => settingsDialog.open(settings),
    quit: () => {
      pause.hide();
      void leaveRoom();
    },
    click: () => audio.click(),
  });

  const rotateHint = document.createElement('div');
  rotateHint.className = 'rotate-hint';
  rotateHint.innerHTML = '<div class="rot-phone">📱</div><div class="rot-title">TOURNE TON TÉLÉPHONE</div><div class="rot-text">DUEL ZONE se joue à l’horizontale.</div>';
  root.append(hud.el, results.banner, results.screen, menu.el, lobby.el, pause.el, settingsDialog.el, rotateHint);

  /** Commandes tactiles ou clavier / souris, selon le réglage et l'appareil. */
  function applyControls(): void {
    const on = settings.controls === 'touch' || (settings.controls === 'auto' && (forceTouch || prefersTouch()));
    setTouchLabels(on);
    input.setTouch(on);
    hud.setTouch(on);
    menu.setTouch(on);
    lobby.setTouch(on);
    document.documentElement.classList.toggle('touch', on);
    // En match, le mode tactile prend la main tout de suite (pas de capture de souris).
    if (on && screen === 'game' && !pause.visible && room?.phase !== 'matchEnd') input.requestLock();
  }

  // Plein écran et paysage au premier appui dans le salon ou en match (un geste de
  // l'utilisateur est obligatoire). Refusé par certains navigateurs (iPhone) : sans
  // conséquence, la page reste jouable.
  let fullscreenTried = false;
  window.addEventListener(
    'pointerdown',
    () => {
      if (!input.touch || fullscreenTried || screen === 'menu') return;
      fullscreenTried = true;
      const el = document.documentElement;
      if (document.fullscreenElement || typeof el.requestFullscreen !== 'function') return;
      el.requestFullscreen({ navigationUI: 'hide' })
        .then(() => (window.screen.orientation as unknown as { lock?: (o: string) => Promise<void> } | undefined)?.lock?.('landscape'))
        .catch(() => undefined);
    },
    { capture: true },
  );

  function showScreen(next: Screen): void {
    const prev = screen;
    screen = next;
    document.documentElement.classList.toggle('in-game', next === 'game');
    if (next === 'menu') fullscreenTried = false;
    menu.el.classList.toggle('hidden', next !== 'menu');
    if (next === 'lobby') lobby.show();
    else lobby.hide();
    if (next !== 'game') {
      hud.hide();
      results.hideRound();
      results.hideMatch();
      pause.hide();
      input.enabled = false;
    }
    if (next === 'menu' && prev !== 'menu') game?.enterMenu();
    if (next === 'lobby' && prev === 'game') game?.enterMenu();
  }

  /** Affiche l'écran correspondant à l'état de la salle. */
  function routeByState(s: RoomStateDTO): void {
    results.track(s);
    if (s.phase === 'lobby') {
      if (screen !== 'lobby') {
        showScreen('lobby');
        // Classe préférée (mémorisée) appliquée en arrivant dans le salon.
        const pref = loadClass();
        if (pref && s.players[s.you]?.cls !== pref) socket.setClass(pref);
      }
      lobby.update(s);
      // Aperçu de l'arène choisie derrière le salon.
      game?.setMap(mapForMode(s.mapId, s.mode).id);
      return;
    }
    if (screen !== 'game') {
      showScreen('game');
      game?.setMap(mapForMode(s.mapId, s.mode).id);
      game?.enterMatch(s);
      pause.hide();
      input.requestLock();
    } else {
      game?.onRoomState(s);
    }
    // L'écran de fin de match remplace le HUD (sinon il se superpose).
    if (s.phase === 'matchEnd') hud.hide();
    else hud.show();
    if (s.phase === 'roundEnd') results.showRound(s);
    else results.hideRound();
    if (s.phase === 'matchEnd') {
      if (results.screen.classList.contains('hidden')) results.showMatch(s, game?.stats ?? { shots: 0, hits: 0, headshots: 0, damage: 0, kills: 0 });
      else results.updateRematch(s);
      pause.hide();
    } else {
      results.hideMatch();
    }
  }

  // ---------------------------------------------------------------- Réseau
  socket.onStatus((s) => {
    menu.setStatus(s);
    if (s === 'disconnected' && screen !== 'menu') hud.showNotice('Connexion perdue… reconnexion en cours', true, 0);
  });
  socket.socket.on('session', (sess) => {
    if (sess.resumed) {
      if (screen !== 'menu') hud.showNotice('Reconnecté !', false, 2000);
    } else if (screen !== 'menu') {
      // Session expirée côté serveur : retour au menu.
      room = null;
      toasts.show('La session a expiré, retour au menu.', 'error');
      showScreen('menu');
    }
  });
  socket.socket.on('session:replaced', () => {
    toasts.show('La partie a été ouverte dans un autre onglet.', 'error', 6000);
    room = null;
    showScreen('menu');
  });
  socket.socket.on('room:state', (s) => {
    const prevPhase = room?.phase;
    room = s;
    if (prevPhase === 'matchEnd' && s.phase === 'lobby') toasts.show('Retour au salon : un joueur a rejoint la salle !', 'ok');
    routeByState(s);
  });
  socket.socket.on('room:closed', ({ reason }) => {
    toasts.show(`Salle fermée : ${reason}`, 'error', 5000);
    room = null;
    showScreen('menu');
  });
  socket.socket.on('notice', ({ message }) => toasts.show(message, 'info', 5000));
  socket.socket.on('snap', (s) => game?.onSnapshot(s));
  socket.socket.on('shot', (e) => game?.onShot(e));
  socket.socket.on('hit', (e) => game?.onHit(e));
  socket.socket.on('explosion', (e) => game?.onExplosion(e));
  socket.socket.on('feed', (e) => game?.onFeed(e));
  socket.socket.on('ability', (e) => game?.onAbility(e));
  socket.socket.on('ping', (e) => game?.onPing(e));
  socket.socket.on('pickup', (e) => game?.onPickup(e));
  socket.socket.on('hunt', (e) => game?.onHunt(e));
  socket.socket.on('hint', (e) => game?.onHint(e));
  socket.socket.on('flash', (e) => game?.onFlash(e));
  socket.socket.on('slash', (e) => game?.onSlash(e));
  socket.socket.on('bed', (e) => game?.onBed(e));

  // Synchronisation d'horloge
  window.setInterval(() => {
    if (!socket.socket.connected) return;
    socket
      .ping()
      .then((p) => net.addPingSample(p.serverTime, p.sentAt, p.receivedAt))
      .catch(() => undefined);
  }, 2000);

  // ---------------------------------------------------------------- Souris / pause
  input.onLockChange = (locked) => {
    if (screen !== 'game' || !game) return;
    if (locked) {
      pause.hide();
      game.setPaused(false);
    } else if (room?.phase !== 'matchEnd') {
      pause.show();
      game.setPaused(true);
    }
  };
  // La plupart des navigateurs libèrent eux-mêmes la souris sur Échap (sans
  // transmettre la touche à la page) ; ce gestionnaire couvre les autres cas.
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Escape' || screen !== 'game' || !game || room?.phase === 'matchEnd' || settingsDialog.isOpen) return;
    if (input.locked) {
      input.exitLock();
    } else if (!pause.visible) {
      pause.show();
      game.setPaused(true);
    }
  });
  // Mobile : changer d'application met la partie en pause (menu pause au retour).
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && input.touch) {
      touchUi.reset();
      if (screen === 'game' && room?.phase !== 'matchEnd') input.exitLock();
    }
  });
  canvas.addEventListener('click', () => {
    if (screen === 'game' && room?.phase !== 'matchEnd' && !pause.visible && !settingsDialog.isOpen) input.requestLock();
  });

  // ---------------------------------------------------------------- Moteur
  try {
    game = await Game.create(canvas, settings, audio, input, hud, net, socket);
  } catch (err) {
    console.error(err);
    bootEl.querySelector('.boot-text')!.textContent = 'Erreur au démarrage du moteur 3D. Essayez de recharger la page.';
    return;
  }
  (window as unknown as { __duelzone: unknown }).__duelzone = {
    info: () => game?.debugInfo(),
    view: (pos: [number, number, number] | null, target: [number, number, number] = [0, 0, 0]) => game?.debugView(pos ? { pos, target } : null),
    room: () => room,
    gearPreview: (on: boolean) => game?.debugGearPreview(on),
    look: (pitch: number, yaw?: number) => game?.debugLook(pitch, yaw),
    markers: (points: [number, number, number][] | null) => game?.debugMarkers(points),
    socketId: () => socket.socket.id,
    touch: () => ({ on: input.touch, locked: input.locked, ...touchUi.debug() }),
  };

  showScreen('menu');
  applyControls();
  bootEl.classList.add('fade');
  setTimeout(() => bootEl.remove(), 600);
}

void boot();

const CLASS_KEY = 'duelzone.class';

function loadClass(): ClassId | null {
  try {
    const v = localStorage.getItem(CLASS_KEY);
    return v && isClassId(v) ? v : null;
  } catch {
    return null;
  }
}

function saveClass(cls: ClassId): void {
  try {
    localStorage.setItem(CLASS_KEY, cls);
  } catch {
    /* stockage indisponible : sans conséquence */
  }
}
