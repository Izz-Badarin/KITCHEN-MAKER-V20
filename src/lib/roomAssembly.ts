/**
 * Full-room Assembly Studio layout for assemblies created from a drawing
 * import (AI Drawing Import tab -> "Create Assembly").
 *
 * The drawing builder creates one CabinetRun per wall/island in drawing
 * order ("A1 Tall Wall", "A2 Window Wall", "Island", "B1 Glass Cabinet").
 * Classic Studio shows one run at a time; this module places ALL drawing
 * runs together in one room, like the unrendered 3D view in the drawing
 * PDF: window wall at the back, tall wall on the side, island free-standing
 * in front parallel to the back wall, glass cabinet on its own wall.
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
 * Decide which room wall each drawing run stands on, from its name:
 * island runs stay free-standing, the window/back wall goes to the back,
 * a glass/display cabinet gets the left wall, remaining walls fill
 * right -> left -> front in drawing order. With no named back wall the
 * longest wall run becomes the back wall (single-wall wardrobe = back).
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
  const free: RoomRunPlacement[] = ["right", "left", "front"];
  for (const s of walls) {
    if (placement.has(s.run.id)) continue;
    if (/glass|display|vitrine/.test(s.run.name.toLowerCase()) && free.includes("left")) {
      placement.set(s.run.id, "left");
      free.splice(free.indexOf("left"), 1);
    }
  }
  for (const s of walls) {
    if (placement.has(s.run.id)) continue;
    placement.set(s.run.id, free.shift() ?? "front");
  }
  return placement;
}

/** Clean unrendered front colour from the drawing material words. */
export function drawingFrontColor(cabinet: Cabinet): string {
  const text = `${cabinet.name} ${cabinet.drawingRef?.translatedNotes ?? ""}`.toLowerCase();
  if (/glass/.test(text)) return "#b9cdd6"; // pale glass blue-grey
  if (/arch/.test(text)) return "#cbb59a"; // stone/tile niche tint
  if (/oak|veneer|walnut|timber/.test(text)) return "#b07d4f"; // natural oak
  if (/fenix|bianco|white/.test(text)) return "#f2efe9"; // FENIX warm white
  return "#e9e4da";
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
  const right = byPlacement("right")[0];
  const left = byPlacement("left")[0];
  const front = byPlacement("front")[0];
  const islands = byPlacement("island");

  const backDepth = back?.depthMm ?? 0;
  const islandDepth = islands.reduce((m, s) => Math.max(m, s.depthMm), 0);
  const islandLength = islands.reduce((m, s) => Math.max(m, s.lengthMm), 0);

  const roomWidthMm = Math.max(
    back?.lengthMm ?? 0,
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
  const place = (
    s: SolvedRun,
    rotDeg: number,
    footprint: (u: SolvedAssemblyUnit, exactXMm: number) => { x: number; z: number },
  ) => {
    for (const u of s.units) {
      const { x, z } = footprint(u, exactX(u));
      positioned.push({
        ...u.cabinet,
        id: u.instanceKey,
        qty: 1,
        layout: { x: Math.round(x), y: exactY(u) },
        plan: { x: Math.round(x), z: Math.round(z), rotDeg },
        roomFinishColor: drawingFrontColor(u.cabinet),
        roomFinishScope: "fronts",
      });
    }
  };

  // Back wall: drawing left-to-right = room left-to-right, fronts facing front.
  if (back) {
    place(back, 180, (u, ex) => ({
      x: ex,
      z: roomDepthMm - u.z - u.cabinet.depth,
    }));
  }
  // Right wall: facing the wall, drawing left starts at the back corner
  // (after the back run's depth) and runs toward the front.
  if (right) {
    place(right, 270, (u, ex) => ({
      x: roomWidthMm - u.z - u.cabinet.depth,
      z: roomDepthMm - backDepth - ex - u.width,
    }));
  }
  // Left wall: facing the wall, drawing left starts at the front.
  if (left) {
    place(left, 90, (u, ex) => ({
      x: u.z,
      z: FRONT_CLEAR_MM / 2 + ex,
    }));
  }
  if (front) {
    place(front, 0, (u, ex) => ({ x: ex, z: u.z }));
  }
  // Island(s): free-standing, parallel to the back wall, centred on it,
  // fronts facing the front/open side like the drawing render.
  let islandZ = roomDepthMm - backDepth - ISLAND_GAP_MM - islandDepth;
  const fillers: RoomConfig["fillers"] = [];
  for (const island of islands) {
    // End fillers matching the drawing's first x offset (e.g. 50 + 50):
    // run length already includes the left filler gap, add the right one.
    const firstX = Math.min(...island.units.map((u) => exactX(u)));
    const hasFillers = firstX > 0 && firstX <= 200;
    const totalLength = island.lengthMm + (hasFillers ? firstX : 0);
    const offsetX = Math.max(0, Math.round((roomWidthMm - totalLength) / 2));
    place(island, 0, (u, ex) => ({ x: offsetX + ex, z: islandZ + u.z }));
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

  // Window hint on the back wall when the drawing names it a window wall:
  // centred, sill above the worktop, head below the upper cabinets.
  const openings: RoomConfig["openings"] = [];
  if (back && /window/.test(back.run.name.toLowerCase())) {
    const widthMm = Math.round(roomWidthMm * 0.42);
    openings.push({
      id: "drawing-room-window",
      wallId: "drawing-room-back",
      kind: "window",
      // Wall segment runs x=0 -> roomWidthMm at the back; offset from x1.
      offsetMm: Math.round((roomWidthMm - widthMm) / 2),
      widthMm,
      heightMm: 1100,
      sillMm: 950,
      label: "Window (from drawing)",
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
      backsplashH: 0,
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
