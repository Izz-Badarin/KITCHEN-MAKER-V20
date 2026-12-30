/**
 * باني المساحة — Khazana 4.0 Space Builder modal (معالج المطبخ).
 *
 * Order exactly as the videos: type cards (مطبخ/دولاب/دريسنج/وحدات تلفاز/
 * غرفة غسيل/مغاسل) → ① الشكل والمقاسات (draggable dotted plan, live angle
 * + length pills, click length to type, add column/beam/door/window on the
 * back wall, column editor, wall popup, door swing arc) → ② الوحدات →
 * ③ الأجهزة → ④ الشكل → ⑤ المراجعة (plan + back-wall elevation, drag/swap
 * units, warnings, delete/add/auto-apply, left/right, إنشاء المطبخ).
 * White modal, blue selected cards, yellow التالي. All geometry is pure
 * src/lib/easySpaceBuilder; generation is one undoable onGenerate call,
 * methodId null, carcass depth as reviewed.
 */
import { useMemo, useRef, useState } from "react";
import {
  AlertTriangle, ArrowLeft, ArrowRight, Bath, Check, CookingPot, Droplets, Fan,
  Flame, Plus, Refrigerator, Shirt, Sparkles, Trash2, Tv, UtensilsCrossed,
  WashingMachine, X,
} from "lucide-react";
import type { Cabinet, Settings } from "../../types";
import { dir as easyDir, t as et, type EasyKey, type EasyLang } from "../../lib/easyI18n";
import {
  addSbReviewUnit, buildSbSpecs, defaultSbConfig, defaultSbPoints, deleteSbReviewUnit,
  dragSbCorner, dragSbOpening, generateSbCabinets, moveSbReviewUnit, resizeSbReviewUnit,
  sbOpeningFromRight, sbPointAngles, sbReviewWarnings, sbWallCount, sbWallEndpoints,
  sbWallLengths, sbWallPoint, setSbOpeningFromLeft, setSbOpeningFromRight, setSbWallLength,
  swapSbReviewUnits,
  type SbApplianceKind, type SbConfig, type SbCornerStyle, type SbIsland, type SbLayout,
  type SbOpening, type SbPoint, type SbReviewUnit, type SbSpecial, type SbType,
  type SbUpperCorner, type SbUpperMode,
} from "../../lib/easySpaceBuilder";

type TFn = (key: EasyKey, vars?: Record<string, string | number>) => string;
const cm = (mm: number) => Math.round(mm / 10);
const BLUE_ON = "border-blue-600 bg-blue-50 text-blue-800 ring-2 ring-blue-200";
const CARD_OFF = "border-slate-200 bg-white text-slate-700 hover:border-blue-300";
const YELLOW = "bg-amber-400 text-slate-950 hover:bg-amber-300 border-amber-500";
const GHOST = "bg-white text-slate-700 hover:bg-slate-100 border-slate-200";

const TYPES: Array<{ id: SbType; key: EasyKey; icon: typeof UtensilsCrossed }> = [
  { id: "kitchen", key: "sb.typeKitchen", icon: UtensilsCrossed },
  { id: "wardrobe", key: "sb.typeWardrobe", icon: Shirt },
  { id: "dressing", key: "sb.typeDressing", icon: Sparkles },
  { id: "tv", key: "sb.typeTv", icon: Tv },
  { id: "laundry", key: "sb.typeLaundry", icon: WashingMachine },
  { id: "vanity", key: "sb.typeVanity", icon: Bath },
];
const LAYOUTS: Array<{ id: SbLayout; key: EasyKey; glyph: string }> = [
  { id: "straight", key: "sb.layoutStraight", glyph: "▬" },
  { id: "L", key: "sb.layoutL", glyph: "⌐" },
  { id: "U", key: "sb.layoutU", glyph: "⊔" },
  { id: "parallel", key: "sb.layoutParallel", glyph: "☰" },
];
const STEPS: EasyKey[] = ["sb.step1", "sb.step2", "sb.step3", "sb.step4", "sb.step5"];
const STEP_NUM = ["①", "②", "③", "④", "⑤"];
const WALL_KEY: EasyKey[] = ["sb.wallBack", "sb.wallLeft", "sb.wallRight"];

function Card({ on, onClick, children, className = "" }: {
  on?: boolean; onClick: () => void; children: React.ReactNode; className?: string;
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={!!on}
      className={`rounded-xl border-2 px-2 py-2.5 text-[12.5px] font-extrabold transition ${on ? BLUE_ON : CARD_OFF} ${className}`}>
      {children}
    </button>
  );
}
function SectionTitle({ children }: { children: React.ReactNode }) {
  return <p className="mb-1.5 mt-4 text-[12px] font-extrabold text-slate-500 first:mt-0">{children}</p>;
}
function CmField({ label, mm, onApply, minMm = 0, maxMm = 12000 }: {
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
      <span className="mb-1 block truncate text-[11px] font-bold text-slate-500">{label}</span>
      <span className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 focus-within:border-blue-500 focus-within:bg-white">
        <input dir="ltr" inputMode="decimal" value={draft ?? String(cm(mm))}
          onChange={(e) => setDraft(e.target.value)} onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") { commit(); (e.target as HTMLInputElement).blur(); } }}
          className="w-full min-w-0 bg-transparent py-1.5 text-center text-sm font-extrabold text-slate-900 outline-none" />
        <span className="text-[11px] font-bold text-slate-400">cm</span>
      </span>
    </label>
  );
}

export function SpaceBuilderDialog({ lang, settings, existingIds, initialWallMm, ceilingMm, onClose, onGenerate }: {
  lang: EasyLang;
  settings: Settings;
  existingIds: string[];
  initialWallMm: number;
  ceilingMm: number;
  onClose: () => void;
  onGenerate: (cabinets: Cabinet[], mode: "add" | "replace", toast?: string) => void;
}) {
  const T: TFn = (key, vars) => et(lang, key, vars);
  const [phase, setPhase] = useState<"type" | 1 | 2 | 3 | 4 | 5>("type");
  const [config, setConfig] = useState<SbConfig>(() => ({
    ...defaultSbConfig(),
    ceilingMm: ceilingMm > 2800 ? ceilingMm : 2800, // Khazana default 280cm
  }));
  const [pts, setPts] = useState<SbPoint[]>(() => defaultSbPoints("U", initialWallMm || 4200, 3000));
  const [openings, setOpenings] = useState<SbOpening[]>([
    { id: "sb-win-1", kind: "window", wallIndex: 0, posMm: 1500, widthMm: 1200, protrusionMm: 0, sillMm: 1100, heightMm: 1200 },
  ]);
  const [selOpeningId, setSelOpeningId] = useState<string | null>(null);
  const [planTab, setPlanTab] = useState<"plan" | "elevation">("plan");
  const [elevWall, setElevWall] = useState(0);
  const [wallPopup, setWallPopup] = useState<{ wallIndex: number; x: number; y: number } | null>(null);
  const [editingWall, setEditingWall] = useState<number | null>(null);
  const [reviewUnits, setReviewUnits] = useState<SbReviewUnit[] | null>(null);
  const [selUnitId, setSelUnitId] = useState<string | null>(null);
  const [createMode, setCreateMode] = useState<"add" | "replace">("replace");
  const [dragDx, setDragDx] = useState(0);
  const planRef = useRef<SVGSVGElement>(null);
  const elevRef = useRef<SVGSVGElement>(null);
  const seq = useRef(1);

  const built = useMemo(
    () => buildSbSpecs(config, pts, openings, settings),
    [config, pts, openings, settings],
  );
  const wallLens = sbWallLengths(config.layout, pts);
  const angles = sbPointAngles(config.layout, pts);
  const units = reviewUnits ?? built.cabinets;
  const selUnit = units.find((u) => u.id === selUnitId) ?? units[0] ?? null;
  const selOpening = openings.find((o) => o.id === selOpeningId) ?? null;
  const warnings = useMemo(
    () => [...built.review.filter((r) => r.level !== "info"), ...sbReviewWarnings(units, wallLens)],
    [built, units, wallLens],
  );
  const patch = (p: Partial<SbConfig>) => { setConfig((c) => ({ ...c, ...p })); setReviewUnits(null); };
  const setLayout = (layout: SbLayout) => {
    patch({ layout });
    setPts(defaultSbPoints(layout, wallLens[0] || initialWallMm || 4200, wallLens[1] || 3000));
    setOpenings((os) => os.filter((o) => o.wallIndex < sbWallCount(layout)));
    setWallPopup(null);
  };

  /* ---------- plan pointer geometry ---------- */
  const bounds = useMemo(() => {
    const xs = pts.map((p) => p.x);
    const zs = pts.map((p) => p.z);
    const pad = 750;
    return {
      minX: Math.min(...xs, 0) - pad, minZ: Math.min(...zs, 0) - pad,
      w: Math.max(...xs) - Math.min(...xs, 0) + pad * 2,
      h: Math.max(...zs, 1600) - Math.min(...zs, 0) + pad * 2,
    };
  }, [pts]);
  const toPlanMm = (clientX: number, clientY: number): SbPoint => {
    const rect = planRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, z: 0 };
    return {
      x: bounds.minX + ((clientX - rect.left) / rect.width) * bounds.w,
      z: bounds.minZ + ((clientY - rect.top) / rect.height) * bounds.h,
    };
  };
  const dragWith = (onMove: (p: SbPoint) => void) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const move = (ev: PointerEvent) => onMove(toPlanMm(ev.clientX, ev.clientY));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const addOpening = (kind: SbOpening["kind"], wallIndex = 0) => {
    seq.current += 1;
    const id = `sb-${kind}-${seq.current}`;
    const base: SbOpening = {
      id, kind, wallIndex, posMm: 300 + (openings.length % 4) * 750,
      widthMm: kind === "door" ? 900 : kind === "window" ? 1200 : 300,
      protrusionMm: kind === "column" || kind === "beam" ? 300 : 0,
      sillMm: kind === "window" ? 1100 : kind === "beam" ? config.ceilingMm - 300 : 0,
      heightMm: kind === "window" ? 1200 : kind === "door" ? 2100 : kind === "beam" ? 300 : config.ceilingMm,
    };
    setOpenings((os) => [...os, base]);
    setSelOpeningId(id);
    setReviewUnits(null);
    setWallPopup(null);
  };
  const patchOpening = (id: string, p: Partial<SbOpening>) => {
    setOpenings((os) => os.map((o) => (o.id === id ? { ...o, ...p } : o)));
    setReviewUnits(null);
  };

  const goStep = (n: 1 | 2 | 3 | 4 | 5) => {
    if (n === 5 && reviewUnits === null) {
      setReviewUnits(built.cabinets.map((c) => ({ ...c })));
      setSelUnitId(built.cabinets[0]?.id ?? null);
    }
    setPhase(n);
  };
  const create = () => {
    const cabs = generateSbCabinets(units, config, settings, existingIds, lang);
    const toast = T(config.type === "kitchen" ? "sb.createdToast" : "sb.createdSpaceToast",
      { count: cabs.length });
    onGenerate(cabs, createMode, toast);
  };

  /* ---------- plan SVG (dotted grid, walls, openings, pills) ---------- */
  const planSvg = (mini = false) => (
    <svg ref={mini ? undefined : planRef} viewBox={`${bounds.minX} ${bounds.minZ} ${bounds.w} ${bounds.h}`}
      className="w-full touch-none rounded-xl border border-slate-200 bg-white"
      style={{ aspectRatio: `${bounds.w} / ${bounds.h}`, maxHeight: mini ? 120 : "46dvh" }}
      role="img" aria-label={T("sb.plan")}>
      <defs>
        <pattern id={mini ? "sb-dots-mini" : "sb-dots"} width="200" height="200" patternUnits="userSpaceOnUse">
          <circle cx="20" cy="20" r="16" fill="#cbd5e1" />
        </pattern>
      </defs>
      <rect x={bounds.minX} y={bounds.minZ} width={bounds.w} height={bounds.h} fill={`url(#${mini ? "sb-dots-mini" : "sb-dots"})`} />
      {/* kitchen run footprint */}
      {Array.from({ length: sbWallCount(config.layout) }, (_, w) => {
        const { a, b } = sbWallEndpoints(config.layout, pts, w);
        const n = sbWallPoint(config.layout, pts, w, 0).normal;
        const d = 600;
        return (
          <polygon key={`run-${w}`} fill="#fde68a" opacity={0.55}
            points={`${a.x},${a.z} ${b.x},${b.z} ${b.x + n.x * d},${b.z + n.z * d} ${a.x + n.x * d},${a.z + n.z * d}`} />
        );
      })}
      {/* walls (click → popup) */}
      {Array.from({ length: sbWallCount(config.layout) }, (_, w) => {
        const { a, b, lengthMm } = sbWallEndpoints(config.layout, pts, w);
        const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
        const n = sbWallPoint(config.layout, pts, w, 0).normal;
        const pill = { x: mid.x - n.x * 330, z: mid.z - n.z * 330 };
        return (
          <g key={`wall-${w}`}>
            <line x1={a.x} y1={a.z} x2={b.x} y2={b.z} stroke="#1e293b" strokeWidth={110}
              strokeLinecap="round" className={mini ? "" : "cursor-pointer"}
              onClick={mini ? undefined : (e) => {
                const host = (e.currentTarget.ownerSVGElement?.parentElement)?.getBoundingClientRect();
                setWallPopup({ wallIndex: w, x: e.clientX - (host?.left ?? 0), y: e.clientY - (host?.top ?? 0) });
              }} />
            {!mini && (
              <g className="cursor-pointer" onClick={() => setEditingWall(w)}>
                <rect x={pill.x - 460} y={pill.z - 150} width={920} height={300} rx={150}
                  fill={editingWall === w ? "#2563eb" : "#ffffff"} stroke="#2563eb" strokeWidth={26} />
                <text x={pill.x} y={pill.z + 72} textAnchor="middle" fontSize={215} fontWeight={800}
                  fill={editingWall === w ? "#ffffff" : "#1d4ed8"}
                  style={{ direction: "ltr", unicodeBidi: "embed" }}>
                  {cm(lengthMm)} {lang === "ar" ? "سم" : "cm"}
                </text>
              </g>
            )}
          </g>
        );
      })}
      {/* openings on walls */}
      {openings.filter((o) => o.wallIndex < sbWallCount(config.layout)).map((o) => {
        const start = sbWallPoint(config.layout, pts, o.wallIndex, o.posMm);
        const end = sbWallPoint(config.layout, pts, o.wallIndex, o.posMm + o.widthMm);
        const n = start.normal;
        const prot = o.kind === "column" || o.kind === "beam" ? Math.max(200, o.protrusionMm) : 130;
        const sel = selOpeningId === o.id;
        const swingR = o.widthMm;
        return (
          <g key={o.id} className={mini ? "" : "cursor-move"}
            onPointerDown={mini ? undefined : dragWith((p) => {
              setSelOpeningId(o.id);
              setOpenings((os) => os.map((x) => (x.id === o.id ? dragSbOpening(config.layout, pts, x, p) : x)));
              setReviewUnits(null);
            })}>
            <polygon
              points={`${start.point.x},${start.point.z} ${end.point.x},${end.point.z} ${end.point.x + n.x * prot},${end.point.z + n.z * prot} ${start.point.x + n.x * prot},${start.point.z + n.z * prot}`}
              fill={o.kind === "window" ? "#bae6fd" : o.kind === "door" ? "#ffffff" : "#94a3b8"}
              stroke={sel ? "#2563eb" : "#475569"} strokeWidth={sel ? 60 : 30}
              strokeDasharray={o.kind === "beam" ? "140 90" : undefined} />
            {o.kind === "door" && (
              <>
                <line x1={start.point.x} y1={start.point.z}
                  x2={start.point.x + n.x * swingR} y2={start.point.z + n.z * swingR}
                  stroke="#2563eb" strokeWidth={36} />
                <path d={`M ${end.point.x} ${end.point.z} A ${swingR} ${swingR} 0 0 1 ${start.point.x + n.x * swingR} ${start.point.z + n.z * swingR}`}
                  fill="none" stroke="#2563eb" strokeWidth={30} strokeDasharray="90 70" />
              </>
            )}
            {!mini && (
              <text x={(start.point.x + end.point.x) / 2 + n.x * (prot + 190)}
                y={(start.point.z + end.point.z) / 2 + n.z * (prot + 190) + 70}
                textAnchor="middle" fontSize={210} fontWeight={800} fill="#334155">
                {T(o.kind === "column" ? "sb.addColumn" : o.kind === "beam" ? "sb.addBeam"
                  : o.kind === "door" ? "sb.addDoor" : "sb.addWindow").replace("+ ", "")}
              </text>
            )}
          </g>
        );
      })}
      {/* draggable corners + angle pills */}
      {!mini && pts.map((p, i) => (
        <g key={`pt-${i}`}>
          {angles[i] !== null && (
            <g>
              <rect x={p.x - 300} y={p.z - 620} width={600} height={280} rx={140}
                fill="#eff6ff" stroke="#2563eb" strokeWidth={24} />
              <text x={p.x} y={p.z - 425} textAnchor="middle" fontSize={220} fontWeight={800}
                fill="#1d4ed8" style={{ direction: "ltr", unicodeBidi: "embed" }}>
                {angles[i]}°
              </text>
            </g>
          )}
          <circle cx={p.x} cy={p.z} r={215} fill="#2563eb" stroke="#ffffff" strokeWidth={55}
            className="cursor-grab active:cursor-grabbing"
            onPointerDown={dragWith((to) => { setPts((cur) => dragSbCorner(cur, i, to)); setReviewUnits(null); })} />
        </g>
      ))}
    </svg>
  );

  /* ---------- elevation SVG (step1 واجهة + step5 review drag) ---------- */
  const elevationSvg = (wallIndex: number, review: boolean) => {
    const wallLen = Math.max(1200, wallLens[wallIndex] ?? 3600);
    const H = config.ceilingMm;
    const list = (review ? units : built.cabinets).filter((u) => u.wallIndex === wallIndex && u.id !== "space-island-1");
    const toElevMm = (clientX: number) => {
      const rect = elevRef.current?.getBoundingClientRect();
      if (!rect) return 0;
      return ((clientX - rect.left) / rect.width) * wallLen;
    };
    return (
      <svg ref={review ? elevRef : undefined} viewBox={`-250 -250 ${wallLen + 500} ${H + 500}`}
        className="w-full touch-none rounded-xl border border-slate-200 bg-white"
        style={{ aspectRatio: `${wallLen + 500} / ${H + 500}`, maxHeight: "34dvh" }}
        role="img" aria-label={T("sb.elevation")}>
        <rect x={0} y={0} width={wallLen} height={H} fill="#f8fafc" stroke="#94a3b8" strokeWidth={24} />
        {openings.filter((o) => o.wallIndex === wallIndex).map((o) => (
          <rect key={o.id} x={o.posMm} y={H - o.sillMm - o.heightMm}
            width={o.widthMm} height={o.heightMm}
            fill={o.kind === "window" ? "#bae6fd" : o.kind === "door" ? "#ffffff" : "#cbd5e1"}
            stroke="#64748b" strokeWidth={22} strokeDasharray={o.kind === "beam" ? "90 60" : undefined} />
        ))}
        {list.map((u) => {
          const sel = review && selUnit?.id === u.id;
          const dx = sel ? dragDx : 0;
          return (
            <g key={u.id} className={review ? "cursor-grab active:cursor-grabbing" : ""}
              transform={dx ? `translate(${dx} 0)` : undefined}
              onClick={review ? () => setSelUnitId(u.id) : undefined}
              onPointerDown={review ? (e) => {
                e.preventDefault();
                setSelUnitId(u.id);
                const startX = toElevMm(e.clientX);
                let lastDx = 0;
                const move = (ev: PointerEvent) => {
                  lastDx = Math.round(toElevMm(ev.clientX) - startX);
                  setDragDx(lastDx);
                };
                const up = (ev: PointerEvent) => {
                  window.removeEventListener("pointermove", move);
                  window.removeEventListener("pointerup", up);
                  setDragDx(0);
                  const dropX = u.posMm + u.widthMm / 2 + lastDx;
                  const target = units
                    .filter((t) => t.id !== u.id && t.wallIndex === u.wallIndex
                      && t.elevationMm === u.elevationMm && t.id !== "space-island-1")
                    .sort((a2, b2) =>
                      Math.abs(a2.posMm + a2.widthMm / 2 - dropX)
                      - Math.abs(b2.posMm + b2.widthMm / 2 - dropX))[0];
                  if (target && Math.abs(lastDx) > 120) {
                    setReviewUnits((cur) => swapSbReviewUnits(cur ?? units, u.id, target.id));
                  }
                  void ev;
                };
                window.addEventListener("pointermove", move);
                window.addEventListener("pointerup", up);
              } : undefined}>
              <rect x={u.posMm + 14} y={H - u.elevationMm - u.heightMm + 14}
                width={Math.max(60, u.widthMm - 28)} height={Math.max(60, u.heightMm - 28)}
                rx={26} fill={u.frontColor ?? config.style.frontColor} opacity={sel ? 1 : 0.82}
                stroke={sel ? "#2563eb" : "#475569"} strokeWidth={sel ? 52 : 20} />
              <text x={u.posMm + u.widthMm / 2} y={H - u.elevationMm - u.heightMm / 2 - 30}
                textAnchor="middle" fontSize={Math.max(105, Math.min(175, u.widthMm / 4.2))}
                fontWeight={800} fill="#1e293b" stroke="#ffffff" strokeWidth={26} paintOrder="stroke">
                {lang === "ar" ? u.nameAr : u.nameEn}
              </text>
              <text x={u.posMm + u.widthMm / 2} y={H - u.elevationMm - u.heightMm / 2 + 210}
                textAnchor="middle" fontSize={175} fontWeight={700} fill="#334155"
                stroke="#ffffff" strokeWidth={22} paintOrder="stroke"
                style={{ direction: "ltr", unicodeBidi: "embed" }}>
                {cm(u.widthMm)}×{cm(u.heightMm)}
              </text>
            </g>
          );
        })}
        <text x={wallLen / 2} y={H + 330} textAnchor="middle" fontSize={215} fontWeight={800}
          fill="#1d4ed8" style={{ direction: "ltr", unicodeBidi: "embed" }}>
          {cm(wallLen)} {lang === "ar" ? "سم" : "cm"}
        </text>
      </svg>
    );
  };

  /* ================= step bodies ================= */
  const step1 = (
    <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
      <div className="min-w-0">
        <SectionTitle>{T("sb.step1")}</SectionTitle>
        <div className="grid grid-cols-2 gap-1.5">
          {LAYOUTS.map((l) => (
            <Card key={l.id} on={config.layout === l.id} onClick={() => setLayout(l.id)}>
              <span className="block text-[20px] leading-none" aria-hidden>{l.glyph}</span>
              {T(l.key)}
            </Card>
          ))}
        </div>
        {(config.layout === "L" || config.layout === "U") && (
          <>
            <SectionTitle>{T("sb.secondWall")} / {T("sb.shortProjection")}</SectionTitle>
            <div className="grid grid-cols-2 gap-1.5">
              <Card on={config.secondWallMode === "second"}
                onClick={() => patch({ secondWallMode: "second" })}>{T("sb.secondWall")}</Card>
              <Card on={config.secondWallMode === "short"}
                onClick={() => patch({ secondWallMode: "short" })}>{T("sb.shortProjection")}</Card>
            </div>
          </>
        )}
        <div className="mt-3 grid grid-cols-2 gap-2">
          <CmField label={T("sb.ceiling")} mm={config.ceilingMm} minMm={2200} maxMm={4000}
            onApply={(mm) => patch({ ceilingMm: mm })} />
          {editingWall !== null && (
            <CmField label={`${T(WALL_KEY[editingWall] ?? "sb.wallBack")} · cm`}
              mm={wallLens[editingWall] ?? 3000} minMm={600}
              onApply={(mm) => { setPts((cur) => setSbWallLength(config.layout, cur, editingWall, mm)); setReviewUnits(null); }} />
          )}
        </div>
        <SectionTitle>{T("sb.addOnBackWall")}</SectionTitle>
        <div className="flex flex-wrap gap-1.5">
          {(["column", "beam", "door", "window"] as const).map((k) => (
            <button key={k} type="button" onClick={() => addOpening(k, 0)}
              className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-[12px] font-extrabold ${GHOST}`}>
              {T(k === "column" ? "sb.addColumn" : k === "beam" ? "sb.addBeam" : k === "door" ? "sb.addDoor" : "sb.addWindow")}
            </button>
          ))}
        </div>
        {selOpening && (
          <div className="mt-3 rounded-xl border-2 border-blue-200 bg-blue-50 p-2.5">
            <div className="mb-2 flex items-center gap-2">
              <p className="flex-1 text-[12.5px] font-extrabold text-blue-900">
                {T(selOpening.kind === "column" ? "sb.addColumn" : selOpening.kind === "beam" ? "sb.addBeam"
                  : selOpening.kind === "door" ? "sb.addDoor" : "sb.addWindow").replace("+ ", "")}
                {" · "}{T(WALL_KEY[selOpening.wallIndex] ?? "sb.wallBack")}
              </p>
              <button type="button" aria-label={T("sb.deleteUnit")}
                onClick={() => { setOpenings((os) => os.filter((o) => o.id !== selOpening.id)); setSelOpeningId(null); setReviewUnits(null); }}
                className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <CmField label={T("sb.fromRight")} mm={sbOpeningFromRight(config.layout, pts, selOpening)}
                onApply={(mm) => setOpenings((os) => os.map((o) => (o.id === selOpening.id
                  ? setSbOpeningFromRight(config.layout, pts, o, mm) : o)))} />
              <CmField label={T("sb.fromLeft")} mm={selOpening.posMm}
                onApply={(mm) => setOpenings((os) => os.map((o) => (o.id === selOpening.id
                  ? setSbOpeningFromLeft(config.layout, pts, o, mm) : o)))} />
              <CmField label={T("sb.width")} mm={selOpening.widthMm} minMm={100} maxMm={3000}
                onApply={(mm) => patchOpening(selOpening.id, { widthMm: mm })} />
              <CmField label={T("sb.protrusion")} mm={selOpening.protrusionMm} maxMm={1200}
                onApply={(mm) => patchOpening(selOpening.id, { protrusionMm: mm })} />
            </div>
          </div>
        )}
      </div>
      <div className="relative min-w-0">
        <div className="mb-2 flex gap-1.5" role="tablist" aria-label={`${T("sb.plan")} / ${T("sb.elevation")}`}>
          <Card on={planTab === "plan"} onClick={() => setPlanTab("plan")} className="flex-1">{T("sb.plan")}</Card>
          <Card on={planTab === "elevation"} onClick={() => setPlanTab("elevation")} className="flex-1">
            {T("sb.elevation")} · {T(WALL_KEY[elevWall] ?? "sb.wallBack")}
          </Card>
        </div>
        {planTab === "plan" ? planSvg() : elevationSvg(elevWall, false)}
        {wallPopup && planTab === "plan" && (
          <div className="absolute z-10 w-44 rounded-xl border border-slate-200 bg-white p-1.5 shadow-2xl"
            style={{ insetInlineStart: Math.min(wallPopup.x, 320), top: Math.max(40, wallPopup.y) }}>
            <p className="px-2 py-1 text-[11px] font-extrabold text-slate-500">
              {T(WALL_KEY[wallPopup.wallIndex] ?? "sb.wallBack")}
            </p>
            <button type="button" className="block w-full rounded-lg px-2 py-1.5 text-start text-[12.5px] font-bold hover:bg-blue-50"
              onClick={() => { setElevWall(wallPopup.wallIndex); setPlanTab("elevation"); setWallPopup(null); }}>
              {T("sb.wallElevation")}
            </button>
            {(["door", "beam", "window"] as const).map((k) => (
              <button key={k} type="button"
                className="block w-full rounded-lg px-2 py-1.5 text-start text-[12.5px] font-bold hover:bg-blue-50"
                onClick={() => addOpening(k, wallPopup.wallIndex)}>
                {T(k === "door" ? "sb.addDoor" : k === "beam" ? "sb.addBeam" : "sb.addWindow")}
              </button>
            ))}
            <button type="button" className="block w-full rounded-lg px-2 py-1.5 text-start text-[12.5px] font-bold text-slate-400 hover:bg-slate-50"
              onClick={() => setWallPopup(null)}>{T("app.close")}</button>
          </div>
        )}
        <p className="mt-1.5 text-[11.5px] font-semibold text-slate-500">{T("sb.dragCorners")}</p>
        <p className="mt-1 flex flex-wrap gap-1.5 text-[11.5px] font-bold text-slate-600">
          {wallLens.map((len, w) => (
            <span key={w} className="rounded-full bg-blue-50 px-2 py-0.5 text-blue-800">
              {T(WALL_KEY[w] ?? "sb.wallBack")}: <span dir="ltr">{cm(len)} cm</span>
            </span>
          ))}
          {angles.filter((a) => a !== null).map((a, i) => (
            <span key={i} className="rounded-full bg-slate-100 px-2 py-0.5" dir="ltr">{a}°</span>
          ))}
        </p>
      </div>
    </div>
  );

  const cornerCards: Array<{ id: SbCornerStyle; key: EasyKey }> = [
    { id: "rotating", key: "sb.cornerRotating" }, { id: "shelves", key: "sb.cornerShelves" },
    { id: "drawers", key: "sb.cornerDrawers" }, { id: "blind", key: "sb.cornerBlind" },
    { id: "none", key: "sb.cornerNone" },
  ];
  const specialCards: Array<{ id: SbSpecial; key: EasyKey }> = [
    { id: "trash", key: "sb.specialTrash" }, { id: "spice", key: "sb.specialSpice" },
    { id: "detergent", key: "sb.specialDetergent" }, { id: "cutlery", key: "sb.specialCutlery" },
  ];
  const step2 = (
    <div>
      <SectionTitle>{T("sb.cornerLower")}</SectionTitle>
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
        {cornerCards.map((c) => (
          <Card key={c.id} on={config.cornerStyle === c.id}
            onClick={() => patch({ cornerStyle: c.id })}>{T(c.key)}</Card>
        ))}
      </div>
      <SectionTitle>{T("sb.island")}</SectionTitle>
      <div className="grid grid-cols-3 gap-1.5">
        {([
          ["none", "sb.islandNone"], ["sink", "sb.islandSink"], ["hob", "sb.islandHob"],
        ] as Array<[SbIsland, EasyKey]>).map(([id, key]) => (
          <Card key={id} on={config.island === id} onClick={() => patch({ island: id })}>{T(key)}</Card>
        ))}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <CmField label={T("sb.baseHeightWorktop")} mm={config.baseHeightWithWorktopMm} minMm={700} maxMm={1100}
          onApply={(mm) => patch({ baseHeightWithWorktopMm: mm })} />
        <CmField label={T("sb.toeKick")} mm={config.toeKickMm} maxMm={200}
          onApply={(mm) => patch({ toeKickMm: mm })} />
        <CmField label={T("sb.upperHeight")} mm={config.upperHeightMm} minMm={400} maxMm={1400}
          onApply={(mm) => patch({ upperHeightMm: mm })} />
        <CmField label={T("sb.ceiling")} mm={config.ceilingMm} minMm={2200} maxMm={4000}
          onApply={(mm) => patch({ ceilingMm: mm })} />
      </div>
      <SectionTitle>{T("sb.specialBase")}</SectionTitle>
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {specialCards.map((s) => {
          const on = config.specials.includes(s.id);
          return (
            <Card key={s.id} on={on} onClick={() => patch({
              specials: on ? config.specials.filter((x) => x !== s.id) : [...config.specials, s.id],
            })}>
              {on && <Check className="me-1 inline h-4 w-4" />}{T(s.key)}
            </Card>
          );
        })}
      </div>
      <SectionTitle>{T("sb.upperUnits")}</SectionTitle>
      <div className="grid grid-cols-3 gap-1.5">
        {([
          ["units", "sb.upperUnits"], ["toCeiling", "sb.upperToCeiling"], ["none", "sb.upperNone"],
        ] as Array<[SbUpperMode, EasyKey]>).map(([id, key]) => (
          <Card key={id} on={config.upperMode === id} onClick={() => patch({ upperMode: id })}>{T(key)}</Card>
        ))}
      </div>
      <SectionTitle>{T("sb.upperCorner")}</SectionTitle>
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {([
          ["same", "sb.upperCornerSame"], ["L", "sb.upperCornerL"],
          ["deg45", "sb.upperCorner45"], ["none", "sb.upperNone"],
        ] as Array<[SbUpperCorner, EasyKey]>).map(([id, key]) => (
          <Card key={id} on={config.upperCorner === id} onClick={() => patch({ upperCorner: id })}>{T(key)}</Card>
        ))}
      </div>
    </div>
  );

  const applianceMeta: Array<{ kind: SbApplianceKind; key: EasyKey; icon: typeof Droplets }> = [
    { kind: "sink", key: "sb.applianceSink", icon: Droplets },
    { kind: "fridge", key: "sb.applianceFridge", icon: Refrigerator },
    { kind: "oven", key: "sb.applianceOven", icon: CookingPot },
    { kind: "hob", key: "sb.applianceHob", icon: Flame },
    { kind: "hood", key: "sb.applianceHood", icon: Fan },
    { kind: "dishwasher", key: "sb.applianceDishwasher", icon: WashingMachine },
  ];
  const patchAppliance = (kind: SbApplianceKind, p: Partial<{ on: boolean; widthMm: number; wallIndex: number }>) =>
    patch({ appliances: config.appliances.map((a) => (a.kind === kind ? { ...a, ...p } : a)) });
  const step3 = (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {applianceMeta.map(({ kind, key, icon: Icon }) => {
        const a = config.appliances.find((x) => x.kind === kind);
        if (!a) return null;
        return (
          <div key={kind} className={`rounded-xl border-2 p-2.5 ${a.on ? BLUE_ON : CARD_OFF}`}>
            <button type="button" onClick={() => patchAppliance(kind, { on: !a.on })}
              className="flex w-full items-center gap-2 text-start" aria-pressed={a.on}>
              <Icon className="h-6 w-6 shrink-0" />
              <span className="flex-1 text-[13.5px] font-extrabold">{T(key)}</span>
              {a.on && <Check className="h-5 w-5" />}
            </button>
            {a.on && (
              <div className="mt-2 space-y-2">
                <CmField label={T("sb.width")} mm={a.widthMm} minMm={300} maxMm={1500}
                  onApply={(mm) => patchAppliance(kind, { widthMm: mm })} />
                <div className="grid grid-cols-2 gap-1.5">
                  <Card on={a.wallIndex === 0} onClick={() => patchAppliance(kind, { wallIndex: 0 })}>
                    {T("sb.wallBack")}
                  </Card>
                  <Card on={a.wallIndex === 1}
                    onClick={() => patchAppliance(kind, { wallIndex: sbWallCount(config.layout) > 1 ? 1 : 0 })}>
                    {T("sb.wallLeft")}
                  </Card>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  const frontOptions = [
    { ar: "جوز طبيعي", en: "Natural walnut", code: "105", color: "#8a5a34" },
    { ar: "بلوط طبيعي", en: "Natural oak", code: "101", color: "#c6a37b" },
    { ar: "أبيض مطفي", en: "Matt white", code: "106", color: "#f4f3ef" },
    { ar: "أخضر مريمي", en: "Sage green", code: "112", color: "#8a9a7b" },
    { ar: "كحلي", en: "Navy", code: "118", color: "#26354d" },
    { ar: "رمادي فحمي", en: "Graphite", code: "120", color: "#3c4148" },
  ];
  const carcassOptions = [
    { ar: "أبيض مطفي", en: "Matt white", code: "106", color: "#f4f3ef" },
    { ar: "بيج كشمير", en: "Cashmere", code: "107", color: "#d6c7ae" },
    { ar: "رمادي فاتح", en: "Light grey", code: "108", color: "#c9ccd1" },
    { ar: "جوز طبيعي", en: "Natural walnut", code: "105", color: "#8a5a34" },
  ];
  const worktopOptions = [
    { ar: "كوارتز أبيض", en: "White quartz", code: "21", color: "#eef0f2" },
    { ar: "كوارتز أسود", en: "Black quartz", code: "22", color: "#22252a" },
    { ar: "رخام كارارا", en: "Carrara marble", code: "23", color: "#e3e6e8" },
    { ar: "خشب بلوط", en: "Oak worktop", code: "24", color: "#b78a58" },
  ];
  const doorShapes = [
    { ar: "سادة", en: "Plain" }, { ar: "شيكر", en: "Shaker" },
    { ar: "مخدد", en: "Fluted" }, { ar: "زجاج", en: "Glass" },
  ];
  const handleOptions = [
    { ar: "مقبض بار طويل", en: "Long bar handle", style: "bar" as const },
    { ar: "مقبض دائري", en: "Knob", style: "knob" as const },
    { ar: "مقبض مخفي", en: "Integrated rail", style: "rail" as const },
    { ar: "بدون مقبض", en: "Push to open", style: "none" as const },
  ];
  const handleColours = [
    { color: "#1f2328", finish: "black" as const }, { color: "#cfd3da", finish: "steel" as const },
    { color: "#c8a359", finish: "brass" as const }, { color: "#d4c3a3", finish: "champagne" as const },
  ];
  const swatchRow = (
    options: typeof frontOptions, selectedCode: string,
    onPick: (o: (typeof frontOptions)[number]) => void,
  ) => (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <Card key={o.code} on={selectedCode === o.code} onClick={() => onPick(o)} className="flex items-center gap-1.5">
          <span className="h-5 w-5 shrink-0 rounded-full border border-slate-300" style={{ background: o.color }} />
          {lang === "ar" ? o.ar : o.en} <span dir="ltr" className="opacity-60">({o.code})</span>
        </Card>
      ))}
    </div>
  );
  const step4 = (
    <div>
      <SectionTitle>{T("sb.frontColour")}</SectionTitle>
      {swatchRow(frontOptions, config.style.frontCode, (o) => patch({
        style: { ...config.style, frontNameAr: o.ar, frontNameEn: o.en, frontCode: o.code, frontColor: o.color },
      }))}
      <SectionTitle>{T("sb.carcassColour")}</SectionTitle>
      {swatchRow(carcassOptions, config.style.carcassCode, (o) => patch({
        style: { ...config.style, carcassNameAr: o.ar, carcassNameEn: o.en, carcassCode: o.code, carcassColor: o.color },
      }))}
      <SectionTitle>{T("sb.doorShape")}</SectionTitle>
      <div className="flex flex-wrap gap-1.5">
        {doorShapes.map((d) => (
          <Card key={d.en} on={config.style.doorStyleEn === d.en}
            onClick={() => patch({ style: { ...config.style, doorStyleAr: d.ar, doorStyleEn: d.en } })}>
            {lang === "ar" ? d.ar : d.en}
          </Card>
        ))}
      </div>
      <SectionTitle>{T("sb.handle")}</SectionTitle>
      <div className="flex flex-wrap gap-1.5">
        {handleOptions.map((h) => (
          <Card key={h.en} on={config.style.handleEn === h.en}
            onClick={() => patch({ style: { ...config.style, handleAr: h.ar, handleEn: h.en, handleStyle: h.style } })}>
            {lang === "ar" ? h.ar : h.en}
          </Card>
        ))}
      </div>
      <SectionTitle>{T("sb.handleColour")}</SectionTitle>
      <div className="flex gap-2">
        {handleColours.map((h) => (
          <button key={h.color} type="button" aria-label={`${T("sb.handleColour")} ${h.finish}`}
            onClick={() => patch({ style: { ...config.style, handleColor: h.color, handleFinish: h.finish } })}
            className={`h-9 w-9 rounded-full border-4 ${config.style.handleColor === h.color ? "border-blue-600" : "border-slate-200"}`}
            style={{ background: h.color }} />
        ))}
      </div>
      <SectionTitle>{T("sb.worktop")}</SectionTitle>
      {swatchRow(worktopOptions, config.style.worktopCode, (o) => patch({
        style: { ...config.style, worktopNameAr: o.ar, worktopNameEn: o.en, worktopCode: o.code, worktopColor: o.color },
      }))}
      <p className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-[12px] font-bold text-slate-600">
        {T("sb.frontColour")}: {lang === "ar" ? config.style.frontNameAr : config.style.frontNameEn}
        {" "}<span dir="ltr">({config.style.frontCode})</span>
        {" · "}{T("sb.carcassColour")}: {lang === "ar" ? config.style.carcassNameAr : config.style.carcassNameEn}
        {" "}<span dir="ltr">({config.style.carcassCode})</span>
        {" · "}{T("sb.worktop")}: {lang === "ar" ? config.style.worktopNameAr : config.style.worktopNameEn}
        {" "}<span dir="ltr">({config.style.worktopCode})</span>
      </p>
    </div>
  );

  const slider = (label: EasyKey, mm: number, min: number, max: number,
    apply: (mm: number) => void) => (
    <label className="block">
      <span className="mb-0.5 flex items-center justify-between text-[11.5px] font-extrabold text-slate-500">
        {T(label)}<span dir="ltr" className="text-blue-700">{cm(mm)} cm</span>
      </span>
      <input type="range" dir="ltr" min={min} max={max} step={10} value={mm}
        aria-label={T(label)}
        onChange={(e) => apply(Number(e.target.value))}
        className="w-full accent-blue-600" />
    </label>
  );
  const step5 = (
    <div className="grid gap-3 lg:grid-cols-[290px_minmax(0,1fr)]">
      {/* right panel in RTL: selected unit dimensions */}
      <aside className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <p className="text-[12px] font-extrabold text-slate-500">{T("sb.selectedUnit")}</p>
        {selUnit ? (
          <>
            <p className="mt-0.5 truncate text-[15px] font-extrabold text-slate-900">
              {lang === "ar" ? selUnit.nameAr : selUnit.nameEn}
            </p>
            <p className="mb-2 text-[11.5px] font-bold text-slate-500">
              {T(WALL_KEY[selUnit.wallIndex] ?? "sb.wallBack")} · {T("sb.unitsCount", { count: units.length })}
            </p>
            <p className="mb-1 text-[12px] font-extrabold text-slate-700">{T("sb.overallDims")}</p>
            <div className="space-y-2">
              {slider("sb.width", selUnit.widthMm, 200, 1600, (mm) =>
                setReviewUnits((cur) => resizeSbReviewUnit(cur ?? units, selUnit.id, { widthMm: mm })))}
              {slider("sb.height", selUnit.heightMm, 200, 2600, (mm) =>
                setReviewUnits((cur) => resizeSbReviewUnit(cur ?? units, selUnit.id, { heightMm: mm })))}
              {slider("sb.carcassDepth", selUnit.depthMm, 180, 1000, (mm) =>
                setReviewUnits((cur) => resizeSbReviewUnit(cur ?? units, selUnit.id, { depthMm: mm })))}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-1.5">
              <button type="button" className={`rounded-lg border px-2 py-2 text-[12px] font-extrabold ${GHOST}`}
                onClick={() => setReviewUnits((cur) => moveSbReviewUnit(cur ?? units, selUnit.id, "right"))}>
                {T("sb.moveRight")} →
              </button>
              <button type="button" className={`rounded-lg border px-2 py-2 text-[12px] font-extrabold ${GHOST}`}
                onClick={() => setReviewUnits((cur) => moveSbReviewUnit(cur ?? units, selUnit.id, "left"))}>
                ← {T("sb.moveLeft")}
              </button>
              <button type="button" className="flex items-center justify-center gap-1 rounded-lg border border-red-200 bg-white px-2 py-2 text-[12px] font-extrabold text-red-600 hover:bg-red-50"
                onClick={() => {
                  const next = deleteSbReviewUnit(units, selUnit.id);
                  setReviewUnits(next);
                  setSelUnitId(next[0]?.id ?? null);
                }}>
                <Trash2 className="h-4 w-4" />{T("sb.deleteUnit")}
              </button>
              <button type="button" className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-2 text-[12px] font-extrabold ${GHOST}`}
                onClick={() => {
                  const next = addSbReviewUnit(units, selUnit.id, config.style.frontColor);
                  setReviewUnits(next);
                  setSelUnitId(next[next.length - 1].id);
                }}>
                <Plus className="h-4 w-4" />{T("sb.addUnit")}
              </button>
            </div>
            <button type="button" className={`mt-1.5 w-full rounded-lg border px-2 py-2 text-[12px] font-extrabold ${GHOST}`}
              onClick={() => {
                setReviewUnits(built.cabinets.map((c) => ({ ...c })));
                setSelUnitId(built.cabinets[0]?.id ?? null);
              }}>
              {T("sb.autoApply")}
            </button>
          </>
        ) : <p className="text-[12px] font-bold text-slate-500">{T("sb.unitsCount", { count: 0 })}</p>}
        <div className="mt-3">
          <p className="mb-1 text-[12px] font-extrabold text-slate-700">{T("sb.warnings")}</p>
          {warnings.length === 0 ? (
            <p className="flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2 py-1.5 text-[11.5px] font-bold text-emerald-700">
              <Check className="h-4 w-4" />{T("sb.noWarnings")}
            </p>
          ) : (
            <ul className="max-h-36 space-y-1 overflow-y-auto">
              {warnings.map((w, i) => (
                <li key={i} className={`flex gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] font-bold ${w.level === "error" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {lang === "ar" ? w.messageAr : w.messageEn}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-1.5">
          <Card on={createMode === "replace"} onClick={() => setCreateMode("replace")}>{T("sb.replaceAll")}</Card>
          <Card on={createMode === "add"} onClick={() => setCreateMode("add")}>{T("sb.addToExisting")}</Card>
        </div>
      </aside>
      <div className="relative min-w-0">
        <div className="absolute end-0 top-0 z-10 w-36 rounded-xl border border-slate-200 bg-white/95 p-1 shadow">
          <p className="px-1 text-[10px] font-extrabold text-slate-500">{T("sb.fullPlan")}</p>
          {planSvg(true)}
        </div>
        <SectionTitle>{T("sb.reviewPlan")}</SectionTitle>
        <div className="max-w-[calc(100%-160px)]">{planSvg(true)}</div>
        <SectionTitle>{T("sb.reviewElevation")}</SectionTitle>
        {elevationSvg(0, true)}
        <p className="mt-1.5 text-[11.5px] font-semibold text-slate-500">{T("sb.dragSwap")}</p>
        <div className="mt-2 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto pe-1">
          {units.map((u) => (
            <button key={u.id} type="button" onClick={() => setSelUnitId(u.id)}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-extrabold ${selUnit?.id === u.id ? BLUE_ON : CARD_OFF}`}>
              {lang === "ar" ? u.nameAr : u.nameEn} <span dir="ltr">{cm(u.widthMm)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  const typePhase = (
    <div>
      <p className="mb-2 text-[13px] font-extrabold text-slate-600">{T("sb.chooseType")}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {TYPES.map(({ id, key, icon: Icon }) => (
          <Card key={id} on={config.type === id} onClick={() => patch({ type: id })}
            className="flex flex-col items-center gap-2 py-6 text-[15px]">
            <Icon className="h-10 w-10" />
            {T(key)}
          </Card>
        ))}
      </div>
    </div>
  );

  const stepIndex = phase === "type" ? 0 : phase;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/55 p-3"
      data-undo-scope="local" dir={easyDir(lang)}>
      <div className="max-h-[94dvh] w-full max-w-5xl overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl">
        <div className="mb-3 flex items-center gap-2">
          <Sparkles className="h-5 w-5 shrink-0 text-amber-500" />
          <h2 className="min-w-0 flex-1 truncate text-[17px] font-extrabold text-slate-900">
            {T(config.type === "kitchen" ? "sb.wizardKitchen" : "sb.wizard")}
            <span className="text-slate-400"> · {T("sb.builder")}</span>
          </h2>
          <button type="button" aria-label={T("app.close")} onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        {/* ① الشكل والمقاسات ② الوحدات ③ الأجهزة ④ الشكل ⑤ المراجعة */}
        <ol className="mb-4 flex flex-wrap items-center gap-1.5" aria-label={T("sb.wizard")}>
          {STEPS.map((key, i) => {
            const n = (i + 1) as 1 | 2 | 3 | 4 | 5;
            const on = stepIndex === n;
            const done = stepIndex > n;
            return (
              <li key={key} className="flex items-center gap-1.5">
                <button type="button" onClick={() => goStep(n)}
                  className={`rounded-full border-2 px-3 py-1.5 text-[12.5px] font-extrabold transition ${on ? "border-blue-600 bg-blue-600 text-white" : done ? "border-blue-300 bg-blue-50 text-blue-800" : "border-slate-200 bg-white text-slate-500 hover:border-blue-300"}`}>
                  {STEP_NUM[i]} {T(key)}
                </button>
                {i < STEPS.length - 1 && <span className="text-slate-300" aria-hidden>{lang === "ar" ? "◀" : "▶"}</span>}
              </li>
            );
          })}
        </ol>

        {phase === "type" && typePhase}
        {phase === 1 && step1}
        {phase === 2 && step2}
        {phase === 3 && step3}
        {phase === 4 && step4}
        {phase === 5 && step5}

        <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-3">
          <button type="button"
            onClick={() => {
              if (phase === "type") onClose();
              else if (phase === 1) setPhase("type");
              else goStep((phase - 1) as 1 | 2 | 3 | 4);
            }}
            className={`flex items-center gap-1 rounded-lg border px-4 py-2.5 text-[13px] font-extrabold ${GHOST}`}>
            {lang === "ar" ? <ArrowRight className="h-4 w-4" /> : <ArrowLeft className="h-4 w-4" />}
            {T("nav.back")}
          </button>
          <span className="flex-1 text-center text-[11.5px] font-bold text-slate-400">
            {T("sb.unitsCount", { count: units.length })}
          </span>
          {phase !== 5 ? (
            <button type="button"
              onClick={() => goStep(phase === "type" ? 1 : ((phase + 1) as 2 | 3 | 4 | 5))}
              className={`flex items-center gap-1 rounded-lg border px-6 py-2.5 text-[14px] font-extrabold ${YELLOW}`}>
              {T("nav.next")}
              {lang === "ar" ? <ArrowLeft className="h-4 w-4" /> : <ArrowRight className="h-4 w-4" />}
            </button>
          ) : (
            <button type="button" disabled={units.length === 0} onClick={create}
              className={`flex items-center gap-1.5 rounded-lg border px-6 py-2.5 text-[14px] font-extrabold disabled:opacity-40 ${YELLOW}`}>
              <Check className="h-5 w-5" />
              {T(config.type === "kitchen" ? "sb.createKitchen" : "sb.createSpace")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
