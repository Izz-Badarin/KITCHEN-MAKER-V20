import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  assignEasyLayers,
  easyInsideText,
  easyLayerInputsFromCabinets,
  type EasyLayerInput,
} from "../src/lib/easyLayers";
import { DEFAULT_SETTINGS, makeCabinet, mkDoor } from "../src/lib/defaults";
import type { Settings } from "../src/types";

/* Node has no DOM — scene.ts bakes textures on a 2D canvas (same stub as
 * tests/explodeView.test.ts). Set it before importing the scene module. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).document = {
  documentElement: { classList: { contains: () => false } },
  createElement: () => {
    const ctx = {
      font: "", fillStyle: "", strokeStyle: "", lineWidth: 1, textAlign: "", textBaseline: "",
      createLinearGradient: () => ({ addColorStop: () => {} }),
      fillRect: () => {}, clearRect: () => {}, fill: () => {}, beginPath: () => {},
      moveTo: () => {}, lineTo: () => {}, stroke: () => {}, ellipse: () => {}, arc: () => {},
      rect: () => {}, roundRect: () => {}, fillText: () => {}, strokeText: () => {},
      measureText: (t: string) => ({ width: (t || "").length * 30 }),
    };
    return { width: 0, height: 0, style: {}, getContext: () => ctx };
  },
};

let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  if (ok) console.log("  PASS  " + label);
  else { failures++; console.log("  FAIL  " + label + (detail ? " — " + detail : "")); }
};

/* ---------- Master 45 (Rahat) assignment ---------- */

interface MasterCab {
  drawingId: string; name: string; cabinetType: string;
  width: number; height: number; depth: number; unit: string;
  wallLabel: string; xPositionMm: number | null; elevationMm: number | null;
  stackLevel: number | null;
}

const masterPath = [
  join(process.cwd(), "../../your_files/damo-result-rahat-master.json"),
  join(process.cwd(), "../your_files/damo-result-rahat-master.json"),
].find((p) => existsSync(p));
if (!masterPath) {
  console.log("SKIP: damo-result-rahat-master.json not present outside repo — skipping external master-fixture assertions");
} else {
const master = JSON.parse(readFileSync(masterPath, "utf8")) as {
  pages: Array<{ cabinets: MasterCab[] }>;
};
const masterCabs = master.pages.flatMap((p) => p.cabinets);
check("master has 45 cabinets", masterCabs.length === 45, `${masterCabs.length}`);

const inputs: EasyLayerInput[] = masterCabs.map((c) => ({
  id: c.drawingId,
  name: c.name,
  type: c.cabinetType,
  widthMm: c.width * 10, // master unit is cm
  heightMm: c.height * 10,
  depthMm: c.depth * 10,
  elevationMm: c.elevationMm ?? 0,
  xMm: c.xPositionMm,
  run: c.wallLabel,
  stackLevel: c.stackLevel,
}));
const result = assignEasyLayers(inputs);

for (const info of result.layerInfo) {
  console.log(`  Layer ${info.label} (${info.rangeLabel}, plane ${info.planeMm}mm) x${info.count}: ${info.ids.join(", ")}`);
}
console.log(
  `  Empty extension cells x${result.emptyExtensionCells.length}: ` +
    result.emptyExtensionCells.map((c) => `${c.baseCabinetId}(${c.run}, x${c.xMm}, w${c.widthMm}, ${c.yBottomMm}->${c.yTopMm})`).join(", "),
);

check("counts sum to 45", result.counts[1] + result.counts[2] + result.counts[3] + result.counts[4] === 45,
  JSON.stringify(result.counts));
check("counts 12/6/13/14", JSON.stringify(result.counts) === JSON.stringify({ 1: 12, 2: 6, 3: 13, 4: 14 }),
  JSON.stringify(result.counts));

const idsOf = (layer: 1 | 2 | 3 | 4) => [...result.byLayer[layer].map((a) => a.id)].sort();
assert.deepEqual(idsOf(1), ["A1-01", "A1-02", "A2-01", "A2-04", "A2-05", "A2-06", "A2-07", "A2-08", "A2-09", "A4-01", "A4-02", "A4-03"].sort());
assert.deepEqual(idsOf(2), ["A1-03", "A1-04", "A1-05", "A1-06", "A2-02", "B1-01"].sort());
assert.deepEqual(idsOf(3), ["A1-07", "A1-08", "A1-09", "A1-10", "A1-11", "A2-10", "A2-11", "A2-12", "A2-13", "A2-14", "A2-15", "A2-16", "B1-02"].sort());
assert.deepEqual(idsOf(4), ["A1-12", "A1-13", "A1-14", "A1-15", "A1-16", "A2-03", "A2-17", "A2-18", "A2-19", "A2-20", "A2-21", "A2-22", "A2-23", "B1-03"].sort());
check("exact IDs per layer", true);

const allIds = result.assignments.map((a) => a.id);
check("every ID exactly once", new Set(allIds).size === 45 && allIds.length === 45);

const byId = new Map(result.assignments.map((a) => [a.id, a]));
// Arch: base bottom, open arch extension, header top.
check("arch base A2-01 = BOTTOM", byId.get("A2-01")!.layer === 1);
check("open arch A2-02 = EXTENSION", byId.get("A2-02")!.layer === 2 && !byId.get("A2-02")!.isTallSpan);
check("arch header A2-03 = TOP", byId.get("A2-03")!.layer === 4);
// Tall span: counted once in EXTENSION, spans bottom->extension.
for (const id of ["A1-03", "A1-04", "A1-05", "A1-06", "B1-01"]) {
  const a = byId.get(id)!;
  check(`${id} tall span in EXTENSION`, a.layer === 2 && a.isTallSpan && a.spansLayers.includes(1) && a.spansLayers.includes(2),
    JSON.stringify(a.spansLayers));
}
// B1: lower glass extension (tall span), oak band mid, upper glass top.
check("B1-02 oak band = MID", byId.get("B1-02")!.layer === 3);
check("B1-03 upper glass = TOP", byId.get("B1-03")!.layer === 4);
// Island: bottom only.
for (const id of ["A4-01", "A4-02", "A4-03"]) check(`${id} island = BOTTOM`, byId.get(id)!.layer === 1);
// A2 two upper rows: oak row mid, FENIX row top.
check("A2 oak row = MID", byId.get("A2-10")!.layer === 3 && byId.get("A2-16")!.layer === 3);
check("A2 FENIX row = TOP", byId.get("A2-17")!.layer === 4 && byId.get("A2-23")!.layer === 4);

// Empty extension: A2 window bases + A1 hob bases + island; NOT arch base.
const emptyBaseIds = result.emptyExtensionCells.map((c) => c.baseCabinetId).sort();
assert.deepEqual(emptyBaseIds,
  ["A1-01", "A1-02", "A2-04", "A2-05", "A2-06", "A2-07", "A2-08", "A2-09", "A4-01", "A4-02", "A4-03"].sort());
check("11 empty extension cells (window + hob + island)", result.emptyExtensionCells.length === 11);
check("no empty cell above arch base / tall / B1",
  !emptyBaseIds.includes("A2-01") && result.emptyExtensionCells.every((c) => c.label === "NOTHING / EMPTY"));
const islandCell = result.emptyExtensionCells.find((c) => c.baseCabinetId === "A4-01")!;
check("island ghost from worktop to mid height", islandCell.yBottomMm === 850 && islandCell.yTopMm === 2140,
  `${islandCell.yBottomMm}->${islandCell.yTopMm}`);
const sinkCell = result.emptyExtensionCells.find((c) => c.baseCabinetId === "A2-07")!;
check("sink ghost up to oak row bottom", sinkCell.yBottomMm === 870 && sinkCell.yTopMm === 2140 && sinkCell.widthMm === 1000);
}

/* ---------- Generic project (no drawing) ---------- */
{
  const generic = assignEasyLayers([
    { id: "base1", name: "Base 60", type: "base", widthMm: 600, heightMm: 870, elevationMm: 0, xMm: 0, run: "Room" },
    { id: "tall1", name: "Pantry tall", type: "tall", widthMm: 600, heightMm: 2100, elevationMm: 0, xMm: 600, run: "Room" },
    { id: "wall1", name: "Wall flap", type: "wall", widthMm: 600, heightMm: 500, elevationMm: 1460, xMm: 0, run: "Room" },
    { id: "micro", name: "Microwave row", type: "wall", widthMm: 600, heightMm: 450, elevationMm: 1400, xMm: 1200, run: "Room" },
  ]);
  const g = new Map(generic.assignments.map((a) => [a.id, a.layer]));
  check("generic base/tall/wall/microwave layers",
    g.get("base1") === 1 && g.get("tall1") === 2 && g.get("wall1") === 3 && g.get("micro") === 3,
    JSON.stringify([...g]));
  check("generic: no empty cell where wall row is low over base... extension still empty",
    generic.emptyExtensionCells.length === 1 && generic.emptyExtensionCells[0].baseCabinetId === "base1");
}

/* ---------- Adapter + INSIDE text ---------- */
const S: Settings = { ...DEFAULT_SETTINGS };
{
  const cab = makeCabinet("base", 900, 870, 576, "A2-07 sink cabinet", S, { hasToeKick: true, kickHeight: 100 });
  cab.hasFronts = true;
  cab.drawingRef = {
    importId: "imp", drawingCabId: "A2-07", pageIds: [], generatedAt: 0,
    wallLabel: "A2 Window Wall", xPositionMm: 2460, elevationMm: 0, stackLevel: 0,
  };
  cab.rows = [{ id: "r1", h: 770, columns: [{ id: "c1", width: 0, shelves: 1, drawers: [], door: mkDoor("double") } as never] }];
  const [input] = easyLayerInputsFromCabinets([cab]);
  check("adapter uses drawingRef x/elevation/run/stack",
    input.xMm === 2460 && input.elevationMm === 0 && input.run === "A2 Window Wall" && input.stackLevel === 0);
  check("INSIDE text: sink + shelf + doors", easyInsideText(cab) === "INSIDE: SINK + 1 SHELF + 2 DOORS", easyInsideText(cab));

  const drawers = makeCabinet("base", 600, 870, 576, "Drawer base", S);
  drawers.rows = [{
    id: "r1", h: 770,
    columns: [{
      id: "c1", width: 0, shelves: 0, door: null,
      drawers: [1, 2, 3].map((i) => ({ id: `d${i}`, hidden: false, frontHeight: 250, slideDepthCm: 50, frontMdf: true })),
    } as never],
  }];
  check("INSIDE text: 3 drawers", easyInsideText(drawers) === "INSIDE: 3 DRAWERS", easyInsideText(drawers));
}

/* ---------- Hide Fronts (scene) ---------- */

async function hideFrontsTests() {
  const { applyFrontsHidden, buildCabinetGroup, collectFrontObjects, isFrontObject } =
    await import("../src/three/scene");

  const doorCab = makeCabinet("doorBase", 600, 870, 576, "DoorShelf", S);
  doorCab.hasFronts = true;
  doorCab.hasToeKick = true;
  doorCab.kickHeight = 100;
  doorCab.rows = [{ id: "r1", h: 770, columns: [{ id: "c1", width: 0, shelves: 2, drawers: [], door: mkDoor("double") } as never] }];

  const drawerCab = makeCabinet("base", 600, 870, 576, "Drawers", S);
  drawerCab.hasFronts = true;
  drawerCab.isKitchen = true;
  drawerCab.rows = [{
    id: "r1", h: 770,
    columns: [{
      id: "c1", width: 0, shelves: 0, door: null,
      drawers: [1, 2].map((i) => ({ id: `d${i}`, hidden: false, frontHeight: 385, slideDepthCm: 50, frontMdf: true })),
    } as never],
  }];

  const glassCab = makeCabinet("tall", 600, 1400, 376, "B1 glass", S);
  glassCab.hasFronts = true;
  glassCab.rows = [{ id: "r1", h: 1400, columns: [{ id: "c1", width: 0, shelves: 3, drawers: [], door: mkDoor("double", { material: "glass" }) } as never] }];

  const builts = [doorCab, drawerCab, glassCab].map((c) => buildCabinetGroup(c, S));
  const roots = builts.map((b) => b.group);

  const visibleByTag = (tag: string) => {
    let total = 0, visible = 0;
    for (const root of roots) {
      root.traverse((o) => {
        if (o.userData?.tag !== tag) return;
        total++;
        let cur: typeof o | null = o;
        let vis = true;
        while (cur) { if (!cur.visible) { vis = false; break; } cur = cur.parent; }
        if (vis) visible++;
      });
    }
    return { total, visible };
  };
  const drawerFronts = () => {
    let total = 0, visible = 0;
    for (const root of roots) root.traverse((o) => {
      if (o.userData?.panelKey !== "drawer-front") return;
      total++; if (o.visible) visible++;
    });
    return { total, visible };
  };

  check("fronts exist before hide", collectFrontObjects(roots[0]).length > 0 && drawerFronts().total === 2,
    `door fronts=${collectFrontObjects(roots[0]).length} drawerFronts=${drawerFronts().total}`);
  const carcassBefore = visibleByTag("carcass");
  const shelfBefore = visibleByTag("shelf");
  const drawerBoxBefore = visibleByTag("drawer");
  check("carcass/shelf/drawer-box present", carcassBefore.total > 0 && shelfBefore.total > 0 && drawerBoxBefore.total > 2,
    JSON.stringify({ carcassBefore, shelfBefore, drawerBoxBefore }));

  // Pre-hide one front manually: restore must return THAT exact state.
  const preHidden = collectFrontObjects(roots[0])[0];
  preHidden.visible = false;

  let entries = applyFrontsHidden(roots, true, []);
  check("hide: door fronts hidden", visibleByTag("door").visible === 0, JSON.stringify(visibleByTag("door")));
  check("hide: handles hidden", visibleByTag("handle").visible === 0, JSON.stringify(visibleByTag("handle")));
  check("hide: drawer fronts hidden", drawerFronts().visible === 0, JSON.stringify(drawerFronts()));
  check("hide: glass door hidden", builts[2].doors.every((d) => {
    let anyVisibleMesh = false;
    d.node.traverse((o) => {
      if (!(o as { isMesh?: boolean }).isMesh) return;
      let cur: typeof o | null = o;
      let vis = true;
      while (cur) { if (!cur.visible) { vis = false; break; } cur = cur.parent; }
      if (vis) anyVisibleMesh = true;
    });
    return !anyVisibleMesh;
  }));
  check("hide: carcass still visible", visibleByTag("carcass").visible === carcassBefore.visible);
  check("hide: shelves still visible", visibleByTag("shelf").visible === shelfBefore.visible);
  check("hide: drawer boxes still visible (only fronts gone)",
    visibleByTag("drawer").visible === drawerBoxBefore.visible - 2,
    `${visibleByTag("drawer").visible} vs ${drawerBoxBefore.visible}`);

  entries = applyFrontsHidden(roots, false, entries);
  check("show: fronts restored", visibleByTag("door").visible > 0 && drawerFronts().visible === 2);
  check("show: exact previous visibility restored (pre-hidden stays hidden)", preHidden.visible === false);
  check("show: entries cleared", entries.length === 0);

  // Rebuild preservation is the viewer's job (flag + applyFrontsHidden on
  // fresh roots in setData); simulate a rebuild with the flag still on.
  const rebuilt = buildCabinetGroup(doorCab, S);
  const rebuiltEntries = applyFrontsHidden([rebuilt.group], true, []);
  check("rebuild with flag on: fresh fronts hidden immediately",
    collectFrontObjects(rebuilt.group).every((o) => !o.visible) && rebuiltEntries.length > 0);
  check("isFrontObject: shelf/carcass are not fronts",
    !isFrontObject({ userData: { tag: "shelf" } } as never) &&
    !isFrontObject({ userData: { tag: "carcass" } } as never) &&
    isFrontObject({ userData: { panelKey: "drawer-front" } } as never));
}

hideFrontsTests()
  .then(() => {
    if (failures > 0) {
      console.error(`easyLayers: ${failures} failure(s)`);
      process.exit(1);
    }
    console.log("easyLayers: all checks passed");
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
