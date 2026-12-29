/**
 * Easy Mode "3D GRID LAYERS" — pure layer assignment (no Three.js, no React).
 *
 * The kitchen is read as a 3D grid of 4 horizontal layers, bottom → top:
 *
 *   Layer 1  BOTTOM     bottom / base / sink / island cabinets on the floor
 *   Layer 2  EXTENSION  what grows UP from the bottom layer: a tall cabinet
 *                       (pantry / fridge / oven tower / glass tower), the open
 *                       arch section above its base — or NOTHING (an empty
 *                       extension cell, e.g. above the island or in front of
 *                       the window).
 *   Layer 3  MID        the middle row: lower wall row / flap row, microwave
 *                       row, the B1 oak band.
 *   Layer 4  TOP        the top row: upper flap row, arch header / closure,
 *                       upper glass section.
 *
 * Assignment rule (deterministic, every cabinet gets exactly ONE primary
 * layer; a tall cabinet is counted once, in EXTENSION, and flagged as
 * spanning BOTTOM → EXTENSION so the UI can say so):
 *
 *   1. Floor cabinets (elevation ≤ 150 mm):
 *      - tall ones (height ≥ 1400 mm and type tall/fridgeHousing, or
 *        height ≥ 1600 mm, or named tall/pantry/fridge/oven tower/glass)
 *        → Layer 2 EXTENSION, spansLayers includes 1 (isTallSpan).
 *      - everything else (base, sink, cooktop, island, arch base)
 *        → Layer 1 BOTTOM.
 *   2. Elevated cabinets, by name/stack first, then elevation:
 *      - named header / closure / gypsum            → Layer 4 TOP
 *        (arch header sits at mid height but closes the top).
 *      - stack row ≥ 2 and elevation ≥ 1700 mm      → Layer 4 TOP
 *        (top flap row, B1 upper glass at 1790 mm).
 *      - elevation < 1300 mm                        → Layer 2 EXTENSION
 *        (open arch section at 900 mm, sitting on its base).
 *      - elevation < 2400 mm                        → Layer 3 MID
 *        (oak flap row at 2140 mm, B1 oak band at 1400 mm, microwave row).
 *      - elevation ≥ 2400 mm                        → Layer 4 TOP
 *        (FENIX top row at 2640 mm).
 *
 * Empty extension cells: for every BOTTOM cabinet column (same run/wall,
 * overlapping x interval) with no EXTENSION cabinet above it, one ghost cell
 * is reported ("NOTHING / EMPTY") from the top of the bottom cabinet up to
 * the bottom of the MID row above it (or the project's usual MID height when
 * nothing is above at all, e.g. the island). Display only — no dimension is
 * invented for manufacturing; the ghost height is a reading aid.
 *
 * Display only: nothing here mutates cabinets, methods or CNC data. Manual
 * depth stays carcass depth; drawing elevation/x come from drawingRef.
 */
import type { Cabinet } from "../types";

export type EasyLayerId = 1 | 2 | 3 | 4;
/** 0 = show all layers. */
export type EasyLayerSelection = 0 | EasyLayerId;

export interface EasyLayerMeta {
  id: EasyLayerId;
  /** Big simple-English label, e.g. "1 · BOTTOM". */
  label: string;
  short: string;
  help: string;
  color: string;
}

export const EASY_LAYER_META: EasyLayerMeta[] = [
  { id: 1, label: "1 · BOTTOM", short: "Bottom", help: "Bottom cabinets on the floor", color: "#16a34a" },
  { id: 2, label: "2 · EXTENSION", short: "Extension", help: "Tall cabinet growing up — or NOTHING", color: "#f97316" },
  { id: 3, label: "3 · MID", short: "Mid", help: "Middle row of cabinets", color: "#2563eb" },
  { id: 4, label: "4 · TOP", short: "Top", help: "Top row, near the ceiling", color: "#9333ea" },
];

export function easyLayerMeta(layer: EasyLayerId): EasyLayerMeta {
  return EASY_LAYER_META[layer - 1];
}

/** Generic input so the same rule runs on app cabinets and on drawing JSON. */
export interface EasyLayerInput {
  id: string;
  name: string;
  /** Cabinet type string ("base", "wall", "tall", "sinkBase", …). */
  type: string;
  widthMm: number;
  heightMm: number;
  depthMm?: number;
  /** Bottom of the cabinet above the floor (mm). */
  elevationMm: number;
  /** Left edge along its wall/run (mm), null when unknown. */
  xMm?: number | null;
  /** Wall / run label ("A2 Window Wall", "Island", …). */
  run?: string;
  /** Drawing stack row: 0 floor, 1 first upper row, 2 second upper row. */
  stackLevel?: number | null;
}

export interface EasyLayerAssignment {
  id: string;
  name: string;
  run: string;
  layer: EasyLayerId;
  /** Layers the cabinet body visually passes through (tall = [1, 2]). */
  spansLayers: EasyLayerId[];
  /** True for a floor tall cabinet counted once in EXTENSION. */
  isTallSpan: boolean;
  elevationMm: number;
  topMm: number;
  xMm: number | null;
  widthMm: number;
  heightMm: number;
  /** Simple-English reason, shown in the UI. */
  reason: string;
}

export interface EasyEmptyExtensionCell {
  id: string;
  /** Bottom cabinet this empty cell sits above. */
  baseCabinetId: string;
  baseName: string;
  run: string;
  xMm: number;
  widthMm: number;
  /** Ghost box bottom = top of the bottom cabinet (mm). */
  yBottomMm: number;
  /** Ghost box top = bottom of the MID row above / usual MID height (mm). */
  yTopMm: number;
  label: string;
}

export interface EasyLayerInfo {
  layer: EasyLayerId;
  label: string;
  color: string;
  count: number;
  ids: string[];
  /** Lowest cabinet bottom in the layer (mm), null when empty. */
  minElevationMm: number | null;
  /** Highest cabinet top in the layer (mm), null when empty. */
  maxTopMm: number | null;
  /** Y of the coloured grid shelf plane for this layer (mm). */
  planeMm: number;
  /** e.g. "0–900 mm" from the real cabinets in the layer. */
  rangeLabel: string;
}

export interface EasyLayersResult {
  assignments: EasyLayerAssignment[];
  byLayer: Record<EasyLayerId, EasyLayerAssignment[]>;
  counts: Record<EasyLayerId, number>;
  emptyExtensionCells: EasyEmptyExtensionCell[];
  layerInfo: EasyLayerInfo[];
}

const FLOOR_MAX_ELEV_MM = 150;
const TALL_MIN_HEIGHT_MM = 1400;
const EXTENSION_MAX_ELEV_MM = 1300;
const TOP_MIN_ELEV_MM = 2400;

function isTallFloorCabinet(input: EasyLayerInput): boolean {
  if (input.heightMm < TALL_MIN_HEIGHT_MM) return false;
  const type = input.type.toLowerCase();
  if (type === "tall" || type === "fridgehousing") return true;
  if (input.heightMm >= 1600) return true;
  return /tall|pantry|fridge|oven tower|glass/.test(input.name.toLowerCase());
}

function primaryLayer(input: EasyLayerInput): { layer: EasyLayerId; reason: string } {
  const elev = Math.max(0, Math.round(input.elevationMm || 0));
  const name = input.name.toLowerCase();
  if (elev <= FLOOR_MAX_ELEV_MM) {
    if (isTallFloorCabinet(input)) {
      return { layer: 2, reason: "Tall cabinet: starts in BOTTOM, grows up into EXTENSION" };
    }
    return { layer: 1, reason: "Bottom cabinet on the floor" };
  }
  if (/header|closure|gypsum/.test(name)) {
    return { layer: 4, reason: "Header / closure at the top" };
  }
  if ((input.stackLevel ?? 0) >= 2 && elev >= 1700) {
    return { layer: 4, reason: "Top row (second row above the floor)" };
  }
  if (elev < EXTENSION_MAX_ELEV_MM) {
    return { layer: 2, reason: "Extension section sitting on the bottom cabinet" };
  }
  if (elev < TOP_MIN_ELEV_MM) {
    return { layer: 3, reason: "Middle row" };
  }
  return { layer: 4, reason: "Top row, near the ceiling" };
}

function mode(values: number[]): number | null {
  if (values.length === 0) return null;
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: number | null = null;
  let bestCount = -1;
  for (const [v, c] of counts) {
    if (c > bestCount || (c === bestCount && (best === null || v < best))) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

export function assignEasyLayers(inputs: EasyLayerInput[]): EasyLayersResult {
  const norm = inputs.map((input) => ({
    ...input,
    elevationMm: Math.max(0, Math.round(input.elevationMm || 0)),
    widthMm: Math.max(0, Math.round(input.widthMm || 0)),
    heightMm: Math.max(0, Math.round(input.heightMm || 0)),
    xMm: input.xMm != null && Number.isFinite(input.xMm) ? Math.round(input.xMm) : null,
    run: input.run?.trim() || "Room",
  }));

  const primaries = norm.map((input) => ({ input, ...primaryLayer(input) }));

  // Grid shelf planes: L1 on the floor, L2 on top of the bottom cabinets,
  // L3/L4 at the usual (most common) bottom height of their row.
  const bottomTops = primaries.filter((p) => p.layer === 1).map((p) => p.input.elevationMm + p.input.heightMm);
  const midElevs = primaries.filter((p) => p.layer === 3).map((p) => p.input.elevationMm);
  const topElevs = primaries.filter((p) => p.layer === 4).map((p) => p.input.elevationMm);
  const planeMm: Record<EasyLayerId, number> = {
    1: 0,
    2: mode(bottomTops) ?? 900,
    3: mode(midElevs) ?? 2140,
    4: mode(topElevs) ?? 2640,
  };
  // Keep planes strictly increasing even for unusual projects.
  planeMm[3] = Math.max(planeMm[3], planeMm[2] + 100);
  planeMm[4] = Math.max(planeMm[4], planeMm[3] + 100);
  const bandTop: Record<EasyLayerId, number> = {
    1: planeMm[2],
    2: planeMm[3],
    3: planeMm[4],
    4: Number.POSITIVE_INFINITY,
  };

  const assignments: EasyLayerAssignment[] = primaries.map(({ input, layer, reason }) => {
    const topMm = input.elevationMm + input.heightMm;
    const spansLayers = ([1, 2, 3, 4] as EasyLayerId[]).filter(
      (l) => input.elevationMm < bandTop[l] && topMm > planeMm[l],
    );
    return {
      id: input.id,
      name: input.name,
      run: input.run,
      layer,
      spansLayers: spansLayers.length ? spansLayers : [layer],
      isTallSpan: layer === 2 && input.elevationMm <= FLOOR_MAX_ELEV_MM && spansLayers.includes(1),
      elevationMm: input.elevationMm,
      topMm,
      xMm: input.xMm,
      widthMm: input.widthMm,
      heightMm: input.heightMm,
      reason,
    };
  });

  const byLayer: Record<EasyLayerId, EasyLayerAssignment[]> = { 1: [], 2: [], 3: [], 4: [] };
  for (const a of assignments) byLayer[a.layer].push(a);

  // Empty extension cells: a BOTTOM column with no EXTENSION cabinet above.
  const overlapMm = (a: EasyLayerAssignment, b: EasyLayerAssignment): number => {
    if (a.xMm === null || b.xMm === null) return 0;
    return Math.max(0, Math.min(a.xMm + a.widthMm, b.xMm + b.widthMm) - Math.max(a.xMm, b.xMm));
  };
  const usualMidMm = mode(midElevs);
  const emptyExtensionCells: EasyEmptyExtensionCell[] = [];
  for (const base of byLayer[1]) {
    if (base.xMm === null) continue;
    const minOverlap = Math.max(80, base.widthMm * 0.4);
    const sameColumn = assignments.filter(
      (a) => a.id !== base.id && a.run === base.run && overlapMm(base, a) >= minOverlap,
    );
    const hasExtension = sameColumn.some((a) => a.layer === 2 && a.topMm > base.topMm + 50);
    if (hasExtension) continue;
    const aboveElevs = sameColumn
      .filter((a) => (a.layer === 3 || a.layer === 4) && a.elevationMm > base.topMm)
      .map((a) => a.elevationMm);
    const yTopMm = aboveElevs.length
      ? Math.min(...aboveElevs)
      : (usualMidMm ?? Math.max(...assignments.filter((a) => a.layer === 2).map((a) => a.topMm), base.topMm + 1200));
    if (yTopMm - base.topMm < 150) continue; // MID row sits almost on the base — no empty space to show
    emptyExtensionCells.push({
      id: `empty-extension-${base.id}`,
      baseCabinetId: base.id,
      baseName: base.name,
      run: base.run,
      xMm: base.xMm,
      widthMm: base.widthMm,
      yBottomMm: base.topMm,
      yTopMm,
      label: "NOTHING / EMPTY",
    });
  }

  const layerInfo: EasyLayerInfo[] = ([1, 2, 3, 4] as EasyLayerId[]).map((layer) => {
    const list = byLayer[layer];
    const minElevationMm = list.length ? Math.min(...list.map((a) => a.elevationMm)) : null;
    const maxTopMm = list.length ? Math.max(...list.map((a) => a.topMm)) : null;
    return {
      layer,
      label: easyLayerMeta(layer).label,
      color: easyLayerMeta(layer).color,
      count: list.length,
      ids: list.map((a) => a.id),
      minElevationMm,
      maxTopMm,
      planeMm: planeMm[layer],
      rangeLabel:
        minElevationMm === null || maxTopMm === null ? "empty" : `${minElevationMm}–${maxTopMm} mm`,
    };
  });

  return {
    assignments,
    byLayer,
    counts: { 1: byLayer[1].length, 2: byLayer[2].length, 3: byLayer[3].length, 4: byLayer[4].length },
    emptyExtensionCells,
    layerInfo,
  };
}

/**
 * Adapt app cabinets (real cabinets or room-layout display clones).
 * Elevation/x/stack/run come from the drawing reference when present
 * (exact drawing values), else the 2D layout, else a display-only
 * inference for wall cabinets (1400 mm — layer reading only, never a
 * manufacturing dimension).
 */
export function easyLayerInputsFromCabinets(cabinets: Cabinet[]): EasyLayerInput[] {
  return cabinets.map((cab) => {
    const ref = cab.drawingRef;
    const elevationMm =
      ref?.elevationMm != null && Number.isFinite(ref.elevationMm)
        ? ref.elevationMm
        : cab.layout && Number.isFinite(cab.layout.y)
          ? cab.layout.y
          : cab.type === "wall" || cab.type === "openWall" || cab.type === "cornerWall"
            ? 1400
            : 0;
    const xMm =
      ref?.xPositionMm != null && Number.isFinite(ref.xPositionMm)
        ? ref.xPositionMm
        : cab.layout && Number.isFinite(cab.layout.x)
          ? cab.layout.x
          : null;
    return {
      id: cab.id,
      name: cab.name,
      type: cab.type,
      widthMm: cab.width,
      heightMm: cab.height,
      depthMm: cab.depth,
      elevationMm,
      xMm,
      run: ref?.wallLabel || cab.plan?.wallId || "Room",
      stackLevel: ref?.stackLevel ?? null,
    };
  });
}

/**
 * "INSIDE: …" contents text for the selected cabinet, in simple English,
 * from its real rows (drawers / shelves / doors) plus appliance words in
 * the name/notes (sink, oven, fridge…). Display only.
 */
export function easyInsideText(cab: Cabinet): string {
  const text = `${cab.name} ${cab.drawingRef?.translatedNotes ?? ""}`.toLowerCase();
  const parts: string[] = [];
  const appliance = /sink/.test(text)
    ? "SINK"
    : /oven/.test(text)
      ? "OVEN"
      : /microwave/.test(text)
        ? "MICROWAVE"
        : /fridge/.test(text)
          ? "FRIDGE"
          : /cooktop|hob/.test(text)
            ? "HOB / COOKTOP"
            : /dishwasher/.test(text)
              ? "DISHWASHER"
              : null;
  if (appliance) parts.push(appliance);

  let drawers = 0;
  let shelves = 0;
  let doors = 0;
  let glassDoors = 0;
  for (const row of cab.rows ?? []) {
    for (const col of row.columns ?? []) {
      drawers += (col.drawers ?? []).length;
      shelves += Math.max(0, col.shelves ?? 0);
      if (col.door) {
        doors += col.door.type === "double" || col.door.type === "sliding" ? 2 : 1;
        if (col.door.material === "glass") glassDoors += col.door.type === "double" ? 2 : 1;
      }
    }
  }
  if (/arch/.test(text) && (cab.layout?.y ?? cab.drawingRef?.elevationMm ?? 0) > 0) {
    parts.push("OPEN ARCH (no door)");
  }
  if (drawers > 0) parts.push(`${drawers} DRAWER${drawers === 1 ? "" : "S"}`);
  if (shelves > 0) parts.push(shelves === 1 ? "1 SHELF" : `${shelves} SHELVES`);
  if (glassDoors > 0) parts.push(`${glassDoors} GLASS DOOR${glassDoors === 1 ? "" : "S"}`);
  else if (doors > 0 && drawers === 0) parts.push(`${doors} DOOR${doors === 1 ? "" : "S"}`);
  if (parts.length === 0) parts.push(cab.hasFronts === false ? "OPEN / EMPTY" : "EMPTY");
  return `INSIDE: ${parts.join(" + ")}`;
}

/** Scene state passed to the Three.js viewer (see scene.setEasyGridLayers). */
export interface EasyGridSceneState {
  activeLayer: EasyLayerSelection;
  /** Choosing a layer: "hide" other layers completely (default) or "ghost". */
  isolateMode?: "hide" | "ghost";
  /** Extra vertical gap added per layer step (mm): L2 +1×, L3 +2×, L4 +3×. */
  separationMm: number;
  /** Cabinet id (as built in the scene) → primary layer. */
  layerByCabId: Record<string, EasyLayerId>;
  planes: Array<{ layer: EasyLayerId; label: string; color: string; yMm: number }>;
  /** Empty extension ghost boxes in room/scene coordinates (mm). */
  emptyCells: Array<{
    id: string;
    label: string;
    xMm: number;
    yMm: number;
    zMm: number;
    widthMm: number;
    heightMm: number;
    depthMm: number;
  }>;
}
