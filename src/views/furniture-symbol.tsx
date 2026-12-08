import type { JSX } from "preact";
import { METERS_PER_CELL, footprint, type FurnitureKind, type FurnitureRotation } from "../core/furniture";

/* Symboles vus de dessus, à la manière d'un plan d'architecte. Chaque symbole
   est tracé dans son propre repère, en centimètres (W × H, avant rotation) ;
   le trait garde la même épaisseur quelle que soit l'échelle. */

type Draw = (W: number, H: number) => JSX.Element;

const R = (x: number, y: number, w: number, h: number, rx = 0, cls?: string) => (
  <rect x={x} y={y} width={Math.max(0, w)} height={Math.max(0, h)} rx={rx} class={cls} />
);
const bars = (n: number) => Array.from({ length: n }, (_, i) => i);
const L = (x1: number, y1: number, x2: number, y2: number) => <line x1={x1} y1={y1} x2={x2} y2={y2} />;

function bed(W: number, H: number, pillows: number): JSX.Element {
  const pw = (W - 12 - (pillows - 1) * 6) / pillows;
  const ph = Math.min(28, H * 0.14);
  return (
    <>
      {R(0, 0, W, H, 5)}
      {Array.from({ length: pillows }, (_, i) => R(6 + i * (pw + 6), 7, pw, ph, 6, "nido-fur__soft"))}
      {L(0, ph + 18, W, ph + 18)}
      <path d={`M ${W * 0.55} ${ph + 18} L ${W} ${ph + 18 + W * 0.3}`} />
    </>
  );
}

function seating(W: number, H: number, seats: number): JSX.Element {
  const back = Math.min(22, H * 0.25);
  const arm = Math.min(18, W * 0.14);
  const sw = (W - arm * 2) / seats;
  return (
    <>
      {R(0, 0, W, H, 8)}
      {L(arm, back, W - arm, back)}
      {L(arm, back, arm, H)}
      {L(W - arm, back, W - arm, H)}
      {Array.from({ length: seats - 1 }, (_, i) => L(arm + (i + 1) * sw, back, arm + (i + 1) * sw, H - 4))}
    </>
  );
}

function chair(x: number, y: number, w: number, h: number, rot: number): JSX.Element {
  return (
    <g transform={`rotate(${rot} ${x + w / 2} ${y + h / 2})`}>
      {R(x, y, w, h, 6, "nido-fur__soft")}
      {L(x + 4, y + 5, x + w - 4, y + 5)}
    </g>
  );
}

const SYMBOLS: Record<FurnitureKind, Draw> = {
  bed_single: (W, H) => bed(W, H, 1),
  bed_double: (W, H) => bed(W, H, 2),
  crib: (W, H) => (
    <>
      {R(0, 0, W, H, 4)}
      {R(6, 6, W - 12, H - 12, 3, "nido-fur__soft")}
      {bars(Math.max(2, Math.floor((W - 12) / 10))).map((i, _, all) => {
        const x = 6 + ((i + 1) * (W - 12)) / (all.length + 1);
        return (
          <>
            {L(x, 0, x, 6)}
            {L(x, H - 6, x, H)}
          </>
        );
      })}
    </>
  ),
  /* Portes coulissantes en façade (bas), tringle et cintres dedans. */
  wardrobe: (W, H) => {
    const n = Math.max(4, Math.floor((W - 16) / 9));
    return (
      <>
        {R(0, 0, W, H, 2)}
        {L(6, H * 0.42, W - 6, H * 0.42)}
        {bars(n).map((i) => {
          const x = 10 + (i * (W - 20)) / (n - 1);
          return L(x, H * 0.16, x, H * 0.68);
        })}
        {L(3, H - 9, W * 0.55, H - 9)}
        {L(W * 0.45, H - 4, W - 3, H - 4)}
      </>
    );
  },
  /* Tiroirs en façade (bas), lampe et vide-poche posés dessus. */
  dresser: (W, H) => (
    <>
      {R(0, 0, W, H, 2)}
      {L(3, H - 7, W - 3, H - 7)}
      {R(W * 0.12, H * 0.25, W * 0.3, H * 0.28, 2, "nido-fur__soft")}
      <circle cx={W * 0.78} cy={H * 0.42} r={H * 0.2} class="nido-fur__soft" />
      <circle cx={W * 0.78} cy={H * 0.42} r={2} class="nido-fur__solid" />
    </>
  ),
  nightstand: (W, H) => (
    <>
      {R(0, 0, W, H, 3)}
      <circle cx={W / 2} cy={H * 0.45} r={Math.min(W, H) * 0.28} class="nido-fur__soft" />
      <circle cx={W / 2} cy={H * 0.45} r={2.5} class="nido-fur__solid" />
      {L(4, H - 6, W - 4, H - 6)}
    </>
  ),
  sofa: (W, H) => seating(W, H, W >= 170 ? 3 : 2),
  armchair: (W, H) => seating(W, H, 1),
  /* Meuble bas, écran plat sur son pied au fond, angle de vue vers l'avant. */
  /* Dos des livres vus de dessus, de largeurs et profondeurs variées. */
  bookcase: (W, H) => {
    const widths = [4, 3, 5, 3, 4, 6, 3, 4, 5, 3];
    const books: JSX.Element[] = [];
    for (let x = 4, i = 0; x < W - 8; i++) {
      const w = widths[i % widths.length];
      const h = H * (0.55 + (i % 3) * 0.1);
      books.push(R(x, H - 3 - h, w, h, 0.6, i % 4 === 2 ? "nido-fur__soft" : undefined));
      x += w + 1 + (i % 9 === 8 ? 10 : 0);
    }
    return (
      <>
        {R(0, 0, W, H, 1)}
        {books}
      </>
    );
  },
  tv: (W, H) => {
    const screenY = H * 0.14;
    return (
      <>
        {R(0, H * 0.08, W, H * 0.92, 3)}
        <rect x={W * 0.06} y={screenY} width={W * 0.88} height={Math.max(4, H * 0.12)} rx={1.5} class="nido-fur__solid" />
        {R(W * 0.4, screenY + Math.max(4, H * 0.12), W * 0.2, H * 0.22, 2, "nido-fur__soft")}
        <path class="nido-fur__dash" d={`M ${W * 0.12} ${H * 0.34} L ${W * 0.04} ${H * 0.96} M ${W * 0.88} ${H * 0.34} L ${W * 0.96} ${H * 0.96}`} />
      </>
    );
  },
  dining_table: (W, H) => {
    const chair = Math.min(40, H * 0.32);
    const n = Math.max(1, Math.floor(W / 60));
    const gap = W / n;
    return (
      <>
        {Array.from({ length: n }, (_, i) => (
          <>
            {R(i * gap + (gap - chair) / 2, 0, chair, chair * 0.7, 6, "nido-fur__soft")}
            {R(i * gap + (gap - chair) / 2, H - chair * 0.7, chair, chair * 0.7, 6, "nido-fur__soft")}
          </>
        ))}
        {R(W * 0.04, chair * 0.45, W * 0.92, H - chair * 0.9, 4)}
      </>
    );
  },
  oval_table: (W, H) => {
    const ch = Math.min(26, H * 0.24);
    return (
      <>
        {[0.25, 0.5, 0.75].map((f) => (
          <>
            {chair(W * f - 18, 0, 36, ch, 0)}
            {chair(W * f - 18, H - ch, 36, ch, 180)}
          </>
        ))}
        {chair(-ch / 2 + 2, H / 2 - ch / 2, 36, ch, 270)}
        {chair(W - 36 + ch / 2 - 2, H / 2 - ch / 2, 36, ch, 90)}
        <ellipse cx={W / 2} cy={H / 2} rx={W / 2 - ch * 0.6} ry={H / 2 - ch * 0.6} />
      </>
    );
  },
  /* Plateau rond, quatre chaises tournées vers lui. */
  round_table: (W, H) => {
    const r = Math.min(W, H) * 0.34;
    const cw = Math.min(40, r * 0.8);
    const ch = cw * 0.7;
    return (
      <>
        {[0, 90, 180, 270].map((a) => {
          const t = ((a - 90) * Math.PI) / 180;
          const x = W / 2 + Math.cos(t) * (r + ch * 0.35);
          const y = H / 2 + Math.sin(t) * (r + ch * 0.35);
          return chair(x - cw / 2, y - ch / 2, cw, ch, a);
        })}
        <circle cx={W / 2} cy={H / 2} r={r} />
      </>
    );
  },
  coffee_table: (W, H) => (
    <>
      {R(0, 0, W, H, 6)}
      {R(8, 8, W - 16, H - 16, 3)}
    </>
  ),
  /* Plateau au fond (écran et clavier), chaise devant, dossier vers l'avant. */
  desk: (W, H) => {
    const top = H * 0.6;
    const seat = Math.min(W * 0.36, H * 0.38);
    const cx = W / 2;
    return (
      <>
        {R(0, 0, W, top, 2)}
        <rect x={W * 0.3} y={6} width={W * 0.4} height={Math.max(3, top * 0.08)} rx={1.5} class="nido-fur__solid" />
        {L(cx, 6 + Math.max(3, top * 0.08), cx, top * 0.3)}
        {R(W * 0.32, top * 0.5, W * 0.36, top * 0.18, 2, "nido-fur__soft")}
        {R(cx - seat / 2, top - seat * 0.25, seat, seat, seat * 0.3)}
        <path d={`M ${cx - seat / 2 - 2} ${top + seat * 0.62} Q ${cx} ${top + seat * 1.02} ${cx + seat / 2 + 2} ${top + seat * 0.62}`} />
      </>
    );
  },
  /* Cadre, plateau, portique et tête, bobine de filament au fond. */
  printer_3d: (W, H) => (
    <>
      {R(0, 0, W, H, 3)}
      {R(W * 0.14, H * 0.2, W * 0.6, H * 0.66, 2, "nido-fur__soft")}
      {L(4, H * 0.48, W - 4, H * 0.48)}
      <rect x={W * 0.36} y={H * 0.48 - 4} width={W * 0.14} height={8} rx={1.5} class="nido-fur__solid" />
      <circle cx={W * 0.86} cy={H * 0.16} r={Math.min(W, H) * 0.09} />
      <circle cx={W * 0.86} cy={H * 0.16} r={Math.min(W, H) * 0.03} class="nido-fur__solid" />
    </>
  ),
  sink: (W, H) => {
    const bw = Math.min(W * 0.42, 50);
    return (
      <>
        {R(0, 0, W, H, 2)}
        {R(8, 10, bw, H - 20, 7)}
        <circle cx={8 + bw / 2} cy={H / 2 + 4} r={3} />
        <circle cx={8 + bw / 2} cy={6} r={2.5} class="nido-fur__solid" />
        {Array.from({ length: 4 }, (_, i) => L(bw + 20, 14 + i * ((H - 28) / 3), W - 8, 14 + i * ((H - 28) / 3)))}
      </>
    );
  },
  cooktop: (W, H) => (
    <>
      {R(0, 0, W, H, 3)}
      <circle cx={W * 0.3} cy={H * 0.3} r={Math.min(W, H) * 0.16} />
      <circle cx={W * 0.7} cy={H * 0.3} r={Math.min(W, H) * 0.12} />
      <circle cx={W * 0.3} cy={H * 0.7} r={Math.min(W, H) * 0.12} />
      <circle cx={W * 0.7} cy={H * 0.7} r={Math.min(W, H) * 0.16} />
    </>
  ),
  /* Caisse, porte en façade (bas) et sa poignée, flocon au centre. */
  fridge: (W, H) => {
    const door = H * 0.82;
    const r = Math.min(W, H) * 0.18;
    const cx = W / 2;
    const cy = door / 2;
    return (
      <>
        {R(0, 0, W, H, 3)}
        {L(0, door, W, door)}
        {L(W * 0.72, door + 3, W * 0.72, H - 3)}
        {[0, 60, 120].map((a) => {
          const t = (a * Math.PI) / 180;
          return L(cx - Math.cos(t) * r, cy - Math.sin(t) * r, cx + Math.cos(t) * r, cy + Math.sin(t) * r);
        })}
      </>
    );
  },
  washer: (W, H) => (
    <>
      {R(0, 0, W, H, 4)}
      <circle cx={W / 2} cy={H * 0.54} r={Math.min(W, H) * 0.32} />
      <circle cx={W / 2} cy={H * 0.54} r={Math.min(W, H) * 0.18} />
      {L(6, H * 0.14, W * 0.4, H * 0.14)}
    </>
  ),
  /* Panier en grille, poignée en façade : on le distingue du lave-linge. */
  dishwasher: (W, H) => {
    const iw = W - 12;
    const ih = H * 0.72;
    return (
      <>
        {R(0, 0, W, H, 3)}
        {R(6, 6, iw, ih, 2)}
        {bars(4).map((i) => L(6 + ((i + 1) * iw) / 5, 9, 6 + ((i + 1) * iw) / 5, 3 + ih))}
        {bars(3).map((i) => L(9, 6 + ((i + 1) * ih) / 4, 3 + iw, 6 + ((i + 1) * ih) / 4))}
        {L(W * 0.3, H - 6, W * 0.7, H - 6)}
      </>
    );
  },
  /* Porte vitrée et boutons en haut, poignée en façade. */
  oven_column: (W, H) => (
    <>
      {R(0, 0, W, H, 2)}
      {R(6, H * 0.18, W - 12, H * 0.56, 3, "nido-fur__soft")}
      {L(W * 0.22, H * 0.86, W * 0.78, H * 0.86)}
      {bars(3).map((i) => <circle cx={10 + i * 8} cy={H * 0.09} r={2.2} />)}
    </>
  ),
  /* Tambour perforé : on le distingue du lave-linge posé à côté. */
  dryer: (W, H) => {
    const r = Math.min(W, H) * 0.32;
    return (
      <>
        {R(0, 0, W, H, 4)}
        <circle cx={W / 2} cy={H * 0.54} r={r} />
        {bars(8).map((i) => {
          const a = (i / 8) * Math.PI * 2;
          return <circle cx={W / 2 + Math.cos(a) * r * 0.6} cy={H * 0.54 + Math.sin(a) * r * 0.6} r={1.6} class="nido-fur__solid" />;
        })}
        <circle cx={W * 0.8} cy={H * 0.14} r={3} />
        {L(6, H * 0.14, W * 0.4, H * 0.14)}
      </>
    );
  },
  bathtub: (W, H) => (
    <>
      {R(0, 0, W, H, 6)}
      {R(8, 8, W - 16, H - 16, Math.min(H, W) * 0.3)}
      <circle cx={W - 24} cy={H / 2} r={3} />
    </>
  ),
  shower: (W, H) => (
    <>
      {R(0, 0, W, H, 2)}
      {L(0, 0, W, H)}
      {L(W, 0, 0, H)}
      <circle cx={W / 2} cy={H / 2} r={4} class="nido-fur__soft" />
    </>
  ),
  washbasin: (W, H) => (
    <>
      {R(0, 0, W, H * 0.3, 2)}
      <ellipse cx={W / 2} cy={H * 0.58} rx={W * 0.42} ry={H * 0.4} />
      <ellipse cx={W / 2} cy={H * 0.6} rx={W * 0.3} ry={H * 0.26} class="nido-fur__soft" />
      <circle cx={W / 2} cy={H * 0.15} r={2.5} class="nido-fur__solid" />
    </>
  ),
  toilet: (W, H) => (
    <>
      {R(0, 0, W, H * 0.28, 3)}
      <ellipse cx={W / 2} cy={H * 0.62} rx={W * 0.42} ry={H * 0.36} />
      <ellipse cx={W / 2} cy={H * 0.64} rx={W * 0.26} ry={H * 0.22} class="nido-fur__soft" />
    </>
  ),
  /* Barreaux vus de dessus, fixations aux deux bouts. */
  towel_rail: (W, H) => (
    <>
      {R(0, H * 0.2, W, H * 0.6, H * 0.3, "nido-fur__soft")}
      <circle cx={3} cy={H / 2} r={H * 0.32} />
      <circle cx={W - 3} cy={H / 2} r={H * 0.32} />
      {bars(6).map((i) => L(8 + (i * (W - 16)) / 5, H * 0.25, 8 + (i * (W - 16)) / 5, H * 0.75))}
    </>
  ),
  /* Radiateur en fonte vu de dessus : éléments à colonnes, robinet à un bout. */
  radiator: (W, H) => {
    const n = Math.max(4, Math.round((W - 10) / 6));
    const step = (W - 10) / n;
    return (
      <>
        {bars(n).map((i) => R(4 + i * step, 1, step - 1.2, H - 2, Math.min(step, H) * 0.4, "nido-fur__soft"))}
        <circle cx={W - 3} cy={H / 2} r={Math.max(2.5, H * 0.22)} />
      </>
    );
  },
  /* Écran au centre, raccords en dessous. */
  boiler: (W, H) => (
    <>
      {R(0, 0, W, H, 3)}
      <rect x={W * 0.3} y={H * 0.34} width={W * 0.4} height={H * 0.18} rx={1.5} class="nido-fur__solid" />
      {bars(4).map((i) => <circle cx={W * (0.2 + i * 0.2)} cy={H * 0.82} r={2.4} />)}
    </>
  ),
  /* Meuble bas à abattants : deux paires de chaussures dessinées dessus. */
  shoe_cabinet: (W, H) => {
    const pairs = Math.max(1, Math.floor(W / 30));
    const gap = W / pairs;
    const sw = Math.min(9, gap * 0.18);
    const sh = H * 0.62;
    return (
      <>
        {R(0, 0, W, H, 2)}
        {L(3, H - 5, W - 3, H - 5)}
        {bars(pairs).map((i) => {
          const cx = i * gap + gap / 2;
          return (
            <>
              <ellipse cx={cx - sw * 0.8} cy={H * 0.44} rx={sw / 2} ry={sh / 2} class="nido-fur__soft" />
              <ellipse cx={cx + sw * 0.8} cy={H * 0.44} rx={sw / 2} ry={sh / 2} class="nido-fur__soft" />
            </>
          );
        })}
      </>
    );
  },
  plant: (W, H) => {
    const cx = W / 2;
    const cy = H / 2;
    const r = Math.min(W, H) / 2 - 2;
    return (
      <>
        <circle cx={cx} cy={cy} r={r * 0.42} />
        {Array.from({ length: 7 }, (_, i) => {
          const a = (i / 7) * Math.PI * 2;
          return (
            <ellipse
              cx={cx + Math.cos(a) * r * 0.62}
              cy={cy + Math.sin(a) * r * 0.62}
              rx={r * 0.36}
              ry={r * 0.17}
              transform={`rotate(${(a * 180) / Math.PI} ${cx + Math.cos(a) * r * 0.62} ${cy + Math.sin(a) * r * 0.62})`}
              class="nido-fur__soft"
            />
          );
        })}
      </>
    );
  },
};

const CM_PER_CELL = METERS_PER_CELL * 100;

const ROTATE: Record<FurnitureRotation, (fw: number, fh: number) => string> = {
  0: () => "",
  90: (fw) => `translate(${fw} 0) rotate(90)`,
  180: (fw, fh) => `translate(${fw} ${fh}) rotate(180)`,
  270: (_fw, fh) => `translate(0 ${fh}) rotate(270)`,
};

interface FurnitureSymbolProps {
  kind: FurnitureKind;
  w: number;
  h: number;
  rot: FurnitureRotation;
}

/** Le symbole remplit son conteneur (taille de l'emprise après rotation). */
export function FurnitureSymbol({ kind, w, h, rot }: FurnitureSymbolProps) {
  const W = w * CM_PER_CELL;
  const H = h * CM_PER_CELL;
  const fp = footprint({ w: W, h: H, rot });
  return (
    <svg class="nido-fur" viewBox={`-1 -1 ${fp.w + 2} ${fp.h + 2}`} preserveAspectRatio="none" aria-hidden="true">
      <g transform={ROTATE[rot](fp.w, fp.h)}>{SYMBOLS[kind](W, H)}</g>
    </svg>
  );
}
