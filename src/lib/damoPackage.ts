import type { DrawingImportState, DrawingPageMeta, Settings } from "../types";
import type { RawAiCabinetPayload, RawAiChainPayload } from "./drawingImport";

/**
 * "Send to Damo" package flow — connects AI Drawing Import to Muse (Damo)
 * with no API key and no server:
 *
 * 1. The tab exports one JSON package: page images + exact extracted
 *    PDF/DXF texts + the user's rules + a result template.
 * 2. The user sends that file to Damo in chat. Damo reads the drawing
 *    (Hebrew included) and returns a result JSON in the template shape.
 * 3. The tab imports the result through the same normalize/reconcile
 *    pipeline as the built-in AI, so cabinets appear ready to review.
 */

export const DAMO_PACKAGE_KIND = "cnc-damo-drawing-package";
export const DAMO_RESULT_KIND = "cnc-damo-drawing-result";

export const DAMO_INSTRUCTIONS: string[] = [
  "You are Damo, Izzeldeen's Muse. Read every drawing page image in this package and return ONE result JSON file in the resultTemplate shape (kind: cnc-damo-drawing-result).",
  "ENGLISH ONLY in names/notes. Translate Hebrew/Arabic labels to English; keep the raw source text only in originalLabel. Izzeldeen cannot read Hebrew.",
  "NEVER invent missing dimensions. If width/height/depth is not printed or not readable on that page, use null and add a warning.",
  "Units: report numbers exactly as printed with unit mm/cm/m/unknown. CAD kitchen drawings are often in cm.",
  "DEPTH IS CAD OVERALL DEPTH including front and back (example: 60 cm overall = 19 mm front + 576 mm carcass + 5 mm back). Report overall depth exactly as printed; do NOT subtract front/back. The app converts to carcass, deducting the front only when the cabinet has a door/drawer front.",
  "Manual cabinet Depth in the app is carcass depth only — that is intentional, do not change it.",
  "Count what is INSIDE each cabinet: drawerCount (+ drawerHeightsMm if printed), shelfCount, fixedShelfCount, dividerCount, doorKind (none/single/double/sliding/glass/lift-up), applianceNote (Sink, Built-in Oven, Microwave, Fridge, Dishwasher, Cooktop...). The app shows INSIDE: 3 DRAWERS style labels.",
  "Reuse the same drawingId for the same cabinet across views (elevation + plan + section) so the app merges them; a plan view usually supplies the depth an elevation omits.",
  "Island cabinets: wallLabel must contain the word Island. Glass cabinets: doorKind glass.",
  "PRECISE POSITION for every cabinet (Assembly Studio must match the drawing exactly): xPosition = distance from the LEFT END of its wall/run to the cabinet's LEFT EDGE, same unit as width (compute from the dimension chain: sum of widths/fillers/gaps before it; null only if truly unreadable). elevation = cabinet BOTTOM above floor, same unit (0 for floor/base/tall cabinets, exact bottom height for upper cabinets). stackLevel = vertical row: 0 floor row, 1 first upper row, 2 second upper row (two flap rows = 1 and 2, never both 1; tall floor cabinets = 0). orderIndex = 0-based left-to-right within its wall AND stackLevel row. Cabinets whose left edges line up vertically must report the exact same xPosition.",
  "qty > 1 ONLY for identical adjacent units in the same row: width = ONE unit, xPosition = first unit. Different widths/rows or non-adjacent repeats = separate cabinet entries with their own xPosition/stackLevel/orderIndex.",
  "Give every wall/run its own exact wallLabel (e.g. 'A1 Tall Wall', 'A2 Window Wall', 'Island', 'B1 Glass Cabinet') and reuse it for all cabinets on that wall — each wall becomes its own assembly view in drawing order. Wardrobes: one wallLabel per wardrobe wall, stackLevel for stacked sections.",
  "Bounding box per cabinet: TIGHT normalized 0..1 {x,y,w,h} around that one cabinet's front only, from the top-left of that page image.",
  "Extract dimensionChains: overall wall width, filler/closing widths, appliance gaps, with the cabinet drawingIds in that run.",
  "extractedTexts per page are exact texts/dimensions taken from the PDF/DXF file itself — trust those numbers over reading pixels.",
  "Also give Izzeldeen a short easy-English summary in chat: cabinets found per wall, sizes still missing, and anything to check on site before cutting. Do not present AutoCAD line drawings; describe cabinets in words / easy views.",
];

export interface DamoPackagePage {
  pageId: string;
  fileName: string;
  pageIndex: number;
  pageCount: number;
  viewKind: string;
  wallLabel: string;
  detectedUnit: string;
  sourceKind: string;
  extractedTexts: string[];
  imageDataUrl: string | null;
}

export interface DamoDrawingPackage {
  kind: typeof DAMO_PACKAGE_KIND;
  version: 1;
  createdAt: string;
  importId: string;
  projectName: string;
  instructions: string[];
  settings: { bodyThk: number; mdfThk: number; backThk: number; glassThk: number };
  pages: DamoPackagePage[];
  existingCabinets: Array<{
    drawingId: string;
    name: string;
    wallLabel: string;
    widthMm: number | null;
    heightMm: number | null;
    overallDepthMm: number | null;
    xPositionMm: number | null;
    elevationMm: number | null;
    stackLevel: number | null;
    orderIndex: number;
  }>;
  resultTemplate: DamoDrawingResult;
}

export interface DamoResultPage {
  pageId?: string;
  fileName?: string;
  pageIndex?: number;
  viewKind?: string;
  wallLabel?: string;
  detectedUnit?: string;
  pageSummary?: string;
  cabinets: RawAiCabinetPayload[];
  dimensionChains: RawAiChainPayload[];
}

export interface DamoDrawingResult {
  kind: typeof DAMO_RESULT_KIND;
  version: 1;
  importId?: string;
  pages: DamoResultPage[];
}

export function buildDamoPackage(args: {
  importState: DrawingImportState;
  projectName: string;
  settings: Settings;
  /** imageKey -> data URL for pages already loaded in memory */
  pageImages: Record<string, string>;
}): DamoDrawingPackage {
  const { importState, projectName, settings, pageImages } = args;
  const pages: DamoPackagePage[] = importState.pages.map((pg: DrawingPageMeta) => ({
    pageId: pg.id,
    fileName: pg.fileName,
    pageIndex: pg.pageIndex,
    pageCount: pg.pageCount,
    viewKind: pg.viewKind,
    wallLabel: pg.wallLabel,
    detectedUnit: pg.detectedUnit ?? "unknown",
    sourceKind: pg.sourceKind ?? "image",
    extractedTexts: (pg.extractedTexts ?? []).slice(0, 300),
    imageDataUrl: pageImages[pg.imageKey] ?? null,
  }));
  return {
    kind: DAMO_PACKAGE_KIND,
    version: 1,
    createdAt: new Date().toISOString(),
    importId: importState.importId,
    projectName: projectName || "Kitchen",
    instructions: DAMO_INSTRUCTIONS,
    settings: {
      bodyThk: settings.bodyThk,
      mdfThk: settings.mdfThk,
      backThk: settings.backThk,
      glassThk: settings.glassThk,
    },
    pages,
    existingCabinets: importState.cabinets.map((c) => ({
      drawingId: c.drawingId,
      name: c.name,
      wallLabel: c.wallLabel,
      widthMm: c.widthMm,
      heightMm: c.heightMm,
      overallDepthMm: c.depthMm,
      xPositionMm: c.xPositionMm ?? null,
      elevationMm: c.elevationMm ?? null,
      stackLevel: c.stackLevel ?? null,
      orderIndex: c.orderIndex,
    })),
    resultTemplate: {
      kind: DAMO_RESULT_KIND,
      version: 1,
      importId: importState.importId,
      pages: pages.map((pg) => ({
        pageId: pg.pageId,
        fileName: pg.fileName,
        pageIndex: pg.pageIndex,
        viewKind: pg.viewKind,
        wallLabel: pg.wallLabel,
        detectedUnit: pg.detectedUnit,
        pageSummary: "",
        cabinets: [],
        dimensionChains: [],
      })),
    },
  };
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function normalizeResultPage(raw: unknown): DamoResultPage | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const cabinets = Array.isArray(obj.cabinets) ? (obj.cabinets as RawAiCabinetPayload[]) : [];
  const dimensionChains = Array.isArray(obj.dimensionChains)
    ? (obj.dimensionChains as RawAiChainPayload[])
    : [];
  return {
    pageId: typeof obj.pageId === "string" ? obj.pageId : undefined,
    fileName: typeof obj.fileName === "string" ? obj.fileName : undefined,
    pageIndex: typeof obj.pageIndex === "number" ? obj.pageIndex : undefined,
    viewKind: typeof obj.viewKind === "string" ? obj.viewKind : undefined,
    wallLabel: typeof obj.wallLabel === "string" ? obj.wallLabel : undefined,
    detectedUnit: typeof obj.detectedUnit === "string" ? obj.detectedUnit : undefined,
    pageSummary: typeof obj.pageSummary === "string" ? obj.pageSummary : undefined,
    cabinets,
    dimensionChains,
  };
}

/**
 * Parses a Damo result file. Accepts the full result shape, a bare
 * {pages:[...]}, a single page object {cabinets:[...]}, or a bare
 * cabinets array — Damo's file should not fail on small shape differences.
 */
export function parseDamoResult(jsonText: string): DamoDrawingResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(jsonText);
    if (!fenced) throw new Error("This is not a Damo result file (not valid JSON).");
    parsed = JSON.parse(fenced[1].trim());
  }

  if (Array.isArray(parsed)) {
    return {
      kind: DAMO_RESULT_KIND,
      version: 1,
      pages: [{ cabinets: parsed as RawAiCabinetPayload[], dimensionChains: [] }],
    };
  }

  const obj = asRecord(parsed);
  if (!obj) throw new Error("This is not a Damo result file.");
  if (obj.kind === DAMO_PACKAGE_KIND) {
    throw new Error(
      "This is the package you send TO Damo, not Damo's answer. Send it to Damo in chat, then import the result file Damo sends back.",
    );
  }

  if (Array.isArray(obj.pages)) {
    const pages = obj.pages
      .map(normalizeResultPage)
      .filter((p): p is DamoResultPage => p !== null);
    if (pages.length === 0) throw new Error("Damo result has no pages.");
    return {
      kind: DAMO_RESULT_KIND,
      version: 1,
      importId: typeof obj.importId === "string" ? obj.importId : undefined,
      pages,
    };
  }

  const single = normalizeResultPage(obj);
  if (single && (single.cabinets.length > 0 || single.dimensionChains.length > 0)) {
    return { kind: DAMO_RESULT_KIND, version: 1, pages: [single] };
  }
  throw new Error("Damo result has no cabinets. Ask Damo to send the result JSON file again.");
}
