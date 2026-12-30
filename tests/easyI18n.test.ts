import assert from "node:assert/strict";
import { EASY_KEYS, EASY_STRINGS, dir, t, type EasyKey } from "../src/lib/easyI18n";

let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  if (ok) console.log("  PASS  " + label);
  else { failures++; console.log("  FAIL  " + label + (detail ? " — " + detail : "")); }
};

const enKeys = Object.keys(EASY_STRINGS.en).sort();
const arKeys = Object.keys(EASY_STRINGS.ar).sort();
const ARABIC = /[\u0600-\u06FF]/;
const placeholders = (s: string) =>
  [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

/* ---------- size & parity ---------- */

check("at least 180 keys", enKeys.length >= 180, `got ${enKeys.length}`);
check("en/ar identical key sets (parity)",
  JSON.stringify(enKeys) === JSON.stringify(arKeys),
  `en-only: ${enKeys.filter((k) => !arKeys.includes(k)).join(",")} ` +
  `ar-only: ${arKeys.filter((k) => !enKeys.includes(k)).join(",")}`);
check("EASY_KEYS matches dictionary, no duplicates",
  EASY_KEYS.length === enKeys.length && new Set(EASY_KEYS).size === EASY_KEYS.length &&
  EASY_KEYS.every((k) => k in EASY_STRINGS.en && k in EASY_STRINGS.ar));
check("every en value non-empty",
  enKeys.every((k) => EASY_STRINGS.en[k as EasyKey].trim().length > 0),
  enKeys.filter((k) => !EASY_STRINGS.en[k as EasyKey].trim()).join(","));
check("every ar value non-empty and contains Arabic characters",
  arKeys.every((k) => {
    const v = EASY_STRINGS.ar[k as EasyKey];
    return v.trim().length > 0 && ARABIC.test(v);
  }),
  arKeys.filter((k) => !ARABIC.test(EASY_STRINGS.ar[k as EasyKey])).join(","));
check("placeholder parity en vs ar for every key",
  enKeys.every((k) =>
    placeholders(EASY_STRINGS.en[k as EasyKey]) ===
    placeholders(EASY_STRINGS.ar[k as EasyKey])),
  enKeys.filter((k) =>
    placeholders(EASY_STRINGS.en[k as EasyKey]) !==
    placeholders(EASY_STRINGS.ar[k as EasyKey])).join(","));

/* ---------- coverage: every wizard area has keys ---------- */

const REQUIRED: EasyKey[] = [
  // steps + navigation
  "step.room", "step.layout", "step.units", "step.inside", "step.materials",
  "step.render", "step.price", "step.manufacturing", "nav.back", "nav.next",
  // presets
  "preset.kitchenU", "preset.kitchenL", "preset.kitchenStraight",
  "preset.kitchenStraightIsland", "preset.island", "preset.wardrobeWall",
  "preset.tvWall", "preset.dressing", "preset.bedroom", "preset.dining",
  // unit groups
  "group.bottom", "group.tall", "group.mid", "group.top", "group.corner",
  "group.appliance", "group.tv",
  // draw unit / inspector
  "library.drawUnit", "inspector.body", "inspector.divisions",
  "inspector.doors", "inspector.handles", "inspector.curve",
  "inspector.radius", "inspector.carcassDepth",
  // unit actions
  "action.swap", "action.duplicate", "action.delete", "action.edit",
  "action.move", "action.rotate",
  // views
  "view.hideFronts", "view.openDoors", "view.openDrawers", "view.explode",
  "view.bottom", "view.top", "view.front",
  // materials
  "material.carcass", "material.fronts", "material.worktop",
  "material.accent", "material.back", "material.oak", "material.fenix",
  "material.glass", "material.stone", "material.tile",
  // room elements + hardware
  "room.walls", "room.window", "room.door", "room.column", "room.cornice",
  "room.floor", "room.ceiling", "room.filler", "room.corner",
  "room.accessories", "room.legs", "room.hinges", "room.pullOut",
  "room.lighting",
  // measurements, render, branding, quote
  "measure.title", "render.scenes", "render.clientVideo", "render.mp4",
  "brand.companyName", "brand.logo", "brand.brandColour", "quote.title",
  "quote.quotePdf",
  // manufacturing
  "make.cutList", "make.nesting", "make.cnc", "make.cncBlocked",
  "make.cncBlockedWarning", "app.save", "make.export",
  // hints + validation
  "hint.esc", "validation.title", "validation.overlap",
  "validation.unverifiedDimension",
];
check("all required wizard terms present in en + ar",
  REQUIRED.every((k) => EASY_STRINGS.en[k] && EASY_STRINGS.ar[k]),
  REQUIRED.filter((k) => !EASY_STRINGS.en[k] || !EASY_STRINGS.ar[k]).join(","));

/* ---------- workshop Arabic vocabulary ---------- */

const allAr = Object.values(EASY_STRINGS.ar).join(" ");
for (const term of [
  "غرفة", "وحدات", "تقسيمات", "أرفف", "أدراج", "أبواب", "مقابض",
  "خامات", "ألوان", "ريندر", "عرض سعر", "تصنيع", "قائمة قص",
]) {
  check(`Arabic workshop term present: ${term}`, allAr.includes(term));
}

/* ---------- dir() ---------- */

check("dir ar = rtl, en = ltr", dir("ar") === "rtl" && dir("en") === "ltr");

/* ---------- t() lookup + interpolation ---------- */

check("t returns English / Arabic strings",
  t("en", "nav.next") === "Next" && t("ar", "nav.next") === "التالي" &&
  t("en", "step.room") === "Room" && ARABIC.test(t("ar", "step.room")));
check("t interpolates vars (en + ar)",
  t("en", "nav.stepOf", { step: 3, total: 7 }) === "Step 3 of 7" &&
  t("ar", "nav.stepOf", { step: 3, total: 7 }) === "الخطوة 3 من 7" &&
  t("en", "validation.unitsCount", { count: 12 }) === "12 unit(s)" &&
  t("ar", "validation.unitsCount", { count: 12 }) === "12 وحدة");
check("t interpolates multiple + string vars",
  t("en", "validation.overlap", { name: "Sink", other: "Oven" }) ===
    "Sink overlaps Oven" &&
  t("ar", "validation.selectedUnitName", { name: "Sink" }).includes("Sink"));
check("t without vars leaves placeholders visible",
  t("en", "nav.stepOf").includes("{step}"));
check("t with missing var leaves that placeholder, fills the rest",
  t("en", "nav.stepOf", { step: 2 }) === "Step 2 of {total}");
check("t ignores extra vars",
  t("en", "nav.back", { count: 9 }) === "Back");

console.log(`\neasyI18n: ${enKeys.length} keys (en + ar)`);
assert.equal(failures, 0, `${failures} easyI18n checks failed`);
console.log("All easyI18n checks passed.");
