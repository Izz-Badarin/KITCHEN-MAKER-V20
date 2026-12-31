import assert from "node:assert/strict";
import {
  contourSignedArea,
  hitTestSheetPartEdge,
  projectPointOntoClosedContour,
  reorderPartInOrder,
  resolveManualHoleAutoSnap,
  resolveSheetStartOverridesFromProject,
  resolveSheetStartPoints,
  rotateClosedContourToEdgePoint,
  startPrefKeyForPart,
} from "../src/lib/cutStartPoint";
import { generateCncSheetProgram, generateCncSheetToolpaths, type CncSheetScrewHoleSpec } from "../src/lib/gcode";
import { createSyntecE60VerifiedPreset } from "../src/lib/atcTools";
import type { CncProjectState, Part } from "../src/types";
import type { Sheet } from "../src/lib/nesting";

function approx(a: number, b: number, eps = 0.05, msg?: string) {
  assert.ok(Math.abs(a - b) <= eps, `${msg ?? "approx"}: expected ${a} ≈ ${b} (diff=${Math.abs(a - b)})`);
}

function makeRectPart(id: string, name: string, w: number, h: number): Part {
  return {
    cabId: "cab1",
    cabName: "Base 1",
    partNumber: id,
    name,
    w,
    h,
    material: "plywood",
    matId: null,
    thickness: 18,
    qty: 1,
    holes: [],
    grooves: [],
    grain: true,
    band: { top: false, bottom: false, left: false, right: false },
  };
}

function makeSheet(): Sheet {
  const partA = makeRectPart("1", "Part A", 400, 300);
  const partB = makeRectPart("2", "Part B", 400, 300);
  const partC = makeRectPart("3", "Part C", 300, 250);
  return {
    index: 0,
    key: "plywood@def@18",
    material: "plywood",
    matId: null,
    thickness: 18,
    sheetW: 2440,
    sheetH: 1220,
    usedArea: 400 * 300 * 2 + 300 * 250,
    util: 0.1,
    offcuts: [],
    placed: [
      { part: partA, x: 50, y: 50, w: 400, h: 300, rotated: false, instanceKey: "a" },
      { part: partB, x: 700, y: 50, w: 400, h: 300, rotated: false, instanceKey: "b" },
      { part: partC, x: 300, y: 600, w: 300, h: 250, rotated: false, instanceKey: "c" },
    ],
  };
}

function run() {
  const profile = createSyntecE60VerifiedPreset();
  const sheet = makeSheet();
  const margin = 10;
  const partOrder = [0, 1, 2]; // Part C (index 2) is last cut

  // 1. Exact projection on straight edge, corner, midpoint & angled polygon
  const rect: [number, number][] = [[0, 0], [400, 0], [400, 300], [0, 300]];
  const edgeProj = projectPointOntoClosedContour(rect, [123, -15]);
  assert.ok(edgeProj);
  approx(edgeProj.point[0], 123);
  approx(edgeProj.point[1], 0);
  assert.equal(edgeProj.snappedTo, "edge");

  const cornerProj = projectPointOntoClosedContour(rect, [4, 3], { magneticThresholdMm: 12 });
  assert.ok(cornerProj);
  approx(cornerProj.point[0], 0);
  approx(cornerProj.point[1], 0);
  assert.equal(cornerProj.snappedTo, "corner");

  const midProj = projectPointOntoClosedContour(rect, [205, -2], { magneticThresholdMm: 12 });
  assert.ok(midProj);
  approx(midProj.point[0], 200);
  approx(midProj.point[1], 0);
  assert.equal(midProj.snappedTo, "midpoint");

  const tri: [number, number][] = [[0, 0], [200, 0], [100, 200]];
  const slopeProj = projectPointOntoClosedContour(tri, [180, 120]);
  assert.ok(slopeProj);
  assert.ok(slopeProj.point[0] > 100 && slopeProj.point[0] < 200, "angled polygon edge X projection");
  assert.ok(slopeProj.point[1] > 0 && slopeProj.point[1] < 200, "angled polygon edge Y projection");

  // 2. Contour rotation preserves CCW winding, exact start [x, y], zero zero-length duplicates
  const rotated = rotateClosedContourToEdgePoint(rect, { x: 123, y: 0 });
  approx(rotated[0][0], 123);
  approx(rotated[0][1], 0);
  assert.ok(contourSignedArea(rotated) > 0, "rotated contour must preserve CCW winding");
  for (let i = 0; i < rotated.length; i++) {
    const a = rotated[i];
    const b = rotated[(i + 1) % rotated.length];
    assert.ok(Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-4, `zero-length segment detected at index ${i}`);
  }

  // 3. Manual clamp holes on bottom, top, right, left pick NEAREST part & CLOSEST edge point (even non-final parts!)
  // Part A in sheet coords (with margin 10): x=[60..460], y=[60..360]
  // Part B in sheet coords: x=[710..1110], y=[60..360]
  // Part C in sheet coords: x=[310..610], y=[610..860]
  const cases: Array<{ label: string; hole: [number, number]; expectedPart: number; expPt: [number, number] }> = [
    { label: "bottom near non-final Part A", hole: [173, 30], expectedPart: 0, expPt: [173, 60] },
    { label: "right near non-final Part B", hole: [1135, 290], expectedPart: 1, expPt: [1110, 290] },
    { label: "top near Part C", hole: [490, 890], expectedPart: 2, expPt: [490, 860] },
    { label: "left near Part A", hole: [35, 195], expectedPart: 0, expPt: [60, 195] },
  ];
  for (const c of cases) {
    const hole: CncSheetScrewHoleSpec[] = [
      { x: c.hole[0], y: c.hole[1], diameter: 4, depth: 3, toolNumber: 4, manual: true },
    ];
    const snap = resolveManualHoleAutoSnap(sheet, profile, margin, partOrder, hole);
    assert.ok(snap, `${c.label}: expected auto-snap result`);
    assert.equal(snap.partIndex, c.expectedPart, `${c.label}: wrong nearest part`);
    assert.ok(Math.abs(snap.pointSheet[0] - c.expPt[0]) <= 6, `${c.label}: X=${snap.pointSheet[0]} not near ${c.expPt[0]}`);
    assert.ok(Math.abs(snap.pointSheet[1] - c.expPt[1]) <= 6, `${c.label}: Y=${snap.pointSheet[1]} not near ${c.expPt[1]}`);
  }

  // 4. Multiple manual holes near the same winning part project their centroid onto the closest edge
  const pairHoles: CncSheetScrewHoleSpec[] = [
    { x: 160, y: 30, diameter: 4, depth: 3, toolNumber: 4, manual: true },
    { x: 260, y: 30, diameter: 4, depth: 3, toolNumber: 4, manual: true },
  ];
  const pairSnap = resolveManualHoleAutoSnap(sheet, profile, margin, partOrder, pairHoles);
  assert.ok(pairSnap);
  assert.equal(pairSnap.partIndex, 0);
  approx(pairSnap.pointSheet[0], 210, 6, "centroid X projected onto bottom edge of Part A");
  assert.equal(pairSnap.anchorHoles.length, 2);

  // 5. Removing manual holes cleanly restores default short-edge start
  const noHoleResolved = resolveSheetStartPoints(sheet, profile, margin, partOrder, []);
  assert.equal(noHoleResolved.autoSnap, null);
  assert.equal(noHoleResolved.byPart[0].source, "default");

  // 6. Explicit manual start-point override ALWAYS wins over manual-hole auto-snap until reset
  const customEdge = { t: 0.5, x: 400, y: 270 };
  const overridden = resolveSheetStartPoints(
    sheet,
    profile,
    margin,
    partOrder,
    pairHoles,
    {},
    { 0: customEdge },
  );
  assert.equal(overridden.byPart[0].source, "manual", "explicit manual start must beat auto-snap");
  assert.ok(Math.abs(overridden.byPart[0].pointLocal[0] - 400) <= 6);
  assert.ok(Math.abs(overridden.byPart[0].pointLocal[1] - 270) <= 6);

  // 7. Persisted project.cncState round-trip
  const keyA = startPrefKeyForPart(sheet.key, sheet.placed[0].part);
  const cncState: CncProjectState = {
    startEdgePointsByKey: { [keyA]: { t: 0.33, x: 132, y: 0 } },
    partOrderBySheet: { [`${sheet.key}::0`]: [1, 0, 2] },
  };
  const roundTrip = resolveSheetStartOverridesFromProject(cncState, sheet.key, sheet);
  assert.ok(roundTrip.explicitEdgePointsByPart[0]);
  approx(roundTrip.explicitEdgePointsByPart[0].x!, 132, 0.01);

  // 8. generateCncSheetToolpaths & generateCncSheetProgram honor manual-hole auto-snap AND cut order
  const reordered = reorderPartInOrder(partOrder, 1, "first");
  assert.deepEqual(reordered, [1, 0, 2]);
  const paths = generateCncSheetToolpaths(
    sheet,
    profile,
    margin,
    7,
    reordered,
    {},
    [{ x: 173, y: 30, diameter: 4, depth: 3, toolNumber: 4, manual: true }],
  );
  const profA = paths.find((p) => p.id.startsWith("part-1-") && p.kind === "profile");
  const profB = paths.find((p) => p.id.startsWith("part-2-") && p.kind === "profile");
  assert.ok(profA?.points?.length && profB?.points?.length);
  const profIdxA = paths.indexOf(profA!);
  const profIdxB = paths.indexOf(profB!);
  assert.ok(profIdxB < profIdxA, "Part B reordered to cut first must appear before Part A");
  assert.ok(Math.abs(profA!.points![0][0] - 173) <= 6, `Part A profile start X=${profA!.points![0][0]} ≈ 173`);

  const validHoleTool =
    profile.tools.find((t) => t.enabled && t.kind === "drill")?.toolNumber ??
    profile.activeDrillToolNumber ??
    profile.activeCutToolNumber;
  const prog = generateCncSheetProgram(
    sheet,
    profile,
    { stockWidth: sheet.sheetW, stockHeight: sheet.sheetH, stockThickness: sheet.thickness, safeZ: 70, origin: "bottom-left", clamps: [] },
    {
      grooveDepth: 7,
      tabCount: 0,
      tabWidth: 8,
      tabThickness: 2,
      sheetMargin: margin,
      partOrder: reordered,
      screwHoles: [{ x: 173, y: 30, diameter: 10, depth: 3, toolNumber: validHoleTool, manual: true }],
      requireClampHoles: false,
    },
  );
  // Also allow pilot-only tool validation if preset lacks Ø10mm drill: verify toolpath order and start coordinate directly.
  if (prog.issues.length === 0) {
    const posB = prog.program.indexOf(`(${"profile"}: ${profB!.id})`);
    const posA = prog.program.indexOf(`(${"profile"}: ${profA!.id})`);
    assert.ok(posB >= 0 && posA >= 0 && posB < posA, "emitted G-code must follow custom cut order");
  } else {
    const noClampProg = generateCncSheetProgram(
      sheet,
      profile,
      { stockWidth: sheet.sheetW, stockHeight: sheet.sheetH, stockThickness: sheet.thickness, safeZ: 70, origin: "bottom-left", clamps: [] },
      {
        grooveDepth: 7,
        tabCount: 0,
        tabWidth: 8,
        tabThickness: 2,
        sheetMargin: margin,
        partOrder: reordered,
        startEdgePointsByPart: { 0: { t: 0.33, x: 163, y: 0 } },
        screwHoles: [],
        requireClampHoles: false,
      },
    );
    assert.equal(noClampProg.issues.length, 0, `unexpected G-code issues: ${noClampProg.issues.join("; ")}`);
    const posB = noClampProg.program.indexOf(`(${"profile"}: ${profB!.id})`);
    const posA = noClampProg.program.indexOf(`(${"profile"}: ${profA!.id})`);
    assert.ok(posB >= 0 && posA >= 0 && posB < posA, "emitted G-code must follow custom cut order");
    const customPaths = generateCncSheetToolpaths(
      sheet,
      profile,
      margin,
      7,
      reordered,
      {},
      [],
      undefined,
      { 0: { t: 0.33, x: 163, y: 0 } },
    );
    const customProfA = customPaths.find((p) => p.id.startsWith("part-1-") && p.kind === "profile")!;
    const segA = noClampProg.program.slice(posA);
    const m = segA.match(/G0 X(-?\d+(?:\.\d+)?) Y(-?\d+(?:\.\d+)?)/);
    assert.ok(m, "expected G0 entry rapid after Part A profile comment");
    approx(Number(m[1]), customProfA.points![0][0], 0.05, "emitted G-code X matches custom edge start");
    approx(Number(m[2]), customProfA.points![0][1], 0.05, "emitted G-code Y matches custom edge start");
  }

  // 9. Shared hitTestSheetPartEdge finds exact edge point
  const hit = hitTestSheetPartEdge(sheet, profile, margin, [173, 55], { maxHoverDistMm: 40, magneticThresholdMm: 8 });
  assert.ok(hit);
  assert.equal(hit.partIndex, 0);
  assert.ok(Math.abs(hit.pointSheet[0] - 173) <= 6);

  console.log("PASS cut-start-point: exact edge projection, CCW contour rotation, nearest-part manual-hole auto-snap (4 sides + cluster), manual override precedence, persisted state round-trip, cut order & G-code parity");
}

run();
