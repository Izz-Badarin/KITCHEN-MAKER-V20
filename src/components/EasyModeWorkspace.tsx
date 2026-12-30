import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
  FileText,
  FolderOpen,
  FolderPlus,
  Home,
  Image as ImageIcon,
  Layers,
  Link2,
  Maximize2,
  Moon,
  MoreHorizontal,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  Printer,
  Redo2,
  RotateCcw,
  RotateCw,
  Save,
  ShieldCheck,
  Sun,
  Trash2,
  Undo2,
  Wrench,
  X,
} from "lucide-react";
import type {
  Cabinet,
  CabinetGroup,
  CabinetHandleFinish,
  CabinetHandleStyle,
  CountertopEdgeProfile,
  DoorSpec,
  DrawerSpec,
  ProjectInfo,
  RoomConfig,
  Settings,
  ShowroomFloorMaterial,
  ShowroomLightingMood,
} from "../types";
import type { CabinetViewer } from "../three/scene";
import { ThreeCanvas } from "./ThreeCanvas";
import { CatalogThumb } from "./CatalogThumb";
import {
  EASY_CABINET_CHOICES,
  EASY_FINISH_SWATCHES,
  HANDLE_FINISH_OPTIONS,
  HANDLE_STYLE_OPTIONS,
  READY_MADE_ROOMS,
  SHOWROOM_FLOOR_OPTIONS,
  SHOWROOM_LIGHTING_MOODS,
  buildSimplePartsSummary,
  estimateEasyProjectPrice,
  simplePartsSummaryHtml,
  type ReadyMadeRoomTemplate,
} from "../lib/easyMode";
import { findCatalogPreset, swapCabinetWithPreset } from "../lib/catalog";
import {
  COUNTERTOP_FINISH_PRESETS,
  KITCHEN_STUDIO_THEMES,
  applyCabinetFinishColor,
  applyStudioThemeToProject,
} from "../lib/cabinetFinishes";
import {
  assignCabinetsToGroupWithNames,
  filterVisibleCabinets,
  getCabinetGroups,
  nextGroupName,
  stripGroupPrefix,
} from "../lib/cabinetGroups";
import { createRectangularRoom, createRoomOpening, findRoomPlacement, getRoomDimensions } from "../lib/roomPlanner";
import { effectiveDrawerHoleY } from "../lib/model";
import { clientPresentationPackHtml, openPrintWindow } from "../lib/export";
import { mkDoor, mkDrawer, uid } from "../lib/defaults";
import { useI18n } from "../lib/i18n";
import { toggleUiTheme, useUiTheme } from "../lib/theme";
import {
  EASY_ALUMETAL_PRESETS,
  computeEasyWarnings,
  isDressingCabinetChoice,
  isKitchenCabinetChoice,
  parseEasyProjectJson,
  type EasyMaterialTrack,
  type EasyProjectKind,
} from "../lib/easyModeChecks";
import {
  EasyOverlayControlsCard,
  EasyStageImageLayers,
  EasyWarningsStrip,
  createOverlayFromFile,
  type EasyImageOverlayState,
} from "./easy/EasyStageOverlays";
import { EasyDocsView } from "./easy/EasyDocsView";
import {
  EASY_LAYER_META,
  assignEasyLayers,
  easyInsideText,
  easyLayerInputsFromCabinets,
  easyLayerMeta,
  type EasyGridSceneState,
  type EasyLayerSelection,
} from "../lib/easyLayers";
import { buildDrawingRoomLayout } from "../lib/roomAssembly";
import {
  FRONT_MATERIALS,
  applyFrontMaterial,
  effectiveFrontMaterial,
  frontMaterialByCode,
  type FrontMaterial,
} from "../lib/frontMaterials";
import { LayerBuilderWizard } from "./easy/LayerBuilderWizard";
import { EasyWizardPanel, type EasyWizardOpeningKind } from "./easy/EasyWizardPanel";
import {
  DEFAULT_EASY_SCENES,
  addEasyScene,
  applyInsidePreset,
  buildDrawnCabinet,
  drawUnitWarnings,
  buildLayoutCabinets,
  swapCabinetPlacements,
  easyWizardStartStep,
  swatchToFrontMaterial,
  type EasyInsidePresetId,
  type EasyLayoutPresetId,
  type EasyMaterialRoleId,
  type DrawUnitSpec,
  type EasyMaterialSwatch,
  type EasyScene,
  type EasyWizardStepId,
} from "../lib/easyWizard";
import {
  LAYER_BUILDER_RUN_ID,
  LAYER_BUILDER_RUN_NAME,
  applyPlanPositionsToCabinets,
  buildCabinetsFromPlan,
  mergeGeneratedCabinets,
  type LayerGenerateMode,
  type LayerPlan,
} from "../lib/layerBuilder";

type DockTab = "build" | "style" | "render" | "share";
type BuildSection = "rooms" | "cabinet" | "room" | "groups";
type StageView = "design" | "parts" | "price";

export interface EasyModeWorkspaceProps {
  cabinets: Cabinet[];
  settings: Settings;
  project: ProjectInfo;
  room: RoomConfig;
  selectedId: string | null;
  onSelectCabinet: (id: string | null) => void;
  onSetCabinets: (next: Cabinet[]) => void;
  onSetProject: (next: ProjectInfo) => void;
  onSetSettings?: (next: Settings) => void;
  onSwitchToPro: () => void;
  onSaveProject?: () => void;
  onOpenProjectFile?: () => void;
  onOpenAudit?: () => void;
  onOpenPack?: () => void;
  auditAlertLevel?: "ok" | "warn" | "err";
  onShareLink: () => Promise<boolean>;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string | null;
  redoLabel?: string | null;
  onToast: (message: string, tone?: "ok" | "warn" | "err") => void;
}

function downloadDataUrl(url: string, filename: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function downloadHtmlFile(html: string, filename: string) {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  downloadDataUrl(url, filename);
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function printHtmlSilently(html: string) {
  openPrintWindow(html);
  return true;
}

function fmtDim(mm: number, unit: "cm" | "mm"): string {
  if (unit === "mm") return `${Math.round(mm)} mm`;
  const cm = mm / 10;
  return `${Number.isInteger(cm) ? cm : cm.toFixed(1)} cm`;
}

function resolveDrawerIsLast(drawers: DrawerSpec[], index: number): boolean {
  const d = drawers[index];
  return d.isLastDrawer !== undefined ? d.isLastDrawer === true : index === drawers.length - 1;
}

function toggleDrawerLastFlag(drawers: DrawerSpec[], id: string): DrawerSpec[] {
  return drawers.map((dr, idx) => {
    if (dr.id !== id) return dr;
    const cur = dr.isLastDrawer !== undefined ? dr.isLastDrawer === true : idx === drawers.length - 1;
    return { ...dr, isLastDrawer: !cur, yOffset: undefined };
  });
}

function defaultDoorSpec(count: 1 | 2): DoorSpec {
  return mkDoor(count === 2 ? "double" : "single");
}

export function EasyModeWorkspace({
  cabinets,
  settings,
  project,
  room,
  selectedId,
  onSelectCabinet,
  onSetCabinets,
  onSetProject,
  onSetSettings,
  onSwitchToPro,
  onSaveProject,
  onOpenProjectFile,
  onOpenAudit,
  onOpenPack,
  auditAlertLevel = "ok",
  onShareLink,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  undoLabel,
  redoLabel,
  onToast,
}: EasyModeWorkspaceProps) {
  const { lang, toggleLang, isRtl } = useI18n();
  const isAr = lang === "ar";
  const uiTheme = useUiTheme();
  // Easy wizard is the default Easy Mode face: 1 ROOM → 7 PRICE/EXPORT.
  // The classic dock stays one tap away ("More tools / Classic").
  const [wizardOn, setWizardOn] = useState(true);
  const [wizardStep, setWizardStep] = useState<EasyWizardStepId>(() => easyWizardStartStep(cabinets.length));
  const [swapSourceId, setSwapSourceId] = useState<string | null>(null);
  const [scenes, setScenes] = useState<EasyScene[]>(DEFAULT_EASY_SCENES);
  const [activeSceneId, setActiveSceneId] = useState<string | null>("scene-1");
  const [cameraView, setCameraView] = useState<"front" | "top" | "iso" | "bottom">("iso");
  const [videoOrbit, setVideoOrbit] = useState(false);
  const [dockTab, setDockTab] = useState<DockTab>("build");
  const [buildSection, setBuildSection] = useState<BuildSection>(() => (cabinets.length > 0 ? "cabinet" : "rooms"));
  const [stageView, setStageView] = useState<StageView>("design");
  const [projectKind, setProjectKind] = useState<EasyProjectKind>(() =>
    /wardrobe|closet|dressing/i.test(project.name || "") ? "dressing" : "kitchen",
  );
  const [materialTrack, setMaterialTrack] = useState<EasyMaterialTrack>("wood");
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [dockWidth, setDockWidth] = useState(364);
  const [overlaysOpen, setOverlaysOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!moreMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!moreMenuRef.current?.contains(e.target as Node)) setMoreMenuOpen(false);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreMenuOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onEsc);
    };
  }, [moreMenuOpen]);
  const [refPhoto, setRefPhoto] = useState<EasyImageOverlayState | null>(null);
  const [spacePlan, setSpacePlan] = useState<EasyImageOverlayState | null>(null);
  const openFileRef = useRef<HTMLInputElement>(null);
  const [unit, setUnit] = useState<"cm" | "mm">("mm");
  const [nudgeCm, setNudgeCm] = useState<1 | 5 | 10>(5);
  const [doorsOpen, setDoorsOpen] = useState(false);
  const [drawersOpen, setDrawersOpen] = useState(false);
  const [showDims, setShowDims] = useState(false);
  const [explodeAmount, setExplodeAmount] = useState(0);
  // 3D GRID LAYERS: 1 Bottom / 2 Extension (tall or NOTHING) / 3 Mid / 4 Top.
  const [gridOn, setGridOn] = useState(false);
  const [gridLayer, setGridLayer] = useState<EasyLayerSelection>(0);
  const [gridSeparate, setGridSeparate] = useState(0);
  const [gridIsolateMode, setGridIsolateMode] = useState<"hide" | "ghost">("hide");
  const [materialScope, setMaterialScope] = useState<"selected" | "layer" | "all">("layer");
  const [customMaterialColor, setCustomMaterialColor] = useState("#7a8b99");
  const [renderBusy, setRenderBusy] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderLabel, setRenderLabel] = useState("");
  const [renderUrl, setRenderUrl] = useState<string | null>(null);
  const [renderView, setRenderView] = useState<"current" | "iso">("iso");
  const [renderClosed, setRenderClosed] = useState(true);
  const [gridXray, setGridXray] = useState(false);
  const [frontsHidden, setFrontsHidden] = useState(false);
  const [builderOn, setBuilderOn] = useState(false);
  const [explodeLabels, setExplodeLabels] = useState(false);
  const [presenting360, setPresenting360] = useState(false);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [shareCopied, setShareCopied] = useState(false);
  const [proposalHtml, setProposalHtml] = useState<string | null>(null);
  const [newGroupName, setNewGroupName] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [finishScope, setFinishScope] = useState<"selected" | "all">("all");
  const viewerRef = useRef<CabinetViewer | null>(null);
  const refUrlRef = useRef<string | null>(null);
  const spaceUrlRef = useRef<string | null>(null);
  refUrlRef.current = refPhoto?.url ?? null;
  spaceUrlRef.current = spacePlan?.url ?? null;

  useEffect(() => {
    return () => {
      if (refUrlRef.current) URL.revokeObjectURL(refUrlRef.current);
      if (spaceUrlRef.current) URL.revokeObjectURL(spaceUrlRef.current);
    };
  }, []);

  const lightingMood: ShowroomLightingMood = room.showroomLighting ?? "daylight";
  const floorMaterial: ShowroomFloorMaterial = room.showroomFloor ?? "oak";
  const showGrid: boolean = room.showroomGrid ?? false;
  const isDramatic = lightingMood === "dramatic" || uiTheme === "dark";

  const groups = useMemo(() => getCabinetGroups(project), [project]);
  const visibleCabinets = useMemo(() => filterVisibleCabinets(cabinets, groups), [cabinets, groups]);
  const roomDims = useMemo(() => getRoomDimensions(room), [room]);

  const selectedCab = useMemo(
    () => cabinets.find((c) => c.id === selectedId) ?? visibleCabinets[0] ?? cabinets[0] ?? null,
    [cabinets, visibleCabinets, selectedId],
  );

  useEffect(() => {
    if (!selectedId && cabinets.length > 0) {
      onSelectCabinet(cabinets[0].id);
    }
  }, [selectedId, cabinets, onSelectCabinet]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (swapSourceId) setSwapSourceId(null);
        else if (presenting360) setPresenting360(false);
        else if (proposalHtml) setProposalHtml(null);
        else if (overlaysOpen) setOverlaysOpen(false);
        return;
      }
      if (e.defaultPrevented) return;
      if (document.querySelector('[data-undo-scope="local"]')) return;
      const target = e.target as HTMLElement | null;
      const inField = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
      if (inField || !(e.ctrlKey || e.metaKey)) return;
      const lower = e.key.toLowerCase();
      if (lower === "z" && !e.shiftKey) {
        if (canUndo) {
          e.preventDefault();
          onUndo();
        }
      } else if ((lower === "z" && e.shiftKey) || lower === "y") {
        if (canRedo) {
          e.preventDefault();
          onRedo();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [overlaysOpen, presenting360, proposalHtml, canUndo, canRedo, onUndo, onRedo, swapSourceId]);

  // Ensure ThreeCanvas sizes and frames immediately whenever switching into Easy Mode.
  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
    });
    const timer = window.setTimeout(() => {
      window.dispatchEvent(new Event("resize"));
      viewerRef.current?.setView("iso");
    }, 140);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, []);

  const price = useMemo(() => estimateEasyProjectPrice(cabinets, settings, project), [cabinets, settings, project]);
  const simpleRows = useMemo(() => buildSimplePartsSummary(cabinets, settings, project), [cabinets, settings, project]);
  const totalUnits = useMemo(() => cabinets.reduce((sum, c) => sum + (c.qty || 1), 0), [cabinets]);
  const easyWarnings = useMemo(() => computeEasyWarnings(visibleCabinets, room), [visibleCabinets, room]);

  const filteredRooms = useMemo(() => {
    if (projectKind === "dressing") {
      const list = READY_MADE_ROOMS.filter((r) => r.id === "walk-in-wardrobe" || r.id === "single-cabinet");
      return list.length ? list : READY_MADE_ROOMS;
    }
    const list = READY_MADE_ROOMS.filter((r) => r.id !== "walk-in-wardrobe");
    return list.length ? list : READY_MADE_ROOMS;
  }, [projectKind]);

  const filteredCabChoices = useMemo(
    () => EASY_CABINET_CHOICES.filter((c) => (projectKind === "dressing" ? isDressingCabinetChoice(c.presetId) : isKitchenCabinetChoice(c.presetId))),
    [projectKind],
  );

  // --- 3D GRID LAYERS -----------------------------------------------------
  // When the project came from a drawing, grid mode shows the full room
  // (same placements as Assembly Studio Room: A2 back, A1 right, B1 left,
  // island front). Otherwise it layers the cabinets as placed in Easy Mode.
  const drawingRoom = useMemo(
    () =>
      gridOn || builderOn
        ? buildDrawingRoomLayout(project.cabinetRuns ?? [], visibleCabinets, settings)
        : null,
    [gridOn, builderOn, project.cabinetRuns, visibleCabinets, settings],
  );
  const stageCabinets = gridOn && drawingRoom ? drawingRoom.cabinets : visibleCabinets;
  const stageRoom = gridOn && drawingRoom ? drawingRoom.room : room;
  const layerResult = useMemo(
    () => (gridOn ? assignEasyLayers(easyLayerInputsFromCabinets(stageCabinets)) : null),
    [gridOn, stageCabinets],
  );
  const easyGridState = useMemo<EasyGridSceneState | null>(() => {
    if (!gridOn || !layerResult) return null;
    const cabById = new Map(stageCabinets.map((c) => [c.id, c]));
    return {
      activeLayer: gridLayer,
      separationMm: Math.round(gridSeparate * 750),
      isolateMode: gridIsolateMode,
      layerByCabId: Object.fromEntries(layerResult.assignments.map((a) => [a.id, a.layer])),
      planes: layerResult.layerInfo.map((info) => ({
        layer: info.layer,
        label: `${info.label} · ${info.rangeLabel}`,
        color: info.color,
        yMm: info.planeMm,
      })),
      emptyCells: layerResult.emptyExtensionCells.flatMap((cell) => {
        const cab = cabById.get(cell.baseCabinetId);
        if (!cab) return [];
        const rot = cab.plan?.rotDeg ?? 0;
        const side = rot === 90 || rot === 270;
        return [
          {
            id: cell.id,
            label: cell.label,
            xMm: cab.plan?.x ?? cab.layout?.x ?? cell.xMm,
            yMm: cell.yBottomMm,
            zMm: cab.plan?.z ?? 0,
            widthMm: side ? cab.depth : cell.widthMm,
            heightMm: cell.yTopMm - cell.yBottomMm,
            depthMm: side ? cell.widthMm : cab.depth,
          },
        ];
      }),
    };
  }, [gridOn, layerResult, stageCabinets, gridLayer, gridSeparate, gridIsolateMode]);
  const selectedStageId = useMemo(() => {
    if (!selectedCab) return null;
    return (
      stageCabinets.find((c) => c.id === selectedCab.id || c.id.startsWith(`${selectedCab.id}#`))?.id ??
      selectedCab.id
    );
  }, [stageCabinets, selectedCab]);
  const selectedAssignment = useMemo(
    () => layerResult?.assignments.find((a) => a.id === selectedStageId) ?? null,
    [layerResult, selectedStageId],
  );
  const toggleGrid = () => {
    setGridOn((on) => {
      if (!on) {
        setStageView("design");
        window.setTimeout(() => viewerRef.current?.setView("iso"), 220);
      }
      return !on;
    });
  };

  // --- BUILD LAYERS (top-view wizard) ------------------------------------
  const handleGenerateLayers = (plan: LayerPlan, mode: LayerGenerateMode) => {
    const generated = buildCabinetsFromPlan(plan, settings);
    const nextCabinets = mergeGeneratedCabinets(cabinets, generated, mode);
    const generatedIds = generated.map((c) => c.id);
    const otherRuns = (project.cabinetRuns ?? []).filter((r) => r.id !== LAYER_BUILDER_RUN_ID);
    const layerRun = {
      id: LAYER_BUILDER_RUN_ID,
      name: LAYER_BUILDER_RUN_NAME,
      cabinetIds: generatedIds,
      shape: "straight" as const,
    };
    let nextRoom = room;
    try {
      nextRoom = {
        ...createRectangularRoom(room, {
          width: plan.roomWidthMm,
          depth: plan.roomDepthMm,
          height: Math.max(2600, roomDims.height),
        }),
        showWallsIn3D: true,
        roomColorMode: "finish" as const,
        showroomLighting: lightingMood,
        showroomFloor: floorMaterial,
        showroomGrid: showGrid,
      };
    } catch {
      nextRoom = room;
    }
    onSetProject({
      ...project,
      room: nextRoom,
      cabinetRuns:
        mode === "replace-all"
          ? [layerRun]
          : [...otherRuns, layerRun],
    });
    onSetCabinets(nextCabinets);
    if (generated[0]) onSelectCabinet(generated[0].id);
    setBuilderOn(false);
    setStageView("design");
    setGridOn(true);
    setGridLayer(0);
    setGridSeparate(0);
    onToast(
      `Generated ${generated.length} cabinets from top view — 3D GRID layers shown`,
      "ok",
    );
    window.setTimeout(() => viewerRef.current?.setView("iso"), 260);
  };

  const handleSaveLayerPositions = (plan: LayerPlan) => {
    onSetCabinets(applyPlanPositionsToCabinets(cabinets, plan));
  };

  const handleNewEasyProject = () => {
    const freshRoom = createRectangularRoom(room, { width: 3600, depth: 2800, height: 2600 });
    onSetCabinets([]);
    onSelectCabinet(null);
    onSetProject({
      ...project,
      name: projectKind === "dressing" ? (isAr ? "غرفة ملابس جديدة" : "New Dressing Room") : isAr ? "مطبخ جديد" : "New Kitchen",
      cabinetGroups: [],
      room: { ...freshRoom, showWallsIn3D: true, roomColorMode: "finish", showroomLighting: lightingMood, showroomFloor: floorMaterial, showroomGrid: showGrid },
    });
    setStageView("design");
    setDockTab("build");
    setBuildSection("rooms");
    onToast(isAr ? "تم بدء مشروع جديد" : "Started a new empty project", "ok");
  };

  const handleSaveEasyJson = () => {
    if (onSaveProject) {
      onSaveProject();
      return;
    }
    const payload = JSON.stringify({ project, cabinets, settings, savedAt: new Date().toISOString() }, null, 2);
    const blob = new Blob([payload], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const slug = (project.name || "project").toLowerCase().replace(/[^a-z0-9]+/g, "-");
    downloadDataUrl(url, `${slug}.json`);
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    onToast(isAr ? "تم حفظ ملف المشروع (.json)" : "Saved project file (.json)", "ok");
  };

  const handleOpenEasyJson = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    const res = parseEasyProjectJson(text, project, settings);
    if (!res.ok) {
      onToast(res.error, "err");
      return;
    }
    onSetProject(res.project);
    onSetCabinets(res.cabinets);
    onSetSettings?.(res.settings);
    onSelectCabinet(res.cabinets[0]?.id ?? null);
    setStageView("design");
    onToast(isAr ? `تم فتح "${res.project.name}"` : `Opened "${res.project.name}"`, "ok");
  };

  const handleUploadRefPhoto = (file: File) => {
    const res = createOverlayFromFile(file);
    if (!res.ok) {
      onToast(res.error, "err");
      return;
    }
    if (refPhoto?.url) URL.revokeObjectURL(refPhoto.url);
    setRefPhoto({ ...res.state, opacity: 40 });
    onToast(isAr ? "تمت إضافة الصورة المرجعية" : "Reference photo added", "ok");
  };

  const handleUploadSpacePlan = (file: File) => {
    const res = createOverlayFromFile(file);
    if (!res.ok) {
      onToast(res.error, "err");
      return;
    }
    if (spacePlan?.url) URL.revokeObjectURL(spacePlan.url);
    setSpacePlan({ ...res.state, opacity: 60 });
    onToast(isAr ? "تمت إضافة مخطط المساحة" : "Floor plan added", "ok");
  };

  const applyAlumetalPreset = (presetId: string) => {
    const preset = EASY_ALUMETAL_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    if (finishScope === "selected" && selectedCab) {
      updateSelectedCabinet((c) => applyCabinetFinishColor(c, preset.frontColor, "fronts"));
    } else {
      onSetCabinets(cabinets.map((c) => applyCabinetFinishColor(c, preset.frontColor, "fronts")));
    }
    if (onSetSettings) {
      onSetSettings({
        ...settings,
        frameColor: preset.frameColor,
        glassColor: preset.glassColor,
        glassOpacity: preset.glassOpacity,
      });
    }
    patchRoom({ roomColorMode: "finish" });
    onToast(isAr ? `تم تطبيق ${preset.nameAr}` : `Applied ${preset.nameEn}`, "ok");
  };

  const resetSelectedTransform = () => {
    if (!selectedCab) return;
    const place = findRoomPlacement(selectedCab, cabinets.filter((c) => c.id !== selectedCab.id), room, 20);
    updateSelectedCabinet((c) => ({
      ...c,
      plan: { ...c.plan, x: place.x, z: place.z, rotDeg: 0, wallId: "room-front" },
      layout: { x: place.x, y: c.type === "wall" ? 1460 : 0 },
    }));
    onToast(isAr ? "تمت إعادة تموضع الوحدة" : "Reset unit position", "ok");
  };

  const resetSelectedDefaults = () => {
    if (!selectedCab) return;
    const fallbackDims =
      selectedCab.type === "tall"
        ? { width: 600, height: 2100, depth: 580 }
        : selectedCab.type === "wall"
          ? { width: 800, height: 720, depth: 340 }
          : { width: 800, height: 720, depth: 580 };
    updateSelectedCabinet((c) => ({ ...c, ...fallbackDims }));
    onToast(isAr ? "تمت إعادة المقاسات الافتراضية" : "Reset unit to default size (mm)", "ok");
  };

  const startDockResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = dockWidth;
    const onMove = (ev: PointerEvent) => {
      // Wizard dock sits on the end side, classic on the start side.
      const physicalLeft = wizardOn ? isRtl : !isRtl;
      const dx = physicalLeft ? ev.clientX - startX : startX - ev.clientX;
      setDockWidth(Math.max(290, Math.min(520, startW + dx)));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const patchRoom = (patch: Partial<RoomConfig>) => {
    onSetProject({ ...project, room: { ...room, ...patch } });
  };

  const updateSelectedCabinet = (updater: (cab: Cabinet) => Cabinet) => {
    if (!selectedCab) return;
    onSetCabinets(cabinets.map((c) => (c.id === selectedCab.id ? updater(c) : c)));
  };

  const updateCabinetDimension = (key: "width" | "height" | "depth", mmValue: number) => {
    const bounds = { width: [250, 2400], height: [300, 2800], depth: [220, 900] }[key];
    const clamped = Math.round(Math.max(bounds[0], Math.min(bounds[1], mmValue)));
    updateSelectedCabinet((c) => ({ ...c, [key]: clamped }));
  };

  const applyReadyMadeRoom = (tpl: ReadyMadeRoomTemplate) => {
    const built = tpl.build(settings, room);
    let nextGroups = groups;
    let builtCabs = built.cabinets;
    if (built.groupName) {
      const grp: CabinetGroup = { id: uid(), name: built.groupName, visible: true };
      nextGroups = [...groups, grp];
      builtCabs = builtCabs.map((c) => ({ ...c, groupId: grp.id }));
    }
    const nextRoom: RoomConfig = {
      ...built.room,
      showWallsIn3D: true,
      roomColorMode: "finish",
      showroomLighting: lightingMood,
      showroomFloor: floorMaterial,
      showroomGrid: showGrid,
    };
    onSetProject({
      ...project,
      name: built.projectName,
      room: nextRoom,
      cabinetGroups: nextGroups,
    });
    onSetCabinets(builtCabs);
    if (builtCabs[0]) onSelectCabinet(builtCabs[0].id);
    setBuildSection("cabinet");
    onToast(`Loaded ${tpl.name}`, "ok");
    window.setTimeout(() => viewerRef.current?.setView("iso"), 160);
  };

  const handleAddCabinet = (presetId: string) => {
    const preset = findCatalogPreset(presetId);
    if (!preset) return;
    const raw = preset.build(
      {
        width: preset.defaultDims[0],
        height: preset.defaultDims[1],
        depth: preset.defaultDims[2],
        name: preset.name,
        qty: 1,
        isKitchen: preset.defaultKitchen,
        hasToeKick: preset.type !== "wall",
        methodId: null,
      },
      settings,
    );
    const place = findRoomPlacement(raw, cabinets, room, 50);
    const baseFinish = selectedCab?.roomFinishColor ?? "#f4f3ef";
    const styled = applyCabinetFinishColor(raw, baseFinish, "fronts");
    const placed: Cabinet = {
      ...styled,
      methodId: null,
      id: uid(),
      groupId: selectedCab?.groupId,
      handleStyle: selectedCab?.handleStyle,
      handleFinish: selectedCab?.handleFinish,
      layout: { x: place.x, y: preset.type === "wall" ? 1460 : 0 },
      plan: { x: place.x, z: place.z, rotDeg: 0, wallId: "room-front" },
    };
    onSetCabinets([...cabinets, placed]);
    onSelectCabinet(placed.id);
    setBuildSection("cabinet");
    onToast(`Added ${preset.name}`, "ok");
  };

  const handleDuplicateSelected = () => {
    if (!selectedCab) return;
    const place = findRoomPlacement(selectedCab, cabinets, room, 50);
    const copy: Cabinet = {
      ...structuredClone(selectedCab),
      id: uid(),
      name: `${selectedCab.name} Copy`,
      plan: {
        ...selectedCab.plan,
        x: place.fits ? place.x : (selectedCab.plan?.x ?? 0) + selectedCab.width,
        z: place.fits ? place.z : selectedCab.plan?.z ?? 0,
      },
    };
    onSetCabinets([...cabinets, copy]);
    onSelectCabinet(copy.id);
    onToast(`Duplicated ${selectedCab.name}`, "ok");
  };

  const handleDeleteSelected = () => {
    if (!selectedCab) return;
    const next = cabinets.filter((c) => c.id !== selectedCab.id);
    onSetCabinets(next);
    onSelectCabinet(next[0]?.id ?? null);
    onToast(`Removed ${selectedCab.name}`, "ok");
  };

  const nudgeSelected = (dxMm: number, dzMm: number) => {
    updateSelectedCabinet((c) => ({
      ...c,
      plan: {
        ...c.plan,
        x: Math.round((c.plan?.x ?? c.layout?.x ?? 0) + dxMm),
        z: Math.round((c.plan?.z ?? 0) + dzMm),
      },
      layout: {
        x: Math.round((c.plan?.x ?? c.layout?.x ?? 0) + dxMm),
        y: c.layout?.y ?? 0,
      },
    }));
  };

  const rotateSelected = () => {
    updateSelectedCabinet((c) => {
      const nextRot = ((c.plan?.rotDeg ?? 0) + 90) % 360;
      return {
        ...c,
        plan: {
          ...c.plan,
          x: c.plan?.x ?? c.layout?.x ?? 0,
          z: c.plan?.z ?? 0,
          rotDeg: nextRot,
        },
      };
    });
  };

  const snapSelectedToBackWall = () => {
    updateSelectedCabinet((c) => ({
      ...c,
      plan: {
        ...c.plan,
        x: c.plan?.x ?? c.layout?.x ?? 0,
        z: 0,
        rotDeg: 0,
        wallId: "room-front",
      },
    }));
    onToast("Snapped cabinet to back wall", "ok");
  };

  const alignSelectedNextToPrev = () => {
    if (!selectedCab || cabinets.length < 2) return;
    const idx = cabinets.findIndex((c) => c.id === selectedCab.id);
    const prev = cabinets[idx > 0 ? idx - 1 : 0];
    if (!prev || prev.id === selectedCab.id) return;
    const nextX = (prev.plan?.x ?? prev.layout?.x ?? 0) + prev.width;
    const nextZ = prev.plan?.z ?? 0;
    updateSelectedCabinet((c) => ({
      ...c,
      plan: { ...c.plan, x: nextX, z: nextZ, rotDeg: prev.plan?.rotDeg ?? 0 },
      layout: { x: nextX, y: c.layout?.y ?? 0 },
    }));
    onToast(`Aligned beside ${prev.name}`, "ok");
  };

  const handleSwapStyle = (presetId: string) => {
    if (!selectedCab) return;
    const swapped = swapCabinetWithPreset(selectedCab, presetId, settings);
    if (!swapped) return;
    const merged: Cabinet = {
      ...swapped,
      groupId: selectedCab.groupId,
      handleStyle: selectedCab.handleStyle,
      handleFinish: selectedCab.handleFinish,
    };
    onSetCabinets(cabinets.map((c) => (c.id === selectedCab.id ? merged : c)));
    onToast(`Swapped layout`, "ok");
  };

  const setSelectedDoorCount = (count: 0 | 1 | 2) => {
    updateSelectedCabinet((c) => ({
      ...c,
      hasFronts: count > 0,
      rows: c.rows.map((r, ri) =>
        ri === 0
          ? {
              ...r,
              columns: r.columns.map((col, ci) =>
                ci === 0 ? { ...col, door: count === 0 ? null : defaultDoorSpec(count as 1 | 2) } : col,
              ),
            }
          : r,
      ),
    }));
  };

  const bumpSelectedShelves = (delta: number) => {
    updateSelectedCabinet((c) => ({
      ...c,
      rows: c.rows.map((r, ri) =>
        ri === 0
          ? {
              ...r,
              columns: r.columns.map((col, ci) =>
                ci === 0 ? { ...col, shelves: Math.max(0, Math.min(8, (col.shelves ?? 0) + delta)) } : col,
              ),
            }
          : r,
      ),
    }));
  };

  const addDrawerToSelected = () => {
    updateSelectedCabinet((c) => ({
      ...c,
      rows: c.rows.map((r, ri) => {
        if (ri !== 0) return r;
        const firstCol = r.columns[0];
        if (!firstCol) return r;
        const nextDrawers: DrawerSpec[] = [
          ...firstCol.drawers,
          mkDrawer(180),
        ];
        return {
          ...r,
          columns: r.columns.map((col, ci) => (ci === 0 ? { ...col, drawers: nextDrawers, door: null } : col)),
        };
      }),
    }));
    setDrawersOpen(true);
  };

  const removeDrawerFromSelected = (drawerId: string) => {
    updateSelectedCabinet((c) => ({
      ...c,
      rows: c.rows.map((r, ri) =>
        ri === 0
          ? {
              ...r,
              columns: r.columns.map((col, ci) =>
                ci === 0 ? { ...col, drawers: col.drawers.filter((d) => d.id !== drawerId) } : col,
              ),
            }
          : r,
      ),
    }));
  };

  const patchDrawersOnSelected = (fn: (drawers: DrawerSpec[]) => DrawerSpec[]) => {
    updateSelectedCabinet((c) => ({
      ...c,
      rows: c.rows.map((r, ri) =>
        ri === 0
          ? {
              ...r,
              columns: r.columns.map((col, ci) => (ci === 0 ? { ...col, drawers: fn(col.drawers) } : col)),
            }
          : r,
      ),
    }));
  };

  const applyFinish = (hex: string, scope: "selected" | "all") => {
    if (scope === "selected" && selectedCab) {
      updateSelectedCabinet((c) => applyCabinetFinishColor(c, hex, "fronts"));
    } else {
      onSetCabinets(cabinets.map((c) => applyCabinetFinishColor(c, hex, "fronts")));
    }
    patchRoom({ roomColorMode: "finish" });
    onToast(`Finish updated (${scope === "all" ? "all units" : "selected unit"})`, "ok");
  };

  const applyHandle = (patch: { handleStyle?: CabinetHandleStyle; handleFinish?: CabinetHandleFinish }, scope: "selected" | "all") => {
    if (scope === "selected" && selectedCab) {
      updateSelectedCabinet((c) => ({ ...c, ...patch }));
    } else {
      onSetCabinets(cabinets.map((c) => ({ ...c, ...patch })));
    }
    onToast("Handle style updated", "ok");
  };

  const applyTheme = (themeId: string) => {
    const theme = KITCHEN_STUDIO_THEMES.find((t) => t.id === themeId);
    if (!theme) return;
    const applied = applyStudioThemeToProject(theme, cabinets, settings, room);
    onSetCabinets(applied.cabinets);
    onSetSettings?.(applied.settings);
    onSetProject({
      ...project,
      room: {
        ...applied.room,
        showroomLighting: lightingMood,
        showroomFloor: floorMaterial,
        showroomGrid: showGrid,
      },
    });
    onToast(`Applied ${theme.name}`, "ok");
  };

  const resizeRoom = (dim: "width" | "depth" | "height", mm: number) => {
    const nextDims = {
      width: dim === "width" ? mm : roomDims.width,
      depth: dim === "depth" ? mm : roomDims.depth,
      height: dim === "height" ? mm : roomDims.height,
    };
    const rebuilt = createRectangularRoom(room, nextDims);
    onSetProject({
      ...project,
      room: {
        ...rebuilt,
        openings: room.openings,
        countertop: room.countertop,
        showWallsIn3D: room.showWallsIn3D,
        roomColorMode: room.roomColorMode,
        showroomLighting: lightingMood,
        showroomFloor: floorMaterial,
        showroomGrid: showGrid,
      },
    });
  };

  const addOpening = (kind: "door" | "window") => {
    const targetWall = room.walls[0];
    if (!targetWall) return;
    const opening = createRoomOpening(targetWall, kind);
    patchRoom({ openings: [...(room.openings ?? []), opening], showWallsIn3D: true });
    onToast(`Added ${kind}`, "ok");
  };

  const removeOpening = (openingId: string) => {
    patchRoom({ openings: (room.openings ?? []).filter((o) => o.id !== openingId) });
  };

  const createGroup = () => {
    const name = newGroupName.trim() || nextGroupName(groups);
    const grp: CabinetGroup = {
      id: uid(),
      name,
      collapsed: false,
      visible: true,
      order: groups.length,
    };
    const nextGroups = [...groups, grp];
    onSetProject({ ...project, cabinetGroups: nextGroups });
    if (selectedCab) {
      onSetCabinets(assignCabinetsToGroupWithNames(cabinets, [selectedCab.id], grp.id, nextGroups));
    }
    setNewGroupName("");
    onToast(`Created group "${name}"`, "ok");
  };

  const toggleGroupVisibility = (groupId: string) => {
    onSetProject({
      ...project,
      cabinetGroups: groups.map((g) => (g.id === groupId ? { ...g, visible: g.visible === false ? true : false } : g)),
    });
  };

  const deleteGroup = (groupId: string) => {
    const oldName = groups.find((g) => g.id === groupId)?.name;
    onSetProject({ ...project, cabinetGroups: groups.filter((g) => g.id !== groupId) });
    onSetCabinets(
      cabinets.map((c) =>
        c.groupId === groupId
          ? { ...c, groupId: null, name: stripGroupPrefix(c.name, groups, oldName) }
          : c,
      ),
    );
    onToast(`Deleted group${oldName ? ` "${oldName}"` : ""} (cabinets moved to Ungrouped).`, "warn");
  };

  const handleRealRender = async () => {
    if (!viewerRef.current || renderBusy) return;
    setRenderBusy(true);
    setRenderProgress(0);
    setRenderLabel("Preparing render…");
    try {
      const url = await viewerRef.current.renderRealPng({
        view: renderView,
        closedAssembled: renderClosed,
        widthPx: 2560,
        onProgress: (pct, label) => { setRenderProgress(pct); setRenderLabel(label); },
      });
      if (!url) { onToast("Render failed — 3D view not ready", "warn"); return; }
      setRenderUrl(url);
      onToast("Real render ready (2560px)", "ok");
    } finally {
      setRenderBusy(false);
    }
  };

  const handleSaveHighResPng = () => { void handleRealRender(); };

  /** Cabinet ids a material scope points at (selected / grid layer / all).
   *  Layer = the chosen 3D GRID layer, or MID when the grid is closed. */
  const materialScopeIds = (scope: "selected" | "layer" | "all"): Set<string> => {
    if (scope === "all") return new Set(cabinets.map((c) => c.id));
    if (scope === "selected") return new Set(selectedCab ? [selectedCab.id] : []);
    const assignments = layerResult?.assignments
      ?? assignEasyLayers(easyLayerInputsFromCabinets(cabinets)).assignments;
    return new Set(
      assignments
        .filter((a) => (gridLayer === 0 ? a.layer === 3 : a.layer === gridLayer))
        .map((a) => a.id.split("#")[0]),
    );
  };

  const applyMaterialEasy = (mat: FrontMaterial, scopeOverride?: "selected" | "layer" | "all") => {
    const scope = scopeOverride ?? materialScope;
    const ids = materialScopeIds(scope);
    onSetCabinets(cabinets.map((c) => (ids.has(c.id) ? applyFrontMaterial(c, mat) : c)));
    const where = scope === "all" ? "all fronts"
      : scope === "selected" ? (selectedCab?.name ?? "selected cabinet")
      : `${gridLayer === 0 ? "MID" : easyLayerMeta(gridLayer).label} layer`;
    onToast(`Material: ${mat.name} → ${where} (undo works)`, "ok");
  };

  const handleOpenProposal = () => {
    const render3dPng = viewerRef.current?.captureCleanPng({ scale: 1.5, hideGrid: true }) || viewerRef.current?.snapshot();
    const html = clientPresentationPackHtml(cabinets, settings, { project, render3dPng });
    setProposalHtml(html);
  };

  const handleCopyShareLink = async () => {
    const ok = await onShareLink();
    if (ok) {
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 2400);
    }
  };

  const handlePrintSimpleSummary = () => {
    const html = simplePartsSummaryHtml(cabinets, settings, project, unit);
    if (!printHtmlSilently(html)) {
      downloadHtmlFile(html, `${(project.name || "project").toLowerCase().replace(/\s+/g, "-")}-parts.html`);
    }
  };

  /* --- Easy wizard handlers (steps 1-7, reusing the handlers above) --- */

  const applyWizardLayout = (presetId: EasyLayoutPresetId, mode: "add" | "replace") => {
    const generated = buildLayoutCabinets(
      presetId,
      { widthMm: roomDims.width, depthMm: roomDims.depth, heightMm: roomDims.height },
      settings,
    );
    onSetCabinets(mode === "replace" ? generated : [...cabinets, ...generated]);
    if (generated[0]) onSelectCabinet(generated[0].id);
    setStageView("design");
    setWizardStep("units");
    onToast(
      isAr
        ? `تم إنشاء ${generated.length} خزانة حقيقية — عدّلها في خطوة الوحدات`
        : `Made ${generated.length} real cabinets — change them in step 3 UNITS (undo works)`,
      "ok",
    );
    window.setTimeout(() => viewerRef.current?.setView("iso"), 200);
  };

  const applyWizardInside = (presetId: EasyInsidePresetId) => {
    if (!selectedCab) return;
    const next = applyInsidePreset(selectedCab, presetId);
    updateSelectedCabinet(() => next);
    onToast(`${selectedCab.name}: ${easyInsideText(next)} (undo works)`, "ok");
  };

  const applyWizardMaterial = (role: EasyMaterialRoleId, swatch: EasyMaterialSwatch) => {
    const label = isAr ? swatch.labelAr : swatch.labelEn;
    if (role === "fronts") {
      applyMaterialEasy(swatchToFrontMaterial(swatch), materialScope);
      return;
    }
    if (role === "worktop") {
      patchRoom({
        countertop: { ...room.countertop, enabled: true, materialName: swatch.labelEn, color: swatch.color },
        showCountertopIn3D: true,
        roomColorMode: "finish",
      });
      onToast(isAr ? `سطح العمل: ${label}` : `Worktop: ${label}`, "ok");
      return;
    }
    if (role === "back") {
      if (!onSetSettings) {
        onToast("Back panel colour needs Settings in this build", "warn");
        return;
      }
      onSetSettings({ ...settings, colorBack: swatch.color });
      onToast(isAr ? `لون الظهر: ${label}` : `Back panel colour: ${label} (stays different from the box)`, "ok");
      return;
    }
    if (role === "accent") {
      const accentIds = new Set(
        cabinets.filter((c) => /slat|accent/i.test(c.name)).map((c) => c.id),
      );
      if (accentIds.size === 0 && selectedCab) accentIds.add(selectedCab.id);
      if (accentIds.size === 0) {
        onToast(isAr ? "اختر خزانة الشرائح أولًا" : "Pick the slat / accent cabinet first", "warn");
        return;
      }
      const mat = swatchToFrontMaterial(swatch);
      onSetCabinets(cabinets.map((c) => (accentIds.has(c.id) ? applyFrontMaterial(c, mat) : c)));
      onToast(isAr ? `شرائح الزينة: ${label} (التراجع يعمل)` : `Accent slats: ${label} (undo works)`, "ok");
      return;
    }
    // Carcass: whole-unit colour through the existing finish mechanism.
    const ids = materialScopeIds(materialScope);
    onSetCabinets(
      cabinets.map((c) => (ids.has(c.id) ? applyCabinetFinishColor(c, swatch.color, "all") : c)),
    );
    patchRoom({ roomColorMode: "finish" });
    onToast(isAr ? `لون الجسم: ${label} (التراجع يعمل)` : `Carcass colour: ${label} (undo works)`, "ok");
  };

  const wizardDecor = (room.fillers ?? []).filter((f) => f.id.startsWith("easy-wizard-"));
  const corniceOn = wizardDecor.some((f) => f.id.startsWith("easy-wizard-cornice"));

  const toggleWizardCornice = () => {
    if (corniceOn) {
      patchRoom({ fillers: (room.fillers ?? []).filter((f) => !f.id.startsWith("easy-wizard-cornice")) });
      onToast(isAr ? "أزيل كورنيش السقف" : "Ceiling cornice removed", "ok");
      return;
    }
    patchRoom({
      showWallsIn3D: true,
      fillers: [
        ...(room.fillers ?? []),
        {
          id: `easy-wizard-cornice-${uid()}`,
          label: "Ceiling cornice",
          x: 0,
          y: Math.max(0, roomDims.height - 120),
          z: 0,
          width: roomDims.width,
          height: 120,
          depth: 140,
          mat: "plywood" as const,
          displayOnly: true,
          decor: "gypsum" as const,
        },
      ],
    });
    onToast(isAr ? "أضيف كورنيش السقف (عرض فقط)" : "Ceiling cornice added (display only)", "ok");
  };

  const addWizardOpening = (kind: EasyWizardOpeningKind) => {
    if (kind === "window" || kind === "door") {
      addOpening(kind);
      return;
    }
    // Column / TV have no RoomOpening kind — display-only decor strips,
    // never manufacturing parts.
    const filler =
      kind === "column"
        ? {
            id: `easy-wizard-column-${uid()}`,
            label: "Column",
            x: Math.max(0, roomDims.width - 300),
            y: 0,
            z: 0,
            width: 300,
            height: roomDims.height,
            depth: 300,
            mat: "plywood" as const,
            displayOnly: true,
            decor: "gypsum" as const,
          }
        : {
            id: `easy-wizard-tv-${uid()}`,
            label: "TV",
            x: Math.max(0, Math.round((roomDims.width - Math.min(1500, roomDims.width * 0.5)) / 2)),
            y: 1050,
            z: 10,
            width: Math.min(1500, Math.round(roomDims.width * 0.5)),
            height: 850,
            depth: 60,
            mat: "plywood" as const,
            displayOnly: true,
            decor: "appliance" as const,
            decorColor: "#111827",
          };
    patchRoom({ showWallsIn3D: true, fillers: [...(room.fillers ?? []), filler] });
    onToast(
      kind === "column"
        ? isAr ? "أضيف عمود (عرض فقط)" : "Column added (display only)"
        : isAr ? "أضيف تلفاز (عرض فقط)" : "TV added (display only)",
      "ok",
    );
  };

  const removeWizardOpening = (id: string) => {
    if ((room.openings ?? []).some((o) => o.id === id)) {
      removeOpening(id);
      return;
    }
    patchRoom({ fillers: (room.fillers ?? []).filter((f) => f.id !== id) });
  };

  /* --- Swap / Draw Unit / Scenes / Client video --- */

  const startSwap = () => {
    if (!selectedCab) return;
    setSwapSourceId(selectedCab.id);
    onToast(
      isAr ? "اضغط وحدة أخرى للتبديل — Esc للإلغاء" : "Click another unit to swap places — Esc to cancel",
      "ok",
    );
  };

  const pickSwapTarget = (targetId: string): boolean => {
    if (!swapSourceId) return false;
    if (targetId === swapSourceId) {
      setSwapSourceId(null);
      return true;
    }
    const source = cabinets.find((c) => c.id === swapSourceId);
    const target = cabinets.find((c) => c.id === targetId);
    onSetCabinets(swapCabinetPlacements(cabinets, swapSourceId, targetId));
    setSwapSourceId(null);
    onSelectCabinet(targetId);
    onToast(
      isAr
        ? `تم تبديل مكان "${source?.name}" و"${target?.name}" (التراجع يعمل)`
        : `Swapped places: "${source?.name}" ⇄ "${target?.name}" (undo works)`,
      "ok",
    );
    return true;
  };

  const addDrawnUnit = (spec: DrawUnitSpec) => {
    const drawn = buildDrawnCabinet(spec, settings);
    const place = findRoomPlacement(drawn, cabinets, room, 50);
    const placed: Cabinet = {
      ...drawn,
      layout: { x: place.x, y: drawn.layout?.y ?? 0 },
      plan: { x: place.x, z: place.z, rotDeg: 0, wallId: "Draw Unit" },
    };
    onSetCabinets([...cabinets, placed]);
    onSelectCabinet(placed.id);
    setWizardStep("units");
    onToast(
      drawUnitWarnings(spec)[0] ?? (isAr ? `أضيفت ${placed.name} (التراجع يعمل)` : `Added ${placed.name} (undo works)`),
      "ok",
    );
    window.setTimeout(() => viewerRef.current?.setView("iso"), 200);
  };

  const setEasyView = (view: "front" | "top" | "iso" | "bottom" | "back" | "left" | "side" | "reset") => {
    viewerRef.current?.setView(view);
    if (view === "front" || view === "top" || view === "iso" || view === "bottom") setCameraView(view);
  };

  const applyScene = (scene: EasyScene) => {
    setActiveSceneId(scene.id);
    setFrontsHidden(scene.frontsHidden);
    setDoorsOpen(scene.doorsOpen);
    setDrawersOpen(scene.drawersOpen);
    setExplodeAmount(scene.explodeAmount);
    setEasyView(scene.view);
    onToast(isAr ? `المشهد: ${scene.name}` : `Scene: ${scene.name}`, "ok");
  };

  const addScene = () => {
    const next = addEasyScene(scenes, {
      view: cameraView,
      frontsHidden,
      doorsOpen,
      drawersOpen,
      explodeAmount,
    });
    setScenes(next);
    setActiveSceneId(next[next.length - 1].id);
    onToast(isAr ? "حُفظ المشهد الحالي" : "Saved current view as a scene", "ok");
  };

  const recordClientVideo = async (opts: {
    transition: "orbit" | "still";
    doors: "sequence" | "all" | "none";
    background: "daylight" | "evening";
    durationSec: number;
  }): Promise<{ url: string; mime: string } | null> => {
    const canvases = [...document.querySelectorAll("canvas")].filter(
      (c) => c.width > 300 && c.height > 200,
    ) as HTMLCanvasElement[];
    const canvas = canvases.sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!canvas || typeof canvas.captureStream !== "function" || typeof MediaRecorder === "undefined") {
      onToast(isAr ? "تسجيل الفيديو غير متاح على هذا الجهاز" : "Video recording is not available on this device", "warn");
      return null;
    }
    const mime = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"]
      .find((m) => {
        try { return MediaRecorder.isTypeSupported(m); } catch { return false; }
      }) ?? "";
    patchRoom({ showroomLighting: opts.background === "evening" ? "dramatic" : "daylight" });
    setFrontsHidden(false);
    setExplodeAmount(0);
    setDoorsOpen(false);
    setDrawersOpen(false);
    setEasyView("iso");
    if (opts.transition === "orbit") setVideoOrbit(true);
    const stream = canvas.captureStream(30);
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    const done = new Promise<{ url: string; mime: string }>((resolve) => {
      recorder.onstop = () => {
        const type = recorder.mimeType || mime || "video/webm";
        resolve({ url: URL.createObjectURL(new Blob(chunks, { type })), mime: type });
      };
    });
    const totalMs = Math.max(2000, Math.min(10000, opts.durationSec * 1000));
    recorder.start(200);
    const timers: number[] = [];
    if (opts.doors === "sequence") {
      timers.push(window.setTimeout(() => setDoorsOpen(true), totalMs * 0.35));
      timers.push(window.setTimeout(() => setDrawersOpen(true), totalMs * 0.6));
    } else if (opts.doors === "all") {
      timers.push(window.setTimeout(() => { setDoorsOpen(true); setDrawersOpen(true); }, totalMs * 0.3));
    }
    await new Promise((r) => window.setTimeout(r, totalMs));
    timers.forEach((t) => window.clearTimeout(t));
    recorder.stop();
    setVideoOrbit(false);
    const result = await done;
    onToast(
      result.mime.includes("mp4")
        ? isAr ? "الفيديو جاهز (MP4)" : "Client video ready (MP4)"
        : isAr ? "الفيديو جاهز (WebM على هذا الجهاز)" : "Client video ready (WebM on this device)",
      "ok",
    );
    return result;
  };

  const wizardOpenings = [
    ...(room.openings ?? []).map((op) => ({
      id: op.id,
      label: `${op.kind === "window" ? (isAr ? "نافذة" : "Window") : op.kind === "door" ? (isAr ? "باب" : "Door") : op.kind} ${Math.round(op.widthMm / 10)}×${Math.round(op.heightMm / 10)} cm`,
    })),
    ...wizardDecor
      .filter((f) => !f.id.startsWith("easy-wizard-cornice"))
      .map((f) => ({ id: f.id, label: `${f.label} (${isAr ? "عرض فقط" : "display"})` })),
  ];

  // Theme-adaptive frosted glass surface classes
  const glassPanel = isDramatic
    ? "bg-slate-950/78 border-white/12 text-slate-100 shadow-[0_20px_50px_rgba(0,0,0,0.45)]"
    : "bg-white/82 border-slate-900/10 text-slate-900 shadow-[0_16px_40px_rgba(15,23,42,0.12)]";
  const subtleText = isDramatic ? "text-slate-400" : "text-slate-500";
  const dividerClass = isDramatic ? "border-white/10" : "border-slate-900/10";
  const chipIdle = isDramatic
    ? "bg-white/6 hover:bg-white/12 text-slate-200 border-white/10"
    : "bg-slate-900/4 hover:bg-slate-900/8 text-slate-700 border-slate-900/10";
  const chipActive = isDramatic
    ? "bg-amber-400 text-slate-950 border-amber-300"
    : "bg-slate-900 text-white border-slate-900";

  const firstCol = selectedCab?.rows[0]?.columns[0];
  const currentDoorCount =
    !selectedCab || selectedCab.hasFronts === false || !firstCol?.door
      ? 0
      : firstCol.door.type === "double" || firstCol.door.type === "sliding"
        ? 2
        : 1;
  const activeDrawers = firstCol?.drawers ?? [];

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden select-none bg-[#e8ecf1]">
      {/* FULL-SCREEN 3D SHOWROOM */}
      <ThreeCanvas
        cabinets={stageCabinets}
        settings={settings}
        room={stageRoom}
        spacing={0}
        followLayout
        showDims={showDims && !gridOn}
        doorsOpen={doorsOpen}
        drawersOpen={drawersOpen}
        explodeAmount={explodeAmount}
        showExplodedLabels={explodeLabels}
        xray={gridOn && gridXray}
        constructionColorMode={!gridOn}
        easyGridLayers={easyGridState}
        frontsHidden={frontsHidden}
        selectedCabinetId={presenting360 ? null : selectedStageId}
        lightingMood={lightingMood}
        floorMaterial={floorMaterial}
        showGrid={presenting360 ? false : showGrid}
        autoOrbit={presenting360 || videoOrbit}
        onReady={(v) => {
          viewerRef.current = v;
          window.requestAnimationFrame(() => v.setView("iso"));
        }}
        onCabinetClick={(cab) => {
          if (presenting360) return;
          if (cab) {
            const clickedId = cab.id.includes("#") ? cab.id.split("#")[0] : cab.id;
            if (wizardOn && pickSwapTarget(clickedId)) return;
            onSelectCabinet(clickedId);
            if (!wizardOn) {
              setBuildSection("cabinet");
              if (dockTab !== "build" && dockTab !== "style") setDockTab("build");
            }
          }
        }}
        className="absolute inset-0 h-full w-full"
      />
      {stageView === "design" && (
        <EasyStageImageLayers refPhoto={refPhoto} spacePlan={spacePlan} />
      )}
      {stageView !== "design" && (
        <EasyDocsView
          mode={stageView}
          lang={lang}
          isDramatic={isDramatic}
          projectName={project.name}
          unitCount={totalUnits}
          rows={simpleRows}
          price={price}
          onPrintSummary={handlePrintSimpleSummary}
          onOpenProposal={handleOpenProposal}
        />
      )}
      <input
        ref={openFileRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          void handleOpenEasyJson(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      {/* 360° PRESENTATION MODE MINIMAL BAR */}
      {presenting360 ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-40 flex justify-center px-4">
          <div className={`pointer-events-auto flex items-center gap-2 rounded-full border px-4 py-2 backdrop-blur-xl ${glassPanel}`}>
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            <span className="text-xs font-semibold tracking-tight pr-2">360° Presentation · {project.name || "Untitled"}</span>
            <button
              type="button"
              onClick={handleSaveHighResPng}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${chipIdle}`}
            >
              <Camera className="h-3.5 w-3.5" />
              Save Photo
            </button>
            <button
              type="button"
              onClick={() => setPresenting360(false)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${chipActive}`}
            >
              <X className="h-3.5 w-3.5" />
              Exit 360°
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* TOP FLOATING BAR (3 clean zones) */}
          <header className="pointer-events-none fixed inset-x-0 top-3 z-30 flex items-center justify-between gap-2 px-3">
            {/* Zone 1: Panel toggle + Project Name + Kitchen/Dressing switch */}
            <div className={`pointer-events-auto flex items-center gap-1.5 rounded-xl border px-2 py-1.5 backdrop-blur-xl min-w-0 ${glassPanel}`}>
              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition cursor-pointer ${chipIdle}`}
                title={drawerOpen ? (isAr ? "إخفاء اللوحة" : "Hide panel") : isAr ? "إظهار اللوحة" : "Show panel"}
                aria-label={drawerOpen ? "Hide panel" : "Show panel"}
              >
                {drawerOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
              </button>
              <input
                type="text"
                value={project.name}
                onChange={(e) => onSetProject({ ...project, name: e.target.value })}
                aria-label={isAr ? "اسم المشروع" : "Project name"}
                placeholder={isAr ? "اسم المشروع" : "Project name"}
                className={`hidden md:block w-36 bg-transparent px-1.5 py-1 text-xs font-semibold outline-none rounded border border-transparent focus:border-emerald-500/60`}
              />
              <div className={`hidden sm:flex items-center gap-0.5 rounded-lg border p-0.5 ${dividerClass}`} role="tablist" aria-label={isAr ? "نوع المشروع" : "Space type"}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={projectKind === "kitchen"}
                  onClick={() => {
                    setProjectKind("kitchen");
                    setStageView("design");
                    setDockTab("build");
                    setBuildSection("rooms");
                  }}
                  className={`rounded-md px-2 py-1 text-[10.5px] font-semibold cursor-pointer whitespace-nowrap ${
                    projectKind === "kitchen" ? chipActive : isDramatic ? "text-slate-300" : "text-slate-600"
                  }`}
                >
                  {isAr ? "مطبخ" : "Kitchen"}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={projectKind === "dressing"}
                  onClick={() => {
                    setProjectKind("dressing");
                    setStageView("design");
                    setDockTab("build");
                    setBuildSection("rooms");
                  }}
                  className={`rounded-md px-2 py-1 text-[10.5px] font-semibold cursor-pointer whitespace-nowrap ${
                    projectKind === "dressing" ? chipActive : isDramatic ? "text-slate-300" : "text-slate-600"
                  }`}
                >
                  {isAr ? "دريسينج" : "Dressing"}
                </button>
              </div>
            </div>

            {/* Zone 2: Undo/Redo, Unit toggle, Overflow More menu, Single Pro Workshop button */}
            <div className={`pointer-events-auto flex items-center gap-1 rounded-xl border px-2 py-1.5 backdrop-blur-xl ${glassPanel}`}>
              <button
                type="button"
                onClick={onUndo}
                disabled={!canUndo}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition cursor-pointer disabled:opacity-35 ${chipIdle}`}
                title={isAr ? "تراجع" : canUndo && undoLabel ? `Undo: ${undoLabel} (Ctrl+Z)` : "Undo (Ctrl+Z)"}
                aria-label={isAr ? "تراجع" : "Undo"}
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onRedo}
                disabled={!canRedo}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition cursor-pointer disabled:opacity-35 ${chipIdle}`}
                title={isAr ? "إعادة" : canRedo && redoLabel ? `Redo: ${redoLabel} (Ctrl+Y)` : "Redo (Ctrl+Y)"}
                aria-label={isAr ? "إعادة" : "Redo"}
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setUnit((u) => (u === "mm" ? "cm" : "mm"))}
                className={`hidden sm:inline-flex h-8 items-center rounded-lg border px-2 text-[11px] font-mono font-bold transition cursor-pointer ${chipIdle}`}
                title={isAr ? "تبديل الوحدة (مم / سم)" : "Toggle unit (mm / cm)"}
                aria-label="Toggle measurement unit"
              >
                {unit}
              </button>
              <div className="relative" ref={moreMenuRef}>
                <button
                  type="button"
                  onClick={() => setMoreMenuOpen((v) => !v)}
                  aria-expanded={moreMenuOpen}
                  aria-label={isAr ? "المزيد من الأدوات" : "More tools"}
                  title={isAr ? "المزيد من الأدوات" : "More tools"}
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition cursor-pointer ${
                    moreMenuOpen ? chipActive : chipIdle
                  }`}
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>
                {moreMenuOpen && (
                  <div
                    className={`absolute ${isRtl ? "left-0" : "right-0"} mt-2 w-56 rounded-xl border p-1.5 shadow-2xl backdrop-blur-xl z-50 ${
                      isDramatic
                        ? "border-white/15 bg-slate-900/95 text-slate-100"
                        : "border-slate-200 bg-white/95 text-slate-800"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => { setMoreMenuOpen(false); handleNewEasyProject(); }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium hover:bg-slate-500/10 cursor-pointer"
                    >
                      <FilePlus2 className="h-3.5 w-3.5" /> {isAr ? "مشروع جديد" : "New project"}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setMoreMenuOpen(false); onOpenProjectFile ? onOpenProjectFile() : openFileRef.current?.click(); }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium hover:bg-slate-500/10 cursor-pointer"
                    >
                      <FolderOpen className="h-3.5 w-3.5" /> {isAr ? "فتح ملف (.json)" : "Open project (.json)"}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setMoreMenuOpen(false); handleSaveEasyJson(); }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium hover:bg-slate-500/10 cursor-pointer"
                    >
                      <Save className="h-3.5 w-3.5" /> {isAr ? "حفظ نسخة ملف (.json)" : "Save project (.json)"}
                    </button>
                    {(onOpenAudit || onOpenPack) && <div className="my-1 border-t border-slate-500/20" />}
                    {onOpenAudit && (
                      <button
                        type="button"
                        onClick={() => { setMoreMenuOpen(false); onOpenAudit(); }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium hover:bg-slate-500/10 cursor-pointer"
                      >
                        <ShieldCheck
                          className={`h-3.5 w-3.5 ${
                            auditAlertLevel === "err" ? "text-rose-500" : auditAlertLevel === "warn" ? "text-amber-500" : "text-emerald-500"
                          }`}
                        />
                        {isAr ? "فحص الأمان" : "Workshop safety audit"}
                      </button>
                    )}
                    {onOpenPack && (
                      <button
                        type="button"
                        onClick={() => { setMoreMenuOpen(false); onOpenPack(); }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium hover:bg-slate-500/10 cursor-pointer"
                      >
                        <Package className="h-3.5 w-3.5 text-sky-500" /> {isAr ? "حزمة الورشة" : "Export workshop pack"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => { setMoreMenuOpen(false); toggleGrid(); }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium hover:bg-slate-500/10 cursor-pointer"
                    >
                      <Layers className="h-3.5 w-3.5 text-orange-500" /> {gridOn ? "Hide 3D Grid Layers" : "3D Grid Layers"}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setMoreMenuOpen(false); setFrontsHidden((v) => !v); }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium hover:bg-slate-500/10 cursor-pointer"
                    >
                      {frontsHidden ? <Eye className="h-3.5 w-3.5 text-emerald-500" /> : <EyeOff className="h-3.5 w-3.5 text-emerald-500" />}
                      {frontsHidden ? "Show Fronts" : "Hide Fronts (see inside)"}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setMoreMenuOpen(false); setWizardOn((v) => !v); setDrawerOpen(true); setStageView("design"); }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium hover:bg-slate-500/10 cursor-pointer"
                    >
                      <Layers className="h-3.5 w-3.5 text-emerald-500" />
                      {wizardOn
                        ? isAr ? "المزيد من الأدوات / الكلاسيكي" : "More tools / Classic"
                        : isAr ? "المعالج السهل (7 خطوات)" : "Easy Wizard (7 steps)"}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setMoreMenuOpen(false); setStageView("design"); setOverlaysOpen((v) => !v); }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium hover:bg-slate-500/10 cursor-pointer"
                    >
                      <ImageIcon className="h-3.5 w-3.5" /> {isAr ? "صورة مرجعية ومخطط" : "Reference Photo & Plan"}
                    </button>
                    <div className="my-1 border-t border-slate-500/20" />
                    <button
                      type="button"
                      onClick={() => { setMoreMenuOpen(false); setUnit((u) => (u === "mm" ? "cm" : "mm")); }}
                      className="flex sm:hidden w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium hover:bg-slate-500/10 cursor-pointer"
                    >
                      <span>{isAr ? "وحدة القياس" : "Measurement unit"}</span>
                      <span className="font-mono font-bold">{unit}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setMoreMenuOpen(false); toggleLang(); }}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium hover:bg-slate-500/10 cursor-pointer"
                    >
                      <span>{isAr ? "اللغة" : "Language"}</span>
                      <span className="font-semibold">{isAr ? "EN" : "عربي"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setMoreMenuOpen(false); toggleUiTheme(); }}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium hover:bg-slate-500/10 cursor-pointer"
                    >
                      <span>{uiTheme === "dark" ? (isAr ? "الوضع الفاتح" : "Light mode") : isAr ? "الوضع الداكن" : "Dark mode"}</span>
                      {uiTheme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={onSwitchToPro}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500 px-3 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-600 cursor-pointer whitespace-nowrap"
                title={isAr ? "فتح وضع المحترفين Pro" : "Open full Pro Workshop"}
              >
                <Wrench className="h-3.5 w-3.5" />
                <span>{isAr ? "Pro" : "Pro Workshop"}</span>
              </button>
            </div>
          </header>

          {/* COLLAPSIBLE & RESIZABLE START-SIDE FLOATING DOCK */}
          {stageView === "design" && drawerOpen && (
            <aside
              style={{ width: `${dockWidth}px` }}
              className={`fixed ${wizardOn ? "end-3" : "start-3"} top-[68px] bottom-[72px] z-20 flex max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border backdrop-blur-xl ${glassPanel}`}
            >
              {/* Drag handle splitter */}
              <div
                onPointerDown={startDockResize}
                onDoubleClick={() => setDockWidth(364)}
                title={isAr ? "اسحب لتغيير عرض اللوحة" : "Drag to resize panel (double-click to reset)"}
                className={`hidden sm:block absolute top-3 bottom-3 ${wizardOn ? "start-0" : "end-0"} w-1.5 cursor-col-resize hover:bg-amber-400/60 z-30 rounded-full`}
              />
              {wizardOn ? (
                <EasyWizardPanel
                  step={wizardStep}
                  onStep={setWizardStep}
                  isAr={isAr}
                  isDramatic={isDramatic}
                  onShowClassic={() => setWizardOn(false)}
                  roomDims={roomDims}
                  onResizeRoom={resizeRoom}
                  floorMaterial={floorMaterial}
                  floorOptions={SHOWROOM_FLOOR_OPTIONS}
                  onFloor={(floor) => patchRoom({ showroomFloor: floor })}
                  showWalls={room.showWallsIn3D !== false}
                  onToggleWalls={() => patchRoom({ showWallsIn3D: room.showWallsIn3D === false })}
                  corniceOn={corniceOn}
                  onToggleCornice={toggleWizardCornice}
                  openings={wizardOpenings}
                  onAddOpening={addWizardOpening}
                  onRemoveOpening={removeWizardOpening}
                  cabinetCount={cabinets.length}
                  onApplyLayout={applyWizardLayout}
                  choices={EASY_CABINET_CHOICES}
                  selectedCab={selectedCab}
                  onAddUnit={handleAddCabinet}
                  onResizeSelected={updateCabinetDimension}
                  onMoveSelected={nudgeSelected}
                  onRotateSelected={rotateSelected}
                  onStartSwap={startSwap}
                  swapSourceId={swapSourceId}
                  onDrawUnit={addDrawnUnit}
                  onDuplicateSelected={handleDuplicateSelected}
                  onDeleteSelected={handleDeleteSelected}
                  gridOn={gridOn}
                  onOpenGrid={toggleGrid}
                  onOpenBuilder={() => setBuilderOn(true)}
                  insideText={selectedCab ? easyInsideText(selectedCab) : ""}
                  shelfCount={firstCol?.shelves ?? 0}
                  drawerCount={activeDrawers.length}
                  onApplyInside={applyWizardInside}
                  onBumpShelves={bumpSelectedShelves}
                  onAddDrawer={addDrawerToSelected}
                  onRemoveLastDrawer={() => {
                    const last = activeDrawers[activeDrawers.length - 1];
                    if (last) removeDrawerFromSelected(last.id);
                  }}
                  frontsHidden={frontsHidden}
                  onToggleFronts={() => setFrontsHidden((v) => !v)}
                  doorsOpen={doorsOpen}
                  drawersOpen={drawersOpen}
                  onToggleDoors={() => setDoorsOpen((v) => !v)}
                  onToggleDrawers={() => setDrawersOpen((v) => !v)}
                  explodeAmount={explodeAmount}
                  onExplode={setExplodeAmount}
                  onPatchSelected={(patch) => updateSelectedCabinet((c) => ({ ...c, ...patch }))}
                  onApplyHandleStyle={(style) => applyHandle({ handleStyle: style }, "selected")}
                  materialScope={materialScope}
                  onMaterialScope={setMaterialScope}
                  onApplyMaterial={applyWizardMaterial}
                  renderBusy={renderBusy}
                  renderProgress={renderProgress}
                  renderLabel={renderLabel}
                  onRender={() => void handleRealRender()}
                  onSavePng={handleSaveHighResPng}
                  onView={setEasyView}
                  scenes={scenes}
                  activeSceneId={activeSceneId}
                  onApplyScene={applyScene}
                  onAddScene={addScene}
                  onRecordVideo={recordClientVideo}
                  cabinets={cabinets}
                  price={price}
                  auditAlertLevel={auditAlertLevel}
                  onCutList={handlePrintSimpleSummary}
                  onPdf={handleOpenProposal}
                  onOpenPack={onOpenPack}
                  onOpenAudit={onOpenAudit}
                  onSaveProject={handleSaveEasyJson}
                />
              ) : (
                <>
                  <div className={`flex items-center justify-between border-b px-3 py-2 ${dividerClass}`}>
                    <span className="text-xs font-bold">{isAr ? "الأدوات الكلاسيكية" : "Classic tools"}</span>
                    <button
                      type="button"
                      onClick={() => setWizardOn(true)}
                      className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-bold cursor-pointer ${chipActive}`}
                    >
                      {isAr ? "← المعالج السهل" : "← Easy Wizard"}
                    </button>
                  </div>
              {/* Sub-nav for Build tab */}
              {dockTab === "build" && (
                <div className={`grid grid-cols-4 border-b p-1.5 gap-1 ${dividerClass}`}>
                  {(
                    [
                      { id: "rooms", label: isAr ? "المساحات" : "Rooms" },
                      { id: "cabinet", label: isAr ? "الوحدة" : "Unit" },
                      { id: "room", label: isAr ? "الجدران" : "Walls" },
                      { id: "groups", label: isAr ? "المجموعات" : "Groups" },
                    ] as const
                  ).map((sec) => (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => setBuildSection(sec.id)}
                      className={`rounded-lg py-1.5 text-[11px] font-semibold transition cursor-pointer ${
                        buildSection === sec.id ? chipActive : isDramatic ? "text-slate-300 hover:bg-white/8" : "text-slate-600 hover:bg-slate-900/6"
                      }`}
                    >
                      {sec.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-4">
                {/* === BUILD: READY ROOMS & ADD UNIT === */}
                {dockTab === "build" && buildSection === "rooms" && (
                  <>
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <h3 className="text-xs font-semibold tracking-tight">
                          {projectKind === "dressing" ? (isAr ? "مساحات دريسينج جاهزة" : "Ready-Made Closets") : isAr ? "مطابخ جاهزة" : "Ready-Made Kitchens"}
                        </h3>
                        <span className={`text-[11px] ${subtleText}`}>{filteredRooms.length} {isAr ? "تصاميم" : "presets"}</span>
                      </div>
                      <div className="space-y-2">
                        {filteredRooms.map((tpl) => (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() => applyReadyMadeRoom(tpl)}
                            className={`group flex w-full items-center gap-3 rounded-xl border p-2 text-start transition cursor-pointer ${chipIdle}`}
                          >
                            <div className="h-14 w-20 shrink-0 overflow-hidden rounded-lg bg-slate-200 dark:bg-slate-800">
                              {!brokenImages[tpl.id] ? (
                                <img
                                  src={tpl.imageUrl}
                                  alt={tpl.name}
                                  onError={() => setBrokenImages((p) => ({ ...p, [tpl.id]: true }))}
                                  className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center">
                                  <Home className="h-5 w-5 opacity-40" />
                                </div>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold truncate">{tpl.name}</div>
                              <div className={`text-[11px] tabular-nums ${subtleText}`}>
                                {tpl.dimensionsLabel} · {tpl.unitCountLabel}
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className={`border-t pt-3 ${dividerClass}`}>
                      <h3 className="text-xs font-semibold tracking-tight mb-2">
                        {projectKind === "dressing" ? (isAr ? "إضافة وحدة دولاب" : "Add Wardrobe Unit") : isAr ? "إضافة خزانة" : "Add a Cabinet"}
                      </h3>
                      <div className="grid grid-cols-2 gap-2">
                        {filteredCabChoices.map((item) => (
                          <button
                            key={item.presetId}
                            type="button"
                            onClick={() => handleAddCabinet(item.presetId)}
                            className={`flex flex-col items-start gap-1.5 rounded-xl border p-2 text-start transition cursor-pointer ${chipIdle}`}
                          >
                            <div className="flex h-12 w-full items-center justify-center rounded-lg bg-white/70 text-slate-800">
                              <CatalogThumb kind={item.preview} className="h-10 w-10" />
                            </div>
                            <div className="w-full min-w-0">
                              <div className="text-[11px] font-semibold truncate">{item.label}</div>
                              <div className={`text-[10px] tabular-nums ${subtleText}`}>{item.defaultCm}</div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                {/* === BUILD: SELECTED UNIT === */}
                {dockTab === "build" && buildSection === "cabinet" && (
                  <>
                    {!selectedCab ? (
                      <div className="py-8 text-center">
                        <p className={`text-xs ${subtleText}`}>Click a cabinet in the room or add one from Rooms.</p>
                        <button
                          type="button"
                          onClick={() => setBuildSection("rooms")}
                          className={`mt-3 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold cursor-pointer ${chipActive}`}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Browse Rooms & Units
                        </button>
                      </div>
                    ) : (
                      <>
                        {/* Unit selector & actions */}
                        <div className="space-y-2">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={selectedCab.name}
                              onChange={(e) => updateSelectedCabinet((c) => ({ ...c, name: e.target.value }))}
                              className={`min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold bg-transparent focus:outline-none focus:ring-1 focus:ring-emerald-500 ${dividerClass}`}
                            />
                            <button
                              type="button"
                              onClick={handleDuplicateSelected}
                              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border cursor-pointer ${chipIdle}`}
                              title="Duplicate unit"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={handleDeleteSelected}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                              title="Remove unit"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          {/* Dimensions sliders */}
                          <div className={`space-y-2.5 border-t pt-3 ${dividerClass}`}>
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-semibold">Size</span>
                              <span className={`text-[10px] tabular-nums ${subtleText}`}>
                                {fmtDim(selectedCab.width, unit)} × {fmtDim(selectedCab.height, unit)} × {fmtDim(selectedCab.depth, unit)}
                              </span>
                            </div>
                            {(
                              [
                                { key: "width", label: "Width", min: 250, max: 1800, val: selectedCab.width },
                                { key: "height", label: "Height", min: 350, max: 2600, val: selectedCab.height },
                                { key: "depth", label: "Depth", min: 250, max: 800, val: selectedCab.depth },
                              ] as const
                            ).map((dim) => (
                              <label key={dim.key} className="block space-y-1">
                                <div className="flex justify-between text-[11px]">
                                  <span className={subtleText}>{dim.label}</span>
                                  <span className="font-semibold tabular-nums">{fmtDim(dim.val, unit)}</span>
                                </div>
                                <input
                                  type="range"
                                  min={dim.min}
                                  max={dim.max}
                                  step={10}
                                  value={dim.val}
                                  onChange={(e) => updateCabinetDimension(dim.key, Number(e.target.value))}
                                  className="w-full accent-emerald-500 cursor-pointer"
                                />
                              </label>
                            ))}
                          </div>

                          {/* Move, Rotate & Align */}
                          <div className={`space-y-2 border-t pt-3 ${dividerClass}`}>
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-semibold">Move & Align</span>
                              <div className="flex gap-1">
                                {([1, 5, 10] as const).map((s) => (
                                  <button
                                    key={s}
                                    type="button"
                                    onClick={() => setNudgeCm(s)}
                                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold border cursor-pointer ${
                                      nudgeCm === s ? chipActive : chipIdle
                                    }`}
                                  >
                                    {s}cm
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div className="grid grid-cols-5 gap-1">
                              <button type="button" onClick={() => nudgeSelected(-nudgeCm * 10, 0)} className={`flex h-8 items-center justify-center rounded-lg border cursor-pointer ${chipIdle}`} title="Move left">
                                <ArrowLeft className="h-3.5 w-3.5" />
                              </button>
                              <button type="button" onClick={() => nudgeSelected(0, -nudgeCm * 10)} className={`flex h-8 items-center justify-center rounded-lg border cursor-pointer ${chipIdle}`} title="Move back">
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button type="button" onClick={() => nudgeSelected(0, nudgeCm * 10)} className={`flex h-8 items-center justify-center rounded-lg border cursor-pointer ${chipIdle}`} title="Move forward">
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                              <button type="button" onClick={() => nudgeSelected(nudgeCm * 10, 0)} className={`flex h-8 items-center justify-center rounded-lg border cursor-pointer ${chipIdle}`} title="Move right">
                                <ArrowRight className="h-3.5 w-3.5" />
                              </button>
                              <button type="button" onClick={rotateSelected} className={`flex h-8 items-center justify-center rounded-lg border cursor-pointer ${chipIdle}`} title="Rotate 90°">
                                <RotateCw className="h-3.5 w-3.5" />
                              </button>
                            </div>
                            <div className="grid grid-cols-2 gap-1.5">
                              <button type="button" onClick={snapSelectedToBackWall} className={`rounded-lg border py-1.5 text-[11px] font-medium cursor-pointer ${chipIdle}`}>
                                {isAr ? "محاذاة للجدار" : "Snap to Wall"}
                              </button>
                              <button type="button" onClick={alignSelectedNextToPrev} disabled={cabinets.length < 2} className={`rounded-lg border py-1.5 text-[11px] font-medium cursor-pointer disabled:opacity-40 ${chipIdle}`}>
                                {isAr ? "بجانب السابقة" : "Align Next"}
                              </button>
                            </div>
                            <div className="grid grid-cols-2 gap-1.5">
                              <button type="button" onClick={resetSelectedTransform} className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 text-[10.5px] font-medium cursor-pointer ${chipIdle}`}>
                                <RotateCcw className="h-3 w-3" /> {isAr ? "إرجاع المكان" : "Reset Position"}
                              </button>
                              <button type="button" onClick={resetSelectedDefaults} className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 text-[10.5px] font-medium cursor-pointer ${chipIdle}`}>
                                {isAr ? "المقاس الافتراضي" : "Reset Default"}
                              </button>
                            </div>
                          </div>

                          {/* Doors, Shelves & Toe-kick */}
                          <div className={`space-y-2.5 border-t pt-3 ${dividerClass}`}>
                            <span className="text-[11px] font-semibold">Layout & Inside</span>
                            <div className="grid grid-cols-3 gap-1">
                              {(
                                [
                                  { c: 0, l: "Open" },
                                  { c: 1, l: "1 Door" },
                                  { c: 2, l: "2 Doors" },
                                ] as const
                              ).map((opt) => (
                                <button
                                  key={opt.c}
                                  type="button"
                                  onClick={() => setSelectedDoorCount(opt.c)}
                                  className={`rounded-lg border py-1.5 text-[11px] font-semibold cursor-pointer ${
                                    currentDoorCount === opt.c ? chipActive : chipIdle
                                  }`}
                                >
                                  {opt.l}
                                </button>
                              ))}
                            </div>
                            <div className="flex items-center justify-between">
                              <span className={`text-[11px] ${subtleText}`}>Shelves</span>
                              <div className="flex items-center gap-2">
                                <button type="button" onClick={() => bumpSelectedShelves(-1)} className={`h-7 w-7 rounded-lg border text-xs font-bold cursor-pointer ${chipIdle}`}>
                                  −
                                </button>
                                <span className="w-5 text-center text-xs font-semibold tabular-nums">{firstCol?.shelves ?? 0}</span>
                                <button type="button" onClick={() => bumpSelectedShelves(1)} className={`h-7 w-7 rounded-lg border text-xs font-bold cursor-pointer ${chipIdle}`}>
                                  +
                                </button>
                              </div>
                            </div>
                            <label className="flex items-center justify-between text-[11px] cursor-pointer">
                              <span className={subtleText}>Bottom toe-kick plinth</span>
                              <input
                                type="checkbox"
                                checked={selectedCab.hasToeKick}
                                onChange={(e) => updateSelectedCabinet((c) => ({ ...c, hasToeKick: e.target.checked }))}
                                className="h-4 w-4 accent-emerald-500 cursor-pointer"
                              />
                            </label>
                            <label className="flex items-center justify-between text-[11px] cursor-pointer">
                              <span className={subtleText}>Kitchen drawer Y-offset rule</span>
                              <input
                                type="checkbox"
                                checked={selectedCab.isKitchen}
                                onChange={(e) => updateSelectedCabinet((c) => ({ ...c, isKitchen: e.target.checked }))}
                                className="h-4 w-4 accent-emerald-500 cursor-pointer"
                              />
                            </label>
                          </div>

                          {/* Drawers + Explicit Kitchen Last-Drawer Click Button */}
                          <div className={`space-y-2 border-t pt-3 ${dividerClass}`}>
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-semibold">Drawers ({activeDrawers.length})</span>
                              <button
                                type="button"
                                onClick={addDrawerToSelected}
                                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-semibold cursor-pointer ${chipIdle}`}
                              >
                                <Plus className="h-3 w-3" />
                                Add
                              </button>
                            </div>
                            {activeDrawers.length > 0 && (
                              <div className="space-y-1.5">
                                {activeDrawers.map((dr, di) => {
                                  const isLast = resolveDrawerIsLast(activeDrawers, di);
                                  const resolvedY = Math.round(
                                    effectiveDrawerHoleY(dr, activeDrawers, selectedCab.isKitchen, di, settings, selectedCab),
                                  );
                                  return (
                                    <div key={dr.id} className={`flex flex-col gap-1.5 rounded-lg border p-2 ${dividerClass}`}>
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[11px] font-semibold">Drawer {di + 1}</span>
                                        <div className="flex items-center gap-1.5">
                                          <input
                                            type="number"
                                            min={80}
                                            max={600}
                                            step={10}
                                            value={Math.round(dr.frontHeight)}
                                            onChange={(e) =>
                                              patchDrawersOnSelected((list) =>
                                                list.map((d) =>
                                                  d.id === dr.id ? { ...d, frontHeight: Math.max(80, Number(e.target.value) || 120) } : d,
                                                ),
                                              )
                                            }
                                            className={`w-16 rounded border bg-transparent px-1.5 py-0.5 text-right text-[11px] tabular-nums ${dividerClass}`}
                                          />
                                          <span className={`text-[10px] ${subtleText}`}>mm</span>
                                          <button
                                            type="button"
                                            onClick={() => removeDrawerFromSelected(dr.id)}
                                            className="text-rose-500 hover:opacity-80 cursor-pointer"
                                            title="Remove drawer"
                                          >
                                            <X className="h-3.5 w-3.5" />
                                          </button>
                                        </div>
                                      </div>
                                      {selectedCab.isKitchen && (
                                        <button
                                          type="button"
                                          onClick={() => patchDrawersOnSelected((list) => toggleDrawerLastFlag(list, dr.id))}
                                          className={`flex items-center justify-between rounded-md border px-2 py-1 text-[10px] font-semibold transition cursor-pointer ${
                                            isLast
                                              ? "border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-300"
                                              : chipIdle
                                          }`}
                                          title="Click to toggle whether this drawer follows the kitchen last-drawer Y offset rule"
                                        >
                                          <span>{isLast ? "Last Drawer Rule" : "Standard Drawer Rule"}</span>
                                          <span className="tabular-nums">Y{resolvedY}</span>
                                        </button>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          {/* 1-Click Layout Swap */}
                          <div className={`space-y-2 border-t pt-3 ${dividerClass}`}>
                            <span className="text-[11px] font-semibold">Swap Unit Layout</span>
                            <div className="grid grid-cols-2 gap-1.5">
                              {EASY_CABINET_CHOICES.slice(0, 6).map((ch) => (
                                <button
                                  key={ch.presetId}
                                  type="button"
                                  onClick={() => handleSwapStyle(ch.presetId)}
                                  className={`rounded-lg border px-2 py-1.5 text-left text-[10px] font-medium truncate cursor-pointer ${chipIdle}`}
                                >
                                  {ch.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      </>
                    )}
                  </>
                )}

                {/* === BUILD: ROOM WALLS & OPENINGS === */}
                {dockTab === "build" && buildSection === "room" && (
                  <div className="space-y-4">
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-semibold">Room Size</h3>
                        <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={room.showWallsIn3D !== false}
                            onChange={(e) => patchRoom({ showWallsIn3D: e.target.checked })}
                            className="h-3.5 w-3.5 accent-emerald-500 cursor-pointer"
                          />
                          <span>Show Walls</span>
                        </label>
                      </div>
                      {(
                        [
                          { key: "width", label: "Room Width", min: 1800, max: 7000, val: roomDims.width },
                          { key: "depth", label: "Room Depth", min: 1600, max: 6000, val: roomDims.depth },
                          { key: "height", label: "Ceiling Height", min: 2200, max: 3600, val: roomDims.height },
                        ] as const
                      ).map((d) => (
                        <label key={d.key} className="block space-y-1">
                          <div className="flex justify-between text-[11px]">
                            <span className={subtleText}>{d.label}</span>
                            <span className="font-semibold tabular-nums">{fmtDim(d.val, unit)}</span>
                          </div>
                          <input
                            type="range"
                            min={d.min}
                            max={d.max}
                            step={50}
                            value={d.val}
                            onChange={(e) => resizeRoom(d.key, Number(e.target.value))}
                            className="w-full accent-emerald-500 cursor-pointer"
                          />
                        </label>
                      ))}
                    </div>

                    <div className={`space-y-2 border-t pt-3 ${dividerClass}`}>
                      <h3 className="text-xs font-semibold">Doors & Windows</h3>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => addOpening("door")}
                          className={`inline-flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-semibold cursor-pointer ${chipIdle}`}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add Door
                        </button>
                        <button
                          type="button"
                          onClick={() => addOpening("window")}
                          className={`inline-flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-semibold cursor-pointer ${chipIdle}`}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add Window
                        </button>
                      </div>
                      {(room.openings ?? []).length > 0 && (
                        <div className="space-y-1.5 pt-1">
                          {(room.openings ?? []).map((op) => (
                            <div key={op.id} className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs ${dividerClass}`}>
                              <div>
                                <span className="font-semibold capitalize">{op.kind}</span>
                                <span className={`ml-2 text-[11px] tabular-nums ${subtleText}`}>
                                  {fmtDim(op.widthMm, unit)} × {fmtDim(op.heightMm, unit)}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => removeOpening(op.id)}
                                className="text-rose-500 hover:opacity-80 cursor-pointer"
                                title="Remove opening"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* === BUILD: GROUPS === */}
                {dockTab === "build" && buildSection === "groups" && (
                  <div className="space-y-3">
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={newGroupName}
                        onChange={(e) => setNewGroupName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            createGroup();
                          }
                        }}
                        placeholder="Group name (e.g. Master Closet)"
                        className={`min-w-0 flex-1 rounded-lg border bg-transparent px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-emerald-500 ${dividerClass}`}
                      />
                      <button
                        type="button"
                        onClick={createGroup}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${chipActive}`}
                      >
                        <FolderPlus className="h-3.5 w-3.5" />
                        Add
                      </button>
                    </div>

                    {groups.length === 0 ? (
                      <p className={`py-6 text-center text-xs ${subtleText}`}>
                        Create groups to organize kitchens, islands, or wardrobes and hide/show them anytime.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {groups.map((grp) => {
                          const members = cabinets.filter((c) => c.groupId === grp.id);
                          const isHidden = grp.visible === false;
                          const isCollapsed = !!collapsedGroups[grp.id];
                          return (
                            <div key={grp.id} className={`rounded-xl border ${dividerClass}`}>
                              <div className="flex items-center gap-1.5 px-2.5 py-2">
                                <button
                                  type="button"
                                  onClick={() => setCollapsedGroups((p) => ({ ...p, [grp.id]: !p[grp.id] }))}
                                  className="cursor-pointer opacity-70 hover:opacity-100"
                                >
                                  {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                                </button>
                                <span className={`min-w-0 flex-1 truncate text-xs font-semibold ${isHidden ? "opacity-45 line-through" : ""}`}>
                                  {grp.name}
                                </span>
                                <span className={`text-[10px] tabular-nums ${subtleText}`}>{members.length}</span>
                                <button
                                  type="button"
                                  onClick={() => toggleGroupVisibility(grp.id)}
                                  className={`p-1 rounded hover:bg-slate-500/15 cursor-pointer ${isHidden ? "text-amber-500" : ""}`}
                                  title={isHidden ? "Show group in 3D" : "Hide group from 3D"}
                                >
                                  {isHidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteGroup(grp.id)}
                                  className="p-1 rounded text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                                  title="Delete group"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                              {!isCollapsed && (
                                <div className={`border-t px-2.5 py-1.5 space-y-1 ${dividerClass}`}>
                                  {members.map((m) => (
                                    <button
                                      key={m.id}
                                      type="button"
                                      onClick={() => {
                                        onSelectCabinet(m.id);
                                        setBuildSection("cabinet");
                                      }}
                                      className={`flex w-full items-center justify-between rounded px-1.5 py-1 text-[11px] hover:bg-slate-500/10 cursor-pointer ${
                                        selectedCab?.id === m.id ? "font-semibold text-emerald-500" : ""
                                      }`}
                                    >
                                      <span className="truncate">{m.name}</span>
                                      <span className={`tabular-nums text-[10px] ${subtleText}`}>{fmtDim(m.width, unit)}</span>
                                    </button>
                                  ))}
                                  {selectedCab && selectedCab.groupId !== grp.id && (
                                    <button
                                      type="button"
                                      onClick={() => updateSelectedCabinet((c) => ({ ...c, groupId: grp.id }))}
                                      className={`w-full rounded border py-1 text-[10px] font-semibold cursor-pointer ${chipIdle}`}
                                    >
                                      + Move "{selectedCab.name}" here
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* === STYLE TAB === */}
                {dockTab === "style" && (
                  <div className="space-y-4">
                    {/* Scope toggle */}
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => setFinishScope("all")}
                        className={`rounded-lg border py-1.5 text-[11px] font-semibold cursor-pointer ${finishScope === "all" ? chipActive : chipIdle}`}
                      >
                        Apply to All Units
                      </button>
                      <button
                        type="button"
                        onClick={() => setFinishScope("selected")}
                        disabled={!selectedCab}
                        className={`rounded-lg border py-1.5 text-[11px] font-semibold cursor-pointer disabled:opacity-40 ${
                          finishScope === "selected" ? chipActive : chipIdle
                        }`}
                      >
                        Selected Only
                      </button>
                    </div>

                    {/* One-click Room Style Themes */}
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold">One-Click Room Themes</h3>
                      <div className="space-y-1.5">
                        {KITCHEN_STUDIO_THEMES.map((theme) => (
                          <button
                            key={theme.id}
                            type="button"
                            onClick={() => applyTheme(theme.id)}
                            className={`flex w-full items-center gap-2.5 rounded-xl border p-2 text-left transition cursor-pointer ${chipIdle}`}
                          >
                            <div className="flex -space-x-1.5 shrink-0">
                              <span className="h-6 w-6 rounded-full border border-black/15" style={{ backgroundColor: theme.frontColor }} />
                              <span className="h-6 w-6 rounded-full border border-black/15" style={{ backgroundColor: theme.carcassColor }} />
                              <span className="h-6 w-6 rounded-full border border-black/15" style={{ backgroundColor: theme.countertopColor }} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-[11px] font-semibold truncate">{theme.name}</div>
                              <div className={`text-[10px] truncate ${subtleText}`}>{theme.subtitle}</div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Wood vs Alumetal Material Track Switch */}
                    <div className={`grid grid-cols-2 gap-1 rounded-xl border p-1 ${dividerClass}`} role="tablist" aria-label={isAr ? "نوع الخامة" : "Material system"}>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={materialTrack === "wood"}
                        onClick={() => setMaterialTrack("wood")}
                        className={`rounded-lg py-1.5 text-[11px] font-semibold cursor-pointer ${materialTrack === "wood" ? chipActive : isDramatic ? "text-slate-300" : "text-slate-600"}`}
                      >
                        {isAr ? "خشب" : "Wood"}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={materialTrack === "alumetal"}
                        onClick={() => setMaterialTrack("alumetal")}
                        className={`rounded-lg py-1.5 text-[11px] font-semibold cursor-pointer ${materialTrack === "alumetal" ? chipActive : isDramatic ? "text-slate-300" : "text-slate-600"}`}
                      >
                        {isAr ? "ألوميتال" : "Alumetal"}
                      </button>
                    </div>

                    {/* Door & Front Finishes */}
                    {materialTrack === "wood" ? (
                      <div className={`space-y-2 border-t pt-3 ${dividerClass}`}>
                        <h3 className="text-xs font-semibold">{isAr ? "ألوان وخامات الخشب" : "Cabinet Door Finish"}</h3>
                        <div className="grid grid-cols-4 gap-2">
                          {EASY_FINISH_SWATCHES.map((sw) => {
                            const active = (selectedCab?.roomFinishColor ?? "").toLowerCase() === sw.color.toLowerCase();
                            return (
                              <button
                                key={sw.id}
                                type="button"
                                onClick={() => applyFinish(sw.color, finishScope)}
                                className={`flex flex-col items-center gap-1 rounded-lg border p-1.5 transition cursor-pointer ${
                                  active ? "border-emerald-500 ring-1 ring-emerald-500/40" : dividerClass
                                }`}
                              >
                                <span className="h-7 w-full rounded-md border border-black/10" style={{ backgroundColor: sw.color }} />
                                <span className="text-[9px] font-medium truncate w-full text-center">{sw.name.split(" ")[0]}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <div className={`space-y-2 border-t pt-3 ${dividerClass}`}>
                        <h3 className="text-xs font-semibold">{isAr ? "تشطيبات فريم الألوميتال والزجاج" : "Alumetal Frame & Glass Finishes"}</h3>
                        <div className="grid grid-cols-2 gap-2">
                          {EASY_ALUMETAL_PRESETS.map((ap) => {
                            const active = (settings.frameColor ?? "").toLowerCase() === ap.frameColor.toLowerCase();
                            return (
                              <button
                                key={ap.id}
                                type="button"
                                onClick={() => applyAlumetalPreset(ap.id)}
                                className={`flex items-center gap-2 rounded-xl border p-2 text-start transition cursor-pointer ${
                                  active ? "border-emerald-500 ring-1 ring-emerald-500/40" : chipIdle
                                }`}
                              >
                                <span
                                  className="h-8 w-8 shrink-0 rounded-md border-4"
                                  style={{ borderColor: ap.frameColor, backgroundColor: ap.glassColor }}
                                />
                                <span className="text-[11px] font-semibold leading-tight">
                                  {isAr ? ap.nameAr : ap.nameEn}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Countertop Studio */}
                    <div className={`space-y-2.5 border-t pt-3 ${dividerClass}`}>
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-semibold">Countertop</h3>
                        <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={room.countertop.enabled}
                            onChange={(e) => patchRoom({ countertop: { ...room.countertop, enabled: e.target.checked } })}
                            className="h-3.5 w-3.5 accent-emerald-500 cursor-pointer"
                          />
                          <span>Enabled</span>
                        </label>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {COUNTERTOP_FINISH_PRESETS.map((ct) => {
                          const active = room.countertop.color.toLowerCase() === ct.color.toLowerCase();
                          return (
                            <button
                              key={ct.id}
                              type="button"
                              onClick={() =>
                                patchRoom({
                                  countertop: {
                                    ...room.countertop,
                                    enabled: true,
                                    materialName: ct.name,
                                    color: ct.color,
                                  },
                                })
                              }
                              className={`flex flex-col items-center gap-1 rounded-lg border p-1 cursor-pointer ${
                                active ? "border-emerald-500 ring-1 ring-emerald-500/40" : dividerClass
                              }`}
                            >
                              <span className="h-6 w-full rounded border border-black/10" style={{ backgroundColor: ct.color }} />
                              <span className="text-[9px] truncate w-full text-center">{ct.name.split(" ")[0]}</span>
                            </button>
                          );
                        })}
                      </div>
                      {room.countertop.enabled && (
                        <>
                          <label className="block space-y-1">
                            <div className="flex justify-between text-[11px]">
                              <span className={subtleText}>Thickness</span>
                              <span className="font-semibold tabular-nums">{room.countertop.thickness} mm</span>
                            </div>
                            <input
                              type="range"
                              min={18}
                              max={60}
                              step={2}
                              value={room.countertop.thickness}
                              onChange={(e) =>
                                patchRoom({ countertop: { ...room.countertop, thickness: Number(e.target.value) } })
                              }
                              className="w-full accent-emerald-500 cursor-pointer"
                            />
                          </label>
                          <div className="grid grid-cols-4 gap-1">
                            {(["eased", "beveled", "bullnose", "waterfall"] as CountertopEdgeProfile[]).map((edge) => (
                              <button
                                key={edge}
                                type="button"
                                onClick={() => patchRoom({ countertop: { ...room.countertop, edgeProfile: edge } })}
                                className={`rounded border py-1 text-[10px] font-medium capitalize cursor-pointer ${
                                  (room.countertop.edgeProfile ?? "eased") === edge ? chipActive : chipIdle
                                }`}
                              >
                                {edge}
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                    </div>

                    {/* Handle Studio */}
                    <div className={`space-y-2.5 border-t pt-3 ${dividerClass}`}>
                      <h3 className="text-xs font-semibold">Handles</h3>
                      <div className="grid grid-cols-4 gap-1">
                        {HANDLE_STYLE_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => applyHandle({ handleStyle: opt.id }, finishScope)}
                            className={`rounded-lg border py-1.5 text-[10px] font-semibold cursor-pointer ${
                              (selectedCab?.handleStyle ?? "bar") === opt.id ? chipActive : chipIdle
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {HANDLE_FINISH_OPTIONS.map((fin) => (
                          <button
                            key={fin.id}
                            type="button"
                            onClick={() => applyHandle({ handleFinish: fin.id }, finishScope)}
                            className={`flex flex-col items-center gap-1 rounded-lg border p-1 cursor-pointer ${
                              selectedCab?.handleFinish === fin.id ? "border-emerald-500 ring-1 ring-emerald-500/40" : dividerClass
                            }`}
                          >
                            <span className="h-5 w-5 rounded-full border border-black/15" style={{ backgroundColor: fin.swatch }} />
                            <span className="text-[9px] truncate w-full text-center">{fin.label.split(" ")[0]}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* === RENDER TAB === */}
                {dockTab === "render" && (
                  <div className="space-y-4">
                    <div className="space-y-2 rounded-2xl border-2 border-emerald-500/60 p-3">
                      <h3 className="text-sm font-bold">Real Render</h3>
                      <p className={`text-[11px] leading-snug ${subtleText}`}>
                        High-quality 2560px image: soft shadows, warm ceiling + window light,
                        oak grain, glass reflection, clean background. Not a screenshot.
                      </p>
                      <div className="flex gap-1.5">
                        {([["iso", "Room ISO"], ["current", "Current view"]] as const).map(([v, label]) => (
                          <button key={v} type="button" onClick={() => setRenderView(v)}
                            className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-bold cursor-pointer ${renderView === v ? chipActive : chipIdle}`}>
                            {label}
                          </button>
                        ))}
                        <button type="button" onClick={() => setRenderClosed((v) => !v)}
                          className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-bold cursor-pointer ${renderClosed ? chipActive : chipIdle}`}>
                          {renderClosed ? "Closed assembled" : "As shown"}
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={renderBusy}
                        onClick={() => void handleRealRender()}
                        className="w-full rounded-xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white cursor-pointer disabled:opacity-60"
                      >
                        {renderBusy ? `Rendering… ${renderProgress}%` : "RENDER REAL IMAGE"}
                      </button>
                      {renderBusy && (
                        <div>
                          <div className="h-2 overflow-hidden rounded-full bg-black/10">
                            <div className="h-full bg-emerald-500 transition-all" style={{ width: `${renderProgress}%` }} />
                          </div>
                          <div className={`mt-1 text-[11px] ${subtleText}`}>{renderLabel}</div>
                        </div>
                      )}
                    </div>
                    {/* Lighting Moods */}
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold">Studio Lighting Mood</h3>
                      <div className="grid grid-cols-2 gap-2">
                        {SHOWROOM_LIGHTING_MOODS.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => patchRoom({ showroomLighting: m.id })}
                            className={`flex items-center gap-2 rounded-xl border p-2 text-left transition cursor-pointer ${
                              lightingMood === m.id ? chipActive : chipIdle
                            }`}
                          >
                            <span className="h-7 w-7 shrink-0 rounded-lg border border-black/15" style={{ backgroundColor: m.swatch }} />
                            <div className="min-w-0">
                              <div className="text-[11px] font-semibold truncate">{m.label}</div>
                              <div className="text-[9px] opacity-75 truncate">{m.description}</div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Showroom Floor */}
                    <div className={`space-y-2 border-t pt-3 ${dividerClass}`}>
                      <h3 className="text-xs font-semibold">Showroom Floor</h3>
                      <div className="grid grid-cols-2 gap-2">
                        {SHOWROOM_FLOOR_OPTIONS.map((fl) => (
                          <button
                            key={fl.id}
                            type="button"
                            onClick={() => patchRoom({ showroomFloor: fl.id })}
                            className={`flex items-center gap-2 rounded-xl border p-2 text-left transition cursor-pointer ${
                              floorMaterial === fl.id ? chipActive : chipIdle
                            }`}
                          >
                            <span className="h-6 w-6 rounded-md border border-black/15" style={{ backgroundColor: fl.swatch }} />
                            <span className="text-[11px] font-semibold">{fl.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Smooth Exploded View */}
                    <div className={`space-y-2 border-t pt-3 ${dividerClass}`}>
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-semibold">Exploded View</h3>
                        <span className="text-[11px] font-semibold tabular-nums">{Math.round(explodeAmount * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.02}
                        value={explodeAmount}
                        onChange={(e) => setExplodeAmount(Number(e.target.value))}
                        className="w-full accent-emerald-500 cursor-pointer"
                      />
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { label: "Closed", value: 0 },
                            { label: "Half", value: 0.5 },
                            { label: "Full Explode", value: 1 },
                          ] as const
                        ).map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => setExplodeAmount(preset.value)}
                            className={`rounded-lg border py-1.5 text-[11px] font-bold cursor-pointer ${
                              Math.abs(explodeAmount - preset.value) < 0.03 ? chipActive : chipIdle
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                      <label className="flex items-center justify-between text-xs cursor-pointer">
                        <span className={subtleText}>Part labels</span>
                        <input
                          type="checkbox"
                          checked={explodeLabels}
                          onChange={(e) => setExplodeLabels(e.target.checked)}
                          className="h-4 w-4 accent-emerald-500 cursor-pointer"
                        />
                      </label>
                    </div>

                    {/* Scene Switches */}
                    <div className={`space-y-2 border-t pt-3 ${dividerClass}`}>
                      <h3 className="text-xs font-semibold">Scene Options</h3>
                      {[
                        { label: "Open Doors", checked: doorsOpen, toggle: () => setDoorsOpen((v) => !v) },
                        { label: "Open Drawers", checked: drawersOpen, toggle: () => setDrawersOpen((v) => !v) },
                        { label: "Show Walls", checked: room.showWallsIn3D !== false, toggle: () => patchRoom({ showWallsIn3D: room.showWallsIn3D === false }) },
                        { label: "Show Floor Grid", checked: showGrid, toggle: () => patchRoom({ showroomGrid: !showGrid }) },
                        { label: "Show Dimensions", checked: showDims, toggle: () => setShowDims((v) => !v) },
                      ].map((row) => (
                        <label key={row.label} className="flex items-center justify-between text-xs cursor-pointer">
                          <span className={subtleText}>{row.label}</span>
                          <input type="checkbox" checked={row.checked} onChange={row.toggle} className="h-4 w-4 accent-emerald-500 cursor-pointer" />
                        </label>
                      ))}
                    </div>

                    {/* Presentation & Photo Export */}
                    <div className={`space-y-2 border-t pt-3 ${dividerClass}`}>
                      <button
                        type="button"
                        onClick={() => setPresenting360(true)}
                        className={`flex w-full items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-semibold cursor-pointer ${chipActive}`}
                      >
                        <Play className="h-3.5 w-3.5" />
                        Launch 360° Presentation
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveHighResPng}
                        className={`flex w-full items-center justify-center gap-2 rounded-xl border py-2 text-xs font-semibold cursor-pointer ${chipIdle}`}
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download High-Res PNG
                      </button>
                    </div>
                  </div>
                )}

                {/* === SHARE TAB === */}
                {dockTab === "share" && (
                  <div className="space-y-4">
                    <label className="block space-y-1">
                      <span className={`text-[11px] font-medium ${subtleText}`}>Project Name</span>
                      <input
                        type="text"
                        value={project.name}
                        onChange={(e) => onSetProject({ ...project, name: e.target.value })}
                        className={`w-full rounded-lg border bg-transparent px-2.5 py-2 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-emerald-500 ${dividerClass}`}
                      />
                    </label>

                    <div className={`rounded-xl border p-3 space-y-1.5 ${dividerClass}`}>
                      <div className="flex justify-between text-[11px]">
                        <span className={subtleText}>Boards & panels</span>
                        <span className="tabular-nums font-medium">{price.currency} {price.carcassBoards.toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between text-[11px]">
                        <span className={subtleText}>Doors & drawer fronts</span>
                        <span className="tabular-nums font-medium">{price.currency} {price.doorsAndFronts.toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between text-[11px]">
                        <span className={subtleText}>Hinges, slides & handles</span>
                        <span className="tabular-nums font-medium">{price.currency} {price.hardwareAndFittings.toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between text-[11px]">
                        <span className={subtleText}>Edge finish & assembly</span>
                        <span className="tabular-nums font-medium">{price.currency} {price.edgeAndAssembly.toLocaleString()}</span>
                      </div>
                      <div className={`flex justify-between border-t pt-2 text-sm font-bold ${dividerClass}`}>
                        <span>Estimated Total</span>
                        <span className="tabular-nums text-emerald-500">{price.currency} {price.total.toLocaleString()}</span>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={handleOpenProposal}
                        className={`flex w-full items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-semibold cursor-pointer ${chipActive}`}
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Client PDF Proposal
                      </button>
                      <button
                        type="button"
                        onClick={handleCopyShareLink}
                        className={`flex w-full items-center justify-center gap-2 rounded-xl border py-2 text-xs font-semibold cursor-pointer ${chipIdle}`}
                      >
                        {shareCopied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Link2 className="h-3.5 w-3.5" />}
                        {shareCopied ? "Share Link Copied" : "Copy Share Link"}
                      </button>
                      <button
                        type="button"
                        onClick={handlePrintSimpleSummary}
                        className={`flex w-full items-center justify-center gap-2 rounded-xl border py-2 text-xs font-semibold cursor-pointer ${chipIdle}`}
                      >
                        <Printer className="h-3.5 w-3.5" />
                        Print Simple Parts Summary
                      </button>
                    </div>

                    <div className={`border-t pt-3 ${dividerClass}`}>
                      <div className="flex items-center justify-between mb-1.5">
                        <h3 className="text-xs font-semibold">Parts Preview</h3>
                        <span className={`text-[10px] tabular-nums ${subtleText}`}>{simpleRows.length} rows</span>
                      </div>
                      <div className="max-h-48 overflow-y-auto space-y-1">
                        {simpleRows.slice(0, 24).map((r, idx) => (
                          <div key={idx} className={`flex items-center justify-between text-[11px] py-1 border-b ${dividerClass}`}>
                            <div className="min-w-0 pr-2">
                              <div className="font-medium truncate">{r.partName}</div>
                              <div className={`text-[10px] truncate ${subtleText}`}>{r.cabinetName}</div>
                            </div>
                            <div className="shrink-0 text-right tabular-nums">
                              <div className="font-semibold">×{r.quantity}</div>
                              <div className={`text-[10px] ${subtleText}`}>{unit === "cm" ? r.sizeCm : r.sizeMm}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
                </>
              )}
            </aside>
          )}

          {/* OVERLAYS PANEL & LIVE WARNINGS */}
          {stageView === "design" && (
            <>
              <EasyOverlayControlsCard
                open={overlaysOpen}
                onClose={() => setOverlaysOpen(false)}
                lang={lang}
                isDramatic={isDramatic}
                refPhoto={refPhoto}
                spacePlan={spacePlan}
                onUploadRef={handleUploadRefPhoto}
                onPatchRef={(p) => setRefPhoto((prev) => (prev ? { ...prev, ...p } : null))}
                onRemoveRef={() => {
                  if (refPhoto?.url) URL.revokeObjectURL(refPhoto.url);
                  setRefPhoto(null);
                }}
                onUploadSpace={handleUploadSpacePlan}
                onPatchSpace={(p) => setSpacePlan((prev) => (prev ? { ...prev, ...p } : null))}
                onRemoveSpace={() => {
                  if (spacePlan?.url) URL.revokeObjectURL(spacePlan.url);
                  setSpacePlan(null);
                }}
              />
              <EasyWarningsStrip
                warnings={easyWarnings}
                lang={lang}
                side={wizardOn ? "start" : "end"}
                onSelectCabinet={(id) => {
                  onSelectCabinet(id);
                  if (wizardOn) setWizardStep("units");
                  else {
                    setDockTab("build");
                    setBuildSection("cabinet");
                  }
                  setDrawerOpen(true);
                }}
              />
            </>
          )}


          {/* 3D GRID LAYERS PANEL */}
          {stageView === "design" && gridOn && layerResult && (
            <div
              className={`fixed bottom-[76px] left-1/2 z-30 w-[min(860px,calc(100vw-24px))] -translate-x-1/2 rounded-2xl border px-3.5 py-3 backdrop-blur-xl ${glassPanel}`}
              aria-label="3D grid layers"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-bold tracking-tight">
                  <Layers className="h-4 w-4 text-orange-500" /> 3D GRID LAYERS
                </span>
                <span className={`text-[11px] ${subtleText}`}>
                  {drawingRoom ? "Full room from drawing · " : ""}
                  {layerResult.assignments.length} cabinets · {layerResult.emptyExtensionCells.length} empty
                  extension (NOTHING above bottom cabinet)
                </span>
                <button
                  type="button"
                  onClick={toggleGrid}
                  className={`ms-auto inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold cursor-pointer ${chipIdle}`}
                >
                  <X className="h-3.5 w-3.5" /> Close
                </button>
              </div>

              <div className="mt-2.5 flex flex-wrap gap-1.5" role="tablist" aria-label="Choose layer">
                <button
                  type="button"
                  onClick={() => setGridLayer(0)}
                  className={`rounded-xl border-2 px-3.5 py-2.5 text-[13px] font-bold cursor-pointer transition ${
                    gridLayer === 0 ? "bg-slate-900 text-white border-slate-900" : chipIdle
                  }`}
                >
                  ALL layers
                </button>
                {EASY_LAYER_META.map((meta) => {
                  const info = layerResult.layerInfo[meta.id - 1];
                  const active = gridLayer === meta.id;
                  return (
                    <button
                      key={meta.id}
                      type="button"
                      onClick={() => {
                        setGridLayer(active ? 0 : meta.id);
                        window.setTimeout(() => viewerRef.current?.fitToView(1.12), 80);
                      }}
                      title={`${meta.help} · ${info.rangeLabel}`}
                      className="rounded-xl border-2 px-3.5 py-2 text-start cursor-pointer transition"
                      style={{
                        borderColor: meta.color,
                        backgroundColor: active ? meta.color : "transparent",
                        color: active ? "#ffffff" : undefined,
                      }}
                    >
                      <span className="block text-[13px] font-bold leading-tight">
                        {meta.label} · {info.count}
                      </span>
                      <span className={`block text-[10px] leading-tight ${active ? "text-white/85" : subtleText}`}>
                        {info.rangeLabel}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
                <label className="flex min-w-[220px] flex-1 items-center gap-2 text-[12px] font-semibold">
                  Separate layers
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={gridSeparate}
                    onChange={(e) => setGridSeparate(Number(e.target.value))}
                    className="flex-1 accent-orange-500"
                    aria-label="Separate layers up and down"
                  />
                  <span className="tabular-nums">{Math.round(gridSeparate * 100)}%</span>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setGridSeparate(gridSeparate > 0.05 ? 0 : 0.85);
                    window.setTimeout(() => viewerRef.current?.fitToView(1.12), 80);
                  }}
                  className={`rounded-lg border px-3 py-2 text-[12px] font-bold cursor-pointer ${chipIdle}`}
                >
                  {gridSeparate > 0.05 ? "Put together" : "Separate"}
                </button>
                <button
                  type="button"
                  onClick={() => setFrontsHidden((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[12px] font-bold cursor-pointer ${
                    frontsHidden ? "bg-emerald-500 text-white border-emerald-400" : chipIdle
                  }`}
                >
                  {frontsHidden ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                  {frontsHidden ? "Show Fronts" : "Hide Fronts"}
                </button>
                <button
                  type="button"
                  onClick={() => setGridIsolateMode(gridIsolateMode === "hide" ? "ghost" : "hide")}
                  className={`rounded-lg border px-3 py-2 text-[12px] font-bold cursor-pointer ${chipIdle}`}
                  title="Choosing a layer: hide other layers completely, or ghost them"
                >
                  {gridIsolateMode === "hide" ? "Other layers: HIDDEN" : "Other layers: GHOST"}
                </button>
                <button
                  type="button"
                  onClick={() => setGridXray((v) => !v)}
                  className={`rounded-lg border px-3 py-2 text-[12px] font-bold cursor-pointer ${
                    gridXray ? chipActive : chipIdle
                  }`}
                >
                  X-ray {gridXray ? "ON" : "OFF"}
                </button>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px] font-semibold">
                <span className="inline-block h-3 w-3 rounded-[3px] border border-teal-900" style={{ backgroundColor: "#2f9e9b" }} />
                <span>Teal striped = Back panel 5mm</span>
                <span className="inline-block h-3 w-3 rounded-[3px] border border-black/30" style={{ backgroundColor: "#a9743f" }} />
                <span>Oak (E) = MID layer + arch</span>
                <span className="inline-block h-3 w-3 rounded-[3px] border border-black/30" style={{ backgroundColor: "#f4f1ea" }} />
                <span>FENIX white (D) = TOP + BOTTOM</span>
                <span className={subtleText}>Cabinets keep real material colours — layer colour is only the shelf plane + label.</span>
              </div>

              {/* Easy material change */}
              <div className="mt-3 rounded-xl border border-black/10 p-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[12px] font-bold">Material:</span>
                  {([
                    ["selected", "Selected cabinet"],
                    ["layer", gridLayer === 0 ? "Apply to MID layer" : `Apply to ${easyLayerMeta(gridLayer).label} layer`],
                    ["all", "All fronts"],
                  ] as const).map(([scope, label]) => (
                    <button
                      key={scope}
                      type="button"
                      onClick={() => setMaterialScope(scope)}
                      className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-bold cursor-pointer ${materialScope === scope ? chipActive : chipIdle}`}
                    >
                      {label}
                    </button>
                  ))}
                  {selectedCab && (
                    <span className={`text-[11px] ${subtleText}`}>
                      {selectedCab.name}: {effectiveFrontMaterial(selectedCab)?.name ?? "no material set"}
                    </span>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {FRONT_MATERIALS.map((mat) => (
                    <button
                      key={mat.code}
                      type="button"
                      onClick={() => applyMaterialEasy(mat)}
                      className="inline-flex items-center gap-2 rounded-xl border-2 border-black/15 px-3 py-2 text-[12px] font-bold cursor-pointer hover:border-emerald-500"
                      title={`Apply ${mat.name}`}
                    >
                      <span className="h-5 w-5 rounded-md border border-black/25" style={{ backgroundColor: mat.color }} />
                      {mat.code === "oak" ? "Oak" : mat.code === "fenix" ? "FENIX White" : mat.name}
                    </button>
                  ))}
                  <label className="inline-flex items-center gap-2 rounded-xl border-2 border-black/15 px-3 py-2 text-[12px] font-bold cursor-pointer">
                    <input
                      type="color"
                      value={customMaterialColor}
                      onChange={(e) => setCustomMaterialColor(e.target.value)}
                      className="h-6 w-8 cursor-pointer"
                      aria-label="Custom colour"
                    />
                    <button type="button" onClick={() => applyMaterialEasy(frontMaterialByCode("custom", customMaterialColor))} className="cursor-pointer">
                      Custom colour
                    </button>
                  </label>
                </div>
                <div className={`mt-1 text-[11px] ${subtleText}`}>
                  Changes front colour everywhere + cut-list material name. Undo works. Glass/stone/tile are front finish names — check board type before cutting.
                </div>
              </div>
              <div className={`mt-2 text-[12px] leading-snug ${subtleText}`}>
                {gridLayer === 0
                  ? "All 4 layers together. Click a layer button to see only that layer. Orange dashed box = NOTHING / EMPTY above a bottom cabinet."
                  : `${easyLayerMeta(gridLayer).help}. Other layers are ${gridIsolateMode === "hide" ? "HIDDEN" : "ghost (light grey)"}. Click ALL to see everything again.`}
              </div>
              {selectedCab && (
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12.5px] font-semibold">
                  <span className="truncate">{selectedCab.name}</span>
                  {selectedAssignment && (
                    <span
                      className="rounded-md px-2 py-0.5 text-[11px] font-bold text-white"
                      style={{ backgroundColor: easyLayerMeta(selectedAssignment.layer).color }}
                    >
                      {easyLayerMeta(selectedAssignment.layer).label}
                      {selectedAssignment.isTallSpan ? " (tall: bottom → extension)" : ""}
                    </span>
                  )}
                  <span>{easyInsideText(selectedCab)}</span>
                  <span className={`font-normal ${subtleText}`}>
                    {selectedCab.width} × {selectedCab.height} × {selectedCab.depth} mm
                  </span>
                </div>
              )}
            </div>
          )}

          {/* END-SIDE FLOATING CAMERA & PRESENTATION HUD */}
          {stageView === "design" && (
          <div className={`fixed ${wizardOn ? "start-3" : "end-3"} top-1/2 z-20 -translate-y-1/2 hidden sm:flex flex-col gap-1 rounded-2xl border p-1.5 backdrop-blur-xl ${glassPanel}`}>
            {(
              [
                { preset: "iso", label: "Iso" },
                { preset: "front", label: "Front" },
                { preset: "back", label: "Back" },
                { preset: "left", label: "Left" },
                { preset: "side", label: "Right" },
                { preset: "top", label: "Top" },
                { preset: "bottom", label: "Bottom" },
                { preset: "reset", label: "Fit" },
              ] as const
            ).map((cam) => (
              <button
                key={cam.preset}
                type="button"
                onClick={() => setEasyView(cam.preset)}
                className={`rounded-lg px-2 py-1.5 text-[10px] font-semibold transition cursor-pointer ${chipIdle}`}
              >
                {cam.label}
              </button>
            ))}
            <div className={`my-0.5 border-t ${dividerClass}`} />
            <button
              type="button"
              onClick={() => setDoorsOpen((v) => !v)}
              className={`rounded-lg px-2 py-1.5 text-[10px] font-semibold transition cursor-pointer ${doorsOpen ? chipActive : chipIdle}`}
            >
              Doors
            </button>
            <button
              type="button"
              onClick={() => setDrawersOpen((v) => !v)}
              className={`rounded-lg px-2 py-1.5 text-[10px] font-semibold transition cursor-pointer ${drawersOpen ? chipActive : chipIdle}`}
            >
              Drawers
            </button>
            <div className={`my-0.5 border-t ${dividerClass}`} />
            <button
              type="button"
              onClick={toggleGrid}
              className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-2 text-[10px] font-bold transition cursor-pointer ${gridOn ? "bg-orange-500 text-white border border-orange-400" : chipIdle}`}
              title="3D grid layers: 1 Bottom, 2 Extension, 3 Mid, 4 Top"
            >
              <Layers className="h-3.5 w-3.5" />
              3D GRID
            </button>
            <button
              type="button"
              onClick={() => setBuilderOn(true)}
              className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2 py-2.5 text-[11px] font-black text-white transition cursor-pointer"
              title="Build cabinets from top view, layer by layer, then generate 3D grid"
            >
              <Layers className="h-4 w-4" />
              BUILD LAYERS
            </button>
            <button
              type="button"
              onClick={() => setFrontsHidden((v) => !v)}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-2.5 text-[11px] font-black transition cursor-pointer ${frontsHidden ? "bg-emerald-500 text-white border-2 border-emerald-400" : "border-2 border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"}`}
              title="Hide all door/drawer fronts to see inside the cabinets"
            >
              {frontsHidden ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              {frontsHidden ? "Show Fronts" : "Hide Fronts"}
            </button>
            <div className={`my-0.5 border-t ${dividerClass}`} />
            <div className="px-1 text-center text-[10px] font-black uppercase tracking-wide">Explode</div>
            {(
              [
                { label: "Closed", value: 0 },
                { label: "Half", value: 0.5 },
                { label: "Full", value: 1 },
              ] as const
            ).map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => setExplodeAmount(preset.value)}
                className={`rounded-lg px-2 py-1.5 text-[10px] font-bold transition cursor-pointer ${
                  Math.abs(explodeAmount - preset.value) < 0.03 ? chipActive : chipIdle
                }`}
              >
                {preset.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPresenting360(true)}
              className={`inline-flex items-center justify-center rounded-lg px-2 py-1.5 text-[10px] font-semibold transition cursor-pointer ${chipIdle}`}
              title="360° Presentation Mode"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleSaveHighResPng}
              className={`inline-flex items-center justify-center rounded-lg px-2 py-1.5 text-[10px] font-semibold transition cursor-pointer ${chipIdle}`}
              title="Save high-res PNG render"
            >
              <Camera className="h-3.5 w-3.5" />
            </button>
          </div>
          )}

          {/* Floating black contextual toolbar for the selected unit */}
          {wizardOn && stageView === "design" && selectedCab && (
            <div className="pointer-events-none fixed inset-x-0 bottom-[76px] z-30 flex flex-col items-center gap-1.5 px-3">
              {swapSourceId && (
                <div className="pointer-events-auto rounded-full bg-slate-950 px-4 py-1.5 text-xs font-bold text-amber-300 shadow-xl" role="status">
                  {isAr
                    ? "اضغط وحدة أخرى في الشريط أو في العرض ثلاثي الأبعاد — Esc للإلغاء"
                    : "Click another unit in the strip or the 3D view — Esc to cancel"}
                </div>
              )}
              <div className="pointer-events-auto flex items-center gap-1 rounded-full bg-slate-950/95 p-1.5 text-white shadow-2xl backdrop-blur-xl" role="toolbar" aria-label={isAr ? "أدوات الوحدة المحددة" : "Selected unit tools"}>
                <span className="max-w-[180px] truncate px-2 text-[11px] font-bold text-slate-300">{selectedCab.name}</span>
                <button type="button" onClick={startSwap}
                  className={`rounded-full px-3 py-2 text-xs font-black cursor-pointer ${swapSourceId === selectedCab.id ? "bg-amber-400 text-slate-950" : "hover:bg-white/15"}`}>
                  ⇄ {isAr ? "تبديل" : "Swap"}
                </button>
                <button type="button" onClick={handleDuplicateSelected}
                  className="rounded-full px-3 py-2 text-xs font-black cursor-pointer hover:bg-white/15">
                  {isAr ? "نسخ" : "Duplicate"}
                </button>
                <button type="button" onClick={handleDeleteSelected}
                  className="rounded-full px-3 py-2 text-xs font-black text-rose-300 cursor-pointer hover:bg-rose-500/25">
                  {isAr ? "حذف" : "Delete"}
                </button>
                <button type="button" onClick={() => { setWizardStep("units"); setDrawerOpen(true); }}
                  className="rounded-full bg-amber-400 px-3 py-2 text-xs font-black text-slate-950 cursor-pointer hover:bg-amber-300">
                  {isAr ? "تعديل" : "Edit"}
                </button>
              </div>
            </div>
          )}

          {/* BOTTOM FLOATING SINGLE NAVIGATION BAR */}
          <footer className="pointer-events-none fixed inset-x-0 bottom-3 z-30 flex justify-center px-3">
            <div
              className={`pointer-events-auto flex w-full max-w-4xl items-center justify-between gap-2.5 rounded-2xl border px-3 py-2 backdrop-blur-xl ${glassPanel}`}
            >
              {wizardOn ? (
                <nav className="flex min-w-0 items-center gap-1.5 overflow-x-auto" aria-label={isAr ? "الخزائن" : "Cabinets"}>
                  {cabinets.length === 0 ? (
                    <span className={`whitespace-nowrap px-1 text-xs font-semibold ${subtleText}`}>
                      {isAr ? "لا خزائن بعد — اختر تخطيطًا في الخطوة 2" : "No cabinets yet — pick a layout in step 2"}
                    </span>
                  ) : (
                    cabinets.map((cab) => (
                      <button
                        key={cab.id}
                        type="button"
                        onClick={() => {
                          if (pickSwapTarget(cab.id)) return;
                          onSelectCabinet(cab.id);
                          setDrawerOpen(true);
                        }}
                        title={`${cab.name} · ${easyInsideText(cab)}`}
                        className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition cursor-pointer whitespace-nowrap ${
                          swapSourceId === cab.id
                            ? "bg-slate-900 text-white border-slate-900 ring-2 ring-amber-400"
                            : selectedCab?.id === cab.id ? chipActive : chipIdle
                        }`}
                      >
                        {cab.name}
                      </button>
                    ))
                  )}
                </nav>
              ) : (
                <nav className="flex min-w-0 items-center gap-1 overflow-x-auto" aria-label={isAr ? "مراحل المشروع" : "Project steps"}>
                  {(
                    [
                      { id: "space", label: isAr ? "1. المساحة" : "1. Space", active: stageView === "design" && dockTab === "build" && (buildSection === "rooms" || buildSection === "room"), go: () => { setStageView("design"); setDockTab("build"); setBuildSection("rooms"); setDrawerOpen(true); } },
                      { id: "design", label: isAr ? "2. التصميم" : "2. Design", active: stageView === "design" && dockTab === "build" && (buildSection === "cabinet" || buildSection === "groups"), go: () => { setStageView("design"); setDockTab("build"); setBuildSection("cabinet"); setDrawerOpen(true); } },
                      { id: "style", label: isAr ? "3. التشطيب" : "3. Style", active: stageView === "design" && dockTab === "style", go: () => { setStageView("design"); setDockTab("style"); setDrawerOpen(true); } },
                      { id: "render", label: isAr ? "العرض" : "Render", active: stageView === "design" && dockTab === "render", go: () => { setStageView("design"); setDockTab("render"); setDrawerOpen(true); } },
                      { id: "share", label: isAr ? "مشاركة" : "Share", active: stageView === "design" && dockTab === "share", go: () => { setStageView("design"); setDockTab("share"); setDrawerOpen(true); } },
                      { id: "parts", label: isAr ? "4. القطع" : "4. Parts", active: stageView === "parts", go: () => setStageView("parts") },
                      { id: "price", label: isAr ? "5. التسعير" : "5. Quote", active: stageView === "price", go: () => setStageView("price") },
                    ] as const
                  ).map((step) => (
                    <button
                      key={step.id}
                      type="button"
                      onClick={step.go}
                      className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition cursor-pointer whitespace-nowrap ${
                        step.active ? chipActive : chipIdle
                      }`}
                    >
                      {step.label}
                    </button>
                  ))}
                </nav>
              )}
              <div className="hidden md:flex items-center gap-2 shrink-0 text-xs tabular-nums">
                <span className={subtleText}>{totalUnits} {isAr ? "وحدة" : "u"} · ~{price.sheetEstimate} {isAr ? "لوح" : "sh"}</span>
                <span className="font-bold text-emerald-600 dark:text-emerald-400">
                  {price.currency} {price.total.toLocaleString()}
                </span>
              </div>
            </div>
          </footer>
        </>
      )}

      {/* BUILD LAYERS top-view wizard */}
      {builderOn && (
        <LayerBuilderWizard
          loadCabinets={drawingRoom ? drawingRoom.cabinets : visibleCabinets}
          projectCabinets={cabinets}
          roomWidthMm={drawingRoom ? drawingRoom.roomWidthMm : roomDims.width}
          roomDepthMm={drawingRoom ? drawingRoom.roomDepthMm : roomDims.depth}
          onGenerate={handleGenerateLayers}
          onSavePositions={handleSaveLayerPositions}
          onClose={() => setBuilderOn(false)}
          onToast={onToast}
        />
      )}

      {/* IN-APP CLIENT PDF PROPOSAL PREVIEW MODAL */}
      {renderUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between px-4 py-3">
              <div className="text-sm font-bold text-slate-900">Real Render — 2560px</div>
              <div className="flex items-center gap-2">
                <button type="button" className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white cursor-pointer"
                  onClick={() => {
                    const slug = (project.name || "kitchen").toLowerCase().replace(/[^a-z0-9]+/g, "-");
                    downloadDataUrl(renderUrl, `${slug}-real-render.png`);
                  }}>
                  Save PNG
                </button>
                <button type="button" className="rounded-lg border px-3 py-2 text-xs font-bold cursor-pointer"
                  onClick={async () => {
                    try {
                      const blob = await (await fetch(renderUrl)).blob();
                      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
                      onToast("Render copied", "ok");
                    } catch { onToast("Copy not allowed here — use Save PNG", "warn"); }
                  }}>
                  Copy
                </button>
                <button type="button" className="rounded-lg border px-3 py-2 text-xs font-bold cursor-pointer" onClick={() => setRenderUrl(null)}>
                  Close
                </button>
              </div>
            </div>
            <div className="overflow-auto bg-slate-100 p-3">
              <img src={renderUrl} alt="Real render of the kitchen" className="mx-auto w-full rounded-lg shadow" />
            </div>
          </div>
        </div>
      )}

      {proposalHtml && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div className="font-display text-sm font-semibold text-slate-900">Client Proposal Preview</div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => printHtmlSilently(proposalHtml)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print / Save PDF
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadHtmlFile(proposalHtml, `${(project.name || "proposal").toLowerCase().replace(/\s+/g, "-")}.html`)
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={() => setProposalHtml(null)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <iframe title="Client Proposal" srcDoc={proposalHtml} className="h-full w-full flex-1 border-0 bg-white" />
          </div>
        </div>
      )}
    </div>
  );
}
