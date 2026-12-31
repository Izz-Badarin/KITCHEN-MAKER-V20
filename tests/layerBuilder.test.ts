import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  applyPlanPositionsToCabinets,
  buildCabinetsFromPlan,
  clampItemToRoom,
  emptyExtensionGhosts,
  emptyLayerPlan,
  generateCabinetSpecs,
  isLayerBuilderCabinet,
  itemElevationMm,
  itemFootprint,
  makePlanItem,
  mergeGeneratedCabinets,
  overlappingItemIds,
  planCounts,
  planFromCabinets,
  rotatePlanItem,
  snapMm,
  type LayerPlan,
} from "../src/lib/layerBuilder";
import { buildLayerBuilderRoomLayout } from "../src/lib/roomAssembly";
import { DEFAULT_SETTINGS } from "../src/lib/defaults";
import type { Cabinet } from "../src/types";

let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  if (ok) console.log("  PASS  " + label);
  else { failures++; console.log("  FAIL  " + label + (detail ? " — " + detail : "")); }
};

/* ---------- snap / place / rotate / clamp ---------- */

check("snap 5cm", snapMm(1234, true) === 1250 && snapMm(1224, true) === 1200 && snapMm(1234, false) === 1234);

const plan: LayerPlan = emptyLayerPlan(5400, 4600);
// Bottom run on back wall: drawers 60, sink 100, doors 60
const d1 = makePlanItem(plan, 1, "drawers", 600, 300, 300, { material: "fenix" });
const sink = makePlanItem(plan, 1, "sink", 1000, 1100, 300, {});
const doors = makePlanItem(plan, 1, "doors", 600, 1900, 300, {});
plan.items.push(d1, sink, doors);
check("place bottom snapped to back wall", d1.xMm === 0 && d1.zMm === 0 && sink.xMm === 600 && doors.xMm === 1600,
  JSON.stringify(plan.items.map((i) => [i.xMm, i.zMm])));
check("bottom defaults H870 D600(box)", d1.heightMm === 870 && d1.depthMm === 600 && itemElevationMm(d1) === 0);

// Extension: tall span at right end + empty marker above sink
const tall = makePlanItem(plan, 2, "tall", 600, 2500, 300, {});
const emptyMark = makePlanItem(plan, 2, "empty", 1000, 1100, 300, {});
plan.items.push(tall, emptyMark);
check("tall span elevation 0 height 2140", tall.span === true && itemElevationMm(tall) === 0 && tall.heightMm === 2140);
// Mid + top above bottom run
const mid = makePlanItem(plan, 3, "doors", 1200, 900, 175, { material: "oak" });
const top = makePlanItem(plan, 4, "doors", 1200, 900, 300, {});
plan.items.push(mid, top);
check("mid elev 2140 H500 D350 oak", itemElevationMm(mid) === 2140 && mid.heightMm === 500 && mid.depthMm === 350);
check("top elev 2640 H710 D350", itemElevationMm(top) === 2640 && top.heightMm === 710 && top.depthMm === 350);
check("counts 3/1/1/1 (empty not counted)", JSON.stringify(planCounts(plan)) === JSON.stringify({ 1: 3, 2: 1, 3: 1, 4: 1 }));

// Rotate: footprint swaps, centre kept
const rot = rotatePlanItem(plan, doors);
check("rotate 90 footprint swaps", rot.rotDeg === 90 && itemFootprint(rot).wMm === 600 && itemFootprint(rot).dMm === 600);
const island = makePlanItem(plan, 1, "doors", 800, 2700, 2600, { rotDeg: 180 });
check("island rot180 placed", island.rotDeg === 180 && island.zMm === 2300);
const side = rotatePlanItem(plan, { ...island, widthMm: 800, depthMm: 600 });
check("rotate swaps W/D footprint", itemFootprint(side).wMm === 600 && itemFootprint(side).dMm === 800);

// Clamp inside room
const clamped = clampItemToRoom(plan, { ...d1, xMm: 99999, zMm: -500 });
check("clamp to room", clamped.xMm === 4800 && clamped.zMm === 0);

/* ---------- overlap + empty ghosts ---------- */

check("no overlap in clean plan", overlappingItemIds(plan).size === 0,
  [...overlappingItemIds(plan)].join(","));
const clashPlan: LayerPlan = { ...plan, items: [...plan.items, { ...d1, id: "clash", xMm: 100 }] };
check("overlap warning flags both", overlappingItemIds(clashPlan).has("clash") && overlappingItemIds(clashPlan).has(d1.id));
const stackedPlan: LayerPlan = { ...plan, items: [...plan.items] };
check("mid above bottom same footprint = no overlap", !overlappingItemIds(stackedPlan).has(mid.id));

const ghosts = emptyExtensionGhosts(plan);
check("empty ghosts above bottom without tall (sink has empty marker, still ghost or covered)",
  ghosts.every((g) => g.id.startsWith("ghost-")) && ghosts.length >= 2, JSON.stringify(ghosts.map((g) => g.id)));

/* ---------- generate specs + cabinets ---------- */

const specs = generateCabinetSpecs(plan);
check("specs exclude empty marker", specs.length === 6 && specs.every((s) => s.kind !== ("empty" as never)));
const tallSpec = specs.find((s) => s.kind === "tall")!;
check("tall spec span/kick/elev", tallSpec.span && tallSpec.elevationMm === 0 && tallSpec.kickMm === 100);
const midSpec = specs.find((s) => s.layer === 3)!;
check("mid spec no kick, box depth 350 direct", midSpec.kickMm === 0 && midSpec.depthMm === 350);

const generated = buildCabinetsFromPlan(plan, DEFAULT_SETTINGS);
check("generated 6 cabinets", generated.length === 6);
check("methodId null (follows active user)", generated.every((c) => c.methodId === null));
check("depth = box depth direct (no overall conversion)",
  generated.find((c) => c.name.includes("Mid"))!.depth === 350 &&
  generated.find((c) => c.name.includes("Bottom Drawers"))!.depth === 600);
check("tagged layer-builder", generated.every(isLayerBuilderCabinet));
check("plan/layout exact", generated.every((c) => c.plan && c.layout && c.drawingRef?.elevationMm === c.layout.y));
const drawerCab = generated.find((c) => c.name.includes("Drawers"))!;
check("drawer cabinet has 3 drawers + fronts", drawerCab.rows[0].columns[0].drawers.length === 3 && drawerCab.hasFronts);
const midCab = generated.find((c) => c.name.includes("Mid"))!;
check("mid doors are lift-up flap oak", midCab.rows[0].columns[0].door?.liftUp === true && midCab.rows[0].columns[0].door?.finish === "oak");
const sinkCab = generated.find((c) => c.name.includes("Sink"))!;
check("sink type + boxType", sinkCab.type === "sinkBase" && sinkCab.boxType === "sink");

/* ---------- merge / regenerate no duplicates ---------- */

const fakeExisting = [{ id: "drawing-1", name: "A2-01" } as Cabinet, ...generated];
const regen = buildCabinetsFromPlan(plan, DEFAULT_SETTINGS);
const added = mergeGeneratedCabinets(fakeExisting, regen, "add");
check("add regenerate = no duplicates", added.length === fakeExisting.length && new Set(added.map((c) => c.id)).size === added.length);
const replacedLayer = mergeGeneratedCabinets(
  [...fakeExisting, { ...generated[0], id: "layer-builder-old", drawingRef: { ...generated[0].drawingRef!, drawingCabId: "old" } }],
  regen,
  "replace-layer",
);
check("replace-layer keeps drawing, drops old layer cabs",
  replacedLayer.some((c) => c.id === "drawing-1") && !replacedLayer.some((c) => c.id === "layer-builder-old") &&
  replacedLayer.length === 7);
const replacedAll = mergeGeneratedCabinets(fakeExisting, regen, "replace-all");
check("replace-all = plan only", replacedAll.length === 6 && replacedAll.every(isLayerBuilderCabinet));

/* ---------- room layout exact ---------- */

const roomLayout = buildLayerBuilderRoomLayout(generated);
assert.ok(roomLayout);
check("studio room exact positions", roomLayout.cabinets.length === 6 &&
  roomLayout.cabinets.every((c) => {
    const src = generated.find((g) => g.id === c.id)!;
    return c.plan!.x === src.plan!.x && c.plan!.z === src.plan!.z && c.layout!.y === src.layout!.y;
  }));

/* ---------- load existing: master 45 counts ---------- */

const masterPath = [
  join(process.cwd(), "../../your_files/damo-result-rahat-master.json"),
  join(process.cwd(), "../your_files/damo-result-rahat-master.json"),
].find((p) => existsSync(p));
if (!masterPath) {
  console.log("SKIP: damo-result-rahat-master.json not present outside repo — skipping external master-fixture assertions");
} else {
const master = JSON.parse(readFileSync(masterPath, "utf8")) as {
  pages: Array<{ cabinets: Array<Record<string, unknown>> }>;
};
const masterCabs = master.pages.flatMap((p) => p.cabinets).map((c) => ({
  id: c.drawingId as string,
  name: c.name as string,
  type: c.cabinetType as Cabinet["type"],
  width: (c.width as number) * 10,
  height: (c.height as number) * 10,
  depth: (c.depth as number) * 10,
  qty: 1,
  isKitchen: true,
  hasToeKick: false,
  hasFronts: true,
  hasBack: true,
  rows: [],
  lCutW: 0, lCutH: 0, cCutW: 0, cCutTopH: 0, cCutMidH: 0, cCutOffsetFromBottom: 0,
  layout: { x: (c.xPositionMm as number) ?? 0, y: (c.elevationMm as number) ?? 0 },
  drawingRef: {
    importId: "master",
    drawingCabId: c.drawingId as string,
    pageIds: [],
    generatedAt: 0,
    wallLabel: c.wallLabel as string,
    xPositionMm: c.xPositionMm as number,
    elevationMm: c.elevationMm as number,
    stackLevel: c.stackLevel as number,
  },
})) as Cabinet[];
const loaded = planFromCabinets(masterCabs);
const loadedCounts = planCounts(loaded);
console.log("  master loaded counts", JSON.stringify(loadedCounts), "room", loaded.roomWidthMm, "x", loaded.roomDepthMm);
check("master load counts 12/6/13/14",
  JSON.stringify(loadedCounts) === JSON.stringify({ 1: 12, 2: 6, 3: 13, 4: 14 }), JSON.stringify(loadedCounts));
check("master load keeps source ids", loaded.items.every((i) => i.sourceCabinetId));
const b1Upper = loaded.items.find((i) => i.id === "B1-03")!;
check("B1 upper keeps real elevation 1790 in TOP", b1Upper.layer === 4 && itemElevationMm(b1Upper) === 1790,
  `${b1Upper.layer} ${itemElevationMm(b1Upper)}`);
const a1Item = loaded.items.find((i) => i.id === "A1-03")!;
check("A1 tall on right wall rot270", a1Item.rotDeg === 270, `${a1Item.rotDeg}`);
const islandItem = loaded.items.find((i) => i.id === "A4-01")!;
check("island rot180", islandItem.rotDeg === 180);

/* ---------- save positions only ---------- */

const movedPlan: LayerPlan = {
  ...loaded,
  items: loaded.items.map((i) => (i.id === "A2-01" ? { ...i, xMm: 100, zMm: 50 } : i)),
};
const saved = applyPlanPositionsToCabinets(masterCabs, movedPlan);
const savedA201 = saved.find((c) => c.id === "A2-01")!;
check("save positions updates plan only",
  savedA201.plan?.x === 100 && savedA201.plan?.z === 50 && savedA201.width === masterCabs[0].width);
}

if (failures > 0) {
  console.error(`\n${failures} FAILURES`);
  process.exit(1);
}
console.log("\nAll layerBuilder checks passed");
