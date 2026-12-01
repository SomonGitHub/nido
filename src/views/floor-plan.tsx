import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Fragment, type JSX } from "preact";
import type { HassObject } from "../types";
import type { Area, Floor } from "../core/areas";
import {
  detectOccupancy,
  extractRoomStats,
  summarizeRoom,
  type RoomOccupancy,
  type ResolvedEntity,
  type RoomAlert,
  type RoomStats,
  type RoomSummary,
} from "../core/entities";
import {
  areasOnFloor,
  clampToRoom,
  groupAreasByFloor,
  NO_FLOOR,
  openingSegment,
  floorKind,
  musicEmitter,
  resolveLayout,
  roomAtPoint,
  roomWalls,
  wallStyle,
  type FloorKind,
  type PlacedDevice,
  type PlacedOpening,
  type PlanRect,
} from "../core/floor-plan";
import { isEntityActive, isRadiatorOpen } from "../core/entities";
import { DOMAIN_ICON } from "./shared";
import type { HousePlan, WallSide } from "../core/plan-store";
import { temperatureTint, tintStyle, type MeasureTint } from "../core/measure-tint";
import { footprint } from "../core/furniture";
import { FurnitureSymbol } from "./furniture-symbol";
import { oklchCss, supportsOklch } from "../core/css-compat";
import {
  loadPlanLayers,
  loadPlanTime,
  loadYouAreHere,
  savePlanLayers,
  savePlanTime,
  saveYouAreHere,
  type PlanLayers,
  type PlanTime,
  type YouAreHere,
} from "../core/storage";
import { durationLabel } from "../core/time-ago";
import { useMinuteTick } from "../core/use-minute-tick";
import { CameraPanel } from "../components/camera-panel";
import { MeasureHistoryChart } from "../components/measure-history-chart";
import { ThermostatPopover } from "../components/thermostat-popover";
import { RoomMusic } from "../components/room-music";
import { useMusicContext } from "../core/music-context";
import {
  hasMedia,
  moveFailureText,
  moveMusic,
  musicByRoom,
  transferTargets,
  type RoomMusic as RoomMusicInfo,
} from "../core/music-assistant";
import {
  IconActivity,
  IconArrowRight,
  IconBlind,
  IconChevronLeft,
  IconChevronRight,
  IconBolt,
  IconEdit,
  IconFit,
  IconLightOn,
  IconMinus,
  IconMusic,
  IconSpeaker,
  IconMoon,
  IconPin,
  IconPlus,
  IconSun,
  IconThermostat,
  IconWindow,
} from "../icons";

export type FloorPlanVariant = "wide" | "phone" | "compact";

interface FloorPlanProps {
  hass: HassObject;
  /** Pièces peuplées, déjà dans l'ordre choisi par l'utilisateur. */
  areas: Area[];
  floors: Floor[];
  /** Entités exposées, groupées par pièce. */
  byArea: Map<string | null, ResolvedEntity[]>;
  variant: FloorPlanVariant;
  plan: HousePlan;
  /** Compteur général : exclu du calque Énergie, il mesure toute la maison. */
  mainPowerEntityId?: string | null;
  onOpenRoom: (areaId: string) => void;
  /** Absent : pas de bouton « Modifier le plan » (téléphone, Echo Show, non-admin). */
  onEdit?: (floorKey: string) => void;
}

interface RoomInfo {
  area: Area;
  summary: RoomSummary;
  stats: RoomStats;
  tempTint: MeasureTint | null;
  opening: RoomAlert | null;
  openingSince: number | null;
  critical: RoomAlert | null;
  occupancy: RoomOccupancy | null;
  /** Minutes depuis que le dernier détecteur est retombé, s'il y a peu. */
  motionAgo: number | null;
  power: RoomPower | null;
  music: RoomMusicInfo | null;
}

interface RoomPower {
  watts: number;
  top: { name: string; watts: number };
}

const PAD = 10;
const MAX_ZOOM = 4;
const ZOOM_STEP = 1.6;
const DRAG_THRESHOLD = 6;
/* En dessous, un nom ne tient plus dans la pièce : on ne garde que la couleur
   et les pastilles. Seuils en pixels par case de grille, donc indépendants de
   l'écran : c'est le zoom qui fait apparaître le détail. */
const LOD_LABELS = 28;
const LOD_DETAIL = 50;

const OPENING_KINDS = new Set(["window", "door"]);
const MOTION_CLASSES = new Set(["motion", "occupancy", "presence"]);
/* Au-delà, la trace s'efface : « mouvement il y a 40 min » ne dit plus
   qu'une pièce est habitée. */
const MOTION_RECENT_MIN = 10;
/* Échelle logarithmique : un frigo (150 W) doit déjà se voir, un four (3 kW)
   sature. En linéaire, tout ce qui n'est pas un gros appareil resterait blanc. */
const ENERGY_FLOOR_W = 10;
const ENERGY_MAX_W = 3000;

/* Somme des capteurs de puissance de la pièce, compteur général exclu (il
   mesure toute la maison, pas la pièce où il est rangé). */
function roomPower(entities: ResolvedEntity[], mainPowerEntityId: string | null): RoomPower | null {
  let watts = 0;
  let top: RoomPower["top"] | null = null;
  for (const e of entities) {
    if (e.domain !== "sensor" || e.entity_id === mainPowerEntityId) continue;
    if (e.state.attributes.device_class !== "power") continue;
    const raw = parseFloat(e.state.state);
    if (!Number.isFinite(raw)) continue;
    const unit = String(e.state.attributes.unit_of_measurement ?? "W");
    const w = Math.max(0, /^kw$/i.test(unit) ? raw * 1000 : raw);
    watts += w;
    if (!top || w > top.watts) top = { name: e.friendly_name, watts: w };
  }
  return top ? { watts, top } : null;
}

function energyLevel(watts: number): number {
  const t = Math.log10(1 + watts / ENERGY_FLOOR_W) / Math.log10(1 + ENERGY_MAX_W / ENERGY_FLOOR_W);
  return Math.max(0, Math.min(1, t));
}

function formatWatts(watts: number): string {
  if (watts >= 1000) return `${(Math.round(watts / 100) / 10).toLocaleString("fr-FR")} kW`;
  return `${Math.round(watts).toLocaleString("fr-FR")} W`;
}

function motionAgo(entities: ResolvedEntity[], now: Date): number | null {
  let ago: number | null = null;
  for (const e of entities) {
    if (e.domain !== "binary_sensor" || e.state.state !== "off") continue;
    const dc = e.state.attributes.device_class as string | undefined;
    if (!dc || !MOTION_CLASSES.has(dc)) continue;
    const t = new Date(e.state.last_changed).getTime();
    if (Number.isNaN(t)) continue;
    const minutes = Math.max(0, Math.floor((now.getTime() - t) / 60_000));
    if (minutes <= MOTION_RECENT_MIN && (ago === null || minutes < ago)) ago = minutes;
  }
  return ago;
}
const OPENING_CLASSES = new Set(["window", "door", "garage_door"]);

function openingSince(entities: ResolvedEntity[], now: Date): number | null {
  let since: number | null = null;
  for (const e of entities) {
    if (e.domain !== "binary_sensor" || e.state.state !== "on") continue;
    const dc = e.state.attributes.device_class as string | undefined;
    if (!dc || !OPENING_CLASSES.has(dc)) continue;
    const t = new Date(e.state.last_changed).getTime();
    if (Number.isNaN(t)) continue;
    const minutes = Math.max(0, Math.floor((now.getTime() - t) / 60_000));
    if (since === null || minutes > since) since = minutes;
  }
  return since;
}

function formatValue(raw: string): string {
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return raw;
  return (Math.round(n * 10) / 10).toLocaleString("fr-FR");
}

function statusLine(s: RoomSummary): string {
  const parts: string[] = [];
  if (s.lightsOn > 0) parts.push(`${s.lightsOn} lumière${s.lightsOn > 1 ? "s" : ""} allumée${s.lightsOn > 1 ? "s" : ""}`);
  if (s.coversOpen > 0) parts.push(`${s.coversOpen} volet${s.coversOpen > 1 ? "s" : ""} ouvert${s.coversOpen > 1 ? "s" : ""}`);
  if (s.mediaPlaying) parts.push("musique en cours");
  if (parts.length === 0) return "Tout est éteint";
  const text = parts.join(" · ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function clampAxis(pos: number, plan: number, viewport: number): number {
  if (plan + PAD * 2 <= viewport) return (viewport - plan) / 2;
  return Math.min(PAD, Math.max(viewport - plan - PAD, pos));
}

function legendGradient(): string {
  const stops: string[] = [];
  for (let v = 14; v <= 30; v += 2) {
    const t = temperatureTint(String(v), "°C");
    if (!t) continue;
    stops.push(
      `oklch(var(--plan-fill-l) calc(${t.chroma.toFixed(3)} * var(--plan-fill-cf)) ${t.hue.toFixed(1)}) ${Math.round(((v - 14) / 16) * 100)}%`,
    );
  }
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

/* Vieille WebView sans oklch() : la légende en rgb, en clair et en sombre ; le
   choix se fait dans styles/compat.css selon le mode. */
function legendStyle(): Record<string, string> {
  if (supportsOklch()) return { background: legendGradient() };
  const ramp = (l: number, cf: number) => {
    const stops: string[] = [];
    for (let v = 14; v <= 30; v += 2) {
      const t = temperatureTint(String(v), "°C");
      if (t) stops.push(`${oklchCss(l, t.chroma * cf, t.hue)} ${Math.round(((v - 14) / 16) * 100)}%`);
    }
    return `linear-gradient(90deg, ${stops.join(", ")})`;
  };
  return { "--legend-light": ramp(0.955, 0.32), "--legend-dark": ramp(0.33, 0.45) };
}

export function FloorPlan({ hass, areas, floors, byArea, variant, plan, mainPowerEntityId = null, onOpenRoom, onEdit }: FloorPlanProps) {
  const now = useMinuteTick();
  const planFloors = useMemo(() => {
    const grouped = groupAreasByFloor(areas, floors);
    /* Le bac « Autres pièces » reste géré côté éditeur (assigner un étage aux
       pièces sans floor_id), mais ne s'affiche pas comme onglet ici — sauf
       s'il n'y a aucun étage HA du tout (c'est alors l'unique onglet « Maison »). */
    return grouped.length > 1 ? grouped.filter((f) => f.key !== NO_FLOOR) : grouped;
  }, [areas, floors]);
  const [here, setHere] = useState<YouAreHere | null>(() => loadYouAreHere());
  const [placing, setPlacing] = useState(false);
  /* Fiche flottante (tablette, PC) : repliable pour voir tout le plan,
     rouverte dès qu'on touche une pièce. */
  const [panelOpen, setPanelOpen] = useState(true);
  /* On ouvre sur l'étage et la pièce où se trouve cet écran. */
  const [floorKey, setFloorKey] = useState<string | null>(() => here?.floor ?? null);
  const floor = planFloors.find((f) => f.key === floorKey) ?? planFloors[0];
  const [selected, setSelected] = useState<string | null>(() => here?.area ?? null);
  const [layers, setLayers] = useState<PlanLayers>(() => loadPlanLayers());
  const [planTime, setPlanTime] = useState<PlanTime>(() => loadPlanTime());
  const [liveCamera, setLiveCamera] = useState<ResolvedEntity | null>(null);
  const [thermostatId, setThermostatId] = useState<string | null>(null);
  /* La nuit suit le soleil de HA ; sans l'intégration Soleil, on reste en jour. */
  const sunDown = hass.states["sun.sun"]?.state === "below_horizon";
  const night = planTime === "night" || (planTime === "auto" && sunDown);
  const cyclePlanTime = () => {
    const next: PlanTime = planTime === "auto" ? (night ? "day" : "night") : planTime === "day" ? "night" : "auto";
    setPlanTime(next);
    savePlanTime(next);
  };

  const layout = useMemo(
    () =>
      resolveLayout(
        floor ? areasOnFloor(floor, areas, plan.floors[floor.key]) : [],
        floor ? plan.floors[floor.key] : undefined,
        (a) => byArea.get(a.area_id)?.length ?? 1,
      ),
    [floor, areas, plan, byArea],
  );

  const musicCtx = useMusicContext();
  const roomMusic = useMemo(
    () => (musicCtx ? musicByRoom(musicCtx.players, hass.states) : new Map<string, RoomMusicInfo>()),
    [musicCtx, hass.states],
  );

  const rooms = useMemo(() => {
    const map = new Map<string, RoomInfo>();
    for (const r of layout.rooms) {
      const list = byArea.get(r.area.area_id) ?? [];
      const summary = summarizeRoom(list);
      const stats = extractRoomStats(list);
      map.set(r.area.area_id, {
        area: r.area,
        summary,
        stats,
        tempTint: stats.temperature ? temperatureTint(stats.temperature.value, stats.temperature.unit) : null,
        opening: summary.alerts.find((a) => OPENING_KINDS.has(a.kind)) ?? null,
        openingSince: openingSince(list, now),
        critical: summary.alerts.find((a) => !OPENING_KINDS.has(a.kind)) ?? null,
        occupancy: detectOccupancy(list),
        motionAgo: motionAgo(list, now),
        power: roomPower(list, mainPowerEntityId),
        music: roomMusic.get(r.area.area_id) ?? null,
      });
    }
    return map;
  }, [layout, byArea, now, roomMusic]);

  const selectedId =
    selected && rooms.has(selected) ? selected : (layout.rooms[0]?.area.area_id ?? null);
  const selectedRoom = selectedId ? rooms.get(selectedId) ?? null : null;

  const toggleLayer = (key: keyof PlanLayers) => {
    const next = { ...layers, [key]: !layers[key] };
    if (key === "temperature" && next.temperature) next.energy = false;
    if (key === "energy" && next.energy) next.temperature = false;
    setLayers(next);
    savePlanLayers(next);
  };

  /* ─── Zoom et déplacement ─── */
  const viewportRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<{ z: number; x: number; y: number } | null>(null);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    /* Mesure immédiate : un onglet en arrière-plan ne rend aucune image, et
       ResizeObserver n'y rappelle qu'au premier rendu visible. */
    setSize({ w: el.clientWidth, h: el.clientHeight });
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => {
      setSize({ w: entry.contentRect.width, h: entry.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => setView(null), [floor?.key]);
  useEffect(() => {
    if (!placing) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPlacing(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [placing]);

  const fit =
    size.w > 0 && size.h > 0
      ? Math.max(4, Math.min((size.w - PAD * 2) / layout.cols, (size.h - PAD * 2) / layout.rows))
      : 0;
  const zoom = view?.z ?? 1;
  const cell = fit * zoom;
  const planW = layout.cols * cell;
  const planH = layout.rows * cell;
  const originX = view ? clampAxis(view.x, planW, size.w) : (size.w - planW) / 2;
  const originY = view ? clampAxis(view.y, planH, size.h) : (size.h - planH) / 2;
  const lod: "overview" | "labels" | "detail" =
    cell >= LOD_DETAIL ? "detail" : cell >= LOD_LABELS ? "labels" : "overview";

  const zoomAt = (factor: number, px: number, py: number) => {
    const z2 = Math.min(MAX_ZOOM, Math.max(1, zoom * factor));
    if (z2 <= 1.001) {
      setView(null);
      return;
    }
    const k = z2 / zoom;
    setView({ z: z2, x: px - (px - originX) * k, y: py - (py - originY) * k });
  };

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    kind: "pan" | "pinch";
    moved: boolean;
    sx: number;
    sy: number;
    ox: number;
    oy: number;
    z: number;
    dist: number;
  } | null>(null);
  const suppressClick = useRef(false);

  const local = (x: number, y: number) => {
    const r = viewportRef.current!.getBoundingClientRect();
    return { x: x - r.left, y: y - r.top };
  };

  const startGesture = () => {
    const pts = [...pointers.current.values()];
    if (pts.length === 1) {
      gesture.current = { kind: "pan", moved: false, sx: pts[0].x, sy: pts[0].y, ox: originX, oy: originY, z: zoom, dist: 0 };
    } else if (pts.length === 2) {
      const mid = local((pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2);
      gesture.current = {
        kind: "pinch",
        moved: true,
        sx: mid.x,
        sy: mid.y,
        ox: originX,
        oy: originY,
        z: zoom,
        dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
      };
    }
  };

  const onPointerDown = (e: JSX.TargetedPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    startGesture();
  };

  const onPointerMove = (e: JSX.TargetedPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    const pts = [...pointers.current.values()];
    if (g.kind === "pinch" && pts.length >= 2) {
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const mid = local((pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2);
      const z2 = Math.min(MAX_ZOOM, Math.max(1, (g.z * dist) / Math.max(1, g.dist)));
      const k = z2 / g.z;
      setView(z2 <= 1.001 ? null : { z: z2, x: mid.x - (g.sx - g.ox) * k, y: mid.y - (g.sy - g.oy) * k });
      return;
    }
    if (g.kind !== "pan") return;
    const dx = e.clientX - g.sx;
    const dy = e.clientY - g.sy;
    if (!g.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD) {
      g.moved = true;
      try {
        viewportRef.current?.setPointerCapture(e.pointerId);
      } catch {
        /* pointeur déjà relâché */
      }
    }
    if (g.moved && g.z > 1) setView({ z: g.z, x: g.ox + dx, y: g.oy + dy });
  };

  const onPointerEnd = (e: JSX.TargetedPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.delete(e.pointerId);
    if (gesture.current?.moved) suppressClick.current = true;
    if (pointers.current.size > 0) startGesture();
    else gesture.current = null;
  };

  const onClickCapture = (e: JSX.TargetedMouseEvent<HTMLDivElement>) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    /* Les boutons du bandeau (Retirer, Annuler) sont dans le viewport : leur
       clic ne doit pas être pris pour un placement. */
    if (!placing || (e.target as Element).closest?.(".nido-plan__placing")) return;
    e.stopPropagation();
    e.preventDefault();
    const p = local(e.clientX, e.clientY);
    const u = (p.x - originX) / cell;
    const v = (p.y - originY) / cell;
    const room = layout.rooms.find((r) => r.rects.some((q) => u >= q.x && u <= q.x + q.w && v >= q.y && v <= q.y + q.h));
    if (!room) return;
    const next = { floor: floor!.key, area: room.area.area_id, dx: u - room.rects[0].x, dy: v - room.rects[0].y };
    setHere(next);
    saveYouAreHere(next);
    setPlacing(false);
    setSelected(room.area.area_id);
  };

  const removeHere = () => {
    setHere(null);
    saveYouAreHere(null);
    setPlacing(false);
  };

  const onWheel = (e: JSX.TargetedWheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const p = local(e.clientX, e.clientY);
    zoomAt(Math.exp(-e.deltaY * 0.01), p.x, p.y);
  };

  const onDblClick = (e: JSX.TargetedMouseEvent<HTMLDivElement>) => {
    const p = local(e.clientX, e.clientY);
    zoomAt(ZOOM_STEP, p.x, p.y);
  };

  const zoomIn = () => zoomAt(ZOOM_STEP, size.w / 2, size.h / 2);
  const zoomOut = () => zoomAt(1 / ZOOM_STEP, size.w / 2, size.h / 2);

  /* ─── Musique : toucher la note = lecture/pause, la glisser sur une autre
     pièce = y transférer la file (transfer_queue). ─── */
  const houseRef = useRef<HTMLDivElement>(null);
  const [musicDrag, setMusicDrag] = useState<{
    from: string;
    source: string;
    x: number;
    y: number;
    over: string | null;
    overSpeaker: string | null;
  } | null>(null);
  /* Bandeau d'enceintes pendant le glisser : la seule façon d'atteindre une
     autre enceinte de la même pièce (ou sans pièce sur le plan). */
  const trayRef = useRef<HTMLDivElement>(null);
  const speakerAt = (clientX: number, clientY: number): string | null => {
    for (const el of Array.from(trayRef.current?.querySelectorAll<HTMLElement>("[data-music-drop]") ?? [])) {
      const b = el.getBoundingClientRect();
      if (clientX >= b.left && clientX <= b.right && clientY >= b.top && clientY <= b.bottom) return el.dataset.musicDrop ?? null;
    }
    return null;
  };
  const musicPress = useRef<{ id: number; sx: number; sy: number; from: string; source: string; active: boolean } | null>(null);

  const [musicHint, setMusicHint] = useState<string | null>(null);
  const hintTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(hintTimer.current), []);
  const flashMusicHint = (text: string) => {
    setMusicHint(text);
    window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setMusicHint(null), 3500);
  };

  /* Une pièce reçoit la musique si elle a une enceinte MA joignable : une
     enceinte indisponible ferait échouer le transfert sans rien dire. */
  const canReceive = (id: string, from: string) => {
    const m = id !== from ? roomMusic.get(id) : undefined;
    return !!m && hass.states[m.entityId]?.state !== "unavailable";
  };

  const musicTarget = (clientX: number, clientY: number, from: string) => {
    const r = houseRef.current!.getBoundingClientRect();
    const x = clientX - r.left;
    const y = clientY - r.top;
    const room = roomAtPoint(layout.rooms, x / cell, y / cell);
    const id = room?.area.area_id ?? null;
    return { x, y, room: id, over: id && canReceive(id, from) ? id : null };
  };

  const dropHint = (from: string, room: string | null, source: string): string | null => {
    const speakers = musicCtx ? transferTargets(musicCtx.players, hass.states, source).length : 0;
    const anyRoom = layout.rooms.some((r) => canReceive(r.area.area_id, from));
    if (!anyRoom && speakers === 0) return "Aucune autre enceinte Music Assistant disponible";
    if (!anyRoom) return "Déposez la musique sur une enceinte, en bas du plan";
    if (room && room !== from && !canReceive(room, from)) {
      return `Pas d'enceinte Music Assistant disponible dans ${rooms.get(room)?.area.name ?? "cette pièce"}`;
    }
    return null;
  };

  const runMove = (from: string, to: string) => {
    moveMusic(hass, musicCtx?.players ?? [], from, to)
      .then((result) => {
        const text = moveFailureText(result);
        if (text) flashMusicHint(text);
      })
      .catch((err) => {
        console.warn("Nido: moving music failed", err);
        flashMusicHint("La musique n'a pas pu changer d'enceinte");
      });
  };

  const onNoteDown = (e: JSX.TargetedPointerEvent<HTMLButtonElement>, from: string, source: string) => {
    e.stopPropagation();
    if (e.pointerType === "mouse" && e.button !== 0) return;
    musicPress.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, from, source, active: false };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* pointeur déjà relâché */
    }
  };
  const onNoteMove = (e: JSX.TargetedPointerEvent<HTMLButtonElement>) => {
    const p = musicPress.current;
    if (!p || p.id !== e.pointerId) return;
    e.stopPropagation();
    if (!p.active && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) <= DRAG_THRESHOLD) return;
    p.active = true;
    const t = musicTarget(e.clientX, e.clientY, p.from);
    const overSpeaker = speakerAt(e.clientX, e.clientY);
    setMusicDrag({ from: p.from, source: p.source, x: t.x, y: t.y, over: overSpeaker ? null : t.over, overSpeaker });
    setMusicHint(
      overSpeaker
        ? null
        : dropHint(p.from, t.room, p.source) ?? "Déposez la musique sur une pièce en violet ou sur une enceinte",
    );
    window.clearTimeout(hintTimer.current);
  };
  const onNoteUp = (e: JSX.TargetedPointerEvent<HTMLButtonElement>) => {
    const p = musicPress.current;
    if (!p || p.id !== e.pointerId) return;
    e.stopPropagation();
    musicPress.current = null;
    setMusicDrag(null);
    if (!p.active) {
      hass.callService("media_player", "media_play_pause", { entity_id: p.source });
      return;
    }
    const speaker = speakerAt(e.clientX, e.clientY);
    if (speaker) {
      setMusicHint(null);
      runMove(p.source, speaker);
      const area = musicCtx?.players.find((x) => x.entity_id === speaker)?.area_id;
      if (area && rooms.has(area)) {
        setSelected(area);
        setPanelOpen(true);
      }
      return;
    }
    const { over, room } = musicTarget(e.clientX, e.clientY, p.from);
    const target = over ? roomMusic.get(over)?.entityId : null;
    if (!over || !target || target === p.source) {
      const hint = dropHint(p.from, room, p.source);
      if (hint) flashMusicHint(hint);
      else setMusicHint(null);
      return;
    }
    setMusicHint(null);
    runMove(p.source, target);
    setSelected(over);
    setPanelOpen(true);
  };
  const onNoteCancel = () => {
    musicPress.current = null;
    setMusicDrag(null);
    setMusicHint(null);
  };

  /* ─── Actions ─── */
  const toggleLights = (info: RoomInfo) => {
    const ids = info.summary.lightIds;
    if (ids.length === 0) return;
    hass.callService("light", info.summary.lightsOn > 0 ? "turn_off" : "turn_on", { entity_id: ids });
  };
  const toggleDevice = (e: ResolvedEntity) => {
    if (e.domain === "camera") {
      setLiveCamera(e);
      return;
    }
    if (e.domain === "climate") {
      setThermostatId((id) => (id === e.entity_id ? null : e.entity_id));
      return;
    }
    const on = isEntityActive(e);
    if (e.domain === "cover") hass.callService("cover", on ? "close_cover" : "open_cover", { entity_id: e.entity_id });
    else if (e.domain === "media_player") hass.callService("media_player", "media_play_pause", { entity_id: e.entity_id });
    else hass.callService(e.domain, "toggle", { entity_id: e.entity_id });
  };
  const toggleCovers = (info: RoomInfo) => {
    const ids = info.summary.coverIds;
    if (ids.length === 0) return;
    hass.callService("cover", info.summary.coversOpen > 0 ? "close_cover" : "open_cover", { entity_id: ids });
  };

  if (!floor) return null;

  const floorTabs = planFloors.length > 1 && (
    <div class="nido-plan__floors" role="group" aria-label="Étage">
      {planFloors.map((f) => (
        <button
          key={f.key}
          type="button"
          class={`nido-plan__floor ${f.key === floor.key ? "is-active" : ""}`}
          aria-pressed={f.key === floor.key}
          onClick={() => {
            setFloorKey(f.key);
            setSelected(null);
          }}
        >
          {f.label}
        </button>
      ))}
    </div>
  );

  const timeLabel =
    planTime === "auto" ? `Auto · ${night ? "nuit" : "jour"}` : planTime === "night" ? "Nuit" : "Jour";
  const timeButton = (
    <button
      type="button"
      class={`nido-plan__time ${planTime === "auto" ? "" : "is-forced"}`}
      aria-label={`Ambiance du plan : ${timeLabel}. Toucher pour changer`}
      title={`Ambiance : ${timeLabel}`}
      onClick={cyclePlanTime}
    >
      {night ? <IconMoon size={variant === "compact" ? 20 : 16} /> : <IconSun size={variant === "compact" ? 20 : 16} />}
      {variant !== "phone" && <span>{timeLabel}</span>}
    </button>
  );

  const layerButtons = (
    <div class="nido-plan__layers" role="group" aria-label="Calques">
      {(
        [
          ["temperature", "Température", IconThermostat],
          ["lights", "Lumières", IconLightOn],
          ["openings", "Ouvrants", IconWindow],
          ["motion", "Mouvement", IconActivity],
          ["energy", "Énergie", IconBolt],
          ...(roomMusic.size > 0 ? ([["music", "Musique", IconMusic]] as const) : []),
        ] as const
      ).map(([key, label, Ico]) => (
        <button
          key={key}
          type="button"
          class={`nido-plan__layer ${layers[key] ? "is-on" : ""}`}
          aria-pressed={layers[key]}
          aria-label={variant === "wide" ? undefined : `Calque ${label.toLowerCase()}`}
          title={label}
          onClick={() => toggleLayer(key)}
        >
          <Ico size={variant === "compact" ? 22 : 16} />
          {variant === "wide" && <span>{label}</span>}
        </button>
      ))}
    </div>
  );

  const zoomButtons = (
    <div class="nido-plan__zoom">
      <button type="button" class="nido-plan__zoom-btn" aria-label="Zoomer" onClick={zoomIn} disabled={zoom >= MAX_ZOOM}>
        <IconPlus size={18} />
      </button>
      <button type="button" class="nido-plan__zoom-btn" aria-label="Dézoomer" onClick={zoomOut} disabled={!view}>
        <IconMinus size={18} />
      </button>
      <button type="button" class="nido-plan__zoom-btn" aria-label="Ajuster à l'écran" onClick={() => setView(null)} disabled={!view}>
        <IconFit size={18} />
      </button>
    </div>
  );

  const hereRoom = here && here.floor === floor?.key ? layout.rooms.find((r) => r.area.area_id === here.area) : undefined;
  const herePos = hereRoom && here ? clampToRoom(hereRoom.rects, hereRoom.rects[0].x + here.dx, hereRoom.rects[0].y + here.dy) : null;

  const planView = (
    <div
      class={`nido-plan__viewport ${view ? "is-zoomed" : ""} ${placing ? "is-placing" : ""}`}
      ref={viewportRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onClickCapture={onClickCapture}
      onWheel={onWheel}
      onDblClick={onDblClick}
    >
      {fit > 0 && (
        <div
          class="nido-plan__house"
          ref={houseRef}
          data-lod={lod}
          data-custom={layout.custom ? "true" : "false"}
          style={{
            left: `${originX}px`,
            top: `${originY}px`,
            width: `${planW}px`,
            height: `${planH}px`,
            "--cell": `${cell}px`,
          }}
        >
          {layout.rooms.map((r) => {
            const info = rooms.get(r.area.area_id)!;
            return r.rects.map((rect, i) => (
              <PlanRoom
                key={`${r.area.area_id}-${i}`}
                info={info}
                rect={rect}
                cell={cell}
                surface={r.surface ?? floorKind(r.area.name)}
                labelled={i === 0}
                lod={lod}
                layers={layers}
                drop={
                  !musicDrag
                    ? null
                    : musicDrag.over === r.area.area_id
                      ? "over"
                      : canReceive(r.area.area_id, musicDrag.from)
                        ? "target"
                        : null
                }
                selected={r.area.area_id === selectedId}
                onSelect={() => {
                  setSelected(r.area.area_id);
                  setPanelOpen(true);
                }}
              />
            ));
          })}
          {layout.furniture.map((f) => {
            const fp = footprint(f);
            return (
              <span
                key={f.id}
                class="nido-plan__furniture"
                style={{
                  left: `${(f.x - fp.w / 2) * cell}px`,
                  top: `${(f.y - fp.h / 2) * cell}px`,
                  width: `${fp.w * cell}px`,
                  height: `${fp.h * cell}px`,
                }}
              >
                <FurnitureSymbol kind={f.kind} w={f.w} h={f.h} rot={f.rot} />
              </span>
            );
          })}
          {layout.rooms.map((r) => {
            const neighbours = layout.rooms.filter((o) => o !== r).flatMap((o) => o.rects);
            return roomWalls(r.rects, neighbours).map((w, i) => (
              <span
                key={`${r.area.area_id}-w${i}`}
                class="nido-plan__wall"
                data-exterior={w.exterior ? "true" : "false"}
                style={wallStyle(w, cell, w.exterior ? facadeThickness(cell) : 3)}
                aria-hidden="true"
              />
            ));
          })}
          {layout.rooms
            .filter((r) => r.area.area_id === selectedId)
            .flatMap((r) =>
              roomWalls(r.rects).map((w, i) => (
                <span
                  key={`${r.area.area_id}-sel${i}`}
                  class="nido-plan__wall"
                  data-selected="true"
                  style={wallStyle(w, cell, 3)}
                  aria-hidden="true"
                />
              )),
            )}
          {lod !== "overview" &&
            layout.devices.map((d) => {
              if (layers.music && roomMusic.get(d.area_id)?.entityId === d.entity_id && hasMedia(hass.states[d.entity_id])) {
                return null;
              }
              const entity = (byArea.get(d.area_id) ?? []).find((e) => e.entity_id === d.entity_id);
              return entity ? (
                <PlanDeviceButton key={d.id} device={d} entity={entity} cell={cell} onToggle={() => toggleDevice(entity)} />
              ) : null;
            })}
          {layers.music &&
            layout.rooms.map((r) => {
              const m = roomMusic.get(r.area.area_id);
              if (!m || !hasMedia(hass.states[m.entityId])) return null;
              const pos = musicEmitter(r, layout.devices, m.entityId);
              const rect = r.rects[0];
              const waves = Math.max(48, Math.min(280, Math.min(rect.w, rect.h) * cell * 0.95));
              const dragging = musicDrag?.from === r.area.area_id;
              return (
                <Fragment key={`music-${r.area.area_id}`}>
                  {m.playing && (
                    <span
                      class="nido-plan__music"
                      aria-hidden="true"
                      style={{ left: `${pos.x * cell}px`, top: `${pos.y * cell}px`, "--music-size": `${waves}px` }}
                    >
                      <i />
                      <i />
                      <i />
                    </span>
                  )}
                  <button
                    type="button"
                    class="nido-plan__music-note"
                    data-playing={m.playing ? "true" : "false"}
                    data-dragging={dragging ? "true" : "false"}
                    style={{ left: `${pos.x * cell}px`, top: `${pos.y * cell}px` }}
                    aria-label={`${m.title ?? "Musique"}, ${r.area.name}. Toucher pour ${m.playing ? "mettre en pause" : "reprendre"}, glisser vers une autre pièce pour y faire passer la musique`}
                    title={m.title ?? undefined}
                    onPointerDown={(e) => onNoteDown(e, r.area.area_id, m.entityId)}
                    onPointerMove={onNoteMove}
                    onPointerUp={onNoteUp}
                    onPointerCancel={onNoteCancel}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (e.detail === 0) hass.callService("media_player", "media_play_pause", { entity_id: m.entityId });
                    }}
                  >
                    <IconMusic size={16} />
                    {lod === "detail" && m.title && <span class="nido-plan__music-label">{m.title}</span>}
                  </button>
                </Fragment>
              );
            })}
          {musicDrag && (
            <span class="nido-plan__music-ghost" aria-hidden="true" style={{ left: `${musicDrag.x}px`, top: `${musicDrag.y}px` }}>
              <IconMusic size={18} />
            </span>
          )}
          {herePos && (
            <span
              class="nido-plan__here"
              data-lod={lod}
              role="img"
              aria-label="Vous êtes ici"
              style={{ left: `${herePos.x * cell}px`, top: `${herePos.y * cell}px` }}
            >
              {lod !== "overview" && <span class="nido-plan__here-label">Vous êtes ici</span>}
              <span class="nido-plan__here-pin" />
            </span>
          )}
          {layout.openings.map((o) => {
            const room = layout.rooms.find((r) => r.area.area_id === o.area_id);
            const rect = room?.rects[o.rect] ?? room?.rects[0];
            if (!room || !rect) return null;
            const neighbours = layout.rooms.filter((x) => x !== room).flatMap((x) => x.rects);
            const exterior = roomWalls([rect], neighbours).some(
              (w) => w.exterior && onSide(w, rect, o.side),
            );
            return (
              <PlanOpeningMark
                key={o.id}
                opening={o}
                rect={rect}
                cell={cell}
                wall={exterior ? facadeThickness(cell) : 3}
                lit={layers.lights && (rooms.get(o.area_id)?.summary.lightsOn ?? 0) > 0}
                open={layers.openings && !!o.entity_id && hass.states[o.entity_id]?.state === "on"}
              />
            );
          })}
        </div>
      )}
      {musicDrag && musicCtx && (() => {
        const targets = transferTargets(musicCtx.players, hass.states, musicDrag.source);
        return targets.length > 0 ? (
          <div class="nido-plan__music-tray" ref={trayRef} aria-hidden="true">
            {targets.map((t) => (
              <span
                key={t.entity_id}
                class="nido-plan__music-drop"
                data-music-drop={t.entity_id}
                data-over={musicDrag.overSpeaker === t.entity_id ? "true" : "false"}
              >
                <IconSpeaker size={16} />
                <span>
                  <b>{(hass.states[t.entity_id]?.attributes.friendly_name as string | undefined) ?? t.entity_id}</b>
                  {t.area_id && musicCtx.areaNameById.get(t.area_id) && <small>{musicCtx.areaNameById.get(t.area_id)}</small>}
                </span>
              </span>
            ))}
          </div>
        ) : null;
      })()}
      {musicHint && !placing && (
        <div class="nido-plan__placing nido-plan__music-hint" role="status">
          <IconMusic size={16} />
          <span>{musicHint}</span>
        </div>
      )}
      {placing && (
        <div class="nido-plan__placing" role="status">
          <IconPin size={16} />
          <span>Touchez l'endroit où se trouve cet écran</span>
          {here && (
            <button type="button" onClick={removeHere}>
              Retirer
            </button>
          )}
          <button type="button" onClick={() => setPlacing(false)}>
            Annuler
          </button>
        </div>
      )}
      {view && !placing && <span class="nido-plan__zoom-label">Zoom × {zoom.toFixed(1).replace(".", ",")}</span>}
    </div>
  );

  const thermostat = thermostatId ? hass.states[thermostatId] : undefined;
  const thermostatEntity = thermostatId
    ? [...byArea.values()].flat().find((e) => e.entity_id === thermostatId)
    : undefined;
  const thermostatPanel = thermostatEntity && thermostat && (
    <ThermostatPopover
      hass={hass}
      entityId={thermostatEntity.entity_id}
      title={thermostatEntity.friendly_name}
      open={isRadiatorOpen({ ...thermostatEntity, state: thermostat })}
      onClose={() => setThermostatId(null)}
    />
  );

  const liveCameraPanel = liveCamera && (
    <CameraPanel
      hass={hass}
      entityId={liveCamera.entity_id}
      title={liveCamera.friendly_name}
      onClose={() => setLiveCamera(null)}
    />
  );

  if (variant === "compact") {
    return (
      <div class="nido-plan nido-plan--compact" data-night={night ? "true" : "false"}>
        <div class="nido-plan__rail">
          {floorTabs}
          {layerButtons}
          {timeButton}
          {selectedRoom && (
            <div class="nido-plan__mini">
              <div class="nido-plan__mini-name">{selectedRoom.area.name}</div>
              {selectedRoom.stats.temperature && (
                <div class="nido-plan__mini-temp">
                  {formatValue(selectedRoom.stats.temperature.value)}°
                  {selectedRoom.stats.humidity && (
                    <span>{formatValue(selectedRoom.stats.humidity.value)} %</span>
                  )}
                </div>
              )}
              <div class="nido-plan__mini-actions">
                <button type="button" class="nido-plan__open" onClick={() => onOpenRoom(selectedRoom.area.area_id)}>
                  Ouvrir <IconArrowRight size={16} />
                </button>
                <button
                  type="button"
                  class={`nido-plan__here-btn ${placing ? "is-active" : ""}`}
                  aria-label="Placer la pastille « Vous êtes ici »"
                  aria-pressed={placing}
                  title="Vous êtes ici"
                  onClick={() => setPlacing(!placing)}
                >
                  <IconPin size={18} />
                </button>
              </div>
            </div>
          )}
        </div>
        <div class="nido-plan__stage">
          {planView}
          {zoomButtons}
        </div>
        {thermostatPanel}
        {liveCameraPanel}
      </div>
    );
  }

  const panel = selectedRoom && (
    <RoomPanel
      hass={hass}
      info={selectedRoom}
      floorLabel={floor.label}
      compact={variant === "phone"}
      onToggleLights={() => toggleLights(selectedRoom)}
      onToggleCovers={() => toggleCovers(selectedRoom)}
      onOpen={() => onOpenRoom(selectedRoom.area.area_id)}
      placing={placing}
      hasHere={!!here}
      onPlaceHere={() => setPlacing(!placing)}
      onCollapse={variant === "wide" ? () => setPanelOpen(false) : undefined}
    />
  );

  if (variant === "phone") {
    return (
      <div class="nido-plan nido-plan--phone" data-night={night ? "true" : "false"}>
        <div class="nido-plan__bar">
          {floorTabs}
          <div class="nido-plan__bar-end">
            {layerButtons}
            {timeButton}
          </div>
        </div>
        <div class="nido-plan__stage">
          {planView}
          {zoomButtons}
        </div>
        {panel}
        {thermostatPanel}
        {liveCameraPanel}
      </div>
    );
  }

  const floorSummary = summarizeFloor([...rooms.values()]);
  /* Le plan est souvent plus large que haut : sans ce plafond, la scène
     garderait sa hauteur « écran » et laisserait une bande vide sous le plan. */
  const wideStageStyle =
    size.w > 0
      ? { height: `min(clamp(360px, calc(100vh - 240px), 960px), ${Math.ceil((size.w - PAD * 2) * (layout.rows / layout.cols) + PAD * 2)}px)` }
      : undefined;
  return (
    <div class="nido-plan nido-plan--wide" data-night={night ? "true" : "false"}>
      <div class="nido-plan__bar">
        {layerButtons}
        <div class="nido-plan__bar-end">
          {timeButton}
          {onEdit && (
            <button type="button" class="nido-plan__edit" onClick={() => onEdit(floor.key)}>
              <IconEdit size={16} />
              Modifier le plan
            </button>
          )}
          {floorTabs}
        </div>
      </div>
      <div class="nido-plan__body">
        <div class="nido-plan__card">
          <div class="nido-plan__stage" style={wideStageStyle}>
            {planView}
          </div>
          <div class="nido-plan__footer">
            {layers.temperature ? (
              <div class="nido-plan__legend">
                <span>16°</span>
                <span class="nido-plan__legend-bar" style={legendStyle()} aria-hidden="true" />
                <span>28°</span>
              </div>
            ) : layers.energy ? (
              <div class="nido-plan__legend">
                <span>0 W</span>
                <span class="nido-plan__legend-bar nido-plan__legend-bar--energy" aria-hidden="true" />
                <span>3 kW et +</span>
              </div>
            ) : (
              <span class="nido-plan__legend">Aucun calque de couleur</span>
            )}
            <span class="nido-plan__footer-summary">
              <strong>{floor.label}</strong>
              {` · ${floorSummary.lights} ${floorSummary.lights > 1 ? "lumières allumées" : "lumière allumée"}`}
              {floorSummary.openings > 0
                ? ` · ${floorSummary.openings} ouvrant${floorSummary.openings > 1 ? "s" : ""} ouvert${floorSummary.openings > 1 ? "s" : ""}`
                : " · tout est fermé"}
              {layers.energy && floorSummary.watts !== null && ` · ${formatWatts(floorSummary.watts)} consommés`}
              {floorSummary.occupied > 0 &&
                ` · ${floorSummary.occupied} pièce${floorSummary.occupied > 1 ? "s" : ""} occupée${floorSummary.occupied > 1 ? "s" : ""}`}
              {floorSummary.avgTemp !== null && ` · moyenne ${floorSummary.avgTemp.toLocaleString("fr-FR")} °C`}
            </span>
            {zoomButtons}
          </div>
          {selectedRoom &&
            (panelOpen ? (
              <div class="nido-plan__float">{panel}</div>
            ) : (
              <button type="button" class="nido-plan__float-tab" onClick={() => setPanelOpen(true)}>
                <IconChevronLeft size={16} />
                {selectedRoom.area.name}
              </button>
            ))}
        </div>
      </div>
      {thermostatPanel}
        {liveCameraPanel}
    </div>
  );
}

function deviceStateLabel(e: ResolvedEntity): string {
  const on = e.domain === "climate" ? isRadiatorOpen(e) : isEntityActive(e);
  switch (e.domain) {
    case "climate":
      return on ? "ouverte" : "fermée";
    case "cover":
      return on ? "ouvert" : "fermé";
    case "media_player":
      return on ? "en lecture" : "en pause";
    case "camera":
      return on ? "en direct" : "au repos";
    default:
      return on ? "allumé" : "éteint";
  }
}

function PlanDeviceButton({
  device,
  entity,
  cell,
  onToggle,
}: {
  device: PlacedDevice;
  entity: ResolvedEntity;
  cell: number;
  onToggle: () => void;
}) {
  const size = Math.round(Math.max(28, Math.min(40, cell * 0.75)));
  const Ico = DOMAIN_ICON[entity.domain];
  const isClimate = entity.domain === "climate";
  const on = isClimate ? isRadiatorOpen(entity) : isEntityActive(entity);
  const target = entity.state.attributes.temperature as number | undefined;
  return (
    <button
      type="button"
      class="nido-plan__device"
      data-on={on ? "true" : "false"}
      data-domain={entity.domain}
      aria-label={
        entity.domain === "camera"
          ? `${entity.friendly_name}, ${deviceStateLabel(entity)}. Toucher pour voir le live`
          : isClimate
            ? `${entity.friendly_name}, ${deviceStateLabel(entity)}. Toucher pour régler la température`
            : `${entity.friendly_name}, ${deviceStateLabel(entity)}. Toucher pour basculer`
      }
      aria-pressed={on}
      title={entity.friendly_name}
      style={{
        left: `${device.x * cell - size / 2}px`,
        top: `${device.y * cell - size / 2}px`,
        width: `${size}px`,
        height: `${size}px`,
      }}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      {Ico && <Ico size={Math.round(size * 0.5)} />}
      {isClimate && typeof target === "number" && (
        <span class="nido-plan__device-temp">{(Math.round(target * 10) / 10).toLocaleString("fr-FR")}°</span>
      )}
    </button>
  );
}

/* Symbole d'architecte : le battant part de la charnière vers l'intérieur de
   la pièce, l'arc montre le débattement. Dessiné une fois dans un repère
   « mur en haut » (u le long du mur, v vers la pièce), puis tourné selon le
   mur par une matrice : les quatre orientations restent cohérentes. */
const SIDE_MATRIX: Record<WallSide, (depth: number) => string> = {
  top: () => "matrix(1 0 0 1 0 0)",
  bottom: (d) => `matrix(1 0 0 -1 0 ${d})`,
  left: () => "matrix(0 1 1 0 0 0)",
  right: (d) => `matrix(0 1 -1 0 ${d} 0)`,
};

/** Battant(s) et arc(s) d'une porte, à poser contre le trou dans le mur.
 *  `double` : porte-fenêtre à deux vantaux, qui se rejoignent au milieu. */
export function DoorSwing({
  side,
  x,
  y,
  size,
  double,
  open,
  className,
}: {
  side: WallSide;
  /** Début du segment de porte, en pixels (coin haut-gauche du trou). */
  x: number;
  y: number;
  /** Largeur du passage, en pixels. */
  size: number;
  double?: boolean;
  open?: boolean;
  className: string;
}) {
  const L = size;
  const d = double ? L / 2 : L;
  const horizontal = side === "top" || side === "bottom";
  const width = horizontal ? L : d;
  const height = horizontal ? d : L;
  const left = side === "right" ? x - d : x;
  const top = side === "bottom" ? y - d : y;
  const leaves = double ? `M0 0 V${d} M${L} 0 V${d}` : `M0 0 V${L}`;
  const arcs = double
    ? `M0 ${d} A${d} ${d} 0 0 0 ${d} 0 M${L} ${d} A${d} ${d} 0 0 1 ${d} 0`
    : `M0 ${L} A${L} ${L} 0 0 0 ${L} 0`;
  return (
    <svg
      class={className}
      data-open={open ? "true" : "false"}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={{ left: `${left}px`, top: `${top}px` }}
      aria-hidden="true"
    >
      <g transform={SIDE_MATRIX[side](d)}>
        <path class="door-arc" d={arcs} />
        <path class="door-leaf" d={leaves} />
      </g>
    </svg>
  );
}

/* Épaisseur des murs de façade : trois fois une cloison, bornée pour rester
   lisible en vue d'ensemble comme au zoom maximal. */
export function facadeThickness(cell: number): number {
  return Math.round(Math.max(5, Math.min(10, cell * 0.22)));
}

export function onSide(w: { x: number; y: number; horizontal: boolean }, rect: PlanRect, side: WallSide): boolean {
  switch (side) {
    case "top":
      return w.horizontal && w.y === rect.y;
    case "bottom":
      return w.horizontal && w.y === rect.y + rect.h;
    case "left":
      return !w.horizontal && w.x === rect.x;
    default:
      return !w.horizontal && w.x === rect.x + rect.w;
  }
}

export function PlanOpeningMark({
  opening,
  rect,
  cell,
  wall,
  lit,
  open,
}: {
  opening: PlacedOpening;
  rect: PlanRect;
  cell: number;
  /** Épaisseur du mur porteur : l'ouvrant la reprend, le trou d'une porte la dépasse. */
  wall: number;
  lit: boolean;
  open: boolean;
}) {
  const seg = openingSegment(rect, opening);
  const thick = opening.kind === "door" ? wall + 2 : Math.max(6, wall);
  const style = seg.horizontal
    ? { left: `${seg.x * cell}px`, top: `${seg.y * cell - thick / 2}px`, width: `${seg.length * cell}px`, height: `${thick}px` }
    : { left: `${seg.x * cell - thick / 2}px`, top: `${seg.y * cell}px`, width: `${thick}px`, height: `${seg.length * cell}px` };
  const mark = (
    <span
      class="nido-plan__opening"
      data-kind={opening.kind}
      data-open={open ? "true" : "false"}
      data-lit={lit ? "true" : "false"}
      data-horizontal={seg.horizontal ? "true" : "false"}
      style={style}
      aria-hidden="true"
    />
  );
  if (opening.kind === "window") return mark;
  return (
    <>
      {mark}
      <DoorSwing
        side={opening.side}
        x={seg.x * cell}
        y={seg.y * cell}
        size={seg.length * cell}
        double={opening.kind === "french"}
        open={open}
        className="nido-plan__door"
      />
    </>
  );
}

function summarizeFloor(infos: RoomInfo[]): {
  lights: number;
  openings: number;
  occupied: number;
  watts: number | null;
  avgTemp: number | null;
} {
  let lights = 0;
  let openings = 0;
  let occupied = 0;
  let watts: number | null = null;
  const temps: number[] = [];
  for (const r of infos) {
    lights += r.summary.lightsOn;
    if (r.opening) openings++;
    if (r.occupancy) occupied++;
    if (r.power) watts = (watts ?? 0) + r.power.watts;
    const t = r.stats.temperature ? parseFloat(r.stats.temperature.value) : NaN;
    if (Number.isFinite(t)) temps.push(t);
  }
  const avgTemp = temps.length ? Math.round((temps.reduce((s, t) => s + t, 0) / temps.length) * 10) / 10 : null;
  return { lights, openings, occupied, watts, avgTemp };
}

interface PlanRoomProps {
  info: RoomInfo;
  rect: PlanRect;
  cell: number;
  surface: FloorKind;
  labelled: boolean;
  lod: "overview" | "labels" | "detail";
  layers: PlanLayers;
  /** Glisser de la musique en cours : pièce qui peut la recevoir, ou survolée. */
  drop: "target" | "over" | null;
  selected: boolean;
  onSelect: () => void;
}

function PlanRoom({ info, rect, cell, surface, labelled, lod: planLod, layers, drop, selected, onSelect }: PlanRoomProps) {
  const lit = layers.lights && info.summary.lightsOn > 0;
  const opening = layers.openings ? info.opening : null;
  const alert = info.critical ?? opening;
  const tinted = layers.temperature && info.tempTint !== null;
  const energy = layers.energy && info.power !== null;
  const motion: "active" | "recent" | null = !layers.motion
    ? null
    : info.occupancy
      ? "active"
      : info.motionAgo !== null
        ? "recent"
        : null;
  /* En vue d'ensemble, une grande pièce garde son nom en petit : sans lui, un
     plan de téléphone n'est qu'une mosaïque de couleurs. Une pièce étroite
     (WC, cellier) ne loge qu'une ligne, même zoomée. */
  const roomFits = rect.w * cell >= 64 && rect.h * cell >= 34;
  const lod = planLod === "overview" && roomFits ? "labels" : planLod;
  const narrow = rect.w < 4 || rect.h < 3 || planLod === "overview";
  const temp = info.stats.temperature;
  const aria = [
    info.area.name,
    temp ? `${formatValue(temp.value)} degrés` : null,
    info.summary.lightsOn > 0 ? statusLine(info.summary) : null,
    info.occupancy?.label ?? null,
    alert?.label ?? null,
  ]
    .filter(Boolean)
    .join(", ");

  const style: Record<string, string> = {
    left: `${rect.x * cell}px`,
    top: `${rect.y * cell}px`,
    width: `${rect.w * cell}px`,
    height: `${rect.h * cell}px`,
    ...(tinted ? tintStyle(info.tempTint) : {}),
    ...(energy ? { "--energy-t": energyLevel(info.power!.watts).toFixed(3) } : {}),
  };

  return (
    <button
      type="button"
      class="nido-plan__room"
      data-tinted={tinted ? "true" : "false"}
      data-energy={energy ? "true" : "false"}
      data-lit={lit ? "true" : "false"}
      data-alert={alert ? "true" : "false"}
      data-selected={selected ? "true" : "false"}
      data-narrow={narrow ? "true" : "false"}
      data-motion={motion ?? "none"}
      data-drop={drop ?? undefined}
      data-floor={surface}
      aria-label={aria}
      aria-pressed={selected}
      style={style}
      onClick={onSelect}
    >
      {lit && labelled && <span class="nido-plan__glow" aria-hidden="true" />}
      {motion && labelled && (
        <span
          class="nido-plan__motion"
          data-state={motion}
          aria-hidden="true"
          style={{ "--motion-size": `${Math.max(18, Math.min(160, Math.min(rect.w, rect.h) * cell * 0.55))}px` }}
        />
      )}
      {labelled && lod === "overview" && (
        <span class="nido-plan__dots" aria-hidden="true">
          {motion && <span class="nido-plan__dot nido-plan__dot--motion" data-state={motion} />}
          {lit && <span class="nido-plan__dot nido-plan__dot--light" />}
          {alert && <span class="nido-plan__dot nido-plan__dot--alert" />}
        </span>
      )}
      {labelled && lod !== "overview" && (
        <>
          <span class="nido-plan__room-head">
            <span class="nido-plan__room-name">{info.area.name}</span>
            {lit && !narrow && (
              <span class="nido-plan__bulb">
                <IconLightOn size={12} />
                {info.summary.lightsOn}
              </span>
            )}
            {narrow && (lit || alert || motion) && (
              <span class="nido-plan__dots" aria-hidden="true">
                {motion && <span class="nido-plan__dot nido-plan__dot--motion" data-state={motion} />}
                {lit && <span class="nido-plan__dot nido-plan__dot--light" />}
                {alert && <span class="nido-plan__dot nido-plan__dot--alert" />}
              </span>
            )}
          </span>
          <span class="nido-plan__room-foot">
            {alert && !narrow && (
              <span class="nido-plan__alert">
                <IconWindow size={11} />
                {alert === opening && info.openingSince !== null
                  ? `Ouverte · ${durationLabel(info.openingSince)}`
                  : alert.label}
              </span>
            )}
            {motion && lod === "detail" && !narrow && (
              <span class="nido-plan__motion-label">
                <IconActivity size={11} />
                {motion === "active" ? info.occupancy!.label : `Mouvement il y a ${durationLabel(info.motionAgo!)}`}
              </span>
            )}
            {layers.energy && info.power && (
              <span class="nido-plan__temp">
                <span class="nido-plan__temp-value nido-plan__power-value">{formatWatts(info.power.watts)}</span>
                {lod === "detail" && !narrow && temp && (
                  <span class="nido-plan__hum">{formatValue(temp.value)}°</span>
                )}
              </span>
            )}
            {temp && !(layers.energy && info.power) && (
              <span class="nido-plan__temp">
                <span class="nido-plan__temp-value">
                  {!narrow && <span class="nido-plan__temp-dot" aria-hidden="true" />}
                  {formatValue(temp.value)}°
                </span>
                {lod === "detail" && !narrow && info.stats.humidity && (
                  <span class="nido-plan__hum">{formatValue(info.stats.humidity.value)} %</span>
                )}
              </span>
            )}
          </span>
        </>
      )}
    </button>
  );
}

interface RoomPanelProps {
  hass: HassObject;
  info: RoomInfo;
  floorLabel: string;
  compact: boolean;
  onToggleLights: () => void;
  onToggleCovers: () => void;
  onOpen: () => void;
  placing: boolean;
  hasHere: boolean;
  onPlaceHere: () => void;
  /** Fiche flottante : bouton pour la replier. */
  onCollapse?: () => void;
}

function RoomPanel({
  hass,
  info,
  floorLabel,
  compact,
  onToggleLights,
  onToggleCovers,
  onOpen,
  placing,
  hasHere,
  onPlaceHere,
  onCollapse,
}: RoomPanelProps) {
  const { summary, stats } = info;
  const alert = info.critical ?? info.opening;
  const tempStyle = info.tempTint ? tintStyle(info.tempTint) : undefined;
  return (
    <div class={`nido-plan__panel ${compact ? "nido-plan__panel--sheet" : ""}`}>
      <div class="nido-plan__panel-head">
        {onCollapse && (
          <button type="button" class="nido-plan__collapse" aria-label="Replier la fiche" title="Replier" onClick={onCollapse}>
            <IconChevronRight size={18} />
          </button>
        )}
        <div>
          <div class="nido-plan__eyebrow">{floorLabel}</div>
          <div class="nido-plan__panel-name">{info.area.name}</div>
          <div class="nido-plan__panel-status">{statusLine(summary)}</div>
          {(info.occupancy || info.motionAgo !== null) && (
            <div class="nido-plan__panel-motion" data-state={info.occupancy ? "active" : "recent"}>
              <span class="nido-plan__panel-motion-dot" aria-hidden="true" />
              {info.occupancy ? info.occupancy.label : `Mouvement il y a ${durationLabel(info.motionAgo!)}`}
            </div>
          )}
        </div>
      </div>
      {alert && (
        <div class="nido-plan__panel-alert">
          <IconWindow size={16} />
          {alert === info.opening && info.openingSince !== null
            ? `${alert.label} depuis ${durationLabel(info.openingSince)}`
            : alert.label}
        </div>
      )}
      <div class="nido-plan__panel-stats">
        <div class="nido-plan__stat" data-tinted={tempStyle ? "true" : "false"} style={tempStyle}>
          <span class="nido-plan__eyebrow">Temp.</span>
          <span class="nido-plan__stat-value">
            {stats.temperature ? formatValue(stats.temperature.value) : "—"}
            <small>°</small>
          </span>
        </div>
        <div class="nido-plan__stat">
          <span class="nido-plan__eyebrow">Humid.</span>
          <span class="nido-plan__stat-value">
            {stats.humidity ? formatValue(stats.humidity.value) : "—"}
            <small>%</small>
          </span>
        </div>
        <div class="nido-plan__stat">
          <span class="nido-plan__eyebrow">Lumino.</span>
          <span class="nido-plan__stat-value">
            {stats.illuminance ? formatValue(stats.illuminance.value) : "—"}
            <small>lx</small>
          </span>
        </div>
      </div>
      {stats.temperature && (
        <MeasureHistoryChart
          hass={hass}
          entityId={stats.temperature.entityId}
          label="Température"
          unit="°"
          current={parseFloat(stats.temperature.value)}
        />
      )}
      {info.power && (
        <div class="nido-plan__panel-power">
          <IconBolt size={16} />
          <span>
            <strong>{formatWatts(info.power.watts)}</strong>
            {info.power.top.watts > 0 && info.power.top.watts < info.power.watts
              ? ` · dont ${info.power.top.name} ${formatWatts(info.power.top.watts)}`
              : info.power.top.watts > 0
                ? ` · ${info.power.top.name}`
                : " · rien ne consomme"}
          </span>
        </div>
      )}
      <RoomMusic hass={hass} areaId={info.area.area_id} compact />
      <div class="nido-plan__panel-actions">
        {summary.lightIds.length > 0 && (
          <button type="button" class="nido-plan__action" onClick={onToggleLights}>
            <IconLightOn size={16} />
            {summary.lightsOn > 0 ? "Éteindre" : "Allumer"}
          </button>
        )}
        {summary.coverIds.length > 0 && (
          <button
            type="button"
            class="nido-plan__action nido-plan__action--icon"
            aria-label={summary.coversOpen > 0 ? "Fermer les volets" : "Ouvrir les volets"}
            title={summary.coversOpen > 0 ? "Fermer les volets" : "Ouvrir les volets"}
            onClick={onToggleCovers}
          >
            <IconBlind size={18} />
          </button>
        )}
        <button type="button" class="nido-plan__open" onClick={onOpen}>
          Ouvrir la pièce <IconArrowRight size={16} />
        </button>
      </div>
      <button
        type="button"
        class={`nido-plan__here-link ${placing ? "is-active" : ""}`}
        aria-pressed={placing}
        onClick={onPlaceHere}
      >
        <IconPin size={15} />
        {placing ? "Touchez le plan pour placer la pastille" : hasHere ? "Déplacer « Vous êtes ici »" : "Placer « Vous êtes ici »"}
      </button>
    </div>
  );
}
