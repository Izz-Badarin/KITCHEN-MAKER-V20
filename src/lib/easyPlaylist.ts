/**
 * Easy Mode "Khazana playlist" — pure logic (no React, no Three.js).
 *
 * One deterministic, side-effect-free module behind the playlist-style
 * features the Easy wizard UI drives:
 *   - auto filler pieces for the leftover gap in a run
 *   - corner-unit specs (90° and non-90°, column cutout, warnings)
 *   - accessories catalog (handles, legs, soft-close hinges, pull-out
 *     basket, LED lighting, cutlery tray) with price defaults + apply list
 *   - quote pricing (per unit by type, per sheet by material, accessories,
 *     company branding, totals, currency)
 *   - dimension chains (segments from placements)
 *   - scene list (add / rename / reorder / duplicate) + doors-opening
 *     sequence timing
 *   - export helpers (OBJ text from boxes, simple DXF plan lines)
 *   - validation warnings (gap, overlap, corner angle, curve hinge)
 *
 * Conventions (same as easyWizard / layerBuilder):
 *   - All dimensions are whole millimetres. Cabinet depth is the CARCASS
 *     (box) depth, never overall depth; nothing here adds/subtracts a front
 *     or a back.
 *   - Plan x/z is the footprint MIN corner: x from the left wall, z from
 *     the back wall. rotDeg is the front direction (0 = +z, 90 = +x,
 *     180 = -z, 270 = -x); at 90/270 the footprint width/depth swap.
 *   - elevationMm is the bottom of the unit above the floor.
 *   - Deterministic: no Date, no Math.random, no uid(). Scene ids are
 *     derived from the ids already in the list, so the same input always
 *     produces byte-identical output (safe for tests and undo snapshots).
 *   - Prices are plain numbers in the chosen currency, rounded to 2dp at
 *     line level. Defaults are starting points for the UI to edit — they
 *     are never presented as a real supplier price.
 */
import type { Cabinet, CabinetHandleFinish, CabinetHandleStyle, CabinetType } from "../types";
import type { EasyScene } from "./easyWizard";
import type { LayerPlanItem } from "./layerBuilder";

/* ================= shared placement shape ================= */

/**
 * The one placement shape every function here speaks. It is a flattened,
 * UI-friendly view of a Cabinet (see placementsFromCabinets) or a
 * LayerPlanItem (see placementsFromLayerPlan); the UI can also build it
 * directly from drag state.
 */
export interface PlaylistPlacement {
  id: string;
  name?: string;
  /** CabinetType string ("base", "wall", "tall", "cornerBase", …) or free text. */
  type?: string;
  /** Footprint min corner, mm from left wall / back wall. */
  xMm: number;
  zMm?: number;
  /** Width along the unit's front (mm). */
  widthMm: number;
  /** Carcass (box) depth, mm. */
  depthMm?: number;
  heightMm?: number;
  /** Bottom of the unit above the floor (mm). */
  elevationMm?: number;
  rotDeg?: number;
  /** Wall / run label the unit belongs to ("A2 Window Wall", "Island", …). */
  run?: string;
  /** Easy layer 1-4 when known (Bottom / Extension / Mid / Top). */
  layer?: number;
  qty?: number;
  /** Front shape for curve-hinge validation. */
  shape?: "straight" | "rounded" | "half-circle";
  doorCount?: number;
  drawerCount?: number;
  /** Material id for sheet pricing ("plywood", "mdf-oak", …). */
  materialId?: string;
  hasToeKick?: boolean;
}

const roundMm = (v: number): number => Math.round(Number.isFinite(v) ? v : 0);
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const money = (v: number): number => Math.round((Number.isFinite(v) ? v : 0) * 100) / 100;

/** Footprint size on the plan (width/depth swap at rotDeg 90/270). */
export function placementFootprint(p: Pick<PlaylistPlacement, "widthMm" | "depthMm" | "rotDeg">): {
  wMm: number;
  dMm: number;
} {
  const side = p.rotDeg === 90 || p.rotDeg === 270;
  const w = Math.max(0, roundMm(p.widthMm));
  const d = Math.max(0, roundMm(p.depthMm ?? 0));
  return side ? { wMm: d, dMm: w } : { wMm: w, dMm: d };
}

/** Flatten real project cabinets into placements (plan → layout → sequential). */
export function placementsFromCabinets(cabinets: Cabinet[]): PlaylistPlacement[] {
  let cursorX = 0;
  return cabinets.map((cab) => {
    let doors = 0;
    let drawers = 0;
    for (const row of cab.rows ?? []) {
      for (const col of row.columns ?? []) {
        drawers += (col.drawers ?? []).length;
        if (col.door) doors += col.door.type === "double" || col.door.type === "sliding" ? 2 : 1;
      }
    }
    const xMm = roundMm(cab.plan?.x ?? cab.layout?.x ?? cursorX);
    cursorX = Math.max(cursorX, xMm + roundMm(cab.width));
    return {
      id: cab.id,
      name: cab.name,
      type: cab.type,
      xMm,
      zMm: roundMm(cab.plan?.z ?? 0),
      widthMm: roundMm(cab.width),
      depthMm: roundMm(cab.depth),
      heightMm: roundMm(cab.height),
      elevationMm: roundMm(cab.layout?.y ?? cab.drawingRef?.elevationMm ?? 0),
      rotDeg: cab.plan?.rotDeg ?? 0,
      run: cab.plan?.wallId ?? cab.drawingRef?.wallLabel ?? undefined,
      qty: Math.max(1, cab.qty || 1),
      doorCount: doors,
      drawerCount: drawers,
      materialId: cab.matId ?? undefined,
      hasToeKick: cab.hasToeKick,
    };
  });
}

/** Flatten BUILD LAYERS plan items into placements (skips "empty" markers). */
export function placementsFromLayerPlan(items: LayerPlanItem[]): PlaylistPlacement[] {
  return items
    .filter((item) => item.kind !== "empty")
    .map((item) => ({
      id: item.id,
      name: item.name,
      type: item.kind === "tall" ? "tall" : item.kind === "sink" ? "sinkBase" : item.kind === "open" ? "openWall" : "base",
      xMm: roundMm(item.xMm),
      zMm: roundMm(item.zMm),
      widthMm: roundMm(item.widthMm),
      depthMm: roundMm(item.depthMm),
      heightMm: roundMm(item.heightMm),
      elevationMm: roundMm(item.elevationMm ?? 0),
      rotDeg: item.rotDeg,
      layer: item.layer,
      doorCount: item.kind === "doors" || item.kind === "sink" || item.kind === "tall" ? 2 : 0,
      drawerCount: item.kind === "drawers" ? 3 : 0,
    }));
}

/* ================= 1. auto filler pieces ================= */

export const FILLER_DEFAULTS = { minMm: 20, maxMm: 120 } as const;

export type FillerPlacementMode = "split-ends" | "start" | "end" | "between";
export type FillerStatus = "exact" | "filler" | "too-small" | "too-wide" | "overfull";

export interface FillerPiece {
  /** 0-based order along the run. */
  index: number;
  widthMm: number;
  /** Left edge of the filler along the run (mm from run start). */
  xMm: number;
  position: "start" | "end" | "between";
  /** For "between": index of the unit this filler sits after. */
  afterUnitIndex?: number;
}

export interface RunFillerPlan {
  runLengthMm: number;
  unitsTotalMm: number;
  /** runLength - unitsTotal. Negative = units do not fit. */
  leftoverMm: number;
  status: FillerStatus;
  fillers: FillerPiece[];
  /** Left edge of each unit once fillers are placed (same order as input). */
  unitXMm: number[];
  minFillerMm: number;
  maxFillerMm: number;
  warnings: string[];
}

/**
 * Split one gap into filler widths inside [minMm, maxMm] when possible.
 * A gap under the minimum returns [] (too small to cut/fix a strip);
 * a gap over the maximum is split into equal pieces (last absorbs the
 * rounding) so the widths always sum to the gap exactly.
 */
export function fillerWidthsForGap(gapMm: number, minMm: number = FILLER_DEFAULTS.minMm, maxMm: number = FILLER_DEFAULTS.maxMm): number[] {
  const gap = roundMm(gapMm);
  const min = Math.max(1, roundMm(minMm));
  const max = Math.max(min, roundMm(maxMm));
  if (gap < min) return [];
  const count = Math.max(1, Math.ceil(gap / max));
  const base = Math.floor(gap / count);
  const widths = Array.from({ length: count }, () => base);
  widths[count - 1] += gap - base * count;
  return widths;
}

/**
 * Plan filler pieces for the leftover gap in a run.
 *
 *   planRunFillers({ runLengthMm: 3600, unitWidthsMm: [900, 900, 900, 800] })
 *   → leftover 100, split-ends → two 50 mm fillers at x 0 and x 3550,
 *     units shifted to start at x 50.
 *
 * Statuses: exact (no gap), filler (gap covered), too-small (gap < min —
 * trim a unit or accept a shadow gap, no strip is invented), too-wide
 * (gap > max — strips are still planned, but a missing unit is likely),
 * overfull (units wider than the run — no fillers, shrink something).
 */
export function planRunFillers(input: {
  runLengthMm: number;
  unitWidthsMm: number[];
  minFillerMm?: number;
  maxFillerMm?: number;
  mode?: FillerPlacementMode;
}): RunFillerPlan {
  const runLengthMm = Math.max(0, roundMm(input.runLengthMm));
  const widths = input.unitWidthsMm.map((w) => Math.max(0, roundMm(w)));
  const unitsTotalMm = widths.reduce((s, w) => s + w, 0);
  const leftoverMm = runLengthMm - unitsTotalMm;
  const minFillerMm = Math.max(1, roundMm(input.minFillerMm ?? FILLER_DEFAULTS.minMm));
  const maxFillerMm = Math.max(minFillerMm, roundMm(input.maxFillerMm ?? FILLER_DEFAULTS.maxMm));
  const mode = input.mode ?? "split-ends";
  const warnings: string[] = [];
  const sequentialX = (startX: number): number[] => {
    const xs: number[] = [];
    let x = startX;
    for (const w of widths) { xs.push(x); x += w; }
    return xs;
  };

  if (leftoverMm < 0) {
    warnings.push(`Units are ${-leftoverMm} mm wider than the ${runLengthMm} mm run — shrink a unit, no filler can fix this.`);
    return { runLengthMm, unitsTotalMm, leftoverMm, status: "overfull", fillers: [], unitXMm: sequentialX(0), minFillerMm, maxFillerMm, warnings };
  }
  if (leftoverMm === 0) {
    return { runLengthMm, unitsTotalMm, leftoverMm, status: "exact", fillers: [], unitXMm: sequentialX(0), minFillerMm, maxFillerMm, warnings };
  }
  if (leftoverMm < minFillerMm) {
    warnings.push(`Leftover gap is ${leftoverMm} mm, under the ${minFillerMm} mm minimum filler — leave a shadow gap or widen a unit by ${leftoverMm} mm.`);
    return { runLengthMm, unitsTotalMm, leftoverMm, status: "too-small", fillers: [], unitXMm: sequentialX(0), minFillerMm, maxFillerMm, warnings };
  }

  const status: FillerStatus = leftoverMm > maxFillerMm ? "too-wide" : "filler";
  if (status === "too-wide") {
    warnings.push(`Leftover gap is ${leftoverMm} mm, over the ${maxFillerMm} mm maximum filler — check for a missing unit before cutting wide fillers.`);
  }

  const fillers: FillerPiece[] = [];
  let unitXMm: number[];
  const push = (widthMm: number, xMm: number, position: FillerPiece["position"], afterUnitIndex?: number) =>
    fillers.push({ index: fillers.length, widthMm, xMm, position, ...(afterUnitIndex === undefined ? {} : { afterUnitIndex }) });

  if (mode === "between" && widths.length > 1) {
    // Spread the gap over the joints between units.
    const joints = widths.length - 1;
    const per = Math.floor(leftoverMm / joints);
    const jointWidths = Array.from({ length: joints }, () => per);
    jointWidths[joints - 1] += leftoverMm - per * joints;
    unitXMm = [];
    let x = 0;
    widths.forEach((w, i) => {
      unitXMm.push(x);
      x += w;
      if (i < joints) {
        for (const fw of fillerWidthsForGap(jointWidths[i], minFillerMm, maxFillerMm)) { push(fw, x, "between", i); x += fw; }
        if (jointWidths[i] > 0 && jointWidths[i] < minFillerMm) {
          warnings.push(`Joint after unit ${i + 1} is ${jointWidths[i]} mm, under the ${minFillerMm} mm minimum filler.`);
          x += jointWidths[i];
        }
      }
    });
  } else if (mode === "start") {
    let x = 0;
    for (const fw of fillerWidthsForGap(leftoverMm, minFillerMm, maxFillerMm)) { push(fw, x, "start"); x += fw; }
    unitXMm = sequentialX(x);
  } else if (mode === "end" || widths.length === 0) {
    unitXMm = sequentialX(0);
    let x = unitsTotalMm;
    for (const fw of fillerWidthsForGap(leftoverMm, minFillerMm, maxFillerMm)) { push(fw, x, "end"); x += fw; }
  } else {
    // split-ends (default): half at each end when both halves are cuttable.
    const startGap = Math.floor(leftoverMm / 2);
    const endGap = leftoverMm - startGap;
    if (startGap >= minFillerMm && endGap >= minFillerMm) {
      let x = 0;
      for (const fw of fillerWidthsForGap(startGap, minFillerMm, maxFillerMm)) { push(fw, x, "start"); x += fw; }
      unitXMm = sequentialX(x);
      x = startGap + unitsTotalMm;
      for (const fw of fillerWidthsForGap(endGap, minFillerMm, maxFillerMm)) { push(fw, x, "end"); x += fw; }
    } else {
      unitXMm = sequentialX(0);
      let x = unitsTotalMm;
      for (const fw of fillerWidthsForGap(leftoverMm, minFillerMm, maxFillerMm)) { push(fw, x, "end"); x += fw; }
    }
  }
  return { runLengthMm, unitsTotalMm, leftoverMm, status, fillers, unitXMm, minFillerMm, maxFillerMm, warnings };
}

/* ================= 2. corner unit specs ================= */

export interface CornerColumnInput {
  /** Column footprint (mm). */
  widthMm: number;
  depthMm: number;
  /** Distance from the corner along leg A / leg B to the column's near face. Default 0 (column in the corner). */
  offsetAMm?: number;
  offsetBMm?: number;
  /** Extra clearance around the column for the cutout. Default 10 mm. */
  clearanceMm?: number;
}

export interface CornerUnitSpec {
  angleDeg: number;
  isSquare: boolean;
  legAMm: number;
  legBMm: number;
  /** Carcass depth of the runs meeting at the corner (mm). */
  depthMm: number;
  heightMm: number;
  /** Straight front (diagonal door) width between the two run fronts. */
  frontOpeningMm: number;
  /** Usable straight length left on each leg after the corner depth. */
  straightAMm: number;
  straightBMm: number;
  /** Plan outline points [x, z] mm, corner at origin, leg A along +x. */
  outlineMm: Array<[number, number]>;
  columnCutout: {
    widthMm: number;
    depthMm: number;
    clearanceMm: number;
    offsetAMm: number;
    offsetBMm: number;
  } | null;
  warnings: string[];
}

/**
 * Corner unit geometry for a 90° or non-90° corner.
 *
 * Model: two runs of carcass depth `depthMm` meet at interior angle
 * `angleDeg`; legA/legB are the total lengths along each wall. The front
 * opening is the straight line joining the two run fronts, so at 90° with
 * 900×900 legs and 560 depth it is √(340²+340²) ≈ 481 mm. A column in the
 * corner becomes a rectangular cutout (column + clearance); the remaining
 * straight leg lengths and every risk are reported as warnings — a
 * non-90° corner never silently pretends standard corner hardware fits.
 */
export function cornerUnitSpec(input: {
  angleDeg?: number;
  legAMm: number;
  legBMm: number;
  depthMm?: number;
  heightMm?: number;
  column?: CornerColumnInput | null;
}): CornerUnitSpec {
  const angleDeg = Math.round(clamp(Number.isFinite(input.angleDeg) ? (input.angleDeg as number) : 90, 30, 170) * 10) / 10;
  const legAMm = Math.max(0, roundMm(input.legAMm));
  const legBMm = Math.max(0, roundMm(input.legBMm));
  const depthMm = Math.max(0, roundMm(input.depthMm ?? 560));
  const heightMm = Math.max(0, roundMm(input.heightMm ?? 870));
  const isSquare = Math.abs(angleDeg - 90) <= 0.5;
  const warnings: string[] = [];

  const straightAMm = Math.max(0, legAMm - depthMm);
  const straightBMm = Math.max(0, legBMm - depthMm);
  // Angle between the two front edges as seen from the inner corner point.
  const innerRad = ((180 - angleDeg) * Math.PI) / 180;
  const frontOpeningMm = roundMm(
    Math.sqrt(straightAMm ** 2 + straightBMm ** 2 - 2 * straightAMm * straightBMm * Math.cos(innerRad)),
  );

  const rad = (angleDeg * Math.PI) / 180;
  const outlineMm: Array<[number, number]> = [
    [0, 0],
    [legAMm, 0],
    [legAMm, depthMm],
    [roundMm(depthMm + straightBMm * Math.cos(rad)), roundMm(depthMm + straightBMm * Math.sin(rad))],
    [roundMm(legBMm * Math.cos(rad)), roundMm(legBMm * Math.sin(rad))],
  ];

  if (!isSquare) {
    warnings.push(
      `Corner angle is ${angleDeg}°, not 90° — standard corner hardware (lazy susan, magic corner, bi-fold hinges) is made for 90°; use a custom diagonal front and check door swing on site.`,
    );
    if (angleDeg < 80 || angleDeg > 100) {
      warnings.push(`Corner angle ${angleDeg}° is far from square — measure both walls on site before cutting; filler pieces will be wedge-shaped.`);
    }
  }
  if (straightAMm < 250 || straightBMm < 250) {
    warnings.push(`A corner leg leaves only ${Math.min(straightAMm, straightBMm)} mm straight after the ${depthMm} mm depth — the door opening will be very narrow.`);
  }
  if (frontOpeningMm > 0 && frontOpeningMm < 350) {
    warnings.push(`Front opening is ${frontOpeningMm} mm, under 350 mm — too narrow for a usable corner door.`);
  }
  if (legAMm < depthMm || legBMm < depthMm) {
    warnings.push("A corner leg is shorter than the carcass depth — the corner unit does not fit this space.");
  }

  let columnCutout: CornerUnitSpec["columnCutout"] = null;
  if (input.column) {
    const clearanceMm = Math.max(0, roundMm(input.column.clearanceMm ?? 10));
    const offsetAMm = Math.max(0, roundMm(input.column.offsetAMm ?? 0));
    const offsetBMm = Math.max(0, roundMm(input.column.offsetBMm ?? 0));
    columnCutout = {
      widthMm: Math.max(0, roundMm(input.column.widthMm)) + clearanceMm * 2,
      depthMm: Math.max(0, roundMm(input.column.depthMm)) + clearanceMm * 2,
      clearanceMm,
      offsetAMm,
      offsetBMm,
    };
    if (offsetAMm + columnCutout.widthMm > legAMm || offsetBMm + columnCutout.depthMm > legBMm) {
      warnings.push("Column cutout runs past a corner leg — the column breaks out of the unit; check the column position.");
    }
    if (columnCutout.widthMm > depthMm || columnCutout.depthMm > depthMm) {
      warnings.push(`Column cutout (${columnCutout.widthMm}×${columnCutout.depthMm} mm) is deeper than the ${depthMm} mm carcass — it will cut into the door opening.`);
    }
  }

  return { angleDeg, isSquare, legAMm, legBMm, depthMm, heightMm, frontOpeningMm, straightAMm, straightBMm, outlineMm, columnCutout, warnings };
}

/* ================= 3. accessories catalog ================= */

export type AccessoryCategory = "handle" | "leg" | "hinge" | "basket" | "lighting" | "tray";
export type AccessoryUnit = "each" | "set" | "per-metre";

export interface AccessoryCatalogEntry {
  id: string;
  category: AccessoryCategory;
  labelEn: string;
  labelAr: string;
  unit: AccessoryUnit;
  /** Starting price in the quote currency — UI-editable, not a supplier price. */
  defaultPrice: number;
  /** Handle style this entry applies, when category === "handle". */
  handleStyle?: CabinetHandleStyle;
  handleFinish?: CabinetHandleFinish;
  /** How an "auto" quantity is counted from the units. */
  autoCount: "per-front" | "per-door" | "per-floor-unit" | "per-drawer-unit" | "per-base-unit" | "per-metre-of-wall-unit" | "manual";
  helpEn: string;
}

export const ACCESSORY_CATALOG: AccessoryCatalogEntry[] = [
  { id: "handle-bar-steel", category: "handle", labelEn: "Bar handle · steel", labelAr: "مقبض شريطي · ستيل", unit: "each", defaultPrice: 25, handleStyle: "bar", handleFinish: "steel", autoCount: "per-front", helpEn: "One per door and drawer front" },
  { id: "handle-bar-black", category: "handle", labelEn: "Bar handle · black", labelAr: "مقبض شريطي · أسود", unit: "each", defaultPrice: 30, handleStyle: "bar", handleFinish: "black", autoCount: "per-front", helpEn: "One per door and drawer front" },
  { id: "handle-knob-brass", category: "handle", labelEn: "Knob · brass", labelAr: "مقبض دائري · نحاس", unit: "each", defaultPrice: 20, handleStyle: "knob", handleFinish: "brass", autoCount: "per-front", helpEn: "One per door and drawer front" },
  { id: "handle-rail-champagne", category: "handle", labelEn: "Rail handle · champagne", labelAr: "مقبض سكة · شمبين", unit: "each", defaultPrice: 45, handleStyle: "rail", handleFinish: "champagne", autoCount: "per-front", helpEn: "One per door and drawer front" },
  { id: "handle-none-push", category: "handle", labelEn: "No handle · push to open", labelAr: "بدون مقبض · دفع للفتح", unit: "each", defaultPrice: 35, handleStyle: "none", autoCount: "per-front", helpEn: "Push latch, one per door and drawer front" },
  { id: "leg-adjustable", category: "leg", labelEn: "Adjustable legs (set of 4)", labelAr: "أرجل قابلة للتعديل (٤)", unit: "set", defaultPrice: 40, autoCount: "per-floor-unit", helpEn: "One set per floor unit" },
  { id: "leg-plinth", category: "leg", labelEn: "Plinth / toe-kick board", labelAr: "لوح قاعدة", unit: "per-metre", defaultPrice: 60, autoCount: "manual", helpEn: "Priced per metre of run" },
  { id: "hinge-soft-close", category: "hinge", labelEn: "Soft-close hinge", labelAr: "مفصلة إغلاق ناعم", unit: "each", defaultPrice: 18, autoCount: "per-door", helpEn: "2 per door, 3 on tall doors" },
  { id: "hinge-wide-angle", category: "hinge", labelEn: "Wide-angle hinge 165°", labelAr: "مفصلة زاوية واسعة", unit: "each", defaultPrice: 32, autoCount: "per-door", helpEn: "For corner / wide-opening doors" },
  { id: "basket-pull-out-450", category: "basket", labelEn: "Pull-out basket 450", labelAr: "سلة سحب ٤٥٠", unit: "each", defaultPrice: 380, autoCount: "per-base-unit", helpEn: "One per base unit 450 mm or wider" },
  { id: "led-strip", category: "lighting", labelEn: "LED strip under wall units", labelAr: "شريط إضاءة LED", unit: "per-metre", defaultPrice: 90, autoCount: "per-metre-of-wall-unit", helpEn: "Per metre of wall-unit width" },
  { id: "led-spot", category: "lighting", labelEn: "LED spot light", labelAr: "إضاءة LED موضعية", unit: "each", defaultPrice: 70, autoCount: "manual", helpEn: "Counted manually" },
  { id: "tray-cutlery", category: "tray", labelEn: "Cutlery tray", labelAr: "صينية أدوات مائدة", unit: "each", defaultPrice: 85, autoCount: "per-drawer-unit", helpEn: "One per unit with drawers" },
];

export function accessoryById(id: string): AccessoryCatalogEntry | undefined {
  return ACCESSORY_CATALOG.find((a) => a.id === id);
}

export function accessoriesInCategory(category: AccessoryCategory): AccessoryCatalogEntry[] {
  return ACCESSORY_CATALOG.filter((a) => a.category === category);
}

export interface AccessorySelection {
  accessoryId: string;
  /** Explicit quantity, or "auto" (default) to count from the units. */
  qty?: number | "auto";
  /** Override the catalog default price. */
  unitPrice?: number;
  /** Restrict auto-counting to these unit ids. */
  cabinetIds?: string[];
}

export interface AccessoryLine {
  accessoryId: string;
  category: AccessoryCategory;
  labelEn: string;
  unit: AccessoryUnit;
  qty: number;
  unitPrice: number;
  total: number;
  /** Units the auto-count came from (empty for manual quantities). */
  cabinetIds: string[];
}

const isFloorUnit = (p: PlaylistPlacement): boolean => (p.elevationMm ?? 0) <= 150;
const isWallUnit = (p: PlaylistPlacement): boolean =>
  p.type === "wall" || p.type === "cornerWall" || p.type === "openWall" || ((p.elevationMm ?? 0) > 900 && (p.heightMm ?? 0) < 1400);

/** Auto quantity for one catalog entry over the given units. */
export function autoAccessoryQty(entry: AccessoryCatalogEntry, units: PlaylistPlacement[]): { qty: number; cabinetIds: string[] } {
  const ids: string[] = [];
  let qty = 0;
  const add = (p: PlaylistPlacement, n: number) => {
    if (n > 0) { qty += n * Math.max(1, p.qty ?? 1); ids.push(p.id); }
  };
  for (const p of units) {
    const doors = Math.max(0, p.doorCount ?? 0);
    const drawers = Math.max(0, p.drawerCount ?? 0);
    switch (entry.autoCount) {
      case "per-front": add(p, doors + drawers); break;
      case "per-door": add(p, doors * ((p.heightMm ?? 0) > 1400 ? 3 : 2)); break;
      case "per-floor-unit": if (isFloorUnit(p)) add(p, 1); break;
      case "per-drawer-unit": if (drawers > 0) add(p, 1); break;
      case "per-base-unit": if (isFloorUnit(p) && p.widthMm >= 450 && p.type !== "tall" && p.type !== "fridgeHousing") add(p, 1); break;
      case "per-metre-of-wall-unit": if (isWallUnit(p)) add(p, Math.round((p.widthMm / 1000) * 10) / 10); break;
      case "manual": break;
    }
  }
  return { qty: Math.round(qty * 10) / 10, cabinetIds: ids };
}

/**
 * Turn accessory selections into priced lines. Unknown ids are skipped
 * (never invented), zero-quantity lines are dropped, and a selection with
 * no qty auto-counts from the units. Order follows the selections.
 */
export function applyAccessories(units: PlaylistPlacement[], selections: AccessorySelection[]): AccessoryLine[] {
  const lines: AccessoryLine[] = [];
  for (const sel of selections) {
    const entry = accessoryById(sel.accessoryId);
    if (!entry) continue;
    const scoped = sel.cabinetIds ? units.filter((u) => sel.cabinetIds?.includes(u.id)) : units;
    let qty: number;
    let cabinetIds: string[] = [];
    if (typeof sel.qty === "number") {
      qty = Math.max(0, sel.qty);
    } else {
      const auto = autoAccessoryQty(entry, scoped);
      qty = auto.qty;
      cabinetIds = auto.cabinetIds;
    }
    if (qty <= 0) continue;
    const unitPrice = money(sel.unitPrice ?? entry.defaultPrice);
    lines.push({
      accessoryId: entry.id,
      category: entry.category,
      labelEn: entry.labelEn,
      unit: entry.unit,
      qty,
      unitPrice,
      total: money(qty * unitPrice),
      cabinetIds,
    });
  }
  return lines;
}

/** Sensible starter selection: bar handles, soft-close hinges, legs. */
export const DEFAULT_ACCESSORY_SELECTIONS: AccessorySelection[] = [
  { accessoryId: "handle-bar-steel" },
  { accessoryId: "hinge-soft-close" },
  { accessoryId: "leg-adjustable" },
];

/* ================= 4. quote pricing + branding ================= */

/** Starting price per unit by cabinet type (quote currency, UI-editable). */
export const DEFAULT_UNIT_PRICES: Record<string, number> = {
  base: 1400, doorBase: 1400, baseDoorFixed: 1200, sinkBase: 1500, cooktopBase: 1500,
  wall: 900, openWall: 700, tall: 2600, fridgeHousing: 2200,
  cornerBase: 2100, cornerWall: 1400, custom: 1400, L: 2100, C: 2100,
};

/** Starting price per sheet by material id (quote currency, UI-editable). */
export const DEFAULT_SHEET_PRICES: Record<string, number> = {
  plywood: 420, "plywood-oak": 650, mdf: 280, "mdf-oak": 460, fenix: 900, back: 90,
};

export interface QuoteBranding {
  companyName: string;
  /** Hex colour "#rrggbb" for the quote header / accent. */
  color: string;
  /** Logo as a data: URL (kept in the project) or an https URL. Null = no logo. */
  logoDataUrl: string | null;
}

export const DEFAULT_BRANDING: QuoteBranding = { companyName: "", color: "#f59e0b", logoDataUrl: null };

/** Clean branding input: trim name, validate hex colour + logo, cap logo size. */
export function normalizeBranding(input?: Partial<QuoteBranding> | null): QuoteBranding {
  const color = typeof input?.color === "string" && /^#[0-9a-fA-F]{6}$/.test(input.color.trim())
    ? input.color.trim().toLowerCase()
    : DEFAULT_BRANDING.color;
  const logo = typeof input?.logoDataUrl === "string" ? input.logoDataUrl.trim() : "";
  const logoOk =
    (logo.startsWith("data:image/") && logo.length <= 2_000_000) ||
    /^https:\/\/[^\s]+$/.test(logo);
  return {
    companyName: typeof input?.companyName === "string" ? input.companyName.trim().slice(0, 80) : "",
    color,
    logoDataUrl: logoOk ? logo : null,
  };
}

export interface QuoteSheetInput {
  materialId: string;
  label?: string;
  sheetCount: number;
  /** Override DEFAULT_SHEET_PRICES[materialId]. */
  pricePerSheet?: number;
}

export interface QuoteLine {
  kind: "unit" | "sheet" | "accessory";
  id: string;
  labelEn: string;
  qty: number;
  unitPrice: number;
  total: number;
}

export interface PlaylistQuote {
  currency: string;
  branding: QuoteBranding;
  lines: QuoteLine[];
  unitsTotal: number;
  sheetsTotal: number;
  accessoriesTotal: number;
  subtotal: number;
  discountPct: number;
  discount: number;
  vatPct: number;
  vat: number;
  grandTotal: number;
  unitCount: number;
  sheetCount: number;
}

/**
 * Build a quote from units (priced per type), sheets (priced per material)
 * and accessory lines. The UI chooses which sections to include — passing
 * both unit prices and sheet prices charges both, which suits a
 * supply-and-fit quote; pass only sheets+accessories for materials-only.
 * Discount applies before VAT. All totals are rounded to 2dp.
 */
export function buildPlaylistQuote(input: {
  units?: PlaylistPlacement[];
  unitPricesByType?: Record<string, number>;
  sheets?: QuoteSheetInput[];
  sheetPricesByMaterial?: Record<string, number>;
  accessories?: AccessoryLine[];
  branding?: Partial<QuoteBranding> | null;
  currency?: string;
  discountPct?: number;
  vatPct?: number;
}): PlaylistQuote {
  const currency = (input.currency ?? "ILS").trim().toUpperCase() || "ILS";
  const unitPrices = { ...DEFAULT_UNIT_PRICES, ...(input.unitPricesByType ?? {}) };
  const sheetPrices = { ...DEFAULT_SHEET_PRICES, ...(input.sheetPricesByMaterial ?? {}) };
  const lines: QuoteLine[] = [];

  // Units grouped by type, first-seen order.
  const byType = new Map<string, number>();
  for (const u of input.units ?? []) {
    const type = u.type ?? "custom";
    byType.set(type, (byType.get(type) ?? 0) + Math.max(1, u.qty ?? 1));
  }
  let unitsTotal = 0;
  let unitCount = 0;
  for (const [type, qty] of byType) {
    const unitPrice = money(unitPrices[type] ?? unitPrices.custom ?? 0);
    const total = money(qty * unitPrice);
    unitsTotal += total;
    unitCount += qty;
    lines.push({ kind: "unit", id: `unit:${type}`, labelEn: `${type} unit`, qty, unitPrice, total });
  }

  let sheetsTotal = 0;
  let sheetCount = 0;
  for (const sheet of input.sheets ?? []) {
    const qty = Math.max(0, sheet.sheetCount);
    if (qty <= 0) continue;
    const unitPrice = money(sheet.pricePerSheet ?? sheetPrices[sheet.materialId] ?? 0);
    const total = money(qty * unitPrice);
    sheetsTotal += total;
    sheetCount += qty;
    lines.push({ kind: "sheet", id: `sheet:${sheet.materialId}`, labelEn: sheet.label ?? `${sheet.materialId} sheet`, qty, unitPrice, total });
  }

  let accessoriesTotal = 0;
  for (const acc of input.accessories ?? []) {
    accessoriesTotal += acc.total;
    lines.push({ kind: "accessory", id: `accessory:${acc.accessoryId}`, labelEn: acc.labelEn, qty: acc.qty, unitPrice: acc.unitPrice, total: acc.total });
  }

  unitsTotal = money(unitsTotal);
  sheetsTotal = money(sheetsTotal);
  accessoriesTotal = money(accessoriesTotal);
  const subtotal = money(unitsTotal + sheetsTotal + accessoriesTotal);
  const discountPct = clamp(Number.isFinite(input.discountPct) ? (input.discountPct as number) : 0, 0, 100);
  const vatPct = clamp(Number.isFinite(input.vatPct) ? (input.vatPct as number) : 0, 0, 100);
  const discount = money((subtotal * discountPct) / 100);
  const vat = money(((subtotal - discount) * vatPct) / 100);
  return {
    currency,
    branding: normalizeBranding(input.branding),
    lines,
    unitsTotal,
    sheetsTotal,
    accessoriesTotal,
    subtotal,
    discountPct,
    discount,
    vatPct,
    vat,
    grandTotal: money(subtotal - discount + vat),
    unitCount,
    sheetCount,
  };
}

/** Deterministic money label, e.g. formatMoney(1234.5, "ILS") → "ILS 1,234.50". */
export function formatMoney(amount: number, currency: string): string {
  const value = money(amount);
  const [whole, frac] = Math.abs(value).toFixed(2).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${value < 0 ? "-" : ""}${currency} ${grouped}.${frac}`;
}

/* ================= 5. dimension chains ================= */

export interface DimensionSegment {
  kind: "unit" | "gap";
  /** Unit id for kind "unit", null for gaps. */
  id: string | null;
  label: string;
  startMm: number;
  endMm: number;
  lengthMm: number;
}

export interface DimensionChain {
  axis: "x" | "z";
  run: string;
  segments: DimensionSegment[];
  /** End of the last segment (or the run length when supplied). */
  totalMm: number;
}

/**
 * Dimension chain along one axis: units in position order with the gaps
 * between them as their own segments, so the UI can draw the classic
 * |600|—gap 50—|900| chain. With runLengthMm the trailing gap to the end
 * of the run is included; without it the chain ends at the last unit.
 * Overlapping units keep their real (negative-gap-free) segments: the gap
 * is clamped to 0 and validatePlaylist reports the overlap separately.
 */
export function dimensionChain(
  placements: PlaylistPlacement[],
  opts: { axis?: "x" | "z"; runLengthMm?: number; run?: string } = {},
): DimensionChain {
  const axis = opts.axis ?? "x";
  const sorted = [...placements].sort((a, b) => {
    const d = (axis === "x" ? a.xMm - b.xMm : (a.zMm ?? 0) - (b.zMm ?? 0));
    return d !== 0 ? d : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const segments: DimensionSegment[] = [];
  let cursor = 0;
  for (const p of sorted) {
    const fp = placementFootprint(p);
    const start = roundMm(axis === "x" ? p.xMm : (p.zMm ?? 0));
    const length = axis === "x" ? fp.wMm : fp.dMm;
    if (start > cursor) {
      segments.push({ kind: "gap", id: null, label: `gap ${start - cursor}`, startMm: cursor, endMm: start, lengthMm: start - cursor });
    }
    segments.push({
      kind: "unit",
      id: p.id,
      label: p.name ?? p.id,
      startMm: start,
      endMm: start + length,
      lengthMm: length,
    });
    cursor = Math.max(cursor, start + length);
  }
  const runLengthMm = opts.runLengthMm === undefined ? undefined : Math.max(0, roundMm(opts.runLengthMm));
  if (runLengthMm !== undefined && runLengthMm > cursor) {
    segments.push({ kind: "gap", id: null, label: `gap ${runLengthMm - cursor}`, startMm: cursor, endMm: runLengthMm, lengthMm: runLengthMm - cursor });
    cursor = runLengthMm;
  }
  return { axis, run: opts.run ?? sorted[0]?.run ?? "", segments, totalMm: cursor };
}

/** One chain per run/wall (placements without a run share the "" chain). */
export function dimensionChainsByRun(
  placements: PlaylistPlacement[],
  opts: { axis?: "x" | "z"; runLengthsMm?: Record<string, number> } = {},
): DimensionChain[] {
  const groups = new Map<string, PlaylistPlacement[]>();
  for (const p of placements) {
    const key = p.run ?? "";
    const list = groups.get(key) ?? [];
    list.push(p);
    groups.set(key, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([run, list]) => dimensionChain(list, { axis: opts.axis, run, runLengthMm: opts.runLengthsMm?.[run] }));
}

/* ================= 6. scene list + doors sequence ================= */

/** A playlist scene: the wizard's EasyScene plus playback timing. */
export interface PlaylistScene extends EasyScene {
  /** How long the scene holds in a client video / slideshow. */
  durationMs: number;
}

export const SCENE_DEFAULT_DURATION_MS = 3000;

export function toPlaylistScene(scene: EasyScene, durationMs: number = SCENE_DEFAULT_DURATION_MS): PlaylistScene {
  return { ...scene, durationMs: Math.max(250, roundMm(durationMs)) };
}

/** Next free deterministic scene id ("scene-5", skipping taken numbers). */
export function nextSceneId(scenes: Array<Pick<EasyScene, "id">>): string {
  const taken = new Set(scenes.map((s) => s.id));
  let n = scenes.length + 1;
  while (taken.has(`scene-${n}`)) n += 1;
  return `scene-${n}`;
}

/** Next free "Scene N" name (N = highest existing Scene number + 1). */
export function nextSceneName(scenes: Array<Pick<EasyScene, "name">>): string {
  let max = 0;
  for (const s of scenes) {
    const m = /^Scene (\d+)$/.exec(s.name.trim());
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `Scene ${Math.max(max, scenes.length) + 1}`;
}

/** Append a scene capturing the current view state. Input list is not mutated. */
export function addPlaylistScene(
  scenes: PlaylistScene[],
  current: Omit<PlaylistScene, "id" | "name" | "durationMs"> & { durationMs?: number; name?: string },
): PlaylistScene[] {
  const { name, durationMs, ...state } = current;
  return [
    ...scenes,
    {
      ...state,
      id: nextSceneId(scenes),
      name: name?.trim() ? name.trim() : nextSceneName(scenes),
      durationMs: Math.max(250, roundMm(durationMs ?? SCENE_DEFAULT_DURATION_MS)),
    },
  ];
}

/** Rename one scene (blank names are ignored). Input list is not mutated. */
export function renamePlaylistScene(scenes: PlaylistScene[], id: string, name: string): PlaylistScene[] {
  const clean = name.trim().slice(0, 60);
  if (!clean) return scenes;
  return scenes.map((s) => (s.id === id ? { ...s, name: clean } : s));
}

/** Move a scene to a new index (clamped). Input list is not mutated. */
export function reorderPlaylistScene(scenes: PlaylistScene[], id: string, toIndex: number): PlaylistScene[] {
  const from = scenes.findIndex((s) => s.id === id);
  if (from < 0) return scenes;
  const to = clamp(Math.round(toIndex), 0, scenes.length - 1);
  if (to === from) return scenes;
  const next = [...scenes];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** Duplicate a scene right after the original, name + " copy". */
export function duplicatePlaylistScene(scenes: PlaylistScene[], id: string): PlaylistScene[] {
  const index = scenes.findIndex((s) => s.id === id);
  if (index < 0) return scenes;
  const source = scenes[index];
  const copy: PlaylistScene = { ...source, id: nextSceneId(scenes), name: `${source.name} copy`.slice(0, 60) };
  return [...scenes.slice(0, index + 1), copy, ...scenes.slice(index + 1)];
}

/** Remove a scene; the last remaining scene is never removed. */
export function removePlaylistScene(scenes: PlaylistScene[], id: string): PlaylistScene[] {
  if (scenes.length <= 1) return scenes;
  return scenes.filter((s) => s.id !== id);
}

/** Total slideshow / client-video length of the scene list. */
export function scenePlaylistDurationMs(scenes: PlaylistScene[]): number {
  return scenes.reduce((s, scene) => s + Math.max(0, scene.durationMs), 0);
}

export interface DoorSequenceStep {
  cabinetId: string;
  name: string;
  action: "open-doors" | "open-drawers" | "open-all";
  startMs: number;
  endMs: number;
}

/**
 * Doors-opening sequence timing for the client video: units with doors or
 * drawers open one after another (reading order: run, then x, then
 * elevation), each taking durationMs, starting staggerMs after the
 * previous start. Returns the steps plus the total sequence length.
 */
export function doorsOpeningSequence(
  placements: PlaylistPlacement[],
  opts: { staggerMs?: number; durationMs?: number; startAtMs?: number } = {},
): { steps: DoorSequenceStep[]; totalMs: number } {
  const staggerMs = Math.max(0, roundMm(opts.staggerMs ?? 350));
  const durationMs = Math.max(1, roundMm(opts.durationMs ?? 900));
  const startAtMs = Math.max(0, roundMm(opts.startAtMs ?? 0));
  const openable = placements
    .filter((p) => (p.doorCount ?? 0) > 0 || (p.drawerCount ?? 0) > 0)
    .sort((a, b) => {
      const run = (a.run ?? "") < (b.run ?? "") ? -1 : (a.run ?? "") > (b.run ?? "") ? 1 : 0;
      if (run !== 0) return run;
      if (a.xMm !== b.xMm) return a.xMm - b.xMm;
      const elev = (a.elevationMm ?? 0) - (b.elevationMm ?? 0);
      return elev !== 0 ? elev : a.id < b.id ? -1 : 1;
    });
  const steps = openable.map((p, i) => {
    const startMs = startAtMs + i * staggerMs;
    const action: DoorSequenceStep["action"] =
      (p.doorCount ?? 0) > 0 && (p.drawerCount ?? 0) > 0 ? "open-all" : (p.drawerCount ?? 0) > 0 ? "open-drawers" : "open-doors";
    return { cabinetId: p.id, name: p.name ?? p.id, action, startMs, endMs: startMs + durationMs };
  });
  return { steps, totalMs: steps.length ? steps[steps.length - 1].endMs : startAtMs };
}

/* ================= 7. export helpers (OBJ / DXF) ================= */

export interface ExportBox {
  id: string;
  name?: string;
  /** Min corner (mm): x from left wall, y = elevation, z from back wall. */
  xMm: number;
  yMm: number;
  zMm: number;
  wMm: number;
  hMm: number;
  dMm: number;
}

/** Placements → axis-aligned boxes (footprint swap applied). */
export function boxesFromPlacements(placements: PlaylistPlacement[]): ExportBox[] {
  return placements.map((p) => {
    const fp = placementFootprint(p);
    return {
      id: p.id,
      name: p.name,
      xMm: roundMm(p.xMm),
      yMm: roundMm(p.elevationMm ?? 0),
      zMm: roundMm(p.zMm ?? 0),
      wMm: fp.wMm,
      hMm: Math.max(0, roundMm(p.heightMm ?? 0)),
      dMm: fp.dMm,
    };
  });
}

const objName = (raw: string): string => raw.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "unit";

/**
 * Wavefront OBJ text: one named object per box, 8 vertices + 6 quad faces.
 * Units are millimetres by default; pass unit:"m" for metres (most 3D
 * tools). Y is up (elevation), matching the plan x/z convention.
 */
export function exportObj(boxes: ExportBox[], opts: { unit?: "mm" | "m"; header?: string } = {}): string {
  const scale = opts.unit === "m" ? 0.001 : 1;
  const fmt = (v: number): string => {
    const n = Math.round(v * scale * 1000) / 1000;
    return Object.is(n, -0) ? "0" : String(n);
  };
  const lines: string[] = [`# ${opts.header ?? "CNC Cabinet Designer Pro — Easy playlist export"}`, `# units: ${opts.unit ?? "mm"}`];
  let vertexBase = 0;
  for (const box of boxes) {
    const x1 = box.xMm, x2 = box.xMm + box.wMm;
    const y1 = box.yMm, y2 = box.yMm + box.hMm;
    const z1 = box.zMm, z2 = box.zMm + box.dMm;
    lines.push(`o ${objName(box.name ?? box.id)}`);
    const corners: Array<[number, number, number]> = [
      [x1, y1, z1], [x2, y1, z1], [x2, y2, z1], [x1, y2, z1],
      [x1, y1, z2], [x2, y1, z2], [x2, y2, z2], [x1, y2, z2],
    ];
    for (const [x, y, z] of corners) lines.push(`v ${fmt(x)} ${fmt(y)} ${fmt(z)}`);
    const f = (a: number, b: number, c: number, d: number) =>
      lines.push(`f ${vertexBase + a} ${vertexBase + b} ${vertexBase + c} ${vertexBase + d}`);
    f(1, 2, 3, 4); f(6, 5, 8, 7); f(5, 1, 4, 8); f(2, 6, 7, 3); f(4, 3, 7, 8); f(5, 6, 2, 1);
    vertexBase += 8;
  }
  return lines.join("\n") + "\n";
}

/**
 * Simple DXF plan: one rectangle (4 LINEs) per box footprint on layer
 * PLAN, plus a TEXT label at its min corner on layer LABELS. Coordinates
 * are millimetres, x right, y = plan z (back wall at y 0). This is a
 * reference plan for sharing, not a CNC toolpath.
 */
export function exportDxfPlan(boxes: ExportBox[], opts: { labels?: boolean } = {}): string {
  const out: string[] = ["0", "SECTION", "2", "ENTITIES"];
  const line = (x1: number, y1: number, x2: number, y2: number) => {
    out.push("0", "LINE", "8", "PLAN", "10", String(roundMm(x1)), "20", String(roundMm(y1)), "30", "0",
      "11", String(roundMm(x2)), "21", String(roundMm(y2)), "31", "0");
  };
  for (const box of boxes) {
    const x1 = box.xMm, x2 = box.xMm + box.wMm, y1 = box.zMm, y2 = box.zMm + box.dMm;
    line(x1, y1, x2, y1); line(x2, y1, x2, y2); line(x2, y2, x1, y2); line(x1, y2, x1, y1);
    if (opts.labels !== false) {
      const label = (box.name ?? box.id).replace(/[\r\n]+/g, " ").slice(0, 60);
      out.push("0", "TEXT", "8", "LABELS", "10", String(roundMm(x1 + 20)), "20", String(roundMm(y1 + 20)),
        "30", "0", "40", "60", "1", label);
    }
  }
  out.push("0", "ENDSEC", "0", "EOF");
  return out.join("\n") + "\n";
}

/* ================= 8. validation warnings ================= */

export type PlaylistWarningCode =
  | "gap"
  | "overlap"
  | "corner-angle"
  | "curve-hinge"
  | "overfull-run"
  | "narrow-unit";

export interface PlaylistWarning {
  code: PlaylistWarningCode;
  severity: "warn" | "error";
  messageEn: string;
  cabinetIds: string[];
  valueMm?: number;
}

/**
 * Cross-check a playlist layout. Reports, in a stable order:
 *   - overlap: two units whose plan footprints AND height ranges overlap
 *     (stacked layers above each other are fine — heights must intersect)
 *   - gap: neighbours in the same run/layer band with a gap over
 *     gapWarnMm (default 20) — a filler candidate, see planRunFillers
 *   - overfull-run: a run's units extend past runLengthMm when supplied
 *   - corner-angle: a supplied corner angle that is not 90°
 *   - curve-hinge: rounded / half-circle front with hinged doors
 *   - narrow-unit: width under 200 mm (doors/drawers will not work well)
 */
export function validatePlaylist(input: {
  placements: PlaylistPlacement[];
  runLengthsMm?: Record<string, number>;
  cornerAngleDeg?: number;
  gapWarnMm?: number;
}): PlaylistWarning[] {
  const warnings: PlaylistWarning[] = [];
  const placements = input.placements;
  const gapWarnMm = Math.max(0, roundMm(input.gapWarnMm ?? 20));

  // Overlaps (plan footprint + vertical range must both intersect).
  for (let i = 0; i < placements.length; i++) {
    for (let j = i + 1; j < placements.length; j++) {
      const a = placements[i];
      const b = placements[j];
      const fa = placementFootprint(a);
      const fb = placementFootprint(b);
      const overlapX = Math.min(a.xMm + fa.wMm, b.xMm + fb.wMm) - Math.max(a.xMm, b.xMm);
      const overlapZ = Math.min((a.zMm ?? 0) + fa.dMm, (b.zMm ?? 0) + fb.dMm) - Math.max(a.zMm ?? 0, b.zMm ?? 0);
      const aTop = (a.elevationMm ?? 0) + (a.heightMm ?? 0);
      const bTop = (b.elevationMm ?? 0) + (b.heightMm ?? 0);
      const overlapY = Math.min(aTop, bTop) - Math.max(a.elevationMm ?? 0, b.elevationMm ?? 0);
      if (overlapX > 1 && overlapZ > 1 && overlapY > 1) {
        warnings.push({
          code: "overlap",
          severity: "error",
          messageEn: `"${a.name ?? a.id}" and "${b.name ?? b.id}" overlap by ${roundMm(Math.min(overlapX, overlapZ))} mm — move one of them.`,
          cabinetIds: [a.id, b.id],
          valueMm: roundMm(Math.min(overlapX, overlapZ)),
        });
      }
    }
  }

  // Gaps between neighbours in the same run + elevation band.
  const bands = new Map<string, PlaylistPlacement[]>();
  for (const p of placements) {
    const key = `${p.run ?? ""}|${p.layer ?? Math.round((p.elevationMm ?? 0) / 300)}`;
    const list = bands.get(key) ?? [];
    list.push(p);
    bands.set(key, list);
  }
  for (const list of bands.values()) {
    const sorted = [...list].sort((a, b) => a.xMm - b.xMm || (a.id < b.id ? -1 : 1));
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const next = sorted[i];
      // Only compare units facing the same way on the same wall line.
      if ((prev.rotDeg ?? 0) !== (next.rotDeg ?? 0)) continue;
      if (Math.abs((prev.zMm ?? 0) - (next.zMm ?? 0)) > 50) continue;
      const gap = roundMm(next.xMm - (prev.xMm + placementFootprint(prev).wMm));
      if (gap > gapWarnMm) {
        warnings.push({
          code: "gap",
          severity: "warn",
          messageEn: `${gap} mm gap between "${prev.name ?? prev.id}" and "${next.name ?? next.id}" — add a filler piece or move the units together.`,
          cabinetIds: [prev.id, next.id],
          valueMm: gap,
        });
      }
    }
  }

  // Runs extending past their wall length.
  if (input.runLengthsMm) {
    for (const chain of dimensionChainsByRun(placements, { runLengthsMm: input.runLengthsMm })) {
      const limit = input.runLengthsMm[chain.run];
      const unitsEnd = Math.max(0, ...chain.segments.filter((s) => s.kind === "unit").map((s) => s.endMm));
      if (limit !== undefined && unitsEnd > limit) {
        warnings.push({
          code: "overfull-run",
          severity: "error",
          messageEn: `Run "${chain.run || "main"}" reaches ${unitsEnd} mm but the wall is ${roundMm(limit)} mm — units overhang by ${unitsEnd - roundMm(limit)} mm.`,
          cabinetIds: chain.segments.filter((s) => s.kind === "unit").map((s) => s.id as string),
          valueMm: unitsEnd - roundMm(limit),
        });
      }
    }
  }

  if (input.cornerAngleDeg !== undefined && Math.abs(input.cornerAngleDeg - 90) > 0.5) {
    warnings.push({
      code: "corner-angle",
      severity: Math.abs(input.cornerAngleDeg - 90) > 10 ? "error" : "warn",
      messageEn: `Corner angle is ${input.cornerAngleDeg}°, not 90° — standard corner hardware will not fit; plan a custom diagonal front.`,
      cabinetIds: placements.filter((p) => p.type === "cornerBase" || p.type === "cornerWall").map((p) => p.id),
      valueMm: roundMm(input.cornerAngleDeg),
    });
  }

  for (const p of placements) {
    if (p.shape && p.shape !== "straight" && (p.doorCount ?? 0) > 0) {
      warnings.push({
        code: "curve-hinge",
        severity: "warn",
        messageEn: `"${p.name ?? p.id}" has a ${p.shape} front with hinged doors — hinges need a flat side; check hinge fixing on the curve before cutting.`,
        cabinetIds: [p.id],
      });
    }
    if (p.widthMm > 0 && p.widthMm < 200) {
      warnings.push({
        code: "narrow-unit",
        severity: "warn",
        messageEn: `"${p.name ?? p.id}" is only ${roundMm(p.widthMm)} mm wide — doors/drawers under 200 mm do not work well.`,
        cabinetIds: [p.id],
        valueMm: roundMm(p.widthMm),
      });
    }
  }

  return warnings;
}

/** CabinetType re-exported for UI price tables keyed by type. */
export type PlaylistUnitType = CabinetType;
