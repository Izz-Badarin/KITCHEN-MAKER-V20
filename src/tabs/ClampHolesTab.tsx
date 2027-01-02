import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UndoRedoControls } from "../lib/projectHistory";
import type { Dispatch, SetStateAction } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
  Crosshair,
  FlipHorizontal2,
  FlipVertical2,
  Grid,
  Inbox,
  Lock,
  Magnet,
  Maximize2,
  Move,
  PackageMinus,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Snowflake,
  Trash2,
  Undo2,
  Wand2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { Cabinet, CncStartEdgePoint, ManualSheetPlacementMap, PanelItem, PartMaterial, ProjectInfo, Settings } from "../types";
import { MATERIAL_LABEL } from "../types";
import {
  allProjectPartsMerged,
  type CutListOverrides,
  type GrainOverrides,
  type RotationOverrides,
  type SizeOverrides,
  type SkipNestOverrides,
} from "../lib/model";
import {
  clampPilotDepthForProfile,
  isIzzatProfile,
  resolveJobTooling,
} from "../lib/atcTools";
import { partCanonicalKey } from "../lib/camEngine";
import {
  filterManualPlacementsForFrozenSheets,
  isFrozenPlacedPartKey,
  isSheetFrozen,
  isSheetKeyCut,
  normalizeCutSheetState,
  sheetKeyOf,
  skipNestSignature,
  toggleStagedCutSheet,
} from "../lib/cutSheets";
import { buildDrawerGrooveFixPatch, findMisorientedDrawerGroovesOnSheet } from "../lib/drawerGrooveOrientation";
import {
  autoFitManualClampHolesForSheet,
  clampClearanceColor,
  clampPilotDiameterForProfile,
  cncSheetPartOrder,
  findClampPilotTool,
  isClampPilotCapableProfile,
  measureClampHeadClearance,
  resolveEndingBitForSheetSequence,
  resolveSheetClampHoles,
  validateManualClampHolePlacement,
  type ClampHolePlacementValidation,
  type CncSheetScrewHoleSpec,
} from "../lib/gcode";
import {
  hitTestSheetPartEdge,
  normalizePartOrder,
  resolveSheetStartOverridesFromProject,
  resolveSheetStartPoints,
  startPrefKeyForPart,
  type EdgeHitTestResult,
  type StartSnapTargetKind,
} from "../lib/cutStartPoint";
import {
  NEST_SHIFT_HEADROOM_MM,
  applyManualPlacementsToGroups,
  applyManualSheetCutBit,
  autoFitQarnawiClampSpaceForGroup,
  autoSpaceSheetPlacements,
  canonicalNestableParts,
  compareNestGroups,
  computeSafeWholeSheetShift,
  computeSheetShiftSlack,
  deleteSheetToUnplacedInGroup,
  effectiveRotDeg,
  evaluateSheetPlacements,
  findFirstClearPlacementOnSheet,
  insertUnplacedPartsIntoGroup,
  isCncPlacementLocked,
  isSpareToeKickPart,
  minCutBitSpacing,
  nestSheetEdgeMargins,
  nestingPartsSig,
  nestingSettingsSig,
  planLargestPartBottomLeft,
  renestSingleSheetInGroup,
  resolveSheetCutParams,
  rotatedDims,
  roundMm2,
  type NestGroup,
  type PlacedPart,
  type RotDeg,
  type Sheet,
  type UnplacedPart,
} from "../lib/nesting";
import {
  buildGroupAlignPatch,
  buildGroupRotatePatch,
  buildLargestBottomLeftPatch,
  buildSafeExactCenterMirrorPatch,
  resolveArrowStepMm,
  resolveSheetSafeBounds,
  solveExactGapAxisStep,
  visualArrowToCanonDelta,
  type NestStepMode,
} from "../lib/sheetMirror";
import { getSavedNesting, hydrateSavedNesting, saveNestingSnapshot, subscribeSavedNesting, type SavedNestingSnapshot } from "../lib/savedNesting";
import { useUiTheme } from "../lib/theme";
import { useI18n } from "../lib/i18n";
import { Btn } from "../components/ui";
import { CncSheetActionBar } from "../components/cnc/CncSheetActionBar";

type EditorMode = "move" | "clamps";
type ViewLayout = "sheet" | "grid";

interface SheetEntry {
  flatIndex: number;
  group: NestGroup;
  sheet: Sheet;
  clampKey: string;
  matTitle: string;
  label: string;
  pilotDepth: number;
  pilotDia: number;
  toolLabel: string;
  eligible: boolean;
  hasManualOverride: boolean;
  holes: CncSheetScrewHoleSpec[];
  warnCount: number;
  closestWarnMm: number | null;
  sideLabel: "Bottom" | "Left" | "Manual" | "None";
}

interface UnplacedItem {
  instanceKey: string;
  groupKey: string;
  material: PartMaterial;
  thickness: number;
  matTitle: string;
  name: string;
  cabName: string;
  partNumber?: string | number;
  w: number;
  h: number;
  origSheetIndex: number;
  origX: number;
  origY: number;
  origRotDeg: RotDeg;
  isSpare: boolean;
}

function mirrorRect(x: number, y: number, w: number, h: number, SW: number, SH: number, nestFrom: Settings["nestFrom"]) {
  let mx = x;
  let my = y;
  if (nestFrom.includes("right")) mx = SW - mx - w;
  if (nestFrom.includes("bottom")) my = SH - my - h;
  return { x: mx, y: my };
}

function mirrorPoint(x: number, y: number, SW: number, SH: number, nestFrom: Settings["nestFrom"]) {
  return {
    x: nestFrom.includes("right") ? SW - x : x,
    y: nestFrom.includes("bottom") ? SH - y : y,
  };
}

function mirrorDelta(dx: number, dy: number, nestFrom: Settings["nestFrom"]) {
  return {
    dx: nestFrom.includes("right") ? -dx : dx,
    dy: nestFrom.includes("bottom") ? -dy : dy,
  };
}

export function ClampHolesTab({
  settings,
  setSettings,
  project,
  setProject,
  cabinets,
  panels,
  grain,
  rotation,
  skipNest,
  sizeOverride,
  cutListOverrides,
  manualSheetPlacements,
  setManualSheetPlacements,
  savedNestingScope,
  onGoToNesting,
  onGoToCnc,
  undoRedo,
  appTopBarHidden,
  onToggleAppTopBarHidden,
}: {
  settings: Settings;
  setSettings?: (s: Settings) => void;
  project?: ProjectInfo | null;
  setProject?: (p: ProjectInfo) => void;
  cabinets?: Cabinet[];
  panels?: PanelItem[];
  grain?: GrainOverrides;
  rotation?: RotationOverrides;
  skipNest?: SkipNestOverrides;
  sizeOverride?: SizeOverrides;
  cutListOverrides?: CutListOverrides;
  manualSheetPlacements: ManualSheetPlacementMap;
  setManualSheetPlacements?: Dispatch<SetStateAction<ManualSheetPlacementMap>>;
  savedNestingScope: string;
  onGoToNesting: () => void;
  onGoToCnc: () => void;
  /** Central project history (App); placements/settings are in its snapshot. */
  undoRedo?: UndoRedoControls;
  appTopBarHidden?: boolean;
  onToggleAppTopBarHidden?: () => void;
}) {
  const theme = useUiTheme();
  const { t } = useI18n();
  const isDark = theme === "dark";

  const [savedSnap, setSavedSnap] = useState<SavedNestingSnapshot | null>(() => getSavedNesting(savedNestingScope));
  const rawGroups = savedSnap?.groups ?? [];
  const [viewLayout, setViewLayout] = useState<ViewLayout>("sheet");
  const [editorMode, setEditorMode] = useState<EditorMode>("clamps");
  const [activeFlatIndex, setActiveFlatIndex] = useState<number>(0);
  // Sticky Add-Hole mode: preserved across Prev/Next arrows, keyboard arrows, and sheet dropdown.
  const [clampAddMode, setClampAddMode] = useState(false);
  const [startPointMode, setStartPointMode] = useState(false);
  const [startEdgeHover, setStartEdgeHover] = useState<EdgeHitTestResult | null>(null);
  const [selectedPartKey, setSelectedPartKey] = useState<string | null>(null);
  const [selectedGroupKeys, setSelectedGroupKeys] = useState<Set<string>>(() => new Set());
  const [nudgeStepMode, setNudgeStepMode] = useState<NestStepMode>("gap");
  const [mirrorPreviewAxis, setMirrorPreviewAxis] = useState<"x" | "y" | null>(null);
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const isFullscreen = onToggleAppTopBarHidden ? Boolean(appTopBarHidden) : sheetExpanded;
  const standaloneExpanded = !onToggleAppTopBarHidden && sheetExpanded;
  const [pendingDeleteEntry, setPendingDeleteEntry] = useState<SheetEntry | null>(null);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [trayOpen, setTrayOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);
  zoomRef.current = zoom;
  const [spacePanHeld, setSpacePanHeld] = useState(false);
  const spacePanRef = useRef(false);
  spacePanRef.current = spacePanHeld;
  const panDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startScrollLeft: number;
    startScrollTop: number;
    moved: boolean;
  } | null>(null);
  const justPannedRef = useRef(false);
  const [fitBox, setFitBox] = useState<{ w: number; h: number }>({ w: 960, h: 560 });
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "warn" | "err" } | null>(null);
  const [undoStack, setUndoStack] = useState<ManualSheetPlacementMap[]>([]);
  const [redoStack, setRedoStack] = useState<ManualSheetPlacementMap[]>([]);
  const [coordDrafts, setCoordDrafts] = useState<{ blx: string; bly: string; brx: string; tly: string }>({
    blx: "",
    bly: "",
    brx: "",
    tly: "",
  });

  const zoomViewportRef = useRef<HTMLDivElement>(null);
  const applyZoomAnchored = useCallback((rawNext: number, clientX?: number, clientY?: number) => {
    const prev = zoomRef.current;
    const next = Math.max(0.5, Math.min(12, Math.round(rawNext * 100) / 100));
    if (Math.abs(next - prev) < 1e-4) return;
    const el = zoomViewportRef.current;
    if (!el || next <= 1 && prev <= 1) {
      zoomRef.current = next;
      setZoom(next);
      return;
    }
    const rect = el.getBoundingClientRect();
    const anchorX = clientX !== undefined ? clientX - rect.left : el.clientWidth / 2;
    const anchorY = clientY !== undefined ? clientY - rect.top : el.clientHeight / 2;
    const contentX = el.scrollLeft + anchorX;
    const contentY = el.scrollTop + anchorY;
    const ratio = next / prev;
    zoomRef.current = next;
    setZoom(next);
    requestAnimationFrame(() => {
      const vp = zoomViewportRef.current;
      if (!vp) return;
      vp.scrollLeft = Math.max(0, contentX * ratio - anchorX);
      vp.scrollTop = Math.max(0, contentY * ratio - anchorY);
    });
  }, []);
  const holeDragRef = useRef<{ idx: number; pointerId: number } | null>(null);
  const [holeDragPreview, setHoleDragPreview] = useState<{
    idx: number;
    x: number;
    y: number;
    check: ClampHolePlacementValidation;
  } | null>(null);
  const [holeHoverPreview, setHoleHoverPreview] = useState<{
    x: number;
    y: number;
    check: ClampHolePlacementValidation;
  } | null>(null);
  const partDragRef = useRef<{
    key: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    w: number;
    h: number;
  } | null>(null);
  const [partDragPreview, setPartDragPreview] = useState<{
    key: string;
    x: number;
    y: number;
    blocked: boolean;
    outside: boolean;
  } | null>(null);
  const marqueeRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    shift: boolean;
  } | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const frozenStageRef = useRef<{ minVx: number; minVy: number; vw: number; vh: number; dispW: number; dispH: number } | null>(null);
  const sheetVariantSeedRef = useRef<Map<string, number>>(new Map());

  const persistRawGroups = useCallback(
    (nextGroups: NestGroup[]) => {
      const prevSnap = getSavedNesting(savedNestingScope) ?? savedSnap;
      const nextSnap: SavedNestingSnapshot = {
        groups: nextGroups,
        partsSig: prevSnap?.partsSig ?? "",
        settingsSig: prevSnap?.settingsSig ?? "",
        matKey: prevSnap?.matKey ?? "all",
        ...(prevSnap?.skipNestSig !== undefined ? { skipNestSig: prevSnap.skipNestSig } : {}),
        savedAt: Date.now(),
      };
      setSavedSnap(nextSnap);
      saveNestingSnapshot(savedNestingScope, nextSnap);
    },
    [savedNestingScope, savedSnap],
  );

  const toastTimerRef = useRef<number | null>(null);
  const showNotice = useCallback((text: string, tone: "ok" | "warn" | "err" = "ok") => {
    setToast({ text, tone });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const sync = getSavedNesting(savedNestingScope);
    setSavedSnap(sync);
    const unsub = subscribeSavedNesting(savedNestingScope, (snap) => {
      if (!alive) return;
      setSavedSnap(snap);
    });
    if (!sync) {
      void hydrateSavedNesting(savedNestingScope).then((snap) => {
        if (!alive || !snap?.groups?.length) return;
        setSavedSnap((prev) => prev ?? snap);
      });
    }
    return () => {
      alive = false;
      unsub();
    };
  }, [savedNestingScope]);

  const isNestOutOfDate = useMemo(() => {
    if (!savedSnap || !savedSnap.groups.length || !cabinets) return false;
    const mergedParts = allProjectPartsMerged(
      cabinets,
      settings,
      project ?? null,
      grain ?? {},
      panels ?? [],
      rotation ?? {},
      skipNest ?? {},
      sizeOverride ?? {},
      cutListOverrides ?? {},
    );
    const nestable = canonicalNestableParts(mergedParts);
    const currentPartsSig = nestingPartsSig(nestable);
    const currentSettingsSig = nestingSettingsSig(settings);
    const currentSkipSig = skipNestSignature(skipNest ?? {});
    return (
      savedSnap.partsSig !== currentPartsSig ||
      savedSnap.settingsSig !== currentSettingsSig ||
      (savedSnap.skipNestSig !== undefined
        ? savedSnap.skipNestSig !== currentSkipSig
        : currentSkipSig.length > 0)
    );
  }, [savedSnap, cabinets, settings, project, grain, panels, rotation, skipNest, sizeOverride, cutListOverrides]);

  const activeMachineProfile = useMemo(
    () =>
      settings.machineProfiles?.find((mp) => mp.id === settings.activeMachineProfileId) ??
      settings.machineProfiles?.[0],
    [settings.machineProfiles, settings.activeMachineProfileId],
  );
  const isIzzat = isIzzatProfile(activeMachineProfile);
  const clampCapable = isClampPilotCapableProfile(activeMachineProfile);
  const clampPilotTool = useMemo(() => findClampPilotTool(activeMachineProfile), [activeMachineProfile]);
  const activePilotDia = clampPilotDiameterForProfile(activeMachineProfile);
  const autoEnabled = Boolean(settings.qarnawiBottomClampHolesEnabled);
  const margin = Math.max(0, settings.sheetMargin ?? 0);
  const origin = settings.cncSimulation?.origin ?? "bottom-left";
  const canEditParts = Boolean(setManualSheetPlacements);

  const cutState = useMemo(() => normalizeCutSheetState(project?.cutSheets), [project?.cutSheets]);
  const safeManualPlacements = useMemo(
    () => filterManualPlacementsForFrozenSheets(manualSheetPlacements, cutState.frozenSheets),
    [manualSheetPlacements, cutState.frozenSheets],
  );

  const liveGroups = useMemo(() => {
    if (!rawGroups.length) return [];
    const applied = applyManualPlacementsToGroups(rawGroups, safeManualPlacements, settings);
    return [...applied].sort(compareNestGroups);
  }, [rawGroups, safeManualPlacements, settings]);
  const cncLockedPlacements = project?.cncState?.lockedPlacements;
  const cncLockedInstanceKeys = useMemo(() => {
    const set = new Set<string>();
    if (!cncLockedPlacements) return set;
    for (const g of liveGroups) {
      for (const s of g.sheets) {
        for (const p of s.placed) {
          if (!p.instanceKey) continue;
          if (isCncPlacementLocked(cncLockedPlacements, partCanonicalKey(p.part), p.instanceKey)) {
            set.add(p.instanceKey);
          }
        }
      }
    }
    return set;
  }, [liveGroups, cncLockedPlacements]);

  // Catalog of all raw placed parts (with stamped instanceKeys) so parked Unplaced parts remain recoverable.
  const rawInstanceCatalog = useMemo(() => {
    const stamped = applyManualPlacementsToGroups(rawGroups, undefined, settings);
    const list: Array<{ group: NestGroup; sheet: Sheet; pp: PlacedPart }> = [];
    for (const g of stamped) {
      for (const s of g.sheets) {
        for (const pp of s.placed) {
          if (pp.instanceKey) list.push({ group: g, sheet: s, pp });
        }
      }
    }
    return list;
  }, [rawGroups, settings]);

  const unplacedItems: UnplacedItem[] = useMemo(() => {
    const out: UnplacedItem[] = [];
    for (const { group, sheet, pp } of rawInstanceCatalog) {
      const key = pp.instanceKey!;
      const ov = safeManualPlacements[key];
      if (!ov?.unplaced) continue;
      const isSpare = isSpareToeKickPart(pp.part);
      if (isSpare) continue;
      out.push({
        instanceKey: key,
        groupKey: group.key,
        material: sheet.material,
        thickness: sheet.thickness,
        matTitle: MATERIAL_LABEL[sheet.material] ?? sheet.material,
        name: pp.part.name,
        cabName: pp.part.cabName ?? "",
        partNumber: pp.part.partNumber ?? undefined,
        w: pp.part.w,
        h: pp.part.h,
        origSheetIndex: sheet.index,
        origX: pp.x,
        origY: pp.y,
        origRotDeg: effectiveRotDeg(pp),
        isSpare,
      });
    }
    return out;
  }, [rawInstanceCatalog, safeManualPlacements]);

  const entries: SheetEntry[] = useMemo(() => {
    const out: SheetEntry[] = [];
    const flatSheets = liveGroups.flatMap((g) => g.sheets.map((sheet) => ({ group: g, sheet })));
    const sheetCutBitsMm = flatSheets.map(({ sheet }) => resolveSheetCutParams(sheet, settings).bitMm);
    const endingBitSeq = resolveEndingBitForSheetSequence(sheetCutBitsMm, activeMachineProfile);
    flatSheets.forEach(({ group, sheet }, flatIdx) => {
      const clampKey = `${group.key}::${sheet.index}`;
      const manualList = settings.qarnawiManualClampHolesBySheet?.[clampKey];
      const hasManualOverride = manualList !== undefined;
      const pilotDepth = clampPilotDepthForProfile(activeMachineProfile, sheet.material);
      const endingBit = endingBitSeq[flatIdx];
      const activeCutBitMm = sheetCutBitsMm[flatIdx];
      const resolvedDia = endingBit?.diameter ?? activePilotDia;
      const toolLabel = endingBit
        ? `T${endingBit.toolNumber} · Ø${resolvedDia}mm · ${pilotDepth}mm (${endingBit.sourceLabel ?? ""})`
        : clampPilotTool
          ? `T${clampPilotTool.toolNumber} · Ø${activePilotDia}mm · ${pilotDepth}mm`
          : isIzzat
            ? `T5 · Ø${activePilotDia}mm · 3mm (missing)`
            : `T4 · Ø${activePilotDia}mm · ${pilotDepth}mm (missing)`;
      const eligible =
        clampCapable && (Boolean(endingBit) || Boolean(clampPilotTool)) && sheet.placed.length > 0 && sheet.thickness > pilotDepth;
      const order = cncSheetPartOrder(sheet, [], margin);
      const cutParams = resolveSheetCutParams(sheet, settings);
      const holes = eligible
        ? resolveSheetClampHoles(
            sheet,
            activeMachineProfile,
            margin,
            order,
            Math.max(5, cutParams.gapMm),
            manualList,
            { autoEnabled, cutBitDiameterMm: activeCutBitMm, endingBit },
          )
        : [];
      const warns = holes.filter((h) => h.clearanceStatus !== "safe" || h.warnCloseMm !== undefined);
      const closestWarnMm = warns.length
        ? Math.min(...warns.map((h) => h.headToPartMm ?? h.warnCloseMm!))
        : null;
      const sideLabel: SheetEntry["sideLabel"] = hasManualOverride
        ? "Manual"
        : holes.length === 0
          ? "None"
          : holes.some((h) => h.side === "left")
            ? "Left"
            : "Bottom";
      const matTitle = MATERIAL_LABEL[sheet.material] ?? sheet.material;
      out.push({
        flatIndex: out.length,
        group,
        sheet,
        clampKey,
        matTitle,
        label: `${matTitle} ${sheet.thickness}mm · #${sheet.index + 1}`,
        pilotDepth,
        pilotDia: resolvedDia,
        toolLabel,
        eligible,
        hasManualOverride,
        holes,
        warnCount: warns.length,
        closestWarnMm,
        sideLabel,
      });
    });
    return out;
  }, [liveGroups, settings, clampCapable, clampPilotTool, activePilotDia, isIzzat, activeMachineProfile, margin, autoEnabled]);

  // Keep activeFlatIndex clamped whenever sheet count changes (e.g. creating or removing overflow sheets).
  useEffect(() => {
    if (entries.length === 0) {
      if (activeFlatIndex !== 0) setActiveFlatIndex(0);
    } else if (activeFlatIndex >= entries.length) {
      setActiveFlatIndex(entries.length - 1);
    }
  }, [entries.length, activeFlatIndex]);

  const activeEntry = entries[activeFlatIndex] ?? null;
  const activeCncState = project?.cncState;
  const activeDefaultPartOrder = useMemo(
    () => (activeEntry ? cncSheetPartOrder(activeEntry.sheet, [], margin) : []),
    [activeEntry, margin],
  );
  const activePartOrder = useMemo(() => {
    if (!activeEntry) return [];
    const saved = activeCncState?.partOrderBySheet?.[activeEntry.clampKey];
    return normalizePartOrder(saved, activeEntry.sheet.placed.length, activeDefaultPartOrder);
  }, [activeEntry, activeCncState?.partOrderBySheet, activeDefaultPartOrder]);
  const activeStartOverrides = useMemo(
    () =>
      activeEntry
        ? resolveSheetStartOverridesFromProject(activeCncState, activeEntry.group.key, activeEntry.sheet)
        : { explicitEdgePointsByPart: {} as Record<number, CncStartEdgePoint>, explicitNodesByPart: {} as Record<number, number> },
    [activeEntry, activeCncState],
  );
  const activeResolvedStartPoints = useMemo(
    () =>
      activeEntry
        ? resolveSheetStartPoints(
            activeEntry.sheet,
            activeMachineProfile,
            margin,
            activePartOrder,
            activeEntry.holes,
            activeStartOverrides.explicitNodesByPart,
            activeStartOverrides.explicitEdgePointsByPart,
          )
        : { byPart: {}, autoSnap: null },
    [activeEntry, activeMachineProfile, margin, activePartOrder, activeStartOverrides],
  );
  const activeHasCustomStartOverrides = useMemo(
    () =>
      Object.keys(activeStartOverrides.explicitEdgePointsByPart).length > 0 ||
      Object.keys(activeStartOverrides.explicitNodesByPart).length > 0,
    [activeStartOverrides],
  );

  const commitSetPartStartEdgePoint = useCallback(
    (partIndex: number, edgePt: CncStartEdgePoint, info?: { snappedTo?: StartSnapTargetKind }) => {
      if (!activeEntry || !project || !setProject) return;
      const placed = activeEntry.sheet.placed[partIndex];
      if (!placed) return;
      const exactKey = startPrefKeyForPart(activeEntry.group.key, placed.part);
      const prevCnc = project.cncState ?? {};
      const nextNodes = { ...(prevCnc.startNodesByKey ?? {}) };
      const nextEdges = { ...(prevCnc.startEdgePointsByKey ?? {}) };
      delete nextNodes[exactKey];
      nextEdges[exactKey] = edgePt;
      setProject({
        ...project,
        cncState: {
          ...prevCnc,
          startNodesByKey: nextNodes,
          startEdgePointsByKey: nextEdges,
        },
      });
      setSelectedPartKey(placed.instanceKey ?? null);
      const snapLabel = info?.snappedTo === "corner" ? " (corner)" : info?.snappedTo === "midpoint" ? " (midpoint)" : "";
      showNotice(`Pinned start point on ${placed.part.name}${snapLabel}.`, "ok");
    },
    [activeEntry, project, setProject, showNotice],
  );

  const commitResetPartStartPoint = useCallback(
    (partIndex: number) => {
      if (!activeEntry || !project || !setProject) return;
      const placed = activeEntry.sheet.placed[partIndex];
      if (!placed) return;
      const exactKey = startPrefKeyForPart(activeEntry.group.key, placed.part);
      const prevCnc = project.cncState ?? {};
      const nextNodes = { ...(prevCnc.startNodesByKey ?? {}) };
      const nextEdges = { ...(prevCnc.startEdgePointsByKey ?? {}) };
      delete nextNodes[exactKey];
      delete nextEdges[exactKey];
      setProject({
        ...project,
        cncState: {
          ...prevCnc,
          startNodesByKey: nextNodes,
          startEdgePointsByKey: nextEdges,
        },
      });
      showNotice(`Reset start point on ${placed.part.name} to auto.`, "ok");
    },
    [activeEntry, project, setProject, showNotice],
  );

  const commitResetAllStartPoints = useCallback(() => {
    if (!activeEntry || !project || !setProject) return;
    const prevCnc = project.cncState ?? {};
    const nextNodes = { ...(prevCnc.startNodesByKey ?? {}) };
    const nextEdges = { ...(prevCnc.startEdgePointsByKey ?? {}) };
    for (const p of activeEntry.sheet.placed) {
      const k = startPrefKeyForPart(activeEntry.group.key, p.part);
      delete nextNodes[k];
      delete nextEdges[k];
    }
    setProject({
      ...project,
      cncState: {
        ...prevCnc,
        startNodesByKey: nextNodes,
        startEdgePointsByKey: nextEdges,
      },
    });
    showNotice("Reset all start points on this sheet to auto.", "ok");
  }, [activeEntry, project, setProject, showNotice]);

  // Auto-open tray when a part is parked if tray was closed? Handled in remove action.
  const activeAudit = useMemo(() => {
    if (!activeEntry) return null;
    return evaluateSheetPlacements(activeEntry.sheet, settings);
  }, [activeEntry, settings]);

  const activeCutParams = useMemo(() => {
    if (!activeEntry) return null;
    return resolveSheetCutParams(activeEntry.sheet, settings);
  }, [activeEntry, settings]);

  const activeGapMm = useMemo(() => {
    if (!activeCutParams) return 4.01;
    return minCutBitSpacing(activeCutParams.bitMm, activeCutParams.gapMm);
  }, [activeCutParams]);

  const validateClampPoint = useCallback(
    (entry: SheetEntry, x: number, y: number): ClampHolePlacementValidation => {
      const cp = resolveSheetCutParams(entry.sheet, settings);
      return validateManualClampHolePlacement(entry.sheet, margin, x, y, {
        activeCutBitDiameterMm: cp.bitMm,
        pilotDiameterMm: entry.pilotDia,
      });
    },
    [settings, margin],
  );

  const selectedPlaced = useMemo(() => {
    if (!activeEntry || !selectedPartKey) return null;
    const idx = activeEntry.sheet.placed.findIndex((p) => p.instanceKey === selectedPartKey);
    if (idx < 0) return null;
    return { idx, pp: activeEntry.sheet.placed[idx] };
  }, [activeEntry, selectedPartKey]);

  const groupSheetEntries = useMemo(() => {
    if (!activeEntry) return [];
    return entries.filter((e) => e.group.key === activeEntry.group.key);
  }, [entries, activeEntry]);

  const activeSheetFrozen = useMemo(() => {
    if (!activeEntry) return false;
    return (
      isSheetFrozen(cutState, activeEntry.group.key, activeEntry.sheet.index) ||
      activeEntry.sheet.placed.some((p) => isFrozenPlacedPartKey(cutState.frozenSheets, p.instanceKey))
    );
  }, [activeEntry, cutState]);

  const activeSheetCutKey = activeEntry ? sheetKeyOf(activeEntry.group.key, activeEntry.sheet.index) : null;
  const activeSheetIsCut = activeSheetCutKey ? isSheetKeyCut(cutState, activeSheetCutKey) : false;

  const activeResolvedTooling = useMemo(() => {
    if (!activeEntry || !activeCutParams) return null;
    const mode = settings.cncSimulation?.cutBitMode ?? "auto-from-gap";
    return resolveJobTooling(
      activeMachineProfile,
      activeCutParams.gapMm,
      mode,
      {
        holeToolNumber: settings.cncSimulation?.holeToolNumber,
        drawerGrooveToolNumber: settings.cncSimulation?.drawerGrooveToolNumber,
        linearGrooveToolNumber: settings.cncSimulation?.linearGrooveToolNumber,
        cutToolNumber: settings.cncSimulation?.cutToolNumber,
      },
      {
        stockThicknessMm: activeEntry.sheet.thickness,
        material: activeEntry.sheet.material,
      },
    );
  }, [activeEntry, activeCutParams, activeMachineProfile, settings.cncSimulation]);

  const activeShiftSlack = useMemo(
    () => (activeEntry ? computeSheetShiftSlack(activeEntry.sheet, settings) : null),
    [activeEntry, settings],
  );
  const activeLargestPlan = useMemo(
    () => (activeEntry ? planLargestPartBottomLeft(activeEntry.sheet, settings.sheetMargin, settings.nestFrom) : null),
    [activeEntry, settings.sheetMargin, settings.nestFrom],
  );
  const activeMisorientedGrooveCount = useMemo(
    () => (activeEntry ? findMisorientedDrawerGroovesOnSheet(activeEntry.sheet, settings.nestFrom).length : 0),
    [activeEntry, settings.nestFrom],
  );
  const activeSheetManualCount = useMemo(() => {
    if (!activeEntry) return 0;
    let count = 0;
    for (const p of activeEntry.sheet.placed) {
      if (p.instanceKey && p.instanceKey in safeManualPlacements && !safeManualPlacements[p.instanceKey]?.removed) {
        count += 1;
      }
    }
    return count;
  }, [activeEntry, safeManualPlacements]);

  useEffect(() => {
    if (!sheetExpanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSheetExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheetExpanded]);

  const activeSelectionKeys = useMemo(() => {
    if (!activeEntry) return new Set<string>();
    const valid = new Set(activeEntry.sheet.placed.map((p) => p.instanceKey).filter((k): k is string => Boolean(k)));
    if (selectedGroupKeys.size > 0) {
      const filtered = new Set<string>();
      for (const k of selectedGroupKeys) {
        if (valid.has(k)) filtered.add(k);
      }
      if (filtered.size > 0) return filtered;
    }
    if (selectedPartKey && valid.has(selectedPartKey)) {
      return new Set([selectedPartKey]);
    }
    return new Set<string>();
  }, [activeEntry, selectedGroupKeys, selectedPartKey]);

  const isGroupSelected = activeSelectionKeys.size > 1;

  const getSheetBounds = useCallback(
    (sheet: Sheet, clampAxis: "X" | "Y") =>
      resolveSheetSafeBounds(
        {
          ...sheet,
          sheetW: sheet.sheetW || settings.sheetW,
          sheetH: sheet.sheetH || settings.sheetH,
        },
        settings,
        clampAxis,
      ),
    [settings],
  );

  const cycleNudgeStepMode = useCallback(() => {
    setNudgeStepMode((m) => (m === "gap" ? "1" : m === "1" ? "10" : "gap"));
  }, []);

  const clearPartSelection = useCallback(() => {
    setSelectedPartKey(null);
    setSelectedGroupKeys(new Set());
  }, []);

  const commitPlacementsWithUndo = useCallback(
    (updater: (prev: ManualSheetPlacementMap) => ManualSheetPlacementMap) => {
      if (!setManualSheetPlacements) return;
      if (!undoRedo) {
        setUndoStack((s) => [...s.slice(-19), { ...manualSheetPlacements }]);
        setRedoStack([]);
      }
      setManualSheetPlacements(updater);
    },
    [setManualSheetPlacements, manualSheetPlacements, undoRedo],
  );

  const handleUndo = useCallback(() => {
    if (undoRedo) {
      undoRedo.onUndo();
      return;
    }
    if (!setManualSheetPlacements || undoStack.length === 0) return;
    const prevSnap = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r.slice(-19), { ...manualSheetPlacements }]);
    setManualSheetPlacements(() => prevSnap);
    showNotice("Undid last manual sheet edit.", "ok");
  }, [setManualSheetPlacements, undoStack, manualSheetPlacements, showNotice, undoRedo]);

  const handleRedo = useCallback(() => {
    if (undoRedo) {
      undoRedo.onRedo();
      return;
    }
    if (!setManualSheetPlacements || redoStack.length === 0) return;
    const nextSnap = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((s) => [...s.slice(-19), { ...manualSheetPlacements }]);
    setManualSheetPlacements(() => nextSnap);
    showNotice("Redid manual sheet edit.", "ok");
  }, [setManualSheetPlacements, redoStack, manualSheetPlacements, showNotice, undoRedo]);

  const commitManualHoles = useCallback(
    (clampKey: string, nextList: Array<{ x: number; y: number; side?: "bottom" | "left" }> | null) => {
      if (!setSettings) return;
      const curMap = settings.qarnawiManualClampHolesBySheet ?? {};
      const nextMap = { ...curMap };
      if (nextList === null) {
        delete nextMap[clampKey];
      } else {
        nextMap[clampKey] = nextList.map((h) => ({
          x: roundMm2(h.x),
          y: roundMm2(h.y),
          ...(h.side ? { side: h.side } : {}),
        }));
      }
      setSettings({ ...settings, qarnawiManualClampHolesBySheet: nextMap });
    },
    [settings, setSettings],
  );

  const handleAutoPlaceHolesOnActiveSheet = useCallback(() => {
    if (!activeEntry || !setSettings) return;
    if (!activeEntry.eligible) {
      showNotice("This sheet cannot receive clamp holes (check tool setup & thickness).", "warn");
      return;
    }
    const flatSheets = liveGroups.flatMap((g) => g.sheets.map((sheet) => ({ group: g, sheet })));
    const sheetCutBitsMm = flatSheets.map(({ sheet }) => resolveSheetCutParams(sheet, settings).bitMm);
    const endingBitSeq = resolveEndingBitForSheetSequence(sheetCutBitsMm, activeMachineProfile);
    const endingBit = endingBitSeq[activeEntry.flatIndex];
    const cp = resolveSheetCutParams(activeEntry.sheet, settings);
    const res = autoFitManualClampHolesForSheet(
      activeEntry.sheet,
      activeMachineProfile,
      margin,
      activePartOrder,
      Math.max(5, cp.gapMm),
      {
        cutBitDiameterMm: cp.bitMm,
        endingBit,
        pilotDiameterMm: activeEntry.pilotDia,
      },
    );
    if (!res.holes.length) {
      showNotice("No safe 7mm-gap space found yet — move parts inward and try again.", "warn");
      return;
    }
    commitManualHoles(activeEntry.clampKey, res.holes);
    setClampAddMode(false);
    setHoleHoverPreview(null);
    if (editorMode !== "clamps") setEditorMode("clamps");
    const where =
      res.source === "last-part"
        ? "by last part"
        : res.source === "perimeter"
          ? "along open edge"
          : "in open space";
    showNotice(
      `Auto-placed ${res.holes.length} clamp hole${res.holes.length === 1 ? "" : "s"} ${where} (Ø${endingBit?.diameter ?? activeEntry.pilotDia}mm).`,
      "ok",
    );
  }, [
    activeEntry,
    setSettings,
    showNotice,
    liveGroups,
    settings,
    activeMachineProfile,
    margin,
    activePartOrder,
    commitManualHoles,
    editorMode,
  ]);

  const handleMakeRoomForClamps = useCallback(() => {
    if (!activeEntry || !setSettings || !canEditParts) return;
    if (activeSheetFrozen) {
      showNotice("This board is marked Cut (Frozen) — unmark to make room.", "warn");
      return;
    }
    if (!activeEntry.eligible) {
      showNotice("This sheet cannot receive clamp holes (check tool setup & thickness).", "warn");
      return;
    }
    const clonedSheet: Sheet = {
      ...activeEntry.sheet,
      placed: activeEntry.sheet.placed.map((p) => ({ ...p })),
    };
    autoFitQarnawiClampSpaceForGroup([clonedSheet], {
      ...settings,
      qarnawiBottomClampHolesEnabled: true,
    });
    const patch: ManualSheetPlacementMap = {};
    let movedCount = 0;
    for (let i = 0; i < clonedSheet.placed.length; i++) {
      const prev = activeEntry.sheet.placed[i];
      const next = clonedSheet.placed[i];
      if (!prev?.instanceKey || !next || cncLockedInstanceKeys.has(prev.instanceKey)) continue;
      if (Math.abs(prev.x - next.x) < 0.01 && Math.abs(prev.y - next.y) < 0.01) continue;
      const deg = effectiveRotDeg(next);
      patch[prev.instanceKey] = {
        ...(manualSheetPlacements[prev.instanceKey] ?? {}),
        sheetIndex: activeEntry.sheet.index,
        x: roundMm2(next.x),
        y: roundMm2(next.y),
        rotated: deg === 90 || deg === 270,
        rotDeg: deg,
        ...(next.mirrorX ? { mirrorX: true } : {}),
        ...(next.mirrorY ? { mirrorY: true } : {}),
      };
      movedCount += 1;
    }
    if (movedCount > 0) {
      commitPlacementsWithUndo((prev) => ({ ...prev, ...patch }));
    }
    const flatSheets = liveGroups.flatMap((g) => g.sheets.map((sheet) => ({ group: g, sheet })));
    const sheetCutBitsMm = flatSheets.map(({ sheet }) => resolveSheetCutParams(sheet, settings).bitMm);
    const endingBitSeq = resolveEndingBitForSheetSequence(sheetCutBitsMm, activeMachineProfile);
    const endingBit = endingBitSeq[activeEntry.flatIndex];
    const targetSheet = movedCount > 0 ? clonedSheet : activeEntry.sheet;
    const cp = resolveSheetCutParams(targetSheet, settings);
    const targetOrder = cncSheetPartOrder(targetSheet, [], margin);
    const res = autoFitManualClampHolesForSheet(
      targetSheet,
      activeMachineProfile,
      margin,
      targetOrder,
      Math.max(5, cp.gapMm),
      {
        cutBitDiameterMm: cp.bitMm,
        endingBit,
        pilotDiameterMm: activeEntry.pilotDia,
      },
    );
    if (!res.holes.length) {
      showNotice(
        movedCount > 0
          ? `Moved ${movedCount} part${movedCount === 1 ? "" : "s"}, but no safe 7mm-gap pocket opened on this sheet.`
          : "No extra space left to open a 23mm clamp band without adding a sheet.",
        "warn",
      );
      return;
    }
    commitManualHoles(activeEntry.clampKey, res.holes);
    setClampAddMode(false);
    setHoleHoverPreview(null);
    if (editorMode !== "clamps") setEditorMode("clamps");
    showNotice(
      movedCount > 0
        ? `Opened clamp band (moved ${movedCount} part${movedCount === 1 ? "" : "s"}) and placed ${res.holes.length} clamp hole${res.holes.length === 1 ? "" : "s"}.`
        : `Placed ${res.holes.length} clamp hole${res.holes.length === 1 ? "" : "s"} using existing safe clearance.`,
      "ok",
    );
  }, [
    activeEntry,
    setSettings,
    canEditParts,
    activeSheetFrozen,
    settings,
    cncLockedInstanceKeys,
    manualSheetPlacements,
    commitPlacementsWithUndo,
    liveGroups,
    activeMachineProfile,
    margin,
    commitManualHoles,
    editorMode,
    showNotice,
  ]);

  // Navigate between sheets WITHOUT resetting sticky `clampAddMode`.
  const navigateSheet = useCallback(
    (delta: -1 | 1) => {
      setHoleDragPreview(null);
      setPartDragPreview(null);
      setMirrorPreviewAxis(null);
      clearPartSelection();
      setActiveFlatIndex((cur) => {
        const next = cur + delta;
        return next >= 0 && next < entries.length ? next : cur;
      });
    },
    [entries.length, clearPartSelection],
  );

  const jumpToSheet = useCallback(
    (nextIndex: number) => {
      if (nextIndex < 0 || nextIndex >= entries.length) return;
      setHoleDragPreview(null);
      setPartDragPreview(null);
      setMirrorPreviewAxis(null);
      clearPartSelection();
      setActiveFlatIndex(nextIndex);
    },
    [entries.length, clearPartSelection],
  );

  const handleSwitchMode = useCallback((mode: EditorMode) => {
    setEditorMode(mode);
    setHoleDragPreview(null);
    setHoleHoverPreview(null);
    setStartEdgeHover(null);
    setPartDragPreview(null);
    setMirrorPreviewAxis(null);
    if (mode === "move") {
      // Prevent accidental hole drops while editing parts.
      setClampAddMode(false);
    } else {
      clearPartSelection();
      setTrayOpen(false);
    }
  }, [clearPartSelection]);

  const checkPartClearance = useCallback(
    (sheet: Sheet, ignoreKey: string, x: number, y: number, w: number, h: number, clampAxis: "X" | "Y") => {
      const cutParams = resolveSheetCutParams(sheet, settings);
      const gap = minCutBitSpacing(cutParams.bitMm, cutParams.gapMm);
      const margins = sheet.minSheetMarginFallback
        ? { left: 4, right: 4, bottom: 4, top: 4 }
        : nestSheetEdgeMargins(margin, gap, origin, clampAxis);
      const minX = Math.max(0, margins.left - margin);
      const minY = Math.max(0, margins.bottom - margin);
      const maxX = sheet.sheetW - margin - margins.right;
      const maxY = sheet.sheetH - margin - margins.top;
      if (x < minX - 0.01 || y < minY - 0.01 || x + w > maxX + 0.01 || y + h > maxY + 0.01) {
        return { blocked: true, outside: true, gap, minX, minY, maxX, maxY };
      }
      const overlaps = sheet.placed.some((other) => {
        if (other.instanceKey === ignoreKey) return false;
        return !(
          x + w + gap <= other.x + 0.01 ||
          other.x + other.w + gap <= x + 0.01 ||
          y + h + gap <= other.y + 0.01 ||
          other.y + other.h + gap <= y + 0.01
        );
      });
      return { blocked: overlaps, outside: false, gap, minX, minY, maxX, maxY };
    },
    [settings, margin, origin],
  );

  const computeSnappedPos = useCallback(
    (sheet: Sheet, ignoreKey: string, rawX: number, rawY: number, w: number, h: number, clampAxis: "X" | "Y") => {
      const cutParams = resolveSheetCutParams(sheet, settings);
      const gap = minCutBitSpacing(cutParams.bitMm, cutParams.gapMm);
      const margins = sheet.minSheetMarginFallback
        ? { left: 4, right: 4, bottom: 4, top: 4 }
        : nestSheetEdgeMargins(margin, gap, origin, clampAxis);
      const minX = roundMm2(Math.max(0, margins.left - margin));
      const minY = roundMm2(Math.max(0, margins.bottom - margin));
      const maxX = roundMm2(sheet.sheetW - margin - margins.right - w);
      const maxY = roundMm2(sheet.sheetH - margin - margins.top - h);
      let x = rawX;
      let y = rawY;
      if (snapEnabled) {
        const thresh = 10;
        const xTargets = [minX, maxX];
        const yTargets = [minY, maxY];
        for (const o of sheet.placed) {
          if (o.instanceKey === ignoreKey) continue;
          xTargets.push(o.x, roundMm2(o.x + o.w + gap), roundMm2(o.x - gap - w));
          yTargets.push(o.y, roundMm2(o.y + o.h + gap), roundMm2(o.y - gap - h));
        }
        let bestDx = thresh + 1;
        let snapX = x;
        for (const tx of xTargets) {
          const d = Math.abs(tx - x);
          if (d < bestDx) {
            bestDx = d;
            snapX = tx;
          }
        }
        let bestDy = thresh + 1;
        let snapY = y;
        for (const ty of yTargets) {
          const d = Math.abs(ty - y);
          if (d < bestDy) {
            bestDy = d;
            snapY = ty;
          }
        }
        x = snapX;
        y = snapY;
      }
      return { x: roundMm2(x), y: roundMm2(y) };
    },
    [settings, margin, origin, snapEnabled],
  );

  const handleExactGapNudge = useCallback(
    (keys: ReadonlySet<string>, dx: number, dy: number) => {
      if (!activeEntry || !canEditParts || keys.size === 0) return;
      if (activeSheetFrozen) {
        showNotice("This board is marked Cut (Frozen) — unmark and re-nest uncut parts to unlock.", "warn");
        return;
      }
      const clampAxis = activeEntry.group.clampAxis ?? (settings.nestDirection === "Y" ? "Y" : "X");
      const bounds = getSheetBounds(activeEntry.sheet, clampAxis);
      const res = solveExactGapAxisStep(activeEntry.sheet, keys, dx, dy, bounds, {
        lockedInstanceKeys: cncLockedInstanceKeys,
      });
      if (res.movedCount === 0) {
        if (res.stopReason === "locked") {
          showNotice(
            res.hitPartName
              ? `Blocked by CNC-locked "${res.hitPartName}" (${bounds.minGapMm.toFixed(2)}mm gap).`
              : "Selected part is locked in CNC Output.",
            "warn",
          );
        } else if (res.stopReason === "edge") {
          showNotice("Stopped at safe sheet margin.", "warn");
        } else if (res.stopReason === "part" || res.stopReason === "polygon") {
          showNotice(
            `Stopped at ${res.hitPartName || "neighbor"} (${bounds.minGapMm.toFixed(2)}mm gap).`,
            "warn",
          );
        }
        return;
      }
      commitPlacementsWithUndo((prev) => ({ ...prev, ...res.patch }));
      if (res.clamped) {
        const why =
          res.stopReason === "edge"
            ? "safe sheet margin"
            : `${res.hitPartName || "neighbor"} (${bounds.minGapMm.toFixed(2)}mm gap)`;
        showNotice(`Moved ${res.appliedDist.toFixed(2)}mm — stopped at ${why}.`, "ok");
      }
    },
    [activeEntry, canEditParts, activeSheetFrozen, settings.nestDirection, getSheetBounds, cncLockedInstanceKeys, commitPlacementsWithUndo, showNotice],
  );

  const handleMirrorScope = useCallback(
    (axis: "x" | "y" | "xy", scopeKeys: ReadonlySet<string> | null) => {
      if (!activeEntry || !canEditParts) return;
      if (activeSheetFrozen) {
        showNotice("This board is marked Cut (Frozen) — unmark and re-nest uncut parts to unlock.", "warn");
        return;
      }
      const clampAxis = activeEntry.group.clampAxis ?? (settings.nestDirection === "Y" ? "Y" : "X");
      const bounds = getSheetBounds(activeEntry.sheet, clampAxis);
      const res = buildSafeExactCenterMirrorPatch(activeEntry.sheet, axis, scopeKeys, bounds, {
        lockedInstanceKeys: cncLockedInstanceKeys,
        flipPartFlags: false,
        forceRotate180: axis === "xy",
      });
      if (!res.ok) {
        showNotice(res.message ?? "Cannot mirror — collision or locked part.", "warn");
        return;
      }
      commitPlacementsWithUndo((prev) => ({ ...prev, ...res.patch }));
      const scopeLabel = scopeKeys ? `${res.mirroredCount} selected part${res.mirroredCount === 1 ? "" : "s"}` : `Sheet #${activeEntry.sheet.index + 1}`;
      const modeLabel = res.usedRotate180 ? "rotated 180° (rigid)" : axis === "x" ? "horizontally (X)" : "vertically (Y)";
      const unmirNote = res.unmirroredCount > 0 ? ` · cleared ${res.unmirroredCount} flipped flag${res.unmirroredCount === 1 ? "" : "s"}` : "";
      showNotice(
        `Mirrored ${scopeLabel} ${modeLabel} around exact center (${bounds.minGapMm.toFixed(2)}mm gap kept${unmirNote}).`,
        "ok",
      );
    },
    [activeEntry, canEditParts, activeSheetFrozen, settings.nestDirection, getSheetBounds, cncLockedInstanceKeys, commitPlacementsWithUndo, showNotice],
  );

  const handleLargestBottomLeft = useCallback(() => {
    if (!activeEntry || !canEditParts) return;
    if (activeSheetFrozen) {
      showNotice("This board is marked Cut (Frozen) — unmark and re-nest uncut parts to unlock.", "warn");
      return;
    }
    const res = buildLargestBottomLeftPatch(activeEntry.sheet, margin, settings.nestFrom, {
      lockedInstanceKeys: cncLockedInstanceKeys,
    });
    if (res.blockedByLockedCount > 0) {
      showNotice(`Cannot flip — ${res.blockedByLockedCount} part${res.blockedByLockedCount === 1 ? " is" : "s are"} locked in CNC Output.`, "warn");
      return;
    }
    if (!res.flipped) {
      showNotice(
        res.targetName
          ? `Largest part ("${res.targetName}") is already closest to Bottom-Left.`
          : "Largest part is already closest to Bottom-Left.",
        "ok",
      );
      return;
    }
    commitPlacementsWithUndo((prev) => ({ ...prev, ...res.patch }));
    const mode = res.rotate180
      ? "rotated 180° (rigid)"
      : [res.flipX ? "X" : "", res.flipY ? "Y" : ""].filter(Boolean).join("+");
    showNotice(`Placed largest part closest to Bottom-Left (${mode}, un-mirrored).`, "ok");
  }, [activeEntry, canEditParts, activeSheetFrozen, margin, settings.nestFrom, cncLockedInstanceKeys, commitPlacementsWithUndo, showNotice]);

  const handleGroupRotate = useCallback(() => {
    if (!activeEntry || !canEditParts || activeSelectionKeys.size < 2) return;
    if (activeSheetFrozen) {
      showNotice("This board is marked Cut (Frozen) — unmark to unlock.", "warn");
      return;
    }
    const res = buildGroupRotatePatch(activeEntry.sheet, activeSelectionKeys, {
      lockedInstanceKeys: cncLockedInstanceKeys,
    });
    if (res.count === 0) {
      showNotice(res.skippedLockedCount > 0 ? "Selected parts are locked in CNC Output." : "No movable parts selected.", "warn");
      return;
    }
    commitPlacementsWithUndo((prev) => ({ ...prev, ...res.patch }));
    const notes: string[] = [];
    if (res.skippedGrainCount > 0) notes.push(`${res.skippedGrainCount} grain-locked kept upright`);
    if (res.skippedLockedCount > 0) notes.push(`${res.skippedLockedCount} CNC-locked skipped`);
    showNotice(`Rotated ${res.count} parts 90°${notes.length ? ` (${notes.join(", ")})` : ""}.`, "ok");
  }, [activeEntry, canEditParts, activeSelectionKeys, activeSheetFrozen, cncLockedInstanceKeys, commitPlacementsWithUndo, showNotice]);

  const handleGroupAlign = useCallback(
    (edge: "left" | "right" | "top" | "bottom") => {
      if (!activeEntry || !canEditParts || activeSelectionKeys.size < 2) return;
      if (activeSheetFrozen) {
        showNotice("This board is marked Cut (Frozen) — unmark to unlock.", "warn");
        return;
      }
      const res = buildGroupAlignPatch(activeEntry.sheet, activeSelectionKeys, edge, {
        lockedInstanceKeys: cncLockedInstanceKeys,
      });
      if (res.count < 2) {
        showNotice("Need at least 2 unlocked parts to align.", "warn");
        return;
      }
      commitPlacementsWithUndo((prev) => ({ ...prev, ...res.patch }));
      showNotice(`Aligned ${res.count} parts to ${edge} edge.`, "ok");
    },
    [activeEntry, canEditParts, activeSelectionKeys, activeSheetFrozen, cncLockedInstanceKeys, commitPlacementsWithUndo, showNotice],
  );

  const handleResetSheet = useCallback(() => {
    if (!activeEntry || !canEditParts) return;
    if (activeSheetFrozen) {
      showNotice("This board is marked Cut (Frozen) — cannot reset.", "warn");
      return;
    }
    const sheetKeys = new Set(activeEntry.sheet.placed.map((p) => p.instanceKey).filter((k): k is string => Boolean(k)));
    const toClear: string[] = [];
    for (const [k, v] of Object.entries(safeManualPlacements)) {
      if (sheetKeys.has(k) && !v.removed && !v.unplaced && !cncLockedInstanceKeys.has(k)) {
        toClear.push(k);
      }
    }
    if (toClear.length === 0) {
      showNotice("Sheet is already at its nested layout (or all overrides are locked).", "ok");
      return;
    }
    commitPlacementsWithUndo((prev) => {
      const next = { ...prev };
      for (const k of toClear) delete next[k];
      return next;
    });
    showNotice(`Reset ${toClear.length} part${toClear.length === 1 ? "" : "s"} on Sheet #${activeEntry.sheet.index + 1}.`, "ok");
  }, [activeEntry, canEditParts, activeSheetFrozen, safeManualPlacements, cncLockedInstanceKeys, commitPlacementsWithUndo, showNotice]);

  const handleResetSelectedKeys = useCallback(
    (keys: ReadonlySet<string>) => {
      if (!activeEntry || !canEditParts || keys.size === 0) return;
      if (activeSheetFrozen) {
        showNotice("This board is marked Cut (Frozen) — cannot reset.", "warn");
        return;
      }
      const toClear = [...keys].filter((k) => safeManualPlacements[k] && !safeManualPlacements[k]!.removed && !cncLockedInstanceKeys.has(k));
      if (toClear.length === 0) {
        showNotice("Already at nested position (or locked in CNC Output).", "ok");
        return;
      }
      commitPlacementsWithUndo((prev) => {
        const next = { ...prev };
        for (const k of toClear) delete next[k];
        return next;
      });
      showNotice(`Reset ${toClear.length} part${toClear.length === 1 ? "" : "s"} to nested layout.`, "ok");
    },
    [activeEntry, canEditParts, activeSheetFrozen, safeManualPlacements, cncLockedInstanceKeys, commitPlacementsWithUndo, showNotice],
  );

  const handleRotateSelected = useCallback(
    (stepDeg: 90 | 180 = 90) => {
      if (!activeEntry || !selectedPlaced || !canEditParts) return;
      const { pp } = selectedPlaced;
      const key = pp.instanceKey!;
      if (activeSheetFrozen || isFrozenPlacedPartKey(cutState.frozenSheets, key)) {
        showNotice("This part is on a Cut (Frozen) sheet — unmark to unlock.", "warn");
        return;
      }
      if (cncLockedInstanceKeys.has(key)) {
        showNotice("Part is locked in CNC Output — unlock it there first.", "warn");
        return;
      }
      const curDeg = effectiveRotDeg(pp);
      const nextDeg = ((curDeg + stepDeg) % 360) as RotDeg;
      const nextDims = rotatedDims(pp.part.w, pp.part.h, nextDeg);
      const clampAxis = activeEntry.group.clampAxis ?? (settings.nestDirection === "Y" ? "Y" : "X");
      const bounds = getSheetBounds(activeEntry.sheet, clampAxis);
      const cx = pp.x + pp.w / 2;
      const cy = pp.y + pp.h / 2;
      const maxX = Math.max(bounds.minX, bounds.maxRight - nextDims.w);
      const maxY = Math.max(bounds.minY, bounds.maxTop - nextDims.h);
      const nx = roundMm2(Math.max(bounds.minX, Math.min(maxX, cx - nextDims.w / 2)));
      const ny = roundMm2(Math.max(bounds.minY, Math.min(maxY, cy - nextDims.h / 2)));
      const check = checkPartClearance(activeEntry.sheet, key, nx, ny, nextDims.w, nextDims.h, clampAxis);
      commitPlacementsWithUndo((prev) => ({
        ...prev,
        [key]: {
          ...(prev[key] ?? {}),
          sheetIndex: activeEntry.sheet.index,
          x: nx,
          y: ny,
          rotated: nextDeg === 90 || nextDeg === 270,
          rotDeg: nextDeg,
          mirrorX: Boolean(pp.mirrorX),
          mirrorY: Boolean(pp.mirrorY),
          unplaced: false,
        },
      }));
      showNotice(
        check.blocked
          ? `Rotated to ${nextDeg}° — check clearance (min gap ${bounds.minGapMm.toFixed(2)}mm).`
          : `Rotated part to ${nextDeg}°.`,
        check.blocked ? "warn" : "ok",
      );
    },
    [activeEntry, selectedPlaced, canEditParts, activeSheetFrozen, cutState.frozenSheets, cncLockedInstanceKeys, settings.nestDirection, getSheetBounds, checkPartClearance, commitPlacementsWithUndo, showNotice],
  );

  const handleCommitCoord = useCallback(
    (field: "blx" | "bly" | "brx" | "tly", raw: string) => {
      if (!activeEntry || !selectedPlaced || !canEditParts) return;
      const num = Number.parseFloat(raw);
      if (!Number.isFinite(num)) return;
      const { pp } = selectedPlaced;
      const key = pp.instanceKey!;
      if (activeSheetFrozen || isFrozenPlacedPartKey(cutState.frozenSheets, key)) {
        showNotice("This part is on a Cut (Frozen) sheet — unmark to unlock.", "warn");
        return;
      }
      if (cncLockedInstanceKeys.has(key)) {
        showNotice("Part is locked in CNC Output — unlock it there first.", "warn");
        return;
      }
      const clampAxis = activeEntry.group.clampAxis ?? (settings.nestDirection === "Y" ? "Y" : "X");
      const bounds = getSheetBounds(activeEntry.sheet, clampAxis);
      let nx = pp.x;
      let ny = pp.y;
      if (field === "blx") nx = num;
      else if (field === "bly") ny = num;
      else if (field === "brx") nx = bounds.maxRight - num - pp.w;
      else if (field === "tly") ny = bounds.maxTop - num - pp.h;
      nx = roundMm2(Math.max(bounds.minX, Math.min(Math.max(bounds.minX, bounds.maxRight - pp.w), nx)));
      ny = roundMm2(Math.max(bounds.minY, Math.min(Math.max(bounds.minY, bounds.maxTop - pp.h), ny)));
      if (Math.abs(nx - pp.x) < 0.005 && Math.abs(ny - pp.y) < 0.005) return;
      const check = checkPartClearance(activeEntry.sheet, key, nx, ny, pp.w, pp.h, clampAxis);
      const deg = effectiveRotDeg(pp);
      commitPlacementsWithUndo((prev) => ({
        ...prev,
        [key]: {
          ...(prev[key] ?? {}),
          sheetIndex: activeEntry.sheet.index,
          x: nx,
          y: ny,
          rotated: deg === 90 || deg === 270,
          rotDeg: deg,
          mirrorX: Boolean(pp.mirrorX),
          mirrorY: Boolean(pp.mirrorY),
          unplaced: false,
        },
      }));
      if (check.blocked) {
        showNotice(`Placed at X${nx} Y${ny} — check clearance (min gap ${bounds.minGapMm.toFixed(2)}mm).`, "warn");
      }
    },
    [activeEntry, selectedPlaced, canEditParts, activeSheetFrozen, cutState.frozenSheets, cncLockedInstanceKeys, settings.nestDirection, getSheetBounds, checkPartClearance, commitPlacementsWithUndo, showNotice],
  );

  const handlePullInside = useCallback(() => {
    if (!activeEntry || !canEditParts) return;
    if (activeSheetFrozen) {
      showNotice("This board is marked Cut (Frozen) — unmark to unlock.", "warn");
      return;
    }
    const clampAxis = activeEntry.group.clampAxis ?? (settings.nestDirection === "Y" ? "Y" : "X");
    const bounds = getSheetBounds(activeEntry.sheet, clampAxis);
    const targets = activeSelectionKeys.size > 0
      ? activeEntry.sheet.placed.filter((p) => p.instanceKey && activeSelectionKeys.has(p.instanceKey))
      : activeEntry.sheet.placed;
    if (!targets.length) return;
    let moved = 0;
    let skippedLocked = 0;
    const nextPatch: ManualSheetPlacementMap = {};
    for (const pp of targets) {
      const key = pp.instanceKey;
      if (!key) continue;
      if (cncLockedInstanceKeys.has(key)) {
        skippedLocked++;
        continue;
      }
      const maxX = roundMm2(Math.max(bounds.minX, bounds.maxRight - pp.w));
      const maxY = roundMm2(Math.max(bounds.minY, bounds.maxTop - pp.h));
      const nx = roundMm2(Math.max(bounds.minX, Math.min(maxX, pp.x)));
      const ny = roundMm2(Math.max(bounds.minY, Math.min(maxY, pp.y)));
      if (Math.abs(nx - pp.x) > 0.01 || Math.abs(ny - pp.y) > 0.01) {
        moved++;
        const deg = effectiveRotDeg(pp);
        nextPatch[key] = {
          ...(manualSheetPlacements[key] ?? {}),
          sheetIndex: activeEntry.sheet.index,
          x: nx,
          y: ny,
          rotated: deg === 90 || deg === 270,
          rotDeg: deg,
          mirrorX: Boolean(pp.mirrorX),
          mirrorY: Boolean(pp.mirrorY),
          unplaced: false,
        };
      }
    }
    const movedKeys = new Set(Object.keys(nextPatch));
    const workingPlaced = activeEntry.sheet.placed.map((p) => {
      const patchEntry = p.instanceKey ? nextPatch[p.instanceKey] : undefined;
      return patchEntry ? { ...p, x: patchEntry.x, y: patchEntry.y } : p;
    });
    const lockedIndices = new Set<number>();
    workingPlaced.forEach((p, idx) => {
      if (
        (p.instanceKey && isFrozenPlacedPartKey(cutState.frozenSheets, p.instanceKey)) ||
        (p.instanceKey && cncLockedInstanceKeys.has(p.instanceKey))
      ) {
        lockedIndices.add(idx);
      }
    });
    const cutBitDia = activeCutParams?.bitMm ?? Number(settings.bitDiameter || 4);
    const spaced = autoSpaceSheetPlacements(
      { ...activeEntry.sheet, placed: workingPlaced },
      {
        baseMargin: margin,
        bitDiameter: cutBitDia,
        clearance: activeGapMm,
        origin,
        clampAxis,
        lockedIndices,
        enforceSheetBounds: true,
      },
    );
    const spacedPatch: ManualSheetPlacementMap = {};
    if (spaced.movedCount > 0) {
      for (const idx of spaced.movedIndices) {
        const sp = spaced.placed[idx];
        if (!sp?.instanceKey) continue;
        const deg = effectiveRotDeg(sp);
        spacedPatch[sp.instanceKey] = {
          ...(manualSheetPlacements[sp.instanceKey] ?? {}),
          sheetIndex: activeEntry.sheet.index,
          x: sp.x,
          y: sp.y,
          rotated: deg === 90 || deg === 270,
          rotDeg: deg,
          mirrorX: Boolean(sp.mirrorX),
          mirrorY: Boolean(sp.mirrorY),
          unplaced: false,
        };
      }
    }
    const totalMoved = new Set([...movedKeys, ...Object.keys(spacedPatch)]).size;
    if (totalMoved === 0) {
      showNotice(skippedLocked > 0 ? "Skipped CNC-locked parts — already inside safe margins." : "Already inside safe sheet margins & spacing.", "ok");
      return;
    }
    commitPlacementsWithUndo((prev) => ({ ...prev, ...nextPatch, ...spacedPatch }));
    showNotice(
      `Pulled & spaced ${totalMoved} part${totalMoved === 1 ? "" : "s"} (≥${activeGapMm.toFixed(2)}mm gap)${skippedLocked ? ` · ${skippedLocked} locked skipped` : ""}.`,
      "ok",
    );
  }, [activeEntry, canEditParts, activeSheetFrozen, activeSelectionKeys, settings.nestDirection, settings.bitDiameter, getSheetBounds, cncLockedInstanceKeys, cutState.frozenSheets, activeCutParams, activeGapMm, margin, origin, manualSheetPlacements, commitPlacementsWithUndo, showNotice]);

  const handleChangeSheetCutBit = useCallback(
    (target: "auto" | 3 | 4 | 6) => {
      if (!activeEntry) return;
      if (activeSheetFrozen) {
        showNotice("This board is marked Cut (Frozen) — unmark before changing its cutter.", "warn");
        return;
      }
      const res = applyManualSheetCutBit(activeEntry.sheet, target, settings);
      if (!res.ok) {
        showNotice(res.reason ?? "Cannot switch cutter on this sheet.", "err");
        return;
      }
      const nextRawGroups = rawGroups.map((grp) =>
        grp.key !== activeEntry.group.key
          ? grp
          : {
              ...grp,
              sheets: grp.sheets.map((s) => (s.index === activeEntry.sheet.index ? res.sheet : s)),
            },
      );
      const movedKeys = new Set<string>();
      const prevByKey = new Map(activeEntry.sheet.placed.map((p) => [p.instanceKey, p]));
      for (const np of res.sheet.placed) {
        if (!np.instanceKey) continue;
        const pp = prevByKey.get(np.instanceKey);
        if (pp && (Math.abs(np.x - pp.x) > 0.01 || Math.abs(np.y - pp.y) > 0.01 || np.rotated !== pp.rotated)) {
          movedKeys.add(np.instanceKey);
        }
      }
      if (movedKeys.size > 0 && canEditParts) {
        commitPlacementsWithUndo((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const k of movedKeys) {
            if (k in next) {
              delete next[k];
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }
      persistRawGroups(nextRawGroups);
      const nextBit = res.sheet.recommendedCutBitMm ?? (target === "auto" ? resolveSheetCutParams(res.sheet, settings).bitMm : target);
      const toolTag = res.sheet.assignedCutToolNumber ? ` (T${res.sheet.assignedCutToolNumber})` : "";
      const modeTag = target === "auto" ? " (Auto)" : "";
      const spacingNote = movedKeys.size > 0 ? ` — spacing & margin adjusted for Ø${nextBit}mm` : "";
      showNotice(`Sheet #${activeEntry.sheet.index + 1} set to Ø${nextBit}mm${toolTag}${modeTag}${spacingNote}.`, "ok");
    },
    [activeEntry, activeSheetFrozen, settings, rawGroups, canEditParts, commitPlacementsWithUndo, persistRawGroups, showNotice],
  );

  const handleShiftSheet = useCallback(() => {
    if (!activeEntry || !canEditParts) return;
    if (activeSheetFrozen) {
      showNotice("This board is marked Cut (Frozen) — unmark to unlock.", "warn");
      return;
    }
    const { dx, dy, slack } = computeSafeWholeSheetShift(
      activeEntry.sheet,
      settings,
      NEST_SHIFT_HEADROOM_MM,
      NEST_SHIFT_HEADROOM_MM,
    );
    if (dx <= 0 && dy <= 0) {
      showNotice(`Sheet #${activeEntry.sheet.index + 1} is already at the ${slack.minEdge}mm safe edge — 0mm shift room left.`, "warn");
      return;
    }
    const patch: ManualSheetPlacementMap = {};
    let movedCount = 0;
    for (const p of activeEntry.sheet.placed) {
      if (!p.instanceKey || cncLockedInstanceKeys.has(p.instanceKey)) continue;
      const deg = effectiveRotDeg(p);
      patch[p.instanceKey] = {
        ...(manualSheetPlacements[p.instanceKey] ?? {}),
        sheetIndex: activeEntry.sheet.index,
        x: Math.floor((p.x + dx) * 100) / 100,
        y: Math.floor((p.y + dy) * 100) / 100,
        rotated: deg === 90 || deg === 270,
        rotDeg: deg,
        ...(p.mirrorX ? { mirrorX: true } : {}),
        ...(p.mirrorY ? { mirrorY: true } : {}),
      };
      movedCount += 1;
    }
    if (movedCount === 0) {
      showNotice(`No movable parts found on Sheet #${activeEntry.sheet.index + 1}.`, "warn");
      return;
    }
    commitPlacementsWithUndo((prev) => ({ ...prev, ...patch }));
    const partial = dx + 1e-4 < NEST_SHIFT_HEADROOM_MM || dy + 1e-4 < NEST_SHIFT_HEADROOM_MM;
    showNotice(
      `Shifted Sheet #${activeEntry.sheet.index + 1} by +${dx}mm X / +${dy}mm Y (${movedCount} parts).${partial ? " Clamped to safe limit." : ""}`,
      partial ? "warn" : "ok",
    );
  }, [activeEntry, canEditParts, activeSheetFrozen, settings, cncLockedInstanceKeys, manualSheetPlacements, commitPlacementsWithUndo, showNotice]);

  const handleFixDrawerGrooves = useCallback(() => {
    if (!activeEntry || !canEditParts) return;
    if (activeSheetFrozen) {
      showNotice("This board is marked Cut (Frozen) — unmark to fix drawer grooves.", "warn");
      return;
    }
    const { patch, fixedCount } = buildDrawerGrooveFixPatch(activeEntry.sheet, settings.nestFrom);
    if (fixedCount === 0) {
      showNotice("All drawer side grooves on this sheet already face visual top or right.", "ok");
      return;
    }
    commitPlacementsWithUndo((prev) => ({ ...prev, ...patch }));
    showNotice(`Flipped ${fixedCount} drawer side${fixedCount === 1 ? "" : "s"} 180° in place.`, "ok");
  }, [activeEntry, canEditParts, activeSheetFrozen, settings.nestFrom, commitPlacementsWithUndo, showNotice]);

  const handleToggleSheetCut = useCallback(() => {
    if (!activeEntry || !project || !setProject) return;
    const sk = sheetKeyOf(activeEntry.group.key, activeEntry.sheet.index);
    const nextCutState = toggleStagedCutSheet(cutState, sk);
    setProject({ ...project, cutSheets: nextCutState });
    const nowCut = isSheetKeyCut(nextCutState, sk);
    showNotice(
      nowCut
        ? `Marked Sheet #${activeEntry.sheet.index + 1} as Cut.`
        : `Unmarked Sheet #${activeEntry.sheet.index + 1} as Cut.`,
      "ok",
    );
  }, [activeEntry, project, setProject, cutState, showNotice]);

  const handleMovePartToSheet = useCallback(
    (targetSheetIdx: number, createOverflow = false) => {
      if (!activeEntry || !selectedPlaced || !canEditParts) return;
      const { pp } = selectedPlaced;
      const key = pp.instanceKey!;
      if (activeSheetFrozen || isFrozenPlacedPartKey(cutState.frozenSheets, key)) {
        showNotice("This part is on a Cut (Frozen) sheet — unmark to move.", "warn");
        return;
      }
      if (cncLockedInstanceKeys.has(key)) {
        showNotice("Part is locked in CNC Output — unlock it there first.", "warn");
        return;
      }
      if (isSheetFrozen(cutState, activeEntry.group.key, targetSheetIdx)) {
        showNotice(`Destination Sheet #${targetSheetIdx + 1} is Cut (Frozen).`, "warn");
        return;
      }
      const clampAxis = activeEntry.group.clampAxis ?? (settings.nestDirection === "Y" ? "Y" : "X");
      const existingTarget = activeEntry.group.sheets.find((s) => s.index === targetSheetIdx);
      const deg = effectiveRotDeg(pp);
      let nx = roundMm2(Math.max(0, activeGapMm));
      let ny = roundMm2(Math.max(0, activeGapMm));
      let usedFallback = false;
      if (existingTarget) {
        const slot = findFirstClearPlacementOnSheet(existingTarget, pp.w, pp.h, settings, key, clampAxis);
        if (slot) {
          nx = slot.x;
          ny = slot.y;
        } else {
          usedFallback = true;
        }
      } else {
        const margins = nestSheetEdgeMargins(margin, activeGapMm, origin, clampAxis);
        nx = roundMm2(Math.max(0, margins.left - margin));
        ny = roundMm2(Math.max(0, margins.bottom - margin));
      }

      commitPlacementsWithUndo((prev) => ({
        ...prev,
        [key]: {
          ...(prev[key] ?? {}),
          sheetIndex: targetSheetIdx,
          x: nx,
          y: ny,
          rotated: deg === 90 || deg === 270,
          rotDeg: deg,
          mirrorX: Boolean(pp.mirrorX),
          mirrorY: Boolean(pp.mirrorY),
          unplaced: false,
        },
      }));
      if (createOverflow) {
        showNotice(`Moved "${pp.part.name}" to new overflow sheet #${targetSheetIdx + 1}.`, "ok");
      } else if (usedFallback) {
        showNotice(`Moved to Sheet #${targetSheetIdx + 1} — adjust position to clear overlap.`, "warn");
      } else {
        showNotice(`Moved "${pp.part.name}" to Sheet #${targetSheetIdx + 1}.`, "ok");
      }
      const targetFlat = entries.find((e) => e.group.key === activeEntry.group.key && e.sheet.index === targetSheetIdx);
      if (targetFlat) {
        setActiveFlatIndex(targetFlat.flatIndex);
        setSelectedPartKey(key);
        setSelectedGroupKeys(new Set());
      } else if (createOverflow) {
        const groupLast = entries.filter((e) => e.group.key === activeEntry.group.key).pop();
        if (groupLast) setActiveFlatIndex(groupLast.flatIndex + 1);
        setSelectedPartKey(key);
        setSelectedGroupKeys(new Set());
      }
    },
    [activeEntry, selectedPlaced, canEditParts, activeSheetFrozen, cutState, cncLockedInstanceKeys, settings, activeGapMm, margin, origin, commitPlacementsWithUndo, entries, showNotice],
  );

  const handleRemoveSelectedToTray = useCallback(() => {
    if (!activeEntry || !selectedPlaced || !canEditParts) return;
    const { pp } = selectedPlaced;
    const key = pp.instanceKey!;
    if (activeSheetFrozen || isFrozenPlacedPartKey(cutState.frozenSheets, key)) {
      showNotice("This part is on a Cut (Frozen) sheet — unmark to remove.", "warn");
      return;
    }
    if (cncLockedInstanceKeys.has(key)) {
      showNotice("Part is locked in CNC Output — unlock it there first.", "warn");
      return;
    }
    const deg = effectiveRotDeg(pp);
    const isSpare = isSpareToeKickPart(pp.part);
    commitPlacementsWithUndo((prev) => ({
      ...prev,
      [key]: {
        ...(prev[key] ?? {}),
        sheetIndex: activeEntry.sheet.index,
        x: pp.x,
        y: pp.y,
        rotated: deg === 90 || deg === 270,
        rotDeg: deg,
        mirrorX: Boolean(pp.mirrorX),
        mirrorY: Boolean(pp.mirrorY),
        ...(isSpare ? { removed: true } : { unplaced: true }),
      },
    }));
    clearPartSelection();
    if (!isSpare) {
      setTrayOpen(true);
      showNotice(`Removed "${pp.part.name}" to Unplaced tray.`, "ok");
    } else {
      showNotice(`Deleted bonus spare strip "${pp.part.name}".`, "ok");
    }
  }, [activeEntry, selectedPlaced, canEditParts, activeSheetFrozen, cutState.frozenSheets, cncLockedInstanceKeys, commitPlacementsWithUndo, clearPartSelection, showNotice]);

  const handlePlaceUnplacedOnCurrentSheet = useCallback(
    (item: UnplacedItem) => {
      if (!activeEntry || !canEditParts) return;
      if (item.groupKey !== activeEntry.group.key) {
        showNotice(`Switch to ${item.matTitle} ${item.thickness}mm to place this part.`, "warn");
        return;
      }
      const clampAxis = activeEntry.group.clampAxis ?? (settings.nestDirection === "Y" ? "Y" : "X");
      let deg: RotDeg = item.origRotDeg;
      let dims = rotatedDims(item.w, item.h, deg);
      let slot = findFirstClearPlacementOnSheet(activeEntry.sheet, dims.w, dims.h, settings, item.instanceKey, clampAxis);
      if (!slot) {
        const altDeg: RotDeg = deg === 90 || deg === 270 ? 0 : 90;
        const altDims = rotatedDims(item.w, item.h, altDeg);
        const altSlot = findFirstClearPlacementOnSheet(activeEntry.sheet, altDims.w, altDims.h, settings, item.instanceKey, clampAxis);
        if (altSlot) {
          deg = altDeg;
          dims = altDims;
          slot = altSlot;
        }
      }
      if (!slot) {
        showNotice(`No clear space on Sheet #${activeEntry.sheet.index + 1} for "${item.name}". Move parts or use an overflow sheet.`, "warn");
        return;
      }
      commitPlacementsWithUndo((prev) => ({
        ...prev,
        [item.instanceKey]: {
          sheetIndex: activeEntry.sheet.index,
          x: slot!.x,
          y: slot!.y,
          rotated: deg === 90 || deg === 270,
          rotDeg: deg,
          unplaced: false,
        },
      }));
      setEditorMode("move");
      setClampAddMode(false);
      setSelectedPartKey(item.instanceKey);
      showNotice(`Placed "${item.name}" on Sheet #${activeEntry.sheet.index + 1}.`, "ok");
    },
    [activeEntry, canEditParts, settings, commitPlacementsWithUndo, showNotice],
  );

  const handleRestoreAllUnplaced = useCallback(() => {
    if (!unplacedItems.length || !canEditParts) return;
    commitPlacementsWithUndo((prev) => {
      const next = { ...prev };
      for (const item of unplacedItems) {
        delete next[item.instanceKey];
      }
      return next;
    });
    showNotice(`Restored ${unplacedItems.length} part${unplacedItems.length === 1 ? "" : "s"} to original sheets.`, "ok");
  }, [unplacedItems, canEditParts, commitPlacementsWithUndo, showNotice]);

  const groupUnplacedItems = useMemo(() => {
    const out: Array<{ groupKey: string; matTitle: string; thickness: number; indexInGroup: number; item: UnplacedPart }> = [];
    for (const g of rawGroups) {
      const matTitle = MATERIAL_LABEL[g.material] ?? g.material;
      (g.unplacedParts ?? []).forEach((u, idx) => {
        out.push({ groupKey: g.key, matTitle, thickness: g.thickness, indexInGroup: idx, item: u });
      });
    }
    return out;
  }, [rawGroups]);

  const totalUnplacedCount = unplacedItems.length + groupUnplacedItems.length;

  const handleRenestSingleSheet = useCallback(
    (entry: SheetEntry) => {
      if (!canEditParts) return;
      if (isSheetFrozen(cutState, entry.group.key, entry.sheet.index)) {
        showNotice(`Sheet #${entry.sheet.index + 1} is frozen and cannot be re-nested.`, "warn");
        return;
      }
      const rawG = rawGroups.find((g) => g.key === entry.group.key);
      if (!rawG) return;
      const seedKey = `${entry.group.key}#${entry.sheet.index}`;
      const nextSeed = (sheetVariantSeedRef.current.get(seedKey) ?? 0) + 1;
      sheetVariantSeedRef.current.set(seedKey, nextSeed);

      const res = renestSingleSheetInGroup(entry.group, entry.sheet.index, settings, nextSeed);
      const clearedKeys = new Set<string>();
      for (const sh of res.group.sheets) {
        if (sh.index === entry.sheet.index || sh.index >= rawG.sheets.length) {
          for (const pp of sh.placed) {
            if (pp.instanceKey && !cncLockedInstanceKeys.has(pp.instanceKey)) clearedKeys.add(pp.instanceKey);
          }
        }
      }
      // Also clear stale manual moves for parts that used to live on this sheet
      for (const pp of entry.sheet.placed) {
        if (pp.instanceKey && !cncLockedInstanceKeys.has(pp.instanceKey)) clearedKeys.add(pp.instanceKey);
      }

      const nextRawGroups = rawGroups.map((g) => {
        if (g.key !== entry.group.key) return g;
        const mergedSheets = [...g.sheets];
        const targetSheet = res.group.sheets[entry.sheet.index];
        if (targetSheet) {
          mergedSheets[entry.sheet.index] = { ...targetSheet, index: entry.sheet.index, key: g.key };
        }
        for (let si = g.sheets.length; si < res.group.sheets.length; si++) {
          mergedSheets.push({ ...res.group.sheets[si], index: mergedSheets.length, key: g.key });
        }
        const totalArea = mergedSheets.reduce((sum, s) => sum + s.usedArea, 0);
        const partCount = mergedSheets.reduce((sum, s) => sum + s.placed.length, 0);
        const avgUtil = mergedSheets.length ? mergedSheets.reduce((sum, s) => sum + s.util, 0) / mergedSheets.length : 0;
        return {
          ...g,
          sheets: mergedSheets,
          totalArea,
          partCount,
          avgUtil,
          unplacedParts: res.group.unplacedParts,
          unplaced: res.group.unplacedParts.length,
        };
      });

      if (clearedKeys.size > 0) {
        commitPlacementsWithUndo((prev) => {
          const next: ManualSheetPlacementMap = {};
          for (const [k, v] of Object.entries(prev)) {
            if (clearedKeys.has(k)) continue;
            next[k] = v;
          }
          return next;
        });
      }
      persistRawGroups(nextRawGroups);
      clearPartSelection();
      const overflowAdded = Math.max(0, res.group.sheets.length - rawG.sheets.length);
      showNotice(
        `Re-nested Sheet #${entry.sheet.index + 1} (layout ${res.variantIndex + 1}/${res.variantCount}) — all other sheets kept unchanged.${overflowAdded > 0 ? ` Added ${overflowAdded} overflow sheet${overflowAdded === 1 ? "" : "s"}.` : ""}`,
        overflowAdded > 0 ? "warn" : "ok",
      );
    },
    [canEditParts, cutState, rawGroups, settings, cncLockedInstanceKeys, commitPlacementsWithUndo, persistRawGroups, clearPartSelection, showNotice],
  );

  const handleDeleteSheetToUnplaced = useCallback(
    (entry: SheetEntry) => {
      if (!canEditParts) return;
      if (isSheetFrozen(cutState, entry.group.key, entry.sheet.index)) {
        showNotice(`Sheet #${entry.sheet.index + 1} is frozen and cannot be deleted.`, "warn");
        return;
      }
      const res = deleteSheetToUnplacedInGroup(entry.group, entry.sheet.index);
      const deletedKeys = new Set<string>();
      for (const pp of entry.sheet.placed) {
        if (pp.instanceKey) deletedKeys.add(pp.instanceKey);
      }
      const remainingKeys = new Set<string>();
      for (const sh of res.group.sheets) {
        for (const pp of sh.placed) {
          if (pp.instanceKey) remainingKeys.add(pp.instanceKey);
        }
      }

      const nextRawGroups = rawGroups.map((g) => {
        if (g.key !== entry.group.key) return g;
        const nextRawSheets = g.sheets
          .filter((_, idx) => idx !== entry.sheet.index)
          .map((s, idx) => {
            const filteredPlaced = s.placed.filter((p) => !p.instanceKey || !deletedKeys.has(p.instanceKey));
            if (filteredPlaced.length === s.placed.length) return { ...s, index: idx, key: g.key };
            const usedArea = filteredPlaced.reduce((sum, p) => sum + p.w * p.h, 0);
            return {
              ...s,
              index: idx,
              key: g.key,
              placed: filteredPlaced,
              usedArea,
              util: usedArea / Math.max(1, s.sheetW * s.sheetH),
            };
          });
        const totalArea = nextRawSheets.reduce((sum, s) => sum + s.placed.reduce((sa, p) => sa + p.w * p.h, 0), 0);
        const partCount = nextRawSheets.reduce((sum, s) => sum + s.placed.length, 0);
        const avgUtil = nextRawSheets.length ? nextRawSheets.reduce((sum, s) => sum + s.util, 0) / nextRawSheets.length : 0;
        return {
          ...g,
          sheets: nextRawSheets,
          totalArea,
          partCount,
          avgUtil,
          unplacedParts: res.group.unplacedParts,
          unplaced: res.group.unplacedParts.length,
        };
      });

      commitPlacementsWithUndo((prev) => {
        let changed = false;
        const next: ManualSheetPlacementMap = {};
        for (const [k, v] of Object.entries(prev)) {
          if (deletedKeys.has(k) && !cncLockedInstanceKeys.has(k)) {
            changed = true;
            continue;
          }
          if (remainingKeys.has(k) && typeof v.sheetIndex === "number" && v.sheetIndex > entry.sheet.index) {
            next[k] = { ...v, sheetIndex: v.sheetIndex - 1 };
            changed = true;
          } else {
            next[k] = v;
          }
        }
        return changed ? next : prev;
      });
      persistRawGroups(nextRawGroups);
      clearPartSelection();
      setTrayOpen(true);
      if (activeFlatIndex >= Math.max(0, entries.length - 1)) {
        setActiveFlatIndex(Math.max(0, entries.length - 2));
      }
      showNotice(
        `Deleted Sheet #${entry.sheet.index + 1} — returned ${res.returnedCount} part${res.returnedCount === 1 ? "" : "s"} to Unplaced tray${res.droppedSpareCount > 0 ? ` (${res.droppedSpareCount} spare strip${res.droppedSpareCount === 1 ? "" : "s"} cleared)` : ""}.`,
        "ok",
      );
    },
    [canEditParts, cutState, rawGroups, cncLockedInstanceKeys, commitPlacementsWithUndo, persistRawGroups, clearPartSelection, activeFlatIndex, entries.length, showNotice],
  );

  const handleInsertGroupUnplaced = useCallback(
    (targetGroupKey?: string, singleIndex?: number) => {
      let totalFitted = 0;
      let totalNewPlaced = 0;
      let totalNewSheets = 0;
      let totalStillUnplaced = 0;
      let totalDeferredKicks = 0;
      let totalBlockedKicks = 0;
      const clearedKeys = new Set<string>();

      const nextRawGroups = rawGroups.map((rawG) => {
        if (targetGroupKey && rawG.key !== targetGroupKey) return rawG;
        const liveG = liveGroups.find((g) => g.key === rawG.key) ?? rawG;
        const hasActionable = (liveG.unplacedParts ?? []).some(
          (u, idx) => Boolean(u.part) && (singleIndex === undefined || idx === singleIndex),
        );
        if (!hasActionable) return rawG;

        const beforeCounts = liveG.sheets.map((s) => s.placed.length);
        const res = insertUnplacedPartsIntoGroup(
          liveG,
          settings,
          singleIndex !== undefined ? [singleIndex] : undefined,
        );
        totalFitted += res.fittedExistingCount;
        totalNewPlaced += res.placedNewSheetCount;
        totalNewSheets += res.newSheetsAdded;
        totalStillUnplaced += res.stillUnplacedCount;
        totalDeferredKicks += res.deferredKickCount ?? 0;
        totalBlockedKicks += res.blockedKickCount ?? 0;

        const mergedSheets: Sheet[] = [];
        for (let si = 0; si < rawG.sheets.length; si++) {
          const resSheet = res.group.sheets[si];
          const rawSheet = rawG.sheets[si];
          if (!resSheet) {
            mergedSheets.push(rawSheet);
            continue;
          }
          const added = resSheet.placed.slice(beforeCounts[si] ?? 0);
          if (added.length === 0) {
            mergedSheets.push(rawSheet);
            continue;
          }
          for (const a of added) {
            if (a.instanceKey && !cncLockedInstanceKeys.has(a.instanceKey)) clearedKeys.add(a.instanceKey);
          }
          const placed = [...rawSheet.placed, ...added];
          const usedArea = placed.reduce((sum, p) => sum + p.w * p.h, 0);
          mergedSheets.push({
            ...rawSheet,
            placed,
            offcuts: resSheet.offcuts,
            usedArea,
            util: usedArea / Math.max(1, rawSheet.sheetW * rawSheet.sheetH),
            recommendedCutBitMm: resSheet.recommendedCutBitMm ?? rawSheet.recommendedCutBitMm,
            effectiveGapMm: resSheet.effectiveGapMm ?? rawSheet.effectiveGapMm,
            effectiveMarginMm: resSheet.effectiveMarginMm ?? rawSheet.effectiveMarginMm,
            bitDecisionReason: resSheet.bitDecisionReason ?? rawSheet.bitDecisionReason,
          });
        }
        for (let si = rawG.sheets.length; si < res.group.sheets.length; si++) {
          const ns = res.group.sheets[si];
          for (const pp of ns.placed) {
            if (pp.instanceKey && !cncLockedInstanceKeys.has(pp.instanceKey)) clearedKeys.add(pp.instanceKey);
          }
          mergedSheets.push({ ...ns, index: mergedSheets.length, key: rawG.key });
        }
        const totalArea = mergedSheets.reduce((sum, s) => sum + s.usedArea, 0);
        const partCount = mergedSheets.reduce((sum, s) => sum + s.placed.length, 0);
        const avgUtil = mergedSheets.length ? mergedSheets.reduce((sum, s) => sum + s.util, 0) / mergedSheets.length : 0;
        return {
          ...rawG,
          sheets: mergedSheets,
          totalArea,
          partCount,
          avgUtil,
          unplacedParts: res.group.unplacedParts,
          unplaced: res.group.unplacedParts.length,
          deferredParts: res.group.deferredParts,
          kickCapSheetsSaved: res.group.kickCapSheetsSaved,
        };
      });

      if (totalFitted + totalNewPlaced === 0 && totalStillUnplaced === 0 && totalDeferredKicks === 0 && totalBlockedKicks === 0) {
        showNotice("No returned unplaced parts available to insert.", "warn");
        return;
      }

      if (clearedKeys.size > 0) {
        commitPlacementsWithUndo((prev) => {
          const next: ManualSheetPlacementMap = {};
          for (const [k, v] of Object.entries(prev)) {
            if (clearedKeys.has(k)) continue;
            next[k] = v;
          }
          return next;
        });
      }
      persistRawGroups(nextRawGroups);

      const summaryBits: string[] = [];
      if (totalFitted > 0) summaryBits.push(`${totalFitted} into open space on existing sheets`);
      if (totalNewPlaced > 0) summaryBits.push(`${totalNewPlaced} onto ${totalNewSheets} new sheet${totalNewSheets === 1 ? "" : "s"}`);
      const summary = summaryBits.length > 0 ? `Added ${summaryBits.join(", ")}` : "Could not insert unplaced parts";
      const extraBits: string[] = [];
      if (totalDeferredKicks > 0) extraBits.push(`${totalDeferredKicks} toe kick${totalDeferredKicks === 1 ? "" : "s"} moved to Skipped Toe Kicks`);
      if (totalBlockedKicks > 0) extraBits.push(`${totalBlockedKicks} toe kick${totalBlockedKicks === 1 ? "" : "s"} skipped (Toe Kicks OFF)`);
      if (totalStillUnplaced > 0) extraBits.push(`${totalStillUnplaced} still unplaced`);
      const suffix = extraBits.length > 0 ? ` · ${extraBits.join(" · ")}.` : " — existing sheets unchanged.";
      showNotice(`${summary}${suffix}`, totalFitted + totalNewPlaced > 0 ? "ok" : "warn");
    },
    [rawGroups, liveGroups, settings, cncLockedInstanceKeys, commitPlacementsWithUndo, persistRawGroups, showNotice],
  );

  // Keep numeric coordinate drafts synced with the selected part position.
  useEffect(() => {
    if (!activeEntry || !selectedPlaced) return;
    const clampAxis = activeEntry.group.clampAxis ?? (settings.nestDirection === "Y" ? "Y" : "X");
    const bounds = getSheetBounds(activeEntry.sheet, clampAxis);
    const { pp } = selectedPlaced;
    setCoordDrafts({
      blx: String(roundMm2(pp.x)),
      bly: String(roundMm2(pp.y)),
      brx: String(roundMm2(bounds.maxRight - (pp.x + pp.w))),
      tly: String(roundMm2(bounds.maxTop - (pp.y + pp.h))),
    });
  }, [activeEntry, selectedPlaced, settings.nestDirection, getSheetBounds]);

  // Keyboard shortcuts: sticky Add-Hole stays ON across ArrowLeft / ArrowRight sheet navigation.
  // In Move & Mirror mode, arrows step selected part(s) by exact sheet gap along the visual nestFrom direction.
  useEffect(() => {
    if (viewLayout !== "sheet" || !activeEntry) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const inInput = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
      if (inInput) return;
      if (e.key === "Escape") {
        if (startPointMode) {
          setStartPointMode(false);
          setStartEdgeHover(null);
        } else if (clampAddMode) setClampAddMode(false);
        else if (activeSelectionKeys.size > 0) clearPartSelection();
        return;
      }
      if (!undoRedo && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        if (e.shiftKey) {
          if (redoStack.length > 0) {
            e.preventDefault();
            handleRedo();
          }
        } else if (undoStack.length > 0) {
          e.preventDefault();
          handleUndo();
        }
        return;
      }
      if (!undoRedo && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") {
        if (redoStack.length > 0) {
          e.preventDefault();
          handleRedo();
        }
        return;
      }
      if (editorMode === "move" && activeSelectionKeys.size > 0) {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          const stepMm = resolveArrowStepMm(nudgeStepMode, activeGapMm, {
            shiftKey: e.shiftKey,
            altKey: e.altKey,
          });
          const { dx, dy } = visualArrowToCanonDelta(e.key, stepMm, settings.nestFrom);
          handleExactGapNudge(activeSelectionKeys, dx, dy);
          return;
        }
        if (e.key.toLowerCase() === "r") {
          e.preventDefault();
          if (activeSelectionKeys.size > 1) handleGroupRotate();
          else handleRotateSelected(90);
          return;
        }
        if ((e.key === "Delete" || e.key === "Backspace") && activeSelectionKeys.size === 1) {
          e.preventDefault();
          handleRemoveSelectedToTray();
          return;
        }
      }
      // Never switch sheets with ArrowLeft/ArrowRight while a part or group is selected in Move mode.
      const allowArrowSheetNav = !(editorMode === "move" && activeSelectionKeys.size > 0);
      if (((allowArrowSheetNav && e.key === "ArrowLeft") || e.key === "[") && activeEntry.flatIndex > 0) {
        e.preventDefault();
        navigateSheet(-1);
      } else if (((allowArrowSheetNav && e.key === "ArrowRight") || e.key === "]") && activeEntry.flatIndex < entries.length - 1) {
        e.preventDefault();
        navigateSheet(1);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [
    viewLayout,
    activeEntry,
    clampAddMode,
    startPointMode,
    activeSelectionKeys,
    editorMode,
    nudgeStepMode,
    activeGapMm,
    settings.nestFrom,
    entries.length,
    undoStack.length,
    redoStack.length,
    clearPartSelection,
    navigateSheet,
    handleUndo,
    handleRedo,
    handleExactGapNudge,
    handleGroupRotate,
    handleRotateSelected,
    handleRemoveSelectedToTray,
  ]);

  useEffect(() => {
    if (viewLayout !== "sheet" || !activeEntry) return;
    const el = zoomViewportRef.current;
    if (!el) return;
    const measure = () => {
      setFitBox({
        w: Math.max(240, el.clientWidth - 28),
        h: Math.max(220, el.clientHeight - 28),
      });
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener("resize", measure);
    const onWheel = (e: WheelEvent) => {
      if (e.shiftKey) return; // Allow Shift+wheel native horizontal scrolling
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
      applyZoomAnchored(zoomRef.current * factor, e.clientX, e.clientY);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      e.preventDefault();
      setSpacePanHeld(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePanHeld(false);
    };
    const onBlur = () => setSpacePanHeld(false);
    el.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
      el.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [viewLayout, activeEntry, trayOpen, editorMode, applyZoomAnchored]);

  const clientToCanon = (svg: SVGSVGElement | null, entry: SheetEntry, clientX: number, clientY: number) => {
    if (!svg) return null;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const svgPt = pt.matrixTransform(ctm.inverse());
    const SW = entry.sheet.sheetW;
    const SH = entry.sheet.sheetH;
    const p = mirrorPoint(svgPt.x, svgPt.y, SW, SH, settings.nestFrom);
    return { x: roundMm2(p.x), y: roundMm2(p.y) };
  };

  const clientDeltaToCanon = (svg: SVGSVGElement | null, dxClient: number, dyClient: number) => {
    if (!svg) return { dx: 0, dy: 0 };
    const ctm = svg.getScreenCTM();
    if (!ctm) return { dx: 0, dy: 0 };
    const inv = ctm.inverse();
    const dxSvg = dxClient * inv.a + dyClient * inv.c;
    const dySvg = dxClient * inv.b + dyClient * inv.d;
    return mirrorDelta(dxSvg, dySvg, settings.nestFrom);
  };

  const sheetsWithHoles = entries.filter((e) => e.holes.length > 0).length;
  const totalWarnSheets = entries.filter((e) => e.warnCount > 0).length;
  const activeClampAxis: "X" | "Y" =
    activeEntry?.group.clampAxis ?? (settings.nestDirection === "Y" ? "Y" : "X");

  if (entries.length === 0) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-slate-50/70 dark:bg-ink-950">
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-ink-900 px-4 py-3">
          <div className="flex items-center gap-2">
            <Crosshair size={15} className="text-sky-600 dark:text-sky-400 shrink-0" />
            <h1 className="font-display text-[15px] font-semibold text-ink-100">Sheet Prep</h1>
          </div>
          <div className="flex items-center gap-2">
            <Btn size="sm" variant="default" onClick={onGoToNesting}>
              <ArrowLeft size={12} /> Sheet Nesting
            </Btn>
            <Btn size="sm" variant="ok" onClick={onGoToCnc}>
              CNC Output <ArrowRight size={12} />
            </Btn>
          </div>
        </div>
        <div className="flex flex-1 min-h-0 overflow-hidden">
          <div className="flex-1 flex items-center justify-center p-6">
            <div className="max-w-md rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-ink-900 p-8 text-center">
              <Crosshair size={28} className="mx-auto mb-3 text-ink-400" />
              <h2 className="text-[15px] font-semibold text-ink-100">No Nested Sheets Yet</h2>
              <p className="mt-1.5 text-[12.5px] text-ink-400">
                {groupUnplacedItems.length > 0
                  ? `All sheets were deleted — ${groupUnplacedItems.length} returned part${groupUnplacedItems.length === 1 ? "" : "s"} are waiting in Unplaced.`
                  : "Run Sheet Nesting first to review sheets one by one, move or re-nest parts by hand, and place clamp holes before CNC Output."}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {groupUnplacedItems.length > 0 && canEditParts && (
                  <Btn variant="default" onClick={() => handleInsertGroupUnplaced()}>
                    <Plus size={13} /> Add All to Nest
                  </Btn>
                )}
                <Btn variant="ok" onClick={onGoToNesting}>
                  Go to Sheet Nesting
                </Btn>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={
        standaloneExpanded
          ? "fixed inset-0 z-40 flex h-screen w-screen flex-col bg-slate-50 dark:bg-ink-950"
          : "flex h-full min-h-0 flex-col bg-slate-50/70 dark:bg-ink-950"
      }
    >
      {/* PRIMARY HEADER & SHEET NAVIGATION BAR */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-ink-900 px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {viewLayout === "sheet" && activeEntry ? (
            <>
              <div className="inline-flex items-center rounded-[4px] border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => navigateSheet(-1)}
                  disabled={activeEntry.flatIndex <= 0}
                  className="flex h-6 w-6 items-center justify-center rounded-[3px] text-ink-200 hover:bg-white dark:hover:bg-white/[0.1] disabled:opacity-35 cursor-pointer disabled:cursor-default"
                  aria-label="Previous sheet"
                  title="Previous sheet (Left Arrow)"
                >
                  <ArrowLeft size={13} />
                </button>
                <select
                  aria-label="Select sheet"
                  value={activeEntry.flatIndex}
                  onChange={(e) => jumpToSheet(Number(e.target.value))}
                  className="h-6 bg-transparent px-1.5 font-mono text-[11px] font-semibold tabular-nums text-ink-100 outline-none cursor-pointer"
                >
                  {entries.map((e) => (
                    <option key={e.clampKey} value={e.flatIndex} className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100">
                      Sheet {e.flatIndex + 1}/{entries.length} · {e.matTitle} {e.sheet.thickness}mm #{e.sheet.index + 1}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => navigateSheet(1)}
                  disabled={activeEntry.flatIndex >= entries.length - 1}
                  className="flex h-6 w-6 items-center justify-center rounded-[3px] text-ink-200 hover:bg-white dark:hover:bg-white/[0.1] disabled:opacity-35 cursor-pointer disabled:cursor-default"
                  aria-label="Next sheet"
                  title="Next sheet (Right Arrow)"
                >
                  <ArrowRight size={13} />
                </button>
              </div>
              <span className="text-[12px] font-mono tabular-nums text-ink-300 whitespace-nowrap">
                <strong className="font-sans font-semibold text-ink-100">{activeEntry.label}</strong>
                {" · "}
                {activeEntry.sheet.sheetW}×{activeEntry.sheet.sheetH}mm
                {" · "}
                {activeEntry.sheet.placed.length} part{activeEntry.sheet.placed.length === 1 ? "" : "s"}
                {" · "}
                {activeEntry.holes.length} hole{activeEntry.holes.length === 1 ? "" : "s"}
              </span>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <Crosshair size={14} className="text-sky-600 dark:text-sky-400 shrink-0" />
              <h1 className="font-display text-[14px] font-semibold text-ink-100 whitespace-nowrap">Sheet Prep</h1>
              <span className="font-mono text-[11px] tabular-nums text-ink-400 whitespace-nowrap">
                {entries.length} sheets · {sheetsWithHoles} with holes
                {totalWarnSheets > 0 ? ` · ${totalWarnSheets} warning${totalWarnSheets === 1 ? "" : "s"}` : ""}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Segmented Mode Toggle */}
          <div
            role="tablist"
            aria-label="Sheet editor mode"
            className="inline-flex items-center rounded-[4px] border border-slate-200 dark:border-white/15 bg-slate-100/80 dark:bg-white/[0.04] p-0.5 shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={editorMode === "move"}
              onClick={() => {
                setViewLayout("sheet");
                handleSwitchMode("move");
              }}
              className={`inline-flex items-center gap-1 rounded-[3px] px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                editorMode === "move"
                  ? "bg-white dark:bg-sky-500/20 text-sky-800 dark:text-sky-200 shadow-sm"
                  : "text-ink-300 hover:text-ink-100"
              }`}
            >
              <Move size={12} /> Move &amp; Mirror
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={editorMode === "clamps"}
              onClick={() => {
                setViewLayout("sheet");
                handleSwitchMode("clamps");
              }}
              className={`inline-flex items-center gap-1 rounded-[3px] px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                editorMode === "clamps"
                  ? "bg-white dark:bg-sky-500/20 text-sky-800 dark:text-sky-200 shadow-sm"
                  : "text-ink-300 hover:text-ink-100"
              }`}
            >
              <Crosshair size={12} /> Clamp Holes
            </button>
          </div>

          <button
            type="button"
            aria-expanded={trayOpen}
            onClick={() => setTrayOpen((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-[4px] border px-2 py-1 text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
              totalUnplacedCount > 0
                ? "border-amber-500/50 bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
                : trayOpen
                  ? "border-sky-500/45 bg-sky-50 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200"
                  : "border-slate-200 dark:border-white/15 bg-white dark:bg-white/[0.04] text-ink-200 hover:bg-slate-50 dark:hover:bg-white/[0.08]"
            }`}
            title={trayOpen ? "Fold Unplaced Parts tray" : "Unfold Unplaced Parts tray"}
          >
            <Inbox size={12} /> Unplaced <span className="font-mono tabular-nums">({totalUnplacedCount})</span>
          </button>

          <button
            type="button"
            onClick={() => setViewLayout((v) => (v === "sheet" ? "grid" : "sheet"))}
            className="inline-flex items-center gap-1 rounded-[4px] border border-slate-200 dark:border-white/15 bg-white dark:bg-white/[0.04] px-2 py-1 text-[11px] font-medium text-ink-200 hover:bg-slate-50 dark:hover:bg-white/[0.08] whitespace-nowrap cursor-pointer"
            title={viewLayout === "sheet" ? "View all sheets grid" : "Return to sheet-by-sheet view"}
          >
            {viewLayout === "sheet" ? <Grid size={12} /> : <Maximize2 size={12} />}
            {viewLayout === "sheet" ? "All Sheets" : "Sheet View"}
          </button>

          <span className="mx-0.5 h-5 w-px bg-slate-200 dark:bg-white/[0.12] hidden sm:inline-block" />

          {isNestOutOfDate && (
            <button
              type="button"
              onClick={onGoToNesting}
              title="Parts or nesting settings changed since this layout was saved — open Nesting to explicitly Re-nest (never auto re-nests)"
              className="inline-flex items-center gap-1 rounded-[4px] border border-amber-400/50 bg-amber-500/10 px-2 py-1 text-[10.5px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 whitespace-nowrap cursor-pointer"
            >
              <AlertTriangle size={11} /> Layout out of date
            </button>
          )}
          <Btn size="sm" variant="default" onClick={onGoToNesting} className="whitespace-nowrap">
            <ArrowLeft size={12} /> {t("clamps.nesting")}
          </Btn>
          <Btn size="sm" variant="ok" onClick={onGoToCnc} className="whitespace-nowrap">
            {t("clamps.cncOutput")} <ArrowRight size={12} />
          </Btn>
        </div>
      </div>

      {/* CONTEXTUAL SUB-TOOLBAR (Sheet-by-sheet mode) */}
      {viewLayout === "sheet" && activeEntry && (
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-white/[0.08] bg-slate-50/90 dark:bg-ink-900 px-3 py-1">
          {editorMode === "clamps" ? (
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {activeEntry.eligible && setSettings && (
                <>
                  <Btn
                    size="sm"
                    variant={clampAddMode ? "warn" : "ok"}
                    onClick={() => {
                      setClampAddMode((v) => {
                        const next = !v;
                        if (next) {
                          setStartPointMode(false);
                          setStartEdgeHover(null);
                        }
                        return next;
                      });
                    }}
                    title="Sticky mode: stays ON when moving between sheets with ←/→"
                    className="whitespace-nowrap"
                  >
                    <Plus size={12} /> {clampAddMode ? "Add Hole: ON (Sticky)" : "Add Hole"}
                  </Btn>
                  <Btn
                    size="sm"
                    variant="default"
                    onClick={handleAutoPlaceHolesOnActiveSheet}
                    title="Automatically find and place safe clamp holes on this sheet using its current part positions"
                    className="whitespace-nowrap"
                  >
                    <Wand2 size={12} /> Auto Holes
                  </Btn>
                  {canEditParts && !activeSheetFrozen && (
                    <Btn
                      size="sm"
                      variant="ghost"
                      onClick={handleMakeRoomForClamps}
                      title="Open the minimal 23mm clamp band by shifting parts inside the same sheet (zero extra sheets), then place safe clamp holes"
                      className="whitespace-nowrap"
                    >
                      <Move size={12} /> Make Room
                    </Btn>
                  )}
                </>
              )}
              {project && setProject && (
                <Btn
                  size="sm"
                  variant={startPointMode ? "warn" : "default"}
                  onClick={() => {
                    setStartPointMode((v) => {
                      const next = !v;
                      if (next) {
                        setClampAddMode(false);
                        setHoleHoverPreview(null);
                      } else {
                        setStartEdgeHover(null);
                      }
                      return next;
                    });
                  }}
                  title="Click any point on a part edge to pin its exact cut start point (Esc to exit)"
                  aria-pressed={startPointMode}
                  className="whitespace-nowrap"
                >
                  <Crosshair size={12} /> {startPointMode ? t("cnc.pickEdge") : t("cnc.startPoint")}
                </Btn>
              )}
              {activeHasCustomStartOverrides && project && setProject && (
                <Btn
                  size="sm"
                  variant="ghost"
                  onClick={commitResetAllStartPoints}
                  className="whitespace-nowrap"
                  title="Reset all custom start points on this sheet to auto"
                >
                  <RotateCcw size={11} /> {t("cnc.resetStart")}
                </Btn>
              )}
              {setSettings && clampCapable && (
                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink-200 cursor-pointer select-none whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={autoEnabled}
                    onChange={(e) => setSettings({ ...settings, qarnawiBottomClampHolesEnabled: e.target.checked })}
                    className="accent-sky-600"
                  />
                  {t("clamps.autoClamps")}
                </label>
              )}
              {activeEntry.hasManualOverride && setSettings && (
                <Btn
                  size="sm"
                  variant="ghost"
                  onClick={() => commitManualHoles(activeEntry.clampKey, null)}
                  className="whitespace-nowrap"
                >
                  <RotateCcw size={11} /> {t("clamps.resetClamps")}
                </Btn>
              )}
              <span className="font-mono text-[11px] tabular-nums text-ink-300 whitespace-nowrap">
                {activeEntry.toolLabel}
              </span>
              {isIzzat && (
                <span className="text-[11px] text-ink-400 whitespace-nowrap">
                  · 3mm all materials · single T5 phase
                </span>
              )}
              {!clampPilotTool && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300 whitespace-nowrap">
                  <AlertTriangle size={12} />
                  {isIzzat
                    ? "Enable T5 Ø4.9mm drill in Settings → Tools to emit holes"
                    : "Enable T4 Ø4mm in Settings → Tools to emit holes"}
                </span>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              {activeSheetFrozen && (
                <span className="inline-flex items-center gap-1 rounded-[4px] border border-sky-500/40 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800 dark:bg-sky-950/60 dark:text-sky-200 whitespace-nowrap">
                  <Snowflake size={11} /> Cut (Frozen)
                </span>
              )}

              {/* Sheet-level Mirror, Rotate 180°, Largest → BL */}
              <div className="inline-flex items-center gap-1 rounded-[4px] border border-slate-200 dark:border-white/12 bg-white/80 dark:bg-white/[0.03] px-1 py-0.5">
                <button
                  type="button"
                  disabled={!canEditParts || activeSheetFrozen}
                  onClick={() => handleMirrorScope("x", null)}
                  onMouseEnter={() => setMirrorPreviewAxis("x")}
                  onMouseLeave={() => setMirrorPreviewAxis(null)}
                  title="Mirror whole sheet horizontally (X) around exact usable center — parts stay un-mirrored"
                  className="inline-flex h-6 items-center gap-1 rounded-[3px] px-1.5 text-[11px] font-medium text-ink-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] disabled:opacity-35 cursor-pointer whitespace-nowrap"
                >
                  <FlipHorizontal2 size={12} /> X
                </button>
                <button
                  type="button"
                  disabled={!canEditParts || activeSheetFrozen}
                  onClick={() => handleMirrorScope("y", null)}
                  onMouseEnter={() => setMirrorPreviewAxis("y")}
                  onMouseLeave={() => setMirrorPreviewAxis(null)}
                  title="Mirror whole sheet vertically (Y) around exact usable center — parts stay un-mirrored"
                  className="inline-flex h-6 items-center gap-1 rounded-[3px] px-1.5 text-[11px] font-medium text-ink-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] disabled:opacity-35 cursor-pointer whitespace-nowrap"
                >
                  <FlipVertical2 size={12} /> Y
                </button>
                <button
                  type="button"
                  disabled={!canEditParts || activeSheetFrozen}
                  onClick={() => handleMirrorScope("xy", null)}
                  title="Rotate whole sheet 180° rigidly (safe for interlocked polygons, parts stay un-mirrored)"
                  className="inline-flex h-6 items-center gap-1 rounded-[3px] px-1.5 text-[11px] font-medium text-ink-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] disabled:opacity-35 cursor-pointer whitespace-nowrap"
                >
                  <RotateCw size={11} /> 180°
                </button>
                <button
                  type="button"
                  disabled={!canEditParts || activeSheetFrozen}
                  onClick={handleLargestBottomLeft}
                  title="Move largest part closest to Bottom-Left (un-mirrored)"
                  className="inline-flex h-6 items-center gap-1 rounded-[3px] px-1.5 text-[11px] font-medium text-ink-200 hover:bg-slate-100 dark:hover:bg-white/[0.08] disabled:opacity-35 cursor-pointer whitespace-nowrap"
                >
                  <CornerDownLeft size={11} /> Largest→BL
                </button>
              </div>

              {/* Step toggle & exact-gap nudge arrows (visible when part or group selected) */}
              {activeSelectionKeys.size > 0 && (() => {
                const stepNow = resolveArrowStepMm(nudgeStepMode, activeGapMm);
                const stepLabel =
                  nudgeStepMode === "gap"
                    ? `Gap ${activeGapMm.toFixed(2)}mm`
                    : `${stepNow}mm`;
                return (
                  <div className="inline-flex items-center gap-0.5 rounded-[4px] border border-sky-500/40 bg-sky-50/70 dark:bg-sky-950/40 px-1 py-0.5">
                    <button
                      type="button"
                      onClick={cycleNudgeStepMode}
                      title="Click to cycle arrow step: Exact Sheet Gap → 1mm → 10mm (Shift=10×, Alt=1mm)"
                      className="h-6 rounded-[3px] bg-white/90 dark:bg-white/[0.08] px-1.5 font-mono text-[10.5px] font-semibold tabular-nums text-sky-800 dark:text-sky-200 hover:bg-white dark:hover:bg-white/[0.14] cursor-pointer whitespace-nowrap"
                    >
                      {stepLabel}
                    </button>
                    {([
                      { key: "ArrowLeft" as const, icon: <ArrowLeft size={12} />, label: "Step left" },
                      { key: "ArrowUp" as const, icon: <ArrowUp size={12} />, label: "Step up" },
                      { key: "ArrowDown" as const, icon: <ArrowDown size={12} />, label: "Step down" },
                      { key: "ArrowRight" as const, icon: <ArrowRight size={12} />, label: "Step right" },
                    ]).map((btn) => (
                      <button
                        key={btn.key}
                        type="button"
                        disabled={!canEditParts || activeSheetFrozen}
                        aria-label={btn.label}
                        title={`${btn.label} by ${stepLabel} (stops at exact gap)`}
                        onClick={() => {
                          const { dx, dy } = visualArrowToCanonDelta(btn.key, stepNow, settings.nestFrom);
                          handleExactGapNudge(activeSelectionKeys, dx, dy);
                        }}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-[3px] text-sky-900 dark:text-sky-100 hover:bg-white dark:hover:bg-white/[0.14] disabled:opacity-35 cursor-pointer"
                      >
                        {btn.icon}
                      </button>
                    ))}
                  </div>
                );
              })()}

              {/* Multi-select Group Controls */}
              {isGroupSelected && (
                <div className="inline-flex flex-wrap items-center gap-1 rounded-[4px] border border-sky-500/40 bg-sky-50/70 dark:bg-sky-950/35 px-1.5 py-0.5">
                  <span className="font-mono text-[10.5px] font-bold text-sky-800 dark:text-sky-200 whitespace-nowrap">
                    {activeSelectionKeys.size} selected
                  </span>
                  <button
                    type="button"
                    disabled={!canEditParts || activeSheetFrozen}
                    onClick={handleGroupRotate}
                    title="Rotate group 90° CW (R)"
                    className="h-6 rounded-[3px] px-1.5 text-[11px] font-medium text-ink-100 hover:bg-white dark:hover:bg-white/[0.1] disabled:opacity-35 cursor-pointer whitespace-nowrap"
                  >
                    ↻ 90°
                  </button>
                  <button
                    type="button"
                    disabled={!canEditParts || activeSheetFrozen}
                    onClick={() => handleMirrorScope("x", activeSelectionKeys)}
                    title="Mirror selected group horizontally (un-mirrored)"
                    className="h-6 rounded-[3px] px-1.5 text-[11px] font-medium text-ink-100 hover:bg-white dark:hover:bg-white/[0.1] disabled:opacity-35 cursor-pointer whitespace-nowrap"
                  >
                    Mir X
                  </button>
                  <button
                    type="button"
                    disabled={!canEditParts || activeSheetFrozen}
                    onClick={() => handleMirrorScope("y", activeSelectionKeys)}
                    title="Mirror selected group vertically (un-mirrored)"
                    className="h-6 rounded-[3px] px-1.5 text-[11px] font-medium text-ink-100 hover:bg-white dark:hover:bg-white/[0.1] disabled:opacity-35 cursor-pointer whitespace-nowrap"
                  >
                    Mir Y
                  </button>
                  {(["left", "right", "top", "bottom"] as const).map((edge) => (
                    <button
                      key={edge}
                      type="button"
                      disabled={!canEditParts || activeSheetFrozen}
                      onClick={() => handleGroupAlign(edge)}
                      title={`Align selected parts to ${edge} edge`}
                      className="h-6 rounded-[3px] px-1 text-[10.5px] font-mono uppercase text-ink-200 hover:bg-white dark:hover:bg-white/[0.1] disabled:opacity-35 cursor-pointer"
                    >
                      {edge[0]}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={!canEditParts || activeSheetFrozen}
                    onClick={() => handleResetSelectedKeys(activeSelectionKeys)}
                    title="Reset selected parts to nested layout"
                    className="h-6 rounded-[3px] px-1.5 text-[11px] text-ink-200 hover:bg-white dark:hover:bg-white/[0.1] disabled:opacity-35 cursor-pointer whitespace-nowrap"
                  >
                    Reset
                  </button>
                  <button
                    type="button"
                    onClick={clearPartSelection}
                    className="h-6 rounded-[3px] px-1 text-[10.5px] text-ink-400 hover:text-ink-100 cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              )}

              {/* Single-part controls */}
              {!isGroupSelected && selectedPlaced && (() => {
                const ikey = selectedPlaced.pp.instanceKey ?? "";
                const partLocked = cncLockedInstanceKeys.has(ikey);
                const partDisabled = !canEditParts || activeSheetFrozen || partLocked;
                return (
                  <>
                    <Btn
                      size="sm"
                      variant="default"
                      disabled={partDisabled}
                      onClick={() => handleRotateSelected(90)}
                      title="Rotate selected part 90° (R)"
                      className="whitespace-nowrap"
                    >
                      <RotateCw size={12} /> 90°
                    </Btn>
                    <Btn
                      size="sm"
                      variant="default"
                      disabled={partDisabled}
                      onClick={() => handleRotateSelected(180)}
                      title="Rotate selected part 180°"
                      className="whitespace-nowrap"
                    >
                      180°
                    </Btn>
                    <div className="inline-flex items-center gap-1 rounded-[4px] border border-slate-200 dark:border-white/12 bg-white dark:bg-ink-850 px-1.5 py-0.5 font-mono text-[10.5px]">
                      {([
                        { field: "blx" as const, label: "BL X" },
                        { field: "bly" as const, label: "BL Y" },
                        { field: "brx" as const, label: "BR X" },
                        { field: "tly" as const, label: "TL Y" },
                      ]).map(({ field, label }) => (
                        <label key={field} className="inline-flex items-center gap-0.5 text-ink-400">
                          <span className="text-[11px]">{label}</span>
                          <input
                            type="number"
                            step="0.01"
                            disabled={partDisabled}
                            value={coordDrafts[field]}
                            onChange={(e) => setCoordDrafts((prev) => ({ ...prev, [field]: e.target.value }))}
                            onBlur={() => handleCommitCoord(field, coordDrafts[field])}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.currentTarget.blur();
                              }
                            }}
                            className="w-14 rounded-[3px] border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] px-1 py-0.5 text-[10.5px] tabular-nums text-ink-100 outline-none focus:border-sky-500 disabled:opacity-45"
                          />
                        </label>
                      ))}
                    </div>
                    {!partDisabled && (
                      <select
                        aria-label="Move selected part to sheet"
                        value=""
                        onChange={(e) => {
                          const val = e.target.value;
                          if (!val) return;
                          if (val === "__new__") {
                            const maxIdx = activeEntry.group.sheets.reduce((m, s) => Math.max(m, s.index), -1);
                            handleMovePartToSheet(maxIdx + 1, true);
                          } else {
                            handleMovePartToSheet(Number(val), false);
                          }
                        }}
                        className="h-7 rounded-[4px] border border-slate-300 dark:border-white/15 bg-white dark:bg-ink-850 px-2 text-[11px] font-medium text-ink-100 outline-none cursor-pointer"
                      >
                        <option value="">Move to Sheet…</option>
                        {groupSheetEntries
                          .filter((ge) => ge.sheet.index !== activeEntry.sheet.index)
                          .map((ge) => (
                            <option key={ge.clampKey} value={ge.sheet.index}>
                              Sheet #{ge.sheet.index + 1} ({ge.sheet.placed.length} parts)
                            </option>
                          ))}
                        <option value="__new__">+ New Overflow Sheet</option>
                      </select>
                    )}
                    <Btn
                      size="sm"
                      variant="ghost"
                      disabled={partDisabled || !manualSheetPlacements[ikey]}
                      onClick={() => handleResetSelectedKeys(new Set([ikey]))}
                      title="Reset this part to its nested position"
                      className="whitespace-nowrap"
                    >
                      <RotateCcw size={11} /> Reset
                    </Btn>
                    <Btn
                      size="sm"
                      variant="danger"
                      disabled={partDisabled}
                      onClick={handleRemoveSelectedToTray}
                      title="Remove part to Unplaced tray (Delete)"
                      className="whitespace-nowrap"
                    >
                      <PackageMinus size={12} /> To Tray
                    </Btn>
                  </>
                );
              })()}

              <button
                type="button"
                onClick={() => setSnapEnabled((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-[4px] border px-2 py-1 text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                  snapEnabled
                    ? "border-sky-500/45 bg-sky-50 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200"
                    : "border-slate-200 dark:border-white/15 bg-white dark:bg-white/[0.04] text-ink-300"
                }`}
                title="Snap to margins and adjacent parts"
              >
                <Magnet size={12} /> Snap
              </button>
              {project && setProject && (
                <Btn
                  size="sm"
                  variant={startPointMode ? "warn" : "default"}
                  onClick={() => {
                    setStartPointMode((v) => {
                      const next = !v;
                      if (!next) setStartEdgeHover(null);
                      return next;
                    });
                  }}
                  title="Click any point on a part edge to pin its exact cut start point (Esc to exit)"
                  className="whitespace-nowrap"
                >
                  <Crosshair size={12} /> {startPointMode ? "Pick Edge… (Esc)" : "Start Point"}
                </Btn>
              )}
              <Btn
                size="sm"
                variant="default"
                disabled={!canEditParts || activeSheetFrozen}
                onClick={handlePullInside}
                title="Clamp selected part(s) (or all parts) inside safe sheet margins"
                className="whitespace-nowrap"
              >
                Pull Inside
              </Btn>
              <Btn
                size="sm"
                variant="ghost"
                disabled={!canEditParts || activeSheetFrozen}
                onClick={handleResetSheet}
                title="Reset all unlocked manual moves on this sheet"
                className="whitespace-nowrap"
              >
                <RotateCcw size={11} /> Reset Sheet
              </Btn>
              <span className="mx-0.5 h-5 w-px bg-slate-200 dark:bg-white/[0.12] hidden sm:inline-block" />
              <Btn
                size="sm"
                variant="default"
                disabled={!canEditParts || activeSheetFrozen}
                onClick={() => handleRenestSingleSheet(activeEntry)}
                title="Re-nest this sheet only without affecting any other sheet"
                className="whitespace-nowrap"
              >
                <RefreshCw size={11} /> Re-nest Sheet
              </Btn>
              <Btn
                size="sm"
                variant="danger"
                disabled={!canEditParts || activeSheetFrozen}
                onClick={() => setPendingDeleteEntry(activeEntry)}
                title="Delete this sheet and return its parts to the Unplaced tray"
                className="whitespace-nowrap"
              >
                <Trash2 size={11} /> Delete Sheet
              </Btn>
              <Btn
                size="sm"
                variant="ghost"
                disabled={(undoRedo ? !undoRedo.canUndo : undoStack.length === 0) || !canEditParts}
                onClick={handleUndo}
                title={undoRedo?.canUndo && undoRedo.undoLabel ? `Undo: ${undoRedo.undoLabel} (Ctrl+Z)` : "Undo last manual edit (Ctrl+Z)"}
                className="whitespace-nowrap"
              >
                <Undo2 size={12} />
              </Btn>
              <Btn
                size="sm"
                variant="ghost"
                disabled={(undoRedo ? !undoRedo.canRedo : redoStack.length === 0) || !canEditParts}
                onClick={handleRedo}
                title={undoRedo?.canRedo && undoRedo.redoLabel ? `Redo: ${undoRedo.redoLabel} (Ctrl+Y)` : "Redo manual edit (Ctrl+Y / Ctrl+Shift+Z)"}
                className="whitespace-nowrap"
              >
                <Redo2 size={12} />
              </Btn>
            </div>
          )}

          {/* Right side: notice + zoom */}
          <div className="flex items-center gap-1.5 shrink-0">
            {toast && (
              <span
                className={`text-[11px] font-medium whitespace-nowrap mr-1 ${
                  toast.tone === "warn"
                    ? "text-amber-700 dark:text-amber-300"
                    : toast.tone === "err"
                      ? "text-red-700 dark:text-red-300"
                      : "text-emerald-700 dark:text-emerald-300"
                }`}
              >
                {toast.text}
              </span>
            )}
            <button
              type="button"
              onClick={() => applyZoomAnchored(zoom / 1.25)}
              disabled={zoom <= 0.5}
              className="rounded border border-slate-300 dark:border-white/15 p-1 text-ink-200 hover:bg-white dark:hover:bg-white/[0.08] disabled:opacity-40 cursor-pointer"
              aria-label="Zoom out"
              title="Zoom out (scroll wheel)"
            >
              <ZoomOut size={13} />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="min-w-[44px] text-center font-mono text-[11px] tabular-nums text-ink-300 hover:text-ink-100 cursor-pointer"
              title="Click to reset zoom to Fit (scroll wheel to zoom, Space+drag or middle-drag to pan)"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => applyZoomAnchored(zoom * 1.25)}
              disabled={zoom >= 12}
              className="rounded border border-slate-300 dark:border-white/15 p-1 text-ink-200 hover:bg-white dark:hover:bg-white/[0.08] disabled:opacity-40 cursor-pointer"
              aria-label="Zoom in"
              title="Zoom in up to 1200% (scroll wheel at cursor)"
            >
              <ZoomIn size={13} />
            </button>
            <Btn size="sm" variant="default" onClick={() => setZoom(1)}>
              Fit
            </Btn>
          </div>
        </div>
      )}

      {/* UNIFIED NESTING-PARITY SHEET ACTION BAR (Visible in BOTH Clamp Holes & Move & Mirror modes) */}
      {viewLayout === "sheet" && activeEntry && activeCutParams && activeShiftSlack && (
        <CncSheetActionBar
          sheet={activeEntry.sheet}
          sheetLabel={activeEntry.label}
          cutParams={activeCutParams}
          resolvedTooling={activeResolvedTooling}
          shiftSlack={activeShiftSlack}
          misorientedGrooveCount={activeMisorientedGrooveCount}
          hasOutsideParts={(activeAudit?.outOfBoundsIndices.size ?? 0) > 0}
          hasPlacementWarning={Boolean(activeAudit && (activeAudit.collidingIndices.size > 0 || activeAudit.outOfBoundsIndices.size > 0))}
          clampEditEnabled={activeEntry.eligible && Boolean(setSettings)}
          editHolesMode={editorMode === "clamps"}
          clampAddMode={clampAddMode}
          hasManualClampHoles={activeEntry.hasManualOverride}
          largestImproved={Boolean(activeLargestPlan?.improved)}
          largestTargetName={activeLargestPlan?.targetPart?.part.name}
          largestFlipAxis={
            activeLargestPlan?.flipX && activeLargestPlan?.flipY
              ? "xy"
              : activeLargestPlan?.flipY
                ? "y"
                : "x"
          }
          sheetManualCount={activeSheetManualCount}
          isFrozen={activeSheetFrozen}
          isCut={activeSheetIsCut}
          isExpanded={isFullscreen}
          canShiftAny={activeShiftSlack.slackRight > 0.01 || activeShiftSlack.slackTop > 0.01}
          onChangeCutBit={handleChangeSheetCutBit}
          onFixDrawerGrooves={canEditParts ? handleFixDrawerGrooves : undefined}
          onPullInside={canEditParts ? handlePullInside : undefined}
          onToggleEditHolesMode={() => handleSwitchMode(editorMode === "clamps" ? "move" : "clamps")}
          onToggleClampAddMode={() => {
            if (editorMode !== "clamps") handleSwitchMode("clamps");
            setClampAddMode((v) => !v);
          }}
          onAutoPlaceClampHoles={activeEntry.eligible && setSettings ? handleAutoPlaceHolesOnActiveSheet : undefined}
          onResetClampHoles={setSettings ? () => commitManualHoles(activeEntry.clampKey, null) : undefined}
          onMirrorSheet={canEditParts ? (axis) => handleMirrorScope(axis, null) : undefined}
          onLargestBottomLeft={canEditParts ? handleLargestBottomLeft : undefined}
          onShiftSheet={canEditParts ? handleShiftSheet : undefined}
          onResetSheet={canEditParts ? handleResetSheet : undefined}
          onRenestSheet={canEditParts ? () => handleRenestSingleSheet(activeEntry) : undefined}
          onRequestDeleteSheet={canEditParts ? () => setPendingDeleteEntry(activeEntry) : undefined}
          onToggleCut={project && setProject ? handleToggleSheetCut : undefined}
          onToggleExpand={() => {
            if (onToggleAppTopBarHidden) onToggleAppTopBarHidden();
            else setSheetExpanded((v) => !v);
          }}
          onHoverMirrorAxis={setMirrorPreviewAxis}
        />
      )}

      {/* MAIN WORKSPACE */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {viewLayout === "grid" ? (
          <div className="flex-1 min-h-0 overflow-y-auto p-4">
            <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {entries.map((entry) => {
                const SW = entry.sheet.sheetW;
                const SH = entry.sheet.sheetH;
                const isCurrent = entry.flatIndex === activeFlatIndex;
                const cardFrozen = isSheetFrozen(cutState, entry.group.key, entry.sheet.index);
                return (
                  <div
                    key={entry.clampKey}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setZoom(1);
                      setSelectedPartKey(null);
                      setActiveFlatIndex(entry.flatIndex);
                      setViewLayout("sheet");
                      // Sticky clampAddMode is intentionally preserved!
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setZoom(1);
                        setSelectedPartKey(null);
                        setActiveFlatIndex(entry.flatIndex);
                        setViewLayout("sheet");
                      }
                    }}
                    className={`flex flex-col text-left overflow-hidden rounded-lg border bg-white dark:bg-ink-900 p-3 transition-colors cursor-pointer ${
                      isCurrent
                        ? "border-sky-500 ring-1 ring-sky-500/40"
                        : entry.warnCount > 0
                          ? "border-amber-500/55 dark:border-amber-400/50"
                          : "border-slate-200 dark:border-white/10 hover:border-sky-500/60"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-[12.5px] font-semibold text-ink-100 truncate">{entry.label}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        {canEditParts && !cardFrozen && (
                          <>
                            <button
                              type="button"
                              title={`Re-nest Sheet #${entry.sheet.index + 1} only`}
                              aria-label={`Re-nest Sheet ${entry.sheet.index + 1}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRenestSingleSheet(entry);
                              }}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] border border-slate-200 dark:border-white/12 text-ink-300 hover:border-sky-500/60 hover:bg-sky-50 hover:text-sky-700 dark:hover:bg-sky-500/15 dark:hover:text-sky-200 cursor-pointer"
                            >
                              <RefreshCw size={11} />
                            </button>
                            <button
                              type="button"
                              title={`Delete Sheet #${entry.sheet.index + 1} and return parts to Unplaced`}
                              aria-label={`Delete Sheet ${entry.sheet.index + 1}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteSheetToUnplaced(entry);
                              }}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] border border-slate-200 dark:border-white/12 text-ink-300 hover:border-red-500/60 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-500/15 dark:hover:text-red-200 cursor-pointer"
                            >
                              <Trash2 size={11} />
                            </button>
                          </>
                        )}
                        <span className="font-mono text-[10.5px] text-ink-400 tabular-nums shrink-0">
                          {entry.flatIndex + 1}/{entries.length}
                        </span>
                      </div>
                    </div>
                    <div className="rounded border border-slate-200/80 dark:border-white/10 bg-slate-100/70 dark:bg-ink-950 p-1.5">
                      <svg viewBox={`0 0 ${SW} ${SH}`} className="block w-full h-36" aria-label={`Sheet ${entry.flatIndex + 1} preview`}>
                        <rect
                          x={0}
                          y={0}
                          width={SW}
                          height={SH}
                          fill={isDark ? "#111827" : "#faf7f2"}
                          stroke={isDark ? "#334155" : "#cbd5e1"}
                          strokeWidth={4}
                        />
                        {entry.sheet.placed.map((p, i) => {
                          const pos = mirrorRect(p.x + margin, p.y + margin, p.w, p.h, SW, SH, settings.nestFrom);
                          return (
                            <rect
                              key={i}
                              x={pos.x}
                              y={pos.y}
                              width={p.w}
                              height={p.h}
                              fill={isDark ? "rgba(148,163,184,0.24)" : "rgba(100,116,139,0.2)"}
                              stroke={isDark ? "#475569" : "#94a3b8"}
                              strokeWidth={2}
                            />
                          );
                        })}
                        {entry.holes.map((h, hi) => {
                          const pt = mirrorPoint(h.x, h.y, SW, SH, settings.nestFrom);
                          const col = h.clearanceStatus ? clampClearanceColor(h.clearanceStatus) : h.warnCloseMm !== undefined ? "#f59e0b" : "#10b981";
                          return (
                            <g key={hi}>
                              <circle
                                cx={pt.x}
                                cy={pt.y}
                                r={Math.max(14, (h.markerDiameter ?? 10) * 1.4)}
                                fill={col}
                                fillOpacity={0.18}
                                stroke={col}
                                strokeWidth={5}
                              />
                              <circle cx={pt.x} cy={pt.y} r={Math.max(6, h.diameter * 1.1)} fill={col} />
                            </g>
                          );
                        })}
                      </svg>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-1.5 text-[11px] text-ink-300 font-mono tabular-nums">
                      <span>{entry.sheet.placed.length} parts</span>
                      <span aria-hidden="true" className="text-ink-400">·</span>
                      <span className={entry.holes.length > 0 ? "text-ink-100 font-semibold" : "text-ink-400"}>
                        {entry.holes.length} hole{entry.holes.length === 1 ? "" : "s"}
                      </span>
                      <span aria-hidden="true" className="text-ink-400">·</span>
                      <span className="text-ink-400">{SW}×{SH}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          activeEntry && (
            <div className="flex flex-1 min-w-0 min-h-0 flex-col">
              {/* Interactive Canvas */}
              <div
                ref={zoomViewportRef}
                onPointerDownCapture={(e) => {
                  if (e.button === 1 || (e.button === 0 && spacePanRef.current)) {
                    e.preventDefault();
                    e.stopPropagation();
                    const el = zoomViewportRef.current;
                    if (!el) return;
                    panDragRef.current = {
                      pointerId: e.pointerId,
                      startX: e.clientX,
                      startY: e.clientY,
                      startScrollLeft: el.scrollLeft,
                      startScrollTop: el.scrollTop,
                      moved: false,
                    };
                    el.setPointerCapture?.(e.pointerId);
                  }
                }}
                onPointerMove={(e) => {
                  const p = panDragRef.current;
                  if (!p || p.pointerId !== e.pointerId) return;
                  const el = zoomViewportRef.current;
                  if (!el) return;
                  const dx = e.clientX - p.startX;
                  const dy = e.clientY - p.startY;
                  if (Math.abs(dx) > 3 || Math.abs(dy) > 3) p.moved = true;
                  el.scrollLeft = p.startScrollLeft - dx;
                  el.scrollTop = p.startScrollTop - dy;
                }}
                onPointerUp={(e) => {
                  const p = panDragRef.current;
                  if (!p || p.pointerId !== e.pointerId) return;
                  panDragRef.current = null;
                  if (p.moved) {
                    justPannedRef.current = true;
                    window.setTimeout(() => { justPannedRef.current = false; }, 120);
                  }
                  try { zoomViewportRef.current?.releasePointerCapture?.(e.pointerId); } catch {}
                }}
                onPointerCancel={() => {
                  panDragRef.current = null;
                }}
                className={`flex-1 min-h-0 overflow-auto bg-slate-100/85 dark:bg-ink-950 p-3 flex ${
                  spacePanHeld ? "cursor-grab active:cursor-grabbing" : ""
                }`}
              >
                {(() => {
                  const SW = activeEntry.sheet.sheetW;
                  const SH = activeEntry.sheet.sheetH;
                  const pad = 80;
                  let minVx = 0;
                  let minVy = 0;
                  let maxVx = SW;
                  let maxVy = SH;
                  let hasOutsideParts = Boolean(activeAudit && activeAudit.outOfBoundsIndices.size > 0);
                  for (const pp of activeEntry.sheet.placed) {
                    const pos = mirrorRect(pp.x + margin, pp.y + margin, pp.w, pp.h, SW, SH, settings.nestFrom);
                    if (pos.x < -0.5 || pos.y < -0.5 || pos.x + pp.w > SW + 0.5 || pos.y + pp.h > SH + 0.5) {
                      hasOutsideParts = true;
                    }
                    if (pos.x - pad < minVx) minVx = pos.x - pad;
                    if (pos.y - pad < minVy) minVy = pos.y - pad;
                    if (pos.x + pp.w + pad > maxVx) maxVx = pos.x + pp.w + pad;
                    if (pos.y + pp.h + pad > maxVy) maxVy = pos.y + pp.h + pad;
                  }
                  const computedVw = Math.ceil(maxVx - minVx);
                  const computedVh = Math.ceil(maxVy - minVy);
                  const fitScale = Math.min(fitBox.w / computedVw, fitBox.h / computedVh);
                  const computedDispW = Math.max(180, Math.round(computedVw * fitScale * zoom));
                  const computedDispH = Math.max(180, Math.round(computedVh * fitScale * zoom));

                  // Freeze scale/viewBox during active part drag so cursor-to-part motion never jitters.
                  const isActivelyDraggingPart = Boolean(partDragPreview);
                  const stage =
                    isActivelyDraggingPart && frozenStageRef.current
                      ? frozenStageRef.current
                      : {
                          minVx: Math.floor(minVx),
                          minVy: Math.floor(minVy),
                          vw: computedVw,
                          vh: computedVh,
                          dispW: computedDispW,
                          dispH: computedDispH,
                        };
                  if (!isActivelyDraggingPart) {
                    frozenStageRef.current = stage;
                  }
                  const anyOutsideLive = hasOutsideParts || Boolean(partDragPreview?.outside);
                  return (
                    <div
                      className={`m-auto shrink-0 rounded shadow-md ring-1 ring-slate-300/70 dark:ring-white/12 ${
                        isActivelyDraggingPart ? "overflow-visible relative z-20" : "overflow-hidden"
                      }`}
                      style={{ width: stage.dispW, height: stage.dispH }}
                    >
                      <svg
                        viewBox={`${stage.minVx} ${stage.minVy} ${stage.vw} ${stage.vh}`}
                        width={stage.dispW}
                        height={stage.dispH}
                        className={`block touch-none select-none ${
                          isActivelyDraggingPart ? "overflow-visible" : ""
                        } ${
                          startPointMode
                            ? "cursor-crosshair"
                            : editorMode === "clamps" && clampAddMode
                              ? holeHoverPreview && !holeHoverPreview.check.ok
                                ? "cursor-not-allowed"
                                : "cursor-crosshair"
                              : ""
                        }`}
                        onPointerDown={(e) => {
                          if (startPointMode) return;
                          if (editorMode === "move" && e.button === 0 && !partDragRef.current) {
                            const svg = e.currentTarget;
                            const ctm = svg.getScreenCTM();
                            if (!ctm) return;
                            const pt = svg.createSVGPoint();
                            pt.x = e.clientX;
                            pt.y = e.clientY;
                            const sp = pt.matrixTransform(ctm.inverse());
                            marqueeRef.current = { pointerId: e.pointerId, startX: sp.x, startY: sp.y, shift: e.shiftKey };
                            svg.setPointerCapture?.(e.pointerId);
                          }
                        }}
                        onPointerMove={(e) => {
                          if (startPointMode && activeEntry) {
                            const pt = clientToCanon(e.currentTarget, activeEntry, e.clientX, e.clientY);
                            if (pt) {
                              const mmPerPx = Math.max(4, Math.min(20, (stage.vw / Math.max(1, stage.dispW)) * 12));
                              setStartEdgeHover(
                                hitTestSheetPartEdge(activeEntry.sheet, activeMachineProfile, margin, [pt.x, pt.y], {
                                  maxHoverDistMm: Math.max(60, mmPerPx * 4),
                                  magneticThresholdMm: mmPerPx,
                                }),
                              );
                            }
                            return;
                          }
                          if (marqueeRef.current && marqueeRef.current.pointerId === e.pointerId) {
                            const svg = e.currentTarget;
                            const ctm = svg.getScreenCTM();
                            if (!ctm) return;
                            const pt = svg.createSVGPoint();
                            pt.x = e.clientX;
                            pt.y = e.clientY;
                            const sp = pt.matrixTransform(ctm.inverse());
                            const x = Math.min(marqueeRef.current.startX, sp.x);
                            const y = Math.min(marqueeRef.current.startY, sp.y);
                            const w = Math.abs(sp.x - marqueeRef.current.startX);
                            const h = Math.abs(sp.y - marqueeRef.current.startY);
                            if (w > 4 || h > 4) setMarqueeBox({ x, y, w, h });
                            return;
                          }
                          if (editorMode === "clamps" && clampAddMode && activeEntry.eligible && !holeDragRef.current) {
                            const pt = clientToCanon(e.currentTarget, activeEntry, e.clientX, e.clientY);
                            if (pt) {
                              setHoleHoverPreview({ x: pt.x, y: pt.y, check: validateClampPoint(activeEntry, pt.x, pt.y) });
                            }
                          }
                        }}
                        onPointerUp={(e) => {
                          const m = marqueeRef.current;
                          if (!m || m.pointerId !== e.pointerId) return;
                          marqueeRef.current = null;
                          try { e.currentTarget.releasePointerCapture?.(e.pointerId); } catch {}
                          const box = marqueeBox;
                          setMarqueeBox(null);
                          if (!box || (box.w < 6 && box.h < 6)) {
                            if (!m.shift) clearPartSelection();
                            return;
                          }
                          const hits = new Set<string>(m.shift ? activeSelectionKeys : []);
                          for (const pp of activeEntry.sheet.placed) {
                            if (!pp.instanceKey) continue;
                            const pos = mirrorRect(pp.x + margin, pp.y + margin, pp.w, pp.h, SW, SH, settings.nestFrom);
                            const overlaps = !(
                              pos.x + pp.w < box.x ||
                              pos.x > box.x + box.w ||
                              pos.y + pp.h < box.y ||
                              pos.y > box.y + box.h
                            );
                            if (overlaps) hits.add(pp.instanceKey);
                          }
                          if (hits.size === 1) {
                            setSelectedPartKey([...hits][0]);
                            setSelectedGroupKeys(new Set());
                          } else if (hits.size > 1) {
                            setSelectedPartKey(null);
                            setSelectedGroupKeys(hits);
                          } else if (!m.shift) {
                            clearPartSelection();
                          }
                        }}
                        onPointerLeave={() => {
                          if (holeHoverPreview) setHoleHoverPreview(null);
                          if (startEdgeHover) setStartEdgeHover(null);
                        }}
                        onClick={(e) => {
                          if (spacePanRef.current || justPannedRef.current) return;
                          if (startPointMode && activeEntry && project && setProject) {
                            const pt = clientToCanon(e.currentTarget, activeEntry, e.clientX, e.clientY);
                            if (!pt) return;
                            const mmPerPx = Math.max(4, Math.min(20, (stage.vw / Math.max(1, stage.dispW)) * 12));
                            const hit = hitTestSheetPartEdge(activeEntry.sheet, activeMachineProfile, margin, [pt.x, pt.y], {
                              maxHoverDistMm: Math.max(60, mmPerPx * 4),
                              magneticThresholdMm: mmPerPx,
                            });
                            if (hit) {
                              commitSetPartStartEdgePoint(
                                hit.partIndex,
                                {
                                  t: hit.t,
                                  x: roundMm2(hit.pointLocal[0]),
                                  y: roundMm2(hit.pointLocal[1]),
                                },
                                { snappedTo: hit.snappedTo },
                              );
                            }
                            return;
                          }
                          if (editorMode === "clamps") {
                            if (!clampAddMode || !activeEntry.eligible || !setSettings) return;
                            const pt = clientToCanon(e.currentTarget, activeEntry, e.clientX, e.clientY);
                            if (!pt) return;
                            const check = validateClampPoint(activeEntry, pt.x, pt.y);
                            if (!check.ok) {
                              showNotice(check.message ?? "Blocked clamp-hole location.", "err");
                              return;
                            }
                            const next = activeEntry.holes.map((h) => ({
                              x: h.x,
                              y: h.y,
                              ...(h.side ? { side: h.side } : {}),
                            }));
                            next.push({ x: pt.x, y: pt.y, side: pt.x <= pt.y ? "left" : "bottom" });
                            commitManualHoles(activeEntry.clampKey, next);
                          }
                        }}
                      >
                        {/* Neutral outer staging apron */}
                        {(anyOutsideLive || stage.minVx < 0 || stage.minVy < 0 || stage.vw > SW || stage.vh > SH) && (
                          <rect
                            x={stage.minVx}
                            y={stage.minVy}
                            width={stage.vw}
                            height={stage.vh}
                            fill={isDark ? "#060a11" : "#f1f5f9"}
                          />
                        )}
                        {/* Sheet board outline */}
                        <rect
                          x={0}
                          y={0}
                          width={SW}
                          height={SH}
                          fill={isDark ? "#0f172a" : "#fcfaf6"}
                          stroke={anyOutsideLive ? "#ef4444" : activeSheetFrozen ? "#0284c7" : isDark ? "#475569" : "#94a3b8"}
                          strokeWidth={anyOutsideLive ? 5 : 3}
                          strokeDasharray={anyOutsideLive ? "10 6" : undefined}
                        />

                        {/* Exact usable centerline preview on Mirror X / Mirror Y hover */}
                        {mirrorPreviewAxis && (() => {
                          const sb = getSheetBounds(activeEntry.sheet, activeClampAxis);
                          const cPt = mirrorPoint(sb.cx + margin, sb.cy + margin, SW, SH, settings.nestFrom);
                          return mirrorPreviewAxis === "x" ? (
                            <line
                              x1={cPt.x}
                              y1={0}
                              x2={cPt.x}
                              y2={SH}
                              stroke="#0284c7"
                              strokeWidth={5}
                              strokeDasharray="16 10"
                              pointerEvents="none"
                              opacity={0.75}
                            />
                          ) : (
                            <line
                              x1={0}
                              y1={cPt.y}
                              x2={SW}
                              y2={cPt.y}
                              stroke="#0284c7"
                              strokeWidth={5}
                              strokeDasharray="16 10"
                              pointerEvents="none"
                              opacity={0.75}
                            />
                          );
                        })()}

                        {/* Parts Layer: interactive in Move & Mirror mode, locked in Clamp Holes or Start Point mode */}
                        <g pointerEvents={editorMode === "move" && !startPointMode ? "auto" : "none"} opacity={editorMode === "move" ? 1 : 0.7}>
                          {activeEntry.sheet.placed.map((pp, i) => {
                            const key = pp.instanceKey ?? `p-${i}`;
                            const isSelected = editorMode === "move" && activeSelectionKeys.has(key);
                            const isLockedPart = cncLockedInstanceKeys.has(key);
                            const isFrozenPart = activeSheetFrozen || isFrozenPlacedPartKey(cutState.frozenSheets, key);
                            const partEditable = editorMode === "move" && canEditParts && !isLockedPart && !isFrozenPart;
                            const isDragging = partDragPreview?.key === key;
                            const drawX = isDragging ? partDragPreview!.x : pp.x;
                            const drawY = isDragging ? partDragPreview!.y : pp.y;
                            const pos = mirrorRect(drawX + margin, drawY + margin, pp.w, pp.h, SW, SH, settings.nestFrom);
                            const isOut =
                              (isDragging && partDragPreview!.outside) ||
                              Boolean(activeAudit?.outOfBoundsIndices.has(i));
                            const isBad =
                              isOut ||
                              (isDragging && partDragPreview!.blocked) ||
                              Boolean(activeAudit?.collidingIndices.has(i));
                            const fill = isOut
                              ? "rgba(239,68,68,0.28)"
                              : isBad
                                ? isDark ? "rgba(239,68,68,0.28)" : "rgba(239,68,68,0.2)"
                                : isSelected
                                  ? isDark ? "rgba(56,189,248,0.28)" : "rgba(14,165,233,0.22)"
                                  : isLockedPart
                                    ? isDark ? "rgba(245,158,11,0.2)" : "rgba(245,158,11,0.16)"
                                    : isDark ? "rgba(100,116,139,0.26)" : "rgba(148,163,184,0.22)";
                            const stroke = isBad
                              ? "#ef4444"
                              : isSelected
                                ? isDark ? "#38bdf8" : "#0284c7"
                                : isLockedPart
                                  ? "#d97706"
                                  : "#64748b";
                            return (
                              <g
                                key={key}
                                style={{ cursor: partEditable ? (isDragging ? "grabbing" : "grab") : editorMode === "move" ? "pointer" : "default" }}
                                onClick={(e) => {
                                  if (editorMode !== "move") return;
                                  e.stopPropagation();
                                  if (e.shiftKey) {
                                    const next = new Set(activeSelectionKeys);
                                    if (next.has(key)) next.delete(key);
                                    else next.add(key);
                                    if (next.size === 1) {
                                      setSelectedPartKey([...next][0]);
                                      setSelectedGroupKeys(new Set());
                                    } else {
                                      setSelectedPartKey(null);
                                      setSelectedGroupKeys(next);
                                    }
                                  } else {
                                    setSelectedPartKey(key);
                                    setSelectedGroupKeys(new Set());
                                  }
                                }}
                                onPointerDown={(e) => {
                                  if (editorMode !== "move" || e.button !== 0) return;
                                  if (e.shiftKey) {
                                    e.stopPropagation();
                                    return;
                                  }
                                  e.stopPropagation();
                                  if (!activeSelectionKeys.has(key)) {
                                    setSelectedPartKey(key);
                                    setSelectedGroupKeys(new Set());
                                  }
                                  if (!partEditable) return;
                                  e.currentTarget.setPointerCapture?.(e.pointerId);
                                  frozenStageRef.current = stage;
                                  partDragRef.current = {
                                    key,
                                    pointerId: e.pointerId,
                                    startClientX: e.clientX,
                                    startClientY: e.clientY,
                                    origX: pp.x,
                                    origY: pp.y,
                                    w: pp.w,
                                    h: pp.h,
                                  };
                                  const initCheck = checkPartClearance(activeEntry.sheet, key, pp.x, pp.y, pp.w, pp.h, activeClampAxis);
                                  setPartDragPreview({ key, x: pp.x, y: pp.y, blocked: initCheck.blocked, outside: initCheck.outside });
                                }}
                                onPointerMove={(e) => {
                                  const d = partDragRef.current;
                                  if (!d || d.key !== key || d.pointerId !== e.pointerId) return;
                                  e.stopPropagation();
                                  const delta = clientDeltaToCanon(
                                    e.currentTarget.ownerSVGElement,
                                    e.clientX - d.startClientX,
                                    e.clientY - d.startClientY,
                                  );
                                  const snapped = computeSnappedPos(
                                    activeEntry.sheet,
                                    key,
                                    d.origX + delta.dx,
                                    d.origY + delta.dy,
                                    d.w,
                                    d.h,
                                    activeClampAxis,
                                  );
                                  const check = checkPartClearance(activeEntry.sheet, key, snapped.x, snapped.y, d.w, d.h, activeClampAxis);
                                  setPartDragPreview({ key, x: snapped.x, y: snapped.y, blocked: check.blocked, outside: check.outside });
                                }}
                                onPointerUp={(e) => {
                                  const d = partDragRef.current;
                                  if (!d || d.key !== key || d.pointerId !== e.pointerId) return;
                                  e.stopPropagation();
                                  try { e.currentTarget.releasePointerCapture?.(e.pointerId); } catch {}
                                  const delta = clientDeltaToCanon(
                                    e.currentTarget.ownerSVGElement,
                                    e.clientX - d.startClientX,
                                    e.clientY - d.startClientY,
                                  );
                                  const snapped = computeSnappedPos(
                                    activeEntry.sheet,
                                    key,
                                    d.origX + delta.dx,
                                    d.origY + delta.dy,
                                    d.w,
                                    d.h,
                                    activeClampAxis,
                                  );
                                  const check = checkPartClearance(activeEntry.sheet, key, snapped.x, snapped.y, d.w, d.h, activeClampAxis);
                                  partDragRef.current = null;
                                  setPartDragPreview(null);
                                  if (Math.abs(snapped.x - d.origX) > 0.05 || Math.abs(snapped.y - d.origY) > 0.05) {
                                    const deg = effectiveRotDeg(pp);
                                    commitPlacementsWithUndo((prev) => ({
                                      ...prev,
                                      [key]: {
                                        ...(prev[key] ?? {}),
                                        sheetIndex: activeEntry.sheet.index,
                                        x: snapped.x,
                                        y: snapped.y,
                                        rotated: deg === 90 || deg === 270,
                                        rotDeg: deg,
                                        mirrorX: Boolean(pp.mirrorX),
                                        mirrorY: Boolean(pp.mirrorY),
                                        unplaced: false,
                                      },
                                    }));
                                    if (check.outside) {
                                      showNotice("Part parked outside sheet — return inside before CNC export.", "err");
                                    } else if (check.blocked) {
                                      showNotice(`Clearance conflict (min gap ${check.gap.toFixed(2)}mm).`, "warn");
                                    }
                                  }
                                }}
                              >
                                <rect
                                  x={pos.x}
                                  y={pos.y}
                                  width={pp.w}
                                  height={pp.h}
                                  fill={fill}
                                  stroke={stroke}
                                  strokeWidth={isSelected || isOut || isLockedPart ? 4 : 2}
                                  strokeDasharray={isBad ? "10 6" : isLockedPart ? "8 4" : undefined}
                                />
                                {isLockedPart && (
                                  <text
                                    x={pos.x + 10}
                                    y={pos.y + 18}
                                    fill="#b45309"
                                    fontSize={16}
                                    fontWeight="800"
                                    fontFamily="JetBrains Mono, monospace"
                                    pointerEvents="none"
                                  >
                                    LOCK
                                  </text>
                                )}
                                <text
                                  x={pos.x + pp.w / 2}
                                  y={pos.y + pp.h / 2}
                                  textAnchor="middle"
                                  dominantBaseline="middle"
                                  fill={isOut ? "#b91c1c" : isDark ? "#e2e8f0" : "#1e293b"}
                                  fontSize={Math.max(12, Math.min(28, Math.min(pp.w, pp.h) * 0.14))}
                                  fontFamily="JetBrains Mono, monospace"
                                  pointerEvents="none"
                                >
                                  {pp.part.partNumber ? `#${pp.part.partNumber} ` : ""}
                                  {pp.part.name.slice(0, 18)}
                                </text>
                                {isOut && (
                                  <g pointerEvents="none">
                                    <rect
                                      x={pos.x + pp.w / 2 - 28}
                                      y={pos.y - 26}
                                      width={56}
                                      height={22}
                                      rx={4}
                                      fill="#ef4444"
                                    />
                                    <text
                                      x={pos.x + pp.w / 2}
                                      y={pos.y - 11}
                                      textAnchor="middle"
                                      fill="#ffffff"
                                      fontSize={13}
                                      fontWeight="800"
                                      fontFamily="JetBrains Mono, monospace"
                                    >
                                      OUT
                                    </text>
                                  </g>
                                )}
                              </g>
                            );
                          })}
                        </g>

                        {/* Start-Point Markers & Manual-Hole Auto-Snap Tethers */}
                        <g pointerEvents="none">
                          {Object.values(activeResolvedStartPoints.byPart).map((r) => {
                            const sPt = mirrorPoint(r.pointSheet[0], r.pointSheet[1], SW, SH, settings.nestFrom);
                            const arrowMm = 42;
                            const tPt = mirrorPoint(
                              r.pointSheet[0] + r.tangentSheet[0] * arrowMm,
                              r.pointSheet[1] + r.tangentSheet[1] * arrowMm,
                              SW,
                              SH,
                              settings.nestFrom,
                            );
                            const col =
                              r.source === "manual-hole-auto"
                                ? "#10b981"
                                : r.source === "manual"
                                  ? "#f59e0b"
                                  : "#0ea5e9";
                            const adx = tPt.x - sPt.x;
                            const ady = tPt.y - sPt.y;
                            const alen = Math.hypot(adx, ady) || 1;
                            const ux = adx / alen;
                            const uy = ady / alen;
                            const head = 10;
                            const headPts = `${tPt.x},${tPt.y} ${tPt.x - ux * head - uy * (head * 0.55)},${tPt.y - uy * head + ux * (head * 0.55)} ${tPt.x - ux * head + uy * (head * 0.55)},${tPt.y - uy * head - ux * (head * 0.55)}`;
                            return (
                              <g key={`prep-start-${r.partIndex}`}>
                                {r.source === "manual-hole-auto" && (r.anchorHoles ?? (r.anchorHole ? [r.anchorHole] : [])).map((ah, hi) => {
                                  const hPt = mirrorPoint(ah[0], ah[1], SW, SH, settings.nestFrom);
                                  return (
                                    <line
                                      key={`prep-tether-${hi}`}
                                      x1={hPt.x}
                                      y1={hPt.y}
                                      x2={sPt.x}
                                      y2={sPt.y}
                                      stroke="#10b981"
                                      strokeWidth={2.4}
                                      strokeDasharray="8 6"
                                      strokeOpacity={0.9}
                                    />
                                  );
                                })}
                                <line x1={sPt.x} y1={sPt.y} x2={tPt.x} y2={tPt.y} stroke={col} strokeWidth={2.8} />
                                <polygon points={headPts} fill={col} />
                                {r.source === "manual" ? (
                                  <polygon
                                    points={`${sPt.x},${sPt.y - 9} ${sPt.x + 9},${sPt.y} ${sPt.x},${sPt.y + 9} ${sPt.x - 9},${sPt.y}`}
                                    fill={col}
                                    stroke={isDark ? "#0f172a" : "#ffffff"}
                                    strokeWidth={2}
                                  />
                                ) : (
                                  <circle
                                    cx={sPt.x}
                                    cy={sPt.y}
                                    r={r.source === "manual-hole-auto" ? 8 : 6.5}
                                    fill={col}
                                    stroke={isDark ? "#0f172a" : "#ffffff"}
                                    strokeWidth={2}
                                  />
                                )}
                              </g>
                            );
                          })}
                          {startPointMode && startEdgeHover && (() => {
                            const hPt = mirrorPoint(startEdgeHover.pointSheet[0], startEdgeHover.pointSheet[1], SW, SH, settings.nestFrom);
                            const tPt = mirrorPoint(
                              startEdgeHover.pointSheet[0] + startEdgeHover.tangentSheet[0] * 50,
                              startEdgeHover.pointSheet[1] + startEdgeHover.tangentSheet[1] * 50,
                              SW,
                              SH,
                              settings.nestFrom,
                            );
                            return (
                              <g>
                                <line x1={hPt.x} y1={hPt.y} x2={tPt.x} y2={tPt.y} stroke="#f59e0b" strokeWidth={3.2} />
                                <circle
                                  cx={hPt.x}
                                  cy={hPt.y}
                                  r={startEdgeHover.snappedTo === "edge" ? 10 : 13}
                                  fill="#f59e0b"
                                  fillOpacity={0.35}
                                  stroke="#f59e0b"
                                  strokeWidth={2.8}
                                />
                                <circle cx={hPt.x} cy={hPt.y} r={4} fill="#ffffff" />
                              </g>
                            );
                          })()}
                        </g>

                        {/* Clamp Holes Layer: interactive in Clamp Holes mode, subtle reference in Move Parts or Start Point mode */}
                        <g pointerEvents={editorMode === "clamps" && !startPointMode ? "auto" : "none"} opacity={editorMode === "clamps" ? 1 : 0.45}>
                          {activeEntry.holes.map((h, idx) => {
                            const isHoleDragging = holeDragPreview?.idx === idx;
                            const liveX = isHoleDragging ? holeDragPreview!.x : h.x;
                            const liveY = isHoleDragging ? holeDragPreview!.y : h.y;
                            const pt = mirrorPoint(liveX, liveY, SW, SH, settings.nestFrom);
                            const dragBlocked = isHoleDragging && !holeDragPreview!.check.ok;
                            const activeCutBitMm = resolveSheetCutParams(activeEntry.sheet, settings).bitMm;
                            const markerDia = h.markerDiameter ?? 10;
                            const clearance = measureClampHeadClearance(
                              activeEntry.sheet,
                              margin,
                              liveX,
                              liveY,
                              activeCutBitMm,
                              markerDia,
                            );
                            const col = dragBlocked ? "#ef4444" : clearance.color;
                            const outerR = markerDia / 2; // True 10mm Ø screw head (r = 5mm)
                            const innerR = Math.max(1.5, h.diameter / 2); // True 4mm or 6mm drill dot
                            const headEdgePt = mirrorPoint(clearance.headEdgeX, clearance.headEdgeY, SW, SH, settings.nestFrom);
                            const partEdgePt = mirrorPoint(clearance.nearestPartX, clearance.nearestPartY, SW, SH, settings.nestFrom);
                            const showDimLine = Number.isFinite(clearance.headToPartMm) && clearance.headToPartMm >= 0 && clearance.centerToPartMm <= 180;
                            const midX = (headEdgePt.x + partEdgePt.x) / 2;
                            const midY = (headEdgePt.y + partEdgePt.y) / 2;
                            const dimText = `${clearance.headToPartMm.toFixed(1)}mm`;
                            return (
                              <g
                                key={`hole-${idx}`}
                                style={{
                                  cursor: editorMode === "clamps"
                                    ? clampAddMode
                                      ? "crosshair"
                                      : dragBlocked
                                        ? "not-allowed"
                                        : "grab"
                                    : "default",
                                }}
                                onPointerDown={(e) => {
                                  if (editorMode !== "clamps" || clampAddMode || !setSettings || e.button !== 0) return;
                                  e.stopPropagation();
                                  e.currentTarget.setPointerCapture?.(e.pointerId);
                                  holeDragRef.current = { idx, pointerId: e.pointerId };
                                  setHoleDragPreview({ idx, x: h.x, y: h.y, check: validateClampPoint(activeEntry, h.x, h.y) });
                                }}
                                onPointerMove={(e) => {
                                  const d = holeDragRef.current;
                                  if (!d || d.idx !== idx || d.pointerId !== e.pointerId) return;
                                  e.stopPropagation();
                                  const nextPt = clientToCanon(e.currentTarget.ownerSVGElement, activeEntry, e.clientX, e.clientY);
                                  if (nextPt) {
                                    setHoleDragPreview({ idx, x: nextPt.x, y: nextPt.y, check: validateClampPoint(activeEntry, nextPt.x, nextPt.y) });
                                  }
                                }}
                                onPointerUp={(e) => {
                                  const d = holeDragRef.current;
                                  if (!d || d.idx !== idx || d.pointerId !== e.pointerId) return;
                                  e.stopPropagation();
                                  try { e.currentTarget.releasePointerCapture?.(e.pointerId); } catch {}
                                  const nextPt = clientToCanon(e.currentTarget.ownerSVGElement, activeEntry, e.clientX, e.clientY);
                                  holeDragRef.current = null;
                                  setHoleDragPreview(null);
                                  if (nextPt) {
                                    const check = validateClampPoint(activeEntry, nextPt.x, nextPt.y);
                                    if (!check.ok) {
                                      showNotice(`${check.message ?? "Blocked clamp-hole location"} — reverted.`, "err");
                                      return;
                                    }
                                    const base = activeEntry.holes.map((ch) => ({
                                      x: ch.x,
                                      y: ch.y,
                                      ...(ch.side ? { side: ch.side } : {}),
                                    }));
                                    base[idx] = { ...base[idx], x: nextPt.x, y: nextPt.y };
                                    commitManualHoles(activeEntry.clampKey, base);
                                  }
                                }}
                                onContextMenu={(e) => {
                                  if (editorMode !== "clamps" || !setSettings) return;
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const next = activeEntry.holes
                                    .filter((_, i) => i !== idx)
                                    .map((ch) => ({ x: ch.x, y: ch.y, ...(ch.side ? { side: ch.side } : {}) }));
                                  commitManualHoles(activeEntry.clampKey, next);
                                }}
                              >
                                <title>
                                  {`Hole #${idx + 1} (${Math.round(h.x)}, ${Math.round(h.y)}) · Head Ø${markerDia}mm · Drill Ø${h.diameter}mm × ${h.depth}mm (T${h.toolNumber}${h.sourceSheetLabel ? ` · ${h.sourceSheetLabel}` : ""}) · Head→Part: ${clearance.headToPartMm.toFixed(1)}mm · Bit gap: ${clearance.bitEdgeGapMm.toFixed(1)}mm (target ≥7.0mm) · Drag to move, right-click to delete`}
                                </title>
                                {showDimLine && (
                                  <g pointerEvents="none">
                                    <line
                                      x1={headEdgePt.x}
                                      y1={headEdgePt.y}
                                      x2={partEdgePt.x}
                                      y2={partEdgePt.y}
                                      stroke={col}
                                      strokeWidth={1.6}
                                      strokeDasharray="3 2"
                                    />
                                    <circle cx={partEdgePt.x} cy={partEdgePt.y} r={2} fill={col} />
                                    <rect
                                      x={midX + 4}
                                      y={midY - 8}
                                      width={44}
                                      height={14}
                                      rx={3}
                                      fill={col}
                                      fillOpacity={0.94}
                                    />
                                    <text
                                      x={midX + 26}
                                      y={midY + 2}
                                      textAnchor="middle"
                                      fill="#ffffff"
                                      fontSize={9}
                                      fontWeight="700"
                                      fontFamily="JetBrains Mono, monospace"
                                    >
                                      {dimText}
                                    </text>
                                  </g>
                                )}
                                <circle cx={pt.x} cy={pt.y} r={Math.max(outerR + 8, 18)} fill="transparent" />
                                <circle
                                  cx={pt.x}
                                  cy={pt.y}
                                  r={outerR}
                                  fill={col}
                                  fillOpacity={dragBlocked || clearance.status !== "safe" ? 0.28 : 0.16}
                                  stroke={col}
                                  strokeWidth={dragBlocked ? 2.2 : 1.5}
                                />
                                {dragBlocked ? (
                                  <g stroke="#ef4444" strokeWidth={2.5} strokeLinecap="round" pointerEvents="none">
                                    <line x1={pt.x - 4} y1={pt.y - 4} x2={pt.x + 4} y2={pt.y + 4} />
                                    <line x1={pt.x + 4} y1={pt.y - 4} x2={pt.x - 4} y2={pt.y + 4} />
                                  </g>
                                ) : (
                                  <circle cx={pt.x} cy={pt.y} r={innerR} fill={col} />
                                )}
                                <text
                                  x={pt.x + outerR + 4}
                                  y={pt.y + 3}
                                  fill={col}
                                  fontSize={10}
                                  fontWeight="700"
                                  fontFamily="JetBrains Mono, monospace"
                                  pointerEvents="none"
                                >
                                  #{idx + 1}
                                </text>
                              </g>
                            );
                          })}
                          {/* Live Add-Hole Hover Preview: true 10mm screw head ring + inner drill dot + colored distance readout */}
                          {editorMode === "clamps" && clampAddMode && holeHoverPreview && !holeDragPreview && (() => {
                            const pt = mirrorPoint(holeHoverPreview.x, holeHoverPreview.y, SW, SH, settings.nestFrom);
                            const valid = holeHoverPreview.check.ok;
                            const activeCutBitMm = resolveSheetCutParams(activeEntry.sheet, settings).bitMm;
                            const clearance = measureClampHeadClearance(activeEntry.sheet, margin, holeHoverPreview.x, holeHoverPreview.y, activeCutBitMm, 10);
                            const col = valid ? clearance.color : "#ef4444";
                            const outerR = 5; // Exact Ø10mm screw head
                            const innerR = Math.max(1.5, activeEntry.pilotDia / 2);
                            const headEdgePt = mirrorPoint(clearance.headEdgeX, clearance.headEdgeY, SW, SH, settings.nestFrom);
                            const partEdgePt = mirrorPoint(clearance.nearestPartX, clearance.nearestPartY, SW, SH, settings.nestFrom);
                            const showDimLine = Number.isFinite(clearance.headToPartMm) && clearance.headToPartMm >= 0 && clearance.centerToPartMm <= 180;
                            const midX = (headEdgePt.x + partEdgePt.x) / 2;
                            const midY = (headEdgePt.y + partEdgePt.y) / 2;
                            return (
                              <g pointerEvents="none">
                                {showDimLine && (
                                  <g>
                                    <line
                                      x1={headEdgePt.x}
                                      y1={headEdgePt.y}
                                      x2={partEdgePt.x}
                                      y2={partEdgePt.y}
                                      stroke={col}
                                      strokeWidth={1.6}
                                      strokeDasharray="3 2"
                                    />
                                    <rect x={midX + 4} y={midY - 8} width={48} height={14} rx={3} fill={col} />
                                    <text x={midX + 28} y={midY + 2} textAnchor="middle" fill="#ffffff" fontSize={9} fontWeight="700" fontFamily="JetBrains Mono, monospace">
                                      {clearance.headToPartMm.toFixed(1)}mm
                                    </text>
                                  </g>
                                )}
                                <circle
                                  cx={pt.x}
                                  cy={pt.y}
                                  r={outerR}
                                  fill={col}
                                  fillOpacity={valid ? 0.18 : 0.24}
                                  stroke={col}
                                  strokeWidth={1.8}
                                  strokeDasharray={valid ? undefined : "3 2"}
                                />
                                {valid ? (
                                  <circle cx={pt.x} cy={pt.y} r={innerR} fill={col} />
                                ) : (
                                  <g stroke="#ef4444" strokeWidth={2.2} strokeLinecap="round">
                                    <line x1={pt.x - 4} y1={pt.y - 4} x2={pt.x + 4} y2={pt.y + 4} />
                                    <line x1={pt.x + 4} y1={pt.y - 4} x2={pt.x - 4} y2={pt.y + 4} />
                                  </g>
                                )}
                                {!valid && holeHoverPreview.check.message && (
                                  <g>
                                    <rect
                                      x={pt.x + outerR + 8}
                                      y={pt.y - 11}
                                      width={Math.max(96, holeHoverPreview.check.message.length * 6.8 + 16)}
                                      height={20}
                                      rx={4}
                                      fill="#ef4444"
                                    />
                                    <text
                                      x={pt.x + outerR + 16}
                                      y={pt.y + 3}
                                      fill="#ffffff"
                                      fontSize={10}
                                      fontWeight="700"
                                      fontFamily="JetBrains Mono, monospace"
                                    >
                                      {holeHoverPreview.check.message}
                                    </text>
                                  </g>
                                )}
                              </g>
                            );
                          })()}
                        </g>

                        {/* Marquee multi-select box in Move & Mirror mode */}
                        {editorMode === "move" && marqueeBox && (
                          <rect
                            x={marqueeBox.x}
                            y={marqueeBox.y}
                            width={marqueeBox.w}
                            height={marqueeBox.h}
                            fill="rgba(14,165,233,0.12)"
                            stroke="#0284c7"
                            strokeWidth={3}
                            strokeDasharray="10 6"
                            pointerEvents="none"
                          />
                        )}
                      </svg>
                    </div>
                  );
                })()}
              </div>

              {/* BOTTOM READOUT STRIP */}
              <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-white/10 bg-white dark:bg-ink-900 px-3 py-1.5 text-[11px]">
                {editorMode === "clamps" ? (
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="inline-flex items-center gap-1 text-ink-400 whitespace-nowrap">
                      <Lock size={11} /> Parts locked
                    </span>
                    <span aria-hidden="true" className="text-ink-400">·</span>
                    {activeEntry.holes.length === 0 ? (
                      <span className="text-ink-400">
                        {activeEntry.eligible
                          ? clampAddMode
                            ? "Click anywhere on the sheet to add a clamp hole. Switching sheets keeps Add Hole ON."
                            : "No clamp holes yet. Click Add Hole to place holes by hand."
                          : !clampPilotTool
                            ? isIzzat
                              ? "Enable T5 Ø4.9mm drill in Settings → Tools."
                              : "Enable T4 Ø4mm tool in Settings → Tools."
                            : `Sheet thickness (${activeEntry.sheet.thickness}mm) must exceed ${activeEntry.pilotDepth}mm depth.`}
                      </span>
                    ) : (
                      <>
                      {(() => {
                        let safeCnt = 0;
                        let warnCnt = 0;
                        let dangerCnt = 0;
                        for (const ch of activeEntry.holes) {
                          const st = ch.clearanceStatus ?? (ch.warnCloseMm !== undefined ? "warn" : "safe");
                          if (st === "danger") dangerCnt += 1;
                          else if (st === "warn") warnCnt += 1;
                          else safeCnt += 1;
                        }
                        return (
                          <span className="inline-flex items-center gap-1.5 rounded border border-ink-200 bg-surface-50 px-2 py-0.5 text-[10.5px] font-medium text-ink-600 dark:border-ink-700 dark:bg-ink-900/60 dark:text-ink-200 whitespace-nowrap">
                            {safeCnt > 0 && <span className="text-emerald-700 dark:text-emerald-300">● {safeCnt} safe</span>}
                            {warnCnt > 0 && <span className="text-amber-700 dark:text-amber-300">● {warnCnt} tight</span>}
                            {dangerCnt > 0 && <span className="text-red-700 dark:text-red-300">● {dangerCnt} too close</span>}
                          </span>
                        );
                      })()}
                      {activeEntry.holes.map((h, idx) => {
                        const status = h.clearanceStatus ?? (h.warnCloseMm !== undefined ? "warn" : "safe");
                        const badgeClass =
                          status === "danger"
                            ? "border-red-500/60 bg-red-50 text-red-800 dark:bg-red-950/60 dark:text-red-200"
                            : status === "warn"
                              ? "border-amber-500/60 bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
                              : "border-emerald-500/50 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200";
                        return (
                          <span
                            key={`hole-row-${idx}`}
                            className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono tabular-nums ${badgeClass}`}
                            title={`Screw head Ø${h.markerDiameter ?? 10}mm · Drill Ø${h.diameter}mm × ${h.depth}mm (T${h.toolNumber}${h.sourceSheetLabel ? ` · ${h.sourceSheetLabel}` : ""})`}
                          >
                            <span
                              className="inline-block h-2 w-2 rounded-full"
                              style={{ backgroundColor: clampClearanceColor(status) }}
                            />
                            <strong>#{idx + 1}</strong>
                            <span>X{Math.round(h.x)} Y{Math.round(h.y)}</span>
                            {h.headToPartMm !== undefined && (
                              <span>
                                H→P <strong>{h.headToPartMm.toFixed(1)}mm</strong>
                              </span>
                            )}
                            {h.bitEdgeGapMm !== undefined && (
                              <span className="opacity-85">
                                (bit {h.bitEdgeGapMm.toFixed(1)}mm)
                              </span>
                            )}
                            {setSettings && (
                              <button
                                type="button"
                                onClick={() => {
                                  const next = activeEntry.holes
                                    .filter((_, i) => i !== idx)
                                    .map((ch) => ({ x: ch.x, y: ch.y, ...(ch.side ? { side: ch.side } : {}) }));
                                  commitManualHoles(activeEntry.clampKey, next);
                                }}
                                className="text-red-600 hover:text-red-700 dark:text-red-400 cursor-pointer"
                                aria-label={`Delete hole ${idx + 1}`}
                                title="Delete hole"
                              >
                                <Trash2 size={11} />
                              </button>
                            )}
                          </span>
                        );
                      })}
                      </>
                    )}
                    {activeResolvedStartPoints.autoSnap && (
                      <span className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-50 px-2 py-0.5 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200 whitespace-nowrap">
                        Start auto-snapped to {activeEntry.sheet.placed[activeResolvedStartPoints.autoSnap.partIndex]?.part.name}
                      </span>
                    )}
                    {startEdgeHover && startPointMode && (
                      <span className="font-mono text-[10.5px] text-amber-700 dark:text-amber-300 whitespace-nowrap tabular-nums">
                        Edge X{Math.round(startEdgeHover.pointSheet[0])} Y{Math.round(startEdgeHover.pointSheet[1])} ({startEdgeHover.snappedTo})
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono tabular-nums text-ink-300 min-w-0">
                    {isGroupSelected ? (
                      <span className="font-sans font-semibold text-sky-700 dark:text-sky-300">
                        {activeSelectionKeys.size} parts selected · Arrows step by {nudgeStepMode === "gap" ? `${activeGapMm.toFixed(2)}mm gap` : `${resolveArrowStepMm(nudgeStepMode, activeGapMm)}mm`} (Shift=10×, Alt=1mm)
                      </span>
                    ) : selectedPlaced ? (
                      <>
                        <span className="font-sans font-semibold text-ink-100 truncate max-w-[200px]">
                          {selectedPlaced.pp.part.partNumber ? `#${selectedPlaced.pp.part.partNumber} ` : ""}
                          {selectedPlaced.pp.part.name}
                        </span>
                        {cncLockedInstanceKeys.has(selectedPlaced.pp.instanceKey ?? "") && (
                          <span className="inline-flex items-center gap-0.5 text-amber-700 dark:text-amber-300 font-sans font-semibold">
                            <Lock size={10} /> CNC Locked
                          </span>
                        )}
                        <span aria-hidden="true" className="text-ink-400">·</span>
                        <span>X{roundMm2(selectedPlaced.pp.x)} Y{roundMm2(selectedPlaced.pp.y)}</span>
                        <span aria-hidden="true" className="text-ink-400">·</span>
                        <span>{roundMm2(selectedPlaced.pp.w)}×{roundMm2(selectedPlaced.pp.h)}mm</span>
                        {project && setProject && (() => {
                          const pIdx = activeEntry.sheet.placed.findIndex((p) => p.instanceKey === selectedPlaced.pp.instanceKey);
                          if (pIdx < 0) return null;
                          const rStart = activeResolvedStartPoints.byPart[pIdx];
                          if (rStart?.source !== "manual") return null;
                          return (
                            <>
                              <span aria-hidden="true" className="text-ink-400">·</span>
                              <button
                                type="button"
                                onClick={() => commitResetPartStartPoint(pIdx)}
                                className="rounded border border-amber-500/45 bg-amber-50 dark:bg-amber-950/40 px-1.5 py-px font-sans text-[11px] text-amber-800 dark:text-amber-200 hover:bg-amber-100 cursor-pointer"
                                title="Clear custom start point and restore auto-snap"
                              >
                                Reset Start
                              </button>
                            </>
                          );
                        })()}
                        <span aria-hidden="true" className="text-ink-400">·</span>
                        <span>{effectiveRotDeg(selectedPlaced.pp)}°</span>
                      </>
                    ) : (
                      <span className="font-sans text-ink-400">
                        Click or drag-select parts (Shift+click for group). Arrows step by exact gap ({activeGapMm.toFixed(2)}mm) and stop cleanly before overlap.
                      </span>
                    )}
                    <span aria-hidden="true" className="text-ink-400">·</span>
                    <span
                      className={
                        activeAudit && activeAudit.outOfBoundsIndices.size > 0
                          ? "text-red-700 dark:text-red-400 font-semibold"
                          : activeAudit && activeAudit.collidingIndices.size > 0
                            ? "text-amber-700 dark:text-amber-300 font-semibold"
                            : "text-emerald-700 dark:text-emerald-300"
                      }
                    >
                      {activeAudit && activeAudit.outOfBoundsIndices.size > 0
                        ? `${activeAudit.outOfBoundsIndices.size} outside sheet — return inside before CNC export`
                        : activeAudit && activeAudit.collidingIndices.size > 0
                          ? `${activeAudit.collidingIndices.size} overlap`
                          : `Clearance ≥${activeGapMm.toFixed(2)}mm OK`}
                    </span>
                  </div>
                )}

                <span className="text-ink-400 font-mono tabular-nums whitespace-nowrap hidden md:inline">
                  {activeEntry.flatIndex + 1}/{entries.length}
                </span>
              </div>
            </div>
          )
        )}

        {/* COLLAPSIBLE UNPLACED PARTS TRAY */}
        {!trayOpen && editorMode === "move" && (
          <button
            type="button"
            onClick={() => setTrayOpen(true)}
            aria-label={`Unfold Unplaced Parts (${totalUnplacedCount})`}
            title={`Unfold Unplaced Parts (${totalUnplacedCount})`}
            className={`w-9 shrink-0 flex flex-col items-center justify-center gap-2 border-l border-slate-200 dark:border-white/10 cursor-pointer transition-colors ${
              totalUnplacedCount > 0
                ? "bg-amber-50/90 text-amber-800 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-950/60"
                : "bg-white text-ink-300 hover:bg-slate-50 hover:text-ink-100 dark:bg-ink-900 dark:hover:bg-white/[0.05]"
            }`}
          >
            <ChevronLeft size={14} className="shrink-0" />
            <Inbox size={13} className="shrink-0" />
            <span className="text-[11px] font-semibold whitespace-nowrap tracking-wide [writing-mode:vertical-rl] rotate-180">
              Unplaced ({totalUnplacedCount})
            </span>
          </button>
        )}
        {trayOpen && (
          <aside className="w-72 max-w-full shrink-0 flex flex-col border-l border-slate-200 dark:border-white/10 bg-white dark:bg-ink-900">
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-slate-200 dark:border-white/10 px-3 py-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <Inbox size={13} className="text-amber-600 dark:text-amber-400 shrink-0" />
                <h2 className="text-[12.5px] font-semibold text-ink-100 whitespace-nowrap">
                  Unplaced Parts <span className="font-mono tabular-nums text-ink-400">({totalUnplacedCount})</span>
                </h2>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {groupUnplacedItems.some((u) => Boolean(u.item.part)) && canEditParts && (
                  <button
                    type="button"
                    onClick={() => handleInsertGroupUnplaced()}
                    className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:underline whitespace-nowrap cursor-pointer"
                    title="Append all returned parts into open sheet gaps first (toe kicks never open extra sheets)"
                  >
                    Add All
                  </button>
                )}
                {unplacedItems.length > 0 && canEditParts && (
                  <button
                    type="button"
                    onClick={handleRestoreAllUnplaced}
                    className="text-[11px] font-medium text-sky-700 dark:text-sky-300 hover:underline whitespace-nowrap cursor-pointer"
                  >
                    Restore
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setTrayOpen(false)}
                  aria-label="Fold Unplaced Parts tray"
                  title="Fold Unplaced Parts tray"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] border border-slate-200 dark:border-white/10 text-ink-300 hover:bg-slate-100 hover:text-ink-100 dark:hover:bg-white/[0.08] cursor-pointer transition-colors"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-white/[0.06]">
              {totalUnplacedCount === 0 ? (
                <div className="p-4 text-[12px] text-ink-400">
                  No unplaced parts. Use <strong className="text-ink-200">Delete Sheet</strong> to return a whole sheet here, or select a part in <strong className="text-ink-200">Move &amp; Mirror</strong> mode and click <strong className="text-ink-200">To Tray</strong>.
                </div>
              ) : (
                <>
                  {groupUnplacedItems.map((u) => {
                    const key = `grp:${u.groupKey}:${u.indexInGroup}:${u.item.instanceKey ?? u.item.name}`;
                    return (
                      <div key={key} className="p-3 space-y-1.5 bg-amber-50/35 dark:bg-amber-950/15">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[12px] font-semibold text-ink-100 truncate">
                                {u.item.name}
                              </span>
                            </div>
                            <div className="font-mono text-[10.5px] tabular-nums text-ink-400">
                              {Math.round(u.item.w)}×{Math.round(u.item.h)}mm · {u.matTitle} {u.thickness}mm
                            </div>
                          </div>
                          <span className="shrink-0 rounded-[3px] border border-amber-500/35 bg-amber-100/70 dark:bg-amber-900/40 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-200">
                            Returned
                          </span>
                        </div>
                        {u.item.part && canEditParts && (
                          <Btn
                            size="sm"
                            variant="ok"
                            onClick={() => handleInsertGroupUnplaced(u.groupKey, u.indexInGroup)}
                            className="w-full justify-center whitespace-nowrap"
                          >
                            <Plus size={11} /> Add to Nest
                          </Btn>
                        )}
                      </div>
                    );
                  })}
                  {unplacedItems.map((item) => {
                    const compatible = activeEntry ? item.groupKey === activeEntry.group.key : false;
                    const matchingSheet = entries.find((e) => e.group.key === item.groupKey);
                    return (
                      <div key={item.instanceKey} className="p-3 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[12px] font-semibold text-ink-100 truncate">
                              {item.partNumber ? `#${item.partNumber} ` : ""}
                              {item.name}
                            </div>
                            <div className="font-mono text-[10.5px] tabular-nums text-ink-400">
                              {item.w}×{item.h}mm · {item.matTitle} {item.thickness}mm
                            </div>
                          </div>
                          <span className="shrink-0 rounded-[3px] border border-sky-500/30 bg-sky-50 dark:bg-sky-900/30 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-sky-800 dark:text-sky-200">
                            Parked
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {compatible && activeEntry ? (
                            <Btn
                              size="sm"
                              variant="ok"
                              disabled={!canEditParts}
                              onClick={() => handlePlaceUnplacedOnCurrentSheet(item)}
                              className="w-full justify-center whitespace-nowrap"
                            >
                              Place on Sheet #{activeEntry.sheet.index + 1}
                            </Btn>
                          ) : matchingSheet ? (
                            <Btn
                              size="sm"
                              variant="default"
                              onClick={() => {
                                setViewLayout("sheet");
                                jumpToSheet(matchingSheet.flatIndex);
                              }}
                              className="w-full justify-center whitespace-nowrap"
                            >
                              Go to {item.matTitle} {item.thickness}mm
                            </Btn>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* IN-APP DELETE SHEET CONFIRMATION MODAL */}
      {pendingDeleteEntry && (() => {
        const spareCount = pendingDeleteEntry.sheet.placed.filter((p) => isSpareToeKickPart(p.part)).length;
        const realCount = pendingDeleteEntry.sheet.placed.length - spareCount;
        return (
          <div
            className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/55 backdrop-blur-[1px] p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sheet-prep-delete-title"
            onClick={() => setPendingDeleteEntry(null)}
          >
            <div
              className="w-full max-w-md rounded-[8px] border border-slate-200 dark:border-white/[0.12] bg-white dark:bg-ink-850 p-4 shadow-xl space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-rose-500/40 bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-300">
                  <Trash2 size={15} />
                </span>
                <div className="min-w-0 space-y-1">
                  <h2 id="sheet-prep-delete-title" className="text-[13.5px] font-semibold text-ink-100">
                    Delete {pendingDeleteEntry.label}?
                  </h2>
                  <p className="text-[11.5px] leading-relaxed text-ink-300">
                    <strong className="text-ink-100 tabular-nums">
                      {realCount} part{realCount === 1 ? "" : "s"}
                    </strong>{" "}
                    will be returned to <strong className="text-ink-100">Unplaced Parts</strong>
                    {spareCount > 0 ? ` (${spareCount} spare toe-kick strip${spareCount === 1 ? "" : "s"} will be cleared)` : ""}
                    . All other sheets stay untouched.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-200/80 dark:border-white/[0.08]">
                <Btn size="sm" variant="default" onClick={() => setPendingDeleteEntry(null)}>
                  Cancel
                </Btn>
                <Btn
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    const target = pendingDeleteEntry;
                    setPendingDeleteEntry(null);
                    handleDeleteSheetToUnplaced(target);
                  }}
                >
                  <Trash2 size={12} /> Delete &amp; Move to Unplaced
                </Btn>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
