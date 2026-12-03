# DUEL ZONE

**FPS multijoueur 1 contre 1, style cartoon 3D, jouable directement dans le navigateur.**

Deux joueurs s'affrontent dans une arène miniature au choix : usine de jouets, ville,
base spatiale ou désert. Le premier à remporter **5 manches** gagne le match. Aucune
installation pour les joueurs : un lien suffit.

- Salles privées avec un **code de 6 caractères** (2 joueurs maximum)
- **4 arènes** jouables, choisies dans le salon avant la partie
- **5 armes** : pistolet, fusil d'assaut, fusil à pompe, sniper et lance-roquettes avec dégâts de zone
- **Serveur autoritaire** (simulation à 60 Hz, 20 instantanés réseau/s) : tirs, munitions, rechargements, dégâts et déplacements sont vérifiés par le serveur
- Prédiction locale (déplacements **et** tirs), réconciliation et interpolation côté client : le marqueur de touche s'affiche sans attendre le réseau
- Revanche sans recréer la salle, reconnexion automatique, écrans de victoire et de défaite
- Graphismes, sons et musique **générés par le code** : aucun fichier sous licence payante ou douteuse

---

## Sommaire

1. [Prérequis](#1-prérequis)
2. [Installation et lancement en local](#2-installation-et-lancement-en-local)
3. [Comment jouer](#3-comment-jouer)
4. [Scripts npm](#4-scripts-npm)
5. [Configuration (variables d'environnement)](#5-configuration-variables-denvironnement)
6. [Tests](#6-tests)
7. [Déploiement sur Render](#7-déploiement-sur-render)
8. [Publier le code sur GitHub](#8-publier-le-code-sur-github)
9. [Architecture du projet](#9-architecture-du-projet)
10. [Choix techniques](#10-choix-techniques)
11. [Sécurité et anti-triche](#11-sécurité-et-anti-triche)
12. [Ajouter une carte ou une arme](#12-ajouter-une-carte-ou-une-arme)
13. [Limites connues](#13-limites-connues)
14. [Licences](#14-licences)

---

## 1. Prérequis

- **Node.js 20.19 ou plus récent** (22 LTS recommandé) : https://nodejs.org
- npm (fourni avec Node.js)
- Un navigateur récent avec WebGL : Chrome, Edge, Firefox ou Safari

Aucun compte, aucune clé d'API et aucun service payant ne sont nécessaires pour jouer en local.

## 2. Installation et lancement en local

```bash
# Dans le dossier du projet
npm install

# Mode développement : serveur (port 3000) + client Vite avec rechargement à chaud (port 5173)
npm run dev
```

Ouvrez ensuite **http://localhost:5173**.

Pour jouer à deux sur la même machine, ouvrez un deuxième onglet ou une fenêtre de
navigation privée. Pour jouer à deux sur le même réseau local, l'autre joueur ouvre
`http://<IP-de-votre-machine>:5173` (Vite affiche cette adresse au démarrage).

### Version de production en local

```bash
npm run build     # vérification TypeScript + build du client + build du serveur
npm start         # un seul serveur Node sur http://localhost:3000
```

Le serveur Express sert alors le jeu **et** les WebSockets sur le même port.

## 3. Comment jouer

1. **CRÉER UNE SALLE** : choisissez un pseudo, un code de 6 caractères s'affiche.
2. Envoyez le code (ou le lien, bouton *COPIER LE LIEN*) à votre adversaire.
3. Il clique sur **REJOINDRE UNE SALLE** et saisit le code (le lien pré-remplit le code).
4. Dans le salon, l'un ou l'autre choisit l'**arène** (l'arène choisie s'affiche en
   fond). Changer d'arène remet les deux joueurs « pas prêts », pour que personne ne
   lance une partie sur une arène qu'il n'a pas vue.
5. Les deux joueurs cliquent sur **PRÊT !** : compte à rebours de 3 secondes, puis combat.

Le bouton **JOUER** propose les deux choix à la suite : créer une salle ou saisir un code.

| Action | Touche |
|---|---|
| Se déplacer | **Z Q S D** (AZERTY) ou W A S D (QWERTY), ou flèches |
| Regarder | Souris |
| Tirer | Clic gauche |
| Viser (zoom) | Clic droit |
| Sauter | Espace |
| Courir | Maj (Shift) |
| Recharger | R |
| Changer d'arme | 1 à 5, ou molette |
| Pause et libérer la souris | Échap |

Les touches sont lues par **position physique** : ZQSD sur un clavier AZERTY
correspond automatiquement à WASD sur un clavier QWERTY.

### Arènes

| Arène | Ambiance | Points clés |
|---|---|---|
| **Usine de jouets** | Entrepôt abandonné, tapis roulants, presse animée | Passerelle surélevée, entrepôts creux, wagons du train jouet |
| **Ville miniature** | Avenue, mairie à horloge, voitures, arbres | Passerelles piétonnes au-dessus de l'avenue, toit de la boulangerie, échafaudage du chantier, ruelle derrière l'hôtel |
| **Base spatiale** | Station en orbite, étoiles, planète à anneaux | Réacteur central animé, laboratoire à toit accessible, passerelle le long de la coque, rampe de lancement |
| **Arène désertique** | Canyon, mesas, oasis | Pyramide à gradins et obélisque, ruines, tour de guet, arche rocheuse |

Toutes les arènes sont **symétriques** (aucun camp avantagé) et un obstacle central
empêche de voir l'adversaire depuis la zone d'apparition.

### Règles

- 100 points de vie par joueur, munitions rechargées à chaque manche.
- Manche de **90 secondes**. À la fin du temps, **mort subite** (30 s) : la prochaine
  touche gagne la manche. Si personne ne touche, le joueur avec le plus de vie gagne
  (égalité parfaite : aucun point).
- Deux éliminations au même instant donnent une égalité (aucun point).
- Premier à **5 manches** gagnées. Ensuite : **REVANCHE** (les deux joueurs doivent
  accepter, même arène), **CHANGER D'ARÈNE** (retour au salon des deux joueurs) ou
  **QUITTER**.
- Déconnexion : la partie se met en pause et le joueur dispose de **30 secondes** pour
  revenir (rechargement de la page compris). Au-delà, il perd par abandon.
- Quitter volontairement la partie compte comme un abandon. Le joueur restant peut
  attendre un nouvel adversaire dans la même salle.

### Armes

Toutes les statistiques sont centralisées dans `shared/constants/weapons.ts`.

| # | Arme | Type | Dégâts | Cadence | Chargeur / réserve | Rechargement |
|---|---|---|---|---|---|---|
| 1 | PÉTOIRE | Pistolet semi-automatique | 24 (tête ×1,75) | 330 coups/min | 12 / 48 | 1,3 s |
| 2 | TORNADE | Fusil d'assaut automatique | 13 (tête ×1,6) | 620 coups/min | 30 / 90 | 2,0 s |
| 3 | CRACHEUR | Fusil à pompe | 9 plombs × 11 | 72 coups/min | 6 / 18 | 2,3 s |
| 4 | LONGUE-VUE | Sniper (lunette) | 85 (tête ×2) | 42 coups/min | 4 / 12 | 2,7 s |
| 5 | BOUM-BOUM | Lance-roquettes, projectile lent | 75 de zone (rayon 4,5 m) | 55 coups/min | 3 / 6 | 2,6 s |

Les dégâts diminuent avec la distance au-delà de la portée efficace. Le tir est plus
précis à l'arrêt et en visant, moins précis en courant ou en l'air. Le lance-roquettes
inflige aussi des dégâts réduits (×0,4) à son tireur et projette les joueurs
(*rocket jump* possible).

## 4. Scripts npm

| Commande | Rôle |
|---|---|
| `npm run dev` | Serveur (rechargement automatique) + client Vite sur http://localhost:5173 |
| `npm run build` | Vérification TypeScript complète, build du client (`client/dist`) et du serveur (`server/dist`) |
| `npm start` | Lance le serveur de production (`server/dist/index.js`) |
| `npm test` | Tests unitaires et d'intégration (Vitest) |
| `npm run typecheck` | Vérification TypeScript seule |
| `npm run test:e2e` | Test de bout en bout avec deux vrais navigateurs (voir §6) |
| `npm run test:latence` | Retour de touche avec 250 ms de latence simulée (voir §6) |
| `npm run zip` | Crée `DUEL-ZONE.zip` à la racine du projet |

## 5. Configuration (variables d'environnement)

Aucune variable n'est obligatoire et **aucune n'est secrète**. Pour le développement
local, copiez `.env.example` en `.env` (le serveur lit ce fichier s'il existe). En
production, définissez-les dans le tableau de bord de l'hébergeur.

| Variable | Défaut | Rôle |
|---|---|---|
| `PORT` | `3000` | Port HTTP + WebSocket (fourni automatiquement par Render) |
| `HOST` | `0.0.0.0` | Adresse d'écoute |
| `NODE_ENV` | `development` | `production` en ligne |
| `ALLOWED_ORIGINS` | *(vide)* | Origines supplémentaires autorisées, séparées par des virgules. L'origine du serveur est toujours autorisée |
| `TRUST_PROXY` | `false` | `true` derrière un proxy (Render) pour lire la vraie IP des joueurs |
| `MAX_ROOMS` | `500` | Nombre maximal de salles simultanées |
| `MAX_CONNECTIONS_PER_IP` | `10` | Connexions WebSocket simultanées par adresse IP |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` ou `error` |
| `CLIENT_DIST` | *(auto)* | Dossier du build client, détecté automatiquement |

Le fichier `.env` est exclu de Git et de l'archive ZIP.

## 6. Tests

```bash
npm test
```

**43 tests** (Vitest), dont de vraies parties jouées par des robots connectés en
Socket.IO à un vrai serveur :

- **Simulation partagée** : vitesses de marche et de course, gravité, saut, collisions
  avec les murs, armes semi-automatiques, rechargement, changement d'arme, dégâts selon
  la distance, hitbox tête et corps, dispersion des tirs déterministe, montée des
  rampes sans perte de vitesse.
- **Arènes** (les 4) : symétrie parfaite, aucune ligne de vue entre les zones
  d'apparition, apparitions libres et au sol, et **exploration automatique** de toute
  l'arène avec la vraie simulation de déplacement (on vérifie que plus de 60 % du sol
  est accessible et que chaque position haute — toits, passerelles, tours — est
  atteignable des deux côtés).
- **Sécurité** : codes de salle, nettoyage des pseudos, validation des paquets
  d'entrées, limitation de débit, contrôle des origines, compteur de connexions par IP.
- **Intégration** : `/health`, origine refusée, création et jonction de salle, code
  invalide, salle complète (3ᵉ joueur refusé), double entrée refusée, isolation de
  plusieurs salles simultanées, match complet jusqu'à 5 manches avec mort subite,
  revanche, déconnexion puis reconnexion, double connexion (ancien onglet remplacé),
  abandon, nouvel adversaire dans la salle libérée, anti-triche (vitesse de
  déplacement et cadence de tir impossibles rejetées), et vérification que le client
  calcule exactement les mêmes plombs que le serveur pour un tir de fusil à pompe,
  choix de l'arène (refusé pendant un match, identifiant inconnu rejeté, « prêt »
  annulé chez les deux joueurs) et retour au salon après un match pour en choisir une
  autre.

### Test de bout en bout dans le navigateur (facultatif)

Ce test pilote deux navigateurs Chromium réels : menu, création de salle, code
invalide, 3ᵉ joueur refusé, choix de l'arène synchronisé entre les deux navigateurs
(la partie se joue ensuite dans la ville miniature), prêt, Pointer Lock, déplacements synchronisés, tir,
rechargement, pause, abandon, écran de victoire, puis retour au salon avec
« CHANGER D'ARÈNE » et choix de l'arène désertique. Des captures d'écran sont
enregistrées dans `e2e-screenshots/`.

```bash
npm install --no-save playwright
npx playwright install chromium
npm run build
npm run test:e2e
npm run test:latence   # le marqueur de touche doit précéder la confirmation du serveur
```

## 7. Déploiement sur Render

> ⚠️ **Services externes requis** : un compte **GitHub** (gratuit) et un compte
> **Render** (https://render.com, qui propose un plan gratuit *Free* ; vérifiez ses
> conditions actuelles lors de l'inscription). Le plan gratuit met le service **en veille
> après environ 15 minutes sans visite** : le premier chargement suivant prend environ une
> minute. Un plan payant évite cette veille ; c'est votre décision.

Le projet est prêt pour Render : **un seul service web Node** sert le jeu, l'API
`/health` et les WebSockets sur le même domaine. Le fichier `render.yaml` (Blueprint)
contient toute la configuration.

### Méthode 1 : Blueprint (recommandée)

1. Publiez le code sur GitHub (§8).
2. Sur Render : **New → Blueprint**, puis sélectionnez votre dépôt.
3. Render lit `render.yaml` et crée le service `duel-zone` dans la région **Francfort**
   (la plus proche de la France ; voir l'encadré ci-dessous). Validez avec **Apply**.
4. Attendez la fin du build (3 à 5 minutes), puis ouvrez l'URL
   `https://duel-zone-xxxx.onrender.com`.

### Méthode 2 : configuration manuelle

**New → Web Service**, choisissez le dépôt, puis :

| Champ | Valeur |
|---|---|
| Runtime | Node |
| Region | Frankfurt (EU Central) |
| Build Command | `npm ci --include=dev && npm run build` |
| Start Command | `npm start` |
| Health Check Path | `/health` |
| Variables | `NODE_ENV=production`, `TRUST_PROXY=true`, `NODE_VERSION=22.12.0` |

`--include=dev` est indispensable : avec `NODE_ENV=production`, npm n'installerait pas
Vite ni TypeScript, nécessaires au build.

> **Région et latence** : la région se choisit à la création du service et ne peut
> plus être changée ensuite. `render.yaml` choisit Francfort (environ 20 à 40 ms
> depuis la France). La région par défaut de Render est l'Oregon (États-Unis), à
> environ 150 ms : les tirs y paraîtraient nettement moins réactifs. Si vos joueurs
> sont ailleurs, changez `region` (`oregon`, `ohio`, `virginia`, `singapore`) avant
> le premier déploiement. En configuration manuelle, choisissez **Frankfurt (EU
> Central)** dans le champ *Region*.

### Vérification

- `https://<votre-service>.onrender.com/health` renvoie `{"status":"ok",...}`.
- Le menu affiche **Serveur connecté** en haut à droite.
- Si vous servez le client depuis un **autre domaine**, ajoutez ce domaine dans
  `ALLOWED_ORIGINS` (sinon inutile).

Le serveur écoute sur `process.env.PORT` et `0.0.0.0`, et s'arrête proprement sur
`SIGTERM` (redéploiements).

## 8. Publier le code sur GitHub

Le code n'a été poussé sur **aucun** compte distant. Ces commandes sont à lancer par
vous, après vous être authentifié sur GitHub (navigateur, `gh auth login` ou clé SSH).

```bash
cd duel-zone
git init
git add .
git commit -m "DUEL ZONE : FPS multijoueur 1v1"
git branch -M main

# Créez d'abord un dépôt VIDE sur https://github.com/new (sans README ni .gitignore),
# puis remplacez VOTRE-NOM par votre identifiant GitHub :
git remote add origin https://github.com/VOTRE-NOM/duel-zone.git
git push -u origin main
```

Avec GitHub CLI, l'équivalent est :
`gh repo create duel-zone --private --source=. --push`.

Le `.gitignore` exclut `node_modules`, les builds, les fichiers `.env`, les captures de
test et l'archive ZIP.

## 9. Architecture du projet

```
duel-zone/
├── client/                    Jeu dans le navigateur (Three.js, Vite)
│   ├── index.html
│   ├── public/favicon.svg
│   └── src/
│       ├── main.ts            Démarrage, navigation entre les écrans
│       ├── game/
│       │   ├── Game.ts        Moteur : boucle, prédiction, rendu, effets réseau
│       │   ├── Player.ts      Joueur local (prédiction/réconciliation) et distant
│       │   ├── Camera.ts      Caméra FPS, recul, secousses, caméras de menu
│       │   ├── Weapons.ts     Modèles d'armes et vue à la première personne
│       │   ├── Physics.ts     Monde physique Rapier côté client
│       │   ├── Maps.ts        Construction 3D des arènes selon leur style (géométrie fusionnée, ciel, décors)
│       │   ├── Effects.ts     Particules, traînées, impacts, explosions
│       │   ├── Characters.ts  Personnages cartoon animés
│       │   ├── Materials.ts   Matériaux toon, contours, textures procédurales
│       │   ├── Audio.ts       Sons et musique synthétisés (Web Audio)
│       │   └── Input.ts       Clavier, souris, Pointer Lock
│       ├── network/
│       │   ├── SocketClient.ts  Connexion Socket.IO, session, accusés de réception
│       │   └── NetworkState.ts  Horloge serveur, tampon d'instantanés, interpolation
│       ├── ui/                MainMenu, Lobby, HUD, Results, Settings, PauseMenu
│       └── styles/main.css
├── server/
│   └── src/
│       ├── index.ts           Express (statique + /health) + Socket.IO
│       ├── config.ts          Variables d'environnement
│       ├── rooms/             Salles, codes, cycle de vie des parties
│       ├── game/              Arène autoritaire, combat, compensation de latence
│       ├── networking/        Événements Socket.IO, sessions, boucle de ticks
│       └── security/          Validation, limitation de débit, origines
├── shared/                    Code commun client + serveur
│   ├── constants/             Règles du jeu (game.ts) et armes (weapons.ts)
│   ├── types/protocol.ts      Protocole réseau typé
│   ├── sim/                   Simulation déterministe partagée (mouvement, armes, hitbox, physique)
│   └── maps/                  Les 4 arènes, outils de construction (builders.ts) et registre
├── tests/                     Tests Vitest + robot client
├── scripts/                   Build serveur, test navigateur, création du ZIP
├── render.yaml                Blueprint Render
├── .env.example
└── package.json
```

### Fonctionnement réseau

1. Le client lit les touches **60 fois par seconde**, applique immédiatement le
   mouvement (prédiction) et envoie les entrées numérotées au serveur.
2. Le serveur traite ces entrées **60 fois par seconde** avec **le même code de
   simulation** (`shared/sim/step.ts`) et le même moteur physique (Rapier), dans la
   limite d'un budget de temps (anti accélération).
3. Le serveur envoie **20 instantanés par seconde** avec le numéro de la dernière
   entrée traitée. Le client repart de l'état serveur, rejoue ses entrées non
   confirmées et lisse la différence éventuelle.
4. L'adversaire est affiché avec **100 ms d'interpolation** pour un mouvement fluide.
5. Pour les tirs instantanés, le serveur **remonte dans le temps** (jusqu'à 300 ms) pour
   vérifier la position de la cible telle que le tireur la voyait (compensation de
   latence). Les roquettes sont des projectiles simulés par le serveur.
6. **Tirs prédits** : la dispersion des balles est tirée d'un générateur
   déterministe initialisé par le numéro de l'entrée (`shared/sim/spread.ts`). Le
   client calcule donc les mêmes trajectoires que le serveur et affiche aussitôt
   traînées, impacts, marqueur et son de touche. Les dégâts, le chiffre de dégâts et
   l'élimination restent confirmés par le serveur, seul juge.

## 10. Choix techniques

- **Pas de Howler** : tous les sons (tirs, pas, impacts, rechargements, explosions,
  musique de menu, jingles de victoire et défaite) sont synthétisés avec l'API Web
  Audio. Howler n'apporterait rien sans fichiers audio. Les volumes général, effets et
  musique sont réglables séparément.
- **Aucune ressource externe** : modèles 3D construits en code, textures générées sur
  canvas, polices auto-hébergées (Luckiest Guy, Apache 2.0 ; Fredoka, SIL OFL 1.1).
  Aucun appel à un CDN : le jeu fonctionne sans Internet en local.
- **Rapier** (WebAssembly) est utilisé **côté serveur et côté client** avec la même
  carte, pour que la prédiction corresponde exactement au serveur.
- **Pas de saccade au premier impact** : les shaders de tous les effets (cachés au
  départ) sont compilés au chargement.
- **Rendu léger** : géométrie statique fusionnée par matériau (environ 130 appels de
  rendu), résolution dynamique, trois niveaux de qualité (Paramètres), particules
  instanciées et réutilisées.
- **Une seule instance serveur** : l'état des salles est en mémoire. C'est adapté à un
  service Render unique. Plusieurs instances demanderaient un stockage partagé
  (Redis, par exemple) et une affinité de session, ce qui n'est pas nécessaire ici.

## 11. Sécurité et anti-triche

- **Serveur autoritaire** : le client n'envoie que ses touches et son angle de vue.
  Position, munitions, cadence, rechargement, dégâts, morts et score sont calculés par
  le serveur. Un client modifié ne peut ni se téléporter, ni tirer plus vite, ni
  s'inventer des munitions.
- **Vitesse** : les entrées sont limitées par un budget de temps réel ; un client qui
  envoie trop d'entrées est ralenti, pas accéléré.
- **Validation** de chaque message (types, tailles, bornes, numéros de séquence) ;
  paquets limités à 16 Ko.
- **Limitation de débit** par connexion et par type de message, avec déconnexion des
  clients abusifs ; plafond de connexions par IP et de salles simultanées.
- **Identité** : jeton de session aléatoire de 256 bits émis par le serveur ; les
  identifiants envoyés par le client ne sont jamais utilisés. Une même session ouverte
  deux fois remplace l'ancien onglet.
- **Codes de salle** générés avec un générateur cryptographique, sans caractères
  ambigus (0/O, 1/I/L) ; salles vides supprimées après 60 s, salles inactives après
  15 min.
- **Origines WebSocket** contrôlées, en-têtes HTTP de sécurité (CSP, X-Frame-Options,
  nosniff…).
- **Aucun secret** dans le code : tout passe par des variables d'environnement.

## 12. Ajouter une carte ou une arme

**Carte** : créez `shared/maps/maCarte.ts` qui exporte un `MapDef` (blocs, rampes,
décor, marquages au sol, paires d'apparition, thème de couleurs, `style` et point de
vue du menu `showcase`), puis ajoutez-le à `MAP_LIST` dans `shared/maps/index.ts`.
Elle apparaît alors automatiquement dans le salon. Le serveur (collisions) et le
client (rendu) utilisent la même définition.

- `shared/maps/builders.ts` fournit les briques : `enclosure` (sol + murs + murs
  invisibles), `ramp`, `hollowBuilding` (bâtiment creux avec portes et toit
  accessible), `rail`, et `symmetric` qui crée la moitié opposée de la carte par
  symétrie centrale.
- Le `style` (`factory`, `city`, `space`, `desert`) choisit les textures, le ciel et
  les décors lointains dans `client/src/game/Maps.ts`.
- `npm test` vérifie automatiquement la nouvelle carte (symétrie, lignes de vue,
  apparitions, accessibilité). Pour ses positions hautes, ajoutez-les à `HIGH_POINTS`
  dans `tests/maps.test.ts`.

**Arme** : ajoutez une entrée dans `WEAPONS` (`shared/constants/weapons.ts`) avec ses
statistiques, puis son modèle 3D dans `client/src/game/Weapons.ts` et son son dans
`client/src/game/Audio.ts`.

## 13. Limites connues

- L'arène se choisit dans le salon : elle ne change pas pendant un match. Après le
  match, **REVANCHE** rejoue la même arène et **CHANGER D'ARÈNE** ramène les deux
  joueurs au salon.
- Pas de matchmaking public : on joue entre amis avec un code.
- Les salles sont perdues si le serveur redémarre (redéploiement ou mise en veille sur
  le plan gratuit de Render).
- Ordinateurs sans accélération graphique : choisir la qualité « Basse » dans les
  Paramètres.

## 14. Licences

- Code du projet : à vous de choisir la licence avant publication.
- Three.js (MIT), Rapier (Apache 2.0), Socket.IO (MIT), Express (MIT).
- Polices : Luckiest Guy (Apache 2.0), Fredoka (SIL Open Font License 1.1), via
  `@fontsource`.
