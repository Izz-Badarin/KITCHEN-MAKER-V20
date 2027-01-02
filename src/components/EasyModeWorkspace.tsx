/**
 * Easy Mode — Khazana Windows-app rebuild.
 *
 * The old Easy screens are gone: no dock, no HUD, no step panels from the
 * previous design. One layout, like the Khazana Windows videos:
 *   top bar (project, EN/عربي, undo/redo, save)
 *   grouped steps  Room → Units → Quote → Manufacturing
 *     Units substeps: Layout / Inside / Materials
 *     Quote substeps: Render / Price
 *     Manufacturing substeps: Cut / Nesting / CNC
 *   centre: large 3D always · side panel: properties / library accordions
 *   (right side in Arabic RTL, mirrored in English LTR)
 *   bottom: unit strip + dimension chain
 * Every label goes through easyI18n t(); Arabic is full RTL. All actions
 * edit the real project cabinets (undoable through App history), depth is
 * carcass depth, and generated cabinets keep methodId null so the method
 * follows the active user.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, AppWindow, Armchair, ArrowLeftRight, BedDouble, Boxes, Camera, Check,
  ChevronDown, Columns3, Copy, DoorOpen, Download, Eye, EyeOff, Factory,
  FolderOpen, Grid2x2, Home, Layers, LayoutGrid, Lightbulb, Move, Package, Palette,
  Moon, MoreHorizontal, Pencil, Play, Plus, Receipt, Redo2, RotateCw, Ruler, Save, Scissors, Search, Sun,
  Shirt, Sparkles, Trash2, Tv, Undo2, UtensilsCrossed, Video, Wrench, X,
} from "lucide-react";
import type {
  Cabinet, CabinetHandleFinish, CabinetHandleStyle, ProjectInfo, RoomConfig, Settings,
  ShowroomFloorMaterial, ShowroomLightingMood,
} from "../types";
import type { CabinetViewer } from "../three/scene";
import { ThreeCanvas } from "./ThreeCanvas";
import { useI18n } from "../lib/i18n";
import { dir as easyDir, t as et, type EasyKey, type EasyLang } from "../lib/easyI18n";
import { findCatalogPreset } from "../lib/catalog";
import { applyCabinetFinishColor } from "../lib/cabinetFinishes";
import { createRectangularRoom, createRoomOpening, findRoomPlacement, getRoomDimensions } from "../lib/roomPlanner";
import { uid } from "../lib/defaults";
import { buildSimplePartsSummary, estimateEasyProjectPrice } from "../lib/easyMode";
import { computeEasyWarnings } from "../lib/easyModeChecks";
import {
  EASY_LAYER_META, assignEasyLayers, easyInsideText, easyLayerInputsFromCabinets,
  type EasyGridSceneState, type EasyLayerId, type EasyLayerSelection,
} from "../lib/easyLayers";
import { applyFrontMaterial, type FrontMaterial } from "../lib/frontMaterials";
import { applyPlanPositionsToCabinets, itemFootprint, planFromCabinets, snapMm } from "../lib/layerBuilder";
import {
  DEFAULT_EASY_SCENES, EASY_INSIDE_PRESETS,
  EASY_MATERIAL_ROLES, EASY_MATERIAL_SWATCHES, EASY_ROOM_TYPES, EASY_UNIT_GROUPS,
  applyInsidePreset, buildLayoutCabinets, easyUnitsInGroup, layoutsForRoomType,
  swapCabinetPlacements, swatchToFrontMaterial,
  type EasyInsidePresetId, type EasyLayoutPresetId,
  type EasyMaterialRoleId, type EasyMaterialSwatch, type EasyRoomTypeId, type EasyScene,
  type EasyUnitGroupId,
} from "../lib/easyWizard";
import {
  ACCESSORY_CATALOG, DEFAULT_ACCESSORY_SELECTIONS, DEFAULT_SHEET_PRICES, DEFAULT_UNIT_PRICES,
  addPlaylistScene, applyAccessories, boxesFromPlacements, cornerUnitSpec,
  dimensionChain, doorsOpeningSequence, duplicatePlaylistScene, exportDxfPlan, exportObj,
  normalizeBranding, placementsFromCabinets, planRunFillers, removePlaylistScene,
  toPlaylistScene, validatePlaylist,
  type AccessorySelection, type PlaylistScene, type QuoteBranding,
} from "../lib/easyPlaylist";
import { formatMeasure } from "../lib/easyGap";
import {
  DoorStylesPanel, DrawUnitLinesDialog, GapQuotePanel, ManufacturingGapPanel,
  MeasurementsOverlay, MyUnitsPanel, RecentProjectsPanel, SettingsSearchBox,
  ShopDrawingsPanel, SpaceBuilderDialog, UnitQuickMenu, ledQuoteItems,
  readPasswordLock, type LedRun, type MeasureMode,
} from "./easy/EasyGapPanels";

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

type StepId = "room" | "units" | "quote" | "manufacturing";
type UnitsSub = "layout" | "inside" | "materials";
type QuoteSub = "render" | "price";
type MakeSub = "cut" | "nesting" | "cnc";
type CameraView = "front" | "top" | "iso" | "bottom";

const YELLOW = "bg-amber-400 text-slate-950 hover:bg-amber-300 border-amber-500";
const DARK_BTN = "bg-slate-900 text-white hover:bg-slate-700 border-slate-900";
const GHOST = "bg-white text-slate-700 hover:bg-slate-100 border-slate-200";
const CHIP_ON = "bg-slate-900 text-white border-slate-900";
const CHIP_OFF = "bg-white text-slate-600 hover:bg-slate-100 border-slate-200";

function downloadText(filename: string, text: string, mime = "text/plain;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function downloadUrl(url: string, filename: string) {
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
}
const cm = (mm: number) => Math.round(mm / 10);

/* ---------- label maps: lib ids -> easyI18n keys ---------- */
const ROOM_TYPE_KEY: Record<EasyRoomTypeId, EasyKey> = {
  kitchen: "roomType.kitchen", wardrobe: "roomType.wardrobe", bedroom: "roomType.bedroom",
  tv: "roomType.tv", dining: "roomType.dining",
};
const ROOM_TYPE_ICON: Record<EasyRoomTypeId, typeof Home> = {
  kitchen: UtensilsCrossed, wardrobe: Shirt, bedroom: BedDouble, tv: Tv, dining: Armchair,
};
const PRESET_KEY: Record<EasyLayoutPresetId, EasyKey> = {
  "kitchen-u": "preset.kitchenU", "kitchen-l": "preset.kitchenL",
  "kitchen-straight-island": "preset.kitchenStraightIsland", "wardrobe-wall": "preset.wardrobeWall",
  "tv-wall": "preset.tvWall", dressing: "preset.dressing",
};
const GROUP_KEY: Record<EasyUnitGroupId, EasyKey> = {
  bottom: "group.bottom", tall: "group.tall", mid: "group.mid",
  top: "group.top", tv: "group.tv", appliance: "group.appliance",
};
const LIBRARY_KEY: Record<string, EasyKey> = {
  "base-double-door": "unit.base", "base-3-drawers": "unit.drawers",
  "base-drawer-door": "inside.drawerAndDoor", "base-corner": "unit.corner",
  "tall-pantry-drawers": "unit.tall", "wardrobe-rail": "unit.wardrobeRail",
  "wardrobe-inner-drawers": "unit.drawers", "wall-double": "unit.wall",
  "wall-open": "unit.openShelf", "wall-glass": "material.glass",
  "wall-top-lift": "group.top", "media-floating-console": "unit.tvLow",
  "base-sink": "unit.sink", "base-cooktop": "unit.oven",
  "tall-oven-microwave": "unit.oven", "tall-fridge": "unit.fridge",
};
const INSIDE_KEY: Record<EasyInsidePresetId, EasyKey> = {
  doors: "inside.doors", drawers2: "inside.drawers", drawers3: "inside.drawers",
  drawers4: "inside.drawers", shelves2: "inside.shelves", shelves3: "inside.shelves",
  shelves4: "inside.shelves", "drawer-door": "inside.drawerAndDoor", open: "inside.open",
  sink: "inside.sink", oven: "inside.oven", fridge: "inside.fridge", "tv-niche": "inside.tvNiche",
};
const ROLE_KEY: Record<EasyMaterialRoleId, EasyKey> = {
  carcass: "material.carcass", fronts: "material.fronts", worktop: "material.worktop",
  accent: "material.accent", back: "material.back",
};
const SWATCH_KEY: Record<string, EasyKey> = {
  oak: "material.oak", fenix: "material.fenix", glass: "material.glass", stone: "material.stone",
  tile: "material.tile", sage: "material.sage", navy: "material.navy",
  graphite: "material.graphite", cashmere: "material.cashmere", walnut: "material.walnut",
};
const ACC_KEY: Record<string, EasyKey> = {
  "handle-bar-steel": "acc.handleBarSteel", "handle-bar-black": "acc.handleBarBlack",
  "handle-knob-brass": "acc.handleKnobBrass", "handle-rail-champagne": "acc.handleRailChampagne",
  "handle-none-push": "acc.handleNonePush", "leg-adjustable": "acc.legAdjustable",
  "leg-plinth": "acc.legPlinth", "hinge-soft-close": "acc.hingeSoftClose",
  "hinge-wide-angle": "acc.hingeWideAngle", "basket-pull-out-450": "acc.basketPullOut",
  "led-strip": "acc.ledStrip", "led-spot": "acc.ledSpot", "tray-cutlery": "acc.trayCutlery",
};
const LAYER_KEY: Record<EasyLayerId, EasyKey> = {
  1: "view.layerBottom", 2: "view.layerExtension", 3: "view.layerMid", 4: "view.layerTop",
};
const FLOOR_OPTIONS: Array<{ id: ShowroomFloorMaterial; key: EasyKey; swatch: string }> = [
  { id: "oak", key: "room.floorOak", swatch: "#c6a37b" },
  { id: "limestone", key: "room.floorLimestone", swatch: "#dcd5c8" },
  { id: "concrete", key: "room.floorConcrete", swatch: "#b5b8bd" },
  { id: "slate", key: "room.floorSlate", swatch: "#4b5058" },
];
const LIGHT_OPTIONS: Array<{ id: ShowroomLightingMood; key: EasyKey }> = [
  { id: "daylight", key: "room.lightDaylight" }, { id: "warm", key: "room.lightWarm" },
  { id: "gallery", key: "room.lightGallery" }, { id: "dramatic", key: "room.lightEvening" },
];
const HANDLE_STYLES: Array<{ id: CabinetHandleStyle; key: EasyKey }> = [
  { id: "bar", key: "hardware.barHandle" }, { id: "knob", key: "hardware.knob" },
  { id: "rail", key: "hardware.integratedHandle" }, { id: "none", key: "app.none" },
];
const HANDLE_FINISHES: Array<{ id: CabinetHandleFinish; swatch: string }> = [
  { id: "black", swatch: "#1f2328" }, { id: "steel", swatch: "#cfd3da" },
  { id: "brass", swatch: "#c8a359" }, { id: "champagne", swatch: "#d4c3a3" },
];

/* ---------- small building blocks ---------- */
function Accordion({ title, icon: Icon, open, onToggle, children }: {
  title: string; icon: typeof Home; open: boolean; onToggle: () => void; children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <button type="button" onClick={onToggle}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-start text-[13px] font-bold text-slate-800 hover:bg-slate-50">
        <Icon className="h-4 w-4 shrink-0 text-amber-600" />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="border-t border-slate-100 px-3 py-3">{children}</div>}
    </section>
  );
}

/** Type a size in cm, Enter (or blur) applies it — Khazana wall typing. */
function CmInput({ label, mm, onApply, minMm = 100, maxMm = 12000 }: {
  label: string; mm: number; onApply: (mm: number) => void; minMm?: number; maxMm?: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = Number(draft.replace(",", "."));
    setDraft(null);
    if (Number.isFinite(v) && v > 0) onApply(Math.round(Math.max(minMm, Math.min(maxMm, v * 10))));
  };
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-semibold text-slate-500">{label}</span>
      <span className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 focus-within:border-amber-500 focus-within:bg-white">
        <input dir="ltr" inputMode="decimal" value={draft ?? String(cm(mm))}
          onChange={(e) => setDraft(e.target.value)} onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") { commit(); (e.target as HTMLInputElement).blur(); } }}
          className="w-full min-w-0 bg-transparent py-1.5 text-center text-sm font-bold text-slate-900 outline-none" />
        <span className="text-[11px] font-semibold text-slate-400">cm</span>
      </span>
    </label>
  );
}

function NumInput({ label, value, onApply, suffix }: {
  label: string; value: number; onApply: (v: number) => void; suffix?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = Number(draft.replace(",", "."));
    setDraft(null);
    if (Number.isFinite(v)) onApply(v);
  };
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-semibold text-slate-500">{label}</span>
      <span className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 focus-within:border-amber-500 focus-within:bg-white">
        <input dir="ltr" inputMode="decimal" value={draft ?? String(value)}
          onChange={(e) => setDraft(e.target.value)} onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") { commit(); (e.target as HTMLInputElement).blur(); } }}
          className="w-full min-w-0 bg-transparent py-1.5 text-center text-sm font-bold text-slate-900 outline-none" />
        {suffix && <span className="text-[11px] font-semibold text-slate-400">{suffix}</span>}
      </span>
    </label>
  );
}

function Chip({ on, onClick, children, title }: {
  on?: boolean; onClick: () => void; children: React.ReactNode; title?: string;
}) {
  return (
    <button type="button" title={title} onClick={onClick}
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition ${on ? CHIP_ON : CHIP_OFF}`}>
      {children}
    </button>
  );
}

function UnitThumb({ group, color }: { group: EasyUnitGroupId; color: string }) {
  const tall = group === "tall" || group === "appliance";
  const wide = group === "tv";
  const w = wide ? 64 : 40;
  const h = tall ? 58 : wide ? 26 : 42;
  const x = (72 - w) / 2;
  const y = 64 - h;
  return (
    <svg viewBox="0 0 72 68" className="h-14 w-full" aria-hidden>
      <rect x={x} y={y} width={w} height={h} rx={2} fill={color} stroke="#94a3b8" strokeWidth={1.2} />
      <line x1={36} y1={y + 2} x2={36} y2={y + h - 2} stroke="#ffffff" strokeWidth={1.4} opacity={0.75} />
      {group === "bottom" && <line x1={x + 2} y1={y + h * 0.34} x2={x + w - 2} y2={y + h * 0.34} stroke="#ffffff" strokeWidth={1.4} opacity={0.75} />}
      {group === "tv" && <rect x={22} y={8} width={28} height={18} rx={2} fill="#111827" />}
      <circle cx={32} cy={y + h / 2} r={1.8} fill="#334155" />
      <circle cx={40} cy={y + h / 2} r={1.8} fill="#334155" />
    </svg>
  );
}

/** 2D top-view mini plan with drag (layerBuilder plan positions). */
function MiniPlan({ cabinets, roomW, roomD, selectedId, layerFilter, lang, onSelect, onMove }: {
  cabinets: Cabinet[]; roomW: number; roomD: number; selectedId: string | null;
  layerFilter: EasyLayerSelection; lang: EasyLang;
  onSelect: (id: string) => void; onMove: (id: string, xMm: number, zMm: number) => void;
}) {
  const plan = useMemo(() => planFromCabinets(cabinets, roomW, roomD), [cabinets, roomW, roomD]);
  const [drag, setDrag] = useState<{ id: string; xMm: number; zMm: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const items = plan.items.filter((i) => layerFilter === 0 || i.layer === layerFilter || (i.span && layerFilter === 1));
  const toMm = (e: React.PointerEvent) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, z: 0 };
    return { x: ((e.clientX - rect.left) / rect.width) * roomW, z: ((e.clientY - rect.top) / rect.height) * roomD };
  };
  return (
    <div>
      <svg ref={svgRef} viewBox={`0 0 ${roomW} ${roomD}`}
        className="w-full touch-none rounded-lg border border-slate-300 bg-[#f6f1e7]"
        style={{ aspectRatio: `${roomW} / ${roomD}` }}>
        {items.map((item) => {
          const fp = itemFootprint(item);
          const pos = drag && drag.id === item.id ? drag : { xMm: item.xMm, zMm: item.zMm };
          const meta = EASY_LAYER_META[item.layer - 1];
          const sel = item.id === selectedId;
          return (
            <g key={item.id}
              onPointerDown={(e) => {
                e.preventDefault();
                onSelect(item.id);
                const p = toMm(e);
                const dx = p.x - item.xMm;
                const dz = p.z - item.zMm;
                const move = (ev: PointerEvent) => {
                  const rect = svgRef.current?.getBoundingClientRect();
                  if (!rect) return;
                  const mx = ((ev.clientX - rect.left) / rect.width) * roomW;
                  const mz = ((ev.clientY - rect.top) / rect.height) * roomD;
                  setDrag({
                    id: item.id,
                    xMm: Math.max(0, Math.min(roomW - fp.wMm, snapMm(mx - dx, true, 50))),
                    zMm: Math.max(0, Math.min(roomD - fp.dMm, snapMm(mz - dz, true, 50))),
                  });
                };
                const up = () => {
                  window.removeEventListener("pointermove", move);
                  window.removeEventListener("pointerup", up);
                  setDrag((d) => {
                    if (d && d.id === item.id && (d.xMm !== item.xMm || d.zMm !== item.zMm)) onMove(item.id, d.xMm, d.zMm);
                    return null;
                  });
                };
                window.addEventListener("pointermove", move);
                window.addEventListener("pointerup", up);
              }}
              className="cursor-grab active:cursor-grabbing">
              <rect x={pos.xMm} y={pos.zMm} width={fp.wMm} height={fp.dMm} rx={30}
                fill={sel ? "#f59e0b" : meta.color} fillOpacity={sel ? 0.95 : 0.55}
                stroke={sel ? "#92400e" : "#475569"} strokeWidth={sel ? 26 : 12} />
              <text x={pos.xMm + fp.wMm / 2} y={pos.zMm + fp.dMm / 2} textAnchor="middle"
                dominantBaseline="middle" fontSize={Math.max(110, Math.min(190, fp.wMm / 4))}
                fontWeight={700} fill="#1e293b">{cm(item.widthMm)}</text>
            </g>
          );
        })}
      </svg>
      <p className="mt-1.5 flex items-center gap-1 text-[11px] text-slate-500">
        <Move className="h-3.5 w-3.5" /> {et(lang, "view.dragPlan")} · {cm(roomW)}×{cm(roomD)} cm
      </p>
    </div>
  );
}

export function EasyModeWorkspace(props: EasyModeWorkspaceProps) {
  const {
    cabinets, settings, project, room, selectedId, onSelectCabinet, onSetCabinets,
    onSetProject, onSetSettings, onSwitchToPro, onSaveProject, onOpenProjectFile,
    onOpenAudit, onOpenPack, auditAlertLevel = "ok",
    onUndo, onRedo, canUndo, canRedo, onToast,
  } = props;
  const { lang, setLang } = useI18n();
  const L: EasyLang = lang === "ar" ? "ar" : "en";
  const T = (key: EasyKey, vars?: Record<string, string | number>) => et(L, key, vars);
  const viewerRef = useRef<CabinetViewer | null>(null);

  const [step, setStep] = useState<StepId>("room");
  const [unitsSub, setUnitsSub] = useState<UnitsSub>("layout");
  const [quoteSub, setQuoteSub] = useState<QuoteSub>("render");
  const [makeSub, setMakeSub] = useState<MakeSub>("cut");
  const [roomType, setRoomType] = useState<EasyRoomTypeId>("kitchen");
  const [openAcc, setOpenAcc] = useState<Record<string, boolean>>({
    roomType: true, walls: true, openings: true, plan: true,
    layouts: true, library: true, selected: true, inside: true, view: true,
    materials: true, accessories: false, corner: false,
    scenes: true, render: true, branding: true, pricing: true, quoteTable: true,
    cut: true, nesting: true, cnc: true, validation: true,
  });
  const acc = (id: string) => openAcc[id] !== false;
  const toggleAcc = (id: string) => setOpenAcc((s) => ({ ...s, [id]: s[id] === false }));

  const [swapSourceId, setSwapSourceId] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [libraryGroup, setLibraryGroup] = useState<EasyUnitGroupId>("bottom");
  const [librarySearch, setLibrarySearch] = useState("");
  const [drawOpen, setDrawOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [frontsHidden, setFrontsHidden] = useState(false);
  const [doorsOpen, setDoorsOpen] = useState(false);
  const [drawersOpen, setDrawersOpen] = useState(false);
  const [explode, setExplode] = useState(0);
  const [cameraView, setCameraView] = useState<CameraView>("iso");
  const [layerFilter, setLayerFilter] = useState<EasyLayerSelection>(0);
  const [layerSeparate, setLayerSeparate] = useState(0);
  const [materialRole, setMaterialRole] = useState<EasyMaterialRoleId>("fronts");
  const [materialScope, setMaterialScope] = useState<"selected" | "layer" | "all">("all");
  const [cornerAngle, setCornerAngle] = useState(90);
  const [cornerLegA, setCornerLegA] = useState(900);
  const [cornerLegB, setCornerLegB] = useState(900);
  const [cornerColumn, setCornerColumn] = useState(false);
  const [cornerColW, setCornerColW] = useState(300);
  const [cornerColD, setCornerColD] = useState(300);

  const [scenes, setScenes] = useState<PlaylistScene[]>(() => DEFAULT_EASY_SCENES.map((s) => toPlaylistScene(s)));
  const [activeSceneId, setActiveSceneId] = useState<string | null>("scene-1");
  const [renderBusy, setRenderBusy] = useState(false);
  const [renderUrl, setRenderUrl] = useState<string | null>(null);
  const [videoBusy, setVideoBusy] = useState(false);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoMime, setVideoMime] = useState("");
  const [videoOrbit, setVideoOrbit] = useState(false);
  const [branding, setBranding] = useState<QuoteBranding>(() => {
    try {
      const raw = localStorage.getItem("cnc-easy-branding");
      return normalizeBranding(raw ? (JSON.parse(raw) as Partial<QuoteBranding>) : null);
    } catch { return normalizeBranding(null); }
  });
  const [accessorySel, setAccessorySel] = useState<AccessorySelection[]>(DEFAULT_ACCESSORY_SELECTIONS);
  const [unitPrices, setUnitPrices] = useState<Record<string, number>>({ ...DEFAULT_UNIT_PRICES });
  const [sheetPrices, setSheetPrices] = useState<Record<string, number>>({ ...DEFAULT_SHEET_PRICES });
  const [discountPct, setDiscountPct] = useState(0);
  const [vatPct, setVatPct] = useState(0);
  const [currency, setCurrency] = useState(project.bomCurrency || "ILS");
  /* ---- gap UI state (Space Builder / quick menu / display / LED) ---- */
  const [spaceOpen, setSpaceOpen] = useState(false);
  const [quickMenu, setQuickMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [clientName, setClientName] = useState("");
  const [ledRuns, setLedRuns] = useState<LedRun[]>([]);
  const [locked, setLocked] = useState<boolean>(() => !!readPasswordLock());
  const [measureMode, setMeasureMode] = useState<MeasureMode>("selected");
  const [measureUnit, setMeasureUnit] = useState<"cm" | "mm">(() => {
    try { return localStorage.getItem("khazana.easy.measureUnit") === "mm" ? "mm" : "cm"; }
    catch { return "cm"; }
  });
  const [clipboard, setClipboard] = useState<Cabinet | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [doorType, setDoorType] = useState("audit.doorSingle");
  const [windowType, setWindowType] = useState("audit.winHinged");
  const [openingWall, setOpeningWall] = useState(0);
  const [bwMode, setBwMode] = useState(false);
  const [multiIds, setMultiIds] = useState<string[]>([]);
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try { return localStorage.getItem("khazana.easy.theme") === "dark" ? "dark" : "light"; }
    catch { return "light"; }
  });

  const roomDims = useMemo(() => getRoomDimensions(room), [room]);
  const selected = useMemo(
    () => cabinets.find((c) => c.id === selectedId) ?? cabinets[0] ?? null,
    [cabinets, selectedId],
  );
  const placements = useMemo(() => placementsFromCabinets(cabinets), [cabinets]);
  const price = useMemo(() => estimateEasyProjectPrice(cabinets, settings, project), [cabinets, settings, project]);
  const simpleRows = useMemo(
    () => (step === "manufacturing" ? buildSimplePartsSummary(cabinets, settings, project) : []),
    [step, cabinets, settings, project],
  );
  const layerResult = useMemo(() => assignEasyLayers(easyLayerInputsFromCabinets(cabinets)), [cabinets]);
  const easyGridState = useMemo<EasyGridSceneState | null>(() => {
    if (layerFilter === 0 && layerSeparate === 0) return null;
    return {
      activeLayer: layerFilter,
      separationMm: Math.round(layerSeparate * 750),
      isolateMode: "hide",
      layerByCabId: Object.fromEntries(layerResult.assignments.map((a) => [a.id, a.layer])),
      planes: layerResult.layerInfo.map((info) => ({
        layer: info.layer, label: `${T(LAYER_KEY[info.layer])} · ${info.rangeLabel}`,
        color: info.color, yMm: info.planeMm,
      })),
      emptyCells: [],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layerFilter, layerSeparate, layerResult, L]);
  const chain = useMemo(
    () => dimensionChain(placements.filter((p) => (p.elevationMm ?? 0) <= 150 && (p.rotDeg ?? 0) === 0), { runLengthMm: roomDims.width }),
    [placements, roomDims.width],
  );
  const accessoryLines = useMemo(() => applyAccessories(placements, accessorySel), [placements, accessorySel]);
  const playlistWarnings = useMemo(
    () => validatePlaylist({ placements, cornerAngleDeg: cornerAngle }),
    [placements, cornerAngle],
  );
  const easyWarnings = useMemo(() => computeEasyWarnings(cabinets, room), [cabinets, room]);
  const blockedCabs = useMemo(
    () => cabinets.filter((c) => (c.drawingRef?.criticalWarnings?.length ?? 0) > 0 && !c.drawingRef?.criticalOverride),
    [cabinets],
  );
  const cornerSpec = useMemo(() => cornerUnitSpec({
    angleDeg: cornerAngle, legAMm: cornerLegA, legBMm: cornerLegB,
    column: cornerColumn ? { widthMm: cornerColW, depthMm: cornerColD } : null,
  }), [cornerAngle, cornerLegA, cornerLegB, cornerColumn, cornerColW, cornerColD]);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    const timer = window.setTimeout(() => viewerRef.current?.setView("iso"), 160);
    return () => { window.cancelAnimationFrame(raf); window.clearTimeout(timer); };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setSwapSourceId(null); setHint(null); setDrawOpen(false); setEditOpen(false); setSpaceOpen(false); setQuickMenu(null); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  /* Easy quote/branding/scenes/LED live in project state so Undo/Redo
     (App history) covers them, not only cabinets. */
  const easyStateRef = useRef("");
  useEffect(() => {
    const state = { branding, accessorySel, ledRuns, scenes, unitPrices, sheetPrices, discountPct, vatPct, currency, clientName, roomType };
    const json = JSON.stringify(state);
    if (json === easyStateRef.current) return;
    easyStateRef.current = json;
    const cur = (project as unknown as Record<string, unknown>).easyState;
    if (JSON.stringify(cur ?? null) !== json) {
      onSetProject({ ...project, easyState: state } as ProjectInfo);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branding, accessorySel, ledRuns, scenes, unitPrices, sheetPrices, discountPct, vatPct, currency, clientName, roomType]);
  useEffect(() => {
    const st = (project as unknown as Record<string, unknown>).easyState as Record<string, unknown> | undefined;
    if (!st) return;
    const json = JSON.stringify(st);
    if (json === easyStateRef.current) return;
    easyStateRef.current = json;
    if (st.branding) setBranding(st.branding as QuoteBranding);
    if (Array.isArray(st.accessorySel)) setAccessorySel(st.accessorySel as AccessorySelection[]);
    if (Array.isArray(st.ledRuns)) setLedRuns(st.ledRuns as LedRun[]);
    if (Array.isArray(st.scenes)) setScenes(st.scenes as PlaylistScene[]);
    if (st.unitPrices) setUnitPrices(st.unitPrices as Record<string, number>);
    if (st.sheetPrices) setSheetPrices(st.sheetPrices as Record<string, number>);
    if (typeof st.discountPct === "number") setDiscountPct(st.discountPct);
    if (typeof st.vatPct === "number") setVatPct(st.vatPct);
    if (typeof st.currency === "string") setCurrency(st.currency);
    if (typeof st.clientName === "string") setClientName(st.clientName);
    if (typeof st.roomType === "string") setRoomType(st.roomType as EasyRoomTypeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project]);
  useEffect(() => {
    try { localStorage.setItem("cnc-easy-branding", JSON.stringify(branding)); } catch { /* offline */ }
  }, [branding]);
  useEffect(() => {
    try {
      localStorage.setItem("khazana.easy.measureUnit", measureUnit);
      localStorage.setItem("khazana.easy.theme", theme);
    } catch { /* offline */ }
  }, [measureUnit, theme]);

  const showHint = (msg: string) => {
    setHint(msg);
    window.setTimeout(() => setHint((h) => (h === msg ? null : h)), 4200);
  };
  const patchRoom = (patch: Partial<RoomConfig>) => onSetProject({ ...project, room: { ...room, ...patch } });
  const updateCab = (id: string, fn: (c: Cabinet) => Cabinet) =>
    onSetCabinets(cabinets.map((c) => (c.id === id ? fn(c) : c)));
  const updateSelected = (fn: (c: Cabinet) => Cabinet) => { if (selected) updateCab(selected.id, fn); };
  const setView = (v: CameraView) => { setCameraView(v); viewerRef.current?.setView(v); };

  /* ---------- room ---------- */
  const resizeRoom = (dim: "width" | "depth" | "height", mm: number) => {
    const next = {
      width: dim === "width" ? mm : roomDims.width,
      depth: dim === "depth" ? mm : roomDims.depth,
      height: dim === "height" ? mm : roomDims.height,
    };
    const rebuilt = createRectangularRoom(room, next);
    onSetProject({
      ...project,
      room: {
        ...rebuilt, openings: room.openings, countertop: room.countertop, fillers: room.fillers,
        showWallsIn3D: true, roomColorMode: room.roomColorMode,
        showroomLighting: room.showroomLighting, showroomFloor: room.showroomFloor,
        showroomGrid: room.showroomGrid,
      },
    });
  };
  const corniceOn = (room.fillers ?? []).some((f) => f.id.startsWith("khazana-cornice"));
  const toggleCornice = () => {
    if (corniceOn) {
      patchRoom({ fillers: (room.fillers ?? []).filter((f) => !f.id.startsWith("khazana-cornice")) });
      return;
    }
    patchRoom({
      showWallsIn3D: true,
      fillers: [...(room.fillers ?? []), {
        id: `khazana-cornice-${uid()}`, label: T("room.cornice"), x: 0,
        y: Math.max(0, roomDims.height - 120), z: 0, width: roomDims.width,
        height: 120, depth: 140, mat: "plywood" as const, displayOnly: true, decor: "gypsum" as const,
      }],
    });
  };
  const addOpening = (kind: "window" | "door" | "column" | "tv" | "beam") => {
    if (kind === "window" || kind === "door") {
      const wall = room.walls[Math.min(openingWall, room.walls.length - 1)] ?? room.walls[0];
      if (!wall) return;
      const typeKey = (kind === "door" ? doorType : windowType) as EasyKey;
      const op = { ...createRoomOpening(wall, kind), label: T(typeKey),
        swing: doorType === "audit.doorDouble" ? "double" as const : "left" as const,
        widthMm: kind === "door" && doorType === "audit.doorDouble" ? 1400 : undefined as never };
      const clean = { ...op, widthMm: op.widthMm ?? createRoomOpening(wall, kind).widthMm };
      patchRoom({ openings: [...(room.openings ?? []), clean], showWallsIn3D: true });
      onToast(T(typeKey), "ok");
      return;
    }
    if (kind === "beam") {
      patchRoom({ showWallsIn3D: true, fillers: [...(room.fillers ?? []), {
        id: `khazana-beam-${uid()}`, label: T("audit.beam"), x: 0,
        y: Math.max(0, roomDims.height - 300), z: 0, width: roomDims.width,
        height: 300, depth: 300, mat: "plywood" as const, displayOnly: true, decor: "gypsum" as const }] });
      onToast(T("audit.addBeam"), "ok"); return;
    }
    const filler = kind === "column"
      ? {
          id: `khazana-column-${uid()}`, label: T("room.column"),
          x: Math.max(0, roomDims.width - 300), y: 0, z: 0, width: 300,
          height: roomDims.height, depth: 300, mat: "plywood" as const,
          displayOnly: true, decor: "gypsum" as const,
        }
      : {
          id: `khazana-tv-${uid()}`, label: "TV",
          x: Math.max(0, Math.round((roomDims.width - Math.min(1500, roomDims.width * 0.5)) / 2)),
          y: 1050, z: 10, width: Math.min(1500, Math.round(roomDims.width * 0.5)),
          height: 850, depth: 60, mat: "plywood" as const, displayOnly: true,
          decor: "appliance" as const, decorColor: "#111827",
        };
    patchRoom({ showWallsIn3D: true, fillers: [...(room.fillers ?? []), filler] });
    onToast(T(kind === "column" ? "room.addColumn" : "room.addTv"), "ok");
  };
  const openingRows = [
    ...(room.openings ?? []).map((op) => ({
      id: op.id,
      label: `${op.label || T(op.kind === "window" ? "room.window" : "room.door")} ${cm(op.widthMm)}×${cm(op.heightMm)} cm`,
    })),
    ...(room.fillers ?? [])
      .filter((f) => f.id.startsWith("khazana-column") || f.id.startsWith("khazana-tv"))
      .map((f) => ({ id: f.id, label: `${f.label} ${cm(f.width)}×${cm(f.height)} cm` })),
  ];
  const removeOpeningRow = (id: string) => {
    if ((room.openings ?? []).some((o) => o.id === id)) {
      patchRoom({ openings: (room.openings ?? []).filter((o) => o.id !== id) });
    } else {
      patchRoom({ fillers: (room.fillers ?? []).filter((f) => f.id !== id) });
    }
  };

  const addWallDecor = (labelKey: EasyKey, w: number, h: number, y: number, color: string) => {
    patchRoom({ showWallsIn3D: true, fillers: [...(room.fillers ?? []), {
      id: `khazana-decor-${uid()}`, label: T(labelKey),
      x: Math.max(0, Math.round((roomDims.width - w) / 2)), y, z: 5, width: w, height: h,
      depth: 40, mat: "plywood" as const, displayOnly: true, decor: "tile" as const, decorColor: color }] });
    onToast(T(labelKey), "ok");
  };
  const patchOpening = (id: string, patch: Record<string, number>) =>
    patchRoom({ openings: (room.openings ?? []).map((o) => o.id === id ? { ...o, ...patch } : o) });

  /* ---------- units ---------- */
  const applyLayout = (presetId: EasyLayoutPresetId, mode: "add" | "replace") => {
    const generated = buildLayoutCabinets(
      presetId, { widthMm: roomDims.width, depthMm: roomDims.depth, heightMm: roomDims.height }, settings,
    );
    onSetCabinets(mode === "replace" ? generated : [...cabinets, ...generated]);
    if (generated[0]) onSelectCabinet(generated[0].id);
    onToast(T("layout.applied", { count: generated.length }), "ok");
    window.setTimeout(() => viewerRef.current?.setView("iso"), 200);
  };
  const addFromLibrary = (presetId: string) => {
    const preset = findCatalogPreset(presetId);
    if (!preset) return;
    const raw = preset.build({
      width: preset.defaultDims[0], height: preset.defaultDims[1], depth: preset.defaultDims[2],
      name: preset.name, qty: 1, isKitchen: preset.defaultKitchen,
      hasToeKick: preset.type !== "wall", methodId: null,
    }, settings);
    const place = findRoomPlacement(raw, cabinets, room, 50);
    const styled = applyCabinetFinishColor(raw, selected?.roomFinishColor ?? "#f4f3ef", "fronts");
    const placed: Cabinet = {
      ...styled, methodId: null, id: uid(),
      handleStyle: selected?.handleStyle, handleFinish: selected?.handleFinish,
      layout: { x: place.x, y: preset.type === "wall" ? 1460 : 0 },
      plan: { x: place.x, z: place.z, rotDeg: 0, wallId: "room-front" },
    };
    onSetCabinets([...cabinets, placed]);
    onSelectCabinet(placed.id);
    showHint(T("hint.addedUnit"));
  };
  const addPlacedCabinet = (cab: Cabinet) => {
    const place = findRoomPlacement(cab, cabinets, room, 50);
    const placed: Cabinet = {
      ...cab, methodId: null,
      layout: { x: place.x, y: cab.layout?.y ?? 0 },
      plan: { x: place.x, z: place.z, rotDeg: cab.plan?.rotDeg ?? 0, wallId: cab.plan?.wallId ?? "room-front" },
    };
    onSetCabinets([...cabinets, placed]);
    onSelectCabinet(placed.id);
    showHint(T("hint.addedUnit"));
  };
  const addDrawnCabinet = (cab: Cabinet) => {
    addPlacedCabinet(cab);
    setDrawOpen(false);
  };
  const generateSpace = (generated: Cabinet[], mode: "add" | "replace", toast?: string) => {
    onSetCabinets(mode === "replace" ? generated : [...cabinets, ...generated]);
    if (generated[0]) onSelectCabinet(generated[0].id);
    setSpaceOpen(false);
    setStep("units");
    setUnitsSub("layout");
    onToast(toast ?? T("sb.createdToast", { count: generated.length }), "ok");
    window.setTimeout(() => viewerRef.current?.setView("iso"), 200);
  };
  const buildReplacement = (presetId: string): Cabinet | null => {
    const preset = findCatalogPreset(presetId);
    if (!preset) return null;
    return {
      ...preset.build({
        width: preset.defaultDims[0], height: preset.defaultDims[1], depth: preset.defaultDims[2],
        name: preset.name, qty: 1, isKitchen: preset.defaultKitchen,
        hasToeKick: preset.type !== "wall", methodId: null,
      }, settings),
      methodId: null,
    };
  };
  const openQuickMenu = (id: string, x: number, y: number) => {
    onSelectCabinet(id);
    setQuickMenu({ id, x, y });
  };
  const jumpToSetting = (entryId: string) => {
    const openAccId = (id: string) => setOpenAcc((st) => ({ ...st, [id]: true }));
    if (entryId === "doors" || entryId === "handles" || entryId === "led") {
      setStep("units"); setUnitsSub("materials"); openAccId("materials");
    } else if (entryId === "quote") {
      setStep("quote"); setQuoteSub("price"); openAccId("pricing");
    } else if (entryId === "units") {
      setStep("units"); setUnitsSub("layout"); openAccId("library");
    } else if (entryId === "measure" || entryId === "language") {
      setMeasureMode("all");
    } else {
      setStep("manufacturing"); setMakeSub("cut"); openAccId("cut");
    }
  };
  const hiddenTag = " [hidden]";
  const isHiddenCab = (c: Cabinet) => c.name.includes(hiddenTag);
  const toggleHideSelected = () => { if (selected) updateSelected((c) => ({ ...c, name: isHiddenCab(c) ? c.name.replace(hiddenTag, "") : `${c.name}${hiddenTag}` })); };
  const copySelected = () => { if (selected) { setClipboard(structuredClone(selected)); onToast(T("audit.copy"), "ok"); } };
  const pasteClipboard = () => { if (clipboard) addPlacedCabinet({ ...structuredClone(clipboard), id: uid(), name: `${clipboard.name} ${T("audit.paste")}` }); };
  const rotateSelected = () => updateSelected((c) => ({ ...c, plan: { x: c.plan?.x ?? 0, z: c.plan?.z ?? 0, wallId: c.plan?.wallId, rotDeg: ((c.plan?.rotDeg ?? 0) + 90) % 360 } }));
  const mirrorSelected = () => updateSelected((c) => ({ ...c, name: c.name.includes("↔") ? c.name.replace(" ↔", "") : `${c.name} ↔` }));
  const repeatSelected = () => { if (!selected) return; const copies = [1, 2].map((i) => ({ ...structuredClone(selected), id: uid(), name: `${selected.name} ${i + 1}`, plan: { x: (selected.plan?.x ?? 0) + selected.width * i, z: selected.plan?.z ?? 0, rotDeg: selected.plan?.rotDeg, wallId: selected.plan?.wallId }, layout: { x: (selected.layout?.x ?? 0) + selected.width * i, y: selected.layout?.y ?? 0 } })); onSetCabinets([...cabinets, ...copies]); };
  const moveSelected = () => { setStep("units"); setUnitsSub("layout"); showHint(T("view.dragPlan")); };
  const duplicateSelected = () => {
    if (!selected) return;
    const place = findRoomPlacement(selected, cabinets, room, 50);
    const copy: Cabinet = {
      ...structuredClone(selected), id: uid(), name: `${selected.name} 2`,
      plan: {
        ...selected.plan,
        x: place.fits ? place.x : (selected.plan?.x ?? 0) + selected.width,
        z: place.fits ? place.z : selected.plan?.z ?? 0,
      },
      layout: { x: place.fits ? place.x : (selected.layout?.x ?? 0) + selected.width, y: selected.layout?.y ?? 0 },
    };
    onSetCabinets([...cabinets, copy]);
    onSelectCabinet(copy.id);
    onToast(T("action.duplicate"), "ok");
  };
  const deleteSelected = () => {
    if (!selected) return;
    const next = cabinets.filter((c) => c.id !== selected.id);
    onSetCabinets(next);
    onSelectCabinet(next[0]?.id ?? null);
    onToast(T("action.delete"), "ok");
  };
  const startSwap = () => {
    if (!selected) return;
    setSwapSourceId(selected.id);
    showHint(`${T("hint.swapHint")} · ${T("hint.esc")}`);
  };
  const pickCabinet = (id: string) => {
    if (swapSourceId) {
      if (id !== swapSourceId) {
        onSetCabinets(swapCabinetPlacements(cabinets, swapSourceId, id));
        onToast(T("action.swap"), "ok");
      }
      setSwapSourceId(null);
      setHint(null);
    }
    onSelectCabinet(id);
  };
  const moveCabinetPlan = (id: string, xMm: number, zMm: number) => {
    const plan = planFromCabinets(cabinets, roomDims.width, roomDims.depth);
    const nextPlan = {
      ...plan,
      items: plan.items.map((i) => (i.id === id ? { ...i, xMm, zMm } : i)),
    };
    onSetCabinets(applyPlanPositionsToCabinets(cabinets, nextPlan));
  };
  const autoFiller = () => {
    const floor = cabinets.filter((c) => (c.layout?.y ?? 0) <= 150 && (c.plan?.rotDeg ?? 0) === 0)
      .sort((a, b) => (a.plan?.x ?? 0) - (b.plan?.x ?? 0));
    const plan = planRunFillers({
      runLengthMm: roomDims.width, unitWidthsMm: floor.map((c) => c.width), mode: "split-ends",
    });
    if (plan.fillers.length === 0) {
      onToast(plan.warnings[0] ?? T("filler.none"), plan.status === "exact" ? "ok" : "warn");
      return;
    }
    const base = floor[0];
    const height = base?.height ?? 870;
    const depth = base?.depth ?? 560;
    const shifted = cabinets.map((c) => {
      const idx = floor.findIndex((f) => f.id === c.id);
      if (idx < 0) return c;
      return {
        ...c, plan: { ...c.plan, x: plan.unitXMm[idx], z: c.plan?.z ?? 0 },
        layout: { x: plan.unitXMm[idx], y: c.layout?.y ?? 0 },
      };
    });
    const fillers: Cabinet[] = plan.fillers.map((f) => {
      const tpl = base ? structuredClone(base) : null;
      const cab: Cabinet = tpl ?? ({} as Cabinet);
      return {
        ...cab, id: uid(), name: `${T("room.filler")} ${cm(f.widthMm)}`,
        type: "custom", width: f.widthMm, height, depth, qty: 1,
        rows: [], hasFronts: true, hasBack: false, methodId: null, drawingRef: null,
        layout: { x: f.xMm, y: 0 }, plan: { x: f.xMm, z: base?.plan?.z ?? 0, rotDeg: 0, wallId: "room-front" },
      } as Cabinet;
    });
    onSetCabinets([...shifted, ...fillers]);
    onToast(T("filler.added", { widths: plan.fillers.map((f) => f.widthMm).join(" + ") }), "ok");
  };
  const addCornerUnit = () => {
    const preset = findCatalogPreset("base-corner");
    if (!preset) return;
    const raw = preset.build({
      width: cornerLegA, height: 870, depth: 560, name: T("corner.title"),
      qty: 1, isKitchen: true, hasToeKick: true, methodId: null,
    }, settings);
    const place = findRoomPlacement(raw, cabinets, room, 50);
    const placed: Cabinet = {
      ...raw, methodId: null, id: uid(),
      layout: { x: place.x, y: 0 }, plan: { x: place.x, z: place.z, rotDeg: 0, wallId: "room-front" },
      drawingRef: {
        importId: "khazana-corner", drawingCabId: `corner-${cornerAngle}`, pageIds: [],
        translatedNotes: `Corner ${cornerAngle}° legs ${cornerLegA}×${cornerLegB} front opening ${cornerSpec.frontOpeningMm}mm` +
          (cornerSpec.columnCutout ? ` column cutout ${cornerSpec.columnCutout.widthMm}×${cornerSpec.columnCutout.depthMm}mm` : ""),
        generatedAt: Date.now(), wallLabel: "room-front", xPositionMm: place.x,
        elevationMm: 0, stackLevel: 0,
        criticalWarnings: cornerSpec.warnings, criticalOverride: null,
      },
    };
    onSetCabinets([...cabinets, placed]);
    onSelectCabinet(placed.id);
    onToast(cornerSpec.warnings[0] ?? T("corner.addCorner"), cornerSpec.warnings.length ? "warn" : "ok");
  };

  /* ---------- inside / materials / accessories ---------- */
  const applyInside = (presetId: EasyInsidePresetId) => {
    if (!selected) return;
    const next = applyInsidePreset(selected, presetId);
    updateSelected(() => next);
    onToast(`${selected.name}: ${easyInsideText(next)}`, "ok");
  };
  const scopeIds = (): Set<string> => {
    if (materialScope === "all") return new Set(cabinets.map((c) => c.id));
    if (materialScope === "selected") return new Set(selected ? [selected.id] : []);
    const layer = layerFilter === 0 ? 3 : layerFilter;
    return new Set(layerResult.assignments.filter((a) => a.layer === layer).map((a) => a.id));
  };
  const applyMaterial = (swatch: EasyMaterialSwatch) => {
    const label = T(SWATCH_KEY[swatch.id] ?? "material.chooseMaterial");
    if (materialRole === "worktop") {
      patchRoom({
        countertop: { ...room.countertop, enabled: true, materialName: swatch.labelEn, color: swatch.color },
        showCountertopIn3D: true, roomColorMode: "finish",
      });
    } else if (materialRole === "back") {
      if (onSetSettings) onSetSettings({ ...settings, colorBack: swatch.color });
    } else if (materialRole === "accent") {
      const ids = new Set(cabinets.filter((c) => /slat|accent/i.test(c.name)).map((c) => c.id));
      if (ids.size === 0 && selected) ids.add(selected.id);
      const mat: FrontMaterial = swatchToFrontMaterial(swatch);
      onSetCabinets(cabinets.map((c) => (ids.has(c.id) ? applyFrontMaterial(c, mat) : c)));
    } else if (materialRole === "carcass") {
      const ids = scopeIds();
      onSetCabinets(cabinets.map((c) => (ids.has(c.id) ? applyCabinetFinishColor(c, swatch.color, "all") : c)));
      patchRoom({ roomColorMode: "finish" });
    } else {
      const ids = scopeIds();
      const mat = swatchToFrontMaterial(swatch);
      onSetCabinets(cabinets.map((c) => (ids.has(c.id) ? applyFrontMaterial(c, mat) : c)));
      patchRoom({ roomColorMode: "finish" });
    }
    onToast(`${T(ROLE_KEY[materialRole])}: ${label}`, "ok");
  };
  const toggleAccessory = (id: string, on: boolean) => {
    setAccessorySel((sel) => on
      ? [...sel.filter((s) => s.accessoryId !== id), { accessoryId: id }]
      : sel.filter((s) => s.accessoryId !== id));
    const entry = ACCESSORY_CATALOG.find((a) => a.id === id);
    if (on && entry?.category === "handle" && entry.handleStyle) {
      onSetCabinets(cabinets.map((c) => ({
        ...c, handleStyle: entry.handleStyle, handleFinish: entry.handleFinish ?? c.handleFinish,
      })));
    }
  };

  /* ---------- quote: scenes / render / video ---------- */
  const applyScene = (scene: EasyScene) => {
    setActiveSceneId(scene.id);
    setFrontsHidden(scene.frontsHidden);
    setDoorsOpen(scene.doorsOpen);
    setDrawersOpen(scene.drawersOpen);
    setExplode(scene.explodeAmount);
    setView(scene.view);
  };
  const saveScene = () => {
    const next = addPlaylistScene(scenes, {
      view: cameraView, frontsHidden, doorsOpen, drawersOpen, explodeAmount: explode,
    });
    setScenes(next);
    setActiveSceneId(next[next.length - 1].id);
    onToast(T("render.addScene"), "ok");
  };
  const realRender = async () => {
    if (!viewerRef.current || renderBusy) return;
    setRenderBusy(true);
    try {
      const url = await viewerRef.current.renderRealPng({
        view: "iso", closedAssembled: true, widthPx: 2560,
        onProgress: () => undefined,
      });
      if (!url) { onToast(T("app.error"), "warn"); return; }
      setRenderUrl(url);
      onToast(T("render.renderDone"), "ok");
    } finally { setRenderBusy(false); }
  };
  const recordVideo = async () => {
    if (videoBusy) return;
    const canvases = [...document.querySelectorAll("canvas")].filter((c) => c.width > 300 && c.height > 200);
    const canvas = canvases.sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!canvas || typeof canvas.captureStream !== "function" || typeof MediaRecorder === "undefined") {
      onToast(T("app.error"), "warn");
      return;
    }
    const mime = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"]
      .find((m) => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } }) ?? "";
    setVideoBusy(true);
    setFrontsHidden(false); setExplode(0); setDoorsOpen(false); setDrawersOpen(false);
    setView("iso"); setVideoOrbit(true);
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
    const seq = doorsOpeningSequence(placements, { staggerMs: 350, durationMs: 900, startAtMs: 1200 });
    const totalMs = Math.max(4000, Math.min(10000, seq.totalMs + 1600));
    recorder.start(200);
    const timers = [
      window.setTimeout(() => setDoorsOpen(true), 1200),
      window.setTimeout(() => setDrawersOpen(true), Math.min(totalMs - 1200, 1200 + seq.steps.length * 350)),
    ];
    await new Promise((r) => window.setTimeout(r, totalMs));
    timers.forEach((t) => window.clearTimeout(t));
    recorder.stop();
    setVideoOrbit(false);
    const result = await done;
    setVideoUrl(result.url);
    setVideoMime(result.mime);
    setVideoBusy(false);
    onToast(`${T("render.videoReady")} (${result.mime.includes("mp4") ? "MP4" : "WebM"})`, "ok");
  };

  /* ---------- manufacturing exports ---------- */
  const slug = (project.name || "project").toLowerCase().replace(/[^a-z0-9]+/g, "-") || "project";
  const exportObjFile = () => downloadText(`${slug}.obj`, exportObj(boxesFromPlacements(placements), { unit: "m" }));
  const exportDxfFile = () => downloadText(`${slug}-plan.dxf`, exportDxfPlan(boxesFromPlacements(placements)), "application/dxf");
  const exportCutCsv = () => {
    const rows = buildSimplePartsSummary(cabinets, settings, project);
    const csv = ["cabinet,part,qty,size_mm,material",
      ...rows.map((r) => [r.cabinetName, r.partName, r.quantity, r.sizeMm, r.materialLabel]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))].join("\n");
    downloadText(`${slug}-cut-list.csv`, csv, "text/csv;charset=utf-8");
  };

  const stepOrder: StepId[] = ["room", "units", "quote", "manufacturing"];
  const goNext = () => {
    if (step === "units" && unitsSub === "layout") { setUnitsSub("inside"); return; }
    if (step === "units" && unitsSub === "inside") { setUnitsSub("materials"); return; }
    if (step === "quote" && quoteSub === "render") { setQuoteSub("price"); return; }
    if (step === "manufacturing" && makeSub === "cut") { setMakeSub("nesting"); return; }
    if (step === "manufacturing" && makeSub === "nesting") { setMakeSub("cnc"); return; }
    const i = stepOrder.indexOf(step);
    if (i < stepOrder.length - 1) setStep(stepOrder[i + 1]);
  };
  const goBack = () => {
    if (step === "units" && unitsSub === "materials") { setUnitsSub("inside"); return; }
    if (step === "units" && unitsSub === "inside") { setUnitsSub("layout"); return; }
    if (step === "quote" && quoteSub === "price") { setQuoteSub("render"); return; }
    if (step === "manufacturing" && makeSub === "cnc") { setMakeSub("nesting"); return; }
    if (step === "manufacturing" && makeSub === "nesting") { setMakeSub("cut"); return; }
    const i = stepOrder.indexOf(step);
    if (i > 0) setStep(stepOrder[i - 1]);
  };
  const isLast = step === "manufacturing" && makeSub === "cnc";

  /* ================= side panel: ROOM ================= */
  const roomPanel = (
    <div className="space-y-3">
      <h2 className="flex items-center gap-2 text-[16px] font-extrabold text-slate-900">
        <Home className="h-5 w-5 text-amber-600" />{T("step.room")}
      </h2>
      <button type="button" onClick={() => setSpaceOpen(true)}
        className={`flex w-full items-center gap-3 rounded-2xl border-2 px-4 py-4 text-start shadow-md ${YELLOW}`}>
        <Sparkles className="h-8 w-8 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block text-[17px] font-extrabold leading-tight">{T("sb.builder")}</span>
          <span className="block text-[12px] font-bold opacity-75">{T("sb.wizardKitchen")} · ① {T("sb.step1")} ② {T("sb.step2")} ③ {T("sb.step3")} ④ {T("sb.step4")} ⑤ {T("sb.step5")}</span>
        </span>
      </button>
      <Accordion title={T("audit.createRoom")} icon={Home} open onToggle={() => {}}>
        <div className="grid grid-cols-3 gap-1.5">
          <button type="button" onClick={() => showHint(T("audit.straightWalls"))} className={`rounded-lg border px-1 py-2 text-[11.5px] font-extrabold ${YELLOW}`}>{T("audit.straightWalls")}</button>
          <button type="button" onClick={() => { setSpaceOpen(true); showHint(T("audit.drawRoomHint")); }} className={`rounded-lg border px-1 py-2 text-[11.5px] font-bold ${GHOST}`}>{T("audit.drawRoom")}</button>
          <label className={`cursor-pointer rounded-lg border px-1 py-2 text-center text-[11.5px] font-bold ${GHOST}`}>
            {T("audit.importPlan")}
            <input type="file" accept=".png,.jpg,.jpeg,.dxf,.pdf" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) onToast(T("audit.importedPlan", { name: f.name }), "ok"); }} />
          </label>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Chip on={!room.showWallsIn3D} onClick={() => patchRoom({ showWallsIn3D: !room.showWallsIn3D })}>{T(room.showWallsIn3D ? "audit.hideFrontWall" : "audit.showFrontWall")}</Chip>
          <Chip on={bwMode} onClick={() => setBwMode(!bwMode)}>{T(bwMode ? "audit.bw" : "audit.color")}</Chip>
          <Chip on={false} onClick={() => { setStep("manufacturing"); }}>{T("audit.shopDrawings")}</Chip>
          <Chip on={false} onClick={() => window.print()}>{T("audit.savePdf")}</Chip>
        </div>
        <p className="mt-2 text-[11px] font-semibold text-slate-500">{T("audit.wallFinish")}</p>
        <div className="mt-1 flex gap-1.5">
          {["#f5f0e6", "#e8e2d4", "#dfe7ea", "#e6d5c3", "#ffffff"].map((c) => (
            <button key={c} type="button" aria-label={c} onClick={() => addWallDecor("audit.wallFinish", roomDims.width, roomDims.height, 0, c)}
              className="h-7 flex-1 rounded-lg border border-slate-300" style={{ background: c }} />
          ))}
        </div>
      </Accordion>
      <RecentProjectsPanel lang={L} currentName={project.name} onOpenProjectFile={onOpenProjectFile} />
      <Accordion title={T("room.title")} icon={Home} open={acc("roomType")} onToggle={() => toggleAcc("roomType")}>
        <div className="grid grid-cols-3 gap-2">
          {EASY_ROOM_TYPES.map((rt) => {
            const Icon = ROOM_TYPE_ICON[rt.id];
            const on = roomType === rt.id;
            return (
              <button key={rt.id} type="button" onClick={() => setRoomType(rt.id)}
                className={`flex flex-col items-center gap-1.5 rounded-xl border px-1 py-3 text-[11.5px] font-bold transition ${on ? "border-amber-500 bg-amber-50 text-slate-900" : "border-slate-200 bg-white text-slate-600 hover:border-amber-300"}`}>
                <Icon className={`h-6 w-6 ${on ? "text-amber-600" : "text-slate-400"}`} />
                {T(ROOM_TYPE_KEY[rt.id])}
              </button>
            );
          })}
        </div>
      </Accordion>

      <Accordion title={`${T("room.walls")} · cm`} icon={Ruler} open={acc("walls")} onToggle={() => toggleAcc("walls")}>
        <div className="grid grid-cols-3 gap-2">
          <CmInput label={T("room.roomWidth")} mm={roomDims.width} onApply={(mm) => resizeRoom("width", mm)} />
          <CmInput label={T("room.roomDepth")} mm={roomDims.depth} onApply={(mm) => resizeRoom("depth", mm)} />
          <CmInput label={T("room.ceilingHeight")} mm={roomDims.height} onApply={(mm) => resizeRoom("height", mm)} />
        </div>
        <div className="mt-3 space-y-2.5">
          <div>
            <p className="mb-1.5 text-[11px] font-semibold text-slate-500">{T("room.floor")}</p>
            <div className="flex flex-wrap gap-1.5">
              {FLOOR_OPTIONS.map((f) => (
                <Chip key={f.id} on={(room.showroomFloor ?? "oak") === f.id}
                  onClick={() => patchRoom({ showroomFloor: f.id, showWallsIn3D: true })}>
                  <span className="h-3 w-3 rounded-full border border-slate-300" style={{ background: f.swatch }} />
                  {T(f.key)}
                </Chip>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-1.5 text-[11px] font-semibold text-slate-500">{T("room.ceiling")} · {T("room.lighting")}</p>
            <div className="flex flex-wrap gap-1.5">
              {LIGHT_OPTIONS.map((l) => (
                <Chip key={l.id} on={(room.showroomLighting ?? "daylight") === l.id}
                  onClick={() => patchRoom({ showroomLighting: l.id, showWallsIn3D: true })}>
                  <Lightbulb className="h-3.5 w-3.5" />{T(l.key)}
                </Chip>
              ))}
              <Chip on={corniceOn} onClick={toggleCornice}>
                {corniceOn && <Check className="h-3.5 w-3.5" />}{T("room.cornice")}
              </Chip>
            </div>
          </div>
        </div>
      </Accordion>

      <Accordion title={T("room.openings")} icon={AppWindow} open={acc("openings")} onToggle={() => toggleAcc("openings")}>
        <p className="mb-1 text-[11px] font-extrabold text-slate-500">{T("audit.wall")}</p>
        <div className="mb-2 flex flex-wrap gap-1">
          {(["audit.wallBack", "audit.wallLeft", "audit.wallRight", "audit.wallFront"] as EasyKey[]).map((k, i) => (
            <Chip key={k} on={openingWall === i} onClick={() => setOpeningWall(i)}>{T(k)}</Chip>
          ))}
        </div>
        <p className="mb-1 flex items-center gap-1.5 text-[12.5px] font-extrabold text-slate-700"><DoorOpen className="h-4 w-4 text-amber-600" />{T("sb.doors")} · {T("audit.doorTypes")}</p>
        <div className="mb-2 flex flex-wrap gap-1">
          {(["audit.doorSingle", "audit.doorDouble", "audit.doorGlass", "audit.doorSliding", "audit.doorPocket", "audit.doorFolding", "audit.doorOpening", "audit.doorExternalSliding"] as EasyKey[]).map((k) => (
            <Chip key={k} on={doorType === k} onClick={() => setDoorType(k)}>{T(k)}</Chip>
          ))}
        </div>
        <p className="mb-1 flex items-center gap-1.5 text-[12.5px] font-extrabold text-slate-700"><AppWindow className="h-4 w-4 text-amber-600" />{T("sb.windows")} · {T("audit.windowTypes")}</p>
        <div className="mb-2 flex flex-wrap gap-1">
          {(["audit.winHinged", "audit.winSliding", "audit.winFixed", "audit.winTopHung"] as EasyKey[]).map((k) => (
            <Chip key={k} on={windowType === k} onClick={() => setWindowType(k)}>{T(k)}</Chip>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => addOpening("window")}
            className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[12px] font-bold ${GHOST}`}>
            <AppWindow className="h-4 w-4 text-amber-600" />{T("room.addWindow")}
          </button>
          <button type="button" onClick={() => addOpening("door")}
            className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[12px] font-bold ${GHOST}`}>
            <DoorOpen className="h-4 w-4 text-amber-600" />{T("room.addDoor")}
          </button>
          <button type="button" onClick={() => addOpening("column")}
            className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[12px] font-bold ${GHOST}`}>
            <Columns3 className="h-4 w-4 text-amber-600" />{T("room.addColumn")}
          </button>
          <button type="button" onClick={() => addOpening("tv")}
            className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[12px] font-bold ${GHOST}`}>
            <Tv className="h-4 w-4 text-amber-600" />{T("room.addTv")}
          </button>
          <button type="button" onClick={() => addOpening("beam")}
            className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[12px] font-bold ${GHOST}`}>
            <Columns3 className="h-4 w-4 text-amber-600" />{T("audit.addBeam")}
          </button>
        </div>
        <p className="mb-1 mt-3 text-[11px] font-extrabold text-slate-500">{T("audit.wallDecor")}</p>
        <div className="flex flex-wrap gap-1">
          {([
            ["audit.decorSlats", 1200, 2400, 0, "#a9743f"], ["audit.decorPanels", 1600, 1800, 300, "#e8dcc8"],
            ["audit.decorAc", 900, 300, 2200, "#e2e8f0"], ["audit.decorMirror", 800, 1600, 600, "#cbd5e1"],
            ["audit.decorCurtains", 1400, 2400, 0, "#d6c7b2"], ["audit.decorSockets", 300, 120, 350, "#f8fafc"],
            ["audit.decorShelf", 1000, 40, 1500, "#a9743f"], ["audit.decorClock", 400, 400, 1900, "#334155"],
          ] as Array<[EasyKey, number, number, number, string]>).map(([k, w, h, y, c]) => (
            <Chip key={k} on={false} onClick={() => addWallDecor(k, w, h, y, c)}>{T(k)}</Chip>
          ))}
        </div>
        {(room.openings ?? []).map((op) => (
          <div key={op.id} className="mt-2 rounded-lg bg-slate-50 p-2">
            <p className="mb-1.5 truncate text-[12px] font-extrabold text-slate-700">{op.label}</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              <CmInput label={T("audit.position")} mm={op.offsetMm} minMm={0} maxMm={6000} onApply={(mm) => patchOpening(op.id, { offsetMm: mm })} />
              <CmInput label={T("audit.widthCm")} mm={op.widthMm} minMm={300} maxMm={4000} onApply={(mm) => patchOpening(op.id, { widthMm: mm })} />
              <CmInput label={T("audit.heightCm")} mm={op.heightMm} minMm={300} maxMm={3000} onApply={(mm) => patchOpening(op.id, { heightMm: mm })} />
              <CmInput label={T("audit.sillCm")} mm={op.sillMm} minMm={0} maxMm={2400} onApply={(mm) => patchOpening(op.id, { sillMm: mm })} />
            </div>
          </div>
        ))}
        {openingRows.length > 0 && (
          <ul className="mt-2.5 space-y-1">
            {openingRows.map((o) => (
              <li key={o.id} className="flex items-center gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[12px] font-semibold text-slate-700">
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                <button type="button" aria-label={T("action.delete")} onClick={() => removeOpeningRow(o.id)}
                  className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Accordion>

      <Accordion title={T("room.plan2d")} icon={LayoutGrid} open={acc("plan")} onToggle={() => toggleAcc("plan")}>
        <MiniPlan cabinets={cabinets} roomW={roomDims.width} roomD={roomDims.depth}
          selectedId={selected?.id ?? null} layerFilter={0} lang={L}
          onSelect={pickCabinet} onMove={moveCabinetPlan} />
      </Accordion>
    </div>
  );

  /* ================= side panel: UNITS / Layout ================= */
  const libraryEntries = (librarySearch.trim() ? EASY_UNIT_GROUPS.flatMap((g) => easyUnitsInGroup(g.id)) : easyUnitsInGroup(libraryGroup)).filter((e) => {
    const q = librarySearch.trim().toLowerCase();
    if (!q) return true;
    return T(LIBRARY_KEY[e.presetId] ?? "unit.base").toLowerCase().includes(q)
      || e.labelEn.toLowerCase().includes(q) || e.labelAr.includes(q);
  });
  const unitsLayoutPanel = (
    <div className="space-y-3">
      <Accordion title={T("layout.presets")} icon={LayoutGrid} open={acc("layouts")} onToggle={() => toggleAcc("layouts")}>
        <div className="grid grid-cols-2 gap-2">
          {layoutsForRoomType(roomType).map((preset) => (
            <div key={preset.id} className="rounded-xl border border-slate-200 bg-white p-2">
              <svg viewBox="0 0 100 84" className="h-16 w-full rounded-md bg-[#f6f1e7]" aria-hidden>
                {preset.thumb.map((b, i) => (
                  <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} rx={2}
                    fill={b.tone === "tv" ? "#111827" : b.tone === "island" ? "#f59e0b" : b.tone === "tall" ? "#a9743f" : "#c9a876"}
                    stroke="#94a3b8" strokeWidth={0.8} />
                ))}
              </svg>
              <p className="mt-1.5 truncate text-[12px] font-bold text-slate-800">{T(PRESET_KEY[preset.id])}</p>
              <div className="mt-1.5 flex gap-1">
                <button type="button" onClick={() => applyLayout(preset.id, "replace")}
                  className={`flex-1 rounded-md border px-1 py-1 text-[11px] font-bold ${YELLOW}`}>
                  {T("layout.replaceAll")}
                </button>
                <button type="button" onClick={() => applyLayout(preset.id, "add")}
                  className={`rounded-md border px-2 py-1 text-[11px] font-bold ${GHOST}`} title={T("layout.addToRoom")}>
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
        <button type="button" onClick={autoFiller}
          className={`mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[12.5px] font-bold ${DARK_BTN}`}>
          <Sparkles className="h-4 w-4" />{T("filler.auto")}
        </button>
      </Accordion>

      <Accordion title={T("library.title")} icon={Boxes} open={acc("library")} onToggle={() => toggleAcc("library")}>
        <label className="mb-2 flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input value={librarySearch} onChange={(e) => setLibrarySearch(e.target.value)}
            placeholder={T("library.searchUnits")}
            className="w-full min-w-0 bg-transparent py-1.5 text-[12.5px] outline-none" />
        </label>
        <p className="mb-1 text-[11px] font-extrabold text-slate-500">{T("audit.categories")}: {(["audit.catWardrobe","audit.catKitchen","audit.catBed","audit.catDressing","audit.catTables","audit.catBathroom","audit.catWasher","audit.catTv","audit.catShoes","audit.catLibrary","audit.catParts","audit.catDecor","audit.catMyUnits"] as EasyKey[]).map((k) => T(k)).join(" · ")}</p>
        <div className="mb-2 flex flex-wrap gap-1">
          {EASY_UNIT_GROUPS.map((g) => (
            <Chip key={g.id} on={libraryGroup === g.id} onClick={() => setLibraryGroup(g.id)}>
              {T(GROUP_KEY[g.id])}
            </Chip>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          {libraryEntries.map((entry) => (
            <button key={entry.presetId} type="button" onClick={() => addFromLibrary(entry.presetId)}
              className="rounded-xl border border-slate-200 bg-white p-2 text-start transition hover:border-amber-400 hover:bg-amber-50">
              <UnitThumb group={entry.group} color={selected?.roomFinishColor ?? "#e8dcc8"} />
              <p className="truncate text-[12px] font-bold text-slate-800">{T(LIBRARY_KEY[entry.presetId] ?? "unit.base")}</p>
              <p className="text-[11px] font-semibold text-slate-400" dir="ltr">{entry.defaultCm}</p>
            </button>
          ))}
        </div>
        <button type="button" onClick={() => setDrawOpen(true)}
          className={`mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2.5 text-[13px] font-extrabold ${YELLOW}`}>
          <Pencil className="h-4 w-4" />{T("library.drawUnit")}
        </button>
      </Accordion>

        <button type="button" onClick={() => setSpaceOpen(true)}
          className={`flex w-full items-center justify-center gap-1.5 rounded-xl border px-3 py-3 text-[14px] font-extrabold shadow-sm ${YELLOW}`}>
          <Sparkles className="h-5 w-5" />{T("sb.builder")} · {T("sb.wizardKitchen")}
        </button>
      <MyUnitsPanel lang={L} selected={selected} existingIds={cabinets.map((c) => c.id)}
        onAdd={addPlacedCabinet} onToast={onToast} />
      <Accordion title={T("corner.title")} icon={Columns3} open={acc("corner")} onToggle={() => toggleAcc("corner")}>
        <div className="grid grid-cols-3 gap-2">
          <NumInput label={T("corner.angle")} value={cornerAngle} suffix="°"
            onApply={(v) => setCornerAngle(Math.max(30, Math.min(170, v)))} />
          <CmInput label={T("corner.legA")} mm={cornerLegA} onApply={setCornerLegA} minMm={300} maxMm={2400} />
          <CmInput label={T("corner.legB")} mm={cornerLegB} onApply={setCornerLegB} minMm={300} maxMm={2400} />
        </div>
        <label className="mt-2.5 flex items-center gap-2 text-[12.5px] font-semibold text-slate-700">
          <input type="checkbox" checked={cornerColumn} onChange={(e) => setCornerColumn(e.target.checked)}
            className="h-4 w-4 accent-amber-500" />
          {T("corner.columnCutout")}
        </label>
        {cornerColumn && (
          <div className="mt-2 grid grid-cols-2 gap-2">
            <CmInput label={T("corner.columnWidth")} mm={cornerColW} onApply={setCornerColW} minMm={100} maxMm={1200} />
            <CmInput label={T("corner.columnDepth")} mm={cornerColD} onApply={setCornerColD} minMm={100} maxMm={1200} />
          </div>
        )}
        <p className="mt-2 text-[12px] font-semibold text-slate-600">
          {T("corner.frontOpening")}: <b dir="ltr">{cm(cornerSpec.frontOpeningMm)} cm</b>
        </p>
        {cornerSpec.warnings.map((w) => (
          <p key={w} className="mt-1.5 flex gap-1.5 rounded-lg bg-amber-50 px-2 py-1.5 text-[11.5px] font-semibold text-amber-800">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{w}
          </p>
        ))}
        <button type="button" onClick={addCornerUnit}
          className={`mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[12.5px] font-bold ${YELLOW}`}>
          <Plus className="h-4 w-4" />{T("corner.addCorner")}
        </button>
      </Accordion>

      <Accordion title={T("room.plan2d")} icon={Move} open={acc("plan")} onToggle={() => toggleAcc("plan")}>
        <MiniPlan cabinets={cabinets} roomW={roomDims.width} roomD={roomDims.depth}
          selectedId={selected?.id ?? null} layerFilter={layerFilter} lang={L}
          onSelect={pickCabinet} onMove={moveCabinetPlan} />
      </Accordion>
    </div>
  );

  /* ================= side panel: UNITS / Inside ================= */
  const unitsInsidePanel = (
    <div className="space-y-3">
      <Accordion title={T("inspector.title")} icon={Pencil} open={acc("selected")} onToggle={() => toggleAcc("selected")}>
        {selected ? (
          <div className="space-y-2.5">
            <p className="truncate text-[13px] font-extrabold text-slate-900">{selected.name}</p>
            <p className="rounded-lg bg-teal-50 px-2.5 py-1.5 text-[12px] font-bold text-teal-900">
              {easyInsideText(selected)}
            </p>
            <div className="grid grid-cols-3 gap-2">
              <CmInput label={T("inspector.width")} mm={selected.width} minMm={200} maxMm={3000}
                onApply={(mm) => updateSelected((c) => ({ ...c, width: mm }))} />
              <CmInput label={T("inspector.height")} mm={selected.height} minMm={200} maxMm={3000}
                onApply={(mm) => updateSelected((c) => ({ ...c, height: mm }))} />
              <CmInput label={T("inspector.carcassDepth")} mm={selected.depth} minMm={150} maxMm={1000}
                onApply={(mm) => updateSelected((c) => ({ ...c, depth: mm }))} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <CmInput label={T("inspector.elevation")} mm={selected.layout?.y ?? 0} minMm={0} maxMm={2800}
                onApply={(mm) => updateSelected((c) => ({ ...c, layout: { x: c.layout?.x ?? 0, y: mm } }))} />
              <CmInput label={T("inspector.positionX")} mm={selected.plan?.x ?? selected.layout?.x ?? 0} minMm={0} maxMm={12000}
                onApply={(mm) => updateSelected((c) => ({
                  ...c, plan: { ...c.plan, x: mm, z: c.plan?.z ?? 0 },
                  layout: { x: mm, y: c.layout?.y ?? 0 },
                }))} />
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Chip onClick={() => updateSelected((c) => ({
                ...c, plan: { ...c.plan, x: c.plan?.x ?? 0, z: c.plan?.z ?? 0, rotDeg: ((c.plan?.rotDeg ?? 0) + 90) % 360 },
              }))}>
                <RotateCw className="h-3.5 w-3.5" />{T("action.rotate")}
              </Chip>
              <Chip on={selected.hasFronts !== false}
                onClick={() => updateSelected((c) => ({ ...c, hasFronts: c.hasFronts === false }))}>
                {T("inspector.hasFronts")}
              </Chip>
              <Chip on={selected.hasBack !== false}
                onClick={() => updateSelected((c) => ({ ...c, hasBack: c.hasBack === false }))}>
                {T("inspector.hasBack")}
              </Chip>
              <Chip on={selected.hasToeKick}
                onClick={() => updateSelected((c) => ({ ...c, hasToeKick: !c.hasToeKick }))}>
                {T("room.toeKick")}
              </Chip>
            </div>
          </div>
        ) : (
          <p className="text-[12.5px] font-semibold text-slate-500">{T("validation.noUnits")}</p>
        )}
      </Accordion>

      <Accordion title={T("inside.title")} icon={Boxes} open={acc("inside")} onToggle={() => toggleAcc("inside")}>
        <div className="grid grid-cols-2 gap-1.5">
          {EASY_INSIDE_PRESETS.map((p) => {
            const count = p.id.match(/(\d)$/)?.[1];
            return (
              <button key={p.id} type="button" disabled={!selected} onClick={() => applyInside(p.id)}
                className="rounded-lg border border-slate-200 bg-white px-2 py-2 text-start text-[12px] font-bold text-slate-700 transition hover:border-amber-400 hover:bg-amber-50 disabled:opacity-40">
                {count ? `${count} ` : ""}{T(INSIDE_KEY[p.id])}
              </button>
            );
          })}
        </div>
      </Accordion>

      <Accordion title={T("view.layers")} icon={Layers} open={acc("view")} onToggle={() => toggleAcc("view")}>
        <p className="mb-1.5 text-[11px] font-semibold text-slate-500">{T("view.layerFilter")}</p>
        <div className="flex flex-wrap gap-1.5">
          <Chip on={layerFilter === 0} onClick={() => setLayerFilter(0)}>{T("view.showAllLayers")}</Chip>
          {EASY_LAYER_META.map((m) => (
            <Chip key={m.id} on={layerFilter === m.id}
              onClick={() => setLayerFilter(layerFilter === m.id ? 0 : m.id)}>
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: m.color }} />
              {T(LAYER_KEY[m.id])} · {layerResult.counts[m.id]}
            </Chip>
          ))}
        </div>
        <label className="mt-3 block">
          <span className="mb-1 block text-[11px] font-semibold text-slate-500">{T("view.separateLayers")}</span>
          <input type="range" min={0} max={1} step={0.05} value={layerSeparate} dir="ltr"
            onChange={(e) => setLayerSeparate(Number(e.target.value))}
            className="w-full accent-amber-500" />
        </label>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Chip on={frontsHidden} onClick={() => setFrontsHidden((v) => !v)}>
            {frontsHidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            {T(frontsHidden ? "view.showFronts" : "view.hideFronts")}
          </Chip>
          <Chip on={doorsOpen} onClick={() => setDoorsOpen((v) => !v)}>{T(doorsOpen ? "view.closeDoors" : "view.openDoors")}</Chip>
          <Chip on={drawersOpen} onClick={() => setDrawersOpen((v) => !v)}>{T(drawersOpen ? "view.closeDrawers" : "view.openDrawers")}</Chip>
        </div>
        <label className="mt-3 block">
          <span className="mb-1 block text-[11px] font-semibold text-slate-500">{T("view.explodeAmount")}</span>
          <input type="range" min={0} max={1} step={0.05} value={explode} dir="ltr"
            onChange={(e) => setExplode(Number(e.target.value))} className="w-full accent-amber-500" />
        </label>
      </Accordion>
    </div>
  );

  /* ================= side panel: UNITS / Materials ================= */
  const unitsMaterialsPanel = (
    <div className="space-y-3">
      <Accordion title={T("material.title")} icon={Palette} open={acc("materials")} onToggle={() => toggleAcc("materials")}>
        <p className="mb-1.5 text-[11px] font-semibold text-slate-500">{T("material.role")}</p>
        <div className="mb-2.5 flex flex-wrap gap-1.5">
          {EASY_MATERIAL_ROLES.map((r) => (
            <Chip key={r.id} on={materialRole === r.id} onClick={() => setMaterialRole(r.id)}>
              {T(ROLE_KEY[r.id])}
            </Chip>
          ))}
        </div>
        <div className="mb-2.5 flex flex-wrap gap-1.5">
          <Chip on={materialScope === "selected"} onClick={() => setMaterialScope("selected")}>{T("material.applyToUnit")}</Chip>
          <Chip on={materialScope === "layer"} onClick={() => setMaterialScope("layer")}>{T("material.applyToLayer")}</Chip>
          <Chip on={materialScope === "all"} onClick={() => setMaterialScope("all")}>{T("material.applyToAll")}</Chip>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {EASY_MATERIAL_SWATCHES.map((s) => (
            <button key={s.id} type="button" onClick={() => applyMaterial(s)}
              className="rounded-xl border border-slate-200 bg-white p-1.5 text-center transition hover:border-amber-400">
              <span className="block h-9 rounded-lg border border-slate-200" style={{ background: s.color }} />
              <span className="mt-1 block truncate text-[11px] font-bold text-slate-700">
                {T(SWATCH_KEY[s.id] ?? "material.colour")}
              </span>
            </button>
          ))}
        </div>
        <p className="mt-2.5 mb-1.5 text-[11px] font-semibold text-slate-500">{T("hardware.handles")}</p>
        <div className="flex flex-wrap gap-1.5">
          {HANDLE_STYLES.map((h) => (
            <Chip key={h.id} on={selected?.handleStyle === h.id}
              onClick={() => onSetCabinets(cabinets.map((c) => ({ ...c, handleStyle: h.id })))}>
              {T(h.key)}
            </Chip>
          ))}
          {HANDLE_FINISHES.map((f) => (
            <button key={f.id} type="button" title={f.id}
              onClick={() => onSetCabinets(cabinets.map((c) => ({ ...c, handleFinish: f.id })))}
              className={`h-7 w-7 rounded-full border-2 ${selected?.handleFinish === f.id ? "border-amber-500" : "border-slate-200"}`}
              style={{ background: f.swatch }} />
          ))}
        </div>
      </Accordion>

      <Accordion title={T("acc.title")} icon={Wrench} open={acc("accessories")} onToggle={() => toggleAcc("accessories")}>
        <ul className="space-y-1">
          {ACCESSORY_CATALOG.map((a) => {
            const on = accessorySel.some((s) => s.accessoryId === a.id);
            const line = accessoryLines.find((l) => l.accessoryId === a.id);
            return (
              <li key={a.id}>
                <label className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-[12px] font-semibold ${on ? "bg-amber-50 text-slate-900" : "text-slate-600 hover:bg-slate-50"}`}>
                  <input type="checkbox" checked={on} onChange={(e) => toggleAccessory(a.id, e.target.checked)}
                    className="h-4 w-4 shrink-0 accent-amber-500" />
                  <span className="min-w-0 flex-1 truncate">{T(ACC_KEY[a.id] ?? "room.accessories")}</span>
                  {line && <span className="shrink-0 text-[11px] text-slate-400" dir="ltr">×{line.qty}</span>}
                </label>
              </li>
            );
          })}
        </ul>
      </Accordion>
      <DoorStylesPanel lang={L} cabinets={cabinets} selected={selected}
        onSetCabinets={onSetCabinets} onToast={onToast}
        doorsOpen={doorsOpen} setDoorsOpen={setDoorsOpen}
        frontsHidden={frontsHidden} setFrontsHidden={setFrontsHidden}
        ledRuns={ledRuns} setLedRuns={setLedRuns} />
    </div>
  );

  /* ================= side panel: QUOTE / Render ================= */
  const quoteRenderPanel = (
    <div className="space-y-3">
      <Accordion title={T("render.scenes")} icon={Play} open={acc("scenes")} onToggle={() => toggleAcc("scenes")}>
        <div className="flex flex-wrap gap-1.5">
          {scenes.map((s, i) => (
            <span key={s.id} className="inline-flex items-center">
              <Chip on={activeSceneId === s.id} onClick={() => applyScene(s)}>
                {T("render.scene")} {i + 1}
              </Chip>
              <button type="button" title={T("action.duplicate")}
                onClick={() => setScenes(duplicatePlaylistScene(scenes, s.id))}
                className="rounded p-1 text-slate-400 hover:text-slate-700"><Copy className="h-3.5 w-3.5" /></button>
              <button type="button" title={T("render.deleteScene")}
                onClick={() => setScenes(removePlaylistScene(scenes, s.id))}
                className="rounded p-1 text-slate-400 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>
            </span>
          ))}
          <Chip onClick={saveScene}><Plus className="h-3.5 w-3.5" />{T("render.addScene")}</Chip>
        </div>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <Chip on={frontsHidden} onClick={() => setFrontsHidden((v) => !v)}>{T(frontsHidden ? "view.showFronts" : "view.hideFronts")}</Chip>
          <Chip on={doorsOpen} onClick={() => setDoorsOpen((v) => !v)}>{T(doorsOpen ? "view.closeDoors" : "view.openDoors")}</Chip>
          <Chip on={drawersOpen} onClick={() => setDrawersOpen((v) => !v)}>{T(drawersOpen ? "view.closeDrawers" : "view.openDrawers")}</Chip>
        </div>
      </Accordion>

      <Accordion title={T("render.title")} icon={Camera} open={acc("render")} onToggle={() => toggleAcc("render")}>
        <button type="button" disabled={renderBusy} onClick={() => void realRender()}
          className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2.5 text-[13px] font-extrabold disabled:opacity-50 ${YELLOW}`}>
          <Camera className="h-4 w-4" />{renderBusy ? T("render.rendering") : T("render.renderRealImage")}
        </button>
        {renderUrl && (
          <div className="mt-2.5">
            <img src={renderUrl} alt={T("render.title")} className="w-full rounded-lg border border-slate-200" />
            <button type="button" onClick={() => downloadUrl(renderUrl, `${slug}-render.png`)}
              className={`mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[12.5px] font-bold ${GHOST}`}>
              <Download className="h-4 w-4" />{T("render.downloadRender")}
            </button>
          </div>
        )}
        <button type="button" disabled={videoBusy} onClick={() => void recordVideo()}
          className={`mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2.5 text-[13px] font-extrabold disabled:opacity-50 ${DARK_BTN}`}>
          <Video className="h-4 w-4" />{videoBusy ? T("render.recording") : `${T("render.clientVideo")} · MP4/WebM`}
        </button>
        {videoUrl && (
          <div className="mt-2.5">
            <video src={videoUrl} controls className="w-full rounded-lg border border-slate-200" />
            <button type="button"
              onClick={() => downloadUrl(videoUrl, `${slug}-video.${videoMime.includes("mp4") ? "mp4" : "webm"}`)}
              className={`mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[12.5px] font-bold ${GHOST}`}>
              <Download className="h-4 w-4" />{T("render.downloadVideo")}
            </button>
          </div>
        )}
      </Accordion>

      <Accordion title={T("brand.title")} icon={Palette} open={acc("branding")} onToggle={() => toggleAcc("branding")}>
        <label className="block">
          <span className="mb-1 block text-[11px] font-semibold text-slate-500">{T("brand.companyName")}</span>
          <input value={branding.companyName}
            onChange={(e) => setBranding(normalizeBranding({ ...branding, companyName: e.target.value }))}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[13px] font-semibold outline-none focus:border-amber-500 focus:bg-white" />
        </label>
        <div className="mt-2.5 flex items-center gap-2">
          <label className="flex items-center gap-2 text-[12px] font-semibold text-slate-600">
            <input type="color" value={branding.color}
              onChange={(e) => setBranding(normalizeBranding({ ...branding, color: e.target.value }))}
              className="h-9 w-12 cursor-pointer rounded border border-slate-200 bg-white p-0.5" />
            {T("brand.brandColour")}
          </label>
          <label className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[12px] font-bold ${GHOST}`}>
            <Download className="h-4 w-4 rotate-180" />{T("brand.uploadLogo")}
            <input type="file" accept="image/*" className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const reader = new FileReader();
                reader.onload = () => setBranding(normalizeBranding({ ...branding, logoDataUrl: String(reader.result) }));
                reader.readAsDataURL(f);
                e.target.value = "";
              }} />
          </label>
        </div>
        {branding.logoDataUrl && (
          <div className="mt-2 flex items-center gap-2">
            <img src={branding.logoDataUrl} alt={T("brand.logo")} className="h-10 rounded border border-slate-200 bg-white object-contain px-1" />
            <button type="button" onClick={() => setBranding(normalizeBranding({ ...branding, logoDataUrl: null }))}
              className="text-[12px] font-bold text-red-600">{T("brand.removeLogo")}</button>
          </div>
        )}
      </Accordion>
    </div>
  );

  /* ================= side panel: QUOTE / Price ================= */
  const quotePricePanel = (
    <div className="space-y-3">
      <Accordion title={T("quote.estimate")} icon={Receipt} open={acc("pricing")} onToggle={() => toggleAcc("pricing")}>
        <p className="mb-1.5 text-[11px] font-semibold text-slate-500">{T("quote.pricePerUnit")}</p>
        <div className="grid grid-cols-2 gap-2">
          {Object.keys(unitPrices).filter((k) => placements.some((p) => p.type === k)).map((k) => (
            <NumInput key={k} label={`${T("step.units")} · ${k}`} value={unitPrices[k]}
              onApply={(v) => setUnitPrices((s) => ({ ...s, [k]: Math.max(0, v) }))} />
          ))}
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <NumInput label={`${T("quote.pricePerSheet")} · ${T("material.plywood")}`} value={sheetPrices.plywood}
            onApply={(v) => setSheetPrices((s) => ({ ...s, plywood: Math.max(0, v) }))} />
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold text-slate-500">{T("quote.currency")}</span>
            <input dir="ltr" value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase().slice(0, 4))}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-center text-sm font-bold outline-none focus:border-amber-500 focus:bg-white" />
          </label>
          <NumInput label={T("quote.discountPct")} value={discountPct} suffix="%"
            onApply={(v) => setDiscountPct(Math.max(0, Math.min(100, v)))} />
          <NumInput label={T("quote.vatPct")} value={vatPct} suffix="%"
            onApply={(v) => setVatPct(Math.max(0, Math.min(100, v)))} />
        </div>
        <p className="mt-2 text-[11.5px] font-semibold text-slate-500">
          {T("quote.sheetEstimate")}: {price.sheetEstimate} · {T("quote.partCount")}: {price.partCount} ·{" "}
          {T("quote.doorCount")}: {price.doorCount} · {T("quote.drawerCount")}: {price.drawerCount}
        </p>
      </Accordion>

      <p className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-[12px] font-extrabold text-amber-900">{T("audit.oneQuote")} · {branding.companyName}</p>
      <GapQuotePanel lang={L} cabinets={cabinets} currency={currency} setCurrency={setCurrency}
        clientName={clientName} setClientName={setClientName}
        companyName={branding.companyName} internalUnitCost={price.total}
        extraItems={ledQuoteItems(ledRuns)} locked={locked} />
      <ShopDrawingsPanel lang={L} cabinets={cabinets} projectName={project.name}
        clientName={clientName} companyName={branding.companyName} renderUrl={renderUrl} />
    </div>
  );

  /* ================= side panel: MANUFACTURING ================= */
  const validationPanel = (
    <Accordion title={T("validation.title")} icon={Check} open={acc("validation")} onToggle={() => toggleAcc("validation")}>
      {cabinets.length === 0 && (
        <p className="flex gap-1.5 rounded-lg bg-amber-50 px-2 py-1.5 text-[12px] font-semibold text-amber-800">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{T("validation.noUnits")}
        </p>
      )}
      {blockedCabs.length > 0 ? (
        <p className="flex gap-1.5 rounded-lg bg-red-50 px-2 py-1.5 text-[12px] font-bold text-red-700">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {T("make.cncBlockedWarning", { count: blockedCabs.length })}
        </p>
      ) : cabinets.length > 0 && (
        <p className="flex gap-1.5 rounded-lg bg-emerald-50 px-2 py-1.5 text-[12px] font-bold text-emerald-700">
          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />{T("make.noBlocked")}
        </p>
      )}
      <ul className="mt-1.5 space-y-1">
        {playlistWarnings.map((w, i) => (
          <li key={`${w.code}-${i}`} className={`flex gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] font-semibold ${w.severity === "error" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{w.messageEn}
          </li>
        ))}
        {easyWarnings.map((w) => (
          <li key={w.id} className="flex gap-1.5 rounded-lg bg-amber-50 px-2 py-1.5 text-[11.5px] font-semibold text-amber-800">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{L === "ar" ? w.messageAr : w.messageEn}
          </li>
        ))}
      </ul>
      {playlistWarnings.length === 0 && easyWarnings.length === 0 && cabinets.length > 0 && (
        <p className="mt-1 text-[12px] font-semibold text-slate-500">{T("make.readyToCut")} · {T("make.checkBeforeCutting")}</p>
      )}
    </Accordion>
  );
  const makePanel = (
    <div className="space-y-3">
      {makeSub === "cut" && (
        <Accordion title={T("make.cutList")} icon={Scissors} open={acc("cut")} onToggle={() => toggleAcc("cut")}>
          <div className="grid grid-cols-3 gap-2 text-center">
            {[
              { label: T("quote.cabinetCount"), value: cabinets.length },
              { label: T("make.partCount"), value: price.partCount },
              { label: T("make.sheetCount"), value: price.sheetEstimate },
            ].map((s) => (
              <div key={s.label} className="rounded-xl bg-slate-50 px-1 py-2.5">
                <p className="text-lg font-extrabold text-slate-900" dir="ltr">{s.value}</p>
                <p className="truncate text-[10.5px] font-semibold text-slate-500">{s.label}</p>
              </div>
            ))}
          </div>
          <ul className="mt-2.5 max-h-56 space-y-1 overflow-y-auto pe-1">
            {simpleRows.slice(0, 60).map((r, i) => (
              <li key={i} className="flex items-center gap-2 rounded-lg bg-slate-50 px-2 py-1.5 text-[11.5px]">
                <span className="min-w-0 flex-1 truncate font-semibold text-slate-700">{r.cabinetName} · {r.partName}</span>
                <span className="shrink-0 font-bold text-slate-500" dir="ltr">{r.sizeCm} ×{r.quantity}</span>
              </li>
            ))}
          </ul>
          <button type="button" onClick={exportCutCsv}
            className={`mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[12.5px] font-bold ${GHOST}`}>
            <Download className="h-4 w-4" />{T("make.exportCsv")}
          </button>
        </Accordion>
      )}
      {makeSub === "nesting" && (
        <Accordion title={T("make.nesting")} icon={Grid2x2} open={acc("nesting")} onToggle={() => toggleAcc("nesting")}>
          <div className="grid grid-cols-2 gap-2 text-center">
            <div className="rounded-xl bg-slate-50 px-1 py-2.5">
              <p className="text-lg font-extrabold text-slate-900" dir="ltr">{price.sheetEstimate}</p>
              <p className="text-[10.5px] font-semibold text-slate-500">{T("make.sheetCount")}</p>
            </div>
            <div className="rounded-xl bg-slate-50 px-1 py-2.5">
              <p className="text-lg font-extrabold text-slate-900" dir="ltr">{price.partCount}</p>
              <p className="text-[10.5px] font-semibold text-slate-500">{T("make.partCount")}</p>
            </div>
          </div>
          <p className="mt-2 text-[12px] font-semibold text-slate-500" dir="ltr">
            {settings.sheetW}×{settings.sheetH} mm
          </p>
          <button type="button" disabled={blockedCabs.length > 0} title={blockedCabs.length ? T("audit.cncBlockedExport") : ""} onClick={() => onOpenPack?.()}
            className={`mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2.5 text-[13px] font-extrabold ${YELLOW}`}>
            <Package className="h-4 w-4" />{T("make.workshopPack")}
          </button>
        </Accordion>
      )}
      {makeSub === "cnc" && (
        <Accordion title={T("make.cnc")} icon={Factory} open={acc("cnc")} onToggle={() => toggleAcc("cnc")}>
          {blockedCabs.length > 0 ? (
            <div className="rounded-xl bg-red-50 px-3 py-2.5 text-red-700">
              <p className="flex items-center gap-1.5 text-[14px] font-extrabold">
                <AlertTriangle className="h-4 w-4" />{T("make.cncBlocked")}
              </p>
              <p className="mt-1 text-[12px] font-semibold">{T("make.blockedCount", { count: blockedCabs.length })}</p>
              <ul className="mt-1.5 space-y-0.5 text-[11.5px] font-semibold">
                {blockedCabs.slice(0, 8).map((c) => <li key={c.id} className="truncate">· {c.name}</li>)}
              </ul>
            </div>
          ) : (
            <p className="flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2.5 text-[13px] font-extrabold text-emerald-700">
              <Check className="h-4 w-4" />{T("make.readyToCut")}
            </p>
          )}
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <button type="button" disabled={blockedCabs.length > 0} title={blockedCabs.length ? T("audit.cncBlockedExport") : ""} onClick={exportDxfFile}
              className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[12px] font-bold ${GHOST}`}>
              <Download className="h-4 w-4" />{T("make.exportDxfPlan")}
            </button>
            <button type="button" disabled={blockedCabs.length > 0} title={blockedCabs.length ? T("audit.cncBlockedExport") : ""} onClick={exportObjFile}
              className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[12px] font-bold ${GHOST}`}>
              <Download className="h-4 w-4" />{T("make.exportObj")}
            </button>
            <button type="button" disabled={blockedCabs.length > 0} title={blockedCabs.length ? T("audit.cncBlockedExport") : ""} onClick={() => onOpenPack?.()}
              className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[12px] font-extrabold ${YELLOW}`}>
              <Package className="h-4 w-4" />{T("make.workshopPack")}
            </button>
            <button type="button" onClick={() => onOpenAudit?.()}
              className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[12px] font-bold ${auditAlertLevel === "err" ? "border-red-300 bg-red-50 text-red-700" : GHOST}`}>
              <Check className="h-4 w-4" />{T("make.audit")}
            </button>
          </div>
        </Accordion>
      )}
      <ManufacturingGapPanel lang={L} cabinets={cabinets} selected={selected}
        simpleRows={simpleRows} projectName={project.name} settings={settings}
        onSetSettings={onSetSettings} locked={locked} setLocked={setLocked} onToast={onToast} />
      <ShopDrawingsPanel lang={L} cabinets={cabinets} projectName={project.name}
        clientName={clientName} companyName={branding.companyName} renderUrl={renderUrl} />
      {validationPanel}
    </div>
  );

  const sidePanel = step === "room" ? roomPanel
    : step === "units" ? (unitsSub === "layout" ? unitsLayoutPanel : unitsSub === "inside" ? unitsInsidePanel : unitsMaterialsPanel)
    : step === "quote" ? (quoteSub === "render" ? quoteRenderPanel : quotePricePanel)
    : makePanel;

  /* ================= layout ================= */
  const stepGroups: Array<{ id: StepId; key: EasyKey; icon: typeof Home; subs: Array<{ id: string; key: EasyKey; on: boolean; go: () => void }> }> = [
    { id: "room", key: "step.room", icon: Home, subs: [] },
    {
      id: "units", key: "step.units", icon: Boxes,
      subs: [
        { id: "layout", key: "step.layout", on: unitsSub === "layout", go: () => setUnitsSub("layout") },
        { id: "inside", key: "step.inside", on: unitsSub === "inside", go: () => setUnitsSub("inside") },
        { id: "materials", key: "step.materials", on: unitsSub === "materials", go: () => setUnitsSub("materials") },
      ],
    },
    {
      id: "quote", key: "step.quote", icon: Receipt,
      subs: [
        { id: "render", key: "step.render", on: quoteSub === "render", go: () => setQuoteSub("render") },
        { id: "price", key: "step.price", on: quoteSub === "price", go: () => setQuoteSub("price") },
      ],
    },
    {
      id: "manufacturing", key: "step.manufacturing", icon: Factory,
      subs: [
        { id: "cut", key: "make.cutList", on: makeSub === "cut", go: () => setMakeSub("cut") },
        { id: "nesting", key: "make.nesting", on: makeSub === "nesting", go: () => setMakeSub("nesting") },
        { id: "cnc", key: "make.cnc", on: makeSub === "cnc", go: () => setMakeSub("cnc") },
      ],
    },
  ];
  const helpKey: EasyKey = step === "room" ? "step.room.help"
    : step === "units" ? (unitsSub === "layout" ? "step.layout.help" : unitsSub === "inside" ? "step.inside.help" : "step.materials.help")
    : step === "quote" ? (quoteSub === "render" ? "step.render.help" : "step.price.help")
    : "step.manufacturing.help";

  const quickCabinet = quickMenu ? cabinets.find((c) => c.id === quickMenu.id) ?? null : null;
  return (
    <div dir={easyDir(L)} lang={L} data-easy-theme={theme}
      className={`flex h-[100dvh] w-screen flex-col overflow-hidden ${theme === "dark" ? "bg-slate-950 text-slate-100" : "bg-slate-100 text-slate-900"}`}>
      {theme === "dark" && (
        <style>{`
          [data-easy-theme="dark"] aside, [data-easy-theme="dark"] footer,
          [data-easy-theme="dark"] nav { background:#0f172a !important; border-color:#1e293b !important; }
          [data-easy-theme="dark"] aside section, [data-easy-theme="dark"] .bg-white { background:#1e293b !important; border-color:#334155 !important; }
          [data-easy-theme="dark"] .bg-slate-50, [data-easy-theme="dark"] .bg-slate-100 { background:#0f172a !important; }
          [data-easy-theme="dark"] .text-slate-900, [data-easy-theme="dark"] .text-slate-800,
          [data-easy-theme="dark"] .text-slate-700 { color:#f1f5f9 !important; }
          [data-easy-theme="dark"] .text-slate-600, [data-easy-theme="dark"] .text-slate-500 { color:#cbd5e1 !important; }
          [data-easy-theme="dark"] input { color:#f1f5f9; }
        `}</style>
      )}
      {/* top bar */}
      <header className="z-20 flex items-center gap-2 border-b border-slate-800 bg-slate-950 px-3 py-2 text-white">
        <span className="hidden items-center gap-1.5 text-[14px] font-extrabold tracking-tight md:flex">
          <Boxes className="h-6 w-6 text-amber-400" />
          {T("sb.brand")}
          <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10.5px] font-extrabold text-slate-950">Easy · {T("app.easyMode")}</span>
        </span>
        <input value={project.name} aria-label={T("quote.projectName")} placeholder={T("quote.projectName")}
          onChange={(e) => onSetProject({ ...project, name: e.target.value })}
          className="min-w-0 flex-1 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 text-[13px] font-bold outline-none placeholder:text-white/40 focus:border-amber-400 md:max-w-64" />
        <div className="flex shrink-0 overflow-hidden rounded-full border-2 border-amber-400" role="group" aria-label={T("app.language")}>
          <button type="button" onClick={() => setLang("en")}
            className={`px-3.5 py-1.5 text-[13px] font-extrabold transition ${L === "en" ? "bg-amber-400 text-slate-950" : "bg-transparent text-white hover:bg-white/10"}`}>
            EN
          </button>
          <button type="button" onClick={() => setLang("ar")}
            className={`px-3.5 py-1.5 text-[13px] font-extrabold transition ${L === "ar" ? "bg-amber-400 text-slate-950" : "bg-transparent text-white hover:bg-white/10"}`}>
            العربية
          </button>
        </div>
        <button type="button" onClick={() => setMeasureUnit(measureUnit === "cm" ? "mm" : "cm")}
          title={T("gap.measurements")} aria-label={T("gap.measurements")}
          className="rounded-lg border border-white/15 bg-white/10 px-2.5 py-2 text-[12px] font-extrabold transition hover:bg-white/20">
          {measureUnit === "cm" ? T("sb.unitCm") : "mm"}
        </button>
        <button type="button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          title={T(theme === "dark" ? "gap.lightMode" : "gap.darkMode")}
          aria-label={T(theme === "dark" ? "gap.lightMode" : "gap.darkMode")}
          className="rounded-lg border border-white/15 bg-white/10 p-2 transition hover:bg-white/20">
          {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
        <button type="button" onClick={onUndo} disabled={!canUndo} title={T("audit.undoHint")} aria-label={T("app.undo")}
          className="flex items-center gap-1 rounded-lg border-2 border-amber-400/70 bg-white/10 px-2.5 py-2 text-[12px] font-extrabold transition hover:bg-amber-400 hover:text-slate-950 disabled:opacity-35">
          <Undo2 className="h-4 w-4" />{T("app.undo")}
        </button>
        <button type="button" onClick={onRedo} disabled={!canRedo} title={T("audit.redoHint")} aria-label={T("app.redo")}
          className="flex items-center gap-1 rounded-lg border-2 border-amber-400/70 bg-white/10 px-2.5 py-2 text-[12px] font-extrabold transition hover:bg-amber-400 hover:text-slate-950 disabled:opacity-35">
          <Redo2 className="h-4 w-4" />{T("app.redo")}
        </button>
        <button type="button" onClick={() => setSettingsOpen(true)} title={T("audit.settings")}
          className="flex items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2.5 py-2 text-[12px] font-extrabold transition hover:bg-white/20">
          ⚙ {T("audit.settings")}
        </button>
        {onOpenProjectFile && (
          <button type="button" onClick={onOpenProjectFile} title={T("app.openProject")}
            className="hidden items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-2.5 py-2 text-[12px] font-bold transition hover:bg-white/20 sm:flex">
            <FolderOpen className="h-4 w-4" />{T("app.openProject")}
          </button>
        )}
        <button type="button" onClick={() => (onSaveProject ? onSaveProject() : onToast(T("app.saved"), "ok"))}
          className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[12.5px] font-extrabold ${YELLOW}`}>
          <Save className="h-4 w-4" />{T("app.save")}
        </button>
        <button type="button" onClick={onSwitchToPro}
          className="hidden rounded-lg border border-white/15 bg-white/10 px-2.5 py-2 text-[12px] font-bold transition hover:bg-white/20 lg:block">
          {T("app.proWorkshop")}
        </button>
      </header>

      {/* project tabs (Khazana: مشروع 1 +) */}
      <div className="z-20 flex items-center gap-1.5 border-b border-slate-800 bg-slate-900 px-3 py-1.5 text-white" aria-label={T("audit.projectTabs")}>
        <span className="text-[11px] font-extrabold text-amber-300">{T("audit.projectTabs")}:</span>
        <span className="max-w-56 truncate rounded-t-lg bg-amber-400 px-3 py-1 text-[12px] font-extrabold text-slate-950">{project.name || "1"}</span>
        <button type="button" onClick={() => onOpenProjectFile?.()} className="rounded-lg border border-white/20 px-2 py-1 text-[12px] font-bold hover:bg-white/10">+ {T("audit.newProject")}</button>
        <span className="ms-auto hidden text-[11px] font-semibold text-white/60 sm:block">{T("audit.multiSelect")}: {multiIds.length} · {T(bwMode ? "audit.bw" : "audit.color")}</span>
      </div>
      {/* grouped steps */}
      <nav className="z-20 border-b border-slate-200 bg-white px-3 py-2">
        <div className="flex items-stretch gap-1.5">
          {stepGroups.map((g, gi) => {
            const Icon = g.icon;
            const on = step === g.id;
            return (
              <div key={g.id} className="flex min-w-0 flex-1 items-stretch gap-1.5">
                <button type="button" onClick={() => setStep(g.id)}
                  className={`flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl border px-1 py-1.5 transition ${on ? "border-amber-500 bg-amber-400 text-slate-950" : "border-slate-200 bg-slate-50 text-slate-600 hover:border-amber-300"}`}>
                  <span className="flex items-center gap-1.5 text-[13px] font-extrabold">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{gi + 1}. {T(g.key)}</span>
                    {g.id === "manufacturing" && blockedCabs.length > 0 && (
                      <span className="rounded-full bg-red-600 px-1.5 text-[10px] font-extrabold text-white" dir="ltr">
                        {blockedCabs.length}
                      </span>
                    )}
                  </span>
                  {g.subs.length > 0 && (
                    <span className="flex max-w-full flex-wrap justify-center gap-1" onClick={(e) => e.stopPropagation()}>
                      {g.subs.map((s) => (
                        <span key={s.id} role="button" tabIndex={0}
                          onClick={() => { setStep(g.id); s.go(); }}
                          onKeyDown={(e) => { if (e.key === "Enter") { setStep(g.id); s.go(); } }}
                          className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${on && s.on ? "bg-slate-950 text-amber-300" : on ? "bg-white/60 text-slate-800" : "bg-white text-slate-500 border border-slate-200"}`}>
                          {T(s.key)}
                        </span>
                      ))}
                    </span>
                  )}
                </button>
                {gi < stepGroups.length - 1 && (
                  <span className="hidden items-center text-slate-300 sm:flex" aria-hidden>
                    {L === "ar" ? "◀" : "▶"}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <p className="mt-1 truncate text-center text-[11.5px] font-semibold text-slate-500">{T(helpKey)}</p>
      </nav>

      {/* centre 3D + side panel (panel first: right in Arabic RTL, mirrored in English) */}
      <div className="flex min-h-0 flex-1">
        <aside className="w-[340px] shrink-0 overflow-y-auto border-e border-slate-200 bg-slate-50 p-3 max-lg:w-[300px] max-md:hidden">
          <SettingsSearchBox lang={L} onJump={jumpToSetting} />
          {sidePanel}
        </aside>

        <main className="relative min-w-0 flex-1 bg-[#e8ecf1]"
          onContextMenu={(e) => {
            if (selected) { e.preventDefault(); openQuickMenu(selected.id, e.clientX, e.clientY); }
          }}>
          <ThreeCanvas
            cabinets={cabinets.filter((c) => !c.name.includes(" [hidden]"))}
            settings={settings}
            room={room}
            spacing={0}
            followLayout
            showDims={false}
            doorsOpen={doorsOpen}
            drawersOpen={drawersOpen}
            explodeAmount={explode}
            constructionColorMode={layerFilter === 0 && layerSeparate === 0}
            easyGridLayers={easyGridState}
            frontsHidden={frontsHidden}
            selectedCabinetId={selected?.id ?? null}
            lightingMood={room.showroomLighting ?? "daylight"}
            floorMaterial={room.showroomFloor ?? "oak"}
            showGrid={room.showroomGrid ?? false}
            autoOrbit={videoOrbit}
            onReady={(v) => {
              viewerRef.current = v;
              window.requestAnimationFrame(() => v.setView("iso"));
            }}
            onCabinetClick={(cab) => { if (cab) pickCabinet(cab.id.split("#")[0]); }}
            className="absolute inset-0 h-full w-full"
          />

          {/* view chips */}
          <div className="absolute start-3 top-3 z-10 flex flex-wrap gap-1.5">
            {([
              ["iso", "view.iso"], ["front", "view.front"], ["top", "view.top"], ["bottom", "view.bottom"],
            ] as Array<[CameraView, EasyKey]>).map(([v, key]) => (
              <button key={v} type="button" onClick={() => setView(v)}
                className={`rounded-full border px-3 py-1.5 text-[12px] font-bold shadow-sm transition ${cameraView === v ? "border-amber-500 bg-amber-400 text-slate-950" : "border-slate-200 bg-white/92 text-slate-700 hover:bg-white"}`}>
                {T(key)}
              </button>
            ))}
            <button type="button" onClick={() => setFrontsHidden((v) => !v)}
              className={`flex items-center gap-1 rounded-full border px-3 py-1.5 text-[12px] font-bold shadow-sm transition ${frontsHidden ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white/92 text-slate-700 hover:bg-white"}`}>
              {frontsHidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              {T(frontsHidden ? "view.showFronts" : "view.hideFronts")}
            </button>
            <button type="button"
              onClick={() => setMeasureMode(measureMode === "off" ? "selected" : measureMode === "selected" ? "all" : "off")}
              title={T("gap.measurements")}
              className={`flex items-center gap-1 rounded-full border px-3 py-1.5 text-[12px] font-bold shadow-sm transition ${measureMode !== "off" ? "border-amber-500 bg-amber-400 text-slate-950" : "border-slate-200 bg-white/92 text-slate-700 hover:bg-white"}`}>
              <Ruler className="h-3.5 w-3.5" />
              {T(measureMode === "off" ? "gap.measureOff" : measureMode === "selected" ? "gap.measureSelected" : "gap.measureAll")}
              {" "}<span dir="ltr">{measureUnit}</span>
            </button>
          </div>
          <MeasurementsOverlay lang={L} cabinets={cabinets} selectedId={selected?.id ?? null}
            mode={measureMode} unit={measureUnit} />

          {/* floating black toolbar for the selected unit */}
          {selected && step === "units" && (
            <div className="absolute bottom-4 left-1/2 z-10 flex max-w-[96%] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-2xl bg-slate-950/95 p-1.5 text-white shadow-2xl">
              <span className="max-w-36 truncate px-2 text-[11.5px] font-bold text-amber-300">{selected.name}</span>
              <button type="button" onClick={startSwap}
                className={`flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-bold transition ${swapSourceId ? "bg-amber-400 text-slate-950" : "hover:bg-white/15"}`}>
                <ArrowLeftRight className="h-3.5 w-3.5" />{T("action.swap")}
              </button>
              <button type="button" onClick={duplicateSelected}
                className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-bold transition hover:bg-white/15">
                <Copy className="h-3.5 w-3.5" />{T("action.duplicate")}
              </button>
              <button type="button" onClick={() => setEditOpen(true)}
                className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-bold transition hover:bg-white/15">
                <Pencil className="h-3.5 w-3.5" />{T("action.edit")}
              </button>
              <button type="button" onClick={deleteSelected}
                className="flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-bold text-red-300 transition hover:bg-red-500/25">
                <Trash2 className="h-3.5 w-3.5" />{T("action.delete")}
              </button>
              {([
                [T(selected && isHiddenCab(selected) ? "audit.showUnit" : "audit.hideUnit"), toggleHideSelected],
                [T("audit.move"), moveSelected], [T("audit.rotate"), rotateSelected],
                [T("audit.repeat"), repeatSelected], [T("audit.mirror"), mirrorSelected],
                [T("audit.replace"), () => { setStep("units"); setUnitsSub("layout"); showHint(T("audit.replace")); }],
                [T("audit.copy"), copySelected], [T("audit.paste"), pasteClipboard],
              ] as Array<[string, () => void]>).map(([label, fn]) => (
                <button key={label} type="button" onClick={fn} disabled={label === T("audit.paste") && !clipboard}
                  className="rounded-full px-2 py-1.5 text-[11.5px] font-bold transition hover:bg-white/15 disabled:opacity-35">{label}</button>
              ))}
              <button type="button" title={T("hint.rightClickMenu")}
                onClick={(e) => openQuickMenu(selected.id, e.clientX - 140, Math.max(70, e.clientY - 540))}
                className="flex items-center gap-1 rounded-full bg-amber-400 px-2.5 py-1.5 text-[12px] font-extrabold text-slate-950 transition hover:bg-amber-300">
                <MoreHorizontal className="h-3.5 w-3.5" />{T("gap.more")}
              </button>
            </div>
          )}

          {hint && (
            <div className="absolute bottom-16 left-1/2 z-10 -translate-x-1/2 rounded-full bg-slate-900 px-4 py-2 text-[12.5px] font-bold text-white shadow-xl">
              {hint}
            </div>
          )}
          {cabinets.length === 0 && (
            <div className="pointer-events-none absolute inset-x-0 top-16 z-[5] flex justify-center px-4">
              <p className="rounded-2xl bg-white/90 px-4 py-2.5 text-center text-[13px] font-bold text-slate-700 shadow">
                {T("hint.layoutFirst")}
              </p>
            </div>
          )}
        </main>
      </div>

      {/* mobile panel (below 3D) */}
      <div className="max-h-[38dvh] overflow-y-auto border-t border-slate-200 bg-slate-50 p-3 md:hidden">
        <SettingsSearchBox lang={L} onJump={jumpToSetting} />
        {sidePanel}
      </div>

      {/* bottom unit strip + dimension chain */}
      <footer className="z-20 border-t border-slate-200 bg-white px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-[11px] font-extrabold text-slate-500">
            {T("validation.unitsCount", { count: cabinets.length })}
          </span>
          <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto pb-0.5">
            {cabinets.map((c) => (
              <button key={c.id} type="button" onClick={(e) => { if (e.shiftKey) { setMultiIds((m) => m.includes(c.id) ? m.filter((x) => x !== c.id) : [...m, c.id]); } else pickCabinet(c.id); }}
                onContextMenu={(e) => { e.preventDefault(); openQuickMenu(c.id, e.clientX, e.clientY - 480); }}
                title={T("hint.rightClickMenu")}
                className={`shrink-0 rounded-lg border px-2 py-1 text-[11px] font-bold transition ${(selected?.id === c.id || multiIds.includes(c.id)) ? "border-amber-500 bg-amber-400 text-slate-950" : swapSourceId === c.id ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-slate-50 text-slate-600 hover:border-amber-300"}`}>
                <span className="block max-w-28 truncate">{c.name}</span>
                <span className="block text-[10px] opacity-70" dir="ltr">{formatMeasure(c.width, measureUnit)}×{formatMeasure(c.height, measureUnit)}</span>
              </button>
            ))}
          </div>
          <button type="button" onClick={goBack} disabled={step === "room"}
            className={`shrink-0 rounded-lg border px-3 py-2 text-[12.5px] font-bold disabled:opacity-35 ${GHOST}`}>
            {T("nav.back")}
          </button>
          <button type="button" onClick={goNext} disabled={isLast}
            className={`shrink-0 rounded-lg border px-5 py-2 text-[13px] font-extrabold disabled:opacity-40 ${YELLOW}`}>
            {isLast ? T("nav.finish") : `${T("nav.next")} ${L === "ar" ? "◀" : "▶"}`}
          </button>
        </div>
        {chain.segments.length > 0 && (
          <div className="mt-1.5 flex items-center gap-0 overflow-x-auto" dir="ltr" aria-label={T("measure.title")}>
            {chain.segments.map((s, i) => (
              <span key={i}
                className={`shrink-0 border-y border-s px-1 py-0.5 text-center text-[10px] font-bold ${s.kind === "gap" ? "border-dashed border-slate-300 bg-slate-50 text-slate-400" : "border-slate-300 bg-amber-50 text-slate-700"} ${i === chain.segments.length - 1 ? "border-e" : ""}`}
                style={{ minWidth: Math.max(34, Math.min(150, s.lengthMm / 12)) }}>
                {formatMeasure(s.lengthMm, measureUnit)}
              </span>
            ))}
            <span className="shrink-0 px-2 text-[10.5px] font-extrabold text-slate-500">
              = {formatMeasure(chain.totalMm, measureUnit)}
            </span>
          </div>
        )}
      </footer>

      {spaceOpen && (
        <SpaceBuilderDialog lang={L} settings={settings}
          existingIds={cabinets.map((c) => c.id)}
          initialWallMm={roomDims.width} ceilingMm={roomDims.height}
          onClose={() => setSpaceOpen(false)} onGenerate={generateSpace} />
      )}
      {drawOpen && (
        <DrawUnitLinesDialog lang={L} settings={settings}
          existingIds={cabinets.map((c) => c.id)}
          onClose={() => setDrawOpen(false)} onAdd={addDrawnCabinet} />
      )}
      {quickMenu && quickCabinet && (
        <UnitQuickMenu lang={L} cabinet={quickCabinet} cabinets={cabinets}
          x={quickMenu.x} y={quickMenu.y}
          onSetCabinets={onSetCabinets} onClose={() => setQuickMenu(null)}
          onToast={onToast} onBuildReplacement={buildReplacement}
          doorsOpen={doorsOpen} setDoorsOpen={setDoorsOpen}
          onEditDimensions={() => setEditOpen(true)} ceilingMm={roomDims.height} />
      )}
      {settingsOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/55 p-4">
          <div className="max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl">
            <div className="mb-3 flex items-center gap-2">
              <h2 className="flex-1 text-[16px] font-extrabold">⚙ {T("audit.settings")}</h2>
              <button type="button" aria-label={T("app.close")} onClick={() => setSettingsOpen(false)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
            </div>
            <SettingsSearchBox lang={L} onJump={(id) => { setSettingsOpen(false); jumpToSetting(id); }} />
            <div className="mt-2 grid grid-cols-2 gap-2">
              {([
                ["audit.settingsGeneral", () => {}], ["audit.settingsPrices", () => { setStep("quote"); setQuoteSub("price"); }],
                ["audit.settingsBoards", () => { setStep("manufacturing"); setMakeSub("nesting"); }],
                ["audit.settingsDefaults", () => { setStep("units"); setUnitsSub("inside"); }],
                ["audit.settingsLegs", () => { setStep("units"); setUnitsSub("materials"); }],
                ["audit.settingsDrilling", () => { setStep("manufacturing"); setMakeSub("cnc"); }],
                ["audit.settingsCutting", () => { setStep("manufacturing"); setMakeSub("cut"); }],
                ["audit.settingsCnc", () => { setStep("manufacturing"); setMakeSub("cnc"); }],
                ["audit.settingsCompany", () => { setStep("quote"); setQuoteSub("render"); }],
              ] as Array<[EasyKey, () => void]>).map(([k, fn]) => (
                <button key={k} type="button" onClick={() => { fn(); setSettingsOpen(false); }}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-start text-[13px] font-extrabold text-slate-800 hover:border-amber-400 hover:bg-amber-50">{T(k)}</button>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Chip on={L === "ar"} onClick={() => setLang("ar")}>العربية</Chip>
              <Chip on={L === "en"} onClick={() => setLang("en")}>EN</Chip>
              <Chip on={measureUnit === "cm"} onClick={() => setMeasureUnit("cm")}>cm</Chip>
              <Chip on={measureUnit === "mm"} onClick={() => setMeasureUnit("mm")}>mm</Chip>
              <Chip on={theme === "dark"} onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{T("gap.darkMode")}</Chip>
            </div>
            <p className="mt-3 text-[12px] font-semibold text-slate-500">{T("audit.undoHint")} · {T("audit.redoHint")}</p>
          </div>
        </div>
      )}
      {editOpen && selected && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/55 p-4">
          <div className="max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl">
            <div className="mb-3 flex items-center gap-2">
              <Pencil className="h-5 w-5 text-amber-600" />
              <h2 className="min-w-0 flex-1 truncate text-[15px] font-extrabold">{T("action.edit")} · {selected.name}</h2>
              <button type="button" aria-label={T("app.close")} onClick={() => setEditOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
            </div>
            <label className="mb-2.5 block">
              <span className="mb-1 block text-[11px] font-semibold text-slate-500">{T("inspector.unitName")}</span>
              <input value={selected.name}
                onChange={(e) => updateSelected((c) => ({ ...c, name: e.target.value }))}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[13px] font-semibold outline-none focus:border-amber-500 focus:bg-white" />
            </label>
            <div className="grid grid-cols-3 gap-2">
              <CmInput label={T("inspector.width")} mm={selected.width} minMm={200} maxMm={3000}
                onApply={(mm) => updateSelected((c) => ({ ...c, width: mm }))} />
              <CmInput label={T("inspector.height")} mm={selected.height} minMm={200} maxMm={3000}
                onApply={(mm) => updateSelected((c) => ({ ...c, height: mm }))} />
              <CmInput label={T("inspector.carcassDepth")} mm={selected.depth} minMm={150} maxMm={1000}
                onApply={(mm) => updateSelected((c) => ({ ...c, depth: mm }))} />
            </div>
            <p className="mt-2.5 rounded-lg bg-teal-50 px-2.5 py-1.5 text-[12px] font-bold text-teal-900">
              {easyInsideText(selected)}
            </p>
            <button type="button" onClick={() => setEditOpen(false)}
              className={`mt-3 w-full rounded-lg border px-3 py-2.5 text-[13px] font-extrabold ${YELLOW}`}>
              {T("app.done")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
