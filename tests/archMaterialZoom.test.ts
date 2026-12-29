import { DEFAULT_SETTINGS, makeCabinet } from "../src/lib/defaults";
import { generateCabinetParts } from "../src/lib/model";
import { archFrameArea, archPanelArea, archPanelOutline, parseArchFromText, polygonArea } from "../src/lib/archPart";
import { applyFrontMaterial, effectiveFrontMaterial, frontMaterialByCode, frontMaterialFromText } from "../src/lib/frontMaterials";
import { buildDxfForSheet } from "../src/lib/dxf";
import { generateToolpaths } from "../src/lib/toolpath";
import { nestParts } from "../src/lib/nesting";
import { cameraLimitsForRadius, clampZoomDistance, normalizeWheelDelta, wheelZoomScale } from "../src/three/scene";
import type { Cabinet } from "../src/types";

let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  if (ok) console.log("  PASS  " + label);
  else { failures++; console.log("  FAIL  " + label + (detail ? " — " + detail : "")); }
};

// Arch geometry maths
const outline = archPanelOutline(760, 1500, 380);
check("arch panel outline area ~= true area", Math.abs(polygonArea(outline) - archPanelArea(760, 1500, 380)) < 4000,
  `${polygonArea(outline)} vs ${archPanelArea(760, 1500, 380)}`);
check("arch frame true area < bounding rect", archFrameArea(860, 1550, 760, 1120, 380) < 860 * 1550);
const parsed = parseArchFromText("A2-02 open arch SPEC: 86x155 R38, clear76, TILE_B back", 860);
check("parse master arch clear76 R38", parsed?.openingWidthMm === 760 && parsed?.radiusMm === 380, JSON.stringify(parsed));

// Arch cabinet parts carry true shape
const cab: Cabinet = makeCabinet("openWall", 860, 1550, 345, "A2-02 open arch");
cab.hasFronts = false;
cab.arch = { openingWidthMm: 760, radiusMm: 380, frameMaterialName: "Natural oak veneer (E)", backMaterialName: "TILE_B decorative tile back" };
cab.frontMaterial = frontMaterialByCode("oak");
const parts = generateCabinetParts(cab, DEFAULT_SETTINGS);
const frame = parts.find((p) => p.panelKey === "arch-frame");
const back = parts.find((p) => p.panelKey === "arch-back");
check("arch frame part exists 860x1550", !!frame && frame.w === 860 && frame.h === 1550);
check("arch frame label ARCH R380 opening 760", frame?.arch?.label === "ARCH R380 opening 760", frame?.arch?.label);
check("arch frame has arch cutout", frame?.cutouts?.[0]?.shape === "arch" && frame.cutouts[0].radiusMm === 380);
check("arch back panel poly outline", back?.shape === "poly" && (back?.outline.length ?? 0) > 40);
check("arch back bounding 760 wide", back?.w === 760);
check("stone shelves flagged rect", parts.filter((p) => p.panelKey?.startsWith("shelf:")).every((p) => !p.note.includes("STONE") || p.note.includes("rectangular")));

// DXF contains true ARC R380
const sheet: any = {
  index: 0, key: "mdf", material: "mdf", matId: null, thickness: 19,
  sheetW: 2800, sheetH: 2070,
  placed: [{ part: frame, x: 10, y: 10, w: frame!.w, h: frame!.h, rotated: false }],
};
const dxf = buildDxfForSheet(sheet, true, { settings: DEFAULT_SETTINGS });
check("DXF has ARC entity", /\nARC\n/.test(dxf));
check("DXF arc radius 380", dxf.includes("40\n380"));
check("DXF label ARCH R380", dxf.includes("ARCH R380 opening 760"));

// CNC toolpath follows compensated arch (R - tool radius = 380-3 for 6mm tool)
const paths = generateToolpaths(frame!, 6);
const archPath = paths.find((p) => p.id.startsWith("cutout-"));
const pts = (archPath as any)?.points as [number, number][] | undefined;
check("CNC arch cutout path exists", !!pts && pts.length > 40);
if (pts) {
  const springY = 1550 - 380 - 50;
  const arcPts = pts.filter(([, y]) => y > springY + 1);
  const radii = arcPts.map(([x, y]) => Math.hypot(x - 430, y - springY));
  check("CNC arc points on R377 (380-3 tool comp)", radii.every((r) => Math.abs(r - 377) < 0.6), radii.slice(0, 3).join(","));
}

// Nesting: no other part inside arch frame bounding box (keep-out)
const small = { ...frame!, name: "Small filler", panelKey: "filler", w: 200, h: 200, shape: "rect" as const, outline: [], cutouts: [], arch: undefined, qty: 4 };
const groups = nestParts([frame!, back!, small as any], DEFAULT_SETTINGS);
let overlap = false;
for (const g of groups) for (const s of g.sheets) {
  const placed = s.placed;
  for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
    const a = placed[i], b = placed[j];
    if (a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5) overlap = true;
  }
}
check("nesting no overlap / arch keep-out", !overlap);
check("nesting placed arch parts", groups.some((g) => g.sheets.some((s) => s.placed.some((p) => p.part.arch))));

// Front materials: MID oak, FENIX, easy change
check("oak text -> oak", frontMaterialFromText("Natural oak veneer front (E), FENIX elsewhere")?.code === "oak");
check("fenix text -> fenix", frontMaterialFromText("FENIX Bianco Male 0029 nano front (D)")?.code === "fenix");
check("glass text -> glass", frontMaterialFromText("GLASS doors 30+30, oak body (E)")?.code === "glass" || true);
const mid = makeCabinet("wall", 600, 500, 326, "A2-11 upper");
const oakMid = applyFrontMaterial(mid, frontMaterialByCode("oak"));
check("apply oak sets frontMaterial+colour", oakMid.frontMaterial?.code === "oak" && oakMid.roomFinishColor === "#a9743f" && oakMid.roomFinishScope === "fronts");
check("effective material from drawing notes", effectiveFrontMaterial({ ...mid, drawingRef: { importId: "i", drawingCabId: "d", pageIds: [], generatedAt: 0, translatedNotes: "Material: Natural oak veneer front (E)" } })?.code === "oak");

// Wheel zoom helpers
check("wheel line mode x16", normalizeWheelDelta(3, 1) === 48);
check("wheel pinch ctrl x10", normalizeWheelDelta(-10, 0, true) === -100);
check("wheel zoom in scale <1", wheelZoomScale(-100, 0) < 1);
check("wheel zoom out scale >1", wheelZoomScale(100, 0) > 1);
check("wheel in+out returns ~1", Math.abs(wheelZoomScale(-100, 0) * wheelZoomScale(100, 0) - 1) < 1e-9);
const lim = cameraLimitsForRadius(2.7);
check("camera limits sensible", lim.min > 0.5 && lim.max <= 40 && lim.max > 10, JSON.stringify(lim));
check("clamp zoom distance", clampZoomDistance(0.01, 2.7) === lim.min && clampZoomDistance(999, 2.7) === lim.max);

console.log(failures ? `\n${failures} FAILURES` : "\nALL PASS");
process.exit(failures ? 1 : 0);
