import assert from "node:assert/strict";
import {
  DEFAULT_SETTINGS,
  UNIVERSAL_PROFILE_ID,
  BLUM_PROFILE_ID,
  makeCabinet,
  migrateSettings,
  updateSlideHolePattern,
} from "../src/lib/defaults";
import {
  IZZAT_METHOD_ID,
  QARNAWI_METHOD_ID,
  IZZAT_KITCHEN_SLIDE_PATTERN,
  DEFAULT_KITCHEN_SLIDE_PATTERN,
  applyMethodWorkshopSettings,
  migrateManufacturingMethods,
  resolveCabinetShelfSettings,
} from "../src/lib/polyboard";
import { applyUserLinkedMethod } from "../src/lib/users";
import {
  clearCustomizedSettingsKeys,
  diffSettingsDomains,
  syncSettingsToActiveMethod,
} from "../src/lib/settingsSync";
import {
  drawerSettingsFor,
  generateCabinetParts,
  resolveSlidePatternX,
} from "../src/lib/model";
import { nestingPartsSig, nestingSettingsSig } from "../src/lib/nesting";
import type { DrawerSpec, Settings } from "../src/types";

function withMethod(base: Settings, methodId: string): Settings {
  const methods = migrateManufacturingMethods(base.manufacturingMethods);
  const target = methods.find((m) => m.id === methodId)!;
  return applyMethodWorkshopSettings(
    { ...base, manufacturingMethods: methods, activeMethodId: methodId },
    target,
  );
}

// 1. Central sync mirrors edits into active manufacturing method and survives migrateSettings + reload
{
  const start = withMethod(DEFAULT_SETTINGS, QARNAWI_METHOD_ID);
  const edited = syncSettingsToActiveMethod(start, {
    ...start,
    bodyThk: 18,
    shelfHoleCenter: 44,
    shelfHolesPerSide: 2,
    kickHeight: 100,
    slotWidth: 18.5,
    cncSimulation: { ...start.cncSimulation, grooveDepth: 6 },
    kickInNesting: false,
  });

  const active = edited.manufacturingMethods?.find((m) => m.id === QARNAWI_METHOD_ID);
  assert.ok(active?.workshopSettings, "active method workshopSettings must exist");
  assert.equal(active.workshopSettings.bodyThk, 18);
  assert.equal(active.workshopSettings.shelfHoleCenter, 44);
  assert.equal(active.workshopSettings.shelfHolesPerSide, 2);
  assert.equal(active.workshopSettings.kickHeight, 100);
  assert.equal(active.workshopSettings.slotWidth, 18.5);
  assert.equal(active.workshopSettings.grooveDepth, 6);
  assert.equal(active.workshopSettings.kickInNesting, false);

  // Round-trip through migrateSettings must NOT revert any customized field
  const migrated = migrateSettings(edited);
  assert.equal(migrated.bodyThk, 18);
  assert.equal(migrated.shelfHoleCenter, 44);
  assert.equal(migrated.shelfHolesPerSide, 2);
  assert.equal(migrated.kickHeight, 100);
  assert.equal(migrated.slotWidth, 18.5);
  assert.equal(migrated.cncSimulation.grooveDepth, 6);
  assert.equal(migrated.kickInNesting, false);

  // resolveCabinetShelfSettings must NOT shadow active method's live Settings
  const shelfResolved = resolveCabinetShelfSettings({ methodId: QARNAWI_METHOD_ID }, migrated);
  assert.equal(shelfResolved.shelfHoleCenter, 44);
  assert.equal(shelfResolved.shelfHolesPerSide, 2);
  console.log("PASS 1: central sync + migrateSettings + Qarnawi shelf settings live");
}

// 2. Izzat kitchen slide holes edited to default pattern survive sync, migrate, user link, and resolution
{
  const start = withMethod(DEFAULT_SETTINGS, IZZAT_METHOD_ID);
  const edited = syncSettingsToActiveMethod(
    start,
    updateSlideHolePattern(start, "kitchen", [...DEFAULT_KITCHEN_SLIDE_PATTERN]),
  );
  const migrated = migrateSettings(edited);
  const linked = applyUserLinkedMethod(migrated, { name: "عزات ابو رياش", defaultMethodId: IZZAT_METHOD_ID });
  const resolved = resolveSlidePatternX(
    { slideDepthCm: 50, profileId: UNIVERSAL_PROFILE_ID },
    true,
    linked.settings,
  );
  assert.deepEqual(resolved, DEFAULT_KITCHEN_SLIDE_PATTERN);

  // Resetting clears the custom guard so Izzat reverts to its built-in baseline when reset
  const cleared = clearCustomizedSettingsKeys(
    { ...linked.settings, slideHolePatterns: { ...linked.settings.slideHolePatterns, kitchen: [...IZZAT_KITCHEN_SLIDE_PATTERN] } },
    ["kitchenSlideHolePattern"],
  );
  assert.equal(cleared.kitchenSlideHolePatternCustom, false);
  const afterReset = migrateSettings(cleared);
  assert.deepEqual(afterReset.slideHolePatterns.kitchen, IZZAT_KITCHEN_SLIDE_PATTERN);
  console.log("PASS 2: Izzat kitchen slide hole custom edit & reset lifecycle");
}

// 3. Universal profile defers customized global drawer settings, while explicit brand profile & drawer override stay protected
{
  const start = withMethod(DEFAULT_SETTINGS, IZZAT_METHOD_ID);
  const edited = syncSettingsToActiveMethod(start, {
    ...start,
    drawerBoxBackDeduct: 55,
    drawerBoxDepthFix: 42,
    kitchenHoleYStart: 88,
    kitchenHoleLastOffset: 52,
  });

  const universalDrawer: DrawerSpec = {
    frontHeight: 180,
    hidden: false,
    slideDepthCm: 50,
    profileId: UNIVERSAL_PROFILE_ID,
  };
  const resolvedUniversal = drawerSettingsFor(universalDrawer, edited, true);
  assert.equal(resolvedUniversal.drawerBoxBackDeduct, 55);
  assert.equal(resolvedUniversal.drawerBoxDepthFix, 42);
  assert.equal(resolvedUniversal.kitchenHoleYStart, 88);
  assert.equal(resolvedUniversal.kitchenHoleLastOffset, 52);

  // Explicit per-drawer holePatternX override MUST stay protected
  const customPat = [42, 74, 240, 280];
  const resolvedCustomOverride = resolveSlidePatternX(
    { slideDepthCm: 50, profileId: UNIVERSAL_PROFILE_ID, holePatternX: customPat },
    true,
    edited,
  );
  assert.deepEqual(resolvedCustomOverride, customPat);

  // Explicit non-Universal brand profile (Blum) keeps its own settings
  const blumDrawer: DrawerSpec = {
    frontHeight: 180,
    hidden: false,
    slideDepthCm: 50,
    profileId: BLUM_PROFILE_ID,
  };
  const blumResolved = drawerSettingsFor(blumDrawer, edited, true);
  assert.notEqual(blumResolved.drawerBoxBackDeduct, undefined);
  console.log("PASS 3: Universal follows live Settings while brand & manual overrides stay protected");
}

// 4. Expanded nestingPartsSig & nestingSettingsSig catch depth, face, kind, groove depth, and edge banding changes
{
  const cab = makeCabinet("base", 600, 820, 560, "Base 600", DEFAULT_SETTINGS);
  cab.rows[0].columns[0] = {
    ...cab.rows[0].columns[0],
    shelves: 1,
    drawers: [],
  };
  const s1 = DEFAULT_SETTINGS;
  const s2 = { ...DEFAULT_SETTINGS, shelfPinDepth: 15 };
  const p1 = generateCabinetParts(cab, s1);
  const p2 = generateCabinetParts(cab, s2);
  assert.notEqual(nestingSettingsSig(s1), nestingSettingsSig(s2), "nestingSettingsSig must change on shelfPinDepth edit");
  assert.notEqual(nestingPartsSig(p1), nestingPartsSig(p2), "nestingPartsSig must change on hole depth edit");

  const g1 = DEFAULT_SETTINGS;
  const g2 = { ...DEFAULT_SETTINGS, cncSimulation: { ...DEFAULT_SETTINGS.cncSimulation, grooveDepth: 12 } };
  assert.notEqual(nestingSettingsSig(g1), nestingSettingsSig(g2), "nestingSettingsSig must change on grooveDepth edit");

  const eb1 = DEFAULT_SETTINGS;
  const eb2 = { ...DEFAULT_SETTINGS, edgeBandDeductionEnabled: true, edgeBandThicknessMm: 2 };
  assert.notEqual(nestingSettingsSig(eb1), nestingSettingsSig(eb2), "nestingSettingsSig must change on edge banding edit");

  // Hole kind mutation must also invalidate parts signature
  const firstWithHole = p1.findIndex((p) => p.holes.length > 0);
  if (firstWithHole >= 0) {
    const mutated = p1.map((p, idx) =>
      idx === firstWithHole
        ? { ...p, holes: p.holes.map((h, hi) => (hi === 0 ? { ...h, kind: h.kind === "shelf" ? ("slide" as const) : ("shelf" as const) } : h)) }
        : p,
    );
    assert.notEqual(nestingPartsSig(p1), nestingPartsSig(mutated), "nestingPartsSig must change on hole kind change");
  }
  console.log("PASS 4: expanded parts & settings signatures catch depths, kinds, grooves, and banding");
}

// 5. Domain diff produces concise toast metadata and suppresses pure appearance noise
{
  const visualOnly = diffSettingsDomains(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, colorPlywood: "#123456" });
  assert.equal(visualOnly.affectsAppearance, true);
  assert.equal(visualOnly.shouldToast, false);
  assert.equal(visualOnly.affectsNesting, false);

  const holeChange = diffSettingsDomains(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, slideHoleDiameter: 5 });
  assert.equal(holeChange.shouldToast, true);
  assert.equal(holeChange.affectsCabinets, true);
  assert.equal(holeChange.affectsNesting, true);
  assert.ok(holeChange.labels.includes("drilling & slide holes"));
  console.log("PASS 5: domain diff classifies edits & silences appearance-only toast noise");
}

console.log("ALL SETTINGS PROPAGATION REGRESSION CHECKS PASSED");
