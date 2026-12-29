/**
 * Shared AI drawing-analysis prompt + response schema.
 * Used by: the web server route (server/routes/drawingImport.ts), the
 * desktop Electron IPC analyzer, and the "Send to Damo" package, so every
 * path extracts cabinets exactly the same way.
 */

export const DEFAULT_DRAWING_AI_MODEL = "gemini-flash-latest";

export const DRAWING_SYSTEM_INSTRUCTION = `You are a precision architectural millwork and kitchen drawing analyst.
Analyze the provided 2D architectural elevation, floor plan, or section drawing of a kitchen or wardrobe and return a structured JSON extraction of every cabinet, dimension chain, and annotation.

CRITICAL RULES:
1. ENGLISH OUTPUT ONLY: If the drawing contains Hebrew, Arabic, or any non-English annotations, TRANSLATE every cabinet name, note, material name, door description, and appliance label into clear English (for example: "מגירות" -> "Drawers", "מדפים" -> "Shelves", "קלפה" -> "Lift-Up Door", "דלתות זכוכית" -> "Glass Doors", "ארון כיור" -> "Sink Cabinet", "ארון מזווה" -> "Pantry Cabinet", "תנור" -> "Built-in Oven", "מיקרוגל" -> "Microwave", "צוקל" -> "Toe Kick", "סגירה" -> "Filler / Closing Panel"). Place the raw verbatim source text ONLY in "originalLabel" for traceability.
2. NEVER INVENT MISSING DIMENSIONS: If width, height, or depth is not printed or clearly readable on this specific drawing page, return null for that number and add a short English warning. Do NOT assume standard depths (like 560 or 350 mm) when depth is not written on the page.
3. DISTINGUISH UNITS ACCURATELY: Report the exact numeric values printed on the drawing in "width", "height", "depth" along with "unit" ("mm", "cm", "m", or "unknown"). Do NOT silently guess between cm and mm — if units are omitted or unclear, set "unit": "unknown".
4. EXTRACT INTERNAL COMPONENTS CAREFULLY: Count exact drawers (and list drawerHeightsMm if annotated), shelves (and list shelfPositionsMm from bottom if annotated), fixed shelves, vertical dividers, doors (none, single, double, sliding, glass, lift-up), and appliance openings (Built-in Oven, Microwave, Fridge, Dishwasher, Sink, Cooktop, Range Hood).
5. BOUNDING BOXES: For every cabinet, provide normalized 0..1 bounding box coordinates { x, y, w, h } relative to the top-left corner of the image. The box must be TIGHT around that one cabinet's front only — not the whole wall, not neighbouring cabinets, not dimension lines.
6. DIMENSION CHAINS: Extract overall wall/run width lines, filler/closing panel widths, and appliance gap widths separately so the app can verify math (sum of cabinets + fillers + gaps vs overall wall width).
7. MULTI-VIEW CONSISTENCY: If knownDrawingIds are provided from earlier pages of the same project and you see the exact same cabinet ID on this view (e.g., C01 on plan matching C01 on elevation), reuse the exact same drawingId so the app merges them instead of duplicating.
8. PRECISE POSITION ON THE WALL (critical — Assembly Studio must match the drawing exactly):
   - "xPosition": distance from the LEFT END of that cabinet's wall/run to the cabinet's LEFT EDGE, in the same unit as width. Compute it from the dimension chain (sum of widths/fillers/gaps before it) when not printed directly. Null only when it truly cannot be determined — never guess.
   - "elevation": height of the cabinet's BOTTOM above the floor, same unit as height. Floor/base/tall cabinets = 0. Upper cabinets = exact bottom height (e.g. backsplash top), not an assumed standard.
   - "stackLevel": integer vertical row on that wall — 0 = floor row, 1 = first upper row, 2 = second upper row, 3 = third, etc. Two flap rows above a window are stackLevel 1 and 2, never both 1. Tall cabinets standing on the floor are stackLevel 0 even when they reach the upper rows.
   - "orderIndex": 0-based left-to-right order WITHIN its wall AND its stackLevel row.
   - Cabinets whose left edges line up vertically (same xPosition in different rows) must report the exact same xPosition so they share one assembly column.
   Mark upper/wall-mounted units (stackLevel >= 1) with "isUpper": true.
9. DEPTH IS CAD OVERALL DEPTH: The printed depth includes any door/drawer front and the back panel (for example 60 cm overall = 19 mm front + 576 mm carcass + 5 mm back). Report that printed overall depth exactly as written; do NOT subtract the front or back yourself. The app converts overall depth to carcass depth, deducting a front only when the cabinet has a door or drawer fronts.
10. EXTRACTED TEXT IS GROUND TRUTH: When the prompt includes extracted PDF/DXF text and dimension values, trust those exact numbers over reading pixels; use the image to decide which cabinet each number belongs to.
11. NAME ISLAND AND GLASS CABINETS CLEARLY: If a cabinet is on an island, include the word "Island" in its wallLabel (e.g. "Island") and name. Glass-front cabinets must use doorKind "glass".
12. INSIDE CONTENTS: drawerCount/shelfCount/dividerCount/doorKind/applianceNote must describe what is INSIDE the cabinet (drawers, shelves, sink, oven, microwave, fridge, empty), because the app shows "INSIDE: 3 DRAWERS" style labels to the user.
13. QTY ONLY FOR IDENTICAL ADJACENT UNITS: Use qty > 1 only when the same cabinet (same width/height/depth/inside/doors) repeats side by side in the same row; report xPosition of the FIRST unit and width of ONE unit. Different widths, different rows, or non-adjacent repeats must be separate cabinet entries, each with its own xPosition/stackLevel/orderIndex.
14. WALL LABELS: Give every wall/run its own exact wallLabel (e.g. "A1 Tall Wall", "A2 Window Wall", "Island", "B1 Glass Cabinet") and keep the same label for every cabinet on that wall, so each wall becomes its own assembly view in drawing order. Wardrobes: one wallLabel per wardrobe wall, stackLevel for sections stacked above each other.`;

export const DRAWING_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    viewKind: {
      type: "string",
      enum: ["elevation", "plan", "section", "detail", "unknown"],
    },
    wallLabel: {
      type: "string",
      description: "Detected wall name in English, e.g. 'Wall A', 'Main Kitchen Wall', 'Left Wall'.",
    },
    detectedUnit: {
      type: "string",
      enum: ["mm", "cm", "m", "unknown"],
    },
    pageSummary: {
      type: "string",
      description: "Concise 1-2 sentence English summary of what this drawing sheet shows.",
    },
    cabinets: {
      type: "array",
      items: {
        type: "object",
        properties: {
          drawingId: { type: "string", description: "Cabinet ID printed on drawing or C01, C02, W01..." },
          name: { type: "string", description: "Short English name describing this cabinet." },
          originalLabel: { type: "string", description: "Raw verbatim text from the drawing if present." },
          cabinetType: {
            type: "string",
            enum: [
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
            ],
          },
          width: { type: "number", nullable: true },
          height: { type: "number", nullable: true },
          depth: {
            type: "number",
            nullable: true,
            description: "Overall CAD depth exactly as printed, including front and back; the app converts it to carcass depth.",
          },
          unit: { type: "string", enum: ["mm", "cm", "m", "unknown"] },
          qty: {
            type: "integer",
            description:
              "Only for identical adjacent units in the same row (width/xPosition describe ONE unit, xPosition = first unit). Otherwise 1 and separate entries.",
          },
          wallLabel: { type: "string" },
          orderIndex: {
            type: "integer",
            description: "0-based left-to-right order within this wall AND this stackLevel row.",
          },
          xPosition: {
            type: "number",
            nullable: true,
            description:
              "Distance from the left end of this wall/run to this cabinet's left edge, same unit as width. Compute from the dimension chain when needed. Null only if truly unreadable.",
          },
          elevation: {
            type: "number",
            nullable: true,
            description:
              "Height of cabinet bottom above floor, same unit as height. 0 for floor/base/tall cabinets; exact bottom height for upper cabinets.",
          },
          stackLevel: {
            type: "integer",
            description:
              "Vertical row on the wall: 0 = floor row, 1 = first upper row, 2 = second upper row, etc. Tall floor cabinets are 0.",
          },
          gapBeforeMm: { type: "number", nullable: true },
          elevationMm: { type: "number", nullable: true },
          isUpper: { type: "boolean" },
          hasToeKick: { type: "boolean" },
          toeKickHeightMm: { type: "number", nullable: true },
          drawerCount: { type: "integer" },
          drawerHeightsMm: { type: "array", items: { type: "number" } },
          shelfCount: { type: "integer" },
          fixedShelfCount: { type: "integer" },
          shelfPositionsMm: { type: "array", items: { type: "number" } },
          dividerCount: { type: "integer" },
          doorKind: {
            type: "string",
            enum: ["none", "single", "double", "sliding", "glass", "lift-up"],
          },
          doorSwing: { type: "string", enum: ["left", "right"] },
          applianceNote: { type: "string" },
          materialName: { type: "string" },
          thicknessMm: { type: "number", nullable: true },
          confidence: { type: "number", description: "0.0 to 1.0 confidence in extraction accuracy." },
          warnings: { type: "array", items: { type: "string" } },
          notes: { type: "string" },
          box: {
            type: "object",
            description: "Tight normalized 0..1 box around this cabinet's front only.",
            properties: {
              x: { type: "number" },
              y: { type: "number" },
              w: { type: "number" },
              h: { type: "number" },
            },
            required: ["x", "y", "w", "h"],
          },
        },
        required: [
          "drawingId",
          "name",
          "cabinetType",
          "unit",
          "xPosition",
          "elevation",
          "stackLevel",
          "orderIndex",
          "isUpper",
          "drawerCount",
          "shelfCount",
          "dividerCount",
          "doorKind",
          "confidence",
          "box",
        ],
      },
    },
    dimensionChains: {
      type: "array",
      items: {
        type: "object",
        properties: {
          wallLabel: { type: "string" },
          label: { type: "string" },
          overallWidth: { type: "number", nullable: true },
          unit: { type: "string", enum: ["mm", "cm", "m", "unknown"] },
          fillerWidths: { type: "array", items: { type: "number" } },
          gapWidths: { type: "array", items: { type: "number" } },
          cabinetDrawingIds: { type: "array", items: { type: "string" } },
          note: { type: "string" },
        },
        required: ["wallLabel", "label", "unit", "cabinetDrawingIds"],
      },
    },
  },
  required: ["viewKind", "wallLabel", "detectedUnit", "pageSummary", "cabinets", "dimensionChains"],
};

export interface DrawingPromptContext {
  fileName?: string;
  pageIndex?: number;
  viewHint?: string;
  wallHint?: string;
  knownDrawingIds?: string[];
  /** Exact texts/dimensions extracted locally from PDF text layer or DXF. */
  extractedTexts?: string[];
}

export function buildDrawingAnalysisPrompt(ctx: DrawingPromptContext): string {
  const safeFileName = (ctx.fileName || "drawing.png").slice(0, 120);
  const safePage = Number.isFinite(ctx.pageIndex)
    ? Math.max(1, Math.min(99, Math.round((ctx.pageIndex as number) + 1)))
    : 1;
  const knownIds = (ctx.knownDrawingIds ?? []).filter((v) => typeof v === "string").slice(0, 80);
  const extracted = (ctx.extractedTexts ?? [])
    .filter((v) => typeof v === "string" && v.trim())
    .slice(0, 300)
    .map((v) => v.slice(0, 240));
  const parts = [
    `Analyze architectural drawing "${safeFileName}" (page ${safePage}).`,
    ctx.viewHint && ctx.viewHint !== "unknown" ? `Expected view type: ${ctx.viewHint.slice(0, 32)}.` : "",
    ctx.wallHint ? `Suggested wall label: ${ctx.wallHint.slice(0, 60)}.` : "",
    knownIds.length > 0
      ? `Previously detected cabinet IDs on earlier pages of this same project (reuse exact ID if same cabinet appears here): ${knownIds.join(", ")}.`
      : "",
    "Extract all cabinets, bounding boxes, internal drawers/shelves/dividers/doors, appliance openings, materials, and dimension chains. Translate all Hebrew/Arabic annotations to English, preserving raw source text only in originalLabel. Never invent missing dimensions — use null. Depth is CAD overall depth including front and back; report it exactly as printed. For EVERY cabinet also report precise position: xPosition (left edge distance from wall left end, same unit as width), elevation (bottom above floor, same unit, 0 on floor), stackLevel (0 floor row, 1 first upper row, 2 second upper row), and orderIndex left-to-right within its wall and stack row, so Assembly Studio matches the drawing exactly.",
  ].filter(Boolean);
  if (extracted.length > 0) {
    parts.push(
      "Exact text/dimensions extracted from the file itself (ground truth — prefer these numbers):\n" +
        extracted.map((line) => `- ${line}`).join("\n"),
    );
  }
  return parts.join(" ");
}
