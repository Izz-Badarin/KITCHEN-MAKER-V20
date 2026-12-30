/**
 * Easy Mode wizard — pure model (no React, no Three.js).
 *
 * The wizard walks the user through ONE decision per step, Khazana-style:
 *   1 ROOM → 2 LAYOUT → 3 UNITS → 4 INSIDE → 5 MATERIALS → 6 RENDER →
 *   7 PRICE / EXPORT
 * The centre 3D always shows the real project; every step edits the same
 * real, editable cabinets the Pro tabs use. Nothing here is a demo model.
 *
 * Standing workshop rules honoured by every generator in this file:
 *  - Cabinet.depth is the CARCASS (box) depth, typed/placed directly.
 *    It is never overall depth; front (19mm MDF) and back (5mm) are added
 *    by the app as usual. An open unit with no front keeps the same box
 *    depth — no silent front subtraction.
 *  - methodId is null on every generated cabinet, so the manufacturing
 *    method follows the ACTIVE user (Izzat / Mohammad), never locked at
 *    creation time.
 *  - Positions use the layerBuilder plan convention: plan x/z is the
 *    footprint MIN corner in mm from the left / back wall; rotDeg is the
 *    front direction (0 = +z back-wall unit, 90 = +x left-wall unit,
 *    180 = -z island/front unit, 270 = -x right-wall unit).
 *    layout.y / drawingRef.elevationMm is the exact elevation above floor.
 *  - Layout presets auto-fit the room width the user typed in step 1:
 *    unit widths are scaled/chosen so each run fills the wall exactly
 *    (TV wall is centred and capped, never wider than the room).
 */
import type { Cabinet, CabinetType, RowSpec, Settings } from "../types";
import { DEFAULT_SETTINGS, makeCabinet, mkColumn, mkDoor, mkDrawer, uid } from "./defaults";
import { easyLayerMeta, type EasyLayerId } from "./easyLayers";
import { frontMaterialByCode, type FrontMaterial, type FrontMaterialCode } from "./frontMaterials";

export const EASY_WIZARD_IMPORT_ID = "easy-wizard";

/* ================= steps ================= */

export type EasyWizardStepId =
  | "room"
  | "layout"
  | "units"
  | "inside"
  | "materials"
  | "render"
  | "price";

export interface EasyWizardStep {
  /** 1-based step number shown in the stepper. */
  n: number;
  id: EasyWizardStepId;
  labelEn: string;
  labelAr: string;
  /** One short sentence: the only decision on this step. */
  helpEn: string;
  helpAr: string;
}

export const EASY_WIZARD_STEPS: EasyWizardStep[] = [
  { n: 1, id: "room", labelEn: "ROOM", labelAr: "الغرفة", helpEn: "How big is the room?", helpAr: "ما حجم الغرفة؟" },
  { n: 2, id: "layout", labelEn: "LAYOUT", labelAr: "التخطيط", helpEn: "Pick a layout. Real cabinets appear in 3D.", helpAr: "اختر تخطيطًا. تظهر خزائن حقيقية في العرض ثلاثي الأبعاد." },
  { n: 3, id: "units", labelEn: "UNITS", labelAr: "الوحدات", helpEn: "Add or change cabinets, one by one.", helpAr: "أضف أو غيّر الخزائن، واحدة تلو الأخرى." },
  { n: 4, id: "inside", labelEn: "INSIDE", labelAr: "الداخل", helpEn: "What is inside the selected cabinet?", helpAr: "ما الذي بداخل الخزانة المحددة؟" },
  { n: 5, id: "materials", labelEn: "MATERIALS", labelAr: "الخامات", helpEn: "Pick colours and materials.", helpAr: "اختر الألوان والخامات." },
  { n: 6, id: "render", labelEn: "RENDER", labelAr: "الصورة", helpEn: "Make a real picture of the room.", helpAr: "اصنع صورة حقيقية للغرفة." },
  { n: 7, id: "price", labelEn: "PRICE / EXPORT", labelAr: "السعر / التصدير", helpEn: "Price, cut list, PDF and CNC.", helpAr: "السعر وقائمة القطع وPDF وCNC." },
];

export function easyWizardStep(id: EasyWizardStepId): EasyWizardStep {
  return EASY_WIZARD_STEPS.find((s) => s.id === id) ?? EASY_WIZARD_STEPS[0];
}

/** Where the wizard opens: empty project starts at the room, a project
 *  that already has cabinets starts at the layout choice. */
export function easyWizardStartStep(cabinetCount: number): EasyWizardStepId {
  return cabinetCount > 0 ? "layout" : "room";
}

/* ================= room + fit helpers ================= */

export interface EasyWizardRoom {
  widthMm: number;
  depthMm: number;
  heightMm: number;
}

export const EASY_WIZARD_ROOM_LIMITS = {
  widthMm: [1800, 9000],
  depthMm: [1600, 8000],
  heightMm: [2200, 3600],
} as const;

export function clampWizardRoom(room: EasyWizardRoom): EasyWizardRoom {
  const clamp = (v: number, [lo, hi]: readonly [number, number], fallback: number) =>
    Math.round(Math.max(lo, Math.min(hi, Number.isFinite(v) && v > 0 ? v : fallback)));
  return {
    widthMm: clamp(room.widthMm, EASY_WIZARD_ROOM_LIMITS.widthMm, 3600),
    depthMm: clamp(room.depthMm, EASY_WIZARD_ROOM_LIMITS.depthMm, 3000),
    heightMm: clamp(room.heightMm, EASY_WIZARD_ROOM_LIMITS.heightMm, 2600),
  };
}

/**
 * Scale preferred unit widths so the run fills `totalMm` EXACTLY.
 * Widths are rounded to whole mm and the last unit absorbs the rounding,
 * so sum(result) === totalMm always (auto-fit to the typed room width).
 */
export function fitWidthsToRun(totalMm: number, preferredMm: number[]): number[] {
  const total = Math.max(0, Math.round(totalMm));
  if (preferredMm.length === 0) return [];
  const prefSum = preferredMm.reduce((s, w) => s + Math.max(1, w), 0);
  const widths = preferredMm.map((w) => Math.max(120, Math.round((total * Math.max(1, w)) / prefSum)));
  const drift = total - widths.reduce((s, w) => s + w, 0);
  widths[widths.length - 1] += drift;
  return widths;
}

/* ================= inside (division) presets ================= */

export type EasyInsidePresetId =
  | "doors"
  | "drawers2"
  | "drawers3"
  | "drawers4"
  | "shelves2"
  | "shelves3"
  | "shelves4"
  | "drawer-door"
  | "open"
  | "sink"
  | "oven"
  | "fridge"
  | "tv-niche";

export interface EasyInsidePreset {
  id: EasyInsidePresetId;
  labelEn: string;
  labelAr: string;
  helpEn: string;
}

export const EASY_INSIDE_PRESETS: EasyInsidePreset[] = [
  { id: "doors", labelEn: "Doors", labelAr: "أبواب", helpEn: "Doors + shelf inside" },
  { id: "drawers2", labelEn: "2 Drawers", labelAr: "درجان", helpEn: "Two deep drawers" },
  { id: "drawers3", labelEn: "3 Drawers", labelAr: "3 أدراج", helpEn: "Cutlery + 2 deep drawers" },
  { id: "drawers4", labelEn: "4 Drawers", labelAr: "4 أدراج", helpEn: "Four drawers" },
  { id: "shelves2", labelEn: "2 Shelves", labelAr: "رفان", helpEn: "Open, 2 shelves" },
  { id: "shelves3", labelEn: "3 Shelves", labelAr: "3 أرفف", helpEn: "Open, 3 shelves" },
  { id: "shelves4", labelEn: "4 Shelves", labelAr: "4 أرفف", helpEn: "Open, 4 shelves" },
  { id: "drawer-door", labelEn: "Drawer + Door", labelAr: "درج + باب", helpEn: "Top drawer, door below" },
  { id: "open", labelEn: "Open / Empty", labelAr: "مفتوح / فارغ", helpEn: "Nothing inside" },
  { id: "sink", labelEn: "Sink", labelAr: "مجلى", helpEn: "Sink space + doors" },
  { id: "oven", labelEn: "Oven", labelAr: "فرن", helpEn: "Oven + microwave tower" },
  { id: "fridge", labelEn: "Fridge", labelAr: "ثلاجة", helpEn: "Fridge space + top door" },
  { id: "tv-niche", labelEn: "TV niche", labelAr: "مكان التلفاز", helpEn: "Empty space for the TV" },
];

/** Slide length (cm) that fits the carcass depth — never longer than the box. */
export function slideCmForCarcassDepth(depthMm: number): number {
  const options = [25, 30, 35, 40, 45, 50];
  const maxCm = Math.floor((depthMm - 40) / 10);
  let best = 25;
  for (const cm of options) if (cm <= maxCm) best = cm;
  return best;
}

function drawerHeights(bodyH: number, count: number): number[] {
  const h = Math.max(160, Math.round(bodyH));
  if (count === 2) {
    const bottom = h >= 380 ? 300 : Math.round(h * 0.55);
    return [bottom, h - bottom];
  }
  if (count === 3) {
    if (h >= 680) return [300, 300, h - 600];
    const top = Math.max(90, Math.round(h * 0.2));
    const rem = Math.max(160, h - top);
    const bottom = Math.floor(rem / 2);
    return [bottom, rem - bottom, top];
  }
  if (count === 4) {
    const top = Math.max(90, Math.round(h * 0.17));
    const rem = Math.max(200, h - top * 2);
    const bottom = Math.round(rem * 0.56);
    return [bottom, rem - bottom, top, top];
  }
  const each = Math.floor(h / count);
  return Array.from({ length: count }, (_, i) => (i === count - 1 ? h - each * (count - 1) : each));
}

const rowOf = (h: number, columns: ReturnType<typeof mkColumn>[]): RowSpec => ({
  id: uid(),
  h: Math.max(60, Math.round(h)),
  columns,
});

/** Rows for an inside preset. Rows run bottom → top, heights sum to bodyH. */
export function rowsForInsidePreset(
  presetId: EasyInsidePresetId,
  cab: Pick<Cabinet, "width" | "height" | "depth" | "hasToeKick" | "kickHeight">,
): RowSpec[] {
  const kick = cab.hasToeKick ? (cab.kickHeight && cab.kickHeight > 0 ? cab.kickHeight : 100) : 0;
  const bodyH = Math.max(160, Math.round(cab.height - kick));
  const doorType = cab.width >= 550 ? "double" : "single";
  const slideCm = slideCmForCarcassDepth(cab.depth);
  const drawers = (heights: number[]) =>
    heights.map((frontHeight) => mkDrawer(frontHeight, { slideDepthCm: slideCm, frontMdf: true }));

  switch (presetId) {
    case "doors":
      return [rowOf(bodyH, [mkColumn({ shelves: bodyH >= 1400 ? 3 : 1, door: mkDoor(doorType) })])];
    case "drawers2":
    case "drawers3":
    case "drawers4": {
      const count = presetId === "drawers2" ? 2 : presetId === "drawers3" ? 3 : 4;
      return [rowOf(bodyH, [mkColumn({ drawers: drawers(drawerHeights(bodyH, count)) })])];
    }
    case "shelves2":
    case "shelves3":
    case "shelves4": {
      const count = presetId === "shelves2" ? 2 : presetId === "shelves3" ? 3 : 4;
      return [rowOf(bodyH, [mkColumn({ shelves: count })])];
    }
    case "drawer-door": {
      const topH = Math.min(200, Math.max(120, Math.round(bodyH * 0.25)));
      return [
        rowOf(bodyH - topH, [mkColumn({ shelves: 1, door: mkDoor(doorType) })]),
        rowOf(topH, [mkColumn({ drawers: drawers([topH]) })]),
      ];
    }
    case "sink":
      // Clear plumbing space: doors, no shelf, no drawers.
      return [rowOf(bodyH, [mkColumn({ shelves: 0, door: mkDoor("double") })])];
    case "oven": {
      const scale = Math.min(1, bodyH / 2000);
      const drawersH = Math.round(600 * scale);
      const ovenH = Math.round(600 * scale);
      const microH = Math.round(380 * scale);
      const topH = Math.max(160, bodyH - drawersH - ovenH - microH);
      const rows = [
        rowOf(drawersH, [mkColumn({ drawers: drawers(drawerHeights(drawersH, 2)) })]),
        rowOf(ovenH, [mkColumn()]),
        rowOf(microH, [mkColumn()]),
        rowOf(topH, [mkColumn({ shelves: 1, door: mkDoor(doorType) })]),
      ];
      // Absorb rounding into the top row so rows sum to the box height.
      rows[3].h += bodyH - rows.reduce((s, r) => s + r.h, 0);
      return rows;
    }
    case "fridge": {
      const applianceH = Math.min(1800, Math.round(bodyH * 0.82));
      return [
        rowOf(applianceH, [mkColumn()]),
        rowOf(bodyH - applianceH, [mkColumn({ shelves: 0, door: mkDoor("double") })]),
      ];
    }
    case "open":
    case "tv-niche":
    default:
      return [rowOf(bodyH, [mkColumn({ shelves: 0 })])];
  }
}

const INSIDE_HAS_FRONTS: Record<EasyInsidePresetId, boolean> = {
  doors: true,
  drawers2: true,
  drawers3: true,
  drawers4: true,
  shelves2: false,
  shelves3: false,
  shelves4: false,
  "drawer-door": true,
  open: false,
  sink: true,
  oven: true,
  fridge: true,
  "tv-niche": false,
};

/**
 * Apply an inside division preset to a cabinet. Pure: returns a NEW cabinet
 * with the same id, size, position, material and methodId — only the
 * inside (rows/columns/door/drawers/shelves), hasFronts and, for the
 * appliance presets, the cabinet type/boxType change.
 */
export function applyInsidePreset(cab: Cabinet, presetId: EasyInsidePresetId): Cabinet {
  const next: Cabinet = {
    ...cab,
    rows: rowsForInsidePreset(presetId, cab),
    hasFronts: INSIDE_HAS_FRONTS[presetId],
    stack: null,
    fullDoor: "off",
  };
  if (presetId === "sink") {
    next.type = "sinkBase";
    next.boxType = "sink";
    next.isKitchen = true;
  } else if (presetId === "oven") {
    next.type = "tall";
    next.isKitchen = true;
  } else if (presetId === "fridge") {
    next.type = "fridgeHousing";
    next.isKitchen = true;
  } else if (presetId === "tv-niche" || presetId === "open") {
    if (cab.type === "sinkBase" || cab.type === "fridgeHousing") next.type = "custom";
    if (next.boxType === "sink") next.boxType = undefined;
  } else if (cab.type === "sinkBase") {
    next.type = "doorBase";
    if (next.boxType === "sink") next.boxType = "bottom";
  }
  return next;
}

/* ================= unit library groups (step 3) ================= */

export type EasyUnitGroupId = "bottom" | "tall" | "mid" | "top" | "tv" | "appliance";

export interface EasyUnitGroup {
  id: EasyUnitGroupId;
  labelEn: string;
  labelAr: string;
}

export const EASY_UNIT_GROUPS: EasyUnitGroup[] = [
  { id: "bottom", labelEn: "Bottom", labelAr: "سفلي" },
  { id: "tall", labelEn: "Tall", labelAr: "طويل" },
  { id: "mid", labelEn: "Mid", labelAr: "وسط" },
  { id: "top", labelEn: "Top", labelAr: "علوي" },
  { id: "tv", labelEn: "TV", labelAr: "تلفاز" },
  { id: "appliance", labelEn: "Appliance", labelAr: "أجهزة" },
];

export interface EasyUnitLibraryEntry {
  presetId: string;
  group: EasyUnitGroupId;
  labelEn: string;
  labelAr: string;
  defaultCm: string;
}

/** Step-3 library: the existing EASY_CABINET_CHOICES presets, grouped,
 *  plus the TV/appliance catalog presets the wizard needs. Every entry is
 *  a real catalog preset added through the workspace's handleAddCabinet. */
export const EASY_UNIT_LIBRARY: EasyUnitLibraryEntry[] = [
  { presetId: "base-double-door", group: "bottom", labelEn: "Base Cabinet", labelAr: "خزانة سفلية", defaultCm: "80 × 72 cm" },
  { presetId: "base-3-drawers", group: "bottom", labelEn: "3-Drawer Unit", labelAr: "وحدة 3 أدراج", defaultCm: "60 × 72 cm" },
  { presetId: "base-drawer-door", group: "bottom", labelEn: "Drawer & Door", labelAr: "درج وباب", defaultCm: "60 × 72 cm" },
  { presetId: "base-corner", group: "bottom", labelEn: "Corner Unit", labelAr: "وحدة زاوية", defaultCm: "90 × 72 cm" },
  { presetId: "tall-pantry-drawers", group: "tall", labelEn: "Tall Pantry", labelAr: "مخزن طويل", defaultCm: "60 × 210 cm" },
  { presetId: "wardrobe-rail", group: "tall", labelEn: "Wardrobe Rail", labelAr: "دولاب تعليق", defaultCm: "80 × 210 cm" },
  { presetId: "wardrobe-inner-drawers", group: "tall", labelEn: "Wardrobe Drawers", labelAr: "دولاب بأدراج", defaultCm: "80 × 210 cm" },
  { presetId: "wall-double", group: "mid", labelEn: "Upper Cabinet", labelAr: "خزانة علوية", defaultCm: "80 × 72 cm" },
  { presetId: "wall-open", group: "mid", labelEn: "Open Shelf", labelAr: "رف مفتوح", defaultCm: "60 × 72 cm" },
  { presetId: "wall-glass", group: "top", labelEn: "Glass Display", labelAr: "عرض زجاجي", defaultCm: "80 × 72 cm" },
  { presetId: "wall-top-lift", group: "top", labelEn: "Top Flap", labelAr: "قلاب علوي", defaultCm: "80 × 40 cm" },
  { presetId: "media-floating-console", group: "tv", labelEn: "TV Console", labelAr: "وحدة تلفاز", defaultCm: "160 × 36 cm" },
  { presetId: "base-sink", group: "appliance", labelEn: "Sink Cabinet", labelAr: "خزانة مجلى", defaultCm: "90 × 72 cm" },
  { presetId: "base-cooktop", group: "appliance", labelEn: "Cooktop / Oven Base", labelAr: "قاعدة موقد / فرن", defaultCm: "80 × 72 cm" },
  { presetId: "tall-oven-microwave", group: "appliance", labelEn: "Oven Tower", labelAr: "برج فرن", defaultCm: "60 × 210 cm" },
  { presetId: "tall-fridge", group: "appliance", labelEn: "Fridge Housing", labelAr: "بيت ثلاجة", defaultCm: "90 × 210 cm" },
];

export function easyUnitsInGroup(group: EasyUnitGroupId): EasyUnitLibraryEntry[] {
  return EASY_UNIT_LIBRARY.filter((e) => e.group === group);
}

/* ================= material roles (step 5) ================= */

export type EasyMaterialRoleId = "carcass" | "fronts" | "worktop" | "accent" | "back";
export type EasyMaterialScope = "selected" | "layer" | "all";

export interface EasyMaterialRole {
  id: EasyMaterialRoleId;
  labelEn: string;
  labelAr: string;
  helpEn: string;
}

export const EASY_MATERIAL_ROLES: EasyMaterialRole[] = [
  { id: "fronts", labelEn: "Fronts (doors)", labelAr: "الأبواب", helpEn: "Door + drawer front material" },
  { id: "carcass", labelEn: "Carcass (box)", labelAr: "الجسم", helpEn: "Whole unit colour" },
  { id: "worktop", labelEn: "Worktop", labelAr: "سطح العمل", helpEn: "Countertop on bottom units" },
  { id: "accent", labelEn: "Accent slats", labelAr: "شرائح زينة", helpEn: "Slat / accent panel units" },
  { id: "back", labelEn: "Back panel", labelAr: "الظهر", helpEn: "5mm back colour (stays different)" },
];

export interface EasyMaterialSwatch {
  id: string;
  labelEn: string;
  labelAr: string;
  color: string;
  /** Front-material code when this swatch is a real front material. */
  frontCode?: FrontMaterialCode;
}

export const EASY_MATERIAL_SWATCHES: EasyMaterialSwatch[] = [
  { id: "oak", labelEn: "Oak", labelAr: "بلوط", color: "#a9743f", frontCode: "oak" },
  { id: "fenix", labelEn: "FENIX white", labelAr: "فينكس أبيض", color: "#f4f1ea", frontCode: "fenix" },
  { id: "glass", labelEn: "Glass", labelAr: "زجاج", color: "#b9cdd6", frontCode: "glass" },
  { id: "stone", labelEn: "Stone", labelAr: "حجر", color: "#cfc8bb", frontCode: "stone" },
  { id: "tile", labelEn: "Tile", labelAr: "بلاط", color: "#c98a5e", frontCode: "tile" },
  { id: "sage", labelEn: "Sage green", labelAr: "أخضر", color: "#8fa597" },
  { id: "navy", labelEn: "Navy", labelAr: "كحلي", color: "#2e3d54" },
  { id: "graphite", labelEn: "Graphite", labelAr: "رمادي غامق", color: "#333a44" },
  { id: "cashmere", labelEn: "Cashmere", labelAr: "كشمير", color: "#ddd4c8" },
  { id: "walnut", labelEn: "Walnut", labelAr: "جوز", color: "#6b4a2f" },
];

export function swatchToFrontMaterial(swatch: EasyMaterialSwatch): FrontMaterial {
  return swatch.frontCode
    ? frontMaterialByCode(swatch.frontCode)
    : frontMaterialByCode("custom", swatch.color);
}

/* ================= layout presets (step 2) ================= */

export type EasyLayoutPresetId =
  | "kitchen-u"
  | "kitchen-l"
  | "kitchen-straight-island"
  | "wardrobe-wall"
  | "tv-wall"
  | "dressing";

export interface EasyLayoutPreset {
  id: EasyLayoutPresetId;
  labelEn: string;
  labelAr: string;
  helpEn: string;
  helpAr: string;
  /** Simple top-view thumbnail blocks (0..100 box) for the preset card. */
  thumb: Array<{ x: number; y: number; w: number; h: number; tone: "unit" | "tall" | "island" | "tv" }>;
}

export const EASY_LAYOUT_PRESETS: EasyLayoutPreset[] = [
  {
    id: "kitchen-u",
    labelEn: "Kitchen U",
    labelAr: "مطبخ U",
    helpEn: "Cabinets on 3 walls",
    helpAr: "خزائن على 3 جدران",
    thumb: [
      { x: 8, y: 8, w: 84, h: 16, tone: "unit" },
      { x: 8, y: 24, w: 16, h: 52, tone: "unit" },
      { x: 76, y: 24, w: 16, h: 52, tone: "unit" },
    ],
  },
  {
    id: "kitchen-l",
    labelEn: "Kitchen L",
    labelAr: "مطبخ L",
    helpEn: "Cabinets on 2 walls",
    helpAr: "خزائن على جدارين",
    thumb: [
      { x: 8, y: 8, w: 84, h: 16, tone: "unit" },
      { x: 8, y: 24, w: 16, h: 52, tone: "unit" },
    ],
  },
  {
    id: "kitchen-straight-island",
    labelEn: "Straight + Island",
    labelAr: "مستقيم + جزيرة",
    helpEn: "One wall + island in the middle",
    helpAr: "جدار واحد + جزيرة في الوسط",
    thumb: [
      { x: 8, y: 8, w: 84, h: 16, tone: "unit" },
      { x: 28, y: 52, w: 44, h: 18, tone: "island" },
    ],
  },
  {
    id: "wardrobe-wall",
    labelEn: "Wardrobe Wall",
    labelAr: "جدار دواليب",
    helpEn: "Tall wardrobes, wall to wall",
    helpAr: "دواليب طويلة من الجدار إلى الجدار",
    thumb: [
      { x: 8, y: 8, w: 20, h: 64, tone: "tall" },
      { x: 30, y: 8, w: 20, h: 64, tone: "tall" },
      { x: 52, y: 8, w: 20, h: 64, tone: "tall" },
      { x: 74, y: 8, w: 18, h: 64, tone: "tall" },
    ],
  },
  {
    id: "tv-wall",
    labelEn: "TV Wall",
    labelAr: "جدار تلفاز",
    helpEn: "Slat panel + TV niche + drawers below",
    helpAr: "لوح شرائح + مكان تلفاز + أدراج بالأسفل",
    thumb: [
      { x: 14, y: 8, w: 72, h: 12, tone: "unit" },
      { x: 30, y: 26, w: 40, h: 30, tone: "tv" },
      { x: 14, y: 62, w: 72, h: 14, tone: "unit" },
    ],
  },
  {
    id: "dressing",
    labelEn: "Dressing Room",
    labelAr: "غرفة ملابس",
    helpEn: "Wardrobes + vanity + drawer island",
    helpAr: "دواليب + تسريحة + جزيرة أدراج",
    thumb: [
      { x: 8, y: 8, w: 58, h: 16, tone: "tall" },
      { x: 76, y: 24, w: 16, h: 40, tone: "unit" },
      { x: 30, y: 52, w: 34, h: 18, tone: "island" },
    ],
  },
];

/* Carcass (box) depths used by the presets — typed depth, never overall. */
export const WIZARD_DEPTHS = {
  kitchenBase: 560,
  kitchenTall: 560,
  kitchenWall: 320,
  wardrobe: 560,
  tvLow: 400,
  tvUpper: 320,
  tvNiche: 300,
  tvSlat: 60,
  vanity: 450,
  islandChest: 500,
} as const;

interface UnitSpec {
  name: string;
  layer: EasyLayerId;
  wall: string;
  type: CabinetType;
  width: number;
  height: number;
  /** Carcass depth. */
  depth: number;
  x: number;
  z: number;
  rotDeg: 0 | 90 | 180 | 270;
  elevation: number;
  inside: EasyInsidePresetId | "rail" | "rail-double" | "wardrobe-drawers" | "tv-low-drawers";
  material: FrontMaterialCode;
  isKitchen: boolean;
  hasToeKick: boolean;
  kickHeight: number;
}

function rowsForUnitSpec(spec: UnitSpec): RowSpec[] {
  const bodyH = Math.max(160, spec.height - (spec.hasToeKick ? spec.kickHeight : 0));
  const doorType = spec.width >= 550 ? "double" : "single";
  const slideCm = slideCmForCarcassDepth(spec.depth);
  switch (spec.inside) {
    case "rail":
    case "rail-double":
      return [
        rowOf(bodyH, [
          mkColumn({
            rail: spec.inside === "rail" ? "suits" : "double",
            railShelf: true,
            railShelfMode: "auto",
            door: mkDoor(doorType),
          }),
        ]),
      ];
    case "wardrobe-drawers": {
      const bankH = Math.min(540, Math.round(bodyH * 0.28));
      return [
        rowOf(bodyH, [
          mkColumn({
            shelves: 3,
            splitter: true,
            splitterShelves: 3,
            door: mkDoor(doorType),
            drawers: drawerHeights(bankH, 3).map((frontHeight) =>
              mkDrawer(frontHeight, { slideDepthCm: slideCm, frontMdf: true, hidden: true }),
            ),
          }),
        ]),
      ];
    }
    case "tv-low-drawers": {
      // One wide low unit, three drawer columns side by side.
      const col = () =>
        mkColumn({
          drawers: [mkDrawer(bodyH, { slideDepthCm: slideCm, frontMdf: true })],
        });
      return [rowOf(bodyH, [col(), col(), col()])];
    }
    default:
      return rowsForInsidePreset(spec.inside, {
        width: spec.width,
        height: spec.height,
        depth: spec.depth,
        hasToeKick: spec.hasToeKick,
        kickHeight: spec.kickHeight,
      });
  }
}

function buildUnit(spec: UnitSpec, presetId: EasyLayoutPresetId, settings: Settings): Cabinet {
  const fresh = makeCabinet(spec.type, spec.width, spec.height, spec.depth, spec.name, settings, {
    hasToeKick: spec.hasToeKick,
    kickHeight: spec.kickHeight,
  });
  const mat = frontMaterialByCode(spec.material);
  const hasFronts =
    spec.inside === "rail" ||
    spec.inside === "rail-double" ||
    spec.inside === "wardrobe-drawers" ||
    spec.inside === "tv-low-drawers"
      ? true
      : INSIDE_HAS_FRONTS[spec.inside as EasyInsidePresetId];
  return {
    ...fresh,
    id: `easy-wizard-${uid()}`,
    qty: 1,
    isKitchen: spec.isKitchen,
    hasFronts,
    hasBack: true,
    // Method follows the active user (Izzat / Mohammad) — never locked.
    methodId: null,
    boxType:
      spec.inside === "sink"
        ? "sink"
        : spec.layer >= 3 || spec.type === "wall" || spec.type === "openWall"
          ? "top"
          : "bottom",
    rows: rowsForUnitSpec(spec),
    layout: { x: spec.x, y: spec.elevation },
    plan: {
      x: spec.x,
      z: spec.z,
      rotDeg: spec.rotDeg,
      wallId: `${easyLayerMeta(spec.layer).label} · ${spec.wall}`,
    },
    frontMaterial: { code: mat.code, name: mat.name, color: mat.color },
    roomFinishColor: mat.color,
    // Open units (slat panel, niche, shelves) have no fronts: colour the
    // whole unit so the chosen material is actually visible.
    roomFinishScope: hasFronts ? "fronts" : "all",
    drawingRef: {
      importId: EASY_WIZARD_IMPORT_ID,
      drawingCabId: `${presetId}-${spec.name}`,
      pageIds: [],
      translatedNotes:
        `Easy wizard layout ${presetId} · ${easyLayerMeta(spec.layer).label} · ${spec.wall} · ` +
        `inside ${spec.inside} · front ${spec.rotDeg}° · elevation ${spec.elevation}mm · ` +
        `depth = cabinet box (carcass) depth ${spec.depth}mm`,
      generatedAt: Date.now(),
      wallLabel: `${easyLayerMeta(spec.layer).label} · ${spec.wall}`,
      xPositionMm: spec.x,
      elevationMm: spec.elevation,
      stackLevel: spec.layer - 1,
      criticalWarnings: [],
      criticalOverride: null,
    },
  };
}

const BASE_H = 870; // 770 box + 100 toe kick
const KICK = 100;
const WALL_ELEV = 1460;
const WALL_H = 720;
const TALL_H = 2140;

function kitchenBackWall(room: EasyWizardRoom, specs: UnitSpec[]): { tallW: number } {
  const W = room.widthMm;
  const tallW = Math.min(600, Math.max(450, Math.round(W * 0.17)));
  const runW = W - tallW;
  const [sinkW, drawersW, doorsW] = fitWidthsToRun(runW, [900, 800, 800]);
  specs.push({
    name: "L2 Extension Tall Oven 60", layer: 2, wall: "Back wall", type: "tall",
    width: tallW, height: TALL_H, depth: WIZARD_DEPTHS.kitchenTall,
    x: 0, z: 0, rotDeg: 0, elevation: 0, inside: "oven", material: "fenix",
    isKitchen: true, hasToeKick: true, kickHeight: KICK,
  });
  const bases: Array<[string, CabinetType, number, EasyInsidePresetId]> = [
    ["L1 Bottom Sink", "sinkBase", sinkW, "sink"],
    ["L1 Bottom Drawers 3", "base", drawersW, "drawers3"],
    ["L1 Bottom Doors", "doorBase", doorsW, "doors"],
  ];
  let x = tallW;
  for (const [name, type, width, inside] of bases) {
    specs.push({
      name: `${name} ${Math.round(width / 10)}`, layer: 1, wall: "Back wall", type,
      width, height: BASE_H, depth: WIZARD_DEPTHS.kitchenBase,
      x, z: 0, rotDeg: 0, elevation: 0, inside, material: "fenix",
      isKitchen: true, hasToeKick: true, kickHeight: KICK,
    });
    x += width;
  }
  // Mid (upper) row over the sink + drawer units, oak like the mid layer.
  const [mid1W, mid2W] = fitWidthsToRun(sinkW + drawersW, [900, 800]);
  let midX = tallW;
  for (const [i, width] of [mid1W, mid2W].entries()) {
    specs.push({
      name: `L3 Mid Upper ${Math.round(width / 10)} (${i + 1})`, layer: 3, wall: "Back wall", type: "wall",
      width, height: WALL_H, depth: WIZARD_DEPTHS.kitchenWall,
      x: midX, z: 0, rotDeg: 0, elevation: WALL_ELEV, inside: "doors", material: "oak",
      isKitchen: true, hasToeKick: false, kickHeight: 0,
    });
    midX += width;
  }
  return { tallW };
}

function kitchenSideWall(
  room: EasyWizardRoom,
  specs: UnitSpec[],
  side: "left" | "right",
): void {
  const depth = WIZARD_DEPTHS.kitchenBase;
  // Side run starts after the back run and fits the room depth exactly
  // (capped so a very deep room keeps a walkway at the front).
  const available = Math.max(900, Math.min(room.depthMm - depth, 2100));
  const [w1, w2] = fitWidthsToRun(available, [800, 700]);
  const x = side === "left" ? 0 : room.widthMm - depth;
  const rotDeg = side === "left" ? 90 : 270;
  const wall = side === "left" ? "Left wall" : "Right wall";
  let z = depth;
  const units: Array<[string, CabinetType, number, EasyInsidePresetId]> = [
    [`L1 Bottom ${side === "left" ? "Left" : "Right"} Doors`, "doorBase", w1, "doors"],
    [`L1 Bottom ${side === "left" ? "Left" : "Right"} Drawers`, "base", w2, "drawers3"],
  ];
  for (const [name, type, width, inside] of units) {
    specs.push({
      name: `${name} ${Math.round(width / 10)}`, layer: 1, wall, type,
      width, height: BASE_H, depth,
      x, z, rotDeg, elevation: 0, inside, material: "fenix",
      isKitchen: true, hasToeKick: true, kickHeight: KICK,
    });
    z += width;
  }
  specs.push({
    name: `L3 Mid ${side === "left" ? "Left" : "Right"} Upper ${Math.round(w1 / 10)}`,
    layer: 3, wall, type: "wall",
    width: w1, height: WALL_H, depth: WIZARD_DEPTHS.kitchenWall,
    x: side === "left" ? 0 : room.widthMm - WIZARD_DEPTHS.kitchenWall,
    z: depth, rotDeg, elevation: WALL_ELEV, inside: "doors", material: "oak",
    isKitchen: true, hasToeKick: false, kickHeight: 0,
  });
}

function layoutSpecs(presetId: EasyLayoutPresetId, room: EasyWizardRoom): UnitSpec[] {
  const specs: UnitSpec[] = [];
  const W = room.widthMm;
  const D = room.depthMm;
  const H = room.heightMm;

  switch (presetId) {
    case "kitchen-u": {
      kitchenBackWall(room, specs);
      kitchenSideWall(room, specs, "left");
      kitchenSideWall(room, specs, "right");
      return specs;
    }
    case "kitchen-l": {
      kitchenBackWall(room, specs);
      kitchenSideWall(room, specs, "left");
      return specs;
    }
    case "kitchen-straight-island": {
      kitchenBackWall(room, specs);
      const islandW = Math.max(1200, Math.min(W - 1200, 2100));
      const [i1, i2] = fitWidthsToRun(islandW, [1000, 900]);
      const islandX = Math.round((W - islandW) / 2);
      const islandZ = Math.max(1300, Math.min(WIZARD_DEPTHS.kitchenBase + 1050, D - WIZARD_DEPTHS.kitchenBase - 500));
      let x = islandX;
      for (const [i, width] of [i1, i2].entries()) {
        specs.push({
          name: `L1 Bottom Island ${i === 0 ? "Drawers" : "Doors"} ${Math.round(width / 10)}`,
          layer: 1, wall: "Island", type: i === 0 ? "base" : "doorBase",
          width, height: BASE_H, depth: WIZARD_DEPTHS.kitchenBase,
          x, z: islandZ, rotDeg: 180, elevation: 0,
          inside: i === 0 ? "drawers3" : "doors", material: "oak",
          isKitchen: true, hasToeKick: true, kickHeight: KICK,
        });
        x += width;
      }
      return specs;
    }
    case "wardrobe-wall": {
      const widths = fitWidthsToRun(W, [900, 900, 900, 900]);
      const insides: UnitSpec["inside"][] = ["rail", "wardrobe-drawers", "rail-double", "doors"];
      const names = ["Wardrobe Rail", "Wardrobe Drawers", "Wardrobe Double Rail", "Wardrobe Shelves"];
      let x = 0;
      widths.forEach((width, i) => {
        specs.push({
          name: `L2 Extension ${names[i]} ${Math.round(width / 10)}`,
          layer: 2, wall: "Back wall", type: "tall",
          width, height: Math.max(2000, H - 60), depth: WIZARD_DEPTHS.wardrobe,
          x, z: 0, rotDeg: 0, elevation: 0, inside: insides[i], material: "oak",
          isKitchen: false, hasToeKick: true, kickHeight: KICK,
        });
        x += width;
      });
      return specs;
    }
    case "tv-wall": {
      const designW = Math.min(W, 3600);
      const x0 = Math.round((W - designW) / 2);
      const lowElev = 150;
      const lowH = 420;
      const nicheElev = lowElev + lowH + 50;
      const upperH = 720;
      const upperElev = Math.max(nicheElev + 700, H - 100 - upperH);
      const nicheH = Math.max(600, upperElev - 50 - nicheElev);
      const nicheW = Math.round(designW * 0.62);
      specs.push({
        name: `TV Slat Backdrop Panel ${Math.round(designW / 10)}`,
        layer: 3, wall: "TV wall", type: "custom",
        width: designW, height: Math.max(1200, H - 650), depth: WIZARD_DEPTHS.tvSlat,
        x: x0, z: 0, rotDeg: 0, elevation: 550, inside: "open", material: "oak",
        isKitchen: false, hasToeKick: false, kickHeight: 0,
      });
      specs.push({
        name: `L1 Bottom TV Low Drawers ${Math.round(designW / 10)}`,
        layer: 1, wall: "TV wall", type: "custom",
        width: designW, height: lowH, depth: WIZARD_DEPTHS.tvLow,
        x: x0, z: WIZARD_DEPTHS.tvSlat, rotDeg: 0, elevation: lowElev,
        inside: "tv-low-drawers", material: "fenix",
        isKitchen: false, hasToeKick: false, kickHeight: 0,
      });
      specs.push({
        name: `TV Niche ${Math.round(nicheW / 10)}`,
        layer: 3, wall: "TV wall", type: "openWall",
        width: nicheW, height: nicheH, depth: WIZARD_DEPTHS.tvNiche,
        x: x0 + Math.round((designW - nicheW) / 2), z: WIZARD_DEPTHS.tvSlat,
        rotDeg: 0, elevation: nicheElev, inside: "tv-niche", material: "oak",
        isKitchen: false, hasToeKick: false, kickHeight: 0,
      });
      specs.push({
        name: `L4 Top TV Upper ${Math.round(designW / 10)}`,
        layer: 4, wall: "TV wall", type: "wall",
        width: designW, height: upperH, depth: WIZARD_DEPTHS.tvUpper,
        x: x0, z: WIZARD_DEPTHS.tvSlat, rotDeg: 0, elevation: upperElev,
        inside: "doors", material: "fenix",
        isKitchen: false, hasToeKick: false, kickHeight: 0,
      });
      return specs;
    }
    case "dressing": {
      const wardrobeW = Math.round(W * 0.68);
      const widths = fitWidthsToRun(wardrobeW, [900, 900, 900]);
      const insides: UnitSpec["inside"][] = ["rail", "wardrobe-drawers", "shelves4"];
      const names = ["Dressing Rail", "Dressing Drawers", "Dressing Shelves"];
      let x = 0;
      widths.forEach((width, i) => {
        specs.push({
          name: `L2 Extension ${names[i]} ${Math.round(width / 10)}`,
          layer: 2, wall: "Back wall", type: "tall",
          width, height: Math.max(2000, H - 60), depth: WIZARD_DEPTHS.wardrobe,
          x, z: 0, rotDeg: 0, elevation: 0, inside: insides[i], material: "oak",
          isKitchen: false, hasToeKick: true, kickHeight: KICK,
        });
        x += width;
      });
      const vanityW = Math.max(1000, Math.min(D - WIZARD_DEPTHS.wardrobe - 400, 1500));
      specs.push({
        name: `L1 Bottom Vanity Drawers ${Math.round(vanityW / 10)}`,
        layer: 1, wall: "Right wall", type: "base",
        width: vanityW, height: 780, depth: WIZARD_DEPTHS.vanity,
        x: W - WIZARD_DEPTHS.vanity, z: WIZARD_DEPTHS.wardrobe, rotDeg: 270,
        elevation: 0, inside: "drawers2", material: "fenix",
        isKitchen: false, hasToeKick: true, kickHeight: KICK,
      });
      specs.push({
        name: `L3 Mid Vanity Open Shelf ${Math.round(vanityW / 10)}`,
        layer: 3, wall: "Right wall", type: "openWall",
        width: vanityW, height: 600, depth: WIZARD_DEPTHS.kitchenWall,
        x: W - WIZARD_DEPTHS.kitchenWall, z: WIZARD_DEPTHS.wardrobe, rotDeg: 270,
        elevation: 1300, inside: "shelves2", material: "oak",
        isKitchen: false, hasToeKick: false, kickHeight: 0,
      });
      const chestW = Math.max(1000, Math.min(W - 1600, 1600));
      specs.push({
        name: `L1 Bottom Dressing Island Drawers ${Math.round(chestW / 10)}`,
        layer: 1, wall: "Island", type: "base",
        width: chestW, height: 900, depth: WIZARD_DEPTHS.islandChest,
        x: Math.round((W - chestW) / 2),
        z: Math.max(1300, Math.min(D - WIZARD_DEPTHS.islandChest - 600, 1900)),
        rotDeg: 0, elevation: 0, inside: "drawers4", material: "oak",
        isKitchen: false, hasToeKick: true, kickHeight: KICK,
      });
      return specs;
    }
    default:
      return specs;
  }
}

/**
 * Generate the real, editable cabinets for a layout preset, auto-fitted to
 * the room the user typed. Deterministic counts per preset; widths fit the
 * room; depth is carcass depth; methodId is null (follows active user).
 */
export function buildLayoutCabinets(
  presetId: EasyLayoutPresetId,
  roomInput: EasyWizardRoom,
  settings: Settings = DEFAULT_SETTINGS,
): Cabinet[] {
  const room = clampWizardRoom(roomInput);
  return layoutSpecs(presetId, room).map((spec) => buildUnit(spec, presetId, settings));
}

export function isEasyWizardCabinet(cab: Cabinet): boolean {
  return cab.drawingRef?.importId === EASY_WIZARD_IMPORT_ID;
}

/* ================= quote (step 7) ================= */

/** Shape of estimateEasyProjectPrice's result (easyMode.ts), passed in by
 *  the workspace so this lib stays free of the image-importing module. */
export interface EasyWizardPriceInput {
  currency: string;
  total: number;
  sheetEstimate: number;
  partCount: number;
  doorCount: number;
  drawerCount: number;
}

export interface EasyWizardQuote {
  cabinetCount: number;
  doorCount: number;
  drawerCount: number;
  shelfCount: number;
  /** Real part count when a price breakdown was supplied, else an estimate. */
  partCount: number;
  partCountIsEstimate: boolean;
  sheetEstimate: number;
  /** Null when no price breakdown was supplied (never invent a price). */
  total: number | null;
  currency: string;
}

export function easyWizardQuote(
  cabinets: Cabinet[],
  price?: EasyWizardPriceInput | null,
): EasyWizardQuote {
  let doors = 0;
  let drawers = 0;
  let shelves = 0;
  let boardAreaM2 = 0;
  for (const cab of cabinets) {
    const qty = Math.max(1, cab.qty || 1);
    // Rough board area: 2 sides + top/bottom + back + fronts.
    boardAreaM2 +=
      qty *
      ((2 * cab.height * cab.depth + 2 * cab.width * cab.depth + 2 * cab.width * cab.height) / 1e6);
    for (const row of cab.rows ?? []) {
      for (const col of row.columns ?? []) {
        drawers += (col.drawers ?? []).length * qty;
        shelves += Math.max(0, col.shelves ?? 0) * qty;
        if (col.door) doors += (col.door.type === "double" || col.door.type === "sliding" ? 2 : 1) * qty;
      }
    }
  }
  const estimatedParts = cabinets.reduce(
    (sum, cab) => sum + Math.max(1, cab.qty || 1) * 5,
    0,
  ) + doors + drawers * 5 + shelves;
  return {
    cabinetCount: cabinets.reduce((s, c) => s + Math.max(1, c.qty || 1), 0),
    doorCount: price?.doorCount ?? doors,
    drawerCount: price?.drawerCount ?? drawers,
    shelfCount: shelves,
    partCount: price?.partCount ?? estimatedParts,
    partCountIsEstimate: !price,
    sheetEstimate: price?.sheetEstimate ?? (cabinets.length ? Math.max(1, Math.ceil((boardAreaM2 * 1.15) / 2.98)) : 0),
    total: price ? price.total : null,
    currency: price?.currency ?? "",
  };
}

/* ================= Khazana-style step groups + room types ================= */

/**
 * Visual grouping of the 7 steps, Khazana Pro style. The stepper stays
 * 7 simple clickable steps; the group row above it reads
 * Room → Layout/Units → Inside/Materials → Render/Quote →
 * Manufacturing/Export. Step 7 carries both Quote and
 * Manufacturing/Export, so it appears in the last two groups.
 */
export interface EasyWizardStepGroup {
  id: string;
  labelEn: string;
  labelAr: string;
  stepIds: EasyWizardStepId[];
}

export const EASY_WIZARD_STEP_GROUPS: EasyWizardStepGroup[] = [
  { id: "room", labelEn: "Room", labelAr: "الغرفة", stepIds: ["room"] },
  { id: "layout-units", labelEn: "Layout/Units", labelAr: "التخطيط / الوحدات", stepIds: ["layout", "units"] },
  { id: "inside-materials", labelEn: "Inside/Materials", labelAr: "الداخل / الخامات", stepIds: ["inside", "materials"] },
  { id: "render-quote", labelEn: "Render/Quote", labelAr: "الصورة / السعر", stepIds: ["render", "price"] },
  { id: "manufacturing", labelEn: "Make/Export", labelAr: "التصنيع / التصدير", stepIds: ["price"] },
];

export type EasyRoomTypeId = "kitchen" | "wardrobe" | "bedroom" | "tv" | "dining";

export interface EasyRoomType {
  id: EasyRoomTypeId;
  labelEn: string;
  labelAr: string;
  /** Layout presets offered for this room type. */
  layoutIds: EasyLayoutPresetId[];
}

export const EASY_ROOM_TYPES: EasyRoomType[] = [
  { id: "kitchen", labelEn: "Kitchen", labelAr: "مطبخ", layoutIds: ["kitchen-u", "kitchen-l", "kitchen-straight-island"] },
  { id: "wardrobe", labelEn: "Wardrobe", labelAr: "دواليب", layoutIds: ["wardrobe-wall", "dressing"] },
  { id: "bedroom", labelEn: "Bedroom", labelAr: "غرفة نوم", layoutIds: ["wardrobe-wall", "dressing", "tv-wall"] },
  { id: "tv", labelEn: "TV / Living", labelAr: "تلفاز / معيشة", layoutIds: ["tv-wall"] },
  { id: "dining", labelEn: "Dining", labelAr: "طعام", layoutIds: ["kitchen-straight-island", "tv-wall", "wardrobe-wall"] },
];

export function layoutsForRoomType(roomType: EasyRoomTypeId): EasyLayoutPreset[] {
  const ids = EASY_ROOM_TYPES.find((r) => r.id === roomType)?.layoutIds ?? [];
  return EASY_LAYOUT_PRESETS.filter((p) => ids.includes(p.id));
}

/* ================= swap two units ================= */

/**
 * Swap the PLACEMENTS of two cabinets: plan x/z/rotation/wall and layout
 * x/elevation exchange; each cabinet keeps its own size, inside, name and
 * material. Pure and undoable through the normal onSetCabinets history.
 * Returns the original array when the swap is a no-op.
 */
export function swapCabinetPlacements(cabinets: Cabinet[], idA: string, idB: string): Cabinet[] {
  if (idA === idB) return cabinets;
  const a = cabinets.find((c) => c.id === idA);
  const b = cabinets.find((c) => c.id === idB);
  if (!a || !b) return cabinets;
  const placementOf = (c: Cabinet) => ({
    plan: c.plan ? { ...c.plan } : c.plan,
    layout: c.layout ? { ...c.layout } : c.layout,
  });
  const pa = placementOf(a);
  const pb = placementOf(b);
  const withPlacement = (c: Cabinet, p: ReturnType<typeof placementOf>): Cabinet => ({
    ...c,
    plan: p.plan,
    layout: p.layout,
    ...(c.drawingRef
      ? {
          drawingRef: {
            ...c.drawingRef,
            xPositionMm: p.plan?.x ?? p.layout?.x ?? c.drawingRef.xPositionMm,
            elevationMm: p.layout?.y ?? c.drawingRef.elevationMm,
          },
        }
      : {}),
  });
  return cabinets.map((c) => (c.id === idA ? withPlacement(c, pb) : c.id === idB ? withPlacement(c, pa) : c));
}

/* ================= Draw Unit (3-step modal) ================= */

export type DrawUnitTypeId = "base" | "wall" | "tall" | "wardrobe" | "tv-low" | "open-shelf";
export type DrawUnitShape = "straight" | "rounded" | "half-circle";

export interface DrawUnitType {
  id: DrawUnitTypeId;
  labelEn: string;
  labelAr: string;
  cabinetType: CabinetType;
  defaultWidthMm: number;
  defaultHeightMm: number;
  /** Carcass depth. */
  defaultDepthMm: number;
  elevationMm: number;
  hasToeKick: boolean;
}

export const DRAW_UNIT_TYPES: DrawUnitType[] = [
  { id: "base", labelEn: "Bottom", labelAr: "سفلي", cabinetType: "base", defaultWidthMm: 800, defaultHeightMm: 870, defaultDepthMm: 560, elevationMm: 0, hasToeKick: true },
  { id: "wall", labelEn: "Upper", labelAr: "علوي", cabinetType: "wall", defaultWidthMm: 800, defaultHeightMm: 720, defaultDepthMm: 320, elevationMm: 1460, hasToeKick: false },
  { id: "tall", labelEn: "Tall", labelAr: "طويل", cabinetType: "tall", defaultWidthMm: 600, defaultHeightMm: 2140, defaultDepthMm: 560, elevationMm: 0, hasToeKick: true },
  { id: "wardrobe", labelEn: "Wardrobe", labelAr: "دولاب", cabinetType: "tall", defaultWidthMm: 900, defaultHeightMm: 2200, defaultDepthMm: 560, elevationMm: 0, hasToeKick: true },
  { id: "tv-low", labelEn: "TV Low", labelAr: "تلفاز سفلي", cabinetType: "custom", defaultWidthMm: 1800, defaultHeightMm: 450, defaultDepthMm: 400, elevationMm: 150, hasToeKick: false },
  { id: "open-shelf", labelEn: "Open Shelf", labelAr: "رف مفتوح", cabinetType: "openWall", defaultWidthMm: 900, defaultHeightMm: 900, defaultDepthMm: 320, elevationMm: 1100, hasToeKick: false },
];

export interface DrawUnitSpec {
  typeId: DrawUnitTypeId;
  shape: DrawUnitShape;
  /** Curve radius (mm) for rounded / half-circle shapes. */
  radiusMm: number;
  widthMm: number;
  heightMm: number;
  /** Carcass depth. */
  depthMm: number;
  /** Vertical divisions (columns), 1-3. */
  columns: number;
  shelves: number;
  /** Drawers per column (0 = shelves instead). */
  drawers: number;
  doorsPerColumn: 0 | 1 | 2;
  handleStyle: "bar" | "knob" | "rail" | "none";
}

export function defaultDrawUnitSpec(typeId: DrawUnitTypeId = "base"): DrawUnitSpec {
  const t = DRAW_UNIT_TYPES.find((x) => x.id === typeId) ?? DRAW_UNIT_TYPES[0];
  return {
    typeId,
    shape: "straight",
    radiusMm: 300,
    widthMm: t.defaultWidthMm,
    heightMm: t.defaultHeightMm,
    depthMm: t.defaultDepthMm,
    columns: 1,
    shelves: 2,
    drawers: 0,
    doorsPerColumn: typeId === "open-shelf" ? 0 : 2,
    handleStyle: "bar",
  };
}

export function clampDrawUnitSpec(spec: DrawUnitSpec): DrawUnitSpec {
  const widthMm = Math.round(Math.max(250, Math.min(3000, spec.widthMm || 800)));
  return {
    ...spec,
    widthMm,
    heightMm: Math.round(Math.max(250, Math.min(2800, spec.heightMm || 720))),
    depthMm: Math.round(Math.max(180, Math.min(900, spec.depthMm || 560))),
    radiusMm: Math.round(Math.max(80, Math.min(Math.floor(widthMm / 2), spec.radiusMm || 300))),
    columns: Math.max(1, Math.min(3, Math.round(spec.columns || 1))),
    shelves: Math.max(0, Math.min(6, Math.round(spec.shelves || 0))),
    drawers: Math.max(0, Math.min(5, Math.round(spec.drawers || 0))),
  };
}

/** Honest warnings for a drawn unit — shown in the modal before adding. */
export function drawUnitWarnings(specInput: DrawUnitSpec): string[] {
  const spec = clampDrawUnitSpec(specInput);
  const warnings: string[] = [];
  if (spec.shape !== "straight" && spec.doorsPerColumn > 0) {
    warnings.push(
      "Curved front + hinged doors: hinges need a flat side — check hinge fixing on the curve before cutting.",
    );
  }
  if (spec.shape === "half-circle" && spec.radiusMm < spec.widthMm / 2 - 10) {
    warnings.push("Half-circle radius is smaller than half the width — the front will not be a true half circle.");
  }
  if (spec.drawers > 0 && spec.depthMm < 320) {
    warnings.push("Box depth under 32 cm: only short drawer slides fit.");
  }
  if (spec.columns > 1 && spec.widthMm / spec.columns < 300) {
    warnings.push("Each division is under 30 cm wide — very narrow doors/drawers.");
  }
  return warnings;
}

/**
 * Build a real editable cabinet from the Draw Unit modal spec.
 * Curved shapes tie into the existing arch geometry (arch opening +
 * radius drive the 3D front and the arch cut parts); the carcass stays a
 * normal box, so check the curve on the cut list before CNC.
 * methodId is null (method follows the active user); depth is carcass.
 */
export function buildDrawnCabinet(
  specInput: DrawUnitSpec,
  settings: Settings = DEFAULT_SETTINGS,
): Cabinet {
  const spec = clampDrawUnitSpec(specInput);
  const type = DRAW_UNIT_TYPES.find((t) => t.id === spec.typeId) ?? DRAW_UNIT_TYPES[0];
  const kick = type.hasToeKick ? 100 : 0;
  const bodyH = Math.max(160, spec.heightMm - kick);
  const slideCm = slideCmForCarcassDepth(spec.depthMm);
  const shapeLabel =
    spec.shape === "straight" ? "" : spec.shape === "rounded" ? " Rounded" : " Half-circle";
  const name = `Drawn ${type.labelEn}${shapeLabel} ${Math.round(spec.widthMm / 10)}×${Math.round(spec.heightMm / 10)}`;
  const fresh = makeCabinet(type.cabinetType, spec.widthMm, spec.heightMm, spec.depthMm, name, settings, {
    hasToeKick: type.hasToeKick,
    kickHeight: kick,
  });
  const columns = Array.from({ length: spec.columns }, () =>
    mkColumn({
      width: 0,
      shelves: spec.drawers > 0 ? 0 : spec.shelves,
      drawers:
        spec.drawers > 0
          ? drawerHeights(bodyH, spec.drawers).map((frontHeight) =>
              mkDrawer(frontHeight, { slideDepthCm: slideCm, frontMdf: true }),
            )
          : [],
      door:
        spec.doorsPerColumn > 0 && spec.drawers === 0
          ? mkDoor(spec.doorsPerColumn === 2 ? "double" : "single", {
              hasHandle: spec.handleStyle !== "none",
            })
          : null,
    }),
  );
  const curved = spec.shape !== "straight";
  return {
    ...fresh,
    id: `easy-wizard-drawn-${uid()}`,
    qty: 1,
    isKitchen: spec.typeId === "base" || spec.typeId === "wall" || spec.typeId === "tall",
    hasFronts: spec.doorsPerColumn > 0 || spec.drawers > 0,
    hasBack: true,
    methodId: null,
    handleStyle: spec.handleStyle,
    rows: [{ id: uid(), h: bodyH, columns }],
    layout: { x: 0, y: type.elevationMm },
    plan: { x: 0, z: 0, rotDeg: 0, wallId: "Draw Unit" },
    ...(curved
      ? {
          arch: {
            openingWidthMm: Math.max(200, spec.widthMm - 80),
            radiusMm: spec.radiusMm,
            springYMm: Math.max(0, bodyH - spec.radiusMm),
          },
        }
      : {}),
    drawingRef: {
      importId: EASY_WIZARD_IMPORT_ID,
      drawingCabId: `draw-unit-${spec.typeId}`,
      pageIds: [],
      translatedNotes:
        `Draw Unit · ${type.labelEn} · shape ${spec.shape}` +
        (curved ? ` radius ${spec.radiusMm}mm (arch geometry)` : "") +
        ` · ${spec.columns} division(s), ${spec.shelves} shelves, ${spec.drawers} drawers, ` +
        `${spec.doorsPerColumn} door(s) per division · depth = cabinet box (carcass) depth ${spec.depthMm}mm`,
      generatedAt: Date.now(),
      wallLabel: "Draw Unit",
      xPositionMm: 0,
      elevationMm: type.elevationMm,
      stackLevel: type.elevationMm === 0 ? 0 : 2,
      criticalWarnings: [],
      criticalOverride: null,
    },
  };
}

/* ================= scenes (step 6) ================= */

export interface EasyScene {
  id: string;
  name: string;
  view: "front" | "top" | "iso" | "bottom";
  frontsHidden: boolean;
  doorsOpen: boolean;
  drawersOpen: boolean;
  explodeAmount: number;
}

export const DEFAULT_EASY_SCENES: EasyScene[] = [
  { id: "scene-1", name: "Scene 1", view: "iso", frontsHidden: false, doorsOpen: false, drawersOpen: false, explodeAmount: 0 },
  { id: "scene-2", name: "Scene 2", view: "front", frontsHidden: false, doorsOpen: false, drawersOpen: false, explodeAmount: 0 },
  { id: "scene-3", name: "Scene 3", view: "iso", frontsHidden: true, doorsOpen: false, drawersOpen: false, explodeAmount: 0 },
  { id: "scene-4", name: "Scene 4", view: "iso", frontsHidden: false, doorsOpen: true, drawersOpen: true, explodeAmount: 0 },
];

export function addEasyScene(
  scenes: EasyScene[],
  current: Omit<EasyScene, "id" | "name">,
): EasyScene[] {
  const n = scenes.length + 1;
  return [...scenes, { ...current, id: `scene-${n}-${uid()}`, name: `Scene ${n}` }];
}
