/**
 * Central undo/redo history — ONE history for the whole project.
 *
 * Every tab/mode (Easy, Edit Cabinet, Assembly Studio, AI Drawing Import,
 * Project, Settings, MDF Miter, Room Planner, Nesting, Sheet Prep, CNC)
 * mutates the same persisted project state in App, so App records snapshots
 * of that state here instead of each tab keeping its own stack. Local-only
 * drafts that are NOT project state yet (BUILD LAYERS plan, corner-shape
 * draft) keep a local stack built on the same primitives.
 *
 * Pure logic only (no React) so it is unit-testable.
 */

/** At least 50 undo steps are kept (requirement); 60 gives headroom. */
export const HISTORY_LIMIT = 60;

/** Changes with the same coalesce key inside this window = one entry
 *  (typing a name, dragging a cabinet, sliding a setting). A different
 *  action inside the window starts its own entry immediately. */
export const HISTORY_COALESCE_MS = 450;

export interface HistoryEntry<T> {
  /** State BEFORE the action (past) / state to re-apply (future). */
  snapshot: T;
  /** Human name of the action, e.g. "Delete cabinet Base 600". */
  label: string;
}

export interface HistoryStacks<T> {
  past: HistoryEntry<T>[];
  future: HistoryEntry<T>[];
}

export function emptyHistory<T>(): HistoryStacks<T> {
  return { past: [], future: [] };
}

/** Controls App hands to every tab so all Undo/Redo buttons are the same. */
export interface UndoRedoControls {
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** Name of the action Undo would revert, when known. */
  undoLabel?: string | null;
  /** Name of the action Redo would re-apply, when known. */
  redoLabel?: string | null;
}

export function cloneSnapshot<T>(snap: T): T {
  try {
    return structuredClone(snap);
  } catch {
    return JSON.parse(JSON.stringify(snap)) as T;
  }
}

/**
 * Content signature for no-op detection: a rebuild/autosave/view change that
 * produces a new object with identical content must not push an entry.
 * `undefined` fields are dropped by JSON, matching persisted state.
 */
export function snapshotSignature(value: unknown): string {
  try {
    return JSON.stringify(value) ?? "null";
  } catch {
    return "";
  }
}

/**
 * Signature for project-history no-op detection. Volatile selection/view
 * fields that happen to live inside persisted state are ignored, so
 * selecting a part/cabinet/page or toggling a presentation mode never
 * pushes a history entry (the snapshot itself still restores them exactly).
 */
const VOLATILE_HISTORY_KEYS = new Set([
  "selectedId",
  "selectedPartKeys",
  "workflowMode",
  "activePageId",
  "activeCabinetId",
  "lastRunAt",
  "roomColorMode",
  "showroomLighting",
  "showroomFloor",
  "showroomGrid",
  "constructionColorMode",
  "hideStudioDoors",
  "dimVisibility",
]);

export function projectHistorySignature(value: unknown): string {
  try {
    return (
      JSON.stringify(value, function (key: string, val: unknown) {
        if (VOLATILE_HISTORY_KEYS.has(key)) return undefined;
        // Drawing-import item checkbox selection (not a project edit).
        if (key === "selected" && this && typeof this === "object" && "sourceRefs" in this) {
          return undefined;
        }
        return val;
      }) ?? "null"
    );
  } catch {
    return "";
  }
}

export function snapshotsEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  const sa = snapshotSignature(a);
  return sa !== "" && sa === snapshotSignature(b);
}

/**
 * Record one mutating action: `snapshotBefore` is the exact state before it.
 * Any redo branch is cleared. Caller is responsible for no-op/coalesce
 * detection (see App); this only bounds the stack.
 */
export function recordHistory<T>(
  stacks: HistoryStacks<T>,
  snapshotBefore: T,
  label: string,
  limit: number = HISTORY_LIMIT,
): HistoryStacks<T> {
  return {
    past: [...stacks.past.slice(-(limit - 1)), { snapshot: snapshotBefore, label }],
    future: [],
  };
}

export interface HistoryStep<T> {
  stacks: HistoryStacks<T>;
  /** State to restore. */
  snapshot: T;
  /** Name of the action that was undone/redone. */
  label: string;
}

/** Undo: pop the last past entry; current state becomes the redo entry. */
export function undoHistory<T>(
  stacks: HistoryStacks<T>,
  current: T,
  limit: number = HISTORY_LIMIT,
): HistoryStep<T> | null {
  const entry = stacks.past[stacks.past.length - 1];
  if (!entry) return null;
  return {
    stacks: {
      past: stacks.past.slice(0, -1),
      future: [{ snapshot: current, label: entry.label }, ...stacks.future.slice(0, limit - 1)],
    },
    snapshot: entry.snapshot,
    label: entry.label,
  };
}

/** Redo: pop the first future entry; current state becomes a past entry. */
export function redoHistory<T>(
  stacks: HistoryStacks<T>,
  current: T,
  limit: number = HISTORY_LIMIT,
): HistoryStep<T> | null {
  const entry = stacks.future[0];
  if (!entry) return null;
  return {
    stacks: {
      past: [...stacks.past.slice(-(limit - 1)), { snapshot: current, label: entry.label }],
      future: stacks.future.slice(1),
    },
    snapshot: entry.snapshot,
    label: entry.label,
  };
}

/* ------------------------------------------------------------------ */
/* Keyboard shortcut guard                                             */
/* ------------------------------------------------------------------ */

const TEXT_INPUT_TYPES = new Set([
  "",
  "text",
  "search",
  "url",
  "tel",
  "email",
  "password",
  "number",
  "date",
  "datetime-local",
  "month",
  "week",
  "time",
]);

interface EditableTargetLike {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
}

/**
 * True when native text undo must win: text inputs, textarea,
 * contenteditable (incl. nested inside one) and select. Non-text inputs
 * (checkbox, radio, range, file, color…) have no text undo, so the global
 * shortcut applies there.
 */
export function isEditableEventTarget(target: unknown): boolean {
  if (!target || typeof target !== "object") return false;
  const t = target as EditableTargetLike;
  if (t.isContentEditable) return true;
  const tag = (t.tagName ?? "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") return TEXT_INPUT_TYPES.has((t.type ?? "text").toLowerCase());
  try {
    if (typeof t.closest === "function" && t.closest('[contenteditable="true"], [contenteditable=""]')) {
      return true;
    }
  } catch {
    /* closest unsupported on this target — ignore */
  }
  return false;
}

export interface UndoRedoKeyEvent {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  target?: unknown;
  defaultPrevented?: boolean;
}

/** Map a keydown to "undo" | "redo" | null. Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl/Cmd+Y. */
export function undoRedoActionForKey(e: UndoRedoKeyEvent): "undo" | "redo" | null {
  if (e.defaultPrevented) return null;
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  if (isEditableEventTarget(e.target)) return null;
  const k = e.key.toLowerCase();
  if (k === "z") return e.shiftKey ? "redo" : "undo";
  if (k === "y") return "redo";
  return null;
}

/* ------------------------------------------------------------------ */
/* Naming the action (button tooltips / toasts)                        */
/* ------------------------------------------------------------------ */

interface CabinetLike {
  id: string;
  name?: string;
  width?: number;
  height?: number;
  depth?: number;
  plan?: unknown;
  layout?: unknown;
  drawingRef?: { importId?: string } | null;
}

export interface ProjectSnapshotLike {
  cabinets?: CabinetLike[];
  project?: {
    name?: string;
    panels?: unknown[];
    room?: unknown;
    cabinetRuns?: Array<{ id: string; name?: string }>;
    cabinetGroups?: unknown[];
    miterAssemblies?: unknown[];
    drawingImport?: { pages?: unknown[]; cabinets?: unknown[] } | null;
    cncState?: unknown;
    cutSheets?: unknown;
  } | null;
  settings?: { activeMethodId?: string } | null;
  customers?: unknown[];
  library?: unknown[];
  grain?: unknown;
  rotation?: unknown;
  skipNest?: unknown;
  skipNestSource?: unknown;
  sizeOverride?: unknown;
  cutListOverrides?: unknown;
  manualSheetPlacements?: unknown;
}

export interface HistoryChange {
  label: string;
  /** Same key + inside the coalesce window = same entry (typing/dragging). */
  coalesceKey: string;
}

const changed = (a: unknown, b: unknown) => !snapshotsEqual(a, b);
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * Derive a human label + coalesce key from before/after snapshots.
 * Best-effort naming only — undo itself always restores the exact snapshot.
 */
export function deriveProjectHistoryChange(
  prev: ProjectSnapshotLike,
  next: ProjectSnapshotLike,
): HistoryChange {
  const prevCabs = prev.cabinets ?? [];
  const nextCabs = next.cabinets ?? [];
  const prevById = new Map(prevCabs.map((c) => [c.id, c]));
  const nextById = new Map(nextCabs.map((c) => [c.id, c]));
  const added = nextCabs.filter((c) => !prevById.has(c.id));
  const removed = prevCabs.filter((c) => !nextById.has(c.id));
  const drawingChanged = changed(prev.project?.drawingImport, next.project?.drawingImport);
  const runsChanged = changed(prev.project?.cabinetRuns ?? [], next.project?.cabinetRuns ?? []);

  if (added.length > 0 && removed.length === 0) {
    const fromDrawing = added.some((c) => c.drawingRef && c.drawingRef.importId !== "layer-builder");
    const fromLayers = added.some((c) => c.drawingRef?.importId === "layer-builder");
    if (fromDrawing || drawingChanged) {
      return {
        label: `Generate ${added.length} ${plural(added.length, "cabinet", "cabinets")} from drawing`,
        coalesceKey: "generate-drawing",
      };
    }
    if (fromLayers) {
      return {
        label: `Generate ${added.length} ${plural(added.length, "cabinet", "cabinets")} (BUILD LAYERS)`,
        coalesceKey: "generate-layers",
      };
    }
    if (added.length === 1) {
      const c = added[0]!;
      const isCopy = / copy( \d+)?$/i.test(c.name ?? "");
      return {
        label: `${isCopy ? "Duplicate" : "Add"} cabinet ${c.name ?? ""}`.trim(),
        coalesceKey: `add-cabinet:${c.id}`,
      };
    }
    return { label: `Add ${added.length} cabinets`, coalesceKey: "add-cabinets" };
  }
  if (removed.length > 0 && added.length === 0) {
    if (removed.length === 1) {
      return {
        label: `Delete cabinet ${removed[0]!.name ?? ""}`.trim(),
        coalesceKey: `delete-cabinet:${removed[0]!.id}`,
      };
    }
    return { label: `Delete ${removed.length} cabinets`, coalesceKey: "delete-cabinets" };
  }
  if (added.length > 0 && removed.length > 0) {
    if (drawingChanged) return { label: "Regenerate cabinets from drawing", coalesceKey: "generate-drawing" };
    if (added.some((c) => c.drawingRef?.importId === "layer-builder")) {
      return { label: "Generate cabinets (BUILD LAYERS)", coalesceKey: "generate-layers" };
    }
    return { label: `Replace cabinets (${nextCabs.length})`, coalesceKey: "replace-cabinets" };
  }

  // Same cabinet set — what changed on them?
  const edited = nextCabs.filter((c) => {
    const p = prevById.get(c.id);
    return p && changed(p, c);
  });
  if (edited.length === 1) {
    const c = edited[0]!;
    const p = prevById.get(c.id)!;
    const { plan: _pp, layout: _pl, ...pRest } = p as unknown as Record<string, unknown>;
    const { plan: _np, layout: _nl, ...nRest } = c as unknown as Record<string, unknown>;
    if (!changed(pRest, nRest)) {
      return { label: `Move ${c.name ?? "cabinet"}`, coalesceKey: `move-cabinet:${c.id}` };
    }
    if (p.width !== c.width || p.height !== c.height || p.depth !== c.depth) {
      return { label: `Resize ${c.name ?? "cabinet"}`, coalesceKey: `edit-cabinet:${c.id}` };
    }
    return { label: `Edit cabinet ${c.name ?? ""}`.trim(), coalesceKey: `edit-cabinet:${c.id}` };
  }
  if (edited.length > 1) {
    const onlyMoved = edited.every((c) => {
      const p = prevById.get(c.id)!;
      const { plan: _pp, layout: _pl, ...pRest } = p as unknown as Record<string, unknown>;
      const { plan: _np, layout: _nl, ...nRest } = c as unknown as Record<string, unknown>;
      return !changed(pRest, nRest);
    });
    return onlyMoved
      ? { label: `Move ${edited.length} cabinets`, coalesceKey: "move-cabinets" }
      : { label: `Edit ${edited.length} cabinets`, coalesceKey: "edit-cabinets" };
  }

  if (runsChanged) {
    const prevRuns = prev.project?.cabinetRuns ?? [];
    const nextRuns = next.project?.cabinetRuns ?? [];
    if (nextRuns.length > prevRuns.length) {
      const created = nextRuns.find((r) => !prevRuns.some((p) => p.id === r.id));
      return { label: `Create assembly ${created?.name ?? ""}`.trim(), coalesceKey: `assembly:${created?.id ?? "new"}` };
    }
    if (nextRuns.length < prevRuns.length) {
      const deleted = prevRuns.find((r) => !nextRuns.some((n) => n.id === r.id));
      return { label: `Delete assembly ${deleted?.name ?? ""}`.trim(), coalesceKey: `assembly:${deleted?.id ?? "deleted"}` };
    }
    const editedRun = nextRuns.find((r) => {
      const p = prevRuns.find((x) => x.id === r.id);
      return p && changed(p, r);
    });
    return {
      label: `Edit assembly ${editedRun?.name ?? ""}`.trim(),
      coalesceKey: `assembly:${editedRun?.id ?? "edit"}`,
    };
  }
  if (changed(prev.project?.miterAssemblies ?? [], next.project?.miterAssemblies ?? [])) {
    const a = prev.project?.miterAssemblies?.length ?? 0;
    const b = next.project?.miterAssemblies?.length ?? 0;
    const verb = b > a ? "Add" : b < a ? "Delete" : "Edit";
    return { label: `${verb} MDF miter assembly`, coalesceKey: "miter" };
  }
  if (drawingChanged) {
    const a = prev.project?.drawingImport?.pages?.length ?? 0;
    const b = next.project?.drawingImport?.pages?.length ?? 0;
    if (b > a) return { label: "Import drawing page", coalesceKey: "drawing-import" };
    if (b < a) return { label: "Delete drawing page", coalesceKey: "drawing-import" };
    const ac = prev.project?.drawingImport?.cabinets?.length ?? 0;
    const bc = next.project?.drawingImport?.cabinets?.length ?? 0;
    if (bc < ac) return { label: "Delete drawing cabinet", coalesceKey: "drawing-import" };
    return { label: "Edit drawing import", coalesceKey: "drawing-import" };
  }
  if (changed(prev.settings, next.settings)) {
    if (prev.settings?.activeMethodId !== next.settings?.activeMethodId) {
      return { label: "Change manufacturing method", coalesceKey: "settings-method" };
    }
    return { label: "Change settings", coalesceKey: "settings" };
  }
  if (changed(prev.manualSheetPlacements, next.manualSheetPlacements)) {
    return { label: "Move nested part", coalesceKey: "placements" };
  }
  if (
    changed(prev.grain, next.grain) ||
    changed(prev.rotation, next.rotation) ||
    changed(prev.skipNest, next.skipNest) ||
    changed(prev.skipNestSource, next.skipNestSource) ||
    changed(prev.sizeOverride, next.sizeOverride) ||
    changed(prev.cutListOverrides, next.cutListOverrides)
  ) {
    return { label: "Edit cut list / nesting", coalesceKey: "cut-overrides" };
  }
  if (changed(prev.customers, next.customers)) {
    return { label: "Edit customers", coalesceKey: "customers" };
  }
  if (changed(prev.library, next.library)) {
    return { label: "Edit cabinet library", coalesceKey: "library" };
  }
  if (prev.project?.name !== next.project?.name) {
    return { label: "Rename project", coalesceKey: "project-name" };
  }
  if (changed(prev.project?.panels, next.project?.panels)) {
    return { label: "Edit raw panels", coalesceKey: "panels" };
  }
  if (changed(prev.project?.cabinetGroups, next.project?.cabinetGroups)) {
    return { label: "Edit cabinet groups", coalesceKey: "groups" };
  }
  if (changed(prev.project?.room, next.project?.room)) {
    return { label: "Edit room", coalesceKey: "room" };
  }
  if (changed(prev.project?.cncState, next.project?.cncState)) {
    return { label: "Edit CNC setup", coalesceKey: "cnc" };
  }
  if (changed(prev.project?.cutSheets, next.project?.cutSheets)) {
    return { label: "Edit cut sheets", coalesceKey: "cut-sheets" };
  }
  if (changed(prev.project, next.project)) {
    return { label: "Edit project", coalesceKey: "project" };
  }
  return { label: "Edit project", coalesceKey: "project" };
}
