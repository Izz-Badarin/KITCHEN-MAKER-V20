import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  clearSavedNesting,
  getSavedNesting,
  getSavedNestingRev,
  hydrateSavedNesting,
  saveNestingSnapshot,
  subscribeSavedNesting,
  type SavedNestingSnapshot,
} from "../src/lib/savedNesting";
import {
  applyManualPlacementsToGroups,
  applyManualSheetCutBit,
  deleteSheetToUnplacedInGroup,
  renestSingleSheetInGroup,
  type NestGroup,
} from "../src/lib/nesting";
import { filterManualPlacementsForFrozenSheets } from "../src/lib/cutSheets";
import { DEFAULT_SETTINGS } from "../src/lib/defaults";
import type { ManualSheetPlacementMap, Settings } from "../src/types";

function makeMemoryLocalStorage(opts?: { throwOnSet?: boolean }) {
  const store = new Map<string, string>();
  return {
    store,
    api: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (opts?.throwOnSet) throw new Error("QuotaExceededError");
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  };
}

function makeFixtureGroup(): NestGroup {
  const partA = {
    cabId: "cab1",
    cabName: "Base 1",
    partNumber: "1",
    name: "Left Side",
    w: 500,
    h: 700,
    material: "plywood" as const,
    matId: null,
    thickness: 18,
    qty: 1,
    holes: [],
    grooves: [],
    grain: true,
    band: { top: false, bottom: false, left: false, right: false },
  };
  const partB = {
    ...partA,
    partNumber: "2",
    name: "Right Side",
    w: 500,
    h: 700,
  };
  return {
    key: "plywood@def@18",
    material: "plywood",
    matId: null,
    thickness: 18,
    clampAxis: "X",
    partCount: 2,
    totalArea: 700_000,
    avgUtil: 0.23,
    unplaced: 0,
    unplacedParts: [],
    sheets: [
      {
        index: 0,
        key: "plywood@def@18",
        material: "plywood",
        matId: null,
        thickness: 18,
        sheetW: 2440,
        sheetH: 1220,
        usedArea: 700_000,
        util: 0.23,
        offcuts: [],
        placed: [
          { part: partA, x: 10, y: 10, w: 500, h: 700, rotated: false, instanceKey: "inst-a" },
          { part: partB, x: 520, y: 10, w: 500, h: 700, rotated: false, instanceKey: "inst-b" },
        ],
      },
    ],
  };
}

async function run() {
  const scope = `test-sync-${Date.now()}`;
  const settings: Settings = { ...DEFAULT_SETTINGS, sheetMargin: 10, partClearance: 6, bitDiameter: 4 };
  const ls = makeMemoryLocalStorage();
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { localStorage: ls.api };

  try {
    // 1. Live subscription & revision counter
    const received: Array<SavedNestingSnapshot | null> = [];
    const unsub = subscribeSavedNesting(scope, (snap) => received.push(snap));
    const rev0 = getSavedNestingRev(scope);
    const snap1: SavedNestingSnapshot = {
      groups: [makeFixtureGroup()],
      partsSig: "orig-parts-sig",
      settingsSig: "orig-settings-sig",
      matKey: "all",
      skipNestSig: "orig-skip-sig",
      savedAt: 1000,
    };
    const res1 = saveNestingSnapshot(scope, snap1);
    assert.equal(res1.persisted, true, "snapshot should persist to localStorage");
    assert.equal(getSavedNestingRev(scope), rev0 + 1, "save must bump mutationRev");
    assert.equal(received.length, 1, "subscriber should receive save notification immediately");
    assert.equal(received[0]?.partsSig, "orig-parts-sig");

    // 2. Two-way edit simulation: Sheet Prep changes bit on Sheet #1 -> Nesting & CNC read identical snapshot
    const cur = getSavedNesting(scope)!;
    const bitRes = applyManualSheetCutBit(cur.groups[0].sheets[0], 6, settings);
    assert.equal(bitRes.ok, true, "bit change to 6mm should succeed on spacious sheet");
    const editedGroups: NestGroup[] = [
      { ...cur.groups[0], sheets: [bitRes.sheet] },
    ];
    saveNestingSnapshot(scope, {
      ...cur,
      groups: editedGroups,
      savedAt: 2000,
    });
    assert.equal(received.length, 2, "subscriber should receive Sheet Prep bit edit immediately");
    assert.equal(getSavedNesting(scope)?.groups[0].sheets[0].recommendedCutBitMm, 6, "Nesting/CNC must see Ø6mm");
    assert.equal(getSavedNesting(scope)?.partsSig, "orig-parts-sig", "original partsSig must stay preserved");
    assert.equal(getSavedNesting(scope)?.settingsSig, "orig-settings-sig", "original settingsSig must stay preserved");
    assert.equal(getSavedNesting(scope)?.skipNestSig, "orig-skip-sig", "original skipNestSig must stay preserved");

    // 3. Single-sheet re-nest & delete-to-unplaced preserve snapshot signature & notify live subscribers
    const renestRes = renestSingleSheetInGroup(getSavedNesting(scope)!.groups[0], 0, settings, 1);
    saveNestingSnapshot(scope, {
      ...getSavedNesting(scope)!,
      groups: [renestRes.group],
      savedAt: 3000,
    });
    assert.equal(received.length, 3);
    assert.equal(getSavedNesting(scope)?.partsSig, "orig-parts-sig");

    const delRes = deleteSheetToUnplacedInGroup(getSavedNesting(scope)!.groups[0], 0);
    assert.equal(delRes.returnedCount, 2);
    saveNestingSnapshot(scope, {
      ...getSavedNesting(scope)!,
      groups: [delRes.group],
      savedAt: 4000,
    });
    assert.equal(getSavedNesting(scope)?.groups[0].sheets.length, 0);
    assert.equal(getSavedNesting(scope)?.groups[0].unplacedParts.length, 2);

    // 4. Unsubscribe stops notifications
    unsub();
    saveNestingSnapshot(scope, snap1);
    assert.equal(received.length, 4, "unsubscribed listener must not fire");

    // 5. hydrateSavedNesting returns in-memory snapshot immediately without clobbering newer edits
    const hydrated = await hydrateSavedNesting(scope);
    assert.equal(hydrated?.savedAt, 1000);

    // 6. Quota error removes older stale localStorage entry so sync reads cannot return stale sheets
    const failingLs = makeMemoryLocalStorage({ throwOnSet: true });
    failingLs.store.set(`ccd_saved_nesting_v1::${scope}`, JSON.stringify(snap1));
    (globalThis as { window?: unknown }).window = { localStorage: failingLs.api };
    const snapNew: SavedNestingSnapshot = { ...snap1, savedAt: 9999 };
    saveNestingSnapshot(scope, snapNew);
    assert.equal(
      failingLs.store.get(`ccd_saved_nesting_v1::${scope}`),
      undefined,
      "stale localStorage entry must be removed on quota error",
    );
    assert.equal(getSavedNesting(scope)?.savedAt, 9999, "memory cache keeps latest snapshot");

    // Restore working localStorage & clear
    (globalThis as { window?: unknown }).window = { localStorage: ls.api };
    clearSavedNesting(scope);
    assert.equal(getSavedNesting(scope), null);

    // 7. Identical frozen-sheet manual placement filter across Sheet Prep, Nesting, and CNC Output
    const baseGroups = [makeFixtureGroup()];
    const manual: ManualSheetPlacementMap = {
      "inst-a": { sheetIndex: 0, x: 100, y: 200, rotated: false },
      "inst-b": { sheetIndex: 0, x: 700, y: 200, rotated: false },
    };
    const frozen = [
      {
        sheetKey: "plywood@def@18#0",
        groupKey: "plywood@def@18",
        sheetIndex: 0,
        material: "plywood" as const,
        matId: null,
        thickness: 18,
        frozenAt: 1,
        label: "Sheet 1",
        sheetW: 2440,
        sheetH: 1220,
        usedArea: 700_000,
        util: 0.23,
        offcuts: [],
        parts: [
          {
            instanceKey: "inst-a",
            part: baseGroups[0].sheets[0].placed[0].part,
            x: 10,
            y: 10,
            w: 500,
            h: 700,
            rotated: false,
            signature: "sig-a",
          },
        ],
      },
    ];
    const filtered = filterManualPlacementsForFrozenSheets(manual, frozen);
    assert.equal("inst-a" in filtered, false, "frozen part override must be filtered identically");
    assert.equal("inst-b" in filtered, true, "uncut part override must remain");
    const applied = applyManualPlacementsToGroups(baseGroups, filtered, settings);
    assert.equal(applied[0].sheets[0].placed[0].x, 10);
    assert.equal(applied[0].sheets[0].placed[1].x, 700);

    // 8. Source-level guards: NO auto re-nest or auto-wipe of manual placements in NestingTab / CncTab
    const root = process.cwd();
    const nestingSrc = fs.readFileSync(path.join(root, "src/tabs/NestingTab.tsx"), "utf8");
    const cncSrc = fs.readFileSync(path.join(root, "src/tabs/CncTab.tsx"), "utf8");
    const clampSrc = fs.readFileSync(path.join(root, "src/tabs/ClampHolesTab.tsx"), "utf8");
    const appSrc = fs.readFileSync(path.join(root, "src/App.tsx"), "utf8");
    const fbSrc = fs.readFileSync(path.join(root, "src/lib/firebase.ts"), "utf8");

    assert.equal(
      /setTimeout\(\(\)\s*=>\s*start\(/.test(nestingSrc),
      false,
      "NestingTab must not auto-start nesting on a timer",
    );
    assert.equal(
      /if\s*\(partsChanged\s*&&\s*!hasFrozenOrStaged/.test(nestingSrc),
      false,
      "NestingTab must not auto-wipe manual placements when parts change",
    );
    assert.equal(
      nestingSrc.includes("subscribeSavedNesting("),
      true,
      "NestingTab must subscribe to live savedNesting updates",
    );
    assert.equal(
      cncSrc.includes("subscribeSavedNesting("),
      true,
      "CncTab must subscribe to live savedNesting updates",
    );
    assert.equal(
      /if\s*\(!isExplicitRenest\)\s*\{\s*lastAutoSigRef\.current\s*=\s*currentCncNestSig;\s*return;\s*\}/.test(cncSrc),
      true,
      "CncTab must only run nesting when user explicitly triggers re-nest",
    );
    assert.equal(
      clampSrc.includes("subscribeSavedNesting("),
      true,
      "ClampHolesTab must subscribe to live savedNesting updates",
    );
    assert.equal(
      clampSrc.includes("filterManualPlacementsForFrozenSheets("),
      true,
      "ClampHolesTab must apply the same frozen-sheet placement filter as Nesting and CNC",
    );
    assert.equal(
      clampSrc.includes("Layout out of date"),
      true,
      "ClampHolesTab must show an outdated banner when parts or settings change",
    );
    assert.equal(
      appSrc.includes("savedNestingJson") && fbSrc.includes("MAX_CLOUD_SAVED_NESTING_BYTES"),
      true,
      "Cloud Save/Load must preserve savedNestingJson with safe size guard",
    );
    assert.equal(
      /if\s*\(methodRes\.changed\s*\|\|\s*cabsChanged\)\s*\{\s*clearSavedNesting/.test(appSrc),
      false,
      "App reload must not silently wipe saved nesting on migrations",
    );
    assert.equal(
      /autoMarginHealRef\.current\s*=\s*key;[\s\S]{0,400}setRunId\(/.test(cncSrc),
      false,
      "CncTab auto-margin heal must not trigger an automatic re-nest",
    );
    assert.equal(
      /\},\s*\[savedNestingScope,\s*savedSnap\]\);/.test(cncSrc),
      false,
      "CncTab live savedNesting subscription must not re-subscribe on every savedSnap change",
    );
    assert.equal(
      clampSrc.includes("const ov = safeManualPlacements[key];"),
      true,
      "ClampHolesTab unplacedItems must apply frozen-sheet placement filter",
    );
    assert.equal(
      nestingSrc.includes("const hasOtherGroups = updated.some((g) => g.key !== targetGroupKey);"),
      true,
      "NestingTab single-material re-nest must preserve snapshot signature when other groups remain",
    );

    console.log(
      "PASS sheet-prep-sync: live subscription, mutationRev, quota cleanup, bit/renest/delete sync, signature preservation, frozen filter parity, no auto re-nest guards, and cloud persistence",
    );
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }
}

void run();
