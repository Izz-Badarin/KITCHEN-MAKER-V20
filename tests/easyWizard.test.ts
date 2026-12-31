import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_EASY_SCENES,
  DRAW_UNIT_TYPES,
  EASY_INSIDE_PRESETS,
  EASY_ROOM_TYPES,
  EASY_WIZARD_STEP_GROUPS,
  addEasyScene,
  buildDrawnCabinet,
  clampDrawUnitSpec,
  defaultDrawUnitSpec,
  drawUnitWarnings,
  layoutsForRoomType,
  swapCabinetPlacements,
  EASY_LAYOUT_PRESETS,
  EASY_MATERIAL_ROLES,
  EASY_MATERIAL_SWATCHES,
  EASY_UNIT_GROUPS,
  EASY_UNIT_LIBRARY,
  EASY_WIZARD_STEPS,
  WIZARD_DEPTHS,
  applyInsidePreset,
  buildLayoutCabinets,
  clampWizardRoom,
  easyUnitsInGroup,
  easyWizardQuote,
  easyWizardStartStep,
  fitWidthsToRun,
  isEasyWizardCabinet,
  rowsForInsidePreset,
  slideCmForCarcassDepth,
  swatchToFrontMaterial,
  type EasyLayoutPresetId,
} from "../src/lib/easyWizard";
import { easyInsideText } from "../src/lib/easyLayers";
import { computeEasyWarnings } from "../src/lib/easyModeChecks";
import { defaultRoomConfig } from "../src/lib/polyboard";
import { createRectangularRoom } from "../src/lib/roomPlanner";
import { DEFAULT_SETTINGS, makeCabinet } from "../src/lib/defaults";
import type { Cabinet } from "../src/types";

let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  if (ok) console.log("  PASS  " + label);
  else { failures++; console.log("  FAIL  " + label + (detail ? " — " + detail : "")); }
};

const ROOM = { widthMm: 3600, depthMm: 3200, heightMm: 2600 };
const build = (id: EasyLayoutPresetId, room = ROOM) => buildLayoutCabinets(id, room, DEFAULT_SETTINGS);
const byName = (cabs: Cabinet[], part: string) => cabs.find((c) => c.name.includes(part));
const footprint = (c: Cabinet) => {
  const side = c.plan?.rotDeg === 90 || c.plan?.rotDeg === 270;
  return {
    x1: c.plan!.x, z1: c.plan!.z,
    x2: c.plan!.x + (side ? c.depth : c.width),
    z2: c.plan!.z + (side ? c.width : c.depth),
    y1: c.layout!.y, y2: c.layout!.y + c.height,
  };
};

/* ---------- steps ---------- */

check("7 steps in order ROOM..PRICE/EXPORT",
  EASY_WIZARD_STEPS.map((s) => s.id).join(",") === "room,layout,units,inside,materials,render,price" &&
  EASY_WIZARD_STEPS.map((s) => s.n).join(",") === "1,2,3,4,5,6,7");
check("step labels EN + AR present",
  EASY_WIZARD_STEPS.every((s) => s.labelEn.length > 2 && s.labelAr.length > 2 && s.helpEn && s.helpAr) &&
  EASY_WIZARD_STEPS[0].labelEn === "ROOM" && EASY_WIZARD_STEPS[6].labelEn === "PRICE / EXPORT");
check("start step: empty -> room, existing -> layout",
  easyWizardStartStep(0) === "room" && easyWizardStartStep(5) === "layout");
check("room clamp", JSON.stringify(clampWizardRoom({ widthMm: 100, depthMm: 99999, heightMm: 0 })) ===
  JSON.stringify({ widthMm: 1800, depthMm: 8000, heightMm: 2600 }));

/* ---------- fit helper ---------- */

check("fitWidths exact sum", [3600, 3000, 1800, 5432].every((t) =>
  fitWidthsToRun(t, [900, 800, 800]).reduce((s, w) => s + w, 0) === t));
check("fitWidths proportions kept", (() => {
  const [a, b] = fitWidthsToRun(2000, [1500, 500]);
  return a === 1500 && b === 500;
})());

/* ---------- layout preset counts ---------- */

const counts: Record<EasyLayoutPresetId, number> = {
  "kitchen-u": 12,
  "kitchen-l": 9,
  "kitchen-straight-island": 8,
  "wardrobe-wall": 4,
  "tv-wall": 4,
  dressing: 6,
};
for (const preset of EASY_LAYOUT_PRESETS) {
  const cabs = build(preset.id);
  check(`${preset.id} count ${counts[preset.id]}`,
    cabs.length === counts[preset.id], `got ${cabs.length}: ${cabs.map((c) => c.name).join(" | ")}`);
  check(`${preset.id} methodId null (follows active user)`,
    cabs.every((c) => c.methodId === null));
  check(`${preset.id} tagged easy-wizard + layer names`,
    cabs.every((c) => isEasyWizardCabinet(c) && /L[1-4] |TV /.test(c.name) && c.plan?.wallId && c.drawingRef?.elevationMm === c.layout?.y));
  check(`${preset.id} inside room footprint`,
    cabs.every((c) => {
      const f = footprint(c);
      return f.x1 >= 0 && f.z1 >= 0 && f.x2 <= ROOM.widthMm && f.z2 <= ROOM.depthMm && f.y2 <= ROOM.heightMm + 1;
    }),
    JSON.stringify(cabs.map((c) => [c.name, footprint(c)])));
  check(`${preset.id} unique ids`, new Set(cabs.map((c) => c.id)).size === cabs.length);
}

/* ---------- kitchen U / L / island geometry ---------- */

const u = build("kitchen-u");
const uBack = u.filter((c) => c.plan?.z === 0 && c.layout?.y === 0);
check("kitchen U back run fills room width exactly",
  uBack.reduce((s, c) => s + c.width, 0) === ROOM.widthMm &&
  Math.max(...uBack.map((c) => c.plan!.x + c.width)) === ROOM.widthMm);
check("kitchen U left wall rot90 front +x, right wall rot270 front -x",
  u.filter((c) => c.name.includes("Left")).every((c) => c.plan?.rotDeg === 90 && c.plan.x === 0) &&
  u.filter((c) => c.name.includes("Right")).every((c) => c.plan?.rotDeg === 270));
check("kitchen U sink/drawers/oven present with right insides",
  byName(u, "Sink")?.type === "sinkBase" &&
  byName(u, "Bottom Drawers")?.rows[0].columns[0].drawers.length === 3 &&
  /OVEN/.test(easyInsideText(byName(u, "Tall Oven")!)));
check("kitchen carcass depths: base/tall 560, wall 320 (box depth, not overall)",
  u.filter((c) => c.layout?.y === 0).every((c) => c.depth === WIZARD_DEPTHS.kitchenBase) &&
  u.filter((c) => c.type === "wall").every((c) => c.depth === WIZARD_DEPTHS.kitchenWall));
check("kitchen base H870 kick100, upper elev1460",
  byName(u, "Sink")!.height === 870 && byName(u, "Sink")!.kickHeight === 100 &&
  u.filter((c) => c.type === "wall").every((c) => c.layout?.y === 1460));

const l = build("kitchen-l");
check("kitchen L has left side, no right side, no island",
  l.some((c) => c.name.includes("Left")) && !l.some((c) => c.name.includes("Right")) &&
  !l.some((c) => c.name.includes("Island")));

const isl = build("kitchen-straight-island");
const islandCabs = isl.filter((c) => c.name.includes("Island"));
check("straight+island: 2 island units rot180, walkway from back run",
  islandCabs.length === 2 && islandCabs.every((c) => c.plan?.rotDeg === 180) &&
  Math.min(...islandCabs.map((c) => c.plan!.z)) >= WIZARD_DEPTHS.kitchenBase + 700);
check("island centred in room width", (() => {
  const x1 = Math.min(...islandCabs.map((c) => c.plan!.x));
  const x2 = Math.max(...islandCabs.map((c) => c.plan!.x + c.width));
  return Math.abs(x1 - (ROOM.widthMm - x2)) <= 2;
})());

/* auto-fit to a different typed room width */
for (const widthMm of [2400, 3000, 4800, 6000]) {
  const cabs = build("kitchen-u", { widthMm, depthMm: 3200, heightMm: 2600 });
  const back = cabs.filter((c) => c.plan?.z === 0 && c.layout?.y === 0);
  check(`kitchen U fits room width ${widthMm}`,
    back.reduce((s, c) => s + c.width, 0) === widthMm &&
    cabs.every((c) => footprint(c).x2 <= widthMm));
  const ward = build("wardrobe-wall", { widthMm, depthMm: 2600, heightMm: 2600 });
  check(`wardrobe wall fits room width ${widthMm}`,
    ward.reduce((s, c) => s + c.width, 0) === widthMm);
  const tv = build("tv-wall", { widthMm, depthMm: 3000, heightMm: 2600 });
  check(`TV wall fits room width ${widthMm} (capped + centred)`,
    tv.every((c) => footprint(c).x1 >= 0 && footprint(c).x2 <= widthMm) &&
    Math.max(...tv.map((c) => c.width)) === Math.min(widthMm, 3600));
}

/* ---------- wardrobe / dressing ---------- */

const ward = build("wardrobe-wall");
check("wardrobe: rail + inner drawers + double rail + doors, depth 560 carcass",
  ward[0].rows[0].columns[0].rail === "suits" &&
  ward[1].rows[0].columns[0].drawers.length === 3 &&
  ward[2].rows[0].columns[0].rail === "double" &&
  !!ward[3].rows[0].columns[0].door &&
  ward.every((c) => c.depth === WIZARD_DEPTHS.wardrobe && c.type === "tall"));

const dress = build("dressing");
check("dressing: wardrobes + vanity (right wall) + open shelf + island chest",
  !!byName(dress, "Dressing Rail") && !!byName(dress, "Vanity Drawers") &&
  byName(dress, "Vanity Drawers")!.plan?.rotDeg === 270 &&
  !!byName(dress, "Vanity Open Shelf") && !!byName(dress, "Island Drawers") &&
  byName(dress, "Island Drawers")!.rows[0].columns[0].drawers.length === 4);

/* ---------- TV wall ---------- */

const tv = build("tv-wall");
const slat = byName(tv, "Slat Backdrop")!;
const low = byName(tv, "TV Low Drawers")!;
const niche = byName(tv, "TV Niche")!;
const upper = byName(tv, "TV Upper")!;
check("TV wall has slat panel + low drawer unit + upper unit + TV niche",
  !!slat && !!low && !!niche && !!upper);
check("TV slat is oak accent panel behind niche (z0, thin box)",
  slat.frontMaterial?.code === "oak" && slat.plan?.z === 0 && slat.depth === WIZARD_DEPTHS.tvSlat &&
  slat.hasFronts === false);
check("TV low unit: 3 drawer columns, carcass depth 400, floating elev150",
  low.rows[0].columns.length === 3 &&
  low.rows[0].columns.every((c) => c.drawers.length === 1) &&
  low.depth === WIZARD_DEPTHS.tvLow && low.layout?.y === 150);
check("TV niche: open empty, centred, above low unit, below upper",
  niche.hasFronts === false && niche.rows[0].columns[0].shelves === 0 &&
  !niche.rows[0].columns[0].door && niche.rows[0].columns[0].drawers.length === 0 &&
  niche.layout!.y >= low.layout!.y + low.height &&
  niche.layout!.y + niche.height <= upper.layout!.y &&
  Math.abs((niche.plan!.x + niche.width / 2) - ROOM.widthMm / 2) <= 2);
check("TV upper unit has doors above niche",
  !!upper.rows[0].columns[0].door && upper.hasFronts === true && upper.depth === WIZARD_DEPTHS.tvUpper);
check("TV wall stacked units give no false overlap warning", (() => {
  const room = createRectangularRoom(defaultRoomConfig("straight"), {
    width: ROOM.widthMm, depth: ROOM.depthMm, height: ROOM.heightMm,
  });
  return computeEasyWarnings(tv, room).length === 0 &&
    computeEasyWarnings(build("kitchen-u"), room).length === 0;
})());

/* ---------- inside presets ---------- */

const base = (() => {
  const c = makeCabinet("base", 800, 870, 560, "Test base", DEFAULT_SETTINGS, { hasToeKick: true, kickHeight: 100 });
  return { ...c, methodId: null, plan: { x: 100, z: 0, rotDeg: 0 }, layout: { x: 100, y: 0 } } as Cabinet;
})();
const colOf = (c: Cabinet) => c.rows[0].columns[0];
const rowSum = (c: Cabinet) => c.rows.reduce((s, r) => s + r.h, 0);

check("inside preset list complete",
  EASY_INSIDE_PRESETS.map((p) => p.id).join(",") ===
  "doors,drawers2,drawers3,drawers4,shelves2,shelves3,shelves4,drawer-door,open,sink,oven,fridge,tv-niche");

const doors = applyInsidePreset(base, "doors");
check("inside doors: double door + shelf, fronts on, identity kept",
  colOf(doors).door?.type === "double" && colOf(doors).shelves === 1 && doors.hasFronts &&
  doors.id === base.id && doors.width === 800 && doors.depth === 560 && doors.methodId === null &&
  doors.plan?.x === 100 && rowSum(doors) === 770);
for (const [id, n] of [["drawers2", 2], ["drawers3", 3], ["drawers4", 4]] as const) {
  const c = applyInsidePreset(base, id);
  check(`inside ${id}: ${n} drawers, fronts sum to box, slide fits depth`,
    colOf(c).drawers.length === n && !colOf(c).door && c.hasFronts &&
    colOf(c).drawers.reduce((s, d) => s + d.frontHeight, 0) === 770 &&
    colOf(c).drawers.every((d) => d.frontMdf && d.slideDepthCm === 50));
}
for (const [id, n] of [["shelves2", 2], ["shelves3", 3], ["shelves4", 4]] as const) {
  const c = applyInsidePreset(base, id);
  check(`inside ${id}: ${n} shelves, open (no fronts)`,
    colOf(c).shelves === n && !colOf(c).door && colOf(c).drawers.length === 0 && !c.hasFronts);
}
const dd = applyInsidePreset(base, "drawer-door");
check("inside drawer+door: door row below, drawer row above",
  dd.rows.length === 2 && !!dd.rows[0].columns[0].door &&
  dd.rows[1].columns[0].drawers.length === 1 && rowSum(dd) === 770 && dd.hasFronts);
const open = applyInsidePreset(base, "open");
check("inside open: empty, no fronts", colOf(open).shelves === 0 && !colOf(open).door && !open.hasFronts);
const sink = applyInsidePreset(base, "sink");
check("inside sink: sinkBase + sink box, clear space (no shelf/drawers)",
  sink.type === "sinkBase" && sink.boxType === "sink" && colOf(sink).shelves === 0 &&
  colOf(sink).drawers.length === 0 && !!colOf(sink).door && /SINK/.test(easyInsideText({ ...sink, name: "Sink" })));
const tall = { ...base, type: "tall" as const, height: 2140, name: "Tall" };
const oven = applyInsidePreset(tall, "oven");
check("inside oven: drawers + oven + microwave + top door rows sum to box",
  oven.rows.length === 4 && oven.rows[0].columns[0].drawers.length === 2 &&
  !oven.rows[1].columns[0].door && !oven.rows[2].columns[0].door &&
  !!oven.rows[3].columns[0].door && rowSum(oven) === 2040 && oven.type === "tall");
const fridge = applyInsidePreset(tall, "fridge");
check("inside fridge: appliance opening + top door, fridgeHousing",
  fridge.type === "fridgeHousing" && fridge.rows.length === 2 &&
  !fridge.rows[0].columns[0].door && !!fridge.rows[1].columns[0].door && rowSum(fridge) === 2040);
const tvNiche = applyInsidePreset(base, "tv-niche");
check("inside tv-niche: empty open space", !tvNiche.hasFronts && colOf(tvNiche).shelves === 0 && !colOf(tvNiche).door);
check("inside transform is pure (input untouched)",
  base.rows !== doors.rows && JSON.stringify(base.rows) !== JSON.stringify(doors.rows));
check("rowsForInsidePreset sums to box height for every preset",
  EASY_INSIDE_PRESETS.every((p) =>
    rowsForInsidePreset(p.id, tall).reduce((s, r) => s + r.h, 0) === 2040));
check("slide cm never longer than carcass depth",
  slideCmForCarcassDepth(560) === 50 && slideCmForCarcassDepth(400) === 35 &&
  slideCmForCarcassDepth(320) === 25 && slideCmForCarcassDepth(260) === 25);

/* ---------- unit library + materials ---------- */

check("unit groups Bottom/Tall/Mid/Top/TV/Appliance all have units",
  EASY_UNIT_GROUPS.map((g) => g.id).join(",") === "bottom,tall,mid,top,tv,appliance" &&
  EASY_UNIT_GROUPS.every((g) => easyUnitsInGroup(g.id).length >= 1));
check("unit library preset ids unique + EN/AR labels",
  new Set(EASY_UNIT_LIBRARY.map((e) => e.presetId)).size === EASY_UNIT_LIBRARY.length &&
  EASY_UNIT_LIBRARY.every((e) => e.labelEn && e.labelAr));
check("material roles carcass/fronts/worktop/accent/back",
  EASY_MATERIAL_ROLES.map((r) => r.id).join(",") === "fronts,carcass,worktop,accent,back");
check("material swatches oak/FENIX/glass/stone/tile + colours",
  ["oak", "fenix", "glass", "stone", "tile"].every((id) =>
    EASY_MATERIAL_SWATCHES.some((s) => s.id === id && s.frontCode === id)) &&
  EASY_MATERIAL_SWATCHES.length >= 8 &&
  swatchToFrontMaterial(EASY_MATERIAL_SWATCHES[0]).code === "oak" &&
  swatchToFrontMaterial(EASY_MATERIAL_SWATCHES.find((s) => s.id === "navy")!).code === "custom");

/* ---------- quote ---------- */

const quoteCabs = build("kitchen-l");
const quote = easyWizardQuote(quoteCabs, {
  currency: "₪", total: 12345, sheetEstimate: 9, partCount: 120, doorCount: 8, drawerCount: 6,
});
check("quote uses supplied price breakdown (estimateEasyProjectPrice shape)",
  quote.cabinetCount === 9 && quote.total === 12345 && quote.sheetEstimate === 9 &&
  quote.partCount === 120 && quote.doorCount === 8 && quote.drawerCount === 6 &&
  quote.partCountIsEstimate === false);
const quoteNoPrice = easyWizardQuote(quoteCabs);
check("quote without breakdown: counts parts/sheets, never invents a price",
  quoteNoPrice.total === null && quoteNoPrice.partCount > 40 &&
  quoteNoPrice.sheetEstimate >= 1 && quoteNoPrice.partCountIsEstimate === true &&
  quoteNoPrice.drawerCount > 0);
check("quote empty project is zero",
  easyWizardQuote([]).cabinetCount === 0 && easyWizardQuote([]).sheetEstimate === 0);

/* ---------- wiring (source-level, like other suites) ---------- */

const root = join(process.cwd());
const workspaceSrc = readFileSync(join(root, "src/components/EasyModeWorkspace.tsx"), "utf8");
const legacyPanelPath = join(root, "src/components/easy/EasyWizardPanel.tsx");
if (existsSync(legacyPanelPath)) {
  const panelSrc = readFileSync(legacyPanelPath, "utf8");
  check("workspace opens wizard by default, classic reachable",
    /useState\(true\)/.test(workspaceSrc) && workspaceSrc.includes("EasyWizardPanel") &&
    workspaceSrc.includes("More tools / Classic") && workspaceSrc.includes("Easy Wizard"));
  check("panel has stepper + Back/Next + all step ids",
    panelSrc.includes("EASY_WIZARD_STEPS") && panelSrc.includes("Back") && panelSrc.includes("Next") &&
    ["room", "layout", "units", "inside", "materials", "render", "price"].every((id) =>
      panelSrc.includes(`step === "${id}"`)));
  check("panel keeps 3D GRID + BUILD LAYERS + Hide Fronts + explode + render + CNC block",
    panelSrc.includes("3D GRID") && panelSrc.includes("BUILD LAYERS") &&
    panelSrc.includes("Hide Fronts") && panelSrc.includes("Explode") &&
    panelSrc.includes("RENDER REAL IMAGE") && panelSrc.includes("CNC is BLOCKED"));
  check("no other tabs touched by wizard lib/panel imports",
    existsSync(join(root, "src/lib/easyWizard.ts")) && !panelSrc.includes("tabs/"));
} else {
  check("workspace wires swapCabinetPlacements and easyWizard lib exists",
    workspaceSrc.includes("swapCabinetPlacements") &&
    existsSync(join(root, "src/lib/easyWizard.ts")) &&
    existsSync(join(root, "src/components/easy/EasySpaceBuilder.tsx")));
}


/* ---------- Khazana patterns: groups, room types, swap, draw unit, scenes ---------- */

check("step groups Room -> Layout/Units -> Inside/Materials -> Render/Quote -> Manufacturing/Export",
  EASY_WIZARD_STEP_GROUPS.map((g) => g.labelEn).join(" | ") ===
  "Room | Layout/Units | Inside/Materials | Render/Quote | Make/Export" &&
  EASY_WIZARD_STEP_GROUPS.every((g) => g.labelAr.length > 2));
check("room type cards Kitchen/Wardrobe/Bedroom/TV/Dining with layouts",
  EASY_ROOM_TYPES.map((r) => r.id).join(",") === "kitchen,wardrobe,bedroom,tv,dining" &&
  layoutsForRoomType("kitchen").length === 3 &&
  layoutsForRoomType("tv").map((l) => l.id).join(",") === "tv-wall" &&
  EASY_ROOM_TYPES.every((r) => layoutsForRoomType(r.id).length >= 1));

const swapA = { ...base, id: "a", name: "A", plan: { x: 0, z: 0, rotDeg: 0, wallId: "back" }, layout: { x: 0, y: 0 } } as Cabinet;
const swapB = { ...base, id: "b", name: "B", width: 600, plan: { x: 2000, z: 500, rotDeg: 270, wallId: "right" }, layout: { x: 2000, y: 1460 } } as Cabinet;
const swapped = swapCabinetPlacements([swapA, swapB], "a", "b");
check("swap exchanges x/z/rotation/elevation, keeps size+name",
  swapped[0].plan?.x === 2000 && swapped[0].plan?.z === 500 && swapped[0].plan?.rotDeg === 270 &&
  swapped[0].layout?.y === 1460 && swapped[0].name === "A" && swapped[0].width === 800 &&
  swapped[1].plan?.x === 0 && swapped[1].plan?.rotDeg === 0 && swapped[1].layout?.y === 0 &&
  swapped[1].width === 600);
check("swap no-op cases return original array",
  swapCabinetPlacements([swapA, swapB], "a", "a").length === 2 &&
  swapCabinetPlacements([swapA], "a", "missing")[0] === swapA);
check("swap is pure (inputs untouched)",
  swapA.plan?.x === 0 && swapB.plan?.x === 2000);

const drawn = buildDrawnCabinet(
  { ...defaultDrawUnitSpec("base"), widthMm: 900, columns: 2, shelves: 3, doorsPerColumn: 1 },
  DEFAULT_SETTINGS,
);
check("draw unit: real cabinet, 2 divisions, shelves+doors, methodId null, carcass depth",
  drawn.width === 900 && drawn.depth === 560 && drawn.methodId === null &&
  drawn.rows[0].columns.length === 2 &&
  drawn.rows[0].columns.every((c) => c.shelves === 3 && c.door?.type === "single") &&
  drawn.hasFronts && isEasyWizardCabinet(drawn));
const drawnDrawers = buildDrawnCabinet(
  { ...defaultDrawUnitSpec("tv-low"), drawers: 2, doorsPerColumn: 0, columns: 3 },
  DEFAULT_SETTINGS,
);
check("draw unit drawers replace shelves per division, slide fits depth",
  drawnDrawers.rows[0].columns.length === 3 &&
  drawnDrawers.rows[0].columns.every((c) => c.drawers.length === 2 && c.shelves === 0 && !c.door) &&
  drawnDrawers.rows[0].columns[0].drawers.every((d) => d.slideDepthCm <= 35));
const drawnCurve = buildDrawnCabinet(
  { ...defaultDrawUnitSpec("base"), shape: "half-circle", radiusMm: 400, widthMm: 900 },
  DEFAULT_SETTINGS,
);
check("draw unit curve ties to arch geometry + hinge warning",
  drawnCurve.arch?.radiusMm === 400 && (drawnCurve.arch?.openingWidthMm ?? 0) > 0 &&
  drawUnitWarnings({ ...defaultDrawUnitSpec("base"), shape: "rounded", doorsPerColumn: 2 })
    .some((w) => /hinge/i.test(w)) &&
  drawUnitWarnings(defaultDrawUnitSpec("base")).length === 0);
check("draw unit spec clamp (radius <= half width, columns 1-3)",
  clampDrawUnitSpec({ ...defaultDrawUnitSpec("base"), widthMm: 600, radiusMm: 900, columns: 9 })
    .radiusMm === 300 &&
  clampDrawUnitSpec({ ...defaultDrawUnitSpec("base"), columns: 9 }).columns === 3);
check("draw unit types cover base/wall/tall/wardrobe/tv-low/open-shelf",
  DRAW_UNIT_TYPES.map((t) => t.id).join(",") === "base,wall,tall,wardrobe,tv-low,open-shelf");

check("scenes: 4 defaults + add scene saves current state",
  DEFAULT_EASY_SCENES.length === 4 &&
  addEasyScene(DEFAULT_EASY_SCENES, {
    view: "front", frontsHidden: true, doorsOpen: true, drawersOpen: false, explodeAmount: 0.5,
  }).length === 5 &&
  addEasyScene(DEFAULT_EASY_SCENES, {
    view: "front", frontsHidden: true, doorsOpen: true, drawersOpen: false, explodeAmount: 0.5,
  })[4].name === "Scene 5");

if (existsSync(legacyPanelPath)) {
  const panelSrc = readFileSync(legacyPanelPath, "utf8");
  check("panel/workspace wiring: yellow primary, right dock, black toolbar, swap, draw, scenes, video, branding",
    panelSrc.includes("bg-amber-400") && panelSrc.includes("DRAW A UNIT") &&
    panelSrc.includes("Room type") && panelSrc.includes("Scenes") &&
    panelSrc.includes("Client video") && panelSrc.includes("Company name") &&
    panelSrc.includes("Advanced") && panelSrc.includes("Hinges / Handles") &&
    workspaceSrc.includes("swapCabinetPlacements") && workspaceSrc.includes("Esc to cancel") &&
    workspaceSrc.includes("Selected unit tools") && workspaceSrc.includes("recordClientVideo") &&
    workspaceSrc.includes('wizardOn ? "end-3" : "start-3"'));
} else {
  check("workspace keeps swap wiring in consolidated EasyModeWorkspace",
    workspaceSrc.includes("swapCabinetPlacements"));
}

assert.equal(failures, 0, `${failures} easyWizard checks failed`);
console.log("\nAll easyWizard checks passed.");
