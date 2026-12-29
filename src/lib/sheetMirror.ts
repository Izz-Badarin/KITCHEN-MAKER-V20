import type { ManualSheetPlacement, ManualSheetPlacementMap, Settings } from "../types";
import {
  effectiveRotDeg,
  isNonRectPolygonPart,
  minCutBitSpacing,
  nestSheetEdgeMargins,
  planLargestPartBottomLeft,
  resolveSheetCutParams,
  rotatedDims,
  roundMm2,
  type PlacedPart,
  type RotDeg,
  type Sheet,
} from "./nesting";
import { placedPolyPoints, polygonsClear } from "./polygonNest";

export interface SheetMirrorOptions {
  /** Instance keys that must remain pinned (e.g. locked in CNC). */
  lockedInstanceKeys?: ReadonlySet<string>;
  /**
   * When true (default for legacy parity), flips each part's mirrorX/mirrorY flag along with its position.
   * When false, rearranges part coordinates across the sheet centerline while keeping each part un-mirrored.
   */
  flipPartFlags?: boolean;
}

export interface SheetMirrorResult {
  patch: ManualSheetPlacementMap;
  mirroredCount: number;
  skippedLockedCount: number;
  skippedMissingKeyCount: number;
}

export type NestStepMode = "gap" | "1" | "10";

export interface SheetSafeBounds {
  sheetW: number;
  sheetH: number;
  baseMargin: number;
  bitMm: number;
  minGapMm: number;
  margins: { left: number; right: number; bottom: number; top: number };
  /** Minimum canonical X coordinate (relative to baseMargin origin). */
  minX: number;
  /** Minimum canonical Y coordinate (relative to baseMargin origin). */
  minY: number;
  /** Maximum canonical right edge (p.x + p.w <= maxRight). */
  maxRight: number;
  /** Maximum canonical top edge (p.y + p.h <= maxTop). */
  maxTop: number;
  /** Exact center of usable bounds in canonical sheet coordinates. */
  cx: number;
  cy: number;
}

const floorMm2 = (n: number) => Math.floor((n + 1e-9) * 100) / 100;
const ceilMm2 = (n: number) => Math.ceil((n - 1e-9) * 100) / 100;

/**
 * Single source of truth for a sheet's safe usable bounds and exact cut-bit gap.
 * Handles symmetric/asymmetric margins, tight back sheets, and fallback margins uniformly.
 */
export function resolveSheetSafeBounds(
  sheet: Sheet,
  settings: Settings,
  clampAxis: "X" | "Y" = settings.nestDirection === "Y" ? "Y" : "X",
): SheetSafeBounds {
  const SW = sheet.sheetW || settings.sheetW || 0;
  const SH = sheet.sheetH || settings.sheetH || 0;
  const baseMargin = Math.max(0, Number(settings.sheetMargin ?? 0));
  const origin = settings.cncSimulation?.origin ?? "bottom-left";
  const cp = resolveSheetCutParams(sheet, settings);
  const bitMm = cp.bitMm > 0 ? cp.bitMm : Number(settings.bitDiameter || 4);
  const minGapMm = sheet.zeroMarginBackPair && sheet.recommendedCutBitMm === 3
    ? Math.max(3, cp.gapMm)
    : minCutBitSpacing(bitMm, cp.gapMm);

  const margins = sheet.zeroMarginBackPair && sheet.recommendedCutBitMm === 3
    ? {
        left: cp.marginMm,
        right: cp.marginMm,
        bottom: cp.marginMm,
        top: cp.marginMm,
      }
    : sheet.minSheetMarginFallback
      ? { left: 4, right: 4, bottom: 4, top: 4 }
      : nestSheetEdgeMargins(baseMargin, minGapMm, origin, clampAxis, bitMm);

  const minX = ceilMm2(Math.max(0, margins.left - baseMargin));
  const minY = ceilMm2(Math.max(0, margins.bottom - baseMargin));
  const maxRight = floorMm2(Math.max(minX, SW - baseMargin - margins.right));
  const maxTop = floorMm2(Math.max(minY, SH - baseMargin - margins.top));

  return {
    sheetW: SW,
    sheetH: SH,
    baseMargin,
    bitMm,
    minGapMm,
    margins,
    minX,
    minY,
    maxRight,
    maxTop,
    cx: roundMm2((minX + maxRight) / 2),
    cy: roundMm2((minY + maxTop) / 2),
  };
}

/**
 * Resolve the exact arrow-key step size in mm for the current mode and modifiers.
 * Default mode is "gap" (exact sheet cut-bit clearance).
 * - In "gap" mode: plain = gap, Shift = 10x gap, Alt = 1mm fine.
 * - In "1" mode: plain = 1mm, Shift = 10mm.
 * - In "10" mode: plain = 10mm, Alt = 1mm fine.
 */
export function resolveArrowStepMm(
  stepMode: NestStepMode,
  sheetGapMm: number,
  mods?: { shiftKey?: boolean; altKey?: boolean },
): number {
  const gap = Math.max(0.1, roundMm2(sheetGapMm));
  if (mods?.altKey) return 1;
  if (stepMode === "gap") {
    return mods?.shiftKey ? roundMm2(gap * 10) : gap;
  }
  if (stepMode === "1") {
    return mods?.shiftKey ? 10 : 1;
  }
  return mods?.shiftKey ? roundMm2(gap * 10) : 10;
}

/**
 * Map a visual Arrow key press directly to canonical sheet (dx, dy) matching the
 * exact SVG mirror transform driven by `settings.nestFrom`.
 */
export function visualArrowToCanonDelta(
  key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown",
  stepMm: number,
  nestFrom: Settings["nestFrom"] = "bottom left",
): { dx: number; dy: number } {
  const step = Math.abs(stepMm);
  const rightMirrored = nestFrom.includes("right");
  const bottomMirrored = nestFrom.includes("bottom");
  switch (key) {
    case "ArrowRight":
      return { dx: rightMirrored ? -step : step, dy: 0 };
    case "ArrowLeft":
      return { dx: rightMirrored ? step : -step, dy: 0 };
    case "ArrowUp":
      // In SVG (+Y down): bottom-origin flips Y so screen UP is +Y canonical.
      return { dx: 0, dy: bottomMirrored ? step : -step };
    case "ArrowDown":
      return { dx: 0, dy: bottomMirrored ? -step : step };
  }
}

export interface ExactGapStepResult {
  patch: ManualSheetPlacementMap;
  appliedDx: number;
  appliedDy: number;
  requestedDist: number;
  appliedDist: number;
  movedCount: number;
  clamped: boolean;
  stopReason: "none" | "edge" | "part" | "locked" | "polygon" | "no-movable";
  hitPartName: string | null;
  skippedLockedCount: number;
}

function partsClearWithGap(a: PlacedPart, b: PlacedPart, minGap: number, eps = 0.005): boolean {
  const gapX = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
  const gapY = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
  if (gapX >= minGap - eps || gapY >= minGap - eps) return true;
  if (isNonRectPolygonPart(a.part) || isNonRectPolygonPart(b.part)) {
    return polygonsClear(placedPolyPoints(a), placedPolyPoints(b), Math.max(0, minGap - eps), undefined, undefined, eps);
  }
  return false;
}

function rectIntervalLimit(
  mover: PlacedPart,
  obs: PlacedPart,
  axis: "x" | "y",
  dir: 1 | -1,
  minGap: number,
  maxTravel: number,
  eps = 0.005,
): { limit: number; hit: boolean } {
  if (axis === "x") {
    const yOverlap = !(mover.y + mover.h + minGap <= obs.y + eps || obs.y + obs.h + minGap <= mover.y + eps);
    if (!yOverlap) return { limit: maxTravel, hit: false };
    if (dir === 1) {
      const gap = obs.x - (mover.x + mover.w);
      if (gap >= minGap - eps) {
        const avail = Math.max(0, floorMm2(gap - minGap));
        return avail < maxTravel - eps ? { limit: avail, hit: true } : { limit: maxTravel, hit: false };
      }
      // Already closer than minGap: block moving deeper toward obstacle center; allow escaping away.
      const mCx = mover.x + mover.w / 2;
      const oCx = obs.x + obs.w / 2;
      if (mCx < oCx && obs.x + obs.w > mover.x + eps) {
        return { limit: 0, hit: true };
      }
      return { limit: maxTravel, hit: false };
    } else {
      const gap = mover.x - (obs.x + obs.w);
      if (gap >= minGap - eps) {
        const avail = Math.max(0, floorMm2(gap - minGap));
        return avail < maxTravel - eps ? { limit: avail, hit: true } : { limit: maxTravel, hit: false };
      }
      const mCx = mover.x + mover.w / 2;
      const oCx = obs.x + obs.w / 2;
      if (mCx > oCx && mover.x + mover.w > obs.x + eps) {
        return { limit: 0, hit: true };
      }
      return { limit: maxTravel, hit: false };
    }
  } else {
    const xOverlap = !(mover.x + mover.w + minGap <= obs.x + eps || obs.x + obs.w + minGap <= mover.x + eps);
    if (!xOverlap) return { limit: maxTravel, hit: false };
    if (dir === 1) {
      const gap = obs.y - (mover.y + mover.h);
      if (gap >= minGap - eps) {
        const avail = Math.max(0, floorMm2(gap - minGap));
        return avail < maxTravel - eps ? { limit: avail, hit: true } : { limit: maxTravel, hit: false };
      }
      const mCy = mover.y + mover.h / 2;
      const oCy = obs.y + obs.h / 2;
      if (mCy < oCy && obs.y + obs.h > mover.y + eps) {
        return { limit: 0, hit: true };
      }
      return { limit: maxTravel, hit: false };
    } else {
      const gap = mover.y - (obs.y + obs.h);
      if (gap >= minGap - eps) {
        const avail = Math.max(0, floorMm2(gap - minGap));
        return avail < maxTravel - eps ? { limit: avail, hit: true } : { limit: maxTravel, hit: false };
      }
      const mCy = mover.y + mover.h / 2;
      const oCy = obs.y + obs.h / 2;
      if (mCy > oCy && mover.y + mover.h > obs.y + eps) {
        return { limit: 0, hit: true };
      }
      return { limit: maxTravel, hit: false };
    }
  }
}

/**
 * Exact-gap hard-stop stepper for a single part OR a multi-selected group.
 * Never overlaps, never shoves neighboring parts, never teleports, honors CNC locks
 * and exact non-rectangular polygon clearances down to 0.01mm.
 */
export function solveExactGapAxisStep(
  sheet: Sheet,
  movingKeys: ReadonlySet<string>,
  rawDx: number,
  rawDy: number,
  bounds: SheetSafeBounds,
  options: { lockedInstanceKeys?: ReadonlySet<string> } = {},
): ExactGapStepResult {
  const locked = options.lockedInstanceKeys;
  const minGap = bounds.minGapMm;
  const movers: PlacedPart[] = [];
  const stationary: PlacedPart[] = [];
  let skippedLockedCount = 0;

  for (const p of sheet.placed) {
    const key = p.instanceKey;
    if (key && movingKeys.has(key)) {
      if (locked?.has(key)) {
        skippedLockedCount += 1;
        stationary.push(p);
      } else {
        movers.push(p);
      }
    } else {
      stationary.push(p);
    }
  }

  const isX = Math.abs(rawDx) >= Math.abs(rawDy);
  const axis: "x" | "y" = isX ? "x" : "y";
  const rawDelta = isX ? rawDx : rawDy;
  const dir: 1 | -1 = rawDelta >= 0 ? 1 : -1;
  const requestedDist = roundMm2(Math.abs(rawDelta));

  if (movers.length === 0 || requestedDist < 0.005) {
    return {
      patch: {},
      appliedDx: 0,
      appliedDy: 0,
      requestedDist,
      appliedDist: 0,
      movedCount: 0,
      clamped: false,
      stopReason: movers.length === 0 ? (skippedLockedCount > 0 ? "locked" : "no-movable") : "none",
      hitPartName: null,
      skippedLockedCount,
    };
  }

  let maxTravel = requestedDist;
  let stopReason: ExactGapStepResult["stopReason"] = "none";
  let hitPartName: string | null = null;
  const eps = 0.005;

  // 1) Clamp strictly to safe sheet border margins.
  for (const m of movers) {
    let edgeAvail = requestedDist;
    if (axis === "x") {
      edgeAvail = dir === 1
        ? floorMm2(bounds.maxRight - (m.x + m.w))
        : floorMm2(m.x - bounds.minX);
    } else {
      edgeAvail = dir === 1
        ? floorMm2(bounds.maxTop - (m.y + m.h))
        : floorMm2(m.y - bounds.minY);
    }
    const clampedEdge = edgeAvail < 0 ? 0 : edgeAvail;
    // Allow escaping back inside if already outside the edge.
    const isOutsideMovingIn =
      (axis === "x" && dir === 1 && m.x < bounds.minX - eps) ||
      (axis === "x" && dir === -1 && m.x + m.w > bounds.maxRight + eps) ||
      (axis === "y" && dir === 1 && m.y < bounds.minY - eps) ||
      (axis === "y" && dir === -1 && m.y + m.h > bounds.maxTop + eps);
    if (!isOutsideMovingIn && clampedEdge < maxTravel - eps) {
      maxTravel = clampedEdge;
      stopReason = "edge";
      hitPartName = null;
    }
  }

  // 2) Clamp against every stationary part (including locked parts & exact polygon geometry).
  for (const m of movers) {
    const mPoly = isNonRectPolygonPart(m.part);
    for (const o of stationary) {
      const oLocked = Boolean(o.instanceKey && locked?.has(o.instanceKey));
      const oPoly = isNonRectPolygonPart(o.part);
      let obsLimit = maxTravel;
      let hit = false;

      if (mPoly || oPoly) {
        const testAt = (dist: number): boolean => {
          const moved: PlacedPart = axis === "x"
            ? { ...m, x: roundMm2(m.x + dir * dist) }
            : { ...m, y: roundMm2(m.y + dir * dist) };
          return partsClearWithGap(moved, o, minGap, eps);
        };
        if (testAt(maxTravel)) {
          obsLimit = maxTravel;
        } else if (!testAt(0)) {
          // Already touching/colliding: allow moving if distance improves at tiny nudge, else stop at 0.
          const tinyDist = Math.min(0.1, maxTravel);
          const beforeClear = rectIntervalLimit(m, o, axis, dir, minGap, maxTravel, eps);
          if (beforeClear.limit === 0 && !testAt(tinyDist)) {
            obsLimit = 0;
            hit = true;
          }
        } else {
          // Binary search exact legal travel down to 0.01mm.
          let lo = 0;
          let hi = maxTravel;
          for (let step = 0; step < 18; step++) {
            const mid = (lo + hi) / 2;
            if (testAt(mid)) lo = mid;
            else hi = mid;
          }
          obsLimit = Math.max(0, floorMm2(lo));
          hit = obsLimit < maxTravel - eps;
        }
      } else {
        const res = rectIntervalLimit(m, o, axis, dir, minGap, maxTravel, eps);
        obsLimit = res.limit;
        hit = res.hit;
      }

      if (hit && obsLimit < maxTravel - eps) {
        maxTravel = obsLimit;
        stopReason = oLocked ? "locked" : mPoly || oPoly ? "polygon" : "part";
        hitPartName = o.part.name;
      }
    }
  }

  const appliedDist = Math.max(0, floorMm2(maxTravel));
  const appliedDx = axis === "x" ? roundMm2(dir * appliedDist) : 0;
  const appliedDy = axis === "y" ? roundMm2(dir * appliedDist) : 0;
  const clamped = appliedDist < requestedDist - 0.005;

  const patch: ManualSheetPlacementMap = {};
  if (appliedDist >= 0.005) {
    for (const m of movers) {
      if (!m.instanceKey) continue;
      const deg = effectiveRotDeg(m);
      patch[m.instanceKey] = {
        sheetIndex: sheet.index,
        x: roundMm2(m.x + appliedDx),
        y: roundMm2(m.y + appliedDy),
        rotated: deg === 90 || deg === 270,
        rotDeg: deg,
        mirrorX: Boolean(m.mirrorX),
        mirrorY: Boolean(m.mirrorY),
      };
    }
  }

  return {
    patch,
    appliedDx,
    appliedDy,
    requestedDist,
    appliedDist,
    movedCount: Object.keys(patch).length,
    clamped,
    stopReason,
    hitPartName,
    skippedLockedCount,
  };
}

export interface SafeMirrorResult {
  ok: boolean;
  blocked: boolean;
  reason?: "empty" | "locked" | "out-of-bounds" | "overlap" | "polygon-collision";
  message?: string;
  patch: ManualSheetPlacementMap;
  mirroredCount: number;
  unmirroredCount: number;
  usedRotate180: boolean;
  canRotate180: boolean;
  blockedByLockedCount: number;
  conflictCount: number;
}

/**
 * Exact-center safe mirror for either a whole sheet (scopeKeys = null) or a selected group.
 * - Uses 0.01mm precision (roundMm2) so cut-bit gaps like 4.01mm / 6.01mm never shrink.
 * - Reflects around the true usable sheet center (handling asymmetric margins cleanly)
 *   or the selected group's exact bounding-box center.
 * - Never flips part geometry by default: explicitly writes mirrorX: false / mirrorY: false
 *   so Left stays Left, Right stays Right, and grooves/hinges/edge-banding stay true.
 * - Runs atomic pre-flight collision checks across locked parts, safe margins, and exact
 *   polygon shapes; never silently corrupts or scrambles the sheet.
 */
export function buildSafeExactCenterMirrorPatch(
  sheet: Sheet,
  axis: "x" | "y" | "xy",
  scopeKeys: ReadonlySet<string> | null,
  bounds: SheetSafeBounds,
  options: {
    lockedInstanceKeys?: ReadonlySet<string>;
    flipPartFlags?: boolean;
    /** Force rigid 180° rotation for axis === "xy" (preserves interlocked polygons). */
    forceRotate180?: boolean;
    /** Keep any existing mirrorX/Y flags untouched instead of clearing to false. Default false (force un-mirrored). */
    preserveExistingMirrorFlags?: boolean;
  } = {},
): SafeMirrorResult {
  const locked = options.lockedInstanceKeys;
  const flipFlags = Boolean(options.flipPartFlags);
  const preserveExisting = Boolean(options.preserveExistingMirrorFlags);
  const isSheetScope = scopeKeys === null;

  const targetIndices: number[] = [];
  let blockedByLockedCount = 0;

  sheet.placed.forEach((p, idx) => {
    const key = p.instanceKey;
    if (!key) return;
    const inScope = isSheetScope || scopeKeys.has(key);
    if (!inScope) return;
    if (locked?.has(key)) {
      blockedByLockedCount += 1;
      return;
    }
    targetIndices.push(idx);
  });

  if (targetIndices.length === 0) {
    return {
      ok: false,
      blocked: true,
      reason: blockedByLockedCount > 0 ? "locked" : "empty",
      message: blockedByLockedCount > 0
        ? `Cannot mirror — ${blockedByLockedCount} selected part${blockedByLockedCount === 1 ? " is" : "s are"} locked in CNC Output.`
        : "No movable parts found to mirror.",
      patch: {},
      mirroredCount: 0,
      unmirroredCount: 0,
      usedRotate180: false,
      canRotate180: false,
      blockedByLockedCount,
      conflictCount: 0,
    };
  }

  // Whole-sheet mirrors must not proceed when CNC-locked parts remain pinned in place.
  if (isSheetScope && blockedByLockedCount > 0) {
    return {
      ok: false,
      blocked: true,
      reason: "locked",
      message: `Cannot mirror Sheet #${sheet.index + 1} — ${blockedByLockedCount} part${blockedByLockedCount === 1 ? " is" : "s are"} locked in CNC Output.`,
      patch: {},
      mirroredCount: 0,
      unmirroredCount: 0,
      usedRotate180: false,
      canRotate180: false,
      blockedByLockedCount,
      conflictCount: blockedByLockedCount,
    };
  }

  // Compute exact reflection frame.
  let minX = bounds.minX;
  let maxRight = bounds.maxRight;
  let minY = bounds.minY;
  let maxTop = bounds.maxTop;

  if (!isSheetScope) {
    minX = Infinity;
    maxRight = -Infinity;
    minY = Infinity;
    maxTop = -Infinity;
    for (const idx of targetIndices) {
      const p = sheet.placed[idx];
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x + p.w > maxRight) maxRight = p.x + p.w;
      if (p.y + p.h > maxTop) maxTop = p.y + p.h;
    }
  } else {
    // Whole-sheet mirror must never fail just because already-nested parts sit flush
    // against a tighter or asymmetric sheet margin than bounds.min*/bounds.max*.
    // Expanding the reflection frame to include the sheet's own occupied extent keeps
    // every part inside the sheet's existing margins while preserving exact gaps.
    for (const idx of targetIndices) {
      const p = sheet.placed[idx];
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x + p.w > maxRight) maxRight = p.x + p.w;
      if (p.y + p.h > maxTop) maxTop = p.y + p.h;
    }
  }

  const targetSet = new Set(targetIndices);
  const hasNonRectInScope = targetIndices.some((i) => isNonRectPolygonPart(sheet.placed[i].part));
  const useRotate180 = axis === "xy" && (Boolean(options.forceRotate180) || (hasNonRectInScope && !flipFlags));

  const simulate = (mode: "x" | "y" | "xy", rot180: boolean) => {
    let unmirroredCount = 0;
    const nextPlaced: PlacedPart[] = sheet.placed.map((p, idx) => {
      if (!targetSet.has(idx)) return p;
      const baseDeg = effectiveRotDeg(p);
      const nextDeg = (rot180 ? (baseDeg + 180) % 360 : baseDeg) as RotDeg;
      const nextRot = nextDeg === 90 || nextDeg === 270;
      const nextX = mode === "x" || mode === "xy" ? roundMm2(minX + maxRight - p.x - p.w) : roundMm2(p.x);
      const nextY = mode === "y" || mode === "xy" ? roundMm2(minY + maxTop - p.y - p.h) : roundMm2(p.y);
      let nextMX: boolean;
      let nextMY: boolean;
      if (flipFlags) {
        nextMX = mode === "x" || mode === "xy" ? !p.mirrorX : Boolean(p.mirrorX);
        nextMY = mode === "y" || mode === "xy" ? !p.mirrorY : Boolean(p.mirrorY);
      } else if (preserveExisting) {
        nextMX = Boolean(p.mirrorX);
        nextMY = Boolean(p.mirrorY);
      } else {
        if (p.mirrorX || p.mirrorY) unmirroredCount += 1;
        nextMX = false;
        nextMY = false;
      }
      return {
        ...p,
        x: nextX,
        y: nextY,
        rotated: nextRot,
        rotDeg: nextDeg,
        mirrorX: nextMX,
        mirrorY: nextMY,
      };
    });

    const tol = 0.025;
    let outCount = 0;
    let overlapCount = 0;
    let polyOverlapCount = 0;
    const checkX = mode === "x" || mode === "xy";
    const checkY = mode === "y" || mode === "xy";
    const limitMinX = isSheetScope ? minX : bounds.minX;
    const limitMaxRight = isSheetScope ? maxRight : bounds.maxRight;
    const limitMinY = isSheetScope ? minY : bounds.minY;
    const limitMaxTop = isSheetScope ? maxTop : bounds.maxTop;

    for (const idx of targetIndices) {
      const p = nextPlaced[idx];
      const badX = checkX && (p.x < limitMinX - tol || p.x + p.w > limitMaxRight + tol);
      const badY = checkY && (p.y < limitMinY - tol || p.y + p.h > limitMaxTop + tol);
      if (badX || badY) {
        outCount += 1;
      }
    }

    for (let a = 0; a < nextPlaced.length; a++) {
      for (let b = a + 1; b < nextPlaced.length; b++) {
        // Only check pairs involving at least one moved part.
        if (!targetSet.has(a) && !targetSet.has(b)) continue;
        const pa = nextPlaced[a];
        const pb = nextPlaced[b];
        if (!partsClearWithGap(pa, pb, bounds.minGapMm, tol)) {
          overlapCount += 1;
          if (isNonRectPolygonPart(pa.part) || isNonRectPolygonPart(pb.part)) {
            polyOverlapCount += 1;
          }
        }
      }
    }

    return { nextPlaced, unmirroredCount, outCount, overlapCount, polyOverlapCount };
  };

  const sim = simulate(axis, useRotate180);

  if (sim.outCount > 0 || sim.overlapCount > 0) {
    // Check whether rigid 180° rotation would be clean as a helpful fallback.
    const canRot180 =
      axis !== "xy"
        ? (() => {
            const alt = simulate("xy", true);
            return alt.outCount === 0 && alt.overlapCount === 0;
          })()
        : false;

    const reason: SafeMirrorResult["reason"] =
      sim.polyOverlapCount > 0
        ? "polygon-collision"
        : sim.overlapCount > 0
          ? "overlap"
          : "out-of-bounds";

    const scopeLabel = isSheetScope ? `Sheet #${sheet.index + 1}` : "selected group";
    const message =
      reason === "polygon-collision"
        ? `Blocked ${axis.toUpperCase()} mirror on ${scopeLabel} — ${sim.polyOverlapCount} angled/cutout part pair${sim.polyOverlapCount === 1 ? "" : "s"} would overlap when kept un-mirrored.${canRot180 ? " Use Rotate 180° instead." : ""}`
        : reason === "overlap"
          ? `Blocked ${axis.toUpperCase()} mirror on ${scopeLabel} — ${sim.overlapCount} pair${sim.overlapCount === 1 ? "" : "s"} would violate the ${bounds.minGapMm.toFixed(2)}mm gap.${canRot180 ? " Try Rotate 180° instead." : ""}`
          : `Blocked ${axis.toUpperCase()} mirror on ${scopeLabel} — ${sim.outCount} part${sim.outCount === 1 ? "" : "s"} would exceed safe sheet margins.`;

    return {
      ok: false,
      blocked: true,
      reason,
      message,
      patch: {},
      mirroredCount: 0,
      unmirroredCount: 0,
      usedRotate180: false,
      canRotate180: canRot180,
      blockedByLockedCount,
      conflictCount: sim.outCount + sim.overlapCount,
    };
  }

  const patch: ManualSheetPlacementMap = {};
  for (const idx of targetIndices) {
    const np = sim.nextPlaced[idx];
    if (!np.instanceKey) continue;
    const deg = effectiveRotDeg(np);
    patch[np.instanceKey] = {
      sheetIndex: sheet.index,
      x: roundMm2(np.x),
      y: roundMm2(np.y),
      rotated: deg === 90 || deg === 270,
      rotDeg: deg,
      mirrorX: Boolean(np.mirrorX),
      mirrorY: Boolean(np.mirrorY),
    };
  }

  return {
    ok: true,
    blocked: false,
    patch,
    mirroredCount: targetIndices.length,
    unmirroredCount: sim.unmirroredCount,
    usedRotate180: useRotate180,
    canRotate180: false,
    blockedByLockedCount,
    conflictCount: 0,
  };
}

/**
 * Build a ManualSheetPlacementMap patch that mirrors every eligible part on a sheet
 * across the sheet's horizontal (X) or vertical (Y) centerline.
 * By default flips the matching per-part mirror flag; pass { flipPartFlags: false }
 * to rearrange positions only while keeping each part un-mirrored.
 */
export function buildSheetMirrorPatch(
  sheet: Sheet,
  axis: "x" | "y",
  marginMm: number,
  options: SheetMirrorOptions = {},
): SheetMirrorResult {
  const locked = options.lockedInstanceKeys;
  const flipFlags = options.flipPartFlags !== false;
  const useW = Math.max(0, sheet.sheetW - 2 * marginMm);
  const useH = Math.max(0, sheet.sheetH - 2 * marginMm);
  const patch: ManualSheetPlacementMap = {};
  let mirroredCount = 0;
  let skippedLockedCount = 0;
  let skippedMissingKeyCount = 0;

  for (const p of sheet.placed) {
    if (!p.instanceKey) {
      skippedMissingKeyCount += 1;
      continue;
    }
    if (locked?.has(p.instanceKey)) {
      skippedLockedCount += 1;
      continue;
    }
    const deg = effectiveRotDeg(p);
    const nextX = axis === "x" ? useW - p.x - p.w : p.x;
    const nextY = axis === "y" ? useH - p.y - p.h : p.y;
    const nextMX = flipFlags ? (axis === "x" ? !p.mirrorX : Boolean(p.mirrorX)) : false;
    const nextMY = flipFlags ? (axis === "y" ? !p.mirrorY : Boolean(p.mirrorY)) : false;
    patch[p.instanceKey] = {
      sheetIndex: sheet.index,
      x: roundMm2(nextX),
      y: roundMm2(nextY),
      rotated: deg === 90 || deg === 270,
      rotDeg: deg,
      mirrorX: nextMX,
      mirrorY: nextMY,
    };
    mirroredCount += 1;
  }

  return { patch, mirroredCount, skippedLockedCount, skippedMissingKeyCount };
}

/**
 * Build a ManualSheetPlacement entry for a single part transform (rotation and/or mirror)
 * while keeping the part's current sheet origin (clamped inside usable bounds if rotation swaps W/H).
 */
export function buildPartTransformPlacement(
  placed: PlacedPart,
  sheet: Sheet,
  marginMm: number,
  next: { rotDeg?: RotDeg; mirrorX?: boolean; mirrorY?: boolean },
): ManualSheetPlacement | null {
  if (!placed.instanceKey) return null;
  const nextDeg: RotDeg = next.rotDeg ?? effectiveRotDeg(placed);
  const dims = rotatedDims(placed.part.w, placed.part.h, nextDeg);
  const useW = Math.max(0, sheet.sheetW - 2 * marginMm);
  const useH = Math.max(0, sheet.sheetH - 2 * marginMm);
  const clampedX = dims.w <= useW ? Math.min(Math.max(0, placed.x), useW - dims.w) : placed.x;
  const clampedY = dims.h <= useH ? Math.min(Math.max(0, placed.y), useH - dims.h) : placed.y;
  const nextMX = next.mirrorX !== undefined ? Boolean(next.mirrorX) : Boolean(placed.mirrorX);
  const nextMY = next.mirrorY !== undefined ? Boolean(next.mirrorY) : Boolean(placed.mirrorY);
  return {
    sheetIndex: sheet.index,
    x: roundMm2(clampedX),
    y: roundMm2(clampedY),
    rotated: nextDeg === 90 || nextDeg === 270,
    rotDeg: nextDeg,
    mirrorX: nextMX,
    mirrorY: nextMY,
  };
}

/**
 * Clear mirrorX/mirrorY flags on every eligible mirrored part on a sheet while preserving positions and rotations.
 */
export function buildResetSheetMirrorPatch(
  sheet: Sheet,
  options: SheetMirrorOptions = {},
): SheetMirrorResult {
  const locked = options.lockedInstanceKeys;
  const patch: ManualSheetPlacementMap = {};
  let mirroredCount = 0;
  let skippedLockedCount = 0;
  let skippedMissingKeyCount = 0;

  for (const p of sheet.placed) {
    if (!p.mirrorX && !p.mirrorY) continue;
    if (!p.instanceKey) {
      skippedMissingKeyCount += 1;
      continue;
    }
    if (locked?.has(p.instanceKey)) {
      skippedLockedCount += 1;
      continue;
    }
    const deg = effectiveRotDeg(p);
    patch[p.instanceKey] = {
      sheetIndex: sheet.index,
      x: roundMm2(p.x),
      y: roundMm2(p.y),
      rotated: deg === 90 || deg === 270,
      rotDeg: deg,
      mirrorX: false,
      mirrorY: false,
    };
    mirroredCount += 1;
  }

  return { patch, mirroredCount, skippedLockedCount, skippedMissingKeyCount };
}

/** Format a compact operator badge for rotation and mirror state. */
export function formatPlacementTransformBadge(
  pp: Pick<PlacedPart, "rotated" | "rotDeg" | "mirrorX" | "mirrorY">,
  style: "symbols" | "ascii" = "symbols",
): string {
  const deg = effectiveRotDeg(pp);
  const bits: string[] = [];
  if (deg > 0) bits.push(`↻${deg}°`);
  if (pp.mirrorX) bits.push(style === "symbols" ? "↔X" : "MX");
  if (pp.mirrorY) bits.push(style === "symbols" ? "↕Y" : "MY");
  return bits.join(" ");
}

export interface GroupTransformResult {
  patch: ManualSheetPlacementMap;
  count: number;
  skippedLockedCount: number;
  skippedGrainCount: number;
}

function getEligibleGroupParts(
  sheet: Sheet,
  instanceKeys: ReadonlySet<string>,
  lockedInstanceKeys?: ReadonlySet<string>,
): { parts: PlacedPart[]; skippedLockedCount: number } {
  const parts: PlacedPart[] = [];
  let skippedLockedCount = 0;
  for (const p of sheet.placed) {
    if (!p.instanceKey || !instanceKeys.has(p.instanceKey)) continue;
    if (lockedInstanceKeys?.has(p.instanceKey)) {
      skippedLockedCount += 1;
      continue;
    }
    parts.push(p);
  }
  return { parts, skippedLockedCount };
}

function getGroupBounds(parts: PlacedPart[]) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of parts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x + p.w > maxX) maxX = p.x + p.w;
    if (p.y + p.h > maxY) maxY = p.y + p.h;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}

/**
 * Move a group of selected parts together by (dx, dy) in canonical sheet coordinates.
 * Never clamps — supports staging parts freely outside the sheet boundary.
 */
export function buildGroupMovePatch(
  sheet: Sheet,
  instanceKeys: ReadonlySet<string>,
  dx: number,
  dy: number,
  options: Pick<SheetMirrorOptions, "lockedInstanceKeys"> = {},
): GroupTransformResult {
  const { parts, skippedLockedCount } = getEligibleGroupParts(
    sheet,
    instanceKeys,
    options.lockedInstanceKeys,
  );
  const patch: ManualSheetPlacementMap = {};
  for (const p of parts) {
    const key = p.instanceKey!;
    const deg = effectiveRotDeg(p);
    patch[key] = {
      sheetIndex: sheet.index,
      x: roundMm2(p.x + dx),
      y: roundMm2(p.y + dy),
      rotated: deg === 90 || deg === 270,
      rotDeg: deg,
      mirrorX: Boolean(p.mirrorX),
      mirrorY: Boolean(p.mirrorY),
    };
  }
  return { patch, count: parts.length, skippedLockedCount, skippedGrainCount: 0 };
}

/**
 * Mirror a group of selected parts across the group's own bounding-box centerline.
 * When flipPartFlags is true, also flips each part's mirrorX/mirrorY geometry flag.
 * When flipPartFlags is false, rearranges positions in place and explicitly keeps parts un-mirrored.
 */
export function buildGroupMirrorPatch(
  sheet: Sheet,
  instanceKeys: ReadonlySet<string>,
  axis: "x" | "y",
  options: SheetMirrorOptions = {},
): GroupTransformResult {
  const { parts, skippedLockedCount } = getEligibleGroupParts(
    sheet,
    instanceKeys,
    options.lockedInstanceKeys,
  );
  const patch: ManualSheetPlacementMap = {};
  if (parts.length === 0) {
    return { patch, count: 0, skippedLockedCount, skippedGrainCount: 0 };
  }
  const flipFlags = options.flipPartFlags !== false;
  const { minX, maxX, minY, maxY } = getGroupBounds(parts);
  for (const p of parts) {
    const key = p.instanceKey!;
    const deg = effectiveRotDeg(p);
    const nextX = axis === "x" ? minX + maxX - p.x - p.w : p.x;
    const nextY = axis === "y" ? minY + maxY - p.y - p.h : p.y;
    const nextMX = flipFlags ? (axis === "x" ? !p.mirrorX : Boolean(p.mirrorX)) : false;
    const nextMY = flipFlags ? (axis === "y" ? !p.mirrorY : Boolean(p.mirrorY)) : false;
    patch[key] = {
      sheetIndex: sheet.index,
      x: roundMm2(nextX),
      y: roundMm2(nextY),
      rotated: deg === 90 || deg === 270,
      rotDeg: deg,
      mirrorX: nextMX,
      mirrorY: nextMY,
    };
  }
  return { patch, count: parts.length, skippedLockedCount, skippedGrainCount: 0 };
}

/**
 * Rotate a group of selected parts 90° clockwise around the group's bounding-box center
 * in canonical coordinates (+X right, +Y up). Skips orientation change for grain-locked parts.
 */
export function buildGroupRotatePatch(
  sheet: Sheet,
  instanceKeys: ReadonlySet<string>,
  options: Pick<SheetMirrorOptions, "lockedInstanceKeys"> = {},
): GroupTransformResult {
  const { parts, skippedLockedCount } = getEligibleGroupParts(
    sheet,
    instanceKeys,
    options.lockedInstanceKeys,
  );
  const patch: ManualSheetPlacementMap = {};
  if (parts.length === 0) {
    return { patch, count: 0, skippedLockedCount, skippedGrainCount: 0 };
  }
  const { cx, cy } = getGroupBounds(parts);
  let skippedGrainCount = 0;
  for (const p of parts) {
    const key = p.instanceKey!;
    const curDeg = effectiveRotDeg(p);
    const grainLocked = Boolean(p.part.grain);
    if (grainLocked) skippedGrainCount += 1;
    const nextDeg = (grainLocked ? curDeg : (curDeg + 90) % 360) as RotDeg;
    const nextDims = rotatedDims(p.part.w, p.part.h, nextDeg);
    const pcx = p.x + p.w / 2;
    const pcy = p.y + p.h / 2;
    const rx = pcx - cx;
    const ry = pcy - cy;
    // CW 90° in canonical (+X right, +Y up): (rx, ry) -> (ry, -rx)
    const ncx = cx + ry;
    const ncy = cy - rx;
    patch[key] = {
      sheetIndex: sheet.index,
      x: roundMm2(ncx - nextDims.w / 2),
      y: roundMm2(ncy - nextDims.h / 2),
      rotated: nextDeg === 90 || nextDeg === 270,
      rotDeg: nextDeg,
      mirrorX: Boolean(p.mirrorX),
      mirrorY: Boolean(p.mirrorY),
    };
  }
  return { patch, count: parts.length, skippedLockedCount, skippedGrainCount };
}

/**
 * Align all selected parts to the group's left, right, top, or bottom bounding edge.
 */
export function buildGroupAlignPatch(
  sheet: Sheet,
  instanceKeys: ReadonlySet<string>,
  edge: "left" | "right" | "top" | "bottom",
  options: Pick<SheetMirrorOptions, "lockedInstanceKeys"> = {},
): GroupTransformResult {
  const { parts, skippedLockedCount } = getEligibleGroupParts(
    sheet,
    instanceKeys,
    options.lockedInstanceKeys,
  );
  const patch: ManualSheetPlacementMap = {};
  if (parts.length < 2) {
    return { patch, count: 0, skippedLockedCount, skippedGrainCount: 0 };
  }
  const { minX, maxX, minY, maxY } = getGroupBounds(parts);
  for (const p of parts) {
    const key = p.instanceKey!;
    const deg = effectiveRotDeg(p);
    let nextX = p.x;
    let nextY = p.y;
    if (edge === "left") nextX = minX;
    else if (edge === "right") nextX = maxX - p.w;
    else if (edge === "bottom") nextY = minY;
    else if (edge === "top") nextY = maxY - p.h;
    patch[key] = {
      sheetIndex: sheet.index,
      x: roundMm2(nextX),
      y: roundMm2(nextY),
      rotated: deg === 90 || deg === 270,
      rotDeg: deg,
      mirrorX: Boolean(p.mirrorX),
      mirrorY: Boolean(p.mirrorY),
    };
  }
  return { patch, count: parts.length, skippedLockedCount, skippedGrainCount: 0 };
}

export interface LargestBottomLeftPatchResult {
  patch: ManualSheetPlacementMap;
  flipped: boolean;
  flipX: boolean;
  flipY: boolean;
  rotate180?: boolean;
  mirroredCount: number;
  blockedByLockedCount: number;
  targetName: string | null;
  beforeCornerDistMm: number;
  afterCornerDistMm: number;
}

/**
 * Builds a position-only ManualSheetPlacementMap patch that mirrors a sheet along X and/or Y
 * so its largest real part lands closest to visual bottom-left, while keeping every part
 * explicitly un-mirrored (mirrorX: false, mirrorY: false).
 * Blocks full-sheet flips if any part on the sheet is CNC-locked so parts never collide.
 */
export function buildLargestBottomLeftPatch(
  sheet: Sheet,
  marginMm: number,
  nestFrom: Settings["nestFrom"] = "bottom left",
  options: { lockedInstanceKeys?: ReadonlySet<string> } = {},
): LargestBottomLeftPatchResult {
  const locked = options.lockedInstanceKeys;
  const plan = planLargestPartBottomLeft(sheet, marginMm, nestFrom);
  if (!plan.improved || !plan.targetPart) {
    return {
      patch: {},
      flipped: false,
      flipX: false,
      flipY: false,
      rotate180: false,
      mirroredCount: 0,
      blockedByLockedCount: 0,
      targetName: plan.targetPart?.part.name ?? null,
      beforeCornerDistMm: plan.beforeCornerDistMm,
      afterCornerDistMm: plan.afterCornerDistMm,
    };
  }
  let blockedByLockedCount = 0;
  if (locked && locked.size > 0) {
    for (const p of sheet.placed) {
      if (p.instanceKey && locked.has(p.instanceKey)) blockedByLockedCount += 1;
    }
    if (blockedByLockedCount > 0) {
      return {
        patch: {},
        flipped: false,
        flipX: plan.flipX,
        flipY: plan.flipY,
        rotate180: Boolean(plan.rotate180),
        mirroredCount: 0,
        blockedByLockedCount,
        targetName: plan.targetPart.part.name,
        beforeCornerDistMm: plan.beforeCornerDistMm,
        afterCornerDistMm: plan.afterCornerDistMm,
      };
    }
  }
  const { flipX, flipY, rotate180, useW, useH } = plan;
  const patch: ManualSheetPlacementMap = {};
  let mirroredCount = 0;
  for (const p of sheet.placed) {
    if (!p.instanceKey) continue;
    const baseDeg = effectiveRotDeg(p);
    const deg = (rotate180 ? (baseDeg + 180) % 360 : baseDeg) as RotDeg;
    patch[p.instanceKey] = {
      sheetIndex: sheet.index,
      x: flipX ? roundMm2(useW - p.x - p.w) : roundMm2(p.x),
      y: flipY ? roundMm2(useH - p.y - p.h) : roundMm2(p.y),
      rotated: deg === 90 || deg === 270,
      rotDeg: deg,
      mirrorX: false,
      mirrorY: false,
    };
    mirroredCount += 1;
  }
  return {
    patch,
    flipped: mirroredCount > 0,
    flipX,
    flipY,
    rotate180: Boolean(rotate180),
    mirroredCount,
    blockedByLockedCount: 0,
    targetName: plan.targetPart.part.name,
    beforeCornerDistMm: plan.beforeCornerDistMm,
    afterCornerDistMm: plan.afterCornerDistMm,
  };
}
