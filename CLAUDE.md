# Nido — Home Assistant Custom Panel

Dashboard familial pour Home Assistant, distribué comme **Custom Panel** via HACS (custom repository, catégorie Lovelace/Plugin). Bundle JS unique chargé par HA comme tableau de bord (stratégie, HA ≥ 2026.5) ou via `panel_custom`.

Repo public : https://github.com/SomonGitHub/nido

## Stack

- **Preact 10** + hooks (pas React)
- **Vite 6** en library mode → `./nido.js` à la racine du repo (ESM, `inlineDynamicImports`)
- **TypeScript 5.7** (strict)
- **Custom Element** `<nido-panel>` avec **Shadow DOM** (isolation totale du CSS HA)
- Dépendances runtime : `preact` et `hls.js` (live caméra hors Safari)

## Commandes

```bash
npm run dev         # Vite dev server, sert index.html avec mock hass (port 5173+)
npm run typecheck   # tsc --noEmit
npm test            # vitest run : logique pure de src/core (*.test.ts, fuseau Europe/Paris)
npm run build       # bundle prod → ./nido.js (à la racine, pour HACS)
npm run release     # typecheck + tests + build (avant tag/push)
```

## Architecture

```
nido-dashboard/                # = racine du repo HACS
  hacs.json                    # manifeste HACS (filename: nido.js)
  nido.js                      # bundle prod (committed, lu par HACS)
  README.md, info.md, LICENSE  # docs HACS
  .github/workflows/
    validate.yml               # hacs/action + typecheck + build sur push et PR
    release.yml                # sur push de tag v* ou lancement manuel (tag + commit en entrée),
                               #   attache nido.js (+ sourcemap) à la GitHub Release
  index.html                   # dev only, mock hass complet pour tous les domaines
  src/
    nido-panel.ts              # Custom Element <nido-panel>, Shadow DOM, applique theme + render Preact
    nido-dashboard.ts          # installation sans YAML : stratégie `custom:nido` + carte <nido-card> (cf. Déploiement)
    app.tsx                    # racine : fetch registries, gère view (dashboard/room/energy),
                               #   onboarding overlay, état exposed/favorites/excludedUsers
    types.ts                   # HassObject, HassEntity, PanelInfo
    core/
      areas.ts                 # fetchAreas → callWS("config/area_registry/list")
                               #   fetchFloors → "config/floor_registry/list" ([] si HA < 2024.4)
      floor-plan.ts            # groupAreasByFloor, autoLayout, resolveLayout (plan dessiné ou auto),
                               #   géométrie des murs (openingSegment)
      furniture.ts             # meubles du plan : catalogue (taille réelle), place libre, parse défensif
      plan-store.ts            # HousePlan (rects + ouvrants par pièce et étage), parse défensif,
                               #   usePlanSync → topic MQTT retain nido/floorplan/state
      mqtt-sync.ts             # useRetainedSync<T> : état partagé via MQTT retain, le plus
                               #   récent updatedAt gagne, cache localStorage (kids + plan)
      entities.ts              # fetch + resolveEntities + groupByArea
                               #   isEntityActive(e) : "actif" par domaine
                               #   extractRoomStats(es) : temp/humidity/illuminance par pièce
      storage.ts               # localStorage (clés nido.*) : favorites, exposed,
                               #   excludedUsers, roomsOrder, roomEntitiesOrder, theme, mode
      use-room-layout.ts       # hook useRoomLayout() : "phone" | "touch" | "desktop"
                               #   matchMedia, pilote la mise en page des cartes pièce
      drag-reorder.ts          # hook useDragReorder<T> + applyOrder<T>
                               #   pointer events, threshold 6px clic-vs-drag,
                               #   skip drag sur INPUT/BUTTON/role=switch
      kids-points.ts           # points enfants : tâches, médailles, privilèges (fonctions pures)
      kids-sync.ts             # useKidsSync → topic MQTT retain nido/kids/state
      energy-config.ts         # EnergyConfig : compteur électrique détecté ou choisi (cf. Énergie)
      music-assistant.ts       # Music Assistant : lecteurs, lecture des réponses search/get_library/get_queue,
                               #   progression, raccourcis (fonctions pures + appels de service)
      use-music.ts             # hook (dans App) : lecteurs MA exposés, lecteur actif, raccourcis MQTT nido/music/state
      music-context.ts         # MusicContext (fourni par App) : musique lue par le plan, les cartes et la page pièce
      memo.ts                  # memo léger + comparateurs (sameEntity, propsEqual…)
      assist.ts                # client du pipeline Assist (texte / voix), décodage des événements
      mic-recorder.ts          # micro → AudioWorklet → PCM 16 kHz (contexte sécurisé requis)
      speech.ts                # voix de l'appareil : fully.textToSpeech, sinon speechSynthesis
      announce.ts              # quoi annoncer (nouvelles notifications, alertes critiques, heures calmes)
      use-announcements.ts     # hook appelé dans App : lit les annonces si nido.announce est actif
      home-digest.ts           # phrase d'accueil (alertes, arrivées) sous le bonjour
      ai-digest.ts             # résumé IA : état de la maison en texte, appel ai_task.generate_data
      use-ai-digest.ts         # hook (dans App) : régénère toutes les 2 h, partagé via MQTT nido/digest/state
      screensaver.ts           # écran de veille : délai par appareil, alertes, ligne de nuit, décalage anti-marquage
      screensaver-tour.ts      # veille Visite / Cartes / Maison : pièces à visiter, statuts, caméra, bulle
      use-idle.ts              # useIdle(minutes) : inactivité (pointer/clavier/molette sur document)
      camera-live.ts           # liveModes : ordre des modes du live caméra (MJPEG seul si ni HLS ni WebRTC)
      css-compat.ts            # vieilles WebView (Chrome < 111) : color-mix() réécrit en rgba, oklch → rgb
      calendar-events.ts       # CalendarEvent + mise en forme des événements des calendriers HA
      measure-history.ts       # historique 24 h des mesures (recorder/statistics_during_period)
      measure-tint.ts          # couleur des mesures de confort (bandeau des cartes pièce)
      vitals.ts                # grandeur d'appareil (0-1) → variables d'animation
      time-ago.ts              # durées compactes en français
      notification-sound.ts    # son à l'arrivée d'une notification Nido
      use-compact-layout.ts    # détection Echo Show (hauteur ≤ 600 px, largeur ≥ 700 px)
      use-minute-tick.ts, use-midnight-tick.ts, use-overlay.ts, use-state-flash.ts
    views/
      shared.tsx               # pickAreaIcon(name), DOMAIN_LABEL, DOMAIN_ICON, DragItem
      render-widget.tsx        # SUPPORTED_DOMAINS + renderWidget : dispatcher domaine → widget
      dashboard.tsx            # hero + Favoris (widgets) + Pièces (RoomCard grid ou plan)
      room-detail.tsx          # back + hero + stats panel + filters pills + widgets grid
      floor-plan.tsx           # vue plan : étages, calques, zoom/pan, fiche pièce (3 variantes)
      furniture-symbol.tsx     # symboles SVG des meubles, vus de dessus (style plan d'architecte)
      energy.tsx               # page Énergie : jauge Linky, abonnement, 24 h, gros consommateurs
                               #   (entités lues dans EnergyConfig, cf. Énergie)
      compact.tsx              # vue Echo Show : rail Accueil / Contrôles / Plan / Musique / Veille
      compact-music.tsx        # page Musique d'Echo Show (tuiles, enceintes, en cours)
    components/
      onboarding.tsx           # overlay plein écran 5 étapes (Welcome/Connect/Entities/Theme/Family)
      energy-settings.tsx      # réglage du compteur électrique (étape Vos appareils)
      music-panel.tsx          # panneau Musique : Lecture / Ensuite / Parcourir / Enceintes (cf. Musique)
      mini-player.tsx          # barre fine en bas de l'écran quand un lecteur MA a un média
      room-music.tsx           # section Musique d'une pièce (page pièce, fiche du plan)
      screensaver-music.tsx    # écran de veille « Pochette » (pochette en grand, fond flou, heure)
      assist-panel.tsx         # « Demande à Nido » : conversation texte + bouton micro
      weather-panel.tsx        # panneau détail météo (prévisions, Météo France sensors : pluie, alertes, UV)
      notification-panel.tsx   # panneau notifications Nido (sensor.nido_notifications, dismiss via fire_event)
      plan-editor.tsx          # éditeur plein écran du plan (pièces, pièces en L, fenêtres/portes)
      lights-panel.tsx, covers-panel.tsx, openings-panel.tsx
                               # panneaux des pastilles du haut (lumières, volets, ouvrants)
      shopping-panel.tsx       # liste de courses manuscrite, traits partagés via MQTT (shopping/#)
      kids-panel.tsx           # points enfants (tâches, médailles, privilèges)
      calendar-panel.tsx       # agenda des calendriers exposés
      screensaver.tsx          # écran de veille plein écran (jour / nuit / alerte)
      screensaver-tour.tsx     # vues Visite (caméra), Cartes (pièce en grand), Maison (étage + cadre), PlanScene
      camera-panel.tsx         # live caméra : modes selon camera/capabilities (liveModes, core/camera-live.ts) :
                               #   HLS, WebRTC, puis MJPEG, puis images rafraîchies chaque seconde ; une image
                               #   par seconde s'affiche tant que le MJPEG n'a pas donné sa 1re (8 s max, puis abandon :
                               #   un flux muet ne déclenche ni load ni error)
      alarm-code-dialog.tsx, thermostat-popover.tsx, measure-history-chart.tsx
    widgets/                   # 1 fichier par domaine HA (15 fichiers, scene + script partagent)
      light, cover, switch, binary-sensor, climate, lock, vacuum, sensor,
      media-player, alarm, camera, fan, scene-script, weather, calendar
                               # + widgets hors domaine : power-gauge, hourly-24h,
                               #   top-consumers, subscription-guard, kids-card
    icons.tsx                  # SVG inline 24×24, stroke=currentColor (~100 icônes)
    logo.png                   # logo Nido source (non embarqué dans le bundle)
    fonts.ts                   # polices embarquées (woff2 Fontsource en data URL, latin) → @font-face
                               #   injectés dans le document (ignorés dans un shadow root)
    tokens.css                 # 4 thèmes × 2 modes via :host([data-theme][data-mode])
    styles.css                 # index des @import de styles/, dans l'ordre de la cascade
    styles/                    # un fichier par zone : shell, widgets, topbar, calendar, dashboard,
                               #   room-detail, onboarding, panels, energy, kids, compact,
                               #   alarm-dialog, floor-plan, plan-editor, plan-architect, furniture, assist,
                               #   screensaver, music, compat (replis @supports not, toujours en dernier)
```

## Modèle mental utilisateur

L'utilisateur configure Nido via **l'onboarding** (= aussi le panneau Settings, accessible via "Personnaliser") :

1. **Bienvenue** — récap (sur retour) ou présentation des étapes
2. **Connexion** — animation cosmétique, affiche les vraies stats (X pièces · Y entités)
3. **Vos appareils** — choisit quelles entités sont **exposées** (visibles dans Nido) et lesquelles sont **favorites** (étoile). Par défaut **rien n'est exposé**
4. **Ambiance** — thème (4) + mode (clair/sombre), aperçu live mini-dashboard
5. **Famille** — coche/décoche les utilisateurs HA autorisés à voir Nido (`config/auth/list`, fallback sur `hass.user` si non-admin)

**Deux niveaux de filtrage** :
- `exposed` (Set d'entity_id) — détermine ce qui apparaît dans le dashboard
- `favorites` ⊂ `exposed` — sous-ensemble mis en avant en haut

**Ordre persisté** :
- `nido.favorites` — array ordonné (insertion = ordre)
- `nido.roomsOrder` — array d'`area_id` (pièces non-listées appendées en fin via `applyOrder`)
- `nido.roomEntitiesOrder` — `Record<area_id, entity_id[]>` (par pièce)
- `nido.lastNotificationRead` — ISO date, dernière lecture des notifications

Drag-and-drop natif sur les 3 (Pointer Events). Sur `RoomDetail` filtré, le reorder calcule un `newFull` qui préserve la position des items hors filtre.

## Cartes pièce — trois mises en page

`useRoomLayout()` choisit la mise en page, `RoomCard` rend deux arbres JSX et le reste
est piloté par les classes `nido-room-card--{phone,touch,desktop}` / `nido-rooms-grid--*` :

| Layout | Condition | Rendu |
|---|---|---|
| `phone` | `(max-width: 599px)` | ligne de liste 96 px, 1 colonne, mesures + puces sur une rangée |
| `touch` | `(pointer: coarse) and (min-width: 600px)` | carte 210 px+, mesures libellées, actions rapides, cibles 44 px |
| `desktop` | sinon | carte 170 px, mesures avec icônes, pas d'actions |

Le test est le **pointeur**, pas la largeur : une tablette murale en paysage fait 1280 px
et passerait pour un desktop. La vue Echo Show (`useCompactLayout`) est indépendante et
prioritaire — elle remplace tout le dashboard.

Contenu commun : puces d'état (`summarizeRoom` → lumières allumées, volets ouverts, média
en lecture, alertes binary_sensor window/door/moisture/smoke/gas) + bandeau température /
humidité / luminosité (`extractRoomStats`). Les actions rapides appellent `light.turn_on|off`
et `cover.open|close_cover` sur les entités **exposées** de la pièce, avec `stopPropagation`
pour ne pas déclencher l'ouverture de la pièce.

## Vue plan

La section Pièces bascule entre **Cartes** et **Plan** (`nido.roomsView`, par appareil ;
sans choix, la tablette `touch` ouvre sur le plan). La vue compacte Echo Show a une page
**Plan** dans son rail. Un seul composant `FloorPlan`, trois variantes :

| Variante | Où | Rendu |
|---|---|---|
| `wide` | tablette + desktop | plan pleine largeur, fiche pièce flottante repliable, résumé d'étage dans le pied |
| `phone` | `(max-width: 599px)` | plan 300 px, zoom en surimpression, fiche dessous |
| `compact` | Echo Show | rail (étages, calques, pièce choisie + Ouvrir) + plan |

- **Place** : Nido est en pleine page sur tous les écrans (plus de marge ni de coins autour
  de `.nido-dashboard`). La scène `wide` suit la hauteur d'écran mais est plafonnée à la
  forme du plan (`wideStageStyle`) pour ne pas laisser de bande vide dessous. La fiche est
  une carte flottante en haut à droite (`.nido-plan__float`), repliée en languette ;
  toucher une pièce la rouvre.
- **Étages** : registre HA (`floor_id` des pièces). Pièces sans étage → onglet « Autres
  pièces » (ou « Maison » s'il n'y a aucun étage).
- **Placement** : `resolveLayout` prend le plan dessiné s'il existe, sinon `autoLayout`
  (rangées de 18 cases, largeur selon le nombre d'entités exposées). Coordonnées en cases,
  jamais en pixels. Une pièce apparue depuis le dernier dessin est posée sous le plan.
- **Stockage** : `HousePlan` = par étage, `rooms[area_id]: PlanRect[]` (plusieurs = pièce en
  L) et `openings[area_id]: PlanOpening[]` (mur, décalage et largeur en cases, `entity_id`
  du binary_sensor). Partagé via MQTT retain (`nido/floorplan/state`) par `useRetainedSync`,
  commun avec les points enfants. Sans MQTT, le plan reste local et l'éditeur le dit.
- **Éditeur** (`PlanEditor`) : réservé aux admins HA, pas sur téléphone. Un étage jamais
  dessiné part du placement auto. Glisser pour déplacer, 8 poignées, flèches du clavier
  (Maj = taille), refus des chevauchements, pièces « À placer », fenêtre/porte posée sur le
  mur le moins partagé et liée au premier capteur libre de la pièce.
- **Murs** : tracés d'après le contour de chaque pièce (`roomWalls`), pas par une bordure
  de rectangle — une pièce en L n'a pas de trait intérieur. Avec les rectangles des pièces
  voisines, chaque segment est classé façade (épais, `facadeThickness`) ou cloison (3 px) ;
  fenêtres dans l'épaisseur du mur (double trait + vitrage).
- **Ouvrants** : `kind` = window | door | french (porte-fenêtre : vitrage dans le mur + deux
  vantaux). `DoorSwing` dessine dans un repère « mur en haut » puis tourne via une matrice
  SVG selon le mur — une seule géométrie pour les 4 orientations, simple ou double vantail.
- **Style architecte** : sol choisi dans l'éditeur (`surfaces[area_id]`) ou deviné du nom
  (`floorKind` → parquet / carrelage / béton, motif
  CSS sur `data-floor`, taille via `--cell`), noms en petites capitales mono, température
  en pastille, couleurs adoucies, ombre portée (`--plan-house-shadow`) et ombre intérieure.
- **Nuit** (`nido.planTime` : auto / jour / nuit, bouton soleil-lune) : auto = `sun.sun`
  sous l'horizon. `data-night` sur `.nido-plan` : pièces sombres, pièces allumées chaudes
  et halo fort, fenêtres des pièces allumées qui brillent. Seul le plan passe en nuit, la
  fiche pièce garde le thème. Portes : trou dans le mur +
  battant et arc d'ouverture côté pièce (`DoorSwing`, partagé avec l'éditeur).
- **Pièce sur plusieurs étages** (escalier, mezzanine) : `areasOnFloor` = pièces de l'étage
  selon HA + pièces d'autres étages dessinées dans `rooms` de cet étage. Dans l'éditeur,
  carte « Sur plusieurs étages » ; « Retirer du plan » sur une pièce invitée ne la retire
  que de cet étage. Mêmes appareils et capteurs sur chaque étage.
- **« Vous êtes ici »** (`nido.youAreHere`, **par appareil**, pas dans le plan partagé) :
  lien dans la fiche pièce / bouton épingle du rail Echo Show → mode placement, le toucher
  suivant sur une pièce pose la pastille à l'endroit exact (`dx`/`dy` relatifs au 1er
  rectangle, elle suit la pièce). Le plan s'ouvre sur l'étage et la pièce de la pastille.
  Le bandeau de placement est dans le viewport : son `onClickCapture` ignore ses boutons.
- **Appareils posés** (`devices[area_id]: PlanDevice[]`, centre en cases relatif au 1er
  rectangle : l'icône suit la pièce) : `PLACEABLE_DOMAINS` = light, switch, fan, cover,
  media_player — serrures et alarmes exclues exprès. Sur le plan, un toucher bascule
  (`toggle`, `open|close_cover`, `media_play_pause`) avec `stopPropagation` pour ne pas
  sélectionner la pièce ; icônes masquées en vue d'ensemble, cible tactile 44 px via `::before`.
  Dans l'éditeur : liste « Poser un appareil », glisser par pas de 0,5 case, flèches, refus
  hors de la pièce.
- **Meubles** (`furniture[area_id]: PlanFurniture[]`, optionnel dans `StoredFloor`) : dessin seul,
  sans entité. 21 types (`FURNITURE`, groupés par `FURNITURE_GROUPS` : Chambre, Salon, Bureau,
  Cuisine, Salle de bain, Entrée et divers — lits, armoire, canapé, télé, tables, bureau et chaise,
  évier, plaques, frigo, lave-linge, baignoire, douche, lavabo, WC, radiateur en fonte, meuble à
  chaussures, plante), taille réelle en mètres ; la façade d'un meuble est son côté bas. Le plan n'a pas
  d'échelle : on suppose **une case = 50 cm** (`METERS_PER_CELL`), réduit à 70 % de la pièce si
  besoin. `dx`/`dy` = centre relatif au 1er rectangle (comme les appareils), `w`/`h` en cases avant
  rotation, `rot` en quarts de tour (`footprint` échange w/h). Ajout sur la première place libre
  sous la bande du nom (`furnitureSpot`). Éditeur : « Ajouter un meuble », glisser (pas 0,25),
  flèches, R pour tourner, Suppr ; largeur/profondeur par pas de 10 cm. Sur le plan :
  `pointer-events: none` (le toucher va à la pièce), sous les murs, nom et pastilles au-dessus.
- **Calques** (`nido.planLayers`) : Température (remplissage `oklch` piloté par
  `--measure-h/c` + `--plan-fill-l/cf` selon le mode), Lumières (halo + compteur), Ouvrants
  (pastille « Ouverte · 25 min » ; les alertes fumée/eau/gaz s'affichent toujours),
  Musique (ondes violettes autour de l'enceinte MA qui joue, cf. Musique),
  Mouvement (onde accent pulsée au centre de la pièce tant qu'un binary_sensor
  motion/occupancy/presence est actif via `detectOccupancy`, trace fixe et pâle pendant les
  10 min qui suivent ; même langage que la pastille des cartes pièce), Énergie (somme des
  sensors `device_class: power` de la pièce, W ou kW, compteur général (`energy.power`)
  exclu ; fond ambre → orange sur échelle log 10 W – 3 kW via `--energy-t`). Température et
  Énergie sont **exclusifs** : les deux colorent le fond, activer l'un coupe l'autre.
- **Zoom** : pincement, Ctrl/⌘ + molette, double-clic, boutons + / − / Ajuster. Le niveau de
  détail suit la taille d'une case en pixels (`LOD_LABELS` 28, `LOD_DETAIL` 50) ; en vue
  d'ensemble, une pièce assez grande garde son nom.
- Le déplacement ne capture le pointeur qu'au-delà de 6 px : capturer dès le `pointerdown`
  enverrait le `click` au viewport au lieu de la pièce.

## Routing (sans router)

App tient un state `view` :
```ts
{ kind: "dashboard" } | { kind: "room"; areaId: string } | { kind: "energy" }
```
Dashboard → clic card pièce → `setView({ kind: "room", areaId })` → RoomDetail. Bouton retour → `{ kind: "dashboard" }`. La page Énergie s'ouvre depuis la jauge Linky si `energy.power` existe et est exposé. L'onboarding est un overlay en parallèle (z-index 1000).

Si `hass.user.id ∈ excludedUsers`, l'App affiche un écran "Nido n'est pas pour vous" à la place.

## Météo

Le widget `weather` s'affiche comme les autres domaines dans le grid. En plus, un `WeatherPill` compact apparaît en haut du dashboard (température + icône condition). Cliquer ouvre le `WeatherPanel` (overlay) qui affiche :
- Prévisions jour/heure via `weather/get_forecasts` (service HA)
- Capteurs Météo France détectés automatiquement : pluie prochaine (`*_next_rain`), alertes météo (`*_weather_alert`), UV (`*_uv`)
- `describeCondition(state)` exportée depuis `weather.tsx` : mapping condition HA → label FR + icône

## Notifications

Nido lit `sensor.nido_notifications` (attribut `notifications: NidoNotification[]`). Chaque notification a `id`, `title`, `message`, `type` (info/warning/success), `timestamp`. Le dashboard affiche une cloche avec badge si `notifications` contient des entrées plus récentes que `nido.lastNotificationRead`. Le panneau `NotificationPanel` permet de consulter et dismiss (via `fire_event` → `nido_notification_event`).

## Demande à Nido (Assist)

Bouton ✨ de la barre du haut → `AssistPanel`. Nido ne parle **pas** directement à une API d'IA :
il lance `assist_pipeline/run` sur le **pipeline préféré** de HA (agent, STT et TTS choisis dans
Paramètres → Assistants vocaux), via `subscribeMessage`. Aucune clé dans le navigateur, et l'agent
ne pilote que les entités exposées à Assist.

- **Texte** : `start_stage: intent` → `intent-end` (réponse + `conversation_id` gardé pour la suite).
- **Voix** : `start_stage: stt`, `end_stage: tts`. L'audio part en binaire sur la socket : un octet
  `stt_binary_handler_id` (reçu dans `run-start`) puis le PCM 16 bits 16 kHz ; l'octet seul clôt la
  phrase. HA détecte la fin de phrase (`stt-vad-end`), on peut aussi re-toucher le micro. La voix de
  `tts-end` est jouée avec `Audio`.
- `resampleToPcm16` est **autonome** : sa source est recopiée dans l'AudioWorklet (Blob URL), donc
  aucune référence à une variable extérieure. Le micro n'est proposé qu'en contexte sécurisé
  (HTTPS / localhost).
- Le mock (`index.html`) simule le pipeline : réponses selon des mots-clés, VAD au bout de 1,5 s.

## Annonces vocales

`nido.announce` (**par appareil**, désactivé par défaut) — réglage dans l'onboarding, étape
Ambiance, avec un bouton « Tester ». `useAnnouncements` (appelé dans `App`, avant les retours
anticipés) lit :
- les **nouvelles** entrées de `sensor.nido_notifications` (`titre. message`), sauf de 22 h à 7 h ;
- les **alertes critiques** qui passent à `on` sur les binary_sensor exposés (smoke, gas,
  carbon_monoxide, moisture), à toute heure, avec la pièce.

Rien n'est lu au chargement : seul ce qui change pendant que Nido est ouvert. Voix, dans l'ordre :
Fully Kiosk (`window.fully.textToSpeech`, interface JavaScript à activer, licence Plus), puis la voix
du pipeline Assist préféré (`assist_pipeline/pipeline/get` → `callApi("POST", "tts_get_url")`, on joue
le `path` et pas l'`url` interne de HA), puis la synthèse du navigateur — absente ou muette dans la
WebView Android de Fully. Le bouton « Tester » est toujours affiché (cible 44 px) et dit ce qui a marché. « Demande à Nido » s'en sert aussi quand la voix de HA ne peut pas être jouée.

## Résumé IA

`nido.aiDigest` (**par appareil**, désactivé par défaut, étape Ambiance ; grisé sans entité `ai_task`)
remplace la phrase d'accueil sous le bonjour par un bilan rédigé par l'IA de HA.

- **Appel** : `call_service` `ai_task.generate_data` avec `return_response`, réponse dans
  `response.data`. Sans `entity_id` d'abord (IA par défaut de HA), puis la première entité `ai_task`.
- **Contexte** (`describeHouse`) : uniquement les entités **exposées** dans Nido (mesures,
  ouvrants, lumières, chauffage, gros consommateurs, agenda), plus météo et `person.*`.
- **Rythme** : un résumé a 2 h de vie (`AI_DIGEST_TTL_MS`). Il est partagé via MQTT retain
  (`nido/digest/state`) : une seule tablette le régénère, après un délai aléatoire de 4 à 20 s
  qui laisse arriver le message retenu. Un échec réessaie au bout de 15 min. Pas d'appel
  automatique de 22 h à 7 h (`shouldRegenerate`, mêmes heures calmes que les annonces). Boutons
  « Écouter » (voix de l'appareil, cf. Annonces vocales) et « Actualiser ».
- Les alertes critiques (fumée, eau, gaz) restent affichées **en direct** au-dessus du texte,
  qui peut dater de 2 h.

## Musique (Music Assistant)

Tout passe par les services HA `music_assistant.*` (pas de connexion au serveur MA, pas de jeton) :
`search`, `get_library`, `get_queue` en `call_service` WebSocket avec `return_response` (réponse
dans `response`), `play_media` (`enqueue` play / next / add, `radio_mode`) et `transfer_queue`.
Les options de `search`/`get_library` (`limit`, `order_by`) sont **à plat** dans `service_data` :
les « sections » du services.yaml ne sont qu'un regroupement d'interface (imbriquées → 400).

- **Lecteurs** : entités du registre `platform: "music_assistant"`, domaine media_player, **exposées**
  dans Nido. `config_entry_id` (registre) est l'instance MA à passer à search / get_library.
- **Lecteur actif** (`pickActivePlayer`) : celui qui joue (dernier lancé), sinon `nido.musicPlayer`
  (**par appareil**), sinon un lecteur en pause, sinon le premier. Un choix dans le panneau l'emporte
  tant que Nido reste ouvert.
- **Mini-lecteur** (`MiniPlayer`, dans `App`, rendu **avant** la vue : `.nido-miniplayer ~ .nido-shell`
  ajoute la marge du bas) : seulement si un lecteur a un média (`hasMedia`), pas sur Echo Show, ni
  pendant l'onboarding, la veille ou le panneau ouvert. `z-index: 800`.
- **Panneau** (`MusicPanel`, bouton ♪ de la barre du haut s'il y a un lecteur) : deux colonnes
  (en cours à gauche, onglets Ensuite / Parcourir / Enceintes à droite) ; sur téléphone, un onglet
  Lecture en plus. Parcourir : recherche (2 caractères, 350 ms), sinon bibliothèque par type ; un
  toucher lit, « ⋯ » propose ensuite / à la fin / radio similaire / épingler. Enceintes : volume,
  « Écouter ici » (`transfer_queue` depuis celle qui joue), « Jouer avec » (`media_player.join`,
  si `supported_features` a GROUPING).
- **File** : HA ne donne que le titre en cours, le suivant et le nombre de titres, pas la liste.
- **Changer d'enceinte** (`moveMusic`, utilisé par le plan, `RoomMusic` et l'onglet Enceintes) :
  `transfer_queue` si c'est la file de MA qui joue. Si la musique vient d'ailleurs (`externalSource` :
  `media_content_id` en `spotify_connect://`, ou `source` ≠ « Music Assistant Queue » avec
  `active_queue` nul), transférer jouerait la vieille file de MA (« la musique change ») : on cherche le
  même titre (`maSearchTrack`, **titre dans `name` et 1er artiste dans `artist`** — ensemble dans
  `name`, MA ne trouve rien), `findSameTrack` exige titre identique et artiste présent, sinon rien
  n'est joué et `moveFailureText` renvoie vers l'app. Sinon : `media_pause` de la source d'abord (un
  compte Spotify = un flux, MA attendrait 15 s puis refuserait), `play_media` `replace` + `radio_mode`
  (la file de l'app ne suit pas), puis `media_seek` à la même position 2,5 s plus tard.
- **Raccourcis** : épinglés depuis Parcourir, 12 max, partagés via MQTT retain (`nido/music/state`).
- **Images** : l'imageproxy de MA (`http://<ip>:8095/…?size=0`) est ramené à `size=256`. Sur une
  page HTTPS il est bloqué (contenu mixte) : `Artwork` affiche alors l'icône du type. La pochette du
  lecteur en cours (`entity_picture`) passe par le proxy de HA et s'affiche toujours.
- **Par pièce** (`musicByRoom` : enceinte qui joue en tête, `area_id` du registre) via `MusicContext`
  (fourni par `App`, `null` sans enceinte MA) — pas de props à travers Dashboard / Compact / RoomDetail.
  - `RoomMusic` (page pièce, fiche du plan en `compact`) : en cours, volume, « Faire venir la musique »
    (`transfer_queue` depuis `playingSource`), « Jouer aussi ici » (`join`), « Quitter le groupe »
    (`groupLeaderOf`), raccourcis joués sur l'enceinte de la pièce, « Tout parcourir ».
  - Carte pièce `touch` : bouton lecture/pause si l'enceinte de la pièce a un média.
  - Plan, calque **Musique** (`layers.music`, affiché seulement s'il y a une enceinte MA) : ondes au point
    `musicEmitter` (enceinte posée, sinon centre du plus grand rectangle), note violette par-dessus
    (elle remplace l'icône de l'enceinte posée). Toucher = lecture/pause ; glisser la note sur une autre
    pièce qui a une enceinte (contour pointillé, plein au survol, `roomAtPoint`) = `transfer_queue`.
    La note capture le pointeur et arrête la propagation : le viewport ne déplace pas le plan.
    Une pièce ne reçoit que si son enceinte MA n'est pas `unavailable` (`canReceive`). Pendant le glisser,
    un bandeau (`.nido-plan__music-hint`) dit où déposer, ou qu'aucune autre pièce de l'étage n'a
    d'enceinte disponible ; lâcher sur une pièce sans enceinte le redit 3,5 s.
    En bas du plan, un bandeau d'enceintes (`.nido-plan__music-tray`, `transferTargets` : toutes les
    autres enceintes MA joignables, **même pièce comprise**) sert aussi de cible : c'est la seule façon
    d'atteindre une autre enceinte de la pièce qui joue. Détection par rectangles (`speakerAt`), le
    pointeur restant capturé par la note.
- **Écran de veille « Pochette »** (`nido.screensaverMusic`, **par appareil**, actif par défaut, réglage
  dans Ambiance sous les styles, visible seulement s'il y a une enceinte MA) : de jour, quand une enceinte
  **joue** (pas en pause), remplace le style choisi. `coverPlayer` : l'enceinte de la pièce
  « Vous êtes ici », sinon la dernière lancée. Couleurs fixes sombres, fond = pochette floutée, décalage
  anti-marquage appliqué. La nuit et les alertes gardent leur écran.
- **Echo Show** : page Musique dans le rail (si enceinte MA) : en cours + volume, enceintes en pastilles,
  8 grosses tuiles = raccourcis, sinon les playlists de la bibliothèque. Pas de recherche.
- Le mock (`index.html`) a deux lecteurs MA (salon qui joue, cuisine), un petit catalogue et les services.

## Écran de veille

`nido.screensaver` (**par appareil**) : 0 (jamais), 2, 5 ou 10 min sans toucher l'écran. Clé absente
= 5 min sur la mise en page `touch` (tablette murale), jamais ailleurs. Réglage dans l'onboarding,
étape Ambiance. `useIdle` est appelé dans `App` ; pas de veille sur Echo Show (page Veille à lui)
ni pendant l'onboarding. Overlay `z-index: 900`.

- **Jour** : `nido.screensaverStyle` (**par appareil**, Ambiance) — `tour` (« Visite », défaut),
  `cards` (« Cartes ») ou `live` (« Maison » : l'étage entier sous une bande heure + `houseSummary`,
  un cadre glisse de pièce en pièce et assombrit le reste du plan, bulle d'état placée par
  `bubbleFor` ; en bas de l'écran sous 600 px). Les pièces du plan qui ont un appareil exposé (`tourStops`, étage par étage)
  défilent toutes les 5 s (`TOUR_STEP_MS`) avec leurs statuts (`roomStatus` : alertes, puis allumé /
  ouvert, puis le reste, 6 lignes max). Visite : le plan de l'étage en plein écran, caméra en
  `transform` (`cameraFor`, 1,8 s de mouvement), autres pièces estompées, horloge en haut à gauche,
  carte d'état en bas à droite (en portrait : pièce en haut, carte en bas). Cartes : colonne fixe
  (heure, météo, présences, statuts, prochain événement) et la pièce seule en grand, qui glisse.
  `PlanScene` reprend les classes du plan (`.nido-plan__room`, murs, `PlanOpeningMark`, meubles) dans
  un conteneur `.nido-plan`, en lecture seule. Sans pièce à visiter : l'ancien écran (horloge, météo,
  présences, résumé IA, prochain événement, puces de `buildDigest`).
- **Nuit** (22 h – 7 h, `isQuietHour`) : fond quasi noir à couleurs fixes, horloge fine, une ligne
  (`nightLine` : dehors, ouvertures, alarme). Avec Fully Plus, `setScreenBrightness(6)` puis
  restauration de la valeur d'avant au réveil ou sur alerte.
- **Alerte** critique active (fumée, eau, gaz, CO) : bandeau rouge devant la veille, « Voir la pièce »
  ou « J'ai compris » (acquittée jusqu'à ce que le capteur repasse à off).
- Le toucher qui réveille est absorbé par l'overlay : il ne déclenche pas le bouton dessous.
  Le contenu se décale de ±6 px chaque minute (`burnInOffset`).

## Énergie

Les entités du compteur ne sont plus codées en dur : `EnergyConfig` (`core/energy-config.ts`)
porte `power`, `dailyKwh`, `dailyCost`, `price` et `subscribedKva`, résolue dans `app.tsx` et
passée à `Dashboard`, `EnergyPage`, `CompactDashboard` et `FloorPlan` (`mainPowerEntityId`).

- **Choix** : `nido.energy` (par appareil). Clé absente = détection auto, `null` = « Aucun »,
  chaîne = entité forcée. Réglage dans l'onboarding, étape Vos appareils → Compteur électrique
  (`components/energy-settings.tsx`) ; choisir la puissance ou la conso du jour les expose.
- **Détection** (`detectEnergy`) : les anciennes entités en dur d'abord (l'installation d'origine
  ne change pas), sinon seulement sur un indice clair — nom de compteur (`linky`, `papp`,
  `compteur`, `maison`…) pour la puissance, `meter_period: daily` ou « jour/daily » pour la conso
  et le coût, unité `€/kWh` pour le prix. Une prise connectée prise pour le compteur afficherait
  une jauge fausse : mieux vaut aucune jauge.
- La jauge de l'accueil et la page Énergie n'apparaissent que si `energy.power` est **exposé**.

## Pièges connus

- **Pas de `setAttribute` dans le constructor** d'un Custom Element : `NotSupportedError`. Toujours dans `connectedCallback`.
- **`useEffect([hass])` = fuite** : HA pousse un nouvel objet `hass` à chaque state change → refetch des 3 registries en boucle. Utiliser `[hass != null]` (mount-once) + `subscribeEvents` aux events `*_registry_updated` pour rafraîchir.
- **`resolveEntities` dans `useMemo`** avec deps `[hass?.states, registry, devices]` — sinon recréé à chaque render.
- **`memo` (`core/memo.ts`)** : widgets de `renderWidget`, `RoomCard`, jauge Linky et tuiles Echo Show
  ne se redessinent que si leur entité change (`entity.state` comparé par identité, `hass` ignoré).
  Un composant qui lit `hass.states[autre entité]` ne doit **pas** être mémoïsé avec `sameEntity`
  (vacuum, camera, calendar restent hors liste). Pas de `preact/compat` : il réécrit les props globalement.
- **Registres** : les événements `*_registry_updated` sont regroupés (500 ms) et seul le registre
  concerné est rechargé ; un échec de rechargement garde les données déjà chargées.
- **Minification** : en lib ES, Vite garde espaces et commentaires. Le plugin `nido-minify-lib`
  (`vite.config.ts`) repasse esbuild au `generateBundle` en chaînant la sourcemap.
- **Polices** : embarquées dans le bundle (`src/fonts.ts`, paquets `@fontsource*` en devDependencies,
  sous-ensemble latin qui couvre é, ç, œ), plus de Google Fonts. HACS ne télécharge que `nido.js` :
  des fichiers de police à côté ne seraient pas installés. DM Sans garde l'axe `opsz` (titres serrés).
- **Styles** : `styles.css` n'est qu'une liste d'`@import` (Vite les inline dans `?inline`). Un
  nouveau style va dans le fichier de sa zone ; une règle qui doit en écraser une autre doit venir
  après elle dans l'ordre des imports.
- **Vieilles WebView** (Fully sur une tablette ancienne, Chrome < 111) : `color-mix()` et `oklch()`
  y sont inconnus. Rien ne change sur un navigateur récent :
  - `color-mix()` : `NidoPanel._applyCompat` réécrit la feuille en `rgba()` avec les couleurs du
    thème affiché (`rewriteColorMix`), seulement si `CSS.supports` dit non, à chaque changement de thème.
  - `oklch()` avec `var()` : une ligne de repli placée avant **ne marche pas** (une valeur avec
    `var()` est acceptée à la lecture puis devient invalide au calcul, sans retomber sur la ligne
    d'avant). Les replis vont dans `styles/compat.css`, sous `@supports not (color: oklch(0 0 0))`,
    importé en dernier ; `tintStyle` y ajoute les couleurs précalculées `--mfb-*` dans ce seul cas.
  - Nouvelle couleur en `oklch()` ou `color-mix()` avec `var()` : ajouter son repli dans compat.css.
  - Vérifier en renommant `color-mix`/`oklch` dans une copie du bundle (le navigateur les ignore).
- **hls.js** : importé via `hls.js/light` (types dans `src/hls-light.d.ts`). Le build complet
  ajoute ~200 Ko pour sous-titres/DRM/pistes audio, inutiles pour les flux caméra HA.
- **Cache HACS** : HACS sert `nido.js` depuis `/hacsfiles/nido/`. À chaque release, HACS télécharge la dernière. Pas de `?v=N` à gérer côté utilisateur.
- **`box-sizing` sur cards** : `.n-card` est `content-box` par défaut → si on met `width: 100%` + padding, ça déborde et mange le grid `gap`. Soit pas de `width: 100%`, soit `box-sizing: border-box` explicite. Cf. fix room-card et drag-item.
- **`flex: 1` hérité** : `.n-pill-btn` a `flex: 1` (utile dans les actions de vacuum). Dans une barre de filtres `flex-wrap: nowrap`, override avec `flex: 0 0 auto; white-space: nowrap`.
- **HACS scope `workflow`** : un PAT classique sans scope `workflow` ne peut pas pousser des fichiers `.github/workflows/*`. Le scope est nécessaire au premier push de la CI.
- **Re-author le commit initial** : `git update-ref -d HEAD` puis `git commit` (pas `git reset --soft HEAD~1`, qui échoue sur le premier commit).

## Pattern widget

Tout widget reçoit :
```ts
interface WidgetProps {
  hass: HassObject;
  entity: ResolvedEntity;       // entity_id, domain, area_id, friendly_name, state
  roomLabel?: string;            // nom de la pièce
  breatheVariant?: 1|2|3|4;     // désync animation breathe
  hero?: boolean;                // light uniquement, format XL
}
```

Convention CSS :
- `data-on="true"` quand actif → halo + accent
- `data-alert="true"` pour situations critiques (fumée, eau, alarme déclenchée)
- `data-status` pour binary_sensor (on/off/indisponible)
- Classe `breathe-{1..4}` pour animation pulsée désynchronisée
- Eviter `width: 100%` sur la card racine, ou ajouter `box-sizing: border-box`

## Ajouter un domaine

1. Créer `src/widgets/<domain>.tsx` (suivre `light.tsx` pour interactif, `binary-sensor.tsx` pour read-only)
2. Ajouter au dispatcher `renderWidget` dans `src/views/render-widget.tsx` (partagé par dashboard et room-detail)
3. Ajouter au `SUPPORTED_DOMAINS` Set dans `render-widget.tsx`
4. Ajouter au `PICKABLE_DOMAINS` + `DOMAIN_META` dans `src/components/onboarding.tsx` (étape 2 sélection entités)
5. Ajouter au `DOMAIN_LABEL` + `DOMAIN_ICON` dans `src/views/shared.tsx` (filtres pièce)
6. Étendre le mock dans `index.html` (states + entityRegistry + handlers `callService`)
7. Ajouter icônes dans `src/icons.tsx` si besoin
8. Ajouter CSS spécifique dans `src/styles.css`

## Domaines supportés (16)

`light` · `switch` · `cover` · `binary_sensor` · `climate` · `lock` · `vacuum` · `sensor` · `media_player` · `alarm_control_panel` · `camera` · `fan` · `scene` · `script` · `weather` · `calendar`

## Drag & drop

`useDragReorder<T>(items, getId, onReorder)` retourne `{ containerRef, itemPropsFor, isDragging }`.

- Spread `itemPropsFor(id)` sur chaque card draggable (data attributes + onPointerDown)
- Attache `containerRef` au grid parent
- Threshold **6 px** : clic en dessous, drag au-delà
- Skip drag si target est `INPUT/BUTTON/SELECT/TEXTAREA/A` ou `role=switch/button/slider` ou ancêtre `[data-no-drag]`
- Suppress click suivant un drag (évite navigation accidentelle)
- Pointer events bubblent à travers Shadow DOM (`composed: true`), donc listeners sur `document` OK

Dans `RoomDetail`, on passe la liste **filtrée** au hook ; sur reorder, on reconstruit la liste full préservant les positions hors filtre.

## Déploiement

**Version chargée** : toucher le logo « nido » (accueil) ou le logo du rail (Echo Show) affiche
`vX.Y.Z` 4 s (`useVersionPeek`, `NIDO_VERSION` dans `views/shared.tsx`) ; elle est aussi dans la
console au chargement et en info-bulle du logo.

**Via HACS (custom repository)** :
- HACS → ⋮ → Dépôts personnalisés → `https://github.com/SomonGitHub/nido` type Lovelace → installer
- Recharger la page, puis Paramètres → Tableaux de bord → Ajouter → Nido (HA ≥ 2026.5)
- Sinon `panel_custom` dans `configuration.yaml` (cf. README.md), `module_url: /hacsfiles/nido/nido.js`, puis restart HA

**Tableau de bord** (`nido-dashboard.ts`) : `window.customStrategies` propose Nido dans la fenêtre d'ajout ;
la stratégie rend une vue `panel` avec la seule carte `nido-card`, qui contient `<nido-panel>`.
- La barre du haut de HA (`hui-root .header`) est **masquée** tant que la carte est affichée, puis rendue.
  Ne pas la recouvrir avec un `z-index` sur la carte : la veille et les panneaux resteraient sous la
  barre latérale. En mode édition (`preview`), ou si la barre est introuvable, la carte reste dessous.
- `nido.js` peut être chargé deux fois (ressource HACS + `panel_custom`) : tout enregistrement est gardé.
- HA impose un interligne de 1,6 dans ses tableaux de bord : la carte le remet à `normal`.
- Aucun parent n'a de hauteur fixe : une vue plein écran se cale sur `100vh`, pas `100%`.

**Sortir une nouvelle release** :
```bash
npm version patch          # bump version
npm run release            # typecheck + tests + build → ./nido.js
git add nido.js package.json package-lock.json
git commit -m "release: v$(node -p \"require('./package.json').version\")"
git push
git push --tags            # release.yml crée la GitHub Release et attache nido.js
```

Sans push de tag possible (session cloud : le proxy git refuse les tags), lancer `release.yml`
à la main — onglet Actions → Release → Run workflow, ou API `workflow_dispatch` — avec
`tag: vX.Y.Z` et `ref` = le commit « release: » ; l'action crée le tag et la release.

## Style et ton du code

- Pas de commentaires dans le code sauf si le **pourquoi** est non-évident.
- Pas de docstrings multi-lignes.
- Préférer `class` (pas `className`) — c'est Preact.
- Icônes : SVG inline 24×24, `stroke="currentColor"`, jamais d'images binaires.
- Animations respectent `prefers-reduced-motion`.
- localStorage : préfixe `nido.*` toujours, parsing safe (try/catch JSON), fallback `[]`/`{}`.
