/**
 * Easy Space Builder (باني المساحة / معالج المطبخ) — pure geometry + config.
 *
 * Khazana 4.0 order: type cards → ① shape & sizes (draggable plan polygon)
 * → ② units → ③ appliances → ④ style → ⑤ review (drag/swap in elevation).
 * All plan maths lives here so pointer drags in the modal are thin wrappers
 * and every behaviour is unit-testable without React.
 *
 * Standing rules: cabinet depth is CARCASS depth (front 19 / back 5 are
 * never added or subtracted here); generated cabinets carry methodId null
 * so the manufacturing method follows the active user; generation is one
 * onSetCabinets call in the workspace, i.e. one undo step.
 */
import type { Cabinet, CabinetHandleFinish, CabinetHandleStyle, Settings } from "../types";
import {
  buildSpaceCabinets, spaceCabinetsToCabinets, uniqueGapId,
  type GapIssue, type SpaceApplianceKind, type SpaceCabinetSpec, type SpaceOpening,
  type SpaceShape, type SpaceSpec, type SpaceType,
} from "./easyGap";

export type SbType = "kitchen" | "wardrobe" | "dressing" | "tv" | "laundry" | "vanity";
export type SbLayout = SpaceShape; // straight | L | U | parallel
export type SbCornerStyle = "rotating" | "shelves" | "drawers" | "blind" | "none";
export type SbIsland = "none" | "sink" | "hob";
export type SbUpperMode = "units" | "toCeiling" | "none";
export type SbUpperCorner = "same" | "L" | "deg45" | "none";
export type SbSpecial = "trash" | "spice" | "detergent" | "cutlery";
export type SbApplianceKind = "sink" | "fridge" | "oven" | "hob" | "hood" | "dishwasher";

export interface SbPoint { x: number; z: number }
export interface SbOpening {
  id: string;
  kind: "column" | "beam" | "door" | "window";
  /** Build wall index: 0 back, 1 left/front, 2 right. */
  wallIndex: number;
  /** Near edge from the wall start (left end facing the wall), mm. */
  posMm: number;
  widthMm: number;
  /** Column/beam protrusion into the room, mm. */
  protrusionMm: number;
  sillMm: number;
  heightMm: number;
}
export interface SbAppliance {
  kind: SbApplianceKind;
  on: boolean;
  widthMm: number;
  /** 0 = back wall, 1 = left wall. */
  wallIndex: number;
}
export interface SbStyle {
  frontNameAr: string; frontNameEn: string; frontCode: string; frontColor: string;
  carcassNameAr: string; carcassNameEn: string; carcassCode: string; carcassColor: string;
  doorStyleAr: string; doorStyleEn: string;
  handleAr: string; handleEn: string;
  handleStyle: CabinetHandleStyle; handleFinish: CabinetHandleFinish; handleColor: string;
  worktopNameAr: string; worktopNameEn: string; worktopCode: string; worktopColor: string;
}
export interface SbConfig {
  type: SbType;
  layout: SbLayout;
  /** L/U: the side run is the "second wall" or the "short projection". */
  secondWallMode: "second" | "short";
  ceilingMm: number;
  cornerStyle: SbCornerStyle;
  island: SbIsland;
  /** Base-unit height INCLUDING worktop (Khazana default 90cm). */
  baseHeightWithWorktopMm: number;
  toeKickMm: number;
  specials: SbSpecial[];
  upperMode: SbUpperMode;
  upperHeightMm: number;
  upperCorner: SbUpperCorner;
  appliances: SbAppliance[];
  style: SbStyle;
}

export const SB_DEFAULT_STYLE: SbStyle = {
  frontNameAr: "جوز طبيعي", frontNameEn: "Natural walnut", frontCode: "105", frontColor: "#8a5a34",
  carcassNameAr: "أبيض مطفي", carcassNameEn: "Matt white", carcassCode: "106", carcassColor: "#f4f3ef",
  doorStyleAr: "سادة", doorStyleEn: "Plain",
  handleAr: "مقبض بار طويل", handleEn: "Long bar handle",
  handleStyle: "bar", handleFinish: "black", handleColor: "#1f2328",
  worktopNameAr: "كوارتز أبيض", worktopNameEn: "White quartz", worktopCode: "21", worktopColor: "#eef0f2",
};

export function defaultSbConfig(): SbConfig {
  return {
    type: "kitchen", layout: "U", secondWallMode: "second", ceilingMm: 2800,
    cornerStyle: "rotating", island: "none",
    baseHeightWithWorktopMm: 900, toeKickMm: 100, specials: [],
    upperMode: "units", upperHeightMm: 720, upperCorner: "same",
    appliances: [
      { kind: "sink", on: true, widthMm: 900, wallIndex: 0 },
      { kind: "fridge", on: true, widthMm: 900, wallIndex: 1 },
      { kind: "oven", on: true, widthMm: 600, wallIndex: 0 },
      { kind: "hob", on: true, widthMm: 600, wallIndex: 0 },
      { kind: "hood", on: true, widthMm: 900, wallIndex: 0 },
      { kind: "dishwasher", on: false, widthMm: 600, wallIndex: 0 },
    ],
    style: { ...SB_DEFAULT_STYLE },
  };
}

/* ================= plan polygon geometry ================= */

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
export const snapMm = (v: number, step = 10) => Math.round(v / step) * step;

/**
 * Plan corners (mm, x right, z toward viewer/front; back wall at z=0).
 * straight: 2 pts · L: left-front → back-left → back-right ·
 * U: left-front → back-left → back-right → right-front ·
 * parallel: back segment (0,1) + front segment (2,3).
 */
export function defaultSbPoints(layout: SbLayout, backMm = 4200, sideMm = 3000): SbPoint[] {
  const back = clamp(backMm, 1800, 9000);
  const side = clamp(sideMm, 1200, 6000);
  switch (layout) {
    case "straight": return [{ x: 0, z: 0 }, { x: back, z: 0 }];
    case "L": return [{ x: 0, z: side }, { x: 0, z: 0 }, { x: back, z: 0 }];
    case "U": return [
      { x: 0, z: side }, { x: 0, z: 0 }, { x: back, z: 0 }, { x: back, z: side },
    ];
    case "parallel": return [
      { x: 0, z: 0 }, { x: back, z: 0 }, { x: 0, z: 2400 }, { x: back, z: 2400 },
    ];
  }
}

export interface SbSegment { a: SbPoint; b: SbPoint; lengthMm: number }
/** Raw polyline segments in point order. */
export function sbSegments(layout: SbLayout, pts: SbPoint[]): SbSegment[] {
  const pairs: Array<[number, number]> = layout === "parallel"
    ? [[0, 1], [2, 3]]
    : pts.slice(0, -1).map((_, i) => [i, i + 1] as [number, number]);
  return pairs.map(([i, j]) => ({
    a: pts[i], b: pts[j],
    lengthMm: Math.round(Math.hypot(pts[j].x - pts[i].x, pts[j].z - pts[i].z)),
  }));
}

/** Build-wall index → raw segment index (0 back, 1 left/front, 2 right). */
export function sbWallSegment(layout: SbLayout, wallIndex: number): number {
  if (layout === "L") return wallIndex === 0 ? 1 : 0;
  if (layout === "U") return wallIndex === 0 ? 1 : wallIndex === 1 ? 0 : 2;
  return wallIndex; // straight / parallel
}
export function sbWallCount(layout: SbLayout): number {
  return layout === "straight" ? 1 : layout === "U" ? 3 : 2;
}
/** Wall lengths in build order [back, left/front, right]. */
export function sbWallLengths(layout: SbLayout, pts: SbPoint[]): number[] {
  const segs = sbSegments(layout, pts);
  return Array.from({ length: sbWallCount(layout) }, (_, w) =>
    segs[sbWallSegment(layout, w)]?.lengthMm ?? 0);
}

/** Interior angle (deg, 0–180) at a polyline corner. */
export function sbCornerAngleDeg(prev: SbPoint, at: SbPoint, next: SbPoint): number {
  const v1 = { x: prev.x - at.x, z: prev.z - at.z };
  const v2 = { x: next.x - at.x, z: next.z - at.z };
  const d = Math.hypot(v1.x, v1.z) * Math.hypot(v2.x, v2.z);
  if (d === 0) return 90;
  const cos = clamp((v1.x * v2.x + v1.z * v2.z) / d, -1, 1);
  return Math.round((Math.acos(cos) * 180) / Math.PI);
}
/** Angle shown at each draggable corner (null for free ends). */
export function sbPointAngles(layout: SbLayout, pts: SbPoint[]): Array<number | null> {
  return pts.map((p, i) => {
    if (layout === "parallel" || i === 0 || i === pts.length - 1) return null;
    return sbCornerAngleDeg(pts[i - 1], p, pts[i + 1]);
  });
}
/** Corner angles in build order for buildSpaceCabinets. */
export function sbBuildAngles(layout: SbLayout, pts: SbPoint[]): number[] {
  if (layout === "L") return [sbCornerAngleDeg(pts[0], pts[1], pts[2])];
  if (layout === "U") return [
    sbCornerAngleDeg(pts[0], pts[1], pts[2]),
    sbCornerAngleDeg(pts[1], pts[2], pts[3]),
  ];
  return [];
}

/** Drag a plan corner (snapped, kept inside a sane room box). */
export function dragSbCorner(pts: SbPoint[], index: number, to: SbPoint, snap = 10): SbPoint[] {
  return pts.map((p, i) => (i === index
    ? { x: clamp(snapMm(to.x, snap), -2000, 12000), z: clamp(snapMm(to.z, snap), -2000, 9000) }
    : p));
}

/**
 * Type an exact wall length: move the segment's far end along its current
 * direction so the wall becomes exactly lengthMm (clamped 600–12000).
 * For the left wall of L/U the free front end moves, keeping the back
 * corner fixed; for the back wall the right corner moves.
 */
export function setSbWallLength(
  layout: SbLayout, pts: SbPoint[], wallIndex: number, lengthMm: number,
): SbPoint[] {
  const segIdx = sbWallSegment(layout, wallIndex);
  const pairs: Array<[number, number]> = layout === "parallel"
    ? [[0, 1], [2, 3]]
    : pts.slice(0, -1).map((_, i) => [i, i + 1] as [number, number]);
  const [i, j] = pairs[segIdx];
  if (i === undefined) return pts;
  // Anchor the back corner: left wall (segment 0 of L/U) anchors point j.
  const anchorLeft = (layout === "L" || layout === "U") && segIdx === 0;
  const anchor = anchorLeft ? pts[j] : pts[i];
  const movingIdx = anchorLeft ? i : j;
  const moving = pts[movingIdx];
  const dx = moving.x - anchor.x;
  const dz = moving.z - anchor.z;
  const len = Math.hypot(dx, dz) || 1;
  const want = clamp(Math.round(lengthMm), 600, 12000);
  const next = {
    x: Math.round(anchor.x + (dx / len) * want),
    z: Math.round(anchor.z + (dz / len) * want),
  };
  return pts.map((p, k) => (k === movingIdx ? next : p));
}

/** Project a plan point onto a segment; returns mm from segment start a. */
export function projectOnSegmentMm(p: SbPoint, a: SbPoint, b: SbPoint): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  if (len2 === 0) return 0;
  const t = clamp(((p.x - a.x) * dx + (p.z - a.z) * dz) / len2, 0, 1);
  return Math.round(t * Math.sqrt(len2));
}

/**
 * Segment endpoints in "facing the wall" order (posMm measured from the
 * left end when facing that wall, matching buildSpaceCabinets):
 * back wall left→right, left wall back→front, right wall back→front,
 * parallel front wall left→right.
 */
export function sbWallEndpoints(
  layout: SbLayout, pts: SbPoint[], wallIndex: number,
): { a: SbPoint; b: SbPoint; lengthMm: number } {
  const seg = sbSegments(layout, pts)[sbWallSegment(layout, wallIndex)];
  if (!seg) return { a: { x: 0, z: 0 }, b: { x: 0, z: 0 }, lengthMm: 0 };
  // Left wall segment runs front→back in point order; flip to back→front.
  if ((layout === "L" || layout === "U") && wallIndex === 1) {
    return { a: seg.b, b: seg.a, lengthMm: seg.lengthMm };
  }
  return seg;
}

/** Point at posMm along a wall (plan coords) + unit direction. */
export function sbWallPoint(
  layout: SbLayout, pts: SbPoint[], wallIndex: number, posMm: number,
): { point: SbPoint; dir: SbPoint; normal: SbPoint } {
  const { a, b, lengthMm } = sbWallEndpoints(layout, pts, wallIndex);
  const len = lengthMm || 1;
  const dir = { x: (b.x - a.x) / len, z: (b.z - a.z) / len };
  // Inward normal (into the room): rotate dir; back wall dir +x → +z.
  let normal = { x: -dir.z, z: dir.x };
  if (wallIndex === 2) normal = { x: dir.z, z: -dir.x }; // right wall → -x
  if (layout === "parallel" && wallIndex === 1) normal = { x: dir.z, z: -dir.x };
  const t = clamp(posMm, 0, len);
  return { point: { x: a.x + dir.x * t, z: a.z + dir.z * t }, dir, normal };
}

/** Drag a column/opening along its wall to a plan point. */
export function dragSbOpening(
  layout: SbLayout, pts: SbPoint[], opening: SbOpening, to: SbPoint, snap = 10,
): SbOpening {
  const { a, b, lengthMm } = sbWallEndpoints(layout, pts, opening.wallIndex);
  const raw = projectOnSegmentMm(to, a, b) - opening.widthMm / 2;
  const posMm = clamp(snapMm(raw, snap), 0, Math.max(0, lengthMm - opening.widthMm));
  return { ...opening, posMm };
}
/** Distance from the right end of the wall (من يمين الحائط) / left end. */
export function sbOpeningFromRight(layout: SbLayout, pts: SbPoint[], o: SbOpening): number {
  const len = sbWallEndpoints(layout, pts, o.wallIndex).lengthMm;
  return Math.max(0, len - o.posMm - o.widthMm);
}
export function setSbOpeningFromRight(
  layout: SbLayout, pts: SbPoint[], o: SbOpening, fromRightMm: number,
): SbOpening {
  const len = sbWallEndpoints(layout, pts, o.wallIndex).lengthMm;
  return { ...o, posMm: clamp(len - o.widthMm - Math.round(fromRightMm), 0, Math.max(0, len - o.widthMm)) };
}
export function setSbOpeningFromLeft(
  layout: SbLayout, pts: SbPoint[], o: SbOpening, fromLeftMm: number,
): SbOpening {
  const len = sbWallEndpoints(layout, pts, o.wallIndex).lengthMm;
  return { ...o, posMm: clamp(Math.round(fromLeftMm), 0, Math.max(0, len - o.widthMm)) };
}

/* ================= build specs from config ================= */

const SB_SPACE_TYPE: Record<SbType, SpaceType> = {
  kitchen: "kitchen", laundry: "kitchen", vanity: "kitchen",
  wardrobe: "wardrobe", dressing: "dressing", tv: "wardrobe",
};
const SPECIAL_LABEL: Record<SbSpecial, { en: string; ar: string }> = {
  trash: { en: "Trash pull-out", ar: "سلة مهملات" },
  spice: { en: "Spice rack", ar: "رف بهارات" },
  detergent: { en: "Detergent basket", ar: "سلة منظفات" },
  cutlery: { en: "Cutlery organiser", ar: "منظم معالق" },
};
const CORNER_LABEL: Record<SbCornerStyle, { en: string; ar: string }> = {
  rotating: { en: "Corner — rotating shelves", ar: "ركنة بأرفف دوّارة" },
  shelves: { en: "Corner — shelves", ar: "ركنة بأرفف" },
  drawers: { en: "Corner — drawers", ar: "ركنة بأدراج" },
  blind: { en: "Blind corner", ar: "ركنة عمياء" },
  none: { en: "Corner", ar: "ركنة" },
};

export interface SbBuild {
  cabinets: SpaceCabinetSpec[];
  review: GapIssue[];
  wallLengthsMm: number[];
}

export function buildSbSpecs(
  config: SbConfig, pts: SbPoint[], openings: SbOpening[], settings?: Settings,
): SbBuild {
  const wallLengthsMm = sbWallLengths(config.layout, pts);
  const spaceOpenings: SpaceOpening[] = openings
    .filter((o) => o.wallIndex < wallLengthsMm.length)
    .map((o) => ({
      id: o.id, wallIndex: o.wallIndex,
      kind: o.kind === "beam" ? "column" : o.kind,
      posMm: o.posMm, widthMm: o.widthMm, sillMm: o.sillMm, heightMm: o.heightMm,
    }));
  const appliances = config.type === "kitchen" || config.type === "laundry" || config.type === "vanity"
    ? config.appliances
      .filter((a) => a.on && a.kind !== "hood" && a.wallIndex < wallLengthsMm.length)
      .map((a) => ({
        wallIndex: a.wallIndex,
        kind: a.kind as SpaceApplianceKind,
        widthMm: a.widthMm,
      }))
    : [];
  const spec: SpaceSpec = {
    type: SB_SPACE_TYPE[config.type],
    shape: config.layout,
    wallLengthsMm,
    cornerAnglesDeg: sbBuildAngles(config.layout, pts),
    ceilingMm: config.ceilingMm,
    openings: spaceOpenings,
    appliances,
    colours: { fronts: config.style.frontColor, carcass: config.style.carcassColor, worktop: config.style.worktopColor },
  };
  // Base height incl. worktop → carcass height = total − 30mm worktop.
  const baseHeightMm = clamp(config.baseHeightWithWorktopMm - 30, 600, 1100);
  const built = buildSpaceCabinets(spec, {
    settings,
    baseHeightMm,
    includeWallUnits: config.upperMode !== "none",
    includeTallUnit: config.type === "kitchen",
  });
  let cabinets = built.cabinets.map((c) => ({ ...c }));

  // Upper units: chosen height / to-ceiling (elevation stays 1460).
  if (config.upperMode !== "none") {
    cabinets = cabinets.map((c) => {
      if (c.type !== "wall") return c;
      const h = config.upperMode === "toCeiling"
        ? Math.max(400, config.ceilingMm - c.elevationMm - 50)
        : clamp(config.upperHeightMm, 400, Math.max(400, config.ceilingMm - c.elevationMm - 50));
      return { ...c, heightMm: h };
    });
    if (config.upperCorner === "none") {
      // Drop wall units that sit in a corner (first on each side wall).
      const seen = new Set<number>();
      cabinets = cabinets.filter((c) => {
        if (c.type !== "wall" || c.wallIndex === 0) return true;
        if (!seen.has(c.wallIndex)) { seen.add(c.wallIndex); return false; }
        return true;
      });
    } else if (config.upperCorner === "deg45" || config.upperCorner === "L") {
      const first = cabinets.find((c) => c.type === "wall" && c.wallIndex > 0);
      if (first) {
        first.nameEn = config.upperCorner === "deg45" ? "Wall corner 45°" : "Wall corner L";
        first.nameAr = config.upperCorner === "deg45" ? "ركنة علوية 45" : "ركنة علوية L";
      }
    }
  }

  // Lower corner style: label the first base unit on a side wall.
  if ((config.layout === "L" || config.layout === "U") && config.cornerStyle !== "none") {
    const corner = cabinets.find((c) => c.wallIndex === 1 && c.elevationMm === 0);
    if (corner) {
      corner.nameEn = CORNER_LABEL[config.cornerStyle].en;
      corner.nameAr = CORNER_LABEL[config.cornerStyle].ar;
      if (config.cornerStyle === "shelves" || config.cornerStyle === "rotating") corner.inside = "shelves";
      if (config.cornerStyle === "drawers") corner.inside = "drawers";
    }
  }

  // Special base units rename plain base/drawer units in order.
  const plain = cabinets.filter((c) =>
    c.elevationMm === 0 && (c.inside === "doors" || c.inside === "drawers") && c.wallIndex === 0);
  config.specials.forEach((sp, i) => {
    const target = plain[i];
    if (!target) return;
    target.nameEn = SPECIAL_LABEL[sp].en;
    target.nameAr = SPECIAL_LABEL[sp].ar;
    target.inside = sp === "cutlery" ? "drawers" : "doors";
  });

  // Island: one real unit centred in front of the back wall.
  if (config.island !== "none" && config.type === "kitchen") {
    const backLen = wallLengthsMm[0] ?? 3600;
    const w = Math.min(2100, Math.max(1200, backLen - 1800));
    const x = Math.round((backLen - w) / 2);
    cabinets.push({
      id: "space-island-1",
      nameEn: config.island === "sink" ? "Island with sink" : "Island with hob",
      nameAr: config.island === "sink" ? "جزيرة بالحوض" : "جزيرة بالمسطح",
      type: config.island === "sink" ? "sinkBase" : "base",
      inside: config.island === "sink" ? "sink" : "drawers",
      widthMm: w, heightMm: baseHeightMm, depthMm: 900,
      elevationMm: 0, wallIndex: 0, posMm: x,
      plan: { x, z: 1500, rotDeg: 180, wallId: "Island" },
      layout: { x, y: 0 },
      frontColor: config.style.frontColor,
    });
  }

  const review = [...built.review];
  if (config.appliances.some((a) => a.kind === "hood" && a.on)) {
    review.push({
      level: "info", code: "sb.hood",
      messageEn: "Hood noted above the hob — no cabinet is generated for it.",
      messageAr: "الشفاط فوق الطباخ — لا تُنشأ له خزانة.",
    });
  }
  return { cabinets, review, wallLengthsMm };
}

/* ================= review-step edits (drag / swap / resize) ================= */

export type SbReviewUnit = SpaceCabinetSpec;

const sameRun = (a: SbReviewUnit, b: SbReviewUnit) =>
  a.wallIndex === b.wallIndex && a.elevationMm === b.elevationMm && a.id !== "space-island-1" && b.id !== "space-island-1";

/** Swap two units' positions in the run (drag one onto another). */
export function swapSbReviewUnits(units: SbReviewUnit[], idA: string, idB: string): SbReviewUnit[] {
  const a = units.find((u) => u.id === idA);
  const b = units.find((u) => u.id === idB);
  if (!a || !b || !sameRun(a, b)) return units;
  // Re-lay the run segment between them so widths never overlap: sort the
  // run, swap order, then reassign posMm from the run's original start.
  const run = units.filter((u) => sameRun(u, a) || u.id === a.id)
    .sort((x, y) => x.posMm - y.posMm);
  const ia = run.findIndex((u) => u.id === idA);
  const ib = run.findIndex((u) => u.id === idB);
  if (ia < 0 || ib < 0) return units;
  const order = [...run];
  [order[ia], order[ib]] = [order[ib], order[ia]];
  const start = run[0].posMm;
  const posById = new Map<string, number>();
  let cursor = start;
  // Preserve gaps: total span stays, distribute original gaps in order.
  const gaps: number[] = [];
  for (let i = 1; i < run.length; i++) {
    gaps.push(Math.max(0, run[i].posMm - (run[i - 1].posMm + run[i - 1].widthMm)));
  }
  order.forEach((u, i) => {
    posById.set(u.id, cursor);
    cursor += u.widthMm + (gaps[i] ?? 0);
  });
  return units.map((u) => {
    const pos = posById.get(u.id);
    if (pos === undefined) return u;
    return {
      ...u, posMm: pos, layout: { ...u.layout, x: pos },
      plan: planAtPos(u, pos),
    };
  });
}

function planAtPos(u: SbReviewUnit, pos: number): SbReviewUnit["plan"] {
  const p = { ...u.plan };
  if (p.rotDeg === 0 || p.rotDeg === 180) p.x = pos;
  else p.z = pos;
  return p;
}

/** يسار / يمين: swap with the neighbour in the same run. */
export function moveSbReviewUnit(
  units: SbReviewUnit[], id: string, dir: "left" | "right",
): SbReviewUnit[] {
  const me = units.find((u) => u.id === id);
  if (!me) return units;
  const run = units.filter((u) => sameRun(u, me) || u.id === id)
    .sort((x, y) => x.posMm - y.posMm);
  const i = run.findIndex((u) => u.id === id);
  const j = dir === "left" ? i - 1 : i + 1;
  if (j < 0 || j >= run.length) return units;
  return swapSbReviewUnits(units, id, run[j].id);
}

export function deleteSbReviewUnit(units: SbReviewUnit[], id: string): SbReviewUnit[] {
  return units.filter((u) => u.id !== id);
}

/** إضافة وحدة: a 600 base/wall unit right after the selected one. */
export function addSbReviewUnit(
  units: SbReviewUnit[], afterId: string | null, frontColor?: string,
): SbReviewUnit[] {
  const after = units.find((u) => u.id === afterId) ?? units[units.length - 1];
  const taken = units.map((u) => u.id);
  const id = uniqueGapId("space-added-1", taken);
  const wall = after?.wallIndex ?? 0;
  const elev = after?.elevationMm ?? 0;
  const pos = after ? after.posMm + after.widthMm : 0;
  const isWall = elev > 0;
  const unit: SbReviewUnit = {
    id,
    nameEn: isWall ? "Wall unit" : "Base unit",
    nameAr: isWall ? "وحدة علوية" : "وحدة سفلية",
    type: isWall ? "wall" : "base",
    inside: isWall ? "doors" : "drawers",
    widthMm: 600, heightMm: after?.heightMm ?? (isWall ? 720 : 870),
    depthMm: after?.depthMm ?? (isWall ? 320 : 560),
    elevationMm: elev, wallIndex: wall, posMm: pos,
    plan: after ? planAtPos({ ...after, id }, pos) : { x: pos, z: 0, rotDeg: 0, wallId: "Wall 1 (back)" },
    layout: { x: pos, y: elev },
    ...(frontColor ? { frontColor } : {}),
  };
  return [...units, unit];
}

/** Sliders الأبعاد الكلية — width/height/carcass-depth in mm, clamped. */
export function resizeSbReviewUnit(
  units: SbReviewUnit[], id: string,
  patch: Partial<{ widthMm: number; heightMm: number; depthMm: number }>,
): SbReviewUnit[] {
  return units.map((u) => (u.id === id ? {
    ...u,
    widthMm: patch.widthMm !== undefined ? clamp(Math.round(patch.widthMm), 200, 2400) : u.widthMm,
    heightMm: patch.heightMm !== undefined ? clamp(Math.round(patch.heightMm), 200, 2800) : u.heightMm,
    depthMm: patch.depthMm !== undefined ? clamp(Math.round(patch.depthMm), 180, 1000) : u.depthMm,
  } : u));
}

/** Review warnings: overlaps / past wall end, in both languages. */
export function sbReviewWarnings(
  units: SbReviewUnit[], wallLengthsMm: number[],
): GapIssue[] {
  const out: GapIssue[] = [];
  const runs = new Map<string, SbReviewUnit[]>();
  for (const u of units) {
    if (u.id === "space-island-1") continue;
    const key = `${u.wallIndex}:${u.elevationMm}`;
    runs.set(key, [...(runs.get(key) ?? []), u]);
    const len = wallLengthsMm[u.wallIndex];
    if (len !== undefined && u.posMm + u.widthMm > len + 1) {
      out.push({
        level: "warn", code: "sb.pastWall", wallIndex: u.wallIndex, cabinetId: u.id,
        messageEn: `${u.nameEn} runs past the end of wall ${u.wallIndex + 1}.`,
        messageAr: `«${u.nameAr}» تتجاوز نهاية الحائط ${u.wallIndex + 1}.`,
      });
    }
  }
  for (const run of runs.values()) {
    const sorted = [...run].sort((a, b) => a.posMm - b.posMm);
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].posMm < sorted[i - 1].posMm + sorted[i - 1].widthMm - 1) {
        out.push({
          level: "warn", code: "sb.overlap", cabinetId: sorted[i].id,
          messageEn: `${sorted[i].nameEn} overlaps ${sorted[i - 1].nameEn}.`,
          messageAr: `«${sorted[i].nameAr}» تتداخل مع «${sorted[i - 1].nameAr}».`,
        });
      }
    }
  }
  return out;
}

/* ================= generation ================= */

/**
 * Review specs → real project cabinets. methodId null, carcass depth as
 * reviewed, toe-kick / handle from the wizard, Arabic names in Arabic UI.
 */
export function generateSbCabinets(
  units: SbReviewUnit[], config: SbConfig, settings: Settings,
  existingIds: string[], lang: "ar" | "en",
): Cabinet[] {
  const taken = [...existingIds];
  return spaceCabinetsToCabinets(units, settings).map((cab, i) => {
    const spec = units[i];
    const id = uniqueGapId(cab.id, taken);
    taken.push(id);
    const floorUnit = spec.elevationMm === 0 && spec.type !== "wall";
    return {
      ...cab,
      id,
      methodId: null,
      name: `${lang === "ar" ? spec.nameAr : spec.nameEn} ${Math.round(spec.widthMm / 10)}`,
      depth: spec.depthMm, // carcass depth, exactly as reviewed
      ...(floorUnit ? { kickHeight: config.toeKickMm } : {}),
      handleStyle: config.style.handleStyle,
      handleFinish: config.style.handleFinish,
    };
  });
}

/** One undoable generation step: replace-all or add-to-existing. */
export function applySbGeneration(
  existing: Cabinet[], generated: Cabinet[], mode: "add" | "replace",
): Cabinet[] {
  return mode === "replace" ? [...generated] : [...existing, ...generated];
}
