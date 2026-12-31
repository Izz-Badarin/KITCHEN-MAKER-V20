import type { MethodWorkshopSnapshot, Settings } from "../types";

/**
 * Keys on Settings that mirror directly into the active ManufacturingMethod's
 * workshopSettings snapshot so edits never drift or revert on reload / switch.
 */
export const WORKSHOP_SYNC_KEYS: ReadonlyArray<keyof MethodWorkshopSnapshot & keyof Settings> = [
  "bodyThk",
  "mdfThk",
  "backThk",
  "dividerDeduct",
  "shelfGapMin",
  "shelfGapMax",
  "shelfGapTarget",
  "shelfHoleCenter",
  "shelfHoleSpacing",
  "shelfHolesPerSide",
  "shelfFrontSetback",
  "shelfIncrease",
  "holeDiameter",
  "slideHoleDiameter",
  "shelfPinDepth",
  "slideHoleDepth",
  "drawerCornerHoleDepth",
  "drawerHoleYStart",
  "drawerHoleYStep",
  "kitchenHoleYStart",
  "kitchenHoleLastOffset",
  "drawerBoxBackDeduct",
  "drawerBoxDepthFix",
  "railHoleDiameter",
  "railHoleTopOffset1",
  "railHoleTopOffset2",
  "railHoleDepth",
  "linearSlotOverhangMm",
  "drawerGrooveOverhangMm",
  "drawerSideLengthMode",
  "drawerSideExtraLengthMm",
  "edgeBandDeductionEnabled",
  "edgeBandThicknessMm",
  "kickHeight",
  "slotWidth",
  "slotFromFront",
  "kickInNesting",
  "clampHoles",
  "bandMarkers",
  "mdfSheet",
];

/**
 * Keys guarded from legacy preset auto-migration heuristics once the user
 * intentionally modifies them in Settings.
 */
export const PRESET_GUARDED_KEYS = new Set<string>([
  "holeDiameter",
  "slideHoleDiameter",
  "shelfPinDepth",
  "slideHoleDepth",
  "drawerCornerHoleDepth",
  "drawerHoleYStart",
  "drawerHoleYStep",
  "kitchenHoleYStart",
  "kitchenHoleLastOffset",
  "drawerBoxBackDeduct",
  "drawerBoxDepthFix",
  "railHoleDiameter",
  "railHoleTopOffset1",
  "railHoleTopOffset2",
  "railHoleDepth",
  "kickHeight",
  "slotWidth",
  "slotFromFront",
  "kickInNesting",
  "shelfGapMin",
  "shelfGapMax",
  "shelfGapTarget",
  "shelfHoleCenter",
  "shelfHoleSpacing",
  "shelfHolesPerSide",
  "shelfFrontSetback",
  "shelfIncrease",
  "grooveDepth",
  "kitchenSlideHolePattern",
]);

function sameNumberArray(a?: readonly number[] | null, b?: readonly number[] | null): boolean {
  if (!a && !b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(Number(a[i]) - Number(b[i])) > 1e-4) return false;
  }
  return true;
}

function safeJsonEq(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  } catch {
    return false;
  }
}

export function isSettingCustomized(
  settings: Pick<Settings, "customizedSettingsKeys"> | Pick<MethodWorkshopSnapshot, "customizedSettingsKeys"> | null | undefined,
  key: string,
): boolean {
  if (!settings?.customizedSettingsKeys?.length) return false;
  return settings.customizedSettingsKeys.includes(key);
}

export function addCustomizedKeys(existing: string[] | undefined, keys: Iterable<string>): string[] | undefined {
  const next = new Set(existing ?? []);
  let added = false;
  for (const k of keys) {
    if (!next.has(k)) {
      next.add(k);
      added = true;
    }
  }
  if (!added) return existing;
  return Array.from(next);
}

export function clearCustomizedSettingsKeys(settings: Settings, keys: string[]): Settings {
  const removeSet = new Set(keys);
  const nextKeys = (settings.customizedSettingsKeys ?? []).filter((k) => !removeSet.has(k));
  const clearKitchenFlag = removeSet.has("kitchenSlideHolePattern");
  const activeId = settings.activeMethodId;
  const manufacturingMethods =
    activeId && settings.manufacturingMethods?.length
      ? settings.manufacturingMethods.map((m) => {
          if (m.id !== activeId || !m.workshopSettings) return m;
          const nextWsKeys = (m.workshopSettings.customizedSettingsKeys ?? []).filter((k) => !removeSet.has(k));
          return {
            ...m,
            workshopSettings: {
              ...m.workshopSettings,
              customizedSettingsKeys: nextWsKeys.length ? nextWsKeys : undefined,
              ...(clearKitchenFlag ? { kitchenSlideHolePatternCustom: false } : {}),
            },
          };
        })
      : settings.manufacturingMethods;
  return {
    ...settings,
    customizedSettingsKeys: nextKeys.length ? nextKeys : undefined,
    ...(clearKitchenFlag ? { kitchenSlideHolePatternCustom: false } : {}),
    ...(manufacturingMethods ? { manufacturingMethods } : {}),
  };
}

/**
 * Synchronize any edited Settings fields into the currently active
 * ManufacturingMethod's workshopSettings snapshot and record customized keys
 * so reloads, method resolution, and user switches never revert user edits.
 */
export function syncSettingsToActiveMethod(prev: Settings, next: Settings): Settings {
  // When switching activeMethodId, the caller is intentionally applying the target
  // method's own snapshot; never stamp the old method's values over the new one.
  if (prev.activeMethodId !== next.activeMethodId) {
    return next;
  }

  const wsPatch: Partial<MethodWorkshopSnapshot> = {};
  const newlyCustomized: string[] = [];
  let hasWsPatch = false;

  for (const key of WORKSHOP_SYNC_KEYS) {
    const pv = prev[key];
    const nv = next[key];
    if (pv !== nv) {
      (wsPatch as Record<string, unknown>)[key] = nv;
      hasWsPatch = true;
      if (PRESET_GUARDED_KEYS.has(key)) {
        newlyCustomized.push(key);
      }
    }
  }

  // Kitchen slide hole pattern
  const prevKitchen = prev.slideHolePatterns?.kitchen;
  const nextKitchen = next.slideHolePatterns?.kitchen;
  if (!sameNumberArray(prevKitchen, nextKitchen) && Array.isArray(nextKitchen) && nextKitchen.length > 0) {
    wsPatch.kitchenSlideHolePattern = nextKitchen.map(Number);
    wsPatch.kitchenSlideHolePatternCustom = true;
    newlyCustomized.push("kitchenSlideHolePattern");
    hasWsPatch = true;
  } else if (prev.kitchenSlideHolePatternCustom !== next.kitchenSlideHolePatternCustom) {
    wsPatch.kitchenSlideHolePatternCustom = next.kitchenSlideHolePatternCustom;
    hasWsPatch = true;
  }

  // Groove depth (lives inside cncSimulation)
  const prevGrooveDepth = prev.cncSimulation?.grooveDepth;
  const nextGrooveDepth = next.cncSimulation?.grooveDepth;
  if (prevGrooveDepth !== nextGrooveDepth && typeof nextGrooveDepth === "number" && Number.isFinite(nextGrooveDepth)) {
    wsPatch.grooveDepth = nextGrooveDepth;
    newlyCustomized.push("grooveDepth");
    hasWsPatch = true;
  }

  // Default plywood material
  let plyChanged = false;
  if (prev.defaultPlyId !== next.defaultPlyId || !safeJsonEq(prev.plyMaterials, next.plyMaterials)) {
    const activePly =
      next.plyMaterials?.find((p) => p.id === next.defaultPlyId) ??
      next.plyMaterials?.[0];
    if (activePly) {
      wsPatch.plyName = activePly.name;
      wsPatch.plyColor = activePly.color;
      wsPatch.plySolid = activePly.solid;
      hasWsPatch = true;
      plyChanged = true;
    }
  }

  // Default drawer profile
  const defaultDrawerProfileChanged = prev.defaultDrawerProfileId !== next.defaultDrawerProfileId;

  // Caller explicitly reset customizedSettingsKeys (e.g., Settings group Reset)
  const callerClearedCustomized =
    (prev.customizedSettingsKeys?.length ?? 0) > 0 &&
    (next.customizedSettingsKeys?.length ?? 0) < (prev.customizedSettingsKeys?.length ?? 0);

  if (!hasWsPatch && !defaultDrawerProfileChanged && !newlyCustomized.length && !callerClearedCustomized) {
    return next;
  }

  // If the caller replaced customizedSettingsKeys with a smaller array (reset), respect that directly
  const baseCustomKeys = callerClearedCustomized
    ? next.customizedSettingsKeys
    : addCustomizedKeys(next.customizedSettingsKeys, newlyCustomized);

  const kitchenCustomFlag =
    !sameNumberArray(prevKitchen, nextKitchen) && Array.isArray(nextKitchen) && nextKitchen.length > 0
      ? true
      : next.kitchenSlideHolePatternCustom;

  const activeId = next.activeMethodId;
  let methods = next.manufacturingMethods;
  if (activeId && methods?.length && (hasWsPatch || defaultDrawerProfileChanged || newlyCustomized.length || callerClearedCustomized)) {
    const methodIdx = methods.findIndex((m) => m.id === activeId);
    // Avoid overwriting if caller already mutated the method object explicitly (e.g., inside MethodsModal)
    if (methodIdx >= 0) {
      const target = methods[methodIdx];
      const nextWs: MethodWorkshopSnapshot = {
        ...(target.workshopSettings ?? {}),
        ...wsPatch,
        ...(plyChanged ? { plyName: wsPatch.plyName, plyColor: wsPatch.plyColor, plySolid: wsPatch.plySolid } : {}),
        ...(kitchenCustomFlag !== undefined ? { kitchenSlideHolePatternCustom: kitchenCustomFlag } : {}),
        ...(baseCustomKeys?.length
          ? { customizedSettingsKeys: baseCustomKeys }
          : callerClearedCustomized
            ? { customizedSettingsKeys: undefined }
            : {}),
      };
      methods = methods.map((m, idx) =>
        idx === methodIdx
          ? {
              ...m,
              ...(defaultDrawerProfileChanged ? { defaultDrawerProfileId: next.defaultDrawerProfileId } : {}),
              workshopSettings: nextWs,
            }
          : m,
      );
    }
  }

  return {
    ...next,
    ...(kitchenCustomFlag !== undefined ? { kitchenSlideHolePatternCustom: kitchenCustomFlag } : {}),
    ...(baseCustomKeys?.length
      ? { customizedSettingsKeys: baseCustomKeys }
      : callerClearedCustomized
        ? { customizedSettingsKeys: undefined }
        : {}),
    ...(methods ? { manufacturingMethods: methods } : {}),
  };
}

export type SettingsChangeDomain =
  | "thickness"
  | "shelves"
  | "drilling"
  | "grooves"
  | "banding"
  | "nesting"
  | "cnc"
  | "materials"
  | "appearance"
  | "method";

export interface SettingsDiffSummary {
  domains: SettingsChangeDomain[];
  labels: string[];
  affectsCabinets: boolean;
  affectsNesting: boolean;
  affectsAppearance: boolean;
  shouldToast: boolean;
}

const DOMAIN_LABEL: Record<SettingsChangeDomain, string> = {
  thickness: "board thickness",
  shelves: "shelf rules",
  drilling: "drilling & slide holes",
  grooves: "grooves & slots",
  banding: "edge banding",
  nesting: "sheet & gap rules",
  cnc: "CNC & tool rules",
  materials: "materials",
  appearance: "appearance",
  method: "manufacturing method",
};

/**
 * Classify what changed between two Settings snapshots so the UI can emit
 * one concise, human-readable toast and trigger only relevant downstream updates.
 */
export function diffSettingsDomains(prev: Settings, next: Settings): SettingsDiffSummary {
  const domains = new Set<SettingsChangeDomain>();

  if (prev.activeMethodId !== next.activeMethodId) domains.add("method");

  if (
    prev.bodyThk !== next.bodyThk ||
    prev.mdfThk !== next.mdfThk ||
    prev.backThk !== next.backThk ||
    prev.dividerDeduct !== next.dividerDeduct ||
    prev.kickHeight !== next.kickHeight ||
    prev.doorGap !== next.doorGap ||
    prev.drawerBottomThk !== next.drawerBottomThk ||
    prev.drawerSideHeightDeduct !== next.drawerSideHeightDeduct ||
    prev.drawerFrontBackHeightDeduct !== next.drawerFrontBackHeightDeduct ||
    prev.drawerBoxBackDeduct !== next.drawerBoxBackDeduct ||
    prev.drawerBoxFrontDeduct !== next.drawerBoxFrontDeduct ||
    prev.drawerBoxHiddenExtra !== next.drawerBoxHiddenExtra ||
    prev.drawerBoxDepthFix !== next.drawerBoxDepthFix ||
    prev.drawerSideLengthMode !== next.drawerSideLengthMode ||
    prev.drawerSideExtraLengthMm !== next.drawerSideExtraLengthMm
  ) {
    domains.add("thickness");
  }

  if (
    prev.shelfGapMin !== next.shelfGapMin ||
    prev.shelfGapMax !== next.shelfGapMax ||
    prev.shelfGapTarget !== next.shelfGapTarget ||
    prev.shelfHoleCenter !== next.shelfHoleCenter ||
    prev.shelfHoleSpacing !== next.shelfHoleSpacing ||
    prev.shelfHolesPerSide !== next.shelfHolesPerSide ||
    prev.shelfFrontSetback !== next.shelfFrontSetback ||
    prev.shelfIncrease !== next.shelfIncrease
  ) {
    domains.add("shelves");
  }

  if (
    prev.holeDiameter !== next.holeDiameter ||
    prev.slideHoleDiameter !== next.slideHoleDiameter ||
    prev.shelfPinDepth !== next.shelfPinDepth ||
    prev.slideHoleDepth !== next.slideHoleDepth ||
    prev.drawerCornerHoleDepth !== next.drawerCornerHoleDepth ||
    prev.drawerHoleYStart !== next.drawerHoleYStart ||
    prev.drawerHoleYStep !== next.drawerHoleYStep ||
    prev.kitchenHoleYStart !== next.kitchenHoleYStart ||
    prev.kitchenHoleLastOffset !== next.kitchenHoleLastOffset ||
    prev.railHoleDiameter !== next.railHoleDiameter ||
    prev.railHoleTopOffset1 !== next.railHoleTopOffset1 ||
    prev.railHoleTopOffset2 !== next.railHoleTopOffset2 ||
    prev.railHoleDepth !== next.railHoleDepth ||
    prev.handleHolesEnabled !== next.handleHolesEnabled ||
    prev.handleHoleSpacingMm !== next.handleHoleSpacingMm ||
    prev.handleHoleEdgeOffsetMm !== next.handleHoleEdgeOffsetMm ||
    prev.handleHoleDiameterMm !== next.handleHoleDiameterMm ||
    prev.defaultDrawerProfileId !== next.defaultDrawerProfileId ||
    !safeJsonEq(prev.slideHolePatterns, next.slideHolePatterns) ||
    !safeJsonEq(prev.drawerProfiles, next.drawerProfiles)
  ) {
    domains.add("drilling");
  }

  if (
    prev.slotWidth !== next.slotWidth ||
    prev.slotFromFront !== next.slotFromFront ||
    prev.linearSlotOverhangMm !== next.linearSlotOverhangMm ||
    prev.drawerGrooveOverhangMm !== next.drawerGrooveOverhangMm ||
    prev.cncSimulation?.grooveDepth !== next.cncSimulation?.grooveDepth
  ) {
    domains.add("grooves");
  }

  if (
    prev.edgeBandDeductionEnabled !== next.edgeBandDeductionEnabled ||
    prev.edgeBandThicknessMm !== next.edgeBandThicknessMm ||
    prev.bandMarkers !== next.bandMarkers
  ) {
    domains.add("banding");
  }

  if (
    prev.sheetW !== next.sheetW ||
    prev.sheetH !== next.sheetH ||
    prev.sheetMargin !== next.sheetMargin ||
    prev.partClearance !== next.partClearance ||
    prev.bitDiameter !== next.bitDiameter ||
    prev.maxSheets !== next.maxSheets ||
    prev.grainLock !== next.grainLock ||
    prev.nestFrom !== next.nestFrom ||
    prev.nestDirection !== next.nestDirection ||
    prev.autoPlaceLargestBottomLeft !== next.autoPlaceLargestBottomLeft ||
    prev.minOffcut !== next.minOffcut ||
    prev.mdfSheet !== next.mdfSheet ||
    prev.kickInNesting !== next.kickInNesting ||
    prev.kickFitExistingSheets !== next.kickFitExistingSheets ||
    prev.spareKickFillEnabled !== next.spareKickFillEnabled ||
    prev.spareKickWidthMm !== next.spareKickWidthMm ||
    prev.ignoreNoRotate !== next.ignoreNoRotate ||
    prev.useSavedOffcuts !== next.useSavedOffcuts ||
    prev.clampHoles !== next.clampHoles ||
    prev.qarnawiGroupNestMode !== next.qarnawiGroupNestMode ||
    !safeJsonEq(prev.qarnawiGroupNestRules, next.qarnawiGroupNestRules) ||
    prev.qarnawiBottomClampHolesEnabled !== next.qarnawiBottomClampHolesEnabled ||
    !safeJsonEq(prev.materialSheets, next.materialSheets)
  ) {
    domains.add("nesting");
  }

  if (
    prev.activeMachineProfileId !== next.activeMachineProfileId ||
    prev.slowLastPartCutEnabled !== next.slowLastPartCutEnabled ||
    !safeJsonEq(prev.machineProfiles, next.machineProfiles)
  ) {
    domains.add("cnc");
  }

  if (
    prev.defaultPlyId !== next.defaultPlyId ||
    prev.mdfFinish !== next.mdfFinish ||
    !safeJsonEq(prev.plyMaterials, next.plyMaterials)
  ) {
    domains.add("materials");
  }

  const appearanceChanged =
    prev.colorPlywood !== next.colorPlywood ||
    prev.colorMdf !== next.colorMdf ||
    prev.colorBack !== next.colorBack ||
    prev.colorKick !== next.colorKick ||
    prev.opacityPlywood !== next.opacityPlywood ||
    prev.opacityMdf !== next.opacityMdf ||
    prev.opacityBack !== next.opacityBack ||
    prev.opacityKick !== next.opacityKick ||
    prev.mdfFinish !== next.mdfFinish ||
    prev.glassColor !== next.glassColor ||
    prev.glassOpacity !== next.glassOpacity ||
    prev.frameColor !== next.frameColor ||
    prev.defaultPlyId !== next.defaultPlyId ||
    !safeJsonEq(prev.plyMaterials, next.plyMaterials);

  if (appearanceChanged) {
    domains.add("appearance");
  }

  const list = Array.from(domains);
  const affectsCabinets = list.some((d) =>
    d === "thickness" || d === "shelves" || d === "drilling" || d === "grooves" || d === "banding" || d === "materials" || d === "method",
  );
  const affectsNesting = affectsCabinets || list.some((d) => d === "nesting" || d === "cnc");
  const shouldToast = list.some((d) => d !== "appearance");

  return {
    domains: list,
    labels: list.filter((d) => d !== "appearance").map((d) => DOMAIN_LABEL[d]),
    affectsCabinets,
    affectsNesting,
    affectsAppearance: appearanceChanged,
    shouldToast,
  };
}
