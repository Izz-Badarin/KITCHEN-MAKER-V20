import assert from "node:assert/strict";
import { DEFAULT_SETTINGS } from "../src/lib/defaults";
import {
  activeDrawingMethod,
  buildAssemblyRunFromDrawing,
  buildAssemblyRunsFromDrawing,
  convertMeasurementToMm,
  criticalDrawingWarnings,
  isCriticalDrawingWarning,
  drawingRunDisplayName,
  drawingDepthConversion,
  generateCabinetFromDrawingItem,
  inferCabinetTypeFromText,
  normalizeAiAnalysisResult,
  reconcileDrawingCabinets,
  replacePageDrawingCabinets,
  sanitizeDrawingImportState,
  translateDrawingTextToEnglish,
  validateDimensionChains,
} from "../src/lib/drawingImport";
import { buildDamoPackage, parseDamoResult } from "../src/lib/damoPackage";
import { IZZAT_METHOD_ID, QARNAWI_METHOD_ID, resolveCabinetMethod } from "../src/lib/polyboard";
import { totalCabinetDepth } from "../src/lib/model";
import type { Cabinet, DrawingDimensionChain, ProjectInfo } from "../src/types";

// 1. Hebrew & Arabic -> English translation glossary
assert.equal(translateDrawingTextToEnglish("ארון כיור"), "Sink Cabinet");
assert.equal(translateDrawingTextToEnglish("מגירות"), "Drawers");
assert.equal(translateDrawingTextToEnglish("מדפים"), "Shelves");
assert.equal(translateDrawingTextToEnglish("קלפה"), "Lift-Up Door");
assert.equal(translateDrawingTextToEnglish("דלתות זכוכית"), "Glass Doors");
assert.equal(translateDrawingTextToEnglish("ארון מזווה"), "Pantry Cabinet");
assert.equal(translateDrawingTextToEnglish("תנור + מיקרוגל"), "Built-in Oven + Microwave");
assert.equal(translateDrawingTextToEnglish("צוקל"), "Toe Kick");
assert.equal(translateDrawingTextToEnglish("סגירה"), "Filler / Closing Panel");
assert.equal(translateDrawingTextToEnglish("خزانة مجلى"), "Sink Cabinet");
assert.equal(translateDrawingTextToEnglish("أدراج"), "Drawers");
assert.equal(translateDrawingTextToEnglish("باب قلاب"), "Lift-Up Door");
assert.equal(translateDrawingTextToEnglish("أبواب زجاجية"), "Glass Doors");

assert.equal(inferCabinetTypeFromText("ארון כיור"), "sinkBase");
assert.equal(inferCabinetTypeFromText("ארון מזווה"), "tall");
assert.equal(inferCabinetTypeFromText("קלפה", true), "wall");
assert.equal(inferCabinetTypeFromText("ארון מקרר"), "fridgeHousing");

// 2. Unit conversion & ambiguity guard (never invent missing dimensions)
const missingW = convertMeasurementToMm(null, "mm", "width");
assert.equal(missingW.mm, null);
assert.equal(missingW.status, "missing");

const confirmedCm = convertMeasurementToMm(60, "cm", "width");
assert.equal(confirmedCm.mm, 600);
assert.equal(confirmedCm.ambiguous, false);
assert.equal(confirmedCm.status, "confirmed");

const confirmedMm = convertMeasurementToMm(600, "mm", "width");
assert.equal(confirmedMm.mm, 600);
assert.equal(confirmedMm.ambiguous, false);
assert.equal(confirmedMm.status, "confirmed");

const ambiguousUnknown = convertMeasurementToMm(60, "unknown", "width");
assert.equal(ambiguousUnknown.mm, 600);
assert.equal(ambiguousUnknown.ambiguous, true);
assert.equal(ambiguousUnknown.status, "inferred");

const suspiciousMm = convertMeasurementToMm(60, "mm", "width");
assert.equal(suspiciousMm.ambiguous, true);
assert.equal(suspiciousMm.status, "inferred");

// 3. Normalization & English-only output (preserves raw source text in originalLabel)
const page1 = normalizeAiAnalysisResult({
  pageId: "pg-elev",
  pageIndex: 0,
  viewKind: "elevation",
  defaultWallLabel: "Wall A",
  detectedUnit: "cm",
  rawCabinets: [
    {
      drawingId: "C01",
      name: "מגירות",
      originalLabel: "C01 מגירות",
      cabinetType: "base",
      width: 60,
      height: 72,
      depth: null, // missing depth MUST stay null
      unit: "cm",
      orderIndex: 0,
      drawerCount: 3,
      drawerHeightsMm: [160, 240, 320], // *Mm fields are already mm, even on a cm drawing
      confidence: 0.92,
      box: { x: 0.1, y: 0.4, w: 0.2, h: 0.4 },
    },
    {
      drawingId: "C02",
      name: "ארון כיור",
      originalLabel: "C02 ארון כיור",
      cabinetType: "sinkBase",
      width: 90,
      height: 72,
      depth: 56,
      unit: "cm",
      orderIndex: 1,
      doorKind: "double",
      confidence: 0.95,
      box: { x: 0.3, y: 0.4, w: 0.3, h: 0.4 },
    },
    {
      drawingId: "W01",
      name: "דלתות זכוכית",
      originalLabel: "W01 דלתות זכוכית",
      cabinetType: "wall",
      width: 60,
      height: 70,
      depth: 35,
      unit: "cm",
      orderIndex: 0,
      isUpper: true,
      elevationMm: 1420, // *Mm fallback is already mm, not 142cm to convert again
      shelfCount: 2,
      shelfPositionsMm: [220, 460],
      doorKind: "glass",
      confidence: 0.9,
      box: { x: 0.1, y: 0.08, w: 0.2, h: 0.24 },
    },
    {
      drawingId: "W02",
      name: "קלפה",
      originalLabel: "W02 קלפה",
      cabinetType: "wall",
      width: 90,
      height: 60,
      depth: 35,
      unit: "cm",
      orderIndex: 1,
      isUpper: true,
      elevationMm: 1420, // *Mm fallback is already mm, not 142cm to convert again
      doorKind: "lift-up",
      confidence: 0.88,
      box: { x: 0.3, y: 0.08, w: 0.3, h: 0.2 },
    },
  ],
  rawChains: [
    {
      wallLabel: "Wall A",
      label: "Base run",
      overallWidth: 155,
      unit: "cm",
      fillerWidths: [5],
      gapWidths: [],
      cabinetDrawingIds: ["C01", "C02"],
    },
  ],
});

assert.equal(page1.cabinets[0].name, "Drawers");
assert.equal(page1.cabinets[0].originalLabel, "C01 מגירות");
assert.equal(page1.cabinets[0].widthMm, 600);
assert.equal(page1.cabinets[0].heightMm, 720);
assert.equal(page1.cabinets[0].depthMm, null); // NEVER invented
assert.deepEqual(page1.cabinets[0].drawerHeightsMm, [160, 240, 320]);
assert.equal(page1.cabinets[0].status, "needs-review");
assert.equal(page1.chains[0].status, "ok"); // 600 + 900 + 50 === 1550

// 4. Dimension-chain conflict detection
const conflictingChain: DrawingDimensionChain = {
  id: "ch-bad",
  pageId: "pg-elev",
  wallLabel: "Wall A",
  label: "Mismatch chain",
  overallWidthMm: 1400,
  computedSumMm: 0,
  deltaMm: null,
  fillerWidthsMm: [50],
  gapWidthsMm: [],
  unitDetected: "mm",
  status: "incomplete",
  cabinetIds: [page1.cabinets[0].id, page1.cabinets[1].id],
};
const [checkedBad] = validateDimensionChains([conflictingChain], page1.cabinets);
assert.equal(checkedBad.status, "conflict");
assert.equal(checkedBad.computedSumMm, 1550);
assert.equal(checkedBad.deltaMm, 150);

// 5. Multi-view reconciliation (elevation + floor plan merge without duplicates)
const page2 = normalizeAiAnalysisResult({
  pageId: "pg-plan",
  pageIndex: 1,
  viewKind: "plan",
  defaultWallLabel: "Wall A",
  detectedUnit: "cm",
  rawCabinets: [
    {
      drawingId: "C01",
      name: "Drawer Cabinet",
      cabinetType: "base",
      width: 60,
      height: null,
      depth: 56, // Floor plan supplies the missing depth!
      unit: "cm",
      orderIndex: 0,
      confidence: 0.91,
      box: { x: 0.1, y: 0.2, w: 0.2, h: 0.15 },
    },
  ],
  rawChains: [],
});

const reconciled = reconcileDrawingCabinets(page1.cabinets, page2.cabinets);
assert.equal(reconciled.length, 4); // NO duplicate C01!
const mergedC01 = reconciled.find((c) => c.drawingId === "C01")!;
assert.equal(mergedC01.sourceRefs.length, 2);
assert.equal(mergedC01.widthMm, 600);
assert.equal(mergedC01.heightMm, 720);
assert.equal(mergedC01.depthMm, 560); // merged from floor plan
assert.equal(mergedC01.fieldStatus.depthMm, "confirmed");

// Conflicting width across views is flagged
const conflictPage = normalizeAiAnalysisResult({
  pageId: "pg-detail",
  pageIndex: 2,
  viewKind: "detail",
  defaultWallLabel: "Wall A",
  detectedUnit: "cm",
  rawCabinets: [
    {
      drawingId: "C02",
      name: "Sink Cabinet",
      cabinetType: "sinkBase",
      width: 80, // conflicts with 900 mm from elevation!
      height: 72,
      depth: 56,
      unit: "cm",
      confidence: 0.85,
      box: { x: 0.2, y: 0.2, w: 0.2, h: 0.2 },
    },
  ],
  rawChains: [],
});
const withConflict = reconcileDrawingCabinets(reconciled, conflictPage.cabinets);
const mergedC02 = withConflict.find((c) => c.drawingId === "C02")!;
assert.equal(mergedC02.fieldStatus.widthMm, "conflicting");
assert.equal(mergedC02.status, "needs-review");

// 6. CAD overall depth -> carcass depth (front deducted only with a front)
// CAD 600 overall with drawer fronts: 600 - 19 MDF - 5 back = 576 carcass.
assert.deepEqual(
  drawingDepthConversion({ depthMm: 600, doorKind: "none", drawerCount: 3 }, DEFAULT_SETTINGS),
  { overallDepthMm: 600, carcassDepthMm: 576, frontThicknessMm: 19, backThicknessMm: 5, hasFront: true },
);
// CAD 350 overall lift-up flap: 350 - 19 - 5 = 326 carcass.
assert.equal(
  drawingDepthConversion({ depthMm: 350, doorKind: "lift-up", drawerCount: 0 }, DEFAULT_SETTINGS)?.carcassDepthMm,
  326,
);
// Open shelf / appliance opening with no front: deduct only the 5mm back.
assert.deepEqual(
  drawingDepthConversion({ depthMm: 350, doorKind: "none", drawerCount: 0 }, DEFAULT_SETTINGS),
  { overallDepthMm: 350, carcassDepthMm: 345, frontThicknessMm: 0, backThicknessMm: 5, hasFront: false },
);
// Glass front uses glassThk from Settings, not a hard-coded 19mm.
assert.equal(
  drawingDepthConversion(
    { depthMm: 350, doorKind: "glass", drawerCount: 0 },
    { ...DEFAULT_SETTINGS, glassThk: 22, backThk: 6 },
  )?.carcassDepthMm,
  322,
);
assert.equal(drawingDepthConversion({ depthMm: null, doorKind: "single", drawerCount: 0 }), null);

// 7. Parametric cabinet generation & duplicate prevention
const generatedCabs: Cabinet[] = [];
const updatedItems = reconciled.map((item) => {
  const { cabinet, replacedId } = generateCabinetFromDrawingItem(item, "imp-test", DEFAULT_SETTINGS, generatedCabs);
  assert.equal(replacedId, null);
  generatedCabs.push(cabinet);
  return { ...item, generatedCabinetId: cabinet.id, status: "generated" as const };
});

assert.equal(generatedCabs.length, 4);
const c01Cab = generatedCabs.find((c) => c.name.startsWith("C01"))!;
assert.equal(c01Cab.width, 600);
assert.equal(c01Cab.height, 720);
// CAD overall 560 with drawer fronts -> 560 - 19 - 5 = 536 carcass.
assert.equal(c01Cab.depth, 536);
assert.match(c01Cab.drawingRef?.translatedNotes ?? "", /CAD overall depth 560mm → carcass 536mm/);
assert.equal(c01Cab.rows[0].columns[0].drawers.length, 3);
assert.deepEqual(
  c01Cab.rows[0].columns[0].drawers.map((d) => d.frontHeight),
  [160, 240, 320],
);

const w01Cab = generatedCabs.find((c) => c.name.startsWith("W01"))!;
// CAD overall 350 with glass front -> 350 - 19 - 5 = 326 carcass.
assert.equal(w01Cab.depth, 326);
assert.equal(w01Cab.rows[0].columns[0].shelves, 2);
assert.equal(w01Cab.rows[0].columns[0].shelfMode, "manual");
assert.deepEqual(w01Cab.rows[0].columns[0].shelfPositions, [220, 460]);
assert.equal(w01Cab.rows[0].columns[0].door?.material, "glass");
assert.equal(w01Cab.rows[0].columns[0].door?.blackFrameGlass?.enabled, true);

const w02Cab = generatedCabs.find((c) => c.name.startsWith("W02"))!;
assert.equal(w02Cab.depth, 326);
assert.match(w02Cab.drawingRef?.translatedNotes ?? "", /Lift-up door/);

// Regenerating updates in-place (NO duplicate!)
const regen = generateCabinetFromDrawingItem(updatedItems[0], "imp-test", DEFAULT_SETTINGS, generatedCabs);
assert.equal(regen.replacedId, c01Cab.id);
assert.equal(regen.cabinet.id, c01Cab.id);

// 7. Build Assembly Run from drawing
const proj: ProjectInfo = {
  name: "Test Kitchen",
  type: "Kitchen",
  customerId: null,
  status: "draft",
  notes: "",
  drawingImport: {
    importId: "imp-test",
    pages: [],
    cabinets: updatedItems,
    dimensionChains: [],
  },
};
const run = buildAssemblyRunFromDrawing(updatedItems, generatedCabs, proj, "Kitchen Main Run");
assert.equal(run.cabinetIds.length, 4);
assert.equal(run.shape, "straight");
assert.equal(run.gridCells?.filter((c) => c.row === 0).length, 2);
assert.equal(run.gridCells?.filter((c) => c.row === 1).length, 2);
assert.equal(run.rowGapsMm?.[1], 700); // 1420 - 720

// 8. Sanitize persistence round-trip
const persisted = sanitizeDrawingImportState(proj.drawingImport);
assert.ok(persisted);
assert.equal(persisted.importId, "imp-test");
assert.equal(persisted.cabinets.length, 4);
assert.equal(sanitizeDrawingImportState(null), undefined);

// 9. Send to Damo package + result round-trip
const damoPkg = buildDamoPackage({
  importState: proj.drawingImport!,
  projectName: "Test Kitchen",
  settings: DEFAULT_SETTINGS,
  pageImages: {},
});
assert.equal(damoPkg.kind, "cnc-damo-drawing-package");
assert.ok(damoPkg.instructions.some((line) => /OVERALL DEPTH/.test(line)));
assert.equal(damoPkg.resultTemplate.kind, "cnc-damo-drawing-result");
assert.equal(damoPkg.settings.mdfThk, 19);

const damoResult = parseDamoResult(
  JSON.stringify({
    kind: "cnc-damo-drawing-result",
    version: 1,
    importId: "imp-test",
    pages: [
      {
        pageId: "pg-1",
        viewKind: "elevation",
        wallLabel: "Island",
        detectedUnit: "cm",
        pageSummary: "Island with drawers",
        cabinets: [
          {
            drawingId: "I01",
            name: "Island Drawer Cabinet",
            cabinetType: "base",
            width: 90,
            height: 72,
            depth: 80,
            unit: "cm",
            isUpper: false,
            drawerCount: 3,
            shelfCount: 0,
            dividerCount: 0,
            doorKind: "none",
            confidence: 0.95,
            box: { x: 0.1, y: 0.3, w: 0.3, h: 0.4 },
          },
        ],
        dimensionChains: [],
      },
    ],
  }),
);
assert.equal(damoResult.pages[0].cabinets[0].drawingId, "I01");
assert.equal(damoResult.pages[0].cabinets[0].depth, 80);
// Bare cabinets array and single-page shapes are accepted too.
assert.equal(parseDamoResult(JSON.stringify([{ drawingId: "C01" }])).pages[0].cabinets.length, 1);
assert.equal(parseDamoResult(JSON.stringify({ cabinets: [{ drawingId: "C02" }] })).pages[0].cabinets.length, 1);
// Sending the package back by mistake gives a clear error.
assert.throws(() => parseDamoResult(JSON.stringify(damoPkg)), /send TO Damo/);

// 10. Precise position reading: xPosition / elevation / stackLevel (cm -> mm, 0 preserved)
const precise = normalizeAiAnalysisResult({
  pageId: "pg-precise",
  pageIndex: 0,
  viewKind: "elevation",
  defaultWallLabel: "A2 Window Wall",
  detectedUnit: "cm",
  rawCabinets: [
    {
      drawingId: "B01", name: "Base Drawers", cabinetType: "base",
      width: 60, height: 87, depth: 60, unit: "cm", qty: 2,
      wallLabel: "A2 Window Wall", orderIndex: 0, xPosition: 0, elevation: 0, stackLevel: 0,
      isUpper: false, drawerCount: 3, shelfCount: 0, dividerCount: 0, doorKind: "none",
      confidence: 0.95, box: { x: 0.1, y: 0.6, w: 0.15, h: 0.3 },
    },
    {
      drawingId: "B02", name: "Sink Cabinet", cabinetType: "sinkBase",
      width: 90, height: 87, depth: 60, unit: "cm",
      wallLabel: "A2 Window Wall", orderIndex: 1, xPosition: 125, elevation: 0, stackLevel: 0,
      isUpper: false, drawerCount: 0, shelfCount: 0, dividerCount: 0, doorKind: "double",
      applianceNote: "Sink", confidence: 0.95, box: { x: 0.3, y: 0.6, w: 0.2, h: 0.3 },
    },
    {
      drawingId: "F01", name: "Oak Flap", cabinetType: "wall",
      width: 120, height: 50, depth: 35, unit: "cm",
      wallLabel: "A2 Window Wall", orderIndex: 0, xPosition: 0, elevation: 142, stackLevel: 1,
      isUpper: true, drawerCount: 0, shelfCount: 1, dividerCount: 0, doorKind: "lift-up",
      confidence: 0.95, box: { x: 0.1, y: 0.3, w: 0.3, h: 0.18 },
    },
    {
      drawingId: "F02", name: "FENIX Flap", cabinetType: "wall",
      width: 120, height: 71, depth: 60, unit: "cm",
      wallLabel: "A2 Window Wall", orderIndex: 0, xPosition: 0, elevation: 192, stackLevel: 2,
      isUpper: true, drawerCount: 0, shelfCount: 1, dividerCount: 0, doorKind: "lift-up",
      confidence: 0.95, box: { x: 0.1, y: 0.08, w: 0.3, h: 0.2 },
    },
    {
      drawingId: "I01", name: "Island Cabinet", cabinetType: "base",
      width: 80, height: 90, depth: 80, unit: "cm", qty: 3,
      wallLabel: "Island", orderIndex: 0, xPosition: 5, elevation: 0, stackLevel: 0,
      isUpper: false, drawerCount: 0, shelfCount: 1, dividerCount: 0, doorKind: "single",
      confidence: 0.95, box: { x: 0.5, y: 0.7, w: 0.2, h: 0.25 },
    },
  ],
  rawChains: [],
});
const [pB01, pB02, pF01, pF02] = precise.cabinets;
assert.equal(pB01.xPositionMm, 0); // left edge of wall is a real 0, not missing
assert.equal(pB01.elevationMm, 0);
assert.equal(pB01.stackLevel, 0);
assert.equal(pB02.xPositionMm, 1250);
assert.equal(pF01.xPositionMm, 0);
assert.equal(pF01.elevationMm, 1420);
assert.equal(pF01.stackLevel, 1);
assert.equal(pF02.elevationMm, 1920);
assert.equal(pF02.stackLevel, 2);
// Old results without position fields still import (backward compatible).
assert.equal(page1.cabinets[0].xPositionMm, null);
assert.equal(page1.cabinets[0].stackLevel, undefined);

// 11. Method follows the ACTIVE USER (Izzat <-> Mohammad), never locked
const izzatSettings = { ...DEFAULT_SETTINGS, activeMethodId: IZZAT_METHOD_ID };
const mohammadSettings = { ...DEFAULT_SETTINGS, activeMethodId: QARNAWI_METHOD_ID };
assert.equal(activeDrawingMethod(izzatSettings).id, IZZAT_METHOD_ID);
assert.equal(activeDrawingMethod(mohammadSettings).id, QARNAWI_METHOD_ID);

const { cabinet: methodCab } = generateCabinetFromDrawingItem(pB01, "imp-method", izzatSettings, []);
assert.equal(methodCab.methodId ?? null, null); // not stamped/locked
assert.equal(resolveCabinetMethod(methodCab, izzatSettings).id, IZZAT_METHOD_ID);
assert.equal(resolveCabinetMethod(methodCab, mohammadSettings).id, QARNAWI_METHOD_ID); // follows user switch
assert.match(methodCab.drawingRef?.translatedNotes ?? "", /Method: .*follows active user/);

// Regenerating after a user switch clears a stale methodId pin.
const staleCab: Cabinet = { ...methodCab, methodId: IZZAT_METHOD_ID };
const regenMethod = generateCabinetFromDrawingItem(
  { ...pB01, generatedCabinetId: staleCab.id },
  "imp-method",
  mohammadSettings,
  [staleCab],
);
assert.equal(regenMethod.cabinet.id, staleCab.id);
assert.equal(regenMethod.cabinet.methodId ?? null, null);
assert.equal(resolveCabinetMethod(regenMethod.cabinet, mohammadSettings).id, QARNAWI_METHOD_ID);
assert.equal(resolveCabinetMethod(regenMethod.cabinet, izzatSettings).id, IZZAT_METHOD_ID);

// 12. Assembly: per-wall runs in drawing order, stack rows, x-aligned columns
const preciseCabs: Cabinet[] = [];
const preciseItems = precise.cabinets.map((item) => {
  const { cabinet } = generateCabinetFromDrawingItem(item, "imp-precise", izzatSettings, preciseCabs);
  preciseCabs.push(cabinet);
  return { ...item, generatedCabinetId: cabinet.id, status: "generated" as const };
});
const preciseProj: ProjectInfo = {
  name: "Precise Kitchen",
  type: "Kitchen",
  customerId: null,
  status: "draft",
  notes: "",
  drawingImport: { importId: "imp-precise", pages: [], cabinets: preciseItems, dimensionChains: [] },
};
const runs = buildAssemblyRunsFromDrawing(preciseItems, preciseCabs, preciseProj);
assert.equal(runs.length, 2);
assert.equal(runs[0].name, "A2 Sink Wall — Window Back"); // friendly name, keywords kept, first-seen order
assert.equal(runs[1].name, "Island"); // island gets its own exact view
assert.equal(runs[0].shape, "straight");
assert.equal(runs[1].shape, "straight");
assert.equal(runs[0].expandQuantities, true);
assert.equal(runs[1].expandQuantities, true);
assert.equal(runs[1].cabinetIds.length, 1); // qty 3 expands visually, not duplicated records

const cellOf = (runIdx: number, drawingId: string) => {
  const item = preciseItems.find((i) => i.drawingId === drawingId)!;
  return runs[runIdx].gridCells!.find((c) => c.cabinetId === item.generatedCabinetId)!;
};
// Two upper flap rows are rows 1 and 2 (never colliding on row 1).
assert.equal(cellOf(0, "B01").row, 0);
assert.equal(cellOf(0, "F01").row, 1);
assert.equal(cellOf(0, "F02").row, 2);
// Same x in different rows shares a column; sink starts at its own x column.
assert.equal(cellOf(0, "B01").col, 0);
assert.equal(cellOf(0, "F01").col, 0);
assert.equal(cellOf(0, "F02").col, 0);
assert.equal(cellOf(0, "B02").col, 1);
// Backsplash gap row1: 1420 - 870 = 550; flap rows touch: 1920 - (1420+500) = 0.
assert.equal(runs[0].rowGapsMm?.[1], 550);
assert.equal(runs[0].rowGapsMm?.[2] ?? 0, 0);
// Column gap: sink x 1250 - (60cm x qty2 = 1200) = 50 filler, keyed by left col.
assert.equal(runs[0].colGapsMm?.[0], 50);
assert.equal(runs[0].labelsByCabinetId?.[preciseItems[0].generatedCabinetId!], "B01");

// Re-running reuses runs by name (no duplicates).
const rerunProj: ProjectInfo = { ...preciseProj, cabinetRuns: runs };
const runsAgain = buildAssemblyRunsFromDrawing(preciseItems, preciseCabs, rerunProj);
assert.deepEqual(runsAgain.map((r) => r.id), runs.map((r) => r.id));
// Runs created before friendly naming (plain drawing label) are renamed
// in place, not duplicated.
const oldNameProj: ProjectInfo = {
  ...preciseProj,
  cabinetRuns: runs.map((r, i) => ({ ...r, name: i === 0 ? "A2 Window Wall" : r.name })),
};
const renamedRuns = buildAssemblyRunsFromDrawing(preciseItems, preciseCabs, oldNameProj);
assert.deepEqual(renamedRuns.map((r) => r.id), runs.map((r) => r.id));
assert.equal(renamedRuns[0].name, "A2 Sink Wall — Window Back");

// Older extraction without stackLevel/x: rows derived from elevation clusters.
const legacyItems = updatedItems.map((i) => ({ ...i, xPositionMm: null, stackLevel: undefined }));
const legacyRuns = buildAssemblyRunsFromDrawing(legacyItems, generatedCabs, proj);
assert.equal(legacyRuns.length, 1);
assert.equal(legacyRuns[0].gridCells?.filter((c) => c.row === 0).length, 2);
assert.equal(legacyRuns[0].gridCells?.filter((c) => c.row === 1).length, 2);

// 13. Fronts + slide depth: total depth must equal CAD overall depth
// B01: CAD overall 600, carcass 576, drawer fronts -> 576 + 5 back + 19 MDF = 600.
const b01Cab = preciseCabs[0];
assert.equal(b01Cab.depth, 576);
assert.equal(b01Cab.hasFronts, true);
assert.ok(b01Cab.rows[0].columns[0].drawers.every((d) => d.frontMdf));
assert.equal(totalCabinetDepth(b01Cab, DEFAULT_SETTINGS), 600);
// Kitchen carcass 576 (>500) -> 50cm slides.
assert.ok(b01Cab.rows[0].columns[0].drawers.every((d) => d.slideDepthCm === 50));
// Door cabinet fronts on; total = overall too (sink 600).
const sinkCab = preciseCabs[1];
assert.equal(sinkCab.hasFronts, true);
assert.equal(totalCabinetDepth(sinkCab, DEFAULT_SETTINGS), 600);
// Shallow drawer cabinet: CAD overall 350 -> carcass 326 -> shorter slide, total 350.
const shallow = normalizeAiAnalysisResult({
  pageId: "pg-shallow",
  pageIndex: 0,
  viewKind: "elevation",
  defaultWallLabel: "Wall A",
  detectedUnit: "cm",
  rawCabinets: [
    {
      drawingId: "S01", name: "Shallow Drawers", cabinetType: "base",
      width: 60, height: 50, depth: 35, unit: "cm",
      wallLabel: "Wall A", orderIndex: 0, xPosition: 0, elevation: 0, stackLevel: 0,
      isUpper: false, drawerCount: 2, shelfCount: 0, dividerCount: 0, doorKind: "none",
      confidence: 0.95, box: { x: 0.1, y: 0.4, w: 0.2, h: 0.3 },
    },
    {
      drawingId: "S02", name: "Open Shelf", cabinetType: "openWall",
      width: 60, height: 50, depth: 35, unit: "cm",
      wallLabel: "Wall A", orderIndex: 1, xPosition: 60, elevation: 142, stackLevel: 1,
      isUpper: true, drawerCount: 0, shelfCount: 1, dividerCount: 0, doorKind: "none",
      confidence: 0.95, box: { x: 0.35, y: 0.1, w: 0.2, h: 0.3 },
    },
  ],
  rawChains: [],
});
const { cabinet: shallowCab } = generateCabinetFromDrawingItem(shallow.cabinets[0], "imp-shallow", DEFAULT_SETTINGS, []);
assert.equal(shallowCab.depth, 326);
assert.equal(shallowCab.hasFronts, true);
assert.equal(totalCabinetDepth(shallowCab, DEFAULT_SETTINGS), 350);
assert.ok(shallowCab.rows[0].columns[0].drawers.every((d) => d.slideDepthCm < 50 && d.slideDepthCm >= 25));
// No-front open shelf stays fronts OFF: carcass 345 + 5 back = 350 overall.
const { cabinet: openCab } = generateCabinetFromDrawingItem(shallow.cabinets[1], "imp-shallow", DEFAULT_SETTINGS, []);
assert.equal(openCab.depth, 345);
assert.equal(openCab.hasFronts, false);
assert.equal(totalCabinetDepth(openCab, DEFAULT_SETTINGS), 350);


// 14. Regression: *Mm fields are already millimetres on a cm drawing.
// Live bug: toeKickHeightMm 100 was converted as 100cm -> 1000mm kick,
// generating 900 x -130 x 576 cabinets. It must stay 100, leaving a
// 770mm body in an 870mm total height.
const mmFields = normalizeAiAnalysisResult({
  pageId: "pg-mm-fields",
  pageIndex: 0,
  viewKind: "elevation",
  defaultWallLabel: "A1 Tall Wall",
  detectedUnit: "cm",
  rawCabinets: [
    {
      drawingId: "K01", name: "Base Cabinet", cabinetType: "cooktopBase",
      width: 90, height: 87, depth: 60, unit: "cm",
      wallLabel: "A1 Tall Wall", orderIndex: 0,
      // Plain position fields absent: *Mm fallbacks are already mm.
      xPositionMm: 900, elevationMm: 0, stackLevel: 0,
      gapBeforeMm: 50,
      isUpper: false, hasToeKick: true, toeKickHeightMm: 100,
      drawerCount: 3, drawerHeightsMm: [160, 240, 320],
      shelfCount: 2, shelfPositionsMm: [220, 460],
      dividerCount: 0, doorKind: "single",
      confidence: 0.95, box: { x: 0.1, y: 0.6, w: 0.15, h: 0.3 },
    },
    {
      drawingId: "K02", name: "Plain Position Wins", cabinetType: "base",
      width: 60, height: 87, depth: 60, unit: "cm",
      wallLabel: "A1 Tall Wall", orderIndex: 1,
      // Plain fields are drawing-unit (cm) and win over *Mm fallbacks.
      xPosition: 90, xPositionMm: 9999, elevation: 0, elevationMm: 9999,
      stackLevel: 0, isUpper: false, hasToeKick: true, toeKickHeightMm: 100,
      drawerCount: 0, shelfCount: 1, dividerCount: 0, doorKind: "single",
      confidence: 0.95, box: { x: 0.3, y: 0.6, w: 0.1, h: 0.3 },
    },
    {
      drawingId: "K03", name: "Arched Niche Unit", cabinetType: "tall",
      width: 86, height: 248, depth: 60, unit: "cm",
      wallLabel: "A2 Window Wall", orderIndex: 0,
      xPosition: 0, elevation: 87, stackLevel: 1,
      // Sits on top of a base cabinet: extraction wrongly kept a kick.
      isUpper: false, hasToeKick: true, toeKickHeightMm: 100,
      drawerCount: 0, shelfCount: 3, dividerCount: 0, doorKind: "none",
      confidence: 0.9, box: { x: 0.5, y: 0.1, w: 0.14, h: 0.5 },
    },
  ],
  rawChains: [],
});
const [k01, k02, k03] = mmFields.cabinets;
assert.equal(k01.toeKickHeightMm, 100);
assert.deepEqual(k01.drawerHeightsMm, [160, 240, 320]);
assert.deepEqual(k01.shelfPositionsMm, [220, 460]);
assert.equal(k01.gapBeforeMm, 50);
assert.equal(k01.xPositionMm, 900); // Mm-only fallback, not 9000
assert.equal(k01.elevationMm, 0);
assert.equal(k02.xPositionMm, 900); // plain 90cm wins over fallback
assert.equal(k02.elevationMm, 0);
assert.equal(k03.elevationMm, 870);

const { cabinet: k01Cab } = generateCabinetFromDrawingItem(k01, "imp-mm-fields", DEFAULT_SETTINGS, []);
assert.equal(k01Cab.width, 900);
assert.equal(k01Cab.height, 870);
assert.equal(k01Cab.depth, 576);
assert.equal(k01Cab.hasToeKick, true);
assert.equal(k01Cab.kickHeight, 100);
assert.equal(k01Cab.rows.reduce((sum, row) => sum + row.h, 0), 770); // box/body height

// Generation guard: an absurd stored kick can never eat the body.
const { cabinet: absurdKickCab } = generateCabinetFromDrawingItem(
  { ...k01, toeKickHeightMm: 1000 },
  "imp-mm-fields",
  DEFAULT_SETTINGS,
  [],
);
assert.equal(absurdKickCab.kickHeight, 300);
assert.equal(absurdKickCab.rows.reduce((sum, row) => sum + row.h, 0), 570);
const { cabinet: shortCab } = generateCabinetFromDrawingItem(
  { ...k01, heightMm: 200, toeKickHeightMm: 300, drawerCount: 0, drawerHeightsMm: undefined },
  "imp-mm-fields",
  DEFAULT_SETTINGS,
  [],
);
assert.equal(shortCab.kickHeight, 120);
assert.equal(shortCab.rows.reduce((sum, row) => sum + row.h, 0), 80);

// Elevated cabinets never get a toe kick (C12 arched niche at 870mm).
const { cabinet: k03Cab } = generateCabinetFromDrawingItem(k03, "imp-mm-fields", DEFAULT_SETTINGS, []);
assert.equal(k03Cab.hasToeKick, false);
assert.equal(k03Cab.kickHeight, 0);
assert.equal(k03Cab.rows.reduce((sum, row) => sum + row.h, 0), 2480);

// 15. Regression: re-importing a Damo result for the same page replaces
// that page's cabinets instead of doubling them (live bug: 40 -> 80).
const makeMapPage = () =>
  normalizeAiAnalysisResult({
    pageId: "pg-map",
    pageIndex: 0,
    viewKind: "elevation",
    defaultWallLabel: "A1 Tall Wall",
    detectedUnit: "cm",
    rawCabinets: Array.from({ length: 40 }, (_, i) => ({
      drawingId: `C${String(i + 1).padStart(2, "0")}`,
      name: `Cabinet ${i + 1}`,
      cabinetType: "base",
      width: 60, height: 87, depth: 60, unit: "cm",
      wallLabel: "A1 Tall Wall", orderIndex: i,
      xPositionMm: i * 600, elevationMm: 0, stackLevel: 0,
      isUpper: false, hasToeKick: true, toeKickHeightMm: 100,
      drawerCount: 0, shelfCount: 1, dividerCount: 0, doorKind: "single",
      confidence: 0.95, box: { x: 0.05, y: 0.6, w: 0.02, h: 0.3 },
    })),
    rawChains: [],
  }).cabinets;
const otherPageItems = normalizeAiAnalysisResult({
  pageId: "pg-other",
  pageIndex: 1,
  viewKind: "elevation",
  defaultWallLabel: "B1 Glass Cabinet",
  detectedUnit: "cm",
  rawCabinets: [
    {
      drawingId: "G01", name: "Glass Cabinet", cabinetType: "tall",
      width: 60, height: 325, depth: 40, unit: "cm",
      wallLabel: "B1 Glass Cabinet", orderIndex: 0,
      isUpper: false, hasToeKick: true, toeKickHeightMm: 100,
      drawerCount: 0, shelfCount: 4, dividerCount: 0, doorKind: "glass",
      confidence: 0.95, box: { x: 0.1, y: 0.1, w: 0.1, h: 0.8 },
    },
  ],
  rawChains: [],
}).cabinets;

// First import: 40 map cabinets + 1 other-page cabinet.
let mapState = replacePageDrawingCabinets(otherPageItems, "pg-map", makeMapPage());
assert.equal(mapState.length, 41);
// Simulate generation + the old stored bad kick on the first cabinet.
mapState = mapState.map((item) =>
  item.drawingId === "C01"
    ? { ...item, generatedCabinetId: "cab-c01", status: "generated" as const, toeKickHeightMm: 1000 }
    : item,
);
// Second import of the same result: count must NOT grow to 81.
mapState = replacePageDrawingCabinets(mapState, "pg-map", makeMapPage());
assert.equal(mapState.length, 41);
assert.equal(mapState.filter((c) => c.sourceRefs.some((r) => r.pageId === "pg-map")).length, 40);
const reimportedC01 = mapState.find((c) => c.drawingId === "C01")!;
assert.equal(reimportedC01.generatedCabinetId, "cab-c01"); // link preserved by drawingId
assert.equal(reimportedC01.status, "generated"); // generated status preserved
assert.equal(reimportedC01.toeKickHeightMm, 100); // corrected kick wins over stored 1000
// Other page's item is kept untouched (same object).
assert.equal(mapState.find((c) => c.drawingId === "G01"), otherPageItems[0]);
// Third import still stable.
mapState = replacePageDrawingCabinets(mapState, "pg-map", makeMapPage());
assert.equal(mapState.length, 41);


// 16. Front splits from the drawing: oven tower, pantry, fridge, door pairs
const frontSplitItems = normalizeAiAnalysisResult({
  pageId: "pg-fronts",
  pageIndex: 0,
  viewKind: "elevation",
  defaultWallLabel: "A1 Tall Wall",
  detectedUnit: "cm",
  rawCabinets: [
    {
      drawingId: "C03", name: "Oven & microwave tower — 60 wide", cabinetType: "tall",
      width: 60, height: 204, depth: 60, unit: "cm",
      wallLabel: "A1 Tall Wall", orderIndex: 0, xPosition: 210, elevation: 0, stackLevel: 0,
      isUpper: false, hasToeKick: true, toeKickHeightMm: 100,
      drawerCount: 1, shelfCount: 0, dividerCount: 0, doorKind: "single",
      applianceNote: "Microwave + Built-in Oven",
      notes: "INSIDE: drawer below, built-in oven opening approx 60cm high, microwave opening approx 43cm high, FENIX door/flap above approx 57cm.",
      confidence: 0.9, box: { x: 0.1, y: 0.1, w: 0.1, h: 0.8 },
    },
    {
      drawingId: "C02", name: "Pantry cabinet — 60 wide", cabinetType: "tall",
      width: 60, height: 204, depth: 60, unit: "cm",
      wallLabel: "A1 Tall Wall", orderIndex: 1, xPosition: 90, elevation: 0, stackLevel: 0,
      isUpper: false, hasToeKick: true, toeKickHeightMm: 100,
      drawerCount: 3, drawerHeightsMm: [240, 290, 290], shelfCount: 3, dividerCount: 0, doorKind: "single",
      notes: "INSIDE: 3 internal drawers lower, shelves upper, one tall FENIX door front 60x204.",
      confidence: 0.9, box: { x: 0.2, y: 0.1, w: 0.1, h: 0.8 },
    },
    {
      drawingId: "C04", name: "Flush fridge housing — 120 wide", cabinetType: "fridgeHousing",
      width: 120, height: 204, depth: 65, unit: "cm",
      wallLabel: "A1 Tall Wall", orderIndex: 2, xPosition: 270, elevation: 0, stackLevel: 0,
      isUpper: false, hasToeKick: true, toeKickHeightMm: 100,
      drawerCount: 0, shelfCount: 0, dividerCount: 0, doorKind: "double",
      applianceNote: "Fridge",
      notes: "INSIDE: flush fridge, two tall FENIX front panels 60+60.",
      confidence: 0.9, box: { x: 0.3, y: 0.1, w: 0.2, h: 0.8 },
    },
    {
      drawingId: "C24", name: "Base door cabinet — 100 wide", cabinetType: "base",
      width: 100, height: 87, depth: 60, unit: "cm",
      wallLabel: "A2 Window Wall", orderIndex: 0, xPosition: 81, elevation: 0, stackLevel: 0,
      isUpper: false, hasToeKick: true, toeKickHeightMm: 100,
      drawerCount: 0, shelfCount: 1, dividerCount: 0, doorKind: "double",
      confidence: 0.9, box: { x: 0.4, y: 0.6, w: 0.15, h: 0.3 },
    },
    {
      drawingId: "C26", name: "Sink cabinet — 90 wide", cabinetType: "sinkBase",
      width: 90, height: 87, depth: 60, unit: "cm",
      wallLabel: "A2 Window Wall", orderIndex: 1, xPosition: 241, elevation: 0, stackLevel: 0,
      isUpper: false, hasToeKick: true, toeKickHeightMm: 100,
      drawerCount: 0, shelfCount: 0, dividerCount: 0, doorKind: "double",
      applianceNote: "Sink",
      confidence: 0.9, box: { x: 0.5, y: 0.6, w: 0.15, h: 0.3 },
    },
  ],
  rawChains: [],
}).cabinets;
const frontCabs = frontSplitItems.map(
  (item) => generateCabinetFromDrawingItem(item, "imp-fronts", izzatSettings, []).cabinet,
);
const [ovenCab, pantryCab, fridgeCab, doorPairCab, sinkPairCab] = frontCabs;
// Oven tower: drawer 340 + oven 600 + microwave 430 + flap 570 = body 1940,
// drawer front visible MDF, appliance rows open (no door/shelves), flap on top.
assert.deepEqual(ovenCab.rows.map((r) => r.h), [340, 600, 430, 570]);
assert.equal(ovenCab.rows[0].columns[0].drawers.length, 1);
assert.equal(ovenCab.rows[0].columns[0].drawers[0].frontMdf, true);
assert.equal(ovenCab.rows[1].columns[0].door, null);
assert.equal(ovenCab.rows[2].columns[0].door, null);
assert.equal(ovenCab.rows[3].columns[0].door?.type, "single");
assert.equal(ovenCab.depth, 576); // carcass, overall 600 − 19 front − 5 back
assert.equal(ovenCab.methodId ?? null, null);
// Pantry: internal drawer zone = explicit heights sum, one tall full door.
assert.deepEqual(pantryCab.rows.map((r) => r.h), [820, 1120]);
assert.deepEqual(
  pantryCab.rows[0].columns[0].drawers.map((d) => d.frontHeight),
  [240, 290, 290],
);
assert.ok(pantryCab.rows[0].columns[0].drawers.every((d) => !d.frontMdf), "internal drawers");
assert.equal(pantryCab.rows[1].columns[0].door?.full, true, "one tall door front");
assert.equal(pantryCab.rows[1].columns[0].shelves, 3);
// Fridge 60+60 pair, base/sink door pairs.
assert.equal(fridgeCab.rows[0].columns[0].door?.type, "double");
assert.equal(fridgeCab.depth, 626); // 650 overall − 19 − 5
assert.equal(doorPairCab.rows[0].columns[0].door?.type, "double");
assert.equal(sinkPairCab.rows[0].columns[0].door?.type, "double");

// 17. Friendly run names keep room-classification keywords
assert.equal(
  drawingRunDisplayName("A2 Window Wall", frontSplitItems.filter((i) => i.wallLabel === "A2 Window Wall")),
  "A2 Sink Wall — Window Back",
);
assert.equal(
  drawingRunDisplayName("A1 Tall Wall", frontSplitItems.filter((i) => i.wallLabel === "A1 Tall Wall")),
  "A1 Appliance + Pantry Wall (Tall)",
);
assert.equal(drawingRunDisplayName("Island", []), "Island");
assert.equal(drawingRunDisplayName("B1 Glass Cabinet", []), "B1 Glass Cabinet");
assert.equal(drawingRunDisplayName("Wardrobe Wall", []), "Wardrobe Wall");

// 18. Manufacturing-critical guard: unverified dimensions travel to the cabinet
assert.equal(isCriticalDrawingWarning("Depth UNKNOWN: no depth dimension in PDF; value is assumption only - confirm before cutting."), true);
assert.equal(isCriticalDrawingWarning("Depth 40 has NO dimension evidence - UNVERIFIED, do not cut."), true);
assert.equal(isCriticalDrawingWarning("BLOCKED: width not dimensioned."), true);
assert.equal(isCriticalDrawingWarning("No shelf drawn in PDF; shelfCount is assumption - confirm."), false, "shelf assumption alone does not block CNC");
assert.equal(isCriticalDrawingWarning("Glass cabinet: lower glass 130 cm, oak band 39 cm."), false, "material info does not block CNC");
{
  const guardItems = normalizeAiAnalysisResult({
    pageId: "pg-guard", pageIndex: 0, viewKind: "elevation", defaultWallLabel: "A2 Window Wall",
    detectedUnit: "cm",
    rawCabinets: [{
      drawingId: "G01", name: "Base cabinet", cabinetType: "base",
      width: 60, height: 87, depth: 60, unit: "cm", orderIndex: 0,
      drawerCount: 3, shelfCount: 0, thicknessMm: 17, confidence: 0.9,
      warnings: ["Depth UNKNOWN: assumption only - confirm before cutting.", "Shelf count is assumption - confirm."],
      box: { x: 0, y: 0, w: 0.2, h: 0.4 },
    }],
    rawChains: [],
  }).cabinets;
  const { cabinet: guardCab } = generateCabinetFromDrawingItem(guardItems[0], "imp-guard", DEFAULT_SETTINGS, []);
  assert.equal(guardCab.depth, 576, "CAD overall 600 -> carcass 576 unchanged by guard");
  assert.deepEqual(guardCab.drawingRef?.criticalWarnings,
    ["Depth UNKNOWN: assumption only - confirm before cutting."],
    "only the critical warning is carried onto the generated cabinet");
  assert.equal(guardCab.drawingRef?.drawingThicknessMm, 17, "drawing 17mm body carried for flag-only preflight warning");
  assert.equal(guardCab.methodId, null, "method still follows active user");
  // Verified cabinets are not blocked: verification clears the guard.
  const verifiedItem = { ...guardItems[0], status: "verified" as const, verifiedAt: Date.now() };
  assert.deepEqual(criticalDrawingWarnings(verifiedItem), []);
  const { cabinet: verifiedCab } = generateCabinetFromDrawingItem(verifiedItem, "imp-guard", DEFAULT_SETTINGS, []);
  assert.deepEqual(verifiedCab.drawingRef?.criticalWarnings, []);
  // Conflicting depth field status is critical even without warning text.
  assert.ok(criticalDrawingWarnings({ ...guardItems[0], warnings: [], fieldStatus: { ...guardItems[0].fieldStatus, depthMm: "conflicting" } })
    .some((w) => /depth is conflicting/.test(w)));
}

console.log("PASS: drawingImport.test.ts — all AI Drawing Import checks passed.");
