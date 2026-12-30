import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EASY_STRINGS, t } from "../src/lib/easyI18n";
import { emptyHistory, recordHistory, undoHistory, redoHistory } from "../src/lib/projectHistory";

let failures = 0;
const check = (label: string, ok: boolean) => {
  console.log((ok ? "  PASS  " : "  FAIL  ") + label);
  if (!ok) failures++;
};

const ws = readFileSync("src/components/EasyModeWorkspace.tsx", "utf8");
const gap = readFileSync("src/components/easy/EasyGapPanels.tsx", "utf8");
const all = ws + gap;

/* Khazana order + opening */
check("opens on Room step", ws.includes('useState<StepId>("room")'));
const groups = ws.slice(ws.indexOf("const stepGroups"));
check("steps order room/units/quote/manufacturing",
  groups.indexOf('"step.room"') < groups.indexOf('"step.units"') &&
  groups.indexOf('"step.units"') < groups.indexOf('"step.quote"') &&
  groups.indexOf('"step.quote"') < groups.indexOf('"step.manufacturing"'));
check("Arabic steps", t("ar", "step.room") === "الغرفة" && t("ar", "step.units") === "الوحدات");
check("project tabs + new project", ws.includes("audit.projectTabs") && ws.includes("audit.newProject"));
check("labelled undo/redo buttons", ws.includes('T("app.undo")') && ws.includes('T("app.redo")') && ws.includes("canUndo") && ws.includes("canRedo"));
check("settings button + modal sections", ws.includes("audit.settings") && ws.includes("audit.settingsBoards") && ws.includes("audit.settingsDrilling"));

/* Room */
for (const k of ["audit.createRoom","audit.straightWalls","audit.drawRoom","audit.importPlan",
  "audit.doorSingle","audit.doorDouble","audit.doorGlass","audit.doorSliding","audit.doorPocket",
  "audit.doorFolding","audit.doorOpening","audit.doorExternalSliding","audit.winHinged","audit.winSliding",
  "audit.winFixed","audit.winTopHung","audit.decorSlats","audit.decorPanels","audit.decorAc",
  "audit.decorMirror","audit.decorCurtains","audit.decorSockets","audit.hideFrontWall","audit.beam"] as const) {
  check(`room label ${k} Arabic+used`, /[\u0600-\u06FF]/.test(EASY_STRINGS.ar[k]) && ws.includes(k));
}
check("opening edit pos/size/sill", ws.includes("patchOpening") && ws.includes("audit.sillCm"));

/* Units toolbar */
for (const k of ["audit.hideUnit","audit.move","audit.rotate","audit.repeat","audit.mirror","audit.replace","audit.copy","audit.paste"] as const) {
  check(`toolbar ${k}`, ws.includes(k));
}
check("library search all groups", ws.includes("flatMap((g) => easyUnitsInGroup"));
check("categories list", ws.includes("audit.catWardrobe") && ws.includes("audit.catMyUnits"));
check("multi-select shift", ws.includes("multiIds") && ws.includes("shiftKey"));

/* Quote / manufacturing safety */
check("one quote (no duplicate preview total)", !ws.includes('T("quote.preview")') && ws.includes("audit.oneQuote"));
check("CNC blocked disables DXF/OBJ/pack",
  (ws.match(/disabled=\{blockedCabs\.length > 0\}/g) ?? []).length >= 3);
check("easy state in project for undo", ws.includes("easyState") && ws.includes("onSetProject"));

/* Undo/redo sequence: every Easy action type as snapshot */
type S = { cabinets: string[]; room: number; quote: number; branding: string };
let h = emptyHistory<S>();
let cur: S = { cabinets: [], room: 400, quote: 0, branding: "A" };
const act = (label: string, next: S) => { h = recordHistory(h, cur, label); cur = next; };
act("room edit", { ...cur, room: 500 });
act("generate", { ...cur, cabinets: ["a", "b"] });
act("swap", { ...cur, cabinets: ["b", "a"] });
act("delete", { ...cur, cabinets: ["b"] });
act("quote custom", { ...cur, quote: 100 });
act("branding", { ...cur, branding: "B" });
check("undo branding", (() => { const r = undoHistory(h, cur); if (!r) return false; h = r.stacks; cur = r.snapshot; return cur.branding === "A"; })());
check("undo quote", (() => { const r = undoHistory(h, cur); if (!r) return false; h = r.stacks; cur = r.snapshot; return cur.quote === 0; })());
check("redo quote", (() => { const r = redoHistory(h, cur); if (!r) return false; h = r.stacks; cur = r.snapshot; return cur.quote === 100; })());
act("new action clears redo", { ...cur, room: 600 });
check("redo cleared", h.future.length === 0);
check("undo all the way", (() => {
  let r = undoHistory(h, cur);
  while (r) { h = r.stacks; cur = r.snapshot; r = undoHistory(h, cur); }
  return cur.room === 400 && cur.cabinets.length === 0;
})());

assert.equal(failures, 0, `${failures} failures`);
console.log("easyKhazanaAudit ALL PASS");
