/**
 * Easy Mode gap panels — Khazana-style UI wired to src/lib/easyGap.ts.
 *
 * Space Builder wizard (معالج المطبخ), Draw Unit drag-lines editor,
 * door styles / handles / LED, right-click unit quick menu, shop
 * drawings, quote rules, manufacturing (labels / assembly / boards /
 * drilling / kerf / password lock), My Units, recent projects and the
 * measurements overlay. Every label goes through easyI18n t() (Arabic
 * RTL default, English toggle in the workspace top bar); every cabinet
 * change is a pure easyGap transform handed to onSetCabinets, so it is
 * undoable through App history. Depth is always carcass depth.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, Check, ChevronDown, Copy, Eye, EyeOff, FileText, FolderOpen,
  Lightbulb, Lock, LockOpen, Pencil, Plus, Printer, Ruler, Save, Search,
  Sparkles, Trash2, X,
} from "lucide-react";
import type { Cabinet, Part, Settings } from "../../types";
import { dir as easyDir, t as et, type EasyKey, type EasyLang } from "../../lib/easyI18n";
import { openPrintWindow } from "../../lib/export";
import { EASY_UNIT_LIBRARY } from "../../lib/easyWizard";
import {
  BOARD_LIBRARY, DOOR_STYLES, DRAW_VOID_TYPES, DRILLING_DEFAULTS,
  EASY_SETTINGS_INDEX, HANDLE_STYLES, LED_CATALOG, MANUFACTURING_DEFAULTS,
  MY_UNITS_STORAGE_KEY, SPACE_WALL_COUNT,
  addBulkheadCabinet, addDividerLine, addFillerCabinet, addFloor, addShelfLine,
  angleCabinet, applyDoorStyleToCabinets, applyHandleToCabinets,
  assemblyReportForUnit, buildGapQuote, buildPartLabels, buildShopDrawingsHtml,
  buildSpaceCabinets, cabinetFromMyUnit, createDrawUnitModel, curveCabinet,
  deleteLine, deserializeMyUnits, doorStyleById, drawLines, drawUnitModelIssues,
  drawUnitToCabinet, fittingsForJoint, formatMeasure, grainForFront,
  handleStyleById, hingeCountForHeight, ledSpecForRun, makePasswordLock,
  measurementsOverlay, mergeSections, mirrorCabinet, myUnitFromCabinet,
  nearestHandleSize, notchCabinet, partLabelsHtml, quoteUnitsFromCabinets,
  repeatCabinet, replaceCabinetInPlace, serializeMyUnits, setInternalDrawerHeights,
  setVoidShelves, setVoidType, settingsSearchFilter, spaceCabinetsToCabinets,
  uniqueGapId, validateDrillingSettings, validateManufacturingSettings,
  verifyPasswordSimple,
  type DrillingFitting, type DrillingSetting, type DrawUnitModel, type DrawVoidType,
  type GapQuoteCustomItem, type ManufacturingSettings, type MyUnit, type PasswordLock,
  type QuoteRuleMode, type RepeatDirection, type SpaceApplianceKind, type SpaceOpeningKind,
  type SpaceShape, type SpaceSpec, type SpaceType,
} from "../../lib/easyGap";

export const GAP_YELLOW = "bg-amber-400 text-slate-950 hover:bg-amber-300 border-amber-500";
export const GAP_DARK = "bg-slate-900 text-white hover:bg-slate-700 border-slate-900";
export const GAP_GHOST = "bg-white text-slate-700 hover:bg-slate-100 border-slate-200";
const CHIP_ON = "bg-slate-900 text-white border-slate-900";
const CHIP_OFF = "bg-white text-slate-600 hover:bg-slate-100 border-slate-200";
export const gapCm = (mm: number) => Math.round(mm / 10);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
type TFn = (key: EasyKey, vars?: Record<string, string | number>) => string;
const mkT = (lang: EasyLang): TFn => (key, vars) => et(lang, key, vars);
const nameOf = (lang: EasyLang, en: string, ar: string) => (lang === "ar" ? ar : en);

export function GapChip({ on, onClick, children, title }: {
  on?: boolean; onClick: () => void; children: React.ReactNode; title?: string;
}) {
  return (
    <button type="button" title={title} onClick={onClick}
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition ${on ? CHIP_ON : CHIP_OFF}`}>
      {children}
    </button>
  );
}

export function GapSection({ title, open, onToggle, children }: {
  title: string; open: boolean; onToggle: () => void; children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <button type="button" onClick={onToggle}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-start text-[13px] font-bold text-slate-800 hover:bg-slate-50">
        <Sparkles className="h-4 w-4 shrink-0 text-amber-600" />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="border-t border-slate-100 px-3 py-3">{children}</div>}
    </section>
  );
}

export function GapCmInput({ label, mm, onApply, minMm = 0, maxMm = 12000 }: {
  label: string; mm: number; onApply: (mm: number) => void; minMm?: number; maxMm?: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = Number(draft.replace(",", "."));
    setDraft(null);
    if (Number.isFinite(v)) onApply(Math.round(Math.max(minMm, Math.min(maxMm, v * 10))));
  };
  return (
    <label className="block min-w-0">
      <span className="mb-1 block truncate text-[11px] font-semibold text-slate-500">{label}</span>
      <span className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 focus-within:border-amber-500 focus-within:bg-white">
        <input dir="ltr" inputMode="decimal" value={draft ?? String(gapCm(mm))}
          onChange={(e) => setDraft(e.target.value)} onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") { commit(); (e.target as HTMLInputElement).blur(); } }}
          className="w-full min-w-0 bg-transparent py-1.5 text-center text-sm font-bold text-slate-900 outline-none" />
        <span className="text-[11px] font-semibold text-slate-400">cm</span>
      </span>
    </label>
  );
}

export function GapNumInput({ label, value, onApply, suffix }: {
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
    <label className="block min-w-0">
      <span className="mb-1 block truncate text-[11px] font-semibold text-slate-500">{label}</span>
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

function IssueList({ lang, issues }: {
  lang: EasyLang;
  issues: Array<{ level: "error" | "warn" | "info"; messageEn: string; messageAr: string }>;
}) {
  if (issues.length === 0) return null;
  return (
    <ul className="mt-2 space-y-1">
      {issues.map((w, i) => (
        <li key={i} className={`flex gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] font-semibold ${w.level === "error" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {lang === "ar" ? w.messageAr : w.messageEn}
        </li>
      ))}
    </ul>
  );
}

function ModalShell({ lang, title, onClose, children, wide }: {
  lang: EasyLang; title: string; onClose: () => void; children: React.ReactNode; wide?: boolean;
}) {
  const T = mkT(lang);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/55 p-3" data-undo-scope="local" dir={easyDir(lang)}>
      <div className={`max-h-[94dvh] w-full overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl ${wide ? "max-w-3xl" : "max-w-2xl"}`}>
        <div className="mb-3 flex items-center gap-2">
          <Sparkles className="h-5 w-5 shrink-0 text-amber-600" />
          <h2 className="min-w-0 flex-1 truncate text-[16px] font-extrabold">{title}</h2>
          <button type="button" aria-label={T("app.close")} onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* =====================================================================
 * 1. SPACE BUILDER — معالج المطبخ
 * ===================================================================== */
type OpeningUiKind = SpaceOpeningKind | "beam";
interface OpeningRow { id: string; wallIndex: number; kind: OpeningUiKind; posMm: number; widthMm: number; sillMm: number; heightMm: number }
interface ApplianceRow { id: string; wallIndex: number; kind: SpaceApplianceKind; posMm: number; widthMm: number }

const SPACE_TYPES: Array<{ id: SpaceType; key: EasyKey }> = [
  { id: "kitchen", key: "roomType.kitchen" },
  { id: "wardrobe", key: "roomType.wardrobe" },
  { id: "dressing", key: "preset.dressing" },
];
const SPACE_SHAPES: Array<{ id: SpaceShape; key: EasyKey }> = [
  { id: "straight", key: "gap.straight" },
  { id: "L", key: "gap.shapeL" },
  { id: "U", key: "gap.shapeU" },
  { id: "parallel", key: "gap.parallel" },
];
const OPENING_KINDS: Array<{ id: OpeningUiKind; key: EasyKey }> = [
  { id: "window", key: "room.window" },
  { id: "door", key: "room.door" },
  { id: "column", key: "room.column" },
  { id: "beam", key: "gap.beam" },
  { id: "niche", key: "gap.niche" },
  { id: "tv", key: "room.addTv" },
];
const APPLIANCE_KINDS: Array<{ id: SpaceApplianceKind; key: EasyKey; widthMm: number }> = [
  { id: "sink", key: "gap.sink", widthMm: 900 },
  { id: "oven", key: "gap.oven", widthMm: 600 },
  { id: "fridge", key: "gap.fridge", widthMm: 900 },
  { id: "hob", key: "gap.hob", widthMm: 600 },
  { id: "dishwasher", key: "gap.dishwasher", widthMm: 600 },
];
const SPACE_SWATCHES = ["#f4f3ef", "#e8dcc8", "#b78a58", "#8a9a7b", "#334155", "#7c4a2d", "#d6c7ae", "#111827"];

export function SpaceBuilderDialog({ lang, settings, existingIds, initialWallMm, ceilingMm, onClose, onGenerate }: {
  lang: EasyLang;
  settings: Settings;
  existingIds: string[];
  initialWallMm: number;
  ceilingMm: number;
  onClose: () => void;
  onGenerate: (cabinets: Cabinet[], mode: "add" | "replace") => void;
}) {
  const T = mkT(lang);
  const [type, setType] = useState<SpaceType>("kitchen");
  const [shape, setShape] = useState<SpaceShape>("U");
  const [walls, setWalls] = useState<number[]>([Math.max(2400, initialWallMm), 3000, 3000]);
  const [angles, setAngles] = useState<number[]>([90, 90]);
  const [ceiling, setCeiling] = useState(ceilingMm > 0 ? ceilingMm : 2700);
  const [openings, setOpenings] = useState<OpeningRow[]>([
    { id: "op-1", wallIndex: 0, kind: "window", posMm: 1200, widthMm: 1200, sillMm: 1100, heightMm: 1200 },
  ]);
  const [appliances, setAppliances] = useState<ApplianceRow[]>([
    { id: "ap-1", wallIndex: 0, kind: "sink", posMm: 1200, widthMm: 900 },
    { id: "ap-2", wallIndex: 0, kind: "hob", posMm: 2400, widthMm: 600 },
    { id: "ap-3", wallIndex: 1, kind: "fridge", posMm: 0, widthMm: 900 },
  ]);
  const [colours, setColours] = useState({ fronts: "#e8dcc8", carcass: "#f4f3ef", worktop: "#334155", accent: "#b78a58" });
  const [wallUnits, setWallUnits] = useState(true);
  const [tallUnit, setTallUnit] = useState(true);
  const wallCount = SPACE_WALL_COUNT[shape];

  const spec: SpaceSpec = useMemo(() => ({
    type, shape,
    wallLengthsMm: walls.slice(0, wallCount),
    cornerAnglesDeg: angles.slice(0, Math.max(0, wallCount - 1)),
    ceilingMm: ceiling,
    openings: openings
      .filter((o) => o.wallIndex < wallCount)
      .map((o) => ({
        wallIndex: o.wallIndex,
        kind: (o.kind === "beam" ? "column" : o.kind) as SpaceOpeningKind,
        posMm: o.posMm, widthMm: o.widthMm, sillMm: o.sillMm, heightMm: o.heightMm,
      })),
    appliances: type === "kitchen"
      ? appliances.filter((a) => a.wallIndex < wallCount)
        .map((a) => ({ wallIndex: a.wallIndex, kind: a.kind, posMm: a.posMm, widthMm: a.widthMm }))
      : [],
    colours,
  }), [type, shape, walls, wallCount, angles, ceiling, openings, appliances, colours]);

  const built = useMemo(
    () => buildSpaceCabinets(spec, { settings, includeWallUnits: wallUnits, includeTallUnit: tallUnit }),
    [spec, settings, wallUnits, tallUnit],
  );
  const hasError = built.review.some((r) => r.level === "error");

  const generate = (mode: "add" | "replace") => {
    const taken = [...existingIds];
    const cabs = spaceCabinetsToCabinets(built.cabinets, settings).map((c) => {
      const id = uniqueGapId(c.id, taken);
      taken.push(id);
      return { ...c, id };
    });
    onGenerate(cabs, mode);
  };

  return (
    <ModalShell lang={lang} title={`${T("gap.spaceWizard")} · ${T("gap.spaceBuilder")}`} onClose={onClose} wide>
      <div className="space-y-4">
        <div>
          <p className="mb-1.5 text-[11px] font-semibold text-slate-500">{T("gap.spaceType")}</p>
          <div className="flex flex-wrap gap-1.5">
            {SPACE_TYPES.map((s) => (
              <GapChip key={s.id} on={type === s.id} onClick={() => setType(s.id)}>{T(s.key)}</GapChip>
            ))}
          </div>
          <p className="mb-1.5 mt-3 text-[11px] font-semibold text-slate-500">{T("gap.spaceShape")}</p>
          <div className="flex flex-wrap gap-1.5">
            {SPACE_SHAPES.map((s) => (
              <GapChip key={s.id} on={shape === s.id} onClick={() => setShape(s.id)}>{T(s.key)}</GapChip>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-[11px] font-semibold text-slate-500">{T("gap.wallLengths")} · cm</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {Array.from({ length: wallCount }, (_, i) => (
              <GapCmInput key={i} label={`${T("room.wall")} ${i + 1}`} mm={walls[i] ?? 3000} minMm={600}
                onApply={(mm) => setWalls((w) => w.map((v, j) => (j === i ? mm : v)))} />
            ))}
            <GapCmInput label={T("room.ceilingHeight")} mm={ceiling} minMm={2000} maxMm={4000} onApply={setCeiling} />
            {Array.from({ length: Math.max(0, wallCount - 1) }, (_, i) => (
              <GapNumInput key={`a${i}`} label={`${T("gap.cornerAngle")} ${i + 1}`} value={angles[i] ?? 90} suffix="°"
                onApply={(v) => setAngles((a) => a.map((x, j) => (j === i ? Math.max(45, Math.min(165, v)) : x)))} />
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <GapChip on={wallUnits} onClick={() => setWallUnits((v) => !v)}>{T("gap.includeWallUnits")}</GapChip>
            <GapChip on={tallUnit} onClick={() => setTallUnit((v) => !v)}>{T("gap.includeTall")}</GapChip>
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center gap-2">
            <p className="flex-1 text-[11px] font-semibold text-slate-500">{T("gap.openings")}</p>
            <GapChip onClick={() => setOpenings((o) => [...o, {
              id: `op-${Date.now()}-${o.length}`, wallIndex: 0, kind: "column",
              posMm: 0, widthMm: 300, sillMm: 0, heightMm: ceiling,
            }])}><Plus className="h-3.5 w-3.5" />{T("gap.addOpening")}</GapChip>
          </div>
          <ul className="space-y-2">
            {openings.map((o) => (
              <li key={o.id} className="rounded-xl border border-slate-200 bg-slate-50 p-2">
                <div className="mb-2 flex flex-wrap items-center gap-1">
                  {OPENING_KINDS.map((k) => (
                    <GapChip key={k.id} on={o.kind === k.id}
                      onClick={() => setOpenings((list) => list.map((x) => (x.id === o.id ? { ...x, kind: k.id } : x)))}>
                      {T(k.key)}
                    </GapChip>
                  ))}
                  <button type="button" aria-label={T("action.delete")}
                    onClick={() => setOpenings((list) => list.filter((x) => x.id !== o.id))}
                    className="ms-auto rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  <GapNumInput label={T("room.wall")} value={o.wallIndex + 1}
                    onApply={(v) => setOpenings((list) => list.map((x) => (x.id === o.id
                      ? { ...x, wallIndex: Math.max(0, Math.min(wallCount - 1, Math.round(v) - 1)) } : x)))} />
                  <GapCmInput label={T("gap.positionCm")} mm={o.posMm}
                    onApply={(mm) => setOpenings((list) => list.map((x) => (x.id === o.id ? { ...x, posMm: mm } : x)))} />
                  <GapCmInput label={T("inspector.width")} mm={o.widthMm} minMm={100}
                    onApply={(mm) => setOpenings((list) => list.map((x) => (x.id === o.id ? { ...x, widthMm: mm } : x)))} />
                  <GapCmInput label={T("inspector.height")} mm={o.heightMm} minMm={100}
                    onApply={(mm) => setOpenings((list) => list.map((x) => (x.id === o.id ? { ...x, heightMm: mm } : x)))} />
                  <GapCmInput label={T("gap.sillCm")} mm={o.sillMm}
                    onApply={(mm) => setOpenings((list) => list.map((x) => (x.id === o.id ? { ...x, sillMm: mm } : x)))} />
                </div>
              </li>
            ))}
          </ul>
        </div>

        {type === "kitchen" && (
          <div>
            <div className="mb-1.5 flex items-center gap-2">
              <p className="flex-1 text-[11px] font-semibold text-slate-500">{T("gap.appliances")}</p>
              <GapChip onClick={() => setAppliances((a) => [...a, {
                id: `ap-${Date.now()}-${a.length}`, wallIndex: 0, kind: "oven", posMm: 0, widthMm: 600,
              }])}><Plus className="h-3.5 w-3.5" />{T("gap.addAppliance")}</GapChip>
            </div>
            <ul className="space-y-2">
              {appliances.map((a) => (
                <li key={a.id} className="rounded-xl border border-slate-200 bg-slate-50 p-2">
                  <div className="mb-2 flex flex-wrap items-center gap-1">
                    {APPLIANCE_KINDS.map((k) => (
                      <GapChip key={k.id} on={a.kind === k.id}
                        onClick={() => setAppliances((list) => list.map((x) => (x.id === a.id
                          ? { ...x, kind: k.id, widthMm: k.widthMm } : x)))}>
                        {T(k.key)}
                      </GapChip>
                    ))}
                    <button type="button" aria-label={T("action.delete")}
                      onClick={() => setAppliances((list) => list.filter((x) => x.id !== a.id))}
                      className="ms-auto rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <GapNumInput label={T("room.wall")} value={a.wallIndex + 1}
                      onApply={(v) => setAppliances((list) => list.map((x) => (x.id === a.id
                        ? { ...x, wallIndex: Math.max(0, Math.min(wallCount - 1, Math.round(v) - 1)) } : x)))} />
                    <GapCmInput label={T("gap.positionCm")} mm={a.posMm}
                      onApply={(mm) => setAppliances((list) => list.map((x) => (x.id === a.id ? { ...x, posMm: mm } : x)))} />
                    <GapCmInput label={T("inspector.width")} mm={a.widthMm} minMm={300} maxMm={1500}
                      onApply={(mm) => setAppliances((list) => list.map((x) => (x.id === a.id ? { ...x, widthMm: mm } : x)))} />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div>
          <p className="mb-1.5 text-[11px] font-semibold text-slate-500">{T("gap.colours")}</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {([
              ["fronts", "material.fronts"], ["carcass", "material.carcass"],
              ["worktop", "material.worktop"], ["accent", "material.accent"],
            ] as Array<[keyof typeof colours, EasyKey]>).map(([role, key]) => (
              <div key={role} className="rounded-xl border border-slate-200 p-2">
                <p className="mb-1.5 truncate text-[11px] font-semibold text-slate-500">{T(key)}</p>
                <div className="flex flex-wrap items-center gap-1">
                  {SPACE_SWATCHES.map((c) => (
                    <button key={c} type="button" title={c} onClick={() => setColours((s) => ({ ...s, [role]: c }))}
                      className={`h-6 w-6 rounded-full border-2 ${colours[role] === c ? "border-amber-500" : "border-slate-200"}`}
                      style={{ background: c }} />
                  ))}
                  <input type="color" value={colours[role]} aria-label={T(key)}
                    onChange={(e) => setColours((s) => ({ ...s, [role]: e.target.value }))}
                    className="h-7 w-9 cursor-pointer rounded border border-slate-200 bg-white p-0.5" />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3">
          <p className="text-[13px] font-extrabold text-slate-900">
            {T("gap.review")} · {T("gap.unitsCount", { count: built.cabinets.length })}
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11.5px] font-semibold text-slate-600">
            {built.walls.map((w) => (
              <span key={w.wallIndex} className="rounded-full bg-white px-2 py-0.5">
                {T("room.wall")} {w.wallIndex + 1}: {T("gap.usedSpace")} {gapCm(w.usedMm)} / {gapCm(w.lengthMm)} cm
                · {T("gap.freeSpace")} {gapCm(w.freeMm)} cm · {w.unitCount}
              </span>
            ))}
          </div>
          <ul className="mt-2 grid max-h-44 gap-1 overflow-y-auto pe-1 sm:grid-cols-2">
            {built.cabinets.map((c) => (
              <li key={c.id} className="flex items-center gap-2 rounded-lg bg-white px-2 py-1 text-[11.5px] font-semibold text-slate-700">
                <span className="h-3.5 w-3.5 shrink-0 rounded border border-slate-300" style={{ background: c.frontColor ?? colours.fronts }} />
                <span className="min-w-0 flex-1 truncate">{nameOf(lang, c.nameEn, c.nameAr)}</span>
                <span dir="ltr" className="shrink-0 text-slate-400">
                  {gapCm(c.widthMm)}×{gapCm(c.heightMm)}×{gapCm(c.depthMm)}
                </span>
              </li>
            ))}
          </ul>
          <IssueList lang={lang} issues={built.review} />
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onClose}
            className={`rounded-lg border px-4 py-2.5 text-[13px] font-bold ${GAP_GHOST}`}>{T("app.cancel")}</button>
          <button type="button" disabled={hasError || built.cabinets.length === 0} onClick={() => generate("add")}
            className={`flex-1 rounded-lg border px-4 py-2.5 text-[13px] font-extrabold disabled:opacity-40 ${GAP_DARK}`}>
            {T("gap.generateUnits")} · {T("gap.addUnits")}
          </button>
          <button type="button" disabled={hasError || built.cabinets.length === 0} onClick={() => generate("replace")}
            className={`flex-1 rounded-lg border px-4 py-2.5 text-[13px] font-extrabold disabled:opacity-40 ${GAP_YELLOW}`}>
            {T("gap.generateUnits")} · {T("gap.replaceUnits")}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

/* =====================================================================
 * 2. DRAW UNIT — drag-lines front elevation editor
 * ===================================================================== */
const VOID_FILL: Record<DrawVoidType, string> = {
  doors: "#e8dcc8", drawers: "#d9c39a", flap: "#cfd4c5", open: "#f1f5f9",
  hanging: "#dbeafe", shoes: "#fde68a", shelves: "#e7e5e4",
};

export function DrawUnitLinesDialog({ lang, settings, existingIds, onClose, onAdd }: {
  lang: EasyLang;
  settings: Settings;
  existingIds: string[];
  onClose: () => void;
  onAdd: (cabinet: Cabinet) => void;
}) {
  const T = mkT(lang);
  const [model, setModel] = useState<DrawUnitModel>(() =>
    createDrawUnitModel({ widthMm: 1200, heightMm: 2100, depthMm: 560, sectionCount: 2, floorCount: 2 }));
  const [selectedVoid, setSelectedVoid] = useState<string | null>(null);
  const [doorStyle, setDoorStyle] = useState("shaker");
  const [handleId, setHandleId] = useState("bar");
  const [drawerText, setDrawerText] = useState("");
  const svgRef = useRef<SVGSVGElement>(null);

  const voids = useMemo(() => {
    const out: Array<{ sectionId: string; sectionIndex: number; xMm: number; wMm: number; voidId: string; type: DrawVoidType; yMm: number; hMm: number; shelfCount?: number; shelfKind?: "fixed" | "adjustable"; drawerHeightsMm?: number[] }> = [];
    let x = 0;
    model.sections.forEach((s, si) => {
      let y = 0;
      for (const v of s.voids) {
        out.push({
          sectionId: s.id, sectionIndex: si, xMm: x, wMm: s.widthMm, voidId: v.id,
          type: v.type, yMm: y, hMm: v.heightMm, shelfCount: v.shelfCount,
          shelfKind: v.shelfKind, drawerHeightsMm: v.drawerHeightsMm,
        });
        y += v.heightMm;
      }
      x += s.widthMm;
    });
    return out;
  }, [model]);
  const sel = voids.find((v) => v.voidId === selectedVoid) ?? voids[0] ?? null;
  const issues = useMemo(() => drawUnitModelIssues(model), [model]);
  const lines = useMemo(() => drawLines(model), [model]);

  const resize = (patch: Partial<Pick<DrawUnitModel, "widthMm" | "heightMm" | "depthMm">>) => {
    setModel((m) => {
      const widthMm = patch.widthMm ?? m.widthMm;
      const heightMm = patch.heightMm ?? m.heightMm;
      const scaleW = widthMm / m.widthMm;
      const scaleH = heightMm / m.heightMm;
      const sections = m.sections.map((s) => ({
        ...s,
        widthMm: Math.max(150, Math.round(s.widthMm * scaleW)),
        voids: s.voids.map((v) => ({ ...v, heightMm: Math.max(80, Math.round(v.heightMm * scaleH)) })),
      }));
      // Re-balance rounding so sums stay exact.
      const wDiff = widthMm - sections.reduce((sum, s) => sum + s.widthMm, 0);
      sections[sections.length - 1].widthMm += wDiff;
      for (const s of sections) {
        const hDiff = heightMm - s.voids.reduce((sum, v) => sum + v.heightMm, 0);
        s.voids[s.voids.length - 1].heightMm += hDiff;
      }
      return { widthMm, heightMm, depthMm: patch.depthMm ?? m.depthMm, sections };
    });
  };

  const cycleVoid = (voidId: string, current: DrawVoidType) => {
    const idx = DRAW_VOID_TYPES.findIndex((v) => v.id === current);
    const next = DRAW_VOID_TYPES[(idx + 1) % DRAW_VOID_TYPES.length].id;
    setModel((m) => setVoidType(m, voidId, next));
  };

  /** Drag an existing shelf/divider line: adjacent voids/sections resize. */
  const startLineDrag = (lineId: string) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const line = lines.find((l) => l.id === lineId);
    if (!line) return;
    const move = (ev: PointerEvent) => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return;
      setModel((m) => {
        const next: DrawUnitModel = JSON.parse(JSON.stringify(m)) as DrawUnitModel;
        if (line.kind === "divider") {
          const xMm = Math.round(((ev.clientX - rect.left) / rect.width) * m.widthMm / 10) * 10;
          let leftEdge = 0;
          for (let i = 0; i < line.index; i++) leftEdge += next.sections[i].widthMm;
          const pair = next.sections[line.index].widthMm + next.sections[line.index + 1].widthMm;
          const leftW = Math.max(150, Math.min(pair - 150, xMm - leftEdge));
          next.sections[line.index].widthMm = leftW;
          next.sections[line.index + 1].widthMm = pair - leftW;
        } else {
          const yFromBottom = Math.round((1 - (ev.clientY - rect.top) / rect.height) * m.heightMm / 10) * 10;
          const section = next.sections.find((s) => s.id === line.sectionId);
          if (!section) return m;
          let below = 0;
          for (let i = 0; i < line.index; i++) below += section.voids[i].heightMm;
          const pair = section.voids[line.index].heightMm + section.voids[line.index + 1].heightMm;
          const lowerH = Math.max(80, Math.min(pair - 80, yFromBottom - below));
          section.voids[line.index].heightMm = lowerH;
          section.voids[line.index + 1].heightMm = pair - lowerH;
        }
        return next;
      });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const addUnit = () => {
    const id = uniqueGapId("draw-unit", existingIds);
    let cab = drawUnitToCabinet(model, {
      id, settings,
      name: `${T("library.drawUnit")} ${gapCm(model.widthMm)}×${gapCm(model.heightMm)}`,
    });
    cab = applyDoorStyleToCabinets([cab], doorStyle)[0];
    cab = applyHandleToCabinets([cab], handleId)[0];
    onAdd({ ...cab, id });
  };

  const W = model.widthMm;
  const H = model.heightMm;
  return (
    <ModalShell lang={lang} title={`${T("library.drawUnit")} · ${T("gap.drawUnitLines")}`} onClose={onClose} wide>
      <p className="mb-3 text-[12.5px] font-semibold text-slate-500">{T("gap.drawHelp")}</p>
      <div className="grid gap-3 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`}
            className="max-h-[52dvh] w-full touch-none rounded-xl border-2 border-slate-300 bg-[#f6f1e7]"
            style={{ aspectRatio: `${W} / ${H}` }}>
            {voids.map((v) => {
              const yTop = H - v.yMm - v.hMm;
              const isSel = sel?.voidId === v.voidId;
              const label = DRAW_VOID_TYPES.find((d) => d.id === v.type);
              return (
                <g key={v.voidId}
                  onClick={() => setSelectedVoid(v.voidId)}
                  onDoubleClick={() => cycleVoid(v.voidId, v.type)}
                  className="cursor-pointer">
                  <rect x={v.xMm + 8} y={yTop + 8} width={Math.max(10, v.wMm - 16)} height={Math.max(10, v.hMm - 16)}
                    rx={18} fill={VOID_FILL[v.type]}
                    stroke={isSel ? "#f59e0b" : "#94a3b8"} strokeWidth={isSel ? 26 : 10} />
                  {v.type === "drawers" && (v.drawerHeightsMm ?? []).slice(0, -1).map((_, i, arr) => {
                    const cum = (v.drawerHeightsMm ?? []).slice(0, i + 1).reduce((s, h) => s + h, 0);
                    return <line key={i} x1={v.xMm + 20} x2={v.xMm + v.wMm - 20}
                      y1={H - v.yMm - cum} y2={H - v.yMm - cum} stroke="#92400e" strokeWidth={8} opacity={0.55} data-n={arr.length} />;
                  })}
                  {(v.type === "shelves" || v.type === "shoes" || v.type === "doors") &&
                    Array.from({ length: Math.min(6, v.shelfCount ?? 0) }, (_, i) => {
                      const y = yTop + (v.hMm / ((v.shelfCount ?? 0) + 1)) * (i + 1);
                      return <line key={i} x1={v.xMm + 24} x2={v.xMm + v.wMm - 24} y1={y} y2={y}
                        stroke="#64748b" strokeWidth={9} strokeDasharray={v.shelfKind === "fixed" ? undefined : "26 16"} />;
                    })}
                  {v.type === "hanging" && (
                    <line x1={v.xMm + 40} x2={v.xMm + v.wMm - 40} y1={yTop + 90} y2={yTop + 90}
                      stroke="#334155" strokeWidth={14} strokeLinecap="round" />
                  )}
                  <text x={v.xMm + v.wMm / 2} y={yTop + v.hMm / 2} textAnchor="middle"
                    fontSize={Math.max(64, Math.min(110, v.wMm / 5))} fontWeight={800} fill="#1e293b"
                    stroke="#ffffff" strokeWidth={10} paintOrder="stroke">
                    {label ? nameOf(lang, label.nameEn, label.nameAr) : v.type}
                  </text>
                  <text x={v.xMm + v.wMm / 2} y={yTop + v.hMm - 56} textAnchor="middle"
                    fontSize={Math.max(54, Math.min(92, v.wMm / 6))} fontWeight={700} fill="#475569"
                    stroke="#ffffff" strokeWidth={8} paintOrder="stroke"
                    style={{ direction: "ltr", unicodeBidi: "embed" }}>
                    {gapCm(v.wMm)}×{gapCm(v.hMm)} cm
                  </text>
                </g>
              );
            })}
            {lines.map((line) => {
              if (line.kind === "divider") {
                return (
                  <g key={line.id}>
                    <line x1={line.positionMm} x2={line.positionMm} y1={0} y2={H}
                      stroke="#f59e0b" strokeWidth={16} className="cursor-ew-resize"
                      onPointerDown={startLineDrag(line.id)} />
                    <g className="cursor-pointer" onClick={() => setModel((m) => deleteLine(m, line.id))}>
                      <circle cx={line.positionMm} cy={70} r={52} fill="#dc2626" />
                      <text x={line.positionMm} y={92} textAnchor="middle" fontSize={72} fontWeight={900} fill="#fff">×</text>
                    </g>
                  </g>
                );
              }
              const section = voids.find((v) => v.sectionId === line.sectionId);
              const x1 = section?.xMm ?? 0;
              const x2 = x1 + (section?.wMm ?? W);
              const y = H - line.positionMm;
              return (
                <g key={line.id}>
                  <line x1={x1} x2={x2} y1={y} y2={y} stroke="#f59e0b" strokeWidth={16}
                    className="cursor-ns-resize" onPointerDown={startLineDrag(line.id)} />
                  <g className="cursor-pointer" onClick={() => setModel((m) => deleteLine(m, line.id))}>
                    <circle cx={x2 - 70} cy={y} r={52} fill="#dc2626" />
                    <text x={x2 - 70} y={y + 22} textAnchor="middle" fontSize={72} fontWeight={900} fill="#fff">×</text>
                  </g>
                </g>
              );
            })}
          </svg>
          <p className="mt-1.5 text-center text-[11.5px] font-bold text-slate-500" dir="ltr">
            {gapCm(W)} × {gapCm(H)} × {gapCm(model.depthMm)} cm
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <GapChip onClick={() => sel && setModel((m) => addShelfLine(m, sel.sectionId, sel.yMm + Math.round(sel.hMm / 2)))}>
              <Plus className="h-3.5 w-3.5" />{T("gap.addShelfLine")}
            </GapChip>
            <GapChip onClick={() => setModel((m) => addDividerLine(m, Math.round(m.widthMm / 2)))}>
              <Plus className="h-3.5 w-3.5" />{T("gap.addDividerLine")}
            </GapChip>
            <GapChip onClick={() => setModel((m) => addFloor(m))}>
              <Plus className="h-3.5 w-3.5" />{T("gap.addFloor")}
            </GapChip>
            <GapChip onClick={() => sel && setModel((m) => addFloor(m, sel.sectionId))}>
              <Plus className="h-3.5 w-3.5" />{T("gap.addSection")}
            </GapChip>
            <GapChip onClick={() => sel && setModel((m) => mergeSections(m, Math.min(sel.sectionIndex, m.sections.length - 2)))}>
              {T("gap.mergeSections")}
            </GapChip>
          </div>
        </div>

        <div className="min-w-0 space-y-3">
          <div className="grid grid-cols-3 gap-2">
            <GapCmInput label={T("inspector.width")} mm={model.widthMm} minMm={250} maxMm={3000}
              onApply={(mm) => resize({ widthMm: mm })} />
            <GapCmInput label={T("inspector.height")} mm={model.heightMm} minMm={250} maxMm={2800}
              onApply={(mm) => resize({ heightMm: mm })} />
            <GapCmInput label={T("inspector.carcassDepth")} mm={model.depthMm} minMm={180} maxMm={900}
              onApply={(mm) => resize({ depthMm: mm })} />
          </div>
          {sel && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
              <p className="mb-1.5 text-[11px] font-semibold text-slate-500">
                {T("gap.selectedVoid")} · {gapCm(sel.wMm)}×{gapCm(sel.hMm)} cm · {T("gap.voidType")}
              </p>
              <div className="flex flex-wrap gap-1">
                {DRAW_VOID_TYPES.map((v) => (
                  <GapChip key={v.id} on={sel.type === v.id}
                    onClick={() => setModel((m) => setVoidType(m, sel.voidId, v.id))}>
                    {nameOf(lang, v.nameEn, v.nameAr)}
                  </GapChip>
                ))}
                <GapChip onClick={() => cycleVoid(sel.voidId, sel.type)}>{T("gap.cycleType")} ↻</GapChip>
              </div>
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                <GapNumInput label={T("gap.shelfCount")} value={sel.shelfCount ?? 0}
                  onApply={(v) => setModel((m) => setVoidShelves(m, sel.voidId, { shelfCount: v }))} />
                <div>
                  <p className="mb-1 text-[11px] font-semibold text-slate-500">{T("inspector.shelvesCount")}</p>
                  <div className="flex flex-wrap gap-1">
                    <GapChip on={sel.shelfKind === "fixed"}
                      onClick={() => setModel((m) => setVoidShelves(m, sel.voidId, { shelfKind: "fixed" }))}>
                      {T("gap.fixedShelf")}
                    </GapChip>
                    <GapChip on={sel.shelfKind !== "fixed"}
                      onClick={() => setModel((m) => setVoidShelves(m, sel.voidId, { shelfKind: "adjustable" }))}>
                      {T("gap.adjustableShelf")}
                    </GapChip>
                  </div>
                </div>
              </div>
              <label className="mt-2.5 block">
                <span className="mb-1 block text-[11px] font-semibold text-slate-500">
                  {T("gap.internalDrawers")} · {T("gap.drawerHeightsCm")}
                </span>
                <span className="flex gap-1.5">
                  <input dir="ltr" value={drawerText}
                    placeholder={(sel.drawerHeightsMm ?? []).map((h) => gapCm(h)).join(", ") || "15, 20, 30"}
                    onChange={(e) => setDrawerText(e.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-center text-sm font-bold outline-none focus:border-amber-500" />
                  <button type="button"
                    onClick={() => {
                      const heights = drawerText.split(/[,\s]+/).map(Number).filter((n) => n > 0).map((n) => n * 10);
                      if (heights.length) setModel((m) => setInternalDrawerHeights(m, sel.voidId, heights));
                    }}
                    className={`shrink-0 rounded-lg border px-3 py-1.5 text-[12px] font-extrabold ${GAP_YELLOW}`}>
                    {T("app.apply")}
                  </button>
                </span>
              </label>
            </div>
          )}
          <div>
            <p className="mb-1.5 text-[11px] font-semibold text-slate-500">{T("gap.doorStyle")}</p>
            <div className="flex flex-wrap gap-1">
              {DOOR_STYLES.map((d) => (
                <GapChip key={d.id} on={doorStyle === d.id} onClick={() => setDoorStyle(d.id)}>
                  <span className="h-3 w-3 rounded-full border border-slate-300" style={{ background: d.swatchColor }} />
                  {nameOf(lang, d.nameEn, d.nameAr)}
                </GapChip>
              ))}
            </div>
            <p className="mb-1.5 mt-3 text-[11px] font-semibold text-slate-500">{T("gap.handleStyles")}</p>
            <div className="flex flex-wrap gap-1">
              {HANDLE_STYLES.map((h) => (
                <GapChip key={h.id} on={handleId === h.id} onClick={() => setHandleId(h.id)}>
                  {nameOf(lang, h.nameEn, h.nameAr)}
                </GapChip>
              ))}
            </div>
          </div>
          <IssueList lang={lang} issues={issues} />
        </div>
      </div>
      <div className="mt-4 flex gap-2">
        <button type="button" onClick={onClose}
          className={`rounded-lg border px-4 py-2.5 text-[13px] font-bold ${GAP_GHOST}`}>{T("app.cancel")}</button>
        <button type="button" onClick={addUnit}
          className={`flex-1 rounded-lg border px-4 py-2.5 text-[13px] font-extrabold ${GAP_YELLOW}`}>
          {T("gap.addUnit")} · {T("action.addToRoom")}
        </button>
      </div>
    </ModalShell>
  );
}

/* =====================================================================
 * 3. DOOR STYLES (16) + HANDLES + HINGES + GRAIN + LED
 * ===================================================================== */
export interface LedRun {
  id: string;
  placement: "under-top" | "shelf" | "side";
  entryId: string;
  lengthMm: number;
  intensity: number;
  colour: string;
}
export const ledQuoteItems = (runs: LedRun[]): GapQuoteCustomItem[] => runs.map((r) => {
  const spec = ledSpecForRun(r.entryId, r.lengthMm);
  const entry = LED_CATALOG.find((e) => e.id === r.entryId);
  return {
    id: `led:${r.id}`,
    labelEn: `LED ${r.placement} ${spec.metres}m`,
    labelAr: `إضاءة LED ${spec.metres}م`,
    qty: 1, unitPrice: spec.price, internalCostPerUnit: Math.round(spec.price * 0.6),
    ...(entry ? {} : {}),
  };
});

const FINISH_SWATCH: Record<string, string> = {
  steel: "#cfd3da", black: "#1f2328", brass: "#c8a359", champagne: "#d4c3a3",
};

export function DoorStylesPanel({ lang, cabinets, selected, onSetCabinets, onToast,
  doorsOpen, setDoorsOpen, frontsHidden, setFrontsHidden, ledRuns, setLedRuns }: {
  lang: EasyLang;
  cabinets: Cabinet[];
  selected: Cabinet | null;
  onSetCabinets: (next: Cabinet[]) => void;
  onToast: (message: string, tone?: "ok" | "warn" | "err") => void;
  doorsOpen: boolean;
  setDoorsOpen: (v: boolean) => void;
  frontsHidden: boolean;
  setFrontsHidden: (v: boolean) => void;
  ledRuns: LedRun[];
  setLedRuns: (next: LedRun[]) => void;
}) {
  const T = mkT(lang);
  const [scope, setScope] = useState<"selected" | "all">("all");
  const [styleId, setStyleId] = useState("flat");
  const [handleId, setHandleId] = useState("bar");
  const [handleSize, setHandleSize] = useState(128);
  const [finish, setFinish] = useState<"steel" | "black" | "brass" | "champagne">("black");
  const [ledPlacement, setLedPlacement] = useState<LedRun["placement"]>("under-top");
  const [ledEntry, setLedEntry] = useState(LED_CATALOG[1].id);
  const [open, setOpen] = useState(true);

  const targets = scope === "all" || !selected ? cabinets : cabinets.filter((c) => c.id === selected.id);
  const applyStyle = (id: string) => {
    setStyleId(id);
    const styled = applyDoorStyleToCabinets(targets, id);
    const byId = new Map(styled.map((c) => [c.id, c]));
    onSetCabinets(cabinets.map((c) => byId.get(c.id) ?? c));
    const card = doorStyleById(id);
    if (card) onToast(`${T("gap.doorStyle")}: ${nameOf(lang, card.nameEn, card.nameAr)}`, "ok");
  };
  const applyHandle = (id: string, fin = finish) => {
    setHandleId(id);
    const styled = applyHandleToCabinets(targets, id, fin);
    const byId = new Map(styled.map((c) => [c.id, c]));
    onSetCabinets(cabinets.map((c) => byId.get(c.id) ?? c));
  };
  const deleteDoor = () => {
    if (!selected) return;
    const strip = (cols: Cabinet["rows"][number]["columns"]): Cabinet["rows"][number]["columns"] =>
      cols.map((c) => ({
        ...c, door: null,
        ...(c.rows ? { rows: c.rows.map((r) => ({ ...r, columns: strip(r.columns) })) } : {}),
      }));
    onSetCabinets(cabinets.map((c) => (c.id === selected.id
      ? { ...c, hasFronts: false, rows: c.rows.map((r) => ({ ...r, columns: strip(r.columns) })) }
      : c)));
    onToast(T("gap.deleteDoor"), "ok");
  };
  const card = doorStyleById(styleId);
  const grain = selected ? grainForFront(styleId, selected.width, selected.height) : null;
  const hinges = selected ? hingeCountForHeight(selected.height) : 0;
  const handleCard = handleStyleById(handleId);
  const ledTotal = ledRuns.reduce((s, r) => s + ledSpecForRun(r.entryId, r.lengthMm).price, 0);

  return (
    <GapSection title={`${T("gap.doorStyles")} · ${T("gap.handleStyles")} · ${T("gap.ledLighting")}`}
      open={open} onToggle={() => setOpen((v) => !v)}>
      <div className="mb-2 flex flex-wrap gap-1.5">
        <GapChip on={scope === "selected"} onClick={() => setScope("selected")}>{T("gap.applySelected")}</GapChip>
        <GapChip on={scope === "all"} onClick={() => setScope("all")}>{T("gap.applyAll")}</GapChip>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {DOOR_STYLES.map((d) => (
          <button key={d.id} type="button" onClick={() => applyStyle(d.id)}
            title={nameOf(lang, d.noteEn, d.noteAr)}
            className={`rounded-xl border p-1.5 text-start transition ${styleId === d.id ? "border-amber-500 bg-amber-50" : "border-slate-200 bg-white hover:border-amber-300"}`}>
            <span className="block h-9 rounded-lg border border-slate-300"
              style={{
                background: d.id === "fluted"
                  ? `repeating-linear-gradient(90deg, ${d.swatchColor} 0 5px, #a9855a 5px 7px)`
                  : d.id === "louver"
                    ? `repeating-linear-gradient(0deg, ${d.swatchColor} 0 5px, #a9855a 5px 7px)`
                    : d.swatchColor,
              }} />
            <span className="mt-1 block truncate text-[11.5px] font-bold text-slate-800">
              {nameOf(lang, d.nameEn, d.nameAr)}
            </span>
            <span className="block text-[10.5px] font-semibold text-slate-400" dir="ltr">
              {d.pricePerM2} /m² · {d.material}
            </span>
          </button>
        ))}
      </div>
      {card && (
        <p className="mt-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11.5px] font-semibold text-slate-600">
          {nameOf(lang, card.noteEn, card.noteAr)}
          {selected && grain && (
            <> · {T("gap.hinges")}: <b dir="ltr">{hinges}</b>
              {" "}· {T("gap.grainDirection")}: {grain.direction}
              {" "}({grain.locked ? T("gap.grainLocked") : T("gap.grainFree")})</>
          )}
        </p>
      )}

      <p className="mb-1.5 mt-3 text-[11px] font-semibold text-slate-500">{T("gap.handleStyles")}</p>
      <div className="flex flex-wrap gap-1">
        {HANDLE_STYLES.map((h) => (
          <GapChip key={h.id} on={handleId === h.id} onClick={() => applyHandle(h.id)}>
            {nameOf(lang, h.nameEn, h.nameAr)}
          </GapChip>
        ))}
      </div>
      {handleCard && handleCard.sizesMm.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <span className="text-[11px] font-semibold text-slate-500">{T("gap.handleSize")}:</span>
          {handleCard.sizesMm.map((s) => (
            <GapChip key={s} on={nearestHandleSize(handleId, handleSize) === s}
              onClick={() => setHandleSize(s)}><span dir="ltr">{s}</span></GapChip>
          ))}
          <span className="ms-1 text-[11px] font-semibold text-slate-500">{T("gap.handleFinish")}:</span>
          {handleCard.finishes.map((f) => (
            <button key={f} type="button" title={f}
              onClick={() => { setFinish(f); applyHandle(handleId, f); }}
              className={`h-6 w-6 rounded-full border-2 ${finish === f ? "border-amber-500" : "border-slate-200"}`}
              style={{ background: FINISH_SWATCH[f] }} />
          ))}
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-1.5">
        <GapChip on={frontsHidden} onClick={() => setFrontsHidden(!frontsHidden)}>
          {frontsHidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          {T("gap.hideDoor")}
        </GapChip>
        <GapChip onClick={deleteDoor}><Trash2 className="h-3.5 w-3.5" />{T("gap.deleteDoor")}</GapChip>
        <GapChip on={doorsOpen} onClick={() => setDoorsOpen(!doorsOpen)}>
          {doorsOpen ? T("gap.closeAll") : T("gap.openAll")}
        </GapChip>
        <GapChip onClick={() => setDoorsOpen(true)}>{T("gap.openSelected")}</GapChip>
      </div>

      <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
        <p className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold text-slate-500">
          <Lightbulb className="h-3.5 w-3.5 text-amber-600" />{T("gap.ledLighting")}
          {ledRuns.length > 0 && <span className="ms-auto" dir="ltr">{ledTotal}</span>}
        </p>
        <div className="flex flex-wrap gap-1">
          {([
            ["under-top", "gap.ledUnderTop"], ["shelf", "gap.ledShelf"], ["side", "gap.ledSide"],
          ] as Array<[LedRun["placement"], EasyKey]>).map(([id, key]) => (
            <GapChip key={id} on={ledPlacement === id} onClick={() => setLedPlacement(id)}>{T(key)}</GapChip>
          ))}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1">
          {LED_CATALOG.map((e) => (
            <GapChip key={e.id} on={ledEntry === e.id} onClick={() => setLedEntry(e.id)}>
              {nameOf(lang, e.nameEn, e.nameAr)}
            </GapChip>
          ))}
        </div>
        <button type="button"
          onClick={() => setLedRuns([...ledRuns, {
            id: `led-${Date.now()}`, placement: ledPlacement, entryId: ledEntry,
            lengthMm: selected?.width ?? 900, intensity: 80, colour: "#ffd9a0",
          }])}
          className={`mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[12.5px] font-extrabold ${GAP_YELLOW}`}>
          <Plus className="h-4 w-4" />{T("gap.ledAdd")}
        </button>
        <ul className="mt-2 space-y-2">
          {ledRuns.map((r) => {
            const spec = ledSpecForRun(r.entryId, r.lengthMm);
            return (
              <li key={r.id} className="rounded-lg bg-white p-2">
                <div className="flex items-center gap-2 text-[11.5px] font-bold text-slate-700">
                  <span className="h-3.5 w-3.5 rounded-full border border-slate-300"
                    style={{ background: r.colour, opacity: 0.35 + r.intensity / 160 }} />
                  <span className="min-w-0 flex-1 truncate">
                    {T(r.placement === "under-top" ? "gap.ledUnderTop" : r.placement === "shelf" ? "gap.ledShelf" : "gap.ledSide")}
                    {" "}· <span dir="ltr">{spec.metres}m · {spec.watts}W · {spec.driverWatts}W</span>
                  </span>
                  <span dir="ltr">{spec.price}</span>
                  <button type="button" aria-label={T("action.delete")}
                    onClick={() => setLedRuns(ledRuns.filter((x) => x.id !== r.id))}
                    className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-1.5 grid grid-cols-[1fr_auto_auto] items-end gap-2">
                  <GapCmInput label={T("measure.length")} mm={r.lengthMm} minMm={100} maxMm={10000}
                    onApply={(mm) => setLedRuns(ledRuns.map((x) => (x.id === r.id ? { ...x, lengthMm: mm } : x)))} />
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-semibold text-slate-500">{T("gap.ledIntensity")} {r.intensity}%</span>
                    <input type="range" min={5} max={100} value={r.intensity} dir="ltr" className="w-24 accent-amber-500"
                      onChange={(e) => setLedRuns(ledRuns.map((x) => (x.id === r.id
                        ? { ...x, intensity: Number(e.target.value) } : x)))} />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-semibold text-slate-500">{T("gap.ledColour")}</span>
                    <input type="color" value={r.colour}
                      onChange={(e) => setLedRuns(ledRuns.map((x) => (x.id === r.id ? { ...x, colour: e.target.value } : x)))}
                      className="h-9 w-11 cursor-pointer rounded border border-slate-200 bg-white p-0.5" />
                  </label>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </GapSection>
  );
}

/* =====================================================================
 * 4. RIGHT-CLICK UNIT QUICK MENU
 * ===================================================================== */
export function UnitQuickMenu({ lang, cabinet, cabinets, x, y, onSetCabinets, onClose,
  onToast, onBuildReplacement, doorsOpen, setDoorsOpen, onEditDimensions, ceilingMm }: {
  lang: EasyLang;
  cabinet: Cabinet;
  cabinets: Cabinet[];
  x: number;
  y: number;
  onSetCabinets: (next: Cabinet[]) => void;
  onClose: () => void;
  onToast: (message: string, tone?: "ok" | "warn" | "err") => void;
  onBuildReplacement: (presetId: string) => Cabinet | null;
  doorsOpen: boolean;
  setDoorsOpen: (v: boolean) => void;
  onEditDimensions: () => void;
  ceilingMm: number;
}) {
  const T = mkT(lang);
  const [openSub, setOpenSub] = useState<string | null>("notch");
  const [notchW, setNotchW] = useState(300);
  const [notchH, setNotchH] = useState(300);
  const [angle, setAngle] = useState(cabinet.plan?.rotDeg ?? 0);
  const [repeatDir, setRepeatDir] = useState<RepeatDirection>("right");
  const [repeatCount, setRepeatCount] = useState(2);
  const [repeatGap, setRepeatGap] = useState(0);
  const [fillerW, setFillerW] = useState(50);
  const [bulkH, setBulkH] = useState(100);
  const [radius, setRadius] = useState(Math.min(300, Math.floor(cabinet.width / 2)));
  const [dims, setDims] = useState({ w: cabinet.width, h: cabinet.height, d: cabinet.depth });

  const apply = (next: Cabinet[], label: string) => {
    onSetCabinets(next);
    onToast(label, "ok");
  };
  const left = Math.max(8, Math.min(x, (typeof window !== "undefined" ? window.innerWidth : 1280) - 308));
  const top = Math.max(8, Math.min(y, (typeof window !== "undefined" ? window.innerHeight : 800) - 560));

  const sub = (id: string, label: string, body: React.ReactNode) => (
    <div key={id} className="border-b border-slate-100 last:border-0">
      <button type="button" onClick={() => setOpenSub(openSub === id ? null : id)}
        className="flex w-full items-center gap-2 px-3 py-2 text-start text-[12.5px] font-bold text-slate-800 hover:bg-amber-50">
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition ${openSub === id ? "rotate-180" : ""}`} />
      </button>
      {openSub === id && <div className="px-3 pb-2.5">{body}</div>}
    </div>
  );
  const applyBtn = (label: string, fn: () => void) => (
    <button type="button" onClick={fn}
      className={`mt-2 flex w-full items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[12px] font-extrabold ${GAP_YELLOW}`}>
      <Check className="h-3.5 w-3.5" />{label}
    </button>
  );

  return (
    <div className="fixed inset-0 z-50" dir={easyDir(lang)} onClick={onClose}
      onContextMenu={(e) => { e.preventDefault(); onClose(); }}>
      <div role="menu" aria-label={cabinet.name}
        className="absolute max-h-[86dvh] w-[300px] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl"
        style={{ left, top, maxHeight: `calc(100dvh - ${top + 12}px)` }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 bg-slate-950 px-3 py-2.5 text-white">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-extrabold text-amber-300">{cabinet.name}</span>
            <span className="block text-[11px] font-semibold text-white/70" dir="ltr">
              {gapCm(cabinet.width)}×{gapCm(cabinet.height)}×{gapCm(cabinet.depth)} cm
            </span>
          </span>
          <button type="button" aria-label={T("app.close")} onClick={onClose}
            className="rounded-lg p-1 text-white/70 hover:bg-white/15"><X className="h-4 w-4" /></button>
        </div>

        {sub("notch", T("gap.quickNotch"), (
          <>
            <div className="grid grid-cols-2 gap-2">
              <GapCmInput label={T("gap.notchWidth")} mm={notchW} minMm={50} maxMm={cabinet.width - 150} onApply={setNotchW} />
              <GapCmInput label={T("gap.notchHeight")} mm={notchH} minMm={50} maxMm={cabinet.height - 150} onApply={setNotchH} />
            </div>
            {applyBtn(T("gap.quickNotch"), () =>
              apply(notchCabinet(cabinets, cabinet.id, { cutWidthMm: notchW, cutHeightMm: notchH }), T("gap.quickNotch")))}
          </>
        ))}
        {sub("angle", T("gap.quickAngle"), (
          <>
            <div className="flex flex-wrap gap-1">
              {[0, 45, 90, 135, 180, 270].map((a) => (
                <GapChip key={a} on={angle === a} onClick={() => setAngle(a)}><span dir="ltr">{a}°</span></GapChip>
              ))}
            </div>
            <div className="mt-2 max-w-36">
              <GapNumInput label={T("gap.angleDeg")} value={angle} suffix="°" onApply={setAngle} />
            </div>
            {applyBtn(T("gap.quickAngle"), () => apply(angleCabinet(cabinets, cabinet.id, angle), `${angle}°`))}
          </>
        ))}
        {sub("handle", T("gap.handleStyles"), (
          <div className="flex flex-wrap gap-1">
            {HANDLE_STYLES.map((h) => (
              <GapChip key={h.id} on={cabinet.handleStyle === h.cabinetStyle}
                onClick={() => apply(
                  cabinets.map((c) => (c.id === cabinet.id
                    ? applyHandleToCabinets([c], h.id, cabinet.handleFinish ?? "black")[0] : c)),
                  nameOf(lang, h.nameEn, h.nameAr))}>
                {nameOf(lang, h.nameEn, h.nameAr)}
              </GapChip>
            ))}
          </div>
        ))}
        {sub("door", T("gap.doorStyle"), (
          <div className="grid grid-cols-2 gap-1">
            {DOOR_STYLES.map((d) => (
              <button key={d.id} type="button"
                onClick={() => apply(
                  cabinets.map((c) => (c.id === cabinet.id ? applyDoorStyleToCabinets([c], d.id)[0] : c)),
                  nameOf(lang, d.nameEn, d.nameAr))}
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-1.5 py-1 text-start text-[11px] font-bold text-slate-700 hover:border-amber-400">
                <span className="h-4 w-4 shrink-0 rounded border border-slate-300" style={{ background: d.swatchColor }} />
                <span className="truncate">{nameOf(lang, d.nameEn, d.nameAr)}</span>
              </button>
            ))}
          </div>
        ))}
        {sub("materials", T("material.title"), (
          <div className="flex flex-wrap gap-1.5">
            {SPACE_SWATCHES.concat(["#8a9a7b", "#c9a876"]).map((c) => (
              <button key={c} type="button" title={c}
                onClick={() => apply(cabinets.map((cab) => (cab.id === cabinet.id
                  ? { ...cab, roomFinishColor: c, frontMaterial: { code: "custom" as const, name: c, color: c } }
                  : cab)), T("material.title"))}
                className="h-8 w-8 rounded-full border-2 border-slate-200 hover:border-amber-500"
                style={{ background: c }} />
            ))}
          </div>
        ))}
        {sub("dims", T("gap.dimensions"), (
          <>
            <div className="grid grid-cols-3 gap-2">
              <GapCmInput label={T("inspector.width")} mm={dims.w} minMm={150} maxMm={3000}
                onApply={(mm) => setDims((d) => ({ ...d, w: mm }))} />
              <GapCmInput label={T("inspector.height")} mm={dims.h} minMm={150} maxMm={3000}
                onApply={(mm) => setDims((d) => ({ ...d, h: mm }))} />
              <GapCmInput label={T("inspector.carcassDepth")} mm={dims.d} minMm={150} maxMm={1000}
                onApply={(mm) => setDims((d) => ({ ...d, d: mm }))} />
            </div>
            {applyBtn(T("gap.dimensions"), () => apply(
              cabinets.map((c) => (c.id === cabinet.id
                ? { ...c, width: dims.w, height: dims.h, depth: dims.d } : c)),
              T("gap.dimensions")))}
            <button type="button" onClick={() => { onClose(); onEditDimensions(); }}
              className={`mt-1.5 flex w-full items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[12px] font-bold ${GAP_GHOST}`}>
              <Pencil className="h-3.5 w-3.5" />{T("action.edit")}
            </button>
          </>
        ))}
        <div className="flex gap-1.5 border-b border-slate-100 px-3 py-2">
          <GapChip on={doorsOpen} onClick={() => setDoorsOpen(!doorsOpen)}>
            {doorsOpen ? T("gap.closeAll") : T("gap.openSelected")}
          </GapChip>
          <GapChip onClick={() => apply(mirrorCabinet(cabinets, cabinet.id), T("gap.quickMirror"))}>
            {T("gap.quickMirror")}
          </GapChip>
          <GapChip onClick={() => apply(mirrorCabinet(cabinets, cabinet.id, { asCopy: true }), T("gap.mirrorCopy"))}>
            <Copy className="h-3.5 w-3.5" />{T("gap.mirrorCopy")}
          </GapChip>
        </div>
        {sub("repeat", T("gap.quickRepeat"), (
          <>
            <div className="flex flex-wrap gap-1">
              {([
                ["right", "gap.right"], ["left", "gap.left"], ["up", "gap.up"],
                ["down", "gap.down"], ["forward", "gap.forward"], ["back", "gap.backDir"],
              ] as Array<[RepeatDirection, EasyKey]>).map(([id, key]) => (
                <GapChip key={id} on={repeatDir === id} onClick={() => setRepeatDir(id)}>{T(key)}</GapChip>
              ))}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <GapNumInput label={T("gap.repeatCount")} value={repeatCount}
                onApply={(v) => setRepeatCount(Math.max(1, Math.min(24, Math.round(v))))} />
              <GapCmInput label={T("gap.repeatGap")} mm={repeatGap} minMm={0} maxMm={1000} onApply={setRepeatGap} />
            </div>
            {applyBtn(T("gap.quickRepeat"), () => apply(
              repeatCabinet(cabinets, cabinet.id, { direction: repeatDir, count: repeatCount, gapMm: repeatGap }),
              T("gap.quickRepeat")))}
          </>
        ))}
        {sub("replace", T("gap.quickReplace"), (
          <div className="grid max-h-44 grid-cols-2 gap-1 overflow-y-auto pe-1">
            {EASY_UNIT_LIBRARY.map((e) => (
              <button key={e.presetId} type="button"
                onClick={() => {
                  const replacement = onBuildReplacement(e.presetId);
                  if (replacement) {
                    apply(replaceCabinetInPlace(cabinets, cabinet.id, replacement), T("gap.quickReplace"));
                    onClose();
                  }
                }}
                className="rounded-lg border border-slate-200 px-1.5 py-1.5 text-start text-[11px] font-bold text-slate-700 hover:border-amber-400">
                <span className="block truncate">{nameOf(lang, e.labelEn, e.labelAr)}</span>
                <span className="block text-[10px] text-slate-400" dir="ltr">{e.defaultCm}</span>
              </button>
            ))}
          </div>
        ))}
        {sub("curve", T("gap.quickCurve"), (
          <>
            <div className="max-w-40">
              <GapCmInput label={T("gap.curveRadius")} mm={radius} minMm={80}
                maxMm={Math.floor(cabinet.width / 2)} onApply={setRadius} />
            </div>
            {applyBtn(T("gap.quickCurve"), () =>
              apply(curveCabinet(cabinets, cabinet.id, { radiusMm: radius }), T("gap.quickCurve")))}
          </>
        ))}
        {sub("filler", `${T("gap.quickFiller")} · ${T("gap.quickBulkhead")}`, (
          <>
            <div className="grid grid-cols-2 gap-2">
              <GapCmInput label={T("gap.fillerWidth")} mm={fillerW} minMm={15} maxMm={300} onApply={setFillerW} />
              <GapCmInput label={T("gap.bulkheadHeight")} mm={bulkH} minMm={30} maxMm={1200} onApply={setBulkH} />
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              <button type="button" className={`rounded-lg border px-2 py-1.5 text-[12px] font-bold ${GAP_GHOST}`}
                onClick={() => apply(addFillerCabinet(cabinets, cabinet.id, { side: "right", widthMm: fillerW }), T("gap.fillerRight"))}>
                {T("gap.fillerRight")}
              </button>
              <button type="button" className={`rounded-lg border px-2 py-1.5 text-[12px] font-bold ${GAP_GHOST}`}
                onClick={() => apply(addFillerCabinet(cabinets, cabinet.id, { side: "left", widthMm: fillerW }), T("gap.fillerLeft"))}>
                {T("gap.fillerLeft")}
              </button>
              <button type="button" className={`rounded-lg border px-2 py-1.5 text-[12px] font-bold ${GAP_GHOST}`}
                onClick={() => apply(addBulkheadCabinet(cabinets, cabinet.id, { heightMm: bulkH }), T("gap.fillerTop"))}>
                {T("gap.fillerTop")}
              </button>
              <button type="button" className={`rounded-lg border px-2 py-1.5 text-[12px] font-extrabold ${GAP_YELLOW}`}
                onClick={() => apply(addBulkheadCabinet(cabinets, cabinet.id, { ceilingMm }), T("gap.quickBulkhead"))}>
                {T("gap.quickBulkhead")}
              </button>
            </div>
          </>
        ))}
      </div>
    </div>
  );
}

/* =====================================================================
 * 5. SHOP DRAWINGS — one click PDF (print window)
 * ===================================================================== */
export function ShopDrawingsPanel({ lang, cabinets, projectName, clientName, companyName, renderUrl }: {
  lang: EasyLang;
  cabinets: Cabinet[];
  projectName: string;
  clientName: string;
  companyName: string;
  renderUrl: string | null;
}) {
  const T = mkT(lang);
  const [open, setOpen] = useState(true);
  const [colour, setColour] = useState(true);
  const [unitTable, setUnitTable] = useState(true);
  const [cover, setCover] = useState(true);
  const [preview, setPreview] = useState(false);
  const html = useMemo(() => buildShopDrawingsHtml({
    projectName: projectName || T("quote.projectName"),
    clientName: clientName || undefined,
    companyName: companyName || undefined,
    dateLabel: new Date().toLocaleDateString(lang === "ar" ? "ar" : "en"),
    cabinets, colour, showUnitTable: unitTable,
    coverImageDataUrl: cover ? renderUrl : null,
    lang,
    titleBlock: { scale: "NTS", revision: "A" },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [projectName, clientName, companyName, cabinets, colour, unitTable, cover, renderUrl, lang]);
  return (
    <GapSection title={T("gap.shopDrawings")} open={open} onToggle={() => setOpen((v) => !v)}>
      <div className="flex flex-wrap gap-1.5">
        <GapChip on={colour} onClick={() => setColour(true)}>{T("gap.colourPrint")}</GapChip>
        <GapChip on={!colour} onClick={() => setColour(false)}>{T("gap.blackWhite")}</GapChip>
        <GapChip on={unitTable} onClick={() => setUnitTable((v) => !v)}>{T("gap.unitTable")}</GapChip>
        <GapChip on={cover && !!renderUrl} onClick={() => setCover((v) => !v)}>
          {T("gap.coverFromRender")}{renderUrl ? "" : " —"}
        </GapChip>
        <GapChip on={preview} onClick={() => setPreview((v) => !v)}>
          <Eye className="h-3.5 w-3.5" />{T("quote.preview")}
        </GapChip>
      </div>
      <p className="mt-2 text-[11.5px] font-semibold text-slate-500">
        {T("gap.plan")} · {T("gap.elevation")} · {T("gap.titleBlock")} · {T("gap.unitsCount", { count: cabinets.length })}
      </p>
      {preview && (
        <iframe title={T("gap.shopDrawings")} srcDoc={html}
          className="mt-2 h-72 w-full rounded-xl border border-slate-300 bg-white" style={{ zoom: 0.55 }} />
      )}
      <button type="button" disabled={cabinets.length === 0} onClick={() => openPrintWindow(html)}
        className={`mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2.5 text-[13px] font-extrabold disabled:opacity-40 ${GAP_YELLOW}`}>
        <Printer className="h-4 w-4" />{T("gap.shopPrint")} · PDF
      </button>
    </GapSection>
  );
}

/* =====================================================================
 * 6. QUOTE RULES — per metre / m² / unit
 * ===================================================================== */
interface QuoteRulesState {
  mode: QuoteRuleMode;
  rate: number;
  rateByType: Record<string, number>;
  labourPct: number;
  labourFlat: number;
  marginPct: number;
  taxPct: number;
  custom: GapQuoteCustomItem[];
  hide: string[];
  rename: Record<string, string>;
}
const QUOTE_RULES_KEY = "khazana.easy.quoteRules.v1";
const defaultQuoteRules = (): QuoteRulesState => {
  try {
    const raw = localStorage.getItem(QUOTE_RULES_KEY);
    if (raw) return { ...defaultQuoteRulesBase(), ...(JSON.parse(raw) as Partial<QuoteRulesState>) };
  } catch { /* offline */ }
  return defaultQuoteRulesBase();
};
const defaultQuoteRulesBase = (): QuoteRulesState => ({
  mode: "per-linear-metre", rate: 1800, rateByType: {},
  labourPct: 10, labourFlat: 0, marginPct: 15, taxPct: 0,
  custom: [], hide: [], rename: {},
});

export function GapQuotePanel({ lang, cabinets, currency, setCurrency, clientName, setClientName,
  companyName, internalUnitCost, extraItems, locked }: {
  lang: EasyLang;
  cabinets: Cabinet[];
  currency: string;
  setCurrency: (v: string) => void;
  clientName: string;
  setClientName: (v: string) => void;
  companyName: string;
  internalUnitCost: number;
  extraItems: GapQuoteCustomItem[];
  locked: boolean;
}) {
  const T = mkT(lang);
  const [open, setOpen] = useState(true);
  const [rules, setRules] = useState<QuoteRulesState>(defaultQuoteRules);
  const [internalView, setInternalView] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [newQty, setNewQty] = useState(1);
  const [newPrice, setNewPrice] = useState(100);
  useEffect(() => {
    try { localStorage.setItem(QUOTE_RULES_KEY, JSON.stringify(rules)); } catch { /* offline */ }
  }, [rules]);
  const patch = (p: Partial<QuoteRulesState>) => setRules((r) => ({ ...r, ...p }));

  const quote = useMemo(() => buildGapQuote({
    units: quoteUnitsFromCabinets(cabinets),
    mode: rules.mode, rate: rules.rate, rateByType: rules.rateByType,
    customItems: [...rules.custom, ...extraItems],
    labourPct: rules.labourPct, labourFlat: rules.labourFlat,
    marginPct: rules.marginPct, taxPct: rules.taxPct,
    currency, hideItemIds: rules.hide, renameItems: rules.rename,
    internalUnitCost,
  }), [cabinets, rules, extraItems, currency, internalUnitCost]);

  const types = useMemo(() => [...new Set(cabinets.map((c) => c.type))], [cabinets]);
  const printQuote = () => {
    const rows = quote.clientLines.map((l) =>
      `<tr><td>${esc(lang === "ar" && l.labelAr ? l.labelAr : l.labelEn)}</td><td>${l.qty} ${esc(l.unitLabel)}</td>`
      + `<td>${l.unitPrice}</td><td>${l.total}</td></tr>`).join("");
    openPrintWindow(`<!doctype html><html lang="${lang}" dir="${easyDir(lang)}"><head><meta charset="utf-8">`
      + `<title>${esc(T("quote.title"))}</title><style>body{font-family:system-ui,sans-serif;margin:40px;color:#0f172a}`
      + `table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #e2e8f0;padding:8px;text-align:start}`
      + `.total{font-size:22px;font-weight:800}</style></head><body>`
      + `<h1>${esc(companyName || T("quote.title"))}</h1>`
      + `<p>${esc(T("quote.clientName"))}: <b>${esc(clientName || "—")}</b> · ${new Date().toLocaleDateString()}</p>`
      + `<table><tr><th>${esc(T("quote.item"))}</th><th>${esc(T("quote.qty"))}</th>`
      + `<th>${esc(T("quote.unitPrice"))}</th><th>${esc(T("quote.lineTotal"))}</th></tr>${rows}</table>`
      + `<p>${esc(T("gap.labour"))}: ${quote.labour} · ${esc(T("gap.margin"))}: ${quote.margin} · ${esc(T("gap.tax"))}: ${quote.tax}</p>`
      + `<p class="total">${esc(T("gap.clientTotal"))}: ${esc(quote.formatted.clientTotal)}</p>`
      + `</body></html>`);
  };

  if (locked) {
    return (
      <GapSection title={T("gap.quoteRules")} open={open} onToggle={() => setOpen((v) => !v)}>
        <p className="flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-2 text-[12.5px] font-bold text-slate-600">
          <Lock className="h-4 w-4" />{T("gap.lockedPrices")} · {T("gap.passwordLock")}
        </p>
      </GapSection>
    );
  }
  return (
    <GapSection title={T("gap.quoteRules")} open={open} onToggle={() => setOpen((v) => !v)}>
      <div className="flex flex-wrap gap-1.5">
        {([
          ["per-linear-metre", "gap.quotePerMetre"], ["per-m2", "gap.quotePerM2"], ["per-unit", "gap.quotePerUnit"],
        ] as Array<[QuoteRuleMode, EasyKey]>).map(([id, key]) => (
          <GapChip key={id} on={rules.mode === id} onClick={() => patch({ mode: id })}>{T(key)}</GapChip>
        ))}
        <GapChip on={internalView} onClick={() => setInternalView((v) => !v)}>{T("gap.internalView")}</GapChip>
      </div>
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <GapNumInput label={`${T("gap.rate")} (${currency})`} value={rules.rate}
          onApply={(v) => patch({ rate: Math.max(0, v) })} />
        <label className="block min-w-0">
          <span className="mb-1 block truncate text-[11px] font-semibold text-slate-500">{T("quote.currency")}</span>
          <input dir="ltr" value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase().slice(0, 4))}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-center text-sm font-bold outline-none focus:border-amber-500 focus:bg-white" />
        </label>
        <GapNumInput label={T("gap.labour")} value={rules.labourPct} suffix="%"
          onApply={(v) => patch({ labourPct: Math.max(0, Math.min(200, v)) })} />
        <GapNumInput label={T("gap.labourFlat")} value={rules.labourFlat}
          onApply={(v) => patch({ labourFlat: Math.max(0, v) })} />
        <GapNumInput label={T("gap.margin")} value={rules.marginPct} suffix="%"
          onApply={(v) => patch({ marginPct: Math.max(0, Math.min(200, v)) })} />
        <GapNumInput label={T("gap.tax")} value={rules.taxPct} suffix="%"
          onApply={(v) => patch({ taxPct: Math.max(0, Math.min(100, v)) })} />
      </div>
      {rules.mode === "per-unit" && types.length > 0 && (
        <div className="mt-2.5">
          <p className="mb-1.5 text-[11px] font-semibold text-slate-500">{T("gap.rateByType")}</p>
          <div className="grid grid-cols-2 gap-2">
            {types.map((tp) => (
              <GapNumInput key={tp} label={tp} value={rules.rateByType[tp] ?? rules.rate}
                onApply={(v) => patch({ rateByType: { ...rules.rateByType, [tp]: Math.max(0, v) } })} />
            ))}
          </div>
        </div>
      )}
      <label className="mt-2.5 block">
        <span className="mb-1 block text-[11px] font-semibold text-slate-500">{T("quote.clientName")}</span>
        <input value={clientName} onChange={(e) => setClientName(e.target.value)}
          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[13px] font-semibold outline-none focus:border-amber-500 focus:bg-white" />
      </label>

      <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
        <p className="mb-1.5 text-[11px] font-semibold text-slate-500">{T("gap.customItem")}</p>
        <div className="grid grid-cols-[minmax(0,1fr)_64px_84px] gap-1.5">
          <input value={newLabel} placeholder={T("gap.itemName")} onChange={(e) => setNewLabel(e.target.value)}
            className="min-w-0 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[12.5px] font-semibold outline-none focus:border-amber-500" />
          <input dir="ltr" type="number" value={newQty} aria-label={T("quote.qty")}
            onChange={(e) => setNewQty(Math.max(0, Number(e.target.value) || 0))}
            className="min-w-0 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-center text-[12.5px] font-bold outline-none" />
          <input dir="ltr" type="number" value={newPrice} aria-label={T("quote.unitPrice")}
            onChange={(e) => setNewPrice(Math.max(0, Number(e.target.value) || 0))}
            className="min-w-0 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-center text-[12.5px] font-bold outline-none" />
        </div>
        <button type="button" disabled={!newLabel.trim()}
          onClick={() => {
            patch({ custom: [...rules.custom, {
              id: `custom-${Date.now()}`, labelEn: newLabel.trim(), labelAr: newLabel.trim(),
              qty: newQty, unitPrice: newPrice,
            }] });
            setNewLabel("");
          }}
          className={`mt-1.5 flex w-full items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[12px] font-extrabold disabled:opacity-40 ${GAP_DARK}`}>
          <Plus className="h-3.5 w-3.5" />{T("gap.addCustomItem")}
        </button>
        {rules.custom.length > 0 && (
          <ul className="mt-1.5 space-y-1">
            {rules.custom.map((c) => (
              <li key={c.id} className="flex items-center gap-2 rounded-lg bg-white px-2 py-1 text-[11.5px] font-semibold text-slate-700">
                <span className="min-w-0 flex-1 truncate">{c.labelEn}</span>
                <span dir="ltr">{c.qty} × {c.unitPrice}</span>
                <button type="button" aria-label={T("action.delete")}
                  onClick={() => patch({ custom: rules.custom.filter((x) => x.id !== c.id) })}
                  className="rounded p-0.5 text-slate-400 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {rules.mode === "per-unit" && cabinets.length > 0 && (
        <ul className="mt-2.5 max-h-52 space-y-1 overflow-y-auto pe-1">
          {cabinets.map((c) => {
            const hidden = rules.hide.includes(c.id);
            return (
              <li key={c.id} className="flex items-center gap-1.5 rounded-lg bg-slate-50 px-2 py-1">
                <label className="flex shrink-0 items-center gap-1 text-[10.5px] font-semibold text-slate-500" title={T("gap.hideItem")}>
                  <input type="checkbox" checked={hidden} className="h-3.5 w-3.5 accent-amber-500"
                    onChange={(e) => patch({ hide: e.target.checked
                      ? [...rules.hide, c.id] : rules.hide.filter((id) => id !== c.id) })} />
                  {T("gap.hideItem")}
                </label>
                <input value={rules.rename[c.id] ?? ""} placeholder={c.name} aria-label={T("gap.renameItem")}
                  onChange={(e) => patch({ rename: { ...rules.rename, [c.id]: e.target.value } })}
                  className="min-w-0 flex-1 rounded border border-slate-200 bg-white px-1.5 py-1 text-[11.5px] font-semibold outline-none focus:border-amber-500" />
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-3 overflow-hidden rounded-xl border border-slate-200">
        <table className="w-full text-[12px]">
          <tbody>
            {quote.lines.map((l) => (
              <tr key={l.id} className={`border-b border-slate-100 ${l.hidden ? "opacity-45" : ""}`}>
                <td className="max-w-[150px] truncate px-2.5 py-1.5 font-semibold text-slate-700">
                  {lang === "ar" && l.labelAr ? l.labelAr : l.labelEn}
                </td>
                <td className="px-1 py-1.5 text-center text-slate-500" dir="ltr">{l.qty} {l.unitLabel}</td>
                <td className="px-2.5 py-1.5 text-end font-bold text-slate-800" dir="ltr">{l.total} {quote.currency}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="space-y-0.5 bg-slate-50 px-3 py-2.5 text-[12px] font-semibold text-slate-600">
          <p className="flex justify-between"><span>{T("quote.subtotal")}</span><span dir="ltr">{quote.itemsSubtotal} {quote.currency}</span></p>
          <p className="flex justify-between"><span>{T("gap.labour")}</span><span dir="ltr">{quote.labour}</span></p>
          <p className="flex justify-between"><span>{T("gap.margin")}</span><span dir="ltr">{quote.margin}</span></p>
          <p className="flex justify-between"><span>{T("gap.tax")}</span><span dir="ltr">{quote.tax}</span></p>
          <p className="flex justify-between text-[15px] font-extrabold text-slate-900">
            <span>{T("gap.clientTotal")}</span><span dir="ltr">{quote.formatted.clientTotal}</span>
          </p>
          {internalView && (
            <>
              <p className="flex justify-between text-red-700">
                <span>{T("gap.internalCost")}</span><span dir="ltr">{quote.formatted.internalCostTotal}</span>
              </p>
              <p className="flex justify-between text-emerald-700">
                <span>{T("gap.profit")} ({quote.profitPctOfClient}%)</span>
                <span dir="ltr">{quote.formatted.profit}</span>
              </p>
            </>
          )}
          <p className="text-[11px] text-slate-400" dir="ltr">
            {quote.linearMetres}m · {quote.areaM2}m² · {quote.unitCount} units
          </p>
        </div>
      </div>
      <button type="button" onClick={printQuote}
        className={`mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2.5 text-[13px] font-extrabold ${GAP_YELLOW}`}>
        <Printer className="h-4 w-4" />{T("gap.printQuote")} · PDF
      </button>
    </GapSection>
  );
}

/* =====================================================================
 * 7. MANUFACTURING — labels / assembly / boards / drilling / kerf / lock
 * ===================================================================== */
export interface SimpleRowLike {
  cabinetName: string; partName: string; quantity: number;
  sizeMm: string; materialLabel: string;
}
export const LOCK_STORAGE_KEY = "khazana.easy.passwordLock.v1";
export const readPasswordLock = (): PasswordLock | null => {
  try {
    const raw = localStorage.getItem(LOCK_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PasswordLock) : null;
  } catch { return null; }
};

const partsFromRows = (rows: SimpleRowLike[], cabinets: Cabinet[]): Part[] =>
  rows.map((r, i) => {
    const m = r.sizeMm.match(/(\d+(?:\.\d+)?)\s*×\s*(\d+(?:\.\d+)?)/);
    const cab = cabinets.find((c) => c.name === r.cabinetName);
    const material = /mdf/i.test(r.materialLabel) ? "mdf"
      : /back|ظهر/i.test(r.materialLabel) ? "back"
      : /glass|زجاج/i.test(r.materialLabel) ? "glass" : "plywood";
    return {
      cabId: cab?.id ?? `row-${i}`, cabName: r.cabinetName, name: r.partName,
      w: m ? Number(m[1]) : 0, h: m ? Number(m[2]) : 0, qty: r.quantity,
      material, thickness: material === "mdf" ? 19 : material === "back" ? 5 : 17,
      band: { top: false, bottom: false, left: false, right: false },
      holes: [], grooves: [], shape: "rect" as const, outline: [], grain: false, note: "",
    };
  });

export function ManufacturingGapPanel({ lang, cabinets, selected, simpleRows, projectName,
  settings, onSetSettings, locked, setLocked, onToast }: {
  lang: EasyLang;
  cabinets: Cabinet[];
  selected: Cabinet | null;
  simpleRows: SimpleRowLike[];
  projectName: string;
  settings: Settings;
  onSetSettings?: (next: Settings) => void;
  locked: boolean;
  setLocked: (v: boolean) => void;
  onToast: (message: string, tone?: "ok" | "warn" | "err") => void;
}) {
  const T = mkT(lang);
  const [open, setOpen] = useState(true);
  const [boardPrices, setBoardPrices] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem("khazana.easy.boardPrices.v1");
      if (raw) return JSON.parse(raw) as Record<string, number>;
    } catch { /* offline */ }
    return Object.fromEntries(BOARD_LIBRARY.map((b) => [b.id, b.pricePerSheet]));
  });
  const [fitting, setFitting] = useState<DrillingFitting>("minifix");
  const [drilling, setDrilling] = useState<Record<DrillingFitting, DrillingSetting>>(() => ({
    minifix: { ...DRILLING_DEFAULTS.minifix },
    confirmat: { ...DRILLING_DEFAULTS.confirmat },
    dowel: { ...DRILLING_DEFAULTS.dowel },
  }));
  const [mfg, setMfg] = useState<ManufacturingSettings>({ ...MANUFACTURING_DEFAULTS });
  const [password, setPassword] = useState("");
  const [hasLock, setHasLock] = useState<boolean>(() => !!readPasswordLock());
  useEffect(() => {
    try { localStorage.setItem("khazana.easy.boardPrices.v1", JSON.stringify(boardPrices)); } catch { /* offline */ }
  }, [boardPrices]);

  const parts = useMemo(() => partsFromRows(simpleRows, cabinets), [simpleRows, cabinets]);
  const labels = useMemo(
    () => buildPartLabels(parts, { projectName, lang }), [parts, projectName, lang]);
  const assembly = useMemo(
    () => (selected ? assemblyReportForUnit(selected, parts) : null), [selected, parts]);
  const drillIssues = useMemo(
    () => validateDrillingSettings(drilling, settings.bodyThk), [drilling, settings.bodyThk]);
  const mfgIssues = useMemo(() => validateManufacturingSettings(mfg), [mfg]);
  const joint = fittingsForJoint(fitting, selected?.height ?? 720, drilling[fitting]);
  const d = drilling[fitting];
  const patchDrill = (p: Partial<DrillingSetting>) =>
    setDrilling((s) => ({ ...s, [fitting]: { ...s[fitting], ...p } }));

  return (
    <GapSection title={`${T("gap.partLabels")} · ${T("gap.boardLibrary")} · ${T("gap.drilling")}`}
      open={open} onToggle={() => setOpen((v) => !v)}>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" disabled={labels.length === 0}
          onClick={() => openPrintWindow(partLabelsHtml(labels, `${T("gap.partLabels")} — ${projectName}`))}
          className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2.5 text-[12.5px] font-extrabold disabled:opacity-40 ${GAP_YELLOW}`}>
          <Printer className="h-4 w-4" />{T("gap.labelsPrint")} ({labels.length})
        </button>
        <button type="button" disabled={!assembly}
          onClick={() => assembly && openPrintWindow(
            `<!doctype html><html lang="${lang}" dir="${easyDir(lang)}"><head><meta charset="utf-8">`
            + `<title>${esc(T("gap.assemblyReport"))}</title><style>body{font-family:system-ui,sans-serif;margin:36px}`
            + `table{border-collapse:collapse}td,th{border:1px solid #cbd5e1;padding:5px 9px}</style></head><body>`
            + `<h1>${esc(T("gap.assemblyReport"))}</h1><h2>${esc(assembly.title)}</h2><ol>`
            + (lang === "ar" ? assembly.stepsAr : assembly.stepsEn).map((s) => `<li>${esc(s)}</li>`).join("")
            + `</ol></body></html>`)}
          className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2.5 text-[12.5px] font-extrabold disabled:opacity-40 ${GAP_DARK}`}>
          <FileText className="h-4 w-4" />{T("gap.assemblyPrint")}
        </button>
      </div>
      {assembly && (
        <div className="mt-2.5 rounded-xl bg-slate-50 p-2.5">
          <p className="truncate text-[12.5px] font-extrabold text-slate-800">
            {T("gap.assemblyReport")} · {assembly.title}
          </p>
          <p className="mt-0.5 text-[11.5px] font-semibold text-slate-500" dir="ltr">
            doors {assembly.hardware.doors} · drawers {assembly.hardware.drawers} · hinges {assembly.hardware.hinges}
            {" "}· handles {assembly.hardware.handles} · shelves {assembly.hardware.shelves}
          </p>
          <ol className="mt-1.5 list-decimal space-y-0.5 ps-5 text-[11.5px] font-semibold text-slate-600">
            {(lang === "ar" ? assembly.stepsAr : assembly.stepsEn).slice(0, 6).map((s, i) => <li key={i}>{s}</li>)}
          </ol>
        </div>
      )}

      <p className="mb-1.5 mt-3 text-[11px] font-semibold text-slate-500">{T("gap.boardLibrary")}</p>
      {locked ? (
        <p className="flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-2 text-[12.5px] font-bold text-slate-600">
          <Lock className="h-4 w-4" />{T("gap.lockedPrices")}
        </p>
      ) : (
        <ul className="space-y-1">
          {BOARD_LIBRARY.map((b) => (
            <li key={b.id} className="flex items-center gap-2 rounded-lg bg-slate-50 px-2 py-1">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12px] font-bold text-slate-700">{nameOf(lang, b.nameEn, b.nameAr)}</span>
                <span className="block text-[10.5px] font-semibold text-slate-400" dir="ltr">
                  {b.thicknessMm}mm · {b.sheetWMm}×{b.sheetHMm}{b.grain ? " · grain" : ""}
                </span>
              </span>
              <span className="w-28 shrink-0">
                <GapNumInput label={T("gap.boardPrice")} value={boardPrices[b.id] ?? b.pricePerSheet}
                  onApply={(v) => setBoardPrices((s) => ({ ...s, [b.id]: Math.max(0, v) }))} />
              </span>
            </li>
          ))}
        </ul>
      )}

      <p className="mb-1.5 mt-3 text-[11px] font-semibold text-slate-500">{T("gap.drilling")} · {T("gap.drillingFitting")}</p>
      <div className="flex flex-wrap gap-1.5">
        {([
          ["minifix", "gap.minifix"], ["confirmat", "gap.confirmat"], ["dowel", "gap.dowel"],
        ] as Array<[DrillingFitting, EasyKey]>).map(([id, key]) => (
          <GapChip key={id} on={fitting === id} onClick={() => setFitting(id)}>{T(key)}</GapChip>
        ))}
        <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-1 text-[11.5px] font-bold text-amber-800">
          {T("gap.fittingsCount", { count: joint.count })}
          <span dir="ltr" className="ms-1 text-[10.5px]">{joint.positionsMm.join(", ")}</span>
        </span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        <GapNumInput label={T("gap.holeDia")} value={d.holeDiaMm} onApply={(v) => patchDrill({ holeDiaMm: v })} />
        <GapNumInput label={T("gap.holeDepth")} value={d.holeDepthMm} onApply={(v) => patchDrill({ holeDepthMm: v })} />
        <GapNumInput label={T("gap.edgeDistance")} value={d.edgeDistanceMm} onApply={(v) => patchDrill({ edgeDistanceMm: v })} />
        <GapNumInput label={T("gap.spacing")} value={d.spacingMm} onApply={(v) => patchDrill({ spacingMm: v })} />
        <GapNumInput label={T("gap.endOffset")} value={d.endOffsetMm} onApply={(v) => patchDrill({ endOffsetMm: v })} />
      </div>
      <IssueList lang={lang} issues={drillIssues} />

      <p className="mb-1.5 mt-3 text-[11px] font-semibold text-slate-500">
        {T("gap.kerf")} · {T("gap.trim")} · {T("gap.edgeBand")}
      </p>
      <div className="grid grid-cols-3 gap-2">
        <GapNumInput label={T("gap.kerfMm")} value={mfg.kerfMm} onApply={(v) => setMfg((s) => ({ ...s, kerfMm: v }))} />
        <GapNumInput label={T("gap.trimMm")} value={mfg.trimMm} onApply={(v) => setMfg((s) => ({ ...s, trimMm: v }))} />
        <GapNumInput label={T("gap.edgeBandMm")} value={mfg.edgeBandThicknessMm}
          onApply={(v) => setMfg((s) => ({ ...s, edgeBandThicknessMm: v }))} />
        <GapNumInput label={T("gap.partClearance")} value={mfg.partClearanceMm}
          onApply={(v) => setMfg((s) => ({ ...s, partClearanceMm: v }))} />
        <GapNumInput label={T("gap.sheetMargin")} value={mfg.sheetMarginMm}
          onApply={(v) => setMfg((s) => ({ ...s, sheetMarginMm: v }))} />
        <label className="flex items-end gap-1.5 pb-2 text-[11.5px] font-semibold text-slate-600">
          <input type="checkbox" checked={mfg.edgeBandDeduction} className="h-4 w-4 accent-amber-500"
            onChange={(e) => setMfg((s) => ({ ...s, edgeBandDeduction: e.target.checked }))} />
          {T("gap.edgeBandDeduction")}
        </label>
      </div>
      <IssueList lang={lang} issues={mfgIssues} />
      {onSetSettings && (
        <button type="button"
          onClick={() => {
            onSetSettings({
              ...settings,
              bitDiameter: mfg.kerfMm,
              edgeBandThicknessMm: mfg.edgeBandThicknessMm,
              edgeBandDeductionEnabled: mfg.edgeBandDeduction,
              partClearance: mfg.partClearanceMm,
              sheetMargin: mfg.sheetMarginMm,
            });
            onToast(T("gap.applySettings"), "ok");
          }}
          className={`mt-2 flex w-full items-center justify-center gap-1 rounded-lg border px-2 py-2 text-[12.5px] font-extrabold ${GAP_DARK}`}>
          <Check className="h-4 w-4" />{T("gap.applySettings")}
        </button>
      )}

      <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
        <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
          {locked ? <Lock className="h-3.5 w-3.5" /> : <LockOpen className="h-3.5 w-3.5" />}
          {T("gap.passwordLock")} · {T("gap.lockedPrices")}
        </p>
        <div className="flex gap-1.5">
          <input type="password" value={password} placeholder={T("gap.password")}
            onChange={(e) => setPassword(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[13px] font-semibold outline-none focus:border-amber-500" />
          {!hasLock && (
            <button type="button" disabled={password.length < 3}
              onClick={() => {
                try { localStorage.setItem(LOCK_STORAGE_KEY, JSON.stringify(makePasswordLock(password))); } catch { /* offline */ }
                setHasLock(true); setLocked(true); setPassword("");
                onToast(T("gap.setPassword"), "ok");
              }}
              className={`shrink-0 rounded-lg border px-3 py-2 text-[12px] font-extrabold disabled:opacity-40 ${GAP_YELLOW}`}>
              {T("gap.setPassword")}
            </button>
          )}
          {hasLock && locked && (
            <button type="button"
              onClick={() => {
                if (verifyPasswordSimple(password, readPasswordLock())) {
                  setLocked(false); setPassword(""); onToast(T("gap.unlock"), "ok");
                } else onToast(T("gap.wrongPassword"), "warn");
              }}
              className={`shrink-0 rounded-lg border px-3 py-2 text-[12px] font-extrabold ${GAP_YELLOW}`}>
              {T("gap.unlock")}
            </button>
          )}
          {hasLock && !locked && (
            <>
              <button type="button" onClick={() => setLocked(true)}
                className={`shrink-0 rounded-lg border px-3 py-2 text-[12px] font-extrabold ${GAP_DARK}`}>
                {T("gap.lockNow")}
              </button>
              <button type="button"
                onClick={() => {
                  try { localStorage.removeItem(LOCK_STORAGE_KEY); } catch { /* offline */ }
                  setHasLock(false); setLocked(false); onToast(T("gap.removePassword"), "ok");
                }}
                className={`shrink-0 rounded-lg border px-3 py-2 text-[12px] font-bold ${GAP_GHOST}`}>
                {T("gap.removePassword")}
              </button>
            </>
          )}
        </div>
      </div>
    </GapSection>
  );
}

/* =====================================================================
 * 8. MY UNITS · RECENT PROJECTS · MEASUREMENTS · SETTINGS SEARCH
 * ===================================================================== */
export function MyUnitsPanel({ lang, selected, existingIds, onAdd, onToast }: {
  lang: EasyLang;
  selected: Cabinet | null;
  existingIds: string[];
  onAdd: (cabinet: Cabinet) => void;
  onToast: (message: string, tone?: "ok" | "warn" | "err") => void;
}) {
  const T = mkT(lang);
  const [open, setOpen] = useState(true);
  const [units, setUnits] = useState<MyUnit[]>(() => {
    try { return deserializeMyUnits(localStorage.getItem(MY_UNITS_STORAGE_KEY)).units; }
    catch { return []; }
  });
  const persist = (next: MyUnit[]) => {
    setUnits(next);
    try { localStorage.setItem(MY_UNITS_STORAGE_KEY, serializeMyUnits(next)); } catch { /* offline */ }
  };
  return (
    <GapSection title={T("gap.myUnits")} open={open} onToggle={() => setOpen((v) => !v)}>
      <button type="button" disabled={!selected}
        onClick={() => {
          if (!selected) return;
          const unit = myUnitFromCabinet(selected, selected.name, new Date().toLocaleDateString());
          persist([...units.filter((u) => u.id !== unit.id), unit]);
          onToast(T("gap.saveToMyUnits"), "ok");
        }}
        className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[12.5px] font-extrabold disabled:opacity-40 ${GAP_YELLOW}`}>
        <Save className="h-4 w-4" />{T("gap.saveToMyUnits")}
      </button>
      {units.length === 0 ? (
        <p className="mt-2 text-[12px] font-semibold text-slate-500">{T("gap.noResults")}</p>
      ) : (
        <ul className="mt-2 space-y-1">
          {units.map((u) => (
            <li key={u.id} className="flex items-center gap-2 rounded-lg bg-slate-50 px-2 py-1.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12px] font-bold text-slate-700">{u.nameEn}</span>
                <span className="block text-[10.5px] font-semibold text-slate-400" dir="ltr">
                  {gapCm(u.cabinet.width)}×{gapCm(u.cabinet.height)}×{gapCm(u.cabinet.depth)} cm
                  {u.savedAtLabel ? ` · ${u.savedAtLabel}` : ""}
                </span>
              </span>
              <button type="button" onClick={() => onAdd(cabinetFromMyUnit(u, existingIds))}
                className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11.5px] font-extrabold ${GAP_DARK}`}>
                <Plus className="inline h-3.5 w-3.5" /> {T("app.add")}
              </button>
              <button type="button" aria-label={T("action.delete")}
                onClick={() => persist(units.filter((x) => x.id !== u.id))}
                className="shrink-0 rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600">
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </GapSection>
  );
}

const RECENT_KEY = "khazana.easy.recentProjects.v1";
export function RecentProjectsPanel({ lang, currentName, onOpenProjectFile }: {
  lang: EasyLang;
  currentName: string;
  onOpenProjectFile?: () => void;
}) {
  const T = mkT(lang);
  const [recent, setRecent] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch { return []; }
  });
  useEffect(() => {
    const name = currentName.trim();
    if (!name) return;
    setRecent((prev) => {
      const next = [name, ...prev.filter((n) => n !== name)].slice(0, 8);
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* offline */ }
      return next;
    });
  }, [currentName]);
  if (recent.length === 0) return null;
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white px-3 py-2.5">
      <p className="mb-1.5 flex items-center gap-1.5 text-[12px] font-bold text-slate-700">
        <FolderOpen className="h-4 w-4 text-amber-600" />{T("gap.recentProjects")}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {recent.map((name) => (
          <GapChip key={name} on={name === currentName} onClick={() => onOpenProjectFile?.()}>
            <span className="max-w-36 truncate">{name}</span>
          </GapChip>
        ))}
      </div>
    </section>
  );
}

export type MeasureMode = "off" | "all" | "selected";
export function MeasurementsOverlay({ lang, cabinets, selectedId, mode, unit }: {
  lang: EasyLang;
  cabinets: Cabinet[];
  selectedId: string | null;
  mode: MeasureMode;
  unit: "cm" | "mm";
}) {
  const T = mkT(lang);
  if (mode === "off" || cabinets.length === 0) return null;
  const items = measurementsOverlay(cabinets, unit)
    .filter((i) => mode === "all" || i.cabinetId === selectedId);
  const selected = items.find((i) => i.cabinetId === selectedId) ?? items[0];
  return (
    <div className="pointer-events-none absolute inset-x-3 bottom-20 z-10 flex flex-col items-center gap-1.5">
      {selected && (
        <p className="rounded-full bg-slate-950/90 px-3.5 py-1.5 text-[12px] font-extrabold text-amber-300 shadow-xl">
          <Ruler className="me-1 inline h-3.5 w-3.5" />
          {selected.label} · <span dir="ltr">{selected.sizeLabel}</span>
          {" "}· {T("inspector.elevation")} <span dir="ltr">{selected.elevationLabel}</span>
        </p>
      )}
      {mode === "all" && (
        <div className="flex max-w-full items-center gap-0 overflow-x-auto rounded-lg shadow" dir="ltr"
          aria-label={T("gap.measurements")}>
          {items.map((i) => (
            <span key={i.cabinetId}
              className={`shrink-0 border-y border-s px-1.5 py-0.5 text-center text-[10px] font-bold ${i.cabinetId === selectedId ? "border-amber-500 bg-amber-400 text-slate-950" : "border-slate-300 bg-white/92 text-slate-700"}`}
              title={`${i.label} ${i.sizeLabel}`}>
              {formatMeasure(cabinets.find((c) => c.id === i.cabinetId)?.width ?? 0, unit)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function SettingsSearchBox({ lang, onJump }: {
  lang: EasyLang;
  onJump: (entryId: string) => void;
}) {
  const T = mkT(lang);
  const [query, setQuery] = useState("");
  const results = useMemo(
    () => (query.trim() ? settingsSearchFilter(EASY_SETTINGS_INDEX, query) : []), [query]);
  return (
    <div className="relative mb-3">
      <label className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 shadow-sm">
        <Search className="h-4 w-4 shrink-0 text-slate-400" />
        <input value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder={T("gap.settingsSearch")}
          className="w-full min-w-0 bg-transparent py-2 text-[12.5px] font-semibold outline-none" />
        {query && (
          <button type="button" aria-label={T("app.close")} onClick={() => setQuery("")}
            className="rounded p-0.5 text-slate-400 hover:text-slate-700"><X className="h-4 w-4" /></button>
        )}
      </label>
      {query.trim() && (
        <ul className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-2xl">
          {results.length === 0 && (
            <li className="px-2.5 py-2 text-[12px] font-semibold text-slate-500">{T("gap.noResults")}</li>
          )}
          {results.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => { onJump(r.id); setQuery(""); }}
                className="w-full rounded-lg px-2.5 py-2 text-start hover:bg-amber-50">
                <span className="block truncate text-[12.5px] font-bold text-slate-800">
                  {nameOf(lang, r.labelEn, r.labelAr)}
                </span>
                <span className="block text-[11px] font-semibold text-slate-400">
                  {nameOf(lang, r.sectionEn, r.sectionAr)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
