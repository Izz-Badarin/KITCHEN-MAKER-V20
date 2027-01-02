import { useEffect, useRef, useState } from "react";
import {
  Camera,
  ChevronDown,
  ChevronUp,
  DoorClosed,
  DoorOpen,
  Eye,
  EyeOff,
  Layers,
  Link2,
  Lock,
  RotateCcw,
  Ruler,
  SquareMousePointer,
  UnfoldVertical,
  Unlock,
} from "lucide-react";
import type { CameraPreset } from "../three/scene";
import { LayerToggles } from "./LayerToggles";

const CAMERA_PRESETS: { id: CameraPreset; label: string }[] = [
  { id: "iso", label: "Isometric" },
  { id: "front", label: "Front" },
  { id: "back", label: "Back" },
  { id: "side", label: "Right" },
  { id: "left", label: "Left" },
  { id: "top", label: "Top" },
  { id: "bottom", label: "Bottom" },
];

type OpenMenu = "view" | "explode" | "layers" | null;

export function ViewportDock({
  onPreset,
  doorsOpen,
  onToggleDoors,
  drawersOpen,
  onToggleDrawers,
  explodeAmount,
  onExplodeChange,
  frontsHidden = false,
  onToggleFrontsHidden,
  showDims,
  onToggleDims,
  layers,
  onLayerChange,
  followLayout,
  onToggleFollowLayout,
  selectionLocked,
  onToggleSelectionLock,
  docked = true,
}: {
  onPreset: (preset: CameraPreset) => void;
  doorsOpen: boolean;
  onToggleDoors: () => void;
  drawersOpen: boolean;
  onToggleDrawers: () => void;
  explodeAmount: number;
  onExplodeChange: (value: number) => void;
  frontsHidden?: boolean;
  onToggleFrontsHidden?: () => void;
  showDims: boolean;
  onToggleDims: () => void;
  layers: Record<string, boolean>;
  onLayerChange: (key: string, value: boolean) => void;
  followLayout?: boolean;
  onToggleFollowLayout?: () => void;
  selectionLocked?: boolean;
  onToggleSelectionLock?: () => void;
  compact?: boolean;
  docked?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const [activePreset, setActivePreset] = useState<CameraPreset>("iso");
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (e.key === "h" || e.key === "H") {
        setCollapsed((v) => !v);
      } else if (e.key === "Escape") {
        setOpenMenu(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: MouseEvent) => {
      if (!barRef.current?.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [openMenu]);

  const toggleMenu = (menu: Exclude<OpenMenu, null>) => {
    setOpenMenu((prev) => (prev === menu ? null : menu));
  };

  const activePresetLabel = CAMERA_PRESETS.find((p) => p.id === activePreset)?.label ?? "View";
  const explodePct = Math.round(explodeAmount * 100);

  const controlsStrip = (
    <div ref={barRef} className="flex w-full min-w-0 flex-wrap items-center gap-1 overflow-visible">
      {/* Camera View Dropdown */}
      <div className="relative shrink-0">
        <button
          type="button"
          onClick={() => toggleMenu("view")}
          aria-expanded={openMenu === "view"}
          title="Camera view presets"
          className={`cad-toolbtn whitespace-nowrap ${openMenu === "view" ? "active" : ""}`}
        >
          <Camera size={12} />
          <span>{activePresetLabel}</span>
          <ChevronDown size={11} className="opacity-70" />
        </button>
        {openMenu === "view" && (
          <div
            role="menu"
            className="absolute left-0 top-full z-40 mt-1 w-40 rounded-[6px] border border-slate-200 dark:border-white/[0.12] bg-white dark:bg-[#0c1523] p-1 shadow-xl"
          >
            {CAMERA_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  setActivePreset(p.id);
                  onPreset(p.id);
                  setOpenMenu(null);
                }}
                className={`flex w-full items-center justify-between rounded-[4px] px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                  activePreset === p.id
                    ? "bg-sky-500/12 text-sky-700 dark:text-sky-300 font-semibold"
                    : "text-ink-200 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                }`}
              >
                <span>{p.label}</span>
              </button>
            ))}
            <div className="my-1 border-t border-slate-200 dark:border-white/[0.08]" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setActivePreset("iso");
                onPreset("reset");
                setOpenMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-[12px] text-ink-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] hover:text-ink-100 transition-colors"
            >
              <RotateCcw size={12} />
              <span>Reset Camera</span>
            </button>
          </div>
        )}
      </div>

      <div className="mx-0.5 h-4 w-px shrink-0 bg-slate-300/80 dark:bg-white/[0.1]" />

      {/* Core Everyday Toggles */}
      <button
        type="button"
        onClick={onToggleDoors}
        title="Open or close cabinet doors"
        className={`cad-toolbtn shrink-0 whitespace-nowrap ${doorsOpen ? "active" : ""}`}
      >
        {doorsOpen ? <DoorOpen size={12} /> : <DoorClosed size={12} />}
        <span>Doors</span>
      </button>
      <button
        type="button"
        onClick={onToggleDrawers}
        title="Open or close drawers"
        className={`cad-toolbtn shrink-0 whitespace-nowrap ${drawersOpen ? "active" : ""}`}
      >
        <SquareMousePointer size={12} />
        <span>Drawers</span>
      </button>
      {onToggleFrontsHidden && (
        <button
          type="button"
          onClick={onToggleFrontsHidden}
          title={frontsHidden ? "Show door and drawer fronts" : "Hide door and drawer fronts to inspect interior"}
          className={`cad-toolbtn shrink-0 whitespace-nowrap ${frontsHidden ? "active" : ""}`}
        >
          {frontsHidden ? <Eye size={12} /> : <EyeOff size={12} />}
          <span>{frontsHidden ? "Show Fronts" : "Fronts"}</span>
        </button>
      )}
      <button
        type="button"
        onClick={onToggleDims}
        title="Toggle dimension lines"
        className={`cad-toolbtn shrink-0 whitespace-nowrap ${showDims ? "active" : ""}`}
      >
        <Ruler size={12} />
        <span>Dims</span>
      </button>

      {/* Right-aligned Popovers: Explode & Layers/Options */}
      <div className="flex shrink-0 flex-wrap items-center gap-1 sm:ml-auto">
        <div className="relative">
          <button
            type="button"
            onClick={() => toggleMenu("explode")}
            aria-expanded={openMenu === "explode"}
            title="Exploded assembly view"
            className={`cad-toolbtn whitespace-nowrap ${openMenu === "explode" || explodePct > 0 ? "active" : ""}`}
          >
            <UnfoldVertical size={12} />
            <span className="tabular-nums">{explodePct > 0 ? `Explode ${explodePct}%` : "Explode"}</span>
            <ChevronDown size={11} className="opacity-70" />
          </button>
          {openMenu === "explode" && (
            <div className="absolute right-0 top-full z-40 mt-1 w-56 rounded-[6px] border border-slate-200 dark:border-white/[0.12] bg-white dark:bg-[#0c1523] p-3 shadow-xl space-y-2.5">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="font-semibold text-ink-200">Exploded View</span>
                <span className="font-mono tabular-nums text-sky-700 dark:text-sky-300">{explodePct}%</span>
              </div>
              <input
                type="range"
                aria-label="Exploded view amount"
                min={0}
                max={100}
                step={2}
                value={explodePct}
                onChange={(e) => onExplodeChange(Number(e.target.value) / 100)}
                className="w-full accent-sky-600 dark:accent-sky-400 cursor-pointer"
              />
              <div className="grid grid-cols-3 gap-1">
                {([
                  { label: "0%", value: 0 },
                  { label: "50%", value: 0.5 },
                  { label: "100%", value: 1 },
                ] as const).map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => onExplodeChange(preset.value)}
                    className={`rounded-[4px] border px-2 py-1 text-[11px] font-medium tabular-nums transition-colors ${
                      Math.abs(explodeAmount - preset.value) < 0.03
                        ? "border-sky-500/60 bg-sky-500/12 text-sky-700 dark:text-sky-300 font-semibold"
                        : "border-slate-200 dark:border-white/[0.1] text-ink-300 hover:text-ink-100"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => toggleMenu("layers")}
            aria-expanded={openMenu === "layers"}
            title="Part visibility & viewport options"
            className={`cad-toolbtn whitespace-nowrap ${openMenu === "layers" || selectionLocked ? "active" : ""}`}
          >
            <Layers size={12} />
            <span>Layers</span>
            <ChevronDown size={11} className="opacity-70" />
          </button>
          {openMenu === "layers" && (
            <div className="absolute right-0 top-full z-40 mt-1 w-[290px] sm:w-[340px] rounded-[6px] border border-slate-200 dark:border-white/[0.12] bg-white dark:bg-[#0c1523] p-3 shadow-xl space-y-2.5">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/[0.08] pb-1.5">
                <span className="text-[11.5px] font-semibold text-ink-200">Part Visibility</span>
                <button
                  type="button"
                  onClick={() => setOpenMenu(null)}
                  className="text-[11px] text-ink-400 hover:text-ink-100"
                >
                  Close
                </button>
              </div>
              <LayerToggles vis={layers} onChange={onLayerChange} />
              {(onToggleFollowLayout || onToggleSelectionLock) && (
                <div className="flex flex-wrap gap-1.5 border-t border-slate-200 dark:border-white/[0.08] pt-2">
                  {onToggleFollowLayout && (
                    <button
                      type="button"
                      onClick={onToggleFollowLayout}
                      className={`cad-toolbtn ${followLayout ? "active" : ""}`}
                    >
                      <Link2 size={11} />
                      <span>Follow 2D</span>
                    </button>
                  )}
                  {onToggleSelectionLock && (
                    <button
                      type="button"
                      onClick={onToggleSelectionLock}
                      className={`cad-toolbtn ${selectionLocked ? "active" : ""}`}
                    >
                      {selectionLocked ? <Lock size={11} /> : <Unlock size={11} />}
                      <span>{selectionLocked ? "Selection Locked" : "Lock Selection"}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  if (docked) {
    return (
      <div className="shrink-0 flex min-h-9 items-center gap-1.5 border-b border-slate-200 dark:border-white/[0.08] bg-slate-50/90 dark:bg-[#0b1322] px-2.5 py-1">
        {!collapsed ? (
          controlsStrip
        ) : (
          <span className="text-[11px] text-ink-400 font-medium whitespace-nowrap">
            3D toolbar hidden (press H to show)
          </span>
        )}
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          title="Toggle 3D toolbar (H)"
          className="ml-0.5 cad-toolbtn shrink-0 !px-1"
        >
          {collapsed ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
        </button>
      </div>
    );
  }

  return (
    <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex flex-col items-center">
      <div className="pointer-events-auto flex flex-col items-center">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          title="Toggle 3D toolbar (H)"
          className="inline-flex items-center gap-1.5 rounded-t-[4px] border border-b-0 border-slate-200 dark:border-white/[0.1] bg-white/95 dark:bg-[#0a111c]/95 px-3 py-1 text-[10.5px] font-medium text-ink-300 transition-colors hover:text-ink-100 shadow-sm"
        >
          {collapsed ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          <span className="whitespace-nowrap">{collapsed ? "Show Controls" : "Hide Controls"}</span>
        </button>

        {!collapsed && (
          <div className="flex max-w-[94vw] items-center justify-center gap-1.5 rounded-[6px] border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0c1523] px-2.5 py-1.5 shadow-xl">
            {controlsStrip}
          </div>
        )}
      </div>
    </div>
  );
}
