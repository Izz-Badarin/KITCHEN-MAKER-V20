import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, defaultPlyId, makeCabinet, migrateSettings } from "../src/lib/defaults";
import { nestingCsv } from "../src/lib/export";
import { generateCabinetParts, generatePanelParts } from "../src/lib/model";
import { applyLargestPartBottomLeftInPlace, deleteSheetToUnplacedInGroup, grainAxisOnSheet, insertUnplacedPartsIntoGroup, isPolyboardMaterialKey, isSpareToeKickPart, isToeKickPart, layoutIsValid, nestingPartKey, nestingPartsSig, nestingMaterialGroupKey, nestingSettingsSig, nestParts, nestSheetEdgeMargins, NEST_BOTTOM_LEFT_TARGET_MARGIN, NEST_MIN_EDGE_MARGIN_MM, NEST_ORIGIN_EDGE_CLEARANCE, NEST_OTHER_EDGE_CLEARANCE, placedFeaturePoint, QARNAWI_SPARE_METHOD_ID, renestSingleSheetInGroup, resolveQarnawiGroupNestMode, runNesting, serializeQarnawiGroupNestRules, type NestRunProgress } from "../src/lib/nesting";
import type { Part, Settings } from "../src/types";

const settings: Settings = {
  ...DEFAULT_SETTINGS,
  sheetW: 2440,
  sheetH: 1220,
  sheetMargin: 4.1,
  partClearance: 4.1,
  maxSheets: 10,
  nestDirection: "X",
  spareKickFillEnabled: false,
};

function part(name: string, w: number, h: number, noRotate = false): Part {
  return {
    cabId: "nest-regression",
    cabName: "Nesting regression",
    name,
    w,
    h,
    qty: 1,
    material: "plywood",
    thickness: 16.5,
    band: {},
    holes: [],
    grooves: [],
    shape: "rect",
    outline: [],
    grain: false,
    noRotate,
    note: "",
  };
}

function withBackgroundTimerThrottle<T>(run: () => Promise<T>): Promise<T> {
  const originalSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = new Proxy(originalSetTimeout, {
    apply(target, thisArg, args) {
      args[1] = Math.max(Number(args[1]) || 0, 100);
      return Reflect.apply(target, thisArg, args);
    },
  });
  return run().finally(() => {
    globalThis.setTimeout = originalSetTimeout;
  });
}

assert.equal(nestingPartKey(part("Shelf", 600, 400)), nestingPartKey(part("Shelf", 600, 400)), "the same cabinet part has a stable locator key");
assert.notEqual(nestingPartKey(part("Shelf", 600, 400)), nestingPartKey({ ...part("Shelf", 600, 400), cabId: "another-cabinet" }), "identical part names in different cabinets remain distinguishable");
const defaultPlywoodCabinet = makeCabinet("base", 600, 720, 560, "Default plywood cabinet");
const defaultPlywoodPart = generateCabinetParts(defaultPlywoodCabinet, settings).find((candidate) => candidate.name === "Side panel L");
assert.ok(defaultPlywoodPart, "default-plywood cabinet part exists");
const defaultPlywoodRawPart = generatePanelParts([{
  id: "raw-default-plywood",
  name: "Added plywood panel",
  w: 400,
  h: 300,
  thk: settings.bodyThk,
  material: "plywood",
  matId: null,
}], settings)[0];
assert.equal(defaultPlywoodRawPart.matId, defaultPlyId(settings), "added panel with default plywood resolves to the same material id as cabinet parts");
const legacyDefaultPlywoodPart = { ...defaultPlywoodRawPart, cabId: "panel:legacy-default", matId: undefined };
assert.equal(
  nestingMaterialGroupKey(legacyDefaultPlywoodPart, settings),
  nestingMaterialGroupKey(defaultPlywoodPart, settings),
  "legacy added panels without a material id resolve to the active default plywood nesting group",
);
const mixedDefaultPlywoodGroup = nestParts([defaultPlywoodPart, defaultPlywoodRawPart], settings);
assert.equal(mixedDefaultPlywoodGroup.length, 1, "same default plywood and thickness from cabinets and added panels share one nesting group");
assert.equal(
  mixedDefaultPlywoodGroup[0].sheets.reduce((count, sheet) => count + sheet.placed.length, 0),
  2,
  "added default-plywood panel is nested alongside a cabinet part",
);
const legacyMixedDefaultPlywoodGroup = nestParts([defaultPlywoodPart, legacyDefaultPlywoodPart], settings);
assert.equal(legacyMixedDefaultPlywoodGroup.length, 1, "legacy added default-plywood panels share the active default material nesting group");
assert.equal(legacyMixedDefaultPlywoodGroup[0].partCount, 2, "legacy default panel is included in the cabinet's default-plywood nest");

const featurePart: Part = {
  ...part("Drawer side", 600, 400),
  holes: [{ x: 25, y: 30, dia: 5, depth: 12, kind: "slide" }],
  grooves: [
    { x1: 20, y1: 35, x2: 580, y2: 35, width: 8, kind: "drawer" },
    { x1: 100, y1: 0, x2: 100, y2: 400, width: 6, kind: "slot" },
  ],
  cutouts: [{ id: "drawer-access", shape: "circle", x: 300, y: 200, diameter: 40 }],
  grain: true,
};
const featureSheet = nestParts([featurePart], settings)[0].sheets[0];
assert.deepEqual(featureSheet.placed[0].part, featurePart, "nesting preserves drawer holes, grooves, and cutouts for CNC output");
const featurePlacement = featureSheet.placed[0];
// normalizeSheetDrawerGrooves flips drawer sides whose groove faces visual bottom 180° in place
// so the bottom groove faces the sheet's visual top edge.
assert.equal(featurePlacement.rotDeg, 180,
  "drawer side with bottom groove is normalized 180° so its groove faces the visual top edge");
assert.deepEqual(placedFeaturePoint(featurePlacement, 25, 30), [featurePart.w - 25, 30],
  "normalized 180° drawer side maps model bottom-left features to the sheet's top-right edge");
const unrotatedFeaturePlacement = { ...featurePlacement, rotDeg: 0 as const, rotated: false };
assert.deepEqual(placedFeaturePoint(unrotatedFeaturePlacement, 25, 30), [25, featurePart.h - 30],
  "unrotated feature coordinates map from model bottom-left to the sheet's top-down view");
const rotatedFeaturePlacement = { ...featurePlacement, w: featurePart.h, h: featurePart.w, rotated: true, rotDeg: 90 as const };
assert.deepEqual(placedFeaturePoint(rotatedFeaturePlacement, 25, 30), [30, 25],
  "rotated feature coordinates map consistently into the rotated part's sheet bounds");
assert.deepEqual(placedFeaturePoint(unrotatedFeaturePlacement, 20, 35), [20, featurePart.h - 35],
  "linear slot endpoints use the same bottom-left to top-down coordinate transform as holes");
assert.deepEqual(placedFeaturePoint(unrotatedFeaturePlacement, 100, 400), [100, 0],
  "full-height linear slots map their upper endpoint to the top edge of the Nesting preview");
assert.ok(featureSheet.offcuts.length > 0, "nesting reports reusable full-size rectangular offcuts");
for (const offcut of featureSheet.offcuts) {
  assert.ok(offcut.w >= settings.minOffcut && offcut.h >= settings.minOffcut, "saved offcuts meet the configured minimum dimensions");
  assert.ok(offcut.x + offcut.w + settings.sheetMargin <= featureSheet.sheetW + 0.01, "offcuts stay within the physical sheet width");
  assert.ok(offcut.y + offcut.h + settings.sheetMargin <= featureSheet.sheetH + 0.01, "offcuts stay within the physical sheet height");
  assert.ok(featureSheet.placed.every((placed) =>
    offcut.x + offcut.w <= placed.x || placed.x + placed.w <= offcut.x ||
    offcut.y + offcut.h <= placed.y || placed.y + placed.h <= offcut.y,
  ), "each reported offcut is a non-overlapping rectangular stock region");
}

// Six cut rectangles read from OptiNest1/NestingMap20.dxf. The reference
// layout used 4.1 mm edge gaps; CNC nesting reserves 25 mm on one origin-side edge.
const referenceBatch = [
  ...Array.from({ length: 4 }, (_, i) => part(`575x847-${i + 1}`, 575, 847)),
  ...Array.from({ length: 2 }, (_, i) => part(`585x616.5-${i + 1}`, 585, 616.5)),
];
const referenceLayout = nestParts(referenceBatch, settings)[0];
assert.ok(referenceLayout, "reference batch produces a material group");
assert.equal(referenceLayout.unplaced, 0, "all reference parts are placed within the configured sheet limit");
assert.equal(referenceLayout.sheets.reduce((count, sheet) => count + sheet.placed.length, 0), referenceBatch.length, "all reference parts appear on the output sheets");
const physicalReferenceSheets = referenceLayout.sheets.map((sheet) => ({
  ...sheet,
  placed: sheet.placed.map((placed) => ({ ...placed, x: placed.x + settings.sheetMargin, y: placed.y + settings.sheetMargin })),
}));
assert.ok(
  layoutIsValid(physicalReferenceSheets, settings.sheetW, settings.sheetH),
  "reference batch stays inside the physical sheet",
);
for (const sheet of physicalReferenceSheets) {
  for (let i = 0; i < sheet.placed.length; i++) {
    const placed = sheet.placed[i];
    assert.ok(placed.x >= NEST_OTHER_EDGE_CLEARANCE, "parts keep at least 4mm clearance from left edge");
    assert.ok(placed.y >= NEST_OTHER_EDGE_CLEARANCE, "parts keep at least 4mm clearance from bottom edge");
    assert.ok(settings.sheetW - placed.x - placed.w >= NEST_OTHER_EDGE_CLEARANCE, "parts preserve the opposite X edge clearance");
    assert.ok(settings.sheetH - placed.y - placed.h >= NEST_OTHER_EDGE_CLEARANCE, "parts preserve the opposite Y edge clearance");
    for (let j = i + 1; j < sheet.placed.length; j++) {
      const a = placed;
      const b = sheet.placed[j];
      const gapX = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w), 0);
      const gapY = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h), 0);
      assert.ok(
        gapX + 0.01 >= settings.partClearance || gapY + 0.01 >= settings.partClearance,
        `${a.part.name} and ${b.part.name} retain ${settings.partClearance} mm cutter clearance`,
      );
    }
  }
}

const sheet12Parts = [
  part("Sheet 12 panel 1", 495, 592),
  ...Array.from({ length: 2 }, (_, i) => part(`Sheet 12 shelf ${i + 1}`, 666.5, 290)),
  ...Array.from({ length: 4 }, (_, i) => part(`Sheet 12 side ${i + 1}`, 650, 295)),
  part("Sheet 12 panel 2", 495, 342),
  ...Array.from({ length: 3 }, (_, i) => part(`Sheet 12 drawer back ${i + 1}`, 580, 183)),
  part("Sheet 12 narrow back 1", 183, 480),
  part("Sheet 12 narrow back 2", 580, 68),
];
const sheet12Layout = nestParts(sheet12Parts, settings)[0];
assert.equal(sheet12Layout.unplaced, 0, "all Sheet 12 reference parts fit");
assert.equal(sheet12Layout.sheets.length, 1, "Sheet 12 reference parts remain on one sheet");
assert.equal(sheet12Layout.sheets[0]?.offcuts.length, 1, "the optimizer reports one consolidated rectangular offcut for Sheet 12");
assert.ok(
  (sheet12Layout.sheets[0]?.offcuts[0].w ?? 0) * (sheet12Layout.sheets[0]?.offcuts[0].h ?? 0) >= 300 * 300,
  "the Sheet 12 remnant is a useful rectangle rather than scattered slivers",
);
assert.ok(
  sheet12Layout.sheets[0]?.placed.every((placed) =>
    sheet12Layout.sheets[0]?.offcuts.every((offcut) =>
      offcut.x + offcut.w <= placed.x || placed.x + placed.w <= offcut.x ||
      offcut.y + offcut.h <= placed.y || placed.y + placed.h <= offcut.y,
    ),
  ),
  "the Sheet 12 rectangular offcut does not overlap any placed part",
);

const liveSheet12Parts = [
  part("Sheet 12 shelf", 666.5, 290),
  ...Array.from({ length: 4 }, (_, i) => part(`Sheet 12 side ${i + 1}`, 650, 295)),
  ...Array.from({ length: 3 }, (_, i) => part(`Sheet 12 drawer back ${i + 1}`, 183, 780)),
  part("Sheet 12 short drawer back", 183, 580),
];
const liveSheet12Layout = nestParts(liveSheet12Parts, settings)[0];
assert.equal(liveSheet12Layout.unplaced, 0, "all currently displayed Sheet 12 parts fit");
assert.equal(liveSheet12Layout.sheets.length, 1, "currently displayed Sheet 12 parts remain on one sheet");
const liveSheet12Offcut = liveSheet12Layout.sheets[0]?.offcuts[0];
assert.ok(liveSheet12Offcut, "the current Sheet 12 layout reports a rectangular remnant");
assert.ok(liveSheet12Offcut.w * liveSheet12Offcut.h >= 1_190_000, "remnant-aware multistart search finds a large Sheet 12 offcut (with +10mm X/Y shift)");
assert.ok(
  liveSheet12Layout.sheets[0]?.placed.every((placed) =>
    liveSheet12Offcut.x + liveSheet12Offcut.w <= placed.x || placed.x + placed.w <= liveSheet12Offcut.x ||
    liveSheet12Offcut.y + liveSheet12Offcut.h <= placed.y || placed.y + placed.h <= liveSheet12Offcut.y,
  ),
  "the larger Sheet 12 offcut does not overlap any part",
);

const whiteBoardParts = [
  ["Side panel L", 1520, 300, 1, false],
  ["Side panel R", 1520, 300, 1, false],
  ["Top", 867, 300, 1, true],
  ["Bottom", 867, 300, 1, true],
  ["Shelf R1", 866.5, 295, 6, true],
  ["Side panel L", 1520, 520, 1, false],
  ["Side panel R", 1520, 520, 1, false],
  ["Top", 767, 520, 1, true],
  ["Bottom", 767, 520, 1, true],
  ["Shelf R1", 766.5, 515, 4, true],
  ["Side panel L", 930, 380, 2, false],
  ["Side panel R", 930, 380, 2, false],
  ["Top", 607, 380, 2, true],
  ["Bottom", 607, 380, 2, true],
  ["Shelf R1", 606.5, 375, 8, true],
  ["Side panel L", 2100, 520, 1, false],
  ["Side panel R", 2100, 520, 1, false],
  ["Top", 767, 520, 1, true],
  ["Bottom", 767, 520, 1, true],
  ["Kitchen drawer bottom R1 #1", 495, 692, 1, false],
  ["Kitchen drawer back R1 #1", 183, 680, 1, true],
  ["Kitchen drawer bottom R1 #2", 495, 692, 1, false],
  ["Kitchen drawer back R1 #2", 183, 680, 1, true],
  ["Kitchen drawer bottom R1 #3", 495, 692, 1, false],
  ["Kitchen drawer back R1 #3", 183, 680, 1, true],
  ["Kitchen drawer bottom R1 #4", 495, 692, 1, false],
  ["Kitchen drawer back R1 #4", 183, 680, 1, true],
  ["Kitchen drawer bottom R1 #5", 495, 692, 1, false],
  ["Kitchen drawer back R1 #5", 183, 680, 1, true],
  ["Row section", 767, 520, 1, true],
  ["Shelf R2", 766.5, 515, 2, true],
].map(([name, w, h, qty, noRotate]) => ({
  ...part(String(name), Number(w), Number(h), Boolean(noRotate)),
  qty: Number(qty),
  matId: settings.defaultPlyId,
}));
const whiteBoardLayout = nestParts(whiteBoardParts, settings)[0];
const whiteSettings: Settings = {
  ...settings,
  plyMaterials: [
    ...(settings.plyMaterials ?? []),
    { id: "ply-white", name: "White", color: "#f2f1ed", opacity: 1, solid: true },
  ],
};
const whiteCab = makeCabinet("base", 600, 720, 560, "White solid board");
whiteCab.matId = "ply-white";
const whiteCabinetParts = generateCabinetParts(whiteCab, whiteSettings)
  .filter((generatedPart) => generatedPart.material === "plywood");
assert.ok(whiteCabinetParts.length > 0 && whiteCabinetParts.every((generatedPart) => !generatedPart.grain),
  "white solid Polyboard parts do not inherit a false wood-grain lock");
assert.ok(whiteBoardLayout, "white solid Polyboard parts produce a layout");
assert.equal(whiteBoardLayout.partCount, 51, "white Polyboard regression fixture contains all 51 project parts");
assert.equal(whiteBoardLayout.unplaced, 0, "white Polyboard parts all fit");
assert.equal(whiteBoardLayout.sheets.length, 7, "multi-start packing fits the real 51-part Polyboard job on seven configured sheets");
const grainFreeRotateCheck = nestParts([{ ...part("Solid panel needing rotation", 600, 1400, false), matId: settings.defaultPlyId }], { ...settings, maxSheets: 1 })[0];
assert.equal(grainFreeRotateCheck.unplaced, 0, "grain-free solid Polyboard part rotates to fit on a 2440×1220 sheet");
assert.equal(grainFreeRotateCheck.sheets[0]?.placed[0]?.rotated, true, "white solid Polyboard uses grain-free rotations to fit and close sheet gaps");
for (const sheet of whiteBoardLayout.sheets) {
  const minEdgeAllowed = sheet.minSheetMarginFallback ? NEST_MIN_EDGE_MARGIN_MM - settings.sheetMargin : 0;
  const maxXAllowed = sheet.minSheetMarginFallback
    ? sheet.sheetW - settings.sheetMargin - NEST_MIN_EDGE_MARGIN_MM
    : sheet.sheetW - settings.sheetMargin - NEST_OTHER_EDGE_CLEARANCE;
  const maxYAllowed = sheet.minSheetMarginFallback
    ? sheet.sheetH - settings.sheetMargin - NEST_MIN_EDGE_MARGIN_MM
    : sheet.sheetH - settings.sheetMargin - NEST_OTHER_EDGE_CLEARANCE;
  for (let i = 0; i < sheet.placed.length; i++) {
    const placed = sheet.placed[i];
    assert.ok(placed.x >= minEdgeAllowed - 0.01, "solid-board rotation stays inside configured left edge margin");
    assert.ok(placed.x + placed.w <= maxXAllowed + 0.01, "solid-board rotation stays within the far sheet edge");
    assert.ok(placed.y >= minEdgeAllowed - 0.01 && placed.y + placed.h <= maxYAllowed + 0.01, "solid-board rotation stays within sheet height");
    for (let j = i + 1; j < sheet.placed.length; j++) {
      const other = sheet.placed[j];
      const gapX = Math.max(other.x - (placed.x + placed.w), placed.x - (other.x + other.w), 0);
      const gapY = Math.max(other.y - (placed.y + placed.h), placed.y - (other.y + other.h), 0);
      assert.ok(gapX + 0.01 >= settings.partClearance || gapY + 0.01 >= settings.partClearance,
        "seven-sheet white Polyboard layout preserves cutter clearance");
    }
  }
}

for (const origin of ["bottom-left", "bottom-right", "top-left", "top-right"] as const) {
  for (const nestDirection of ["X", "Y"] as const) {
    const originSettings = {
      ...settings,
      nestDirection,
      cncSimulation: { ...settings.cncSimulation, origin },
    };
    const sheet = nestParts([part(`${origin}-${nestDirection}`, 100, 100)], originSettings)[0].sheets[0];
    const placed = sheet.placed[0];
    const expectedMargins = nestSheetEdgeMargins(settings.sheetMargin, settings.partClearance, origin, nestDirection);
    const left = placed.x + settings.sheetMargin;
    const bottom = placed.y + settings.sheetMargin;
    assert.ok(left >= expectedMargins.left, `${origin} ${nestDirection}: X keeps minimum safe edge clearance`);
    assert.ok(bottom >= expectedMargins.bottom, `${origin} ${nestDirection}: Y keeps minimum safe edge clearance`);
    const minEdgeExpected = Math.max(
      NEST_OTHER_EDGE_CLEARANCE,
      settings.sheetMargin,
      sheet.recommendedCutBitMm === 6 ? 6.01 : 4.01,
    );
    assert.ok(Math.abs(left - 10) < 0.05,
      `${origin} ${nestDirection}: spacious sheet (>65mm L+R margin) sets Left (X) to 10mm (${left})`);
    assert.ok(Math.abs(bottom - 10) < 0.05,
      `${origin} ${nestDirection}: spacious sheet (>65mm B+T margin) sets Bottom (Y) to 10mm (${bottom})`);
  }
}

const lockedParts = [{ ...part("locked-orientation", 700, 1300, true), grain: true }];
const locked = nestParts(lockedParts, { ...settings, maxSheets: 1 })[0];
assert.equal(locked.unplaced, 1, "a noRotate part is not turned to fit the sheet");
const grainPlySettings: Settings = {
  ...settings,
  plyMaterials: [...settings.plyMaterials, { id: "nest-grain-ply", name: "Grain plywood", color: "#b78a58", opacity: 1 }],
};
const lockedGrainSpan = nestParts([{
  ...part("grain-span", 700, 1300, true),
  matId: "nest-grain-ply",
}], { ...grainPlySettings, maxSheets: 1 })[0];
assert.equal(lockedGrainSpan.unplaced, 1, "grain-bearing span parts remain orientation-locked");
const lockedY = nestParts(lockedParts, { ...settings, maxSheets: 1, nestDirection: "Y" })[0];
assert.deepEqual(
  [lockedY.unplacedParts[0]?.w, lockedY.unplacedParts[0]?.h],
  [700, 1300],
  "unplaced part dimensions are restored to the original orientation for Y-direction nesting",
);

const rotatable = nestParts([part("rotatable", 700, 1300)], { ...settings, maxSheets: 1 })[0];
assert.equal(rotatable.unplaced, 0, "an unlocked part can rotate to fit the sheet");
assert.equal(rotatable.sheets[0].placed[0].rotated, true, "rotatable placement records its rotation");

const nearSheetLength = { ...part("near-sheet-length", 100, 2430), qty: 2 };
const nearSheetLengthGroup = nestParts([nearSheetLength], { ...settings, maxSheets: 1 })[0];
assert.equal(nearSheetLengthGroup.unplaced, 0, "long panels fit on one sheet with 4.1mm edge clearance");
assert.equal(nearSheetLengthGroup.sheets.length, 1, "adaptive 10mm margin never adds an extra sheet for near-full panels");
assert.equal(nearSheetLengthGroup.sheets[0]?.placed.length, 2, "both long panels fit on one sheet with configured part clearance");
const nearPhysicalMinY = Math.min(...nearSheetLengthGroup.sheets[0].placed.map((p) => p.y + settings.sheetMargin));
const nearPhysicalMaxX = Math.max(...nearSheetLengthGroup.sheets[0].placed.map((p) => p.x + settings.sheetMargin + p.w));
const nearSheet = nearSheetLengthGroup.sheets[0];
const nearMinEdgeExpected = nearSheet.minSheetMarginFallback && nearSheet.effectiveMarginMm != null
  ? nearSheet.effectiveMarginMm
  : Math.max(
      NEST_OTHER_EDGE_CLEARANCE,
      settings.sheetMargin,
      nearSheet.recommendedCutBitMm === 6 ? 6.01 : 4.01,
    );
assert.ok(Math.abs(nearPhysicalMinY - 10) < 0.05,
  `unconstrained Y axis sets bottom margin to 10mm (${nearPhysicalMinY}) even when X length is tight`);
assert.ok(nearSheetLengthGroup.sheets[0].sheetW - nearPhysicalMaxX >= settings.sheetMargin - 0.01,
  "tight 2430mm axis still preserves >= 4.1mm right edge clearance");
assert.ok(
  layoutIsValid(
    nearSheetLengthGroup.sheets.map((sheet) => ({
      ...sheet,
      placed: sheet.placed.map((placed) => ({
        ...placed,
        x: placed.x + settings.sheetMargin,
        y: placed.y + settings.sheetMargin,
      })),
    })),
    settings.sheetW,
    settings.sheetH,
  ),
  "long panels stay inside physical sheet edges after nesting",
);

assert.equal(grainAxisOnSheet({ grain: true }, false), "X", "unrotated grain follows the part length along sheet X");
assert.equal(grainAxisOnSheet({ grain: true }, true), "Y", "rotated grain follows the part length along sheet Y");
assert.equal(grainAxisOnSheet({ grain: false }, false), "none", "parts without locked grain have no grain axis");
assert.ok(nestingCsv([], settings).includes('"Grain axis on sheet"'), "nesting CSV includes a grain-axis column");

void runNesting(lockedParts, { ...settings, maxSheets: 1 }, () => {}, () => false)
  .then((groups) => {
    assert.equal(groups[0]?.unplaced, 1, "the live async optimizer respects noRotate parts too");
    return runNesting(lockedParts, { ...settings, maxSheets: 1, nestDirection: "Y" }, () => {}, () => false);
  })
  .then((groups) => {
    assert.deepEqual(
      [groups[0]?.unplacedParts[0]?.w, groups[0]?.unplacedParts[0]?.h],
      [700, 1300],
      "live Y-direction nesting restores unplaced part dimensions",
    );
    return runNesting([nearSheetLength], { ...settings, maxSheets: 1 }, () => {}, () => false);
  })
  .then((groups) => {
    assert.equal(groups[0]?.unplaced, 0, "live nesting places 2430mm panels on 1 sheet without spilling");
    assert.equal(groups[0]?.sheets.length, 1, "live nesting keeps 2430mm panels on a single sheet");
    const asyncNearSheet = groups[0].sheets[0];
    const asyncNearBitSafe = asyncNearSheet.recommendedCutBitMm ? Number((asyncNearSheet.recommendedCutBitMm + 0.01).toFixed(2)) : 0;
    const asyncNearMinEdge = asyncNearSheet.minSheetMarginFallback && asyncNearSheet.effectiveMarginMm != null
      ? asyncNearSheet.effectiveMarginMm
      : Math.max(NEST_OTHER_EDGE_CLEARANCE, asyncNearSheet.effectiveMarginMm ?? settings.sheetMargin, asyncNearBitSafe);
    const asyncNearMinY = Math.min(...asyncNearSheet.placed.map((p) => p.y + settings.sheetMargin));
    assert.ok(Math.abs(asyncNearMinY - 10) < 0.05,
      `live nesting sets Y bottom margin to 10mm (${asyncNearMinY}) on the unconstrained axis`);
    return runNesting([part("async-origin-margin", 100, 100)], settings, () => {}, () => false);
  })
  .then((groups) => {
    const asyncSheet = groups[0]?.sheets[0];
    const asyncPlaced = asyncSheet?.placed[0];
    assert.ok(asyncPlaced && asyncSheet, "the live async optimizer returns a placement");
    assert.ok(Math.abs(asyncPlaced.x + settings.sheetMargin - 10) < 0.05,
      `async nesting sets Left to 10mm (${asyncPlaced.x + settings.sheetMargin}) when L+R margin > 65mm`);
    assert.ok(Math.abs(asyncPlaced.y + settings.sheetMargin - 10) < 0.05,
      `async nesting sets Bottom to 10mm (${asyncPlaced.y + settings.sheetMargin}) when B+T margin > 65mm`);
    const progress: NestRunProgress[] = [];
    return runNesting([part("async-progress", 100, 100)], { ...settings, timeBudget: 5 }, (value) => progress.push(value), () => false)
      .then((progressGroups) => {
        assert.ok(progressGroups[0]?.sheets.length, "live nesting completes and returns sheet layouts");
        assert.ok(progress.some((value) => typeof value.strategyTotal === "number" && typeof value.strategyDone === "number"), "live optimizer reports heuristic progress instead of remaining at Starting");
        assert.equal(progress.at(-1)?.phase, "Done", "live nesting reports completion");
        return runNesting(liveSheet12Parts, { ...settings, timeBudget: 8 }, () => {}, () => false).then((groups) => {
          assert.equal(groups[0]?.sheets.length, 1, "live Sheet 12 nesting preserves the one-sheet layout");
          assert.equal(groups[0]?.sheets[0]?.offcuts.length, 1, "live nesting reports one consolidated Sheet 12 offcut");
          assert.ok(
            (groups[0]?.sheets[0]?.offcuts[0].w ?? 0) * (groups[0]?.sheets[0]?.offcuts[0].h ?? 0) >= 1_180_000,
            "live Sheet 12 auto-6mm nesting preserves the larger rectangular remnant (accounting for 6.01mm kerf/margin)",
          );
          const bit = groups[0]?.sheets[0]?.recommendedCutBitMm;
          if (bit === 4) {
            assert.ok(
              (groups[0]?.sheets[0]?.offcuts[0].w ?? 0) * (groups[0]?.sheets[0]?.offcuts[0].h ?? 0) >= 1_200_000,
              "live Sheet 12 4mm nesting yields >=1.2M mm² remnant",
            );
          }
          const backgroundStarted = Date.now();
          return withBackgroundTimerThrottle(() =>
            runNesting(whiteBoardParts, { ...settings, maxSheets: 50, timeBudget: 20 }, () => {}, () => false),
          ).then((groups) => {
            assert.equal(groups[0]?.sheets.length, 7, "the seven-sheet Polyboard layout is found in a background-throttled tab");
            assert.equal(groups[0]?.unplaced, 0, "background-throttled nesting places every Polyboard part");
            assert.ok(Date.now() - backgroundStarted < 5000, "background timer clamping does not waste the nesting time budget on per-strategy yields");
          });
        });
      })
      .then(() => {
        // Per-material sheet dimensions & per-plywood override
        const perMatSettings: Settings = {
          ...settings,
          sheetW: DEFAULT_SETTINGS.sheetW,
          sheetH: DEFAULT_SETTINGS.sheetH,
          materialSheets: {
            plywood: { w: 1220, h: 2440 },
            back: { w: 1220, h: 2440 },
            mdf: { w: 1830, h: 1220 },
          },
          plyMaterials: [
            ...settings.plyMaterials,
            { id: "custom-ply-size", name: "Large Birch", color: "#d4b483", opacity: 1, sheetW: 3050, sheetH: 1525 },
          ],
        };
        const mdfPart: Part = { ...part("MDF door", 600, 700), material: "mdf", thickness: 18, matId: null };
        const largePlyPart: Part = { ...part("Large Birch side", 2600, 600), matId: "custom-ply-size" };
        const perMatGroups = nestParts([mdfPart, largePlyPart], perMatSettings);
        const mdfGroup = perMatGroups.find((g) => g.material === "mdf");
        const largePlyGroup = perMatGroups.find((g) => g.matId === "custom-ply-size");
        assert.ok(mdfGroup && mdfGroup.sheets[0]?.sheetW === 1830 && mdfGroup.sheets[0]?.sheetH === 1220,
          "MDF group nests using per-material MDF sheet dimensions");
        assert.ok(largePlyGroup && largePlyGroup.unplaced === 0 && largePlyGroup.sheets[0]?.sheetW === 3050 && largePlyGroup.sheets[0]?.sheetH === 1525,
          "custom plywood material uses its per-material sheetW/sheetH override so 2600mm panel fits");

        // Portrait 1220×2440 & 1220×3050 (X = 1220, Y = 2440/3050) + legacy migration
        assert.deepEqual(
          [DEFAULT_SETTINGS.sheetW, DEFAULT_SETTINGS.sheetH],
          [1220, 2440],
          "default stock sheet places 1220 on X and 2440 on Y",
        );
        const migratedPortrait = migrateSettings({
          sheetW: 2440,
          sheetH: 1220,
          mdfSheet: "3050x1220",
          materialSheets: {
            plywood: { w: 2440, h: 1220 },
            back: { w: 2440, h: 1220 },
            mdf: { w: 3050, h: 1220 },
          },
        });
        assert.equal(migratedPortrait.mdfSheet, "1220x3050", "legacy 3050x1220 MDF mode migrates to 1220x3050");
        assert.deepEqual(migratedPortrait.materialSheets?.plywood, { w: 1220, h: 2440 }, "legacy 2440×1220 plywood migrates to 1220×2440");
        assert.deepEqual(migratedPortrait.materialSheets?.mdf, { w: 1220, h: 3050 }, "legacy 3050×1220 MDF migrates to 1220×3050");

        const tallGrainDoor: Part = {
          ...part("Tall Oak Door", 2500, 597, true),
          material: "mdf",
          thickness: 19,
          grain: true,
        };
        const portraitMdfGroup = nestParts([tallGrainDoor], { ...DEFAULT_SETTINGS, mdfSheet: "auto" })[0];
        assert.equal(portraitMdfGroup?.unplaced, 0, "grain-locked 2500mm tall door nests cleanly on 1220×3050 portrait sheet");
        assert.equal(portraitMdfGroup?.sheets[0]?.sheetW, 1220, "portrait tall MDF sheet width on X is 1220mm");
        assert.equal(portraitMdfGroup?.sheets[0]?.sheetH, 3050, "portrait tall MDF sheet height on Y is 3050mm");
        const tallDoorPlaced = portraitMdfGroup?.sheets[0]?.placed[0];
        assert.ok(tallDoorPlaced && tallDoorPlaced.rotated && tallDoorPlaced.w === 597 && tallDoorPlaced.h === 2500,
          "grain-locked tall door runs along the 3050mm Y axis");
        assert.equal(grainAxisOnSheet(tallDoorPlaced.part, tallDoorPlaced.rotated), "Y",
          "grainAxisOnSheet reports Y when grain runs along 1220×3050 board height");

        // Saved offcut library pre-packing
        const offcutSettings: Settings = {
          ...settings,
          useSavedOffcuts: true,
          offcutLibrary: [
            { id: "rem-1", material: "plywood", matId: settings.defaultPlyId, thickness: 16.5, w: 700, h: 500, qty: 1, note: "Shop rack A" },
          ],
        };
        const smallOffcutParts = [
          part("Door A", 500, 350),
          part("Large Panel B", 900, 600),
        ];
        const offcutGroup = nestParts(smallOffcutParts, offcutSettings)[0];
        assert.equal(offcutGroup.unplaced, 0, "parts pack across saved offcut and full stock sheet without unplaced parts");
        assert.equal(offcutGroup.sheets[0]?.isOffcut, true, "first sheet uses the matching saved offcut");
        assert.equal(offcutGroup.sheets[0]?.offcutId, "rem-1", "saved offcut sheet preserves source offcutId");
        assert.deepEqual([offcutGroup.sheets[0]?.sheetW, offcutGroup.sheets[0]?.sheetH], [700, 500],
          "saved offcut sheet reports exact offcut dimensions");
        assert.equal(offcutGroup.sheets[1]?.isOffcut ?? false, false, "overflow part moves onto a standard full stock sheet");

        // Adaptive per-sheet 10mm Bottom & Left margin tests (strict zero extra sheets)
        const stdSettings: Settings = { ...DEFAULT_SETTINGS, maxSheets: 10, spareKickFillEnabled: false };
        // 1. Tight sheet (1210 x 2430 on 1220 x 2440) MUST stay on 1 sheet with >= 4.1mm clearances
        const fullTightGroup = nestParts([part("Full Tight", 1210, 2430)], stdSettings)[0];
        assert.equal(fullTightGroup.unplaced, 0, "full tight 1210x2430 panel fits");
        assert.equal(fullTightGroup.sheets.length, 1, "tight panel never triggers a second sheet for 10mm margins");
        const tightPlaced = fullTightGroup.sheets[0].placed[0];
        assert.ok(tightPlaced.x + stdSettings.sheetMargin >= stdSettings.sheetMargin - 0.01 &&
          tightPlaced.y + stdSettings.sheetMargin >= stdSettings.sheetMargin - 0.01,
          "tight sheet preserves minimum safe bottom/left clearance");
        assert.ok(1220 - (tightPlaced.x + stdSettings.sheetMargin + tightPlaced.w) >= stdSettings.sheetMargin - 0.01 &&
          2440 - (tightPlaced.y + stdSettings.sheetMargin + tightPlaced.h) >= stdSettings.sheetMargin - 0.01,
          "tight sheet preserves >= 4.1mm top and right clearance");

        // 2. Mixed multi-sheet batch: tight Sheet 1 stays valid at >=4.1mm, spacious Sheet 2 gets full 10mm Bottom & Left
        const mixedGroup = nestParts([
          part("Tight First", 1210, 2430),
          part("Spacious Second", 500, 600),
        ], stdSettings)[0];
        assert.equal(mixedGroup.sheets.length, 2, "tight+spacious batch uses exactly 2 sheets");
        const sheetWithSmallPart = mixedGroup.sheets.find((s) => s.placed.some((p) => p.part.name === "Spacious Second"));
        assert.ok(sheetWithSmallPart, "spacious sheet exists in the 2-sheet batch");
        assert.ok(Math.abs((sheetWithSmallPart.placed[0].x + stdSettings.sheetMargin) - 10) < 0.05,
          "spacious sheet sets Left margin to 10mm independently of tight sheet");
        assert.ok(Math.abs((sheetWithSmallPart.placed[0].y + stdSettings.sheetMargin) - 10) < 0.05,
          "spacious sheet sets Bottom margin to 10mm independently of tight sheet");

        // 3. Single-axis tight sheet (1210 x 500 on 1220 x 2440): Bottom = 10mm (>65mm), X centered (5/5 <=65mm)
        const singleAxisGroup = nestParts([part("Wide Short", 1210, 500)], stdSettings)[0];
        assert.equal(singleAxisGroup.sheets.length, 1, "single-axis tight panel stays on 1 sheet");
        const saSheet = singleAxisGroup.sheets[0];
        const saPlaced = saSheet.placed[0];
        assert.ok(Math.abs((saPlaced.y + stdSettings.sheetMargin) - 10) < 0.05,
          "unconstrained Bottom edge is set to 10mm");
        assert.ok(1220 - (saPlaced.x + stdSettings.sheetMargin + saPlaced.w) >= stdSettings.sheetMargin - 0.01,
          "constrained Right edge preserves >= 4.1mm clearance");

        // 4. Single-sheet repack unlocks 10mm Bottom & Left on a tight arrangement that fits inside [10..W-4.1]x[10..H-4.1]
        const repackGroup = nestParts([
          part("Block A", 1204, 1200),
          part("Block B", 1204, 1200),
        ], stdSettings)[0];
        assert.equal(repackGroup.sheets.length, 1, "two 1204x1200 blocks pack onto 1 sheet");
        const repackMinX = Math.min(...repackGroup.sheets[0].placed.map((p) => p.x + stdSettings.sheetMargin));
        const repackMinY = Math.min(...repackGroup.sheets[0].placed.map((p) => p.y + stdSettings.sheetMargin));
        const repackMaxX = Math.max(...repackGroup.sheets[0].placed.map((p) => p.x + stdSettings.sheetMargin + p.w));
        const repackMaxY = Math.max(...repackGroup.sheets[0].placed.map((p) => p.y + stdSettings.sheetMargin + p.h));
        assert.ok(repackMinX >= 4.1 - 0.01 && repackMinY >= 4.1 - 0.01,
          "centered full sheet strictly keeps >= 4.1mm Bottom & Left clearance");
        assert.ok(1220 - repackMaxX >= 4.1 - 0.01 && 2440 - repackMaxY >= 4.1 - 0.01,
          "centered full sheet strictly keeps >= 4.1mm Top & Right clearance");
        assert.ok(Math.abs(repackMinX - (1220 - repackMaxX)) <= 0.1,
          "centered full sheet equalizes Left & Right margins");
        assert.ok(Math.abs(repackMinY - (2440 - repackMaxY)) <= 0.1,
          "centered full sheet equalizes Bottom & Top margins");

        // ---- Smart Toe-Kick Sheet Cap regression tests ----
        assert.equal(isToeKickPart({ cabId: "c1", name: "Toe kick front" }), true, "detects cabinet toe kick front");
        assert.equal(isToeKickPart({ cabId: "c1", name: "Toe kick side" }), true, "detects cabinet toe kick side");
        assert.equal(isToeKickPart({ cabId: "room:plinth:run-1", name: "Continuous Plinth Fascia (run-1)" }), true, "detects continuous room plinth");
        assert.equal(isToeKickPart({ cabId: "room:plinth:x", name: "Custom strip" }), true, "detects room:plinth:* cabId regardless of name");
        assert.equal(isToeKickPart({ cabId: "c1", name: "Left side" }), false, "does not misclassify main cabinet panel");
        assert.equal(DEFAULT_SETTINGS.kickFitExistingSheets, true, "Fit Toe Kicks defaults to ON");

        // Main panel leaves a 1210 × 210mm pocket on a 1220 × 2440 sheet (usable ≈ 1211.8 × 2431.8)
        // Toe kicks: two 590×100 + one 800×100 + one 1150×180 continuous plinth -> overflow when forced
        const capSettings: Settings = { ...DEFAULT_SETTINGS, sheetW: 1220, sheetH: 2440, sheetMargin: 4.1, partClearance: 6.01, maxSheets: 10, kickInNesting: true, spareKickFillEnabled: false };
        const capMain = part("Main Body Panel", 1210, 2210);
        const capKickA: Part = { ...part("Toe kick front", 800, 100), cabId: "cab-1", cabName: "B1" };
        const capKickB: Part = { ...part("Toe kick side", 590, 100), cabId: "cab-1", cabName: "B1" };
        const capKickC: Part = { ...part("Toe kick side", 590, 100), cabId: "cab-2", cabName: "B2" };
        const capPlinth: Part = { ...part("Continuous Plinth Fascia (run-1)", 1150, 180), cabId: "room:plinth:run-1", cabName: "Room Elements" };
        const capPool = [capMain, capKickA, capKickB, capKickC, capPlinth];

        // Baseline (no toe kicks) establishes the locked sheet count N = 1
        const baselineNoKickGroup = nestParts([capMain], { ...capSettings, kickInNesting: false })[0];
        assert.equal(baselineNoKickGroup.sheets.length, 1, "baseline no-toe-kick nest uses 1 sheet");

        // Even with legacy kickFitExistingSheets: false, toe kicks NEVER open a new sheet (stays locked at N = 1)
        const legacyFalseGroup = nestParts(capPool, { ...capSettings, kickFitExistingSheets: false })[0];
        assert.equal(legacyFalseGroup.sheets.length, baselineNoKickGroup.sheets.length, "legacy kickFitExistingSheets: false must still lock to baseline sheet count");
        assert.ok((legacyFalseGroup.deferredParts?.length ?? 0) > 0, "leftover toe kicks are listed in deferredParts even with legacy kickFitExistingSheets: false");
        assert.equal(legacyFalseGroup.unplaced, 0, "deferred toe kicks are never reported as blocking unplaced errors");

        // With Fit Toe Kicks ON (and omitted/default undefined), cap to 1 sheet, maximize packed toe-kick area, defer leftovers
        const cappedGroup = nestParts(capPool, { ...capSettings, kickFitExistingSheets: true })[0];
        assert.equal(cappedGroup.sheets.length, 1, "Fit Toe Kicks ON caps layout to the 1 main-part sheet");
        assert.equal(cappedGroup.unplaced, 0, "deferred toe kicks are never reported as unplaced errors");
        assert.equal(cappedGroup.unplacedParts.length, 0, "unplacedParts remains empty when toe kicks are cleanly deferred");
        assert.ok((cappedGroup.deferredParts?.length ?? 0) > 0, "leftover toe kicks are listed in deferredParts");
        assert.equal(cappedGroup.kickCapSheetsSaved, 1, "records exactly 1 sheet saved");
        assert.ok(cappedGroup.sheets[0].placed.some((p) => p.part.name === "Main Body Panel"), "main panel is guaranteed placed");
        assert.ok(
          cappedGroup.sheets[0].placed.some((p) => p.part.name === "Continuous Plinth Fascia (run-1)"),
          "best-area selection chooses the 1150x180 continuous plinth (207,000 mm²) over smaller strips",
        );
        // Check default undefined behaves identically to true
        const defaultCapGroup = nestParts(capPool, { ...capSettings, kickFitExistingSheets: undefined })[0];
        assert.equal(defaultCapGroup.sheets.length, 1, "undefined kickFitExistingSheets defaults to ON");
        assert.ok((defaultCapGroup.deferredParts?.length ?? 0) > 0, "default undefined also tracks deferred toe kicks");

        // Verify toe-kick-only group opens 0 sheets and lists every toe kick in Skipped Toe Kicks (deferredParts)
        const kickOnlyGroup = nestParts([capKickA, capKickB, capPlinth], { ...capSettings, sheetW: 1200, sheetH: 250, kickFitExistingSheets: true })[0];
        assert.equal(kickOnlyGroup.sheets.length, 0, "toe-kick-only group must never open a sheet");
        assert.equal(kickOnlyGroup.unplaced, 0, "skipped toe-kick-only group reports zero blocking unplaced errors");
        assert.equal(kickOnlyGroup.deferredParts?.length ?? 0, 3, "all toe kicks in a kick-only group appear in skipped/deferred list");
        assert.equal(kickOnlyGroup.kickCapSheetsSaved, 1, "records sheet saved for skipped kick-only group");

        // Verify margin protection: a toe kick that only fits by relaxing margin down to 2.5mm must be skipped.
        const marginGuardSettings: Settings = {
          ...DEFAULT_SETTINGS,
          sheetW: 1220,
          sheetH: 2440,
          sheetMargin: 10,
          partClearance: 6.01,
          bitDiameter: 6,
          maxSheets: 10,
          kickInNesting: true,
          kickFitExistingSheets: true,
          spareKickFillEnabled: false,
        };
        const mgMain = part("Cabinet Side Panel", 1190, 2300);
        // Fits vertically inside 2440 - 2*2.5 - 6.01 - 2300 = 128.99mm, but NOT inside 2440 - 2*10 - 6.01 - 2300 = 113.99mm
        const mgKick: Part = { ...part("Toe kick front", 600, 120), cabId: "cab-mg", cabName: "MG1" };
        const mgGroup = nestParts([mgMain, mgKick], marginGuardSettings)[0];
        assert.equal(mgGroup.sheets.length, 1, "margin-guard test stays on 1 main-part sheet");
        assert.equal(mgGroup.unplaced, 0, "margin-guard skipped kick is never a blocking unplaced error");
        assert.equal(mgGroup.deferredParts?.length ?? 0, 1, "toe kick that only fits at 2.5mm margin must be skipped");
        assert.equal(mgGroup.sheets[0].minSheetMarginFallback, undefined, "must never drop to 2.5mm fallback margin for toe kick");

        // Verify async runNesting path matches sync sheet-cap & kick-only skip behavior
        return runNesting(capPool, { ...capSettings, kickFitExistingSheets: true, timeBudget: 4 }, () => {}, () => false).then(async (asyncGroups) => {
          const ag = asyncGroups[0];
          assert.equal(ag.sheets.length, 1, "async runNesting also caps toe kicks to 1 main-part sheet");
          assert.equal(ag.unplaced, 0, "async capped group reports zero unplaced errors");
          assert.ok((ag.deferredParts?.length ?? 0) > 0, "async capped group lists deferred toe kicks");
          assert.equal(ag.kickCapSheetsSaved, 1, "async capped group records 1 sheet saved");
          assert.ok(
            ag.sheets[0].placed.some((p) => p.part.name === "Continuous Plinth Fascia (run-1)"),
            "async best-area selection packs the largest-area continuous plinth",
          );
          const asyncKickOnly = (await runNesting([capKickA, capKickB, capPlinth], { ...capSettings, sheetW: 1200, sheetH: 250, kickFitExistingSheets: true, timeBudget: 2 }, () => {}, () => false))[0];
          assert.equal(asyncKickOnly.sheets.length, 0, "async toe-kick-only group must open 0 sheets");
          assert.equal(asyncKickOnly.deferredParts?.length ?? 0, 3, "async toe-kick-only group skips all 3 kicks");
          // ── Sheet 29 regression: narrow strips blocking both left and right edges must NOT keep the largest panel out of bottom-left ──
          {
            const s29Settings: Settings = {
              ...settings,
              sheetW: 1220,
              sheetH: 2440,
              sheetMargin: 4.1,
              partClearance: 6.01,
              bitDiameter: 6,
              minOffcut: 300,
              nestFrom: "bottom left",
              maxSheets: 1,
              spareKickFillEnabled: false,
            };
            const s29Parts: Part[] = [
              part("Hidden drawer box aux strip 3 R1", 60, 700),
              part("Hidden drawer box aux strip 4 R1", 60, 700),
              part("Side panel R 767x575 #1", 767, 575),
              part("Side panel L 767x575 #2", 767, 575),
              part("Side panel R 767x575 #3", 767, 575),
              part("Side panel R 1200x330", 1200, 330),
              part("Top 757x330", 757, 330),
              part("Top 660x795", 390, 620),
              part("Side panel L 217x400", 400, 217),
              part("Side panel R 767x450", 767, 450),
            ].map((p) => ({ ...p, matId: s29Settings.defaultPlyId }));
            const s29Group = nestParts(s29Parts, s29Settings)[0];
            assert.equal(s29Group.unplaced, 0, "Sheet 29 layout fits all 10 parts on 1 sheet");
            assert.equal(s29Group.sheets.length, 1, "Sheet 29 stays on a single sheet");
            const s29Sheet = s29Group.sheets[0];
            const minXAll = Math.min(...s29Sheet.placed.map((p) => p.x));
            const minYAll = Math.min(...s29Sheet.placed.map((p) => p.y));
            const anchorLarge = s29Sheet.placed.find((p) => p.w * p.h === 767 * 575 && p.x <= minXAll + 0.05 && p.y <= minYAll + 0.05);
            assert.ok(anchorLarge, `largest 767×575 panel anchors directly at bottom-left (${minXAll}, ${minYAll}) instead of thin aux strips`);
            for (let i = 0; i < s29Sheet.placed.length; i++) {
              for (let j = i + 1; j < s29Sheet.placed.length; j++) {
                const a = s29Sheet.placed[i];
                const b = s29Sheet.placed[j];
                const gap = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w), a.y - (b.y + b.h), b.y - (a.y + a.h));
                assert.ok(gap + 0.01 >= 6.01, `Sheet 29 sub-box swap preserves 6.01mm clearance (${gap.toFixed(2)}mm)`);
              }
            }
            // Verify direct applyLargestPartBottomLeftInPlace across all 4 nestFrom corner origins
            const mk = (name: string, x: number, y: number, w: number, h: number, rot = false) => ({
              part: { ...part(name, rot ? h : w, rot ? w : h), matId: s29Settings.defaultPlyId },
              x, y, w, h, rotated: rot,
            });
            for (const nf of ["bottom left", "bottom right", "top left", "top right"] as const) {
              const manualSheet = {
                index: 29,
                sheetW: 1220,
                sheetH: 2440,
                usedArea: 0,
                effectiveGapMm: 6.01,
                offcuts: [],
                placed: [
                  mk("strip3", 10, 10, 60, 700),
                  mk("strip4", 10, 716.01, 60, 700),
                  mk("side1", 76.01, 10, 767, 575),
                  mk("side2", 76.01, 591.01, 767, 575),
                  mk("side3", 76.01, 1172.02, 767, 575),
                  mk("sideR1200", 849.02, 10, 330, 1200, true),
                  mk("top757", 849.02, 1216.01, 330, 757, true),
                  mk("top660", 10, 1753.03, 390, 620),
                  mk("side217", 406.01, 1753.03, 400, 217, true),
                  mk("side767x450", 406.01, 1979.04, 767, 450),
                ],
              };
              const res = applyLargestPartBottomLeftInPlace(manualSheet, s29Settings.sheetMargin, nf, { ...s29Settings, nestFrom: nf });
              assert.equal(res.flipped, true, `Sheet 29 swaps strips away from ${nf} corner`);
              const s1 = manualSheet.placed.find((p) => p.part.name === "side1")!;
              if (nf.includes("right")) {
                assert.ok(Math.abs(s1.x + s1.w - (1220 - 2 * s29Settings.sheetMargin - 10)) < 0.1, `${nf}: largest panel touches right edge`);
              } else {
                assert.ok(Math.abs(s1.x - 10) < 0.1, `${nf}: largest panel touches left edge`);
              }
              if (nf.includes("bottom")) {
                assert.ok(Math.abs(s1.y - 10) < 0.1, `${nf}: largest panel touches bottom edge`);
              } else {
                assert.ok(Math.abs(s1.y + s1.h - (2440 - 2 * s29Settings.sheetMargin - 10)) < 0.1, `${nf}: largest panel touches top edge`);
              }
            }
          }

          // Verify Mohammad 3-mode group nesting (group_strict, group_fill, mix) + cache key + async parity
          {
            const qBase: Settings = {
              ...settings,
              activeMethodId: QARNAWI_SPARE_METHOD_ID,
              sheetW: 2440,
              sheetH: 1220,
              sheetMargin: 10,
              partClearance: 6.01,
              bitDiameter: 6,
              maxSheets: 0,
              grainLock: false,
              kickInNesting: true,
              kickFitExistingSheets: true,
              spareKickFillEnabled: false,
              autoPlaceLargestBottomLeft: false,
            };
            // Default & non-Mohammad resolution
            assert.equal(resolveQarnawiGroupNestMode({ activeMethodId: QARNAWI_SPARE_METHOD_ID }), "group_fill");
            assert.equal(resolveQarnawiGroupNestMode({ activeMethodId: QARNAWI_SPARE_METHOD_ID, qarnawiGroupNestMode: "group_extra" }), "group_extra");
            assert.equal(resolveQarnawiGroupNestMode({ activeMethodId: "other-method", qarnawiGroupNestMode: "group_strict" }), "mix");
            assert.equal(resolveQarnawiGroupNestMode({ activeMethodId: "other-method", qarnawiGroupNestMode: "group_extra" }), "mix");
            assert.equal(isPolyboardMaterialKey("plywood@16.5@def"), true);
            assert.equal(isPolyboardMaterialKey("back@5@def"), false);
            assert.equal(isPolyboardMaterialKey("mdf@18@def"), false);

            // Cache signature distinguishes all 4 modes + per-group rules
            const sigFill = nestingSettingsSig({ ...qBase, qarnawiGroupNestMode: "group_fill" });
            const sigStrict = nestingSettingsSig({ ...qBase, qarnawiGroupNestMode: "group_strict" });
            const sigExtraEmpty = nestingSettingsSig({ ...qBase, qarnawiGroupNestMode: "group_extra", qarnawiGroupNestRules: {} });
            const sigExtraRule = nestingSettingsSig({
              ...qBase,
              qarnawiGroupNestMode: "group_extra",
              qarnawiGroupNestRules: { g2: { fill: "no_fill" } },
            });
            const sigExtraWave = nestingSettingsSig({
              ...qBase,
              qarnawiGroupNestMode: "group_extra",
              qarnawiGroupNestRules: { g2: { fill: "no_fill", extra: true } },
            });
            const sigMix = nestingSettingsSig({ ...qBase, qarnawiGroupNestMode: "mix" });
            assert.notEqual(sigFill, sigStrict, "cache sig differs between group_fill and group_strict");
            assert.notEqual(sigFill, sigMix, "cache sig differs between group_fill and mix");
            assert.notEqual(sigStrict, sigMix, "cache sig differs between group_strict and mix");
            assert.notEqual(sigFill, sigExtraEmpty, "cache sig differs between group_fill and group_extra");
            assert.notEqual(sigExtraEmpty, sigExtraRule, "cache sig changes when a group flips to no_fill");
            assert.notEqual(sigExtraRule, sigExtraWave, "cache sig changes when a group toggles extra wave");
            assert.equal(
              serializeQarnawiGroupNestRules({
                activeMethodId: QARNAWI_SPARE_METHOD_ID,
                qarnawiGroupNestMode: "group_extra",
                qarnawiGroupNestRules: { g1: { fill: "fill", extra: false } },
              }),
              "",
              "default fill/non-extra rule serializes identically to unset",
            );

            const gPart = (name: string, w: number, h: number, groupId: string, groupName: string, extra?: Partial<Part>): Part => ({
              ...part(name, w, h),
              cabId: `cab-${groupId}`,
              cabName: groupName,
              groupId,
              groupName,
              matId: qBase.defaultPlyId,
              ...extra,
            });
            // Group 1 uses roughly 60% of 1 sheet; Group 2 has a small panel (easily fits G1's open pocket) + a larger panel + a toe kick
            const multiGroupParts: Part[] = [
              gPart("G1-Side-A", 1400, 1100, "g1", "Group 1"),
              gPart("G2-Big", 1500, 1100, "g2", "Group 2"),
              gPart("G2-Small", 450, 350, "g2", "Group 2"),
              gPart("Toe kick", 500, 100, "g2", "Group 2", { note: "toe kick" }),
            ];

            // 1) group_strict: Group 1 sheet has ZERO Group 2 parts (not even Group 2's cabinet toe kick); strategy labeled grp-only
            const strictGroups = nestParts(multiGroupParts, { ...qBase, qarnawiGroupNestMode: "group_strict" });
            assert.equal(strictGroups.length, 1);
            assert.ok(strictGroups[0].strategy.includes("grp-only"), `expected grp-only strategy, got ${strictGroups[0].strategy}`);
            const strictG1Sheet = strictGroups[0].sheets.find((s) => s.placed.some((p) => p.part.groupId === "g1"))!;
            assert.ok(strictG1Sheet, "group_strict creates a sheet containing Group 1");
            assert.equal(strictG1Sheet.groupNestRule, "no_fill", "strict sheet stamped as no_fill");
            const strictAnyG2OnG1 = strictG1Sheet.placed.filter((p) => !isSpareToeKickPart(p.part) && p.part.groupId === "g2");
            assert.equal(strictAnyG2OnG1.length, 0, "group_strict blocks ALL Group 2 parts (including toe kicks) from Group 1 sheet");
            const strictG2Sheet = strictGroups[0].sheets.find((s) => s.placed.some((p) => p.part.groupId === "g2"))!;
            assert.ok(strictG2Sheet, "group_strict creates a dedicated sheet for Group 2");
            assert.ok(strictG2Sheet.placed.some((p) => isToeKickPart(p.part) && p.part.groupId === "g2"), "Group 2 toe kick stays on Group 2 sheet");

            // 1b) group_strict STILL allows bonus spare toe-kick filler strips on No Fill sheets
            const strictWithSpare = nestParts(multiGroupParts, {
              ...qBase,
              qarnawiGroupNestMode: "group_strict",
              spareKickFillEnabled: true,
            });
            const spareG1Sheet = strictWithSpare[0].sheets.find((s) => s.placed.some((p) => !isSpareToeKickPart(p.part) && p.part.groupId === "g1"))!;
            assert.ok(spareG1Sheet, "strict+spare creates Group 1 sheet");
            assert.equal(
              spareG1Sheet.placed.filter((p) => !isSpareToeKickPart(p.part) && p.part.groupId === "g2").length,
              0,
              "strict+spare still blocks all Group 2 cabinet parts from Group 1 sheet",
            );
            assert.ok(
              spareG1Sheet.placed.some((p) => isSpareToeKickPart(p.part)),
              "strict+spare still allows spare toe-kick filler strips inside No Fill leftover pockets",
            );

            // 2) group_fill: pulls Group 2's small part into Group 1's leftover pocket; strategy labeled grp-seq
            const fillGroups = nestParts(multiGroupParts, { ...qBase, qarnawiGroupNestMode: "group_fill" });
            assert.equal(fillGroups.length, 1);
            assert.ok(fillGroups[0].strategy.includes("grp-seq"), `expected grp-seq strategy, got ${fillGroups[0].strategy}`);
            const fillG1Sheet = fillGroups[0].sheets.find((s) => s.placed.some((p) => p.part.groupId === "g1"))!;
            assert.ok(
              fillG1Sheet.placed.some((p) => p.part.name === "G2-Small"),
              "group_fill pulls small Group 2 part into Group 1 leftover pocket",
            );

            // 3) mix: bypasses grp-seq / grp-only / grp-extra
            const mixGroups = nestParts(multiGroupParts, { ...qBase, qarnawiGroupNestMode: "mix" });
            assert.equal(mixGroups.length, 1);
            assert.ok(!mixGroups[0].strategy.includes("grp-seq") && !mixGroups[0].strategy.includes("grp-only") && !mixGroups[0].strategy.includes("grp-extra"), `mix uses standard optimizer, got ${mixGroups[0].strategy}`);

            // 4) Non-polyboard materials (veneer back & MDF) ALWAYS mix regardless of group_strict or group_extra
            const nonPlyParts: Part[] = [
              gPart("Back-G1", 1100, 1100, "g1", "Group 1", { material: "back", thickness: 5, matId: undefined }),
              gPart("Back-G2", 1100, 1100, "g2", "Group 2", { material: "back", thickness: 5, matId: undefined }),
              gPart("MDF-G1", 1100, 1100, "g1", "Group 1", { material: "mdf", thickness: 18, matId: undefined }),
              gPart("MDF-G2", 1100, 1100, "g2", "Group 2", { material: "mdf", thickness: 18, matId: undefined }),
            ];
            for (const mode of ["group_strict", "group_fill", "group_extra_fill", "group_extra_no_fill", "group_extra"] as const) {
              const nonPlyGroups = nestParts(nonPlyParts, {
                ...qBase,
                qarnawiGroupNestMode: mode,
                qarnawiGroupNestRules: { g1: { fill: "no_fill" }, g2: { fill: "no_fill", extra: true } },
              });
              for (const ng of nonPlyGroups) {
                assert.equal(ng.sheets.length, 1, `${ng.material} always packs mixed into 1 sheet in ${mode}`);
                assert.ok(
                  !ng.strategy.includes("grp-seq") &&
                    !ng.strategy.includes("grp-only") &&
                    !ng.strategy.includes("grp-ext-fill") &&
                    !ng.strategy.includes("grp-ext-nofill") &&
                    !ng.strategy.includes("grp-extra"),
                  `${ng.material} bypasses group strategy in ${mode}, got ${ng.strategy}`,
                );
              }
            }

            // 4b) group_extra_fill & group_extra_no_fill with real custom extra part (`panel:*`)
            const withCustomExtra: Part[] = [
              gPart("G1-Main", 1400, 1100, "g1", "Group 1"),
              gPart("G2-Big", 1500, 1100, "g2", "Group 2"),
              gPart("G2-Small", 400, 300, "g2", "Group 2"),
              {
                ...part("Extra-Strip", 450, 300),
                cabId: "panel:extra-1",
                cabName: "Panel",
                matId: qBase.defaultPlyId,
              },
            ];
            const extFillGroups = nestParts(withCustomExtra, { ...qBase, qarnawiGroupNestMode: "group_extra_fill" });
            assert.ok(extFillGroups[0].strategy.includes("grp-ext-fill"), `expected grp-ext-fill, got ${extFillGroups[0].strategy}`);
            const efG1 = extFillGroups[0].sheets.find((s) => s.groupNestBucketKey === "g1")!;
            assert.ok(efG1.placed.some((p) => p.part.name === "Extra-Strip"), "group_extra_fill pulls extra part into G1 pocket first");
            assert.ok(efG1.placed.some((p) => p.part.name === "G2-Small"), "group_extra_fill also fills remaining pocket from G2");

            const extNoFillGroups = nestParts(withCustomExtra, { ...qBase, qarnawiGroupNestMode: "group_extra_no_fill" });
            assert.ok(extNoFillGroups[0].strategy.includes("grp-ext-nofill"), `expected grp-ext-nofill, got ${extNoFillGroups[0].strategy}`);
            const enfG1 = extNoFillGroups[0].sheets.find((s) => s.groupNestBucketKey === "g1")!;
            const enfG2 = extNoFillGroups[0].sheets.find((s) => s.groupNestBucketKey === "g2")!;
            assert.ok(enfG1.placed.some((p) => p.part.name === "Extra-Strip"), "group_extra_no_fill allows extra part inside G1 pocket");
            assert.equal(
              enfG1.placed.filter((p) => p.part.groupId === "g2").length,
              0,
              "group_extra_no_fill blocks ALL Group 2 parts from Group 1 sheet",
            );
            assert.equal(
              enfG2.placed.filter((p) => p.part.groupId === "g1").length,
              0,
              "group_extra_no_fill blocks ALL Group 1 parts from Group 2 sheet",
            );

            // 5) group_extra: per-group Fill / No Fill with two-way isolation
            const extraParts: Part[] = [
              gPart("G1-Main", 1400, 1100, "g1", "Group 1"),
              gPart("G2-NoFill-Big", 1500, 1100, "g2", "Group 2"),
              gPart("G2-NoFill-Small", 400, 300, "g2", "Group 2"),
              gPart("G3-ExtraFill-Big", 1500, 1100, "g3", "Group 3"),
              gPart("G3-ExtraFill-Small", 400, 300, "g3", "Group 3"),
              gPart("G4-ExtraNoFill-Big", 1500, 1100, "g4", "Group 4"),
              gPart("G4-ExtraNoFill-Small", 400, 300, "g4", "Group 4"),
            ];
            const extraSettings: Settings = {
              ...qBase,
              qarnawiGroupNestMode: "group_extra",
              qarnawiGroupNestRules: {
                g1: { fill: "fill", extra: false },
                g2: { fill: "no_fill", extra: false },
                g3: { fill: "fill", extra: true },
                g4: { fill: "no_fill", extra: true },
              },
            };
            const extraGroups = nestParts(extraParts, extraSettings);
            assert.equal(extraGroups.length, 1);
            assert.ok(extraGroups[0].strategy.includes("grp-extra"), `expected grp-extra strategy, got ${extraGroups[0].strategy}`);
            const exG1 = extraGroups[0].sheets.find((s) => s.groupNestBucketKey === "g1")!;
            const exG2 = extraGroups[0].sheets.find((s) => s.groupNestBucketKey === "g2")!;
            const exG3 = extraGroups[0].sheets.find((s) => s.groupNestBucketKey === "g3")!;
            const exG4 = extraGroups[0].sheets.find((s) => s.groupNestBucketKey === "g4")!;
            assert.ok(exG1 && exG2 && exG3 && exG4, "all 4 groups produce their own sheets");
            assert.equal(exG2.groupNestRule, "no_fill");
            assert.equal(exG3.groupNestRule, "extra_fill");
            assert.equal(exG4.groupNestRule, "extra_no_fill");
            // Two-way isolation: G1 (Fill) pulls G3-ExtraFill-Small, NEVER touches G2 or G4!
            assert.ok(exG1.placed.some((p) => p.part.name === "G3-ExtraFill-Small"), "Fill G1 pulls from Extra Fill G3");
            assert.equal(exG1.placed.filter((p) => p.part.groupId === "g2" || p.part.groupId === "g4").length, 0, "Fill G1 never steals from No Fill G2 or G4");
            // No Fill G2 and G4 sheets contain strictly their own group's parts
            assert.equal(exG2.placed.filter((p) => p.part.groupId !== "g2").length, 0, "No Fill G2 sheet contains only G2 parts");
            assert.equal(exG4.placed.filter((p) => p.part.groupId !== "g4").length, 0, "Extra No Fill G4 sheet contains only G4 parts");
            // Wave order: primary (g1, g2) come before extra (g3, g4)
            assert.ok(exG1.index < exG3.index && exG2.index < exG3.index && exG2.index < exG4.index, "extra waves follow primary waves");

            // 5b) Persistent groupNumber (1..n) controls nesting order even when names sort alphabetically opposite
            const renamedOrderParts: Part[] = [
              gPart("Alpha-Big", 1500, 1100, "g-two", "Alpha", { groupNumber: 2 }),
              gPart("Alpha-Small", 400, 300, "g-two", "Alpha", { groupNumber: 2 }),
              gPart("Zebra-Main", 1400, 1100, "g-one", "Zebra", { groupNumber: 1 }),
            ];
            for (const mode of ["group_fill", "group_strict"] as const) {
              const ordRes = nestParts(renamedOrderParts, { ...qBase, qarnawiGroupNestMode: mode });
              assert.equal(ordRes[0].sheets[0].groupNestBucketKey, "g-one", `${mode}: group #1 (Zebra) MUST nest on Sheet 1 before group #2 (Alpha)`);
              assert.ok(
                ordRes[0].sheets[0].groupNestRuleLabel?.startsWith("#1 Zebra"),
                `${mode}: Sheet 1 rule label should show #1 Zebra, got ${ordRes[0].sheets[0].groupNestRuleLabel}`,
              );
              const secondSheet = ordRes[0].sheets.find((s) => s.groupNestBucketKey === "g-two")!;
              assert.ok(secondSheet && secondSheet.index > ordRes[0].sheets[0].index, `${mode}: group #2 (Alpha) follows group #1`);
            }

            // 5c) Free extra parts fill leftover pockets in ALL group modes (including group_strict & group_extra no_fill),
            //     while group-linked custom panels stay inside their assigned group & update nestingPartsSig.
            const freeVsLinkedParts: Part[] = [
              gPart("G1-Main", 1400, 1100, "g1", "Group 1", { groupNumber: 1 }),
              gPart("G2-Big", 1500, 1100, "g2", "Group 2", { groupNumber: 2 }),
              gPart("G2-Small", 400, 300, "g2", "Group 2", { groupNumber: 2 }),
              {
                ...part("Free-Extra-Small", 450, 300),
                cabId: "panel:free-1",
                cabName: "Panel",
                matId: qBase.defaultPlyId,
              },
              {
                ...part("Linked-G2-Panel", 380, 260),
                cabId: "panel:linked-g2",
                cabName: "Panel",
                groupId: "g2",
                groupName: "Group 2",
                groupNumber: 2,
                matId: qBase.defaultPlyId,
              },
            ];
            for (const mode of ["group_strict", "group_fill", "group_extra_fill", "group_extra_no_fill", "group_extra"] as const) {
              const resAll = nestParts(freeVsLinkedParts, {
                ...qBase,
                qarnawiGroupNestMode: mode,
                qarnawiGroupNestRules: { g1: { fill: "no_fill" }, g2: { fill: "no_fill" } },
              });
              const g1Sheet = resAll[0].sheets.find((s) => s.groupNestBucketKey === "g1")!;
              assert.ok(g1Sheet, `${mode}: produces G1 sheet`);
              assert.ok(
                g1Sheet.placed.some((p) => p.part.name === "Free-Extra-Small"),
                `${mode}: free extra part fills leftover space on Group 1 sheet`,
              );
              if (mode === "group_strict" || mode === "group_extra_no_fill" || mode === "group_extra") {
                assert.equal(
                  g1Sheet.placed.filter((p) => p.part.groupId === "g2").length,
                  0,
                  `${mode}: blocks BOTH G2 cabinet parts and G2-linked custom panel from G1 sheet`,
                );
                const g2Sheet = resAll[0].sheets.find((s) => s.groupNestBucketKey === "g2")!;
                assert.ok(
                  g2Sheet && g2Sheet.placed.some((p) => p.part.name === "Linked-G2-Panel"),
                  `${mode}: linked custom panel nests inside its assigned Group 2 sheet`,
                );
              }
            }
            const freeSig = nestingPartsSig([{ ...part("X", 300, 200), cabId: "panel:s1", cabName: "Panel" }]);
            const cabSig = nestingPartsSig([{ ...part("X", 300, 200), cabId: "panel:s1", cabName: "Cab 1", linkedCabId: "c1" }]);
            assert.notEqual(freeSig, cabSig, "nestingPartsSig invalidates cache when extra part links to a cabinet");

            // 6) Async parity for group_strict, group_extra, and non-polyboard mixed
            let asyncStrictRes: NestRunProgress | null = null;
            await runNesting(multiGroupParts, { ...qBase, qarnawiGroupNestMode: "group_strict" }, (p) => { asyncStrictRes = p; }, () => false);
            assert.ok(asyncStrictRes && asyncStrictRes.groups.length === 1);
            assert.ok(asyncStrictRes.groups[0].strategy.includes("grp-only"), `async strict strategy=${asyncStrictRes.groups[0].strategy}`);
            const asyncG1Sheet = asyncStrictRes.groups[0].sheets.find((s) => s.placed.some((p) => p.part.groupId === "g1"))!;
            assert.equal(
              asyncG1Sheet.placed.filter((p) => !isSpareToeKickPart(p.part) && p.part.groupId === "g2").length,
              0,
              "async group_strict blocks ALL Group 2 parts (including toe kicks) from Group 1 sheet",
            );

            let asyncExtraRes: NestRunProgress | null = null;
            await runNesting([...extraParts, ...nonPlyParts], extraSettings, (p) => { asyncExtraRes = p; }, () => false);
            assert.ok(asyncExtraRes, "async extra run completes");
            for (const ng of asyncExtraRes.groups) {
              if (ng.material !== "plywood") {
                assert.equal(ng.sheets.length, 1, `async ${ng.material} always mixes into 1 sheet`);
              } else {
                const aG2 = ng.sheets.find((s) => s.groupNestBucketKey === "g2")!;
                const aG4 = ng.sheets.find((s) => s.groupNestBucketKey === "g4")!;
                assert.equal(aG2.placed.filter((p) => p.part.groupId !== "g2").length, 0, "async No Fill G2 stays pure");
                assert.equal(aG4.placed.filter((p) => p.part.groupId !== "g4").length, 0, "async Extra No Fill G4 stays pure");
              }
            }
          }

          // Verify single-sheet re-nest, delete-to-unplaced, and append-only insert without re-nesting from scratch
          {
            const opSettings: Settings = {
              ...settings,
              sheetW: 2440,
              sheetH: 1220,
              sheetMargin: 10,
              partClearance: 6,
              bitDiameter: 6,
              maxSheets: 0,
              grainLock: false,
              spareKickFillEnabled: false,
              kickInNesting: true,
              kickFitExistingSheets: true,
            };
            const spareKick: Part = {
              ...part("Spare Toe Kick", 400, 100),
              cabId: "spare:qarnawi-kick-115",
              note: "spare toe kick",
            };
            const opParts: Part[] = [
              part("S0-BigA", 1100, 900),
              part("S0-SmallB", 450, 350),
              part("S0-SmallC", 420, 300),
              part("S1-BigD", 1400, 1000),
              part("S1-MedE", 800, 500),
              part("S1-MedF", 700, 450),
              part("S2-BigG", 1500, 1000),
              part("S2-SmallH", 400, 300),
              spareKick,
            ];

            const baseGroups = nestParts(opParts, opSettings);
            assert.equal(baseGroups.length, 1);
            const g0 = baseGroups[0];
            assert.ok(g0.sheets.length >= 2, `expected multi-sheet group, got ${g0.sheets.length}`);

            const snapshotCoords = (sheetIdx: number, grp = g0) =>
              grp.sheets[sheetIdx].placed.map((p) => ({
                name: p.part.name,
                x: p.x,
                y: p.y,
                w: p.w,
                h: p.h,
                rotated: p.rotated,
              }));

            // 1) Re-nest single sheet without touching any other sheet
            const targetIdx = 0;
            const otherBefore = g0.sheets.map((_, idx) => (idx === targetIdx ? null : snapshotCoords(idx)));
            const rn0 = renestSingleSheetInGroup(g0, targetIdx, opSettings, 0);
            assert.ok(rn0.variantCount >= 1, "re-nest finds at least 1 valid layout");
            for (let idx = 0; idx < g0.sheets.length; idx++) {
              if (idx === targetIdx) continue;
              assert.deepEqual(
                snapshotCoords(idx, rn0.group),
                otherBefore[idx],
                `re-nest must not modify sheet #${idx + 1}`,
              );
            }
            const realBefore = g0.sheets[targetIdx].placed.filter((p) => p.part.cabId !== "spare:qarnawi-kick-115").length;
            assert.equal(rn0.group.sheets[targetIdx].placed.length, realBefore, "re-nest keeps exact project part count");
            if (rn0.variantCount > 1) {
              const rn1 = renestSingleSheetInGroup(g0, targetIdx, opSettings, 1);
              assert.notDeepEqual(
                snapshotCoords(targetIdx, rn0.group),
                snapshotCoords(targetIdx, rn1.group),
                "re-nest cycles to a distinct layout on next seed",
              );
            }

            // 2) Delete a sheet -> non-spare parts move to unplacedParts with full Part & instanceKey, spare strips dropped, other sheets untouched
            const sheetWithSpare = g0.sheets.findIndex((s) => s.placed.some((p) => p.part.cabId === "spare:qarnawi-kick-115"));
            const delIdx = sheetWithSpare >= 0 ? sheetWithSpare : g0.sheets.length - 1;
            const g0Keyed = {
              ...g0,
              sheets: g0.sheets.map((s, si) => ({
                ...s,
                placed: s.placed.map((p, pi) => ({ ...p, instanceKey: p.instanceKey ?? `k-${si}-${pi}` })),
              })),
            };
            const expectedReturned = g0Keyed.sheets[delIdx].placed.filter((p) => p.part.cabId !== "spare:qarnawi-kick-115").length;
            const keptBefore = g0Keyed.sheets
              .map((_, idx) => idx)
              .filter((idx) => idx !== delIdx)
              .map((idx) => snapshotCoords(idx, g0Keyed));

            const delRes = deleteSheetToUnplacedInGroup(g0Keyed, delIdx);
            assert.equal(delRes.returnedCount, expectedReturned, "delete returns all non-spare parts");
            assert.equal(delRes.group.sheets.length, g0Keyed.sheets.length - 1, "delete removes exactly 1 sheet");
            if (sheetWithSpare >= 0) {
              assert.ok(delRes.droppedSpareCount >= 1, "delete drops spare toe-kick strips instead of returning them");
            }
            for (let i = 0; i < delRes.group.sheets.length; i++) {
              assert.equal(delRes.group.sheets[i].index, i, "remaining sheets are re-indexed cleanly");
              assert.deepEqual(
                snapshotCoords(i, delRes.group),
                keptBefore[i],
                `delete must not shift coordinates on kept sheet #${i + 1}`,
              );
            }
            assert.ok(
              delRes.group.unplacedParts.every((u) => Boolean(u.part) && Boolean(u.instanceKey)),
              "returned unplaced parts retain full geometry and instanceKey",
            );

            // 3) Single-index insert leaves other unplaced parts untouched and keeps existing sheets untouched
            if (delRes.group.unplacedParts.length >= 2) {
              const singleIns = insertUnplacedPartsIntoGroup(delRes.group, opSettings, [0]);
              assert.equal(
                singleIns.group.unplacedParts.length,
                delRes.group.unplacedParts.length - 1,
                "single-index insert only removes the chosen unplaced part",
              );
              for (let i = 0; i < delRes.group.sheets.length; i++) {
                assert.deepEqual(
                  singleIns.group.sheets[i].placed.slice(0, keptBefore[i].length).map((p) => ({
                    name: p.part.name,
                    x: p.x,
                    y: p.y,
                    w: p.w,
                    h: p.h,
                    rotated: p.rotated,
                  })),
                  keptBefore[i],
                  `single-index insert keeps existing placements intact on sheet #${i + 1}`,
                );
              }
            }

            // 4) Insert unplaced parts back into existing nest (append-only): small part fits existing pocket, big part appends new sheet
            const tinyPocketPart = part("Tiny-Return", 200, 150);
            const hugeReturnPart = part("Huge-Return", 2000, 1000);
            const seededGroup = {
              ...delRes.group,
              unplacedParts: [
                ...delRes.group.unplacedParts,
                { name: tinyPocketPart.name, cabName: tinyPocketPart.cabName, w: tinyPocketPart.w, h: tinyPocketPart.h, material: tinyPocketPart.material, thickness: tinyPocketPart.thickness, reason: "returned", part: tinyPocketPart, instanceKey: "tiny-return#0" },
                { name: hugeReturnPart.name, cabName: hugeReturnPart.cabName, w: hugeReturnPart.w, h: hugeReturnPart.h, material: hugeReturnPart.material, thickness: hugeReturnPart.thickness, reason: "returned", part: hugeReturnPart, instanceKey: "huge-return#0" },
              ],
            };
            seededGroup.unplaced = seededGroup.unplacedParts.length;
            const insRes = insertUnplacedPartsIntoGroup(seededGroup, opSettings);
            assert.equal(insRes.stillUnplacedCount, 0, "all valid returned parts are re-inserted");
            assert.ok(insRes.fittedExistingCount >= 1, "small returned part fits into an existing sheet pocket");
            assert.ok(insRes.newSheetsAdded >= 1, "oversized-for-pockets part appends onto a new sheet");
            for (let i = 0; i < delRes.group.sheets.length; i++) {
              assert.deepEqual(
                insRes.group.sheets[i].placed.slice(0, keptBefore[i].length).map((p) => ({
                  name: p.part.name,
                  x: p.x,
                  y: p.y,
                  w: p.w,
                  h: p.h,
                  rotated: p.rotated,
                })),
                keptBefore[i],
                `insert preserves every pre-existing placement coordinate on sheet #${i + 1}`,
              );
            }
          }

          // ── Toe-Kick Policy Regression Suite (gap-fill-only, independent spares, Add-to-Nest) ──
          {
            const tkSettings: Settings = {
              ...DEFAULT_SETTINGS,
              sheetW: 1220,
              sheetH: 2440,
              sheetMargin: 4.1,
              partClearance: 6.01,
              bitDiameter: 6,
              maxSheets: 10,
              kickInNesting: true,
              spareKickFillEnabled: false,
            };

            // A) Toe Kicks OFF excludes imported/room-plinth toe kicks while Spare Toe Kicks works independently
            const tkMain = part("TK-Main-Panel", 1100, 1700);
            const tkCabKick: Part = { ...part("Toe kick front", 900, 100), cabId: "cab-tk", cabName: "B1" };
            const tkPlinth: Part = { ...part("Continuous Plinth Fascia (run-2)", 1000, 100), cabId: "room:plinth:run-2", cabName: "Room Elements" };
            const offWithSpareGroup = nestParts([tkMain, tkCabKick, tkPlinth], {
              ...tkSettings,
              kickInNesting: false,
              spareKickFillEnabled: true,
              spareKickWidthMm: 100,
              qarnawiSpareKick115Fill: true,
            })[0];
            assert.equal(offWithSpareGroup.sheets.length, 1, "Toe Kicks OFF stays on 1 sheet");
            assert.equal(
              offWithSpareGroup.sheets[0].placed.some((p) => isToeKickPart(p.part) && !(p.part as { isSpareToeKick?: boolean }).isSpareToeKick && !p.part.name.startsWith("Spare")),
              false,
              "Toe Kicks OFF removes all project & room-plinth toe kicks",
            );
            assert.ok(
              (offWithSpareGroup.spareKickCount ?? 0) > 0,
              "Spare Toe Kicks remain independent and still fill leftover space when Toe Kicks is OFF",
            );

            // B) Skipped oversized cabinet toe kick does NOT block smaller spare toe-kick strips
            const bigMain = part("Big-Main", 1150, 2150); // leaves ~1211 x 275mm pocket
            const oversizedKick: Part = { ...part("Continuous Plinth Fascia (too-long)", 1500, 150), cabId: "room:plinth:huge", cabName: "Room Elements" };
            const skippedPlusSpare = nestParts([bigMain, oversizedKick], {
              ...tkSettings,
              kickInNesting: true,
              spareKickFillEnabled: true,
              spareKickWidthMm: 100,
              qarnawiSpareKick115Fill: true,
            })[0];
            assert.equal(skippedPlusSpare.sheets.length, 1, "oversized toe kick must never open sheet 2");
            assert.equal(skippedPlusSpare.unplaced, 0, "skipped toe kick is not an unplaced error");
            assert.ok((skippedPlusSpare.deferredParts?.length ?? 0) === 1, "oversized toe kick is listed in Skipped Toe Kicks");
            assert.ok(
              (skippedPlusSpare.spareKickCount ?? 0) > 0,
              "skipped optional cabinet toe kick must NOT block spare toe-kick strips from filling smaller pockets",
            );

            // C) Joint re-nest strictly preserves baseline sheet count N and packs toe kick when space exists
            const jrMainA = part("JR-Panel-A", 600, 1200);
            const jrMainB = part("JR-Panel-B", 600, 1100);
            const jrKick: Part = { ...part("Toe kick front", 1150, 100), cabId: "cab-jr", cabName: "JR1" };
            const jrBase = nestParts([jrMainA, jrMainB], { ...tkSettings, kickInNesting: false })[0];
            const jrWithKick = nestParts([jrMainA, jrMainB, jrKick], { ...tkSettings, kickInNesting: true, kickFitExistingSheets: false })[0];
            assert.equal(jrWithKick.sheets.length, jrBase.sheets.length, "joint re-nest stays strictly at baseline sheet count N");
            assert.ok(jrWithKick.sheets[0].placed.some((p) => p.part.name === "JR-Panel-A"), "keeps JR-Panel-A placed");
            assert.ok(jrWithKick.sheets[0].placed.some((p) => p.part.name === "JR-Panel-B"), "keeps JR-Panel-B placed");
            assert.ok(jrWithKick.sheets[0].placed.some((p) => p.part.name === "Toe kick front"), "fits toe kick within baseline sheet count");

            // D) Saved offcuts: toe-kick-only group never opens an extra full stock sheet
            const offcutKickOnly = nestParts([tkCabKick, tkPlinth], {
              ...tkSettings,
              kickInNesting: true,
              offcuts: [{ id: "oc-tk-1", material: "plywood", matId: null, thickness: 18, w: 600, h: 300, qty: 1 }],
            })[0];
            assert.equal(
              offcutKickOnly.sheets.filter((s) => !s.isOffcut).length,
              0,
              "toe-kick-only group with saved offcuts must never open a full stock sheet",
            );
            assert.equal(offcutKickOnly.unplaced, 0, "toe-kick-only offcut group reports zero unplaced errors");

            // E) Add to Nest (insertUnplacedPartsIntoGroup): never opens a new sheet for toe kicks; blocks when Toe Kicks OFF
            const baseForInsert = nestParts([part("Full-Block", 1200, 2380)], { ...tkSettings, kickInNesting: true })[0];
            const unplacedKick: Part = { ...part("Toe kick front", 1100, 120), cabId: "cab-ins", cabName: "INS1" };
            const seededKickGroup = {
              ...baseForInsert,
              unplacedParts: [
                {
                  name: unplacedKick.name,
                  cabName: unplacedKick.cabName,
                  w: unplacedKick.w,
                  h: unplacedKick.h,
                  material: unplacedKick.material,
                  thickness: unplacedKick.thickness,
                  reason: "returned",
                  part: unplacedKick,
                  instanceKey: "returned-kick#0",
                },
              ],
              unplaced: 1,
            };
            const insKickOn = insertUnplacedPartsIntoGroup(seededKickGroup, { ...tkSettings, kickInNesting: true });
            assert.equal(insKickOn.newSheetsAdded, 0, "Add to Nest must NEVER open a new sheet for a toe kick");
            assert.equal(insKickOn.group.sheets.length, 1, "sheet count stays at 1 after Add to Nest with oversized toe kick");
            assert.equal(insKickOn.deferredKickCount, 1, "unfitted toe kick is routed to Skipped Toe Kicks");
            assert.equal(insKickOn.group.deferredParts?.length ?? 0, 1, "deferredParts contains the skipped toe kick");

            const insKickOff = insertUnplacedPartsIntoGroup(seededKickGroup, { ...tkSettings, kickInNesting: false });
            assert.equal(insKickOff.newSheetsAdded, 0, "Add to Nest with Toe Kicks OFF never opens a sheet");
            assert.equal(insKickOff.fittedExistingCount, 0, "Add to Nest with Toe Kicks OFF does not place toe kick");
            assert.equal(insKickOff.blockedKickCount, 1, "Add to Nest with Toe Kicks OFF reports blocked toe kick");
          }

          console.log("PASS nesting: smart toe-kick sheet cap (sync & async, continuous plinths, best-area subset, deferred list, legacy override ignored, baseline lock, independent spares, skipped kick allows spares, saved-offcut safety, kick-only safety), adaptive 10mm bottom-left margin without extra sheets, seven-sheet solid-board packing, Sheet 29 large-panel bottom-left anchoring, long-panel edge clearance, background-throttled search, per-material sheet sizes, saved offcut pre-pack, origin clearances, cutter clearance, rotation locks, grain-axis mapping, live strategy progress, Mohammad 3-mode group nesting, and single-sheet re-nest / delete-to-unplaced / append-only insert");
        });
      });
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
