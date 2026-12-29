import type {
  Cabinet,
  CabinetGridCell,
  CabinetRun,
  CabinetType,
  ColumnSpec,
  DoorSpec,
  DrawingBoundingBox,
  DrawingCabinetStatus,
  DrawingDimensionChain,
  DrawingDoorKind,
  DrawingExtractedCabinet,
  DrawingFieldStatus,
  DrawingImportState,
  DrawingSourceRef,
  DrawingViewKind,
  ProjectInfo,
  RowSpec,
  Settings,
} from "../types";
import { parseArchFromText } from "./archPart";
import { frontMaterialFromText } from "./frontMaterials";
import {
  DEFAULT_SETTINGS,
  TYPE_META,
  makeCabinet,
  mkColumn,
  mkDoor,
  mkDrawer,
  slideDepthForCabinet,
  uid,
} from "./defaults";
import { defaultManufacturingMethods, resolveCabinetShelfSettings } from "./polyboard";
import { idbGet, idbRemove, idbSet } from "./storage";
import { criticalDrawingWarnings } from "./drawingGuard";

export { criticalDrawingWarnings, isCriticalDrawingWarning } from "./drawingGuard";

/* ================= 1. Hebrew / Arabic -> English Translation Glossary ================= */

const TERM_GLOSSARY: Array<{ pattern: RegExp; english: string }> = [
  // Hebrew cabinet & construction terms (ordered most-specific first)
  { pattern: /דלתות\s*זכוכית|דלת\s*זכוכית|ויטרינה/g, english: "Glass Doors" },
  { pattern: /ארון\s*כיור/g, english: "Sink Cabinet" },
  { pattern: /ארון\s*מזווה|מזווה/g, english: "Pantry Cabinet" },
  { pattern: /ארון\s*גבוה|יחידה\s*גבוהה/g, english: "Tall Cabinet" },
  { pattern: /ארון\s*עליון|קלפות|יחידה\s*עליונה/g, english: "Upper Cabinet" },
  { pattern: /ארון\s*תחתון|יחידה\s*תחתונה/g, english: "Base Cabinet" },
  { pattern: /ארון\s*פינתי|פינת\s*קרוסלה|פינה/g, english: "Corner Cabinet" },
  { pattern: /ארון\s*מגירות|יחידת\s*מגירות/g, english: "Drawer Cabinet" },
  { pattern: /ארון\s*כיריים|כיריים/g, english: "Cooktop Cabinet" },
  { pattern: /ארון\s*מקרר|מקרר/g, english: "Fridge Housing" },
  { pattern: /ארון\s*מדיח|מדיח(\s*כלים)?/g, english: "Dishwasher Opening" },
  { pattern: /קלפה/g, english: "Lift-Up Door" },
  { pattern: /מגירות|מגירה/g, english: "Drawers" },
  { pattern: /מדפים|מדף/g, english: "Shelves" },
  { pattern: /מדף\s*קבוע/g, english: "Fixed Shelf" },
  { pattern: /מחיצה|חלוקה/g, english: "Divider" },
  { pattern: /דלתות|דלת/g, english: "Door" },
  { pattern: /תנור(\s*בילד\s*אין)?/g, english: "Built-in Oven" },
  { pattern: /מיקרוגל|מיקרו/g, english: "Microwave" },
  { pattern: /קולט\s*אדים/g, english: "Range Hood" },
  { pattern: /צוקל|בסיס/g, english: "Toe Kick" },
  { pattern: /סגירה|פנל\s*סגירה|מילוי/g, english: "Filler / Closing Panel" },
  { pattern: /משטח\s*עבודה|שיש/g, english: "Countertop" },
  { pattern: /פורניר\s*אלון|אלון/g, english: "Oak" },
  { pattern: /לבן\s*מט|לבן/g, english: "White" },
  { pattern: /אפור/g, english: "Grey" },
  { pattern: /שחור/g, english: "Black" },
  { pattern: /סנדוויץ['׳]?/g, english: "Plywood" },
  { pattern: /סיבית|מלמין/g, english: "Melamine" },
  { pattern: /מ["״]?מ/g, english: "mm" },
  { pattern: /ס["״]?מ/g, english: "cm" },

  // Arabic cabinet & construction terms
  { pattern: /خزانة\s*مجلى|حوض/g, english: "Sink Cabinet" },
  { pattern: /خزانة\s*مؤونة|مخزن/g, english: "Pantry Cabinet" },
  { pattern: /خزانة\s*عالية|عمود/g, english: "Tall Cabinet" },
  { pattern: /خزانة\s*علوية/g, english: "Upper Cabinet" },
  { pattern: /خزانة\s*سفلية/g, english: "Base Cabinet" },
  { pattern: /خزانة\s*زاوية|زاوية/g, english: "Corner Cabinet" },
  { pattern: /أبواب\s*زجاجية|زجاج/g, english: "Glass Doors" },
  { pattern: /باب\s*قلاب|قلاب/g, english: "Lift-Up Door" },
  { pattern: /أدراج|جوارير|درج|جارور/g, english: "Drawers" },
  { pattern: /رفوف|رف/g, english: "Shelves" },
  { pattern: /قاطع|فاصل/g, english: "Divider" },
  { pattern: /أبواب|باب/g, english: "Door" },
  { pattern: /فرن/g, english: "Built-in Oven" },
  { pattern: /ميكروويف/g, english: "Microwave" },
  { pattern: /ثلاجة|براد/g, english: "Fridge Housing" },
  { pattern: /جلاية/g, english: "Dishwasher Opening" },
  { pattern: /غاز|موقد/g, english: "Cooktop Cabinet" },
  { pattern: /نعل|قاعدة/g, english: "Toe Kick" },
  { pattern: /تسكير|حشوة/g, english: "Filler / Closing Panel" },
  { pattern: /بلوط/g, english: "Oak" },
  { pattern: /أبيض/g, english: "White" },
  { pattern: /رمادي/g, english: "Grey" },
  { pattern: /أسود/g, english: "Black" },
  { pattern: /ملم|مم/g, english: "mm" },
  { pattern: /سم/g, english: "cm" },
];

export function hasNonLatinScript(text: string | undefined | null): boolean {
  if (!text) return false;
  return /[\u0590-\u05FF\u0600-\u06FF]/.test(text);
}

/**
 * Translates Hebrew / Arabic architectural cabinet annotations into clean English.
 * Preserves numeric measurements and English identifiers verbatim.
 */
export function translateDrawingTextToEnglish(raw: string | undefined | null): string {
  if (!raw) return "";
  let out = raw.trim();
  for (const rule of TERM_GLOSSARY) {
    out = out.replace(rule.pattern, rule.english);
  }
  // Collapse redundant whitespace created by replacement
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Infers the best matching CabinetType from an English/translated description.
 */
export function inferCabinetTypeFromText(
  text: string,
  hintUpper = false,
  heightMm?: number | null,
): CabinetType {
  const s = translateDrawingTextToEnglish(text).toLowerCase();
  if (/fridge|refrigerator/.test(s)) return "fridgeHousing";
  if (/sink/.test(s)) return "sinkBase";
  if (/cooktop|hob|stove/.test(s)) return "cooktopBase";
  if (/corner/.test(s)) return hintUpper ? "cornerWall" : "cornerBase";
  if (/tall|pantry|oven|tower|column|wardrobe/.test(s)) return "tall";
  if (/open\s*(wall|upper|shelf)/.test(s)) return "openWall";
  if (/upper|wall|lift-up/.test(s) || hintUpper) return "wall";
  if (/drawer/.test(s)) return "base";
  if (/door/.test(s) && !/drawer/.test(s)) return "doorBase";
  if (typeof heightMm === "number" && heightMm >= 1650) return "tall";
  return "base";
}

/* ================= 2. Unit Conversion & Ambiguity Guard ================= */

export interface UnitConversionResult {
  mm: number | null;
  unit: "mm" | "cm" | "m" | "unknown";
  ambiguous: boolean;
  status: DrawingFieldStatus;
  warning?: string;
}

/**
 * Converts a raw measurement to millimeters without silently guessing ambiguous values.
 * Example: 60 with unit "cm" -> 600mm (confirmed). 60 with unit "unknown" -> 600mm (inferred + ambiguous warning).
 * Never invents a value when raw is null/undefined/NaN/<=0.
 */
export function convertMeasurementToMm(
  raw: number | null | undefined,
  unit: "mm" | "cm" | "m" | "unknown" = "unknown",
  dimensionKind: "width" | "height" | "depth" = "width",
): UnitConversionResult {
  if (raw == null || !Number.isFinite(raw) || raw <= 0) {
    return { mm: null, unit, ambiguous: false, status: "missing" };
  }

  if (unit === "mm") {
    // Catch likely mislabeled cm values (e.g., a cabinet width labeled "60 mm")
    const suspiciouslySmall =
      (dimensionKind === "width" && raw < 120) ||
      (dimensionKind === "height" && raw < 150) ||
      (dimensionKind === "depth" && raw < 120);
    if (suspiciouslySmall) {
      return {
        mm: Math.round(raw),
        unit: "mm",
        ambiguous: true,
        status: "inferred",
        warning: `${dimensionKind} value ${raw} looks like cm instead of mm — verify units before generating.`,
      };
    }
    return { mm: Math.round(raw), unit: "mm", ambiguous: false, status: "confirmed" };
  }

  if (unit === "cm") {
    const mm = Math.round(raw * 10);
    // Catch likely mislabeled mm values (e.g., "600 cm" = 6000mm for a single base cabinet)
    const suspiciouslyLarge = raw >= 280 && dimensionKind !== "height";
    if (suspiciouslyLarge) {
      return {
        mm,
        unit: "cm",
        ambiguous: true,
        status: "conflicting",
        warning: `${dimensionKind} value ${raw} cm (${mm} mm) seems unusually large — confirm whether the drawing is in mm.`,
      };
    }
    return { mm, unit: "cm", ambiguous: false, status: "confirmed" };
  }

  if (unit === "m") {
    const mm = Math.round(raw * 1000);
    return { mm, unit: "m", ambiguous: false, status: "confirmed" };
  }

  // unit === "unknown": flag values in the 15..280 range as likely cm (ambiguous!), never silently confirm
  if (raw >= 15 && raw <= 280) {
    return {
      mm: Math.round(raw * 10),
      unit: "unknown",
      ambiguous: true,
      status: "inferred",
      warning: `Unit missing for ${dimensionKind} (${raw}); interpreted as ${Math.round(raw * 10)} mm (cm assumed). Please confirm.`,
    };
  }

  if (raw > 280 && raw <= 4500) {
    return {
      mm: Math.round(raw),
      unit: "unknown",
      ambiguous: false,
      status: "inferred",
      warning: `Unit not printed on drawing for ${dimensionKind} (${raw}); assumed mm.`,
    };
  }

  return {
    mm: Math.round(raw),
    unit: "unknown",
    ambiguous: true,
    status: "inferred",
    warning: `Check unit scale for ${dimensionKind} (${raw}).`,
  };
}

/* ================= 3. Dimension Chain Math Validator ================= */

export const DIMENSION_CHAIN_TOLERANCE_MM = 5;

/**
 * Validates wall dimension chains mathematically:
 *   sum(cabinet widths * qty + fillers + gaps) === overallWidthMm (within ±5 mm).
 * Flags conflicts when sum mismatches or when any cabinet width is missing.
 */
export function validateDimensionChains(
  chains: DrawingDimensionChain[],
  cabinets: DrawingExtractedCabinet[],
  toleranceMm = DIMENSION_CHAIN_TOLERANCE_MM,
): DrawingDimensionChain[] {
  const cabById = new Map(cabinets.map((c) => [c.id, c]));
  return chains.map((chain) => {
    const linked = chain.cabinetIds
      .map((id) => cabById.get(id))
      .filter((c): c is DrawingExtractedCabinet => !!c);

    // Fallback: match cabinets sharing the same page & wall when cabinetIds not explicitly linked
    const members =
      linked.length > 0
        ? linked
        : cabinets.filter(
            (c) =>
              c.wallLabel.trim().toLowerCase() === chain.wallLabel.trim().toLowerCase() &&
              c.sourceRefs.some((ref) => ref.pageId === chain.pageId),
          );

    const hasMissing = members.some((c) => c.widthMm == null || c.widthMm <= 0);
    const cabSum = members.reduce((sum, c) => sum + (c.widthMm ?? 0) * Math.max(1, c.qty), 0);
    const fillerSum = (chain.fillerWidthsMm ?? []).reduce((sum, v) => sum + (Number.isFinite(v) ? v : 0), 0);
    const gapSum = (chain.gapWidthsMm ?? []).reduce((sum, v) => sum + (Number.isFinite(v) ? v : 0), 0);
    const computedSumMm = Math.round(cabSum + fillerSum + gapSum);

    if (chain.overallWidthMm == null || chain.overallWidthMm <= 0 || hasMissing) {
      return {
        ...chain,
        cabinetIds: members.map((m) => m.id),
        computedSumMm,
        deltaMm: null,
        status: "incomplete",
        note: hasMissing
          ? "One or more cabinets in this wall run are missing width dimensions."
          : "Overall wall dimension is missing or unreadable.",
      };
    }

    const deltaMm = Math.round(computedSumMm - chain.overallWidthMm);
    const ok = Math.abs(deltaMm) <= toleranceMm;
    return {
      ...chain,
      cabinetIds: members.map((m) => m.id),
      computedSumMm,
      deltaMm,
      status: ok ? "ok" : "conflict",
      note: ok
        ? `Matches overall width (${computedSumMm} mm vs ${chain.overallWidthMm} mm).`
        : `Dimension mismatch: parts sum to ${computedSumMm} mm vs overall ${chain.overallWidthMm} mm (delta ${deltaMm > 0 ? "+" : ""}${deltaMm} mm).`,
    };
  });
}

/* ================= 4. Multi-View Reconciliation (No Duplicates) ================= */

function normalizeDrawingId(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}

function mergeFieldStatus(
  a: DrawingFieldStatus | undefined,
  b: DrawingFieldStatus | undefined,
): DrawingFieldStatus {
  const rank: Record<DrawingFieldStatus, number> = {
    conflicting: 4,
    missing: 1,
    inferred: 2,
    confirmed: 3,
  };
  if (!a) return b ?? "missing";
  if (!b) return a;
  if (a === "conflicting" || b === "conflicting") return "conflicting";
  return rank[a] >= rank[b] ? a : b;
}

function mergeDimensionValue(
  existing: number | null,
  incoming: number | null,
  existingStatus: DrawingFieldStatus | undefined,
  incomingStatus: DrawingFieldStatus | undefined,
  label: string,
  warnings: string[],
): { value: number | null; status: DrawingFieldStatus } {
  if (existing == null && incoming == null) return { value: null, status: "missing" };
  if (existing == null) return { value: incoming, status: incomingStatus ?? "inferred" };
  if (incoming == null) return { value: existing, status: existingStatus ?? "inferred" };
  if (Math.abs(existing - incoming) <= 2) {
    return { value: existing, status: mergeFieldStatus(existingStatus, incomingStatus) };
  }
  warnings.push(
    `Conflicting ${label} across drawing views: ${existing} mm vs ${incoming} mm — confirm before generating.`,
  );
  return { value: existing, status: "conflicting" };
}

/**
 * Reconciles detected cabinets across multiple drawing pages/views (e.g. Front Elevation + Floor Plan)
 * so the same physical cabinet becomes ONE record with multiple sourceRefs instead of duplicates.
 */
export function reconcileDrawingCabinets(
  existing: DrawingExtractedCabinet[],
  incoming: DrawingExtractedCabinet[],
): DrawingExtractedCabinet[] {
  const result = existing.map((item) => ({
    ...item,
    fieldStatus: { ...item.fieldStatus },
    warnings: [...item.warnings],
    sourceRefs: [...item.sourceRefs],
  }));

  for (const next of incoming) {
    const normNextId = normalizeDrawingId(next.drawingId);
    const matchIdx = result.findIndex((cand) => {
      // Primary match: identical non-empty drawing ID (e.g. C01 on elevation and C01 on plan)
      if (normNextId && normalizeDrawingId(cand.drawingId) === normNextId) {
        // Avoid merging two distinct cabinets on the exact same page/view
        const samePageSameView = cand.sourceRefs.some((r) =>
          next.sourceRefs.some((nr) => nr.pageId === r.pageId && nr.viewKind === r.viewKind),
        );
        return !samePageSameView;
      }
      // Secondary match: different view kind, same wall label, same sequence index, width within ±5mm
      const diffView = cand.sourceRefs.every((r) =>
        next.sourceRefs.every((nr) => nr.pageId !== r.pageId && nr.viewKind !== r.viewKind),
      );
      if (
        diffView &&
        cand.wallLabel.trim().toLowerCase() === next.wallLabel.trim().toLowerCase() &&
        cand.isUpper === next.isUpper &&
        cand.orderIndex === next.orderIndex &&
        cand.widthMm != null &&
        next.widthMm != null &&
        Math.abs(cand.widthMm - next.widthMm) <= 5
      ) {
        return true;
      }
      return false;
    });

    if (matchIdx === -1) {
      result.push({
        ...next,
        status: deriveInitialCabinetStatus(next),
      });
      continue;
    }

    const base = result[matchIdx];
    const mergedWarnings = Array.from(new Set([...base.warnings, ...next.warnings]));

    const wMerged = mergeDimensionValue(
      base.widthMm,
      next.widthMm,
      base.fieldStatus.widthMm,
      next.fieldStatus.widthMm,
      "width",
      mergedWarnings,
    );
    const hMerged = mergeDimensionValue(
      base.heightMm,
      next.heightMm,
      base.fieldStatus.heightMm,
      next.fieldStatus.heightMm,
      "height",
      mergedWarnings,
    );
    const dMerged = mergeDimensionValue(
      base.depthMm,
      next.depthMm,
      base.fieldStatus.depthMm,
      next.fieldStatus.depthMm,
      "depth",
      mergedWarnings,
    );

    const dedupRefs: DrawingSourceRef[] = [...base.sourceRefs];
    for (const ref of next.sourceRefs) {
      const exists = dedupRefs.some(
        (r) => r.pageId === ref.pageId && Math.abs(r.box.x - ref.box.x) < 0.02 && Math.abs(r.box.y - ref.box.y) < 0.02,
      );
      if (!exists) dedupRefs.push(ref);
    }

    const merged: DrawingExtractedCabinet = {
      ...base,
      widthMm: wMerged.value,
      heightMm: hMerged.value,
      depthMm: dMerged.value,
      drawerCount: Math.max(base.drawerCount, next.drawerCount),
      shelfCount: Math.max(base.shelfCount, next.shelfCount),
      dividerCount: Math.max(base.dividerCount, next.dividerCount),
      doorKind: base.doorKind !== "none" ? base.doorKind : next.doorKind,
      applianceNote: base.applianceNote || next.applianceNote,
      materialName: base.materialName || next.materialName,
      thicknessMm: base.thicknessMm ?? next.thicknessMm ?? null,
      xPositionMm: base.xPositionMm ?? next.xPositionMm ?? null,
      elevationMm: base.elevationMm ?? next.elevationMm ?? null,
      stackLevel: base.stackLevel ?? next.stackLevel,
      isUpper: base.isUpper || next.isUpper,
      toeKickHeightMm: base.toeKickHeightMm ?? next.toeKickHeightMm ?? null,
      originalLabel: base.originalLabel || next.originalLabel,
      notes: [base.notes, next.notes].filter(Boolean).join(" | ") || undefined,
      confidence: Math.round(((base.confidence + next.confidence) / 2) * 100) / 100,
      sourceRefs: dedupRefs,
      fieldStatus: {
        ...base.fieldStatus,
        widthMm: wMerged.status,
        heightMm: hMerged.status,
        depthMm: dMerged.status,
        drawers: mergeFieldStatus(base.fieldStatus.drawers, next.fieldStatus.drawers),
        shelves: mergeFieldStatus(base.fieldStatus.shelves, next.fieldStatus.shelves),
        doors: mergeFieldStatus(base.fieldStatus.doors, next.fieldStatus.doors),
        material: mergeFieldStatus(base.fieldStatus.material, next.fieldStatus.material),
      },
      warnings: mergedWarnings,
    };

    // Preserve generated/verified status if already built; otherwise re-evaluate review status
    if (base.status !== "generated" && base.status !== "verified") {
      merged.status = deriveInitialCabinetStatus(merged);
    }
    result[matchIdx] = merged;
  }

  return result;
}

/**
 * Re-importing a Damo result for a page REPLACES that page's cabinets
 * instead of appending duplicates. reconcileDrawingCabinets deliberately
 * does not merge same page/view (two distinct cabinets can share a callout
 * style), so importing the same result twice doubled 40 cabinets to 80.
 * Here every existing item sourced from `pageId` is removed and the
 * incoming set takes its place; other pages' items are untouched. The
 * link to an already-generated cabinet (and its generated/verified
 * status) survives by matching normalized drawingId, so regeneration
 * replaces the same parametric cabinets instead of duplicating them, and
 * corrected values in the new result (e.g. kick 100 after a bad 1000)
 * win because the incoming item is kept as-is.
 */
export function replacePageDrawingCabinets(
  existing: DrawingExtractedCabinet[],
  pageId: string,
  incoming: DrawingExtractedCabinet[],
): DrawingExtractedCabinet[] {
  const kept: DrawingExtractedCabinet[] = [];
  const removedByDrawingId = new Map<string, DrawingExtractedCabinet>();
  for (const item of existing) {
    if (!item.sourceRefs.some((ref) => ref.pageId === pageId)) {
      kept.push(item);
      continue;
    }
    const key = normalizeDrawingId(item.drawingId);
    if (!key) continue;
    const previous = removedByDrawingId.get(key);
    // If duplicates already exist (the old doubling bug), prefer the copy
    // that is linked to a generated cabinet.
    if (!previous || (!previous.generatedCabinetId && item.generatedCabinetId)) {
      removedByDrawingId.set(key, item);
    }
  }

  const replaced = incoming.map((item) => {
    const key = normalizeDrawingId(item.drawingId);
    const previous = key ? removedByDrawingId.get(key) : undefined;
    if (!previous?.generatedCabinetId) return item;
    return {
      ...item,
      generatedCabinetId: previous.generatedCabinetId,
      status:
        previous.status === "generated" || previous.status === "verified"
          ? previous.status
          : item.status,
    };
  });

  return [...kept, ...replaced];
}

export function deriveInitialCabinetStatus(item: DrawingExtractedCabinet): DrawingCabinetStatus {
  const missingDim = item.widthMm == null || item.heightMm == null || item.depthMm == null;
  const hasConflict =
    item.fieldStatus.widthMm === "conflicting" ||
    item.fieldStatus.heightMm === "conflicting" ||
    item.fieldStatus.depthMm === "conflicting" ||
    item.fieldStatus.unit === "conflicting";
  const hasAmbiguous = !!item.unitAmbiguous;
  if (missingDim || hasConflict || hasAmbiguous || item.warnings.length > 0 || item.confidence < 0.72) {
    return "needs-review";
  }
  return "detected";
}

export interface DrawingDepthConversion {
  /** Depth printed on the CAD drawing: overall depth, front + carcass + back. */
  overallDepthMm: number;
  /** Depth stored on the generated Cabinet: carcass only, without front/back. */
  carcassDepthMm: number;
  /** Front thickness deducted (0 when the cabinet has no door/drawer front). */
  frontThicknessMm: number;
  /** Applied back thickness deducted. */
  backThicknessMm: number;
  hasFront: boolean;
}

const thicknessOrDefault = (value: number, fallback: number): number =>
  Number.isFinite(value) && value >= 0 ? value : fallback;

/**
 * Convert a CAD overall depth to this app's carcass depth.
 *
 * Manual cabinet entry is different: there the typed Depth already IS the
 * carcass depth, because workshop drawings give the carcass size. CAD
 * drawings give overall depth instead (e.g. 600 mm including a 19 mm MDF
 * front and a 5 mm back), so import must deduct those layers or the
 * generated cabinet becomes 600 mm carcass / 624 mm overall.
 *
 * The front is deducted only when the extracted cabinet actually has a
 * front: a door/flap (glass uses glassThk, everything else mdfThk) or
 * drawer fronts (mdfThk). Open shelves and appliance/fridge openings with
 * no door and no drawers deduct only the back.
 */
export function drawingDepthConversion(
  item: Pick<DrawingExtractedCabinet, "depthMm" | "doorKind" | "drawerCount">,
  settings: Settings = DEFAULT_SETTINGS,
): DrawingDepthConversion | null {
  if (item.depthMm == null || !Number.isFinite(item.depthMm)) return null;

  const frontCandidates: number[] = [];
  if (Math.max(0, Math.round(item.drawerCount)) > 0) {
    frontCandidates.push(thicknessOrDefault(settings.mdfThk, DEFAULT_SETTINGS.mdfThk));
  }
  if (item.doorKind === "glass") {
    frontCandidates.push(thicknessOrDefault(settings.glassThk, DEFAULT_SETTINGS.glassThk));
  } else if (item.doorKind !== "none") {
    frontCandidates.push(thicknessOrDefault(settings.mdfThk, DEFAULT_SETTINGS.mdfThk));
  }

  const frontThicknessMm = frontCandidates.length > 0 ? Math.max(...frontCandidates) : 0;
  const backThicknessMm = thicknessOrDefault(settings.backThk, DEFAULT_SETTINGS.backThk);
  const overallDepthMm = Math.round(item.depthMm);

  return {
    overallDepthMm,
    carcassDepthMm: Math.round(overallDepthMm - frontThicknessMm - backThicknessMm),
    frontThicknessMm,
    backThicknessMm,
    hasFront: frontThicknessMm > 0,
  };
}

export function canGenerateCabinet(
  item: DrawingExtractedCabinet,
  settings: Settings = DEFAULT_SETTINGS,
): { ok: boolean; reason?: string } {
  if (item.widthMm == null || item.widthMm < 40) return { ok: false, reason: "Width (mm) is missing or invalid." };
  if (item.heightMm == null || item.heightMm < 40) return { ok: false, reason: "Height (mm) is missing or invalid." };
  const depth = drawingDepthConversion(item, settings);
  if (!depth || depth.overallDepthMm < 40) {
    return { ok: false, reason: "Overall CAD depth (mm) is missing or invalid." };
  }
  if (depth.carcassDepthMm < 40) {
    return {
      ok: false,
      reason: `Overall CAD depth ${depth.overallDepthMm}mm leaves only ${depth.carcassDepthMm}mm carcass after front/back — check the depth.`,
    };
  }
  return { ok: true };
}

/* ================= 5. Normalization of Server AI Output ================= */

export interface RawAiCabinetPayload {
  drawingId?: string;
  name?: string;
  originalLabel?: string;
  cabinetType?: string;
  width?: number | null;
  height?: number | null;
  depth?: number | null;
  unit?: string;
  qty?: number;
  wallLabel?: string;
  orderIndex?: number;
  gapBeforeMm?: number | null;
  /** Left-edge distance from wall left end, in the same unit as width. */
  xPosition?: number | null;
  /** Millimetre fallback for xPosition; used only when xPosition is absent. */
  xPositionMm?: number | null;
  /** Cabinet bottom above floor, in the same unit as height (0 = floor). */
  elevation?: number | null;
  /** Millimetre fallback for elevation; used only when elevation is absent. */
  elevationMm?: number | null;
  /** 0 = floor row, 1 = first upper row, 2 = second upper row, ... */
  stackLevel?: number | null;
  isUpper?: boolean;
  hasToeKick?: boolean;
  toeKickHeightMm?: number | null;
  drawerCount?: number;
  drawerHeightsMm?: number[];
  shelfCount?: number;
  fixedShelfCount?: number;
  shelfPositionsMm?: number[];
  dividerCount?: number;
  doorKind?: string;
  doorSwing?: string;
  applianceNote?: string;
  materialName?: string;
  thicknessMm?: number | null;
  confidence?: number;
  warnings?: string[];
  notes?: string;
  box?: { x?: number; y?: number; w?: number; h?: number };
}

export interface RawAiChainPayload {
  wallLabel?: string;
  label?: string;
  overallWidth?: number | null;
  unit?: string;
  fillerWidths?: number[];
  gapWidths?: number[];
  cabinetDrawingIds?: string[];
  note?: string;
}

const VALID_CAB_TYPES = new Set<CabinetType>([
  "custom",
  "base",
  "wall",
  "tall",
  "cornerBase",
  "cornerWall",
  "baseDoorFixed",
  "doorBase",
  "sinkBase",
  "cooktopBase",
  "openWall",
  "fridgeHousing",
  "L",
  "C",
]);

const VALID_DOOR_KINDS = new Set<DrawingDoorKind>([
  "none",
  "single",
  "double",
  "sliding",
  "glass",
  "lift-up",
]);

function clamp01(v: number | undefined, fallback: number): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  return Math.max(0, Math.min(1, v));
}

function normalizeUnit(u: string | undefined): "mm" | "cm" | "m" | "unknown" {
  const s = (u ?? "").trim().toLowerCase();
  if (s === "mm" || s === "millimeter" || s === "millimeters" || s.includes("מ\"מ") || s.includes("ملم")) return "mm";
  if (s === "cm" || s === "centimeter" || s === "centimeters" || s.includes("ס\"מ") || s.includes("سم")) return "cm";
  if (s === "m" || s === "meter" || s === "meters") return "m";
  return "unknown";
}

function normalizeBox(box?: { x?: number; y?: number; w?: number; h?: number }, fallbackIdx = 0): DrawingBoundingBox {
  if (box && Number.isFinite(box.x) && Number.isFinite(box.y) && Number.isFinite(box.w) && Number.isFinite(box.h)) {
    const x = clamp01(box.x, 0.05);
    const y = clamp01(box.y, 0.15);
    const w = Math.max(0.03, Math.min(1 - x, clamp01(box.w, 0.12)));
    const h = Math.max(0.04, Math.min(1 - y, clamp01(box.h, 0.25)));
    return { x, y, w, h };
  }
  const x = Math.min(0.82, 0.06 + (fallbackIdx % 6) * 0.14);
  return { x, y: 0.25, w: 0.12, h: 0.35 };
}

/**
 * Converts a position value (xPosition / elevation) in drawing units to mm.
 * Unlike width/height, 0 is a real value here (left edge of wall / floor),
 * so it is preserved instead of being treated as missing.
 */
function convertPositionToMm(
  raw: number | null | undefined,
  unit: "mm" | "cm" | "m" | "unknown",
  kind: "width" | "height",
): number | null {
  if (raw == null || !Number.isFinite(raw) || raw < 0) return null;
  if (raw === 0) return 0;
  return convertMeasurementToMm(raw, unit, kind).mm;
}

/**
 * Fields whose names end in Mm are already millimetres, even when the
 * drawing's width/height/depth values are in cm. Never run them through
 * convertMeasurementToMm: toeKickHeightMm 100 must stay 100, not become
 * a 1000mm kick on an 870mm cabinet.
 */
function directMmValue(
  raw: number | null | undefined,
  max = Number.POSITIVE_INFINITY,
): number | null {
  if (raw == null || !Number.isFinite(raw)) return null;
  return Math.min(max, Math.max(0, Math.round(raw)));
}

function directMmList(values: number[] | undefined): number[] | undefined {
  if (!Array.isArray(values)) return undefined;
  const out = values
    .map((v) => directMmValue(v))
    .filter((v): v is number => v != null);
  return out.length > 0 ? out : undefined;
}

/**
 * Plain xPosition/elevation are in the drawing unit and convert normally.
 * The *Mm spelling is a fallback only when the plain field is absent, and
 * is already millimetres, so it must not be converted a second time.
 */
function resolvePositionMm(
  plain: number | null | undefined,
  mmFallback: number | null | undefined,
  unit: "mm" | "cm" | "m" | "unknown",
  kind: "width" | "height",
): number | null {
  return plain != null
    ? convertPositionToMm(plain, unit, kind)
    : directMmValue(mmFallback);
}

export function normalizeAiAnalysisResult(args: {
  pageId: string;
  pageIndex: number;
  viewKind: DrawingViewKind;
  defaultWallLabel: string;
  detectedUnit?: string;
  rawCabinets: RawAiCabinetPayload[];
  rawChains: RawAiChainPayload[];
}): { cabinets: DrawingExtractedCabinet[]; chains: DrawingDimensionChain[] } {
  const pageUnit = normalizeUnit(args.detectedUnit);
  const idMap = new Map<string, string>();

  const cabinets: DrawingExtractedCabinet[] = args.rawCabinets.map((raw, idx) => {
    const itemId = uid();
    const rawDrawingId = (raw.drawingId?.trim() || `C${String(idx + 1).padStart(2, "0")}`).toUpperCase();
    idMap.set(rawDrawingId, itemId);

    const unit = normalizeUnit(raw.unit) !== "unknown" ? normalizeUnit(raw.unit) : pageUnit;
    const wConv = convertMeasurementToMm(raw.width, unit, "width");
    const hConv = convertMeasurementToMm(raw.height, unit, "height");
    const dConv = convertMeasurementToMm(raw.depth, unit, "depth");

    const origText = raw.originalLabel?.trim() || undefined;
    const translatedName = translateDrawingTextToEnglish(raw.name || raw.originalLabel || "");
    const rawType = raw.cabinetType as CabinetType | undefined;
    const stackLevel =
      raw.stackLevel != null && Number.isFinite(raw.stackLevel)
        ? Math.max(0, Math.min(12, Math.round(raw.stackLevel)))
        : undefined;
    const isUpper = Boolean(
      raw.isUpper ||
        (stackLevel !== undefined && stackLevel > 0) ||
        rawType === "wall" ||
        rawType === "openWall" ||
        rawType === "cornerWall",
    );
    const xPositionMm = resolvePositionMm(raw.xPosition, raw.xPositionMm, unit, "width");
    const elevationRawMm = resolvePositionMm(raw.elevation, raw.elevationMm, unit, "height");
    const cabType: CabinetType =
      rawType && VALID_CAB_TYPES.has(rawType)
        ? rawType
        : inferCabinetTypeFromText(`${translatedName} ${raw.applianceNote ?? ""}`, isUpper, hConv.mm);

    const doorKindRaw = (raw.doorKind ?? "none").toLowerCase() as DrawingDoorKind;
    const doorKind: DrawingDoorKind = VALID_DOOR_KINDS.has(doorKindRaw) ? doorKindRaw : "none";
    const warnings = [
      ...(raw.warnings ?? []).map((w) => translateDrawingTextToEnglish(w)),
      ...[wConv.warning, hConv.warning, dConv.warning].filter((w): w is string => !!w),
    ];

    if (wConv.mm == null) warnings.push("Width not detected on drawing — enter manually.");
    if (hConv.mm == null) warnings.push("Height not detected on drawing — enter manually.");
    if (dConv.mm == null) warnings.push("Depth not shown on this view — enter or approve project default.");

    const confidence = clamp01(raw.confidence, 0.5);
    const hasToeKick =
      raw.hasToeKick !== undefined ? Boolean(raw.hasToeKick) : TYPE_META[cabType].kick && !isUpper;
    // *Mm fields are already millimetres. Clamp the kick to a sane range
    // and below the cabinet's total height; generation applies a stricter
    // body-height guard as a second line of defence.
    const maxKickMm =
      hConv.mm == null ? 300 : Math.max(0, Math.min(300, hConv.mm - 1));
    const toeKickHeightMm = directMmValue(raw.toeKickHeightMm, maxKickMm);

    const unitAmbiguous = wConv.ambiguous || hConv.ambiguous || dConv.ambiguous;

    const drawerHeightsMm = directMmList(raw.drawerHeightsMm);
    const shelfPositionsMm = directMmList(raw.shelfPositionsMm);

    const sourceRef: DrawingSourceRef = {
      pageId: args.pageId,
      pageIndex: args.pageIndex,
      viewKind: args.viewKind,
      wallLabel: (raw.wallLabel?.trim() || args.defaultWallLabel || "Wall A").trim(),
      box: normalizeBox(raw.box, idx),
      originalText: origText,
    };

    const item: DrawingExtractedCabinet = {
      id: itemId,
      drawingId: rawDrawingId,
      name: translatedName || `${TYPE_META[cabType].label} ${rawDrawingId}`,
      originalLabel: origText,
      cabinetType: cabType,
      widthMm: wConv.mm,
      heightMm: hConv.mm,
      depthMm: dConv.mm,
      sourceUnit: unit,
      unitAmbiguous,
      qty: Math.max(1, Math.round(raw.qty ?? 1)),
      wallLabel: sourceRef.wallLabel,
      orderIndex: Number.isFinite(raw.orderIndex) ? Number(raw.orderIndex) : idx,
      gapBeforeMm: directMmValue(raw.gapBeforeMm) ?? 0,
      xPositionMm,
      elevationMm: elevationRawMm ?? (isUpper ? 1420 : 0),
      stackLevel,
      isUpper,
      hasToeKick,
      toeKickHeightMm: toeKickHeightMm ?? (hasToeKick ? null : 0),
      drawerCount: Math.max(0, Math.round(raw.drawerCount ?? 0)),
      drawerHeightsMm,
      shelfCount: Math.max(0, Math.round(raw.shelfCount ?? 0)),
      fixedShelfCount: Math.max(0, Math.round(raw.fixedShelfCount ?? 0)),
      shelfPositionsMm,
      dividerCount: Math.max(0, Math.round(raw.dividerCount ?? 0)),
      doorKind,
      doorSwing: raw.doorSwing === "right" ? "right" : "left",
      applianceNote: raw.applianceNote ? translateDrawingTextToEnglish(raw.applianceNote) : undefined,
      materialName: raw.materialName ? translateDrawingTextToEnglish(raw.materialName) : undefined,
      thicknessMm:
        raw.thicknessMm != null && Number.isFinite(raw.thicknessMm) && raw.thicknessMm > 0
          ? Math.round(raw.thicknessMm * 10) / 10
          : null,
      confidence,
      fieldStatus: {
        type: rawType ? "confirmed" : "inferred",
        widthMm: wConv.status,
        heightMm: hConv.status,
        depthMm: dConv.status,
        drawers: (raw.drawerCount ?? 0) > 0 ? "confirmed" : "inferred",
        shelves: (raw.shelfCount ?? 0) > 0 ? "confirmed" : "inferred",
        doors: doorKind !== "none" ? "confirmed" : "inferred",
        material: raw.materialName ? "confirmed" : "missing",
        unit: unitAmbiguous ? "inferred" : unit === "unknown" ? "missing" : "confirmed",
      },
      warnings: Array.from(new Set(warnings)),
      notes: raw.notes ? translateDrawingTextToEnglish(raw.notes) : undefined,
      sourceRefs: [sourceRef],
      status: "detected",
      selected: true,
      generatedCabinetId: null,
      verifiedAt: null,
      errorMessage: null,
    };

    item.status = deriveInitialCabinetStatus(item);
    return item;
  });

  const chains: DrawingDimensionChain[] = args.rawChains.map((raw, idx) => {
    const unit = normalizeUnit(raw.unit) !== "unknown" ? normalizeUnit(raw.unit) : pageUnit;
    const overall = convertMeasurementToMm(raw.overallWidth, unit, "width").mm;
    const linkedIds = (raw.cabinetDrawingIds ?? [])
      .map((did) => idMap.get(did.trim().toUpperCase()))
      .filter((id): id is string => !!id);
    const fillerWidthsMm = (raw.fillerWidths ?? [])
      .map((v) => convertMeasurementToMm(v, unit, "width").mm)
      .filter((v): v is number => v != null && v > 0);
    const gapWidthsMm = (raw.gapWidths ?? [])
      .map((v) => convertMeasurementToMm(v, unit, "width").mm)
      .filter((v): v is number => v != null && v > 0);

    return {
      id: uid(),
      pageId: args.pageId,
      wallLabel: (raw.wallLabel?.trim() || args.defaultWallLabel || "Wall A").trim(),
      label: translateDrawingTextToEnglish(raw.label || `Dimension Chain ${idx + 1}`),
      overallWidthMm: overall,
      computedSumMm: 0,
      deltaMm: null,
      fillerWidthsMm,
      gapWidthsMm,
      unitDetected: unit,
      status: "incomplete",
      note: raw.note ? translateDrawingTextToEnglish(raw.note) : undefined,
      cabinetIds: linkedIds,
    };
  });

  return {
    cabinets,
    chains: validateDimensionChains(chains, cabinets),
  };
}

/* ================= 6. Parametric Cabinet Generation (Uses makeCabinet) ================= */

function buildDoorSpec(item: DrawingExtractedCabinet, settings: Settings): DoorSpec | null {
  switch (item.doorKind) {
    case "none":
      return null;
    case "single":
      return mkDoor("single", {
        swing: item.doorSwing,
        material: "mdf",
        mdfThk: settings.mdfThk,
      });
    case "double":
      return mkDoor("double", {
        swing: item.doorSwing,
        material: "mdf",
        mdfThk: settings.mdfThk,
      });
    case "sliding":
      return mkDoor("sliding", {
        material: "mdf",
        mdfThk: settings.mdfThk,
      });
    case "glass":
      return mkDoor("double", {
        material: "glass",
        mdfThk: settings.mdfThk,
        blackFrameGlass: {
          enabled: true,
          frameWidthMm: 32,
          glassTint: "#1e293b",
          glassOpacity: 0.34,
        },
      });
    case "lift-up":
      return mkDoor("single", {
        style: "overlay",
        swing: "left",
        liftUp: true,
        material: "mdf",
        mdfThk: settings.mdfThk,
        handlePos: "bottom",
      });
  }
}

function buildRowsFromDrawingItem(
  item: DrawingExtractedCabinet,
  bodyH: number,
  settings: Settings,
  methodId?: string,
  carcassDepthMm = 576,
): RowSpec[] {
  const safeH = Math.max(80, Math.round(bodyH));
  // Rows/shelves are built with the ACTIVE user's method (Izzat/Mohammad).
  // The cabinet itself keeps methodId unset so it follows later user switches.
  const effSettings = resolveCabinetShelfSettings({ methodId }, settings);
  const door = buildDoorSpec(item, effSettings);

  // Determine shelf spec (preserve explicit manual positions from drawing when provided)
  const validShelfPositions = (item.shelfPositionsMm ?? [])
    .filter((pos) => Number.isFinite(pos) && pos > 20 && pos < safeH - 20)
    .sort((a, b) => a - b);
  const shelfCount = Math.max(item.shelfCount, validShelfPositions.length);
  const useManualShelves = validShelfPositions.length > 0 && validShelfPositions.length === shelfCount;
  const fixedShelf = (item.fixedShelfCount ?? 0) > 0;

  // Build drawers when specified
  const drawerCount = Math.max(0, Math.round(item.drawerCount));
  // Slide sized from CARCASS depth (front/back already outside it — do not
  // subtract them again), so shallow cabinets get shorter slides.
  const slideDepthCm = slideDepthForCabinet(carcassDepthMm, TYPE_META[item.cabinetType].kitchen);
  // Visible drawer fronts are MDF fronts; drawers behind a door are internal.
  const drawerFrontMdf = item.doorKind === "none";
  const explicitDrawerHeights = (item.drawerHeightsMm ?? []).filter(
    (v) => Number.isFinite(v) && v >= 50,
  );
  const buildDrawers = (count: number, zoneH: number, frontMdf = drawerFrontMdf) => {
    if (count <= 0) return [];
    if (explicitDrawerHeights.length === count) {
      return explicitDrawerHeights.map((fh) =>
        mkDrawer(Math.round(fh), { frontMdf, slideDepthCm }),
      );
    }
    const baseEach = Math.floor(zoneH / count);
    return Array.from({ length: count }, (_, i) =>
      mkDrawer(i === count - 1 ? zoneH - baseEach * (count - 1) : baseEach, {
        frontMdf,
        slideDepthCm,
      }),
    );
  };

  // Oven / microwave tower: drawer below, open appliance opening(s), door
  // or flap above (e.g. drawer + oven ~60cm + microwave ~43cm + flap
  // ~57cm). Previously this fell into the drawer-only branch and the door
  // was dropped, leaving one full-height internal drawer. Opening heights
  // come from the drawing notes when read (approx — confirm appliance
  // models before cutting); the drawer takes the remainder so the rows
  // sum to the body height. The drawer front is a visible MDF front here,
  // unlike internal pantry drawers behind a door.
  const applianceText = `${item.applianceNote ?? ""} ${item.name} ${item.notes ?? ""}`.toLowerCase();
  if (drawerCount > 0 && shelfCount === 0 && door && /oven/.test(applianceText) && safeH >= 1200) {
    const cmFromNotes = (pattern: RegExp): number | null => {
      const m = pattern.exec(applianceText);
      return m ? Math.round(parseFloat(m[1]) * 10) : null;
    };
    const ovenH = cmFromNotes(/oven opening approx\s*(\d+(?:\.\d+)?)\s*cm/) ?? 600;
    const microwaveH = /microwave/.test(applianceText)
      ? (cmFromNotes(/microwave opening approx\s*(\d+(?:\.\d+)?)\s*cm/) ?? 450)
      : 0;
    let flapH =
      cmFromNotes(/(?:door\/flap|flap|door) above approx\s*(\d+(?:\.\d+)?)\s*cm/) ??
      Math.max(300, safeH - ovenH - microwaveH - 340);
    let drawerZoneH = safeH - ovenH - microwaveH - flapH;
    if (drawerZoneH < 120) {
      flapH = Math.max(200, flapH - (120 - drawerZoneH));
      drawerZoneH = safeH - ovenH - microwaveH - flapH;
    }
    if (drawerZoneH >= 80 && flapH >= 120) {
      const rows: RowSpec[] = [
        {
          id: uid(),
          h: drawerZoneH,
          columns: [mkColumn({ drawers: buildDrawers(drawerCount, drawerZoneH, true) })],
        },
        // Open appliance openings: no door, no shelves — the dark appliance
        // fronts are display decor in the room view, not cabinet parts.
        { id: uid(), h: ovenH, columns: [mkColumn({ shelves: 0, door: null })] },
      ];
      if (microwaveH > 0) {
        rows.push({ id: uid(), h: microwaveH, columns: [mkColumn({ shelves: 0, door: null })] });
      }
      rows.push({
        id: uid(),
        h: flapH,
        columns: [mkColumn({ shelves: 0, door: { ...door, handlePos: "bottom" } })],
      });
      return rows;
    }
  }

  // Vertical dividers -> split column into sub-compartments (preserving shelves inside each compartment)
  const dividerCount = Math.max(0, Math.round(item.dividerCount));
  if (dividerCount > 0 && drawerCount === 0) {
    const colCount = dividerCount + 1;
    const cols: ColumnSpec[] = Array.from({ length: colCount }, () =>
      mkColumn({
        shelves: shelfCount,
        fixed: fixedShelf,
        shelfMode: useManualShelves ? "manual" : "auto",
        ...(useManualShelves ? { shelfPositions: [...validShelfPositions] } : {}),
        door: door ? { ...door } : null,
      }),
    );
    return [{ id: uid(), h: safeH, columns: cols }];
  }

  // Tall / pantry cabinet with both drawers AND shelves: the drawers are
  // internal (behind the door), so a single/double door covers the WHOLE
  // front as one tall door (full-height), e.g. pantry 3 internal drawers
  // 240/290/290 + shelves behind one 60-wide tall door. Explicit drawer
  // front heights size the drawer zone (their sum), not a % guess — the
  // zone must contain the drawers it holds. Very tall units (>2200 body)
  // keep a split door: one leaf that tall is not assumed from the drawing.
  if (drawerCount > 0 && shelfCount > 0) {
    const explicitZoneH =
      explicitDrawerHeights.length === drawerCount
        ? explicitDrawerHeights.reduce((sum, v) => sum + Math.round(v), 0)
        : null;
    const drawerZoneH = Math.min(
      safeH - 120,
      explicitZoneH ??
        Math.min(Math.round(safeH * 0.45), Math.max(drawerCount * 160, 240)),
    );
    const upperZoneH = Math.max(120, safeH - drawerZoneH);
    const frontDoor =
      door && (item.doorKind === "single" || item.doorKind === "double") && safeH <= 2200
        ? { ...door, full: true }
        : door;
    return [
      {
        id: uid(),
        h: drawerZoneH,
        columns: [
          mkColumn({
            drawers: buildDrawers(drawerCount, drawerZoneH),
          }),
        ],
      },
      {
        id: uid(),
        h: upperZoneH,
        columns: [
          mkColumn({
            shelves: shelfCount,
            fixed: fixedShelf,
            shelfMode: useManualShelves ? "manual" : "auto",
            ...(useManualShelves
              ? {
                  shelfPositions: validShelfPositions
                    .filter((p) => p < upperZoneH - 20)
                    .map((p) => Math.round(p)),
                }
              : {}),
            door: frontDoor,
          }),
        ],
      },
    ];
  }

  // Drawer-only cabinet
  if (drawerCount > 0) {
    return [
      {
        id: uid(),
        h: safeH,
        columns: [
          mkColumn({
            drawers: buildDrawers(drawerCount, safeH),
          }),
        ],
      },
    ];
  }

  // Standard shelf / door / open cabinet
  return [
    {
      id: uid(),
      h: safeH,
      columns: [
        mkColumn({
          shelves: shelfCount,
          fixed: fixedShelf,
          shelfMode: useManualShelves ? "manual" : "auto",
          ...(useManualShelves ? { shelfPositions: [...validShelfPositions] } : {}),
          door,
        }),
      ],
    },
  ];
}

/**
 * The manufacturing method imported cabinets are built with: the ACTIVE
 * user's method (settings.activeMethodId — e.g. Izzat or Mohammad).
 * Generated cabinets deliberately keep Cabinet.methodId unset/null so
 * resolveCabinetMethod() follows settings.activeMethodId dynamically:
 * when the user changes, the method changes with them. Nothing is locked
 * to the creation-time user.
 */
export function activeDrawingMethod(settings: Settings): { id?: string; name: string } {
  const list = settings.manufacturingMethods?.length
    ? settings.manufacturingMethods
    : defaultManufacturingMethods();
  const method = list.find((m) => m.id === settings.activeMethodId) ?? list[0];
  return { id: method?.id, name: method?.name ?? "Standard" };
}

/**
 * Generates (or updates in-place if already generated from the same importId + drawingCabId)
 * a real editable parametric Cabinet using the application's native makeCabinet engine.
 * Structure/rows/shelf settings are built with the active user's method, but
 * Cabinet.methodId is left unset so the method follows future user switches.
 */
export function generateCabinetFromDrawingItem(
  item: DrawingExtractedCabinet,
  importId: string,
  settings: Settings = DEFAULT_SETTINGS,
  existingCabinets: Cabinet[] = [],
): { cabinet: Cabinet; replacedId: string | null } {
  const ready = canGenerateCabinet(item, settings);
  if (!ready.ok) {
    throw new Error(ready.reason || "Cabinet dimensions are incomplete.");
  }

  const width = Math.round(item.widthMm!);
  const height = Math.round(item.heightMm!);
  // CAD depthMm is overall depth; Cabinet.depth is carcass depth only.
  const depthConversion = drawingDepthConversion(item, settings)!;
  const depth = depthConversion.carcassDepthMm;
  // A cabinet lifted off the floor (elevation > 0, e.g. an arched niche
  // unit sitting on a base cabinet) never gets a toe kick, whatever the
  // extraction said. Clamp any kick so the body stays at least 80mm tall
  // and the kick itself never exceeds 300mm.
  const onFloor = !(item.elevationMm != null && Number.isFinite(item.elevationMm) && item.elevationMm > 0);
  const allowKick = TYPE_META[item.cabinetType].kick && !item.isUpper && onFloor;
  const requestedKick = item.toeKickHeightMm ?? settings.kickHeight;
  const kickHeight =
    allowKick && item.hasToeKick && Number.isFinite(requestedKick)
      ? Math.max(0, Math.min(300, height - 80, Math.round(requestedKick)))
      : 0;
  const hasToeKick = kickHeight > 0;

  const displayName = item.name.toUpperCase().includes(item.drawingId.toUpperCase())
    ? item.name
    : `${item.drawingId} ${item.name}`.trim();

  // Build with the ACTIVE user's method (Izzat <-> Mohammad). The method is
  // NOT stamped onto the cabinet: methodId stays null so the cabinet follows
  // settings.activeMethodId whenever the user changes.
  const activeMethod = activeDrawingMethod(settings);
  const effSettings = resolveCabinetShelfSettings({ methodId: activeMethod.id }, settings);

  const fresh = makeCabinet(item.cabinetType, width, height, depth, displayName, effSettings, {
    hasToeKick,
    kickHeight,
  });

  const bodyH = Math.max(80, height - (hasToeKick ? kickHeight : 0));
  const extraNotes: string[] = [
    `Method: ${activeMethod.name} (follows active user)`,
    depthConversion.hasFront
      ? `CAD overall depth ${depthConversion.overallDepthMm}mm → carcass ${depthConversion.carcassDepthMm}mm (−${depthConversion.frontThicknessMm} front −${depthConversion.backThicknessMm} back)`
      : `CAD overall depth ${depthConversion.overallDepthMm}mm → carcass ${depthConversion.carcassDepthMm}mm (no front, −${depthConversion.backThicknessMm} back)`,
  ];
  if (item.doorKind === "lift-up") extraNotes.push("Lift-up door (flap hardware)");
  if (item.applianceNote) extraNotes.push(`Appliance: ${item.applianceNote}`);
  if (item.originalLabel && hasNonLatinScript(item.originalLabel)) {
    extraNotes.push(`Source label: ${item.originalLabel}`);
  }
  if (item.notes) extraNotes.push(item.notes);
  if (item.materialName) extraNotes.push(`Material: ${item.materialName}`);
  // Front material + arch from the drawing text (single source: 3D + parts).
  // MID layer oak / arch oak / FENIX top+bottom all flow from here.
  const materialText = [item.materialName ?? "", item.name, item.notes ?? ""].join(" ");
  const frontMaterial = frontMaterialFromText(materialText) ?? undefined;
  const archParsed = parseArchFromText(materialText, width);
  const arch = archParsed
    ? {
        ...archParsed,
        frameMaterialName: "Natural oak veneer (E)",
        backMaterialName: /tile/i.test(materialText) ? "TILE_B decorative tile back" : undefined,
      }
    : undefined;

  // Deduplication check: update existing cabinet if it came from the same importId + drawingCabId
  const existing = existingCabinets.find(
    (c) =>
      (item.generatedCabinetId && c.id === item.generatedCabinetId) ||
      (c.drawingRef && c.drawingRef.importId === importId && c.drawingRef.drawingCabId === item.id),
  );

  const cabinet: Cabinet = {
    ...fresh,
    id: existing?.id ?? fresh.id,
    // Clear any stale methodId pinning this cabinet to a previous user:
    // the method must follow the active user (settings.activeMethodId).
    methodId: null,
    qty: Math.max(1, item.qty),
    matId: item.matId ?? existing?.matId ?? null,
    isKitchen: TYPE_META[item.cabinetType].kitchen,
    boxType:
      item.cabinetType === "sinkBase"
        ? "sink"
        : item.cabinetType === "wall" || item.cabinetType === "openWall"
          ? "top"
          : item.cabinetType === "base" || item.cabinetType === "doorBase" || item.cabinetType === "cooktopBase"
            ? "bottom"
            : undefined,
    // Fronts ON when the drawing cabinet has a door/drawer front, so total
    // depth = carcass + back + front = CAD overall (e.g. 576+5+19=600) and
    // MDF fronts appear in cut list/3D. Open/no-front cabinets stay off.
    hasFronts: depthConversion.hasFront,
    ...(frontMaterial
      ? { frontMaterial, roomFinishColor: frontMaterial.color, roomFinishScope: "fronts" as const }
      : {}),
    ...(arch ? { arch } : {}),
    rows: buildRowsFromDrawingItem(item, bodyH, settings, activeMethod.id, depth),
    drawingRef: {
      importId,
      drawingCabId: item.id,
      pageIds: Array.from(new Set(item.sourceRefs.map((r) => r.pageId))),
      originalLabel: item.originalLabel,
      translatedNotes: extraNotes.length > 0 ? extraNotes.join(" · ") : undefined,
      generatedAt: Date.now(),
      wallLabel: item.wallLabel,
      xPositionMm: item.xPositionMm ?? null,
      elevationMm: item.elevationMm ?? null,
      stackLevel: item.stackLevel ?? null,
      // Manufacturing-critical unverified dimensions travel with the
      // cabinet so preflight can block CNC/nesting until verified (or an
      // override is recorded). A recorded override on the previous
      // generation is kept only while the same warnings still apply.
      criticalWarnings: criticalDrawingWarnings(item),
      criticalOverride:
        existing?.drawingRef?.criticalOverride &&
        JSON.stringify(existing.drawingRef.criticalWarnings ?? []) ===
          JSON.stringify(criticalDrawingWarnings(item))
          ? existing.drawingRef.criticalOverride
          : null,
      drawingThicknessMm: item.thicknessMm ?? null,
    },
  };

  return { cabinet, replacedId: existing?.id ?? null };
}

/* ================= 7. Assembly Run Builder (Integrates with AssemblyStudioTab) ================= */

/**
 * Assembly order must match the drawing exactly, for kitchens AND wardrobes:
 *
 * - One CabinetRun per wallLabel, in first-seen wall order (never
 *   alphabetical), each a straight run — so "A1 Tall Wall", "A2 Window
 *   Wall", "Island" and "B1 Glass Cabinet" each get their own exact view
 *   instead of being squeezed onto back/left/right legs of one run.
 * - Inside a wall, grid row = stackLevel (0 floor, 1 first upper row,
 *   2 second upper row...). Older extractions without stackLevel derive
 *   the row from elevationMm clusters / isUpper.
 * - Columns come from xPositionMm: cabinets starting at the same x in
 *   different rows share a column; left-to-right order and widths are
 *   preserved. Missing x falls back to cumulative width/order per row.
 * - colGapsMm / rowGapsMm come from the real x / elevation gaps
 *   (fillers, backsplash), keyed as Assembly Studio expects: colGapsMm by
 *   LEFT column index, rowGapsMm by the UPPER row index.
 * - expandQuantities is ON so qty > 1 shows repeated adjacent instances.
 */

interface PlacedDrawingItem {
  item: DrawingExtractedCabinet;
  cab: Cabinet;
  level: number;
  /** Left edge from wall left end (mm), precise or cumulative fallback. */
  x: number;
  /** Effective footprint width incl. qty expansion (mm). */
  effWidth: number;
  elevation: number;
}

function itemElevationMm(item: DrawingExtractedCabinet): number {
  if (item.elevationMm != null && Number.isFinite(item.elevationMm) && item.elevationMm > 0) {
    return Math.round(item.elevationMm);
  }
  return item.isUpper || (item.stackLevel ?? 0) > 0 ? 1420 : 0;
}

/** Stack row per item: explicit stackLevel, else elevation clusters. */
function deriveStackLevels(items: DrawingExtractedCabinet[]): Map<string, number> {
  const levels = new Map<string, number>();
  const missing: DrawingExtractedCabinet[] = [];
  for (const item of items) {
    if (item.stackLevel != null && Number.isFinite(item.stackLevel)) {
      levels.set(item.id, Math.max(0, Math.min(12, Math.round(item.stackLevel))));
    } else {
      missing.push(item);
    }
  }
  if (missing.length === 0) return levels;

  // Cluster missing items by elevation (tolerance 150mm): floor cabinets
  // cluster at 0, each upper flap row forms its own cluster above.
  const sorted = [...missing].sort((a, b) => itemElevationMm(a) - itemElevationMm(b));
  const clusters: Array<{ elev: number; items: DrawingExtractedCabinet[] }> = [];
  for (const item of sorted) {
    const elev = itemElevationMm(item);
    const cluster = clusters.find((c) => Math.abs(c.elev - elev) <= 150);
    if (cluster) cluster.items.push(item);
    else clusters.push({ elev, items: [item] });
  }
  clusters.sort((a, b) => a.elev - b.elev);

  // Anchor clusters to explicit levels when elevations line up; otherwise
  // number clusters upward from the floor (skipping levels already taken
  // by explicit items at a different elevation).
  const explicitElevByLevel = new Map<number, number>();
  for (const item of items) {
    const lvl = levels.get(item.id);
    if (lvl !== undefined) {
      const prev = explicitElevByLevel.get(lvl);
      explicitElevByLevel.set(lvl, prev === undefined ? itemElevationMm(item) : Math.min(prev, itemElevationMm(item)));
    }
  }
  let nextLevel = 0;
  for (const cluster of clusters) {
    let level: number | undefined;
    for (const [lvl, elev] of explicitElevByLevel.entries()) {
      if (Math.abs(elev - cluster.elev) <= 150) {
        level = lvl;
        break;
      }
    }
    if (level === undefined) {
      while (explicitElevByLevel.has(nextLevel)) nextLevel++;
      level = nextLevel;
    }
    nextLevel = Math.max(nextLevel, level + 1);
    for (const item of cluster.items) levels.set(item.id, level);
  }
  return levels;
}

function buildWallRun(
  wallLabel: string,
  wallItems: DrawingExtractedCabinet[],
  cabById: Map<string, Cabinet>,
  existingRun: CabinetRun | undefined,
  runName: string,
): CabinetRun {
  const levels = deriveStackLevels(wallItems);

  // Resolve x per row: precise xPositionMm wins; missing x continues from
  // the previous cabinet's right edge (+ its gapBeforeMm) in orderIndex.
  const placed: PlacedDrawingItem[] = [];
  const byLevel = new Map<number, DrawingExtractedCabinet[]>();
  for (const item of wallItems) {
    const lvl = levels.get(item.id) ?? 0;
    const list = byLevel.get(lvl) ?? [];
    list.push(item);
    byLevel.set(lvl, list);
  }
  for (const [level, rowItems] of byLevel.entries()) {
    const sorted = [...rowItems].sort(
      (a, b) =>
        (a.xPositionMm ?? Number.POSITIVE_INFINITY) - (b.xPositionMm ?? Number.POSITIVE_INFINITY) ||
        a.orderIndex - b.orderIndex,
    );
    let cursor = 0;
    for (const item of sorted) {
      const cab = cabById.get(item.generatedCabinetId!)!;
      const qty = Math.max(1, Math.round(item.qty || cab.qty || 1));
      const effWidth = Math.max(1, Math.round(cab.width)) * qty;
      const hasX = item.xPositionMm != null && Number.isFinite(item.xPositionMm) && item.xPositionMm >= 0;
      const x = hasX ? Math.round(item.xPositionMm!) : cursor + Math.max(0, Math.round(item.gapBeforeMm ?? 0));
      placed.push({ item, cab, level, x, effWidth, elevation: itemElevationMm(item) });
      cursor = Math.max(cursor, x + effWidth);
    }
  }

  // Columns from unique sorted x starts (merge starts within 2mm).
  const xStarts: number[] = [];
  for (const p of [...placed].sort((a, b) => a.x - b.x)) {
    if (!xStarts.some((s) => Math.abs(s - p.x) <= 2)) xStarts.push(p.x);
  }
  xStarts.sort((a, b) => a - b);
  const colOf = (x: number) => {
    const idx = xStarts.findIndex((s) => Math.abs(s - x) <= 2);
    return idx >= 0 ? idx : xStarts.filter((s) => s < x).length;
  };

  // Row elevations/heights for rowSpan + row gaps.
  const levelList = [...byLevel.keys()].sort((a, b) => a - b);
  const rowElevation = new Map<number, number>();
  for (const lvl of levelList) {
    const elevs = placed.filter((p) => p.level === lvl).map((p) => p.elevation);
    rowElevation.set(lvl, elevs.length ? Math.min(...elevs) : lvl === 0 ? 0 : 1420);
  }

  interface CellDraft extends CabinetGridCell { placed: PlacedDrawingItem }
  const drafts: CellDraft[] = placed.map((p) => {
    const col = colOf(p.x);
    // Wide cabinet spanning later column starts (qty==1 only: quantity
    // expansion in the solver repeats the whole span per instance).
    let colSpan = 1;
    if (Math.max(1, Math.round(p.item.qty || 1)) === 1) {
      colSpan = Math.max(
        1,
        xStarts.filter((s) => s > p.x + 2 && s < p.x + p.effWidth - 2).length + 1,
      );
    }
    // Tall cabinet spanning upper rows whose elevation starts below its top
    // (e.g. tall shelving beside two flap rows). A flap directly ABOVE a
    // pantry starts at the pantry top, so it is not spanned into.
    const top = p.elevation + Math.round(p.cab.height);
    let rowSpan = 1;
    for (const lvl of levelList) {
      if (lvl <= p.level) continue;
      if (lvl !== p.level + rowSpan) break;
      if ((rowElevation.get(lvl) ?? 0) < top - 20) rowSpan++;
      else break;
    }
    return {
      cabinetId: p.cab.id,
      row: p.level,
      col,
      ...(rowSpan > 1 ? { rowSpan } : {}),
      ...(colSpan > 1 ? { colSpan } : {}),
      placed: p,
    };
  });

  // Collision guard: Assembly Studio drops overlapping cells, so never emit
  // overlaps. Shrink spans first, then shift right to the next free column.
  const occupied = new Set<string>();
  const footprint = (row: number, col: number, rs: number, cs: number) => {
    const keys: string[] = [];
    for (let r = row; r < row + rs; r++) for (let c = col; c < col + cs; c++) keys.push(`${r}:${c}`);
    return keys;
  };
  const gridCells: CabinetGridCell[] = [];
  const orderedDrafts = [...drafts].sort(
    (a, b) => a.row - b.row || a.col - b.col || a.placed.item.orderIndex - b.placed.item.orderIndex,
  );
  for (const draft of orderedDrafts) {
    let { row, col } = draft;
    let rowSpan = draft.rowSpan ?? 1;
    let colSpan = draft.colSpan ?? 1;
    if (footprint(row, col, rowSpan, colSpan).some((k) => occupied.has(k))) {
      rowSpan = 1;
      colSpan = 1;
    }
    let guard = 0;
    while (footprint(row, col, rowSpan, colSpan).some((k) => occupied.has(k)) && guard++ < 100) {
      col++;
    }
    footprint(row, col, rowSpan, colSpan).forEach((k) => occupied.add(k));
    gridCells.push({
      cabinetId: draft.cabinetId,
      row,
      col,
      ...(rowSpan > 1 ? { rowSpan } : {}),
      ...(colSpan > 1 ? { colSpan } : {}),
    });
  }

  // Column gaps from real x geometry, keyed by LEFT column index.
  const colGapsMm: Record<number, number> = {};
  for (let c = 0; c < xStarts.length - 1; c++) {
    const boundaryX = xStarts[c + 1];
    const leftRight = Math.max(
      0,
      ...placed
        .filter((p) => p.x < boundaryX - 2 && p.x + p.effWidth <= boundaryX + 2)
        .map((p) => p.x + p.effWidth),
    );
    const gap = Math.round(boundaryX - leftRight);
    if (leftRight > 0 && gap > 0 && gap <= 2000) colGapsMm[c] = gap;
  }

  // Row gaps from elevations (backsplash etc.), keyed by UPPER row index.
  // Row height excludes cabinets spanning into the row above.
  const spanByCabId = new Map(gridCells.map((c) => [c.cabinetId, c.rowSpan ?? 1]));
  const rowGapsMm: Record<number, number> = {};
  for (let i = 1; i < levelList.length; i++) {
    const lvl = levelList[i];
    const prev = levelList[i - 1];
    const prevHeights = placed
      .filter((p) => p.level === prev && (spanByCabId.get(p.cab.id) ?? 1) === 1)
      .map((p) => Math.round(p.cab.height));
    const prevHeight = prevHeights.length
      ? Math.max(...prevHeights)
      : Math.min(...placed.filter((p) => p.level === prev).map((p) => Math.round(p.cab.height)), 720);
    const gap = Math.round((rowElevation.get(lvl) ?? 0) - ((rowElevation.get(prev) ?? 0) + prevHeight));
    if (gap > 0) rowGapsMm[lvl] = gap;
  }

  const cabinetIds = [...gridCells]
    .sort((a, b) => a.row - b.row || a.col - b.col)
    .map((c) => c.cabinetId);
  const labelsByCabinetId: Record<string, string> = {};
  for (const p of placed) labelsByCabinetId[p.cab.id] = p.item.drawingId;

  return {
    ...(existingRun ?? {}),
    id: existingRun?.id ?? uid(),
    name: runName,
    cabinetIds,
    gridCells,
    colGapMm: 0,
    colGapsMm,
    rowGapsMm,
    defaultRowGapMm: 0,
    columnAlign: "left",
    depthAlign: "back",
    shape: "straight",
    drawingStyle: "cad",
    expandQuantities: true,
    preserveEmptyCells: false,
    labelsByCabinetId,
    drawingNotes: `Generated from AI Drawing Import — ${wallLabel} (${placed.length} cabinets, drawing order).`,
  };
}

/**
 * Friendly Assembly Studio run name for a drawing wall, e.g.
 * "A2 Window Wall" -> "A2 Sink Wall — Window Back",
 * "A1 Tall Wall" -> "A1 Appliance + Pantry Wall (Tall)".
 * The room-layout classification keywords are deliberately kept
 * (window/back, tall, island, glass) so L-shape placement is unchanged:
 * sink wall = back, appliance+pantry wall = left, island free-standing,
 * glass cabinet on the front/open side. Walls that don't match a known
 * pattern keep their drawing label exactly.
 */
export function drawingRunDisplayName(
  wallLabel: string,
  items: DrawingExtractedCabinet[],
): string {
  const label = wallLabel.trim() || "Wall A";
  const lower = label.toLowerCase();
  const code = /^[A-Za-z]\d+/.exec(label)?.[0].toUpperCase();
  const prefix = code ? `${code} ` : "";
  const text = items
    .map((i) => `${i.name} ${i.cabinetType} ${i.applianceNote ?? ""}`)
    .join(" ")
    .toLowerCase();
  if (/island/.test(lower)) return label;
  if (/glass|display|vitrine/.test(lower)) return label;
  if (/window|back/.test(lower) && /sink/.test(text)) {
    return `${prefix}Sink Wall — Window Back`;
  }
  if (/tall/.test(lower) && /pantry/.test(text) && /oven|fridge|cooktop|hob/.test(text)) {
    return `${prefix}Appliance + Pantry Wall (Tall)`;
  }
  return label;
}

/**
 * Builds one assembly run per wall/run (first-seen wall order), so every
 * wall and the island appear in Assembly Studio exactly as drawn.
 * Re-running reuses existing runs matched by name (including the old
 * drawing-label name from before friendly run naming) instead of
 * duplicating.
 */
export function buildAssemblyRunsFromDrawing(
  items: DrawingExtractedCabinet[],
  cabinets: Cabinet[],
  project: ProjectInfo,
  runName?: string,
): CabinetRun[] {
  const cabById = new Map(cabinets.map((c) => [c.id, c]));
  const eligible = items.filter(
    (item) => item.generatedCabinetId && cabById.has(item.generatedCabinetId),
  );
  if (eligible.length === 0) {
    throw new Error("Generate at least one cabinet before creating an assembly.");
  }

  // Group by wallLabel preserving first-seen order (drawing order).
  const walls: Array<{ label: string; items: DrawingExtractedCabinet[] }> = [];
  for (const item of eligible) {
    const label = item.wallLabel.trim() || "Wall A";
    const wall = walls.find((w) => w.label.toLowerCase() === label.toLowerCase());
    if (wall) wall.items.push(item);
    else walls.push({ label, items: [item] });
  }

  const existingRuns = project.cabinetRuns ?? [];
  const legacyRun = project.drawingImport?.lastAssemblyRunId
    ? existingRuns.find((r) => r.id === project.drawingImport!.lastAssemblyRunId)
    : undefined;

  return walls.map((wall, idx) => {
    const displayName = drawingRunDisplayName(wall.label, wall.items);
    const name =
      walls.length === 1 && runName?.trim()
        ? runName.trim()
        : runName?.trim()
          ? `${runName.trim()} — ${displayName}`
          : displayName;
    const existing =
      existingRuns.find((r) => r.name.trim().toLowerCase() === name.toLowerCase()) ??
      // Run created before friendly naming (or with a run-name prefix):
      // match the plain drawing label / its drawingNotes so re-running
      // Create Assembly renames that run instead of duplicating it.
      existingRuns.find(
        (r) =>
          r.name.trim().toLowerCase() === wall.label.trim().toLowerCase() ||
          (r.drawingNotes ?? "").includes(`— ${wall.label} (`),
      ) ??
      // First transition from the old single combined run: reuse its id for
      // the first wall so Assembly Studio selection/settings carry over.
      (idx === 0 &&
      legacyRun &&
      !existingRuns.some((r) => walls.some((w) => r.name.trim().toLowerCase() === w.label.toLowerCase()))
        ? legacyRun
        : undefined);
    return buildWallRun(wall.label, wall.items, cabById, existing, name);
  });
}

/**
 * Backwards-compatible single-run builder: returns the first wall's run.
 * Prefer buildAssemblyRunsFromDrawing so every wall/island gets its view.
 */
export function buildAssemblyRunFromDrawing(
  items: DrawingExtractedCabinet[],
  cabinets: Cabinet[],
  project: ProjectInfo,
  runName?: string,
): CabinetRun {
  return buildAssemblyRunsFromDrawing(items, cabinets, project, runName)[0];
}

/* ================= 8. IndexedDB Persistence Helpers ================= */

const IMAGE_KEY_PREFIX = "ai-drawing-page-img:";

export function makeDrawingImageKey(importId: string, pageId: string): string {
  return `${IMAGE_KEY_PREFIX}${importId}:${pageId}`;
}

export async function saveDrawingPageImage(key: string, dataUrl: string): Promise<boolean> {
  return idbSet(key, dataUrl);
}

export async function loadDrawingPageImage(key: string): Promise<string | null> {
  return idbGet(key);
}

export async function deleteDrawingPageImage(key: string): Promise<boolean> {
  return idbRemove(key);
}

export function createEmptyDrawingImportState(): DrawingImportState {
  return {
    importId: `imp-${uid()}`,
    pages: [],
    cabinets: [],
    dimensionChains: [],
    lastRunAt: null,
    lastAssemblyRunId: null,
    activePageId: null,
    activeCabinetId: null,
  };
}

export function sanitizeDrawingImportState(raw: unknown): DrawingImportState | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Partial<DrawingImportState>;
  if (!obj.importId || typeof obj.importId !== "string") return undefined;
  return {
    importId: obj.importId,
    pages: Array.isArray(obj.pages) ? obj.pages : [],
    cabinets: Array.isArray(obj.cabinets) ? obj.cabinets : [],
    dimensionChains: Array.isArray(obj.dimensionChains) ? obj.dimensionChains : [],
    lastRunAt: typeof obj.lastRunAt === "number" ? obj.lastRunAt : null,
    lastAssemblyRunId: typeof obj.lastAssemblyRunId === "string" ? obj.lastAssemblyRunId : null,
    activePageId: typeof obj.activePageId === "string" ? obj.activePageId : null,
    activeCabinetId: typeof obj.activeCabinetId === "string" ? obj.activeCabinetId : null,
    approvedDefaultDepths: obj.approvedDefaultDepths,
  };
}

export function getDrawingImportCounters(items: DrawingExtractedCabinet[]) {
  return {
    total: items.length,
    approved: items.filter((c) => c.status === "approved" || c.status === "generated" || c.status === "verified").length,
    generated: items.filter((c) => c.status === "generated" || c.status === "verified").length,
    verified: items.filter((c) => c.status === "verified").length,
    needsReview: items.filter((c) => c.status === "needs-review" || c.status === "error").length,
    selected: items.filter((c) => c.selected).length,
  };
}
