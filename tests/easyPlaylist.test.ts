import assert from "node:assert/strict";
import {
  ACCESSORY_CATALOG,
  DEFAULT_ACCESSORY_SELECTIONS,
  accessoriesInCategory,
  accessoryById,
  addPlaylistScene,
  applyAccessories,
  autoAccessoryQty,
  boxesFromPlacements,
  buildPlaylistQuote,
  cornerUnitSpec,
  dimensionChain,
  dimensionChainsByRun,
  doorsOpeningSequence,
  duplicatePlaylistScene,
  exportDxfPlan,
  exportObj,
  fillerWidthsForGap,
  formatMoney,
  nextSceneId,
  normalizeBranding,
  placementFootprint,
  placementsFromCabinets,
  placementsFromLayerPlan,
  planRunFillers,
  removePlaylistScene,
  renamePlaylistScene,
  reorderPlaylistScene,
  scenePlaylistDurationMs,
  toPlaylistScene,
  validatePlaylist,
  type PlaylistPlacement,
  type PlaylistScene,
} from "../src/lib/easyPlaylist";
import { DEFAULT_EASY_SCENES } from "../src/lib/easyWizard";
import type { Cabinet } from "../src/types";
import type { LayerPlanItem } from "../src/lib/layerBuilder";

let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  if (ok) console.log("  PASS  " + label);
  else { failures++; console.log("  FAIL  " + label + (detail ? " — " + detail : "")); }
};

const unit = (partial: Partial<PlaylistPlacement> & { id: string }): PlaylistPlacement => ({
  xMm: 0, zMm: 0, widthMm: 600, depthMm: 560, heightMm: 870, elevationMm: 0,
  type: "base", doorCount: 2, drawerCount: 0, ...partial,
});

/* ---------- filler pieces ---------- */

check("filler: exact run needs no filler",
  planRunFillers({ runLengthMm: 2400, unitWidthsMm: [800, 800, 800] }).status === "exact" &&
  planRunFillers({ runLengthMm: 2400, unitWidthsMm: [800, 800, 800] }).fillers.length === 0);

const split = planRunFillers({ runLengthMm: 3600, unitWidthsMm: [900, 900, 900, 800] });
check("filler: 100 leftover split-ends = 50 + 50, units shifted",
  split.status === "filler" && split.leftoverMm === 100 &&
  split.fillers.map((f) => `${f.position}:${f.widthMm}@${f.xMm}`).join(",") === "start:50@0,end:50@3550" &&
  split.unitXMm.join(",") === "50,950,1850,2750",
  JSON.stringify(split));

const endOnly = planRunFillers({ runLengthMm: 2500, unitWidthsMm: [1200, 1200], mode: "end" });
check("filler: end mode puts the whole 100 at the end",
  endOnly.fillers.length === 1 && endOnly.fillers[0].widthMm === 100 && endOnly.fillers[0].xMm === 2400 &&
  endOnly.unitXMm.join(",") === "0,1200");

const between = planRunFillers({ runLengthMm: 1900, unitWidthsMm: [600, 600, 600], mode: "between" });
check("filler: between mode spreads 100 over 2 joints (50 + 50)",
  between.fillers.map((f) => `${f.widthMm}@${f.xMm}`).join(",") === "50@600,50@1250" &&
  between.unitXMm.join(",") === "0,650,1300",
  JSON.stringify(between));

check("filler: gap under minimum is too-small, no strip invented",
  planRunFillers({ runLengthMm: 2410, unitWidthsMm: [1200, 1200] }).status === "too-small" &&
  planRunFillers({ runLengthMm: 2410, unitWidthsMm: [1200, 1200] }).fillers.length === 0);

const tooWide = planRunFillers({ runLengthMm: 3000, unitWidthsMm: [1200, 1200], mode: "end" });
check("filler: 600 gap is too-wide, split into max-size pieces summing exactly",
  tooWide.status === "too-wide" && tooWide.warnings.length === 1 &&
  tooWide.fillers.reduce((s, f) => s + f.widthMm, 0) === 600 &&
  tooWide.fillers.every((f) => f.widthMm <= 120 && f.widthMm >= 20),
  JSON.stringify(tooWide.fillers));

check("filler: overfull run reported, no fillers",
  planRunFillers({ runLengthMm: 2000, unitWidthsMm: [1200, 1200] }).status === "overfull" &&
  planRunFillers({ runLengthMm: 2000, unitWidthsMm: [1200, 1200] }).leftoverMm === -400);

check("fillerWidthsForGap respects min/max and sums to the gap",
  fillerWidthsForGap(10).length === 0 &&
  fillerWidthsForGap(100).join(",") === "100" &&
  fillerWidthsForGap(250).reduce((s, w) => s + w, 0) === 250 &&
  fillerWidthsForGap(250).every((w) => w <= 120));

check("filler: custom min/max honoured",
  planRunFillers({ runLengthMm: 2450, unitWidthsMm: [1200, 1200], minFillerMm: 60 }).status === "too-small" &&
  planRunFillers({ runLengthMm: 2450, unitWidthsMm: [1200, 1200], maxFillerMm: 40, mode: "end" })
    .fillers.every((f) => f.widthMm <= 40));

/* ---------- corner specs ---------- */

const square = cornerUnitSpec({ angleDeg: 90, legAMm: 900, legBMm: 900, depthMm: 560 });
check("corner: 90° is square, front opening = sqrt(340²+340²) ≈ 481",
  square.isSquare && square.frontOpeningMm === 481 && square.straightAMm === 340 && square.warnings.length === 0,
  JSON.stringify(square));

const obtuse = cornerUnitSpec({ angleDeg: 110, legAMm: 900, legBMm: 900, depthMm: 560 });
check("corner: 110° warns standard hardware will not fit",
  !obtuse.isSquare && obtuse.warnings.some((w) => w.includes("not 90")) &&
  obtuse.warnings.some((w) => w.includes("far from square")));

const acute = cornerUnitSpec({ angleDeg: 85, legAMm: 1000, legBMm: 900, depthMm: 560 });
check("corner: 85° warns once (near square, no far-from-square)",
  acute.warnings.length === 1 && acute.frontOpeningMm > 0);

const column = cornerUnitSpec({
  angleDeg: 90, legAMm: 900, legBMm: 900, depthMm: 560,
  column: { widthMm: 300, depthMm: 300, clearanceMm: 10 },
});
check("corner: column cutout = column + clearance both sides",
  column.columnCutout?.widthMm === 320 && column.columnCutout?.depthMm === 320);

const bigColumn = cornerUnitSpec({
  angleDeg: 90, legAMm: 900, legBMm: 900, depthMm: 560,
  column: { widthMm: 600, depthMm: 200 },
});
check("corner: column deeper than carcass warns about door opening",
  bigColumn.warnings.some((w) => w.includes("door opening")));

check("corner: tiny legs warn narrow opening",
  cornerUnitSpec({ legAMm: 700, legBMm: 700, depthMm: 560 }).warnings.length >= 1);

/* ---------- accessories ---------- */

check("catalog covers handles/legs/hinges/basket/LED/tray with prices",
  ["handle", "leg", "hinge", "basket", "lighting", "tray"].every(
    (c) => accessoriesInCategory(c as never).length >= 1,
  ) && ACCESSORY_CATALOG.every((a) => a.defaultPrice > 0) &&
  accessoriesInCategory("handle").map((a) => a.handleStyle).join(",") === "bar,bar,knob,rail,none");

const kitchen: PlaylistPlacement[] = [
  unit({ id: "b1", xMm: 0, widthMm: 900, doorCount: 2 }),
  unit({ id: "b2", xMm: 900, widthMm: 600, doorCount: 0, drawerCount: 3 }),
  unit({ id: "t1", xMm: 1500, widthMm: 600, heightMm: 2140, type: "tall", doorCount: 2 }),
  unit({ id: "w1", xMm: 0, widthMm: 1800, depthMm: 320, heightMm: 720, elevationMm: 1460, type: "wall", doorCount: 2 }),
];

check("accessory auto-count: handles = doors + drawers",
  autoAccessoryQty(accessoryById("handle-bar-steel")!, kitchen).qty === 2 + 3 + 2 + 2);
check("accessory auto-count: soft-close hinges 2/door, 3 on tall door unit",
  autoAccessoryQty(accessoryById("hinge-soft-close")!, kitchen).qty === 4 + 6 + 4);
check("accessory auto-count: legs only on floor units",
  autoAccessoryQty(accessoryById("leg-adjustable")!, kitchen).qty === 3);
check("accessory auto-count: basket on wide base units only, tray on drawer unit",
  autoAccessoryQty(accessoryById("basket-pull-out-450")!, kitchen).qty === 2 &&
  autoAccessoryQty(accessoryById("tray-cutlery")!, kitchen).qty === 1);
check("accessory auto-count: LED strip per metre of wall unit",
  autoAccessoryQty(accessoryById("led-strip")!, kitchen).qty === 1.8);

const applied = applyAccessories(kitchen, [
  ...DEFAULT_ACCESSORY_SELECTIONS,
  { accessoryId: "led-strip" },
  { accessoryId: "led-spot", qty: 4, unitPrice: 50 },
  { accessoryId: "does-not-exist" },
  { accessoryId: "tray-cutlery", cabinetIds: ["b1"] },
]);
check("applyAccessories: priced lines, unknown id skipped, scoped zero dropped",
  applied.length === 5 &&
  applied.find((l) => l.accessoryId === "handle-bar-steel")?.total === 9 * 25 &&
  applied.find((l) => l.accessoryId === "led-spot")?.total === 200 &&
  !applied.some((l) => l.accessoryId === "tray-cutlery"),
  JSON.stringify(applied));

/* ---------- quote + branding ---------- */

const quote = buildPlaylistQuote({
  units: kitchen,
  sheets: [
    { materialId: "plywood", sheetCount: 6 },
    { materialId: "mdf-oak", sheetCount: 3 },
    { materialId: "back", sheetCount: 0 },
  ],
  accessories: applied,
  branding: { companyName: "  Khazana Kitchens  ", color: "#112233", logoDataUrl: "data:image/png;base64,AAAA" },
  currency: "ils",
  discountPct: 10,
  vatPct: 18,
});
const expectedSubtotal = quote.unitsTotal + quote.sheetsTotal + quote.accessoriesTotal;
check("quote: sections sum to subtotal, discount before VAT",
  quote.subtotal === expectedSubtotal &&
  quote.unitsTotal === 1400 + 1400 + 2600 + 900 &&
  quote.sheetsTotal === 6 * 420 + 3 * 460 &&
  quote.discount === Math.round(quote.subtotal * 0.1 * 100) / 100 &&
  quote.vat === Math.round((quote.subtotal - quote.discount) * 0.18 * 100) / 100 &&
  quote.grandTotal === Math.round((quote.subtotal - quote.discount + quote.vat) * 100) / 100 &&
  quote.unitCount === 4 && quote.sheetCount === 9,
  JSON.stringify(quote));
check("quote: branding cleaned, currency upper-cased",
  quote.branding.companyName === "Khazana Kitchens" && quote.branding.color === "#112233" &&
  quote.branding.logoDataUrl?.startsWith("data:image/") && quote.currency === "ILS");

check("branding: bad colour/logo fall back safely",
  normalizeBranding({ color: "red", logoDataUrl: "javascript:alert(1)" }).color === "#f59e0b" &&
  normalizeBranding({ logoDataUrl: "javascript:alert(1)" }).logoDataUrl === null &&
  normalizeBranding(null).companyName === "");

check("quote: price overrides win over defaults",
  buildPlaylistQuote({ units: [unit({ id: "x" })], unitPricesByType: { base: 1000 } }).unitsTotal === 1000 &&
  buildPlaylistQuote({ sheets: [{ materialId: "plywood", sheetCount: 2, pricePerSheet: 500 }] }).sheetsTotal === 1000);

check("formatMoney groups thousands deterministically",
  formatMoney(1234.5, "ILS") === "ILS 1,234.50" && formatMoney(-99, "USD") === "-USD 99.00");

/* ---------- dimension chains ---------- */

const chain = dimensionChain(
  [unit({ id: "a", xMm: 0, widthMm: 600 }), unit({ id: "b", xMm: 650, widthMm: 900 })],
  { runLengthMm: 1600 },
);
check("dimension chain: unit / gap / unit / trailing gap segments",
  chain.segments.map((s) => `${s.kind}:${s.lengthMm}`).join(",") === "unit:600,gap:50,unit:900,gap:50" &&
  chain.totalMm === 1600 &&
  chain.segments.reduce((s, seg) => s + seg.lengthMm, 0) === 1600,
  JSON.stringify(chain.segments));

const byRun = dimensionChainsByRun([
  unit({ id: "a", run: "Back", xMm: 0 }),
  unit({ id: "b", run: "Island", xMm: 0 }),
  unit({ id: "c", run: "Back", xMm: 600 }),
]);
check("dimension chains group by run, sorted",
  byRun.map((c) => `${c.run}:${c.segments.filter((s) => s.kind === "unit").length}`).join(",") === "Back:2,Island:1");

check("footprint swaps width/depth at rotDeg 90",
  placementFootprint({ widthMm: 900, depthMm: 560, rotDeg: 90 }).wMm === 560 &&
  placementFootprint({ widthMm: 900, depthMm: 560, rotDeg: 0 }).wMm === 900);

/* ---------- scenes + doors sequence ---------- */

let scenes: PlaylistScene[] = DEFAULT_EASY_SCENES.map((s) => toPlaylistScene(s));
check("scenes: wizard defaults convert with duration",
  scenes.length === 4 && scenePlaylistDurationMs(scenes) === 12000);

scenes = addPlaylistScene(scenes, { view: "top", frontsHidden: false, doorsOpen: true, drawersOpen: false, explodeAmount: 0 });
check("scenes: add is deterministic (scene-5 / Scene 5), input not mutated",
  scenes.length === 5 && scenes[4].id === "scene-5" && scenes[4].name === "Scene 5" &&
  DEFAULT_EASY_SCENES.length === 4 &&
  nextSceneId(scenes) === "scene-6");

scenes = renamePlaylistScene(scenes, "scene-5", "  Doors open  ");
check("scenes: rename trims, blank rename ignored",
  scenes[4].name === "Doors open" && renamePlaylistScene(scenes, "scene-5", "   ")[4].name === "Doors open");

scenes = reorderPlaylistScene(scenes, "scene-5", 0);
check("scenes: reorder moves to front, index clamped",
  scenes[0].id === "scene-5" && reorderPlaylistScene(scenes, "scene-5", 99)[4].id === "scene-5");

scenes = duplicatePlaylistScene(scenes, "scene-5");
check("scenes: duplicate lands after original with copy name + fresh id",
  scenes.length === 6 && scenes[1].name === "Doors open copy" && scenes[1].id !== "scene-5");

check("scenes: remove works but never removes the last scene",
  removePlaylistScene(scenes, scenes[1].id).length === 5 &&
  removePlaylistScene([scenes[0]], scenes[0].id).length === 1);

const sequence = doorsOpeningSequence(kitchen, { staggerMs: 300, durationMs: 800 });
check("doors sequence: reading order, stagger + duration timing",
  sequence.steps.map((s) => `${s.cabinetId}@${s.startMs}-${s.endMs}:${s.action}`).join(",") ===
    "b1@0-800:open-doors,w1@300-1100:open-doors,b2@600-1400:open-drawers,t1@900-1700:open-doors" &&
  sequence.totalMs === 1700,
  JSON.stringify(sequence));

/* ---------- export helpers ---------- */

const boxes = boxesFromPlacements(kitchen);
const obj = exportObj(boxes);
check("OBJ: one object per box, 8 vertices + 6 faces each",
  (obj.match(/^o /gm) ?? []).length === 4 &&
  (obj.match(/^v /gm) ?? []).length === 32 &&
  (obj.match(/^f /gm) ?? []).length === 24 &&
  obj.includes("# units: mm"));
check("OBJ: metre unit scales coordinates",
  exportObj([boxes[0]], { unit: "m" }).includes("v 0.9 0 0"));

const dxf = exportDxfPlan(boxes);
check("DXF plan: rectangle lines + labels + EOF",
  (dxf.match(/\nLINE\n/g) ?? []).length === 16 &&
  (dxf.match(/\nTEXT\n/g) ?? []).length === 4 &&
  dxf.trimEnd().endsWith("EOF") &&
  !exportDxfPlan(boxes, { labels: false }).includes("TEXT"));

/* ---------- validation ---------- */

const warnings = validatePlaylist({
  placements: [
    unit({ id: "a", name: "A", run: "Back", xMm: 0, widthMm: 600 }),
    unit({ id: "b", name: "B", run: "Back", xMm: 700, widthMm: 600 }),
    unit({ id: "c", name: "C", run: "Back", xMm: 1200, widthMm: 600 }),
    unit({ id: "d", name: "Curve", run: "Island", xMm: 0, zMm: 2000, shape: "rounded", doorCount: 2 }),
    unit({ id: "e", name: "Narrow", run: "Island", xMm: 700, zMm: 2000, widthMm: 150 }),
    unit({ id: "f", name: "Corner", type: "cornerBase", run: "Back", xMm: 2400, widthMm: 900 }),
  ],
  runLengthsMm: { Back: 3000 },
  cornerAngleDeg: 100,
});
const codes = warnings.map((w) => w.code);
check("validation: gap, overlap, overfull, corner-angle, curve-hinge, narrow all reported",
  codes.includes("gap") && codes.includes("overlap") && codes.includes("overfull-run") &&
  codes.includes("corner-angle") && codes.includes("curve-hinge") && codes.includes("narrow-unit"),
  JSON.stringify(warnings));
check("validation: gap value + overlap severity",
  warnings.find((w) => w.code === "gap")?.valueMm === 100 &&
  warnings.find((w) => w.code === "overlap")?.severity === "error");

check("validation: stacked layers above each other are not an overlap",
  validatePlaylist({
    placements: [
      unit({ id: "base", xMm: 0 }),
      unit({ id: "wall", xMm: 0, elevationMm: 1460, heightMm: 720, type: "wall", depthMm: 320 }),
    ],
  }).length === 0);

check("validation: clean square layout has no warnings",
  validatePlaylist({ placements: kitchen.slice(0, 3), cornerAngleDeg: 90 }).length === 0);

/* ---------- adapters ---------- */

const fakeCabinet = {
  id: "cab-1", name: "Sink 900", type: "sinkBase", width: 900, height: 870, depth: 576,
  qty: 1, hasToeKick: true,
  plan: { x: 100, z: 0, rotDeg: 0, wallId: "Back" }, layout: { x: 100, y: 0 },
  rows: [{ id: "r1", h: 770, columns: [{ id: "c1", door: { type: "double" }, drawers: [], shelves: 1 }] }],
} as unknown as Cabinet;
const fromCab = placementsFromCabinets([fakeCabinet]);
check("adapter: Cabinet → placement (plan x, carcass depth kept, doors counted)",
  fromCab[0].xMm === 100 && fromCab[0].depthMm === 576 && fromCab[0].doorCount === 2 &&
  fromCab[0].run === "Back" && fromCab[0].type === "sinkBase");

const planItem: LayerPlanItem = {
  id: "lp-1", layer: 1, kind: "drawers", xMm: 0, zMm: 0, widthMm: 600, depthMm: 600,
  heightMm: 870, rotDeg: 0, material: "fenix",
};
const fromPlan = placementsFromLayerPlan([planItem, { ...planItem, id: "lp-2", kind: "empty" }]);
check("adapter: LayerPlanItem → placement, empty markers skipped",
  fromPlan.length === 1 && fromPlan[0].drawerCount === 3 && fromPlan[0].layer === 1);

assert.equal(failures, 0, `${failures} easyPlaylist checks failed`);
console.log("\nAll easyPlaylist checks passed.");
