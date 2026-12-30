/**
 * Easy Mode gap-fill — pure logic (no React, no Three.js, no storage).
 *
 * The Khazana-style Easy rebuild needs a set of small, deterministic models
 * the UI can drive without inventing geometry in components:
 *   1. Space Builder   — room shape/walls/openings/appliances → cabinet specs
 *   2. Draw Unit       — drag-line sections/floors/voids → rows/columns
 *   3. Catalogs        — 16 door styles, handles, hinges, grain, LED
 *   4. Quick actions   — pure Cabinet[] transforms (notch/angle/repeat/…)
 *   5. Shop drawings   — printable cover/plan/elevations HTML (PDF via print)
 *   6. Quote rules     — per linear metre / per m² / per unit + margin/tax
 *   7. Manufacturing   — part labels (pseudo-QR), assembly report, boards,
 *                        drilling + kerf/trim/edge-band defaults & validation
 *   8. Misc            — My Units (localStorage-safe JSON), measurement
 *                        overlay data, cm/mm formatting, settings search,
 *                        simple (NON-crypto) password-lock hash check
 *
 * Standing workshop rules honoured everywhere:
 *  - Cabinet depth is the CARCASS (box) depth, never overall depth. Nothing
 *    here adds or subtracts a front (19mm) or a back (5mm).
 *  - Generated cabinets carry methodId: null, so the manufacturing method
 *    follows the ACTIVE user (Izzat / Mohammad), never locked at creation.
 *  - Plan x/z is the footprint MIN corner (x from the left wall, z from the
 *    back wall); rotDeg is the front direction (0 = +z back wall,
 *    90 = +x left wall, 180 = -z front/parallel wall, 270 = -x right wall).
 *    layout.x/y is the front-view position / elevation above the floor.
 *  - Deterministic: no Date, no Math.random, no uid(). New ids are derived
 *    from existing ids, so the same input always yields the same output
 *    (safe for undo snapshots and tests). Prices are editable starting
 *    points, never presented as real supplier prices.
 */
import type { Cabinet, CabinetType, ColumnSpec, Part, RowSpec, Settings } from "../types";
import { DEFAULT_SETTINGS, makeCabinet, mkColumn, mkDoor, mkDrawer } from "./defaults";
import { DEFAULT_SHEET_PRICES, formatMoney } from "./easyPlaylist";

/* ================= shared helpers ================= */

const roundMm = (v: number): number => Math.round(Number.isFinite(v) ? v : 0);
const clamp = (v: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
const money = (v: number): number => Math.round((Number.isFinite(v) ? v : 0) * 100) / 100;
const posMm = (v: number | undefined, fallback: number): number =>
  Number.isFinite(v) && (v as number) > 0 ? roundMm(v as number) : fallback;

export interface GapIssue {
  level: "error" | "warn" | "info";
  code: string;
  messageEn: string;
  messageAr: string;
  wallIndex?: number;
  cabinetId?: string;
}

const issue = (
  level: GapIssue["level"],
  code: string,
  messageEn: string,
  messageAr: string,
  extra?: Partial<GapIssue>,
): GapIssue => ({ level, code, messageEn, messageAr, ...extra });

/** Deep-clone a cabinet (plain JSON data only — cabinets always are). */
export function cloneCabinet(cab: Cabinet): Cabinet {
  return JSON.parse(JSON.stringify(cab)) as Cabinet;
}

/** Deterministic fresh id: `${base}-2`, `${base}-3`, … avoiding `taken`. */
export function uniqueGapId(base: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  if (!set.has(base)) return base;
  let n = 2;
  while (set.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

const escHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/* =====================================================================
 * 1. SPACE BUILDER
 * ===================================================================== */

export type SpaceType = "kitchen" | "wardrobe" | "dressing";
export type SpaceShape = "straight" | "L" | "U" | "parallel";

export type SpaceOpeningKind = "window" | "door" | "column" | "tv" | "niche";
export interface SpaceOpening {
  id?: string;
  /** 0-based wall the opening sits on. */
  wallIndex: number;
  kind: SpaceOpeningKind;
  /** Distance from the wall start (left end facing the wall) to the opening's near edge, mm. */
  posMm: number;
  widthMm: number;
  /** Bottom of the opening above the floor (window sill). Default: window 1100, others 0. */
  sillMm?: number;
  heightMm?: number;
}

export type SpaceApplianceKind =
  | "sink" | "hob" | "oven" | "fridge" | "dishwasher" | "washer" | "dryer";
export interface SpaceAppliance {
  id?: string;
  wallIndex: number;
  kind: SpaceApplianceKind;
  /** Near edge from the wall start, mm. Omit to auto-place after the previous item. */
  posMm?: number;
  widthMm?: number;
}

export interface SpaceColours {
  carcass?: string;
  fronts?: string;
  worktop?: string;
  accent?: string;
}

export interface SpaceSpec {
  type: SpaceType;
  shape: SpaceShape;
  /** One length per wall: straight 1 · L 2 · parallel 2 · U 3 (back, left, right). */
  wallLengthsMm: number[];
  /** Interior corner angle between wall i and wall i+1, degrees (default 90). */
  cornerAnglesDeg?: number[];
  ceilingMm: number;
  openings?: SpaceOpening[];
  appliances?: SpaceAppliance[];
  colours?: SpaceColours;
}

export interface SpaceOptions {
  /** Carcass depth of floor/tall units (default 560). */
  baseDepthMm?: number;
  /** Carcass depth of wall units (default 320). */
  wallDepthMm?: number;
  /** Floor unit height incl. toe-kick (default 870 kitchen, wardrobe uses tall units). */
  baseHeightMm?: number;
  /** Wall-unit elevation above floor (default 1460). */
  wallElevationMm?: number;
  includeWallUnits?: boolean;
  /** Add one tall pantry unit at the start of the first long kitchen wall. */
  includeTallUnit?: boolean;
  /** Gap between the two runs of a parallel kitchen (default 1200). */
  parallelGapMm?: number;
  settings?: Settings;
}

export const SPACE_WALL_COUNT: Record<SpaceShape, number> = {
  straight: 1, L: 2, parallel: 2, U: 3,
};

export const SPACE_APPLIANCE_DEFAULT_WIDTH: Record<SpaceApplianceKind, number> = {
  sink: 900, hob: 600, oven: 600, fridge: 900, dishwasher: 600, washer: 600, dryer: 600,
};

const APPLIANCE_LABEL: Record<SpaceApplianceKind, { en: string; ar: string }> = {
  sink: { en: "Sink", ar: "مجلى" },
  hob: { en: "Hob", ar: "غاز / طباخ" },
  oven: { en: "Oven tower", ar: "برج فرن" },
  fridge: { en: "Fridge", ar: "ثلاجة" },
  dishwasher: { en: "Dishwasher gap", ar: "مكان جلاية" },
  washer: { en: "Washer gap", ar: "مكان غسالة" },
  dryer: { en: "Dryer gap", ar: "مكان نشافة" },
};

/** Validate a SpaceSpec. Errors block generation; warnings are review notes. */
export function validateSpaceSpec(spec: SpaceSpec): GapIssue[] {
  const out: GapIssue[] = [];
  const want = SPACE_WALL_COUNT[spec.shape];
  if (!Array.isArray(spec.wallLengthsMm) || spec.wallLengthsMm.length !== want) {
    out.push(issue("error", "space.wallCount",
      `${spec.shape} needs ${want} wall length(s), got ${spec.wallLengthsMm?.length ?? 0}.`,
      `الشكل ${spec.shape} يحتاج ${want} طول جدار.`));
  }
  (spec.wallLengthsMm ?? []).forEach((len, i) => {
    if (!Number.isFinite(len) || len < 600) {
      out.push(issue("error", "space.wallTooShort",
        `Wall ${i + 1} is ${roundMm(len)}mm — under the 600mm minimum.`,
        `الجدار ${i + 1} قصير جدًا (أقل من ٦٠٠ مم).`, { wallIndex: i }));
    } else if (len > 12000) {
      out.push(issue("warn", "space.wallVeryLong",
        `Wall ${i + 1} is ${roundMm(len)}mm — check the measurement.`,
        `الجدار ${i + 1} طويل جدًا — تحقق من المقاس.`, { wallIndex: i }));
    }
  });
  if (!Number.isFinite(spec.ceilingMm) || spec.ceilingMm < 2000) {
    out.push(issue("error", "space.ceilingLow",
      `Ceiling ${roundMm(spec.ceilingMm)}mm is under 2000mm.`,
      "ارتفاع السقف أقل من ٢٠٠٠ مم."));
  } else if (spec.ceilingMm > 4000) {
    out.push(issue("warn", "space.ceilingHigh",
      `Ceiling ${roundMm(spec.ceilingMm)}mm is unusually high — check it.`,
      "ارتفاع السقف عالٍ بشكل غير معتاد — تحقق منه."));
  }
  const angles = spec.cornerAnglesDeg ?? [];
  const wantAngles = spec.shape === "L" ? 1 : spec.shape === "U" ? 2 : 0;
  for (let i = 0; i < wantAngles; i++) {
    const a = angles[i] ?? 90;
    if (!Number.isFinite(a) || a < 45 || a > 165) {
      out.push(issue("error", "space.angleRange",
        `Corner ${i + 1} angle ${a}° is outside 45–165°.`,
        `زاوية الركن ${i + 1} خارج المجال ٤٥–١٦٥°.`, { wallIndex: i }));
    } else if (Math.abs(a - 90) > 2) {
      out.push(issue("warn", "space.angleNot90",
        `Corner ${i + 1} is ${a}°, not 90° — the corner reserve is widened and a filler/angled unit will be needed.`,
        `الركن ${i + 1} زاويته ${a}° وليست ٩٠° — ستحتاج حشوة أو وحدة مائلة.`, { wallIndex: i }));
    }
  }
  for (const o of spec.openings ?? []) {
    const wallLen = spec.wallLengthsMm?.[o.wallIndex];
    if (wallLen === undefined) {
      out.push(issue("error", "space.openingWall",
        `Opening on wall ${o.wallIndex + 1}, which does not exist.`,
        "فتحة على جدار غير موجود.", { wallIndex: o.wallIndex }));
    } else if (o.posMm < 0 || o.posMm + o.widthMm > wallLen) {
      out.push(issue("error", "space.openingOutside",
        `${o.kind} at ${roundMm(o.posMm)}mm + ${roundMm(o.widthMm)}mm wide runs past wall ${o.wallIndex + 1} (${roundMm(wallLen)}mm).`,
        "الفتحة تتجاوز طول الجدار.", { wallIndex: o.wallIndex }));
    }
    if (o.kind === "window" && (o.sillMm ?? 1100) < 900) {
      out.push(issue("warn", "space.windowLow",
        "Window sill is under 900mm — floor units cannot run under it.",
        "حافة الشباك أقل من ٩٠٠ مم — لا يمكن وضع وحدات سفلية تحته.",
        { wallIndex: o.wallIndex }));
    }
  }
  for (const a of spec.appliances ?? []) {
    const wallLen = spec.wallLengthsMm?.[a.wallIndex];
    const w = a.widthMm ?? SPACE_APPLIANCE_DEFAULT_WIDTH[a.kind];
    if (wallLen === undefined) {
      out.push(issue("error", "space.applianceWall",
        `${a.kind} is on wall ${a.wallIndex + 1}, which does not exist.`,
        "جهاز على جدار غير موجود.", { wallIndex: a.wallIndex }));
    } else if (a.posMm !== undefined && (a.posMm < 0 || a.posMm + w > wallLen)) {
      out.push(issue("error", "space.applianceOutside",
        `${a.kind} at ${roundMm(a.posMm)}mm + ${roundMm(w)}mm runs past wall ${a.wallIndex + 1}.`,
        "الجهاز يتجاوز طول الجدار.", { wallIndex: a.wallIndex }));
    }
    if (spec.type !== "kitchen" && a.kind !== "washer" && a.kind !== "dryer") {
      out.push(issue("warn", "space.applianceType",
        `${a.kind} in a ${spec.type} space — kept, but check it belongs there.`,
        "جهاز مطبخ في مساحة ليست مطبخًا — تحقق منه.", { wallIndex: a.wallIndex }));
    }
  }
  for (const [role, hex] of Object.entries(spec.colours ?? {})) {
    if (hex !== undefined && !/^#[0-9a-fA-F]{6}$/.test(hex)) {
      out.push(issue("warn", "space.colourHex",
        `Colour "${role}" (${hex}) is not a #rrggbb hex — it will be ignored.`,
        `لون «${role}» ليس بصيغة #rrggbb — سيتم تجاهله.`));
    }
  }
  return out;
}

/**
 * How much of a side wall the corner run occupies, given the interior
 * corner angle: depth / tan(angle/2). 90° → exactly the run depth;
 * a sharper corner reserves more, an obtuse corner less.
 */
export function cornerReserveMm(depthMm: number, angleDeg: number): number {
  const a = clamp(angleDeg, 45, 165);
  return Math.round(clamp(depthMm / Math.tan((a * Math.PI) / 360), 200, 1600));
}

export type SpaceInsideKind =
  | "doors" | "drawers" | "shelves" | "open" | "sink" | "oven" | "fridge" | "hanging" | "filler";

export interface SpaceCabinetSpec {
  id: string;
  nameEn: string;
  nameAr: string;
  type: CabinetType;
  widthMm: number;
  heightMm: number;
  /** Carcass (box) depth. */
  depthMm: number;
  elevationMm: number;
  wallIndex: number;
  /** Near edge along its wall, mm from the wall start. */
  posMm: number;
  inside: SpaceInsideKind;
  plan: { x: number; z: number; rotDeg: number; wallId: string };
  layout: { x: number; y: number };
  frontColor?: string;
}

export interface SpaceWallSummary {
  wallIndex: number;
  lengthMm: number;
  /** mm of wall covered by units + reserved appliance/opening gaps. */
  usedMm: number;
  freeMm: number;
  unitCount: number;
}

export interface SpaceBuildResult {
  cabinets: SpaceCabinetSpec[];
  review: GapIssue[];
  walls: SpaceWallSummary[];
}

interface Interval { start: number; end: number }

/** Free segments of [from,to] after removing blocked intervals (merged). */
function freeSegments(from: number, to: number, blocked: Interval[]): Interval[] {
  const sorted = blocked
    .map((b) => ({ start: Math.max(from, b.start), end: Math.min(to, b.end) }))
    .filter((b) => b.end > b.start)
    .sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  let cursor = from;
  for (const b of sorted) {
    if (b.start > cursor) out.push({ start: cursor, end: b.start });
    cursor = Math.max(cursor, b.end);
  }
  if (cursor < to) out.push({ start: cursor, end: to });
  return out;
}

/** Split a run length into unit widths ≤ maxW, summing EXACTLY to lengthMm. */
export function splitRunWidths(lengthMm: number, maxW = 900, minW = 250): number[] {
  const len = roundMm(lengthMm);
  if (len <= 0) return [];
  if (len < minW) return [len];
  const n = Math.max(1, Math.ceil(len / maxW));
  const base = Math.floor(len / n / 10) * 10;
  const widths = Array.from({ length: n }, () => base);
  widths[n - 1] += len - base * n;
  return widths;
}

const WALL_LABEL = [
  { en: "Wall 1 (back)", ar: "الجدار ١ (الخلفي)" },
  { en: "Wall 2 (left)", ar: "الجدار ٢ (الأيسر)" },
  { en: "Wall 3 (right)", ar: "الجدار ٣ (الأيمن)" },
];

/**
 * Generate cabinet specs along the walls of a space.
 *
 * Kitchen: floor units (870 high, 560 carcass) fill every free segment;
 * wall units (320 carcass) run above them except over windows, tall units
 * and appliances. Sink/oven/fridge become real units; hob/dishwasher/
 * washer/dryer reserve a gap with no cabinet. Door/column openings block
 * the full height; a window blocks only what would cross its sill.
 * Wardrobe/dressing: tall units to near the ceiling, hanging inside.
 * L/U side walls start after the corner reserve (angle-aware), so runs
 * never overlap in plan. Anything that cannot fit is reported in `review`
 * — units are never silently resized or dropped.
 */
export function buildSpaceCabinets(spec: SpaceSpec, opts: SpaceOptions = {}): SpaceBuildResult {
  const review = validateSpaceSpec(spec);
  const baseDepth = posMm(opts.baseDepthMm, 560);
  const wallDepth = posMm(opts.wallDepthMm, 320);
  const baseHeight = posMm(opts.baseHeightMm, 870);
  const wallElev = posMm(opts.wallElevationMm, 1460);
  const includeWall = opts.includeWallUnits ?? spec.type === "kitchen";
  const parallelGap = posMm(opts.parallelGapMm, 1200);
  const ceiling = posMm(spec.ceilingMm, 2600);
  const wallCount = Math.min(SPACE_WALL_COUNT[spec.shape], spec.wallLengthsMm?.length ?? 0);
  const frontColor = spec.colours?.fronts && /^#[0-9a-fA-F]{6}$/.test(spec.colours.fronts)
    ? spec.colours.fronts.toLowerCase() : undefined;

  const cabinets: SpaceCabinetSpec[] = [];
  const walls: SpaceWallSummary[] = [];
  let tallPlaced = false;

  const planFor = (wallIndex: number, pos: number, depth: number) => {
    const wallId = spec.shape === "parallel" && wallIndex === 1
      ? "Wall 2 (front)" : WALL_LABEL[wallIndex]?.en ?? `Wall ${wallIndex + 1}`;
    if (wallIndex === 0) return { x: pos, z: 0, rotDeg: 0, wallId };
    if (spec.shape === "parallel") {
      return { x: pos, z: baseDepth + parallelGap, rotDeg: 180, wallId };
    }
    if (wallIndex === 1) return { x: 0, z: pos, rotDeg: 90, wallId };
    // U right wall: footprint min corner against the right wall.
    const backLen = roundMm(spec.wallLengthsMm[0] ?? 0);
    return { x: Math.max(0, backLen - depth), z: pos, rotDeg: 270, wallId };
  };

  for (let wallIndex = 0; wallIndex < wallCount; wallIndex++) {
    const wallLen = roundMm(spec.wallLengthsMm[wallIndex]);
    const angle = spec.cornerAnglesDeg?.[wallIndex - 1] ?? 90;
    const startAt = wallIndex > 0 && (spec.shape === "L" || spec.shape === "U")
      ? cornerReserveMm(baseDepth, angle) : 0;
    if (startAt >= wallLen) {
      review.push(issue("error", "space.cornerEatsWall",
        `Wall ${wallIndex + 1} (${wallLen}mm) is fully taken by the corner reserve (${startAt}mm).`,
        "احتياطي الركن يأخذ الجدار كله.", { wallIndex }));
      walls.push({ wallIndex, lengthMm: wallLen, usedMm: wallLen, freeMm: 0, unitCount: 0 });
      continue;
    }

    const openings = (spec.openings ?? []).filter((o) => o.wallIndex === wallIndex);
    const floorBlocked: Interval[] = [];
    const tallBlocked: Interval[] = [];
    for (const o of openings) {
      const iv = { start: roundMm(o.posMm), end: roundMm(o.posMm + o.widthMm) };
      const sill = o.sillMm ?? (o.kind === "window" ? 1100 : 0);
      if (o.kind === "door" || o.kind === "column") { floorBlocked.push(iv); tallBlocked.push(iv); }
      else if (o.kind === "window") {
        tallBlocked.push(iv);
        if (sill < baseHeight) floorBlocked.push(iv);
      } else if (o.kind === "tv" || o.kind === "niche") {
        tallBlocked.push(iv);
        if (sill < baseHeight) floorBlocked.push(iv);
      }
    }

    // Appliances: fixed positions first, then auto-place in the first fit.
    const appliances = (spec.appliances ?? []).filter((a) => a.wallIndex === wallIndex);
    const placedAppliances: Array<{ kind: SpaceApplianceKind; start: number; width: number }> = [];
    const reserveFor = (a: SpaceAppliance, start: number) => {
      const width = posMm(a.widthMm, SPACE_APPLIANCE_DEFAULT_WIDTH[a.kind]);
      placedAppliances.push({ kind: a.kind, start, width });
      floorBlocked.push({ start, end: start + width });
      if (a.kind === "fridge" || a.kind === "oven" || a.kind === "hob") tallBlocked.push({ start, end: start + width });
    };
    for (const a of appliances.filter((x) => x.posMm !== undefined)) {
      reserveFor(a, Math.max(startAt, roundMm(a.posMm as number)));
    }
    for (const a of appliances.filter((x) => x.posMm === undefined)) {
      const width = posMm(a.widthMm, SPACE_APPLIANCE_DEFAULT_WIDTH[a.kind]);
      const fit = freeSegments(startAt, wallLen, floorBlocked)
        .find((s) => s.end - s.start >= width);
      if (!fit) {
        review.push(issue("error", "space.applianceNoFit",
          `${APPLIANCE_LABEL[a.kind].en} (${width}mm) does not fit on wall ${wallIndex + 1}.`,
          `${APPLIANCE_LABEL[a.kind].ar} لا يتسع على الجدار ${wallIndex + 1}.`, { wallIndex }));
      } else {
        reserveFor(a, fit.start);
      }
    }

    let seq = 0;
    const push = (
      nameEn: string, nameAr: string, type: CabinetType, inside: SpaceInsideKind,
      pos: number, width: number, height: number, depth: number, elevation: number,
    ) => {
      seq++;
      cabinets.push({
        id: `space-w${wallIndex + 1}-${seq}`,
        nameEn, nameAr, type, inside,
        widthMm: roundMm(width), heightMm: roundMm(height), depthMm: roundMm(depth),
        elevationMm: roundMm(elevation), wallIndex, posMm: roundMm(pos),
        plan: planFor(wallIndex, roundMm(pos), roundMm(depth)),
        layout: { x: roundMm(pos), y: roundMm(elevation) },
        ...(frontColor ? { frontColor } : {}),
      });
    };

    // Appliance units (sink / oven tower / fridge housing); gaps stay empty.
    for (const a of placedAppliances) {
      const label = APPLIANCE_LABEL[a.kind];
      if (a.kind === "sink") {
        push(label.en, label.ar, "sinkBase", "sink", a.start, a.width, baseHeight, baseDepth, 0);
      } else if (a.kind === "oven") {
        push(label.en, label.ar, "tall", "oven", a.start, a.width,
          Math.min(ceiling - 50, 2140), baseDepth, 0);
      } else if (a.kind === "fridge") {
        push(label.en, label.ar, "fridgeHousing", "fridge", a.start, a.width,
          Math.min(ceiling - 50, 2140), Math.max(baseDepth, 600), 0);
      } else {
        review.push(issue("info", "space.applianceGap",
          `${label.en}: ${a.width}mm gap reserved on wall ${wallIndex + 1} at ${a.start}mm (no cabinet).`,
          `${label.ar}: تُرك فراغ ${a.width} مم بدون خزانة.`, { wallIndex }));
      }
    }

    const isWardrobe = spec.type !== "kitchen";
    const tallH = Math.min(ceiling - 50, 2600);
    const segments = freeSegments(startAt, wallLen, floorBlocked);
    let sliverMm = 0;
    for (const seg of segments) {
      const segLen = seg.end - seg.start;
      if (segLen < 200) {
        if (segLen > 0) {
          review.push(issue("warn", "space.sliver",
            `Wall ${wallIndex + 1}: ${segLen}mm sliver at ${seg.start}mm is too narrow for a unit — use a filler.`,
            `فراغ ضيق ${segLen} مم — استخدم حشوة.`, { wallIndex }));
          sliverMm += segLen;
        }
        continue;
      }
      let cursor = seg.start;
      let remaining = segLen;
      if (!isWardrobe && opts.includeTallUnit && !tallPlaced && segLen >= 1800) {
        push("Tall pantry", "خزانة طويلة", "tall", "doors", cursor, 600,
          Math.min(ceiling - 50, 2140), baseDepth, 0);
        tallBlocked.push({ start: cursor, end: cursor + 600 });
        cursor += 600; remaining -= 600; tallPlaced = true;
      }
      for (const w of splitRunWidths(remaining, isWardrobe ? 1000 : 900)) {
        if (isWardrobe) {
          push("Wardrobe", "دولاب", "tall", "hanging", cursor, w, tallH, baseDepth, 0);
        } else {
          const drawers = w >= 600;
          push(drawers ? "Drawer unit" : "Base unit", drawers ? "وحدة أدراج" : "وحدة سفلية",
            drawers ? "base" : "doorBase", drawers ? "drawers" : "doors",
            cursor, w, baseHeight, baseDepth, 0);
        }
        cursor += w;
      }
    }
    // Everything else on the wall is a unit, a reserved gap, an opening
    // or the corner reserve — only unfilled slivers count as free.
    const usedMm = wallLen - sliverMm;

    // Wall units above the floor run (kitchen), avoiding windows/tall units.
    if (includeWall && !isWardrobe) {
      const wallH = Math.min(720, ceiling - wallElev - 50);
      if (wallH >= 400) {
        for (const seg of freeSegments(startAt, wallLen, [...tallBlocked, ...floorBlocked.filter(
          (b) => openings.some((o) => (o.kind === "door" || o.kind === "column")
            && roundMm(o.posMm) === b.start))])) {
          let cursor = seg.start;
          for (const w of splitRunWidths(seg.end - seg.start, 900)) {
            if (w >= 250) {
              push("Wall unit", "وحدة علوية", "wall", "doors", cursor, w, wallH, wallDepth, wallElev);
            }
            cursor += w;
          }
        }
      } else {
        review.push(issue("warn", "space.noWallUnitRoom",
          `Ceiling ${ceiling}mm leaves no room for wall units above ${wallElev}mm.`,
          "لا مكان لوحدات علوية تحت هذا السقف.", { wallIndex }));
      }
    }

    walls.push({
      wallIndex, lengthMm: wallLen,
      usedMm: roundMm(usedMm), freeMm: Math.max(0, wallLen - roundMm(usedMm)),
      unitCount: cabinets.filter((c) => c.wallIndex === wallIndex).length,
    });
  }

  if (cabinets.length === 0) {
    review.push(issue("error", "space.noUnits",
      "No units could be placed — check wall lengths, openings and appliances.",
      "لم يمكن وضع أي وحدة — تحقق من الجدران والفتحات والأجهزة."));
  }
  return { cabinets, review, walls };
}

/** Rows for a space cabinet spec's inside kind (heights sum to the body). */
function rowsForSpaceInside(s: SpaceCabinetSpec, kickMm: number): RowSpec[] {
  const bodyH = Math.max(160, s.heightMm - kickMm);
  const doorType = s.widthMm >= 550 ? "double" : "single";
  const row = (h: number, columns: ColumnSpec[]): RowSpec =>
    ({ id: `${s.id}-row-${h}-${columns.length}`, h: roundMm(h), columns });
  const col = (p: Partial<ColumnSpec>): ColumnSpec =>
    ({ ...mkColumn(p), id: `${s.id}-col-${p.shelves ?? 0}-${p.door ? "d" : "o"}-${(p.drawers ?? []).length}` });
  switch (s.inside) {
    case "drawers": {
      const top = Math.max(120, Math.round(bodyH * 0.22));
      const mid = Math.round(bodyH * 0.34);
      const heights = [bodyH - top - mid, mid, top];
      return [row(bodyH, [col({
        drawers: heights.map((frontHeight, i) => ({
          ...mkDrawer(frontHeight, { frontMdf: true }), id: `${s.id}-dr-${i}`,
        })),
      })])];
    }
    case "sink":
      return [row(bodyH, [col({ shelves: 0, door: mkDoor("double") })])];
    case "oven": {
      const drawerH = Math.min(600, Math.round(bodyH * 0.3));
      const ovenH = Math.min(600, Math.round(bodyH * 0.3));
      const topH = Math.max(160, bodyH - drawerH - ovenH);
      return [
        row(drawerH, [col({ drawers: [{ ...mkDrawer(drawerH, { frontMdf: true }), id: `${s.id}-dr-0` }] })]),
        row(ovenH, [col({})]),
        row(topH, [col({ shelves: 1, door: mkDoor(doorType) })]),
      ];
    }
    case "fridge": {
      const appH = Math.min(1800, Math.round(bodyH * 0.85));
      return [row(appH, [col({})]), row(bodyH - appH, [col({ door: mkDoor("double") })])];
    }
    case "hanging":
      return [row(bodyH, [col({
        shelves: 1, rail: bodyH >= 2000 ? "double" : "suits", door: mkDoor(doorType),
      })])];
    case "shelves":
    case "open":
      return [row(bodyH, [col({ shelves: Math.max(1, Math.floor(bodyH / 400)) })])];
    case "filler":
      return [row(bodyH, [col({})])];
    case "doors":
    default:
      return [row(bodyH, [col({
        shelves: bodyH >= 1400 ? 3 : 1, door: mkDoor(doorType),
      })])];
  }
}

/**
 * Turn space specs into real, editable project cabinets. Depth stays the
 * carcass depth; methodId is null (method follows the active user).
 */
export function spaceCabinetsToCabinets(
  specs: SpaceCabinetSpec[],
  settings: Settings = DEFAULT_SETTINGS,
): Cabinet[] {
  return specs.map((s) => {
    const floorUnit = s.elevationMm === 0 && s.type !== "wall" && s.type !== "openWall";
    const kick = floorUnit ? 100 : 0;
    const fresh = makeCabinet(s.type, s.widthMm, s.heightMm, s.depthMm,
      `${s.nameEn} ${Math.round(s.widthMm / 10)}`, settings,
      { hasToeKick: floorUnit, kickHeight: kick });
    return {
      ...fresh,
      id: s.id,
      qty: 1,
      isKitchen: s.type !== "tall" || s.inside === "oven" || s.inside === "doors",
      hasFronts: s.inside !== "open" && s.inside !== "filler",
      hasBack: true,
      methodId: null,
      rows: rowsForSpaceInside(s, kick),
      layout: { ...s.layout },
      plan: { ...s.plan },
      ...(s.frontColor
        ? { frontMaterial: { code: "custom" as const, name: "Space colour", color: s.frontColor } }
        : {}),
    };
  });
}

/* =====================================================================
 * 2. DRAW UNIT — drag-lines model (sections / floors / voids)
 * ===================================================================== */

export type DrawVoidType =
  | "doors" | "drawers" | "flap" | "open" | "hanging" | "shoes" | "shelves";

export const DRAW_VOID_TYPES: Array<{ id: DrawVoidType; nameEn: string; nameAr: string }> = [
  { id: "doors", nameEn: "Doors", nameAr: "أبواب" },
  { id: "drawers", nameEn: "Drawers", nameAr: "أدراج" },
  { id: "flap", nameEn: "Lift-up flap", nameAr: "قلّاب علوي" },
  { id: "open", nameEn: "Open / empty", nameAr: "مفتوح / فارغ" },
  { id: "hanging", nameEn: "Hanging rail", nameAr: "علّاقة ملابس" },
  { id: "shoes", nameEn: "Shoe shelves", nameAr: "أرفف أحذية" },
  { id: "shelves", nameEn: "Shelves", nameAr: "أرفف" },
];

export interface DrawVoid {
  id: string;
  type: DrawVoidType;
  /** Void height, mm. Voids in a section stack bottom → top and sum to the unit height. */
  heightMm: number;
  shelfCount?: number;
  /** fixed = screwed shelf panel; adjustable = shelf pins (default adjustable). */
  shelfKind?: "fixed" | "adjustable";
  /** Internal drawer front heights, bottom → top. Sum should equal heightMm. */
  drawerHeightsMm?: number[];
  drawerCount?: number;
}

export interface DrawSection {
  id: string;
  widthMm: number;
  /** Floors of this section, bottom → top. */
  voids: DrawVoid[];
}

export interface DrawUnitModel {
  widthMm: number;
  heightMm: number;
  /** Carcass (box) depth. */
  depthMm: number;
  /** Vertical divisions, left → right. Widths sum to widthMm. */
  sections: DrawSection[];
}

/** Deterministic id for a new draw piece, derived from the model itself. */
const drawId = (prefix: string, model?: DrawUnitModel): string => {
  const taken = new Set<string>();
  for (const s of model?.sections ?? []) {
    taken.add(s.id);
    for (const v of s.voids) taken.add(v.id);
  }
  let n = taken.size + 1;
  while (taken.has(`${prefix}-${n}`)) n++;
  return `${prefix}-${n}`;
};

/** Equal-split helper: parts sum EXACTLY to total. */
function splitExact(total: number, n: number): number[] {
  const t = roundMm(total);
  const base = Math.floor(t / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? t - base * (n - 1) : base));
}

export function createDrawUnitModel(input: {
  widthMm: number; heightMm: number; depthMm: number;
  sectionCount?: number; floorCount?: number; voidType?: DrawVoidType;
}): DrawUnitModel {
  const widthMm = clamp(roundMm(input.widthMm), 200, 4000);
  const heightMm = clamp(roundMm(input.heightMm), 200, 3000);
  const depthMm = clamp(roundMm(input.depthMm), 150, 1000);
  const sectionCount = clamp(Math.round(input.sectionCount ?? 1), 1, 6);
  const floorCount = clamp(Math.round(input.floorCount ?? 1), 1, 6);
  const widths = splitExact(widthMm, sectionCount);
  const heights = splitExact(heightMm, floorCount);
  return {
    widthMm, heightMm, depthMm,
    sections: widths.map((w, si) => ({
      id: `sec-${si + 1}`,
      widthMm: w,
      voids: heights.map((h, fi) => ({
        id: `sec-${si + 1}-void-${fi + 1}`,
        type: input.voidType ?? "doors",
        heightMm: h,
        shelfCount: 1,
        shelfKind: "adjustable" as const,
      })),
    })),
  };
}

const cloneModel = (m: DrawUnitModel): DrawUnitModel =>
  JSON.parse(JSON.stringify(m)) as DrawUnitModel;

/** Horizontal floor bands when every section shares the same void boundaries. */
export interface DrawFloor { index: number; yMm: number; heightMm: number; aligned: boolean }
export function drawFloors(model: DrawUnitModel): DrawFloor[] {
  const first = model.sections[0];
  if (!first) return [];
  const aligned = model.sections.every((s) =>
    s.voids.length === first.voids.length
    && s.voids.every((v, i) => v.heightMm === first.voids[i].heightMm));
  let y = 0;
  return first.voids.map((v, index) => {
    const floor = { index, yMm: y, heightMm: v.heightMm, aligned };
    y += v.heightMm;
    return floor;
  });
}

export interface DrawLine {
  id: string;
  kind: "shelf" | "divider";
  /** Shelf line: mm from unit bottom. Divider line: mm from unit left. */
  positionMm: number;
  sectionId?: string;
  /** Index of the void below (shelf) or section left of (divider) the line. */
  index: number;
}

/** Every draggable line in the model (shelf lines + divider lines). */
export function drawLines(model: DrawUnitModel): DrawLine[] {
  const lines: DrawLine[] = [];
  let x = 0;
  model.sections.forEach((s, si) => {
    if (si > 0) {
      lines.push({ id: `divider-${si}`, kind: "divider", positionMm: x, index: si - 1 });
    }
    let y = 0;
    s.voids.forEach((v, vi) => {
      if (vi > 0) {
        lines.push({
          id: `${s.id}:shelf:${vi}`, kind: "shelf", positionMm: y,
          sectionId: s.id, index: vi - 1,
        });
      }
      y += v.heightMm;
    });
    x += s.widthMm;
  });
  return lines;
}

/**
 * Drag a new shelf line into a section at `atMm` from the unit bottom:
 * the void it crosses splits into two voids of the same type.
 * Returns the model unchanged if the line is outside / too close to an edge.
 */
export function addShelfLine(
  model: DrawUnitModel, sectionId: string, atMm: number, minVoidMm = 80,
): DrawUnitModel {
  const next = cloneModel(model);
  const section = next.sections.find((s) => s.id === sectionId);
  if (!section) return model;
  let y = 0;
  for (let i = 0; i < section.voids.length; i++) {
    const v = section.voids[i];
    const top = y + v.heightMm;
    if (atMm > y + minVoidMm && atMm < top - minVoidMm) {
      const lower: DrawVoid = { ...v, heightMm: roundMm(atMm - y) };
      const upper: DrawVoid = {
        ...v, id: drawId(`${section.id}-void`, next), heightMm: roundMm(top - atMm),
      };
      section.voids.splice(i, 1, lower, upper);
      return next;
    }
    y = top;
  }
  return model;
}

/** Drag a new divider line at `atMm` from the unit left: splits a section. */
export function addDividerLine(
  model: DrawUnitModel, atMm: number, minSectionMm = 150,
): DrawUnitModel {
  const next = cloneModel(model);
  let x = 0;
  for (let i = 0; i < next.sections.length; i++) {
    const s = next.sections[i];
    const right = x + s.widthMm;
    if (atMm > x + minSectionMm && atMm < right - minSectionMm) {
      const left: DrawSection = { ...s, widthMm: roundMm(atMm - x) };
      const rightSection: DrawSection = {
        id: drawId("sec", next),
        widthMm: roundMm(right - atMm),
        voids: s.voids.map((v) => ({ ...v, id: drawId("void", next) })),
      };
      next.sections.splice(i, 1, left, rightSection);
      return next;
    }
    x = right;
  }
  return model;
}

/** Merge two neighbouring sections (voids of the left one win; widths add). */
export function mergeSections(model: DrawUnitModel, leftIndex: number): DrawUnitModel {
  if (leftIndex < 0 || leftIndex >= model.sections.length - 1) return model;
  const next = cloneModel(model);
  const [left, right] = [next.sections[leftIndex], next.sections[leftIndex + 1]];
  next.sections.splice(leftIndex, 2, { ...left, widthMm: left.widthMm + right.widthMm });
  return next;
}

/** Add a floor: split the top void of every section (or one section) in two. */
export function addFloor(model: DrawUnitModel, sectionId?: string): DrawUnitModel {
  const next = cloneModel(model);
  let changed = false;
  for (const s of next.sections) {
    if (sectionId && s.id !== sectionId) continue;
    const top = s.voids[s.voids.length - 1];
    if (!top || top.heightMm < 200) continue;
    const lowerH = Math.floor(top.heightMm / 2);
    s.voids.splice(s.voids.length - 1, 1,
      { ...top, heightMm: lowerH },
      { ...top, id: drawId(`${s.id}-void`, next), heightMm: top.heightMm - lowerH });
    changed = true;
  }
  return changed ? next : model;
}

/** Delete a line from drawLines(): shelf line merges its two voids, divider merges sections. */
export function deleteLine(model: DrawUnitModel, lineId: string): DrawUnitModel {
  const line = drawLines(model).find((l) => l.id === lineId);
  if (!line) return model;
  if (line.kind === "divider") return mergeSections(model, line.index);
  const next = cloneModel(model);
  const section = next.sections.find((s) => s.id === line.sectionId);
  if (!section) return model;
  const lower = section.voids[line.index];
  const upper = section.voids[line.index + 1];
  if (!lower || !upper) return model;
  section.voids.splice(line.index, 2, {
    ...lower, heightMm: lower.heightMm + upper.heightMm,
  });
  return next;
}

function mapVoid(
  model: DrawUnitModel, voidId: string, fn: (v: DrawVoid) => DrawVoid,
): DrawUnitModel {
  let found = false;
  const next = cloneModel(model);
  for (const s of next.sections) {
    s.voids = s.voids.map((v) => {
      if (v.id !== voidId) return v;
      found = true;
      return fn(v);
    });
  }
  return found ? next : model;
}

export function setVoidType(
  model: DrawUnitModel, voidId: string, type: DrawVoidType,
): DrawUnitModel {
  return mapVoid(model, voidId, (v) => ({
    ...v, type,
    ...(type === "drawers" && !v.drawerHeightsMm
      ? { drawerHeightsMm: splitExact(v.heightMm, v.drawerCount ?? 3) } : {}),
    ...(type === "shoes" ? { shelfCount: v.shelfCount ?? 4 } : {}),
    ...(type === "shelves" ? { shelfCount: v.shelfCount ?? 2 } : {}),
  }));
}

export function setVoidShelves(
  model: DrawUnitModel, voidId: string,
  patch: { shelfCount?: number; shelfKind?: "fixed" | "adjustable" },
): DrawUnitModel {
  return mapVoid(model, voidId, (v) => ({
    ...v,
    ...(patch.shelfCount !== undefined
      ? { shelfCount: clamp(Math.round(patch.shelfCount), 0, 12) } : {}),
    ...(patch.shelfKind ? { shelfKind: patch.shelfKind } : {}),
  }));
}

/**
 * Set internal drawer front heights (bottom → top). Heights are scaled to
 * sum EXACTLY to the void height so the fronts always fill the void.
 */
export function setInternalDrawerHeights(
  model: DrawUnitModel, voidId: string, heightsMm: number[],
): DrawUnitModel {
  const clean = heightsMm.filter((h) => Number.isFinite(h) && h > 0).map(roundMm);
  if (clean.length === 0) return model;
  return mapVoid(model, voidId, (v) => {
    const sum = clean.reduce((s, h) => s + h, 0);
    const scaled = clean.map((h) => Math.max(60, Math.round((h / sum) * v.heightMm)));
    scaled[scaled.length - 1] += v.heightMm - scaled.reduce((s, h) => s + h, 0);
    return { ...v, type: "drawers", drawerHeightsMm: scaled, drawerCount: scaled.length };
  });
}

export function drawUnitModelIssues(model: DrawUnitModel): GapIssue[] {
  const out: GapIssue[] = [];
  const widthSum = model.sections.reduce((s, x) => s + x.widthMm, 0);
  if (widthSum !== model.widthMm) {
    out.push(issue("error", "draw.widthSum",
      `Section widths sum to ${widthSum}mm, unit is ${model.widthMm}mm.`,
      "مجموع عروض الأقسام لا يساوي عرض الوحدة."));
  }
  for (const s of model.sections) {
    const hSum = s.voids.reduce((sum, v) => sum + v.heightMm, 0);
    if (hSum !== model.heightMm) {
      out.push(issue("error", "draw.heightSum",
        `Section ${s.id} voids sum to ${hSum}mm, unit is ${model.heightMm}mm.`,
        "مجموع ارتفاعات الفراغات لا يساوي ارتفاع الوحدة."));
    }
    if (s.widthMm < 200) {
      out.push(issue("warn", "draw.narrowSection",
        `Section ${s.id} is only ${s.widthMm}mm wide.`,
        "قسم ضيق جدًا (أقل من ٢٠٠ مم)."));
    }
    for (const v of s.voids) {
      if (v.type === "hanging" && v.heightMm < 900) {
        out.push(issue("warn", "draw.hangingShort",
          `Hanging void is ${v.heightMm}mm — clothes need about 1000mm+.`,
          "فراغ التعليق قصير — الملابس تحتاج ١٠٠٠ مم تقريبًا."));
      }
      if (v.type === "drawers" && model.depthMm < 320) {
        out.push(issue("warn", "draw.shallowDrawers",
          `Carcass depth ${model.depthMm}mm only fits short drawer slides.`,
          "عمق الصندوق صغير — يناسب مجاري أدراج قصيرة فقط."));
      }
      if (v.drawerHeightsMm
        && v.drawerHeightsMm.reduce((sum, h) => sum + h, 0) !== v.heightMm) {
        out.push(issue("warn", "draw.drawerSum",
          "Drawer front heights do not sum to the void height.",
          "مجموع ارتفاعات واجهات الأدراج لا يساوي ارتفاع الفراغ."));
      }
    }
  }
  return out;
}

/** One void → one ColumnSpec (width set by the caller). */
function columnForVoid(v: DrawVoid, sectionWidthMm: number, depthMm: number): ColumnSpec {
  const doorType = sectionWidthMm >= 550 ? "double" : "single";
  const base: ColumnSpec = { ...mkColumn({ width: sectionWidthMm }), id: v.id };
  switch (v.type) {
    case "doors":
      return { ...base, shelves: v.shelfCount ?? 1, door: mkDoor(doorType),
        shelfMode: v.shelfKind === "fixed" ? "manual" : "auto",
        ...(v.shelfKind === "fixed" && (v.shelfCount ?? 1) > 0
          ? { shelfPositions: splitExact(v.heightMm, (v.shelfCount ?? 1) + 1)
              .slice(0, -1).reduce<number[]>((acc, h) => [...acc, (acc[acc.length - 1] ?? 0) + h], []) }
          : {}) };
    case "flap":
      return { ...base, shelves: v.shelfCount ?? 0,
        door: mkDoor(sectionWidthMm >= 700 ? "double" : "single", { liftUp: true }) };
    case "drawers": {
      const heights = v.drawerHeightsMm?.length
        ? v.drawerHeightsMm : splitExact(v.heightMm, v.drawerCount ?? 3);
      const slideCm = [25, 30, 35, 40, 45, 50]
        .filter((cm) => cm * 10 <= depthMm - 40).pop() ?? 25;
      return { ...base, drawers: heights.map((frontHeight, i) => ({
        ...mkDrawer(frontHeight, { slideDepthCm: slideCm, frontMdf: true }),
        id: `${v.id}-dr-${i + 1}`,
      })) };
    }
    case "hanging":
      return { ...base, shelves: v.shelfCount ?? 1,
        rail: v.heightMm >= 1900 ? "double" : v.heightMm >= 1400 ? "dresses" : "suits",
        door: mkDoor(doorType) };
    case "shoes": {
      const count = v.shelfCount ?? Math.max(2, Math.floor(v.heightMm / 200));
      return { ...base, shelves: count, shelfMode: "manual",
        shelfPositions: splitExact(v.heightMm, count + 1).slice(0, -1)
          .reduce<number[]>((acc, h) => [...acc, (acc[acc.length - 1] ?? 0) + h], []) };
    }
    case "shelves":
      return { ...base, shelves: v.shelfCount ?? 2,
        shelfMode: v.shelfKind === "fixed" ? "manual" : "auto" };
    case "open":
    default:
      return { ...base, shelves: v.shelfCount ?? 0 };
  }
}

/**
 * Convert the draw model to cabinet rows/columns.
 * Aligned floors → one RowSpec per floor, one column per section.
 * Unaligned → one row, each section a column with nested rows per void.
 * Row heights sum to the model height; column widths sum to the width.
 */
export function drawUnitToRows(model: DrawUnitModel): RowSpec[] {
  const floors = drawFloors(model);
  if (floors.length > 0 && floors[0].aligned) {
    return floors.map((f) => ({
      id: `floor-${f.index + 1}`,
      h: f.heightMm,
      columns: model.sections.map((s) =>
        columnForVoid(s.voids[f.index], s.widthMm, model.depthMm)),
    }));
  }
  return [{
    id: "floor-1",
    h: model.heightMm,
    columns: model.sections.map((s) => ({
      ...mkColumn({ width: s.widthMm }),
      id: s.id,
      rows: s.voids.map((v, i) => ({
        id: `${s.id}-floor-${i + 1}`,
        h: v.heightMm,
        columns: [columnForVoid(v, s.widthMm, model.depthMm)],
      })),
    })),
  }];
}

/** Draw model → real editable Cabinet (carcass depth, methodId null). */
export function drawUnitToCabinet(
  model: DrawUnitModel,
  opts: { id?: string; name?: string; type?: CabinetType; elevationMm?: number; settings?: Settings } = {},
): Cabinet {
  const type = opts.type ?? (model.heightMm >= 1600 ? "tall" : "custom");
  const floorUnit = (opts.elevationMm ?? 0) === 0 && type !== "wall" && type !== "openWall";
  const fresh = makeCabinet(type, model.widthMm, model.heightMm, model.depthMm,
    opts.name ?? `Drawn unit ${Math.round(model.widthMm / 10)}×${Math.round(model.heightMm / 10)}`,
    opts.settings ?? DEFAULT_SETTINGS,
    { hasToeKick: floorUnit, kickHeight: floorUnit ? 100 : 0 });
  const hasFront = model.sections.some((s) =>
    s.voids.some((v) => v.type === "doors" || v.type === "drawers" || v.type === "flap" || v.type === "hanging"));
  return {
    ...fresh,
    id: opts.id ?? "draw-unit",
    qty: 1,
    hasFronts: hasFront,
    hasBack: true,
    methodId: null,
    rows: drawUnitToRows(model),
    layout: { x: 0, y: opts.elevationMm ?? 0 },
    plan: { x: 0, z: 0, rotDeg: 0, wallId: "Draw Unit" },
  };
}

/* =====================================================================
 * 3. CATALOGS — door styles, handles, hinges, grain, LED
 * ===================================================================== */

export type DoorStyleMaterial = "mdf" | "glass" | "mirror" | "aluminium-glass";
export interface DoorStyleCard {
  id: string;
  nameEn: string;
  nameAr: string;
  material: DoorStyleMaterial;
  /** Routed-profile id for CNC face routing, when the style is routed. */
  routedProfile?: string;
  grain: "vertical" | "horizontal" | "none";
  /** Starting price per m² of front (editable, currency of the quote). */
  pricePerM2: number;
  swatchColor: string;
  needsHandle: boolean;
  noteEn: string;
  noteAr: string;
}

/** 16 door-style cards for the materials step. */
export const DOOR_STYLES: DoorStyleCard[] = [
  { id: "flat", nameEn: "Flat slab", nameAr: "مسطّح", material: "mdf", grain: "none", pricePerM2: 450, swatchColor: "#e8e2d6", needsHandle: true, noteEn: "Plain modern slab front.", noteAr: "واجهة عصرية بسيطة." },
  { id: "shaker", nameEn: "Shaker", nameAr: "شيكر", material: "mdf", routedProfile: "shaker", grain: "vertical", pricePerM2: 650, swatchColor: "#cfd4c5", needsHandle: true, noteEn: "Recessed centre panel, routed frame.", noteAr: "إطار محفور ولوح غائر." },
  { id: "fluted", nameEn: "Fluted", nameAr: "مموّج / مخدّد", material: "mdf", routedProfile: "fluted", grain: "vertical", pricePerM2: 780, swatchColor: "#c8a878", needsHandle: false, noteEn: "Vertical grooves, routed.", noteAr: "أخاديد عمودية محفورة." },
  { id: "frame-glass", nameEn: "Frame + glass", nameAr: "إطار وزجاج", material: "glass", grain: "none", pricePerM2: 950, swatchColor: "#bcd8e8", needsHandle: true, noteEn: "Timber/MDF frame with glass centre.", noteAr: "إطار مع زجاج في الوسط." },
  { id: "mirror", nameEn: "Mirror", nameAr: "مرآة", material: "mirror", grain: "none", pricePerM2: 700, swatchColor: "#d7dee2", needsHandle: false, noteEn: "Full mirror door (wardrobes).", noteAr: "باب مرآة كامل للدولاب." },
  { id: "aluminium-glass", nameEn: "Aluminium frame glass", nameAr: "ألمنيوم وزجاج", material: "aluminium-glass", grain: "none", pricePerM2: 1100, swatchColor: "#3a3f44", needsHandle: false, noteEn: "Black aluminium frame, tinted glass.", noteAr: "إطار ألمنيوم أسود وزجاج مظلّل." },
  { id: "classic", nameEn: "Classic frame", nameAr: "كلاسيك", material: "mdf", routedProfile: "classic", grain: "vertical", pricePerM2: 720, swatchColor: "#e3d5bd", needsHandle: true, noteEn: "Stepped classic frame profile.", noteAr: "إطار كلاسيكي متدرّج." },
  { id: "raised", nameEn: "Raised panel", nameAr: "لوح بارز", material: "mdf", routedProfile: "raised-panel", grain: "vertical", pricePerM2: 760, swatchColor: "#d9c39a", needsHandle: true, noteEn: "Raised centre panel.", noteAr: "لوح وسطي بارز." },
  { id: "woodgrain-slab", nameEn: "Woodgrain slab", nameAr: "قشرة خشب", material: "mdf", grain: "vertical", pricePerM2: 620, swatchColor: "#b78a58", needsHandle: true, noteEn: "Oak-veneer slab, grain locked.", noteAr: "قشرة بلوط باتجاه ثابت." },
  { id: "j-pull", nameEn: "J-pull (integrated)", nameAr: "مقبض مدمج J", material: "mdf", routedProfile: "j-pull", grain: "none", pricePerM2: 680, swatchColor: "#d8d2c4", needsHandle: false, noteEn: "Routed finger pull, no handle.", noteAr: "سحب بالإصبع بدون مقبض." },
  { id: "v-groove", nameEn: "V-groove lines", nameAr: "خطوط V", material: "mdf", routedProfile: "v-groove", grain: "vertical", pricePerM2: 640, swatchColor: "#cbb894", needsHandle: true, noteEn: "Fine V lines, routed.", noteAr: "خطوط V دقيقة محفورة." },
  { id: "cathedral", nameEn: "Cathedral arch", nameAr: "قوس كاتدرائية", material: "mdf", routedProfile: "cathedral", grain: "vertical", pricePerM2: 820, swatchColor: "#e0cfa8", needsHandle: true, noteEn: "Arched top panel profile.", noteAr: "لوح بقوس علوي." },
  { id: "louver", nameEn: "Louver slats", nameAr: "شرائح تهوية", material: "mdf", routedProfile: "louver", grain: "horizontal", pricePerM2: 840, swatchColor: "#cfae7d", needsHandle: true, noteEn: "Horizontal slats (ventilation look).", noteAr: "شرائح أفقية بمظهر التهوية." },
  { id: "cane", nameEn: "Cane / rattan", nameAr: "خيزران", material: "mdf", grain: "none", pricePerM2: 880, swatchColor: "#d9b77c", needsHandle: true, noteEn: "Frame with cane webbing centre.", noteAr: "إطار مع نسيج خيزران." },
  { id: "metal-inlay", nameEn: "Metal inlay line", nameAr: "خط معدني", material: "mdf", grain: "none", pricePerM2: 790, swatchColor: "#4a4a4a", needsHandle: false, noteEn: "Slim brass/black inlay strip.", noteAr: "شريط معدني رفيع." },
  { id: "arch-top", nameEn: "Arch-top door", nameAr: "باب بقوس", material: "mdf", grain: "vertical", pricePerM2: 860, swatchColor: "#e6dcc4", needsHandle: true, noteEn: "Arched opening door (arch geometry).", noteAr: "باب بفتحة مقوّسة." },
];

export function doorStyleById(id: string): DoorStyleCard | undefined {
  return DOOR_STYLES.find((d) => d.id === id);
}

export interface HandleStyleCard {
  id: string;
  nameEn: string;
  nameAr: string;
  /** Maps onto Cabinet.handleStyle for the 3D view. */
  cabinetStyle: "bar" | "knob" | "rail" | "none";
  sizesMm: number[];
  finishes: Array<"steel" | "black" | "brass" | "champagne">;
  priceEach: number;
}

export const HANDLE_STYLES: HandleStyleCard[] = [
  { id: "bar", nameEn: "Bar handle", nameAr: "مقبض شريطي", cabinetStyle: "bar", sizesMm: [96, 128, 160, 192, 320], finishes: ["steel", "black", "brass", "champagne"], priceEach: 35 },
  { id: "knob", nameEn: "Knob", nameAr: "مقبض دائري", cabinetStyle: "knob", sizesMm: [28, 32, 38], finishes: ["steel", "black", "brass", "champagne"], priceEach: 22 },
  { id: "rail-profile", nameEn: "Rail / profile", nameAr: "مقبض سكة", cabinetStyle: "rail", sizesMm: [200, 300, 400, 600, 800, 1000], finishes: ["steel", "black", "champagne"], priceEach: 55 },
  { id: "edge-pull", nameEn: "Edge pull", nameAr: "سحب حافة", cabinetStyle: "rail", sizesMm: [100, 150, 200], finishes: ["steel", "black", "brass"], priceEach: 28 },
  { id: "cup", nameEn: "Cup pull", nameAr: "مقبض كوب", cabinetStyle: "knob", sizesMm: [64, 96, 128], finishes: ["steel", "black", "brass"], priceEach: 30 },
  { id: "leather-pull", nameEn: "Leather pull", nameAr: "سحب جلد", cabinetStyle: "knob", sizesMm: [64, 96], finishes: ["black", "brass"], priceEach: 40 },
  { id: "push-to-open", nameEn: "Push to open", nameAr: "دفع للفتح", cabinetStyle: "none", sizesMm: [], finishes: [], priceEach: 18 },
  { id: "none", nameEn: "No handle", nameAr: "بدون مقبض", cabinetStyle: "none", sizesMm: [], finishes: [], priceEach: 0 },
];

export function handleStyleById(id: string): HandleStyleCard | undefined {
  return HANDLE_STYLES.find((h) => h.id === id);
}

/** Nearest catalogue handle size to a requested centre distance. */
export function nearestHandleSize(styleId: string, wantMm: number): number | null {
  const card = handleStyleById(styleId);
  if (!card || card.sizesMm.length === 0) return null;
  return card.sizesMm.reduce((best, s) =>
    Math.abs(s - wantMm) < Math.abs(best - wantMm) ? s : best, card.sizesMm[0]);
}

/**
 * Hinges per door leaf by height — same rule as model.ts doorHingeCount:
 * <900→2 · 900–1799→3 · 1800–2399→4 · 2400–2999→5 · ≥3000→6.
 * Sliding / poly (no-front) doors take 0.
 */
export function hingeCountForHeight(
  leafHeightMm: number,
  opts: { sliding?: boolean; material?: string } = {},
): number {
  if (opts.sliding || opts.material === "poly") return 0;
  const h = Math.max(0, leafHeightMm);
  if (h < 900) return 2;
  if (h < 1800) return 3;
  if (h < 2400) return 4;
  if (h < 3000) return 5;
  return 6;
}

/** Grain direction + whether nesting must lock rotation for a front. */
export function grainForFront(
  styleId: string, widthMm: number, heightMm: number,
): { direction: "vertical" | "horizontal" | "none"; locked: boolean } {
  const card = doorStyleById(styleId);
  if (!card || card.grain === "none") return { direction: "none", locked: false };
  // Wide drawer fronts read better with horizontal grain on woodgrain slab.
  if (card.id === "woodgrain-slab" && widthMm > heightMm * 1.6) {
    return { direction: "horizontal", locked: true };
  }
  return { direction: card.grain, locked: true };
}

export interface LedCatalogEntry {
  id: string; nameEn: string; nameAr: string;
  wattsPerMetre: number; pricePerMetre: number; colourTempK: number;
}
export const LED_CATALOG: LedCatalogEntry[] = [
  { id: "strip-2700", nameEn: "LED strip warm 2700K", nameAr: "شريط LED دافئ", wattsPerMetre: 9.6, pricePerMetre: 45, colourTempK: 2700 },
  { id: "strip-4000", nameEn: "LED strip neutral 4000K", nameAr: "شريط LED طبيعي", wattsPerMetre: 9.6, pricePerMetre: 45, colourTempK: 4000 },
  { id: "strip-cob", nameEn: "COB strip dot-free", nameAr: "شريط COB بدون نقاط", wattsPerMetre: 12, pricePerMetre: 70, colourTempK: 3000 },
  { id: "shelf-bar", nameEn: "Shelf light bar", nameAr: "قضيب إضاءة رف", wattsPerMetre: 7, pricePerMetre: 90, colourTempK: 3000 },
  { id: "spot", nameEn: "Recessed spot (each)", nameAr: "سبوت غائر", wattsPerMetre: 3, pricePerMetre: 60, colourTempK: 3000 },
];

export interface LedSpec {
  entryId: string;
  lengthMm: number;
  metres: number;
  watts: number;
  /** Driver size with 20% headroom, rounded up to a standard size. */
  driverWatts: number;
  /** 5m reels needed (strip types). */
  reels: number;
  price: number;
}

const DRIVER_SIZES = [15, 25, 40, 60, 100, 150, 200, 300];
export function ledSpecForRun(entryId: string, lengthMm: number): LedSpec {
  const entry = LED_CATALOG.find((e) => e.id === entryId) ?? LED_CATALOG[0];
  const metres = Math.max(0, lengthMm) / 1000;
  const watts = Math.round(metres * entry.wattsPerMetre * 10) / 10;
  const driverWatts = DRIVER_SIZES.find((s) => s >= watts * 1.2) ?? 300;
  return {
    entryId: entry.id, lengthMm: roundMm(lengthMm),
    metres: Math.round(metres * 100) / 100, watts, driverWatts,
    reels: Math.max(metres > 0 ? 1 : 0, Math.ceil(metres / 5)),
    price: money(metres * entry.pricePerMetre),
  };
}

/**
 * Apply a door-style card to cabinets (pure): door material, black-frame
 * glass / fluted engraving visual flags, front colour, handle need.
 * CNC geometry (routed profile) is reported via the card, not silently
 * written — the UI confirms routing before it reaches the cut list.
 */
export function applyDoorStyleToCabinets(
  cabinets: Cabinet[], styleId: string,
): Cabinet[] {
  const card = doorStyleById(styleId);
  if (!card) return cabinets;
  const walk = (cols: ColumnSpec[]): ColumnSpec[] => cols.map((c) => ({
    ...c,
    ...(c.rows ? { rows: c.rows.map((r) => ({ ...r, columns: walk(r.columns) })) } : {}),
    ...(c.door ? {
      door: {
        ...c.door,
        material: (card.material === "mdf" ? "mdf" : "glass") as "mdf" | "glass",
        hasHandle: card.needsHandle,
        ...(card.id === "aluminium-glass"
          ? { blackFrameGlass: { enabled: true, frameWidthMm: 32, glassTint: "#1e293b", glassOpacity: 0.34 } }
          : {}),
        ...(card.id === "fluted"
          ? { decorativeEngraving: { enabled: true, pattern: "fluted" as const, orientation: "vertical" as const, spacingMm: 18, grooveWidthMm: 6, grooveDepthMm: 4, edgeOffsetMm: 20, bitDiaMm: 12 } }
          : {}),
      },
    } : {}),
  }));
  return cabinets.map((cab) => ({
    ...cloneCabinet(cab),
    rows: cab.rows.map((r) => ({ ...r, columns: walk(r.columns) })),
    frontMaterial: { code: "custom" as const, name: card.nameEn, color: card.swatchColor },
  }));
}

/** Apply a handle card (style + finish) to cabinets (pure). */
export function applyHandleToCabinets(
  cabinets: Cabinet[], handleId: string,
  finish: "steel" | "black" | "brass" | "champagne" = "steel",
): Cabinet[] {
  const card = handleStyleById(handleId);
  if (!card) return cabinets;
  const walk = (cols: ColumnSpec[]): ColumnSpec[] => cols.map((c) => ({
    ...c,
    ...(c.rows ? { rows: c.rows.map((r) => ({ ...r, columns: walk(r.columns) })) } : {}),
    ...(c.door ? { door: { ...c.door, hasHandle: card.cabinetStyle !== "none" } } : {}),
  }));
  return cabinets.map((cab) => ({
    ...cloneCabinet(cab),
    handleStyle: card.cabinetStyle,
    handleFinish: finish,
    rows: cab.rows.map((r) => ({ ...r, columns: walk(r.columns) })),
  }));
}

/* =====================================================================
 * 4. UNIT QUICK ACTIONS — pure Cabinet[] transforms
 *    Input array/cabinets are never mutated; untouched cabinets keep
 *    their identity, changed/new ones are clones with fresh ids where
 *    a new physical unit appears.
 * ===================================================================== */

function mapCabinet(
  cabinets: Cabinet[], id: string, fn: (cab: Cabinet) => Cabinet,
): Cabinet[] {
  if (!cabinets.some((c) => c.id === id)) return cabinets;
  return cabinets.map((c) => (c.id === id ? fn(cloneCabinet(c)) : c));
}

/** Notch a corner out of a unit (L-shape): sets type L + cut sizes. */
export function notchCabinet(
  cabinets: Cabinet[], id: string,
  notch: { cutWidthMm: number; cutHeightMm: number },
): Cabinet[] {
  return mapCabinet(cabinets, id, (cab) => ({
    ...cab,
    type: "L" as CabinetType,
    lCutW: clamp(roundMm(notch.cutWidthMm), 50, Math.max(50, cab.width - 150)),
    lCutH: clamp(roundMm(notch.cutHeightMm), 50, Math.max(50, cab.height - 150)),
    name: cab.name.includes("notched") ? cab.name : `${cab.name} notched`,
  }));
}

/**
 * Angle a unit: set its plan rotation (front direction). For a corner
 * unit the corner spec hand/chamfer follows the angle so the diagonal
 * front matches a non-90° corner.
 */
export function angleCabinet(
  cabinets: Cabinet[], id: string, angleDeg: number,
): Cabinet[] {
  const rot = ((roundMm(angleDeg) % 360) + 360) % 360;
  return mapCabinet(cabinets, id, (cab) => ({
    ...cab,
    plan: {
      x: cab.plan?.x ?? cab.layout?.x ?? 0,
      z: cab.plan?.z ?? 0,
      rotDeg: rot,
      ...(cab.plan?.wallId ? { wallId: cab.plan.wallId } : {}),
    },
  }));
}

export type RepeatDirection = "right" | "left" | "up" | "down" | "forward" | "back";

/** Repeat a unit N times in a direction with a gap; copies get new ids/names. */
export function repeatCabinet(
  cabinets: Cabinet[], id: string,
  opts: { direction: RepeatDirection; count: number; gapMm?: number },
): Cabinet[] {
  const src = cabinets.find((c) => c.id === id);
  if (!src) return cabinets;
  const count = clamp(Math.round(opts.count), 1, 24);
  const gap = Math.max(0, roundMm(opts.gapMm ?? 0));
  const taken = cabinets.map((c) => c.id);
  const out = [...cabinets];
  const baseX = src.plan?.x ?? src.layout?.x ?? 0;
  const baseZ = src.plan?.z ?? 0;
  const baseY = src.layout?.y ?? 0;
  for (let i = 1; i <= count; i++) {
    const copy = cloneCabinet(src);
    copy.id = uniqueGapId(`${src.id}-copy${i}`, taken);
    taken.push(copy.id);
    copy.name = `${src.name} ${i + 1}`;
    const stepX = (src.width + gap) * i;
    const stepY = (src.height + gap) * i;
    const stepZ = (src.depth + gap) * i;
    const dx = opts.direction === "right" ? stepX : opts.direction === "left" ? -stepX : 0;
    const dy = opts.direction === "up" ? stepY : opts.direction === "down" ? -stepY : 0;
    const dz = opts.direction === "forward" ? stepZ : opts.direction === "back" ? -stepZ : 0;
    copy.plan = {
      x: roundMm(baseX + dx), z: roundMm(baseZ + dz),
      rotDeg: src.plan?.rotDeg ?? 0,
      ...(src.plan?.wallId ? { wallId: src.plan.wallId } : {}),
    };
    copy.layout = { x: roundMm((src.layout?.x ?? baseX) + dx), y: roundMm(baseY + dy) };
    out.push(copy);
  }
  return out;
}

function mirrorColumns(cols: ColumnSpec[]): ColumnSpec[] {
  return [...cols].reverse().map((c) => ({
    ...c,
    ...(c.rows ? { rows: c.rows.map((r) => ({ ...r, columns: mirrorColumns(r.columns) })) } : {}),
    ...(c.door ? {
      door: { ...c.door, swing: (c.door.swing === "left" ? "right" : "left") as "left" | "right" },
    } : {}),
  }));
}

/**
 * Mirror a unit left↔right: column order, door swing, cover sides, slot
 * side and corner hand flip. `asCopy` keeps the original and adds the
 * mirrored unit beside it; otherwise it mirrors in place.
 */
export function mirrorCabinet(
  cabinets: Cabinet[], id: string, opts: { asCopy?: boolean } = {},
): Cabinet[] {
  const src = cabinets.find((c) => c.id === id);
  if (!src) return cabinets;
  const mirrored = (cab: Cabinet): Cabinet => ({
    ...cab,
    rows: cab.rows.map((r) => ({ ...r, columns: mirrorColumns(r.columns) })),
    ...(cab.covers ? {
      covers: cab.covers.map((cv) => ({
        ...cv,
        side: (cv.side === "L" ? "R" : cv.side === "R" ? "L" : cv.side) as typeof cv.side,
      })),
    } : {}),
    ...(cab.slot && cab.slot !== "none" && cab.slot !== "both"
      ? { slot: (cab.slot === "left" ? "right" : "left") as "left" | "right" } : {}),
    ...(cab.cornerSpec ? {
      cornerSpec: {
        ...cab.cornerSpec,
        hand: (cab.cornerSpec.hand === "left" ? "right" : "left") as "left" | "right",
      },
    } : {}),
    name: cab.name.includes("mirror") ? cab.name : `${cab.name} mirror`,
  });
  if (!opts.asCopy) return mapCabinet(cabinets, id, mirrored);
  const copy = mirrored(cloneCabinet(src));
  copy.id = uniqueGapId(`${src.id}-mirror`, cabinets.map((c) => c.id));
  copy.plan = {
    x: roundMm((src.plan?.x ?? src.layout?.x ?? 0) + src.width),
    z: src.plan?.z ?? 0, rotDeg: src.plan?.rotDeg ?? 0,
    ...(src.plan?.wallId ? { wallId: src.plan.wallId } : {}),
  };
  copy.layout = {
    x: roundMm((src.layout?.x ?? src.plan?.x ?? 0) + src.width),
    y: src.layout?.y ?? 0,
  };
  return [...cabinets, copy];
}

/**
 * Replace a unit in place with another cabinet (e.g. from the library):
 * position, plan, elevation and qty of the old unit are kept, and the id
 * is kept too so selection/undo references stay valid.
 */
export function replaceCabinetInPlace(
  cabinets: Cabinet[], id: string, replacement: Cabinet,
): Cabinet[] {
  const src = cabinets.find((c) => c.id === id);
  if (!src) return cabinets;
  const next: Cabinet = {
    ...cloneCabinet(replacement),
    id: src.id,
    qty: src.qty,
    layout: src.layout ? { ...src.layout } : replacement.layout ?? null,
    plan: src.plan ? { ...src.plan } : replacement.plan ?? null,
    methodId: replacement.methodId ?? null,
  };
  return cabinets.map((c) => (c.id === id ? next : c));
}

function fillerLikeCabinet(
  src: Cabinet, name: string, widthMm: number, heightMm: number,
  plan: Cabinet["plan"], layout: Cabinet["layout"], taken: string[],
): Cabinet {
  const fresh = makeCabinet("custom", widthMm, heightMm, src.depth, name,
    DEFAULT_SETTINGS, { hasToeKick: false, kickHeight: 0 });
  return {
    ...fresh,
    id: uniqueGapId(`${src.id}-filler`, taken),
    qty: 1, isKitchen: src.isKitchen, hasFronts: true, hasBack: false,
    methodId: null,
    rows: [{ id: `${src.id}-filler-row`, h: Math.max(60, heightMm), columns: [
      { ...mkColumn({}), id: `${src.id}-filler-col` },
    ] }],
    ...(src.frontMaterial ? { frontMaterial: { ...src.frontMaterial } } : {}),
    ...(src.roomFinishColor ? { roomFinishColor: src.roomFinishColor } : {}),
    plan, layout,
  };
}

/** Add a filler panel tight against the left/right side of a unit. */
export function addFillerCabinet(
  cabinets: Cabinet[], id: string,
  opts: { side: "left" | "right"; widthMm: number },
): Cabinet[] {
  const src = cabinets.find((c) => c.id === id);
  if (!src) return cabinets;
  const width = clamp(roundMm(opts.widthMm), 15, 300);
  const baseX = src.plan?.x ?? src.layout?.x ?? 0;
  const x = opts.side === "left" ? baseX - width : baseX + src.width;
  const filler = fillerLikeCabinet(
    src, `Filler ${Math.round(width / 10)}cm`, width, src.height,
    { x: roundMm(x), z: src.plan?.z ?? 0, rotDeg: src.plan?.rotDeg ?? 0,
      ...(src.plan?.wallId ? { wallId: src.plan.wallId } : {}) },
    { x: roundMm(x), y: src.layout?.y ?? 0 },
    cabinets.map((c) => c.id),
  );
  return [...cabinets, filler];
}

/**
 * Add a bulkhead (top filler / pelmet box) above a unit, either a fixed
 * height or filling up to `ceilingMm`.
 */
export function addBulkheadCabinet(
  cabinets: Cabinet[], id: string,
  opts: { heightMm?: number; ceilingMm?: number },
): Cabinet[] {
  const src = cabinets.find((c) => c.id === id);
  if (!src) return cabinets;
  const elev = src.layout?.y ?? 0;
  const height = opts.heightMm !== undefined
    ? clamp(roundMm(opts.heightMm), 30, 1200)
    : clamp(roundMm((opts.ceilingMm ?? 2600) - elev - src.height), 30, 1200);
  const bulk = fillerLikeCabinet(
    src, "Bulkhead", src.width, height,
    { x: src.plan?.x ?? src.layout?.x ?? 0, z: src.plan?.z ?? 0,
      rotDeg: src.plan?.rotDeg ?? 0,
      ...(src.plan?.wallId ? { wallId: src.plan.wallId } : {}) },
    { x: src.layout?.x ?? src.plan?.x ?? 0, y: roundMm(elev + src.height) },
    cabinets.map((c) => c.id),
  );
  bulk.id = uniqueGapId(`${src.id}-bulkhead`, cabinets.map((c) => c.id));
  bulk.name = `Bulkhead ${Math.round(height / 10)}cm`;
  return [...cabinets, bulk];
}

/**
 * Curve a unit front: ties into the existing arch geometry (arch opening
 * + radius drive 3D and the arch cut parts). Radius is clamped to half
 * the width; the carcass stays a box — check the curve before CNC.
 */
export function curveCabinet(
  cabinets: Cabinet[], id: string, opts: { radiusMm: number },
): Cabinet[] {
  return mapCabinet(cabinets, id, (cab) => {
    const radius = clamp(roundMm(opts.radiusMm), 80, Math.floor(cab.width / 2));
    const kick = cab.hasToeKick ? (cab.kickHeight && cab.kickHeight > 0 ? cab.kickHeight : 100) : 0;
    const bodyH = Math.max(160, cab.height - kick);
    return {
      ...cab,
      arch: {
        openingWidthMm: Math.max(200, cab.width - 80),
        radiusMm: radius,
        springYMm: Math.max(0, bodyH - radius),
      },
      name: cab.name.includes("curved") ? cab.name : `${cab.name} curved`,
    };
  });
}

/* =====================================================================
 * 5. SHOP DRAWINGS — printable HTML (cover / plan / elevations)
 * ===================================================================== */

export interface ShopDrawingOptions {
  projectName: string;
  clientName?: string;
  companyName?: string;
  dateLabel?: string;
  cabinets: Cabinet[];
  /** true = colour fronts, false = black & white line drawing. */
  colour?: boolean;
  showUnitTable?: boolean;
  /** Optional cover render as a data:image/… URL (validated, size-capped). */
  coverImageDataUrl?: string | null;
  lang?: "en" | "ar";
  titleBlock?: { drawnBy?: string; scale?: string; revision?: string; notes?: string };
}

export interface ShopWall {
  wallId: string;
  cabinets: Cabinet[];
  widthMm: number;
  heightMm: number;
}

/** Group cabinets into walls for elevations (plan.wallId, else one wall). */
export function shopDrawingWalls(cabinets: Cabinet[]): ShopWall[] {
  const byWall = new Map<string, Cabinet[]>();
  for (const cab of cabinets) {
    const wallId = cab.plan?.wallId ?? cab.drawingRef?.wallLabel ?? "Wall 1";
    byWall.set(wallId, [...(byWall.get(wallId) ?? []), cab]);
  }
  return [...byWall.entries()].map(([wallId, cabs]) => {
    const sorted = [...cabs].sort((a, b) =>
      ((a.layout?.x ?? a.plan?.x ?? 0) - (b.layout?.x ?? b.plan?.x ?? 0)));
    const widthMm = Math.max(0, ...sorted.map((c) =>
      (c.layout?.x ?? c.plan?.x ?? 0) + c.width));
    const heightMm = Math.max(0, ...sorted.map((c) =>
      (c.layout?.y ?? c.drawingRef?.elevationMm ?? 0) + c.height));
    return { wallId, cabinets: sorted, widthMm: roundMm(widthMm), heightMm: roundMm(heightMm) };
  });
}

const cabColour = (cab: Cabinet, colour: boolean): string => {
  if (!colour) return "#ffffff";
  const c = cab.frontMaterial?.color ?? cab.roomFinishColor ?? cab.plan?.finishColor;
  return c && /^#[0-9a-fA-F]{6}$/.test(c) ? c : "#d8cfc0";
};

function dimLineH(x1: number, x2: number, y: number, label: string, ink: string): string {
  return `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="${ink}" stroke-width="1"/>`
    + `<line x1="${x1}" y1="${y - 4}" x2="${x1}" y2="${y + 4}" stroke="${ink}"/>`
    + `<line x1="${x2}" y1="${y - 4}" x2="${x2}" y2="${y + 4}" stroke="${ink}"/>`
    + `<text x="${(x1 + x2) / 2}" y="${y - 4}" font-size="11" text-anchor="middle" fill="${ink}">${escHtml(label)}</text>`;
}

function planSvg(cabinets: Cabinet[], colour: boolean): string {
  const ink = "#111";
  const boxes = cabinets.map((cab) => {
    const side = cab.plan?.rotDeg === 90 || cab.plan?.rotDeg === 270;
    return {
      cab, x: cab.plan?.x ?? cab.layout?.x ?? 0, z: cab.plan?.z ?? 0,
      w: side ? cab.depth : cab.width, d: side ? cab.width : cab.depth,
    };
  });
  const maxX = Math.max(600, ...boxes.map((b) => b.x + b.w));
  const maxZ = Math.max(600, ...boxes.map((b) => b.z + b.d));
  const scale = Math.min(980 / maxX, 620 / maxZ);
  const W = Math.ceil(maxX * scale) + 80;
  const H = Math.ceil(maxZ * scale) + 90;
  const rects = boxes.map((b) => {
    const x = 40 + b.x * scale, y = 40 + b.z * scale;
    const w = Math.max(2, b.w * scale), h = Math.max(2, b.d * scale);
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${cabColour(b.cab, colour)}" stroke="${ink}"/>`
      + `<text x="${x + w / 2}" y="${y + h / 2}" font-size="10" text-anchor="middle" fill="${ink}">${escHtml(b.cab.name)}</text>`
      + `<text x="${x + w / 2}" y="${y + h / 2 + 13}" font-size="9" text-anchor="middle" fill="${ink}">${b.cab.width}×${b.cab.depth}</text>`;
  }).join("");
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">`
    + rects
    + dimLineH(40, 40 + maxX * scale, H - 18, `${roundMm(maxX)} mm`, ink)
    + `</svg>`;
}

function elevationSvg(wall: ShopWall, colour: boolean): string {
  const ink = "#111";
  const maxX = Math.max(600, wall.widthMm);
  const maxY = Math.max(600, wall.heightMm);
  const scale = Math.min(980 / maxX, 560 / maxY);
  const W = Math.ceil(maxX * scale) + 80;
  const H = Math.ceil(maxY * scale) + 100;
  const floorY = 30 + maxY * scale;
  const rects = wall.cabinets.map((cab) => {
    const xMm = cab.layout?.x ?? cab.plan?.x ?? 0;
    const yMm = cab.layout?.y ?? cab.drawingRef?.elevationMm ?? 0;
    const x = 40 + xMm * scale;
    const w = Math.max(2, cab.width * scale);
    const h = Math.max(2, cab.height * scale);
    const y = floorY - (yMm + cab.height) * scale;
    const doors = cab.rows.flatMap((r) => r.columns).filter((c) => c.door).length;
    const drawers = cab.rows.flatMap((r) => r.columns)
      .reduce((s, c) => s + (c.drawers?.length ?? 0), 0);
    const inside = drawers > 0 ? `${drawers} drawers` : doors > 0 ? "doors" : "open";
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${cabColour(cab, colour)}" stroke="${ink}"/>`
      + `<text x="${x + w / 2}" y="${y + h / 2 - 6}" font-size="10" text-anchor="middle" fill="${ink}">${escHtml(cab.name)}</text>`
      + `<text x="${x + w / 2}" y="${y + h / 2 + 8}" font-size="9" text-anchor="middle" fill="${ink}">${cab.width}×${cab.height}×${cab.depth}</text>`
      + `<text x="${x + w / 2}" y="${y + h / 2 + 21}" font-size="9" text-anchor="middle" fill="${ink}">${inside}</text>`
      + dimLineH(x, x + w, floorY + 22, `${cab.width}`, ink);
  }).join("");
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">`
    + `<line x1="20" y1="${floorY}" x2="${W - 20}" y2="${floorY}" stroke="${ink}" stroke-width="2"/>`
    + rects
    + dimLineH(40, 40 + maxX * scale, H - 14, `${roundMm(maxX)} mm overall · height ${roundMm(maxY)} mm`, ink)
    + `</svg>`;
}

/**
 * Printable shop-drawing pack as one HTML string: cover page, plan,
 * one dimensioned elevation per wall, optional unit table, title block
 * on every sheet. Print → PDF from the browser/Electron. Dimensions are
 * carcass sizes (width × height × carcass depth), labelled as such.
 */
export function buildShopDrawingsHtml(opts: ShopDrawingOptions): string {
  const ar = opts.lang === "ar";
  const colour = opts.colour ?? true;
  const walls = shopDrawingWalls(opts.cabinets);
  const cover = opts.coverImageDataUrl
    && opts.coverImageDataUrl.startsWith("data:image/")
    && opts.coverImageDataUrl.length <= 4_000_000
    ? opts.coverImageDataUrl : null;
  const tb = opts.titleBlock ?? {};
  const titleBlock = (sheet: string) => `<table class="tb"><tr>`
    + `<td><b>${escHtml(opts.projectName)}</b></td>`
    + `<td>${escHtml(sheet)}</td>`
    + `<td>${ar ? "العميل" : "Client"}: ${escHtml(opts.clientName ?? "—")}</td>`
    + `<td>${ar ? "الشركة" : "Company"}: ${escHtml(opts.companyName ?? "—")}</td></tr><tr>`
    + `<td>${ar ? "رسم" : "Drawn"}: ${escHtml(tb.drawnBy ?? "—")}</td>`
    + `<td>${ar ? "المقياس" : "Scale"}: ${escHtml(tb.scale ?? "NTS")}</td>`
    + `<td>${ar ? "الإصدار" : "Rev"}: ${escHtml(tb.revision ?? "A")}</td>`
    + `<td>${escHtml(opts.dateLabel ?? "")}</td></tr>`
    + (tb.notes ? `<tr><td colspan="4">${escHtml(tb.notes)}</td></tr>` : "")
    + `</table>`;
  const unitTable = opts.showUnitTable
    ? `<section class="sheet"><h2>${ar ? "جدول الوحدات" : "Unit table"}</h2>`
      + `<table class="units"><tr><th>#</th><th>${ar ? "الوحدة" : "Unit"}</th>`
      + `<th>${ar ? "الجدار" : "Wall"}</th><th>W×H×D ${ar ? "(صندوق)" : "(carcass)"} mm</th>`
      + `<th>${ar ? "الارتفاع عن الأرض" : "Elevation"} mm</th><th>${ar ? "الكمية" : "Qty"}</th></tr>`
      + opts.cabinets.map((cab, i) => `<tr><td>${i + 1}</td><td>${escHtml(cab.name)}</td>`
        + `<td>${escHtml(cab.plan?.wallId ?? "—")}</td>`
        + `<td>${cab.width}×${cab.height}×${cab.depth}</td>`
        + `<td>${cab.layout?.y ?? cab.drawingRef?.elevationMm ?? 0}</td>`
        + `<td>${Math.max(1, cab.qty || 1)}</td></tr>`).join("")
      + `</table>${titleBlock(ar ? "جدول الوحدات" : "Unit table")}</section>`
    : "";
  return `<!doctype html><html lang="${ar ? "ar" : "en"}" dir="${ar ? "rtl" : "ltr"}">`
    + `<head><meta charset="utf-8"><title>${escHtml(opts.projectName)} — ${ar ? "رسومات الورشة" : "Shop drawings"}</title>`
    + `<style>@page{size:A4 landscape;margin:10mm}body{font-family:Arial,sans-serif;color:#111}`
    + `.sheet{page-break-after:always}h1{font-size:34px}h2{font-size:20px}`
    + `table{border-collapse:collapse}td,th{border:1px solid #333;padding:4px 8px;font-size:12px}`
    + `.tb{width:100%;margin-top:10px}.units{width:100%}.cover img{max-width:100%;max-height:62vh}`
    + `@media print{.sheet{page-break-after:always}}</style></head><body>`
    + `<section class="sheet cover"><h1>${escHtml(opts.projectName)}</h1>`
    + `<p>${escHtml(opts.companyName ?? "")}${opts.clientName ? ` · ${escHtml(opts.clientName)}` : ""}</p>`
    + `<p>${ar ? "رسومات الورشة" : "Shop drawings"} · ${opts.cabinets.length} ${ar ? "وحدة" : "units"}`
    + ` · ${colour ? (ar ? "ملوّن" : "Colour") : (ar ? "أبيض وأسود" : "Black & white")}</p>`
    + (cover ? `<img src="${cover}" alt="cover"/>` : "")
    + titleBlock(ar ? "الغلاف" : "Cover") + `</section>`
    + `<section class="sheet"><h2>${ar ? "المخطط العلوي" : "Plan"}</h2>`
    + planSvg(opts.cabinets, colour)
    + titleBlock(ar ? "المخطط العلوي" : "Plan") + `</section>`
    + walls.map((wall) => `<section class="sheet"><h2>${ar ? "واجهة" : "Elevation"} — ${escHtml(wall.wallId)}</h2>`
      + elevationSvg(wall, colour)
      + titleBlock(`${ar ? "واجهة" : "Elevation"} ${wall.wallId}`) + `</section>`).join("")
    + unitTable
    + `</body></html>`;
}

/* =====================================================================
 * 6. QUOTE RULES — per linear metre / per m² / per unit
 * ===================================================================== */

export type QuoteRuleMode = "per-linear-metre" | "per-m2" | "per-unit";

export interface GapQuoteUnit {
  id: string;
  name: string;
  type?: string;
  widthMm: number;
  heightMm: number;
  qty?: number;
}

export interface GapQuoteCustomItem {
  id: string;
  labelEn: string;
  labelAr?: string;
  qty: number;
  unitPrice: number;
  /** Internal cost per item; defaults to unitPrice (no profit on it). */
  internalCostPerUnit?: number;
  hidden?: boolean;
  /** Client-facing rename (overrides labelEn on the quote). */
  renameTo?: string;
}

export interface GapQuoteInput {
  units: GapQuoteUnit[];
  mode: QuoteRuleMode;
  /** Rate for the chosen mode (per metre / per m² / per unit). */
  rate: number;
  /** Per-unit mode only: rate by cabinet type, falling back to `rate`. */
  rateByType?: Record<string, number>;
  customItems?: GapQuoteCustomItem[];
  /** Labour as % of the items subtotal, and/or a flat amount. */
  labourPct?: number;
  labourFlat?: number;
  /** Margin % applied on (subtotal + labour). */
  marginPct?: number;
  /** Tax % applied last, on (subtotal + labour + margin). */
  taxPct?: number;
  currency?: string;
  /** Item/unit ids to hide from the client quote (still costed internally). */
  hideItemIds?: string[];
  /** Client-facing renames by item/unit id. */
  renameItems?: Record<string, string>;
  /** Internal (workshop) cost of the units themselves, total. */
  internalUnitCost?: number;
  internalLabourCost?: number;
}

export interface GapQuoteLine {
  id: string;
  labelEn: string;
  labelAr?: string;
  qty: number;
  unitLabel: string;
  unitPrice: number;
  total: number;
  hidden: boolean;
}

export interface GapQuote {
  currency: string;
  mode: QuoteRuleMode;
  lines: GapQuoteLine[];
  /** Lines the client sees (hidden lines removed). */
  clientLines: GapQuoteLine[];
  linearMetres: number;
  areaM2: number;
  unitCount: number;
  itemsSubtotal: number;
  labour: number;
  margin: number;
  tax: number;
  clientTotal: number;
  internalCostTotal: number;
  profit: number;
  profitPctOfClient: number;
  formatted: { clientTotal: string; internalCostTotal: string; profit: string };
}

/** Units of a quote from real cabinets. */
export function quoteUnitsFromCabinets(cabinets: Cabinet[]): GapQuoteUnit[] {
  return cabinets.map((cab) => ({
    id: cab.id, name: cab.name, type: cab.type,
    widthMm: cab.width, heightMm: cab.height, qty: Math.max(1, cab.qty || 1),
  }));
}

/**
 * Price a job by one rule. Order of money: items subtotal → + labour
 * (% of subtotal and/or flat) → + margin % → + tax %. Hidden items are
 * excluded from the client total but kept in the internal cost, so the
 * workshop still sees what the job really costs. Renames only change
 * the client-facing label.
 */
export function buildGapQuote(input: GapQuoteInput): GapQuote {
  const currency = (input.currency ?? "ILS").trim().toUpperCase() || "ILS";
  const hide = new Set(input.hideItemIds ?? []);
  const rename = input.renameItems ?? {};
  const rate = Math.max(0, Number.isFinite(input.rate) ? input.rate : 0);
  const lines: GapQuoteLine[] = [];

  const linearMetres = input.units.reduce(
    (s, u) => s + (u.widthMm / 1000) * Math.max(1, u.qty ?? 1), 0);
  const areaM2 = input.units.reduce(
    (s, u) => s + (u.widthMm * u.heightMm / 1_000_000) * Math.max(1, u.qty ?? 1), 0);
  const unitCount = input.units.reduce((s, u) => s + Math.max(1, u.qty ?? 1), 0);

  if (input.mode === "per-linear-metre") {
    lines.push({
      id: "rule:linear", labelEn: "Cabinetry per linear metre", labelAr: "خزائن بالمتر الطولي",
      qty: Math.round(linearMetres * 100) / 100, unitLabel: "m",
      unitPrice: money(rate), total: money(linearMetres * rate), hidden: false,
    });
  } else if (input.mode === "per-m2") {
    lines.push({
      id: "rule:m2", labelEn: "Cabinetry per m² of front", labelAr: "خزائن بالمتر المربع",
      qty: Math.round(areaM2 * 100) / 100, unitLabel: "m²",
      unitPrice: money(rate), total: money(areaM2 * rate), hidden: false,
    });
  } else {
    for (const u of input.units) {
      const qty = Math.max(1, u.qty ?? 1);
      const unitPrice = money(input.rateByType?.[u.type ?? ""] ?? rate);
      lines.push({
        id: u.id, labelEn: rename[u.id] ?? u.name,
        qty, unitLabel: "unit", unitPrice, total: money(qty * unitPrice),
        hidden: hide.has(u.id),
      });
    }
  }

  let customInternal = 0;
  for (const item of input.customItems ?? []) {
    const qty = Math.max(0, item.qty);
    lines.push({
      id: item.id,
      labelEn: item.renameTo ?? rename[item.id] ?? item.labelEn,
      ...(item.labelAr ? { labelAr: item.labelAr } : {}),
      qty, unitLabel: "item", unitPrice: money(item.unitPrice),
      total: money(qty * item.unitPrice),
      hidden: item.hidden === true || hide.has(item.id),
    });
    customInternal += qty * (item.internalCostPerUnit ?? item.unitPrice);
  }

  const clientLines = lines.filter((l) => !l.hidden);
  const itemsSubtotal = money(clientLines.reduce((s, l) => s + l.total, 0));
  const labourPct = clamp(input.labourPct ?? 0, 0, 200);
  const labour = money(itemsSubtotal * labourPct / 100 + Math.max(0, input.labourFlat ?? 0));
  const marginPct = clamp(input.marginPct ?? 0, 0, 200);
  const margin = money((itemsSubtotal + labour) * marginPct / 100);
  const taxPct = clamp(input.taxPct ?? 0, 0, 100);
  const tax = money((itemsSubtotal + labour + margin) * taxPct / 100);
  const clientTotal = money(itemsSubtotal + labour + margin + tax);

  const customIds = new Set((input.customItems ?? []).map((c) => c.id));
  const hiddenClientValue = money(lines
    .filter((l) => l.hidden && !customIds.has(l.id))
    .reduce((s, l) => s + l.total, 0));
  const internalCostTotal = money(
    Math.max(0, input.internalUnitCost ?? 0)
    + Math.max(0, input.internalLabourCost ?? labour)
    + customInternal
    + hiddenClientValue,
  );
  const profit = money(clientTotal - tax - internalCostTotal);
  return {
    currency, mode: input.mode, lines, clientLines,
    linearMetres: Math.round(linearMetres * 100) / 100,
    areaM2: Math.round(areaM2 * 100) / 100,
    unitCount, itemsSubtotal, labour, margin, tax, clientTotal,
    internalCostTotal, profit,
    profitPctOfClient: clientTotal > 0
      ? Math.round((profit / clientTotal) * 1000) / 10 : 0,
    formatted: {
      clientTotal: formatMoney(clientTotal, currency),
      internalCostTotal: formatMoney(internalCostTotal, currency),
      profit: formatMoney(profit, currency),
    },
  };
}

/* =====================================================================
 * 7. MANUFACTURING — labels, assembly report, boards, drilling, kerf
 * ===================================================================== */

/** FNV-1a 32-bit hash (deterministic; also used by the password lock). */
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Deterministic QR-LIKE matrix from a part id: finder squares in three
 * corners + hash-filled modules. It LOOKS like a QR code for label
 * layout/scanning trials but is NOT a real, scannable QR code — the
 * part id is printed in text under it for that reason.
 */
export function pseudoQrMatrix(text: string, size = 21): boolean[][] {
  const n = clamp(Math.round(size), 11, 41);
  let state = fnv1a(text) || 1;
  const nextBit = (): boolean => {
    // xorshift32
    state ^= state << 13; state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5; state >>>= 0;
    return (state & 1) === 1;
  };
  const matrix: boolean[][] = Array.from({ length: n }, () =>
    Array.from({ length: n }, () => nextBit()));
  const finder = (x0: number, y0: number) => {
    for (let y = 0; y < 7; y++) {
      for (let x = 0; x < 7; x++) {
        const edge = x === 0 || x === 6 || y === 0 || y === 6;
        const core = x >= 2 && x <= 4 && y >= 2 && y <= 4;
        if (y0 + y < n && x0 + x < n) matrix[y0 + y][x0 + x] = edge || core;
      }
    }
  };
  finder(0, 0); finder(n - 7, 0); finder(0, n - 7);
  return matrix;
}

export function pseudoQrSvg(text: string, px = 84): string {
  const matrix = pseudoQrMatrix(text);
  const n = matrix.length;
  const cell = px / n;
  const rects: string[] = [];
  matrix.forEach((row, y) => row.forEach((on, x) => {
    if (on) {
      rects.push(`<rect x="${(x * cell).toFixed(1)}" y="${(y * cell).toFixed(1)}" width="${cell.toFixed(1)}" height="${cell.toFixed(1)}"/>`);
    }
  }));
  return `<svg width="${px}" height="${px}" viewBox="0 0 ${px} ${px}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="part code ${escHtml(text)}">`
    + `<rect width="${px}" height="${px}" fill="#fff"/><g fill="#111">${rects.join("")}</g></svg>`;
}

/** Stable label id for a part occurrence. */
export function partLabelId(
  part: Pick<Part, "cabId" | "name" | "w" | "h" | "material">, index = 0,
): string {
  const slug = `${part.cabId}-${part.name}`.replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 40);
  return `${slug}-${roundMm(part.w)}x${roundMm(part.h)}-${index + 1}`;
}

export interface PartLabel {
  id: string;
  title: string;
  lines: string[];
  qrSvg: string;
  html: string;
}

export function buildPartLabels(
  parts: Part[],
  opts: { projectName?: string; lang?: "en" | "ar" } = {},
): PartLabel[] {
  const ar = opts.lang === "ar";
  return parts.map((part, i) => {
    const id = partLabelId(part, i);
    const band = [
      part.band?.top ? "T" : "", part.band?.bottom ? "B" : "",
      part.band?.left ? "L" : "", part.band?.right ? "R" : "",
    ].filter(Boolean).join("") || "—";
    const lines = [
      `${ar ? "الخزانة" : "Unit"}: ${part.cabName}`,
      `${ar ? "القطعة" : "Part"}: ${part.name}`,
      `${roundMm(part.w)} × ${roundMm(part.h)} mm · ${part.thickness}mm`,
      `${ar ? "الخامة" : "Material"}: ${part.material} · ${ar ? "الكمية" : "Qty"} ${part.qty}`,
      `${ar ? "شريط الحواف" : "Edge band"}: ${band}${part.grain ? ` · ${ar ? "اتجاه القشرة" : "grain"}` : ""}`,
      ...(opts.projectName ? [`${ar ? "المشروع" : "Project"}: ${opts.projectName}`] : []),
      id,
    ];
    const qrSvg = pseudoQrSvg(id);
    const html = `<div class="label"><div class="qr">${qrSvg}</div><div>`
      + lines.map((l) => `<div>${escHtml(l)}</div>`).join("") + `</div></div>`;
    return { id, title: `${part.cabName} — ${part.name}`, lines, qrSvg, html };
  });
}

/** Printable label sheet HTML (grid of labels, print → PDF/sticker sheet). */
export function partLabelsHtml(labels: PartLabel[], title = "Part labels"): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escHtml(title)}</title>`
    + `<style>@page{size:A4;margin:8mm}body{font-family:Arial,sans-serif}`
    + `.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:6mm}`
    + `.label{display:flex;gap:4mm;border:1px solid #999;padding:3mm;font-size:11px;page-break-inside:avoid}`
    + `</style></head><body><h2>${escHtml(title)}</h2><div class="grid">`
    + labels.map((l) => l.html).join("") + `</div></body></html>`;
}

export interface AssemblyReport {
  cabinetId: string;
  title: string;
  hardware: { doors: number; drawers: number; hinges: number; handles: number; shelves: number };
  partRows: Array<{ name: string; size: string; qty: number; material: string }>;
  stepsEn: string[];
  stepsAr: string[];
  text: string;
  html: string;
}

/** Per-unit assembly report (steps + parts + hardware) as text and HTML. */
export function assemblyReportForUnit(cabinet: Cabinet, parts: Part[] = []): AssemblyReport {
  const cols: Array<{ col: ColumnSpec; rowH: number }> = [];
  const walk = (list: ColumnSpec[], rowH: number) => {
    for (const c of list) {
      cols.push({ col: c, rowH });
      for (const r of c.rows ?? []) walk(r.columns, r.h);
    }
  };
  for (const r of cabinet.rows) walk(r.columns, r.h);
  const colSpecs = cols.map((x) => x.col);
  const doors = colSpecs.reduce((s, c) =>
    s + (c.door ? (c.door.type === "double" || c.door.type === "sliding" ? 2 : 1) : 0), 0);
  const drawers = colSpecs.reduce((s, c) => s + (c.drawers?.length ?? 0), 0);
  const shelves = colSpecs.reduce((s, c) => s + (c.drawers?.length ? 0 : c.shelves ?? 0), 0);
  const hinges = cols.reduce((s, { col: c, rowH }) => s + (c.door
    ? hingeCountForHeight(c.door.full ? cabinet.height : rowH, { sliding: c.door.type === "sliding", material: c.door.material })
      * (c.door.type === "double" ? 2 : 1)
    : 0), 0);
  const handles = colSpecs.reduce((s, c) =>
    s + (c.door?.hasHandle ? (c.door.type === "double" ? 2 : 1) : 0), 0) + drawers;
  const own = parts.filter((p) => p.cabId === cabinet.id);
  const partRows = own.map((p) => ({
    name: p.name, size: `${roundMm(p.w)}×${roundMm(p.h)}`,
    qty: p.qty, material: p.material,
  }));
  const kick = cabinet.hasToeKick
    ? (cabinet.kickHeight && cabinet.kickHeight > 0 ? cabinet.kickHeight : 100) : 0;
  const stepsEn = [
    `Check all ${own.length || "cut"} parts for ${cabinet.name} against the cut list (${cabinet.width}×${cabinet.height}×${cabinet.depth}mm carcass).`,
    "Lay the two side panels flat, inside faces up; check edge banding.",
    "Fix top and bottom panels between the sides (minifix/confirmat per drilling settings).",
    "Fit dividers and fixed shelves; check the box is square (diagonals equal).",
    cabinet.hasBack
      ? "Slide/fix the 5mm back panel; it sits outside the carcass depth."
      : "No back panel on this unit.",
    kick > 0 ? `Fit the ${kick}mm toe-kick / legs and level the unit.` : "Hang/stand the unit and level it.",
    ...(drawers > 0 ? [`Fit ${drawers} drawer box(es) and slides; adjust fronts.`] : []),
    ...(doors > 0 ? [`Hang ${doors} door(s) on ${hinges} hinge(s); adjust gaps evenly.`] : []),
    ...(shelves > 0 ? [`Place ${shelves} adjustable shelf/shelves on pins.`] : []),
    ...(handles > 0 ? [`Fit ${handles} handle(s).`] : []),
  ];
  const stepsAr = [
    `تحقق من كل قطع ${cabinet.name} مقابل قائمة القص (${cabinet.width}×${cabinet.height}×${cabinet.depth} مم صندوق).`,
    "ضع الجانبين على سطح مستوٍ، الوجه الداخلي لأعلى؛ تحقق من شريط الحواف.",
    "ثبّت اللوح العلوي والسفلي بين الجانبين (مينيفكس/كونفيرمات حسب إعدادات الحفر).",
    "ركّب القواطع والأرفف الثابتة؛ تحقق أن الصندوق مربّع (الأقطار متساوية).",
    cabinet.hasBack ? "ركّب الظهر ٥ مم؛ مكانه خارج عمق الصندوق." : "لا يوجد ظهر لهذه الوحدة.",
    kick > 0 ? `ركّب قاعدة ${kick} مم / الأرجل وسوِّ الوحدة.` : "علّق/أوقف الوحدة وسوِّها.",
    ...(drawers > 0 ? [`ركّب ${drawers} درجًا والمجاري؛ اضبط الواجهات.`] : []),
    ...(doors > 0 ? [`علّق ${doors} بابًا على ${hinges} مفصلة؛ اضبط الفراغات.`] : []),
    ...(shelves > 0 ? [`ضع ${shelves} رفًا على المسامير.`] : []),
    ...(handles > 0 ? [`ركّب ${handles} مقبضًا.`] : []),
  ];
  const title = `${cabinet.name} — ${cabinet.width}×${cabinet.height}×${cabinet.depth}mm`;
  const text = [title, ...stepsEn.map((s, i) => `${i + 1}. ${s}`),
    ...(partRows.length
      ? ["Parts:", ...partRows.map((p) => `- ${p.name} ${p.size}mm ×${p.qty} (${p.material})`)]
      : [])].join("\n");
  const html = `<section class="assembly"><h2>${escHtml(title)}</h2><ol>`
    + stepsEn.map((s) => `<li>${escHtml(s)}</li>`).join("") + `</ol>`
    + (partRows.length
      ? `<table><tr><th>Part</th><th>Size mm</th><th>Qty</th><th>Material</th></tr>`
        + partRows.map((p) => `<tr><td>${escHtml(p.name)}</td><td>${p.size}</td><td>${p.qty}</td><td>${escHtml(p.material)}</td></tr>`).join("")
        + `</table>` : "")
    + `</section>`;
  return {
    cabinetId: cabinet.id, title,
    hardware: { doors, drawers, hinges, handles, shelves },
    partRows, stepsEn, stepsAr, text, html,
  };
}

export interface BoardLibraryEntry {
  id: string;
  nameEn: string;
  nameAr: string;
  material: "plywood" | "mdf" | "back" | "glass";
  thicknessMm: number;
  sheetWMm: number;
  sheetHMm: number;
  /** Starting price per sheet (editable). */
  pricePerSheet: number;
  grain: boolean;
}

/** Board library defaults, aligned with DEFAULT_SETTINGS sheet sizes. */
export const BOARD_LIBRARY: BoardLibraryEntry[] = [
  { id: "plywood", nameEn: "Plywood carcass", nameAr: "كونتر / بلايوود", material: "plywood", thicknessMm: DEFAULT_SETTINGS.bodyThk, sheetWMm: DEFAULT_SETTINGS.sheetW, sheetHMm: DEFAULT_SETTINGS.sheetH, pricePerSheet: DEFAULT_SHEET_PRICES.plywood, grain: true },
  { id: "plywood-oak", nameEn: "Oak-veneer plywood", nameAr: "بلايوود قشرة بلوط", material: "plywood", thicknessMm: DEFAULT_SETTINGS.bodyThk, sheetWMm: DEFAULT_SETTINGS.sheetW, sheetHMm: DEFAULT_SETTINGS.sheetH, pricePerSheet: DEFAULT_SHEET_PRICES["plywood-oak"], grain: true },
  { id: "mdf", nameEn: "MDF fronts (white)", nameAr: "MDF واجهات أبيض", material: "mdf", thicknessMm: DEFAULT_SETTINGS.mdfThk, sheetWMm: DEFAULT_SETTINGS.sheetW, sheetHMm: DEFAULT_SETTINGS.sheetH, pricePerSheet: DEFAULT_SHEET_PRICES.mdf, grain: false },
  { id: "mdf-oak", nameEn: "MDF oak veneer", nameAr: "MDF قشرة بلوط", material: "mdf", thicknessMm: DEFAULT_SETTINGS.mdfThk, sheetWMm: DEFAULT_SETTINGS.sheetW, sheetHMm: DEFAULT_SETTINGS.sheetH, pricePerSheet: DEFAULT_SHEET_PRICES["mdf-oak"], grain: true },
  { id: "back", nameEn: "Veneer back", nameAr: "ظهر قشرة", material: "back", thicknessMm: DEFAULT_SETTINGS.backThk, sheetWMm: DEFAULT_SETTINGS.sheetW, sheetHMm: DEFAULT_SETTINGS.sheetH, pricePerSheet: DEFAULT_SHEET_PRICES.back, grain: false },
  { id: "fenix", nameEn: "FENIX laminate", nameAr: "فينكس", material: "mdf", thicknessMm: DEFAULT_SETTINGS.mdfThk, sheetWMm: 1300, sheetHMm: 3050, pricePerSheet: DEFAULT_SHEET_PRICES.fenix, grain: false },
  { id: "glass", nameEn: "Glass / aluminium front", nameAr: "زجاج / ألمنيوم", material: "glass", thicknessMm: DEFAULT_SETTINGS.glassThk, sheetWMm: 1220, sheetHMm: 2440, pricePerSheet: 800, grain: false },
];

export function boardById(id: string): BoardLibraryEntry | undefined {
  return BOARD_LIBRARY.find((b) => b.id === id);
}

/** Sheets needed for a board area, with waste %. */
export function sheetsForArea(
  boardId: string, areaM2: number, wastePct = 10,
): { sheets: number; cost: number } {
  const board = boardById(boardId) ?? BOARD_LIBRARY[0];
  const sheetM2 = (board.sheetWMm * board.sheetHMm) / 1_000_000;
  const sheets = areaM2 <= 0 ? 0
    : Math.ceil((areaM2 * (1 + clamp(wastePct, 0, 100) / 100)) / sheetM2);
  return { sheets, cost: money(sheets * board.pricePerSheet) };
}

export type DrillingFitting = "minifix" | "confirmat" | "dowel";
export interface DrillingSetting {
  fitting: DrillingFitting;
  nameEn: string; nameAr: string;
  /** Main hole diameter, mm. */
  holeDiaMm: number;
  holeDepthMm: number;
  /** Distance of the hole centre from the panel edge, mm. */
  edgeDistanceMm: number;
  /** Spacing between fittings along a joint, mm. */
  spacingMm: number;
  endOffsetMm: number;
}

export const DRILLING_DEFAULTS: Record<DrillingFitting, DrillingSetting> = {
  minifix: { fitting: "minifix", nameEn: "Minifix cam", nameAr: "مينيفكس", holeDiaMm: 15, holeDepthMm: 12.5, edgeDistanceMm: 24, spacingMm: 256, endOffsetMm: 64 },
  confirmat: { fitting: "confirmat", nameEn: "Confirmat screw", nameAr: "كونفيرمات", holeDiaMm: 5, holeDepthMm: 50, edgeDistanceMm: 8.25, spacingMm: 256, endOffsetMm: 50 },
  dowel: { fitting: "dowel", nameEn: "Wooden dowel Ø8", nameAr: "وتد خشب ٨", holeDiaMm: 8, holeDepthMm: 12, edgeDistanceMm: 8.25, spacingMm: 128, endOffsetMm: 32 },
};

export function validateDrillingSettings(
  settings: Partial<Record<DrillingFitting, Partial<DrillingSetting>>>,
  boardThicknessMm: number = DEFAULT_SETTINGS.bodyThk,
): GapIssue[] {
  const out: GapIssue[] = [];
  for (const fitting of Object.keys(DRILLING_DEFAULTS) as DrillingFitting[]) {
    const s = { ...DRILLING_DEFAULTS[fitting], ...(settings[fitting] ?? {}) };
    if (s.holeDiaMm <= 0 || s.holeDiaMm > 35) {
      out.push(issue("error", "drill.dia",
        `${s.nameEn}: hole Ø${s.holeDiaMm}mm is not plausible.`,
        `${s.nameAr}: قطر الحفرة غير منطقي.`));
    }
    if (fitting !== "confirmat" && s.holeDepthMm >= boardThicknessMm) {
      out.push(issue("error", "drill.depth",
        `${s.nameEn}: hole depth ${s.holeDepthMm}mm breaks through a ${boardThicknessMm}mm board.`,
        `${s.nameAr}: عمق الحفرة يخترق اللوح.`));
    }
    if (s.edgeDistanceMm < s.holeDiaMm / 2 + 2) {
      out.push(issue("warn", "drill.edge",
        `${s.nameEn}: edge distance ${s.edgeDistanceMm}mm is very close to the edge.`,
        `${s.nameAr}: المسافة عن الحافة قريبة جدًا.`));
    }
    if (s.spacingMm < 64 || s.spacingMm > 512) {
      out.push(issue("warn", "drill.spacing",
        `${s.nameEn}: spacing ${s.spacingMm}mm is outside 64–512mm.`,
        `${s.nameAr}: التباعد خارج المجال المعتاد.`));
    }
  }
  return out;
}

/** Fittings along a joint of `lengthMm` at the setting's spacing. */
export function fittingsForJoint(
  fitting: DrillingFitting, lengthMm: number,
  override?: Partial<DrillingSetting>,
): { count: number; positionsMm: number[] } {
  const s = { ...DRILLING_DEFAULTS[fitting], ...(override ?? {}) };
  const usable = Math.max(0, lengthMm - s.endOffsetMm * 2);
  const count = lengthMm <= 0 ? 0 : Math.max(2, Math.floor(usable / s.spacingMm) + 2);
  const positionsMm = count <= 1
    ? [Math.round(lengthMm / 2)]
    : Array.from({ length: count }, (_, i) =>
        Math.round(s.endOffsetMm + (usable * i) / (count - 1)));
  return { count, positionsMm };
}

export interface ManufacturingSettings {
  /** Saw/router kerf = bit diameter, mm. */
  kerfMm: number;
  /** Edge trim removed from each sheet side before nesting, mm. */
  trimMm: number;
  edgeBandThicknessMm: number;
  /** Deduct edge-band thickness from part sizes. */
  edgeBandDeduction: boolean;
  partClearanceMm: number;
  sheetMarginMm: number;
}

export const MANUFACTURING_DEFAULTS: ManufacturingSettings = {
  kerfMm: DEFAULT_SETTINGS.bitDiameter,
  trimMm: 10,
  edgeBandThicknessMm: DEFAULT_SETTINGS.edgeBandThicknessMm ?? 1,
  edgeBandDeduction: DEFAULT_SETTINGS.edgeBandDeductionEnabled ?? false,
  partClearanceMm: DEFAULT_SETTINGS.partClearance,
  sheetMarginMm: DEFAULT_SETTINGS.sheetMargin,
};

export function validateManufacturingSettings(
  input: Partial<ManufacturingSettings>,
): GapIssue[] {
  const s = { ...MANUFACTURING_DEFAULTS, ...input };
  const out: GapIssue[] = [];
  if (s.kerfMm <= 0 || s.kerfMm > 12) {
    out.push(issue("error", "mfg.kerf",
      `Kerf ${s.kerfMm}mm is outside 0–12mm.`, "عرض القطع خارج المجال ٠–١٢ مم."));
  }
  if (s.partClearanceMm < s.kerfMm) {
    out.push(issue("warn", "mfg.clearance",
      `Part clearance ${s.partClearanceMm}mm is less than the kerf ${s.kerfMm}mm — parts will overlap in nesting.`,
      "الفراغ بين القطع أقل من عرض القطع — ستتداخل القطع."));
  }
  if (s.trimMm < 0 || s.trimMm > 50) {
    out.push(issue("warn", "mfg.trim",
      `Sheet trim ${s.trimMm}mm is outside 0–50mm.`, "قص أطراف اللوح خارج المجال المعتاد."));
  }
  if (s.edgeBandThicknessMm <= 0 || s.edgeBandThicknessMm > 3) {
    out.push(issue("error", "mfg.band",
      `Edge-band thickness ${s.edgeBandThicknessMm}mm is outside 0–3mm.`,
      "سماكة شريط الحواف خارج المجال ٠–٣ مم."));
  }
  if (s.sheetMarginMm < 0) {
    out.push(issue("error", "mfg.margin",
      "Sheet margin cannot be negative.", "هامش اللوح لا يمكن أن يكون سالبًا."));
  }
  return out;
}

/* =====================================================================
 * 8. MISC — My Units, measurements, settings search, password lock
 * ===================================================================== */

export interface MyUnit {
  id: string;
  nameEn: string;
  nameAr?: string;
  /** Caller-supplied save label (no Date in pure logic). */
  savedAtLabel?: string;
  cabinet: Cabinet;
}

export const MY_UNITS_STORAGE_KEY = "khazana.easy.myUnits.v1";

export function myUnitFromCabinet(
  cabinet: Cabinet, nameEn?: string, savedAtLabel?: string,
): MyUnit {
  return {
    id: `my-${cabinet.id}`,
    nameEn: nameEn?.trim() || cabinet.name,
    ...(savedAtLabel ? { savedAtLabel } : {}),
    cabinet: cloneCabinet(cabinet),
  };
}

/** localStorage-safe JSON (versioned envelope, plain data only). */
export function serializeMyUnits(units: MyUnit[]): string {
  return JSON.stringify({ version: 1, units });
}

export function deserializeMyUnits(
  json: string | null | undefined,
): { units: MyUnit[]; errors: string[] } {
  if (!json) return { units: [], errors: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { units: [], errors: ["My Units data is not valid JSON."] };
  }
  const list = Array.isArray(parsed)
    ? parsed
    : (parsed as { units?: unknown })?.units;
  if (!Array.isArray(list)) {
    return { units: [], errors: ["My Units data has no units list."] };
  }
  const units: MyUnit[] = [];
  const errors: string[] = [];
  list.forEach((raw, i) => {
    const u = raw as Partial<MyUnit>;
    const cab = u?.cabinet as Partial<Cabinet> | undefined;
    if (!u || typeof u.id !== "string" || !cab
      || typeof cab.width !== "number" || typeof cab.height !== "number"
      || typeof cab.depth !== "number" || !Array.isArray(cab.rows)) {
      errors.push(`My Unit #${i + 1} is damaged and was skipped.`);
      return;
    }
    units.push({
      id: u.id,
      nameEn: typeof u.nameEn === "string" ? u.nameEn : cab.name ?? "Unit",
      ...(typeof u.nameAr === "string" ? { nameAr: u.nameAr } : {}),
      ...(typeof u.savedAtLabel === "string" ? { savedAtLabel: u.savedAtLabel } : {}),
      cabinet: cab as Cabinet,
    });
  });
  return { units, errors };
}

/** A fresh copy of a saved unit for the project (new id, method follows user). */
export function cabinetFromMyUnit(unit: MyUnit, existingIds: string[] = []): Cabinet {
  const cab = cloneCabinet(unit.cabinet);
  cab.id = uniqueGapId(`${unit.id}-unit`, existingIds);
  cab.methodId = null;
  return cab;
}

/** Format a mm measure as mm or cm (1 decimal, trailing .0 trimmed). */
export function formatMeasure(mm: number, unit: "mm" | "cm" = "cm"): string {
  if (unit === "mm") return `${roundMm(mm)} mm`;
  const cm = Math.round(mm) / 10;
  return `${Number.isInteger(cm) ? cm : cm.toFixed(1)} cm`;
}

export interface MeasurementOverlayItem {
  cabinetId: string;
  label: string;
  xMm: number;
  zMm: number;
  elevationMm: number;
  widthLabel: string;
  heightLabel: string;
  depthLabel: string;
  elevationLabel: string;
  sizeLabel: string;
}

/** Data for the on-screen measurement overlay (one entry per cabinet). */
export function measurementsOverlay(
  cabinets: Cabinet[], unit: "mm" | "cm" = "cm",
): MeasurementOverlayItem[] {
  return cabinets.map((cab) => {
    const elevationMm = roundMm(cab.layout?.y ?? cab.drawingRef?.elevationMm ?? 0);
    return {
      cabinetId: cab.id,
      label: cab.name,
      xMm: roundMm(cab.plan?.x ?? cab.layout?.x ?? 0),
      zMm: roundMm(cab.plan?.z ?? 0),
      elevationMm,
      widthLabel: formatMeasure(cab.width, unit),
      heightLabel: formatMeasure(cab.height, unit),
      depthLabel: formatMeasure(cab.depth, unit),
      elevationLabel: formatMeasure(elevationMm, unit),
      sizeLabel: `${formatMeasure(cab.width, unit)} × ${formatMeasure(cab.height, unit)} × ${formatMeasure(cab.depth, unit)}`,
    };
  });
}

export interface SettingsSearchEntry {
  id: string;
  sectionEn: string;
  sectionAr: string;
  labelEn: string;
  labelAr: string;
  keywords: string;
}

/** Searchable settings index for the Easy settings screen. */
export const EASY_SETTINGS_INDEX: SettingsSearchEntry[] = [
  { id: "board", sectionEn: "Manufacturing", sectionAr: "التصنيع", labelEn: "Board library & prices", labelAr: "مكتبة الألواح والأسعار", keywords: "plywood mdf sheet price board لوح سعر" },
  { id: "drilling", sectionEn: "Manufacturing", sectionAr: "التصنيع", labelEn: "Drilling: minifix / confirmat / dowel", labelAr: "الحفر: مينيفكس / كونفيرمات / وتد", keywords: "minifix confirmat dowel drill hole حفر ثقب" },
  { id: "kerf", sectionEn: "Manufacturing", sectionAr: "التصنيع", labelEn: "Kerf, trim & edge band", labelAr: "عرض القطع وقص الأطراف وشريط الحواف", keywords: "kerf trim edge band nesting قطع شريط" },
  { id: "labels", sectionEn: "Manufacturing", sectionAr: "التصنيع", labelEn: "Part labels", labelAr: "ملصقات القطع", keywords: "label qr sticker ملصق" },
  { id: "quote", sectionEn: "Quote", sectionAr: "عرض السعر", labelEn: "Quote rules & currency", labelAr: "قواعد التسعير والعملة", keywords: "price quote metre m2 margin tax سعر ضريبة" },
  { id: "doors", sectionEn: "Materials", sectionAr: "الخامات", labelEn: "Door styles", labelAr: "أنماط الأبواب", keywords: "door shaker fluted glass mirror باب زجاج مرآة" },
  { id: "handles", sectionEn: "Materials", sectionAr: "الخامات", labelEn: "Handles", labelAr: "المقابض", keywords: "handle knob bar مقبض" },
  { id: "led", sectionEn: "Materials", sectionAr: "الخامات", labelEn: "LED lighting", labelAr: "إضاءة LED", keywords: "led light strip إضاءة" },
  { id: "units", sectionEn: "Units", sectionAr: "الوحدات", labelEn: "My Units library", labelAr: "مكتبة وحداتي", keywords: "my units saved library وحداتي محفوظة" },
  { id: "measure", sectionEn: "Display", sectionAr: "العرض", labelEn: "Measurements cm / mm", labelAr: "المقاسات سم / مم", keywords: "measure cm mm dimension مقاس" },
  { id: "lock", sectionEn: "Security", sectionAr: "الأمان", labelEn: "Password lock", labelAr: "قفل بكلمة سر", keywords: "password lock pin كلمة سر قفل" },
  { id: "language", sectionEn: "Display", sectionAr: "العرض", labelEn: "Language / Arabic RTL", labelAr: "اللغة / العربية", keywords: "language arabic english rtl لغة عربي" },
];

/** Filter the settings index by a free-text query (EN or AR, any case). */
export function settingsSearchFilter(
  entries: SettingsSearchEntry[], query: string,
): SettingsSearchEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...entries];
  return entries.filter((e) =>
    [e.labelEn, e.labelAr, e.sectionEn, e.sectionAr, e.keywords]
      .join(" ").toLowerCase().includes(q));
}

/**
 * Simple password lock — NON-CRYPTOGRAPHIC (FNV-1a hash of salt+password).
 * It only keeps casual users out of the settings screen; it is NOT
 * security and must never protect anything sensitive.
 */
export interface PasswordLock {
  algo: "fnv1a-simple-non-crypto";
  salt: string;
  hash: string;
}

export function hashPasswordSimple(password: string, salt = "khazana"): string {
  return fnv1a(`${salt}:${password}`).toString(16).padStart(8, "0");
}

export function makePasswordLock(password: string, salt = "khazana"): PasswordLock {
  return { algo: "fnv1a-simple-non-crypto", salt, hash: hashPasswordSimple(password, salt) };
}

export function verifyPasswordSimple(
  password: string, lock: PasswordLock | null | undefined,
): boolean {
  if (!lock || lock.algo !== "fnv1a-simple-non-crypto") return false;
  return hashPasswordSimple(password, lock.salt) === lock.hash;
}
