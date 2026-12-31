import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  HISTORY_LIMIT,
  deriveProjectHistoryChange,
  emptyHistory,
  isEditableEventTarget,
  projectHistorySignature,
  recordHistory,
  redoHistory,
  snapshotsEqual,
  undoHistory,
  undoRedoActionForKey,
  type HistoryStacks,
  type ProjectSnapshotLike,
} from "../src/lib/projectHistory";
import {
  emptyLayerPlan,
  emptyLayerPlanHistory,
  makePlanItem,
  recordLayerPlanHistory,
  redoLayerPlan,
  rotatePlanItem,
  undoLayerPlan,
  type LayerPlan,
} from "../src/lib/layerBuilder";

let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  if (ok) console.log("  PASS  " + label);
  else {
    failures++;
    console.log("  FAIL  " + label + (detail ? " — " + detail : ""));
  }
};

/* ---------- core stacks: record / undo / redo / clear-redo / limit ---------- */

type S = { n: number };
let stacks: HistoryStacks<S> = emptyHistory();
check("empty undo/redo are null", undoHistory(stacks, { n: 0 }) === null && redoHistory(stacks, { n: 0 }) === null);

stacks = recordHistory(stacks, { n: 0 }, "Add cabinet A");
stacks = recordHistory(stacks, { n: 1 }, "Delete cabinet B");
check("two entries, labels kept", stacks.past.length === 2 && stacks.past[1]!.label === "Delete cabinet B");

const u1 = undoHistory(stacks, { n: 2 })!;
check("undo restores exact prior + label", u1.snapshot.n === 1 && u1.label === "Delete cabinet B");
const u2 = undoHistory(u1.stacks, u1.snapshot)!;
check("second undo goes further back", u2.snapshot.n === 0 && u2.stacks.past.length === 0 && u2.stacks.future.length === 2);
const r1 = redoHistory(u2.stacks, u2.snapshot)!;
check("redo reapplies", r1.snapshot.n === 1 && r1.label === "Add cabinet A");
const r2 = redoHistory(r1.stacks, r1.snapshot)!;
check("second redo reapplies", r2.snapshot.n === 2 && r2.stacks.future.length === 0);

// New action after undo clears the redo branch.
const branched = recordHistory(u1.stacks, u1.snapshot, "Move cabinet C");
check("new action clears redo", branched.future.length === 0 && branched.past.length === 2);

// Limit >= 50.
let big: HistoryStacks<S> = emptyHistory();
for (let i = 0; i < 200; i++) big = recordHistory(big, { n: i }, `step ${i}`);
check(`limit is ${HISTORY_LIMIT} (>=50)`, HISTORY_LIMIT >= 50 && big.past.length === HISTORY_LIMIT);
check("oldest entries dropped, newest kept", big.past[big.past.length - 1]!.snapshot.n === 199);

// Undo all the way down a long stack, then redo all the way up.
let cur: S = { n: 200 };
let walk = big;
for (let i = 0; i < HISTORY_LIMIT; i++) {
  const step = undoHistory(walk, cur)!;
  walk = step.stacks;
  cur = step.snapshot;
}
check("undo x60 lands on n=140", cur.n === 140 && walk.past.length === 0 && walk.future.length === HISTORY_LIMIT);
for (let i = 0; i < HISTORY_LIMIT; i++) {
  const step = redoHistory(walk, cur)!;
  walk = step.stacks;
  cur = step.snapshot;
}
check("redo x60 returns to n=200", cur.n === 200 && walk.future.length === 0);

/* ---------- no-op signature (autosave / rebuild / selection) ---------- */

const baseSnap = {
  settings: { activeMethodId: "method-mohammad-qarnawi", bodyThk: 17 },
  cabinets: [{ id: "a", name: "Base 600", width: 600, height: 870, depth: 576 }],
  project: {
    name: "rahat-master",
    cabinetRuns: [{ id: "run-a1", name: "A1" }],
    cncState: { selectedPartKeys: [], workflowMode: "nesting", lockedPlacements: {} },
    drawingImport: {
      activePageId: "p1",
      activeCabinetId: "d1",
      pages: [{ id: "p1" }],
      cabinets: [{ id: "d1", selected: true, sourceRefs: [] }],
    },
    room: { roomColorMode: "finish", showroomLighting: "warm" },
  },
  selectedId: "a",
};
const rebuild = JSON.parse(JSON.stringify(baseSnap));
check("identical rebuild = same signature (no entry)", projectHistorySignature(baseSnap) === projectHistorySignature(rebuild));

const selectionOnly = JSON.parse(JSON.stringify(baseSnap));
selectionOnly.selectedId = null;
selectionOnly.project.cncState.selectedPartKeys = ["x", "y"];
selectionOnly.project.cncState.workflowMode = "ptp";
selectionOnly.project.drawingImport.activePageId = "p2";
selectionOnly.project.drawingImport.cabinets[0].selected = false;
selectionOnly.project.room.roomColorMode = "category";
check(
  "selection/view-only change = same signature (no entry)",
  projectHistorySignature(baseSnap) === projectHistorySignature(selectionOnly),
);

const realChange = JSON.parse(JSON.stringify(baseSnap));
realChange.cabinets[0].width = 900;
check("real cabinet change differs", projectHistorySignature(baseSnap) !== projectHistorySignature(realChange));
check("snapshotsEqual deep", snapshotsEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }) && !snapshotsEqual({ a: 1 }, { a: 2 }));

/* ---------- shortcut guard ---------- */

const key = (partial: Record<string, unknown>) => undoRedoActionForKey({ key: "z", ctrlKey: true, ...partial } as never);
check("Ctrl+Z = undo", key({}) === "undo");
check("Cmd+Z = undo", undoRedoActionForKey({ key: "z", metaKey: true }) === "undo");
check("Ctrl+Shift+Z = redo", key({ key: "Z", shiftKey: true }) === "redo");
check("Ctrl+Y = redo", key({ key: "y" }) === "redo");
check("plain Z ignored", undoRedoActionForKey({ key: "z" }) === null);
check("Alt+Ctrl+Z ignored", key({ altKey: true }) === null);
check("already-handled event ignored", key({ defaultPrevented: true }) === null);
check("other Ctrl keys ignored", key({ key: "s" }) === null);

const el = (tagName: string, extra: Record<string, unknown> = {}) => ({ tagName, ...extra });
check("text input: native undo wins", key({ target: el("INPUT", { type: "text" }) }) === null);
check("number input: native undo wins", key({ target: el("INPUT", { type: "number" }) }) === null);
check("textarea: native undo wins", key({ target: el("TEXTAREA") }) === null);
check("select: native wins", key({ target: el("SELECT") }) === null);
check("contenteditable: native undo wins", key({ target: el("DIV", { isContentEditable: true }) }) === null);
check(
  "nested in contenteditable: native undo wins",
  key({ target: el("SPAN", { closest: () => ({}) }) }) === null,
);
check("checkbox: global undo applies", key({ target: el("INPUT", { type: "checkbox" }) }) === "undo");
check("range slider: global undo applies", key({ target: el("INPUT", { type: "range" }) }) === "undo");
check("canvas/body: global undo applies", key({ target: el("CANVAS") }) === "undo" && key({ target: null }) === "undo");
check("isEditableEventTarget null-safe", isEditableEventTarget(null) === false && isEditableEventTarget(undefined) === false);

/* ---------- action naming ---------- */

const cab = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  width: 600,
  height: 870,
  depth: 576,
  plan: { x: 0, z: 0, rotDeg: 0 },
  ...extra,
});
const snap = (partial: Partial<ProjectSnapshotLike>): ProjectSnapshotLike => ({
  cabinets: [],
  project: { name: "rahat-master", cabinetRuns: [], miterAssemblies: [] },
  settings: { activeMethodId: "method-mohammad-qarnawi" },
  ...partial,
});

check(
  "label: add cabinet",
  deriveProjectHistoryChange(snap({}), snap({ cabinets: [cab("a", "Base 600")] })).label === "Add cabinet Base 600",
);
check(
  "label: duplicate cabinet",
  deriveProjectHistoryChange(
    snap({ cabinets: [cab("a", "Base 600")] }),
    snap({ cabinets: [cab("a", "Base 600"), cab("b", "Base 600 Copy")] }),
  ).label === "Duplicate cabinet Base 600 Copy",
);
check(
  "label: delete cabinet",
  deriveProjectHistoryChange(snap({ cabinets: [cab("a", "Sink 900")] }), snap({})).label === "Delete cabinet Sink 900",
);
const moved = deriveProjectHistoryChange(
  snap({ cabinets: [cab("a", "Base 600")] }),
  snap({ cabinets: [cab("a", "Base 600", { plan: { x: 500, z: 0, rotDeg: 90 } })] }),
);
check("label+key: move/rotate coalesces per cabinet", moved.label === "Move Base 600" && moved.coalesceKey === "move-cabinet:a");
const resized = deriveProjectHistoryChange(
  snap({ cabinets: [cab("a", "Base 600")] }),
  snap({ cabinets: [cab("a", "Base 600", { width: 900 })] }),
);
check("label: resize", resized.label === "Resize Base 600" && resized.coalesceKey === "edit-cabinet:a");
check(
  "label: generate from drawing",
  deriveProjectHistoryChange(
    snap({ project: { name: "x", drawingImport: { pages: [{}], cabinets: [{}] } } }),
    snap({
      cabinets: [cab("g1", "A2-1", { drawingRef: { importId: "imp-1" } })],
      project: { name: "x", drawingImport: { pages: [{}], cabinets: [{}] } },
    }),
  ).label === "Generate 1 cabinet from drawing",
);
check(
  "label: generate BUILD LAYERS",
  deriveProjectHistoryChange(
    snap({}),
    snap({ cabinets: [cab("l1", "Bottom 60", { drawingRef: { importId: "layer-builder" } })] }),
  ).label.includes("BUILD LAYERS"),
);
check(
  "label: create assembly",
  deriveProjectHistoryChange(
    snap({}),
    snap({ project: { name: "x", cabinetRuns: [{ id: "r1", name: "A2 Window Wall" }] } }),
  ).label === "Create assembly A2 Window Wall",
);
check(
  "label: delete assembly",
  deriveProjectHistoryChange(
    snap({ project: { name: "x", cabinetRuns: [{ id: "r1", name: "Island" }] } }),
    snap({ project: { name: "x", cabinetRuns: [] } }),
  ).label === "Delete assembly Island",
);
check(
  "label: edit assembly (move cabinet in grid)",
  deriveProjectHistoryChange(
    snap({ project: { name: "x", cabinetRuns: [{ id: "r1", name: "A1", gridCells: [] } as never] } }),
    snap({ project: { name: "x", cabinetRuns: [{ id: "r1", name: "A1", gridCells: [{ cabinetId: "a" }] } as never] } }),
  ).label === "Edit assembly A1",
);
check(
  "label: method change",
  deriveProjectHistoryChange(snap({}), snap({ settings: { activeMethodId: "method-izzat-abu-rayash" } })).label ===
    "Change manufacturing method",
);
check(
  "label: settings change",
  deriveProjectHistoryChange(snap({}), snap({ settings: { activeMethodId: "method-mohammad-qarnawi", bodyThk: 16.5 } as never }))
    .label === "Change settings",
);
check(
  "label: miter assembly",
  deriveProjectHistoryChange(
    snap({}),
    snap({ project: { name: "x", miterAssemblies: [{ id: "m1" }] } }),
  ).label === "Add MDF miter assembly",
);
check(
  "label: import drawing page",
  deriveProjectHistoryChange(
    snap({ project: { name: "x", drawingImport: { pages: [], cabinets: [] } } }),
    snap({ project: { name: "x", drawingImport: { pages: [{}], cabinets: [] } } }),
  ).label === "Import drawing page",
);
check(
  "label: nested part move",
  deriveProjectHistoryChange(snap({ manualSheetPlacements: {} }), snap({ manualSheetPlacements: { k: { x: 1 } } })).label ===
    "Move nested part",
);
check(
  "different actions have different coalesce keys (no merging)",
  deriveProjectHistoryChange(snap({ cabinets: [cab("a", "A")] }), snap({})).coalesceKey !==
    deriveProjectHistoryChange(snap({}), snap({ cabinets: [cab("b", "B")] })).coalesceKey,
);

/* ---------- BUILD LAYERS plan history ---------- */

const plan0: LayerPlan = emptyLayerPlan(5400, 4600);
const item = makePlanItem(plan0, 1, "doors", 600, 300, 300, {});
const plan1: LayerPlan = { ...plan0, items: [item] };
let ph = emptyLayerPlanHistory();
ph = recordLayerPlanHistory(ph, plan0, plan1, "Place doors cabinet");
check("plan: place recorded", ph.past.length === 1 && ph.past[0]!.label === "Place doors cabinet");
ph = recordLayerPlanHistory(ph, plan1, plan1, "no-op");
check("plan: no-op records nothing", ph.past.length === 1);

const plan2: LayerPlan = { ...plan1, items: plan1.items.map((i) => rotatePlanItem(plan1, i)) };
ph = recordLayerPlanHistory(ph, plan1, plan2, "Rotate cabinet front");
const plan3: LayerPlan = { ...plan2, items: [] };
ph = recordLayerPlanHistory(ph, plan2, plan3, "Delete cabinet");
check("plan: rotate+delete recorded", ph.past.length === 3);

const pu1 = undoLayerPlan(ph, plan3)!;
check("plan undo delete restores item", pu1.plan.items.length === 1 && pu1.label === "Delete cabinet");
const pu2 = undoLayerPlan(pu1.history, pu1.plan)!;
check("plan undo rotate restores rotation", pu2.plan.items[0]!.rotDeg === plan1.items[0]!.rotDeg);
const pr1 = redoLayerPlan(pu2.history, pu2.plan)!;
check("plan redo rotate reapplies", pr1.plan.items[0]!.rotDeg === plan2.items[0]!.rotDeg);
const pBranch = recordLayerPlanHistory(pu2.history, pu2.plan, plan3, "Delete cabinet");
check("plan: new action clears redo", pBranch.future.length === 0);

// Recorded snapshots are clones: mutating the live plan must not corrupt them.
const mutPlan: LayerPlan = { ...plan0, items: [{ ...item }] };
let mh = recordLayerPlanHistory(emptyLayerPlanHistory(), plan0, mutPlan, "Place");
mutPlan.items[0]!.xMm = 9999;
const mu = undoLayerPlan(mh, mutPlan)!;
const mr = redoLayerPlan(mu.history, mu.plan)!;
check("plan snapshots are isolated clones", mr.plan.items[0]!.xMm === 9999 && mu.plan.items.length === 0);
mh = recordLayerPlanHistory(mh, mutPlan, plan0, "Delete cabinet");
mutPlan.items.length = 0;
check("plan history survives live-plan mutation", undoLayerPlan(mh, plan0)!.plan.items.length === 1);

/* ---------- wiring guards (source-level, like buttonAudit) ---------- */

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
const app = read("src/App.tsx");
check("App: one central history, capture-phase shortcut", app.includes("undoRedoActionForKey(e)") && app.includes('addEventListener("keydown", onKeyDown, true)'));
check("App: no room/cnc shortcut exclusion left", !app.includes('activeDocId === "room3d"'));
check(
  "App: controls passed to every main tab",
  (app.match(/undoRedo=\{undoRedoControls\}/g) ?? []).length >= 10,
  String((app.match(/undoRedo=\{undoRedoControls\}/g) ?? []).length),
);
check("App: local draft scopes bypass global undo", app.includes('[data-undo-scope="local"]'));
for (const [file, needle] of [
  ["src/components/easy/EasySpaceBuilder.tsx", 'data-undo-scope="local"'],
  ["src/components/easy/EasyGapPanels.tsx", 'data-undo-scope="local"'],
  ["src/components/CornerShapeEditorModal.tsx", 'data-undo-scope="local"'],
  ["src/tabs/AssemblyStudioTab.tsx", "UndoRedoButtons"],
  ["src/tabs/DrawingImportTab.tsx", "UndoRedoButtons"],
  ["src/tabs/ProjectTab.tsx", "UndoRedoButtons"],
  ["src/tabs/SettingsTab.tsx", "UndoRedoButtons"],
] as const) {
  check(`${file} wired`, read(file).includes(needle));
}

assert.equal(failures, 0, `${failures} projectHistory check(s) failed`);
console.log("projectHistory: all checks passed");
