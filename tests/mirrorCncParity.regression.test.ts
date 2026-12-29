import assert from "node:assert/strict";
import { DEFAULT_SETTINGS } from "../src/lib/defaults";
import {
  applyManualPlacementsToGroups,
  mapPlacedBandEdges,
  rotatedDims,
  transformLocalPoint,
  type NestGroup,
  type PlacedPart,
  type RotDeg,
  type Sheet,
} from "../src/lib/nesting";
import { buildSheetMachiningIR } from "../src/lib/postProcessors";
import { generateCncSheetToolpaths } from "../src/lib/gcode";
import { renderPartLabelCardHtml } from "../src/lib/labelTemplate";
import {
  buildPartTransformPlacement,
  buildResetSheetMirrorPatch,
  buildSafeExactCenterMirrorPatch,
  buildSheetMirrorPatch,
  formatPlacementTransformBadge,
  resolveArrowStepMm,
  resolveSheetSafeBounds,
  solveExactGapAxisStep,
  visualArrowToCanonDelta,
} from "../src/lib/sheetMirror";
import type { Part } from "../src/types";

const approxEq = (a: number, b: number, eps = 0.05, msg?: string) => {
  assert.ok(Math.abs(a - b) <= eps, `${msg ?? "approxEq"}: expected ${a} ≈ ${b} (diff ${Math.abs(a - b)})`);
};

function makeAsymmetricPart(): Part {
  return {
    cabId: "cab-mirror-1",
    cabName: "Base 1",
    name: "Side L",
    w: 500,
    h: 720,
    qty: 1,
    material: "plywood",
    thickness: 18,
    band: { top: true, right: true, bottom: false, left: false },
    holes: [
      { x: 37, y: 80, dia: 5, depth: 12, kind: "shelf" },
      { x: 110, y: 640, dia: 8, depth: 14, kind: "dowel" },
    ],
    grooves: [
      { x1: 20, y1: 10, x2: 20, y2: 710, width: 6, depth: 8, axis: "y" },
    ],
    cutouts: [],
    shape: "rect",
    outline: [],
    grain: false,
    note: "",
    partNumber: 1,
  };
}

function makeSheetWithPart(pp: PlacedPart, sheetW = 1220, sheetH = 2440): Sheet {
  return {
    index: 0,
    key: "plywood@18@def",
    material: "plywood",
    matId: null,
    thickness: 18,
    sheetW,
    sheetH,
    placed: [pp],
    offcuts: [],
    util: 0.12,
    usedArea: pp.part.w * pp.part.h,
    strategy: "skyline",
  };
}

const settings = DEFAULT_SETTINGS;
const profile = settings.machineProfiles.find((m) => m.id === settings.activeMachineProfileId) ?? settings.machineProfiles[0];
const part = makeAsymmetricPart();
const rots: RotDeg[] = [0, 90, 180, 270];

// 1. Post-processor MachiningIR & core G-code bore parity across all rotDeg × mirrorX × mirrorY combinations
for (const rotDeg of rots) {
  for (const mirrorX of [false, true]) {
    for (const mirrorY of [false, true]) {
      const dims = rotatedDims(part.w, part.h, rotDeg);
      const placed: PlacedPart = {
        part,
        x: 120,
        y: 200,
        w: dims.w,
        h: dims.h,
        rotated: rotDeg === 90 || rotDeg === 270,
        rotDeg,
        mirrorX,
        mirrorY,
        instanceKey: "inst-1",
      };
      const sheet = makeSheetWithPart(placed);

      // Check postProcessors.ts IR bores match transformLocalPoint & gcode.ts toolpaths
      const ir = buildSheetMachiningIR(sheet, settings, "front");
      const irBores = ir.instructions.filter((ins) => ins.op === "drill_bore");
      assert.equal(irBores.length, part.holes.length, `IR bore count mismatch for r=${rotDeg} mx=${mirrorX} my=${mirrorY}`);

      const expectedBores = part.holes.map((h) => {
        const [lx, ly] = transformLocalPoint(h.x, h.y, part.w, part.h, rotDeg, mirrorX, mirrorY);
        return [placed.x + lx, placed.y + ly] as [number, number];
      });

      const gcodePaths = generateCncSheetToolpaths(sheet, profile, 0, 8);
      const gcodeHoles = gcodePaths.filter((p) => p.kind === "hole" && p.center).map((p) => p.center!);
      assert.equal(gcodeHoles.length, part.holes.length, `G-code hole count mismatch for r=${rotDeg} mx=${mirrorX} my=${mirrorY}`);

      for (const [ex, ey] of expectedBores) {
        const irMatch = irBores.some((b) => b.op === "drill_bore" && Math.abs(b.x - ex) <= 0.05 && Math.abs(b.y - ey) <= 0.05);
        assert.ok(irMatch, `IR bore missing (${ex.toFixed(1)}, ${ey.toFixed(1)}) for r=${rotDeg} mx=${mirrorX} my=${mirrorY}`);

        const gcMatch = gcodeHoles.some(([gx, gy]) => Math.abs(gx - ex) <= 0.05 && Math.abs(gy - ey) <= 0.05);
        assert.ok(gcMatch, `G-code bore missing (${ex.toFixed(1)}, ${ey.toFixed(1)}) for r=${rotDeg} mx=${mirrorX} my=${mirrorY}`);
      }

      // Check groove/cutout coordinates in IR stay strictly inside transformed part bbox
      const irCuts = ir.instructions.filter((ins) => ins.op === "cut_line");
      assert.ok(irCuts.length > 0, `Expected cut lines for r=${rotDeg} mx=${mirrorX} my=${mirrorY}`);
      for (const c of irCuts) {
        if (c.op !== "cut_line") continue;
        assert.ok(
          c.x >= placed.x - 10 && c.x <= placed.x + dims.w + 10 && c.y >= placed.y - 10 && c.y <= placed.y + dims.h + 10,
          `IR cut_line out of part bounds (${c.x}, ${c.y}) for r=${rotDeg} mx=${mirrorX} my=${mirrorY}`,
        );
      }

      // Check label banding edges match mapPlacedBandEdges + MX/MY tags
      const labelHtml = renderPartLabelCardHtml(
        {
          part,
          partNo: 1,
          materialLabel: "Plywood 18mm",
          rotated: placed.rotated,
          rotDeg,
          mirrorX,
          mirrorY,
        },
        { ...settings.labelTemplate, language: "en" },
      );
      const phys = mapPlacedBandEdges(part.band, rotDeg, mirrorX, mirrorY);
      assert.equal(labelHtml.includes("↓ TOP</span>"), phys.top, `Label TOP mismatch for r=${rotDeg} mx=${mirrorX} my=${mirrorY}`);
      assert.equal(labelHtml.includes("↑ BOT</span>"), phys.bottom, `Label BOT mismatch for r=${rotDeg} mx=${mirrorX} my=${mirrorY}`);
      assert.equal(labelHtml.includes("→ LFT</span>"), phys.left, `Label LFT mismatch for r=${rotDeg} mx=${mirrorX} my=${mirrorY}`);
      assert.equal(labelHtml.includes("← RGT</span>"), phys.right, `Label RGT mismatch for r=${rotDeg} mx=${mirrorX} my=${mirrorY}`);
      if (mirrorX) assert.ok(labelHtml.includes("MX"), `Label missing MX badge for r=${rotDeg} mx=${mirrorX} my=${mirrorY}`);
      if (mirrorY) assert.ok(labelHtml.includes("MY"), `Label missing MY badge for r=${rotDeg} mx=${mirrorX} my=${mirrorY}`);
    }
  }
}

// 2. Sheet mirroring: symmetry, double-mirror roundtrip, bounds, and locked-part skipping
{
  const pA: PlacedPart = { part, x: 10, y: 20, w: 500, h: 720, rotated: false, rotDeg: 0, instanceKey: "k-a" };
  const pB: PlacedPart = { part: { ...part, name: "Side R", partNumber: 2 }, x: 550, y: 20, w: 500, h: 720, rotated: false, rotDeg: 0, instanceKey: "k-b" };
  const margin = 10;
  const sheet = makeSheetWithPart(pA);
  sheet.placed = [pA, pB];

  // Mirror X skipping locked k-b
  const mxRes = buildSheetMirrorPatch(sheet, "x", margin, { lockedInstanceKeys: new Set(["k-b"]) });
  assert.equal(mxRes.mirroredCount, 1);
  assert.equal(mxRes.skippedLockedCount, 1);
  assert.ok(!("k-b" in mxRes.patch), "Locked part must not be modified by sheet mirror");
  const useW = sheet.sheetW - 2 * margin;
  approxEq(mxRes.patch["k-a"].x, useW - pA.x - pA.w, 0.1, "Mirror X position");
  assert.equal(mxRes.patch["k-a"].y, pA.y);
  assert.equal(mxRes.patch["k-a"].mirrorX, true);
  assert.equal(mxRes.patch["k-a"].mirrorY, false);

  // Double-mirror X restores exact original position & flags
  const group: NestGroup = {
    key: sheet.key!,
    material: "plywood",
    matId: null,
    thickness: 18,
    sheets: [sheet],
    totalParts: 2,
    totalArea: 2 * part.w * part.h,
    util: 0.2,
    unplaced: [],
  };
  const after1 = applyManualPlacementsToGroups([group], mxRes.patch, settings)[0].sheets[0];
  assert.equal(after1.placed.find((p) => p.instanceKey === "k-a")?.mirrorX, true);
  const mxRes2 = buildSheetMirrorPatch(after1, "x", margin, { lockedInstanceKeys: new Set(["k-b"]) });
  const after2 = applyManualPlacementsToGroups([group], { ...mxRes.patch, ...mxRes2.patch }, settings)[0].sheets[0];
  const restoredA = after2.placed.find((p) => p.instanceKey === "k-a")!;
  approxEq(restoredA.x, pA.x, 0.1, "Double Mirror X restores X");
  approxEq(restoredA.y, pA.y, 0.1, "Double Mirror X restores Y");
  assert.equal(restoredA.mirrorX, false);
  assert.equal(restoredA.mirrorY, false);

  // Mirror Y + Reset Sheet Mirror
  const myRes = buildSheetMirrorPatch(after1, "y", margin);
  assert.equal(myRes.mirroredCount, 2);
  const afterMY = applyManualPlacementsToGroups([group], { ...mxRes.patch, ...myRes.patch }, settings)[0].sheets[0];
  const resetRes = buildResetSheetMirrorPatch(afterMY, { lockedInstanceKeys: new Set(["k-b"]) });
  assert.equal(resetRes.mirroredCount, 1);
  assert.equal(resetRes.skippedLockedCount, 1);
  assert.equal(resetRes.patch["k-a"].mirrorX, false);
  assert.equal(resetRes.patch["k-a"].mirrorY, false);
}

// 3. Single-part transform clamps bounds on rotation & badge formatting
{
  const nearRight: PlacedPart = { part, x: 680, y: 100, w: 500, h: 720, rotated: false, rotDeg: 0, instanceKey: "k-edge" };
  const sheet = makeSheetWithPart(nearRight, 1220, 2440);
  const tr = buildPartTransformPlacement(nearRight, sheet, 10, { rotDeg: 90, mirrorX: true });
  assert.ok(tr, "Expected placement entry");
  assert.equal(tr!.rotated, true);
  assert.equal(tr!.rotDeg, 90);
  assert.equal(tr!.mirrorX, true);
  assert.ok(tr!.x + 720 <= 1200.1, `Rotated width must clamp inside usable sheet width (got x=${tr!.x})`);

  assert.equal(formatPlacementTransformBadge({ rotated: true, rotDeg: 90, mirrorX: true, mirrorY: false }, "symbols"), "↻90° ↔X");
  assert.equal(formatPlacementTransformBadge({ rotated: false, rotDeg: 180, mirrorX: false, mirrorY: true }, "ascii"), "↻180° MY");
}

// 4. Precision exact-center un-mirrored mirror (0.01mm gap, asymmetric margins, clearing mirrorX/Y)
{
  const gapSettings = { ...DEFAULT_SETTINGS, sheetMargin: 0, bitDiameter: 4, partGap: 4.01, sheetW: 1220, sheetH: 2440 };
  const pLeft: PlacedPart = {
    part: { ...part, name: "Side L", partNumber: 1, w: 300, h: 400 },
    x: 10,
    y: 20,
    w: 300,
    h: 400,
    rotated: false,
    rotDeg: 0,
    mirrorX: true,
    mirrorY: false,
    instanceKey: "k-left",
  };
  const pRight: PlacedPart = {
    part: { ...part, name: "Side R", partNumber: 2, w: 300, h: 400 },
    x: 314.01, // exact 4.01mm gap
    y: 20,
    w: 300,
    h: 400,
    rotated: false,
    rotDeg: 0,
    mirrorX: false,
    mirrorY: true,
    instanceKey: "k-right",
  };
  const sheet = makeSheetWithPart(pLeft, 1220, 2440);
  sheet.placed = [pLeft, pRight];
  const bounds = resolveSheetSafeBounds(sheet, gapSettings, "X");
  assert.ok(bounds.minGapMm >= 4.009, `Expected exact 4.01mm gap, got ${bounds.minGapMm}`);

  const mirX = buildSafeExactCenterMirrorPatch(sheet, "x", null, bounds, { flipPartFlags: false });
  assert.equal(mirX.ok, true, mirX.message);
  assert.equal(mirX.patch["k-left"].mirrorX, false, "Must explicitly clear mirrorX to false");
  assert.equal(mirX.patch["k-left"].mirrorY, false, "Must explicitly clear mirrorY to false");
  assert.equal(mirX.patch["k-right"].mirrorX, false);
  assert.equal(mirX.patch["k-right"].mirrorY, false);
  assert.equal(mirX.unmirroredCount, 2);
  const gapAfter = mirX.patch["k-left"].x - (mirX.patch["k-right"].x + pRight.w);
  approxEq(gapAfter, 4.01, 0.015, "Mirror X preserves exact 4.01mm gap without shrinking");

  // Asymmetric margin reflection reflects around exact (minX + maxRight)/2
  const asymBounds = {
    ...bounds,
    minX: 20,
    maxRight: 1020,
    minY: 10,
    maxTop: 2010,
    cx: 520,
    cy: 1010,
  };
  const mirAsym = buildSafeExactCenterMirrorPatch(
    { ...sheet, placed: [{ ...pLeft, x: 40, w: 300, mirrorX: false }] },
    "x",
    null,
    asymBounds,
    { flipPartFlags: false },
  );
  assert.equal(mirAsym.ok, true);
  // 20mm from minX (20 + 20 = 40) -> 20mm from maxRight (1020 - 20 = 1000) => x = 700
  approxEq(mirAsym.patch["k-left"].x, 700, 0.01, "Asymmetric X center reflection");

  // Whole-sheet mirror blocked if any CNC-locked part exists
  const blockedLocked = buildSafeExactCenterMirrorPatch(sheet, "x", null, bounds, {
    lockedInstanceKeys: new Set(["k-right"]),
    flipPartFlags: false,
  });
  assert.equal(blockedLocked.ok, false);
  assert.equal(blockedLocked.reason, "locked");
}

// 5. Exact-gap hard-stop stepper (single & group, never overlaps, never shoves)
{
  const gapSettings = { ...DEFAULT_SETTINGS, sheetMargin: 0, bitDiameter: 4, partGap: 4.01, sheetW: 1220, sheetH: 2440 };
  const p1: PlacedPart = { part: { ...part, name: "P1", w: 200, h: 300 }, x: 10, y: 10, w: 200, h: 300, rotated: false, rotDeg: 0, instanceKey: "p1" };
  const p2: PlacedPart = { part: { ...part, name: "P2", w: 200, h: 300 }, x: 216.01, y: 10, w: 200, h: 300, rotated: false, rotDeg: 0, instanceKey: "p2" };
  const sheet = makeSheetWithPart(p1, 1220, 2440);
  sheet.placed = [p1, p2];
  const bounds = { ...resolveSheetSafeBounds(sheet, gapSettings, "X"), minX: 4, minY: 4, maxRight: 1216, maxTop: 2436, minGapMm: 4.01 };

  // Gap between p1 (right=210) and p2 (left=216.01) is 6.01mm; minGap is 4.01mm -> max move right is 2.00mm
  const stepRight = solveExactGapAxisStep(sheet, new Set(["p1"]), 4.01, 0, bounds);
  assert.equal(stepRight.clamped, true);
  assert.equal(stepRight.stopReason, "part");
  approxEq(stepRight.appliedDx, 2.0, 0.015, "Stops at exact 4.01mm gap before neighbor");
  approxEq(p2.x - (stepRight.patch["p1"].x + p1.w), 4.01, 0.015, "Remaining gap equals minGap");

  // Moving left toward edge (minX=4, current x=10) with requested step 10 -> stops at x=4 (dx=-6)
  const stepLeft = solveExactGapAxisStep(sheet, new Set(["p1"]), -10, 0, bounds);
  assert.equal(stepLeft.clamped, true);
  assert.equal(stepLeft.stopReason, "edge");
  approxEq(stepLeft.patch["p1"].x, 4, 0.015, "Stops at safe left margin");

  // Moving into a locked neighbor reports stopReason === "locked"
  const stepLocked = solveExactGapAxisStep(sheet, new Set(["p1"]), 4.01, 0, bounds, {
    lockedInstanceKeys: new Set(["p2"]),
  });
  assert.equal(stepLocked.stopReason, "locked");
  approxEq(stepLocked.appliedDx, 2.0, 0.015, "Stops at exact gap before locked part");

  // Group move right moves both parts rigidly together without changing spacing between them
  const grpStep = solveExactGapAxisStep(sheet, new Set(["p1", "p2"]), 10, 0, bounds);
  assert.equal(grpStep.movedCount, 2);
  approxEq(grpStep.appliedDx, 10, 0.015);
  approxEq(grpStep.patch["p2"].x - grpStep.patch["p1"].x, p2.x - p1.x, 0.01, "Group preserves internal spacing");
}

// 6. Arrow step sizing & nestFrom-aligned direction mapping
{
  assert.equal(resolveArrowStepMm("gap", 4.01, {}), 4.01);
  assert.equal(resolveArrowStepMm("gap", 4.01, { shiftKey: true }), 40.1);
  assert.equal(resolveArrowStepMm("gap", 4.01, { altKey: true }), 1);
  assert.equal(resolveArrowStepMm("1", 4.01, {}), 1);
  assert.equal(resolveArrowStepMm("1", 4.01, { shiftKey: true }), 10);
  assert.equal(resolveArrowStepMm("10", 4.01, {}), 10);

  assert.deepEqual(visualArrowToCanonDelta("ArrowRight", 4.01, "bottom left"), { dx: 4.01, dy: 0 });
  assert.deepEqual(visualArrowToCanonDelta("ArrowRight", 4.01, "bottom right"), { dx: -4.01, dy: 0 });
  assert.deepEqual(visualArrowToCanonDelta("ArrowUp", 4.01, "bottom left"), { dx: 0, dy: 4.01 });
  assert.deepEqual(visualArrowToCanonDelta("ArrowUp", 4.01, "top left"), { dx: 0, dy: -4.01 });
}

// 7. Interlocked L-shape polygons: single-axis mirror blocked, rigid 180° rotation succeeds
{
  const lPolyA: Array<[number, number]> = [
    [0, 0],
    [300, 0],
    [300, 100],
    [100, 100],
    [100, 300],
    [0, 300],
  ];
  const lPolyB: Array<[number, number]> = [
    [0, 0],
    [190, 0],
    [190, 190],
    [0, 190],
  ];
  const pA: PlacedPart = {
    part: { ...part, name: "L-Shape", w: 300, h: 300, shape: "poly", outline: lPolyA },
    x: 10,
    y: 10,
    w: 300,
    h: 300,
    rotated: false,
    rotDeg: 0,
    instanceKey: "poly-a",
  };
  const pB: PlacedPart = {
    part: { ...part, name: "Nested In Pocket", w: 190, h: 190, shape: "poly", outline: lPolyB },
    x: 120,
    y: 120,
    w: 190,
    h: 190,
    rotated: false,
    rotDeg: 0,
    instanceKey: "poly-b",
  };
  const sheet = makeSheetWithPart(pA, 600, 600);
  sheet.placed = [pA, pB];
  const bounds = {
    sheetW: 600,
    sheetH: 600,
    baseMargin: 0,
    bitMm: 4,
    minGapMm: 4.01,
    margins: { left: 4, right: 4, bottom: 4, top: 4 },
    minX: 4,
    minY: 4,
    maxRight: 596,
    maxTop: 596,
    cx: 300,
    cy: 300,
  };
  const singleAxis = buildSafeExactCenterMirrorPatch(sheet, "x", null, bounds, { flipPartFlags: false });
  assert.equal(singleAxis.ok, false, "Position-only X mirror must reject interlocked L-shape collision");
  assert.equal(singleAxis.reason, "polygon-collision");

  const rot180 = buildSafeExactCenterMirrorPatch(sheet, "xy", null, bounds, {
    flipPartFlags: false,
    forceRotate180: true,
  });
  assert.equal(rot180.ok, true, rot180.message);
  assert.equal(rot180.usedRotate180, true);
  assert.equal(rot180.patch["poly-a"].rotDeg, 180);
  assert.equal(rot180.patch["poly-b"].rotDeg, 180);
  assert.equal(rot180.patch["poly-a"].mirrorX, false);
  assert.equal(rot180.patch["poly-b"].mirrorY, false);
}

// 8. Whole-sheet Y & X mirror succeed even when 4 existing parts sit flush at tighter/asymmetric margins
{
  const mk = (id: string, x: number, y: number, w: number, h: number): PlacedPart => ({
    part: { ...part, name: `Part ${id}`, w, h },
    x,
    y,
    w,
    h,
    rotated: false,
    rotDeg: 0,
    instanceKey: id,
  });
  const p1 = mk("e1", 0, 0, 300, 500);
  const p2 = mk("e2", 310, 0, 300, 500);
  const p3 = mk("e3", 900, 100, 300, 500);
  const p4 = mk("e4", 900, 1920, 300, 500);
  const sheet = makeSheetWithPart(p1, 1220, 2440);
  sheet.placed = [p1, p2, p3, p4];
  // Tighter safe bounds simulating asymmetric edge-margin difference (all 4 parts sit slightly outside bounds)
  const bounds = {
    sheetW: 1220,
    sheetH: 2440,
    baseMargin: 4,
    bitMm: 6,
    minGapMm: 6.01,
    margins: { left: 8, right: 24, bottom: 8, top: 24 },
    minX: 4,
    minY: 4,
    maxRight: 1192,
    maxTop: 2412,
    cx: 598,
    cy: 1208,
  };
  const mirY = buildSafeExactCenterMirrorPatch(sheet, "y", null, bounds, { flipPartFlags: false });
  assert.equal(mirY.ok, true, `Whole-sheet Y mirror should not fail on existing edge parts: ${mirY.message}`);
  assert.equal(mirY.mirroredCount, 4);
  assert.equal(mirY.patch["e1"].y, 1920);
  assert.equal(mirY.patch["e4"].y, 0);
  assert.equal(mirY.patch["e1"].x, 0);
  assert.equal(mirY.patch["e1"].mirrorY, false);

  const mirX = buildSafeExactCenterMirrorPatch(sheet, "x", null, bounds, { flipPartFlags: false });
  assert.equal(mirX.ok, true, `Whole-sheet X mirror should not fail on existing edge parts: ${mirX.message}`);
  assert.equal(mirX.mirroredCount, 4);
  assert.equal(mirX.patch["e1"].x, 900);
  assert.equal(mirX.patch["e3"].x, 0);
  assert.equal(mirX.patch["e1"].mirrorX, false);
}

console.log("mirrorCncParity.regression.test: ALL PASSED");
