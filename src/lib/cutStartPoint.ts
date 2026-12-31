import type {
  CncProjectState,
  CncStartEdgePoint,
  MachineToolProfile,
  Part,
} from "../types";
import { effectiveRotDeg, rotatedDims, transformLocalPoint, type PlacedPart, type Sheet } from "./nesting";
import { generateToolpaths, toolpathGeometrySignature } from "./toolpath";

export type Pt2D = [number, number];

export type StartSnapTargetKind = "corner" | "midpoint" | "edge";

export type ResolvedStartSource = "manual" | "manual-hole-auto" | "default";

export interface ContourProjection {
  point: Pt2D;
  segmentIndex: number;
  segmentU: number;
  /** Normalized perimeter ratio t ∈ [0, 1) along the canonical CCW closed contour. */
  t: number;
  distance: number;
  snappedTo: StartSnapTargetKind;
  tangent: Pt2D;
}

export interface ManualHoleSnapInput {
  x: number;
  y: number;
  side?: "bottom" | "left";
  manual?: boolean;
}

export interface ManualHoleAutoSnapResult {
  partIndex: number;
  /** Exact snapped point in sheet coordinates (mm). */
  pointSheet: Pt2D;
  /** Exact snapped point in part-local coordinates (mm). */
  pointLocal: Pt2D;
  /** Normalized perimeter ratio along canonical CCW local contour. */
  t: number;
  /** Centroid (or single closest hole) used as the tether anchor in sheet coordinates. */
  anchorHole: Pt2D;
  /** All manual clamp holes nearest to the winning part. */
  anchorHoles: Pt2D[];
  distanceMm: number;
}

export interface ResolvedPartStartPoint {
  partIndex: number;
  /** Exact entry point in sheet coordinates (mm). */
  pointSheet: Pt2D;
  /** Exact entry point in part-local coordinates (mm). */
  pointLocal: Pt2D;
  /** Normalized perimeter ratio t ∈ [0, 1) on canonical CCW local contour. */
  t: number;
  /** Unit cut travel tangent direction in sheet space (approximate CCW/conventional). */
  tangentSheet: Pt2D;
  source: ResolvedStartSource;
  /** Legacy node index when driven by discrete node selection. */
  nodeIndex?: number;
  /** Anchor manual hole coordinate in sheet space when auto-snapped to manual clamp holes. */
  anchorHole?: Pt2D;
  /** All manual holes associated with this auto-snap tether. */
  anchorHoles?: Pt2D[];
}

export interface EdgeHitTestResult {
  partIndex: number;
  pointSheet: Pt2D;
  pointLocal: Pt2D;
  t: number;
  snappedTo: StartSnapTargetKind;
  tangentSheet: Pt2D;
  distance: number;
}

const EPS = 1e-6;

/** Stable per-part key for persisted cut start overrides (shared by Sheet Prep, CNC, and ZIP export). */
export function startPrefKeyForPart(groupKey: string, part: Part): string {
  return `${groupKey}:${part.name.trim().toLowerCase()}|${toolpathGeometrySignature(part)}`;
}

/** Stable similarity key for applying a start point across identical-shape parts in the same group. */
export function startSimilarPrefKeyForPart(groupKey: string, part: Part): string {
  const profileNodeCount = part.shape === "poly" ? part.outline.length : 4;
  return `${groupKey}:similar:${part.name.trim().toLowerCase()}|${part.shape}|${profileNodeCount}`;
}

/** Transform a part-local point into sheet coordinates (including sheet margin). */
export function placedLocalToSheet(placed: PlacedPart, margin: number, [x, y]: Pt2D): Pt2D {
  const deg = effectiveRotDeg(placed);
  const mx = Boolean(placed.mirrorX);
  const my = Boolean(placed.mirrorY);
  const local: Pt2D =
    deg === 0 && !mx && !my
      ? [x, y]
      : transformLocalPoint(x, y, placed.part.w, placed.part.h, deg, mx, my);
  return [placed.x + margin + local[0], placed.y + margin + local[1]];
}

/** Exact inverse of `placedLocalToSheet`: converts a sheet coordinate back into part-local coordinates. */
export function placedSheetToLocal(placed: PlacedPart, margin: number, [sx, sy]: Pt2D): Pt2D {
  const deg = effectiveRotDeg(placed);
  const mx = Boolean(placed.mirrorX);
  const my = Boolean(placed.mirrorY);
  const relX = sx - (placed.x + margin);
  const relY = sy - (placed.y + margin);
  const dims = rotatedDims(placed.part.w, placed.part.h, deg);
  const rx = mx ? dims.w - relX : relX;
  const ry = my ? dims.h - relY : relY;
  if (deg === 90) return [placed.part.w - ry, rx];
  if (deg === 180) return [placed.part.w - rx, placed.part.h - ry];
  if (deg === 270) return [ry, placed.part.h - rx];
  return [rx, ry];
}

/** Compute signed polygon area (positive = CCW in standard math XY). */
export function contourSignedArea(points: Pt2D[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

/** Remove duplicate closing vertex and consecutive zero-length points. */
export function normalizeOpenRing(points: Pt2D[]): Pt2D[] {
  const cleaned: Pt2D[] = [];
  for (const pt of points) {
    if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > EPS) {
      cleaned.push([pt[0], pt[1]]);
    }
  }
  while (
    cleaned.length > 2 &&
    Math.hypot(cleaned[0][0] - cleaned[cleaned.length - 1][0], cleaned[0][1] - cleaned[cleaned.length - 1][1]) <= EPS
  ) {
    cleaned.pop();
  }
  return cleaned;
}

/** Return canonical CCW open ring (no duplicate closing point, zero zero-length segments). */
export function canonicalizeClosedContour(points: Pt2D[]): Pt2D[] {
  const ring = normalizeOpenRing(points);
  if (ring.length < 3) return ring;
  const area = contourSignedArea(ring);
  if (area < -1e-9) {
    return [ring[0], ...ring.slice(1).reverse()];
  }
  return ring;
}

function ringCumulativeLengths(ring: Pt2D[]): { lengths: number[]; total: number } {
  const lengths = [0];
  let total = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    lengths.push(total);
  }
  return { lengths, total };
}

function wrapRatio(t: number): number {
  if (!Number.isFinite(t)) return 0;
  const wrapped = ((t % 1) + 1) % 1;
  return wrapped >= 1 - 1e-9 ? 0 : wrapped;
}

/** Return exact point and unit tangent along a canonical CCW closed contour at normalized ratio t ∈ [0, 1). */
export function pointAtContourRatio(
  points: Pt2D[],
  rawT: number,
): { point: Pt2D; segmentIndex: number; segmentU: number; tangent: Pt2D } {
  const ring = canonicalizeClosedContour(points);
  if (ring.length === 0) return { point: [0, 0], segmentIndex: 0, segmentU: 0, tangent: [1, 0] };
  if (ring.length === 1) return { point: [ring[0][0], ring[0][1]], segmentIndex: 0, segmentU: 0, tangent: [1, 0] };
  const { lengths, total } = ringCumulativeLengths(ring);
  if (total <= EPS) return { point: [ring[0][0], ring[0][1]], segmentIndex: 0, segmentU: 0, tangent: [1, 0] };

  const targetDist = wrapRatio(rawT) * total;
  for (let i = 0; i < ring.length; i++) {
    const segStart = lengths[i];
    const segEnd = lengths[i + 1];
    const segLen = segEnd - segStart;
    if (segLen <= EPS) continue;
    if (targetDist <= segEnd + 1e-9 || i === ring.length - 1) {
      const u = Math.max(0, Math.min(1, (targetDist - segStart) / segLen));
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      return {
        point: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u],
        segmentIndex: i,
        segmentU: u,
        tangent: [(b[0] - a[0]) / segLen, (b[1] - a[1]) / segLen],
      };
    }
  }
  const a = ring[0];
  const b = ring[1];
  const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return { point: [a[0], a[1]], segmentIndex: 0, segmentU: 0, tangent: [(b[0] - a[0]) / segLen, (b[1] - a[1]) / segLen] };
}

/**
 * Project an arbitrary point onto the closest edge segment of any closed rectangle or polygon contour.
 * Optional `magneticThresholdMm` snaps gently to corners and edge midpoints when within threshold.
 */
export function projectPointOntoClosedContour(
  points: Pt2D[],
  target: Pt2D,
  opts?: { magneticThresholdMm?: number },
): ContourProjection | null {
  const ring = canonicalizeClosedContour(points);
  if (ring.length < 2) return null;
  const { lengths, total } = ringCumulativeLengths(ring);
  if (total <= EPS) return null;

  let bestDist = Number.POSITIVE_INFINITY;
  let bestSeg = 0;
  let bestU = 0;
  let bestPt: Pt2D = [ring[0][0], ring[0][1]];
  let bestTangent: Pt2D = [1, 0];

  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lenSq = dx * dx + dy * dy;
    if (lenSq <= EPS * EPS) continue;
    const len = Math.sqrt(lenSq);
    const u = Math.max(0, Math.min(1, ((target[0] - a[0]) * dx + (target[1] - a[1]) * dy) / lenSq));
    const qx = a[0] + dx * u;
    const qy = a[1] + dy * u;
    const dist = Math.hypot(target[0] - qx, target[1] - qy);
    if (dist < bestDist - 1e-9) {
      bestDist = dist;
      bestSeg = i;
      bestU = u;
      bestPt = [qx, qy];
      bestTangent = [dx / len, dy / len];
    }
  }

  let snappedTo: StartSnapTargetKind = "edge";
  const segStartPt = ring[bestSeg];
  const segEndPt = ring[(bestSeg + 1) % ring.length];
  const segLen = Math.hypot(segEndPt[0] - segStartPt[0], segEndPt[1] - segStartPt[1]);
  const magnet = Math.max(0, opts?.magneticThresholdMm ?? 0);

  if (magnet > 0 && segLen > EPS) {
    const dStart = Math.hypot(bestPt[0] - segStartPt[0], bestPt[1] - segStartPt[1]);
    const dEnd = Math.hypot(bestPt[0] - segEndPt[0], bestPt[1] - segEndPt[1]);
    const midPt: Pt2D = [(segStartPt[0] + segEndPt[0]) / 2, (segStartPt[1] + segEndPt[1]) / 2];
    const dMid = Math.hypot(bestPt[0] - midPt[0], bestPt[1] - midPt[1]);

    if (dStart <= magnet && dStart <= dEnd && dStart <= dMid) {
      bestU = 0;
      bestPt = [segStartPt[0], segStartPt[1]];
      snappedTo = "corner";
    } else if (dEnd <= magnet && dEnd <= dStart && dEnd <= dMid) {
      bestU = 1;
      bestPt = [segEndPt[0], segEndPt[1]];
      snappedTo = "corner";
    } else if (dMid <= magnet) {
      bestU = 0.5;
      bestPt = midPt;
      snappedTo = "midpoint";
    }
  } else {
    if (bestU <= 1e-5 || bestU >= 1 - 1e-5) snappedTo = "corner";
    else if (Math.abs(bestU - 0.5) <= 1e-4) snappedTo = "midpoint";
  }

  const distAlong = lengths[bestSeg] + bestU * segLen;
  const t = wrapRatio(distAlong / total);
  return {
    point: bestPt,
    segmentIndex: bestSeg,
    segmentU: bestU,
    t,
    distance: Math.hypot(target[0] - bestPt[0], target[1] - bestPt[1]),
    snappedTo,
    tangent: bestTangent,
  };
}

/**
 * Split a closed contour at the exact requested perimeter point and rotate it so the contour
 * begins cleanly at that point with zero duplicate zero-length segments.
 * Preserves canonical CCW winding so downstream conventional-cut checks stay watertight.
 */
export function rotateClosedContourToEdgePoint(
  points: Pt2D[],
  spec: { t?: number; x?: number; y?: number },
): Pt2D[] {
  const ring = canonicalizeClosedContour(points);
  if (ring.length < 3) return ring;

  const targetProj =
    spec.x !== undefined && spec.y !== undefined && Number.isFinite(spec.x) && Number.isFinite(spec.y)
      ? projectPointOntoClosedContour(ring, [spec.x, spec.y])
      : null;

  const resolved = targetProj
    ? {
        point: targetProj.point,
        segmentIndex: targetProj.segmentIndex,
        segmentU: targetProj.segmentU,
      }
    : pointAtContourRatio(ring, spec.t ?? 0);

  const i = resolved.segmentIndex;
  const nextIdx = (i + 1) % ring.length;
  const a = ring[i];
  const b = ring[nextIdx];
  const p = resolved.point;

  if (Math.hypot(p[0] - a[0], p[1] - a[1]) <= 1e-4) {
    return ring.map((_, k) => ring[(i + k) % ring.length]);
  }
  if (Math.hypot(p[0] - b[0], p[1] - b[1]) <= 1e-4) {
    return ring.map((_, k) => ring[(nextIdx + k) % ring.length]);
  }

  const rotated: Pt2D[] = [[p[0], p[1]]];
  for (let k = 1; k <= ring.length; k++) {
    rotated.push(ring[(i + k) % ring.length]);
  }
  return rotated;
}

/** Extract a part's local-space closed outer profile contour (falls back to rectangular bounds). */
export function getPartLocalProfileContour(part: Part, profile?: MachineToolProfile): Pt2D[] {
  if (profile) {
    const profilePath = generateToolpaths(part, profile).find(
      (path) => path.kind === "profile" && path.closed && path.points?.length,
    );
    if (profilePath?.points && profilePath.points.length >= 3) {
      return canonicalizeClosedContour(profilePath.points);
    }
  }
  if (part.shape === "poly" && part.outline.length >= 3) {
    return canonicalizeClosedContour(part.outline);
  }
  return canonicalizeClosedContour([
    [0, 0],
    [part.w, 0],
    [part.w, part.h],
    [0, part.h],
  ]);
}

/** Build the 8 corner/midpoint start nodes matching `cncProfileStartNodePoints`. */
export function profileDiscreteNodePoints(points: Pt2D[]): Pt2D[] {
  if (points.length < 2) return points;
  return points.flatMap((point, index) => {
    const next = points[(index + 1) % points.length];
    return [point, [(point[0] + next[0]) / 2, (point[1] + next[1]) / 2] as Pt2D];
  });
}

function defaultShortEdgeLocalPoint(
  sheet: Sheet,
  placed: PlacedPart,
  margin: number,
  localContour: Pt2D[],
  screwHoles: ManualHoleSnapInput[],
  isLastPart: boolean,
): { pointLocal: Pt2D; pointSheet: Pt2D; t: number; nodeIndex: number } {
  const nodes = profileDiscreteNodePoints(localContour);
  const placedNodes = nodes.map((pt) => placedLocalToSheet(placed, margin, pt));
  const leftClampHoles = screwHoles.filter((h) => h.side === "left" && !h.manual);
  const leftHoleCentroid: Pt2D | null =
    leftClampHoles.length > 0
      ? [
          leftClampHoles.reduce((s, h) => s + h.x, 0) / leftClampHoles.length,
          leftClampHoles.reduce((s, h) => s + h.y, 0) / leftClampHoles.length,
        ]
      : null;

  let chosenNode = 0;
  if (leftHoleCentroid && isLastPart) {
    const minX = Math.min(...placedNodes.map(([x]) => x));
    const leftEdgeNodes = placedNodes
      .map((point, node) => ({ point, node }))
      .filter(({ point }) => point[0] <= minX + 1e-5);
    const candidates = leftEdgeNodes.length
      ? leftEdgeNodes
      : placedNodes.map((point, node) => ({ point, node }));
    chosenNode =
      candidates.sort((a, b) => {
        const da = Math.hypot(a.point[0] - leftHoleCentroid[0], a.point[1] - leftHoleCentroid[1]);
        const db = Math.hypot(b.point[0] - leftHoleCentroid[0], b.point[1] - leftHoleCentroid[1]);
        if (Math.abs(da - db) > 1e-4) return da - db;
        const aMid = a.node % 2 === 1 ? 0 : 1;
        const bMid = b.node % 2 === 1 ? 0 : 1;
        return aMid - bMid || a.node - b.node;
      })[0]?.node ?? 0;
  } else if (sheet.sheetH < sheet.sheetW) {
    const minX = Math.min(...placedNodes.map(([x]) => x));
    const centerY =
      (Math.min(...placedNodes.map(([, y]) => y)) + Math.max(...placedNodes.map(([, y]) => y))) / 2;
    const shortEdgeMidpoints = placedNodes
      .map((point, node) => ({ point, node }))
      .filter(({ node, point }) => node % 2 === 1 && point[0] <= minX + 1e-5);
    const candidates = shortEdgeMidpoints.length
      ? shortEdgeMidpoints
      : placedNodes.map((point, node) => ({ point, node })).filter(({ node }) => node % 2 === 1);
    chosenNode =
      candidates.sort((a, b) => Math.abs(a.point[1] - centerY) - Math.abs(b.point[1] - centerY) || a.node - b.node)[0]
        ?.node ?? 0;
  } else {
    const minY = Math.min(...placedNodes.map(([, y]) => y));
    const centerX =
      (Math.min(...placedNodes.map(([x]) => x)) + Math.max(...placedNodes.map(([x]) => x))) / 2;
    const shortEdgeMidpoints = placedNodes
      .map((point, node) => ({ point, node }))
      .filter(({ node, point }) => node % 2 === 1 && point[1] <= minY + 1e-5);
    const candidates = shortEdgeMidpoints.length
      ? shortEdgeMidpoints
      : placedNodes.map((point, node) => ({ point, node })).filter(({ node }) => node % 2 === 1);
    chosenNode =
      candidates.sort((a, b) => Math.abs(a.point[0] - centerX) - Math.abs(b.point[0] - centerX) || a.node - b.node)[0]
        ?.node ?? 0;
  }

  const localPt = nodes[chosenNode] ?? localContour[0] ?? [0, 0];
  const sheetPt = placedNodes[chosenNode] ?? placedLocalToSheet(placed, margin, localPt);
  const proj = projectPointOntoClosedContour(localContour, localPt);
  return {
    pointLocal: proj?.point ?? localPt,
    pointSheet: sheetPt,
    t: proj?.t ?? 0,
    nodeIndex: chosenNode,
  };
}

/**
 * Deterministic manual clamp-hole auto-snap resolver:
 * Computes the true minimum Euclidean distance from every manual hole on the sheet to every part's
 * closed outer contour. Picks the winning nearest part, then projects the centroid of all manual
 * holes closest to that same part onto that part's nearest outer edge point.
 */
export function resolveManualHoleAutoSnap(
  sheet: Sheet,
  profile: MachineToolProfile | undefined,
  margin: number,
  partOrder: number[],
  screwHoles: ManualHoleSnapInput[] = [],
): ManualHoleAutoSnapResult | null {
  const manualHoles = screwHoles.filter((h) => h.manual === true && Number.isFinite(h.x) && Number.isFinite(h.y));
  if (!sheet.placed.length || !manualHoles.length) return null;

  const rankMap = new Map(partOrder.map((idx, rank) => [idx, rank]));
  const partContours = sheet.placed.map((placed) => {
    const localContour = getPartLocalProfileContour(placed.part, profile);
    const sheetContour = localContour.map((pt) => placedLocalToSheet(placed, margin, pt));
    return { placed, localContour, sheetContour };
  });

  // Assign each manual hole to its closest part contour.
  const perHole = manualHoles.map((hole) => {
    let bestIdx = 0;
    let bestProj: ContourProjection | null = null;
    for (let idx = 0; idx < partContours.length; idx++) {
      const proj = projectPointOntoClosedContour(partContours[idx].sheetContour, [hole.x, hole.y]);
      if (!proj) continue;
      const betterDist = !bestProj || proj.distance < bestProj.distance - 1e-4;
      const tieBetterRank =
        bestProj &&
        Math.abs(proj.distance - bestProj.distance) <= 1e-4 &&
        (rankMap.get(idx) ?? idx) < (rankMap.get(bestIdx) ?? bestIdx);
      if (betterDist || tieBetterRank) {
        bestIdx = idx;
        bestProj = proj;
      }
    }
    return { hole: [hole.x, hole.y] as Pt2D, partIndex: bestIdx, proj: bestProj };
  });

  // Pick overall winning pair (nearest part to any manual hole).
  const sorted = perHole
    .filter((entry) => entry.proj !== null)
    .sort((a, b) => {
      const da = a.proj!.distance;
      const db = b.proj!.distance;
      if (Math.abs(da - db) > 1e-4) return da - db;
      return (rankMap.get(a.partIndex) ?? a.partIndex) - (rankMap.get(b.partIndex) ?? b.partIndex) || a.partIndex - b.partIndex;
    });
  if (!sorted.length) return null;

  const winning = sorted[0];
  const winningPartIndex = winning.partIndex;
  const cluster = sorted.filter((entry) => entry.partIndex === winningPartIndex);
  const anchorHoles = cluster.map((entry) => entry.hole);

  // Project centroid of manual holes guarding the winning part (fall back to single closest hole if centroid is farther).
  const centroid: Pt2D = [
    anchorHoles.reduce((s, p) => s + p[0], 0) / anchorHoles.length,
    anchorHoles.reduce((s, p) => s + p[1], 0) / anchorHoles.length,
  ];
  const target = partContours[winningPartIndex];
  const centroidProj = projectPointOntoClosedContour(target.sheetContour, centroid);
  const chosenProj =
    centroidProj && anchorHoles.length > 1 && centroidProj.distance <= winning.proj!.distance * 1.35 + 2
      ? centroidProj
      : winning.proj!;
  const chosenAnchor = chosenProj === centroidProj ? centroid : winning.hole;

  const localPt = placedSheetToLocal(target.placed, margin, chosenProj.point);
  const localProj = projectPointOntoClosedContour(target.localContour, localPt);

  return {
    partIndex: winningPartIndex,
    pointSheet: chosenProj.point,
    pointLocal: localProj?.point ?? localPt,
    t: localProj?.t ?? chosenProj.t,
    anchorHole: chosenAnchor,
    anchorHoles,
    distanceMm: winning.proj!.distance,
  };
}

/**
 * Compute resolved effective start point metadata for every part on a sheet.
 * Precedence:
 *   1. Explicit manual edge point (`explicitEdgePointsByPart[idx]`)
 *   2. Explicit manual discrete node (`explicitNodesByPart[idx]`)
 *   3. Automatic nearest-edge snap from manual clamp holes (`manual-hole-auto`)
 *   4. Default short-edge midpoint (or legacy auto left-clamp snap on last-cut part)
 */
export function resolveSheetStartPoints(
  sheet: Sheet,
  profile: MachineToolProfile | undefined,
  margin: number,
  partOrder: number[],
  screwHoles: ManualHoleSnapInput[] = [],
  explicitNodesByPart: Record<number, number> = {},
  explicitEdgePointsByPart: Record<number, CncStartEdgePoint> = {},
): {
  byPart: Record<number, ResolvedPartStartPoint>;
  autoSnap: ManualHoleAutoSnapResult | null;
} {
  const byPart: Record<number, ResolvedPartStartPoint> = {};
  if (!sheet.placed.length) return { byPart, autoSnap: null };

  const lastIdx = partOrder.length > 0 ? partOrder[partOrder.length - 1] : sheet.placed.length - 1;
  const autoSnap = resolveManualHoleAutoSnap(sheet, profile, margin, partOrder, screwHoles);

  const computeSheetTangent = (placed: PlacedPart, localContour: Pt2D[], t: number): Pt2D => {
    const info = pointAtContourRatio(localContour, t);
    const p0 = placedLocalToSheet(placed, margin, info.point);
    const p1 = placedLocalToSheet(placed, margin, [
      info.point[0] + info.tangent[0],
      info.point[1] + info.tangent[1],
    ]);
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const len = Math.hypot(dx, dy);
    return len > EPS ? [dx / len, dy / len] : [1, 0];
  };

  for (let idx = 0; idx < sheet.placed.length; idx++) {
    const placed = sheet.placed[idx];
    const localContour = getPartLocalProfileContour(placed.part, profile);
    const explicitEdge = explicitEdgePointsByPart[idx];
    const explicitNode = explicitNodesByPart[idx];

    if (explicitEdge && Number.isFinite(explicitEdge.t)) {
      const proj =
        explicitEdge.x !== undefined && explicitEdge.y !== undefined
          ? projectPointOntoClosedContour(localContour, [explicitEdge.x, explicitEdge.y])
          : null;
      const t = proj ? proj.t : wrapRatio(explicitEdge.t);
      const localPt = proj ? proj.point : pointAtContourRatio(localContour, t).point;
      byPart[idx] = {
        partIndex: idx,
        pointLocal: localPt,
        pointSheet: placedLocalToSheet(placed, margin, localPt),
        t,
        tangentSheet: computeSheetTangent(placed, localContour, t),
        source: "manual",
      };
      continue;
    }

    if (explicitNode !== undefined && Number.isFinite(explicitNode)) {
      const nodes = profileDiscreteNodePoints(localContour);
      const nodeIdx = ((Math.trunc(explicitNode) % nodes.length) + nodes.length) % nodes.length;
      const localPt = nodes[nodeIdx] ?? localContour[0] ?? [0, 0];
      const proj = projectPointOntoClosedContour(localContour, localPt);
      const t = proj?.t ?? 0;
      byPart[idx] = {
        partIndex: idx,
        pointLocal: proj?.point ?? localPt,
        pointSheet: placedLocalToSheet(placed, margin, proj?.point ?? localPt),
        t,
        tangentSheet: computeSheetTangent(placed, localContour, t),
        source: "manual",
        nodeIndex: nodeIdx,
      };
      continue;
    }

    if (autoSnap && autoSnap.partIndex === idx) {
      byPart[idx] = {
        partIndex: idx,
        pointLocal: autoSnap.pointLocal,
        pointSheet: autoSnap.pointSheet,
        t: autoSnap.t,
        tangentSheet: computeSheetTangent(placed, localContour, autoSnap.t),
        source: "manual-hole-auto",
        anchorHole: autoSnap.anchorHole,
        anchorHoles: autoSnap.anchorHoles,
      };
      continue;
    }

    const def = defaultShortEdgeLocalPoint(sheet, placed, margin, localContour, screwHoles, idx === lastIdx);
    byPart[idx] = {
      partIndex: idx,
      pointLocal: def.pointLocal,
      pointSheet: def.pointSheet,
      t: def.t,
      tangentSheet: computeSheetTangent(placed, localContour, def.t),
      source: "default",
      nodeIndex: def.nodeIndex,
    };
  }

  return { byPart, autoSnap };
}

/** Extract explicit persisted start overrides (edge points + legacy discrete nodes) for a sheet. */
export function resolveSheetStartOverridesFromProject(
  cncState: CncProjectState | undefined,
  groupKey: string,
  sheet: Sheet,
): {
  explicitEdgePointsByPart: Record<number, CncStartEdgePoint>;
  explicitNodesByPart: Record<number, number>;
} {
  const edgeMap = cncState?.startEdgePointsByKey ?? {};
  const nodeMap = cncState?.startNodesByKey ?? {};
  const explicitEdgePointsByPart: Record<number, CncStartEdgePoint> = {};
  const explicitNodesByPart: Record<number, number> = {};

  sheet.placed.forEach((placed, idx) => {
    const exactKey = startPrefKeyForPart(groupKey, placed.part);
    const simKey = startSimilarPrefKeyForPart(groupKey, placed.part);
    const edgeVal = edgeMap[exactKey] ?? edgeMap[simKey];
    if (edgeVal && Number.isFinite(edgeVal.t)) {
      explicitEdgePointsByPart[idx] = edgeVal;
      return;
    }
    const nodeVal = nodeMap[exactKey] ?? nodeMap[simKey];
    if (nodeVal !== undefined && Number.isFinite(nodeVal)) {
      explicitNodesByPart[idx] = nodeVal;
    }
  });

  return { explicitEdgePointsByPart, explicitNodesByPart };
}

/** Shared magnetic edge hit-tester for Start Point click/hover mode on both Sheet Prep and CNC Output. */
export function hitTestSheetPartEdge(
  sheet: Sheet,
  profile: MachineToolProfile | undefined,
  margin: number,
  cursorSheet: Pt2D,
  opts?: { maxHoverDistMm?: number; magneticThresholdMm?: number },
): EdgeHitTestResult | null {
  const maxHover = opts?.maxHoverDistMm ?? 60;
  const magnet = opts?.magneticThresholdMm ?? 12;
  let best: EdgeHitTestResult | null = null;

  for (let idx = 0; idx < sheet.placed.length; idx++) {
    const placed = sheet.placed[idx];
    const localContour = getPartLocalProfileContour(placed.part, profile);
    const sheetContour = localContour.map((pt) => placedLocalToSheet(placed, margin, pt));
    const proj = projectPointOntoClosedContour(sheetContour, cursorSheet, { magneticThresholdMm: magnet });
    if (!proj) continue;
    if (proj.distance > maxHover) continue;
    if (!best || proj.distance < best.distance - 1e-4) {
      const localPt = placedSheetToLocal(placed, margin, proj.point);
      const localProj = projectPointOntoClosedContour(localContour, localPt);
      const t = localProj?.t ?? proj.t;
      const localInfo = pointAtContourRatio(localContour, t);
      const p0 = placedLocalToSheet(placed, margin, localInfo.point);
      const p1 = placedLocalToSheet(placed, margin, [
        localInfo.point[0] + localInfo.tangent[0],
        localInfo.point[1] + localInfo.tangent[1],
      ]);
      const dx = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const len = Math.hypot(dx, dy);
      best = {
        partIndex: idx,
        pointSheet: proj.point,
        pointLocal: localProj?.point ?? localPt,
        t,
        snappedTo: proj.snappedTo,
        tangentSheet: len > EPS ? [dx / len, dy / len] : [1, 0],
        distance: proj.distance,
      };
    }
  }

  return best;
}

/** Validate and normalize a saved part order array against sheet part count. */
export function normalizePartOrder(saved: number[] | undefined, partCount: number, fallback: number[]): number[] {
  if (
    Array.isArray(saved) &&
    saved.length === partCount &&
    saved.every((i) => Number.isInteger(i) && i >= 0 && i < partCount) &&
    new Set(saved).size === partCount
  ) {
    return [...saved];
  }
  const valid = Array.isArray(fallback)
    ? [...new Set(fallback.filter((i) => Number.isInteger(i) && i >= 0 && i < partCount))]
    : [];
  for (let i = 0; i < partCount; i++) {
    if (!valid.includes(i)) valid.push(i);
  }
  return valid;
}

/** Reorder a single part index within a sheet cut order array. */
export function reorderPartInOrder(
  currentOrder: number[],
  partIndex: number,
  action: "first" | "earlier" | "later" | "last",
): number[] {
  const pos = currentOrder.indexOf(partIndex);
  if (pos < 0) return currentOrder;
  const next = [...currentOrder];
  next.splice(pos, 1);
  if (action === "first") next.unshift(partIndex);
  else if (action === "last") next.push(partIndex);
  else if (action === "earlier") next.splice(Math.max(0, pos - 1), 0, partIndex);
  else if (action === "later") next.splice(Math.min(next.length, pos + 1), 0, partIndex);
  return next;
}
