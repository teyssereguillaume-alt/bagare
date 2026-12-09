# DUEL ZONE

**FPS multijoueur de 2 à 5 joueurs (chacun pour soi), style cartoon 3D, jouable directement dans le navigateur, sur ordinateur comme sur téléphone et tablette.**

De deux à cinq joueurs s'affrontent dans une arène miniature au choix : usine de jouets, ville,
base spatiale, désert, pénitencier ou archipel d'îles flottantes, dans l'un des **10 modes de jeu**
(duel en manches, match à mort, roi de la colline, course aux armes, duel de snipers, chasse au tour
par tour, cache-cache, explosif, corps à corps au couteau, Bedwars). Aucune installation pour
les joueurs : un lien suffit.

- **Ordinateur et mobile dans la même partie** : clavier et souris sur PC, commandes
  tactiles (joystick, visée au doigt, boutons) sur téléphone et tablette
- Salles privées avec un **code de 6 caractères** (**2 à 5 joueurs**, chacun pour soi ; la Chasse se joue à 2)
- **6 arènes** jouables (dont l'Archipel, réservé au Bedwars) et **10 modes de jeu**, choisis dans le salon avant la partie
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
2. Envoyez le code (ou le lien, bouton *COPIER LE LIEN*) à vos adversaires (jusqu'à 4).
3. Chacun clique sur **REJOINDRE UNE SALLE** et saisit le code (le lien pré-remplit le code).
4. Dans le salon, l'un ou l'autre choisit le **mode de jeu** et l'**arène** (l'arène
   choisie s'affiche en fond). Changer de mode ou d'arène remet tous les joueurs
   « pas prêts », pour que personne ne lance une partie qu'il n'a pas vue.
5. Quand **tous** les joueurs (2 à 5) ont cliqué sur **PRÊT !** : compte à rebours de
   3 secondes, puis combat.

### Parties à plusieurs (3 à 5 joueurs)

- **Chacun pour soi** dans tous les modes, sauf la **Chasse** qui reste un face-à-face
  à **2 joueurs** : sa carte est grisée dans le salon dès qu'un 3ᵉ joueur est là, et si
  un 3ᵉ joueur arrive alors qu'elle est choisie, le salon repasse en duel classique.
- Chaque joueur a sa couleur (orange, bleu, vert, violet, rose), reprise dans le salon,
  le tableau des scores en haut de l'écran, le fil des éliminations et le classement.
- On ne rejoint pas un match en cours : la salle accepte de nouveaux joueurs au salon.
- **Modes à manches** (classique, snipers) : la manche revient au **dernier debout** ;
  les joueurs éliminés attendent la fin de la manche. Fin du temps : le joueur debout
  avec le plus de vie gagne la manche (égalité : aucun point).
- **Modes à réapparition** : chaque élimination rapporte un point à son auteur.
  Roi de la colline : zone **contestée** dès que deux joueurs ou plus s'y trouvent.
- **Tirs** : chaque balle (ou plomb) s'arrête sur le premier joueur qu'elle rencontre ;
  roquettes et grenades touchent tout le monde dans leur rayon.
- **Cache-cache** : **un chercheur contre tous les autres** (voir plus bas).
- **Déconnexion** d'un joueur : tout le monde est en pause (30 s pour revenir). S'il ne
  revient pas, ou s'il quitte, il est retiré du match, qui continue sans lui ; s'il ne
  reste qu'un joueur, celui-ci gagne par abandon.
- **Spectateur** : à 3 joueurs ou plus, un joueur K.O. qui attend la fin de la manche
  (ou trouvé au cache-cache) **suit un autre joueur encore en jeu**, caméra derrière
  lui à la troisième personne (elle se rapproche quand un mur la gêne). Il suit
  d'abord celui qui l'a éliminé ; **clic ou Espace** passe au joueur suivant. Un
  bandeau indique qui il suit. Dans les modes à réapparition (3 s), la caméra reste
  sur son propre personnage.

### Points d'apparition aléatoires

Sauf en Chasse (enclos fixes face à face), chaque joueur apparaît à un **point tiré
au sort** dans l'arène, à chaque manche :

- les points possibles sont les cases libres d'une grille de 2 m sur toute l'arène :
  au sol, sans toucher le décor, hors des bassins, et reliées à pied au reste de la
  carte (aucun recoin fermé) ;
- les joueurs apparaissent **loin les uns des autres** (distance minimale qui dépend
  de la taille de l'arène et du nombre de joueurs) et **hors de vue** les uns des
  autres. Si le tirage n'y arrive pas, la distance demandée baisse peu à peu, puis la
  condition de vue est abandonnée : il y a toujours un point ;
- chacun démarre tourné vers le côté le plus dégagé (jamais face à un mur) : le
  serveur envoie cette orientation au joueur, dont la caméra s'y tourne à chaque
  apparition ;
- en mode à réapparition, le joueur revient au même genre de point, loin des
  adversaires **vivants** et hors de leur vue si possible.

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
| Atout de classe | E |
| Lancer la grenade | G |
| Piégeur : poser une mine | Clic gauche ou G (mode Explosif : clic gauche seulement, G lance une grenade) |
| Corps à corps : coup de couteau | Clic gauche (maintenu : un coup toutes les 0,5 s) |
| Bedwars : détruire un lit adverse | **F** maintenu 2 s, à côté du lit |
| Bedwars : boutique | **F** à côté de son marchand (ouvrir / fermer), puis **1 à 9** et **0** pour acheter |
| Bedwars : construire | **B** (ou **6**) : mode construction ; **clic gauche** pose un bloc (maintenu : un bloc toutes les 0,16 s), **clic droit** ou **molette** : laine ou pierre ; **1 à 5** reprend une arme |
| Pause et libérer la souris | Échap |

Les touches sont lues par **position physique** : ZQSD sur un clavier AZERTY
correspond automatiquement à WASD sur un clavier QWERTY.

### Sur téléphone et tablette

Les commandes tactiles s'affichent automatiquement sur un appareil dont l'écran
tactile est le pointeur principal (réglage **Paramètres → Commandes** : automatique,
tactiles ou clavier et souris ; `?tactile=1` dans l'adresse les force sur ordinateur).
On joue **à l'horizontale** : tenu à la verticale, le jeu affiche « Tourne ton
téléphone ». Ordinateurs et mobiles jouent ensemble dans les mêmes salles.
À la verticale (menus, salon), l'image 3D n'est pas écrasée : le champ de vision
vertical s'élargit pour garder une vue horizontale correcte (≈ 65–70° au lieu de
≈ 50°), et l'image suit chaque rotation, apparition de la barre d'adresse ou
passage en plein écran (taille revérifiée à chaque image).

| Action | Commande tactile |
|---|---|
| Se déplacer | **Joystick** : poser le pouce n'importe où dans la moitié gauche de l'écran |
| Courir | Pousser le joystick **à fond vers l'avant** |
| Regarder | **Glisser le doigt** dans la moitié droite de l'écran |
| Tirer | Bouton **🎯 TIR** (maintenir ; en gardant le doigt dessus, on peut le faire glisser pour viser en tirant) |
| Viser (zoom) | Bouton **🔍** (un appui pour viser, un autre pour arrêter) |
| Sauter | Bouton **⤒** |
| Recharger | Bouton **↻** |
| Changer d'arme | Toucher l'arme dans la barre en bas de l'écran |
| Atout de classe / grenade | Bouton **⚡** (en bas, près du tir) et bouton **💣** **en haut à droite**, loin du pouce pour éviter les lancers par mégarde (recharge affichée dessus) |
| Cache-cache (joueur caché) | **🔄** change d'objet, **✨** lance la flashbang |
| Bedwars : détruire un lit | Bouton **🛏️ LIT** (apparaît à côté d'un lit adverse ; le maintenir 2 s) |
| Bedwars : boutique | Bouton **🛒 BOUTIQUE** à côté de son marchand, puis toucher l'article |
| Bedwars : construire | Bouton **🧱 BLOCS** (en haut à droite) ; en construction, **POSER** pose un bloc et **BLOC** change de bloc ; **🔫 ARMES** pour revenir |
| Spectateur (K.O. à 3 ou plus) | **⤒** : joueur suivant |
| Pause | Bouton **II** en haut à gauche (changer d'application met aussi en pause) |

Plusieurs doigts fonctionnent en même temps : on peut avancer, tourner et tirer à la
fois. La sensibilité se règle dans les paramètres (« Sensibilité (souris / doigt) ») ;
la qualité graphique est **basse** par défaut au premier lancement sur mobile.

- **Plein écran** : demandé automatiquement au premier appui dans le salon (Android,
  tablettes). Sur iPhone, Safari ne le permet pas pour une page : utilisez
  **Partager → Sur l'écran d'accueil** ; le jeu s'ouvre alors en plein écran depuis
  son icône (manifeste web fourni). Sur Android, Chrome propose aussi « Ajouter à
  l'écran d'accueil ».
- **Jouer sur son téléphone en local** : lancez la version de production
  (`npm run build` puis `npm start`) ; sur le téléphone, connecté au même Wi-Fi,
  ouvrez `http://ADRESSE-IP-DE-L-ORDINATEUR:3000`. Une fois le jeu déployé (section 7),
  le lien public fonctionne partout.

### Arènes

| Arène | Ambiance | Points clés |
|---|---|---|
| **Usine de jouets** | Entrepôt abandonné, tapis roulants, presse animée | Passerelle surélevée, entrepôts creux, wagons du train jouet |
| **Ville miniature** | Avenue, mairie à horloge, voitures, arbres | Passerelles piétonnes au-dessus de l'avenue, toit de la boulangerie, échafaudage du chantier, ruelle derrière l'hôtel |
| **Base spatiale** | Station en orbite, étoiles, planète à anneaux | Réacteur central animé, laboratoire à toit accessible, passerelle le long de la coque, rampe de lancement |
| **Arène désertique** | Canyon, mesas, oasis | Pyramide à gradins et obélisque, ruines, tour de guet, arche rocheuse |
| **Pénitencier** | Intérieur sous plafond de béton, cour centrale à ciel ouvert | Mirador au milieu de la cour grillagée (panier de basket, banc de musculation), blocs de 5 cellules à barreaux surmontés d'une coursive, réfectoire, parloir, poste de garde |
| **Archipel** (Bedwars seulement) | Îles d'herbe flottant au-dessus d'une mer de nuages | Six îles en hexagone autour d'une île centrale (rocher, caisses, trousses, forge centrale), chacune avec son lit, son marchand, sa forge, deux caisses et un arbre ; aucun pont : ~16 m de vide entre une île et le centre, à franchir en posant des blocs |

**Archipel** : réservé au mode Bedwars (grisé dans le salon pour les autres modes, et
refusé par le serveur). Six îles de 12 × 11 m à 30 m du centre, une île centrale
hexagonale ; tout autour, le **vide** : une chute sous les nuages est mortelle. Les
apparitions ne sont tirées que sur le sol des îles.

**Pénitencier** : tout se passe à l'intérieur ; seul le plafond au-dessus de la cour
est ouvert sur le ciel. Les **barreaux des cellules** et le **grillage de la cour**
arrêtent les joueurs mais pas les balles, la vue, les grenades ni les mines (comme
les barrières des autres arènes) : on peut tirer d'une cellule ou à travers la cour.
Chaque cellule a une porte ouverte, un lit superposé et des toilettes ; la coursive
au-dessus des cellules (escalier côté cour) est le poste de tir en hauteur. Le
mirador, plein, coupe la ligne de vue entre les deux moitiés ; son projecteur balaie
la cour (décor). En cache-cache, on peut se déguiser en banc de musculation, chariot
de linge ou toilettes.

Les arènes ont été **agrandies de 40 %** (×1,4 en largeur, en profondeur et en
hauteur : bâtiments, passerelles et objets compris) pour laisser de la place à
5 joueurs ; les personnages, leurs sauts et les armes gardent leur taille. Elles
restent **symétriques**. Seul le terrain de la Chasse garde ses dimensions (distance
de tir réglée pour le sniper).

### Classes

Chaque joueur choisit sa classe dans le salon (le choix est mémorisé pour les
parties suivantes). L'atout se déclenche avec **E**. Il est prêt au début de chaque
manche, puis se recharge après usage. Durées et recharges sont comptées par le
serveur.

| Classe | Atout | Effet | Durée | Recharge |
|---|---|---|---|---|
| **Discrète** | Camouflage | Invisible pour l'adversaire : il ne te voit plus et n'entend plus tes pas. Tes tirs restent audibles. | 5 s | 25 s |
| **Support** | Radar sonore | Des flèches autour du viseur indiquent la direction des bruits de l'adversaire : pas (turquoise), tirs (orange), grenade (jaune). Fonctionne aussi contre un adversaire camouflé. | 5 s | 20 s |
| **Action** | Blindage | Bulle dorée : seulement 25 % des dégâts subis. En mort subite, une touche ne suffit plus à te faire perdre la manche. | 3 s | 25 s |
| **Piégeur** | Détonation | Fait exploser à distance toutes ses mines armées (seulement s'il en a). Voir ci-dessous. | instantané | 20 s |

#### Piégeur

Le piégeur **n'a pas d'arme ni de grenade** : il pose des **mines** et **court en
permanence** (il court dès qu'il avance, sans Maj ; il ne peut ni tirer ni viser).

- **Pose** : clic gauche ou **G** (bouton **🧨 MINE** sur mobile, à la place du
  tir). La mine se colle à la surface visée — **sol, mur, caisse** — à 3 m au plus
  devant soi ; si rien n'est visé à portée, elle est posée au sol sous ses pieds.
  Un fantôme jaune montre où elle ira. Une pose toutes les 0,8 s.
- **5 mines à la fois** : à la 6e, la première posée disparaît. Le HUD affiche
  « MINES POSÉES 3 / 5 » à la place des munitions.
- **Armement** : 1,5 s après la pose (pas de mine jetée sous les pieds d'un adversaire,
  et le temps pour le piégeur de s'éloigner).
- **Déclenchement** : **n'importe quel joueur** à **1,5 m** ou moins, en vue directe de la
  mine (pas à travers un mur) — **le piégeur aussi** : une fois armées, ses propres
  mines se déclenchent s'il passe trop près.
- **Explosion** 0,25 s après le déclenchement (bips d'alerte), dans un rayon de
  **3,5 m** : jusqu'à 100 dégâts au contact, en décroissant avec la distance (environ
  60 à 1,4 m, une quinzaine à 3 m). Marcher dessus est mortel ou presque ; la frôler en
  courant blesse. Le piégeur est blessé et soufflé par ses mines comme les autres
  (y compris par sa Détonation s'il est trop près). Au fil des éliminations : « Mine ».
- **Invisibles pour les autres (sauf un petit point rouge), très visibles pour le piégeur** : il voit toutes
  ses mines, jaunes et noires avec contour, voyant lumineux à halo (orange pendant
  l'armement, puis vert), cercle de déclenchement au sol, et un **repère en losange
  au-dessus de chacune, visible de loin et à travers les murs**. Les autres joueurs
  **ne voient pas la mine**, seulement un **petit point rouge léger** posé sur le sol
  ou le mur, et seulement **à moins de 9 m et en vue directe** : le serveur n'envoie pas les autres
  mines, un client modifié ne peut donc pas les révéler.
- Les mines restent après la mort du piégeur et disparaissent à la manche suivante
  (ou s'il quitte la partie).
- **Modes** : duel classique, match à mort et roi de la colline. Dans les modes à
  arme imposée (course aux armes, duel de snipers) la carte est grisée et le joueur
  qui l'a choisie joue **Action** ; la Chasse et le cache-cache n'ont pas de classes.

Le camouflage n'est pas un simple effet visuel. Pendant qu'il dure, le serveur
n'envoie plus la vraie position du joueur camouflé à l'adversaire : un client modifié
ne peut donc pas le révéler.

### Grenade et trousses de soin

- **Grenade** : **une toutes les 20 s**, sur ordinateur comme sur mobile. Chaque
  joueur en a une prête au début de chaque manche ; après un lancer, la suivante
  arrive 20 s plus tard (compte à rebours affiché à la place de « ×1 »), même si
  le joueur meurt entre-temps ; jamais plus d'une en réserve. Touche **G** (bouton
  **💣** sur mobile) : elle est lancée dans la direction du regard, rebondit sur les
  murs et le sol, puis explose après 2,2 s (jusqu'à 100 dégâts de zone, rayon 6 m,
  la moitié pour le lanceur). Le serveur décompte la recharge. Délai et réserve se
  règlent dans `shared/constants/game.ts` (`GRENADE.cooldown`, `GRENADE.max`).
- **Trousses de soin** : **4 par manche**, placées à des endroits tirés au hasard parmi
  10 emplacements par arène (5 de chaque côté, symétriques, dont un en hauteur). Une
  trousse rend **50 PV** (sans dépasser 100). Elle est visible de loin grâce à un
  faisceau vert, disparaît une fois ramassée et ne réapparaît qu'à la manche
  suivante.

### Modes de jeu

Le mode se choisit dans le salon (comme l'arène, il est commun à tous les joueurs). Ses
réglages sont centralisés dans `shared/constants/modes.ts`.

| Mode | Principe | Victoire | Durée |
|---|---|---|---|
| ⚔️ **Duel classique** | Une vie par manche | 5 manches gagnées | Manches de 90 s + 30 s de mort subite |
| 💀 **Match à mort** | Réapparition 3 s après la mort | 10 éliminations | 5 min |
| 👑 **Roi de la colline** | Rester **seul** dans la zone rapporte 1 point par seconde | 60 points | 5 min |
| 🔫 **Course aux armes** | Arme imposée, qui change toutes les 2 éliminations | 10 éliminations | 5 min |
| 🎯 **Duel de snipers** | Longue-vue pour tous, toute touche est fatale, pas de trousses | 5 manches gagnées | Manches de 60 s |
| 🦌 **Chasse** (2 joueurs) | Tour par tour : un chasseur debout au sniper, une proie à quatre pattes derrière un muret | 100 points | Tours de 3 s + 15 s (40 tours au plus) |
| 🙈 **Cache-cache** | Un chercheur contre tous : les autres se déguisent en objets de l'arène, il doit les trouver et leur tirer dessus | 3 points | 20 s pour se cacher + 3 min de recherche |
| 💥 **Explosif** | Tout le monde est piégeur : pas d'arme, mines sans limite et grenades à volonté | 5 manches gagnées | Manches de 90 s + 30 s de mort subite |
| 🔪 **Corps à corps** | Couteau seulement, dans le pénitencier : 3 coups éliminent, un seul dans le dos | 5 manches gagnées | Manches de 90 s + 30 s de mort subite |
| 🛏️ **Bedwars** | Chacun son île et son lit dans l'Archipel (ou, en équipes, Rouge contre Bleu) : on réapparaît tant que son lit est debout | Dernier joueur (ou dernière équipe) en jeu | 7 min, puis tous les lits tombent ; 3 min encore au plus |

- **Modes à réapparition** (match à mort, colline, course aux armes) : le joueur
  éliminé réapparaît au bout de 3 s à un point tiré au sort, loin des adversaires
  et hors de leur vue si possible, avec sa vie et ses munitions pleines.
  Les trousses de soin réapparaissent 20 s après avoir été ramassées. La grenade
  revient toutes les 20 s, comme dans les autres modes.
- **Fin du temps** dans ces modes : le meilleur score gagne. En cas d'égalité,
  **prolongation** de 60 s : le prochain point gagne. Toujours à égalité : le joueur
  qui a infligé le plus de dégâts gagne ; sinon **match nul**.
- **Roi de la colline** : la zone (anneau lumineux et colonne de lumière, repère à
  l'écran quand elle est hors champ) se déplace toutes les 25 s entre des
  emplacements tirés au sort et leur symétrique, pour qu'aucun camp ne soit avantagé.
  Si plusieurs joueurs sont dans la zone, elle est **contestée** : personne ne marque.
  Les éliminations ne rapportent pas de points, mais libèrent la zone.
- **Course aux armes** : fusil d'assaut → fusil à pompe → sniper → lance-roquettes →
  pistolet. Le changement d'arme (1 à 5, molette) est désactivé ; le HUD affiche
  l'arme actuelle et la suivante.
- **Duel de snipers** : à la fin du temps, le joueur avec le plus de vie gagne la
  manche (pas de mort subite, une touche étant déjà fatale).
- **Chasse** : les deux joueurs se font face, chacun derrière un muret en bois de
  1,30 m, sur un terrain dédié habillé comme l'arène choisie. Le premier chasseur est
  tiré au sort, puis les rôles s'échangent à chaque tour :
  1. **Cache-toi (3 s)** : la proie, à quatre pattes (regard à 62 cm du sol, sans
     arme), rampe derrière son muret ; le chasseur ne peut pas bouger.
  2. **Vise et tire (15 s)** : le chasseur, debout avec la Longue-vue, dispose d'**une
     seule balle** ; la proie peut encore ramper.
  3. **Résultat (3 s)** : points affichés, puis échange des rôles.

  La balle **traverse le muret** et y perce un trou (≈ 50 cm) qui reste jusqu'à la
  fin du match : on voit alors un peu derrière, et la proie aussi peut être vue par
  là. Points selon la partie touchée : **tête 40**, **buste 25**, **bras 15**,
  **jambe 10** (rien si raté ou si le temps est écoulé). On s'arrête à **100 points**.
  Pour l'équité, le second chasseur a toujours sa dernière chance : la victoire se
  décide quand les deux joueurs ont tiré autant de fois, sauf si le premier a déjà
  plus de 40 points d'avance (le second ne peut plus le rattraper). Pas d'atout, de
  grenade ni de trousse dans ce mode ; après 40 tours, le meilleur score gagne
  (égalité : match nul).
- **Cache-cache** : se joue dans l'arène choisie. À chaque manche, **un joueur
  cherche et tous les autres se cachent** (premier chercheur tiré au sort, puis le
  rôle passe au joueur suivant à chaque manche). À deux, c'est un duel classique de
  cache-cache.
  1. **Cachette (20 s)** : le chercheur a les **yeux bandés** (écran noir, il ne peut
     pas bouger). Le joueur caché prend l'apparence d'un **objet de l'arène** tiré au
     hasard (peluche, canard, tonneau, caisse, robot, fusée, banc, lampadaire, cactus,
     crâne…), voit son objet à la troisième personne et va se cacher. Il n'a pas d'arme.
  2. **Recherche (3 min)** : le chercheur doit trouver l'objet suspect et lui tirer
     dessus (toutes les armes sauf le lance-roquettes, ni grenade ni trousse). Chaque
     tir qui ne touche pas le joueur caché lui coûte **4 PV** : on ne peut pas arroser
     tous les décors.
  - Bouton **E** du joueur caché : nouvel objet au hasard, puis **30 s de recharge**.
  - **Indice toutes les 20 s** : une onde indique au chercheur la **direction** de
    chaque joueur encore caché (une onde et une flèche par joueur), pas sa position : des arcs lumineux arrivent vers lui de ce côté,
    une flèche « ONDE » autour du viseur pointe dans cette direction pendant 4 s (elle
    suit la caméra) et un « bip » vient du même côté. Aucune distance n'est donnée.
    Le joueur caché voit une petite onde partir de ses pieds : il sait que le
    chercheur vient de recevoir sa direction.
  - **Flashbang** du joueur caché (touche **G**, pendant la recherche, **15 s de
    recharge**) : elle se lance comme une grenade et éclate au bout de 1,2 s. Si le
    chercheur voit l'éclair (pas de mur entre eux, à moins de 30 m), il est
    **aveuglé 4 s** : écran blanc, sifflement dans les oreilles, la vue revient en
    fondu à la fin. Pendant ce temps, le serveur ne lui envoie plus la position du
    joueur caché, qui peut changer de cachette. Elle ne fait pas de dégâts et
    n'aveugle jamais celui qui la lance. Attention : le chercheur voit la flashbang
    arriver, donc d'où elle vient.
  - **Points** : le chercheur marque **1 point par joueur trouvé** ; chaque joueur
    **jamais trouvé** marque **1 point** à la fin de la manche (3 minutes écoulées, ou
    chercheur à court de vie à force de tirs ratés). La manche s'arrête dès que tous
    les joueurs cachés sont trouvés. Un joueur trouvé regarde la fin de la manche.
  - Premier à **3 points**. Pour l'équité, chacun cherche autant de fois que les
    autres : la victoire se décide quand tout le monde a cherché, sauf si le meneur
    ne peut plus être rattrapé dans les manches restantes du tour. Au plus 10
    manches (arrondi à un tour complet) : meilleur score, sinon match nul.
- **Explosif** : la classe **Piégeur est imposée à tous** (les autres cartes de classe
  sont grisées dans le salon). Personne n'a d'arme :
  - **clic gauche** (bouton **MINE** sur téléphone) : pose une mine, **sans limite de
    nombre** (aucune ne disparaît), toujours 0,8 s entre deux poses ; mêmes règles que
    pour le piégeur (armement 1,5 s, déclenchement à 1,5 m, dégâts jusqu'à 3,5 m) ;
  - **G** (bouton 💣) : lance une grenade, **à volonté** (« ×∞ » dans le HUD), avec
    **1 s** au moins entre deux lancers pour éviter le mitraillage ;
  - **E** : Détonation de toutes ses mines armées.

  Une vie par manche, comme le duel classique ; toutes les mines disparaissent à
  chaque nouvelle manche. Trousses de soin présentes.
- **Bedwars** (4 étapes : îles, lits, réapparition, élimination ; pièces et
  boutique ; blocs ; équipes) : se joue
  **toujours dans l'Archipel**. Chaque joueur a son île et son **lit** (à sa couleur,
  repéré de loin par un faisceau lumineux) ; à 2 joueurs, les îles sont opposées,
  à 3 ou plus, réparties au mieux.
  - **Tant que son lit est debout**, on réapparaît **5 s** après chaque mort, sur son île ;
  - **détruire un lit adverse** : s'en approcher (2,5 m) et maintenir **F** (bouton
    **🛏️ LIT** sur téléphone) pendant **2 s** ; une jauge s'affiche, et le moindre dégât
    reçu l'interrompt. On ne peut pas casser son propre lit. Le propriétaire est
    prévenu (message et alarme) ;
  - **sans lit**, la prochaine mort est **définitive** (« FINAL » dans le fil) : le
    joueur éliminé devient spectateur ;
  - **le vide** : une chute tue ; elle compte pour le dernier joueur qui a touché la
    victime dans les 10 s (« Vide » dans le fil) ;
  - au bout de **7 min**, **tous les lits tombent** (« PLUS DE LITS ») ; la partie
    s'arrête au plus tard 3 min après (meilleur score parmi les survivants, puis
    dégâts) ;
  - **le dernier joueur en jeu gagne**. Classes habituelles (sauf le piégeur, sans
    arme : il joue Action), trousses de soin sur l'île centrale.
  - **Pièces 🪙** (bourse affichée à côté de la grenade) :
    - la **forge** de chaque île occupée produit une pièce toutes les **3 s**
      (20 au plus en attente) ; **n'importe qui** la vide en marchant dessus : il
      faut passer chez soi, et on peut piller les autres ;
    - la **forge centrale** (anneau doré au pied du rocher) : **une pièce par
      seconde** tant qu'on y reste ;
    - **+4** par élimination, **+8** par élimination définitive, **+12** par lit détruit.
  - **Marchand** : sur chaque île, un comptoir « BOUTIQUE » ; à côté du sien, **F**
    (bouton **🛒 BOUTIQUE** sur téléphone) ouvre la boutique, **1 à 9** puis **0** (ou
    toucher l'article) achète. Le serveur vérifie tout (distance, pièces, achat utile) :

    | Touche | Article | Prix |
    |---|---|---|
    | 1 | Tornade (fusil d'assaut) | 12 |
    | 2 | Cracheur (fusil à pompe) | 14 |
    | 3 | Longue-vue (sniper) | 20 |
    | 4 | Boum-boum (lance-roquettes) | 32 |
    | 5 | Armure : +50 points (100 au plus), qui encaissent les dégâts avant la vie | 10 |
    | 6 | Grenade (+1, 3 au plus ; pas de recharge dans ce mode) | 6 |
    | 7 | Soin : vie remise à 100 | 5 |
    | 8 | Munitions : réserves pleines pour ses armes | 4 |
    | 9 | Laine : +16 blocs (64 au plus) | 4 |
    | 0 | Pierre : +8 blocs (32 au plus) | 8 |

  - On commence (et on réapparaît) avec le **pistolet seul**, sans grenade ni
    armure : les armes pas encore achetées sont grisées 🔒 (touche et molette les
    sautent). **Les achats sont perdus à la mort, les pièces restent.**
  - **Blocs** (pas de pont vers le centre : on les construit) : on part (et on
    réapparaît) avec **24 laines** ; **B** passe en construction (un bloc dans la
    main), un **cube fantôme** montre la case visée et le **clic** y pose le bloc.
    Les blocs suivent une grille de 1 m : contre la face visée (à 4,5 m au plus), ou,
    en regardant vers le bas au bord du vide, **au ras du sol, droit devant** (aide
    au pont, même quand le bord de l'île est en biais). Le serveur décide de tout
    (même calcul que l'aperçu) et refuse un bloc dans un joueur, dans un lit, à moins
    de 2,6 m d'un **lit adverse** (le sien peut être emmuré), au-delà de 800 blocs
    dans l'arène ou sans réserve.
    - **Laine** (à la couleur du joueur) : 30 points de solidité, deux balles de
      pistolet ; **pierre** (grise) : 150 points, sept balles. Les fissures
      s'assombrissent avec les dégâts ;
    - les **balles** (tous les plombs du fusil à pompe) et les **explosions**
      (grenade, roquette ; la laine y est plus fragile) cassent les blocs, de tout
      le monde, les siens compris ; le décor reste indestructible ;
    - un bloc arrête balles, grenades et regards, et abrite d'une explosion : on
      peut emmurer son lit (il faut alors casser les blocs pour l'atteindre).

  - **Format Solo ou Équipes**, choisi dans le salon par n'importe quel joueur
    (seulement en Bedwars ; Solo par défaut). En **Équipes**, c'est **Rouge contre
    Bleu** :
    - répartition automatique en alternance, puis chacun peut changer de camp
      (bouton « REJOINDRE … ») ; un écart de deux joueurs est permis le temps d'un
      échange (le salon prévient), au-delà le serveur refuse ; au lancement, les
      équipes sont rééquilibrées (au plus un joueur d'écart, les derniers arrivés
      changent de camp). Les nouveaux venus rejoignent l'équipe la moins nombreuse ;
    - chaque équipe a **une île** (face à face), **un lit, une forge et un
      marchand** partagés ; les coéquipiers apparaissent côte à côte ;
    - **pas de tir allié** : balles et plombs traversent les coéquipiers, couteau,
      roquettes et grenades ne les blessent ni ne les projettent ;
    - on **ne peut pas casser le lit de son équipe** ; le lit adverse détruit l'est
      pour toute l'équipe (une seule alerte) ;
    - **la dernière équipe en jeu gagne** (même si certains des siens sont
      éliminés) ; à la fin du temps, l'équipe en jeu qui a le plus d'éliminations,
      puis de dégâts ;
    - couleurs d'équipe sur les personnages, le bras en vue subjective, les lits,
      la laine, les auvents des marchands, le tableau des scores (Rouge à gauche,
      Bleu à droite) et l'écran de fin (« L'ÉQUIPE ROUGE GAGNE », total de chaque
      camp, classement en deux colonnes).
  - Destruction d'un lit : la touche **F** compte comme maintenue tant que les
    entrées du joueur arrivent à moins de **0,5 s** d'intervalle (téléphone lent,
    réseau irrégulier) ; un joueur qui ne répond plus arrête la destruction.
- **Corps à corps** : se joue **toujours dans le pénitencier** (choisir le mode
  sélectionne cette arène ; les autres sont grisées et refusées par le serveur tant
  que le mode est choisi). Chacun n'a qu'un **couteau** :
  - **clic gauche** (bouton **🔪 COUP** sur téléphone) : coup de couteau, un toutes les
    **0,5 s** (bouton maintenu : coups enchaînés). Il touche l'adversaire le plus proche
    **à portée de bras** (1,8 m des yeux à la surface du corps), **devant soi** (cône de
    50° autour du regard ; un adversaire collé compte toujours) et **sans mur entre
    les deux** — les barreaux et le grillage laissent passer le bras ;
  - **34 dégâts** : **trois coups** éliminent ; un coup **dans le dos** (l'attaquant dans
    un cône de 120° derrière la cible) fait **100 dégâts** et élimine d'un coup
    (« DANS LE DOS » dans le fil). Le Blindage (Action) réduit aussi ce coup ;
  - comme pour les tirs, le serveur replace l'adversaire (position **et** orientation)
    là où l'attaquant le voyait (compensation de latence) ;
  - pas d'arme à feu, pas de visée, pas de rechargement, **pas de grenade** ; la course
    reste permise ; les trousses de soin sont présentes ;
  - atouts de classe permis (Camouflage, Radar, Blindage), sauf le **Piégeur**, qui
    n'a pas de couteau : il joue la classe Action ;
  - l'adversaire voit et entend le geste de chaque coup (« fffit », choc mat s'il
    touche). Une vie par manche, premier à 5 manches.

### Règles

- 100 points de vie par joueur, munitions rechargées à chaque manche.
- Les règles ci-dessous concernent le duel classique (voir les autres modes ci-dessus).
- Manche de **90 secondes**. À la fin du temps, **mort subite** (30 s) : la prochaine
  touche gagne la manche. Si personne ne touche, le joueur avec le plus de vie gagne
  (égalité parfaite : aucun point).
- Deux éliminations au même instant donnent une égalité (aucun point).
- Premier à **5 manches** gagnées. Ensuite : **REVANCHE** (tous les joueurs doivent
  accepter, même mode et même arène), **MODE / ARÈNE** (retour au salon de tous les
  joueurs) ou
  **QUITTER**.
- Déconnexion : la partie se met en pause et le joueur dispose de **30 secondes** pour
  revenir (rechargement de la page compris). Au-delà, il est retiré du match (à deux :
  il perd par abandon).
- Quitter volontairement la partie compte comme un abandon. Les joueurs restants
  peuvent attendre de nouveaux joueurs dans la même salle.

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
| `npm run test:modes` | Modes de jeu joués dans deux vrais navigateurs (voir §6) |
| `npm run test:hunt` | Mode Chasse joué dans deux vrais navigateurs (voir §6) |
| `npm run test:cache` | Mode Cache-cache joué dans deux vrais navigateurs (voir §6) |
| `npm run test:multi` | Partie à 4 puis cache-cache à 3, dans quatre vrais navigateurs (voir §6) |
| `npm run test:mobile` | Un ordinateur contre un téléphone émulé (écran tactile), toutes les commandes tactiles (voir §6) |
| `npm run test:trapper` | Classe Piégeur : pose des mines, limite de 5, visibilité, explosion, Détonation, mobile (voir §6) |
| `npm run test:explosive` | Mode Explosif : tous piégeurs, mines sans limite, grenades à volonté, ordinateur contre téléphone (voir §6) |
| `npm run test:knife` | Mode Corps à corps : arène imposée, couteau, coups de face et dans le dos, ordinateur contre téléphone (voir §6) |
| `npm run test:bedwars` | Mode Bedwars : Archipel imposé, lits, réapparition, destruction au clavier et au doigt, chute, élimination (voir §6) |
| `npm run test:teams` | Bedwars en équipes à quatre navigateurs : salon, couleurs, pas de tir allié, lit d'équipe, victoire d'équipe (voir §6) |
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

**251 tests** (Vitest), dont de vraies parties jouées par des robots connectés en
Socket.IO à un vrai serveur :

- **Simulation partagée** : vitesses de marche et de course, gravité, saut, collisions
  avec les murs, armes semi-automatiques, rechargement, changement d'arme, dégâts selon
  la distance, hitbox tête et corps, dispersion des tirs déterministe, montée des
  rampes sans perte de vitesse.
- **Arènes** (les 5) : symétrie parfaite, aucune ligne de vue entre les zones
  d'apparition de la Chasse, apparitions libres et au sol, **points d'apparition
  aléatoires** (plus de 60 par arène, répartis sur toute la surface, chacun libre, au
  sol et atteignable à pied), et **exploration automatique** de toute
  l'arène avec la vraie simulation de déplacement (on vérifie que plus de 60 % du sol
  est accessible et que chaque position haute — toits, passerelles, tours — est
  atteignable des deux côtés).
- **Sécurité** : codes de salle, nettoyage des pseudos, validation des paquets
  d'entrées, limitation de débit, contrôle des origines, compteur de connexions par IP.
- **Intégration** : `/health`, origine refusée, création et jonction de salle, code
  invalide, salle complète (6ᵉ joueur refusé), double entrée refusée, isolation de
  plusieurs salles simultanées, match complet jusqu'à 5 manches avec mort subite,
  revanche, déconnexion puis reconnexion, double connexion (ancien onglet remplacé),
  abandon, nouvel adversaire dans la salle libérée, anti-triche (vitesse de
  déplacement et cadence de tir impossibles rejetées), et vérification que le client
  calcule exactement les mêmes plombs que le serveur pour un tir de fusil à pompe,
  choix de l'arène (refusé pendant un match, identifiant inconnu rejeté, « prêt »
  annulé chez les deux joueurs) et retour au salon après un match pour en choisir une
  autre, et choix de la classe (refusé pendant un match, valeur inconnue ignorée,
  classe transmise à l'arène, atout et trousses présents dans les instantanés).
- **Classes, grenade, trousses** (`tests/gameplay.test.ts`) :
  - une grenade à la fois, puis une nouvelle 20 s après (pas avant, jamais plus d'une
    en réserve, une prête à chaque manche), rebond sur un mur au lieu de le
    traverser, explosion à la fin de la mèche, dégâts à l'adversaire, aucun lancer
    pendant le gel ;
  - Camouflage : le serveur envoie une fausse position à l'adversaire pendant 5 s ;
  - Blindage : dégâts réduits, y compris en mort subite ;
  - Radar : signaux pour les pas et les tirs, y compris contre un adversaire camouflé ;
  - durées comptées par le serveur même si le client n'envoie plus rien ;
  - trousses : tirage aléatoire et symétrique, soin plafonné à 100, disparition après
    le ramassage ;
  - chaque emplacement de trousse est accessible à pied (`tests/maps.test.ts`).
- **Modes de jeu** (`tests/modes.test.ts`) : choix du mode (refusé pendant un match,
  identifiant inconnu rejeté), réapparition et victoire à 10 éliminations,
  prolongation, départage aux dégâts et match nul, réapparition des trousses, course
  aux armes (changement d'arme imposé, victoire avec la 5ᵉ arme, la prédiction du
  client ignore le changement d'arme demandé), roi de la colline (points seul dans la
  zone, zone contestée, déplacement vers l'emplacement symétrique, victoire à 60),
  duel de snipers (touche fatale, pas de trousses) et duel classique inchangé.
- **Chasse** (`tests/hunt.test.ts`, 17 tests) : muret identique au trou près chez le
  client et le serveur, maillage qui couvre exactement les cases intactes, silhouette
  à quatre pattes (tête, buste, bras, jambes vues de face et de profil, hauteur < 1 m),
  prédiction du client à quatre pattes, terrain dédié et barrière invisible qui
  empêche de passer à travers le muret, déroulé d'un tour (gel du chasseur pendant
  « cache-toi »), tir à la tête **à travers le muret** (+40, trou dans le muret,
  échange des rôles), buste / bras / jambe / raté, proie cachée **jamais transmise**
  au chasseur puis visible par un trou, la proie ne peut pas tirer, temps écoulé,
  règle de victoire et dernière chance, match nul après 40 tours, pause pendant un
  tour, aucun atout / grenade / trousse.
- **Commandes tactiles** (`tests/touch.test.ts`, 5 tests) : le joystick donne
  exactement les touches du clavier (8 directions, jamais deux touches opposées),
  zone morte au centre, course seulement poussé à fond vers l'avant, doigt hors du
  cercle borné au rayon.
- **Piégeur** (`tests/trapper.test.ts`, 18 tests) : classe permise seulement dans
  les modes à armes libres ; ni tir, ni visée, ni rechargement, ni grenade ; course
  sans Maj ; pose au sol, sur un mur, ou sous les pieds si rien n'est visé ; 5 mines
  au plus (la 6e retire la première) ; délai entre deux poses ; aucune pose pendant
  le gel ; pas de déclenchement avant l'armement ni à plus de 1,5 m ; le piégeur
  déclenche aussi ses propres mines armées (sous ses pieds ou en passant près) et en
  subit les dégâts ; explosion après le délai, quasi mortelle au contact, faible à 3 m ;
  Détonation ; mines envoyées au poseur seulement, ou à un adversaire proche et en
  vue directe ; mines retirées à la nouvelle manche.
- **Mode Explosif** (`tests/explosive.test.ts`, 10 tests) : piégeur imposé à tous
  (quelle que soit la classe choisie) ; plus de 5 mines à la fois au clic, sans
  qu'aucune disparaisse, délai de pose gardé ; G lance une grenade (sans poser de
  mine), à volonté mais une par seconde au plus ; hors de ce mode, le piégeur n'a
  toujours pas de grenade ; mines retirées à la manche suivante ; charge mesurée avec
  750 mines (5 joueurs × 150) : calcul et instantanés en moins de 8 ms.
- **Corps à corps** (`tests/knife.test.ts`, 19 tests) : choix de la cible (portée,
  cône du regard, cible collée, mur, la plus proche, coup dans le dos ou non selon
  l'angle) ; simulation partagée (un coup toutes les 0,5 s au clic maintenu, munitions
  intactes, ni visée ni rechargement ni changement d'arme, course permise) ; dans
  l'arène : couteau pour tous, aucune grenade, G et clic sans tir ni lancer, trois
  coups de face pour éliminer, un seul dans le dos, coup dans le vide signalé sans
  dégâts, mur qui arrête le coup mais pas les barreaux d'une cellule, compensation de
  latence (cible replacée où l'attaquant la voyait), Blindage qui survit au coup dans
  le dos ; salon : le mode impose le pénitencier et refuse une autre arène.
- **Bedwars** (`tests/bedwars.test.ts`, 43 tests) : Archipel (6 îles symétriques à
  60°, apparitions et lit sur la même île, au sol ; une chute hors de l'île passe sous
  la limite du vide ; points d'apparition tirés seulement au-dessus du sol), répartition
  des bases selon le nombre de joueurs ; salon : arène imposée par le mode et refusée
  aux autres modes ; dans l'arène : bases opposées à 2, lit détruit en maintenant F
  2 s (événement envoyé), rien si la touche est relâchée, pour son propre lit ou de
  trop loin, dégât reçu qui interrompt ; réapparition tant que le lit est debout puis
  élimination et victoire du dernier en jeu ; partie à 3 ; chute créditée au dernier
  tireur ; lits qui tombent à 7 min, phase « plus de lits », fin au temps ; départ
  d'un joueur. Étape 2 : catalogue (10 articles, marchand et forge au sol sur chaque
  île, piégeur non permis) ; départ au pistolet seul (autres armes refusées par la
  simulation), sans grenade qui revient ; forge (une pièce toutes les 3 s, plafond à
  20, pillée par un adversaire, rien pour les îles vides) ; forge centrale (une par
  seconde, rien à l'écart) ; achats (trop loin, pas assez de pièces, arme déjà
  possédée, article inconnu, marchand d'un autre refusé ; arme achetée utilisable) ;
  armure, grenades, soin et munitions bornés, armure qui encaisse avant la vie ;
  récompenses (+4, +12, +8), achats perdus à la mort et pièces gardées, boutique
  fermée après la partie ; forge d'un joueur éliminé à l'arrêt. Étape 3 (blocs) :
  clés de case et paliers de fissures, modifications manquées détectées par le
  client ; un bloc arrête les balles et la vue, porte un joueur, et ne bloque plus
  rien une fois retiré ; pose devant soi (réserve décomptée, vue par les deux
  clients, rien sans le mode construction ou sans réserve, pose continue bouton
  maintenu) ; **pont construit jusqu'à l'île centrale** depuis une base alignée sur
  la grille et depuis une base en biais (un joueur prudent qui ne pose que lorsque
  l'aperçu montre une case sous ses pieds) ; refus dans un joueur, dans un lit ou
  près d'un lit adverse (le sien : oui ; lit adverse détruit : plus de zone
  interdite) ; balles qui cassent la laine en deux coups et la pierre en sept, avec
  fissures envoyées ; grenade qui brise la laine proche et entame la pierre ;
  boutique de blocs plafonnée, kit de blocs rendu à la mort ; client en retard
  resynchronisé ; arène vidée à la partie suivante. Touche F : un trou de moins de
  0,5 s dans les entrées ne remet pas la destruction à zéro, un joueur muet l'arrête.
  Étape 4 (équipes) : format réservé au Bedwars, répartition alternée, nouveaux venus
  dans l'équipe la moins nombreuse, format gardé d'un mode à l'autre ; changement
  d'équipe (refus au-delà de deux d'écart, échange à 2 contre 2 possible, valeurs
  invalides ignorées) ; rééquilibrage au lancement ; une base par équipe, face à
  face, coéquipiers côte à côte sur l'île, forge qui ne produit pas plus vite à deux,
  marchand partagé ; pas de tir allié (balle qui traverse le coéquipier et touche
  l'adversaire derrière, dégâts et souffle de grenade refusés au coéquipier) ;
  lit de son équipe intouchable, lit adverse détruit pour toute l'équipe en un seul
  événement ; victoire de la dernière équipe en jeu (même avec un éliminé) ; fin
  au temps aux éliminations d'équipe ; départ d'un joueur (l'équipe continue, une
  équipe vide perd) ; Solo par défaut. Plus un test réseau (`integration.test.ts`) :
  format et équipe choisis par messages, charges utiles invalides ignorées, refus
  pendant le match.
- **Écran à la verticale** (`tests/viewport.test.ts`, 3 tests) : rien ne change en
  paysage ; en portrait, champ horizontal nettement élargi (> 60°) sans dépasser
  115° de champ vertical ; progressif et borné.
- **Apparitions aléatoires** (`tests/spawns.test.ts`, 22 tests) : sur les 5 arènes, à
  2, 3 et 5 joueurs et sur 8 tirages chacun, points tirés parmi les cases libres,
  éloignés les uns des autres et hors de vue (à 2 et 3) ; points différents d'une
  manche à l'autre et dans les 4 quarts de l'arène ; orientation vers un côté dégagé,
  transmise au client dans l'instantané (même après ses entrées, nouveau numéro à
  chaque manche et réapparition) ;
  joueurs au sol et libres de bouger ; réapparition loin des adversaires vivants et
  hors de leur vue (un adversaire éliminé ne compte pas) ; la Chasse garde ses enclos.
- **Parties à plusieurs** (`tests/multiplayer.test.ts`, 13 tests) : salon à 4 (le
  match attend que tous soient prêts, tous y participent, apparitions distinctes,
  personne ne rejoint en cours de match), salle pleine à 5, Chasse refusée à 3 et
  salon ramené au mode par défaut quand un 3ᵉ joueur arrive, balle arrêtée par le
  premier joueur rencontré, classique à 3 (manche au dernier debout), match à mort à
  4 (point à l'auteur de l'élimination), colline contestée à 3, départ en cours de
  match (le match continue, puis victoire par abandon du dernier), pause tant que
  tous ne sont pas reconnectés, cache-cache à 3 (un déguisement par joueur caché,
  une direction d'onde par joueur caché, +1 par joueur trouvé, +1 au survivant,
  rotation du chercheur, victoire seulement quand le meneur ne peut plus être rattrapé).
- **Cache-cache** (`tests/hideseek.test.ts`, 17 tests) : catalogue de déguisements de
  chaque arène tiré de ses propres décors (identique client / serveur), hitbox de
  l'objet tournée avec le joueur, prédiction du client (déguisé : on bouge, on saute,
  on ne tire pas), yeux bandés du chercheur (gelé, cachette **jamais transmise**),
  pas de lance-roquettes ni de grenade, le joueur caché ne peut pas tirer, recherche
  de 3 min, onde toutes les 20 s qui ne donne au chercheur que la direction du
  joueur caché (ni position ni distance), bouton E (nouvel
  objet, recharge de 30 s, rien pour le chercheur), tir sur l'objet → manche gagnée
  et rôles échangés, tir raté → −4 PV puis manche perdue à bout de vie, 3 min tenues
  → manche gagnée par le joueur caché, règle de victoire par paires, victoire
  anticipée, match nul après 10 manches, pause pendant la recherche ; flashbang
  (refusée pendant la cachette et au chercheur, aveuglement de 4 s si l'éclair est
  vu, position du joueur caché plus envoyée au chercheur aveuglé, recharge de 15 s,
  pas d'aveuglement derrière un mur ni au-delà de 30 m).

### Test de bout en bout dans le navigateur (facultatif)

Ce test pilote deux navigateurs Chromium réels :

- menu, création de salle, code invalide, 3ᵉ joueur refusé ;
- choix des classes (Discrète et Support) et de l'arène, synchronisés entre les deux
  navigateurs (la partie se joue ensuite dans la ville miniature) ;
- prêt, Pointer Lock, caméra tournée vers le côté dégagé choisi par le serveur,
  déplacements synchronisés, tir, rechargement ;
- 4 trousses affichées, radar sonore (E) qui signale les pas de l'adversaire,
  camouflage (E) : l'adversaire disparaît pendant 5 s puis réapparaît ;
- grenade (G) visible chez l'adversaire, puis compte à rebours de 20 s avant la suivante ;
- pause, abandon, écran de victoire, puis retour au salon avec
« MODE / ARÈNE » et choix de l'arène désertique. Des captures d'écran sont
enregistrées dans `e2e-screenshots/`.

`npm run test:modes` joue de vraies parties dans deux navigateurs : match à mort
(éliminations à la souris, écran de réapparition, retour en jeu, victoire à 10),
course aux armes (changement d'arme refusé, nouvelle arme après 2 éliminations,
victoire avec la 5ᵉ arme) et roi de la colline (zone affichée chez les deux joueurs,
points marqués seul dans la zone, HUD et repère à l'écran, zone contestée). Captures
`09` à `15` dans `e2e-screenshots/`.

`npm run test:hunt` joue une partie de chasse dans deux navigateurs : choix du mode
synchronisé, terrain de chasse chez les deux joueurs, proie à quatre pattes (caméra
basse, pas d'arme, « CACHE-TOI »), déplacement de la proie au clavier et chasseur
gelé, proie invisible derrière le muret, tir à la tête à travers le muret (+40, trou
affiché chez les deux joueurs, proie visible par le trou), échange des rôles, tir
raté, puis victoire à 100 points. Le tirage du premier chasseur est fixé et la visée
est calculée à partir de la position de la proie sur le serveur (le test ne sait pas
viser « à l'œil »). Captures `16` à `21`.

`npm run test:cache` joue une partie de cache-cache dans deux navigateurs : choix du
mode synchronisé, chercheur aux yeux bandés qui ne reçoit pas la cachette, joueur
caché déguisé et vu à la troisième personne, touche E (nouvel objet, recharge
refusée), déplacement déguisé, le chercheur voit l'objet (et pas le personnage), onde
de l'indice (le chercheur reçoit la bonne direction, la flèche est à droite quand B
est à sa droite, puis disparaît ; le joueur caché ne reçoit rien), flashbang lancée
par B avec la touche G (A voit un écran blanc et ne reçoit plus l'objet de B, la
recharge s'affiche chez B, A voit de nouveau après 4 s), tir raté (−4 PV), tir sur
l'objet (manche gagnée,
« Cachette trouvée »), manche 2 aux rôles échangés tenue jusqu'au bout du temps, puis
victoire 3-0. Pour ne pas attendre 20 s et 3 min, les échéances sont avancées côté
serveur, et les joueurs sont placés face à face pour le tir. Captures `22` à `28`.

`npm run test:multi` ouvre **quatre navigateurs** : salon à 4 (grille des joueurs,
Chasse grisée), duel classique à 4 (chacun voit ses trois adversaires, tableau des
scores à 4 cases, une élimination ne termine pas la manche, fil des éliminations chez
un troisième joueur ; le joueur éliminé **suit à la troisième personne** celui qui l'a
éliminé, puis passe au joueur suivant avec Espace et avec un clic), un joueur ferme son onglet (pause pour tous, puis reprise à
trois quand le délai de reconnexion est écoulé — ce délai est déclenché côté serveur
pour ne pas attendre 30 s), fin de match (VICTOIRE / DÉFAITE, classement à trois
lignes, scène de victoire), puis cache-cache à trois (un chercheur, deux joueurs
déguisés, deux ondes et deux flèches, un joueur trouvé pendant que l'autre reste
caché — il suit alors le chercheur —, +1 au survivant, le rôle de chercheur passe au joueur suivant). Captures `40`
à `48`.

`npm run test:mobile` fait jouer **un ordinateur contre un téléphone émulé** (iPhone
à l'horizontale, 844 × 390, écran tactile, plusieurs doigts à la fois par le protocole
de Chrome) : détection automatique (commandes tactiles sur le téléphone seulement),
menu et salon lisibles sur un petit écran, manifeste pour l'écran d'accueil, match
lancé sans clic ni capture de souris, aucun bouton qui en recouvre un autre, puis
chaque commande vérifiée **par son effet sur le serveur** : joystick (marche à
5,6 m/s, course à 8,4 m/s poussé à fond, arrêt au relâchement), caméra au doigt, tir
en avançant (deux doigts) qui touche l'adversaire, visée, saut, rechargement, choix
d'une arme en la touchant, lunette du sniper qui laisse tous les boutons au premier
plan, atout et grenade (bouton 💣 en haut à droite, recharge de 20 s affichée), pause et reprise, écran « tourne ton
téléphone » et image 3D sans déformation après rotation (rapport largeur / hauteur
suivi, champ élargi à la verticale, normal à l'horizontale) ; enfin cache-cache : le joueur caché sur mobile n'a ni tir ni visée,
change d'objet (🔄) et lance sa flashbang (✨). Captures `50` à `59`.

`npm run test:trapper` vérifie la classe **Piégeur** dans deux navigateurs : carte du
salon (grisée en course aux armes), aucune arme ni grenade en jeu, course sans Maj,
pose d'une mine au sol au clic (sans tir) et sur un mur avec G, fantôme de pose,
5 mines au plus (la 6e retire la première, HUD « 5 / 5 »), mines bien visibles pour
le piégeur et invisibles pour l'adversaire au loin, puis réduites à un petit point rouge à 4,5 m, explosion
quand l'adversaire marche dessus (fil « Mine », manche gagnée), mines retirées à la
manche suivante, Détonation (E) à distance, mine armée qui blesse le piégeur
lui-même quand il marche dessus ; enfin, sur un téléphone émulé, bouton
« MINE » à la place du tir. Captures `60` à `65`.

`npm run test:explosive` joue le mode **Explosif** entre un ordinateur et un téléphone
émulé : mode choisi et synchronisé, autres classes grisées, les deux joueurs
piégeurs (même celui qui avait gardé une autre classe), HUD « MINES POSÉES 0 / ∞ » et
grenades « ×∞ », 7 mines posées au clic et toutes gardées, grenade à la touche G
(sans mine), une seule par seconde, 6 lancers d'affilée ; sur le téléphone, bouton
MINE et bouton grenade ; une grenade blesse l'adversaire ; mines retirées à la manche
suivante. Captures `70` à `73`.

`npm run test:knife` joue le mode **Corps à corps** entre un ordinateur et un
téléphone émulé : en partant de la ville miniature, choisir le mode impose le
pénitencier chez les deux joueurs (les autres arènes grisées) et grise le piégeur ;
en jeu, couteau en main pour les deux (HUD « COUTEAU », ni armes ni grenade) ; trois
clics d'Alice éliminent Bob (34 PV par coup, geste vu par Bob, fil « [Couteau] ») ;
manche suivante, un seul coup dans le dos (« DANS LE DOS ») ; sur le téléphone, bouton
« COUP » qui blesse Alice, sans visée, rechargement ni grenade ; la touche G ne lance
rien. Captures `80` à `84`.

`npm run test:bedwars` joue le mode **Bedwars** entre un ordinateur et un téléphone
émulé : en mode classique, l'Archipel est grisé ; choisir Bedwars l'impose chez les
deux joueurs (les autres arènes grisées) et affiche les règles ; en jeu, deux lits,
bases opposées, chacun sur son île, HUD « Ton lit est debout » ; Bob tué réapparaît au
bout de 5 s sur son île ; Alice, à côté du lit de Bob, voit l'invite « Maintiens F :
détruire le lit de Bob », la jauge monte et le lit disparaît chez les deux (Bob
prévenu) ; sur le téléphone, le bouton « 🛏️ LIT » détruit le lit d'Alice ; Bob, touché
par Alice puis tombé dans le vide, est éliminé (« Vide • FINAL », point pour Alice) ;
Alice gagne (« Dernier joueur encore en jeu »). Étape 2 : armes 2 à 5 verrouillées
au départ (touche 2 refusée), bourse au HUD ; pièces de la forge centrale ; Alice
pille la forge de Bob ; à côté de son marchand, invite « F : ouvrir la boutique »,
F ouvre, 1 achète la Tornade (en main aussitôt), 5 l'armure, la Tornade passe
« POSSÉDÉ », F referme ; sur le téléphone, bouton « 🛒 BOUTIQUE », achat d'une
grenade au doigt, Longue-vue trop chère refusée, boutique fermée en s'éloignant ;
après une mort, retour au pistolet, armure perdue, pièces gardées. Étape 3 : la
boutique a 10 articles et la touche 0 achète la pierre ; B passe en construction
(cube fantôme au-dessus du vide, 24 laines au HUD) ; un clic pose la laine dans la
case montrée, chez les deux joueurs (rendu et physique) ; clic droit : pierre, posée
d'un clic ; Alice debout sur un bloc au-dessus du vide sans chute ni à-coup (la
prédiction du client suit le serveur) ; deux balles de pistolet brisent un bloc,
qui disparaît chez Bob ; sur le téléphone, bouton « 🧱 BLOCS », TIR devenu « POSER »,
VISER devenu « BLOC ». Captures `90` à `104`.

`npm run test:teams` joue le **Bedwars en équipes** avec quatre navigateurs (Alice,
Bob, Chloé, Dan) : le choix Solo / Équipes n'apparaît qu'en Bedwars ; Bob choisit
« Équipes » et les quatre salons montrent Rouge (Alice, Chloé) contre Bleu (Bob,
Dan) ; Dan passe Rouge (avertissement « 3 contre 1 »), Chloé passe Bleu (2 contre
2) ; en jeu, une base par équipe, deux lits (rouge et bleu) chez tous, tableau Rouge
à gauche et Bleu à droite, personnages et bras aux couleurs d'équipe ; une balle
d'Alice traverse Dan sans le blesser et touche Bob derrière lui ; Dan, à côté du lit
de son équipe, n'a pas d'invite et F ne casse rien ; Alice détruit le lit bleu
(« détruire le lit de l'équipe Bleu ») pour Bob et Chloé à la fois ; Bob puis Chloé
éliminés : l'équipe Rouge gagne (« VICTOIRE » chez Alice et Dan, « DÉFAITE » chez
Bob, « L'ÉQUIPE ROUGE GAGNE », total « Rouge 2 – 0 Bleu »). Les trois autres pages
sont gelées quelques secondes pendant le tir et la destruction du lit : quatre
pages rendues par le processeur font tomber chacune à quelques images par seconde.
Captures `110` à `115`.

```bash
npm install --no-save playwright
npx playwright install chromium
npm run build
npm run test:e2e
npm run test:modes
npm run test:hunt
npm run test:cache
npm run test:multi
npm run test:mobile
npm run test:trapper
npm run test:explosive
npm run test:knife
npm run test:bedwars
npm run test:teams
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
git commit -m "DUEL ZONE : FPS multijoueur (2 à 5 joueurs)"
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
│       │   ├── Gear.ts        Trousses de soin, grenades, bulle du Blindage
│       │   ├── Mines.ts       Mines du piégeur (visibles pour lui, un petit point rouge pour les autres), fantôme de pose
│       │   ├── HuntWalls.ts   Chasse : murets destructibles (maillage reconstruit à chaque trou)
│       │   ├── HideSeek.ts    Cache-cache : objets des joueurs déguisés, ondes des indices
│       │   ├── Characters.ts  Personnages cartoon animés
│       │   ├── Materials.ts   Matériaux toon, contours, textures procédurales
│       │   ├── Audio.ts       Sons et musique synthétisés (Web Audio)
│       │   ├── Input.ts       Clavier, souris, Pointer Lock (et entrées tactiles)
│       │   └── touchMapping.ts Joystick virtuel → touches, détection du mobile
│       ├── network/
│       │   ├── SocketClient.ts  Connexion Socket.IO, session, accusés de réception
│       │   └── NetworkState.ts  Horloge serveur, tampon d'instantanés, interpolation
│       ├── ui/                MainMenu, Lobby, HUD, Results, Settings, PauseMenu, Shop (boutique Bedwars),
│       │                      TouchControls (commandes tactiles), keys (libellés PC / mobile)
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
│   ├── constants/             Règles (game.ts), modes de jeu (modes.ts), armes (weapons.ts), classes (classes.ts), piégeur et mines (trapper.ts), couteau (knife.ts), Bedwars : lits, économie et boutique (bedwars.ts), chasse (hunt.ts), cache-cache (hideseek.ts)
│   ├── types/protocol.ts      Protocole réseau typé
│   ├── sim/                   Simulation déterministe partagée (mouvement, armes, hitbox, physique, muret de chasse huntWall.ts, déguisements disguise.ts, coup de couteau melee.ts, blocs du Bedwars blocks.ts)
│   └── maps/                  Les 6 arènes (dont l'Archipel du Bedwars, skyIslands.ts), terrain de chasse (huntRange.ts), outils de construction (builders.ts) et registre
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
- **Classes** : l'atout, sa durée et sa recharge sont gérés par le serveur ; le
  client n'envoie que l'appui sur E ou G. Pendant le camouflage, la vraie position
  n'est jamais envoyée à l'adversaire.
- **Modes de jeu** : score, réapparitions, zone, arme imposée et fin du match sont
  décidés par le serveur. En course aux armes ou en duel de snipers, une demande de
  changement d'arme est ignorée par la simulation, côté serveur comme côté client.
- **Chasse** : tours, tir, trous et points sont calculés par le serveur (avec
  compensation de latence). Tant que la proie est cachée derrière le muret, le serveur
  n'envoie pas sa vraie position au chasseur (seulement la dernière position où il
  pouvait la voir) : un client modifié ne peut pas voir à travers le muret. La
  visibilité est testée sur des points de la silhouette, contre la grille du muret et
  le décor.
- **Cache-cache** : rôles, déguisement, recharge du bouton E, indices, tirs (avec la
  hitbox de l'objet et la compensation de latence) et pénalités sont gérés par le
  serveur. Pendant les 20 s de cachette, la position du joueur caché n'est pas
  envoyée au chercheur (un client modifié ne peut pas enlever le bandeau pour
  regarder où il va), et le chercheur ne reçoit le déguisement que lorsqu'il doit le
  dessiner. Les indices ne contiennent qu'un angle (la direction) : ni la position
  ni la distance du joueur caché ne sont envoyées. Quand la flashbang aveugle le
  chercheur, le serveur ne lui envoie plus la position du joueur caché (seulement
  la dernière vue) : un client modifié ne peut pas enlever l'écran blanc pour le
  suivre.
- **Aucun secret** dans le code : tout passe par des variables d'environnement.

## 12. Ajouter une carte ou une arme

**Carte** : créez `shared/maps/maCarte.ts` qui exporte un `MapDef` (blocs, rampes,
décor, marquages au sol, paires d'apparition, emplacements de trousses de soin
`medkitSpots` pour une moitié de la carte, thème de couleurs, `style` et point de
vue du menu `showcase`), puis ajoutez-le à `MAP_LIST` dans `shared/maps/index.ts`.
Elle apparaît alors automatiquement dans le salon. Le serveur (collisions) et le
client (rendu) utilisent la même définition.

- `shared/maps/builders.ts` fournit les briques : `enclosure` (sol + murs + murs
  invisibles), `ramp`, `hollowBuilding` (bâtiment creux avec portes et toit
  accessible), `rail`, et `symmetric` qui crée la moitié opposée de la carte par
  symétrie centrale, et `scaleMap` qui agrandit une carte entière (×1,4 pour les
  arènes actuelles : blocs, objets, marquages, apparitions, trousses, brouillard).
- Les points d'apparition aléatoires sont calculés automatiquement à partir des
  blocs (`shared/sim/spawnGrid.ts`) : rien à déclarer.
- Le `style` (`factory`, `city`, `space`, `desert`) choisit les textures, le ciel et
  les décors lointains dans `client/src/game/Maps.ts`.
- `npm test` vérifie automatiquement la nouvelle carte (symétrie, lignes de vue,
  apparitions, accessibilité). Pour ses positions hautes, ajoutez-les à `HIGH_POINTS`
  dans `tests/maps.test.ts`.

**Arme** : ajoutez une entrée dans `WEAPONS` (`shared/constants/weapons.ts`) avec ses
statistiques, puis son modèle 3D dans `client/src/game/Weapons.ts` et son son dans
`client/src/game/Audio.ts`.

## 13. Limites connues

- Le mode et l'arène se choisissent dans le salon : ils ne changent pas pendant un
  match. Après le match, **REVANCHE** rejoue le même mode dans la même arène et
  **MODE / ARÈNE** ramène tous les joueurs au salon.
- Parties à plusieurs : chacun pour soi, sauf le Bedwars qui se joue aussi en équipes ; la Chasse reste
  à 2 joueurs ; on ne rejoint pas un match déjà commencé. Les arènes ont été dessinées
  pour des duels puis agrandies de 40 % : à 5, elles restent plus encombrées qu'à 2.
  L'équilibre à 3, 4 ou 5 joueurs
  (notamment le cache-cache : points, durées, ondes) n'a été testé que par des robots,
  pas par de vrais joueurs.
- **Mobile** : pas d'aide à la visée. Viser au doigt est moins précis qu'à la souris,
  donc un joueur sur téléphone est désavantagé face à un joueur sur ordinateur (les
  règles sont les mêmes pour tous ; ajouter une aide à la visée serait un choix
  d'équilibre à faire ensemble). Le joystick donne 8 directions, comme le clavier
  (pas de marche lente selon l'inclinaison). Pas de gyroscope ni de manette.
- Mobile : les commandes ont été vérifiées dans Chromium avec un iPhone **émulé**
  (écran tactile, plusieurs doigts), pas sur de vrais téléphones ni dans Safari. Le
  confort (taille et place des boutons, sensibilité), la fluidité (le jeu est en 3D :
  un téléphone ancien peut ramer, même en qualité basse) et la chauffe restent à
  essayer sur de vrais appareils. Sur iPhone, le plein écran passe par l'ajout à
  l'écran d'accueil.
- Chaque joueur supplémentaire ajoute de la charge (rendu et réseau) : sur une petite
  machine, préférer la qualité « Basse » à 5 joueurs.
- Les modes à réapparition n'ont pas de protection d'apparition : le point est tiré
  au sort loin des adversaires et hors de leur vue à la place.
- Apparitions aléatoires : à deux, les positions de départ ne sont plus symétriques ;
  l'un peut tomber près d'un toit ou d'une arme mieux placée que l'autre. Elles ne
  sont jamais en vue l'une de l'autre, mais l'équité n'a été vérifiée que par des
  tests automatiques, pas par de vrais joueurs.
- Arènes agrandies : les décors (bâtiments, objets) grandissent avec l'arène ; les
  marches et rampes restent franchissables à pied (vérifié par l'exploration
  automatique), mais les trajets sont plus longs. Les objets de déguisement du
  cache-cache ont grandi aussi (limites de taille ajustées à l'échelle de l'arène).
- Spectateur : le joueur suivi est vu à travers les instantanés du serveur (100 ms de
  retard environ, comme les adversaires) ; un joueur invisible (Discrète) n'est pas
  proposé. Au cache-cache, un joueur trouvé peut suivre un joueur encore caché : rien
  n'empêche de révéler sa cachette au chercheur hors du jeu (voix, message).
- Chasse : la balle traverse le muret mais pas le reste du décor ; un trou se voit mal
  à 20 m sans viser (clic droit pour la lunette). L'équilibre des points et des durées
  n'a été testé que par des robots, pas par de vrais joueurs.
- Cache-cache : le joueur déguisé garde la capsule de collision d'un personnage (il
  ne passe pas sous une table même déguisé en canard) ; l'objet tourne avec son
  regard ; ses pas restent audibles. Les grands décors (arbres, fusées) sont réduits
  pour tenir dans 2 m de large et 4,6 m de haut. L'équilibre (20 s, 3 min, 4 PV par
  tir raté, onde toutes les 20 s, flashbang de 4 s toutes les 15 s) n'a été testé
  que par des robots.
- Mode Explosif : les mines n'ont pas de limite de nombre ; chaque joueur reçoit à
  chaque instantané toutes ses mines (et celles des autres proches). Au pire mesuré
  (5 joueurs qui posent sans arrêt pendant toute une manche, 750 mines), cela fait
  environ 15 Ko par instantané pour un joueur, 20 fois par seconde : supportable en
  Wi-Fi, lourd sur un réseau mobile faible. En partie normale, on en pose bien moins.
  L'équilibre (grenade toutes les secondes) n'a été testé que par des robots.
- Corps à corps : le coup est instantané (pas de temps d'armement ni d'esquive) et le
  cône de 50° est volontairement généreux pour compenser l'absence de visée ; avec la
  latence, un joueur peut être touché juste après avoir reculé (comme pour les tirs).
  L'équilibre (34 dégâts, 0,5 s, coup dans le dos mortel, Camouflage permis) n'a été
  testé que par des robots.
- Bedwars : les 4 étapes sont faites. Équipes : deux seulement (Rouge, Bleu), sans
  discussion d'équipe ni marqueur des coéquipiers à travers les murs ; un joueur
  qui quitte la partie laisse son équipe en infériorité (pas de remplacement). Les blocs n'ont pas
  d'outil dédié pour les casser (on tire dessus) ; pas d'accroupissement pour
  construire au bord du vide sans tomber (l'aide au pont compense). Destruction du lit à la touche F (pas au
  tir). Pas de mine à acheter (le piégeur n'est pas permis). L'équilibre (5 s de
  réapparition, 2 s pour casser un lit, 7 min, prix et revenus des forges) n'a été
  testé que par des robots ; les prix et solidités des blocs aussi.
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
