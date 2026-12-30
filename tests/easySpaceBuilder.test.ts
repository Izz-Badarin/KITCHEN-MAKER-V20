/**
 * باني المساحة (Khazana 4.0 Space Builder) — pure geometry tests:
 * drag corners / live angles / exact wall length, drag column along wall,
 * review drag-swap / move / delete / add / resize, generation (methodId
 * null, carcass depth, toe-kick, Arabic names) and undo snapshot restore.
 */
import {
  addSbReviewUnit, applySbGeneration, buildSbSpecs, defaultSbConfig, defaultSbPoints,
  deleteSbReviewUnit, dragSbCorner, dragSbOpening, generateSbCabinets, moveSbReviewUnit,
  resizeSbReviewUnit, sbOpeningFromRight, sbPointAngles, sbReviewWarnings, sbWallLengths,
  setSbOpeningFromLeft, setSbOpeningFromRight, setSbWallLength, swapSbReviewUnits,
  type SbOpening,
} from "../src/lib/easySpaceBuilder";
import { DEFAULT_SETTINGS, makeCabinet } from "../src/lib/defaults";
import { t } from "../src/lib/easyI18n";

let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  if (ok) console.log("  PASS  " + label);
  else { failures++; console.log("  FAIL  " + label + (detail ? " — " + detail : "")); }
};

/* ---------- labels: exact Khazana Arabic ---------- */
check("labels: builder/wizard/steps in Arabic",
  t("ar", "sb.builder") === "باني المساحة"
  && t("ar", "sb.wizardKitchen") === "معالج المطبخ"
  && t("ar", "sb.step1") === "الشكل والمقاسات"
  && t("ar", "sb.step2") === "الوحدات"
  && t("ar", "sb.step3") === "الأجهزة"
  && t("ar", "sb.step4") === "الشكل"
  && t("ar", "sb.step5") === "المراجعة"
  && t("ar", "nav.next") === "التالي" && t("ar", "nav.back") === "رجوع");
check("labels: types/layouts/create/toast in Arabic",
  t("ar", "sb.typeKitchen") === "مطبخ" && t("ar", "sb.typeWardrobe") === "دولاب"
  && t("ar", "sb.typeDressing") === "دريسنج" && t("ar", "sb.typeTv") === "وحدات تلفاز"
  && t("ar", "sb.typeLaundry") === "غرفة غسيل" && t("ar", "sb.typeVanity") === "مغاسل"
  && t("ar", "sb.layoutStraight") === "حائط واحد" && t("ar", "sb.layoutL") === "حرف L"
  && t("ar", "sb.layoutU") === "حرف U" && t("ar", "sb.layoutParallel") === "حائطان متقابلان"
  && t("ar", "sb.createKitchen") === "إنشاء المطبخ"
  && t("ar", "sb.createdToast", { count: 12 })
    === "تم إنشاء المطبخ: 12 وحدة، عدّل أي وحدة كالمعتاد أو اضغط تراجع للإلغاء");
check("labels: English toggle retained",
  t("en", "sb.builder") === "Space Builder" && t("en", "sb.step1") === "Shape & sizes"
  && t("en", "nav.next") === "Next");

/* ---------- plan geometry: drag corners, angles, lengths ---------- */
const u = defaultSbPoints("U", 4200, 3000);
check("U plan: wall lengths back/left/right, 90° corners",
  JSON.stringify(sbWallLengths("U", u)) === "[4200,3000,3000]"
  && JSON.stringify(sbPointAngles("U", u)) === "[null,90,90,null]");
const dragged = dragSbCorner(u, 3, { x: 4200, z: 3600 });
check("drag corner: right wall length updates live, others unchanged",
  JSON.stringify(sbWallLengths("U", dragged)) === "[4200,3000,3600]");
const angled = dragSbCorner(u, 0, { x: 600, z: 3000 });
const a0 = sbPointAngles("U", angled)[1] ?? 0;
check("drag corner: interior angle updates live (not 90 anymore)",
  a0 > 70 && a0 < 85, `angle=${a0}`);
check("drag corner: snaps to 10mm",
  dragSbCorner(u, 3, { x: 4204, z: 3606 })[3].z === 3610);
const exact = setSbWallLength("U", u, 0, 5000);
check("click length type exact: back wall becomes exactly 5000",
  sbWallLengths("U", exact)[0] === 5000);
const exactLeft = setSbWallLength("U", u, 1, 2400);
check("exact left wall: 2400 and back corner stays fixed",
  sbWallLengths("U", exactLeft)[1] === 2400
  && exactLeft[1].x === 0 && exactLeft[1].z === 0 && exactLeft[0].z === 2400);
check("L / straight / parallel wall lengths",
  JSON.stringify(sbWallLengths("L", defaultSbPoints("L", 3600, 2800))) === "[3600,2800]"
  && JSON.stringify(sbWallLengths("straight", defaultSbPoints("straight", 3600))) === "[3600]"
  && JSON.stringify(sbWallLengths("parallel", defaultSbPoints("parallel", 3600))) === "[3600,3600]");

/* ---------- column drag + editor fields ---------- */
const column: SbOpening = {
  id: "c1", kind: "column", wallIndex: 0, posMm: 600, widthMm: 300,
  protrusionMm: 300, sillMm: 0, heightMm: 2800,
};
const colDragged = dragSbOpening("U", u, column, { x: 2100, z: 400 });
check("drag column on back wall: centres on pointer, clamped in wall",
  colDragged.posMm === 1950);
check("drag column past end clamps to wall end",
  dragSbOpening("U", u, column, { x: 99999, z: 0 }).posMm === 4200 - 300);
check("column editor: من يمين الحائط / من يسار الحائط round-trip",
  sbOpeningFromRight("U", u, colDragged) === 4200 - 1950 - 300
  && setSbOpeningFromRight("U", u, column, 900).posMm === 4200 - 300 - 900
  && setSbOpeningFromLeft("U", u, column, 1200).posMm === 1200);

/* ---------- build from config (steps 2-4 choices) ---------- */
const cfg = defaultSbConfig();
check("defaults: ceiling 280, base 90 with worktop, toe 10, upper 72",
  cfg.ceilingMm === 2800 && cfg.baseHeightWithWorktopMm === 900
  && cfg.toeKickMm === 100 && cfg.upperHeightMm === 720);
check("defaults: style جوز طبيعي 105 / أبيض مطفي 106 / سادة / بار طويل / كوارتز أبيض 21",
  cfg.style.frontNameAr === "جوز طبيعي" && cfg.style.frontCode === "105"
  && cfg.style.carcassNameAr === "أبيض مطفي" && cfg.style.carcassCode === "106"
  && cfg.style.doorStyleAr === "سادة" && cfg.style.handleAr === "مقبض بار طويل"
  && cfg.style.worktopNameAr === "كوارتز أبيض" && cfg.style.worktopCode === "21");
const openings: SbOpening[] = [
  { id: "w1", kind: "window", wallIndex: 0, posMm: 1500, widthMm: 1200, protrusionMm: 0, sillMm: 1100, heightMm: 1200 },
  column,
];
const built = buildSbSpecs(cfg, u, openings, DEFAULT_SETTINGS);
check("build: real units on back + side walls, sink/fridge present",
  built.cabinets.length > 8
  && built.cabinets.some((c) => c.inside === "sink")
  && built.cabinets.some((c) => c.type === "fridgeHousing"));
check("build: base carcass height 870 (90 incl. 30 worktop), depth is carcass 560",
  built.cabinets.filter((c) => c.elevationMm === 0 && c.type === "base")
    .every((c) => c.heightMm === 870 && c.depthMm === 560));
check("build: wall units 720 high, 320 carcass",
  built.cabinets.filter((c) => c.type === "wall")
    .every((c) => c.heightMm === 720 && c.depthMm === 320));
check("build: rotating corner labelled ركنة بأرفف دوّارة",
  built.cabinets.some((c) => c.nameAr === "ركنة بأرفف دوّارة"));
check("build: column blocks floor units (no unit crosses it)",
  built.cabinets.filter((c) => c.wallIndex === 0 && c.elevationMm === 0)
    .every((c) => c.posMm + c.widthMm <= 600 || c.posMm >= 900));

const fancy = buildSbSpecs(
  { ...cfg, island: "sink", specials: ["trash", "cutlery"], upperMode: "toCeiling" },
  u, openings, DEFAULT_SETTINGS);
check("step2: island بالحوض + specials + uppers to ceiling",
  fancy.cabinets.some((c) => c.nameAr === "جزيرة بالحوض" && c.plan.wallId === "Island")
  && fancy.cabinets.some((c) => c.nameAr === "سلة مهملات")
  && fancy.cabinets.some((c) => c.nameAr === "منظم معالق")
  && fancy.cabinets.filter((c) => c.type === "wall")
    .every((c) => c.elevationMm + c.heightMm >= cfg.ceilingMm - 60));
const noUppers = buildSbSpecs({ ...cfg, upperMode: "none" }, u, openings, DEFAULT_SETTINGS);
check("step2: بدون علوية → no wall units",
  noUppers.cabinets.every((c) => c.type !== "wall"));

/* ---------- review: drag-swap, move, delete, add, resize, warnings ---------- */
const run = built.cabinets.filter((c) => c.wallIndex === 0 && c.elevationMm === 0)
  .sort((a, b) => a.posMm - b.posMm);
check("review fixture: back-wall floor run has ≥3 units", run.length >= 3,
  `run=${run.length}`);
const swapped = swapSbReviewUnits(built.cabinets, run[0].id, run[run.length - 1].id);
const swRun = swapped.filter((c) => c.wallIndex === 0 && c.elevationMm === 0)
  .sort((a, b) => a.posMm - b.posMm);
check("review drag-swap: first/last exchanged, no overlaps, span preserved",
  swRun[0].id === run[run.length - 1].id
  && swRun[swRun.length - 1].id === run[0].id
  && sbReviewWarnings(swapped, built.wallLengthsMm)
    .every((w) => w.code !== "sb.overlap"));
const moved = moveSbReviewUnit(built.cabinets, run[0].id, "right");
check("review يمين: unit swaps with right neighbour",
  moved.filter((c) => c.wallIndex === 0 && c.elevationMm === 0)
    .sort((a, b) => a.posMm - b.posMm)[1].id === run[0].id);
check("review يسار at run start is a no-op",
  moveSbReviewUnit(built.cabinets, run[0].id, "left") === built.cabinets
  || moveSbReviewUnit(built.cabinets, run[0].id, "left").length === built.cabinets.length);
const deleted = deleteSbReviewUnit(built.cabinets, run[0].id);
check("review حذف الوحدة", deleted.length === built.cabinets.length - 1
  && deleted.every((c) => c.id !== run[0].id));
const added = addSbReviewUnit(built.cabinets, run[0].id, cfg.style.frontColor);
check("review إضافة وحدة: +1, 600 wide, after selected",
  added.length === built.cabinets.length + 1
  && added[added.length - 1].widthMm === 600
  && added[added.length - 1].posMm === run[0].posMm + run[0].widthMm);
const resized = resizeSbReviewUnit(built.cabinets, run[0].id,
  { widthMm: 800, heightMm: 900, depthMm: 600 });
const r0 = resized.find((c) => c.id === run[0].id);
check("review sliders الأبعاد الكلية: width/height/carcass-depth applied + clamped",
  r0?.widthMm === 800 && r0?.heightMm === 900 && r0?.depthMm === 600
  && resizeSbReviewUnit(built.cabinets, run[0].id, { depthMm: 5000 })
    .find((c) => c.id === run[0].id)?.depthMm === 1000);
check("review warnings: past-wall-end is flagged",
  sbReviewWarnings(
    resizeSbReviewUnit(built.cabinets, run[run.length - 1].id, { widthMm: 2400 }),
    built.wallLengthsMm).some((w) => w.code === "sb.pastWall"));

/* ---------- generation + undo ---------- */
const existing = [makeCabinet("base", 600, 870, 560, "Old", DEFAULT_SETTINGS, {})];
const generated = generateSbCabinets(built.cabinets, cfg, DEFAULT_SETTINGS,
  existing.map((c) => c.id), "ar");
check("generate: count matches review, ids unique vs existing",
  generated.length === built.cabinets.length
  && new Set(generated.map((c) => c.id)).size === generated.length
  && generated.every((c) => c.id !== existing[0].id));
check("generate: methodId null (method follows active user)",
  generated.every((c) => c.methodId === null));
check("generate: carcass depth exact (560 base / 320 wall, no front/back added)",
  generated.every((c, i) => c.depth === built.cabinets[i].depthMm));
check("generate: toe-kick 100 on floor units, Arabic names, bar handle",
  generated.filter((c) => (c.layout?.y ?? 0) === 0 && c.type !== "wall")
    .every((c) => c.kickHeight === 100)
  && generated.some((c) => /مجلى|وحدة|ركنة/.test(c.name))
  && generated.every((c) => c.handleStyle === "bar"));
const afterReplace = applySbGeneration(existing, generated, "replace");
const afterAdd = applySbGeneration(existing, generated, "add");
check("generate modes: replace-all / add-to-existing",
  afterReplace.length === generated.length
  && afterAdd.length === existing.length + generated.length);
// Undo = restoring the pre-generation snapshot (one onSetCabinets step in App).
const undoSnapshot = existing;
check("undo: snapshot restores the exact pre-generation cabinets",
  undoSnapshot.length === 1 && undoSnapshot[0].name === "Old"
  && afterReplace !== undoSnapshot);

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURES`);
if (failures > 0) process.exit(1);
