/**
 * Easy Mode wizard panel — one decision per step, big buttons, easy
 * English (+ Arabic when the app language is Arabic).
 *
 *   1 ROOM → 2 LAYOUT → 3 UNITS → 4 INSIDE → 5 MATERIALS → 6 RENDER →
 *   7 PRICE / EXPORT
 *
 * This panel is only the left dock. The centre 3D, the classic dock
 * ("More tools / Classic"), 3D GRID and BUILD LAYERS all stay in
 * EasyModeWorkspace; every action here calls the workspace's existing
 * handlers, so nothing is a separate demo model.
 */
import { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BedDouble,
  Camera,
  ChefHat,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  Layers,
  Package,
  Plus,
  Printer,
  RotateCw,
  Save,
  ShieldCheck,
  Shirt,
  Trash2,
  Tv,
  UtensilsCrossed,
  Wrench,
} from "lucide-react";
import type { Cabinet, ShowroomFloorMaterial } from "../../types";
import type { CatalogPreviewKind } from "../../lib/catalog";
import type { EasyCabinetChoice, EasyPriceBreakdown, ShowroomFloorOption } from "../../lib/easyMode";
import {
  EASY_INSIDE_PRESETS,
  EASY_ROOM_TYPES,
  EASY_WIZARD_STEP_GROUPS,
  EASY_MATERIAL_ROLES,
  EASY_MATERIAL_SWATCHES,
  EASY_UNIT_GROUPS,
  EASY_WIZARD_STEPS,
  easyUnitsInGroup,
  easyWizardQuote,
  layoutsForRoomType,
  type EasyInsidePresetId,
  type EasyLayoutPreset,
  type EasyLayoutPresetId,
  type EasyMaterialRoleId,
  type EasyMaterialScope,
  type EasyMaterialSwatch,
  type EasyRoomTypeId,
  type EasyScene,
  type DrawUnitSpec,
  type EasyUnitGroupId,
  type EasyWizardStepId,
} from "../../lib/easyWizard";
import { CatalogThumb } from "../CatalogThumb";
import { DrawUnitModal } from "./DrawUnitModal";

export type EasyWizardOpeningKind = "window" | "door" | "column" | "tv";
export type EasyWizardView = "front" | "top" | "iso" | "bottom";

export interface EasyWizardPanelProps {
  step: EasyWizardStepId;
  onStep: (step: EasyWizardStepId) => void;
  isAr: boolean;
  isDramatic: boolean;
  onShowClassic: () => void;

  /* 1 ROOM */
  roomDims: { width: number; depth: number; height: number };
  onResizeRoom: (dim: "width" | "depth" | "height", mm: number) => void;
  floorMaterial: ShowroomFloorMaterial;
  floorOptions: ShowroomFloorOption[];
  onFloor: (floor: ShowroomFloorMaterial) => void;
  showWalls: boolean;
  onToggleWalls: () => void;
  corniceOn: boolean;
  onToggleCornice: () => void;
  openings: Array<{ id: string; label: string }>;
  onAddOpening: (kind: EasyWizardOpeningKind) => void;
  onRemoveOpening: (id: string) => void;

  /* 2 LAYOUT */
  cabinetCount: number;
  onApplyLayout: (presetId: EasyLayoutPresetId, mode: "add" | "replace") => void;

  /* 3 UNITS */
  choices: EasyCabinetChoice[];
  selectedCab: Cabinet | null;
  onAddUnit: (presetId: string) => void;
  onResizeSelected: (key: "width" | "height" | "depth", mm: number) => void;
  onMoveSelected: (dxMm: number, dzMm: number) => void;
  onRotateSelected: () => void;
  onStartSwap: () => void;
  swapSourceId: string | null;
  onDrawUnit: (spec: DrawUnitSpec) => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  gridOn: boolean;
  onOpenGrid: () => void;
  onOpenBuilder: () => void;

  /* 4 INSIDE */
  insideText: string;
  shelfCount: number;
  drawerCount: number;
  onApplyInside: (presetId: EasyInsidePresetId) => void;
  onBumpShelves: (delta: number) => void;
  onAddDrawer: () => void;
  onRemoveLastDrawer: () => void;
  frontsHidden: boolean;
  onToggleFronts: () => void;
  doorsOpen: boolean;
  drawersOpen: boolean;
  onToggleDoors: () => void;
  onToggleDrawers: () => void;
  explodeAmount: number;
  onExplode: (amount: number) => void;
  onPatchSelected: (patch: Partial<Cabinet>) => void;
  onApplyHandleStyle: (style: "bar" | "knob" | "rail" | "none") => void;

  /* 5 MATERIALS */
  materialScope: EasyMaterialScope;
  onMaterialScope: (scope: EasyMaterialScope) => void;
  onApplyMaterial: (role: EasyMaterialRoleId, swatch: EasyMaterialSwatch) => void;

  /* 6 RENDER */
  renderBusy: boolean;
  renderProgress: number;
  renderLabel: string;
  onRender: () => void;
  onSavePng: () => void;
  onView: (view: EasyWizardView) => void;
  scenes: EasyScene[];
  activeSceneId: string | null;
  onApplyScene: (scene: EasyScene) => void;
  onAddScene: () => void;
  onRecordVideo: (opts: {
    transition: "orbit" | "still";
    doors: "sequence" | "all" | "none";
    background: "daylight" | "evening";
    durationSec: number;
  }) => Promise<{ url: string; mime: string } | null>;

  /* 7 PRICE / EXPORT */
  cabinets: Cabinet[];
  price: EasyPriceBreakdown;
  auditAlertLevel: "ok" | "warn" | "err";
  onCutList: () => void;
  onPdf: () => void;
  onOpenPack?: () => void;
  onOpenAudit?: () => void;
  onSaveProject: () => void;
}

const EXTRA_PREVIEWS: Record<string, CatalogPreviewKind> = {
  "wall-open": "wall-open",
  "wall-top-lift": "wall-top",
  "media-floating-console": "media-console",
  "base-cooktop": "drawers-3",
  "tall-oven-microwave": "tall-oven",
  "tall-fridge": "tall-fridge",
};

function CmField({
  label,
  mm,
  minCm,
  maxCm,
  onCommit,
  dramatic,
}: {
  label: string;
  mm: number;
  minCm: number;
  maxCm: number;
  onCommit: (mm: number) => void;
  dramatic: boolean;
}) {
  const cm = Math.round(mm / 10);
  const [text, setText] = useState(String(cm));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(String(cm));
  }, [cm, focused]);
  const commit = (raw: string) => {
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) {
      setText(String(cm));
      return;
    }
    const clamped = Math.max(minCm, Math.min(maxCm, Math.round(value)));
    setText(String(clamped));
    onCommit(clamped * 10);
  };
  const btn = dramatic
    ? "bg-white/8 hover:bg-white/15 text-slate-100 border-white/15"
    : "bg-slate-900/5 hover:bg-slate-900/10 text-slate-800 border-slate-900/15";
  return (
    <div className="flex items-center gap-2">
      <span className="w-24 shrink-0 text-sm font-semibold">{label}</span>
      <button
        type="button"
        aria-label={`${label} minus 10 cm`}
        onClick={() => commit(String(cm - 10))}
        className={`h-11 w-11 shrink-0 rounded-xl border text-lg font-bold cursor-pointer ${btn}`}
      >
        −
      </button>
      <label className="relative min-w-0 flex-1">
        <input
          type="number"
          inputMode="numeric"
          aria-label={`${label} in centimetres`}
          value={text}
          min={minCm}
          max={maxCm}
          onFocus={() => setFocused(true)}
          onChange={(e) => setText(e.target.value)}
          onBlur={(e) => {
            setFocused(false);
            commit(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
          className={`h-11 w-full rounded-xl border bg-transparent px-3 pe-10 text-center text-lg font-bold tabular-nums outline-none focus:ring-2 focus:ring-emerald-500 ${
            dramatic ? "border-white/20" : "border-slate-900/20"
          }`}
        />
        <span className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-xs font-semibold opacity-60">
          cm
        </span>
      </label>
      <button
        type="button"
        aria-label={`${label} plus 10 cm`}
        onClick={() => commit(String(cm + 10))}
        className={`h-11 w-11 shrink-0 rounded-xl border text-lg font-bold cursor-pointer ${btn}`}
      >
        +
      </button>
    </div>
  );
}

function LayoutThumb({ preset }: { preset: EasyLayoutPreset }) {
  const tones = { unit: "#a9743f", tall: "#7c5a36", island: "#c98a5e", tv: "#1f2937" } as const;
  return (
    <svg viewBox="0 0 100 84" className="h-20 w-full" role="img" aria-label={preset.labelEn}>
      <rect x="2" y="2" width="96" height="80" rx="6" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      {preset.thumb.map((b, i) => (
        <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} rx="3" fill={tones[b.tone]} />
      ))}
    </svg>
  );
}

export function EasyWizardPanel(props: EasyWizardPanelProps) {
  const { step, onStep, isAr, isDramatic } = props;
  const [pendingLayout, setPendingLayout] = useState<EasyLayoutPresetId | null>(null);
  const [unitGroup, setUnitGroup] = useState<EasyUnitGroupId>("bottom");
  const [materialRole, setMaterialRole] = useState<EasyMaterialRoleId>("fronts");
  const [roomType, setRoomType] = useState<EasyRoomTypeId>("kitchen");
  const [drawOpen, setDrawOpen] = useState(false);
  const [videoBusy, setVideoBusy] = useState(false);
  const [videoResult, setVideoResult] = useState<{ url: string; mime: string } | null>(null);
  const [videoTransition, setVideoTransition] = useState<"orbit" | "still">("orbit");
  const [videoDoors, setVideoDoors] = useState<"sequence" | "all" | "none">("sequence");
  const [videoBg, setVideoBg] = useState<"daylight" | "evening">("daylight");
  const [videoSecs, setVideoSecs] = useState(4);
  const [brand, setBrand] = useState<{ company: string; color: string }>(() => {
    try {
      const raw = localStorage.getItem("easy-wizard-brand");
      if (raw) return JSON.parse(raw) as { company: string; color: string };
    } catch { /* storage unavailable */ }
    return { company: "", color: "#f59e0b" };
  });
  const updateBrand = (next: { company: string; color: string }) => {
    setBrand(next);
    try { localStorage.setItem("easy-wizard-brand", JSON.stringify(next)); } catch { /* ignore */ }
  };

  const stepIndex = EASY_WIZARD_STEPS.findIndex((s) => s.id === step);
  const current = EASY_WIZARD_STEPS[stepIndex] ?? EASY_WIZARD_STEPS[0];
  const go = (index: number) => {
    const next = EASY_WIZARD_STEPS[Math.max(0, Math.min(EASY_WIZARD_STEPS.length - 1, index))];
    if (next) onStep(next.id);
  };

  const subtle = isDramatic ? "text-slate-400" : "text-slate-500";
  const divider = isDramatic ? "border-white/10" : "border-slate-900/10";
  const card = isDramatic
    ? "bg-white/6 hover:bg-white/12 text-slate-100 border-white/12"
    : "bg-white/70 hover:bg-white text-slate-900 border-slate-900/12";
  const chipIdle = isDramatic
    ? "bg-white/6 hover:bg-white/12 text-slate-200 border-white/12"
    : "bg-slate-900/4 hover:bg-slate-900/8 text-slate-700 border-slate-900/12";
  const chipActive = "bg-amber-400 text-slate-950 border-amber-300";
  const bigBtn = `flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-bold cursor-pointer ${chipIdle}`;
  const primaryBtn =
    "flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-3 py-2.5 text-sm font-black text-slate-950 cursor-pointer hover:bg-amber-300 disabled:opacity-50";

  const quote = easyWizardQuote(props.cabinets, props.price);
  const selected = props.selectedCab;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Stepper */}
      <div className={`border-b px-2.5 py-2 ${divider}`}>
        <div className="mb-1 grid gap-1" style={{ gridTemplateColumns: "repeat(8, minmax(0, 1fr))" }} aria-hidden="true">
          {EASY_WIZARD_STEP_GROUPS.map((g) => {
            const active =
              g.id === "manufacturing" ? step === "price"
              : g.id === "render-quote" ? step === "render"
              : g.stepIds.includes(step);
            return (
              <span
                key={g.id}
                style={{ gridColumn: `span ${g.stepIds.length}` }}
                className={`min-w-0 truncate text-center text-[8.5px] font-black uppercase tracking-wide ${active ? "text-amber-600 dark:text-amber-400" : subtle}`}
                title={isAr ? g.labelAr : g.labelEn}
              >
                {isAr ? g.labelAr : g.labelEn}
              </span>
            );
          })}
        </div>
        <ol className="grid grid-cols-7 gap-1 pb-1" aria-label={isAr ? "خطوات التصميم" : "Design steps"}>
          {EASY_WIZARD_STEPS.map((s) => {
            const active = s.id === step;
            const done = s.n < current.n;
            return (
              <li key={s.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => onStep(s.id)}
                  aria-current={active ? "step" : undefined}
                  className={`flex min-h-11 w-full flex-col items-center justify-center rounded-xl border px-0.5 py-1 cursor-pointer ${
                    active ? chipActive : done ? "border-emerald-500/60 text-emerald-600 dark:text-emerald-400" : chipIdle
                  }`}
                >
                  <span className="text-sm font-black leading-none">{done ? "✓" : s.n}</span>
                  <span className="mt-0.5 max-w-full truncate text-[8px] font-bold leading-none">
                    {isAr ? s.labelAr : s.labelEn}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        <p className={`px-1 pt-1 text-[13px] font-semibold leading-snug ${subtle}`}>
          {current.n}. {isAr ? current.helpAr : current.helpEn}
        </p>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3.5 py-3">
        {step === "room" && (
          <>
            <div className="space-y-2.5">
              <CmField label={isAr ? "العرض" : "Width"} mm={props.roomDims.width} minCm={180} maxCm={900}
                onCommit={(mm) => props.onResizeRoom("width", mm)} dramatic={isDramatic} />
              <CmField label={isAr ? "العمق" : "Depth"} mm={props.roomDims.depth} minCm={160} maxCm={800}
                onCommit={(mm) => props.onResizeRoom("depth", mm)} dramatic={isDramatic} />
              <CmField label={isAr ? "الارتفاع" : "Height"} mm={props.roomDims.height} minCm={220} maxCm={360}
                onCommit={(mm) => props.onResizeRoom("height", mm)} dramatic={isDramatic} />
              <p className={`text-xs leading-snug ${subtle}`}>
                {isAr
                  ? "مقاس الغرفة بالسنتيمتر. التخطيط في الخطوة التالية يناسب هذا العرض تلقائيًا."
                  : "Room size in centimetres. The layout in the next step fits this width automatically."}
              </p>
            </div>

            <div className={`space-y-2 border-t pt-3 ${divider}`}>
              <h3 className="text-sm font-bold">{isAr ? "الأرضية" : "Floor"}</h3>
              <div className="grid grid-cols-4 gap-2">
                {props.floorOptions.map((fl) => (
                  <button
                    key={fl.id}
                    type="button"
                    onClick={() => props.onFloor(fl.id)}
                    aria-pressed={props.floorMaterial === fl.id}
                    className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl border p-1.5 cursor-pointer ${
                      props.floorMaterial === fl.id ? "border-emerald-500 ring-2 ring-emerald-500/40" : divider
                    }`}
                  >
                    <span className="h-6 w-full rounded-md border border-black/15" style={{ backgroundColor: fl.swatch }} />
                    <span className="text-[10px] font-semibold leading-none">{fl.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className={`space-y-2 border-t pt-3 ${divider}`}>
              <h3 className="text-sm font-bold">{isAr ? "السقف والجدران" : "Ceiling & walls"}</h3>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={props.onToggleWalls} aria-pressed={props.showWalls}
                  className={`min-h-12 rounded-xl border px-2 text-sm font-bold cursor-pointer ${props.showWalls ? chipActive : chipIdle}`}>
                  {isAr ? "الجدران" : "Walls"} {props.showWalls ? "✓" : ""}
                </button>
                <button type="button" onClick={props.onToggleCornice} aria-pressed={props.corniceOn}
                  className={`min-h-12 rounded-xl border px-2 text-sm font-bold cursor-pointer ${props.corniceOn ? chipActive : chipIdle}`}>
                  {isAr ? "كورنيش السقف" : "Ceiling cornice"} {props.corniceOn ? "✓" : ""}
                </button>
              </div>
            </div>

            <div className={`space-y-2 border-t pt-3 ${divider}`}>
              <h3 className="text-sm font-bold">{isAr ? "إضافة إلى الغرفة" : "Add to the room"}</h3>
              <div className="grid grid-cols-4 gap-2">
                {(
                  [
                    ["window", isAr ? "نافذة" : "Window"],
                    ["door", isAr ? "باب" : "Door"],
                    ["column", isAr ? "عمود" : "Column"],
                    ["tv", isAr ? "تلفاز" : "TV"],
                  ] as Array<[EasyWizardOpeningKind, string]>
                ).map(([kind, label]) => (
                  <button key={kind} type="button" onClick={() => props.onAddOpening(kind)}
                    className={`flex min-h-12 items-center justify-center gap-1 rounded-xl border px-1 text-[13px] font-bold cursor-pointer ${chipIdle}`}>
                    <Plus className="h-4 w-4" /> {label}
                  </button>
                ))}
              </div>
              {props.openings.length > 0 && (
                <div className="space-y-1.5">
                  {props.openings.map((op) => (
                    <div key={op.id} className={`flex items-center justify-between rounded-xl border px-3 py-2 text-sm ${divider}`}>
                      <span className="font-semibold">{op.label}</span>
                      <button type="button" onClick={() => props.onRemoveOpening(op.id)}
                        aria-label={`Remove ${op.label}`} className="text-rose-500 cursor-pointer">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <p className={`text-xs leading-snug ${subtle}`}>
                {isAr
                  ? "النافذة والباب فتحات حقيقية في الجدار. العمود والتلفاز عناصر عرض فقط."
                  : "Window and door are real wall openings. Column and TV are display pieces."}
              </p>
            </div>
          </>
        )}

        {step === "layout" && (
          <>
            <div>
              <h3 className="mb-2 text-sm font-bold">{isAr ? "نوع الغرفة" : "Room type"}</h3>
              <div className="grid grid-cols-5 gap-1.5" role="tablist" aria-label={isAr ? "نوع الغرفة" : "Room type"}>
                {EASY_ROOM_TYPES.map((rt) => (
                  <button key={rt.id} type="button" role="tab" aria-selected={roomType === rt.id}
                    onClick={() => { setRoomType(rt.id); setPendingLayout(null); }}
                    className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl border px-0.5 py-1.5 cursor-pointer ${
                      roomType === rt.id ? "bg-amber-400 text-slate-950 border-amber-300" : chipIdle
                    }`}>
                    {rt.id === "kitchen" ? <ChefHat className="h-5 w-5" /> : rt.id === "wardrobe" ? <Shirt className="h-5 w-5" /> : rt.id === "bedroom" ? <BedDouble className="h-5 w-5" /> : rt.id === "tv" ? <Tv className="h-5 w-5" /> : <UtensilsCrossed className="h-5 w-5" />}
                    <span className="text-[10px] font-bold leading-none">{isAr ? rt.labelAr : rt.labelEn}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {layoutsForRoomType(roomType).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    if (props.cabinetCount === 0) props.onApplyLayout(preset.id, "replace");
                    else setPendingLayout(preset.id);
                  }}
                  className={`rounded-2xl border p-2.5 text-start cursor-pointer ${
                    pendingLayout === preset.id ? "border-emerald-500 ring-2 ring-emerald-500/40" : card
                  }`}
                >
                  <LayoutThumb preset={preset} />
                  <div className="mt-1 text-sm font-bold leading-tight">{isAr ? preset.labelAr : preset.labelEn}</div>
                  <div className={`text-[11px] leading-snug ${subtle}`}>{isAr ? preset.helpAr : preset.helpEn}</div>
                </button>
              ))}
            </div>
            {pendingLayout && props.cabinetCount > 0 && (
              <div className="space-y-2 rounded-2xl border-2 border-emerald-500/60 p-3">
                <p className="text-sm font-bold leading-snug">
                  {isAr
                    ? `عندك ${props.cabinetCount} خزانة الآن. ماذا نفعل؟`
                    : `You already have ${props.cabinetCount} cabinets. What should happen?`}
                </p>
                <button type="button" className={primaryBtn}
                  onClick={() => { props.onApplyLayout(pendingLayout, "add"); setPendingLayout(null); }}>
                  {isAr ? "إضافة بجانب الموجود" : "ADD next to existing"}
                </button>
                <button type="button" className={bigBtn}
                  onClick={() => { props.onApplyLayout(pendingLayout, "replace"); setPendingLayout(null); }}>
                  {isAr ? "استبدال الكل (يمكن التراجع)" : "REPLACE all (undo works)"}
                </button>
                <button type="button" className={bigBtn} onClick={() => setPendingLayout(null)}>
                  {isAr ? "إلغاء" : "Cancel"}
                </button>
              </div>
            )}
            <p className={`text-xs leading-snug ${subtle}`}>
              {isAr
                ? "كل تخطيط يصنع خزائن حقيقية قابلة للتعديل والقطع، بمقاس يناسب عرض غرفتك. عمق الخزانة هو عمق الجسم فقط."
                : "Every layout makes real, editable, cuttable cabinets fitted to your room width. Cabinet depth is box (carcass) depth only."}
            </p>
          </>
        )}

        {step === "units" && (
          <>
            <button type="button" onClick={() => setDrawOpen(true)} className={primaryBtn}>
              {isAr ? "رسم وحدة جديدة" : "DRAW A UNIT"}
            </button>
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={isAr ? "مجموعات الوحدات" : "Unit groups"}>
              {EASY_UNIT_GROUPS.map((g) => (
                <button key={g.id} type="button" role="tab" aria-selected={unitGroup === g.id}
                  onClick={() => setUnitGroup(g.id)}
                  className={`min-h-11 rounded-xl border px-3 text-sm font-bold cursor-pointer ${unitGroup === g.id ? chipActive : chipIdle}`}>
                  {isAr ? g.labelAr : g.labelEn}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {easyUnitsInGroup(unitGroup).map((entry) => {
                const choice = props.choices.find((c) => c.presetId === entry.presetId);
                const preview = choice?.preview ?? EXTRA_PREVIEWS[entry.presetId] ?? "double-door";
                return (
                  <button key={entry.presetId} type="button" onClick={() => props.onAddUnit(entry.presetId)}
                    className={`flex min-h-24 flex-col items-start gap-1 rounded-2xl border p-2.5 text-start cursor-pointer ${card}`}>
                    <span className="flex h-12 w-full items-center justify-center rounded-lg bg-white/70 text-slate-800">
                      <CatalogThumb kind={preview} className="h-10 w-10" />
                    </span>
                    <span className="text-[13px] font-bold leading-tight">{isAr ? entry.labelAr : entry.labelEn}</span>
                    <span className={`text-[11px] tabular-nums ${subtle}`}>{entry.defaultCm}</span>
                  </button>
                );
              })}
            </div>

            <div className={`space-y-3 border-t pt-3 ${divider}`}>
              <h3 className="text-sm font-bold">{isAr ? "الخزانة المحددة" : "Selected cabinet"}</h3>
              {!selected ? (
                <p className={`text-sm ${subtle}`}>
                  {isAr ? "اضغط على خزانة في العرض ثلاثي الأبعاد أو أضف واحدة من الأعلى." : "Tap a cabinet in the 3D view, or add one above."}
                </p>
              ) : (
                <>
                  <p className="truncate text-sm font-bold">{selected.name}</p>
                  <CmField label={isAr ? "العرض" : "Width"} mm={selected.width} minCm={25} maxCm={240}
                    onCommit={(mm) => props.onResizeSelected("width", mm)} dramatic={isDramatic} />
                  <CmField label={isAr ? "الارتفاع" : "Height"} mm={selected.height} minCm={30} maxCm={280}
                    onCommit={(mm) => props.onResizeSelected("height", mm)} dramatic={isDramatic} />
                  <CmField label={isAr ? "عمق الجسم" : "Box depth"} mm={selected.depth} minCm={22} maxCm={90}
                    onCommit={(mm) => props.onResizeSelected("depth", mm)} dramatic={isDramatic} />
                  <div className="grid grid-cols-5 gap-1.5">
                    <button type="button" aria-label="Move left 5 cm" onClick={() => props.onMoveSelected(-50, 0)} className={`flex h-11 items-center justify-center rounded-xl border cursor-pointer ${chipIdle}`}><ArrowLeft className="h-4 w-4" /></button>
                    <button type="button" aria-label="Move back 5 cm" onClick={() => props.onMoveSelected(0, -50)} className={`flex h-11 items-center justify-center rounded-xl border cursor-pointer ${chipIdle}`}><ArrowUp className="h-4 w-4" /></button>
                    <button type="button" aria-label="Move forward 5 cm" onClick={() => props.onMoveSelected(0, 50)} className={`flex h-11 items-center justify-center rounded-xl border cursor-pointer ${chipIdle}`}><ArrowDown className="h-4 w-4" /></button>
                    <button type="button" aria-label="Move right 5 cm" onClick={() => props.onMoveSelected(50, 0)} className={`flex h-11 items-center justify-center rounded-xl border cursor-pointer ${chipIdle}`}><ArrowRight className="h-4 w-4" /></button>
                    <button type="button" aria-label="Rotate 90 degrees" onClick={props.onRotateSelected} className={`flex h-11 items-center justify-center rounded-xl border cursor-pointer ${chipIdle}`}><RotateCw className="h-4 w-4" /></button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={props.onDuplicateSelected} className={bigBtn}>
                      <Copy className="h-4 w-4" /> {isAr ? "نسخ" : "Duplicate"}
                    </button>
                    <button type="button" onClick={props.onDeleteSelected}
                      className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-rose-500/40 px-3 py-2.5 text-sm font-bold text-rose-500 cursor-pointer hover:bg-rose-500/10">
                      <Trash2 className="h-4 w-4" /> {isAr ? "حذف" : "Delete"}
                    </button>
                  </div>
                  <button type="button" onClick={props.onStartSwap}
                    className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-black cursor-pointer ${
                      props.swapSourceId === selected.id ? "bg-slate-900 text-white border-slate-900" : chipIdle
                    }`}>
                    ⇄ {isAr ? "تبديل مكان مع وحدة أخرى" : "Swap place with another unit"}
                  </button>
                  {props.swapSourceId && (
                    <p className="rounded-xl bg-slate-900 px-3 py-2 text-center text-xs font-bold text-white" role="status">
                      {isAr ? "اضغط وحدة أخرى في الشريط بالأسفل — Esc للإلغاء" : "Click another unit in the bottom strip — Esc to cancel"}
                    </p>
                  )}
                </>
              )}
            </div>

            <div className={`grid grid-cols-2 gap-2 border-t pt-3 ${divider}`}>
              <button type="button" onClick={props.onOpenGrid}
                className={`flex min-h-12 items-center justify-center gap-2 rounded-xl border px-2 text-sm font-black cursor-pointer ${props.gridOn ? "bg-orange-500 text-white border-orange-400" : chipIdle}`}>
                <Layers className="h-4 w-4" /> 3D GRID
              </button>
              <button type="button" onClick={props.onOpenBuilder}
                className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-amber-400 px-2 text-sm font-black text-slate-950 cursor-pointer hover:bg-amber-300">
                <Layers className="h-4 w-4" /> BUILD LAYERS
              </button>
            </div>
          </>
        )}

        {step === "inside" && (
          <>
            {!selected ? (
              <p className={`text-sm ${subtle}`}>
                {isAr ? "اختر خزانة أولًا من الخطوة 3 أو من العرض ثلاثي الأبعاد." : "First pick a cabinet in step 3 or in the 3D view."}
              </p>
            ) : (
              <>
                <div className="rounded-2xl border-2 border-emerald-500/50 p-3">
                  <p className="truncate text-sm font-bold">{selected.name}</p>
                  <p className="mt-0.5 text-base font-black">{props.insideText}</p>
                  <p className={`text-xs tabular-nums ${subtle}`}>
                    {Math.round(selected.width / 10)} × {Math.round(selected.height / 10)} × {Math.round(selected.depth / 10)} cm
                    {" · "}{isAr ? "عمق الجسم" : "box depth"}
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {EASY_INSIDE_PRESETS.map((preset) => (
                    <button key={preset.id} type="button" onClick={() => props.onApplyInside(preset.id)}
                      title={preset.helpEn}
                      className={`flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl border px-1 py-2 text-center cursor-pointer ${card}`}>
                      <span className="text-[13px] font-bold leading-tight">{isAr ? preset.labelAr : preset.labelEn}</span>
                      <span className={`text-[10px] leading-tight ${subtle}`}>{preset.helpEn}</span>
                    </button>
                  ))}
                </div>
                <div className={`space-y-2.5 border-t pt-3 ${divider}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold">{isAr ? "الأرفف" : "Shelves"}</span>
                    <span className="flex items-center gap-2">
                      <button type="button" aria-label="One shelf less" onClick={() => props.onBumpShelves(-1)} className={`h-11 w-11 rounded-xl border text-lg font-bold cursor-pointer ${chipIdle}`}>−</button>
                      <span className="w-8 text-center text-base font-black tabular-nums">{props.shelfCount}</span>
                      <button type="button" aria-label="One shelf more" onClick={() => props.onBumpShelves(1)} className={`h-11 w-11 rounded-xl border text-lg font-bold cursor-pointer ${chipIdle}`}>+</button>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold">{isAr ? "الأدراج" : "Drawers"}</span>
                    <span className="flex items-center gap-2">
                      <button type="button" aria-label="Remove last drawer" onClick={props.onRemoveLastDrawer} className={`h-11 w-11 rounded-xl border text-lg font-bold cursor-pointer ${chipIdle}`}>−</button>
                      <span className="w-8 text-center text-base font-black tabular-nums">{props.drawerCount}</span>
                      <button type="button" aria-label="Add one drawer" onClick={props.onAddDrawer} className={`h-11 w-11 rounded-xl border text-lg font-bold cursor-pointer ${chipIdle}`}>+</button>
                    </span>
                  </div>
                </div>
              </>
            )}
            <div className={`space-y-2 border-t pt-3 ${divider}`}>
              <button type="button" onClick={props.onToggleFronts} aria-pressed={props.frontsHidden}
                className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 px-3 text-sm font-black cursor-pointer ${
                  props.frontsHidden
                    ? "bg-emerald-500 text-white border-emerald-400"
                    : "border-emerald-500 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                }`}>
                {props.frontsHidden ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                {props.frontsHidden ? (isAr ? "إظهار الأبواب" : "Show Fronts") : isAr ? "إخفاء الأبواب — انظر للداخل" : "Hide Fronts — see inside"}
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={props.onToggleDoors} aria-pressed={props.doorsOpen}
                  className={`min-h-12 rounded-xl border px-2 text-sm font-bold cursor-pointer ${props.doorsOpen ? chipActive : chipIdle}`}>
                  {isAr ? "فتح الأبواب" : "Doors open"} {props.doorsOpen ? "✓" : ""}
                </button>
                <button type="button" onClick={props.onToggleDrawers} aria-pressed={props.drawersOpen}
                  className={`min-h-12 rounded-xl border px-2 text-sm font-bold cursor-pointer ${props.drawersOpen ? chipActive : chipIdle}`}>
                  {isAr ? "فتح الأدراج" : "Drawers open"} {props.drawersOpen ? "✓" : ""}
                </button>
              </div>
              <div>
                <p className="mb-1.5 text-sm font-bold">{isAr ? "تفكيك العرض" : "Explode view"}</p>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      [isAr ? "مغلق" : "Closed", 0],
                      [isAr ? "نصف" : "Half", 0.5],
                      [isAr ? "كامل" : "Full", 1],
                    ] as Array<[string, number]>
                  ).map(([label, value]) => (
                    <button key={label} type="button" onClick={() => props.onExplode(value)}
                      aria-pressed={Math.abs(props.explodeAmount - value) < 0.03}
                      className={`min-h-12 rounded-xl border px-2 text-sm font-bold cursor-pointer ${
                        Math.abs(props.explodeAmount - value) < 0.03 ? chipActive : chipIdle
                      }`}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}


        {step === "inside" && (
          <>
            {/* Advanced accordions (collapsed) */}
            <div className={`space-y-1.5 border-t pt-3 ${divider}`}>
              <p className={`text-[11px] font-bold uppercase tracking-wide ${subtle}`}>
                {isAr ? "متقدم" : "Advanced"}
              </p>
              {selected && (
                <>
                  <details className={`rounded-xl border px-3 py-2 ${divider}`}>
                    <summary className="cursor-pointer text-sm font-bold">{isAr ? "المحتوى" : "Content"}</summary>
                    <p className="mt-1.5 text-xs font-semibold">{props.insideText}</p>
                    <p className={`text-xs ${subtle}`}>{isAr ? "غيّره من بطاقات الداخل بالأعلى." : "Change it with the inside cards above."}</p>
                  </details>
                  <details className={`rounded-xl border px-3 py-2 ${divider}`}>
                    <summary className="cursor-pointer text-sm font-bold">{isAr ? "المفصلات والمقابض" : "Hinges / Handles"}</summary>
                    <div className="mt-2 grid grid-cols-4 gap-1.5">
                      {(["bar", "knob", "rail", "none"] as const).map((style) => (
                        <button key={style} type="button" onClick={() => props.onApplyHandleStyle(style)}
                          aria-pressed={(selected.handleStyle ?? "bar") === style}
                          className={`min-h-10 rounded-lg border px-1 text-xs font-bold capitalize cursor-pointer ${(selected.handleStyle ?? "bar") === style ? chipActive : chipIdle}`}>
                          {style === "rail" ? "Edge" : style}
                        </button>
                      ))}
                    </div>
                    <div className="mt-2 flex items-center gap-1.5">
                      <span className={`text-xs font-semibold ${subtle}`}>{isAr ? "مفصلات لكل باب" : "Hinges per door"}</span>
                      {([0, 2, 3, 4] as const).map((n) => (
                        <button key={n} type="button"
                          onClick={() => props.onPatchSelected({
                            rows: selected.rows.map((r) => ({
                              ...r,
                              columns: r.columns.map((c) => ({
                                ...c,
                                door: c.door ? { ...c.door, hingeCount: n === 0 ? undefined : n } : c.door,
                              })),
                            })),
                          })}
                          className={`min-h-9 rounded-lg border px-2 text-xs font-bold cursor-pointer ${chipIdle}`}>
                          {n === 0 ? "Auto" : n}
                        </button>
                      ))}
                    </div>
                  </details>
                  <details className={`rounded-xl border px-3 py-2 ${divider}`}>
                    <summary className="cursor-pointer text-sm font-bold">{isAr ? "الألوان" : "Colors"}</summary>
                    <button type="button" onClick={() => onStep("materials")} className={`${bigBtn} mt-2`}>
                      {isAr ? "افتح خطوة الخامات" : "Open MATERIALS step"}
                    </button>
                  </details>
                  <details className={`rounded-xl border px-3 py-2 ${divider}`}>
                    <summary className="cursor-pointer text-sm font-bold">{isAr ? "البنية" : "Structure"}</summary>
                    <div className="mt-2 grid grid-cols-3 gap-1.5">
                      {(["bottom", "top", "sink"] as const).map((bt) => (
                        <button key={bt} type="button" onClick={() => props.onPatchSelected({ boxType: bt })}
                          aria-pressed={selected.boxType === bt}
                          className={`min-h-10 rounded-lg border px-1 text-xs font-bold capitalize cursor-pointer ${selected.boxType === bt ? chipActive : chipIdle}`}>
                          {bt}
                        </button>
                      ))}
                    </div>
                    <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                      {(["full", "rails"] as const).map((mode) => (
                        <button key={mode} type="button" onClick={() => props.onPatchSelected({ topPanelMode: mode })}
                          aria-pressed={(selected.topPanelMode ?? "full") === mode}
                          className={`min-h-10 rounded-lg border px-1 text-xs font-bold cursor-pointer ${(selected.topPanelMode ?? "full") === mode ? chipActive : chipIdle}`}>
                          {mode === "full" ? "Top: full panel" : "Top: rails"}
                        </button>
                      ))}
                    </div>
                  </details>
                  <details className={`rounded-xl border px-3 py-2 ${divider}`}>
                    <summary className="cursor-pointer text-sm font-bold">{isAr ? "الأعلى / السقف" : "Top / Ceiling"}</summary>
                    <button type="button" onClick={props.onToggleCornice} aria-pressed={props.corniceOn}
                      className={`mt-2 min-h-11 w-full rounded-xl border px-2 text-sm font-bold cursor-pointer ${props.corniceOn ? chipActive : chipIdle}`}>
                      {isAr ? "كورنيش السقف" : "Ceiling cornice"} {props.corniceOn ? "✓" : ""}
                    </button>
                  </details>
                  <details className={`rounded-xl border px-3 py-2 ${divider}`}>
                    <summary className="cursor-pointer text-sm font-bold">{isAr ? "الجوانب" : "Sides"}</summary>
                    <div className="mt-2 grid grid-cols-4 gap-1.5">
                      {(["none", "left", "right", "both"] as const).map((slot) => (
                        <button key={slot} type="button" onClick={() => props.onPatchSelected({ slot })}
                          aria-pressed={(selected.slot ?? "none") === slot}
                          className={`min-h-10 rounded-lg border px-1 text-xs font-bold capitalize cursor-pointer ${(selected.slot ?? "none") === slot ? chipActive : chipIdle}`}>
                          {slot === "none" ? "No slot" : slot}
                        </button>
                      ))}
                    </div>
                    <p className={`mt-1 text-[11px] ${subtle}`}>{isAr ? "فتحة جانبية لزجاج أو مسار." : "Side slot for glass / track."}</p>
                  </details>
                  <details className={`rounded-xl border px-3 py-2 ${divider}`}>
                    <summary className="cursor-pointer text-sm font-bold">{isAr ? "الظهر" : "Back"}</summary>
                    <div className="mt-2 grid grid-cols-2 gap-1.5">
                      <button type="button" onClick={() => props.onPatchSelected({ hasBack: !selected.hasBack })}
                        aria-pressed={selected.hasBack}
                        className={`min-h-10 rounded-lg border px-1 text-xs font-bold cursor-pointer ${selected.hasBack ? chipActive : chipIdle}`}>
                        {isAr ? "ظهر 5مم" : "Back panel"} {selected.hasBack ? "✓" : ""}
                      </button>
                      <button type="button"
                        onClick={() => props.onPatchSelected({ backMaterial: selected.backMaterial === "plywood" ? "veneer" : "plywood" })}
                        className={`min-h-10 rounded-lg border px-1 text-xs font-bold cursor-pointer ${chipIdle}`}>
                        {selected.backMaterial === "plywood" ? "Plywood back" : "Veneer back"}
                      </button>
                    </div>
                  </details>
                  <details className={`rounded-xl border px-3 py-2 ${divider}`}>
                    <summary className="cursor-pointer text-sm font-bold">{isAr ? "الأرفف" : "Shelves"}</summary>
                    <div className="mt-2 flex items-center justify-between">
                      <span className="text-sm font-semibold">{props.shelfCount}</span>
                      <span className="flex gap-1.5">
                        <button type="button" onClick={() => props.onBumpShelves(-1)} className={`h-10 w-10 rounded-lg border font-bold cursor-pointer ${chipIdle}`}>−</button>
                        <button type="button" onClick={() => props.onBumpShelves(1)} className={`h-10 w-10 rounded-lg border font-bold cursor-pointer ${chipIdle}`}>+</button>
                      </span>
                    </div>
                  </details>
                  <details className={`rounded-xl border px-3 py-2 ${divider}`}>
                    <summary className="cursor-pointer text-sm font-bold">{isAr ? "إكسسوارات" : "Accessories"}</summary>
                    <div className="mt-2 grid grid-cols-3 gap-1.5">
                      {(["off", "suits", "double"] as const).map((rail) => (
                        <button key={rail} type="button"
                          onClick={() => props.onPatchSelected({
                            rows: selected.rows.map((r, ri) => ({
                              ...r,
                              columns: r.columns.map((c, ci) =>
                                ri === 0 && ci === 0 ? { ...c, rail, railShelf: rail !== "off" } : c),
                            })),
                          })}
                          className={`min-h-10 rounded-lg border px-1 text-xs font-bold capitalize cursor-pointer ${chipIdle}`}>
                          {rail === "off" ? "No rail" : rail === "suits" ? "Hang rail" : "Double rail"}
                        </button>
                      ))}
                    </div>
                  </details>
                </>
              )}
            </div>
          </>
        )}
        {step === "materials" && (
          <>
            <div className="space-y-2">
              <h3 className="text-sm font-bold">{isAr ? "ماذا نلوّن؟" : "What are we colouring?"}</h3>
              <div className="flex flex-wrap gap-1.5">
                {EASY_MATERIAL_ROLES.map((role) => (
                  <button key={role.id} type="button" onClick={() => setMaterialRole(role.id)}
                    aria-pressed={materialRole === role.id} title={role.helpEn}
                    className={`min-h-11 rounded-xl border px-3 text-sm font-bold cursor-pointer ${materialRole === role.id ? chipActive : chipIdle}`}>
                    {isAr ? role.labelAr : role.labelEn}
                  </button>
                ))}
              </div>
              <p className={`text-xs ${subtle}`}>
                {EASY_MATERIAL_ROLES.find((r) => r.id === materialRole)?.helpEn}
              </p>
            </div>
            {(materialRole === "fronts" || materialRole === "carcass" || materialRole === "accent") && (
              <div className="space-y-2">
                <h3 className="text-sm font-bold">{isAr ? "على أي خزائن؟" : "On which cabinets?"}</h3>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ["selected", isAr ? "المحددة" : "Selected"],
                      ["layer", isAr ? "الطبقة" : "Layer"],
                      ["all", isAr ? "الكل" : "All"],
                    ] as Array<[EasyMaterialScope, string]>
                  ).map(([scope, label]) => (
                    <button key={scope} type="button" onClick={() => props.onMaterialScope(scope)}
                      aria-pressed={props.materialScope === scope}
                      className={`min-h-12 rounded-xl border px-2 text-sm font-bold cursor-pointer ${props.materialScope === scope ? chipActive : chipIdle}`}>
                      {label}
                    </button>
                  ))}
                </div>
                {props.materialScope === "layer" && (
                  <p className={`text-xs leading-snug ${subtle}`}>
                    {isAr
                      ? "الطبقة = طبقة 3D GRID المختارة (الوسطى إذا لم تفتح الشبكة)."
                      : "Layer = the 3D GRID layer you picked (MID layer if the grid is closed)."}
                  </p>
                )}
              </div>
            )}
            <div className={`space-y-2 border-t pt-3 ${divider}`}>
              <h3 className="text-sm font-bold">{isAr ? "اختر الخامة" : "Pick the material"}</h3>
              <div className="grid grid-cols-3 gap-2">
                {EASY_MATERIAL_SWATCHES.map((swatch) => (
                  <button key={swatch.id} type="button"
                    onClick={() => props.onApplyMaterial(materialRole, swatch)}
                    className={`flex min-h-16 flex-col items-center justify-center gap-1.5 rounded-xl border p-2 cursor-pointer ${card}`}>
                    <span className="h-7 w-full rounded-md border border-black/20" style={{ backgroundColor: swatch.color }} />
                    <span className="text-[11px] font-bold leading-tight">{isAr ? swatch.labelAr : swatch.labelEn}</span>
                  </button>
                ))}
              </div>
              <p className={`text-xs leading-snug ${subtle}`}>
                {isAr
                  ? "الزجاج والحجر والبلاط أسماء تشطيب للأبواب — تأكد من نوع اللوح قبل القطع. التراجع يعمل."
                  : "Glass / stone / tile are front finish names — check the board type before cutting. Undo works."}
              </p>
            </div>
          </>
        )}

        {step === "render" && (
          <>
            <div className="space-y-2.5 rounded-2xl border-2 border-emerald-500/60 p-3">
              <h3 className="text-base font-black">{isAr ? "صورة حقيقية" : "Real render"}</h3>
              <p className={`text-xs leading-snug ${subtle}`}>
                {isAr
                  ? "صورة عالية الجودة 2560 بكسل: ظلال ناعمة وإضاءة دافئة. ليست لقطة شاشة."
                  : "High-quality 2560px image: soft shadows, warm light, real materials. Not a screenshot."}
              </p>
              <button type="button" disabled={props.renderBusy} onClick={props.onRender} className={primaryBtn}>
                <Camera className="h-4 w-4" />
                {props.renderBusy
                  ? `${isAr ? "جارٍ العمل" : "Rendering"}… ${props.renderProgress}%`
                  : isAr ? "اصنع الصورة" : "RENDER REAL IMAGE"}
              </button>
              {props.renderBusy && (
                <div>
                  <div className="h-2 overflow-hidden rounded-full bg-black/10">
                    <div className="h-full bg-emerald-500 transition-all" style={{ width: `${props.renderProgress}%` }} />
                  </div>
                  <div className={`mt-1 text-[11px] ${subtle}`}>{props.renderLabel}</div>
                </div>
              )}
              <button type="button" disabled={props.renderBusy} onClick={props.onSavePng} className={bigBtn}>
                <Download className="h-4 w-4" /> {isAr ? "حفظ PNG" : "Save PNG"}
              </button>
            </div>
            <div className="space-y-2">
              <h3 className="text-sm font-bold">{isAr ? "زاوية النظر" : "Camera view"}</h3>
              <div className="grid grid-cols-4 gap-2">
                {(
                  [
                    ["front", isAr ? "أمام" : "Front"],
                    ["top", isAr ? "أعلى" : "Top"],
                    ["iso", "3D"],
                    ["bottom", isAr ? "أسفل" : "Bottom"],
                  ] as Array<[EasyWizardView, string]>
                ).map(([view, label]) => (
                  <button key={view} type="button" onClick={() => props.onView(view)}
                    className={`min-h-12 rounded-xl border px-1 text-sm font-bold cursor-pointer ${chipIdle}`}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}


        {step === "render" && (
          <>
            <div className={`space-y-2 border-t pt-3 ${divider}`}>
              <h3 className="text-sm font-bold">{isAr ? "المشاهد" : "Scenes"}</h3>
              <div className="flex flex-wrap gap-1.5">
                {props.scenes.map((scene) => (
                  <button key={scene.id} type="button" onClick={() => props.onApplyScene(scene)}
                    aria-pressed={props.activeSceneId === scene.id}
                    title={`${scene.view}${scene.frontsHidden ? " · fronts hidden" : ""}${scene.doorsOpen ? " · doors open" : ""}`}
                    className={`min-h-11 rounded-xl border px-3 text-sm font-bold cursor-pointer ${props.activeSceneId === scene.id ? chipActive : chipIdle}`}>
                    {scene.name.replace("Scene", isAr ? "مشهد" : "Scene")}
                  </button>
                ))}
                <button type="button" onClick={props.onAddScene}
                  className={`flex min-h-11 items-center gap-1 rounded-xl border px-3 text-sm font-bold cursor-pointer ${chipIdle}`}>
                  <Plus className="h-4 w-4" /> {isAr ? "إضافة مشهد" : "Add scene"}
                </button>
              </div>
              <p className={`text-[11px] ${subtle}`}>
                {isAr ? "المشهد يحفظ زاوية النظر والأبواب والأدراج." : "A scene saves camera view + doors/drawers/fronts state."}
              </p>
            </div>

            <div className={`space-y-2.5 border-t pt-3 ${divider}`}>
              <h3 className="text-sm font-bold">{isAr ? "فيديو للزبون" : "Client video"}</h3>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className={`text-[11px] font-bold ${subtle}`}>{isAr ? "الحركة" : "Transition"}</span>
                  <select value={videoTransition} onChange={(e) => setVideoTransition(e.target.value as "orbit" | "still")}
                    className={`h-11 w-full rounded-xl border bg-transparent px-2 text-sm font-semibold ${divider}`}>
                    <option value="orbit">{isAr ? "دوران حول الغرفة" : "Orbit around room"}</option>
                    <option value="still">{isAr ? "ثابت" : "Still camera"}</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className={`text-[11px] font-bold ${subtle}`}>{isAr ? "الأبواب" : "Doors"}</span>
                  <select value={videoDoors} onChange={(e) => setVideoDoors(e.target.value as "sequence" | "all" | "none")}
                    className={`h-11 w-full rounded-xl border bg-transparent px-2 text-sm font-semibold ${divider}`}>
                    <option value="sequence">{isAr ? "أبواب ثم أدراج" : "Doors, then drawers"}</option>
                    <option value="all">{isAr ? "الكل معًا" : "All together"}</option>
                    <option value="none">{isAr ? "مغلق" : "Stay closed"}</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className={`text-[11px] font-bold ${subtle}`}>{isAr ? "الخلفية" : "Background"}</span>
                  <select value={videoBg} onChange={(e) => setVideoBg(e.target.value as "daylight" | "evening")}
                    className={`h-11 w-full rounded-xl border bg-transparent px-2 text-sm font-semibold ${divider}`}>
                    <option value="daylight">{isAr ? "نهار" : "Daylight"}</option>
                    <option value="evening">{isAr ? "مساء" : "Evening"}</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className={`text-[11px] font-bold ${subtle}`}>{isAr ? "المدة" : "Length"}</span>
                  <select value={videoSecs} onChange={(e) => setVideoSecs(Number(e.target.value))}
                    className={`h-11 w-full rounded-xl border bg-transparent px-2 text-sm font-semibold ${divider}`}>
                    <option value={3}>3s</option>
                    <option value={4}>4s</option>
                    <option value={6}>6s</option>
                    <option value={8}>8s</option>
                  </select>
                </label>
              </div>
              <button type="button" disabled={videoBusy} className={primaryBtn}
                onClick={async () => {
                  setVideoBusy(true);
                  try {
                    const result = await props.onRecordVideo({
                      transition: videoTransition, doors: videoDoors,
                      background: videoBg, durationSec: videoSecs,
                    });
                    setVideoResult(result);
                  } finally {
                    setVideoBusy(false);
                  }
                }}>
                {videoBusy ? (isAr ? "جارٍ التسجيل…" : "Recording…") : isAr ? "تسجيل فيديو" : "RECORD VIDEO"}
              </button>
              {videoResult && (
                <div className="space-y-2">
                  <video src={videoResult.url} controls className="w-full rounded-xl border border-slate-900/10" />
                  <a href={videoResult.url}
                    download={`client-video.${videoResult.mime.includes("mp4") ? "mp4" : "webm"}`}
                    className={bigBtn}>
                    <Download className="h-4 w-4" />
                    {isAr ? "حفظ الفيديو" : "Save video"} ({videoResult.mime.includes("mp4") ? "MP4" : "WebM"})
                  </a>
                  {!videoResult.mime.includes("mp4") && (
                    <p className={`text-[11px] ${subtle}`}>
                      {isAr ? "هذا الجهاز يسجل WebM وليس MP4." : "This device records WebM, not MP4 — the file is labelled honestly."}
                    </p>
                  )}
                </div>
              )}
            </div>
          </>
        )}
        {step === "price" && (
          <>

            <div className={`overflow-hidden rounded-2xl border ${divider}`}>
              <div className="flex items-center gap-2.5 px-3 py-2.5" style={{ backgroundColor: brand.color }}>
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-950 text-sm font-black text-white">
                  {(brand.company.trim()[0] ?? "K").toUpperCase()}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-black text-slate-950">
                    {brand.company.trim() || (isAr ? "اسم شركتك" : "Your company name")}
                  </span>
                  <span className="block text-[11px] font-semibold text-slate-800">
                    {isAr ? "عرض سعر" : "Quote"} · {quote.cabinetCount} {isAr ? "خزانة" : "cabinets"}
                  </span>
                </span>
              </div>
              <div className="space-y-2 p-3">
                <input type="text" value={brand.company}
                  onChange={(e) => updateBrand({ ...brand, company: e.target.value })}
                  placeholder={isAr ? "اسم الشركة" : "Company name"}
                  aria-label={isAr ? "اسم الشركة" : "Company name"}
                  className={`h-11 w-full rounded-xl border bg-transparent px-3 text-sm font-semibold outline-none focus:ring-2 focus:ring-amber-400 ${divider}`} />
                <label className="flex items-center gap-2 text-sm font-semibold">
                  <input type="color" value={brand.color}
                    onChange={(e) => updateBrand({ ...brand, color: e.target.value })}
                    className="h-9 w-12 cursor-pointer" aria-label={isAr ? "لون الشعار" : "Logo colour"} />
                  {isAr ? "لون الشعار" : "Logo colour"}
                </label>
                <p className={`text-[11px] leading-snug ${subtle}`}>
                  {isAr
                    ? "يظهر في ترويسة وتذييل عرض السعر هنا ويُحفظ على هذا الجهاز."
                    : "Shown on the quote header/footer here and saved on this device."}
                </p>
              </div>
              <div className="px-3 py-2 text-center text-[11px] font-bold text-slate-950" style={{ backgroundColor: brand.color }}>
                {brand.company.trim() || (isAr ? "شكرًا لكم" : "Thank you")} · {quote.currency} {(quote.total ?? 0).toLocaleString()}
              </div>
            </div>
            <div className={`space-y-1.5 rounded-2xl border p-3 ${divider}`}>
              <div className="flex justify-between text-sm">
                <span className={subtle}>{isAr ? "الخزائن" : "Cabinets"}</span>
                <span className="font-bold tabular-nums">{quote.cabinetCount}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className={subtle}>{isAr ? "القطع" : "Parts"}</span>
                <span className="font-bold tabular-nums">{quote.partCount}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className={subtle}>{isAr ? "الألواح (تقريبًا)" : "Sheets (about)"}</span>
                <span className="font-bold tabular-nums">~{quote.sheetEstimate}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className={subtle}>{isAr ? "أبواب / أدراج" : "Doors / drawers"}</span>
                <span className="font-bold tabular-nums">{quote.doorCount} / {quote.drawerCount}</span>
              </div>
              <div className={`flex justify-between border-t pt-2 text-base font-black ${divider}`}>
                <span>{isAr ? "السعر التقريبي" : "Estimated price"}</span>
                <span className="tabular-nums text-emerald-600 dark:text-emerald-400">
                  {quote.currency} {(quote.total ?? 0).toLocaleString()}
                </span>
              </div>
              <p className={`text-[11px] leading-snug ${subtle}`}>
                {isAr
                  ? "تقدير من المقاسات الحقيقية. السعر النهائي من الورشة."
                  : "Estimate from the real sizes. Final price comes from the workshop."}
              </p>
            </div>

            {props.auditAlertLevel === "err" && (
              <div className="rounded-2xl border-2 border-rose-500 bg-rose-500/10 p-3" role="alert">
                <p className="text-sm font-black text-rose-600 dark:text-rose-400">
                  {isAr ? "⛔ القطع CNC محظور" : "⛔ CNC is BLOCKED"}
                </p>
                <p className="mt-1 text-xs leading-snug">
                  {isAr
                    ? "فحص الأمان وجد مشكلة. افتح الفحص وأصلحها قبل القطع."
                    : "The safety audit found a problem. Open the audit and fix it before cutting."}
                </p>
              </div>
            )}

            <div className="space-y-2">
              <button type="button" onClick={props.onCutList} className={bigBtn}>
                <Printer className="h-4 w-4" /> {isAr ? "قائمة القطع" : "Cut List"}
              </button>
              <button type="button" onClick={props.onPdf} className={bigBtn}>
                <FileText className="h-4 w-4" /> {isAr ? "PDF للزبون" : "Client PDF"}
              </button>
              {props.onOpenPack && (
                <button type="button" onClick={props.onOpenPack} className={bigBtn}>
                  <Package className="h-4 w-4" /> {isAr ? "حزمة الورشة" : "Workshop Pack"}
                </button>
              )}
              {props.onOpenAudit && (
                <button type="button" onClick={props.onOpenAudit}
                  className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-bold cursor-pointer ${
                    props.auditAlertLevel === "err"
                      ? "border-rose-500 text-rose-500 hover:bg-rose-500/10"
                      : chipIdle
                  }`}>
                  <ShieldCheck className="h-4 w-4" />
                  {isAr ? "فحص الأمان / CNC" : "Safety Audit / CNC"}
                  {props.auditAlertLevel === "err" ? " ⛔" : props.auditAlertLevel === "warn" ? " ⚠" : " ✓"}
                </button>
              )}
              <button type="button" onClick={props.onSaveProject} className={primaryBtn}>
                <Save className="h-4 w-4" /> {isAr ? "حفظ المشروع" : "Save project"}
              </button>
            </div>
          </>
        )}
      </div>

      {drawOpen && (
        <DrawUnitModal
          isAr={isAr}
          onClose={() => setDrawOpen(false)}
          onAdd={(spec) => { setDrawOpen(false); props.onDrawUnit(spec); }}
        />
      )}

      {/* Back / Next + classic escape hatch */}
      <div className={`border-t px-3 py-2.5 ${divider}`}>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => go(stepIndex - 1)} disabled={stepIndex === 0}
            className={`flex min-h-12 flex-1 items-center justify-center gap-1 rounded-xl border px-2 text-sm font-bold cursor-pointer disabled:opacity-35 ${chipIdle}`}>
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" /> {isAr ? "رجوع" : "Back"}
          </button>
          <button type="button" onClick={() => go(stepIndex + 1)} disabled={stepIndex === EASY_WIZARD_STEPS.length - 1}
            className="flex min-h-12 flex-[2] items-center justify-center gap-1 rounded-xl bg-amber-400 px-2 text-sm font-black text-slate-950 cursor-pointer hover:bg-amber-300 disabled:opacity-35">
            {isAr ? "التالي" : "Next"} <ArrowRight className="h-4 w-4 rtl:rotate-180" />
          </button>
        </div>
        <button type="button" onClick={props.onShowClassic}
          className={`mt-2 flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold cursor-pointer ${subtle} hover:underline`}>
          <Wrench className="h-3.5 w-3.5" />
          {isAr ? "المزيد من الأدوات / الوضع الكلاسيكي" : "More tools / Classic"}
        </button>
      </div>
    </div>
  );
}
