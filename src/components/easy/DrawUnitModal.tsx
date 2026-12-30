/**
 * Draw Unit — Khazana-style 3-step unit builder:
 *   1 Body (type, size cm, shape) → 2 Divisions & shelves →
 *   3 Doors & handles, with Front / Top / Side dimensioned 2D SVG.
 * The result is a real editable cabinet (see buildDrawnCabinet).
 */
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, X } from "lucide-react";
import {
  DRAW_UNIT_TYPES,
  clampDrawUnitSpec,
  defaultDrawUnitSpec,
  drawUnitWarnings,
  type DrawUnitShape,
  type DrawUnitSpec,
  type DrawUnitTypeId,
} from "../../lib/easyWizard";

type DrawView = "front" | "top" | "side";

export interface DrawUnitModalProps {
  isAr: boolean;
  onClose: () => void;
  onAdd: (spec: DrawUnitSpec) => void;
}

function ElevationSvg({ spec, view }: { spec: DrawUnitSpec; view: DrawView }) {
  const s = clampDrawUnitSpec(spec);
  const W = view === "side" ? s.depthMm : s.widthMm;
  const H = view === "top" ? s.depthMm : s.heightMm;
  const pad = Math.max(W, H) * 0.16;
  const vbW = W + pad * 2;
  const vbH = H + pad * 2;
  const x0 = pad;
  const y0 = pad;
  const font = Math.max(W, H) * 0.055;
  const kick = s.typeId === "base" || s.typeId === "tall" || s.typeId === "wardrobe" ? 100 : 0;
  const bodyH = s.heightMm - kick;

  const divisions = Array.from({ length: s.columns - 1 }, (_, i) => x0 + (W * (i + 1)) / s.columns);
  const shelfYs =
    view === "front" && s.drawers === 0
      ? Array.from({ length: s.shelves }, (_, i) => y0 + (bodyH * (i + 1)) / (s.shelves + 1))
      : [];
  const drawerYs =
    view === "front" && s.drawers > 0
      ? Array.from({ length: s.drawers - 1 }, (_, i) => y0 + (bodyH * (i + 1)) / s.drawers)
      : [];

  return (
    <svg viewBox={`0 0 ${vbW} ${vbH}`} className="h-64 w-full" role="img" aria-label={`${view} elevation`}>
      {/* width dimension */}
      <line x1={x0} y1={y0 - pad * 0.45} x2={x0 + W} y2={y0 - pad * 0.45} stroke="#b45309" strokeWidth={font * 0.08} />
      <text x={x0 + W / 2} y={y0 - pad * 0.58} textAnchor="middle" fontSize={font} fontWeight="700" fill="#b45309">
        {Math.round(W / 10)} cm
      </text>
      {/* height dimension */}
      <line x1={x0 - pad * 0.45} y1={y0} x2={x0 - pad * 0.45} y2={y0 + H} stroke="#b45309" strokeWidth={font * 0.08} />
      <text
        x={x0 - pad * 0.62}
        y={y0 + H / 2}
        textAnchor="middle"
        fontSize={font}
        fontWeight="700"
        fill="#b45309"
        transform={`rotate(-90 ${x0 - pad * 0.62} ${y0 + H / 2})`}
      >
        {Math.round(H / 10)} cm
      </text>

      {view === "top" && s.shape !== "straight" ? (
        <path
          d={`M ${x0} ${y0 + H} L ${x0} ${y0 + H - s.radiusMm} Q ${x0 + W / 2} ${y0 - s.radiusMm * 0.4} ${x0 + W} ${y0 + H - s.radiusMm} L ${x0 + W} ${y0 + H} Z`}
          fill="#f4f1ea"
          stroke="#7c5a36"
          strokeWidth={font * 0.12}
        />
      ) : (
        <rect x={x0} y={y0} width={W} height={H} fill="#f4f1ea" stroke="#7c5a36" strokeWidth={font * 0.12} />
      )}

      {view === "front" && s.shape !== "straight" && (
        <path
          d={`M ${x0 + 40} ${y0 + bodyH} L ${x0 + 40} ${y0 + s.radiusMm} A ${s.radiusMm} ${s.radiusMm} 0 0 1 ${x0 + W - 40} ${y0 + s.radiusMm} L ${x0 + W - 40} ${y0 + bodyH}`}
          fill="none"
          stroke="#a9743f"
          strokeWidth={font * 0.14}
          strokeDasharray={`${font * 0.35} ${font * 0.22}`}
        />
      )}
      {view === "front" &&
        divisions.map((x, i) => (
          <line key={`d${i}`} x1={x} y1={y0} x2={x} y2={y0 + bodyH} stroke="#7c5a36" strokeWidth={font * 0.1} />
        ))}
      {shelfYs.map((y, i) => (
        <line key={`s${i}`} x1={x0} y1={y} x2={x0 + W} y2={y} stroke="#a9743f" strokeWidth={font * 0.09} strokeDasharray={`${font * 0.3} ${font * 0.2}`} />
      ))}
      {drawerYs.map((y, i) => (
        <line key={`dr${i}`} x1={x0} y1={y} x2={x0 + W} y2={y} stroke="#7c5a36" strokeWidth={font * 0.1} />
      ))}
      {view === "front" && s.doorsPerColumn > 0 && s.drawers === 0 &&
        Array.from({ length: s.columns }, (_, c) => {
          const colW = W / s.columns;
          const cx = x0 + c * colW;
          const doorW = s.doorsPerColumn === 2 ? colW / 2 : colW;
          return Array.from({ length: s.doorsPerColumn }, (_, d) => (
            <g key={`${c}-${d}`}>
              <rect
                x={cx + d * doorW + 18}
                y={y0 + 18}
                width={Math.max(40, doorW - 36)}
                height={Math.max(40, bodyH - 36)}
                fill="none"
                stroke="#b45309"
                strokeWidth={font * 0.09}
              />
              {s.handleStyle !== "none" && (
                <circle
                  cx={cx + d * doorW + (d === 0 && s.doorsPerColumn === 2 ? doorW - 55 : 55)}
                  cy={y0 + 90}
                  r={font * 0.22}
                  fill="#111827"
                />
              )}
            </g>
          ));
        })}
      {kick > 0 && view !== "top" && (
        <rect x={x0 + 30} y={y0 + bodyH} width={W - 60} height={kick} fill="#d6c7ae" stroke="#7c5a36" strokeWidth={font * 0.08} />
      )}
      <text x={x0 + W / 2} y={y0 + H + pad * 0.72} textAnchor="middle" fontSize={font * 0.85} fontWeight="700" fill="#57534e">
        {view === "front" ? "FRONT" : view === "top" ? "TOP" : "SIDE"}
        {view === "top" && s.shape !== "straight" ? ` · R${Math.round(s.radiusMm / 10)} cm` : ""}
      </text>
    </svg>
  );
}

function DrawCmField({ label, mm, onCommit }: { label: string; mm: number; onCommit: (mm: number) => void }) {
  const cm = Math.round(mm / 10);
  const [text, setText] = useState(String(cm));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(String(cm));
  }, [cm, focused]);
  const commit = (raw: string) => {
    const v = Number(raw);
    if (!Number.isFinite(v) || v <= 0) {
      setText(String(cm));
      return;
    }
    onCommit(Math.round(v) * 10);
  };
  return (
    <label className="flex items-center gap-2">
      <span className="w-24 shrink-0 text-sm font-bold">{label}</span>
      <input
        type="number"
        inputMode="numeric"
        aria-label={`${label} in centimetres`}
        value={text}
        onFocus={() => setFocused(true)}
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => { setFocused(false); commit(e.target.value); }}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
        className="h-11 min-w-0 flex-1 rounded-xl border border-slate-900/20 px-3 text-center text-lg font-bold tabular-nums outline-none focus:ring-2 focus:ring-amber-400"
      />
      <span className="text-xs font-bold text-slate-500">cm</span>
    </label>
  );
}

function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-sm font-bold">{label}</span>
      <span className="flex items-center gap-2">
        <button type="button" aria-label={`${label} less`} disabled={value <= min}
          onClick={() => onChange(Math.max(min, value - 1))}
          className="h-11 w-11 rounded-xl border border-slate-900/15 bg-slate-900/5 text-lg font-bold cursor-pointer disabled:opacity-35">−</button>
        <span className="w-8 text-center text-base font-black tabular-nums">{value}</span>
        <button type="button" aria-label={`${label} more`} disabled={value >= max}
          onClick={() => onChange(Math.min(max, value + 1))}
          className="h-11 w-11 rounded-xl border border-slate-900/15 bg-slate-900/5 text-lg font-bold cursor-pointer disabled:opacity-35">+</button>
      </span>
    </div>
  );
}

export function DrawUnitModal({ isAr, onClose, onAdd }: DrawUnitModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [view, setView] = useState<DrawView>("front");
  const [spec, setSpec] = useState<DrawUnitSpec>(() => defaultDrawUnitSpec("base"));
  const warnings = useMemo(() => drawUnitWarnings(spec), [spec]);
  const patch = (p: Partial<DrawUnitSpec>) => setSpec((prev) => clampDrawUnitSpec({ ...prev, ...p }));

  const cmField = (label: string, key: "widthMm" | "heightMm" | "depthMm") => (
    <DrawCmField
      key={key}
      label={label}
      mm={spec[key]}
      onCommit={(mm) => patch({ [key]: mm } as Partial<DrawUnitSpec>)}
    />
  );

  // Portal: the wizard dock uses backdrop-blur, which would otherwise
  // trap this fixed overlay inside the narrow dock.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={isAr ? "رسم وحدة" : "Draw unit"}>
      <div className="flex max-h-[94dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white text-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-900/10 px-4 py-3">
          <div>
            <h2 className="text-base font-black">{isAr ? "رسم وحدة" : "Draw Unit"}</h2>
            <p className="text-xs font-semibold text-slate-500">
              {step}. {step === 1 ? (isAr ? "الجسم" : "Body") : step === 2 ? (isAr ? "التقسيمات والأرفف" : "Divisions & shelves") : isAr ? "الأبواب والمقابض" : "Doors & handles"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {[1, 2, 3].map((n) => (
              <button key={n} type="button" onClick={() => setStep(n as 1 | 2 | 3)}
                aria-current={step === n ? "step" : undefined}
                className={`h-9 w-9 rounded-full text-sm font-black cursor-pointer ${step === n ? "bg-amber-400 text-slate-950" : "bg-slate-900/8 text-slate-600"}`}>
                {n}
              </button>
            ))}
            <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 hover:bg-slate-900/8 cursor-pointer">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-4 md:grid-cols-2">
          <div className="space-y-4">
            {step === 1 && (
              <>
                <div>
                  <h3 className="mb-2 text-sm font-bold">{isAr ? "نوع الوحدة" : "Unit type"}</h3>
                  <div className="grid grid-cols-3 gap-2">
                    {DRAW_UNIT_TYPES.map((t) => (
                      <button key={t.id} type="button"
                        onClick={() => setSpec((prev) => ({ ...defaultDrawUnitSpec(t.id), shape: prev.shape, radiusMm: prev.radiusMm }))}
                        aria-pressed={spec.typeId === t.id}
                        className={`flex min-h-16 flex-col items-center justify-center gap-1 rounded-xl border p-2 cursor-pointer ${
                          spec.typeId === t.id ? "border-amber-400 bg-amber-400/15 ring-2 ring-amber-400/50" : "border-slate-900/12 hover:bg-slate-900/4"
                        }`}>
                        <svg viewBox="0 0 40 40" className="h-8 w-8" aria-hidden="true">
                          <rect x={t.id === "tv-low" ? 3 : 10} y={t.id === "tall" || t.id === "wardrobe" ? 3 : 12}
                            width={t.id === "tv-low" ? 34 : 20} height={t.id === "tall" || t.id === "wardrobe" ? 34 : t.id === "tv-low" ? 12 : 22}
                            rx="2" fill="#a9743f" />
                          <line x1="20" y1={t.id === "tall" || t.id === "wardrobe" ? 3 : 12} x2="20" y2={t.id === "tall" || t.id === "wardrobe" ? 37 : 34} stroke="#fff" strokeWidth="1.6" />
                        </svg>
                        <span className="text-[11px] font-bold leading-none">{isAr ? t.labelAr : t.labelEn}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-2.5">
                  {cmField(isAr ? "العرض" : "Width", "widthMm")}
                  {cmField(isAr ? "الارتفاع" : "Height", "heightMm")}
                  {cmField(isAr ? "عمق الجسم" : "Box depth", "depthMm")}
                </div>
                <div>
                  <h3 className="mb-2 text-sm font-bold">{isAr ? "الشكل" : "Shape"}</h3>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        ["straight", isAr ? "مستقيم" : "Straight"],
                        ["rounded", isAr ? "مدوّر" : "Rounded"],
                        ["half-circle", isAr ? "نصف دائرة" : "Half-circle"],
                      ] as Array<[DrawUnitShape, string]>
                    ).map(([shape, label]) => (
                      <button key={shape} type="button" onClick={() => patch({ shape })}
                        aria-pressed={spec.shape === shape}
                        className={`min-h-12 rounded-xl border px-1 text-sm font-bold cursor-pointer ${
                          spec.shape === shape ? "bg-amber-400 text-slate-950 border-amber-400" : "border-slate-900/15 hover:bg-slate-900/4"
                        }`}>
                        {label}
                      </button>
                    ))}
                  </div>
                  {spec.shape !== "straight" && (
                    <label className="mt-3 block">
                      <span className="flex justify-between text-sm font-bold">
                        <span>{isAr ? "نصف القطر" : "Radius"}</span>
                        <span className="tabular-nums">{Math.round(spec.radiusMm / 10)} cm</span>
                      </span>
                      <input type="range" min={8} max={Math.max(9, Math.floor(spec.widthMm / 20))} step={1}
                        value={Math.round(spec.radiusMm / 10)}
                        onChange={(e) => patch({ radiusMm: Number(e.target.value) * 10 })}
                        className="w-full accent-amber-500 cursor-pointer" aria-label="Curve radius in centimetres" />
                    </label>
                  )}
                </div>
              </>
            )}

            {step === 2 && (
              <div className="space-y-4">
                <Stepper label={isAr ? "التقسيمات (أعمدة)" : "Divisions (columns)"} value={spec.columns} min={1} max={3}
                  onChange={(v) => patch({ columns: v })} />
                <Stepper label={isAr ? "الأرفف" : "Shelves"} value={spec.shelves} min={0} max={6}
                  onChange={(v) => patch({ shelves: v, drawers: v > 0 ? 0 : spec.drawers })} />
                <Stepper label={isAr ? "الأدراج" : "Drawers"} value={spec.drawers} min={0} max={5}
                  onChange={(v) => patch({ drawers: v })} />
                <p className="text-xs leading-snug text-slate-500">
                  {isAr
                    ? "الأدراج تحل محل الأرفف داخل كل تقسيم. عمق الجسم يحدد طول مجرى الدرج."
                    : "Drawers replace shelves inside each division. Box depth sets the drawer slide length."}
                </p>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-4">
                <div>
                  <h3 className="mb-2 text-sm font-bold">{isAr ? "الأبواب لكل تقسيم" : "Doors per division"}</h3>
                  <div className="grid grid-cols-3 gap-2">
                    {([0, 1, 2] as const).map((n) => (
                      <button key={n} type="button" onClick={() => patch({ doorsPerColumn: n })}
                        aria-pressed={spec.doorsPerColumn === n}
                        className={`min-h-12 rounded-xl border text-sm font-bold cursor-pointer ${
                          spec.doorsPerColumn === n ? "bg-amber-400 text-slate-950 border-amber-400" : "border-slate-900/15 hover:bg-slate-900/4"
                        }`}>
                        {n === 0 ? (isAr ? "بدون باب" : "No door") : n === 1 ? (isAr ? "باب واحد" : "1 door") : isAr ? "بابان" : "2 doors"}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <h3 className="mb-2 text-sm font-bold">{isAr ? "المقابض" : "Handles"}</h3>
                  <div className="grid grid-cols-4 gap-2">
                    {(
                      [
                        ["bar", isAr ? "قضيب" : "Bar"],
                        ["knob", isAr ? "مقبض" : "Knob"],
                        ["rail", isAr ? "حافة" : "Edge rail"],
                        ["none", isAr ? "بدون" : "None"],
                      ] as Array<[DrawUnitSpec["handleStyle"], string]>
                    ).map(([style, label]) => (
                      <button key={style} type="button" onClick={() => patch({ handleStyle: style })}
                        aria-pressed={spec.handleStyle === style}
                        className={`min-h-12 rounded-xl border px-1 text-[13px] font-bold cursor-pointer ${
                          spec.handleStyle === style ? "bg-amber-400 text-slate-950 border-amber-400" : "border-slate-900/15 hover:bg-slate-900/4"
                        }`}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="rounded-xl bg-slate-900/4 p-3 text-sm font-semibold leading-snug">
                  {Math.round(spec.widthMm / 10)} × {Math.round(spec.heightMm / 10)} × {Math.round(spec.depthMm / 10)} cm
                  {" · "}{spec.columns} {isAr ? "تقسيم" : "division(s)"}
                  {" · "}{spec.drawers > 0 ? `${spec.drawers} ${isAr ? "أدراج" : "drawers"}` : `${spec.shelves} ${isAr ? "أرفف" : "shelves"}`}
                  {" · "}{spec.doorsPerColumn} {isAr ? "باب" : "door(s)"}
                </p>
              </div>
            )}

            {warnings.length > 0 && (
              <div className="space-y-1 rounded-xl border border-amber-400 bg-amber-50 p-3" role="alert">
                {warnings.map((w) => (
                  <p key={w} className="text-xs font-semibold leading-snug text-amber-900">⚠ {w}</p>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className="mb-2 grid grid-cols-3 gap-1 rounded-xl bg-slate-900/6 p-1" role="tablist" aria-label="Elevation view">
              {(["front", "top", "side"] as DrawView[]).map((v) => (
                <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)}
                  className={`min-h-10 rounded-lg text-sm font-bold capitalize cursor-pointer ${view === v ? "bg-slate-900 text-white" : "text-slate-600"}`}>
                  {v === "front" ? (isAr ? "أمام" : "Front") : v === "top" ? (isAr ? "أعلى" : "Top") : isAr ? "جانب" : "Side"}
                </button>
              ))}
            </div>
            <div className="rounded-2xl border border-slate-900/10 bg-[#faf7f0] p-2">
              <ElevationSvg spec={spec} view={view} />
            </div>
            <p className="mt-2 text-xs leading-snug text-slate-500">
              {isAr
                ? "العمق هو عمق الجسم فقط — الباب والظهر يضافان كالمعتاد."
                : "Depth is box (carcass) depth only — front and back are added as usual."}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 border-t border-slate-900/10 px-4 py-3">
          <button type="button" disabled={step === 1} onClick={() => setStep((step - 1) as 1 | 2 | 3)}
            className="flex min-h-12 flex-1 items-center justify-center gap-1 rounded-xl border border-slate-900/15 text-sm font-bold cursor-pointer disabled:opacity-35">
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" /> {isAr ? "رجوع" : "Back"}
          </button>
          {step < 3 ? (
            <button type="button" onClick={() => setStep((step + 1) as 1 | 2 | 3)}
              className="flex min-h-12 flex-[2] items-center justify-center gap-1 rounded-xl bg-amber-400 text-sm font-black text-slate-950 cursor-pointer hover:bg-amber-300">
              {isAr ? "التالي" : "Next"} <ArrowRight className="h-4 w-4 rtl:rotate-180" />
            </button>
          ) : (
            <button type="button" onClick={() => onAdd(clampDrawUnitSpec(spec))}
              className="flex min-h-12 flex-[2] items-center justify-center gap-1 rounded-xl bg-amber-400 text-sm font-black text-slate-950 cursor-pointer hover:bg-amber-300">
              {isAr ? "إضافة الوحدة" : "ADD UNIT"}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export type { DrawUnitTypeId };
