import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, makeCabinet } from "../src/lib/defaults";
import {
  buildDrawingRoomLayout,
  classifyDrawingRuns,
  drawingFrontColor,
  drawingFrontMaterialCode,
  hasDrawingRuns,
} from "../src/lib/roomAssembly";
import { generateRoomParts } from "../src/lib/polyboard";
import type { Cabinet, CabinetRun, ProjectInfo, Settings } from "../src/types";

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
  // U-SHAPE (user decision 2026-12-29): A2 sink/window BACK, A1 tall/
  // appliance RIGHT, B1 glass LEFT opposite A1, island centre-front.
  assert.equal(placement.get("A2 Window Wall"), "back");
  assert.equal(placement.get("A1 Tall Wall"), "right");
  assert.equal(placement.get("Island"), "island");
  assert.equal(placement.get("B1 Glass Cabinet"), "left");

  const placed = (cab: Cabinet) => layout.cabinets.find((c) => c.id === cab.id)!;
  // Back wall at z=0: flush to back, fronts facing +z/front (rot 0),
  // drawing x kept (x increases to viewer's right facing the back wall).
  assert.equal(placed(a2Base).plan?.rotDeg, 0);
  assert.equal(placed(a2Base).plan?.x, 0);
  assert.equal(placed(a2Base).plan!.z, 0);
  // Upper oak row keeps its elevation above the base row and shallow depth.
  assert.ok(placed(a2Oak).layout!.y >= 870, "oak upper sits above base cabinets");
  assert.equal(placed(a2Oak).plan!.z, 0);
  assert.equal(placed(a2Oak).roomFinishColor, "#a9743f", "oak front colour");
  // Right wall (U-shape): flush to right wall, facing into room (rot 270),
  // drawing-left cabinet at the back-right corner, clear of the back run.
  assert.equal(placed(a1Base).plan?.rotDeg, 270);
  assert.equal(placed(a1Base).plan!.x + a1Base.depth, layout.roomWidthMm, "A1 on viewer's right");
  assert.equal(
    placed(a1Base).plan!.z,
    576,
    "A1 drawing-left starts after the back run depth at the back-right corner, runs +z to front",
  );
  // B1 glass: LEFT wall opposite A1, flush left, facing into the room
  // (rot 90), meeting the back run at the back-left corner, glass colour.
  assert.equal(placed(glass).plan?.rotDeg, 90);
  assert.equal(placed(glass).plan?.x, 0, "B1 on viewer's left wall");
  assert.equal(
    placed(glass).plan!.z,
    576,
    "B1 drawing-left aligned after A2 depth at the back-left corner, runs +z to front",
  );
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
  // Island free-standing in front of the back wall (larger z) with a
  // walkway gap, centred, door fronts facing -z toward the back run
  // (rot 180), stool/tile side toward the front/camera.
  const isl = placed(island1);
  assert.equal(isl.plan?.rotDeg, 180);
  const backFrontZ = 576;
  assert.equal(isl.plan!.z - backFrontZ, 1000, "1000mm walkway between back fronts and island doors");
  assert.ok(isl.plan!.x > 0, "island centred, not against a wall");
  // Method still follows the active user on every placed clone.
  assert.ok(layout.cabinets.every((c) => c.methodId === null));
  // Room shell: 3 walls (open front), window opening, stone worktop.
  assert.equal(layout.room.walls.length, 3);
  assert.equal(layout.room.openings?.length, 1);
  assert.equal(layout.room.openings?.[0].kind, "window");
  // PDF window 2690 wide clamped into this miniature room: left edge
  // 1530 from A2 datum, sill 1000, height 1100.
  const win = layout.room.openings![0];
  assert.equal(win.widthMm, Math.min(2690, layout.roomWidthMm));
  assert.equal(win.offsetMm, Math.max(0, Math.min(1530, layout.roomWidthMm - win.widthMm)));
  assert.equal(win.heightMm, 1100);
  assert.equal(win.sillMm, 1000);
  assert.equal(win.label, "Window 2690×1100 (PDF, sill 1000)");
  // Walls: back at z=0 left->right, left x=0 back->front, right x=width.
  const [backWall, leftWall, rightWall] = layout.room.walls;
  assert.deepEqual([backWall.x1, backWall.y1, backWall.x2, backWall.y2], [0, 0, layout.roomWidthMm, 0]);
  assert.deepEqual([leftWall.x1, leftWall.y1, leftWall.x2, leftWall.y2], [0, 0, 0, layout.roomDepthMm]);
  assert.deepEqual([rightWall.x1, rightWall.y1, rightWall.x2, rightWall.y2], [layout.roomWidthMm, layout.roomDepthMm, layout.roomWidthMm, 0]);
  assert.equal(layout.room.countertop.autoFromBase, true);
  assert.equal(layout.room.countertop.thickness, 30);
  assert.equal(layout.room.countertop.backsplashH, 0, "no auto splashback (explicit wall-edge decor instead)");
  // (Splashback segments are asserted at drawing scale in the precision
  // fixture; this miniature room clamps the window over the whole run.)
  // B1 oak middle band decor (390 at y=1400) in the left-wall front plane;
  // no arch cabinet in this fixture, so no arch frame fillers.
  const band = layout.room.fillers.filter((f) => f.id === "drawing-b1-oak-band");
  assert.equal(band.length, 1, "B1 oak band present");
  assert.equal(band[0].y, 1400);
  assert.equal(band[0].height, 390);
  assert.equal(band[0].width, 18);
  assert.equal(band[0].x, placed(glass).plan!.x + glass.depth + 2);
  assert.equal(band[0].z, placed(glass).plan!.z);
  assert.equal(band[0].depth, glass.width);
  assert.equal(band[0].mat, "mdf");
  assert.equal(band[0].finish, "oak");
  assert.equal(band[0].decor, "oak", "scene renders band oak, not global MDF colour");
  assert.equal(band[0].displayOnly, true);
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
  assert.equal(placement.get("Wall A"), "right", "main remaining wall is right (U-shape)");
  assert.equal(placement.get("Kitchen Island"), "island");
  // Rahat U-shape keywords: sink/window back, appliance/tall right,
  // glass/B1 left, island centre, any further wall front.
  const rahat = classifyDrawingRuns([
    mk("A1 Appliance + Pantry Wall (Tall)", 4040),
    mk("A2 Sink Wall — Window Back", 5730),
    mk("Island", 2500),
    mk("B1 Glass Cabinet", 600),
    mk("Extra Wall", 1200),
  ]);
  assert.equal(rahat.get("A2 Sink Wall — Window Back"), "back");
  assert.equal(rahat.get("A1 Appliance + Pantry Wall (Tall)"), "right");
  assert.equal(rahat.get("B1 Glass Cabinet"), "left");
  assert.equal(rahat.get("Island"), "island");
  assert.equal(rahat.get("Extra Wall"), "front", "further wall goes front, left taken by B1");
  // B1 code alone (no glass word) still goes left; sink alone goes back.
  const coded = classifyDrawingRuns([
    mk("Sink Wall", 3000),
    mk("Tall Wall", 3000),
    mk("B1 Cabinet", 600),
  ]);
  assert.equal(coded.get("Sink Wall"), "back");
  assert.equal(coded.get("Tall Wall"), "right");
  assert.equal(coded.get("B1 Cabinet"), "left");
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
  const islandFillers = layout.room.fillers.filter((f) => f.label.startsWith("Island end filler"));
  assert.equal(islandFillers.length, 2, "island end fillers from 50mm offset");
  assert.ok(islandFillers.every((f) => f.width === 50));
}

// Precision fixture at drawing scale: A2 back run 4760 long with the arch
// niche at x=0 (860 wide), so the PDF window (offset 1530, width 2690)
// fits unclamped; A1 right, island centre-front, B1 glass left (U-shape).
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
  // U-shape placements.
  const placement = new Map(layout.runs.map((r) => [r.runName, r.placement]));
  assert.equal(placement.get("A2 Window Wall"), "back");
  assert.equal(placement.get("A1 Tall Wall"), "right");
  assert.equal(placement.get("Island"), "island");
  assert.equal(placement.get("B1 Glass Cabinet"), "left");
  // PDF window, unclamped at this room width (left datum 153cm).
  assert.ok(layout.roomWidthMm >= 1530 + 2690);
  const win = layout.room.openings![0];
  assert.equal(win.widthMm, 2690);
  assert.equal(win.offsetMm, 1530);
  assert.equal(win.heightMm, 1100);
  assert.equal(win.sillMm, 1000);
  assert.equal(win.label, "Window 2690×1100 (PDF, sill 1000)");
  assert.equal(layout.room.countertop.backsplashH, 0);
  assert.equal(layout.room.countertop.thickness, 30);
  // Stone splashback on the back-wall edge, split around arch + window:
  // full-height segments either side of the window, low strip under sill.
  const splash = layout.room.fillers.filter((f) => f.id.startsWith("drawing-splashback-back") || f.id.startsWith("drawing-splashback-window"));
  assert.ok(splash.length >= 3, "splashback segments present");
  assert.ok(
    splash.every((f) => f.decor === "stone-a" && f.displayOnly && f.z === 0),
    "splashback against back wall plane z=0 (not front edge), display only",
  );
  assert.ok(splash.some((f) => f.x === 860 && f.x + f.width === 1530 && f.height === 1240), "left of window, worktop to oak underside");
  assert.ok(splash.some((f) => f.x === 1530 && f.height === 100), "low strip under window sill 1000");

  const placed = (cab: Cabinet) => layout.cabinets.find((c) => c.id === cab.id)!;
  // Arch clone: oak front, exact drawing x/elevation, on the back wall.
  assert.equal(placed(arch).roomFinishColor, "#a9743f");
  assert.equal(placed(arch).plan?.x, 0);
  assert.equal(placed(arch).layout?.y, 950);
  // ORIENTATION (anti-mirror): facing the back wall, arch at small x is
  // viewer's LEFT, sink/base row centre, tall/return column large x is
  // viewer's RIGHT; A1 flush right, B1 flush left, back rot 0 at z=0.
  assert.ok(placed(arch).plan!.x < placed(bases[1]).plan!.x, "arch left of sink/base row");
  assert.ok(placed(bases[1]).plan!.x < placed(liftUp).plan!.x, "base row left of tall/return column");
  assert.equal(placed(arch).plan?.rotDeg, 0);
  assert.ok(placed(arch).plan!.z <= 576, "arch on back wall (z near 0)");
  assert.equal(placed(bases[0]).plan!.z, 0, "back bases flush z=0");
  assert.equal(placed(a1Base).plan!.x + a1Base.depth, layout.roomWidthMm, "A1 right wall");
  assert.equal(placed(glass).plan!.x, 0, "B1 left wall");
  assert.equal(placed(island1).plan?.rotDeg, 180, "island doors face -z/back");
  assert.equal(placed(liftUp).roomFinishColor, "#f4f1ea");
  assert.equal(placed(liftUp).handleStyle, "rail", "lift-up clone rail handle");
  assert.equal(placed(glass).handleStyle, "bar");
  assert.ok(layout.cabinets.every((c) => c.methodId === null), "method follows active user");

  // Geometric arch: one arched oak frame ring (arc top, radius approx
  // 380 for the 760 inner opening) + patterned tile back inside.
  const frame = layout.room.fillers.filter((f) => f.id === "drawing-arch-frame");
  assert.equal(frame.length, 1, "single geometric arch frame");
  assert.equal(frame[0].shape, "archFrame");
  assert.equal(frame[0].decor, "oak");
  assert.equal(frame[0].finish, "oak");
  assert.equal(frame[0].displayOnly, true);
  assert.equal(frame[0].archInnerWidthMm, 760);
  assert.equal(frame[0].archRadiusMm, 380);
  const archClone = placed(arch);
  assert.equal(frame[0].x, archClone.plan!.x);
  assert.equal(frame[0].y, 950);
  assert.equal(frame[0].width, arch.width);
  assert.equal(frame[0].height, arch.height);
  assert.equal(frame[0].z, archClone.plan!.z + arch.depth + 2, "2mm clear of arch front (+z face)");
  const tileBack = layout.room.fillers.find((f) => f.id === "drawing-arch-tile-back")!;
  assert.ok(tileBack, "arch tile back present");
  assert.equal(tileBack.shape, "archPanel");
  assert.equal(tileBack.decor, "tile-b", "TILE_B decorative tile, not stone");
  assert.equal(tileBack.width, 760);
  assert.equal(tileBack.archRadiusMm, 380);
  assert.equal(tileBack.z, archClone.plan!.z + 5, "tile back inside niche near back wall");
  // B1 band present alongside.
  assert.equal(layout.room.fillers.filter((f) => f.id === "drawing-b1-oak-band").length, 1);
  // No decor panel overlaps any placed cabinet (3D), except the arch
  // tile back / stone shelves which sit inside the open arch niche.
  for (const f of layout.room.fillers) {
    for (const c of layout.cabinets) {
      if ((f.id === "drawing-arch-tile-back" || f.id.startsWith("drawing-arch-stone-shelf")) && c.id === arch.id) continue;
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


// Render fidelity: appliance decor, island tile, closures/gypsum, friendly
// run names keep U placement, old-generation display-row repairs, and
// manufacturing cabinets are never mutated by display clones/decor.
function testRenderFidelityDecor() {
  const at = (cab: Cabinet, x: number, y: number, notes: string) => {
    cab.drawingRef = { ...cab.drawingRef!, xPositionMm: x, elevationMm: y, translatedNotes: notes };
    return cab;
  };
  // Oven tower as generated BEFORE the mapping fix: one internal drawer.
  const oven = at(
    drawingCab("tall", 600, 2040, 576, "Oven & microwave tower — 60 wide"),
    0,
    0,
    "INSIDE: drawer below, built-in oven opening approx 60cm high, microwave opening approx 43cm high, FENIX door/flap above approx 57cm. Appliances dark glass fronts in render.",
  );
  oven.hasToeKick = true;
  oven.kickHeight = 100;
  oven.rows = [
    {
      id: "old-row",
      h: 1940,
      columns: [
        {
          id: "old-col",
          width: 0,
          shelves: 0,
          door: null,
          drawers: [
            { id: "old-dr", frontHeight: 1940, frontMdf: false, hidden: false, slideDepthCm: 50 },
          ],
        },
      ],
    },
  ];
  const pantry = at(
    drawingCab("tall", 600, 2040, 576, "Pantry cabinet — 60 wide"),
    600,
    0,
    "INSIDE: 3 internal drawers lower, shelves upper, one tall FENIX door front.",
  );
  pantry.rows = [
    {
      id: "p-low",
      h: 820,
      columns: [
        {
          id: "p-low-col",
          width: 0,
          shelves: 0,
          door: null,
          drawers: [240, 290, 290].map((frontHeight, i) => ({
            id: `p-dr-${i}`,
            frontHeight,
            frontMdf: false,
            hidden: false,
            slideDepthCm: 50,
          })),
        },
      ],
    },
    {
      id: "p-up",
      h: 1120,
      columns: [
        {
          id: "p-up-col",
          width: 0,
          shelves: 3,
          drawers: [],
          door: {
            type: "single" as const,
            style: "overlay" as const,
            swing: "left" as const,
            material: "mdf" as const,
            mdfThk: 19,
            hingeBrand: "Universal 35mm",
            hasHandle: true,
            handlePos: "top" as const,
          },
        },
      ],
    },
  ];
  const fridge = at(
    drawingCab("fridgeHousing", 1200, 2040, 626, "Flush fridge housing — 120 wide"),
    1200,
    0,
    "INSIDE: flush fridge, two tall FENIX front panels 60+60.",
  );
  fridge.rows = [
    {
      id: "f-row",
      h: 1940,
      columns: [
        {
          id: "f-col",
          width: 0,
          shelves: 0,
          drawers: [],
          door: {
            type: "single" as const,
            style: "overlay" as const,
            swing: "left" as const,
            material: "mdf" as const,
            mdfThk: 19,
            hingeBrand: "Universal 35mm",
            hasHandle: true,
            handlePos: "top" as const,
          },
        },
      ],
    },
  ];
  const topFlap = at(
    drawingCab("wall", 1200, 710, 576, "Upper flap cabinet — 120 wide, top row"),
    0,
    2640,
    "INSIDE: 1 shelf, lift-up flap front. Closure above: 25cm cabinet closure + 15cm gypsum.",
  );
  const sink = at(drawingCab("sinkBase", 900, 870, 576, "Sink cabinet — 90 wide"), 0, 0, "Sink");
  const island = at(
    drawingCab("base", 800, 900, 776, "Island base cabinet — 80 wide"),
    50,
    0,
    "Stone top; stool side back panel patterned tile (B) in render. Island total 250 = 5 filler + cabinets + 5 filler.",
  );
  const cabinets = [oven, pantry, fridge, topFlap, sink, island];
  const runs = [
    run("A1 Appliance + Pantry Wall (Tall)", [
      { cab: oven, row: 0, col: 0 },
      { cab: pantry, row: 0, col: 1 },
      { cab: fridge, row: 0, col: 2 },
      { cab: topFlap, row: 1, col: 0 },
    ]),
    run("A2 Sink Wall — Window Back", [{ cab: sink, row: 0, col: 0 }]),
    run("Island", [{ cab: island, row: 0, col: 0 }]),
  ];
  const ovenRowsBefore = JSON.stringify(oven.rows);
  const pantryRowsBefore = JSON.stringify(pantry.rows);
  const layout = buildDrawingRoomLayout(runs, cabinets, S);
  assert.ok(layout);
  // Friendly names keep classification keywords -> U placements.
  const placement = new Map(layout.runs.map((r) => [r.runName, r.placement]));
  assert.equal(placement.get("A2 Sink Wall — Window Back"), "back");
  assert.equal(placement.get("A1 Appliance + Pantry Wall (Tall)"), "right");
  assert.equal(placement.get("Island"), "island");

  const placed = (cab: Cabinet) => layout.cabinets.find((c) => c.id === cab.id)!;
  // Oven clone: FENIX (not glass from notes), no flap handle, rows repaired
  // to drawer 340 + oven 600 + microwave 430 + flap 570 on the clone only.
  assert.equal(placed(oven).roomFinishColor, "#f4f1ea");
  assert.notEqual(placed(oven).handleStyle, "rail");
  assert.deepEqual(placed(oven).rows.map((r) => r.h), [340, 600, 430, 570]);
  assert.equal(placed(oven).rows[0].columns[0].drawers[0].frontMdf, true);
  assert.equal(placed(oven).rows[3].columns[0].door?.type, "single");
  // Pantry clone: one tall full-height door; fridge clone: 60+60 pair.
  assert.equal(placed(pantry).rows[1].columns[0].door?.full, true);
  assert.equal(placed(fridge).rows[0].columns[0].door?.type, "double");
  // Manufacturing cabinets untouched, method follows active user.
  assert.equal(JSON.stringify(oven.rows), ovenRowsBefore);
  assert.equal(JSON.stringify(pantry.rows), pantryRowsBefore);
  assert.equal(fridge.rows[0].columns[0].door?.type, "single");
  assert.ok(layout.cabinets.every((c) => c.methodId === null));

  // Dark appliance decor sized from the openings, on the right-wall front
  // plane (x = cabinet plan.x - 2 - 18), display only.
  assert.equal(placed(oven).plan?.rotDeg, 270);
  assert.equal(placed(oven).plan!.x + oven.depth, layout.roomWidthMm, "A1 flush to right wall");
  const ovenFront = layout.room.fillers.find((f) => f.id.startsWith("drawing-appliance-oven-") && !f.id.includes("handle"))!;
  assert.ok(ovenFront, "oven dark front decor");
  assert.equal(ovenFront.decor, "appliance");
  assert.equal(ovenFront.displayOnly, true);
  assert.equal(ovenFront.y, 443); // 100 kick + 340 drawer + 3
  assert.equal(ovenFront.height, 594);
  assert.equal(ovenFront.x, placed(oven).plan!.x - 2 - 18);
  const microFront = layout.room.fillers.find((f) => f.id.startsWith("drawing-appliance-microwave-") && !f.id.includes("handle"))!;
  assert.equal(microFront.y, 1043);
  assert.equal(microFront.height, 424);

  // Island tile stool-side back: max-z/front face facing camera,
  // spanning filler+cabinet+filler; doors face -z (rot 180).
  const tile = layout.room.fillers.find((f) => f.id.startsWith("drawing-island-tile-back"))!;
  assert.ok(tile, "island tile back decor");
  assert.equal(tile.decor, "tile-b", "island stool side is TILE_B, not STONE_B");
  assert.equal(tile.displayOnly, true);
  assert.equal(placed(island).plan?.rotDeg, 180);
  assert.equal(tile.z, placed(island).plan!.z + island.depth + 2, "tile on front/max-z face");
  assert.ok(tile.z > placed(island).plan!.z + island.depth / 2, "tile z beyond island centre z");
  assert.ok(tile.z >= placed(island).plan!.z + island.depth);
  assert.equal(tile.width, 900); // 50 filler + 800 cabinet + 50 filler
  assert.equal(tile.height, 900);
  const endFillers = layout.room.fillers.filter((f) => f.label.startsWith("Island end filler"));
  assert.equal(endFillers.length, 2);
  assert.ok(endFillers.every((f) => f.width === 50 && f.decor === "fenix" && f.displayOnly));
  assert.ok(endFillers.every((f) => f.z === placed(island).plan!.z), "end fillers at islandZ");

  // Closure 250 + gypsum 150 above the A1 top row (top 3350 -> ceiling 3750).
  const closure = layout.room.fillers.find((f) => f.id.startsWith("drawing-closure-right"))!;
  assert.ok(closure, "A1 closure decor");
  assert.equal(closure.y, 3350);
  assert.equal(closure.height, 250);
  const gypsum = layout.room.fillers.find((f) => f.id === "drawing-gypsum-right")!;
  assert.equal(gypsum.y, 3600);
  assert.equal(gypsum.height, 150);
  assert.equal(gypsum.decor, "gypsum");
  assert.equal(layout.roomHeightMm, 3750);
  // Every decor strip is display-only (never a manufacturing part), even
  // if the room config were persisted into a project.
  assert.ok(layout.room.fillers.every((f) => f.displayOnly === true));
  const project = { name: "K", room: layout.room } as unknown as ProjectInfo;
  assert.equal(generateRoomParts(project, layout.cabinets, S).length, 0);
}

testFullRoomLayout();
testRenderFidelityDecor();
testPrecisionWindowAndDecor();
testExactDrawingPositions();
testNoDrawingNoRoom();
testWardrobeSingleWall();
testClassifyAndColors();
// Material codes stay distinct: D=FENIX0029, E=oak, GLASS; STONE_A/TILE_B decor above.
assert.equal(drawingFrontMaterialCode(drawingCab("wall", 600, 500, 326, "Oak flap")), "E_OAK");
assert.equal(drawingFrontMaterialCode(drawingCab("wall", 600, 710, 576, "FENIX Bianco Male 0029 flap")), "D_FENIX0029");
assert.equal(drawingFrontMaterialCode(drawingCab("tall", 600, 3250, 376, "Tall glass display cabinet")), "GLASS");
assert.equal(drawingFrontMaterialCode(drawingCab("base", 600, 870, 576, "Base cabinet")), "UNKNOWN");

console.log("PASS: roomAssembly.test.ts — full-room drawing layout checks passed.");
