import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Copy, Redo2, RotateCw, Trash2, Undo2, X } from "lucide-react";
import type { Cabinet } from "../../types";
import { EASY_LAYER_META, easyLayerMeta, type EasyLayerId } from "../../lib/easyLayers";
import {
  LAYER_KIND_META,
  LAYER_MATERIAL_META,
  clampItemToRoom,
  emptyExtensionGhosts,
  emptyLayerPlan,
  isLayerBuilderCabinet,
  itemElevationMm,
  itemFootprint,
  layerDefaultDepthMm,
  layerDefaultHeightMm,
  layerMaterialColor,
  makePlanItem,
  emptyLayerPlanHistory,
  overlappingItemIds,
  planCounts,
  recordLayerPlanHistory,
  redoLayerPlan,
  undoLayerPlan,
  planFromCabinets,
  rotatePlanItem,
  snapMm,
  type LayerBuilderKind,
  type LayerBuilderMaterial,
  type LayerGenerateMode,
  type LayerPlan,
  type LayerPlanItem,
  type LayerPlanHistory,
} from "../../lib/layerBuilder";
import { undoRedoActionForKey } from "../../lib/projectHistory";

const WIDTH_PRESETS_CM = [40, 60, 80, 90, 100, 120];
const LAYER_HELP: Record<EasyLayerId, string> = {
  1: "Put all BOTTOM cabinets on the floor. Click the plan to place. Arrow = front of cabinet.",
  2: "EXTENSION: tall cabinet growing up from bottom — or leave NOTHING (dashed). Grey = bottom layer under you.",
  3: "MID row: cabinets above the bottom cabinets (flap row). Grey = layers under you.",
  4: "TOP row: highest cabinets. Then press GENERATE 3D GRID.",
};

export interface LayerBuilderWizardProps {
  /** Cabinets to load for viewing/editing positions (room clones or project). */
  loadCabinets: Cabinet[];
  /** Real project cabinets (for replace/add counts). */
  projectCabinets: Cabinet[];
  roomWidthMm: number;
  roomDepthMm: number;
  onGenerate: (plan: LayerPlan, mode: LayerGenerateMode) => void;
  onSavePositions: (plan: LayerPlan) => void;
  onClose: () => void;
  onToast: (message: string, tone?: "ok" | "warn" | "err") => void;
}

export function LayerBuilderWizard({
  loadCabinets,
  projectCabinets,
  roomWidthMm,
  roomDepthMm,
  onGenerate,
  onSavePositions,
  onClose,
  onToast,
}: LayerBuilderWizardProps) {
  const [plan, setPlan] = useState<LayerPlan>(() => emptyLayerPlan(roomWidthMm, roomDepthMm));
  const [layer, setLayer] = useState<EasyLayerId>(1);
  const [kind, setKind] = useState<LayerBuilderKind>("doors");
  const [widthCm, setWidthCm] = useState(60);
  const [material, setMaterial] = useState<LayerBuilderMaterial>("fenix");
  const [snap, setSnap] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmGenerate, setConfirmGenerate] = useState(false);
  const [loadedExisting, setLoadedExisting] = useState(false);
  // Local plan undo/redo (before GENERATE). Generate / Save positions are
  // project changes and are undoable through the central history in App.
  const [planHistory, setPlanHistory] = useState<LayerPlanHistory>(() => emptyLayerPlanHistory());
  const coalesceRef = useRef<{ key: string; ts: number }>({ key: "", ts: 0 });
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{
    id: string;
    dxMm: number;
    dzMm: number;
    moved: boolean;
    startPlan: LayerPlan;
    recorded: boolean;
  } | null>(null);

  const counts = useMemo(() => planCounts(plan), [plan]);
  const totalReal = counts[1] + counts[2] + counts[3] + counts[4];
  const overlaps = useMemo(() => overlappingItemIds(plan), [plan]);
  const ghosts = useMemo(() => (layer === 2 ? emptyExtensionGhosts(plan) : []), [plan, layer]);
  const selected = plan.items.find((i) => i.id === selectedId) ?? null;
  const layerBuilderCount = projectCabinets.filter(isLayerBuilderCabinet).length;

  const toPlanMm = (e: React.PointerEvent): { xMm: number; zMm: number } | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      xMm: ((e.clientX - rect.left) / rect.width) * plan.roomWidthMm,
      zMm: ((e.clientY - rect.top) / rect.height) * plan.roomDepthMm,
    };
  };

  /** Every plan mutation goes through here: exactly one undo entry, with
   *  typing/dragging coalesced by key inside a short window. */
  const commitPlan = (next: LayerPlan, label: string, coalesceKey?: string) => {
    const now = Date.now();
    const coalesce =
      !!coalesceKey && coalesceRef.current.key === coalesceKey && now - coalesceRef.current.ts < 800;
    coalesceRef.current = { key: coalesceKey ?? "", ts: now };
    if (!coalesce) {
      setPlanHistory((h) => recordLayerPlanHistory(h, plan, next, label));
    }
    setPlan(next);
  };

  const applyPlanStep = (step: { history: LayerPlanHistory; plan: LayerPlan } | null) => {
    if (!step) return;
    coalesceRef.current = { key: "", ts: 0 };
    setPlanHistory(step.history);
    setPlan(step.plan);
    setSelectedId((cur) => (cur && step.plan.items.some((i) => i.id === cur) ? cur : null));
  };
  const undoPlan = () => applyPlanStep(undoLayerPlan(planHistory, plan));
  const redoPlan = () => applyPlanStep(redoLayerPlan(planHistory, plan));

  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y undo the PLAN here (not the project
  // behind the wizard). Capture + stopImmediate so no other handler fires;
  // native text undo still wins in editable fields.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = undoRedoActionForKey(e);
      if (!action) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (action === "undo") undoPlan();
      else redoPlan();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const updateItem = (
    id: string,
    patch: Partial<LayerPlanItem>,
    label = "Edit cabinet",
    coalesceKey?: string,
  ) => {
    commitPlan(
      {
        ...plan,
        items: plan.items.map((i) => (i.id === id ? clampItemToRoom(plan, { ...i, ...patch }) : i)),
      },
      label,
      coalesceKey,
    );
  };

  const placeAt = (xMm: number, zMm: number) => {
    const item = makePlanItem(plan, layer, kind, widthCm * 10, xMm, zMm, { material, snap });
    commitPlan({ ...plan, items: [...plan.items, item] }, `Place ${kind} cabinet`);
    setSelectedId(item.id);
  };

  const onSvgPointerDown = (e: React.PointerEvent) => {
    if ((e.target as Element).closest("[data-plan-item]")) return;
    const pos = toPlanMm(e);
    if (pos) placeAt(pos.xMm, pos.zMm);
  };

  const onItemPointerDown = (e: React.PointerEvent, item: LayerPlanItem) => {
    e.stopPropagation();
    setSelectedId(item.id);
    if (item.layer !== layer) setLayer(item.layer);
    const pos = toPlanMm(e);
    if (pos) {
      dragRef.current = {
        id: item.id,
        dxMm: pos.xMm - item.xMm,
        dzMm: pos.zMm - item.zMm,
        moved: false,
        startPlan: plan,
        recorded: false,
      };
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    }
  };

  const onSvgPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const pos = toPlanMm(e);
    if (!pos) return;
    drag.moved = true;
    const next: LayerPlan = {
      ...plan,
      items: plan.items.map((i) =>
        i.id === drag.id
          ? clampItemToRoom(plan, {
              ...i,
              xMm: snapMm(pos.xMm - drag.dxMm, snap),
              zMm: snapMm(pos.zMm - drag.dzMm, snap),
            })
          : i,
      ),
    };
    if (!drag.recorded) {
      drag.recorded = true;
      coalesceRef.current = { key: "", ts: 0 };
      setPlanHistory((h) => recordLayerPlanHistory(h, drag.startPlan, next, "Move cabinet"));
    }
    setPlan(next);
  };

  const loadExisting = () => {
    if (loadCabinets.length === 0) {
      onToast("No cabinets in project yet — place bottom cabinets first", "warn");
      return;
    }
    const loaded = planFromCabinets(loadCabinets, roomWidthMm, roomDepthMm);
    commitPlan(loaded, "Load project cabinets");
    setLoadedExisting(true);
    setSelectedId(null);
    setLayer(1);
    const c = planCounts(loaded);
    onToast(`Loaded ${loadCabinets.length} cabinets: Bottom ${c[1]} · Extension ${c[2]} · Mid ${c[3]} · Top ${c[4]}`, "ok");
  };

  const gridLines = useMemo(() => {
    const xs: number[] = [];
    for (let x = 0; x <= plan.roomWidthMm; x += 100) xs.push(x);
    const zs: number[] = [];
    for (let z = 0; z <= plan.roomDepthMm; z += 100) zs.push(z);
    return { xs, zs };
  }, [plan.roomWidthMm, plan.roomDepthMm]);

  const frontArrow = (item: LayerPlanItem) => {
    const fp = itemFootprint(item);
    const cx = item.xMm + fp.wMm / 2;
    const cz = item.zMm + fp.dMm / 2;
    const len = 180;
    const dir =
      item.rotDeg === 0
        ? { x: 0, z: 1 }
        : item.rotDeg === 90
          ? { x: 1, z: 0 }
          : item.rotDeg === 180
            ? { x: 0, z: -1 }
            : { x: -1, z: 0 };
    const tipX = cx + dir.x * (fp.wMm / 2 + 40);
    const tipZ = cz + dir.z * (fp.dMm / 2 + 40);
    const baseX = tipX - dir.x * len;
    const baseZ = tipZ - dir.z * len;
    const perp = { x: dir.z, z: dir.x };
    const w = 70;
    return `${tipX},${tipZ} ${baseX + perp.x * w},${baseZ + perp.z * w} ${baseX - perp.x * w},${baseZ - perp.z * w}`;
  };

  const renderItem = (item: LayerPlanItem) => {
    const fp = itemFootprint(item);
    const isCurrent = item.layer === layer;
    const isGhostLayer = item.layer < layer;
    const meta = easyLayerMeta(item.layer);
    const isSelected = item.id === selectedId;
    const isOverlap = overlaps.has(item.id);
    const fill =
      item.kind === "empty"
        ? "transparent"
        : isCurrent
          ? meta.color
          : isGhostLayer
            ? "#9ca3af"
            : meta.color;
    return (
      <g
        key={item.id}
        data-plan-item={item.id}
        onPointerDown={(e) => onItemPointerDown(e, item)}
        style={{ cursor: isCurrent ? "grab" : "default", opacity: isCurrent ? 1 : isGhostLayer ? 0.35 : 0.18, pointerEvents: isCurrent ? "auto" : "none" }}
      >
        <rect
          x={item.xMm}
          y={item.zMm}
          width={fp.wMm}
          height={fp.dMm}
          rx={24}
          fill={fill}
          fillOpacity={item.kind === "empty" ? 0 : isCurrent ? 0.82 : 0.6}
          stroke={isOverlap ? "#dc2626" : isSelected ? "#111827" : meta.color}
          strokeWidth={isSelected || isOverlap ? 42 : 18}
          strokeDasharray={item.kind === "empty" ? "90 60" : undefined}
        />
        {/* material stripe on the front edge */}
        {item.kind !== "empty" && (
          <rect
            x={item.rotDeg === 90 ? item.xMm + fp.wMm - 55 : item.xMm + 18}
            y={item.rotDeg === 0 ? item.zMm + fp.dMm - 55 : item.zMm + 18}
            width={item.rotDeg === 90 || item.rotDeg === 270 ? 37 : fp.wMm - 36}
            height={item.rotDeg === 0 || item.rotDeg === 180 ? 37 : fp.dMm - 36}
            fill={layerMaterialColor(item.material)}
            stroke="#11182722"
            pointerEvents="none"
          />
        )}
        {isCurrent && item.kind !== "empty" && (
          <polygon points={frontArrow(item)} fill="#111827" pointerEvents="none" />
        )}
        <text
          x={item.xMm + fp.wMm / 2}
          y={item.zMm + fp.dMm / 2 - 30}
          textAnchor="middle"
          fontSize={150}
          fontWeight={800}
          fill={item.kind === "empty" ? "#ea580c" : "#ffffff"}
          pointerEvents="none"
        >
          {item.kind === "empty" ? "NOTHING" : `${Math.round(item.widthMm / 10)}`}
        </text>
        <text
          x={item.xMm + fp.wMm / 2}
          y={item.zMm + fp.dMm / 2 + 130}
          textAnchor="middle"
          fontSize={118}
          fontWeight={700}
          fill={item.kind === "empty" ? "#ea580c" : "#ffffff"}
          pointerEvents="none"
        >
          {item.kind === "empty" ? "EMPTY" : item.kind.toUpperCase()}
        </text>
      </g>
    );
  };

  const numField = (
    label: string,
    valueCm: number,
    onChange: (cm: number) => void,
  ) => (
    <label className="flex flex-col gap-0.5 text-[11px] font-bold text-slate-600">
      {label}
      <input
        type="number"
        value={Math.round(valueCm * 10) / 10}
        min={10}
        max={400}
        step={1}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v) && v > 0) onChange(v);
        }}
        className="w-[74px] rounded-lg border border-slate-300 px-2 py-1.5 text-[13px] font-bold text-slate-900"
      />
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#eef2f7] text-slate-900" role="dialog" aria-label="Build layers top view" data-undo-scope="local">
      {/* Header + layer steps */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-300 bg-white px-3 py-2.5">
        <span className="text-base font-black tracking-tight">BUILD LAYERS — TOP VIEW</span>
        <span className="text-[12px] font-semibold text-slate-500">
          Build layer by layer, then generate the 3D grid
        </span>
        <div className="ms-auto flex items-center gap-1.5" role="tablist" aria-label="Layer steps">
          {EASY_LAYER_META.map((meta) => (
            <button
              key={meta.id}
              type="button"
              onClick={() => setLayer(meta.id)}
              className="rounded-xl border-2 px-3 py-2 text-[13px] font-black cursor-pointer"
              style={{
                borderColor: meta.color,
                backgroundColor: layer === meta.id ? meta.color : "transparent",
                color: layer === meta.id ? "#fff" : meta.color,
              }}
            >
              {meta.label} · {counts[meta.id]}
            </button>
          ))}
        </div>
        <span className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={undoPlan}
            disabled={planHistory.past.length === 0}
            title={
              planHistory.past.length
                ? `Undo: ${planHistory.past[planHistory.past.length - 1]!.label} (Ctrl+Z)`
                : "Nothing to undo in this plan"
            }
            aria-label="Undo plan change"
            className="inline-flex items-center gap-1 rounded-xl border border-slate-300 px-3 py-2 text-[13px] font-bold cursor-pointer disabled:opacity-35"
          >
            <Undo2 className="h-4 w-4" /> Undo
          </button>
          <button
            type="button"
            onClick={redoPlan}
            disabled={planHistory.future.length === 0}
            title={
              planHistory.future.length
                ? `Redo: ${planHistory.future[0]!.label} (Ctrl+Y)`
                : "Nothing to redo in this plan"
            }
            aria-label="Redo plan change"
            className="inline-flex items-center gap-1 rounded-xl border border-slate-300 px-3 py-2 text-[13px] font-bold cursor-pointer disabled:opacity-35"
          >
            <Redo2 className="h-4 w-4" /> Redo
          </button>
        </span>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1 rounded-xl border border-slate-300 px-3 py-2 text-[13px] font-bold cursor-pointer"
        >
          <X className="h-4 w-4" /> Close
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Left tools */}
        <div className="flex w-[248px] shrink-0 flex-col gap-3 overflow-y-auto border-e border-slate-300 bg-white p-3">
          <div className="rounded-xl bg-slate-100 px-3 py-2 text-[12.5px] font-semibold leading-snug">
            {LAYER_HELP[layer]}
          </div>

          <div>
            <div className="mb-1 text-[11px] font-black uppercase tracking-wide text-slate-500">Room size (cm)</div>
            <div className="flex gap-2">
              {numField("Width", plan.roomWidthMm / 10, (cm) =>
                commitPlan({ ...plan, roomWidthMm: Math.max(1000, Math.round(cm * 10)) }, "Change room size", "room-size"),
              )}
              {numField("Depth", plan.roomDepthMm / 10, (cm) =>
                commitPlan({ ...plan, roomDepthMm: Math.max(1000, Math.round(cm * 10)) }, "Change room size", "room-size"),
              )}
            </div>
            <label className="mt-2 flex items-center gap-2 text-[12px] font-bold cursor-pointer">
              <input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} className="h-4 w-4 accent-emerald-600" />
              Snap 5 cm
            </label>
          </div>

          <div>
            <div className="mb-1 text-[11px] font-black uppercase tracking-wide text-slate-500">1. Choose cabinet</div>
            <div className="grid grid-cols-2 gap-1.5">
              {LAYER_KIND_META.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  title={k.help}
                  onClick={() => setKind(k.id)}
                  className={`rounded-xl border-2 px-2 py-2.5 text-[13px] font-black cursor-pointer ${
                    kind === k.id ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white"
                  }`}
                >
                  {k.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1 text-[11px] font-black uppercase tracking-wide text-slate-500">2. Width (cm)</div>
            <div className="flex flex-wrap gap-1.5">
              {WIDTH_PRESETS_CM.map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setWidthCm(w)}
                  className={`rounded-lg border-2 px-3 py-2 text-[13px] font-black cursor-pointer ${
                    widthCm === w ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-300 bg-white"
                  }`}
                >
                  {w}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1 text-[11px] font-black uppercase tracking-wide text-slate-500">Front colour</div>
            <div className="flex flex-wrap gap-1.5">
              {LAYER_MATERIAL_META.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setMaterial(m.id);
                    if (selected) updateItem(selected.id, { material: m.id }, "Change front colour");
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border-2 px-2.5 py-2 text-[12px] font-black cursor-pointer ${
                    material === m.id ? "border-slate-900" : "border-slate-300"
                  }`}
                >
                  <span className="h-4 w-4 rounded border border-slate-400" style={{ backgroundColor: m.color }} />
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] font-bold leading-snug">
            Depth = cabinet BOX depth (carcass). Front + back added by app.
          </div>

          {selected && (
            <div className="rounded-xl border-2 border-slate-900 p-2.5">
              <div className="mb-1.5 text-[12px] font-black">
                Selected: {selected.kind.toUpperCase()} · {easyLayerMeta(selected.layer).label}
                <span className="block text-[11px] font-semibold text-slate-500">
                  Bottom at {Math.round(itemElevationMm(selected) / 10)} cm · front {selected.rotDeg}°
                  {selected.name ? ` · ${selected.name}` : ""}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {numField("W cm", selected.widthMm / 10, (cm) => updateItem(selected.id, { widthMm: Math.round(cm * 10) }, "Resize cabinet", `edit:${selected.id}:w`))}
                {numField("Box D cm", selected.depthMm / 10, (cm) => updateItem(selected.id, { depthMm: Math.round(cm * 10) }, "Resize cabinet", `edit:${selected.id}:d`))}
                {numField("H cm", selected.heightMm / 10, (cm) => updateItem(selected.id, { heightMm: Math.round(cm * 10) }, "Resize cabinet", `edit:${selected.id}:h`))}
              </div>
              {selected.kind === "tall" && (
                <label className="mt-2 flex items-center gap-2 text-[12px] font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selected.span !== false}
                    onChange={(e) =>
                      updateItem(selected.id, {
                        span: e.target.checked,
                        elevationMm: undefined,
                        heightMm: layerDefaultHeightMm(selected.layer, "tall", e.target.checked),
                      }, "Edit tall cabinet")
                    }
                    className="h-4 w-4 accent-orange-500"
                  />
                  Tall from floor (bottom → extension)
                </label>
              )}
              <div className="mt-2 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    commitPlan(
                      { ...plan, items: plan.items.map((i) => (i.id === selected.id ? rotatePlanItem(plan, i) : i)) },
                      "Rotate cabinet front",
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-2 text-[12px] font-black cursor-pointer"
                >
                  <RotateCw className="h-4 w-4" /> Rotate front
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const copy: LayerPlanItem = {
                      ...selected,
                      id: `${selected.id}-copy-${Date.now().toString(36)}`,
                      sourceCabinetId: undefined,
                      name: undefined,
                      xMm: selected.xMm + itemFootprint(selected).wMm,
                    };
                    commitPlan({ ...plan, items: [...plan.items, clampItemToRoom(plan, copy)] }, "Duplicate cabinet");
                    setSelectedId(copy.id);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-2 text-[12px] font-black cursor-pointer"
                >
                  <Copy className="h-4 w-4" /> Duplicate
                </button>
                <button
                  type="button"
                  onClick={() => {
                    commitPlan({ ...plan, items: plan.items.filter((i) => i.id !== selected.id) }, "Delete cabinet");
                    setSelectedId(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-300 px-2.5 py-2 text-[12px] font-black text-red-700 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" /> Delete
                </button>
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                {EASY_LAYER_META.map((meta) => (
                  <button
                    key={meta.id}
                    type="button"
                    onClick={() =>
                      updateItem(
                        selected.id,
                        {
                          layer: meta.id,
                          elevationMm: undefined,
                          depthMm: selected.sourceCabinetId ? selected.depthMm : layerDefaultDepthMm(meta.id, selected.kind),
                          heightMm: selected.sourceCabinetId ? selected.heightMm : layerDefaultHeightMm(meta.id, selected.kind, selected.span),
                        },
                        `Move cabinet to ${meta.short} layer`,
                      )
                    }
                    className="rounded-md border px-2 py-1 text-[11px] font-black cursor-pointer"
                    style={{ borderColor: meta.color, color: selected.layer === meta.id ? "#fff" : meta.color, backgroundColor: selected.layer === meta.id ? meta.color : "transparent" }}
                  >
                    Move to {meta.short}
                  </button>
                ))}
              </div>
            </div>
          )}

          {overlaps.size > 0 && (
            <div className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-[12px] font-bold text-red-800">
              Warning: {overlaps.size} cabinets overlap (red outline). You can still generate — check positions.
            </div>
          )}

          <button
            type="button"
            onClick={loadExisting}
            className="rounded-xl border-2 border-slate-900 px-3 py-2.5 text-[13px] font-black cursor-pointer"
          >
            Load project cabinets ({loadCabinets.length})
          </button>
          {loadedExisting && (
            <button
              type="button"
              onClick={() => {
                onSavePositions(plan);
                onToast("Positions saved to project cabinets", "ok");
              }}
              className="rounded-xl border-2 border-emerald-600 bg-emerald-50 px-3 py-2.5 text-[13px] font-black text-emerald-800 cursor-pointer"
            >
              Save positions only
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              commitPlan({ ...plan, items: plan.items.filter((i) => i.layer !== layer) }, "Clear this layer");
              setSelectedId(null);
            }}
            className="rounded-xl border border-slate-300 px-3 py-2 text-[12px] font-bold cursor-pointer"
          >
            Clear this layer
          </button>
        </div>

        {/* Top-view plan */}
        <div className="relative min-w-0 flex-1 p-3">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${plan.roomWidthMm} ${plan.roomDepthMm}`}
            preserveAspectRatio="xMidYMid meet"
            className="h-full w-full rounded-2xl border-2 border-slate-400 bg-white touch-none"
            onPointerDown={onSvgPointerDown}
            onPointerMove={onSvgPointerMove}
            onPointerUp={() => (dragRef.current = null)}
            role="img"
            aria-label={`Top view plan, layer ${layer}`}
          >
            {gridLines.xs.map((x) => (
              <line key={`x${x}`} x1={x} y1={0} x2={x} y2={plan.roomDepthMm} stroke={x % 500 === 0 ? "#cbd5e1" : "#eef2f7"} strokeWidth={x % 500 === 0 ? 14 : 8} />
            ))}
            {gridLines.zs.map((z) => (
              <line key={`z${z}`} x1={0} y1={z} x2={plan.roomWidthMm} y2={z} stroke={z % 500 === 0 ? "#cbd5e1" : "#eef2f7"} strokeWidth={z % 500 === 0 ? 14 : 8} />
            ))}
            {/* wall labels */}
            <text x={plan.roomWidthMm / 2} y={210} textAnchor="middle" fontSize={190} fontWeight={900} fill="#475569">BACK WALL</text>
            <text x={plan.roomWidthMm / 2} y={plan.roomDepthMm - 90} textAnchor="middle" fontSize={190} fontWeight={900} fill="#475569">FRONT / OPEN</text>
            <text x={120} y={plan.roomDepthMm / 2} textAnchor="middle" fontSize={170} fontWeight={900} fill="#475569" transform={`rotate(-90 120 ${plan.roomDepthMm / 2})`}>LEFT WALL</text>
            <text x={plan.roomWidthMm - 120} y={plan.roomDepthMm / 2} textAnchor="middle" fontSize={170} fontWeight={900} fill="#475569" transform={`rotate(90 ${plan.roomWidthMm - 120} ${plan.roomDepthMm / 2})`}>RIGHT WALL</text>
            {/* empty extension ghosts */}
            {ghosts.map((g) => (
              <g key={g.id} pointerEvents="none">
                <rect x={g.xMm} y={g.zMm} width={g.wMm} height={g.dMm} rx={24} fill="#fff7ed" fillOpacity={0.75} stroke="#ea580c" strokeWidth={20} strokeDasharray="90 60" />
                <text x={g.xMm + g.wMm / 2} y={g.zMm + g.dMm / 2} textAnchor="middle" fontSize={140} fontWeight={900} fill="#ea580c">NOTHING</text>
              </g>
            ))}
            {/* previous layers ghost first, then current, then future faint */}
            {plan.items.filter((i) => i.layer < layer).map(renderItem)}
            {plan.items.filter((i) => i.layer > layer).map(renderItem)}
            {plan.items.filter((i) => i.layer === layer).map(renderItem)}
          </svg>
          <div className="pointer-events-none absolute bottom-5 left-1/2 -translate-x-1/2 rounded-full bg-slate-900/85 px-4 py-1.5 text-[12px] font-bold text-white">
            Click plan = place {kind} {widthCm} cm · drag cabinet = move · arrow = front
          </div>
        </div>
      </div>

      {/* Footer navigation */}
      <div className="flex flex-wrap items-center gap-2 border-t border-slate-300 bg-white px-3 py-2.5">
        <button
          type="button"
          disabled={layer === 1}
          onClick={() => setLayer((l) => Math.max(1, l - 1) as EasyLayerId)}
          className="inline-flex items-center gap-1.5 rounded-xl border-2 border-slate-900 px-4 py-2.5 text-[14px] font-black cursor-pointer disabled:opacity-35"
        >
          <ArrowLeft className="h-4 w-4" /> Back layer
        </button>
        <span className="text-[13px] font-bold text-slate-600">
          {easyLayerMeta(layer).label} · {counts[layer]} here · total {totalReal} cabinets
          (Bottom {counts[1]} / Extension {counts[2]} / Mid {counts[3]} / Top {counts[4]})
        </span>
        {layer < 4 ? (
          <button
            type="button"
            onClick={() => setLayer((l) => Math.min(4, l + 1) as EasyLayerId)}
            className="ms-auto inline-flex items-center gap-1.5 rounded-xl px-5 py-3 text-[15px] font-black text-white cursor-pointer"
            style={{ backgroundColor: easyLayerMeta((layer + 1) as EasyLayerId).color }}
          >
            Next layer: {easyLayerMeta((layer + 1) as EasyLayerId).label} <ArrowRight className="h-5 w-5" />
          </button>
        ) : (
          <span className="ms-auto text-[13px] font-bold text-slate-600">Last layer — generate when ready</span>
        )}
        <button
          type="button"
          disabled={totalReal === 0}
          onClick={() => setConfirmGenerate(true)}
          className="rounded-xl bg-emerald-600 px-6 py-3 text-[16px] font-black text-white cursor-pointer disabled:opacity-35"
        >
          GENERATE 3D GRID ({totalReal})
        </button>
      </div>

      {/* Generate confirm */}
      {confirmGenerate && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-[520px] rounded-2xl bg-white p-5 shadow-2xl">
            <h2 className="text-lg font-black">Generate {totalReal} cabinets in 3D grid?</h2>
            <p className="mt-1.5 text-[13px] font-semibold leading-snug text-slate-600">
              Bottom {counts[1]} · Extension {counts[2]} · Mid {counts[3]} · Top {counts[4]}.
              Depth = cabinet box depth. Method follows active user.
              {projectCabinets.length > 0 &&
                ` Project now has ${projectCabinets.length} cabinets (${layerBuilderCount} from BUILD LAYERS).`}
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => onGenerate(plan, "add")}
                className="rounded-xl bg-emerald-600 px-4 py-3 text-left text-[14px] font-black text-white cursor-pointer"
              >
                Add new cabinets
                <span className="block text-[12px] font-semibold text-emerald-100">Keep all project cabinets, add these. Same plan again = no duplicates.</span>
              </button>
              <button
                type="button"
                onClick={() => onGenerate(plan, "replace-layer")}
                className="rounded-xl border-2 border-slate-900 px-4 py-3 text-left text-[14px] font-black cursor-pointer"
              >
                Replace BUILD LAYERS cabinets only
                <span className="block text-[12px] font-semibold text-slate-500">Remove old top-view cabinets ({layerBuilderCount}), keep drawing/manual cabinets.</span>
              </button>
              <button
                type="button"
                onClick={() => onGenerate(plan, "replace-all")}
                className="rounded-xl border-2 border-red-400 px-4 py-3 text-left text-[14px] font-black text-red-700 cursor-pointer"
              >
                Replace ALL cabinets
                <span className="block text-[12px] font-semibold text-red-500">Project becomes only this plan. Drawing cabinets removed.</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmGenerate(false)}
                className="rounded-xl border border-slate-300 px-4 py-2.5 text-[13px] font-bold cursor-pointer"
              >
                Cancel — back to plan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
