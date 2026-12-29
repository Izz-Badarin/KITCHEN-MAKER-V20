/**
 * Full-room Assembly Studio layout for assemblies created from a drawing
 * import (AI Drawing Import tab -> "Create Assembly").
 *
 * The drawing builder creates one CabinetRun per wall/island in drawing
 * order ("A1 Tall Wall", "A2 Window Wall", "Island", "B1 Glass Cabinet").
 * Classic Studio shows one run at a time; this module places ALL drawing
 * runs together in one room, like the unrendered 3D view in the drawing
 * PDF: window wall at the back, tall wall on the LEFT side (L-shape with
 * the back wall), island free-standing in front parallel to the back wall.
 * A separate glass/display elevation (e.g. B1) has no clear room wall in
 * the render, so it stands on the front/open side near the left corner
 * instead of forming a U-shape third wall opposite the tall wall.
 *
 * Pure layout only: it returns positioned cabinet CLONES (plan/layout/
 * roomFinishColor are display-only) plus a RoomConfig for the existing
 * Three.js room renderer (floor, translucent walls, window opening,
 * auto countertop). Manufacturing data, methods and CNC output are never
 * touched; generated cabinets keep methodId:null so the method keeps
 * following the active user.
 *
 * Room coordinates follow the Room Planner convention: x east, z south
 * (front/open side at z=0, back wall at z=roomDepth), plan.x/plan.z is the
 * cabinet footprint min corner, rotDeg faces the cabinet into the room
 * (back wall 180, right wall 270, left wall 90, front/island 0).
 * Cabinet x position, elevation (layout.y) and stack row come from the
 * solved run, which preserves the drawing's xPositionMm/elevationMm.
 *
 * Display-decor limitations (not faked): filler strips only support an
 * oak/white MDF finish, so the oven/microwave dark appliance fronts and
 * the island's red patterned-tile stool side cannot be represented as
 * decor panels — no oak/white panel is substituted for them. Oven-tower
 * drawer/door splits come from the cabinet's generated rows as-is.
 */
import type { Cabinet, CabinetRun, RoomConfig, Settings } from "../types";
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
 * L-SHAPE layout (user-confirmed for the Rahat kitchen): the window/back
 * wall goes to the back, the main remaining wall run (the tall wall /
 * largest remaining) goes to the LEFT, so back + left form an L. Island
 * runs stay free-standing in front, parallel to the back wall. A separate
 * glass/display run (e.g. "B1 Glass Cabinet", its own elevation in the
 * drawing, room position unclear from the render) goes to the front/open
 * side near the left corner — never on the right wall opposite the tall
 * wall, which would wrongly make the kitchen a U-shape. Any further walls
 * fill right, then front. With no named back wall the longest wall run
 * becomes the back wall (single-wall wardrobe = back).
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
  let back = walls.find((s) => /window|back/.test(s.run.name.toLowerCase()));
  if (!back && walls.length > 0) {
    back = [...walls].sort((a, b) => b.lengthMm - a.lengthMm)[0];
  }
  if (back) placement.set(back.run.id, "back");
  // Glass/display: front/open side, not a side wall (no U-shape).
  for (const s of walls) {
    if (placement.has(s.run.id)) continue;
    if (/glass|display|vitrine/.test(s.run.name.toLowerCase())) {
      placement.set(s.run.id, "front");
    }
  }
  // Main remaining wall (tall wall preferred, else largest) -> left (L).
  const remaining = walls.filter((s) => !placement.has(s.run.id));
  if (remaining.length > 0) {
    const main =
      remaining.find((s) => /tall/.test(s.run.name.toLowerCase())) ??
      [...remaining].sort((a, b) => b.lengthMm - a.lengthMm)[0];
    placement.set(main.run.id, "left");
  }
  const free: RoomRunPlacement[] = ["right", "front"];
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
 * Glass first (a glass arch/display stays pale glass), then arch: in the
 * render the arch surround/frame is oak (material E) — only its shelves
 * are stone and its back is patterned tile (B), neither is the front
 * colour, so an arch cabinet must not take a stone tint.
 */
export function drawingFrontColor(cabinet: Cabinet): string {
  const text = cabinetText(cabinet);
  if (/glass/.test(text)) return "#b9cdd6"; // pale glass blue-grey
  if (/arch/.test(text)) return "#a9743f"; // oak arch frame/surround
  if (/oak|veneer|walnut|timber/.test(text)) return "#a9743f"; // warm honey-caramel oak
  if (/fenix|bianco|white/.test(text)) return "#f4f1ea"; // FENIX warm white
  return "#e9e4da";
}

/**
 * Display-only handle style for a placed clone: lift-up/flap uppers get a
 * bottom rail, glass fronts a bar; everything else keeps its own style.
 * Drawer/door front splits already come from the generated rows — a
 * cabinet named for drawers whose rows have none is a data fix in the
 * import result, never invented here.
 */
function displayHandleStyle(cabinet: Cabinet): Cabinet["handleStyle"] {
  const text = cabinetText(cabinet);
  if (/lift[- ]?up|flap/.test(text)) return "rail";
  if (/glass/.test(text)) return "bar";
  return cabinet.handleStyle;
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
  const drawingRuns = runs.filter((r) => isDrawingRun(r, cabinets));
  if (drawingRuns.length === 0) return null;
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

  const roomWidthMm = Math.max(
    back?.lengthMm ?? 0,
    // Front runs start clear of the left wall run (see placement below).
    fronts.reduce((sum, s) => sum + s.lengthMm + 100, left ? left.depthMm : 0),
    front?.lengthMm ?? 0,
    islandLength + 1200,
    (left?.depthMm ?? 0) + (right?.depthMm ?? 0) + 1800,
    2400,
  );
  const sideLength = Math.max(right?.lengthMm ?? 0, left?.lengthMm ?? 0);
  const roomDepthMm = Math.max(
    backDepth + sideLength,
    backDepth + (islands.length ? ISLAND_GAP_MM + islandDepth + FRONT_CLEAR_MM : FRONT_CLEAR_MM),
    2400,
  );
  const roomHeightMm = Math.max(2400, ...solved.map((s) => s.topMm)) + 150;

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
      const clone: Cabinet = {
        ...u.cabinet,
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

  // Back wall: drawing left-to-right = room left-to-right, fronts facing front.
  if (back) {
    place(back, "back", 180, (u, ex) => ({
      x: ex,
      z: roomDepthMm - u.z - u.cabinet.depth,
    }));
  }
  // Right wall(s): facing the wall, drawing left starts at the back corner
  // (after the back run's depth) and runs toward the front.
  let rightOffset = 0;
  for (const s of rights) {
    const off = rightOffset;
    place(s, "right", 270, (u, ex) => ({
      x: roomWidthMm - u.z - u.cabinet.depth,
      z: roomDepthMm - backDepth - off - ex - u.width,
    }));
    rightOffset += s.lengthMm;
  }
  // Left wall(s): the L-shape tall wall. Drawing left starts at the back
  // corner (after the back run's depth, so the corner cabinet meets the
  // back run without overlapping it) and runs toward the front.
  let leftOffset = 0;
  for (const s of lefts) {
    const off = leftOffset;
    place(s, "left", 90, (u, ex) => ({
      x: u.z,
      z: roomDepthMm - backDepth - off - ex - u.width,
    }));
    leftOffset += s.lengthMm;
  }
  // Front/open side (e.g. B1 glass): near the left/front corner but clear
  // of the left wall run, facing into the room; visible, no U-shape.
  let frontOffsetX = left ? left.depthMm + 100 : 0;
  for (const s of fronts) {
    const off = frontOffsetX;
    place(s, "front", 0, (u, ex) => ({ x: off + ex, z: u.z }));
    frontOffsetX += s.lengthMm + 100;
  }
  // Island(s): free-standing, parallel to the back wall, centred on it,
  // fronts facing the front/open side like the drawing render.
  let islandZ = roomDepthMm - backDepth - ISLAND_GAP_MM - islandDepth;
  for (const island of islands) {
    // End fillers matching the drawing's first x offset (e.g. 50 + 50):
    // run length already includes the left filler gap, add the right one.
    const firstX = Math.min(...island.units.map((u) => exactX(u)));
    const hasFillers = firstX > 0 && firstX <= 200;
    const totalLength = island.lengthMm + (hasFillers ? firstX : 0);
    // Centred on the back wall, but never overlapping the left L wall run.
    const minOffsetX = left ? left.depthMm + 100 : 0;
    const offsetX = Math.min(
      Math.max(minOffsetX, Math.round((roomWidthMm - totalLength) / 2)),
      Math.max(0, roomWidthMm - totalLength),
    );
    place(island, "island", 0, (u, ex) => ({ x: offsetX + ex, z: islandZ + u.z }));
    const top = Math.max(...island.units.map((u) => exactY(u) + u.height));
    if (hasFillers) {
      for (const side of [0, 1]) {
        fillers.push({
          id: `drawing-island-filler-${island.run.id}-${side}`,
          label: "Island end filler",
          x: side === 0 ? offsetX : offsetX + island.lengthMm,
          y: 0,
          z: islandZ,
          width: firstX,
          height: top,
          depth: island.depthMm,
          mat: "mdf",
        });
      }
    }
    islandZ -= islandDepth + ISLAND_GAP_MM;
  }

  // Display-only decor panels derived from placed clones (filler strips,
  // MDF, oak finish): thin panels in the cabinet's front plane, offset
  // 2mm clear of the front face, 18mm deep. A panel is only added when it
  // overlaps no placed cabinet in 3D. Dark oven/microwave fronts and the
  // island patterned-tile side have no oak/white representation and are
  // deliberately not faked (see header note).
  const DECOR_DEPTH_MM = 18;
  const DECOR_FRONT_OFFSET_MM = 2;
  const overlapsCabinet = (f: RoomConfig["fillers"][number]): boolean =>
    positioned.some((c) => {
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
  const addDecor = (f: RoomConfig["fillers"][number]) => {
    if (f.width > 0 && f.height > 0 && !overlapsCabinet(f)) fillers.push(f);
  };

  // Arch oak frame: left/right/top strips on the arch cabinet's front
  // face (back run, rot 180, so the front face is plan.z and the room is
  // toward smaller z). The arch surround is oak in the render.
  const arch = placedMeta.find(
    (m) => m.placement === "back" && /arch/.test(cabinetText(m.cab)),
  )?.cab;
  if (arch?.plan && arch.layout) {
    const FRAME_MM = 40;
    const z = arch.plan.z - DECOR_FRONT_OFFSET_MM - DECOR_DEPTH_MM;
    const base = { z, depth: DECOR_DEPTH_MM, mat: "mdf" as const, finish: "oak" as const };
    addDecor({
      ...base,
      id: "drawing-arch-frame-left",
      label: "Arch oak frame left (display)",
      x: arch.plan.x,
      y: arch.layout.y,
      width: FRAME_MM,
      height: arch.height,
    });
    addDecor({
      ...base,
      id: "drawing-arch-frame-right",
      label: "Arch oak frame right (display)",
      x: arch.plan.x + arch.width - FRAME_MM,
      y: arch.layout.y,
      width: FRAME_MM,
      height: arch.height,
    });
    addDecor({
      ...base,
      id: "drawing-arch-frame-top",
      label: "Arch oak frame top (display)",
      x: arch.plan.x + FRAME_MM,
      y: arch.layout.y + arch.height - FRAME_MM,
      width: arch.width - 2 * FRAME_MM,
      height: FRAME_MM,
    });
  }

  // B1 glass cabinet oak middle band: 390 high at y=1400 (100 kick +
  // 1300 lower section) across the cabinet width, in its front plane
  // (front placement, rot 0, front face at plan.z + depth).
  const glassFront = placedMeta.find(
    (m) => m.placement === "front" && /glass/.test(cabinetText(m.cab)),
  )?.cab;
  if (
    glassFront?.plan &&
    glassFront.layout &&
    glassFront.layout.y <= 1400 &&
    glassFront.layout.y + glassFront.height >= 1400 + 390
  ) {
    addDecor({
      id: "drawing-b1-oak-band",
      label: "B1 glass oak middle band (display)",
      x: glassFront.plan.x,
      y: 1400,
      z: glassFront.plan.z + glassFront.depth + DECOR_FRONT_OFFSET_MM,
      width: glassFront.width,
      height: 390,
      depth: DECOR_DEPTH_MM,
      mat: "mdf",
      finish: "oak",
    });
  }

  const walls: RoomConfig["walls"] = [
    {
      id: "drawing-room-back",
      label: back ? back.run.name : "Back wall",
      x1: 0,
      y1: roomDepthMm,
      x2: roomWidthMm,
      y2: roomDepthMm,
      height: roomHeightMm,
      thickness: WALL_THICKNESS_MM,
    },
    {
      id: "drawing-room-left",
      label: left ? left.run.name : "Left wall",
      x1: 0,
      y1: roomDepthMm,
      x2: 0,
      y2: 0,
      height: roomHeightMm,
      thickness: WALL_THICKNESS_MM,
    },
    {
      id: "drawing-room-right",
      label: right ? right.run.name : "Right wall",
      x1: roomWidthMm,
      y1: 0,
      x2: roomWidthMm,
      y2: roomDepthMm,
      height: roomHeightMm,
      thickness: WALL_THICKNESS_MM,
    },
  ];

  // Window on the back (A2) wall from the drawing sheet: 269cm wide ×
  // 124cm high, left edge approx 186cm from the A2 left (arch 86 + oak
  // 40 + 60), sill approx 95cm, head below the oak row bottom at 214cm
  // (950 + 1190 = 2140). Width/offset clamp to the room when narrower.
  const openings: RoomConfig["openings"] = [];
  if (back && /window/.test(back.run.name.toLowerCase())) {
    const widthMm = Math.min(2690, roomWidthMm);
    openings.push({
      id: "drawing-room-window",
      wallId: "drawing-room-back",
      kind: "window",
      // Wall segment runs x=0 -> roomWidthMm at the back; offset from x1.
      offsetMm: Math.max(0, Math.min(1860, roomWidthMm - widthMm)),
      widthMm,
      heightMm: 1190,
      sillMm: 950,
      label: "Window 2690×1240 (drawing, sill approx)",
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
      // Stone splashback hint behind the A2 base run + worktop (worktop
      // top ~900 toward the oak underside ~2140 is the window zone, so
      // this is a hint height, not a measured panel).
      backsplashH: 600,
      materialName: "Stone worktop (drawing)",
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
