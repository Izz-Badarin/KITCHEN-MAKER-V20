import { Redo2, Undo2 } from "lucide-react";
import type { UndoRedoControls } from "../lib/projectHistory";

/**
 * The one Undo/Redo button pair used in every tab toolbar. All instances
 * drive the central project history in App, so enabled state and tooltips
 * (which name the action) are identical everywhere.
 */
export function UndoRedoButtons({
  controls,
  dark = false,
  showText = false,
}: {
  controls: UndoRedoControls;
  /** Dark toolbar (AI Drawing Import header). */
  dark?: boolean;
  showText?: boolean;
}) {
  const base = dark
    ? "inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 disabled:opacity-45 transition"
    : "cad-toolbtn !px-1.5 disabled:opacity-35 disabled:pointer-events-none inline-flex items-center gap-1";
  const undoTitle = controls.canUndo
    ? `Undo${controls.undoLabel ? `: ${controls.undoLabel}` : " last change"} (Ctrl+Z)`
    : "Nothing to undo";
  const redoTitle = controls.canRedo
    ? `Redo${controls.redoLabel ? `: ${controls.redoLabel}` : ""} (Ctrl+Y / Ctrl+Shift+Z)`
    : "Nothing to redo";
  return (
    <span className="inline-flex items-center gap-0.5">
      <button
        type="button"
        disabled={!controls.canUndo}
        onClick={controls.onUndo}
        title={undoTitle}
        aria-label={undoTitle}
        className={base}
      >
        <Undo2 size={13} />
        {showText ? <span>Undo</span> : null}
      </button>
      <button
        type="button"
        disabled={!controls.canRedo}
        onClick={controls.onRedo}
        title={redoTitle}
        aria-label={redoTitle}
        className={base}
      >
        <Redo2 size={13} />
        {showText ? <span>Redo</span> : null}
      </button>
    </span>
  );
}
