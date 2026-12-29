import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, makeCabinet } from "../src/lib/defaults";
import {
  buildDrawingRoomLayout,
  classifyDrawingRuns,
  drawingFrontColor,
  hasDrawingRuns,
} from "../src/lib/roomAssembly";
import type { Cabinet, CabinetRun, Settings } from "../src/types";

const S: Settings = { ...DEFAULT_SETTINGS, bodyThk: 16.5, backThk: 5, mdfThk: 19, kickHeight: 100 };

let seq = 0;
function drawingCab(
  type: Parameters<typeof makeCabinet>[0],
  w: number,
  h: number,
  d: number,
  name: string,
): Cabinet {
  const cab = makeCabinet(type, w, h, d, name, S, { kickHeight: 100, hasToeKick: h <= 1050 });
  cab.hasFronts = true;
  cab.methodId = null;
  cab.drawingRef = {
    importId: "imp-test",
    drawingCabId: `C${++seq}`,
    pageIds: ["pg-1"],
    generatedAt: 0,
  };
  return cab;
}

function run(name: string, cells: Array<{ cab: Cabinet; row: number; col: number }>): CabinetRun {
  return {
    id: `run-${name}`,
    name,
    cabinetIds: cells.map((c) => c.cab.id),
    gridCells: cells.map((c) => ({ cabinetId: c.cab.id, row: c.row, col: c.col })),
    colGapMm: 0,
    depthAlign: "back",
    drawingStyle: "cad",
    expandQuantities: true,
  };
}

// Miniature of the Rahat kitchen: A1 tall wall, A2 window wall, island, B1 glass.
function kitchenFixture() {
  const a1Base = drawingCab("cooktopBase", 900, 870, 576, "Magic corner cabinet (under hob)");
  const a1Tall = drawingCab("tall", 600, 2040, 576, "Pantry cabinet — 60 wide");
  const a1Upper = drawingCab("wall", 600, 500, 576, "Upper flap cabinet — 60 wide");
  const a2Base = drawingCab("sinkBase", 900, 870, 576, "Sink cabinet — 90 wide");
  const a2Base2 = drawingCab("base", 1000, 870, 576, "Base door cabinet — 100 wide");
  const a2Oak = drawingCab("wall", 600, 500, 326, "Upper flap oak — 60 wide, shallow");
  const a2Fenix = drawingCab("wall", 600, 710, 576, "Upper flap FENIX — 60 wide, deep");
  const island1 = drawingCab("base", 800, 900, 776, "Island base cabinet — 80 wide (a)");
  const island2 = drawingCab("base", 800, 900, 776, "Island base cabinet — 80 wide (b)");
  const glass = drawingCab("tall", 600, 3250, 376, "Tall glass display cabinet — 60 wide");
  const cabinets = [a1Base, a1Tall, a1Upper, a2Base, a2Base2, a2Oak, a2Fenix, island1, island2, glass];
  const runs = [
    run("A1 Tall Wall", [
      { cab: a1Base, row: 0, col: 0 },
      { cab: a1Tall, row: 0, col: 1 },
      { cab: a1Upper, row: 1, col: 0 },
    ]),
    run("A2 Window Wall", [
      { cab: a2Base, row: 0, col: 0 },
      { cab: a2Base2, row: 0, col: 1 },
      { cab: a2Oak, row: 1, col: 0 },
      { cab: a2Fenix, row: 2, col: 0 },
    ]),
    run("Island", [
      { cab: island1, row: 0, col: 0 },
      { cab: island2, row: 0, col: 1 },
    ]),
    run("B1 Glass Cabinet", [{ cab: glass, row: 0, col: 0 }]),
  ];
  // Island end fillers: first cabinet starts 50mm in, like the drawing.
  runs[2].colGapsMm = {};
  runs[2].leftEndClearanceMm = 50;
  return { cabinets, runs, a1Base, a2Base, a2Oak, island1, glass };
}

function testFullRoomLayout() {
  const { cabinets, runs, a1Base, a2Base, a2Oak, island1, glass } = kitchenFixture();
  assert.equal(hasDrawingRuns(runs, cabinets), true);
  const layout = buildDrawingRoomLayout(runs, cabinets, S);
  assert.ok(layout, "drawing runs must produce a room layout");
  assert.equal(layout.cabinets.length, cabinets.length, "every cabinet placed once");

  const placement = new Map(layout.runs.map((r) => [r.runName, r.placement]));
  // L-SHAPE (user correction): A2 back + A1 LEFT, island in front, and the
  // separate B1 glass elevation must NOT form a U-shape third wall.
  assert.equal(placement.get("A2 Window Wall"), "back");
  assert.equal(placement.get("A1 Tall Wall"), "left");
  assert.equal(placement.get("Island"), "island");
  assert.equal(placement.get("B1 Glass Cabinet"), "front");
  assert.notEqual(placement.get("B1 Glass Cabinet"), "left");
  assert.notEqual(placement.get("B1 Glass Cabinet"), "right");

  const placed = (cab: Cabinet) => layout.cabinets.find((c) => c.id === cab.id)!;
  // Back wall: flush to back, facing front (rot 180), drawing x kept.
  assert.equal(placed(a2Base).plan?.rotDeg, 180);
  assert.equal(placed(a2Base).plan?.x, 0);
  assert.equal(placed(a2Base).plan!.z + a2Base.depth, layout.roomDepthMm);
  // Upper oak row keeps its elevation above the base row and shallow depth.
  assert.ok(placed(a2Oak).layout!.y >= 870, "oak upper sits above base cabinets");
  assert.equal(placed(a2Oak).plan!.z + a2Oak.depth, layout.roomDepthMm);
  assert.equal(placed(a2Oak).roomFinishColor, "#a9743f", "oak front colour");
  // Left wall (L-shape): flush to left wall, facing into room (rot 90),
  // drawing-left cabinet at the back corner, clear of the back run.
  assert.equal(placed(a1Base).plan?.rotDeg, 90);
  assert.equal(placed(a1Base).plan?.x, 0);
  assert.equal(
    placed(a1Base).plan!.z + a1Base.width,
    layout.roomDepthMm - 576,
    "A1 starts after the back run depth at the L corner",
  );
  // B1 glass: front/open side near the left corner, clear of the A1 run,
  // facing into the room (rot 0), with glass colour.
  assert.equal(placed(glass).plan?.rotDeg, 0);
  assert.equal(placed(glass).plan?.z, 0);
  assert.ok(placed(glass).plan!.x >= a1Base.depth, "B1 clear of the left wall run");
  assert.equal(placed(glass).roomFinishColor, "#b9cdd6");
  // Zero overlaps between any placed cabinets (plan footprint + height).
  const boxes = layout.cabinets.map((c) => {
    const side = c.plan!.rotDeg === 90 || c.plan!.rotDeg === 270;
    return {
      name: c.name,
      x1: c.plan!.x,
      x2: c.plan!.x + (side ? c.depth : c.width),
      z1: c.plan!.z,
      z2: c.plan!.z + (side ? c.width : c.depth),
      y1: c.layout!.y,
      y2: c.layout!.y + c.height,
    };
  });
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const overlap =
        a.x1 < b.x2 && b.x1 < a.x2 && a.z1 < b.z2 && b.z1 < a.z2 && a.y1 < b.y2 && b.y1 < a.y2;
      assert.equal(overlap, false, `overlap: ${a.name} vs ${b.name}`);
    }
  }
  // Island free-standing in front of the back wall with a walkway gap,
  // centred, fronts facing the open side.
  const isl = placed(island1);
  assert.equal(isl.plan?.rotDeg, 0);
  const backFrontZ = layout.roomDepthMm - 576;
  const islandBackZ = isl.plan!.z + island1.depth;
  assert.equal(backFrontZ - islandBackZ, 1000, "1000mm walkway behind island");
  assert.ok(isl.plan!.x > 0, "island centred, not against a wall");
  // Method still follows the active user on every placed clone.
  assert.ok(layout.cabinets.every((c) => c.methodId === null));
  // Room shell: 3 walls (open front), window opening, stone worktop.
  assert.equal(layout.room.walls.length, 3);
  assert.equal(layout.room.openings?.length, 1);
  assert.equal(layout.room.openings?.[0].kind, "window");
  // Drawing window 2690 wide clamped into this miniature room, sill/head
  // from the sheet (950 + 1190 = 2140 oak underside).
  const win = layout.room.openings![0];
  assert.equal(win.widthMm, Math.min(2690, layout.roomWidthMm));
  assert.equal(win.offsetMm, Math.max(0, Math.min(1860, layout.roomWidthMm - win.widthMm)));
  assert.equal(win.heightMm, 1190);
  assert.equal(win.sillMm, 950);
  assert.equal(win.label, "Window 2690×1240 (drawing, sill approx)");
  assert.equal(layout.room.countertop.autoFromBase, true);
  assert.equal(layout.room.countertop.thickness, 30);
  assert.equal(layout.room.countertop.backsplashH, 600, "stone splashback hint");
  // B1 oak middle band decor (390 at y=1400) in the glass front plane;
  // no arch cabinet in this fixture, so no arch frame fillers.
  const band = layout.room.fillers.filter((f) => f.id === "drawing-b1-oak-band");
  assert.equal(band.length, 1, "B1 oak band present");
  assert.equal(band[0].y, 1400);
  assert.equal(band[0].height, 390);
  assert.equal(band[0].width, glass.width);
  assert.equal(band[0].x, placed(glass).plan!.x);
  assert.equal(band[0].z, placed(glass).plan!.z + glass.depth + 2);
  assert.equal(band[0].depth, 18);
  assert.equal(band[0].mat, "mdf");
  assert.equal(band[0].finish, "oak");
  assert.equal(layout.room.fillers.some((f) => f.id.startsWith("drawing-arch-frame")), false);
  // Display handle styles on clones only: flap -> rail, glass -> bar.
  assert.equal(placed(a2Oak).handleStyle, "rail", "flap upper clone rail handle");
  assert.equal(placed(glass).handleStyle, "bar", "glass clone bar handle");
  assert.equal(a2Oak.handleStyle, undefined, "original cabinet untouched");
  assert.ok(layout.roomHeightMm >= 3250, "room height clears tallest cabinet");
  // Originals untouched (display clones only).
  assert.equal(a2Base.plan, undefined);
  assert.equal(a2Base.roomFinishColor, undefined);
}

function testNoDrawingNoRoom() {
  const cab = makeCabinet("base", 600, 870, 576, "Plain base", S);
  const runs = [run("Manual run", [{ cab, row: 0, col: 0 }])];
  assert.equal(hasDrawingRuns(runs, [cab]), false);
  assert.equal(buildDrawingRoomLayout(runs, [cab], S), null);
}

function testWardrobeSingleWall() {
  const c1 = drawingCab("tall", 800, 2400, 576, "Wardrobe tall 80");
  const c2 = drawingCab("tall", 800, 2400, 576, "Wardrobe tall 80 (b)");
  const runs = [run("Wardrobe Wall", [
    { cab: c1, row: 0, col: 0 },
    { cab: c2, row: 0, col: 1 },
  ])];
  const layout = buildDrawingRoomLayout(runs, [c1, c2], S);
  assert.ok(layout);
  assert.equal(layout.runs[0].placement, "back", "single wall run goes to back wall");
  assert.equal(layout.room.openings?.length, 0, "no window without a window wall");
}

function testClassifyAndColors() {
  const mk = (name: string, lengthMm: number) => ({ run: { id: name, name } as CabinetRun, lengthMm });
  const placement = classifyDrawingRuns([
    mk("Wall A", 3000),
    mk("Wall B", 5000),
    mk("Kitchen Island", 2400),
  ]);
  assert.equal(placement.get("Wall B"), "back", "longest wall is back when unnamed");
  assert.equal(placement.get("Wall A"), "left", "main remaining wall is left (L-shape)");
  assert.equal(placement.get("Kitchen Island"), "island");
  assert.equal(drawingFrontColor(drawingCab("wall", 600, 500, 326, "Oak flap")), "#a9743f");
  assert.equal(drawingFrontColor(drawingCab("wall", 600, 710, 576, "FENIX flap")), "#f4f1ea");
  // Arch surround is oak (stone shelves / tile back are not the front);
  // glass is checked before arch.
  assert.equal(
    drawingFrontColor(drawingCab("wall", 860, 1190, 326, "Arch niche — oak frame, stone shelves, patterned tile back")),
    "#a9743f",
    "arch front colour is oak, not stone tint",
  );
  assert.equal(drawingFrontColor(drawingCab("wall", 600, 500, 326, "Glass arch display")), "#b9cdd6");
}

function testExactDrawingPositions() {
  const { cabinets, runs, a2Oak, island1 } = kitchenFixture();
  // Precise drawing reading: oak row floats at 2140, island starts after a
  // 50mm end filler. Room layout must use these, not solver row heights.
  a2Oak.drawingRef = { ...a2Oak.drawingRef!, xPositionMm: 860, elevationMm: 2140, stackLevel: 1 };
  island1.drawingRef = { ...island1.drawingRef!, xPositionMm: 50, elevationMm: 0, stackLevel: 0 };
  const layout = buildDrawingRoomLayout(runs, cabinets, S);
  assert.ok(layout);
  const oak = layout.cabinets.find((c) => c.id === a2Oak.id)!;
  assert.equal(oak.layout?.y, 2140, "exact elevation kept");
  assert.equal(oak.plan?.x, 860, "exact x kept");
  const islandFillers = layout.room.fillers.filter((f) => f.label === "Island end filler");
  assert.equal(islandFillers.length, 2, "island end fillers from 50mm offset");
  assert.ok(islandFillers.every((f) => f.width === 50));
}

// Precision fixture at drawing scale: A2 back run 4760 long with the arch
// niche at x=0 (860 wide), so the sheet window (offset 1860, width 2690)
// fits unclamped; A1 left, island front, B1 glass front corner (L-shape).
function testPrecisionWindowAndDecor() {
  const at = (cab: Cabinet, x: number, y: number) => {
    cab.drawingRef = { ...cab.drawingRef!, xPositionMm: x, elevationMm: y };
    return cab;
  };
  const a1Base = drawingCab("cooktopBase", 900, 870, 576, "Magic corner cabinet (under hob)");
  const a1Tall = drawingCab("tall", 600, 2040, 576, "Pantry oak cabinet — 60 wide");
  const arch = at(
    drawingCab("wall", 860, 1190, 326, "Arch niche — oak frame, stone shelves, patterned tile back"),
    0,
    950,
  );
  const bases = [860, 1860, 2860].map((x, i) =>
    at(drawingCab("base", 1000, 870, 576, `Base cabinet ${i + 1} — 100 wide`), x, 0),
  );
  const baseD = at(drawingCab("base", 900, 870, 576, "Base cabinet 4 — 90 wide"), 3860, 0);
  const liftUp = at(drawingCab("wall", 600, 500, 326, "Lift-up flap FENIX — 60 wide"), 3860, 2140);
  const island1 = drawingCab("base", 800, 900, 776, "Island base cabinet — 80 wide (a)");
  const island2 = drawingCab("base", 800, 900, 776, "Island base cabinet — 80 wide (b)");
  const glass = drawingCab("tall", 600, 3250, 376, "Tall glass display cabinet — 60 wide");
  const cabinets = [a1Base, a1Tall, arch, ...bases, baseD, liftUp, island1, island2, glass];
  const runs = [
    run("A1 Tall Wall", [
      { cab: a1Base, row: 0, col: 0 },
      { cab: a1Tall, row: 0, col: 1 },
    ]),
    run("A2 Window Wall", [
      { cab: arch, row: 1, col: 0 },
      ...bases.map((cab, i) => ({ cab, row: 0, col: i })),
      { cab: baseD, row: 0, col: 3 },
      { cab: liftUp, row: 1, col: 3 },
    ]),
    run("Island", [
      { cab: island1, row: 0, col: 0 },
      { cab: island2, row: 0, col: 1 },
    ]),
    run("B1 Glass Cabinet", [{ cab: glass, row: 0, col: 0 }]),
  ];
  const layout = buildDrawingRoomLayout(runs, cabinets, S);
  assert.ok(layout);
  // L-shape unchanged.
  const placement = new Map(layout.runs.map((r) => [r.runName, r.placement]));
  assert.equal(placement.get("A2 Window Wall"), "back");
  assert.equal(placement.get("A1 Tall Wall"), "left");
  assert.equal(placement.get("Island"), "island");
  assert.equal(placement.get("B1 Glass Cabinet"), "front");
  // Sheet window, unclamped at this room width.
  assert.ok(layout.roomWidthMm >= 1860 + 2690);
  const win = layout.room.openings![0];
  assert.equal(win.widthMm, 2690);
  assert.equal(win.offsetMm, 1860);
  assert.equal(win.heightMm, 1190);
  assert.equal(win.sillMm, 950);
  assert.equal(win.label, "Window 2690×1240 (drawing, sill approx)");
  assert.equal(layout.room.countertop.backsplashH, 600);
  assert.equal(layout.room.countertop.thickness, 30);

  const placed = (cab: Cabinet) => layout.cabinets.find((c) => c.id === cab.id)!;
  // Arch clone: oak front, exact drawing x/elevation, on the back wall.
  assert.equal(placed(arch).roomFinishColor, "#a9743f");
  assert.equal(placed(arch).plan?.x, 0);
  assert.equal(placed(arch).layout?.y, 950);
  assert.equal(placed(liftUp).roomFinishColor, "#f4f1ea");
  assert.equal(placed(liftUp).handleStyle, "rail", "lift-up clone rail handle");
  assert.equal(placed(glass).handleStyle, "bar");
  assert.ok(layout.cabinets.every((c) => c.methodId === null), "method follows active user");

  // Arch oak frame fillers: left/right/top in the arch front plane.
  const frame = layout.room.fillers.filter((f) => f.id.startsWith("drawing-arch-frame"));
  assert.equal(frame.length, 3, "arch frame left+right+top");
  assert.ok(frame.every((f) => f.mat === "mdf" && f.finish === "oak" && f.depth === 18));
  const archClone = placed(arch);
  assert.ok(frame.every((f) => f.z === archClone.plan!.z - 2 - 18), "2mm clear of arch front");
  const byId = new Map(frame.map((f) => [f.id, f]));
  assert.equal(byId.get("drawing-arch-frame-left")!.x, archClone.plan!.x);
  assert.equal(byId.get("drawing-arch-frame-left")!.height, arch.height);
  assert.equal(byId.get("drawing-arch-frame-right")!.x, archClone.plan!.x + arch.width - 40);
  assert.equal(byId.get("drawing-arch-frame-top")!.y, 950 + arch.height - 40);
  assert.equal(byId.get("drawing-arch-frame-top")!.width, arch.width - 80);
  // B1 band present alongside.
  assert.equal(layout.room.fillers.filter((f) => f.id === "drawing-b1-oak-band").length, 1);
  // No decor panel overlaps any placed cabinet (3D).
  for (const f of layout.room.fillers) {
    for (const c of layout.cabinets) {
      const side = c.plan!.rotDeg === 90 || c.plan!.rotDeg === 270;
      const overlap =
        f.x < c.plan!.x + (side ? c.depth : c.width) &&
        c.plan!.x < f.x + f.width &&
        f.z < c.plan!.z + (side ? c.width : c.depth) &&
        c.plan!.z < f.z + f.depth &&
        f.y < c.layout!.y + c.height &&
        c.layout!.y < f.y + f.height;
      assert.equal(overlap, false, `decor ${f.id} overlaps ${c.name}`);
    }
  }
}

testFullRoomLayout();
testPrecisionWindowAndDecor();
testExactDrawingPositions();
testNoDrawingNoRoom();
testWardrobeSingleWall();
testClassifyAndColors();
console.log("PASS: roomAssembly.test.ts — full-room drawing layout checks passed.");
