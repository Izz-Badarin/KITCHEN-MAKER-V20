import {
  Check,
  FlipHorizontal2,
  FlipVertical2,
  Lock,
  Maximize2,
  Minimize2,
  Move,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  TriangleAlert,
  Wand2,
} from "lucide-react";
import type { ResolvedSheetCutParams, Sheet, SheetShiftSlack } from "../../lib/nesting";
import { NEST_SHIFT_HEADROOM_MM, formatSheetBitReason } from "../../lib/nesting";
import type { ResolvedJobTooling } from "../../lib/atcTools";

export interface CncSheetActionBarProps {
  sheet: Sheet;
  sheetLabel: string;
  cutParams: ResolvedSheetCutParams;
  resolvedTooling?: ResolvedJobTooling | null;
  shiftSlack: SheetShiftSlack;
  misorientedGrooveCount: number;
  hasOutsideParts: boolean;
  hasPlacementWarning: boolean;
  clampEditEnabled: boolean;
  editHolesMode: boolean;
  clampAddMode: boolean;
  hasManualClampHoles: boolean;
  largestImproved: boolean;
  largestTargetName?: string;
  largestFlipAxis: "x" | "y" | "xy";
  sheetManualCount: number;
  isFrozen: boolean;
  isCut: boolean;
  isExpanded: boolean;
  canShiftAny: boolean;
  onChangeCutBit?: (target: "auto" | 3 | 4 | 6) => void;
  onFixDrawerGrooves?: () => void;
  onPullInside?: () => void;
  onToggleEditHolesMode?: () => void;
  onToggleClampAddMode?: () => void;
  onAutoPlaceClampHoles?: () => void;
  onResetClampHoles?: () => void;
  onMirrorSheet?: (axis: "x" | "y") => void;
  onLargestBottomLeft?: () => void;
  onShiftSheet?: () => void;
  onResetSheet?: () => void;
  onRenestSheet?: () => void;
  onRequestDeleteSheet?: () => void;
  onToggleCut?: () => void;
  onToggleExpand?: () => void;
  onHoverMirrorAxis?: (axis: "x" | "y" | null) => void;
}

export function CncSheetActionBar({
  sheet,
  sheetLabel,
  cutParams,
  resolvedTooling,
  shiftSlack,
  misorientedGrooveCount,
  hasOutsideParts,
  hasPlacementWarning,
  clampEditEnabled,
  editHolesMode,
  clampAddMode,
  hasManualClampHoles,
  largestImproved,
  largestTargetName,
  largestFlipAxis,
  sheetManualCount,
  isFrozen,
  isCut,
  isExpanded,
  canShiftAny,
  onChangeCutBit,
  onFixDrawerGrooves,
  onPullInside,
  onToggleEditHolesMode,
  onToggleClampAddMode,
  onAutoPlaceClampHoles,
  onResetClampHoles,
  onMirrorSheet,
  onLargestBottomLeft,
  onShiftSheet,
  onResetSheet,
  onRenestSheet,
  onRequestDeleteSheet,
  onToggleCut,
  onToggleExpand,
  onHoverMirrorAxis,
}: CncSheetActionBarProps) {
  const actualMinEdgeX = Math.min(shiftSlack.minLeft, shiftSlack.minRight);
  const actualMinEdgeY = Math.min(shiftSlack.minBottom, shiftSlack.minTop);
  const cutTool = resolvedTooling?.cutTool;
  const toolNum = sheet.assignedCutToolNumber ?? cutTool?.toolNumber ?? null;
  const missingTool = Boolean(resolvedTooling?.missingRequiredTool);
  const isManualBit = sheet.cutToolSource === "manual";
  const hasQuickFixes =
    !isFrozen &&
    ((misorientedGrooveCount > 0 && Boolean(onFixDrawerGrooves)) ||
      ((hasOutsideParts || hasPlacementWarning) && Boolean(onPullInside)));
  const hasClampControls = clampEditEnabled && (Boolean(onToggleEditHolesMode) || Boolean(onToggleClampAddMode));

  const bitBadgeCls = missingTool
    ? "border-red-500/60 bg-red-50 text-red-800 dark:border-red-400/60 dark:bg-red-950/75 dark:text-red-200"
    : cutParams.bitMm === 6
      ? "border-teal-600/50 bg-teal-50 text-teal-900 dark:border-teal-400/50 dark:bg-teal-950/80 dark:text-teal-200"
      : cutParams.bitMm === 3
        ? "border-sky-600/50 bg-sky-50 text-sky-900 dark:border-sky-400/50 dark:bg-sky-950/80 dark:text-sky-200"
        : "border-amber-600/45 bg-amber-50 text-amber-900 dark:border-amber-400/45 dark:bg-amber-950/75 dark:text-amber-200";

  const edgeBadgeCls =
    actualMinEdgeX < 2.5 || actualMinEdgeY < 2.5
      ? "border-rose-500/50 bg-rose-50 text-rose-800 dark:bg-rose-950/70 dark:text-rose-200"
      : actualMinEdgeX >= 4.01 && actualMinEdgeY >= 4.01
        ? "border-emerald-500/45 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200"
        : "border-amber-500/45 bg-amber-50 text-amber-800 dark:bg-amber-950/70 dark:text-amber-200";

  const headroomTag =
    sheet.headroomX && sheet.headroomY
      ? " · +10XY"
      : sheet.headroomX
        ? " · +10X"
        : sheet.headroomY
          ? " · +10Y"
          : "";

  const btnBase =
    "flex h-6 items-center gap-1 rounded-[4px] border border-slate-300 dark:border-white/20 bg-slate-50 dark:bg-white/[0.05] px-1.5 text-[10px] font-medium text-slate-700 dark:text-ink-200 hover:border-sky-500 dark:hover:border-sky-400 hover:text-sky-700 dark:hover:text-sky-200 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap shrink-0 transition-colors";

  return (
    <div
      data-testid="cnc-sheet-action-bar"
      className="shrink-0 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-slate-200/90 dark:border-white/[0.08] bg-white/95 dark:bg-[#1a1714] px-2.5 py-1.5"
    >
      {/* Group 1: Status, Cut Bit Badge + Selector, Edge Margin & Shift Slack */}
      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
        <span
          className={`inline-flex h-6 items-center rounded-[4px] border px-1.5 font-mono text-[10px] font-bold tabular-nums whitespace-nowrap shrink-0 ${bitBadgeCls}`}
          title={`${sheetLabel} · ${formatSheetBitReason(sheet.bitDecisionReason)} · Gap ${cutParams.gapMm.toFixed(2)}mm · Margin ${cutParams.marginMm.toFixed(2)}mm${toolNum != null ? ` · Tool T${toolNum}` : ""}${sheet.estimatedCycleSec ? ` · Est. ~${Math.round(sheet.estimatedCycleSec)}s` : ""}`}
        >
          {toolNum != null ? `T${toolNum} · ` : ""}Ø{cutParams.bitMm}mm · G{cutParams.gapMm.toFixed(2)} · M{cutParams.marginMm.toFixed(2)}
          {isManualBit ? " (manual)" : ""}
          {missingTool ? " · MISSING" : ""}
          {sheet.estimatedCycleSec ? ` · ~${Math.round(sheet.estimatedCycleSec)}s` : ""}
          {headroomTag}
        </span>

        {onChangeCutBit && (
          <div
            className="inline-flex items-center gap-0.5 rounded-[4px] border border-slate-200 dark:border-white/[0.1] bg-slate-100/80 dark:bg-black/25 p-0.5 shrink-0"
            role="group"
            aria-label="Sheet cut bit selector"
          >
            {(["auto", 3, 4, 6] as const).map((opt) => {
              const active = opt === "auto" ? !isManualBit && cutParams.isAutoBit : isManualBit && cutParams.bitMm === opt;
              const activeCls =
                opt === "auto"
                  ? "border-slate-500/70 bg-white text-slate-900 shadow-2xs dark:border-white/35 dark:bg-white/15 dark:text-white"
                  : opt === 3
                    ? "border-sky-600/70 bg-sky-100 text-sky-950 dark:border-sky-400/70 dark:bg-sky-900/70 dark:text-sky-100"
                    : opt === 6
                      ? "border-teal-600/70 bg-teal-100 text-teal-950 dark:border-teal-400/70 dark:bg-teal-900/70 dark:text-teal-100"
                      : "border-amber-600/70 bg-amber-100 text-amber-950 dark:border-amber-400/70 dark:bg-amber-900/70 dark:text-amber-100";
              return (
                <button
                  key={String(opt)}
                  type="button"
                  disabled={isFrozen}
                  onClick={() => onChangeCutBit(opt)}
                  title={
                    isFrozen
                      ? "This sheet is marked Cut (Frozen) — unmark to change its cutter"
                      : opt === "auto"
                        ? "Reset to automatic bit selection (Ø4/Ø6, or Ø3 for ~608/1218mm tight parts)"
                        : `Switch ${sheetLabel} to Ø${opt}mm cutter (verifies clearance & invalidates stale NC output)`
                  }
                  className={`h-5 rounded-[3px] border px-1.5 font-mono text-[9.5px] font-semibold tabular-nums whitespace-nowrap transition-colors ${
                    active
                      ? activeCls
                      : "border-transparent text-ink-300 hover:text-ink-100 hover:bg-white/60 dark:hover:bg-white/[0.06]"
                  } ${isFrozen ? "opacity-45 cursor-not-allowed" : "cursor-pointer"}`}
                >
                  {opt === "auto" ? "Auto" : `Ø${opt}`}
                </button>
              );
            })}
          </div>
        )}

        <span
          className={`inline-flex h-6 items-center rounded-[4px] border px-1.5 font-mono text-[10px] font-medium tabular-nums whitespace-nowrap shrink-0 ${edgeBadgeCls}`}
          title={`Actual outer margins — L ${shiftSlack.minLeft.toFixed(2)} / R ${shiftSlack.minRight.toFixed(2)} / B ${shiftSlack.minBottom.toFixed(2)} / T ${shiftSlack.minTop.toFixed(2)}mm · Shift room beyond ${shiftSlack.minEdge.toFixed(2)}mm safe edge: +X ${shiftSlack.slackRight.toFixed(1)} / +Y ${shiftSlack.slackTop.toFixed(1)}mm`}
        >
          Edge X {actualMinEdgeX.toFixed(1)} · Y {actualMinEdgeY.toFixed(1)}mm · Shift +{shiftSlack.slackRight.toFixed(1)}/+{shiftSlack.slackTop.toFixed(1)}
        </span>
      </div>

      {/* Group 2 + 3 + 4: Quick Fixes, Clamps, Layout Actions, Cut State & Magnify */}
      <div className="flex flex-wrap items-center gap-1">
        {hasQuickFixes && (
          <div className="flex items-center gap-1 pr-1 mr-0.5 border-r border-slate-200 dark:border-white/[0.1]">
            {misorientedGrooveCount > 0 && onFixDrawerGrooves && (
              <button
                type="button"
                onClick={onFixDrawerGrooves}
                className="flex h-6 items-center gap-1 rounded-[4px] border border-amber-500/60 bg-amber-50 dark:bg-amber-950/75 px-1.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/70 cursor-pointer whitespace-nowrap shrink-0"
                title="Flip misoriented drawer sides 180° in place so grooves face visual top or right"
              >
                <TriangleAlert size={11} />
                <span>Fix {misorientedGrooveCount} groove{misorientedGrooveCount === 1 ? "" : "s"} (180°)</span>
              </button>
            )}
            {(hasOutsideParts || hasPlacementWarning) && onPullInside && (
              <button
                type="button"
                onClick={onPullInside}
                className="flex h-6 items-center gap-1 rounded-[4px] border border-amber-500/70 bg-amber-500/15 px-1.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-500/25 cursor-pointer whitespace-nowrap shrink-0"
                title={`Pull outside parts inside margins and separate tight parts to at least ${(cutParams.bitMm + 0.01).toFixed(2)}mm gap (no re-nest)`}
              >
                <Move size={11} />
                <span>{hasOutsideParts ? "Pull Inside & Space" : "Auto-Space"}</span>
              </button>
            )}
          </div>
        )}

        {hasClampControls && (
          <div className="flex items-center gap-1 pr-1 mr-0.5 border-r border-slate-200 dark:border-white/[0.1]">
            {onToggleEditHolesMode && (
              <button
                type="button"
                onClick={onToggleEditHolesMode}
                className={`flex h-6 items-center gap-1 rounded-[4px] border px-1.5 text-[10px] font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                  editHolesMode
                    ? "border-sky-500 bg-sky-500/20 text-sky-900 dark:text-sky-100"
                    : "border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-white/[0.04] text-ink-300 hover:border-sky-400"
                }`}
                title="Lock all parts on this sheet while adding, moving, or deleting clamp holes"
              >
                <Lock size={10} />
                <span>{editHolesMode ? "Holes Mode" : "Edit Holes"}</span>
              </button>
            )}
            {onToggleClampAddMode && (
              <button
                type="button"
                onClick={onToggleClampAddMode}
                className={`flex h-6 items-center gap-1 rounded-[4px] border px-1.5 text-[10px] font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                  clampAddMode
                    ? "border-amber-500 bg-amber-500/25 text-amber-900 dark:text-amber-100"
                    : "border-slate-300 dark:border-white/[0.14] bg-slate-50 dark:bg-white/[0.04] text-ink-300 hover:border-amber-400"
                }`}
                title="Click on the sheet to place a manual clamp hole (drag to move, right-click to delete)"
              >
                <Plus size={10} />
                <span>{clampAddMode ? "Click Sheet…" : "Clamp Hole"}</span>
              </button>
            )}
            {onAutoPlaceClampHoles && (
              <button
                type="button"
                onClick={onAutoPlaceClampHoles}
                className={btnBase}
                title="Automatically place safe clamp holes in open space for this sheet's current part layout"
              >
                <Wand2 size={10} />
                <span>Auto Holes</span>
              </button>
            )}
            {hasManualClampHoles && onResetClampHoles && (
              <button
                type="button"
                onClick={onResetClampHoles}
                className={btnBase}
                title="Reset clamp holes on this sheet back to automatic placement"
              >
                <span>Reset Clamps</span>
              </button>
            )}
          </div>
        )}

        {/* Layout actions (position-only Mirror X/Y, Largest → BL, Shift, Reset, Re-nest, Delete) */}
        {!isFrozen && (
          <div className="flex flex-wrap items-center gap-1 pr-1 mr-0.5 border-r border-slate-200 dark:border-white/[0.1]">
            {onMirrorSheet && (
              <>
                <button
                  type="button"
                  onClick={() => onMirrorSheet("x")}
                  onMouseEnter={() => onHoverMirrorAxis?.("x")}
                  onMouseLeave={() => onHoverMirrorAxis?.(null)}
                  onFocus={() => onHoverMirrorAxis?.("x")}
                  onBlur={() => onHoverMirrorAxis?.(null)}
                  className={btnBase}
                  aria-label={`Rearrange ${sheetLabel} horizontally without mirroring parts`}
                  title={`Rearrange parts on ${sheetLabel} horizontally (left ↔ right) — positions only, keeps part geometry un-mirrored`}
                >
                  <FlipHorizontal2 size={11} />
                  <span>Mirror X</span>
                </button>
                <button
                  type="button"
                  onClick={() => onMirrorSheet("y")}
                  onMouseEnter={() => onHoverMirrorAxis?.("y")}
                  onMouseLeave={() => onHoverMirrorAxis?.(null)}
                  onFocus={() => onHoverMirrorAxis?.("y")}
                  onBlur={() => onHoverMirrorAxis?.(null)}
                  className={btnBase}
                  aria-label={`Rearrange ${sheetLabel} vertically without mirroring parts`}
                  title={`Rearrange parts on ${sheetLabel} vertically (top ↔ bottom) — positions only, keeps part geometry un-mirrored`}
                >
                  <FlipVertical2 size={11} />
                  <span>Mirror Y</span>
                </button>
              </>
            )}
            {onLargestBottomLeft && (
              <button
                type="button"
                disabled={!largestImproved}
                onClick={onLargestBottomLeft}
                onMouseEnter={() => {
                  if (largestImproved) onHoverMirrorAxis?.(largestFlipAxis === "y" ? "y" : "x");
                }}
                onMouseLeave={() => onHoverMirrorAxis?.(null)}
                className={`flex h-6 items-center gap-1 rounded-[4px] border px-1.5 text-[10px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                  largestImproved
                    ? "border-sky-500/45 bg-sky-50 text-sky-800 dark:border-sky-400/40 dark:bg-sky-950/60 dark:text-sky-200 hover:border-sky-500 cursor-pointer"
                    : "border-emerald-500/35 bg-emerald-50/70 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-950/40 dark:text-emerald-300 opacity-85 cursor-default"
                }`}
                title={
                  largestImproved
                    ? `Rearrange sheet (${largestFlipAxis === "xy" ? "X+Y" : largestFlipAxis.toUpperCase()}, positions only) so ${largestTargetName ?? "largest part"} moves closer to bottom-left`
                    : `${largestTargetName ?? "Largest part"} is already closest to bottom-left`
                }
              >
                {largestImproved ? <span>Largest → BL</span> : <><Check size={10} /><span>Largest BL</span></>}
              </button>
            )}
            {onShiftSheet && (
              <button
                type="button"
                disabled={!canShiftAny}
                onClick={onShiftSheet}
                className={btnBase}
                aria-label={`Shift ${sheetLabel} by +10mm X and +10mm Y`}
                title={`Safely shift all parts on ${sheetLabel} by up to +${NEST_SHIFT_HEADROOM_MM}mm in X & Y (clamped to ${shiftSlack.minEdge}mm min edge)`}
              >
                <Move size={11} />
                <span>Shift +10X/+10Y</span>
              </button>
            )}
            {onResetSheet && sheetManualCount > 0 && (
              <button
                type="button"
                onClick={onResetSheet}
                className={`${btnBase} hover:border-rose-500 hover:text-rose-700 dark:hover:text-rose-300`}
                aria-label={`Reset manual edits on ${sheetLabel}`}
                title={`Reset ${sheetManualCount} manual edit${sheetManualCount === 1 ? "" : "s"} on ${sheetLabel} only`}
              >
                <RotateCcw size={10} />
                <span className="tabular-nums">Reset ({sheetManualCount})</span>
              </button>
            )}
            {onRenestSheet && (
              <button
                type="button"
                onClick={onRenestSheet}
                className={btnBase}
                aria-label={`Re-nest ${sheetLabel} only`}
                title={`Re-nest only ${sheetLabel} (cycles alternative layouts) without affecting any other sheet`}
              >
                <RefreshCw size={10} />
                <span>Re-nest</span>
              </button>
            )}
            {onRequestDeleteSheet && (
              <button
                type="button"
                onClick={onRequestDeleteSheet}
                className={`${btnBase} hover:border-rose-500 hover:text-rose-700 dark:hover:text-rose-300`}
                aria-label={`Delete ${sheetLabel} and return parts to unplaced`}
                title={`Delete ${sheetLabel} and return its parts to Unplaced Parts (keeps all other sheets untouched)`}
              >
                <Trash2 size={10} />
                <span>Delete</span>
              </button>
            )}
          </div>
        )}

        {/* Cut state & Magnify */}
        <div className="flex items-center gap-1">
          {isFrozen && (
            <span
              className="flex h-6 items-center gap-1 rounded-[4px] border border-emerald-500/45 bg-emerald-50 dark:bg-emerald-950/75 px-1.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap shrink-0"
              title="Frozen cut board — drag, mirror, shift, re-nest, and delete are locked"
            >
              <Lock size={10} />
              <span>Locked</span>
            </span>
          )}
          {onToggleCut && (
            <button
              type="button"
              onClick={onToggleCut}
              className={`flex h-6 items-center gap-1 rounded-[4px] border px-1.5 text-[10px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                isCut
                  ? isFrozen
                    ? "border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700"
                    : "border-amber-600 bg-amber-600 text-white hover:bg-amber-700"
                  : "border-slate-300 dark:border-white/20 bg-slate-50 dark:bg-white/[0.05] text-slate-700 dark:text-ink-200 hover:border-emerald-600 hover:text-emerald-700 dark:hover:text-emerald-300"
              }`}
              title={
                isCut
                  ? "Unmark this sheet as cut"
                  : "Mark this sheet as cut"
              }
            >
              <Check size={11} />
              <span>{isCut ? "Cut ✓" : "Mark Cut"}</span>
            </button>
          )}
          {onToggleExpand && (
            <button
              type="button"
              onClick={onToggleExpand}
              className={`flex h-6 w-6 items-center justify-center rounded-[4px] border transition-colors cursor-pointer shrink-0 ${
                isExpanded
                  ? "border-sky-500 bg-sky-500/20 text-sky-800 dark:text-sky-200"
                  : "border-slate-300 dark:border-white/20 bg-slate-50 dark:bg-white/[0.05] text-slate-700 dark:text-ink-200 hover:border-sky-500 dark:hover:border-sky-400 hover:text-sky-700 dark:hover:text-sky-200"
              }`}
              aria-label={isExpanded ? "Exit magnified sheet view" : `Magnify ${sheetLabel}`}
              title={isExpanded ? "Exit magnified sheet view" : "Magnify sheet view"}
            >
              {isExpanded ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
