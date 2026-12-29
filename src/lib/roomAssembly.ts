/**
 * Full-room Assembly Studio layout for assemblies created from a drawing
 * import (AI Drawing Import tab -> "Create Assembly").
 *
 * The drawing builder creates one CabinetRun per wall/island in drawing
 * order (friendly names keep the classification keywords, e.g.
 * "A2 Sink Wall — Window Back", "A1 Appliance + Pantry Wall (Tall)",
 * "Island", "B1 Glass Cabinet").
 * Classic Studio shows one run at a time; this module places ALL drawing
 * runs together in one room, like the unrendered 3D view in the drawing
 * PDF: window/sink wall at the back, tall/appliance wall on the RIGHT
 * side (facing the window wall's left-to-right run), glass/display
 * elevation (e.g. B1) on the LEFT wall opposite the tall wall — a
 * U-shape (user decision 2026-12-29) — and the island free-standing
 * centre-front, parallel to the back wall.
 *
 * Pure layout only: it returns positioned cabinet CLONES (plan/layout/
 * roomFinishColor are display-only) plus a RoomConfig for the existing
 * Three.js room renderer (floor, translucent walls, window opening,
 * auto countertop). Manufacturing data, methods and CNC output are never
 * touched; generated cabinets keep methodId:null so the method keeps
 * following the active user.
 *
 * Room coordinates: back wall at z=0, front/open side at z=roomDepth,
 * x increasing to the viewer's RIGHT when facing the back wall from the
 * front (camera looks toward -z, so +x is screen-right in right-handed
 * coords — the previous z-south convention mirrored the room: arch
 * appeared right, tall wall left). plan.x/plan.z is the cabinet
 * footprint min corner, rotDeg faces the cabinet into the room
 * (back wall 0/front +z, right wall 270, left wall 90, front/island
 * 180/front -z toward the back wall).
 * Cabinet x position, elevation (layout.y) and stack row come from the
 * solved run, which preserves the drawing's xPositionMm/elevationMm.
 *
 * Render-fidelity decor (all displayOnly filler strips, overlap-guarded
 * against placed cabinets, never manufacturing parts): geometric arched
 * oak frame + patterned-tile back + stone shelves for the arch niche
 * (radius approx from the drawing notes), B1 oak middle band, dark
 * oven/microwave appliance fronts sized from the tower rows/notes,
 * island patterned-tile stool-side back panel, stone splashback on the
 * wall edge of the back run (split around arch/window/tall unit) and
 * above the hob, and closure + gypsum strips above the top rows from
 * the drawing dimensions. Front splits (drawer fronts, door pairs,
 * flap lines, tall doors) come from the generated rows; display clones
 * additionally repair known old-generation shapes (oven tower with the
 * door dropped, pantry door not full-height, wide fridge single door)
 * on deep-cloned rows only — manufacturing cabinets are never mutated.
 */
import type { Cabinet, CabinetRun, FillerStrip, RoomConfig, Settings } from "../types";
import { solveMultiWallAssembly, type SolvedAssemblyUnit } from "./assemblyModel";

export type RoomRunPlacement = "back" | "right" | "left" | "front" | "island";

export interface DrawingRoomRun {
  runId: string;
  runName: string;
  placement: RoomRunPlacement;
  unitCount: number;
  /** Run length along its wall (mm). */
  lengthMm: number;
  /** Deepest cabinet in the run (carcass depth, mm). */
  depthMm: number;
}

export interface DrawingRoomLayout {
  /** Positioned display clones, one per solved unit, drawing order kept. */
  cabinets: Cabinet[];
  room: RoomConfig;
  runs: DrawingRoomRun[];
  roomWidthMm: number;
  roomDepthMm: number;
  roomHeightMm: number;
}

/** Walkway between back-run fronts and the island (mm). */
const ISLAND_GAP_MM = 1000;
/** Clear floor in front of the island / side runs (mm). */
const FRONT_CLEAR_MM = 1000;
const WALL_THICKNESS_MM = 120;

/** True when a run's cabinets mostly came from a drawing import. */
export function isDrawingRun(run: CabinetRun, cabinets: Cabinet[]): boolean {
  const ids = new Set(run.cabinetIds);
  const inRun = cabinets.filter((c) => ids.has(c.id));
  if (inRun.length === 0) return false;
  const fromDrawing = inRun.filter((c) => c.drawingRef).length;
  return fromDrawing >= Math.ceil(inRun.length / 2);
}

export function hasDrawingRuns(runs: CabinetRun[], cabinets: Cabinet[]): boolean {
  return runs.some((r) => isDrawingRun(r, cabinets));
}

interface SolvedRun {
  run: CabinetRun;
  units: SolvedAssemblyUnit[];
  lengthMm: number;
  depthMm: number;
  topMm: number;
}

/** Exact drawing x/elevation for a unit, when the import read them. */
function exactX(u: SolvedAssemblyUnit): number {
  const x = u.cabinet.drawingRef?.xPositionMm;
  return typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.round(x) : Math.round(u.x);
}
function exactY(u: SolvedAssemblyUnit): number {
  const y = u.cabinet.drawingRef?.elevationMm;
  return typeof y === "number" && Number.isFinite(y) && y >= 0 ? Math.round(y) : Math.round(u.y);
}

function solveRun(run: CabinetRun, cabinets: Cabinet[], settings: Settings): SolvedRun {
  const multi = solveMultiWallAssembly({ ...run, shape: "straight" }, cabinets, settings);
  const units = multi.walls.back.units;
  return {
    run,
    units,
    // Exact drawing extent when x positions were read (solver columns can
    // inflate length when rows start at different x positions).
    lengthMm: units.reduce((m, u) => Math.max(m, exactX(u) + u.width), 0),
    depthMm: units.reduce((m, u) => Math.max(m, u.cabinet.depth), 0),
    topMm: units.reduce((m, u) => Math.max(m, exactY(u) + u.height), 0),
  };
}

/**
 * Decide which room wall each drawing run stands on, from its name.
 * U-SHAPE layout (user decision 2026-12-29 for the Rahat kitchen): the
 * window/sink/back wall goes to the BACK, the main remaining wall run
 * (tall/appliance wall preferred, else largest remaining) goes to the
 * RIGHT, and a glass/display run (e.g. "B1 Glass Cabinet") goes to the
 * LEFT wall opposite the tall wall, meeting the back wall at the
 * back-left corner. Island runs stay free-standing centre-front,
 * parallel to the back wall. Any further walls fill the remaining side
 * wall (when the glass run has not taken the left), then the front/open
 * side. With no named back wall the longest wall run becomes the back
 * wall (single-wall wardrobe = back).
 */
export function classifyDrawingRuns(
  solved: Array<Pick<SolvedRun, "run" | "lengthMm">>,
): Map<string, RoomRunPlacement> {
  const placement = new Map<string, RoomRunPlacement>();
  const walls: typeof solved = [];
  for (const s of solved) {
    const name = s.run.name.toLowerCase();
    if (/island/.test(name)) placement.set(s.run.id, "island");
    else walls.push(s);
  }
  let back = walls.find((s) => /window|back|sink/.test(s.run.name.toLowerCase()));
  if (!back && walls.length > 0) {
    back = [...walls].sort((a, b) => b.lengthMm - a.lengthMm)[0];
  }
  if (back) placement.set(back.run.id, "back");
  // Glass/display (B1): LEFT wall, opposite the tall wall (U-shape).
  for (const s of walls) {
    if (placement.has(s.run.id)) continue;
    if (/glass|display|vitrine|\bb1\b/.test(s.run.name.toLowerCase())) {
      placement.set(s.run.id, "left");
    }
  }
  // Main remaining wall (tall/appliance preferred, else largest) -> right.
  const remaining = walls.filter((s) => !placement.has(s.run.id));
  if (remaining.length > 0) {
    const main =
      remaining.find((s) => /tall|appliance/.test(s.run.name.toLowerCase())) ??
      [...remaining].sort((a, b) => b.lengthMm - a.lengthMm)[0];
    placement.set(main.run.id, "right");
  }
  // Further walls: the left side only when no glass run took it, else front.
  const free: RoomRunPlacement[] = [...placement.values()].includes("left")
    ? ["front"]
    : ["left", "front"];
  for (const s of walls) {
    if (placement.has(s.run.id)) continue;
    placement.set(s.run.id, free.shift() ?? "front");
  }
  return placement;
}

function cabinetText(cabinet: Cabinet): string {
  return `${cabinet.name} ${cabinet.drawingRef?.translatedNotes ?? ""}`.toLowerCase();
}

/**
 * Clean unrendered front colour from the drawing material words.
 * Glass only when the cabinet actually has glass doors (or is named for
 * glass) — an oven tower whose notes mention dark glass appliance fronts
 * is FENIX, not glass. Arch surround/frame is oak (material E); only its
 * shelves are stone and its back is patterned tile (B), neither is the
 * front colour. Oak/FENIX exact drawing materials: oak = warm
 * honey-caramel veneer (E), FENIX Bianco Male = warm white (D).
 */
/**
 * Drawing material codes — always kept distinct, never merged:
 * D = FENIX 0029 Bianco Male fronts, E = natural oak veneer fronts,
 * STONE_A = worktop/splashback/arch shelves, STONE_B = second stone
 * (assignment unverified, no surface is labelled STONE_B until confirmed),
 * TILE_B = decorative patterned tile (arch back, island stool side —
 * tile, NOT stone B), GLASS = glass fronts.
 */
export type DrawingMaterialCode =
  | "D_FENIX0029"
  | "E_OAK"
  | "STONE_A"
  | "STONE_B"
  | "TILE_B"
  | "GLASS"
  | "UNKNOWN"; // no material word read — not guessed as D or E

export function drawingFrontMaterialCode(cabinet: Cabinet): DrawingMaterialCode {
  // Explicit easy material choice wins (MID layer oak etc.).
  if (cabinet.frontMaterial) {
    if (cabinet.frontMaterial.code === "oak") return "E_OAK";
    if (cabinet.frontMaterial.code === "fenix") return "D_FENIX0029";
    if (cabinet.frontMaterial.code === "glass") return "GLASS";
    if (cabinet.frontMaterial.code === "stone") return "STONE_A";
    if (cabinet.frontMaterial.code === "tile") return "TILE_B";
  }
  const name = cabinet.name.toLowerCase();
  const text = cabinetText(cabinet);
  const glassDoor = (cabinet.rows ?? []).some((r) =>
    r.columns.some((c) => c.door?.material === "glass"),
  );
  if (glassDoor || /glass/.test(name)) return "GLASS";
  if (/arch/.test(name)) return "E_OAK"; // oak arch frame/surround + oak drawer fronts
  if (/oak|veneer|walnut|timber/.test(name)) return "E_OAK";
  // Material phrase first: oak cabinets' notes may mention FENIX elsewhere.
  if (/natural oak|oak veneer|oak frame|oak band|material:.*oak/.test(text)) return "E_OAK";
  if (/fenix|bianco/.test(text)) return "D_FENIX0029";
  if (/oak|veneer|walnut|timber/.test(text)) return "E_OAK";
  return "UNKNOWN";
}

export function drawingFrontColor(cabinet: Cabinet): string {
  if (cabinet.frontMaterial) return cabinet.frontMaterial.color;
  switch (drawingFrontMaterialCode(cabinet)) {
    case "GLASS":
      return "#b9cdd6"; // pale glass blue-grey
    case "E_OAK":
      return "#a9743f"; // warm honey-caramel oak (E)
    case "D_FENIX0029":
      return "#f4f1ea"; // FENIX 0029 warm white (D)
    default:
      return "#e9e4da";
  }
}

/**
 * Display-only handle style for a placed clone: lift-up/flap uppers get a
 * bottom rail, glass fronts a bar; everything else keeps its own style.
 * Matched on the cabinet NAME so an oven tower whose notes mention a
 * flap above the microwave does not get a flap handle on the whole tower.
 */
function displayHandleStyle(cabinet: Cabinet): Cabinet["handleStyle"] {
  const name = cabinet.name.toLowerCase();
  if (/lift[- ]?up|flap/.test(name)) return "rail";
  if (/glass/.test(name)) return "bar";
  return cabinet.handleStyle;
}

function kickOf(cabinet: Cabinet): number {
  return cabinet.hasToeKick ? Math.max(0, cabinet.kickHeight || 100) : 0;
}

function cmFromText(text: string, pattern: RegExp): number | null {
  const m = pattern.exec(text);
  return m ? Math.round(parseFloat(m[1]) * 10) : null;
}

/**
 * Display-row repairs for cabinets generated before the drawing-import
 * front mapping was fixed, applied to a DEEP CLONE of the rows on the
 * placed display clone only (the manufacturing cabinet keeps its rows):
 * - oven/microwave tower generated as one full-height internal drawer
 *   (door dropped) -> drawer + open oven/microwave rows + flap row,
 *   heights from the notes (oven ~60cm, microwave ~43cm, flap ~57cm);
 * - pantry internal drawers + shelves with a split door -> one tall
 *   full-height door (body <= 2200, as in generation);
 * - wide fridge housing with a single door -> 60+60 door pair.
 * Returns undefined when the generated rows already read correctly
 * (drawer fronts, C24/C26-style door pairs, flaps, fridge pair).
 */
function displayRows(cabinet: Cabinet): Cabinet["rows"] | undefined {
  const rows = cabinet.rows ?? [];
  const text = cabinetText(cabinet);
  const bodyH = cabinet.height - kickOf(cabinet);
  const cloneRows = (): Cabinet["rows"] => JSON.parse(JSON.stringify(rows)) as Cabinet["rows"];

  const onlyColumn = rows.length === 1 && rows[0].columns.length === 1 ? rows[0].columns[0] : null;
  if (
    /oven/.test(text) &&
    onlyColumn &&
    onlyColumn.drawers.length > 0 &&
    !onlyColumn.door &&
    bodyH >= 1200
  ) {
    const ovenH = cmFromText(text, /oven opening approx\s*(\d+(?:\.\d+)?)\s*cm/) ?? 600;
    const microwaveH = /microwave/.test(text)
      ? (cmFromText(text, /microwave opening approx\s*(\d+(?:\.\d+)?)\s*cm/) ?? 450)
      : 0;
    let flapH =
      cmFromText(text, /(?:door\/flap|flap|door) above approx\s*(\d+(?:\.\d+)?)\s*cm/) ??
      Math.max(300, bodyH - ovenH - microwaveH - 340);
    let drawerZoneH = bodyH - ovenH - microwaveH - flapH;
    if (drawerZoneH < 120) {
      flapH = Math.max(200, flapH - (120 - drawerZoneH));
      drawerZoneH = bodyH - ovenH - microwaveH - flapH;
    }
    if (drawerZoneH >= 80 && flapH >= 120) {
      const drawer = { ...onlyColumn.drawers[0], frontHeight: drawerZoneH, frontMdf: true };
      const open = (h: number, id: string): Cabinet["rows"][number] => ({
        id,
        h,
        columns: [{ id: `${id}-col`, width: 0, shelves: 0, door: null, drawers: [] }],
      });
      const display: Cabinet["rows"] = [
        {
          id: "display-oven-drawer",
          h: drawerZoneH,
          columns: [{ id: "display-oven-drawer-col", width: 0, shelves: 0, door: null, drawers: [drawer] }],
        },
        open(ovenH, "display-oven-opening"),
      ];
      if (microwaveH > 0) display.push(open(microwaveH, "display-microwave-opening"));
      display.push({
        id: "display-oven-flap",
        h: flapH,
        columns: [
          {
            id: "display-oven-flap-col",
            width: 0,
            shelves: 0,
            drawers: [],
            door: {
              type: "single",
              style: "overlay",
              swing: "left",
              material: "mdf",
              mdfThk: 19,
              hingeBrand: "Universal 35mm",
              hasHandle: true,
              handlePos: "bottom",
            },
          },
        ],
      });
      return display;
    }
  }

  if (rows.length >= 2 && bodyH <= 2200 && /pantry|internal drawer/.test(text)) {
    const lowerHasDrawers = rows[0].columns.some((c) => c.drawers.length > 0);
    const upperDoor = rows[rows.length - 1].columns.find((c) => c.door)?.door;
    if (lowerHasDrawers && upperDoor && !upperDoor.full && upperDoor.material === "mdf") {
      const cloned = cloneRows();
      for (const row of cloned) {
        for (const col of row.columns) {
          if (col.door) col.door = { ...col.door, full: true };
        }
      }
      return cloned;
    }
  }

  if (/fridge/.test(text) && cabinet.width >= 1000 && onlyColumn?.door?.type === "single") {
    const cloned = cloneRows();
    cloned[0].columns[0].door = { ...cloned[0].columns[0].door!, type: "double" };
    return cloned;
  }

  return undefined;
}

/** Cabinets generated by Easy Mode BUILD LAYERS (top-view wizard). */
export function isLayerBuilderCabinet(cab: Cabinet): boolean {
  return cab.drawingRef?.importId === "layer-builder";
}

function layerBuilderClones(cabinets: Cabinet[]): Cabinet[] {
  return cabinets
    .filter((c) => isLayerBuilderCabinet(c) && c.plan)
    .map((c) => ({
      ...c,
      qty: 1,
      layout: { x: Math.round(c.plan!.x), y: Math.round(c.drawingRef?.elevationMm ?? c.layout?.y ?? 0) },
      plan: {
        x: Math.round(c.plan!.x),
        z: Math.round(c.plan!.z),
        rotDeg: c.plan!.rotDeg ?? 0,
        wallId: c.plan!.wallId,
      },
    }));
}

/**
 * Exact room layout for BUILD LAYERS cabinets: the user placed every
 * cabinet on the top-view plan, so plan x/z, rotation and elevation are
 * shown exactly as placed — no run solving, no repositioning.
 */
export function buildLayerBuilderRoomLayout(cabinets: Cabinet[]): DrawingRoomLayout | null {
  const positioned = layerBuilderClones(cabinets);
  if (positioned.length === 0) return null;
  const extent = (c: Cabinet) => {
    const side = c.plan!.rotDeg === 90 || c.plan!.rotDeg === 270;
    return {
      x2: c.plan!.x + (side ? c.depth : c.width),
      z2: c.plan!.z + (side ? c.width : c.depth),
      top: (c.layout?.y ?? 0) + c.height,
    };
  };
  const roomWidthMm = Math.max(2400, ...positioned.map((c) => extent(c).x2));
  const roomDepthMm = Math.max(2400, ...positioned.map((c) => extent(c).z2) ) + 600;
  const roomHeightMm = Math.max(2600, ...positioned.map((c) => extent(c).top)) + 150;
  const walls: RoomConfig["walls"] = [
    { id: "layer-room-back", label: "Back wall", x1: 0, y1: 0, x2: roomWidthMm, y2: 0, height: roomHeightMm, thickness: WALL_THICKNESS_MM },
    { id: "layer-room-left", label: "Left wall", x1: 0, y1: 0, x2: 0, y2: roomDepthMm, height: roomHeightMm, thickness: WALL_THICKNESS_MM },
    { id: "layer-room-right", label: "Right wall", x1: roomWidthMm, y1: roomDepthMm, x2: roomWidthMm, y2: 0, height: roomHeightMm, thickness: WALL_THICKNESS_MM },
  ];
  return {
    cabinets: positioned,
    room: {
      preset: "custom",
      walls,
      openings: [],
      fillers: [],
      countertop: {
        enabled: true,
        autoFromBase: true,
        thickness: 30,
        frontOverhang: 20,
        sideOverhang: 10,
        backsplashH: 0,
        materialName: "Worktop",
        color: "#e8e2d6",
      },
      continuousPlinth: false,
      snapToWall: false,
      snapToNeighbor: false,
      showWallsIn3D: true,
      showCountertopIn3D: true,
      roomColorMode: "finish",
    },
    runs: [
      {
        runId: "layer-builder-run",
        runName: "BUILD LAYERS (Top View)",
        placement: "back",
        unitCount: positioned.length,
        lengthMm: roomWidthMm,
        depthMm: Math.max(...positioned.map((c) => c.depth)),
      },
    ],
    roomWidthMm,
    roomDepthMm,
    roomHeightMm,
  };
}

/**
 * Build the full-room layout for all drawing runs in the project.
 * Returns null when there is no drawing assembly to show.
 */
export function buildDrawingRoomLayout(
  runs: CabinetRun[],
  cabinets: Cabinet[],
  settings: Settings,
): DrawingRoomLayout | null {
  const layerCabs = cabinets.filter(isLayerBuilderCabinet);
  const drawingRuns = runs.filter((r) => {
    if (!isDrawingRun(r, cabinets)) return false;
    // A BUILD LAYERS run is placed exactly from the top view, never solved.
    const inRun = cabinets.filter((c) => r.cabinetIds.includes(c.id));
    const layerCount = inRun.filter(isLayerBuilderCabinet).length;
    return layerCount < Math.ceil(inRun.length / 2);
  });
  if (drawingRuns.length === 0) {
    return layerCabs.length ? buildLayerBuilderRoomLayout(cabinets) : null;
  }
  const solved = drawingRuns
    .map((r) => solveRun(r, cabinets, settings))
    .filter((s) => s.units.length > 0);
  if (solved.length === 0) return null;

  const placement = classifyDrawingRuns(solved);
  const byPlacement = (p: RoomRunPlacement) => solved.filter((s) => placement.get(s.run.id) === p);
  const back = byPlacement("back")[0];
  const rights = byPlacement("right");
  const lefts = byPlacement("left");
  const fronts = byPlacement("front");
  const right = rights[0];
  const left = lefts[0];
  const front = fronts[0];
  const islands = byPlacement("island");

  const backDepth = back?.depthMm ?? 0;
  const islandDepth = islands.reduce((m, s) => Math.max(m, s.depthMm), 0);
  const islandLength = islands.reduce((m, s) => Math.max(m, s.lengthMm), 0);

  let roomWidthMm = Math.max(
    back?.lengthMm ?? 0,
    // Front runs start clear of the left wall run and end clear of the
    // right wall run (see placement below).
    fronts.reduce(
      (sum, s) => sum + s.lengthMm + 100,
      (left ? left.depthMm : 0) + (right ? right.depthMm + 100 : 0),
    ),
    front?.lengthMm ?? 0,
    islandLength + 1200,
    // Island between both U-shape side runs, with clearance each side.
    islands.length
      ? islandLength + (left?.depthMm ?? 0) + (right?.depthMm ?? 0) + 300
      : 0,
    (left?.depthMm ?? 0) + (right?.depthMm ?? 0) + 1800,
    2400,
  );
  const sideLength = Math.max(right?.lengthMm ?? 0, left?.lengthMm ?? 0);
  let roomDepthMm = Math.max(
    backDepth + sideLength,
    backDepth + (islands.length ? ISLAND_GAP_MM + islandDepth + FRONT_CLEAR_MM : FRONT_CLEAR_MM),
    2400,
  );
  let roomHeightMm = Math.max(2400, ...solved.map((s) => s.topMm)) + 150;

  const positioned: Cabinet[] = [];
  const placedMeta: Array<{ cab: Cabinet; placement: RoomRunPlacement }> = [];
  const fillers: RoomConfig["fillers"] = [];
  const place = (
    s: SolvedRun,
    placement: RoomRunPlacement,
    rotDeg: number,
    footprint: (u: SolvedAssemblyUnit, exactXMm: number) => { x: number; z: number },
  ) => {
    for (const u of s.units) {
      const { x, z } = footprint(u, exactX(u));
      const rows = displayRows(u.cabinet);
      const clone: Cabinet = {
        ...u.cabinet,
        ...(rows ? { rows } : {}),
        id: u.instanceKey,
        qty: 1,
        layout: { x: Math.round(x), y: exactY(u) },
        plan: { x: Math.round(x), z: Math.round(z), rotDeg },
        roomFinishColor: drawingFrontColor(u.cabinet),
        roomFinishScope: "fronts",
        // Display-only; the manufacturing cabinet is never mutated.
        handleStyle: displayHandleStyle(u.cabinet),
      };
      positioned.push(clone);
      placedMeta.push({ cab: clone, placement });
    }
  };

  // Back wall (z=0): drawing left-to-right = viewer's left-to-right when
  // facing the back wall (arch small x = left, tall column large x =
  // right), fronts facing +z into the room (rot 0).
  if (back) {
    place(back, "back", 0, (u, ex) => ({
      x: ex,
      z: u.z,
    }));
  }
  // Right wall(s) (A1 tall/appliance): flush to the right wall
  // (plan.x + depth = roomWidth, viewer's right), facing into the room
  // (rot 270). Drawing left starts at the back corner (after the back
  // run's depth, so it meets the back run's right end without
  // overlapping it) and runs toward the front (+z).
  let rightOffset = 0;
  for (const s of rights) {
    const off = rightOffset;
    place(s, "right", 270, (u, ex) => ({
      x: roomWidthMm - u.z - u.cabinet.depth,
      z: backDepth + off + ex,
    }));
    rightOffset += s.lengthMm;
  }
  // Left wall(s) (B1 glass/display): flush to the left wall (plan.x=0,
  // viewer's left), facing into the room (rot 90). Drawing left starts
  // at the back-left corner (after the back run's depth, so it meets
  // the back run without overlapping it) and runs toward the front (+z).
  let leftOffset = 0;
  for (const s of lefts) {
    const off = leftOffset;
    place(s, "left", 90, (u, ex) => ({
      x: u.z,
      z: backDepth + off + ex,
    }));
    leftOffset += s.lengthMm;
  }
  // Front/open side (further walls only): clear of the left wall run,
  // facing into the room; room width reserves clearance from the right.
  let frontOffsetX = left ? left.depthMm + 100 : 0;
  for (const s of fronts) {
    const off = frontOffsetX;
    place(s, "front", 180, (u, ex) => ({
      x: off + ex,
      z: roomDepthMm - u.z - u.cabinet.depth,
    }));
    frontOffsetX += s.lengthMm + 100;
  }
  // Island(s): free-standing, parallel to the back wall, centred on it,
  // on the front side of the back run (larger z). Rot 180 puts the door
  // fronts on the min-z face (toward the kitchen / back run, -z) and
  // the stool-side tile back panel on the max-z face toward the
  // front/open side and camera, like the drawing render.
  let islandZ = backDepth + ISLAND_GAP_MM;
  for (const island of islands) {
    // End fillers matching the drawing's first x offset (e.g. 50 + 50):
    // run length already includes the left filler gap, add the right one.
    const firstX = Math.min(...island.units.map((u) => exactX(u)));
    const hasFillers = firstX > 0 && firstX <= 200;
    const totalLength = island.lengthMm + (hasFillers ? firstX : 0);
    // Centred on the back wall, but never overlapping either U-shape
    // side run (B1 left / A1 right), with 100mm clearance each side.
    const minOffsetX = left ? left.depthMm + 100 : 0;
    const maxOffsetX = Math.max(
      0,
      roomWidthMm - totalLength - (right ? right.depthMm + 100 : 0),
    );
    const centredX = Math.round((roomWidthMm - totalLength) / 2);
    const offsetX =
      minOffsetX <= maxOffsetX
        ? Math.min(Math.max(minOffsetX, centredX), maxOffsetX)
        : Math.round((minOffsetX + maxOffsetX) / 2);
    place(island, "island", 180, (u, ex) => ({ x: offsetX + ex, z: islandZ + u.z }));
    const top = Math.max(...island.units.map((u) => exactY(u) + u.height));
    if (hasFillers) {
      for (const side of [0, 1]) {
        fillers.push({
          id: `drawing-island-filler-${island.run.id}-${side}`,
          label: `Island end filler ${firstX}mm (display)`,
          x: side === 0 ? offsetX : offsetX + island.lengthMm,
          y: 0,
          z: islandZ,
          width: firstX,
          height: top,
          depth: island.depthMm,
          mat: "mdf",
          // End fillers match the island fronts (FENIX white in the drawing).
          finish: "white",
          decor: "fenix",
          displayOnly: true,
        });
      }
    }
    // Patterned-tile (B) stool-side back panel: one decor panel across
    // the island back (max-z/front face, opposite the door fronts which
    // face -z to the back run), spanning cabinets + end fillers, floor
    // to worktop underside. Separate from the structural island
    // cabinets; pattern is a colour hint only.
    if (island.units.some((u) => /tile/.test(cabinetText(u.cabinet)))) {
      fillers.push({
        id: `drawing-island-tile-back-${island.run.id}`,
        label: "Island TILE_B back panel, stool side (display, pattern approx)",
        x: offsetX,
        y: 0,
        z: islandZ + islandDepth + 2,
        width: totalLength,
        height: top,
        depth: 18,
        mat: "mdf",
        decor: "tile-b",
        displayOnly: true,
      });
    }
    islandZ += islandDepth + ISLAND_GAP_MM;
  }

  // Display-only decor derived from placed clones: thin panels in the
  // cabinet's front plane, 2mm clear of the front face, 18mm deep. A
  // panel is only added when it overlaps no placed cabinet in 3D (the
  // arch tile back / stone shelves sit inside the open niche, so they
  // are guarded against every cabinet EXCEPT their host). Every decor
  // strip is displayOnly: rendered, never a manufacturing part.
  const DECOR_DEPTH_MM = 18;
  const DECOR_FRONT_OFFSET_MM = 2;
  const overlapsCabinet = (f: FillerStrip, exceptId?: string): boolean =>
    positioned.some((c) => {
      if (exceptId && c.id === exceptId) return false;
      const side = c.plan!.rotDeg === 90 || c.plan!.rotDeg === 270;
      const x1 = c.plan!.x;
      const x2 = x1 + (side ? c.depth : c.width);
      const z1 = c.plan!.z;
      const z2 = z1 + (side ? c.width : c.depth);
      const y1 = c.layout!.y;
      const y2 = y1 + c.height;
      return (
        f.x < x2 && x1 < f.x + f.width &&
        f.z < z2 && z1 < f.z + f.depth &&
        f.y < y2 && y1 < f.y + f.height
      );
    });
  const addDecor = (f: FillerStrip, exceptId?: string) => {
    if (f.width > 0 && f.height > 0 && f.depth > 0 && !overlapsCabinet(f, exceptId)) {
      fillers.push({ ...f, displayOnly: true });
    }
  };

  /**
   * Panel in a placed cabinet's front plane. `dx`/`panelWidth` run along
   * the cabinet width (drawing left-to-right; on both side walls that
   * maps to increasing z toward the front, which only matters for
   * asymmetric panels), `proudMm` pushes the panel further out from the
   * front face (handles). Back fronts face +z (panel at plan.z+depth);
   * front/island fronts face -z (panel at plan.z); left fronts face +x
   * and right fronts face -x, both toward the room centre.
   */
  const frontPanel = (
    cab: Cabinet,
    placement: RoomRunPlacement,
    opts: {
      id: string;
      label: string;
      y: number;
      height: number;
      dx?: number;
      panelWidth?: number;
      inset?: number;
      proudMm?: number;
      decor?: FillerStrip["decor"];
      decorColor?: string;
      finish?: FillerStrip["finish"];
    },
  ): FillerStrip => {
    const inset = opts.inset ?? 0;
    const dx = opts.dx ?? inset;
    const panelWidth = opts.panelWidth ?? cab.width - 2 * inset;
    const proud = DECOR_FRONT_OFFSET_MM + (opts.proudMm ?? 0);
    const base: FillerStrip = {
      id: opts.id,
      label: opts.label,
      x: 0,
      y: opts.y,
      z: 0,
      width: panelWidth,
      height: opts.height,
      depth: DECOR_DEPTH_MM,
      mat: "mdf",
      decor: opts.decor,
      decorColor: opts.decorColor,
      finish: opts.finish,
      displayOnly: true,
    };
    switch (placement) {
      case "back":
        return { ...base, x: cab.plan!.x + dx, z: cab.plan!.z + cab.depth + proud };
      case "left":
        return {
          ...base,
          x: cab.plan!.x + cab.depth + proud,
          width: DECOR_DEPTH_MM,
          z: cab.plan!.z + dx,
          depth: panelWidth,
        };
      case "right":
        // Mirror of the left wall in x only: both side placements map
        // drawing-left to the cabinet's min-z (back-corner) edge, so dx
        // runs toward increasing z (front) on both walls.
        return {
          ...base,
          x: cab.plan!.x - proud - DECOR_DEPTH_MM,
          width: DECOR_DEPTH_MM,
          z: cab.plan!.z + dx,
          depth: panelWidth,
        };
      default: // front / island: front face at plan.z, facing -z (back)
        return { ...base, x: cab.plan!.x + dx, z: cab.plan!.z - proud - DECOR_DEPTH_MM };
    }
  };

  // Window range on the back wall (also used to split the splashback).
  // PDF: 269cm wide, left edge 153cm from the A2 left datum, sill
  // 100cm, height 110cm (head 210cm, below the oak row bottom at
  // 214cm). Sink centre 2960 vs window centre 2875 (+85). Clamped to
  // the room width.
  const windowRange =
    back && /window/.test(back.run.name.toLowerCase())
      ? (() => {
          const widthMm = Math.min(2690, roomWidthMm);
          return {
            x: Math.max(0, Math.min(1530, roomWidthMm - widthMm)),
            widthMm,
            sillMm: 1000,
            heightMm: 1100,
          };
        })()
      : null;

  // --- Arched niche (C12): geometric oak arch frame + tile back + stone
  // shelves. The arch cabinet is the open-front/elevated arch unit on
  // the back run — NOT the arched-niche drawer base below it (matching
  // plain /arch/ text picked the drawer base and the frame vanished
  // into the overlap guard). Inner width / radius approx from the
  // drawing notes (inner ~76cm, radius ~38cm), else width − 100.
  const archMeta = placedMeta
    .filter(
      (m) =>
        m.placement === "back" &&
        /arch/.test(m.cab.name.toLowerCase()) &&
        (m.cab.hasFronts === false || (m.cab.layout?.y ?? 0) > 0),
    )
    .sort((a, b) => b.cab.height - a.cab.height)[0];
  const arch = archMeta?.cab;
  if (arch?.plan && arch.layout) {
    const text = cabinetText(arch);
    // Single source: cab.arch (same numbers as the cut parts) wins.
    const innerWidthMm = Math.min(
      arch.width - 40,
      arch.arch?.openingWidthMm ??
        cmFromText(text, /inner width approx\s*(\d+(?:\.\d+)?)\s*cm/) ??
        arch.width - 100,
    );
    const radiusMm = Math.min(
      innerWidthMm / 2,
      arch.arch?.radiusMm ??
        cmFromText(text, /arch radius approx\s*(\d+(?:\.\d+)?)\s*cm/) ??
        innerWidthMm / 2,
    );
    const frameInsetMm = (arch.width - innerWidthMm) / 2;
    // Curved-top oak surround (arc segments in the scene), driven by the
    // cabinet width/height; radius approx flagged in the label.
    addDecor({
      id: "drawing-arch-frame",
      label: `Arch oak frame (display, radius approx ${radiusMm}mm)`,
      x: arch.plan.x,
      y: arch.layout.y,
      z: arch.plan.z + arch.depth + DECOR_FRONT_OFFSET_MM,
      width: arch.width,
      height: arch.height,
      depth: DECOR_DEPTH_MM,
      mat: "mdf",
      finish: "oak",
      decor: "oak",
      shape: "archFrame",
      archInnerWidthMm: innerWidthMm,
      archRadiusMm: radiusMm,
    });
    // Patterned-tile (B) back inside the opening, arched top to match.
    if (/tile/.test(text)) {
      addDecor(
        {
          id: "drawing-arch-tile-back",
          label: "Arch TILE_B patterned tile back (display, pattern approx)",
          x: arch.plan.x + frameInsetMm,
          y: arch.layout.y,
          z: arch.plan.z + 5,
          width: innerWidthMm,
          height: arch.height - frameInsetMm,
          depth: 10,
          mat: "mdf",
          decor: "tile-b",
          shape: "archPanel",
          archRadiusMm: radiusMm,
        },
        arch.id,
      );
    }
    // Stone shelves (A) inside the niche: count from the generated rows,
    // heights evenly spaced (shelf heights not dimensioned — approx).
    const shelfCount = (arch.rows ?? []).reduce(
      (sum, r) => sum + r.columns.reduce((s, c) => s + c.shelves, 0),
      0,
    );
    for (let i = 0; i < shelfCount; i++) {
      const shelfY = Math.round(arch.layout.y + (arch.height * (i + 1)) / (shelfCount + 1));
      addDecor(
        {
          id: `drawing-arch-stone-shelf-${i}`,
          label: "Arch STONE_A shelf (display, height approx)",
          x: arch.plan.x + frameInsetMm,
          y: shelfY,
          z: arch.plan.z + 30,
          width: innerWidthMm,
          height: 30,
          depth: Math.max(40, arch.depth - 60),
          mat: "mdf",
          decor: "stone-a",
        },
        arch.id,
      );
    }
  }

  // --- B1 glass cabinet: oak middle band 390 high at y=1400 (100 kick +
  // 1300 lower glass section; upper glass above the band), across the
  // cabinet width in its front plane, plus oak side panels when the
  // drawing body/band is oak. Glass pair split comes from the door spec.
  const glassMeta = placedMeta.find(
    (m) => m.placement === "left" && /glass/.test(m.cab.name.toLowerCase()),
  );
  const glassFront = glassMeta?.cab;
  if (
    glassFront?.plan &&
    glassFront.layout &&
    glassFront.layout.y <= 1400 &&
    glassFront.layout.y + glassFront.height >= 1400 + 390
  ) {
    addDecor(
      frontPanel(glassFront, "left", {
        id: "drawing-b1-oak-band",
        label: "B1 glass oak middle band 390mm (display)",
        y: 1400,
        height: 390,
        decor: "oak",
        finish: "oak",
      }),
    );
    if (/oak/.test(cabinetText(glassFront))) {
      // Side panels at the cabinet's two z ends on the left wall; the
      // back-corner one is dropped by the overlap guard when it would
      // meet the back run.
      for (const side of [0, 1]) {
        addDecor({
          id: `drawing-b1-oak-side-${side}`,
          label: "B1 glass oak side panel (display)",
          x: glassFront.plan.x,
          y: glassFront.layout.y,
          z:
            side === 0
              ? glassFront.plan.z - DECOR_DEPTH_MM
              : glassFront.plan.z + glassFront.width,
          width: glassFront.depth,
          height: glassFront.height,
          depth: DECOR_DEPTH_MM,
          mat: "mdf",
          finish: "oak",
          decor: "oak",
        });
      }
    }
  }

  // --- Dark appliance fronts (oven / microwave): display decor sized
  // from the tower's open rows (generated rows, or the display-row
  // repair for older cabinets), with a steel handle strip. Never a
  // manufacturing part; the cabinet rows keep the openings open.
  for (const m of placedMeta) {
    const cab = m.cab;
    if (!cab.plan || !cab.layout || !/oven/.test(cabinetText(cab))) continue;
    let rowY = cab.layout.y + kickOf(cab);
    let applianceIdx = 0;
    for (const row of cab.rows ?? []) {
      const isOpen = row.columns.every((c) => !c.door && c.drawers.length === 0 && c.shelves === 0);
      if (isOpen && row.h >= 200) {
        const kind = applianceIdx === 0 ? "oven" : "microwave";
        addDecor(
          frontPanel(cab, m.placement, {
            id: `drawing-appliance-${kind}-${cab.id}`,
            label: `${kind === "oven" ? "Built-in oven" : "Microwave"} dark front (display, opening approx ${row.h}mm)`,
            y: rowY + 3,
            height: row.h - 6,
            inset: 12,
            decor: "appliance",
          }),
        );
        addDecor(
          frontPanel(cab, m.placement, {
            id: `drawing-appliance-${kind}-handle-${cab.id}`,
            label: `${kind} handle (display)`,
            y: rowY + row.h - 70,
            height: 24,
            inset: 40,
            proudMm: 14,
            decor: "steel",
          }),
        );
        applianceIdx++;
      }
      rowY += row.h;
    }
  }

  // --- Stone splashback (A) on the WALL edge of the back run: behind
  // the base cabinets against the back wall, from worktop top to the
  // upper-row underside, split around the arch niche / tall unit
  // (cabinets standing in that band) and around the window (only a low
  // strip under the sill there). The auto-countertop backsplash is off
  // for the drawing room (backsplashH: 0) so no splashback appears on
  // the island stool side or the front edge of the back run.
  const subtractRanges = (
    ranges: Array<[number, number]>,
    cut: [number, number],
  ): Array<[number, number]> =>
    ranges.flatMap(([a, b]) => {
      if (cut[1] <= a || cut[0] >= b) return [[a, b] as [number, number]];
      const out: Array<[number, number]> = [];
      if (cut[0] > a) out.push([a, cut[0]]);
      if (cut[1] < b) out.push([cut[1], b]);
      return out;
    });
  const backMeta = placedMeta.filter((m) => m.placement === "back");
  const backBases = backMeta.filter((m) => (m.cab.layout?.y ?? 0) === 0 && m.cab.height <= 1050);
  if (backBases.length > 0) {
    const baseTop = Math.max(...backBases.map((m) => m.cab.height));
    const worktopTop = baseTop + 30;
    const upperBottoms = backMeta
      .map((m) => m.cab.layout?.y ?? 0)
      .filter((y) => y > baseTop + 300);
    const splashTop = upperBottoms.length ? Math.min(...upperBottoms) : worktopTop + 600;
    let ranges: Array<[number, number]> = [
      [
        Math.min(...backBases.map((m) => m.cab.plan!.x)),
        Math.max(...backBases.map((m) => m.cab.plan!.x + m.cab.width)),
      ],
    ];
    // Cabinets standing in the splashback band (arch niche, tall unit).
    for (const m of backMeta) {
      const y = m.cab.layout?.y ?? 0;
      if (y < splashTop && y + m.cab.height > worktopTop && m.cab.height > 1050) {
        ranges = subtractRanges(ranges, [m.cab.plan!.x, m.cab.plan!.x + m.cab.width]);
      }
    }
    const z = 0; // back wall plane (z=0)
    const addSplash = (x1: number, x2: number, top: number, id: string) => {
      if (x2 - x1 < 40 || top <= worktopTop) return;
      addDecor({
        id,
        label: "STONE_A splashback, back wall (display)",
        x: x1,
        y: worktopTop,
        z,
        width: x2 - x1,
        height: top - worktopTop,
        depth: DECOR_DEPTH_MM,
        mat: "mdf",
        decor: "stone-a",
      });
    };
    let splashIdx = 0;
    for (const [x1, x2] of ranges) {
      if (windowRange) {
        const win: [number, number] = [windowRange.x, windowRange.x + windowRange.widthMm];
        for (const [a, b] of subtractRanges([[x1, x2]], win)) {
          addSplash(a, b, splashTop, `drawing-splashback-back-${splashIdx++}`);
        }
        // Low stone strip under the window sill, over the sink run.
        const low1 = Math.max(x1, win[0]);
        const low2 = Math.min(x2, win[1]);
        addSplash(low1, low2, windowRange.sillMm, `drawing-splashback-window-sill-${splashIdx++}`);
      } else {
        addSplash(x1, x2, splashTop, `drawing-splashback-back-${splashIdx++}`);
      }
    }
  }
  // Stone splashback above the hob on a side run, against its wall.
  for (const m of placedMeta) {
    const cab = m.cab;
    if (!cab.plan || !cab.layout) continue;
    if (m.placement !== "left" && m.placement !== "right") continue;
    if (!/cooktop|hob/.test(cabinetText(cab)) || cab.height > 1050) continue;
    const worktopTop = cab.height + 30;
    const upperBottoms = placedMeta
      .filter((o) => o.placement === m.placement)
      .map((o) => o.cab.layout?.y ?? 0)
      .filter((y) => y > cab.height + 300);
    const splashTop = upperBottoms.length ? Math.min(...upperBottoms) : worktopTop + 600;
    addDecor({
      id: `drawing-splashback-hob-${cab.id}`,
      label: "STONE_A splashback above hob (display)",
      x: m.placement === "left" ? 0 : roomWidthMm - DECOR_DEPTH_MM,
      y: worktopTop,
      z: cab.plan.z,
      width: DECOR_DEPTH_MM,
      height: splashTop - worktopTop,
      depth: cab.width,
      mat: "mdf",
      decor: "stone-a",
    });
  }

  // --- Closures + gypsum above the top rows, from the drawing notes
  // (A1: 25cm cabinet closure + 15cm gypsum; A2 FENIX row: closure
  // approx 40cm to ceiling/gypsum — read as 25 closure + 15 gypsum so
  // both walls meet the same ceiling). Only cabinets at the run top
  // whose notes mention a closure get a strip, front-flush, coloured
  // like their fronts; one gypsum strip spans the run above them.
  for (const placementKind of ["back", "left", "right", "front"] as const) {
    const mentioning = placedMeta.filter(
      (m) => m.placement === placementKind && /closure/.test(cabinetText(m.cab)),
    );
    if (mentioning.length === 0) continue;
    const topY = Math.max(...mentioning.map((m) => (m.cab.layout?.y ?? 0) + m.cab.height));
    const topCabs = mentioning.filter(
      (m) => Math.abs((m.cab.layout?.y ?? 0) + m.cab.height - topY) <= 10,
    );
    let gypsumH = 0;
    let closureTop = topY;
    for (const m of topCabs) {
      const cab = m.cab;
      if (!cab.plan) continue;
      const text = cabinetText(cab);
      const closureH =
        cmFromText(text, /(\d+(?:\.\d+)?)\s*cm cabinet closure/) ??
        cmFromText(text, /closure above approx\s*(\d+(?:\.\d+)?)\s*cm/) ??
        cmFromText(text, /closure above:?\s*(\d+(?:\.\d+)?)\s*cm/);
      if (!closureH) continue;
      const gypsumParsed = cmFromText(text, /(\d+(?:\.\d+)?)\s*cm gypsum/);
      const gypsumForCab = gypsumParsed ?? (closureH >= 350 ? 150 : 0);
      const panelH = gypsumParsed ? closureH : closureH - gypsumForCab;
      gypsumH = Math.max(gypsumH, gypsumForCab);
      closureTop = Math.max(closureTop, topY + panelH);
      const side = placementKind === "left" || placementKind === "right";
      addDecor({
        id: `drawing-closure-${placementKind}-${cab.id}`,
        label: `Cabinet closure ${panelH}mm above top row (display, drawing)`,
        x: cab.plan.x,
        y: topY,
        z: cab.plan.z,
        width: side ? cab.depth : cab.width,
        height: panelH,
        depth: side ? cab.width : cab.depth,
        mat: "mdf",
        decor: "fenix",
        decorColor: cab.roomFinishColor,
      });
    }
    if (gypsumH > 0 && closureTop > topY) {
      const side = placementKind === "left" || placementKind === "right";
      const x1 = Math.min(...topCabs.map((m) => m.cab.plan!.x));
      const x2 = Math.max(
        ...topCabs.map((m) => m.cab.plan!.x + (side ? m.cab.depth : m.cab.width)),
      );
      const z1 = Math.min(...topCabs.map((m) => m.cab.plan!.z));
      const z2 = Math.max(
        ...topCabs.map((m) => m.cab.plan!.z + (side ? m.cab.width : m.cab.depth)),
      );
      addDecor({
        id: `drawing-gypsum-${placementKind}`,
        label: `Gypsum bulkhead ${gypsumH}mm above closure (display, drawing)`,
        x: x1,
        y: closureTop,
        z: z1,
        width: x2 - x1,
        height: gypsumH,
        depth: z2 - z1,
        mat: "mdf",
        decor: "gypsum",
      });
      roomHeightMm = Math.max(roomHeightMm, closureTop + gypsumH);
    }
  }

  // Mixed project: drawing room + BUILD LAYERS cabinets added exact.
  if (layerCabs.length) {
    for (const clone of layerBuilderClones(cabinets)) {
      if (positioned.some((c) => c.id === clone.id)) continue;
      positioned.push(clone);
      const side = clone.plan!.rotDeg === 90 || clone.plan!.rotDeg === 270;
      roomWidthMm = Math.max(roomWidthMm, clone.plan!.x + (side ? clone.depth : clone.width));
      roomDepthMm = Math.max(roomDepthMm, clone.plan!.z + (side ? clone.width : clone.depth));
      roomHeightMm = Math.max(roomHeightMm, (clone.layout?.y ?? 0) + clone.height + 150);
    }
  }

  const walls: RoomConfig["walls"] = [
    {
      id: "drawing-room-back",
      label: back ? back.run.name : "Back wall",
      x1: 0,
      y1: 0,
      x2: roomWidthMm,
      y2: 0,
      height: roomHeightMm,
      thickness: WALL_THICKNESS_MM,
    },
    {
      id: "drawing-room-left",
      label: left ? left.run.name : "Left wall",
      x1: 0,
      y1: 0,
      x2: 0,
      y2: roomDepthMm,
      height: roomHeightMm,
      thickness: WALL_THICKNESS_MM,
    },
    {
      id: "drawing-room-right",
      label: right ? right.run.name : "Right wall",
      x1: roomWidthMm,
      y1: roomDepthMm,
      x2: roomWidthMm,
      y2: 0,
      height: roomHeightMm,
      thickness: WALL_THICKNESS_MM,
    },
  ];

  // Window opening on the back (A2) wall (range computed with decor).
  const openings: RoomConfig["openings"] = [];
  if (windowRange) {
    openings.push({
      id: "drawing-room-window",
      wallId: "drawing-room-back",
      kind: "window",
      // Wall segment runs x=0 -> roomWidthMm at the back; offset from x1.
      offsetMm: windowRange.x,
      widthMm: windowRange.widthMm,
      heightMm: windowRange.heightMm,
      sillMm: windowRange.sillMm,
      label: "Window 2690×1100 (PDF, sill 1000)",
    });
  }

  const room: RoomConfig = {
    preset: "custom",
    walls,
    openings,
    fillers,
    countertop: {
      enabled: true,
      autoFromBase: true,
      thickness: 30,
      frontOverhang: 20,
      sideOverhang: 10,
      // No auto splashback: explicit stone splashback decor sits on the
      // wall edge of the back run / above the hob (see decor above), so
      // nothing appears on the island stool side or a run's front edge.
      backsplashH: 0,
      materialName: "STONE_A worktop (drawing)",
      color: "#e8e2d6",
    },
    continuousPlinth: false,
    snapToWall: false,
    snapToNeighbor: false,
    showWallsIn3D: true,
    showCountertopIn3D: true,
    roomColorMode: "finish",
  };

  return {
    cabinets: positioned,
    room,
    runs: solved.map((s) => ({
      runId: s.run.id,
      runName: s.run.name,
      placement: placement.get(s.run.id) ?? "front",
      unitCount: s.units.length,
      lengthMm: s.lengthMm,
      depthMm: s.depthMm,
    })),
    roomWidthMm,
    roomDepthMm,
    roomHeightMm,
  };
}
