/**
 * Easy Mode "BUILD LAYERS" — top-view layer wizard (pure model, no React).
 *
 * The user builds the kitchen from the TOP, one layer at a time:
 *
 *   Step 1  BOTTOM     bottom cabinets on the floor plan
 *   Step 2  EXTENSION  tall cabinet growing up from the bottom — or NOTHING
 *   Step 3  MID        middle row above the bottom cabinets
 *   Step 4  TOP        top row
 *
 * then presses GENERATE 3D GRID and real cabinets are created in the project
 * at the exact plan x/z, rotation and elevation he placed.
 *
 * Coordinates (same convention as roomAssembly / scene plan):
 *   x = mm from the LEFT wall, increasing to the viewer's right when facing
 *       the BACK wall; z = mm from the BACK wall (z=0) toward the FRONT /
 *       open side (z=roomDepth). plan x/z is the footprint MIN corner.
 *   rotDeg = front direction: 0 front +z (toward front/open side, back-wall
 *       cabinets), 90 front +x (left-wall cabinets), 180 front -z (island /
 *       front cabinets facing the back wall), 270 front -x (right wall).
 *
 * DEPTH RULE (user's standing rule): the depth placed here is the cabinet
 * BOX depth (carcass depth), used directly as Cabinet.depth. It is NOT
 * overall depth — front + back are added by the app as usual. The UI says
 * "Depth = cabinet box depth" so there is no silent conversion.
 *
 * Generated cabinets are tagged drawingRef.importId = "layer-builder" so
 * regenerating replaces only those cabinets, never drawing/manual ones.
 * methodId stays null: the manufacturing method follows the active user
 * (Izzat / Mohammad) exactly like drawing-import cabinets.
 */
import type { Cabinet, CabinetType, RowSpec, Settings } from "../types";
import { DEFAULT_SETTINGS, makeCabinet, mkColumn, mkDoor, mkDrawer, uid } from "./defaults";
import {
  assignEasyLayers,
  easyLayerInputsFromCabinets,
  easyLayerMeta,
  type EasyLayerId,
} from "./easyLayers";
import {
  HISTORY_LIMIT,
  cloneSnapshot,
  emptyHistory,
  recordHistory,
  redoHistory,
  snapshotsEqual,
  undoHistory,
  type HistoryStacks,
} from "./projectHistory";


export type { EasyLayerId };

export const LAYER_BUILDER_IMPORT_ID = "layer-builder";
export const LAYER_BUILDER_RUN_ID = "layer-builder-run";
export const LAYER_BUILDER_RUN_NAME = "BUILD LAYERS (Top View)";

export type LayerBuilderKind = "doors" | "drawers" | "sink" | "tall" | "open" | "empty";
export type LayerBuilderMaterial = "fenix" | "oak" | "glass";
export type LayerBuilderRot = 0 | 90 | 180 | 270;

export interface LayerPlanItem {
  id: string;
  layer: EasyLayerId;
  kind: LayerBuilderKind;
  /** Footprint min corner, mm from left wall / back wall. */
  xMm: number;
  zMm: number;
  /** Cabinet width along its front (mm). */
  widthMm: number;
  /** Cabinet BOX depth (carcass depth, mm) — used directly, see header. */
  depthMm: number;
  /** Cabinet height (mm). Floor cabinets include the toe kick. */
  heightMm: number;
  rotDeg: LayerBuilderRot;
  material: LayerBuilderMaterial;
  /** Tall cabinet spanning BOTTOM → EXTENSION (elevation 0, full height). */
  span?: boolean;
  /** Exact elevation override (loaded cabinets keep their real elevation,
   *  e.g. B1 upper glass at 1790 in the TOP layer). Cleared when the user
   *  moves the item to another layer. */
  elevationMm?: number;
  /** Existing project cabinet this item was loaded from (position editing). */
  sourceCabinetId?: string;
  /** Display name (loaded cabinets keep theirs). */
  name?: string;
}

export interface LayerPlan {
  roomWidthMm: number;
  roomDepthMm: number;
  items: LayerPlanItem[];
}

export const LAYER_KIND_META: Array<{ id: LayerBuilderKind; label: string; help: string }> = [
  { id: "doors", label: "Doors", help: "Cabinet with doors" },
  { id: "drawers", label: "Drawers", help: "Cabinet with 3 drawers" },
  { id: "sink", label: "Sink", help: "Sink cabinet with doors" },
  { id: "tall", label: "Tall", help: "Tall cabinet, bottom → extension" },
  { id: "open", label: "Open shelves", help: "No doors, open shelves" },
  { id: "empty", label: "Empty / Nothing", help: "Mark empty space — no cabinet" },
];

export const LAYER_MATERIAL_META: Array<{ id: LayerBuilderMaterial; label: string; color: string }> = [
  { id: "fenix", label: "FENIX white", color: "#f2efe9" },
  { id: "oak", label: "Oak", color: "#b07a45" },
  { id: "glass", label: "Glass", color: "#b9cdd6" },
];

export function layerMaterialColor(material: LayerBuilderMaterial): string {
  return LAYER_MATERIAL_META.find((m) => m.id === material)?.color ?? "#f2efe9";
}

/** Default elevation (bottom of cabinet above floor) for a layer/kind. */
export function layerElevationMm(layer: EasyLayerId, kind: LayerBuilderKind, span?: boolean): number {
  if (kind === "tall" && span !== false) return 0; // tall grows from the floor
  switch (layer) {
    case 1:
      return 0;
    case 2:
      return 870; // sits on top of the bottom layer
    case 3:
      return 2140;
    case 4:
      return 2640;
  }
}

/** Default cabinet height per layer/kind (floor heights include kick). */
export function layerDefaultHeightMm(layer: EasyLayerId, kind: LayerBuilderKind, span?: boolean): number {
  if (kind === "tall") return span === false ? 1270 : 2140; // to 214 cm
  switch (layer) {
    case 1:
      return 870; // 77 box + 10 kick
    case 2:
      return 1270; // 87 → 214
    case 3:
      return 500; // 214 → 264
    case 4:
      return 710; // 264 → 335
  }
}

/** Default BOX depth per layer/kind (carcass depth, used directly). */
export function layerDefaultDepthMm(layer: EasyLayerId, kind: LayerBuilderKind): number {
  if (kind === "tall" || layer === 1) return 600;
  if (layer === 2) return 350;
  return 350; // mid/top oak row; user can edit to 600 for deep top row
}

export function emptyLayerPlan(roomWidthMm = 5400, roomDepthMm = 4600): LayerPlan {
  return { roomWidthMm, roomDepthMm, items: [] };
}

export function snapMm(value: number, snap: boolean, stepMm = 50): number {
  if (!snap) return Math.round(value);
  return Math.round(value / stepMm) * stepMm;
}

/** Footprint size on the floor plan (width/depth swap when rotated 90/270). */
export function itemFootprint(item: Pick<LayerPlanItem, "widthMm" | "depthMm" | "rotDeg">): {
  wMm: number;
  dMm: number;
} {
  const side = item.rotDeg === 90 || item.rotDeg === 270;
  return side ? { wMm: item.depthMm, dMm: item.widthMm } : { wMm: item.widthMm, dMm: item.depthMm };
}

export function clampItemToRoom(plan: LayerPlan, item: LayerPlanItem): LayerPlanItem {
  const fp = itemFootprint(item);
  return {
    ...item,
    xMm: Math.max(0, Math.min(Math.max(0, plan.roomWidthMm - fp.wMm), Math.round(item.xMm))),
    zMm: Math.max(0, Math.min(Math.max(0, plan.roomDepthMm - fp.dMm), Math.round(item.zMm))),
  };
}

export function makePlanItem(
  plan: LayerPlan,
  layer: EasyLayerId,
  kind: LayerBuilderKind,
  widthMm: number,
  centerXMm: number,
  centerZMm: number,
  opts: { material?: LayerBuilderMaterial; rotDeg?: LayerBuilderRot; snap?: boolean } = {},
): LayerPlanItem {
  const rotDeg = opts.rotDeg ?? 0;
  const depthMm = layerDefaultDepthMm(layer, kind);
  const fp = itemFootprint({ widthMm, depthMm, rotDeg });
  const snap = opts.snap !== false;
  const item: LayerPlanItem = {
    id: uid(),
    layer,
    kind,
    widthMm,
    depthMm,
    heightMm: layerDefaultHeightMm(layer, kind, kind === "tall"),
    xMm: snapMm(centerXMm - fp.wMm / 2, snap),
    zMm: snapMm(centerZMm - fp.dMm / 2, snap),
    rotDeg,
    material: opts.material ?? (layer === 3 ? "oak" : "fenix"),
    ...(kind === "tall" ? { span: true } : {}),
  };
  return clampItemToRoom(plan, item);
}

export function rotatePlanItem(plan: LayerPlan, item: LayerPlanItem): LayerPlanItem {
  const fp = itemFootprint(item);
  const cx = item.xMm + fp.wMm / 2;
  const cz = item.zMm + fp.dMm / 2;
  const rotDeg = (((item.rotDeg + 90) % 360) as LayerBuilderRot);
  const nextFp = itemFootprint({ ...item, rotDeg });
  return clampItemToRoom(plan, {
    ...item,
    rotDeg,
    xMm: Math.round(cx - nextFp.wMm / 2),
    zMm: Math.round(cz - nextFp.dMm / 2),
  });
}

export function itemElevationMm(item: LayerPlanItem): number {
  if (item.elevationMm != null && Number.isFinite(item.elevationMm)) return Math.round(item.elevationMm);
  return layerElevationMm(item.layer, item.kind, item.span);
}

export function itemTopMm(item: LayerPlanItem): number {
  return itemElevationMm(item) + item.heightMm;
}

/**
 * Overlap warning (never blocks): two real cabinets whose footprints AND
 * height ranges overlap. Empty markers never overlap. A tall span cabinet
 * overlaps a bottom cabinet in the same footprint — that IS a real clash.
 */
export function overlappingItemIds(plan: LayerPlan): Set<string> {
  const bad = new Set<string>();
  const real = plan.items.filter((i) => i.kind !== "empty");
  for (let a = 0; a < real.length; a++) {
    for (let b = a + 1; b < real.length; b++) {
      const A = real[a];
      const B = real[b];
      const fa = itemFootprint(A);
      const fb = itemFootprint(B);
      const footOverlap =
        A.xMm < B.xMm + fb.wMm && B.xMm < A.xMm + fa.wMm && A.zMm < B.zMm + fb.dMm && B.zMm < A.zMm + fa.dMm;
      if (!footOverlap) continue;
      const heightOverlap = itemElevationMm(A) < itemTopMm(B) && itemElevationMm(B) < itemTopMm(A);
      if (heightOverlap) {
        bad.add(A.id);
        bad.add(B.id);
      }
    }
  }
  return bad;
}

/**
 * Dashed NOTHING cells for the EXTENSION step: every bottom cabinet column
 * with no extension/tall cabinet above it (and no explicit empty marker).
 */
export function emptyExtensionGhosts(plan: LayerPlan): Array<{
  id: string;
  xMm: number;
  zMm: number;
  wMm: number;
  dMm: number;
  rotDeg: LayerBuilderRot;
}> {
  const ghosts: Array<{ id: string; xMm: number; zMm: number; wMm: number; dMm: number; rotDeg: LayerBuilderRot }> = [];
  const above = plan.items.filter((i) => i.layer === 2 || (i.kind === "tall" && i.span !== false));
  for (const base of plan.items) {
    if (base.layer !== 1 || base.kind === "empty" || base.kind === "tall") continue;
    const fb = itemFootprint(base);
    const covered = above.some((i) => {
      const fi = itemFootprint(i);
      const ox = Math.min(base.xMm + fb.wMm, i.xMm + fi.wMm) - Math.max(base.xMm, i.xMm);
      const oz = Math.min(base.zMm + fb.dMm, i.zMm + fi.dMm) - Math.max(base.zMm, i.zMm);
      return ox > fb.wMm * 0.4 && oz > fb.dMm * 0.4;
    });
    if (!covered) {
      ghosts.push({ id: `ghost-${base.id}`, xMm: base.xMm, zMm: base.zMm, wMm: fb.wMm, dMm: fb.dMm, rotDeg: base.rotDeg });
    }
  }
  return ghosts;
}

export function planCounts(plan: LayerPlan): Record<EasyLayerId, number> {
  const counts: Record<EasyLayerId, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const item of plan.items) if (item.kind !== "empty") counts[item.layer] += 1;
  return counts;
}

/* ================= generate real cabinets ================= */

export interface LayerCabinetSpec {
  itemId: string;
  layer: EasyLayerId;
  kind: Exclude<LayerBuilderKind, "empty">;
  name: string;
  cabinetType: CabinetType;
  widthMm: number;
  heightMm: number;
  /** BOX depth (carcass) — Cabinet.depth directly. */
  depthMm: number;
  elevationMm: number;
  xMm: number;
  zMm: number;
  rotDeg: LayerBuilderRot;
  material: LayerBuilderMaterial;
  span: boolean;
  kickMm: number;
}

const KIND_LABEL: Record<LayerBuilderKind, string> = {
  doors: "Doors",
  drawers: "Drawers",
  sink: "Sink",
  tall: "Tall",
  open: "Open shelves",
  empty: "Empty",
};

export function generateCabinetSpecs(plan: LayerPlan): LayerCabinetSpec[] {
  const perLayerIndex: Record<EasyLayerId, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  const specs: LayerCabinetSpec[] = [];
  const ordered = [...plan.items]
    .filter((i) => i.kind !== "empty")
    .sort((a, b) => a.layer - b.layer || a.zMm - b.zMm || a.xMm - b.xMm);
  for (const item of ordered) {
    perLayerIndex[item.layer] += 1;
    const elevationMm = itemElevationMm(item);
    const cabinetType: CabinetType =
      item.kind === "sink"
        ? "sinkBase"
        : item.kind === "tall"
          ? "tall"
          : item.kind === "open"
            ? item.layer === 1
              ? "custom"
              : "openWall"
            : item.layer === 1 || item.layer === 2
              ? "base"
              : "wall";
    specs.push({
      itemId: item.id,
      layer: item.layer,
      kind: item.kind as Exclude<LayerBuilderKind, "empty">,
      name:
        item.name?.trim() ||
        `L${item.layer} ${easyLayerMeta(item.layer).short} ${KIND_LABEL[item.kind]} ${Math.round(item.widthMm / 10)} (${perLayerIndex[item.layer]})`,
      cabinetType,
      widthMm: Math.round(item.widthMm),
      heightMm: Math.round(item.heightMm),
      depthMm: Math.round(item.depthMm),
      elevationMm,
      xMm: Math.round(item.xMm),
      zMm: Math.round(item.zMm),
      rotDeg: item.rotDeg,
      material: item.material,
      span: item.kind === "tall" && item.span !== false,
      kickMm: elevationMm === 0 ? 100 : 0,
    });
  }
  return specs;
}

function rowsForSpec(spec: LayerCabinetSpec): RowSpec[] {
  const bodyH = Math.max(80, spec.heightMm - spec.kickMm);
  const doorMaterial = spec.material === "glass" ? "glass" : "mdf";
  const doorFinish = spec.material === "oak" ? "oak" : "white";
  const door = (liftUp = false) =>
    mkDoor(spec.widthMm > 500 ? "double" : "single", {
      material: doorMaterial,
      finish: doorFinish,
      ...(liftUp ? { liftUp: true } : {}),
    });
  const row = (h: number, col: ReturnType<typeof mkColumn>): RowSpec => ({ id: uid(), h, columns: [col] });
  switch (spec.kind) {
    case "drawers": {
      const top = Math.round(bodyH * 0.24);
      const mid = Math.round(bodyH * 0.34);
      const heights = [top, mid, bodyH - top - mid];
      return [row(bodyH, mkColumn({ drawers: heights.map((h) => mkDrawer(h, { frontMdf: true })) }))];
    }
    case "sink":
      return [row(bodyH, mkColumn({ door: door() }))];
    case "tall":
      return [row(bodyH, mkColumn({ shelves: 3, door: door() }))];
    case "open":
      return [row(bodyH, mkColumn({ shelves: spec.layer === 1 ? 1 : 2 }))];
    case "doors":
    default:
      // Mid/top door cabinets are lift-up flaps, like the drawing kitchen.
      return [row(bodyH, mkColumn({ shelves: 1, door: door(spec.layer >= 3) }))];
  }
}

/**
 * Build real project cabinets from the plan. Depth is the BOX depth the
 * user placed (carcass depth, his manual-depth rule) — no conversion.
 * methodId = null so the method follows the active user.
 */
export function buildCabinetsFromPlan(plan: LayerPlan, settings: Settings = DEFAULT_SETTINGS): Cabinet[] {
  return generateCabinetSpecs(plan).map((spec) => {
    const fresh = makeCabinet(spec.cabinetType, spec.widthMm, spec.heightMm, spec.depthMm, spec.name, settings, {
      hasToeKick: spec.kickMm > 0,
      kickHeight: spec.kickMm,
    });
    const hasFronts = spec.kind !== "open";
    const cab: Cabinet = {
      ...fresh,
      id: `${LAYER_BUILDER_IMPORT_ID}-${spec.itemId}`,
      qty: 1,
      isKitchen: true,
      hasFronts,
      hasBack: true,
      methodId: null,
      boxType:
        spec.kind === "sink" ? "sink" : spec.layer >= 3 || spec.kind === "open" ? "top" : "bottom",
      rows: rowsForSpec(spec),
      layout: { x: spec.xMm, y: spec.elevationMm },
      plan: {
        x: spec.xMm,
        z: spec.zMm,
        rotDeg: spec.rotDeg,
        wallId: `${easyLayerMeta(spec.layer).label} · BUILD LAYERS`,
      },
      roomFinishColor: layerMaterialColor(spec.material),
      roomFinishScope: "fronts",
      drawingRef: {
        importId: LAYER_BUILDER_IMPORT_ID,
        drawingCabId: spec.itemId,
        pageIds: [],
        translatedNotes:
          `BUILD LAYERS top view · ${easyLayerMeta(spec.layer).label} · ${KIND_LABEL[spec.kind]} · ` +
          `${spec.material} · front ${spec.rotDeg}° · elevation ${spec.elevationMm}mm · ` +
          `depth = cabinet box depth ${spec.depthMm}mm${spec.span ? " · tall span bottom→extension" : ""}`,
        generatedAt: Date.now(),
        wallLabel: `${easyLayerMeta(spec.layer).label} · BUILD LAYERS`,
        xPositionMm: spec.xMm,
        elevationMm: spec.elevationMm,
        stackLevel: spec.layer - 1,
        criticalWarnings: [],
        criticalOverride: null,
      },
    };
    return cab;
  });
}

export function isLayerBuilderCabinet(cab: Cabinet): boolean {
  return cab.drawingRef?.importId === LAYER_BUILDER_IMPORT_ID;
}

export type LayerGenerateMode = "add" | "replace-layer" | "replace-all";

/**
 * Merge generated cabinets into the project without duplicates:
 * - add: keep everything; a generated cabinet with the same id replaces
 *   its previous version (regenerating the same plan never duplicates).
 * - replace-layer: remove ALL previous layer-builder cabinets, keep the
 *   rest (drawing/manual cabinets untouched), add the new set.
 * - replace-all: the plan becomes the whole project.
 */
export function mergeGeneratedCabinets(
  existing: Cabinet[],
  generated: Cabinet[],
  mode: LayerGenerateMode,
): Cabinet[] {
  if (mode === "replace-all") return [...generated];
  const generatedIds = new Set(generated.map((c) => c.id));
  const kept = existing.filter((c) => {
    if (generatedIds.has(c.id)) return false;
    if (mode === "replace-layer" && isLayerBuilderCabinet(c)) return false;
    return true;
  });
  return [...kept, ...generated];
}

/* ================= load existing cabinets into the plan ================= */

function inferKind(cab: Cabinet, layer: EasyLayerId): LayerBuilderKind {
  const text = cab.name.toLowerCase();
  if (/sink/.test(text) || cab.type === "sinkBase") return "sink";
  if (cab.type === "tall" || cab.type === "fridgeHousing" || (layer === 2 && (cab.layout?.y ?? cab.drawingRef?.elevationMm ?? 0) <= 150)) {
    return "tall";
  }
  let drawers = 0;
  let doors = 0;
  for (const row of cab.rows ?? []) {
    for (const col of row.columns ?? []) {
      drawers += (col.drawers ?? []).length;
      if (col.door) doors += 1;
    }
  }
  if (drawers > 0 && doors === 0) return "drawers";
  if (doors === 0 && cab.hasFronts === false) return "open";
  return "doors";
}

function inferMaterial(cab: Cabinet): LayerBuilderMaterial {
  for (const row of cab.rows ?? []) {
    for (const col of row.columns ?? []) {
      if (col.door?.material === "glass") return "glass";
      if (col.door?.finish === "oak") return "oak";
    }
  }
  const color = (cab.roomFinishColor ?? "").toLowerCase();
  if (color === "#b07a45" || /oak/.test(cab.name.toLowerCase())) return "oak";
  if (/glass/.test(cab.name.toLowerCase())) return "glass";
  return "fenix";
}

/**
 * Load existing project cabinets into layer top views for viewing/editing
 * positions. Cabinets with plan x/z keep their exact position; drawing
 * cabinets without a plan are placed by wall label (A1/right wall rot 270,
 * B1/glass/left wall rot 90, island rot 180, else back wall rot 0) using
 * their exact drawing x. Layer comes from the same easyLayers rule as the
 * 3D grid, so counts match (master 45 → 12/6/13/14).
 */
export function planFromCabinets(
  cabinets: Cabinet[],
  roomWidthMm?: number,
  roomDepthMm?: number,
): LayerPlan {
  const layerResult = assignEasyLayers(easyLayerInputsFromCabinets(cabinets));
  const layerById = new Map(layerResult.assignments.map((a) => [a.id, a.layer]));

  // Estimate room size from drawing extents when not given.
  let estW = roomWidthMm ?? 0;
  let estD = roomDepthMm ?? 0;
  for (const cab of cabinets) {
    const wall = (cab.drawingRef?.wallLabel ?? "").toLowerCase();
    const x = cab.drawingRef?.xPositionMm ?? 0;
    if (/island/.test(wall)) estW = Math.max(estW, x + cab.width + 1200);
    else if (/a1|right|tall wall|appliance/.test(wall) || /b1|glass|left/.test(wall)) {
      estD = Math.max(estD, x + cab.width + 600);
    } else {
      estW = Math.max(estW, x + cab.width);
    }
    if (cab.plan) {
      const fp = itemFootprint({ widthMm: cab.width, depthMm: cab.depth, rotDeg: (cab.plan.rotDeg ?? 0) as LayerBuilderRot });
      estW = Math.max(estW, cab.plan.x + fp.wMm);
      estD = Math.max(estD, cab.plan.z + fp.dMm);
    }
  }
  const plan: LayerPlan = {
    roomWidthMm: Math.max(2400, Math.round(estW || 5400)),
    roomDepthMm: Math.max(2400, Math.round(estD || 4600)),
    items: [],
  };

  const fallbackCursor: Record<EasyLayerId, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const cab of cabinets) {
    const layer = layerById.get(cab.id) ?? 1;
    const kind = inferKind(cab, layer);
    const elevation = cab.drawingRef?.elevationMm ?? cab.layout?.y ?? 0;
    let xMm: number;
    let zMm: number;
    let rotDeg: LayerBuilderRot;
    if (cab.plan && Number.isFinite(cab.plan.x) && Number.isFinite(cab.plan.z)) {
      xMm = cab.plan.x;
      zMm = cab.plan.z;
      rotDeg = (((cab.plan.rotDeg ?? 0) % 360) as LayerBuilderRot);
    } else {
      const wall = (cab.drawingRef?.wallLabel ?? "").toLowerCase();
      const along = cab.drawingRef?.xPositionMm ?? fallbackCursor[layer];
      if (/island/.test(wall)) {
        rotDeg = 180;
        xMm = along + 600;
        zMm = Math.max(0, plan.roomDepthMm - cab.depth - 1000);
      } else if (/b1|glass|left/.test(wall)) {
        rotDeg = 90;
        xMm = 0;
        zMm = along + 600;
      } else if (/a1|right|tall wall|appliance/.test(wall)) {
        rotDeg = 270;
        xMm = Math.max(0, plan.roomWidthMm - cab.depth);
        zMm = along + 600;
      } else {
        rotDeg = 0;
        xMm = along;
        zMm = 0;
      }
      fallbackCursor[layer] = along + cab.width;
    }
    const item: LayerPlanItem = {
      id: cab.id.includes("#") ? cab.id.split("#")[0] : cab.id,
      layer,
      kind,
      xMm: Math.round(xMm),
      zMm: Math.round(zMm),
      widthMm: cab.width,
      depthMm: cab.depth,
      heightMm: cab.height,
      rotDeg,
      material: inferMaterial(cab),
      ...(kind === "tall" ? { span: elevation <= 150 } : {}),
      elevationMm: Math.round(elevation),
      sourceCabinetId: cab.id.includes("#") ? cab.id.split("#")[0] : cab.id,
      name: cab.name,
    };
    plan.items.push(clampItemToRoom(plan, item));
  }
  return plan;
}

/**
 * Save edited positions back onto the source cabinets (plan/layout +
 * drawing elevation/x). Dimensions and construction are NOT touched, so
 * drawing cabinets keep their exact detail — only where they stand moves.
 */
export function applyPlanPositionsToCabinets(cabinets: Cabinet[], plan: LayerPlan): Cabinet[] {
  const bySource = new Map(
    plan.items.filter((i) => i.sourceCabinetId).map((i) => [i.sourceCabinetId as string, i]),
  );
  return cabinets.map((cab) => {
    const item = bySource.get(cab.id);
    if (!item) return cab;
    return {
      ...cab,
      layout: { x: Math.round(item.xMm), y: itemElevationMm(item) },
      plan: {
        ...(cab.plan ?? { x: 0, z: 0 }),
        x: Math.round(item.xMm),
        z: Math.round(item.zMm),
        rotDeg: item.rotDeg,
      },
      ...(cab.drawingRef
        ? {
            drawingRef: {
              ...cab.drawingRef,
              xPositionMm: Math.round(item.xMm),
              elevationMm: itemElevationMm(item),
              stackLevel: item.layer - 1,
            },
          }
        : {}),
    };
  });
}

/* ------------------------------------------------------------------ */
/* BUILD LAYERS plan undo/redo (local, before GENERATE)                */
/* The plan is not project state until GENERATE / Save positions,     */
/* which are project-undoable through the central history in App.     */
/* ------------------------------------------------------------------ */

export type LayerPlanHistory = HistoryStacks<LayerPlan>;

export function emptyLayerPlanHistory(): LayerPlanHistory {
  return emptyHistory<LayerPlan>();
}

/**
 * Record a plan mutation. `planBefore` is cloned so later in-place edits
 * can never corrupt the entry. No-op mutations (identical plan) record
 * nothing and keep the redo branch.
 */
export function recordLayerPlanHistory(
  history: LayerPlanHistory,
  planBefore: LayerPlan,
  planAfter: LayerPlan,
  label: string,
): LayerPlanHistory {
  if (snapshotsEqual(planBefore, planAfter)) return history;
  return recordHistory(history, cloneSnapshot(planBefore), label, HISTORY_LIMIT);
}

export interface LayerPlanHistoryStep {
  history: LayerPlanHistory;
  plan: LayerPlan;
  label: string;
}

export function undoLayerPlan(
  history: LayerPlanHistory,
  currentPlan: LayerPlan,
): LayerPlanHistoryStep | null {
  const step = undoHistory(history, cloneSnapshot(currentPlan), HISTORY_LIMIT);
  if (!step) return null;
  return { history: step.stacks, plan: cloneSnapshot(step.snapshot), label: step.label };
}

export function redoLayerPlan(
  history: LayerPlanHistory,
  currentPlan: LayerPlan,
): LayerPlanHistoryStep | null {
  const step = redoHistory(history, cloneSnapshot(currentPlan), HISTORY_LIMIT);
  if (!step) return null;
  return { history: step.stacks, plan: cloneSnapshot(step.snapshot), label: step.label };
}
