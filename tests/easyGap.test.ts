import {
  BOARD_LIBRARY, DOOR_STYLES, DRILLING_DEFAULTS, EASY_SETTINGS_INDEX,
  HANDLE_STYLES, LED_CATALOG, MANUFACTURING_DEFAULTS, MY_UNITS_STORAGE_KEY,
  addBulkheadCabinet, addDividerLine, addFillerCabinet, addFloor,
  addShelfLine, angleCabinet, applyDoorStyleToCabinets,
  applyHandleToCabinets, assemblyReportForUnit, boardById,
  buildGapQuote, buildPartLabels, buildShopDrawingsHtml,
  buildSpaceCabinets, cabinetFromMyUnit, cornerReserveMm, createDrawUnitModel,
  curveCabinet, deleteLine, deserializeMyUnits, doorStyleById, drawFloors,
  drawLines, drawUnitModelIssues, drawUnitToCabinet, drawUnitToRows,
  fittingsForJoint, formatMeasure, grainForFront, handleStyleById,
  hingeCountForHeight, ledSpecForRun, measurementsOverlay, mergeSections,
  mirrorCabinet, myUnitFromCabinet, nearestHandleSize, notchCabinet,
  partLabelId, partLabelsHtml, pseudoQrMatrix, pseudoQrSvg,
  quoteUnitsFromCabinets, repeatCabinet, replaceCabinetInPlace,
  serializeMyUnits, setInternalDrawerHeights, setVoidShelves, setVoidType,
  settingsSearchFilter, sheetsForArea, shopDrawingWalls, spaceCabinetsToCabinets,
  splitRunWidths, validateDrillingSettings, validateManufacturingSettings,
  validateSpaceSpec, makePasswordLock, verifyPasswordSimple,
  type SpaceSpec,
} from "../src/lib/easyGap";
import { makeCabinet } from "../src/lib/defaults";
import type { Cabinet, Part } from "../src/types";

let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  if (ok) console.log("  PASS  " + label);
  else { failures++; console.log("  FAIL  " + label + (detail ? " — " + detail : "")); }
};
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

/* ---------- 1. Space Builder ---------- */
const kitchen: SpaceSpec = {
  type: "kitchen", shape: "L", wallLengthsMm: [3600, 3000],
  cornerAnglesDeg: [90], ceilingMm: 2600,
  openings: [{ wallIndex: 0, kind: "window", posMm: 1200, widthMm: 1200, sillMm: 1100 }],
  appliances: [
    { wallIndex: 0, kind: "sink", posMm: 1350, widthMm: 900 },
    { wallIndex: 0, kind: "hob", posMm: 2700, widthMm: 600 },
    { wallIndex: 1, kind: "fridge", widthMm: 900 },
  ],
  colours: { fronts: "#A8B5A0" },
};
check("space: valid spec has no errors",
  validateSpaceSpec(kitchen).every((i) => i.level !== "error"));
check("space: wrong wall count is an error",
  validateSpaceSpec({ ...kitchen, wallLengthsMm: [3600] })
    .some((i) => i.code === "space.wallCount" && i.level === "error"));
check("space: opening past wall end is an error",
  validateSpaceSpec({ ...kitchen, openings: [{ wallIndex: 0, kind: "door", posMm: 3200, widthMm: 900 }] })
    .some((i) => i.code === "space.openingOutside"));
check("space: non-90 corner warns, bad angle errors",
  validateSpaceSpec({ ...kitchen, cornerAnglesDeg: [80] }).some((i) => i.code === "space.angleNot90")
  && validateSpaceSpec({ ...kitchen, cornerAnglesDeg: [30] }).some((i) => i.code === "space.angleRange"));
check("corner reserve: 90° = depth, sharper = more, obtuse = less",
  cornerReserveMm(560, 90) === 560 && cornerReserveMm(560, 60) > 560
  && cornerReserveMm(560, 120) < 560);
check("splitRunWidths sums exactly, units ≤900",
  sum(splitRunWidths(2700)) === 2700 && splitRunWidths(2700).every((w) => w <= 900)
  && sum(splitRunWidths(1234)) === 1234);

const built = buildSpaceCabinets(kitchen);
check("space: cabinets generated on both walls",
  built.cabinets.length > 4 && built.cabinets.some((c) => c.wallIndex === 1));
check("space: sink unit under window, fridge housing on wall 2",
  built.cabinets.some((c) => c.inside === "sink" && c.posMm === 1350)
  && built.cabinets.some((c) => c.type === "fridgeHousing" && c.wallIndex === 1));
check("space: hob reserves a gap — no floor unit crosses it",
  built.cabinets.filter((c) => c.wallIndex === 0 && c.elevationMm === 0)
    .every((c) => c.posMm + c.widthMm <= 2700 || c.posMm >= 3300));
check("space: no wall unit over window or hob",
  built.cabinets.filter((c) => c.type === "wall" && c.wallIndex === 0)
    .every((c) => c.posMm + c.widthMm <= 1200 || c.posMm >= 2400)
  && built.cabinets.filter((c) => c.type === "wall" && c.wallIndex === 0)
    .every((c) => c.posMm + c.widthMm <= 2700 || c.posMm >= 3300));
check("space: side wall starts after corner reserve (560)",
  built.cabinets.filter((c) => c.wallIndex === 1).every((c) => c.posMm >= 560)
  && built.cabinets.filter((c) => c.wallIndex === 1).every((c) => c.plan.rotDeg === 90 && c.plan.x === 0));
check("space: review lists the hob gap, walls summarised",
  built.review.some((i) => i.code === "space.applianceGap")
  && built.walls.length === 2 && built.walls[0].unitCount > 0);
check("space: front colour carried through, carcass depths kept",
  built.cabinets.every((c) => c.frontColor === "#a8b5a0")
  && built.cabinets.filter((c) => c.type === "wall").every((c) => c.depthMm === 320));

const wardrobe = buildSpaceCabinets({
  type: "wardrobe", shape: "straight", wallLengthsMm: [3000], ceilingMm: 2500,
  openings: [{ wallIndex: 0, kind: "door", posMm: 2100, widthMm: 900 }],
});
check("space: wardrobe tall hanging units stop at the door",
  wardrobe.cabinets.length === 3
  && wardrobe.cabinets.every((c) => c.inside === "hanging" && c.posMm + c.widthMm <= 2100)
  && wardrobe.cabinets.every((c) => c.heightMm === 2450));

const uShape = buildSpaceCabinets({
  type: "kitchen", shape: "U", wallLengthsMm: [3600, 3000, 3000],
  cornerAnglesDeg: [90, 90], ceilingMm: 2600,
});
check("space: U right wall faces -x against right wall",
  uShape.cabinets.some((c) => c.wallIndex === 2 && c.plan.rotDeg === 270
    && c.plan.x === 3600 - c.depthMm));
const parallel = buildSpaceCabinets({
  type: "kitchen", shape: "parallel", wallLengthsMm: [3000, 3000], ceilingMm: 2600,
});
check("space: parallel front run offset by depth+gap, rot 180",
  parallel.cabinets.filter((c) => c.wallIndex === 1)
    .every((c) => c.plan.rotDeg === 180 && c.plan.z === 560 + 1200));

const realCabs = spaceCabinetsToCabinets(built.cabinets);
check("space→cabinets: real cabinets, methodId null, plan/layout set",
  realCabs.length === built.cabinets.length
  && realCabs.every((c) => c.methodId === null && c.plan && c.layout)
  && realCabs.every((c) => c.rows.length > 0));
check("space→cabinets: depth is carcass (560 base / 320 wall)",
  realCabs.filter((c) => c.type === "base").every((c) => c.depth === 560)
  && realCabs.filter((c) => c.type === "wall").every((c) => c.depth === 320));

/* ---------- 2. Draw Unit drag-lines ---------- */
let model = createDrawUnitModel({ widthMm: 1200, heightMm: 2100, depthMm: 560, sectionCount: 2, floorCount: 2 });
check("draw: sections/floors split exactly",
  sum(model.sections.map((s) => s.widthMm)) === 1200
  && model.sections.every((s) => sum(s.voids.map((v) => v.heightMm)) === 2100)
  && drawFloors(model).every((f) => f.aligned));
model = addShelfLine(model, "sec-1", 600);
check("draw: shelf line splits a void, heights still sum",
  model.sections[0].voids.length === 3
  && sum(model.sections[0].voids.map((v) => v.heightMm)) === 2100
  && model.sections[0].voids[0].heightMm === 600);
check("draw: shelf line too close to edge is a no-op",
  addShelfLine(model, "sec-1", 30) === model);
model = addDividerLine(model, 900);
check("draw: divider line splits a section, widths sum",
  model.sections.length === 3 && sum(model.sections.map((s) => s.widthMm)) === 1200);
const lines = drawLines(model);
check("draw: lines listed for dragging (shelf + divider)",
  lines.some((l) => l.kind === "shelf") && lines.some((l) => l.kind === "divider"));
const divider = lines.find((l) => l.kind === "divider")!;
model = deleteLine(model, divider.id);
check("draw: deleting divider merges sections back",
  model.sections.length === 2 && sum(model.sections.map((s) => s.widthMm)) === 1200);
check("draw: mergeSections direct",
  mergeSections(model, 0).sections.length === 1
  && mergeSections(model, 5) === model);
const floored = addFloor(createDrawUnitModel({ widthMm: 800, heightMm: 1600, depthMm: 560 }));
check("draw: addFloor splits top void in two",
  floored.sections[0].voids.length === 2
  && sum(floored.sections[0].voids.map((v) => v.heightMm)) === 1600);

let typed = createDrawUnitModel({ widthMm: 900, heightMm: 900, depthMm: 560 });
typed = setVoidType(typed, "sec-1-void-1", "drawers");
check("draw: setVoidType drawers seeds drawer heights summing to void",
  typed.sections[0].voids[0].type === "drawers"
  && sum(typed.sections[0].voids[0].drawerHeightsMm ?? []) === 900);
typed = setInternalDrawerHeights(typed, "sec-1-void-1", [200, 300, 300]);
check("draw: internal drawer heights scaled to fill void exactly",
  sum(typed.sections[0].voids[0].drawerHeightsMm ?? []) === 900
  && (typed.sections[0].voids[0].drawerHeightsMm ?? []).length === 3);
typed = setVoidType(typed, "sec-1-void-1", "shoes");
typed = setVoidShelves(typed, "sec-1-void-1", { shelfCount: 5, shelfKind: "fixed" });
check("draw: shoes + fixed shelves recorded",
  typed.sections[0].voids[0].shelfCount === 5
  && typed.sections[0].voids[0].shelfKind === "fixed");

const alignedRows = drawUnitToRows(
  createDrawUnitModel({ widthMm: 1200, heightMm: 1800, depthMm: 560, sectionCount: 2, floorCount: 3 }));
check("draw→rows: aligned floors = row per floor, columns per section",
  alignedRows.length === 3 && alignedRows.every((r) => r.columns.length === 2)
  && sum(alignedRows.map((r) => r.h)) === 1800
  && sum(alignedRows[0].columns.map((c) => c.width)) === 1200);
const unalignedRows = drawUnitToRows(model);
check("draw→rows: unaligned = nested rows inside section columns",
  unalignedRows.length === 1
  && unalignedRows[0].columns.some((c) => (c.rows?.length ?? 0) > 1));
const drawerRows = drawUnitToRows(setInternalDrawerHeights(
  setVoidType(createDrawUnitModel({ widthMm: 800, heightMm: 870, depthMm: 560 }),
    "sec-1-void-1", "drawers"), "sec-1-void-1", [170, 350, 350]));
check("draw→rows: drawer fronts + slide fits carcass depth",
  drawerRows[0].columns[0].drawers.length === 3
  && sum(drawerRows[0].columns[0].drawers.map((d) => d.frontHeight)) === 870
  && drawerRows[0].columns[0].drawers.every((d) => d.slideDepthCm * 10 <= 560 - 40));
const flapRows = drawUnitToRows(setVoidType(
  createDrawUnitModel({ widthMm: 800, heightMm: 600, depthMm: 320 }), "sec-1-void-1", "flap"));
check("draw→rows: flap = lift-up door",
  flapRows[0].columns[0].door?.liftUp === true);
const hangingRows = drawUnitToRows(setVoidType(
  createDrawUnitModel({ widthMm: 900, heightMm: 2100, depthMm: 560 }), "sec-1-void-1", "hanging"));
check("draw→rows: tall hanging = double rail + doors",
  hangingRows[0].columns[0].rail === "double" && !!hangingRows[0].columns[0].door);
check("draw: model issues flag narrow/short hanging",
  drawUnitModelIssues(setVoidType(
    createDrawUnitModel({ widthMm: 300, heightMm: 700, depthMm: 560 }),
    "sec-1-void-1", "hanging")).some((i) => i.code === "draw.hangingShort"));
const drawnCab = drawUnitToCabinet(model, { id: "drawn-1", name: "My unit" });
check("draw→cabinet: editable cabinet, methodId null, carcass depth",
  drawnCab.id === "drawn-1" && drawnCab.methodId === null
  && drawnCab.depth === 560 && drawnCab.rows.length > 0);

/* ---------- 3. Catalogs ---------- */
check("catalog: exactly 16 door styles, Arabic + English names",
  DOOR_STYLES.length === 16
  && DOOR_STYLES.every((d) => d.nameEn && d.nameAr && d.pricePerM2 > 0)
  && ["flat", "shaker", "fluted", "frame-glass", "mirror", "aluminium-glass", "classic", "raised"]
    .every((id) => doorStyleById(id)));
check("catalog: handle styles with sizes, nearest size",
  HANDLE_STYLES.length >= 6 && handleStyleById("bar")!.sizesMm.includes(128)
  && nearestHandleSize("bar", 150) === 160
  && nearestHandleSize("push-to-open", 128) === null);
check("hinges: height rule matches model.ts, sliding/poly = 0",
  hingeCountForHeight(700) === 2 && hingeCountForHeight(1200) === 3
  && hingeCountForHeight(2100) === 4 && hingeCountForHeight(2600) === 5
  && hingeCountForHeight(3200) === 6
  && hingeCountForHeight(2100, { sliding: true }) === 0
  && hingeCountForHeight(2100, { material: "poly" }) === 0);
check("grain: woodgrain locked, flat none, wide drawer horizontal",
  grainForFront("woodgrain-slab", 600, 2100).direction === "vertical"
  && grainForFront("woodgrain-slab", 900, 300).direction === "horizontal"
  && grainForFront("flat", 600, 2100).locked === false);
const led = ledSpecForRun("strip-4000", 3600);
check("LED: metres/watts/driver headroom/reels/price",
  led.metres === 3.6 && led.watts === 34.6 && led.driverWatts === 60
  && led.reels === 1 && led.price === 162
  && LED_CATALOG.every((e) => e.nameAr));

const styled = applyDoorStyleToCabinets(realCabs, "aluminium-glass");
check("apply door style: glass + black frame + front colour, input untouched",
  styled.some((c) => c.rows.some((r) => r.columns.some((col) =>
    col.door?.material === "glass" && col.door.blackFrameGlass?.enabled)))
  && styled.every((c) => c.frontMaterial?.name === "Aluminium frame glass"));
const handled = applyHandleToCabinets(realCabs, "knob", "brass");
check("apply handle: style/finish set on cabinets",
  handled.every((c) => c.handleStyle === "knob" && c.handleFinish === "brass"));

/* ---------- 4. Quick actions ---------- */
const base = makeCabinet("base", 800, 870, 560, "Base 80", undefined,
  { hasToeKick: true, kickHeight: 100 });
const cabA: Cabinet = { ...base, id: "a", layout: { x: 0, y: 0 },
  plan: { x: 0, z: 0, rotDeg: 0, wallId: "Wall 1" }, methodId: null };
const cabB: Cabinet = { ...makeCabinet("wall", 600, 720, 320, "Wall 60"),
  id: "b", layout: { x: 800, y: 1460 }, plan: { x: 800, z: 0, rotDeg: 0, wallId: "Wall 1" } };
const pair = [cabA, cabB];

const notched = notchCabinet(pair, "a", { cutWidthMm: 300, cutHeightMm: 400 });
check("quick notch: type L + cuts clamped, original untouched",
  notched[0].type === "L" && notched[0].lCutW === 300 && notched[0].lCutH === 400
  && pair[0].type === "base" && notched[1] === cabB);
const angled = angleCabinet(pair, "a", 450);
check("quick angle: plan rotation normalised to 90",
  angled[0].plan?.rotDeg === 90 && angled[0].plan?.x === 0);
const repeated = repeatCabinet(pair, "a", { direction: "right", count: 2, gapMm: 20 });
check("quick repeat: copies with new ids, offset by width+gap",
  repeated.length === 4
  && new Set(repeated.map((c) => c.id)).size === 4
  && repeated[2].plan?.x === 820 && repeated[3].plan?.x === 1640
  && repeated[2].layout?.x === 820);
const repeatedUp = repeatCabinet(pair, "b", { direction: "up", count: 1 });
check("quick repeat up: elevation steps by height",
  repeatedUp[2].layout?.y === 1460 + 720);
const mirrored = mirrorCabinet(pair, "a");
check("quick mirror in place: name + swing flipped, same id",
  mirrored[0].id === "a" && mirrored[0].name.includes("mirror"));
const mirrorCopy = mirrorCabinet(pair, "a", { asCopy: true });
check("quick mirror as copy: new id beside original",
  mirrorCopy.length === 3 && mirrorCopy[2].id !== "a"
  && mirrorCopy[2].plan?.x === 800);
const replaced = replaceCabinetInPlace(pair, "a",
  { ...makeCabinet("tall", 600, 2100, 560, "Tall"), id: "zzz" });
check("quick replace: keeps id/position/qty, new body",
  replaced[0].id === "a" && replaced[0].type === "tall"
  && replaced[0].plan?.x === 0 && replaced[0].layout?.y === 0);
const withFiller = addFillerCabinet(pair, "a", { side: "right", widthMm: 60 });
check("quick filler: panel tight against right side, same height/depth",
  withFiller.length === 3 && withFiller[2].width === 60
  && withFiller[2].height === 870 && withFiller[2].depth === 560
  && withFiller[2].plan?.x === 800 && withFiller[2].methodId === null);
const withBulk = addBulkheadCabinet(pair, "b", { ceilingMm: 2600 });
check("quick bulkhead: fills wall unit to ceiling",
  withBulk[2].height === 2600 - 1460 - 720
  && withBulk[2].layout?.y === 1460 + 720);
const curved = curveCabinet(pair, "a", { radiusMm: 900 });
check("quick curve: radius clamped to half width, arch set",
  curved[0].arch?.radiusMm === 400 && (curved[0].arch?.openingWidthMm ?? 0) === 720);
check("quick actions: unknown id is a no-op",
  notchCabinet(pair, "nope", { cutWidthMm: 100, cutHeightMm: 100 }) === pair);

/* ---------- 5. Shop drawings ---------- */
const walls = shopDrawingWalls(realCabs);
check("shop: walls grouped from plan.wallId",
  walls.length >= 2 && walls.every((w) => w.widthMm > 0));
const html = buildShopDrawingsHtml({
  projectName: "Kitchen <Test>", clientName: "Ammar", companyName: "Khazana",
  cabinets: realCabs, colour: true, showUnitTable: true,
  coverImageDataUrl: "data:image/png;base64,iVBORw0KGgo=",
  titleBlock: { drawnBy: "Izzeldeen", scale: "1:20", revision: "B" },
});
check("shop html: cover+plan+elevations+unit table+title block, escaped",
  html.includes("Kitchen &lt;Test&gt;") && html.includes("Plan")
  && html.includes("Elevation") && html.includes("Unit table")
  && html.includes("Izzeldeen") && html.includes("data:image/png")
  && html.includes("<svg") && html.includes("@page"));
const bw = buildShopDrawingsHtml({
  projectName: "P", cabinets: realCabs, colour: false, showUnitTable: false,
  coverImageDataUrl: "https://evil.example/x.png", lang: "ar",
});
check("shop html: B&W + Arabic + non-data cover rejected + no table",
  bw.includes("أبيض وأسود") && !bw.includes("evil.example")
  && !bw.includes("جدول الوحدات") && bw.includes('dir="rtl"'));

/* ---------- 6. Quote rules ---------- */
const units = quoteUnitsFromCabinets([cabA, cabB]);
const perMetre = buildGapQuote({
  units, mode: "per-linear-metre", rate: 3000,
  customItems: [{ id: "worktop", labelEn: "Worktop", labelAr: "سطح عمل", qty: 1, unitPrice: 2000, internalCostPerUnit: 1200 }],
  labourPct: 10, marginPct: 20, taxPct: 17, currency: "ils",
  internalUnitCost: 2500,
});
check("quote per-metre: 1.4m × 3000 + custom, labour/margin/tax order",
  perMetre.linearMetres === 1.4 && perMetre.itemsSubtotal === 6200
  && perMetre.labour === 620 && perMetre.margin === 1364
  && perMetre.clientTotal === Math.round((6200 + 620 + 1364) * 1.17 * 100) / 100
  && perMetre.currency === "ILS" && perMetre.formatted.clientTotal.startsWith("ILS"));
check("quote: internal cost vs client total + profit",
  perMetre.internalCostTotal === 2500 + 620 + 1200
  && perMetre.profit === Math.round((perMetre.clientTotal - perMetre.tax - perMetre.internalCostTotal) * 100) / 100);
const perM2 = buildGapQuote({ units, mode: "per-m2", rate: 2000 });
check("quote per-m2: front area priced",
  perM2.areaM2 === 1.13
  && perM2.itemsSubtotal === 2256); // exact 1.128 m² × 2000
const perUnit = buildGapQuote({
  units, mode: "per-unit", rate: 1000, rateByType: { base: 1400 },
  hideItemIds: ["b"], renameItems: { a: "Kitchen base unit" },
  customItems: [{ id: "secret", labelEn: "Internal fix", qty: 1, unitPrice: 300, hidden: true, renameTo: "Fitting" }],
});
check("quote per-unit: type rate, hidden excluded from client, renamed",
  perUnit.clientLines.length === 1
  && perUnit.clientLines[0].labelEn === "Kitchen base unit"
  && perUnit.itemsSubtotal === 1400
  && perUnit.lines.some((l) => l.id === "secret" && l.hidden && l.labelEn === "Fitting")
  && perUnit.internalCostTotal >= 300 + 1000);

/* ---------- 7. Manufacturing ---------- */
const part: Part = {
  cabId: "a", cabName: "Base 80", name: "Side L", w: 770, h: 560, qty: 2,
  material: "plywood", thickness: 16.5, band: { top: true, left: true },
  holes: [], grooves: [], shape: "rect", outline: [], grain: true, note: "",
};
check("labels: stable part id + deterministic pseudo-QR matrix",
  partLabelId(part, 0) === "a-Side-L-770x560-1"
  && JSON.stringify(pseudoQrMatrix("x")) === JSON.stringify(pseudoQrMatrix("x"))
  && pseudoQrMatrix("x").length === 21
  && pseudoQrMatrix("x")[0][0] === true
  && JSON.stringify(pseudoQrMatrix("x")) !== JSON.stringify(pseudoQrMatrix("y")));
check("labels: QR svg + label html with banding/grain",
  pseudoQrSvg("a-Side-L").includes("<svg")
  && buildPartLabels([part], { projectName: "Kitchen" })[0].html.includes("Edge band: TL")
  && partLabelsHtml(buildPartLabels([part])).includes("Part labels"));
const report = assemblyReportForUnit(cabA, [part]);
check("assembly report: steps EN/AR, hardware, parts, text+html",
  report.stepsEn.length >= 6 && report.stepsAr.length === report.stepsEn.length
  && report.partRows.length === 1 && report.text.includes("Side L")
  && report.html.includes("<ol>") && report.hardware.drawers >= 0);
check("boards: library aligned with defaults, prices present",
  BOARD_LIBRARY.length >= 6 && boardById("mdf")!.thicknessMm === 19
  && boardById("back")!.thicknessMm === 5
  && BOARD_LIBRARY.every((b) => b.pricePerSheet > 0 && b.nameAr));
check("boards: sheets for area with waste",
  sheetsForArea("plywood", 2.97, 0).sheets === 1
  && sheetsForArea("plywood", 2.97, 10).sheets === 2
  && sheetsForArea("plywood", 0).sheets === 0);
check("drilling: defaults for minifix/confirmat/dowel + validation",
  DRILLING_DEFAULTS.minifix.holeDiaMm === 15
  && DRILLING_DEFAULTS.confirmat.holeDiaMm === 5
  && DRILLING_DEFAULTS.dowel.holeDiaMm === 8
  && validateDrillingSettings({}).length === 0
  && validateDrillingSettings({ minifix: { holeDepthMm: 20 } })
    .some((i) => i.code === "drill.depth"));
const fittings = fittingsForJoint("minifix", 800);
check("drilling: fittings along a joint, end offsets honoured",
  fittings.count >= 3 && fittings.positionsMm[0] === 64
  && fittings.positionsMm[fittings.count - 1] === 736);
check("manufacturing defaults: kerf=bit, band 1mm, validation catches overlap",
  MANUFACTURING_DEFAULTS.kerfMm === 4
  && MANUFACTURING_DEFAULTS.edgeBandThicknessMm === 1
  && validateManufacturingSettings({}).length === 0
  && validateManufacturingSettings({ partClearanceMm: 2 })
    .some((i) => i.code === "mfg.clearance")
  && validateManufacturingSettings({ kerfMm: 20 })
    .some((i) => i.code === "mfg.kerf" && i.level === "error"));

/* ---------- 8. Misc ---------- */
const mine = myUnitFromCabinet(cabA, "My base", "2026-12-30");
const roundTrip = deserializeMyUnits(serializeMyUnits([mine]));
check("my units: serialize/deserialize round-trip, storage key versioned",
  MY_UNITS_STORAGE_KEY.includes("v1")
  && roundTrip.errors.length === 0 && roundTrip.units.length === 1
  && roundTrip.units[0].cabinet.width === 800);
check("my units: damaged data reported, never throws",
  deserializeMyUnits("{oops").errors.length === 1
  && deserializeMyUnits(null).units.length === 0
  && deserializeMyUnits(JSON.stringify({ version: 1, units: [{ id: "x" }] }))
    .errors.length === 1);
const fromMine = cabinetFromMyUnit(mine, ["my-a-unit"]);
check("my units: fresh copy gets new id, method follows user",
  fromMine.id !== "my-a-unit" && fromMine.methodId === null);
check("measure format: cm trimmed, mm integer",
  formatMeasure(800, "cm") === "80 cm" && formatMeasure(855, "cm") === "85.5 cm"
  && formatMeasure(855, "mm") === "855 mm");
const overlay = measurementsOverlay(pair, "cm");
check("measurements overlay: size/elevation labels per cabinet",
  overlay.length === 2 && overlay[0].sizeLabel === "80 cm × 87 cm × 56 cm"
  && overlay[1].elevationLabel === "146 cm");
check("settings search: EN, AR and empty query",
  settingsSearchFilter(EASY_SETTINGS_INDEX, "minifix").length === 1
  && settingsSearchFilter(EASY_SETTINGS_INDEX, "مقابض").length === 1
  && settingsSearchFilter(EASY_SETTINGS_INDEX, "").length === EASY_SETTINGS_INDEX.length
  && settingsSearchFilter(EASY_SETTINGS_INDEX, "zzzz").length === 0);
const lock = makePasswordLock("1234");
check("password lock: simple non-crypto hash verifies, wrong fails",
  lock.algo === "fnv1a-simple-non-crypto" && !lock.hash.includes("1234")
  && verifyPasswordSimple("1234", lock)
  && !verifyPasswordSimple("9999", lock)
  && !verifyPasswordSimple("1234", null));

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
if (failures > 0) process.exit(1);
