import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type {
  Cabinet,
  CabinetHandleFinish,
  CabinetHandleStyle,
  ColumnSpec,
  CoverPanel,
  DecorativeEngravingConfig,
  DoorSpec,
  FillerStrip,
  IntegratedHandleFinish,
  PanelItem,
  PlywoodMaterial,
  RoomConfig,
  Settings,
  ShowroomFloorMaterial,
  ShowroomLightingMood,
} from "../types";
import {
  appliedBackThickness,
  backThkOf,
  boxHeight,
  columnFaceWidth,
  columnLayout,
  columnLayoutIn,
  coverCenterX,
  coverPanelDims,
  doorDims,
  drawerBank,
  drawerBoxDims,
  drawerSettingsFor,
  effectiveCarcassDepth,
  resolveCabinetBackPlan,
  frontThk,
  totalCabinetDepth,
  isCorner,
  isNarrowEmptyCabinet,
  isNotched,
  kickH,
  kitchenHiddenDeductMm,
  effectiveRailHeights,
  railShelfYs,
  resolveHiddenDrawerBox,
  resolvedBottomRailDepth,
  resolvedTopRailDepth,
  sidePanelOutline,
  stackOn,
  stackedHeights,
} from "../lib/model";
import { computeAutoCountertopRuns, resolveCabinetMethod, resolveCabinetShelfSettings, solveCarcassJoints } from "../lib/polyboard";
import { DEFAULT_DRAWER_PROFILE_ID, DEFAULT_MACHINE_PROFILE_ID, DEFAULT_SLIDE_HOLE_PATTERNS, defaultDrawerProfiles, defaultMachineProfiles, plyMaterialById, plyMaterialOf } from "../lib/defaults";
import { detectClosedRoomLoop, wallUnitAndNormal } from "../lib/roomPlanner";
import { getArchitecturalPalette, resolveCabinetColorCategory, ROOM_CATEGORY_PALETTE } from "../lib/roomPalette";
import { findCabinetFinishPreset } from "../lib/cabinetFinishes";
import { effectiveFrontMaterial } from "../lib/frontMaterials";
import { normalizeHexColor, resolvePanelAppearance } from "../lib/colorResolve";
import type { EasyGridSceneState } from "../lib/easyLayers";
import { buildCornerCoverOutline, offsetPolygonEdgesInward, resolveCornerGeometry } from "../lib/cornerGeometry";
import {
  BACK_PANEL_COLOR,
  CONSTRUCTION_COLORS,
  LEGACY_BACK_PANEL_COLOR,
  cabinetDoorFloorDatumMm,
  resolveBlackFrameGlass,
  resolveCabinetConstructionRoles,
  resolveDecorativeEngraving,
  resolveIntegratedHandleFinish,
  resolveVisualDoorHandle,
} from "../lib/constructionViz";
import type { SolvedStudioElement } from "../lib/assemblyModel";
import { modelBounds } from "./bounds";

/* ================= materials ================= */

let activeHandleStyle: CabinetHandleStyle = "bar";
let activeHandleFinish: CabinetHandleFinish | null = null;
const handleFinishCache = new Map<CabinetHandleFinish, THREE.MeshStandardMaterial>();
function getHandleMaterial(): THREE.MeshStandardMaterial {
  if (!activeHandleFinish) return mats.metal;
  const cached = handleFinishCache.get(activeHandleFinish);
  if (cached) return cached;
  const spec: Record<CabinetHandleFinish, { color: string; roughness: number; metalness: number }> = {
    steel: { color: "#cfd3da", roughness: 0.28, metalness: 0.88 },
    black: { color: "#1e2024", roughness: 0.42, metalness: 0.72 },
    brass: { color: "#c9a45c", roughness: 0.26, metalness: 0.9 },
    champagne: { color: "#d4c3a3", roughness: 0.3, metalness: 0.84 },
  };
  const cfg = spec[activeHandleFinish];
  const mat = new THREE.MeshStandardMaterial({ color: cfg.color, roughness: cfg.roughness, metalness: cfg.metalness });
  mat.userData.__shared = true;
  handleFinishCache.set(activeHandleFinish, mat);
  return mat;
}

const showroomFloorTexCache = new Map<ShowroomFloorMaterial, THREE.CanvasTexture>();
function createShowroomFloorBaseTexture(floor: ShowroomFloorMaterial): THREE.CanvasTexture {
  const existing = showroomFloorTexCache.get(floor);
  if (existing) return existing;
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d")!;

  if (floor === "oak") {
    ctx.fillStyle = "#c9ab84";
    ctx.fillRect(0, 0, 512, 512);
    const planks = 6;
    const ph = 512 / planks;
    for (let i = 0; i < planks; i++) {
      const y = i * ph;
      const shade = ((i * 37) % 18) - 9;
      ctx.fillStyle = `rgb(${196 + shade}, ${165 + shade}, ${126 + shade})`;
      ctx.fillRect(0, y, 512, ph);
      for (let g = 0; g < 18; g++) {
        const gy = y + (g / 18) * ph + Math.sin(g * 1.7 + i) * 1.5;
        ctx.strokeStyle = g % 3 === 0 ? "rgba(110,78,46,0.16)" : "rgba(240,220,190,0.11)";
        ctx.lineWidth = g % 4 === 0 ? 1.5 : 0.8;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.bezierCurveTo(170, gy + Math.sin(i + g) * 2.5, 340, gy - Math.cos(i + g) * 2.5, 512, gy);
        ctx.stroke();
      }
      ctx.strokeStyle = "rgba(85,58,34,0.34)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(512, y);
      ctx.stroke();
      const jointX = ((i * 193) + 110) % 512;
      ctx.beginPath();
      ctx.moveTo(jointX, y);
      ctx.lineTo(jointX, y + ph);
      ctx.stroke();
    }
  } else if (floor === "concrete") {
    ctx.fillStyle = "#b9bcc0";
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 420; i++) {
      const x = (i * 97) % 512;
      const y = (i * 173 + 29) % 512;
      const r = 12 + (i % 28);
      ctx.fillStyle = i % 2 === 0 ? "rgba(255,255,255,0.035)" : "rgba(70,74,80,0.04)";
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = "rgba(95,99,105,0.22)";
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, 510, 510);
  } else if (floor === "limestone") {
    ctx.fillStyle = "#ded7cb";
    ctx.fillRect(0, 0, 512, 512);
    const tiles = 2;
    const step = 512 / tiles;
    for (let row = 0; row < tiles; row++) {
      for (let col = 0; col < tiles; col++) {
        const s = ((row * 3 + col * 7) % 10) - 5;
        ctx.fillStyle = `rgb(${220 + s}, ${213 + s}, ${201 + s})`;
        ctx.fillRect(col * step, row * step, step, step);
        ctx.fillStyle = "rgba(180,168,150,0.08)";
        for (let k = 0; k < 18; k++) {
          ctx.fillRect(col * step + ((k * 43) % step), row * step + ((k * 67) % step), 38 + (k % 24), 4);
        }
        ctx.strokeStyle = "rgba(130,120,108,0.26)";
        ctx.lineWidth = 2;
        ctx.strokeRect(col * step, row * step, step, step);
      }
    }
  } else {
    // slate
    ctx.fillStyle = "#4b5058";
    ctx.fillRect(0, 0, 512, 512);
    const tiles = 2;
    const step = 512 / tiles;
    for (let row = 0; row < tiles; row++) {
      for (let col = 0; col < tiles; col++) {
        const s = ((row * 5 + col * 11) % 12) - 6;
        ctx.fillStyle = `rgb(${75 + s}, ${80 + s}, ${88 + s})`;
        ctx.fillRect(col * step, row * step, step, step);
        for (let k = 0; k < 24; k++) {
          ctx.fillStyle = k % 2 === 0 ? "rgba(255,255,255,0.025)" : "rgba(15,18,24,0.08)";
          ctx.fillRect(col * step + ((k * 59) % step), row * step + ((k * 83) % step), 44 + (k % 30), 6);
        }
        ctx.strokeStyle = "rgba(22,25,30,0.52)";
        ctx.lineWidth = 2;
        ctx.strokeRect(col * step, row * step, step, step);
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  showroomFloorTexCache.set(floor, tex);
  return tex;
}

const SHOWROOM_FLOOR_ROUGHNESS: Record<ShowroomFloorMaterial, { roughness: number; metalness: number }> = {
  oak: { roughness: 0.62, metalness: 0.04 },
  concrete: { roughness: 0.86, metalness: 0.02 },
  limestone: { roughness: 0.78, metalness: 0.02 },
  slate: { roughness: 0.68, metalness: 0.08 },
};

let woodTex: THREE.CanvasTexture | null = null;
/**
 * The wood grain is baked in NEUTRAL GRAY — the per-cabinet plywood color is
 * applied via the material's diffuse `color` (map × color), so every plywood
 * material gets its own tinted grain.
 */
function getWoodTexture(): THREE.CanvasTexture {
  if (woodTex) return woodTex;
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d")!;
  const grad = ctx.createLinearGradient(0, 0, 512, 0);
  grad.addColorStop(0, "#b9b9b9");
  grad.addColorStop(0.5, "#cfcfcf");
  grad.addColorStop(1, "#b1b1b1");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 130; i++) {
    const y = Math.random() * 512;
    const wob = 2 + Math.random() * 6;
    ctx.strokeStyle = `rgba(${92 + Math.random() * 40},${92 + Math.random() * 40},${92 + Math.random() * 40},${0.12 + Math.random() * 0.16})`;
    ctx.lineWidth = 0.6 + Math.random() * 2.2;
    ctx.beginPath();
    ctx.moveTo(0, y);
    for (let x = 0; x <= 512; x += 32) ctx.lineTo(x, y + Math.sin(x / 60 + i) * wob);
    ctx.stroke();
  }
  for (let i = 0; i < 9; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    ctx.strokeStyle = "rgba(90,90,90,0.16)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(x, y, 16 * Math.random(), 5 + 4 * Math.random(), 0.4, 0, Math.PI * 2);
    ctx.stroke();
  }
  woodTex = new THREE.CanvasTexture(c);
  woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping;
  woodTex.colorSpace = THREE.SRGBColorSpace;
  woodTex.anisotropy = 8;
  return woodTex;
}

const DEFAULT_SETTINGS_FALLBACK: Settings = {
  bodyThk: 16.5, mdfThk: 19, backThk: 5, glassThk: 19, drawerThk: 16.5,
  bitDiameter: 4, holeDiameter: 4.9, slideHoleDiameter: 4.9, shelfGapMin: 300, shelfGapMax: 350, shelfGapTarget: 325,
  shelfIncrease: 0.5, shelfFrontSetback: 5, shelfHoleCenter: 39, shelfHoleSpacing: 32, shelfHolesPerSide: 3,
  kickHeight: 100, kickDepth: 50, doorGap: 3, dividerDeduct: 33, grooveWidth: 5.7, grooveFromBottom: 12, grooveShorter: 20,
  slotWidth: 18, slotFromFront: 80,
  sheetW: 2440, sheetH: 1220, mdfSheet: "auto", bandMarkers: true,
  railSuitsH: 1100, railDressesH: 1750, railDouble1: 1000, railDouble2: 2000, railShelfGap: 60,
  hingeCupDiameter: 35, hingeCupDepth: 12.5, hingeCupEdge: 21.5, mdfFinish: "white",
  glassColor: "#bcd8e8", glassOpacity: 0.32, frameColor: "#c9ccd4",
  sheetMargin: 10, partClearance: 4.01, maxSheets: 0, timeBudget: 5, sheetFullThreshold: 0.9,
  grainLock: false, nestFrom: "bottom left", nestDirection: "Y", minOffcut: 300, railShelfMinGap: 250,
  colorPlywood: "#c29b6c", colorMdf: "#d6cfc3", colorBack: BACK_PANEL_COLOR, colorKick: "#b28a5d", colorEdge: "#0284c7",
  opacityPlywood: 1, opacityMdf: 1, opacityBack: 1, opacityKick: 1,
  hiddenFrontDeduct: 57, hiddenFrontInset: 50, kickInNesting: true, clampHoles: true,
  plyMaterials: [
    { id: "ply-default", name: "Plywood", color: "#c29b6c", opacity: 1, solid: false },
  ],
  defaultPlyId: "ply-default",
  slideHolePatterns: DEFAULT_SLIDE_HOLE_PATTERNS,
  drawerHoleYStart: 60, drawerHoleYStep: 55,
  kitchenHoleYStart: 75, kitchenHoleLastOffset: 45,
  drawerBoxFrontDeduct: 33, drawerBoxBackDeduct: 49, drawerBoxHiddenExtra: 50, drawerBoxDepthFix: 7,
  drawerBottomThk: 5,
  drawerSideHeightDeduct: 50, drawerFrontBackHeightDeduct: 25, drawerSideMinHeight: 60, drawerFrontBackMinHeight: 40,
  drawerBoxMinWidth: 100, drawerBoxMinDepth: 50, drawerGrooveMinLength: 20, drawerBottomWidthExtra: 18,
  drawerCornerHoleOffset: 7, drawerCornerHoleDiameter: 6,
  kitchenDrawerBottomWidthDeduct: 108, kitchenDrawerBackWidthDeduct: 120, kitchenDrawerHiddenExtra: 50,
  kitchenDrawerBottomDepthDeduct: 5, kitchenDrawerMinWidth: 120, kitchenDrawerMinDepth: 60,
  kitchenDrawerBottomThicknessRatio: 0.8, kitchenDrawerBottomYOffset: 34, kitchenDrawerBackMaxHeight: 120,
  kitchenDrawerBoxThk: 16.5,
  kitchenDrawerBackYOffset: 80, kitchenDrawerBackInset: 10, kitchenDrawerBackHeightThreshold: 200,
  kitchenDrawerBackHeightShort: 68, kitchenDrawerBackHeightTall: 183,
  drawerProfiles: defaultDrawerProfiles(), defaultDrawerProfileId: DEFAULT_DRAWER_PROFILE_ID,
  machineProfiles: defaultMachineProfiles(), activeMachineProfileId: DEFAULT_MACHINE_PROFILE_ID,
  cncSimulation: { safeZ: 70, origin: "bottom-left", grooveDepth: 6, tabCount: 4, tabWidth: 12, tabThickness: 2, playbackSpeed: 1, showToolEnvelope: true, showTabMarkers: false, holdDownMode: "none", holdDownMigratedV2: true },
  toolpathValidationRecords: [],
  bomWastePct: 10,
};

function cabinetDisplaySettings(cabinet: Cabinet, settings: Settings, useCategoryColors = false): Settings {
  if (useCategoryColors) {
    const pal = ROOM_CATEGORY_PALETTE[resolveCabinetColorCategory(cabinet)];
    return {
      ...settings,
      mdfFinish: "white",
      colorPlywood: pal.carcass3D,
      colorMdf: pal.front3D,
      // Back panel keeps its own teal-grey in every colour mode.
      colorBack: BACK_PANEL_COLOR,
      colorKick: pal.carcass3D,
      plyMaterials: settings.plyMaterials.map((material) => ({
        ...material,
        color: pal.carcass3D,
        solid: true,
      })),
    };
  }
  // Front material (explicit choice, else drawing text — MID oak etc.)
  // drives the front colour in EVERY view, not only Room mode.
  const frontMat = effectiveFrontMaterial(cabinet);
  const color = cabinet.roomFinishColor ?? cabinet.plan?.finishColor ?? frontMat?.color;
  if (!color || !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color.trim())) return settings;
  const normColor = normalizeHexColor(color);
  const preset = findCabinetFinishPreset(normColor);
  const scope = cabinet.roomFinishScope ?? (frontMat ? "fronts" : "all");
  const resolvedMdfFinish =
    frontMat?.code === "oak" ? "oak" : preset?.mdfFinish ?? settings.mdfFinish;
  if (scope === "fronts") {
    return {
      ...settings,
      mdfFinish: resolvedMdfFinish,
      colorMdf: normColor,
    };
  }
  const isSolid = preset ? !preset.woodGrain : true;
  const targetPlyId = cabinet.matId && settings.plyMaterials.some((m) => m.id === cabinet.matId)
    ? cabinet.matId
    : settings.defaultPlyId;
  // Preserve explicit per-panel overrides that point to other materials in the library.
  const overrideMatIds = new Set(
    Object.values(cabinet.panelOverrides ?? {})
      .map((ov) => ov?.matId)
      .filter((id): id is string => !!id && id !== targetPlyId),
  );
  return {
    ...settings,
    mdfFinish: resolvedMdfFinish,
    colorPlywood: normColor,
    colorMdf: normColor,
    // colorBack deliberately NOT overwritten: the 5mm back panel must stay
    // visibly different from carcass/fronts (see BACK_PANEL_COLOR).
    colorKick: normColor,
    plyMaterials: settings.plyMaterials.map((material) =>
      material.id === targetPlyId || (!overrideMatIds.has(material.id) && material.id === settings.defaultPlyId)
        ? { ...material, color: normColor, solid: isSolid }
        : material,
    ),
  };
}

/** per-material opacity 0..1 — below 1 the panels become see-through */
const clampOp = (v: number | undefined) => Math.min(1, Math.max(0.05, v ?? 1));
const trans = (v: number | undefined) => {
  const o = clampOp(v);
  return { transparent: o < 1, opacity: o, depthWrite: o >= 1 };
};

const woodTexCache = new Map<string, THREE.CanvasTexture>();
const woodMatCache = new Map<string, THREE.MeshStandardMaterial>();
let activeViewerTheme: "light" | "dark" =
  typeof document !== "undefined" && document.documentElement.classList.contains("dark") ? "dark" : "light";

function getWoodTextureVariant(rx: number, ry: number, rotated: boolean): THREE.CanvasTexture {
  const key = `${rx.toFixed(2)}|${ry.toFixed(2)}|${rotated ? 1 : 0}`;
  const hit = woodTexCache.get(key);
  if (hit) return hit;
  if (woodTexCache.size > 160) {
    const first = woodTexCache.keys().next().value;
    if (first) woodTexCache.delete(first);
  }
  const t = getWoodTexture().clone();
  t.needsUpdate = true;
  t.repeat.set(rx, ry);
  if (rotated) {
    t.center.set(0.5, 0.5);
    t.rotation = Math.PI / 2;
  }
  t.userData.__shared = true;
  woodTexCache.set(key, t);
  return t;
}

const makeMdfFrontMaterial = (S: Settings): THREE.MeshStandardMaterial => {
  const op = clampOp(S.opacityMdf);
  const preset = findCabinetFinishPreset(S.colorMdf);
  const roughness = preset?.roughness ?? 0.55;
  const metalness = preset?.metalness ?? 0.02;
  const clearcoat = preset?.clearcoat ?? 0;
  if (preset?.woodGrain) {
    return new THREE.MeshStandardMaterial({
      map: getWoodTextureVariant(1, 1, true),
      color: S.colorMdf,
      roughness,
      metalness,
      transparent: op < 1,
      opacity: op,
      depthWrite: op >= 1,
    });
  }
  if (clearcoat > 0.1) {
    return new THREE.MeshPhysicalMaterial({
      color: S.colorMdf,
      roughness,
      metalness,
      clearcoat,
      clearcoatRoughness: 0.18,
      ...trans(S.opacityMdf),
    });
  }
  return new THREE.MeshStandardMaterial({ color: S.colorMdf, roughness, metalness, ...trans(S.opacityMdf) });
};

/**
 * Back panel (5mm) display colour: the Settings colour when customised,
 * otherwise the distinct teal-grey. The legacy brown default blended with
 * the carcass, so it is migrated on display (settings value untouched).
 * Exported for tests.
 */
export function resolveBackPanelColor(colorBack: string | undefined | null): string {
  const raw = normalizeHexColor(colorBack ?? "", BACK_PANEL_COLOR);
  return raw === LEGACY_BACK_PANEL_COLOR ? BACK_PANEL_COLOR : raw;
}

/** True for a cabinet back-panel mesh (full or split), not niche/drawer backs. */
export function isBackPanelMesh(o: THREE.Object3D): boolean {
  const u = o.userData ?? {};
  if (u.tag === "back") return true;
  const pk = typeof u.panelKey === "string" ? u.panelKey : "";
  return pk === "back" || pk.startsWith("back:");
}

let backStripeTex: THREE.CanvasTexture | null = null;
/** Subtle diagonal stripes (greyscale, tinted by material colour) so the
 *  thin back panel is unmistakable even in layer/X-ray views. */
function getBackStripeTexture(): THREE.CanvasTexture | undefined {
  if (typeof document === "undefined") return undefined;
  if (backStripeTex) return backStripeTex;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d");
  if (!ctx) return undefined;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = "#cfcfcf";
  ctx.lineWidth = 6;
  // Draw each diagonal also shifted by one tile in x/y so the texture
  // tiles seamlessly (no visible seams at repeat boundaries).
  for (let i = -128; i < 256; i += 32) {
    for (const dx of [-128, 0, 128]) {
      for (const dy of [-128, 0, 128]) {
        ctx.beginPath();
        ctx.moveTo(i + dx, 128 + dy);
        ctx.lineTo(i + 128 + dx, dy);
        ctx.stroke();
      }
    }
  }
  backStripeTex = new THREE.CanvasTexture(c);
  backStripeTex.wrapS = backStripeTex.wrapT = THREE.RepeatWrapping;
  backStripeTex.repeat.set(2, 2);
  backStripeTex.colorSpace = THREE.SRGBColorSpace;
  backStripeTex.anisotropy = 8;
  backStripeTex.userData.__shared = true;
  return backStripeTex;
}

export function makeBackPanelMaterial(S: Settings): THREE.MeshStandardMaterial {
  const stripe = getBackStripeTexture();
  const mat = new THREE.MeshStandardMaterial({
    color: resolveBackPanelColor(S.colorBack),
    ...(stripe ? { map: stripe } : {}),
    roughness: 0.85,
    metalness: 0.02,
    ...trans(S.opacityBack),
  });
  mat.userData.__shared = true;
  mat.userData.isBackPanelMaterial = true;
  return mat;
}

const m = (S: Settings) => {
  const glassOp = clampOp(S.glassOpacity);
  const res = {
    mdf: makeMdfFrontMaterial(S),
    back: makeBackPanelMaterial(S),
    metal: new THREE.MeshStandardMaterial({ color: S.frameColor || "#c9ccd4", roughness: 0.3, metalness: 0.85 }),
    kick: new THREE.MeshStandardMaterial({ color: S.colorKick, roughness: 0.9, ...trans(S.opacityKick) }),
    drawerBox: new THREE.MeshStandardMaterial({ color: S.colorPlywood, roughness: 0.78, metalness: 0.03, ...trans(S.opacityPlywood) }),
    glass: new THREE.MeshStandardMaterial({
      color: S.glassColor || "#bcd8e8",
      roughness: 0.08,
      metalness: 0.1,
      transparent: true,
      opacity: glassOp,
      depthWrite: glassOp >= 1,
    }),
    slot: new THREE.MeshStandardMaterial({ color: "#4a4038", roughness: 1 }),
  };
  Object.values(res).forEach((mat) => {
    mat.userData.__shared = true;
  });
  return res;
};
let mats = m(DEFAULT_SETTINGS_FALLBACK);

let woodOpacity = 1;
/** oak-finish MDF — rendered with the wood texture tinted oak (doors / covers) */
const OAK_MDF_PLY: PlywoodMaterial = { id: "mdf-oak", name: "MDF oak", color: "#a9805a", opacity: 1, grainRot: 0, solid: false };
/** wood-textured plywood material, optionally tinted with a plywood material's color/opacity.
 *  A `solid` material skips the grain texture entirely — flat laminated-board look.
 *  `vert` = grain runs VERTICALLY (along the panel height) — used for every H×D
 *  panel (sides, dividers, doors, L/R covers) so the grain follows H, never D.
 *  `span` = horizontal span panel (top / bottom / shelf / section / splitter,
 *  T-B covers) — the grain MUST follow the panel's length (W), ignoring the
 *  material's 90° grainRot (which is meant for upright doors/sides). Without
 *  this, a 90° grain plywood (e.g. oak) rendered its tops/bottoms/shelves with
 *  the grain running along the DEPTH — reversed. */
function woodMat(w: number, h: number, ply?: PlywoodMaterial, vert = false, span = false): THREE.MeshStandardMaterial {
  const op = ply ? Math.min(1, Math.max(0.05, ply.opacity)) : woodOpacity;
  const rx = Math.round(Math.max(0.5, w / 900) * 4) / 4;
  const ry = Math.round(Math.max(0.5, h / 900) * 4) / 4;
  const rotated = vert || (!span && ply?.grainRot === 90);
  const colorHex = ply?.color ? normalizeHexColor(ply.color) : "";
  const isSolid = !!ply?.solid;
  const cacheKey = `${isSolid ? "S" : "G"}|${colorHex}|${op.toFixed(2)}|${isSolid ? "0|0|0" : `${rx.toFixed(2)}|${ry.toFixed(2)}|${rotated ? 1 : 0}`}`;
  const cached = woodMatCache.get(cacheKey);
  if (cached) return cached;

  if (woodMatCache.size > 240) {
    const first = woodMatCache.keys().next().value;
    if (first) woodMatCache.delete(first);
  }

  if (isSolid) {
    const mat = new THREE.MeshStandardMaterial({
      color: colorHex || "#f2f1ed",
      roughness: 0.62,
      metalness: 0.02,
      transparent: op < 1,
      opacity: op,
      depthWrite: op >= 1,
    });
    mat.userData.__shared = true;
    woodMatCache.set(cacheKey, mat);
    return mat;
  }

  const t = getWoodTextureVariant(rx, ry, rotated);
  const mat = new THREE.MeshStandardMaterial({
    map: t,
    roughness: 0.78,
    metalness: 0.03,
    transparent: op < 1,
    opacity: op,
    depthWrite: op >= 1,
  });
  if (ply) mat.color = new THREE.Color(ply.color);
  mat.userData.__shared = true;
  woodMatCache.set(cacheKey, mat);
  return mat;
}

/** plain-colored plywood boxes (drawer boxes) — matches woodMat's tint & opacity */
function plyBoxMat(ply: PlywoodMaterial): THREE.MeshStandardMaterial {
  const op = Math.min(1, Math.max(0.05, ply.opacity));
  return new THREE.MeshStandardMaterial({
    color: ply.color,
    roughness: 0.78,
    metalness: 0.03,
    transparent: op < 1,
    opacity: op,
    depthWrite: op >= 1,
  });
}

type Tag = "carcass" | "door" | "drawer" | "shelf" | "back" | "handle" | "kick" | "panel";

function box(w: number, h: number, d: number, mat: THREE.Material, tag: Tag, cast = true, panelKey?: string): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.castShadow = cast;
  m.receiveShadow = true;
  m.userData.tag = tag;
  if (panelKey) m.userData.panelKey = panelKey;
  return m;
}

/* ================= labels & dimensions ================= */

function textSprite(text: string, color?: string): THREE.Sprite {
  const isLight = activeViewerTheme === "light";
  const resolvedColor = color ?? (isLight ? "#0369a1" : "#38bdf8");
  const pad = 26;
  const font = "600 58px 'JetBrains Mono', monospace";
  const cv = document.createElement("canvas");
  const ctx0 = cv.getContext("2d")!;
  ctx0.font = font;
  const w = Math.ceil(ctx0.measureText(text).width) + pad * 2;
  cv.width = w;
  cv.height = 104;
  const ctx = cv.getContext("2d")!;
  ctx.font = font;
  ctx.fillStyle = isLight ? "rgba(255,255,255,0.95)" : "rgba(8,13,22,0.88)";
  ctx.strokeStyle = isLight ? "rgba(2,132,199,0.45)" : "rgba(56,189,248,0.48)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(2, 2, cv.width - 4, cv.height - 4, 18);
  else ctx.rect(2, 2, cv.width - 4, cv.height - 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = resolvedColor;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, cv.width / 2, cv.height / 2 + 2);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  const h = 120;
  sp.scale.set((h * cv.width) / cv.height, h, 1);
  sp.renderOrder = 5;
  return sp;
}

function dimLine(p1: THREE.Vector3, p2: THREE.Vector3, label: string, color?: string): THREE.Group {
  const isLight = activeViewerTheme === "light";
  const resolvedColor = color ?? (isLight ? "#0369a1" : "#38bdf8");
  const g = new THREE.Group();
  const mat = new THREE.LineBasicMaterial({ color: resolvedColor, transparent: true, opacity: 0.95, depthTest: false });
  const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([p1, p2]), mat);
  l.renderOrder = 4;
  g.add(l);
  const dir = p2.clone().sub(p1).normalize();
  const perp = new THREE.Vector3(-dir.y, dir.x, 0);
  if (perp.lengthSq() < 0.01) perp.set(0, 1, 0);
  [p1, p2].forEach((p) => {
    const a = p.clone().addScaledVector(perp, 22);
    const b = p.clone().addScaledVector(perp, -22);
    const t = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), mat);
    t.renderOrder = 4;
    g.add(t);
  });
  const sp = textSprite(label, resolvedColor);
  sp.position.copy(p1.clone().add(p2).multiplyScalar(0.5).addScaledVector(perp, 115));
  g.add(sp);
  return g;
}

/* ================= animation records ================= */

interface DoorAnim {
  node: THREE.Object3D;
  base: number; // base rotation.y (swing) or base position.x (slide)
  sign: number;
  cur: number;
  mode: "swing" | "slide" | "flap";
  dist: number; // slide distance for sliding doors
}
interface DrawerAnim {
  node: THREE.Object3D;
  baseZ: number;
  dist: number;
  cur: number;
  /** Internal drawer behind a door: only slides out once doors are open. */
  hidden?: boolean;
}

export interface ExplodeEntry {
  node: THREE.Object3D;
  /** assembled local position (captured at build time, before open/explode) */
  base: THREE.Vector3;
  /** full explode offset in cabinet-local mm (front = +z) */
  off: THREE.Vector3;
  kind: string;
}

export interface BuiltCabinet {
  /** cabinet id (instance key in room/assembly views, may carry a #n suffix) */
  cabId?: string;
  group: THREE.Group;
  doors: DoorAnim[];
  drawers: DrawerAnim[];
  dims: THREE.Group;
  width: number;
  height: number;
  depth: number;
  /** cached explode transforms (built once at build time) */
  explodeEntries?: ExplodeEntry[];
  /** current component-explode amount applied to this cabinet (0..1) */
  explodeK?: number;
}

/* ================= Hide Fronts (see inside) ================= */

/**
 * True for a FRONT object: door / flap / fixed panel, glass door, drawer
 * front, handle, studio door, or the room-decor oven/microwave front.
 * Carcass, shelves, drawer BOXES, dividers, backs and worktop/stone/tile
 * decor are NOT fronts and stay visible. Exported for tests.
 */
export function isFrontObject(o: THREE.Object3D): boolean {
  const u = o.userData ?? {};
  if (u.isMdfDoor || u.isGlassDoor || u.isMdfDoorVisual || u.isStudioDoor) return true;
  if (u.tag === "door" || u.tag === "handle") return true;
  if (u.panelKey === "drawer-front") return true;
  if (u.decor === "appliance" || u.decor === "steel") return true;
  return false;
}

/** Topmost front objects under a root (never a child of another front). */
export function collectFrontObjects(root: THREE.Object3D): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  const walk = (o: THREE.Object3D) => {
    if (o !== root && isFrontObject(o)) {
      out.push(o);
      return;
    }
    for (const child of o.children) walk(child);
  };
  walk(root);
  return out;
}

export interface FrontVisibilityEntry {
  obj: THREE.Object3D;
  vis: boolean;
}

/**
 * Hide/show all fronts under the roots, restoring the EXACT previous
 * visibility first (so toggling off returns doors/drawers to whatever
 * open/closed/hidden state they had). Returns the new backup entries.
 * Exported for tests; the viewer keeps the entries across rebuilds.
 */
export function applyFrontsHidden(
  roots: THREE.Object3D[],
  hidden: boolean,
  backups: FrontVisibilityEntry[],
): FrontVisibilityEntry[] {
  for (const entry of backups) entry.obj.visible = entry.vis;
  if (!hidden) return [];
  const seen = new Set<THREE.Object3D>();
  const entries: FrontVisibilityEntry[] = [];
  for (const root of roots) {
    for (const obj of collectFrontObjects(root)) {
      if (seen.has(obj)) continue;
      seen.add(obj);
      entries.push({ obj, vis: obj.visible });
      obj.visible = false;
    }
  }
  return entries;
}

/** Drawer-box explode travel (fronts travel further — see collectExplodeEntries).
 *  Moderate + capped: a 600mm-deep cabinet's box comes out 200mm, its front
 *  350mm total — readable without parts flying into the next cabinet. */
export function drawerExplodeOffsetMm(depth: number): number {
  return Math.min(0.34 * Math.max(1, depth), 200);
}

/** Full-explode offset caps (mm, cabinet-local). Small cabinets scale down
 *  proportionally below these; nothing ever travels further. */
export const EXPLODE_CAPS_MM = {
  front: 350,
  drawerBox: 200,
  side: 180,
  top: 200,
  back: 200,
  shelfZ: 100,
  coverBeyond: 40,
} as const;

/**
 * Single-fit guard for explode camera framing — the fix for the camera
 * "jam" (zoom in/out continuously while exploded). Every explode change
 * (preset click, slider tick, reset) begins a new token; a fit may be
 * CLAIMED at most once per token, and only by the newest token. Stale
 * debounce timers, tick-loop settle checks, resize handlers and repeated
 * React calls with the same value can therefore never refit the camera.
 * Exported for tests.
 */
export class ExplodeFitScheduler {
  private token = 0;
  private claimedToken = 0;
  /** explode target the camera was last fitted for */
  fittedTarget = 0;
  /** fits actually claimed (diagnostics / tests) */
  fitCount = 0;
  /** Start a new explode change; returns its token (invalidates older). */
  beginChange(): number { return ++this.token; }
  /** Cancel any pending fit without starting a change (user grabbed camera). */
  invalidate(): void { this.token++; }
  get currentToken(): number { return this.token; }
  /** Claim the ONE fit allowed for this change. False = stale/duplicate. */
  claim(token: number, target: number): boolean {
    if (token !== this.token || token === this.claimedToken) return false;
    this.claimedToken = token;
    this.fittedTarget = target;
    this.fitCount++;
    return true;
  }
}

/** Panel-ID labels / badges are OFF by default while exploded (clean view);
 *  the Labels toggle turns them on. */
export const DEFAULT_EXPLODED_LABELS = false;

/**
 * Per-cabinet component-explode scale (multiplier on the global k).
 * Single cabinet: full. Many cabinets + one selected: ONLY the selected
 * cabinet explodes (full offsets), the rest stay assembled so a room does
 * not turn into flying parts. Many + none selected: all explode gently
 * (0.55) so neighbours do not collide. Ids may be instance keys
 * ("cabId#2") while the selection carries the real cabinet id.
 */
export function explodeScaleForCabinet(
  cabId: string | null | undefined,
  selectedCabId: string | null | undefined,
  builtCount: number,
): number {
  if (builtCount <= 1) return 1;
  if (!selectedCabId) return 0.55;
  const base = (id: string) => (id.includes("#") ? id.split("#")[0] : id);
  return cabId && base(cabId) === base(selectedCabId) ? 1 : 0;
}

const OPEN_ANGLE = (100 * Math.PI) / 180;
const FLAP_OPEN_ANGLE = (100 * Math.PI) / 180;

/**
 * Apply door/drawer open transforms in cabinet-local space (front = +z).
 * Swing doors rotate about their vertical hinge edge outward; lift-up
 * flaps rotate about their TOP edge so the bottom edge lifts up and out;
 * sliding doors translate sideways; drawers translate along +z (the
 * cabinet front normal) with front + box together. Parent room rotation
 * (back 0 / left 90 / island 180 / right 270) carries these local
 * motions to the correct world direction. Exported for tests.
 */
export function applyBuiltOpenState(b: BuiltCabinet, doorsOpen: boolean, drawersOpen: boolean, instant = false) {
  for (const d of b.doors) {
    if (instant) d.cur = doorsOpen ? 1 : 0;
    if (d.mode === "swing") d.node.rotation.y = d.base + d.sign * d.cur * OPEN_ANGLE;
    else if (d.mode === "flap") d.node.rotation.x = -d.cur * FLAP_OPEN_ANGLE;
    else d.node.position.x = d.base + d.sign * d.cur * d.dist;
  }
  for (const dr of b.drawers) {
    if (instant) dr.cur = drawersOpen && (!dr.hidden || doorsOpen) ? 1 : 0;
    // Compose with component explode: the drawer group also carries the
    // explode travel, so opening must add to it, never overwrite it.
    dr.node.position.z = dr.baseZ + dr.cur * dr.dist + (b.explodeK ?? 0) * drawerExplodeOffsetMm(b.depth);
  }
}

/* ================= component explode (mm space, cabinet-local) ================= */

/**
 * Build the explode transform list for one cabinet ONCE, while it is still
 * exactly assembled. Offsets are cabinet-local (left -x, right +x, top +y,
 * bottom -y, back -z, fronts +z), so the parent room rotation
 * (back 0 / left 90 / island 180 / right 270) carries every part along the
 * correct world direction — no world-axis math.
 *
 * Door leaves move by their PIVOT group and drawer boxes by their drawer
 * group, never by the meshes inside them: offsetting a leaf mesh inside a
 * rotated hinge pivot made open doors/flaps fly sideways, and offsetting
 * every drawer mesh by the same amount glued the front to the box and
 * double-counted the open slide. Handles/engraving/glass frames are
 * children of the pivot/front, so they travel with their leaf exactly.
 * Drawer fronts (+ handle) travel further than the box so the front
 * separates from the box. Magnitudes are capped so tall/wide cabinets do
 * not fling parts metres away.
 */
export function collectExplodeEntries(b: BuiltCabinet): ExplodeEntry[] {
  const W = Math.max(1, b.width);
  const H = Math.max(1, b.height);
  const D = Math.max(1, b.depth);
  const entries: ExplodeEntry[] = [];
  // Moderate, capped offsets (see EXPLODE_CAPS_MM): proportional on small
  // cabinets, never more than the cap on big ones.
  const doorOff = Math.min(0.6 * D, EXPLODE_CAPS_MM.front);
  const drawerOff = drawerExplodeOffsetMm(D);
  const frontExtra = Math.max(0, doorOff - drawerOff); // front total = doorOff
  const sideOff = Math.min(0.3 * W, EXPLODE_CAPS_MM.side);
  const topOff = Math.min(0.25 * H, EXPLODE_CAPS_MM.top);
  const bottomOff = Math.min(0.08 * H, 60);
  const add = (node: THREE.Object3D, off: THREE.Vector3, kind: string) => {
    entries.push({ node, base: node.position.clone(), off, kind });
  };

  // Animated groups first; their descendants are not moved individually.
  const grouped = new Set<THREE.Object3D>();
  for (const d of b.doors) {
    add(d.node, new THREE.Vector3(0, 0, doorOff), "door-pivot");
    d.node.traverse((o) => grouped.add(o));
  }
  for (const dr of b.drawers) {
    add(dr.node, new THREE.Vector3(0, 0, drawerOff), "drawer-box");
    dr.node.traverse((o) => grouped.add(o));
    // Front + handle separate from the box.
    for (const child of dr.node.children) {
      const tag = child.userData?.tag as Tag | undefined;
      const pk = String(child.userData?.panelKey ?? "");
      if (pk === "drawer-front" || tag === "handle") {
        add(child, new THREE.Vector3(0, 0, frontExtra), "drawer-front");
      }
    }
  }

  b.group.updateWorldMatrix(true, true);
  const local = new THREE.Vector3();
  b.group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    // Assembled base position for x-ray heuristics — captured now, not
    // lazily after a part may already have been moved.
    if (mesh.userData.basePos === undefined) mesh.userData.basePos = mesh.position.clone();
    if (grouped.has(mesh)) return;
    const tag = mesh.userData?.tag as Tag | undefined;
    const explodeWith = mesh.userData?.explodeWith as string | undefined;
    if (!tag && !explodeWith) return;
    if (tag === "panel") return;
    const pk = String(mesh.userData?.panelKey ?? "");
    let gw = 0;
    let gh = 0;
    let gd = 0;
    if (mesh.geometry) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const bb = mesh.geometry.boundingBox;
      if (bb) {
        gw = bb.max.x - bb.min.x;
        gh = bb.max.y - bb.min.y;
        gd = bb.max.z - bb.min.z;
      }
    }
    // Cabinet-local centre (group is identity at build time; worldToLocal
    // keeps this correct even if collected after placement).
    mesh.getWorldPosition(local);
    b.group.worldToLocal(local);
    const relY = THREE.MathUtils.clamp(local.y / H, 0, 1);
    const off = new THREE.Vector3();
    let kind = tag ?? explodeWith ?? "part";

    if (tag === "back" || pk === "back" || pk.startsWith("back:")) {
      off.z = -Math.min(0.34 * D, EXPLODE_CAPS_MM.back);
      kind = "back";
    } else if (tag === "door" || tag === "handle") {
      // Fixed front panel (animated leaves move via their pivot above).
      off.z = doorOff;
      kind = "front";
    } else if (tag === "drawer") {
      off.z = drawerOff;
      kind = "drawer-box";
    } else if (tag === "kick" || pk.startsWith("kick")) {
      off.y = -Math.min(0.04 * H, 35);
      if (pk === "kick-side") {
        off.x = (local.x < W / 2 ? -1 : 1) * Math.min(0.1 * W, 50);
        off.z = Math.min(0.15 * D, 90);
      } else {
        off.z = Math.min(0.23 * D, 140);
      }
      kind = "kick";
    } else if (tag === "shelf" || explodeWith === "shelf") {
      off.y = (relY - 0.5) * Math.min(0.09 * H, 80);
      off.z = Math.min(0.17 * D, EXPLODE_CAPS_MM.shelfZ);
      kind = "shelf";
    } else if (explodeWith === "rail") {
      off.y = (relY - 0.5) * Math.min(0.07 * H, 60);
      off.z = Math.min(0.17 * D, EXPLODE_CAPS_MM.shelfZ);
      kind = "rail";
    } else if (tag === "carcass") {
      if (pk === "side-L" || pk === "left" || pk === "left-side") {
        off.x = -sideOff;
        kind = "side-left";
      } else if (pk === "side-R" || pk === "right" || pk === "right-side") {
        off.x = sideOff;
        kind = "side-right";
      } else if (pk === "cover-L") {
        off.x = -(sideOff + EXPLODE_CAPS_MM.coverBeyond);
        kind = "cover-left";
      } else if (pk === "cover-R") {
        off.x = sideOff + EXPLODE_CAPS_MM.coverBeyond;
        kind = "cover-right";
      } else if (pk === "cover-T") {
        off.y = topOff + EXPLODE_CAPS_MM.coverBeyond;
        kind = "cover-top";
      } else if (pk === "cover-B") {
        off.y = -(bottomOff + 30);
        off.z = Math.min(0.13 * D, 80);
        kind = "cover-bottom";
      } else if (pk === "bottom") {
        off.y = -bottomOff;
        off.z = Math.min(0.13 * D, 80);
        kind = "bottom";
      } else if (pk === "top") {
        off.y = topOff;
        kind = "top";
      } else if (pk.startsWith("row:") || pk.startsWith("section:")) {
        off.y = (relY - 0.5) * Math.min(0.1 * H, 90);
        off.z = Math.min(0.13 * D, 80);
        kind = "row-divider";
      } else if (pk.startsWith("upright:") || pk.startsWith("divider:") || pk.startsWith("div:") || pk.startsWith("up:")) {
        // Internal uprights come forward out of the carcass, never sideways
        // through a side panel.
        off.z = Math.min(0.2 * D, 120);
        kind = "upright";
      } else if (gd <= 26 && gh > H * 0.4 && local.z < D * 0.15) {
        // Decorative niche / MDF back panel inside the carcass.
        off.z = -Math.min(0.2 * D, 120);
        kind = "niche-back";
      } else if (gw <= 26 && gh > 80) {
        // Unlabelled thin vertical: slot strip / hidden-box wall at an edge
        // travels with its side; a central partition comes forward.
        if (local.x < W * 0.12) { off.x = -sideOff; kind = "side-left"; }
        else if (local.x > W * 0.88) { off.x = sideOff; kind = "side-right"; }
        else { off.z = Math.min(0.2 * D, 120); kind = "upright"; }
      } else if (gh <= 26) {
        // Unlabelled horizontal panel (splitter / section).
        off.y = (relY - 0.5) * Math.min(0.1 * H, 90);
        off.z = Math.min(0.13 * D, 80);
        kind = "row-divider";
      } else {
        off.y = Math.min(0.14 * H * (0.35 + 0.65 * relY), 120);
        kind = "carcass";
      }
    }
    if (off.lengthSq() > 0) add(mesh, off, kind);
  });
  return entries;
}

/**
 * Apply component explode to one cabinet. k=0 restores every part to its
 * exact assembled position. Composes with door/drawer open state: sliding
 * doors keep their sideways slide, drawers keep their open slide on top of
 * the explode travel, swing/flap leaves rotate about the moved pivot.
 */
export interface ExplodeNeighbourScale {
  /** sides/covers sideways travel scale (<1 when flush neighbours exist) */
  side?: number;
  /** back panel rearward travel scale (<1 against a wall) */
  back?: number;
  /** top panel upward travel scale (<1 under a worktop/upper row) */
  top?: number;
}

export function applyBuiltExplode(b: BuiltCabinet, k: number, neighbour?: ExplodeNeighbourScale) {
  const kk = Math.max(0, Math.min(1, k));
  if (!b.explodeEntries) b.explodeEntries = collectExplodeEntries(b);
  b.explodeK = kk;
  const doorByNode = new Map(b.doors.map((d) => [d.node, d] as const));
  const drawerByNode = new Map(b.drawers.map((d) => [d.node, d] as const));
  for (const e of b.explodeEntries) {
    const dr = drawerByNode.get(e.node);
    if (dr) {
      e.node.position.set(e.base.x, e.base.y, dr.baseZ + dr.cur * dr.dist + e.off.z * kk);
      continue;
    }
    const d = doorByNode.get(e.node);
    if (d && d.mode === "slide") {
      e.node.position.set(d.base + d.sign * d.cur * d.dist, e.base.y + e.off.y * kk, e.base.z + e.off.z * kk);
      continue;
    }
    const off = e.off;
    if (neighbour && (neighbour.side !== undefined || neighbour.back !== undefined || neighbour.top !== undefined)) {
      // Flush neighbours / wall / worktop: shrink only the travel that
      // would interpenetrate them; fronts/shelves/drawers keep full travel.
      let sx = 1, sy = 1, sz = 1;
      if (e.kind === "side-left" || e.kind === "side-right" || e.kind === "cover-left" || e.kind === "cover-right") sx = neighbour.side ?? 1;
      else if (e.kind === "back" || e.kind === "niche-back") sz = neighbour.back ?? 1;
      else if (e.kind === "top" || e.kind === "cover-top") sy = neighbour.top ?? 1;
      else if (e.kind === "kick") sx = neighbour.side ?? 1;
      e.node.position.set(e.base.x + off.x * sx * kk, e.base.y + off.y * sy * kk, e.base.z + off.z * sz * kk);
      continue;
    }
    e.node.position.copy(e.base).addScaledVector(off, kk);
  }
}

/* ================= cabinet builder (mm space) ================= */

export function buildCabinetGroup(cab: Cabinet, S: Settings): BuiltCabinet {
  const T = S.bodyThk;
  const kick = kickH(cab, S);
  const BH = boxHeight(cab, S);
  const grp = new THREE.Group();
  const doors: DoorAnim[] = [];
  const drawers: DrawerAnim[] = [];
  const dims = new THREE.Group();

  const totalD = totalCabinetDepth(cab, S);

  const prevHandleStyle = activeHandleStyle;
  const prevHandleFinish = activeHandleFinish;
  activeHandleStyle = cab.handleStyle ?? "bar";
  activeHandleFinish = cab.handleFinish ?? null;
  try {
  if (isCorner(cab.type)) buildCorner3D(cab, S, grp, doors, plyMaterialOf(S, cab));
  else if (stackOn(cab)) {
    // stacked boxes — each box is its own mini-carcass (own sides/top/bottom/back)
    const D = effectiveCarcassDepth(cab, S);
    const heights = stackedHeights(cab);
    const fullH = heights.reduce((a, h) => a + h, 0) - kick;
    // Carcass spans -D..0; applied back veneer adds behind -D to -totalD.
    const z0 = -D;
    let yBase = kick;
    heights.forEach((bh, bi) => {
      const bKick = bi === 0 ? kick : 0;
      const bH = Math.max(40, bh - bKick);
      const wg = new THREE.Group();
      wg.position.set(0, yBase, z0);
      grp.add(wg);
      buildWing3D(cab, S, cab.width, D, bH, wg, doors, drawers, T, plyMaterialOf(S, cab), {
        boxIndex: bi,
        skipKick: bi > 0,
        skipFullDoors: true,
        fullH,
      });
      yBase += bH;
    });
    // full-height doors span the entire stack — drawn once at cabinet level
    const wgF = new THREE.Group();
    wgF.position.set(0, kick, z0);
    grp.add(wgF);
    buildFullDoors3D(cab, S, cab.width, D, fullH, wgF, doors, T);
  } else {
    const D = effectiveCarcassDepth(cab, S);
    const wg = new THREE.Group();
    // Carcass spans -D..0; applied back veneer sits at -D - backT..-D (total = D + backT).
    wg.position.set(0, kick, -D);
    grp.add(wg);
    buildWing3D(cab, S, cab.width, D, BH, wg, doors, drawers, T, plyMaterialOf(S, cab), { fullH: BH });
  }

  buildDims(cab, S, dims);
  grp.add(dims);

  // cover panels (L / R / T / B): real MDF / plywood panels attached to the cabinet
  (cab.covers ?? []).forEach((cv) => buildCover3D(cab, S, cv, grp, kick));

  // tag the group so raycasting can identify which cabinet was clicked
  grp.userData = { cabId: cab.id, cab };

  const built: BuiltCabinet = { cabId: cab.id, group: grp, doors, drawers, dims, width: cab.width, height: cab.height, depth: totalD, explodeK: 0 };
  // Capture explode transforms while exactly assembled (before any
  // door/drawer opening or room placement can move a part).
  built.explodeEntries = collectExplodeEntries(built);
  return built;
  } finally {
    activeHandleStyle = prevHandleStyle;
    activeHandleFinish = prevHandleFinish;
  }
}

/**
 * Render one cover panel in 3D. L/R panels stand vertically on the side face
 * (full height × full depth); T/B panels lie horizontally on the top/bottom face.
 * Dimensions come from coverPanelDims (single source of truth with the cut list
 * and 2D): T/B covers ALWAYS span the cabinet + any L/R cover thicknesses and
 * are centered on the assembly (coverCenterX), so raising the width grows them
 * evenly on BOTH sides and a top/bottom added after left/right covers still
 * covers everything. L/R panels keep their typed size.
 */
function buildCover3D(cab: Cabinet, S: Settings, cv: CoverPanel, grp: THREE.Group, kick: number) {
  // material: plywood covers can pick ANY library material (matId); MDF covers
  // pick a finish — white = flat laminated · oak = oak-tinted grain texture.
  const mat = cv.mat ?? "mdf";
  // thk 0 = auto (plywood → bodyThk, MDF → mdfThk) — the SAME rule as the cut
  // list, nesting and the 2D front view. Without this a 0 became a zero-thick
  // mesh and the panel vanished in 3D / 360°.
  const dims = coverPanelDims(cab, S, cv);
  const finish = cv.finish ?? "white";
  const mdfColorPreset = findCabinetFinishPreset(S.colorMdf);
  const customMdfWoodPly: PlywoodMaterial | undefined =
    mat === "mdf" && (cab.roomFinishColor || cab.plan?.finishColor) && mdfColorPreset?.woodGrain
      ? { ...OAK_MDF_PLY, color: S.colorMdf }
      : undefined;
  const ply = mat === "plywood" ? plyMaterialById(S, cv.matId ?? cab.matId) : customMdfWoodPly ?? OAK_MDF_PLY;
  // grain always follows the cabinet W or H — never D:
  //   L/R covers are H×D panels → grain VERTICAL along the height
  //   T/B covers are W×D panels → grain HORIZONTAL along the width
  const vert = cv.side === "L" || cv.side === "R";
  const mat3 =
    mat === "plywood"
      ? woodMat(vert ? dims.h : dims.w, vert ? dims.w : dims.h, ply, vert, !vert)
      : finish === "oak" || !!customMdfWoodPly
        ? woodMat(vert ? dims.h : dims.w, vert ? dims.w : dims.h, ply, vert, !vert)
        : mats.mdf;
  let mesh: THREE.Mesh;
  if (isCorner(cab.type) && (cv.side === "T" || cv.side === "B")) {
    const poly = buildCornerCoverOutline(cab, {
      extendE3: Boolean(cv.extendE3),
      extendE4: Boolean(cv.extendE4),
    });
    const geo = new THREE.ExtrudeGeometry(
      new THREE.Shape(poly.outline.map(([px, py]) => new THREE.Vector2(px, py))),
      { depth: dims.thk, bevelEnabled: false },
    );
    mesh = new THREE.Mesh(geo, mat3);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(poly.offsetX, cv.side === "T" ? cab.height : -kick - dims.thk, -poly.offsetZ);
    mesh.userData.tag = "carcass";
    mesh.userData.panelKey = cv.side === "T" ? "cover-T" : "cover-B";
  } else if (cv.side === "L") {
    // vertical panel on the left face: thk(x) × h(y) × w(z, =depth)
    mesh = box(dims.thk, dims.h, dims.w, mat3, "carcass");
    mesh.position.set(-dims.thk / 2, dims.h / 2, -dims.w / 2);
  } else if (cv.side === "R") {
    mesh = box(dims.thk, dims.h, dims.w, mat3, "carcass");
    mesh.position.set(cab.width + dims.thk / 2, dims.h / 2, -dims.w / 2);
  } else if (cv.side === "T") {
    // horizontal panel on top: w(x) × thk(y) × depth(z), centered on the
    // assembly (cabinet + L/R covers) so it grows evenly on both sides
    mesh = box(dims.w, dims.thk, dims.h, mat3, "carcass");
    mesh.position.set(coverCenterX(cab, S), cab.height + dims.thk / 2, -dims.h / 2);
  } else {
    // bottom panel: w(x) × thk(y) × depth(z), below the kick
    mesh = box(dims.w, dims.thk, dims.h, mat3, "carcass");
    mesh.position.set(coverCenterX(cab, S), -kick - dims.thk / 2, -dims.h / 2);
  }
  mesh.userData.tag = "carcass";
  mesh.userData.panelKey = `cover-${cv.side}`;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  grp.add(mesh);
}

interface WingOpts {
  /** stacked boxes: only render the rows belonging to this box (0-based) */
  boxIndex?: number;
  /** stacked boxes: the toe kick is drawn by the cabinet-level builder, not the wing */
  skipKick?: boolean;
  /** stacked boxes: full-height doors are drawn at cabinet level, skip them here */
  skipFullDoors?: boolean;
  /** total carcass height a `full` door spans (whole cabinet, all rows/boxes) */
  fullH?: number;
}

function buildWing3D(
  cab: Cabinet,
  S: Settings,
  w: number,
  d: number,
  BH: number,
  wg: THREE.Group,
  doors: DoorAnim[],
  drawersAcc: DrawerAnim[],
  T: number,
  ply: PlywoodMaterial,
  o?: WingOpts,
) {
  const gap = S.doorGap;

  // column indices that carry a full-height door — non-full doors in those columns
  // must be suppressed (the full door spans the whole carcass, drawn once at the
  // cabinet level) so we don't get one door per box.
  const fullDoorCols = new Set<number>();
  cab.rows.forEach((r) => r.columns.forEach((c, ci) => {
    if (c.door && c.door.full) fullDoorCols.add(ci);
  }));

  const method = resolveCabinetMethod(cab, S);
  const joint = solveCarcassJoints(cab, S, method, BH, frontThk(cab, S), backThkOf(cab, S));
  const panelPly = (key: string): PlywoodMaterial => {
    const resolved = resolvePanelAppearance(cab, S, key, "carcass");
    return {
      ...ply,
      color: resolved.color,
      opacity: resolved.opacity,
      solid: resolved.solid,
      grainRot: resolved.grainRot,
    };
  };
  const panelMat = (key: string, mw: number, mh: number, vert = false, span = false): THREE.Material => {
    const ov = cab.panelOverrides?.[key];
    if (!ov?.matId && ov?.finish === "white") return mats.mdf;
    if (!ov?.matId && ov?.finish === "oak") {
      return woodMat(mw, mh, { ...OAK_MDF_PLY, color: "#a9805a", opacity: clampOp(S.opacityMdf) }, vert, span);
    }
    return woodMat(mw, mh, panelPly(key), vert, span);
  };
  const sideYMid = joint.sideYOffset + joint.sideH / 2;

  // carcass — side panels (notched polygon for L / C)
  const mkSide = (xPos: number, key: "side-L" | "side-R") => {
    if (isNotched(cab.type)) {
      const pts = sidePanelOutline(cab, joint.sideH, d);
      const shape = new THREE.Shape(pts.map(([px, py]) => new THREE.Vector2(px, py)));
      const geo = new THREE.ExtrudeGeometry(shape, { depth: T, bevelEnabled: false });
      const m = new THREE.Mesh(geo, panelMat(key, d, joint.sideH));
      m.rotation.y = -Math.PI / 2; // shape-x → +z (depth), extrusion → −x
      m.position.set(xPos + T, joint.sideYOffset, 0);
      m.castShadow = true;
      m.receiveShadow = true;
      m.userData.tag = "carcass";
      m.userData.panelKey = key;
      wg.add(m);
      return m;
    }
    const s = box(T, joint.sideH, d, panelMat(key, joint.sideH, d, true), "carcass", true, key);
    s.position.set(xPos + T / 2, sideYMid, d / 2);
    wg.add(s);
    return s;
  };
  mkSide(0, "side-L");
  mkSide(w - T, "side-R");

  // linear slot — dark groove strip on the inner face of the chosen side panel(s)
  const slotV = cab.slot ?? "none";
  if (slotV !== "none" && !isNotched(cab.type)) {
    const sw = Math.max(6, S.slotWidth);
    const slotFromFront = cab.slotFromFront != null && cab.slotFromFront > 0 ? cab.slotFromFront : S.slotFromFront;
    const zc = d - Math.max(sw, slotFromFront);
    if (slotV === "left" || slotV === "both") {
      const st = box(3, joint.sideH, sw, mats.slot, "carcass");
      st.position.set(T + 1.5, sideYMid, zc);
      wg.add(st);
    }
    if (slotV === "right" || slotV === "both") {
      const st = box(3, joint.sideH, sw, mats.slot, "carcass");
      st.position.set(w - T - 1.5, sideYMid, zc);
      wg.add(st);
    }
  }

  // bottom & top panels honoring Overpass / Underpass, 2-rail stretchers, and 3-rail Kitchen Sink top
  if (cab.bottomPanelMode === "rails") {
    const botRailD = Math.min(d, resolvedBottomRailDepth(cab));
    const rearBotRail = box(joint.bottomW, T, botRailD, panelMat("bottom", joint.bottomW, botRailD, false, true), "carcass", true, "bottom");
    rearBotRail.position.set(w / 2, T / 2, botRailD / 2);
    wg.add(rearBotRail);
    const frontBotRail = box(joint.bottomW, T, botRailD, panelMat("bottom", joint.bottomW, botRailD, false, true), "carcass", true, "bottom");
    frontBotRail.position.set(w / 2, T / 2, d - botRailD / 2);
    wg.add(frontBotRail);
  } else {
    const bottom = box(joint.bottomW, T, d, panelMat("bottom", joint.bottomW, d, false, true), "carcass", true, "bottom");
    bottom.position.set(w / 2, T / 2, d / 2);
    wg.add(bottom);
  }
  if (cab.boxType === "sink") {
    const sinkRailD = Math.min(d, resolvedTopRailDepth(cab));
    const frontFlat = box(joint.topW, T, sinkRailD, panelMat("top", joint.topW, sinkRailD, false, true), "carcass", true, "top");
    frontFlat.position.set(w / 2, BH - T / 2, d - sinkRailD / 2);
    wg.add(frontFlat);
    const frontApron = box(joint.topW, sinkRailD, T, panelMat("top", joint.topW, sinkRailD, false, true), "carcass", true, "top");
    frontApron.position.set(w / 2, BH - T - sinkRailD / 2, d - T / 2);
    wg.add(frontApron);
    const rearFlat = box(joint.topW, T, sinkRailD, panelMat("top", joint.topW, sinkRailD, false, true), "carcass", true, "top");
    rearFlat.position.set(w / 2, BH - T / 2, sinkRailD / 2);
    wg.add(rearFlat);
  } else if (cab.topPanelMode === "rails") {
    const topRailD = Math.min(d, resolvedTopRailDepth(cab));
    const rearTopRail = box(joint.topW, T, topRailD, panelMat("top", joint.topW, topRailD, false, true), "carcass", true, "top");
    rearTopRail.position.set(w / 2, BH - T / 2, topRailD / 2);
    wg.add(rearTopRail);
    const frontTopRail = box(joint.topW, T, topRailD, panelMat("top", joint.topW, topRailD, false, true), "carcass", true, "top");
    frontTopRail.position.set(w / 2, BH - T / 2, d - topRailD / 2);
    wg.add(frontTopRail);
  } else {
    const top = box(joint.topW, T, d, panelMat("top", joint.topW, d, false, true), "carcass", true, "top");
    top.position.set(w / 2, BH - T / 2, d / 2);
    wg.add(top);
  }

  const backPlan = resolveCabinetBackPlan(
    cab,
    S,
    o?.boxIndex !== undefined
      ? {
          boxIndex: o.boxIndex,
          boxRows: cab.rows.filter((r) => (r.box ?? 0) === o.boxIndex),
          boxH: BH,
        }
      : { boxH: BH },
  );
  if (backPlan.mode !== "none") {
    const backT = backThkOf(cab, S);
    // The cabinet back panel ALWAYS gets the distinct back material in 3D
    // (even a plywood back or a panel override) so it can be told apart
    // from carcass/fronts at a glance. Manufacturing material unchanged.
    const backMatFor = (_bw: number, _bh: number, _key = "back") => mats.back;
    const zBack = joint.backMode === "applied" ? -backT / 2 : joint.backInsetFromRear + backT / 2;
    if (backPlan.mode === "full") {
      if (joint.backMode === "applied") {
        const back = box(w - 2, BH - 2, backT, backMatFor(w, BH), "back", false, "back");
        back.position.set(w / 2, BH / 2, zBack);
        wg.add(back);
      } else {
        const backSpanW = Math.max(20, joint.insideW + (joint.backMode === "inset" ? -1 : joint.grooveDepthMm * 2 - 1));
        const backSpanH = Math.max(20, BH - 2 * T + (joint.backMode === "inset" ? -1 : joint.grooveDepthMm * 2 - 1));
        const back = box(backSpanW, backSpanH, backT, backMatFor(backSpanW, backSpanH), "back", false, "back");
        back.position.set(w / 2, BH / 2, zBack);
        wg.add(back);
      }
    } else {
      for (const p of backPlan.panels) {
        const back = box(p.dispW, p.dispH, backT, backMatFor(p.dispW, p.dispH, `back:${p.id}`), "back", false, `back:${p.id}`);
        back.position.set(p.dispX + p.dispW / 2, p.dispY + p.dispH / 2, zBack);
        wg.add(back);
      }
    }
  }

  // toe kick box or adjustable levelling legs
  const kick = kickH(cab, S);
  if (kick > 0 && !o?.skipKick) {
    if (joint.plinthMode === "legs") {
      const legMat = new THREE.MeshStandardMaterial({ color: "#1e293b", roughness: 0.5, metalness: 0.4 });
      const legPositions = w >= 850 ? [45, w / 2, w - 45] : [45, w - 45];
      const legZs = [45, Math.max(60, d - S.kickDepth - 25)];
      for (const lx of legPositions) {
        for (const lz of legZs) {
          const leg = new THREE.Mesh(new THREE.CylinderGeometry(16, 18, kick, 12), legMat);
          leg.position.set(lx, -kick / 2, lz);
          leg.castShadow = true;
          leg.userData.tag = "kick";
          wg.add(leg);
        }
      }
    } else {
      const sideDepth = Math.max(20, d - 75 - T);
      const frontW = Math.max(20, w - 10);
      const front = box(frontW, kick - 2, T, mats.kick, "kick", false, "kick-front");
      front.position.set(w / 2, -kick / 2 - 1, d - 75 - T / 2);
      wg.add(front);
      [5 + T / 2, w - 5 - T / 2].forEach((sx) => {
        const side = box(T, kick - 2, sideDepth, mats.kick, "kick", false, "kick-side");
        side.position.set(sx, -kick / 2 - 1, sideDepth / 2);
        wg.add(side);
      });
    }
  }

  // rows & columns
  let y0 = 0;
  let rowIdx = 0;
  cab.rows.forEach((r) => {
    if (o?.boxIndex !== undefined && (r.box ?? 0) !== o.boxIndex) return;
    const rowTop = y0 + r.h;
    const lays = columnLayout(cab, r, S);
    if (rowIdx++ > 0) {
      const sec = box(w - 2 * T, T, d, woodMat(w, d, panelPly(`row:${r.id}`), false, true), "carcass", true, `row:${r.id}`);
      sec.position.set(w / 2, y0 - T / 2, d / 2);
      wg.add(sec);
    }
    lays.forEach((lay, ci) => {
      const colX = T + lay.x;
      const cw = lay.w;
      const faceW = lays.length === 1 ? w : columnFaceWidth(cab, lay, S);
      const faceCx = lays.length === 1 ? w / 2 : colX + cw / 2;
      const col = lay.col;
      const colGroup = new THREE.Group();
      colGroup.userData.zone = {
        cabId: cab.id,
        boxIdx: o?.boxIndex ?? 0,
        rowId: r.id,
        rowIdx: rowIdx - 1,
        colId: col.id,
        colIdx: ci,
      };
      wg.add(colGroup);

      if (!lay.last) {
        const dh = Math.max(20, r.h - S.dividerDeduct);
        const upKey = `upright:${r.id}:${col.id}`;
        const dv = box(T, dh, d, woodMat(T, dh, panelPly(upKey)), "carcass", true, upKey);
        dv.position.set(colX + cw + T / 2, y0 + dh / 2, d / 2);
        wg.add(dv);
      }

      buildColumn3D(cab, S, col, faceW, faceCx, cw, d, y0, r.h, colGroup, doors, drawersAcc, T, gap, ply, o?.fullH, o?.skipFullDoors, fullDoorCols.has(ci));
    });
    y0 = rowTop;
  });
}

function buildColumn3D(
  cab: Cabinet,
  S: Settings,
  col: ColumnSpec,
  faceW: number,
  faceCx: number,
  clearW: number,
  d: number,
  y0: number,
  rowH: number,
  wg: THREE.Group,
  doors: DoorAnim[],
  drawersAcc: DrawerAnim[],
  T: number,
  gap: number,
  ply: PlywoodMaterial,
  fullH?: number,
  skipFullDoors?: boolean,
  suppressDoor?: boolean,
) {
  const cabS = resolveCabinetShelfSettings(cab, S);
  const resolvedCarcass = resolvePanelAppearance(cab, S, undefined, "drawer");
  const basePly: PlywoodMaterial = {
    ...ply,
    color: resolvedCarcass.color,
    opacity: resolvedCarcass.opacity,
    solid: resolvedCarcass.solid,
    grainRot: resolvedCarcass.grainRot,
  };
  const drawerBoxMat = ply.id === S.defaultPlyId && resolvedCarcass.source === "settings-global" ? mats.drawerBox : plyBoxMat(basePly);
  // column → row split: render each stacked sub-row (which may split into columns again)
  const nested = col.rows ?? [];
  if (nested.length > 0) {
    const total = nested.reduce((a, r) => a + r.h, 0) || 1;
    const leftX = faceCx - clearW / 2;
    let sy = y0;
    nested.forEach((sub, si) => {
      const subH = (sub.h / total) * rowH;
      if (si > 0) {
        const divKey = `section:${sub.id}`;
        const divOv = cab.panelOverrides?.[divKey];
        const divPly = divOv?.matId ? plyMaterialById(S, divOv.matId) : basePly;
        const hd = box(clearW, T, d, divOv?.finish === "white" ? mats.mdf : woodMat(clearW, d, divPly, false, true), "carcass", true, divKey);
        hd.position.set(faceCx, sy, d / 2);
        wg.add(hd);
      }
      const subLays = columnLayoutIn(clearW, sub.columns ?? [], S);
      subLays.forEach((sl) => {
        const cx = leftX + sl.x + sl.w / 2;
        if (!sl.last) {
          const dh2 = Math.max(20, subH - S.dividerDeduct);
          const dKey = `divider:${sl.col.id}`;
          const dOv = cab.panelOverrides?.[dKey];
          const dPly = dOv?.matId ? plyMaterialById(S, dOv.matId) : basePly;
          const dv = box(T, dh2, d, dOv?.finish === "white" ? mats.mdf : woodMat(T, dh2, dPly), "carcass", true, dKey);
          dv.position.set(leftX + sl.x + sl.w + T / 2, sy + dh2 / 2, d / 2);
          wg.add(dv);
        }
        buildColumn3D(cab, S, sl.col, subLays.length === 1 ? faceW : sl.w + T, cx, sl.w, d, sy, subH, wg, doors, drawersAcc, T, gap, basePly);
      });
      sy += subH;
    });
    return;
  }

  // shelves for this column (drawers sit per their bank placement; shelves go in the
  // zone left over — above the bank for bottom/custom, below it for top-aligned)
  if (!isNarrowEmptyCabinet(cab)) {
    const dz = col.drawers.reduce((a, dd) => a + dd.frontHeight, 0);
    const bank = drawerBank(col, rowH, S);
    const aboveBank = col.drawerAlign !== "top";
    const shY = y0 + (aboveBank ? bank.y + bank.h : 0);
    const shH = Math.max(0, aboveBank ? rowH - bank.y - bank.h : bank.y);
    const shelvesAbove = col.shelves > 0 ? col.shelves : col.splitter ? col.splitterShelves ?? 0 : 0;

    if (shelvesAbove > 0 && shH > 20) {
      const manual = col.shelfMode === "manual" && (col.shelfPositions?.length ?? 0) > 0;
      const positions: number[] = manual
        ? (col.shelfPositions ?? []).slice(0, shelvesAbove).map((y) => Math.min(Math.max(y, 4), shH - 4))
        : Array.from({ length: shelvesAbove }, (_, k) => shH * (k + 1) / (shelvesAbove + 1));
      const shKey = `shelf:${col.id}`;
      const shOv = cab.panelOverrides?.[shKey];
      const shPly = shOv?.matId ? plyMaterialById(S, shOv.matId) : basePly;
      const shMat =
        shOv?.finish === "oak"
          ? woodMat(clearW, d, { ...OAK_MDF_PLY, color: S.colorMdf || OAK_MDF_PLY.color, opacity: clampOp(S.opacityMdf) }, false, true)
          : shOv?.finish === "white"
            ? mats.mdf
            : woodMat(clearW, d, shPly, false, true);
      const pinGeo = new THREE.CylinderGeometry(Math.max(2, cabS.holeDiameter / 2), Math.max(2, cabS.holeDiameter / 2), 4, 8);
      pinGeo.rotateZ(Math.PI / 2);
      const pinMat = new THREE.MeshStandardMaterial({ color: "#0ea5e9", roughness: 0.45, metalness: 0.6 });
      const nPins = Math.max(1, Math.round(cabS.shelfHolesPerSide));
      const addPinsAt = (elevY: number) => {
        const edgeX = clearW / 2 - 2;
        [cabS.shelfHoleCenter, d - cabS.shelfHoleCenter].forEach((zOff) => {
          const pz = Math.min(Math.max(8, zOff), d - 8);
          for (let j = 0; j < nPins; j++) {
            const py = elevY + (j - (nPins - 1) / 2) * cabS.shelfHoleSpacing;
            const pL = new THREE.Mesh(pinGeo, pinMat);
            pL.userData.explodeWith = "shelf";
            pL.position.set(faceCx - edgeX, py, pz);
            wg.add(pL);
            const pR = new THREE.Mesh(pinGeo, pinMat);
            pR.userData.explodeWith = "shelf";
            pR.position.set(faceCx + edgeX, py, pz);
            wg.add(pR);
          }
        });
      };
      for (let k = 0; k < shelvesAbove; k++) {
        const sy2 = shY + positions[k];
        const sd = d - cabS.shelfFrontSetback - 6;
        const sh = box(clearW - 6, T, sd, shMat, "shelf", true, shKey);
        sh.position.set(faceCx, sy2, sd / 2 + 2);
        wg.add(sh);
        addPinsAt(sy2);
      }
    }
    // splitter panel at the bank edge — always drawn when requested
    if (dz > 0 && shH > 20 && (col.shelves > 0 || col.splitter)) {
      const splitY = aboveBank ? y0 + bank.y + bank.h : y0 + bank.y;
      const sp = box(clearW, T, d, woodMat(clearW, d, ply, false, true), "carcass");
      sp.position.set(faceCx, splitY, d / 2);
      wg.add(sp);
    }

    // decorative MDF back panel (niche back) — real panel just in front of the
    // veneer back, inside the carcass (z: 0 → thk)
    if (col.mdfBack) {
      const thk = Math.max(6, col.mdfBackThk || S.mdfThk);
      const mb = box(clearW - 2, rowH - 2, thk, mats.mdf, "carcass", false, "niche-back");
      mb.position.set(faceCx, y0 + rowH / 2, thk / 2);
      wg.add(mb);
    }

    // hanging rail (suits / dresses) — drawn as a chrome cylinder
    const rail = col.rail ?? "off";
    if (rail !== "off") {
      const railMat = new THREE.MeshStandardMaterial({ color: "#d4af37", roughness: 0.3, metalness: 0.9 });
      const drawRail = (h: number) => {
        const ry = y0 + h;
        const railGeo = new THREE.CylinderGeometry(4, 4, clearW - 10, 12);
        railGeo.rotateZ(Math.PI / 2);
        const railMesh = new THREE.Mesh(railGeo, railMat);
        railMesh.userData.explodeWith = "rail";
        railMesh.position.set(faceCx, ry, d / 2);
        railMesh.castShadow = true;
        wg.add(railMesh);
        // end supports
        [-1, 1].forEach((s) => {
          const supGeo = new THREE.CylinderGeometry(2, 2, 10, 8);
          const sup = new THREE.Mesh(supGeo, railMat);
          sup.userData.explodeWith = "rail";
          sup.position.set(faceCx + s * (clearW - 10) / 2, ry, d / 2 - 5);
          wg.add(sup);
        });
      };
      const { primary: rh, secondary: rh2 } = effectiveRailHeights(col, S, rowH);
      if (rail === "suits") drawRail(rh);
      else if (rail === "dresses") drawRail(rh);
      else if (rail === "double") {
        drawRail(rh);
        if (rh2 !== null) drawRail(rh2);
      }

      // shelf(es) above the rail — the SAME railShelfYs() the part generator
      // uses (60mm-first rule: #1 sits railShelfGap above the rail, extras
      // fill the rest only when the space is big enough), so 3D always shows
      // exactly what the cut list cuts
      if (col.railShelf) {
        const railPinGeo = new THREE.CylinderGeometry(Math.max(2, cabS.holeDiameter / 2), Math.max(2, cabS.holeDiameter / 2), 4, 8);
        railPinGeo.rotateZ(Math.PI / 2);
        const railPinMat = new THREE.MeshStandardMaterial({ color: "#0ea5e9", roughness: 0.45, metalness: 0.6 });
        const nRailPins = Math.max(1, Math.round(cabS.shelfHolesPerSide));
        for (const shelfY of railShelfYs(col, cabS, rowH)) {
          if (shelfY >= rowH - 10) continue;
          const sd = d - cabS.shelfFrontSetback - 6;
          const sh = box(clearW - 6, T, sd, woodMat(clearW, d, ply, false, true), "shelf");
          sh.position.set(faceCx, y0 + shelfY, sd / 2 + 2);
          wg.add(sh);
          const edgeX = clearW / 2 - 2;
          [cabS.shelfHoleCenter, d - cabS.shelfHoleCenter].forEach((zOff) => {
            const pz = Math.min(Math.max(8, zOff), d - 8);
            for (let j = 0; j < nRailPins; j++) {
              const py = y0 + shelfY + (j - (nRailPins - 1) / 2) * cabS.shelfHoleSpacing;
              const pL = new THREE.Mesh(railPinGeo, railPinMat);
              pL.userData.explodeWith = "shelf";
              pL.position.set(faceCx - edgeX, py, pz);
              wg.add(pL);
              const pR = new THREE.Mesh(railPinGeo, railPinMat);
              pR.userData.explodeWith = "shelf";
              pR.position.set(faceCx + edgeX, py, pz);
              wg.add(pR);
            }
          });
        }
      }
    }
  }

  // sub-sections — stacked drawers / shelves / fixed panels with dividers between
  if (!isNarrowEmptyCabinet(cab)) {
    const subs = col.sub ?? [];
    if (subs.length > 0) {
      const subH = rowH / subs.length;
      subs.forEach((sub, si) => {
        const baseY = y0 + si * subH;
        if (si > 0) {
          const sd2 = box(clearW, T, d, woodMat(clearW, d, ply, false, true), "carcass");
          sd2.position.set(faceCx, baseY, d / 2);
          wg.add(sd2);
        }
        if (sub.shelves > 0) {
          const subManual = sub.shelfMode === "manual" && (sub.shelfPositions?.length ?? 0) > 0;
          const subPositions = subManual
            ? (sub.shelfPositions ?? []).slice(0, sub.shelves).map((y) => Math.min(Math.max(y, 4), Math.max(4, subH - 4)))
            : Array.from({ length: sub.shelves }, (_, k) => (subH * (k + 1)) / (sub.shelves + 1));
          const subPinGeo = new THREE.CylinderGeometry(Math.max(2, cabS.holeDiameter / 2), Math.max(2, cabS.holeDiameter / 2), 4, 8);
          subPinGeo.rotateZ(Math.PI / 2);
          const subPinMat = new THREE.MeshStandardMaterial({ color: "#0ea5e9", roughness: 0.45, metalness: 0.6 });
          const nSubPins = Math.max(1, Math.round(cabS.shelfHolesPerSide));
          for (let k = 0; k < sub.shelves; k++) {
            const sy2 = baseY + subPositions[k];
            const sd3 = d - cabS.shelfFrontSetback - 6;
            const sh = box(clearW - 6, T, sd3, woodMat(clearW, d, ply, false, true), "shelf");
            sh.position.set(faceCx, sy2, sd3 / 2 + 2);
            wg.add(sh);
            const edgeX = clearW / 2 - 2;
            [cabS.shelfHoleCenter, d - cabS.shelfHoleCenter].forEach((zOff) => {
              const pz = Math.min(Math.max(8, zOff), d - 8);
              for (let j = 0; j < nSubPins; j++) {
                const py = sy2 + (j - (nSubPins - 1) / 2) * cabS.shelfHoleSpacing;
                const pL = new THREE.Mesh(subPinGeo, subPinMat);
                pL.userData.explodeWith = "shelf";
                pL.position.set(faceCx - edgeX, py, pz);
                wg.add(pL);
                const pR = new THREE.Mesh(subPinGeo, subPinMat);
                pR.userData.explodeWith = "shelf";
                pR.position.set(faceCx + edgeX, py, pz);
                wg.add(pR);
              }
            });
          }
        } else if (sub.fixed) {
          const fp = box(clearW - 2 * gap, subH - gap, S.mdfThk, mats.mdf, "door");
          fp.position.set(faceCx, baseY + subH / 2, d + S.mdfThk / 2 + gap);
          wg.add(fp);
        } else if (sub.drawers.length > 0) {
          let sdy = baseY;
          sub.drawers.forEach((sdr) => {
            const fh2 = sdr.frontHeight - gap;
            const bd = Math.min(d - 60, sdr.slideDepthCm * 10 - 7);
            // Group at the front plane so the internal drawer slides out
            // with the Drawers toggle (once its door is open).
            const dg = new THREE.Group();
            dg.position.set(faceCx, sdy + fh2 / 2, d);
            const bx = box(Math.max(80, clearW - 90), Math.max(60, fh2 - 20), bd, drawerBoxMat, "drawer", false);
            bx.position.set(0, 0, -bd / 2 - 10);
            dg.add(bx);
            wg.add(dg);
            drawersAcc.push({ node: dg, baseZ: d, dist: bd * 0.6, cur: 0, hidden: true });
            sdy += sdr.frontHeight;
          });
        }
      });
    }
  }

  if (!isNarrowEmptyCabinet(cab)) {
    const hBox = resolveHiddenDrawerBox(col, cab, S, rowH);
    const activeDrawers = hBox.enabled ? hBox.effectiveDrawers : col.drawers;
    if (hBox.enabled) {
      const boxZ = d - hBox.boxD / 2;
      const boxCy = y0 + hBox.boxH / 2;
      const innerHalfW = hBox.boxW / 2 - T / 2;
      const wallL = box(T, hBox.boxH, hBox.boxD, woodMat(hBox.boxD, hBox.boxH, ply, true), "carcass", false);
      wallL.position.set(faceCx - innerHalfW, boxCy, boxZ);
      wg.add(wallL);
      const wallR = box(T, hBox.boxH, hBox.boxD, woodMat(hBox.boxD, hBox.boxH, ply, true), "carcass", false);
      wallR.position.set(faceCx + innerHalfW, boxCy, boxZ);
      wg.add(wallR);
    }
    const effectiveIsKitchen = hBox.enabled ? hBox.isKitchen : cab.isKitchen;
    const boxBaseSettings = hBox.enabled ? hBox.effectiveSettings : S;
    const bank = col.drawers.length > 0 ? drawerBank(col, rowH, S) : { y: 0, h: hBox.boxH };
    let dy = y0 + bank.y;
    const effectiveFaceW = hBox.enabled ? hBox.boxW : faceW;
    activeDrawers.forEach((dr0) => {
      const dr = hBox.enabled ? { ...dr0, hidden: false, frontMdf: false } : dr0;
      const fh = dr.frontHeight - gap;
      const fcy = dy + fh / 2 + gap / 2;
      const frontZ = d + S.mdfThk / 2 + gap;
      const dg = new THREE.Group();
      dg.position.set(faceCx, fcy, frontZ);
      const w = effectiveFaceW;
      const fw = effectiveFaceW - 2 * gap;
      const drawerSettings = drawerSettingsFor(dr, boxBaseSettings, effectiveIsKitchen, cab);
      // MDF fronts are opt-in for every drawer. A VISIBLE front sits ON the
      // overlay front plane (like a door, flush with the cabinet face); a
      // HIDDEN front is inlaid inside the carcass so a door can close over it.
      if (dr.frontMdf && cab.hasFronts !== false) {
        const inset = drawerSettings.hiddenFrontInset || 30;
        const fwMdf = dr.hidden ? Math.max(60, w - drawerSettings.hiddenFrontDeduct) : fw;
        const mf = box(fwMdf, fh, S.mdfThk, mats.mdf, "drawer");
        mf.userData.panelKey = "drawer-front";
        mf.position.z = dr.hidden ? -inset : 0;
        dg.add(mf);
      }
      if (effectiveIsKitchen) {
        const slideCm = Math.round(dr.slideDepthCm ?? 50);
        const hiddenDeduct = kitchenHiddenDeductMm(dr, drawerSettings);
        const hiddenInsetZ = dr.hidden ? (drawerSettings.hiddenFrontInset || 30) : 0;
        const bd = Math.min(Math.max(drawerSettings.kitchenDrawerMinDepth, slideCm * 10 - drawerSettings.kitchenDrawerBottomDepthDeduct), d - drawerSettings.kitchenDrawerMinDepth);
        const botW = Math.max(drawerSettings.kitchenDrawerMinWidth, w - drawerSettings.kitchenDrawerBottomWidthDeduct - hiddenDeduct);
        const backW = Math.max(drawerSettings.kitchenDrawerMinWidth, w - drawerSettings.kitchenDrawerBackWidthDeduct - hiddenDeduct);
        const bot = box(botW, drawerSettings.kitchenDrawerBoxThk * drawerSettings.kitchenDrawerBottomThicknessRatio, bd, drawerBoxMat, "drawer", false);
        bot.position.set(0, -fh / 2 + drawerSettings.kitchenDrawerBottomYOffset, -S.mdfThk / 2 - gap - hiddenInsetZ - bd / 2);
        dg.add(bot);
        const bk = box(backW, Math.min(drawerSettings.kitchenDrawerBackMaxHeight, fh * 0.5), drawerSettings.kitchenDrawerBoxThk * drawerSettings.kitchenDrawerBottomThicknessRatio, drawerBoxMat, "drawer", false);
        bk.position.set(0, -fh / 2 + drawerSettings.kitchenDrawerBackYOffset, -S.mdfThk / 2 - gap - hiddenInsetZ - bd + drawerSettings.kitchenDrawerBackInset);
        dg.add(bk);
        // Drawer box sides so an open drawer reads as a real box (front,
        // bottom, back AND sides move together), not a floating front.
        const sideH = Math.max(50, Math.min(fh * 0.55, 190));
        const sideThk = Math.max(8, drawerSettings.kitchenDrawerBoxThk);
        for (const sx of [-1, 1]) {
          const side = box(sideThk, sideH, bd, drawerBoxMat, "drawer", false);
          side.position.set(
            sx * (botW / 2 - sideThk / 2),
            -fh / 2 + drawerSettings.kitchenDrawerBottomYOffset + sideH / 2,
            -S.mdfThk / 2 - gap - hiddenInsetZ - bd / 2,
          );
          dg.add(side);
        }
        drawersAcc.push({ node: dg, baseZ: frontZ, dist: bd * 0.6, cur: 0, hidden: !!dr.hidden });
      } else {
        const dims = drawerBoxDims(effectiveFaceW, dr, drawerSettings, cab);
        const sd = Math.min(d - 60, dims.boxD);
        const boxH = dims.sideH;
        const boxW = dims.boxW;
        const bL = box(drawerSettings.drawerThk, boxH, sd, drawerBoxMat, "drawer", false);
        bL.position.set(-boxW / 2 + drawerSettings.drawerThk / 2, -fh / 2 + 30 + boxH / 2, -S.mdfThk / 2 - gap - sd / 2);
        dg.add(bL);
        const bR = bL.clone();
        bR.position.x = boxW / 2 - drawerSettings.drawerThk / 2;
        dg.add(bR);
        const fbH = dims.fbH;
        const bF = box(boxW - 2 * drawerSettings.drawerThk, fbH, drawerSettings.drawerThk * 0.8, drawerBoxMat, "drawer", false);
        bF.position.set(0, -fh / 2 + 30 + boxH / 2, -S.mdfThk / 2 - gap - 8);
        dg.add(bF);
        const bB = bF.clone();
        bB.position.z = -S.mdfThk / 2 - gap - sd + 8;
        dg.add(bB);
        // Drawer bottom/back keep the drawer-box colour — only the cabinet
        // 5mm back panel gets the distinct teal-grey.
        const bBot = box(boxW - drawerSettings.drawerThk, drawerSettings.drawerBottomThk, sd - 10, drawerBoxMat, "drawer", false);
        bBot.position.set(0, -fh / 2 + 30 + 4, -S.mdfThk / 2 - gap - sd / 2);
        dg.add(bBot);
        drawersAcc.push({ node: dg, baseZ: frontZ, dist: sd * 0.62, cur: 0, hidden: !!dr.hidden });
      }
      // handles only exist on a visible MDF front; hidden drawers never get one
      if (!dr.hidden && dr.frontMdf) {
        const hb = handle(fw * 0.5, "h");
        hb.position.set(0, fh / 2 - 42, S.mdfThk / 2 + 10);
        dg.add(hb);
      }
      wg.add(dg);
      dy += dr0.frontHeight;
    });

    // door — also drawn over hidden drawers (their fronts are inlaid inside).
    // A full-height door spans the whole carcass (drawn from y=0 with fullH).
    const allHidden3D = col.drawers.length > 0 && col.drawers.every((dd) => dd.hidden);
    // Suppress a non-full door if another row/box has a full door in the same
    // column index — the full door spans the whole carcass (drawn once at the
    // cabinet level), so per-row doors in that column would duplicate it.
    const suppressed3D = !!suppressDoor && col.door && !col.door.full;
    const drawDoor = cab.hasFronts !== false && col.door && !col.fixed && (col.drawers.length === 0 || allHidden3D) && !(skipFullDoors && col.door?.full) && !suppressed3D;
    if (drawDoor && col.door) {
      // Cabinets generated before DoorSpec.liftUp existed still carry the
      // drawing note / name — honour it so existing projects' flaps lift
      // up instead of side-swinging, without forcing a regenerate.
      const doorSpec: DoorSpec =
        col.door.liftUp || (col.door.type === "single" && /lift-up|flap/i.test(`${cab.name} ${cab.drawingRef?.translatedNotes ?? ""}`))
          ? { ...col.door, liftUp: true }
          : col.door;
      if (doorSpec.full && fullH) {
        buildDoor3D(S, faceW, faceCx, d, 0, fullH, doorSpec, wg, doors, T, gap, basePly, col.id, cab.panelOverrides, cabinetDoorFloorDatumMm(cab, S));
      } else {
        buildDoor3D(S, faceW, faceCx, d, y0, rowH, doorSpec, wg, doors, T, gap, basePly, col.id, cab.panelOverrides, cabinetDoorFloorDatumMm(cab, S) + y0);
      }
    }

    // fixed panel
    if (cab.hasFronts !== false && col.fixed) {
      const fh = rowH - gap;
      const fp = box(faceW - 2 * gap, fh, S.mdfThk, mats.mdf, "door");
      fp.position.set(faceCx, y0 + fh / 2 + gap / 2, d + S.mdfThk / 2 + gap);
      wg.add(fp);
    }
    void clearW;
  }
}

/**
 * Shared VISUALIZATION-ONLY decorative engraved door pattern builder (mm space).
 * Reused identically by both Cabinet Studio (`buildDoor3D`) and Assembly Studio (`setStudioElements`).
 */
function buildDecorativeEngravingGroupMm(
  dw: number,
  dh: number,
  thk: number,
  eng: DecorativeEngravingConfig,
  leafXCenter: number,
  isStudioDoor: boolean,
): THREE.Group | null {
  if (!eng.enabled) return null;
  const g = new THREE.Group();
  g.userData.tag = "door";
  g.userData.visualOnly = true;
  g.userData.isMdfDoorVisual = !isStudioDoor;
  g.userData.isStudioDoor = isStudioDoor;

  const depthVis = Math.max(1.2, Math.min(5.5, eng.grooveDepthMm * 0.65));
  const gw = Math.max(2.5, Math.min(24, eng.grooveWidthMm || eng.bitDiaMm || 12));
  const margin = Math.max(12, Math.min(Math.min(dw, dh) * 0.35, eng.edgeOffsetMm));
  const grooveMat = new THREE.MeshStandardMaterial({
    color: "#6b655d",
    roughness: 0.78,
    metalness: 0.06,
  });
  const highlightMat = new THREE.MeshStandardMaterial({
    color: "#d6d0c7",
    roughness: 0.45,
    metalness: 0.04,
  });

  if (eng.pattern === "miter-frame") {
    const fw = Math.max(margin, 55);
    const innerW = Math.max(20, dw - fw * 2);
    const innerH = Math.max(20, dh - fw * 2);
    const strips: [number, number, number, number][] = [
      [innerW + gw * 2, gw, 0, innerH / 2 + gw / 2],
      [innerW + gw * 2, gw, 0, -(innerH / 2 + gw / 2)],
      [gw, innerH, -(innerW / 2 + gw / 2), 0],
      [gw, innerH, innerW / 2 + gw / 2, 0],
    ];
    for (const [sw, sh, sx, sy] of strips) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(sw, sh, depthVis), grooveMat);
      m.position.set(leafXCenter + sx, dh / 2 + sy, thk / 2 + depthVis * 0.25);
      m.userData.visualOnly = true;
      m.userData.isMdfDoorVisual = !isStudioDoor;
      m.userData.isStudioDoor = isStudioDoor;
      g.add(m);
    }
    const diagLen = Math.hypot(gw, gw) * 1.4;
    for (const [sx, sy, rot] of [
      [-(innerW / 2 + gw * 0.7), innerH / 2 + gw * 0.7, Math.PI / 4],
      [innerW / 2 + gw * 0.7, innerH / 2 + gw * 0.7, -Math.PI / 4],
      [-(innerW / 2 + gw * 0.7), -(innerH / 2 + gw * 0.7), -Math.PI / 4],
      [innerW / 2 + gw * 0.7, -(innerH / 2 + gw * 0.7), Math.PI / 4],
    ] as [number, number, number][]) {
      const miter = new THREE.Mesh(new THREE.BoxGeometry(diagLen, 1.5, depthVis + 0.4), highlightMat);
      miter.position.set(leafXCenter + sx, dh / 2 + sy, thk / 2 + depthVis * 0.3);
      miter.rotation.z = rot;
      miter.userData.visualOnly = true;
      miter.userData.isMdfDoorVisual = !isStudioDoor;
      miter.userData.isStudioDoor = isStudioDoor;
      g.add(miter);
    }
  } else {
    const isHoriz = eng.orientation === "horizontal";
    const spacing = Math.max(gw + 6, eng.spacingMm);
    const span = isHoriz ? Math.max(20, dh - margin * 2) : Math.max(20, dw - margin * 2);
    const lineLen = isHoriz ? Math.max(20, dw - margin * 2) : Math.max(20, dh - margin * 2);
    const count = Math.max(1, Math.min(40, Math.floor(span / spacing) + 1));
    const totalUsed = (count - 1) * spacing;
    const startOff = -totalUsed / 2;
    for (let i = 0; i < count; i++) {
      const off = startOff + i * spacing;
      const bar = new THREE.Mesh(
        new THREE.BoxGeometry(isHoriz ? lineLen : gw, isHoriz ? gw : lineLen, depthVis),
        grooveMat,
      );
      bar.position.set(
        leafXCenter + (isHoriz ? 0 : off),
        dh / 2 + (isHoriz ? off : 0),
        thk / 2 + (eng.pattern === "fluted" ? depthVis * 0.5 : depthVis * 0.2),
      );
      bar.userData.visualOnly = true;
      bar.userData.isMdfDoorVisual = !isStudioDoor;
      bar.userData.isStudioDoor = isStudioDoor;
      g.add(bar);
    }
  }
  return g;
}

/**
 * Shared VISUALIZATION-ONLY concave C-channel finger-pull & CNC-style groove handle builder (mm space).
 * Reused identically by both Cabinet Studio (`buildDoor3D`) and Assembly Studio (`setStudioElements`).
 */
function buildVisualMdfHandleGroupMm(opts: {
  dw: number;
  dh: number;
  thk: number;
  leafXCenter: number;
  leafSide: "left" | "right";
  doorHex: string;
  isHoriz: boolean;
  style: "recessed" | "engraved";
  lengthMm: number;
  midYMm: number;
  bitDiaMm?: number;
  insetFromEdgeMm?: number;
  grooveProfile?: "ball-nose" | "u-channel";
  finish?: IntegratedHandleFinish;
  isStudioDoor: boolean;
}): THREE.Group {
  const { dw, dh, thk, leafXCenter, leafSide, doorHex, isHoriz, style, midYMm, isStudioDoor } = opts;
  const g = new THREE.Group();
  g.userData.tag = "handle";
  g.userData.visualOnly = true;
  g.userData.isMdfDoorVisual = !isStudioDoor;
  g.userData.isStudioDoor = isStudioDoor;

  const len = isHoriz ? Math.min(opts.lengthMm, Math.max(60, dw - 48)) : opts.lengthMm;

  if (style === "engraved") {
    const dia = Math.max(6, Math.min(28, opts.bitDiaMm || 12));
    const inset = Math.max(15, Math.min(dw * 0.45, opts.insetFromEdgeMm || 60));
    const grooveColor = opts.grooveProfile === "ball-nose" ? "#78716c" : "#64748b";
    const grooveMat = new THREE.MeshStandardMaterial({
      color: grooveColor,
      roughness: 0.72,
      metalness: 0.08,
    });
    const rimMat = new THREE.MeshStandardMaterial({
      color: "#cbd5e1",
      roughness: 0.45,
      metalness: 0.12,
    });
    const gx = isHoriz
      ? leafXCenter
      : leafXCenter + (leafSide === "right" ? dw / 2 - inset : -(dw / 2 - inset));
    const barW = isHoriz ? Math.max(20, len - dia) : dia;
    const barH = isHoriz ? dia : Math.max(20, len - dia);
    const body = new THREE.Mesh(new THREE.BoxGeometry(barW, barH, 2.2), grooveMat);
    body.position.set(gx, midYMm, thk / 2 + 0.6);
    body.userData.tag = "handle";
    body.userData.visualOnly = true;
    body.userData.isMdfDoorVisual = !isStudioDoor;
    body.userData.isStudioDoor = isStudioDoor;
    g.add(body);

    const capGeo = new THREE.CylinderGeometry(dia / 2, dia / 2, 2.2, 16);
    capGeo.rotateX(Math.PI / 2);
    const capA = new THREE.Mesh(capGeo, grooveMat);
    const capB = new THREE.Mesh(capGeo, grooveMat);
    if (isHoriz) {
      capA.position.set(gx - barW / 2, midYMm, thk / 2 + 0.6);
      capB.position.set(gx + barW / 2, midYMm, thk / 2 + 0.6);
    } else {
      capA.position.set(gx, midYMm - barH / 2, thk / 2 + 0.6);
      capB.position.set(gx, midYMm + barH / 2, thk / 2 + 0.6);
    }
    capA.userData.tag = capB.userData.tag = "handle";
    capA.userData.visualOnly = capB.userData.visualOnly = true;
    capA.userData.isMdfDoorVisual = capB.userData.isMdfDoorVisual = !isStudioDoor;
    capA.userData.isStudioDoor = capB.userData.isStudioDoor = isStudioDoor;
    g.add(capA, capB);

    const innerRim = new THREE.Mesh(
      new THREE.BoxGeometry(
        isHoriz ? Math.max(16, len - 6) : Math.max(2, dia * 0.28),
        isHoriz ? Math.max(2, dia * 0.28) : Math.max(16, len - 6),
        0.9,
      ),
      rimMat,
    );
    innerRim.position.set(gx, midYMm, thk / 2 + 1.85);
    innerRim.userData.tag = "handle";
    innerRim.userData.visualOnly = true;
    innerRim.userData.isMdfDoorVisual = !isStudioDoor;
    innerRim.userData.isStudioDoor = isStudioDoor;
    g.add(innerRim);
  } else {
    // Reference-matched edge-mounted recessed concealed wardrobe handle:
    // Flush beveled 3-sided bezel framing top, bottom & inner side, OPEN on the door-gap edge,
    // with smooth concave C-channel finger pull inside.
    const hf = resolveIntegratedHandleFinish(opts.finish, doorHex);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: hf.color,
      roughness: hf.roughness,
      metalness: hf.metalness,
    });
    const pocketMat = new THREE.MeshStandardMaterial({
      color: hf.pocketColor,
      roughness: Math.min(0.85, hf.roughness + 0.18),
      metalness: Math.max(0.02, hf.metalness * 0.6),
    });
    const pocketDepth = Math.max(12, Math.min(18, thk * 0.9));
    const pocketW = isHoriz ? len : 38;
    const pocketH = isHoriz ? 38 : len;
    const lipT = 3.2;
    const dirSign = leafSide === "right" ? 1 : -1;

    const edgeX = isHoriz ? leafXCenter : leafXCenter + dirSign * (dw / 2 - pocketW / 2);

    const curveShape = new THREE.Shape();
    const cw = 32;
    const cd = pocketDepth;
    curveShape.moveTo(0, 0);
    curveShape.lineTo(cw, 0);
    curveShape.lineTo(cw, -2.5);
    curveShape.quadraticCurveTo(cw * 0.25, -cd * 0.35, 3, -cd);
    curveShape.lineTo(0, -cd);
    curveShape.closePath();

    const extrudeLen = Math.max(40, isHoriz ? pocketW : pocketH);
    const curveGeo = new THREE.ExtrudeGeometry(curveShape, {
      depth: extrudeLen - lipT * 2,
      bevelEnabled: true,
      bevelThickness: 1.2,
      bevelSize: 0.9,
      bevelSegments: 2,
    });
    const pocketMesh = new THREE.Mesh(curveGeo, pocketMat);
    if (isHoriz) {
      pocketMesh.rotation.y = Math.PI / 2;
      pocketMesh.position.set(edgeX - (extrudeLen - lipT * 2) / 2, midYMm, thk / 2 + 1.0);
    } else {
      pocketMesh.rotation.x = -Math.PI / 2;
      if (leafSide === "left") pocketMesh.rotation.y = Math.PI;
      pocketMesh.position.set(
        leafXCenter + dirSign * (dw / 2 - cw),
        midYMm - (extrudeLen - lipT * 2) / 2,
        thk / 2 + 1.2,
      );
    }
    pocketMesh.userData.tag = "handle";
    pocketMesh.userData.visualOnly = true;
    pocketMesh.userData.isMdfDoorVisual = !isStudioDoor;
    pocketMesh.userData.isStudioDoor = isStudioDoor;
    g.add(pocketMesh);

    const frameBars: [number, number, number, number][] = isHoriz
      ? [
          [pocketW, lipT, edgeX, midYMm + pocketH / 2 - lipT / 2],
          [lipT, pocketH, edgeX - pocketW / 2 + lipT / 2, midYMm],
          [lipT, pocketH, edgeX + pocketW / 2 - lipT / 2, midYMm],
        ]
      : [
          [pocketW, lipT, edgeX, midYMm + pocketH / 2 - lipT / 2],
          [pocketW, lipT, edgeX, midYMm - pocketH / 2 + lipT / 2],
          [lipT, pocketH, edgeX - dirSign * (pocketW / 2 - lipT / 2), midYMm],
        ];
    for (const [fw, fh, fx, fy] of frameBars) {
      const cap = new THREE.Mesh(new THREE.BoxGeometry(fw, fh, 3.2), bodyMat);
      cap.position.set(fx, fy, thk / 2 + 1.6);
      cap.userData.tag = "handle";
      cap.userData.visualOnly = true;
      cap.userData.isMdfDoorVisual = !isStudioDoor;
      cap.userData.isStudioDoor = isStudioDoor;
      g.add(cap);
    }

    const shadowWall = new THREE.Mesh(
      new THREE.BoxGeometry(
        isHoriz ? pocketW - lipT * 2 : 2.8,
        isHoriz ? 2.8 : pocketH - lipT * 2,
        pocketDepth * 0.72,
      ),
      pocketMat,
    );
    shadowWall.position.set(
      isHoriz ? edgeX : edgeX - dirSign * (pocketW / 2 - lipT - 1.2),
      isHoriz ? midYMm + pocketH / 2 - lipT - 1.2 : midYMm,
      thk / 2 - pocketDepth * 0.25,
    );
    shadowWall.userData.tag = "handle";
    shadowWall.userData.visualOnly = true;
    shadowWall.userData.isMdfDoorVisual = !isStudioDoor;
    shadowWall.userData.isStudioDoor = isStudioDoor;
    g.add(shadowWall);
  }
  void dh;
  return g;
}

function buildDoor3D(
  S: Settings,
  w: number,
  faceCx: number,
  d: number,
  y0: number,
  rowH: number,
  door: DoorSpec,
  wg: THREE.Group,
  doors: DoorAnim[],
  T: number,
  gap: number,
  ply: PlywoodMaterial,
  colId = "cab",
  panelOverrides?: Cabinet["panelOverrides"],
  doorBottomFromFloorMm = 0,
) {
  const baseX = faceCx - w / 2;
  const { w: dw, h: dh, count } = doorDims(w, rowH, door, S);
  const thk = door.material === "glass" ? S.glassThk : door.material === "mdf" ? door.mdfThk || S.mdfThk : S.bodyThk;
  const finish = door.material === "mdf" ? door.finish ?? S.mdfFinish : "white";
  const mdfColorPreset = findCabinetFinishPreset(S.colorMdf);
  const mdfColorCustomized = !!S.colorMdf && S.colorMdf.toLowerCase() !== "#d6cfc3";
  const customMdfWood =
    door.material === "mdf" && (mdfColorPreset?.woodGrain || mdfColorCustomized)
      ? { ...OAK_MDF_PLY, color: S.colorMdf, opacity: clampOp(S.opacityMdf) }
      : { ...OAK_MDF_PLY, opacity: clampOp(S.opacityMdf) };
  const bfg = resolveBlackFrameGlass(door);
  const useBlackFrameGlass = bfg.enabled;
  const eng = resolveDecorativeEngraving(door);

  const baseDoorMat =
    door.material === "glass" || useBlackFrameGlass
      ? useBlackFrameGlass
        ? new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(bfg.glassTint),
            transparent: true,
            opacity: bfg.glassOpacity,
            roughness: 0.08,
            metalness: 0.05,
            reflectivity: 0.9,
            clearcoat: 1.0,
            clearcoatRoughness: 0.06,
            depthWrite: false,
            side: THREE.DoubleSide,
          })
        : mats.glass
      : door.material === "mdf"
        ? finish === "oak" || !!mdfColorPreset?.woodGrain
          ? woodMat(dw, dh, customMdfWood, true)
          : mats.mdf
        : woodMat(dw, dh, ply, true);
  const doorMatForKey = (panelKey: string): THREE.Material => {
    if (useBlackFrameGlass) return baseDoorMat;
    const ov = panelOverrides?.[panelKey];
    if (ov?.matId) return woodMat(dw, dh, plyMaterialById(S, ov.matId), true);
    if (ov?.finish === "oak") return woodMat(dw, dh, customMdfWood, true);
    if (ov?.finish === "white") return mats.mdf;
    return baseDoorMat;
  };
  void T;

  /** aluminum frame bars around a glass pane (pane-local coordinates) */
  const addGlassFrame = (pane: THREE.Mesh) => {
    const fw = useBlackFrameGlass ? bfg.frameWidthMm : 24;
    const fDepth = useBlackFrameGlass ? Math.max(thk + 6, 18) : 4;
    const frameMat = useBlackFrameGlass
      ? new THREE.MeshStandardMaterial({
          color: "#14171c",
          roughness: 0.34,
          metalness: 0.72,
        })
      : mats.metal;
    if (useBlackFrameGlass) {
      pane.renderOrder = 4;
      pane.userData.isGlassDoor = true;
      pane.userData.isBlackFrameGlass = true;
    }
    const bars: [number, number, number, number][] = [
      [dw, fw, 0, dh / 2 - fw / 2], // top
      [dw, fw, 0, -dh / 2 + fw / 2], // bottom
      [fw, Math.max(4, dh - 2 * fw), -dw / 2 + fw / 2, 0], // left
      [fw, Math.max(4, dh - 2 * fw), dw / 2 - fw / 2, 0], // right
    ];
    bars.forEach(([bw, bhh, bx, by]) => {
      const bar = box(bw, bhh, fDepth, frameMat, "door");
      bar.position.set(bx, by, 0);
      bar.userData.isGlassDoor = true;
      bar.userData.isBlackFrameGlass = useBlackFrameGlass;
      bar.userData.visualOnly = useBlackFrameGlass;
      pane.add(bar);
    });
  };

  /**
   * VISUALIZATION-ONLY decorative engraved door pattern (lines / fluted / miter-frame).
   * Strictly isolated from CNC toolpaths, DXF, nesting, and cut lists.
   */
  const addDecorativeEngraving = (parent: THREE.Object3D, leafXCenter: number, yOffsetMm = 0) => {
    if (door.material !== "mdf" || !eng.enabled) return;
    const g = buildDecorativeEngravingGroupMm(dw, dh, thk, eng, leafXCenter, false);
    if (g) { g.position.y += yOffsetMm; parent.add(g); }
  };

  /**
   * VISUALIZATION-ONLY integrated handle / CNC-style engraved groove for MDF doors.
   * Tagged `userData.visualOnly = true` and strictly isolated from CNC / cut lists.
   */
  const addVisualMdfHandle = (
    parent: THREE.Object3D,
    leafXCenter: number,
    leafSide: "left" | "right",
    yOffsetMm = 0,
  ): boolean => {
    if (door.material !== "mdf") return false;
    const vh = resolveVisualDoorHandle(door, S, dh, doorBottomFromFloorMm, leafSide);
    if (!vh.visible) return false;
    const doorHex = mdfColorCustomized ? S.colorMdf : finish === "oak" ? "#c29b6c" : "#d6cfc3";
    const g = buildVisualMdfHandleGroupMm({
      dw,
      dh,
      thk,
      leafXCenter,
      leafSide,
      doorHex,
      isHoriz: vh.config.orientation === "horizontal",
      style: vh.config.style,
      lengthMm: vh.effectiveLengthMm,
      midYMm: vh.config.orientation === "horizontal"
        ? vh.resolvedEdge === "bottom"
          ? Math.min(48, dh * 0.15)
          : Math.max(dh - 48, dh * 0.85)
        : (vh.localY0Mm + vh.localY1Mm) / 2,
      bitDiaMm: vh.config.bitDiaMm,
      insetFromEdgeMm: vh.insetFromEdgeMm,
      grooveProfile: vh.config.grooveProfile,
      finish: vh.config.finish,
      isStudioDoor: false,
    });
    // Handle group Y is leaf-local (0..dh); a flap pivot's origin is the
    // TOP edge, so the caller shifts it down by dh — without this the
    // integrated handle strip floated detached above the cabinet.
    g.position.y += yOffsetMm;
    parent.add(g);
    return true;
  };

  if (door.liftUp) {
    // Lift-up flap (קלפה): ONE leaf hinged at the TOP edge. Pivot sits on
    // the top front edge, leaf hangs below it; opening rotates about X so
    // the bottom edge lifts up and out toward the user.
    const panelKey = `door:${colId}:0`;
    const pivot = new THREE.Group();
    pivot.position.set(faceCx, y0 + gap + dh, d + thk / 2 + gap);
    const dp = box(dw, dh, thk, doorMatForKey(panelKey), "door");
    dp.position.set(0, -dh / 2, 0);
    dp.userData.panelKey = panelKey;
    dp.userData.isMdfDoor = door.material === "mdf";
    dp.userData.isGlassDoor = door.material === "glass" || useBlackFrameGlass;
    if (door.material === "glass" || useBlackFrameGlass) addGlassFrame(dp);
    pivot.add(dp);
    addDecorativeEngraving(pivot, 0, -dh);
    const drewVisual = !useBlackFrameGlass && addVisualMdfHandle(pivot, 0, "right", -dh);
    if (!drewVisual && door.hasHandle && !useBlackFrameGlass) {
      const hb = handle(Math.min(320, dw * 0.5), "h");
      hb.position.set(0, -dh + 42, thk / 2 + 10);
      pivot.add(hb);
    }
    wg.add(pivot);
    doors.push({ node: pivot, base: 0, sign: 1, cur: 0, mode: "flap", dist: 0 });
    return;
  }

  if (door.type === "sliding") {
    // two overlapping panels; open = slide apart horizontally
    for (let j = 0; j < 2; j++) {
      const panelKey = `door:${colId}:${j}`;
      const cx = baseX + (j === 0 ? gap + dw / 2 : w - gap - dw / 2);
      const panel = new THREE.Group();
      panel.position.set(cx, y0 + gap, d + thk / 2 + gap + (j === 1 ? thk + 5 : 0));
      const p = box(dw, dh, thk, doorMatForKey(panelKey), "door");
      p.position.set(0, dh / 2, 0);
      p.userData.panelKey = panelKey;
      p.userData.isMdfDoor = door.material === "mdf";
      p.userData.isGlassDoor = door.material === "glass" || useBlackFrameGlass;
      if (door.material === "glass" || useBlackFrameGlass) addGlassFrame(p);
      panel.add(p);
      addDecorativeEngraving(panel, 0);
      const drewVisual = !useBlackFrameGlass && addVisualMdfHandle(panel, 0, j === 0 ? "right" : "left");
      if (!drewVisual && door.hasHandle && !useBlackFrameGlass) {
        const hb = handle(26, "v");
        hb.position.set(j === 0 ? dw / 2 - 20 : -(dw / 2 - 20), dh / 2, thk / 2 + 8);
        panel.add(hb);
      }
      wg.add(panel);
      doors.push({ node: panel, base: cx, sign: j === 0 ? -1 : 1, cur: 0, mode: "slide", dist: dw * 0.72 });
    }
    return;
  }

  for (let j = 0; j < count; j++) {
    const panelKey = `door:${colId}:${j}`;
    const hingeLeft = count === 1 ? door.swing === "left" : j === 0;
    let x1: number;
    if (count === 2) x1 = j === 0 ? gap : w / 2 + gap / 2;
    else x1 = door.style === "inset" ? S.bodyThk + gap : gap;
    const zFront = door.style === "inset" ? d - thk / 2 - 2 : d + thk / 2 + gap;
    const pivot = new THREE.Group();
    pivot.position.set(baseX + (hingeLeft ? x1 : x1 + dw), y0 + (door.style === "inset" ? S.bodyThk + gap : gap), zFront);
    const dp = box(dw, dh, thk, doorMatForKey(panelKey), "door");
    dp.position.set(hingeLeft ? dw / 2 : -dw / 2, dh / 2, 0);
    dp.userData.panelKey = panelKey;
    dp.userData.isMdfDoor = door.material === "mdf";
    dp.userData.isGlassDoor = door.material === "glass" || useBlackFrameGlass;
    if (door.material === "glass" || useBlackFrameGlass) addGlassFrame(dp);
    pivot.add(dp);
    addDecorativeEngraving(pivot, hingeLeft ? dw / 2 : -dw / 2);
    const drewVisual = !useBlackFrameGlass && addVisualMdfHandle(pivot, hingeLeft ? dw / 2 : -dw / 2, hingeLeft ? "right" : "left");
    if (!drewVisual && door.hasHandle && !useBlackFrameGlass) {
      const hb = handle(Math.min(220, dh * 0.4), "v");
      const hy = door.handlePos === "top" ? dh - 130 : door.handlePos === "bottom" ? 130 : dh / 2;
      hb.position.set(hingeLeft ? dw - 34 : -(dw - 34), hy, thk / 2 + 10);
      pivot.add(hb);
    }
    wg.add(pivot);
    doors.push({ node: pivot, base: 0, sign: hingeLeft ? -1 : 1, cur: 0, mode: "swing", dist: 0 });
  }
}

/**
 * Full-height doors on a STACKED cabinet — drawn once at cabinet level so one
 * door spans all boxes (y=0 → fullH in carcass space).
 */
function buildFullDoors3D(
  cab: Cabinet,
  S: Settings,
  w: number,
  d: number,
  fullH: number,
  wg: THREE.Group,
  doors: DoorAnim[],
  T: number,
) {
  const gap = S.doorGap;
  const ply = plyMaterialOf(S, cab);
  // cabinet-level full door (Boxes control) — one door/pair covering whole width,
  // with left/right/double support
  if (cab.fullDoor && cab.fullDoor !== "off") {
    const fd = cab.fullDoor as string;
    const isGlass = fd.startsWith("glass");
    const suffix = fd.includes("-") ? fd.split("-")[1] : "";
    const type: DoorSpec["type"] = suffix === "double" ? "double" : suffix === "left" || suffix === "right" ? "single" : (cab.width > 620 ? "double" : "single");
    const swing: DoorSpec["swing"] = suffix === "right" ? "right" : "left";
    const door: DoorSpec = {
      type,
      style: "overlay",
      swing,
      material: isGlass ? "glass" : "mdf",
      finish: S.mdfFinish,
      mdfThk: S.mdfThk,
      hingeBrand: "Universal 35mm",
      hasHandle: true,
      handlePos: "center",
      full: true,
      hingeCount: cab.fullDoorHinges,
      hOverride: cab.fullDoorHOverride != null && cab.fullDoorHOverride > 0 ? cab.fullDoorHOverride : undefined,
      wOverride: cab.fullDoorWOverride != null && cab.fullDoorWOverride > 0 ? cab.fullDoorWOverride : undefined,
    };
    buildDoor3D(S, w, w / 2, d, 0, fullH, door, wg, doors, T, gap, ply, "cab", cab.panelOverrides, cabinetDoorFloorDatumMm(cab, S));
    return;
  }
  cab.rows.forEach((r) => {
    const lays = columnLayout(cab, r, S);
    lays.forEach((lay) => {
      const col = lay.col;
      if (!col.door?.full || col.fixed) return;
      const allHidden3D = col.drawers.length > 0 && col.drawers.every((dd) => dd.hidden);
      if (!(col.drawers.length === 0 || allHidden3D)) return;
      const faceW = lays.length === 1 ? w : columnFaceWidth(cab, lay, S);
      const faceCx = lays.length === 1 ? w / 2 : T + lay.x + lay.w / 2;
      buildDoor3D(S, faceW, faceCx, d, 0, fullH, col.door, wg, doors, T, gap, ply, col.id, cab.panelOverrides, cabinetDoorFloorDatumMm(cab, S));
    });
  });
}




function handle(len: number, orient: "h" | "v"): THREE.Group {
  const g = new THREE.Group();
  g.userData.tag = "handle";
  if (activeHandleStyle === "none") return g;
  const mat = getHandleMaterial();

  if (activeHandleStyle === "knob") {
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(5, 5.5, 14, 14), mat);
    stem.rotation.x = Math.PI / 2;
    stem.position.set(0, 0, -4);
    stem.castShadow = true;
    stem.userData.tag = "handle";
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(15, 13, 8, 20), mat);
    cap.rotation.x = Math.PI / 2;
    cap.position.set(0, 0, 5);
    cap.castShadow = true;
    cap.userData.tag = "handle";
    g.add(stem, cap);
    return g;
  }

  if (activeHandleStyle === "rail") {
    const railLen = Math.max(46, len * 1.15);
    const barGeo = orient === "h" ? new THREE.BoxGeometry(railLen, 8, 16) : new THREE.BoxGeometry(8, railLen, 16);
    const bar = new THREE.Mesh(barGeo, mat);
    bar.position.set(0, 0, -2);
    bar.castShadow = true;
    bar.userData.tag = "handle";
    const lipGeo = orient === "h" ? new THREE.BoxGeometry(railLen, 4, 22) : new THREE.BoxGeometry(4, railLen, 22);
    const lip = new THREE.Mesh(lipGeo, mat);
    lip.position.set(0, orient === "h" ? 2 : 0, 2);
    lip.castShadow = true;
    lip.userData.tag = "handle";
    g.add(bar, lip);
    return g;
  }

  const r = 6;
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(r, r, Math.max(30, len), 14), mat);
  grip.castShadow = true;
  grip.userData.tag = "handle";
  if (orient === "h") grip.rotation.z = Math.PI / 2;
  const p1 = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.72, r * 0.72, 18, 10), mat);
  p1.rotation.x = Math.PI / 2;
  p1.userData.tag = "handle";
  const p2 = p1.clone();
  const off = Math.max(30, len) / 2 - 12;
  if (orient === "h") {
    p1.position.set(-off, 0, -8);
    p2.position.set(off, 0, -8);
  } else {
    p1.position.set(0, -off, -8);
    p2.position.set(0, off, -8);
  }
  g.add(p1, p2, grip);
  return g;
}

/* ---- corner ---- */
function buildCorner3D(cab: Cabinet, S: Settings, grp: THREE.Group, doors: DoorAnim[], ply: PlywoodMaterial) {
  const T = S.bodyThk;
  const kick = kickH(cab, S);
  const BH = cab.height - kick;
  const gap = S.doorGap;
  const resolved = resolveCornerGeometry(cab);

  // Legacy corner cabinets without cornerSpec keep the exact original 3D builder
  if (resolved.isLegacy) {
    const W = cab.width;
    const D = cab.depth;
    const K = Math.min(220, Math.round(Math.min(W, D) * 0.32));
    const Ld = Math.hypot(W - K, D - K);
    const pts: [number, number][] = [
      [0, 0],
      [W, 0],
      [W, -K],
      [K, -D],
      [0, -D],
    ];
    const insetPoly = (inset: number): [number, number][] => {
      const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
      const cz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
      return pts.map(([x, z]) => {
        const dx = cx - x;
        const dz = cz - z;
        const l = Math.hypot(dx, dz);
        return [x + (dx / l) * inset, z + (dz / l) * inset] as [number, number];
      });
    };
    const plate = (y: number, th: number, tag: Tag, inset = 0) => {
      const sh = inset ? insetPoly(inset) : pts;
      const geo = new THREE.ExtrudeGeometry(new THREE.Shape(sh.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: th, bevelEnabled: false });
      const m = new THREE.Mesh(geo, woodMat(W, D, ply, false, true));
      m.rotation.x = -Math.PI / 2;
      m.position.y = y + th;
      m.userData.tag = tag;
      m.castShadow = true;
      m.receiveShadow = true;
      grp.add(m);
    };
    plate(kick, T, "carcass");
    if (cab.type === "cornerWall") plate(kick + BH - T, T, "carcass");

    const bR = box(W, BH, T, woodMat(W, BH, ply), "carcass");
    bR.position.set(W / 2, kick + BH / 2, T / 2);
    grp.add(bR);
    const bL = box(T, BH, D, woodMat(D, BH, ply), "carcass");
    bL.position.set(T / 2, kick + BH / 2, -D / 2);
    grp.add(bL);
    const wingA = box(T, BH, K, woodMat(K, BH, ply), "carcass");
    wingA.position.set(W - T / 2, kick + BH / 2, -K / 2);
    grp.add(wingA);
    const wingB = box(K, BH, T, woodMat(K, BH, ply), "carcass");
    wingB.position.set(K / 2, kick + BH / 2, -D + T / 2);
    grp.add(wingB);

    cab.rows.forEach((r) => {
      const col = r.columns[0];
      if (!col) return;
      for (let k = 0; k < col.shelves; k++) {
        const sy = kick + (r.h * (k + 1)) / (col.shelves + 1);
        const sh = new THREE.Mesh(
          new THREE.ExtrudeGeometry(new THREE.Shape(insetPoly(T + 4).map(([x, z]) => new THREE.Vector2(x, -z))), { depth: T, bevelEnabled: false }),
          woodMat(W - 2 * T, D - 2 * T, ply, false, true),
        );
        sh.rotation.x = -Math.PI / 2;
        sh.position.y = sy + T;
        sh.castShadow = true;
        sh.receiveShadow = true;
        sh.userData.tag = "shelf";
        grp.add(sh);
      }
      if (!col.door) return;
      const dh = r.h - 2 * gap;
      const dw = Ld - 2 * gap;
      const thk = col.door.material === "mdf" ? col.door.mdfThk || S.mdfThk : S.bodyThk;
      const a = new THREE.Vector3(W, 0, -K);
      const b = new THREE.Vector3(K, 0, -D);
      const v = b.clone().sub(a);
      const ang = Math.atan2(-v.z, v.x);
      const n = new THREE.Vector3(-v.z, 0, v.x).normalize();
      const off = thk / 2 + gap;
      const pivot = new THREE.Group();
      pivot.position.set(a.x + n.x * off, kick + gap, a.z + n.z * off);
      pivot.rotation.y = ang;
      const door = box(dw, dh, thk, col.door.material === "glass" ? mats.glass : col.door.material === "mdf" ? mats.mdf : woodMat(dw, dh, ply), "door");
      door.position.set(dw / 2, dh / 2, 0);
      pivot.add(door);
      const hb = handle(Math.min(220, dh * 0.4), "v");
      hb.position.set(dw - 34, dh - 130, thk / 2 + 10);
      pivot.add(hb);
      grp.add(pivot);
      doors.push({ node: pivot, base: ang, sign: -1, cur: 0, mode: "swing", dist: 0 });
    });
    return;
  }

  const { outline, w: W, d: D, style, syncScope, doorSegment, doorSegment2, blindInfo, wallEdges, returnEdges, edgeRoles } = resolved;
  const backT = backThkOf(cab, S);
  const plyBack = cab.backMaterial === "plywood";
  const isHMinus33 = cab.cornerSpec?.constructionMethod === "h-minus-33";
  const sideH = isHMinus33 ? Math.max(40, Math.round((BH - 2 * T) * 10) / 10) : BH;
  const topBotPoly =
    syncScope === "full" && !isHMinus33
      ? offsetPolygonEdgesInward(
          outline,
          edgeRoles.map((r) => (r === "structural" ? T : r === "backVeneer" ? backT : 0)),
        )
      : outline;
  const shelfPoly = offsetPolygonEdgesInward(
    outline,
    edgeRoles.map((r) => (r === "structural" ? T + 2 : r === "backVeneer" ? backT + 2 : 20)),
  );

  const extrudePoly = (pts2d: [number, number][], y: number, th: number, tag: Tag) => {
    const geo = new THREE.ExtrudeGeometry(
      new THREE.Shape(pts2d.map(([x, py]) => new THREE.Vector2(x, py))),
      { depth: th, bevelEnabled: false },
    );
    const m = new THREE.Mesh(geo, woodMat(W, D, ply, false, true));
    m.rotation.x = -Math.PI / 2;
    m.position.y = y;
    m.userData.tag = tag;
    m.castShadow = true;
    m.receiveShadow = true;
    grp.add(m);
  };

  // Bottom and Top: full outer polygon in H−33 mode; inset inside vertical panels in W−33 mode
  extrudePoly(topBotPoly, kick, T, "carcass");
  extrudePoly(topBotPoly, kick + BH - T, T, "carcass");

  const polyCX = outline.reduce((s, p) => s + p[0], 0) / outline.length;
  const polyCY = outline.reduce((s, p) => s + p[1], 0) / outline.length;

  const addPanelOnEdge = (
    p1: [number, number],
    p2: [number, number],
    thk: number,
    isAppliedBack: boolean,
    buttDeduct = false,
  ) => {
    const fullLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const rawLen = buttDeduct ? Math.max(20, fullLen - T) : fullLen;
    const len = isAppliedBack && !plyBack ? Math.max(20, rawLen - 2) : rawLen;
    const panelH = isAppliedBack ? (plyBack ? BH : Math.max(20, BH - 2)) : sideH;
    const panelCenterY = isAppliedBack ? kick + BH / 2 : isHMinus33 ? kick + T + sideH / 2 : kick + BH / 2;
    if (len < 20) return;
    const ux = (p2[0] - p1[0]) / fullLen;
    const uy = (p2[1] - p1[1]) / fullLen;
    // Perpendicular pointing toward polygon center
    let nx = -uy;
    let ny = ux;
    const mx0 = (p1[0] + p2[0]) / 2;
    const my0 = (p1[1] + p2[1]) / 2;
    if (nx * (polyCX - mx0) + ny * (polyCY - my0) < 0) {
      nx = -nx;
      ny = -ny;
    }
    // Both structural panels (T) and back veneer panels (backT) sit flush inside the outer outline
    // so nominal outer size stays exact (e.g. 750×750) and Top/Bottom meet the back veneer inner face with zero gap
    const shift = thk / 2;
    const midX = mx0 + nx * shift;
    const midY = my0 + ny * shift;
    const ang = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
    const mat = isAppliedBack ? mats.back : woodMat(len, panelH, ply);
    const panel = box(len, panelH, thk, mat, isAppliedBack ? "back" : "carcass");
    panel.position.set(midX, panelCenterY, -midY);
    panel.rotation.y = ang;
    grp.add(panel);
  };

  if (syncScope === "full") {
    returnEdges.forEach((e) => addPanelOnEdge(e.p1, e.p2, T, false, false));
    if (style === "blindBase" || style === "leMans") {
      wallEdges.forEach((e) => addPanelOnEdge(e.p1, e.p2, backT, true, false));
      if (blindInfo) {
        const bx = resolved.hand === "left" ? blindInfo.blindPanelMm / 2 : W - blindInfo.blindPanelMm / 2;
        const bp = box(blindInfo.blindPanelMm, sideH, T, woodMat(blindInfo.blindPanelMm, sideH, ply), "carcass");
        bp.position.set(bx, isHMinus33 ? kick + T + sideH / 2 : kick + BH / 2, -D + T / 2);
        grp.add(bp);
      }
    } else if (style !== "custom") {
      wallEdges.forEach((e) => {
        if (e.kind === "backVeneer") addPanelOnEdge(e.p1, e.p2, backT, true, false);
        else addPanelOnEdge(e.p1, e.p2, T, false, Boolean(e.buttDeductT));
      });
    } else {
      wallEdges.slice(0, 2).forEach((e) => addPanelOnEdge(e.p1, e.p2, T, false, false));
    }
  }

  const addDoorOnSeg = (seg: { x1: number; y1: number; x2: number; y2: number }, rowH: number, doorSpec: DoorSpec) => {
    const a = new THREE.Vector3(seg.x1, 0, -seg.y1);
    const b = new THREE.Vector3(seg.x2, 0, -seg.y2);
    const v = b.clone().sub(a);
    const segLen = v.length();
    if (segLen < 60) return;
    const dh = Math.max(40, rowH - 2 * gap);
    const dw = Math.max(40, segLen - 2 * gap);
    const thk = doorSpec.material === "mdf" ? doorSpec.mdfThk || S.mdfThk : S.bodyThk;
    const ang = Math.atan2(-v.z, v.x);
    const n = new THREE.Vector3(-v.z, 0, v.x).normalize();
    const off = thk / 2 + gap;
    const pivot = new THREE.Group();
    pivot.position.set(a.x + n.x * off, kick + gap, a.z + n.z * off);
    pivot.rotation.y = ang;
    const doorMesh = box(
      dw,
      dh,
      thk,
      doorSpec.material === "glass" ? mats.glass : doorSpec.material === "mdf" ? mats.mdf : woodMat(dw, dh, ply),
      "door",
    );
    doorMesh.position.set(dw / 2, dh / 2, 0);
    pivot.add(doorMesh);
    const hb = handle(Math.min(220, dh * 0.4), "v");
    hb.position.set(dw - 34, dh - 130, thk / 2 + 10);
    pivot.add(hb);
    grp.add(pivot);
    doors.push({ node: pivot, base: ang, sign: -1, cur: 0, mode: "swing", dist: 0 });
  };

  cab.rows.forEach((r) => {
    const col = r.columns[0];
    if (!col) return;
    if (syncScope === "full") {
      for (let k = 0; k < col.shelves; k++) {
        const sy = isHMinus33
          ? kick + T + (sideH - T) * ((k + 1) / (col.shelves + 1))
          : kick + (r.h * (k + 1)) / (col.shelves + 1);
        extrudePoly(shelfPoly, sy, T, "shelf");
      }
    }
    if (!col.door) return;
    if (doorSegment) addDoorOnSeg(doorSegment, r.h, col.door);
    if (doorSegment2) addDoorOnSeg(doorSegment2, r.h, col.door);
  });
}

/* ---- dims ---- */
function buildDims(cab: Cabinet, S: Settings, dims: THREE.Group) {
  const H = cab.height;
  const W = cab.width;
  const D = effectiveCarcassDepth(cab, S);
  const backAdd = appliedBackThickness(cab, S);
  const totalD = D + backAdd;
  dims.add(dimLine(new THREE.Vector3(0, H + 130, 60), new THREE.Vector3(W, H + 130, 60), `${W}`));
  dims.add(dimLine(new THREE.Vector3(W + 150, 0, 60), new THREE.Vector3(W + 150, H, 60), `${H}`));
  dims.add(
    dimLine(
      new THREE.Vector3(-150, 40, 0),
      new THREE.Vector3(-150, 40, -totalD),
      backAdd > 0 ? `${totalD} (${D}+${backAdd})` : `${D}`,
    ),
  );
  const kick = kickH(cab, S);
  if (kick > 0) {
    const kickColor = activeViewerTheme === "light" ? "#0369a1" : "#7dd3fc";
    const sp = textSprite(`kick ${Math.round(kick)}`, kickColor);
    sp.position.set(-280, kick / 2, 120);
    dims.add(sp);
  }
}

/** raw project panel — a standing W×H×thk box (grain vertical on the face) */
function buildPanel3D(pn: PanelItem, S: Settings): THREE.Group {
  const g = new THREE.Group();
  // clamp non-finite values (NaN geometry would poison the scene bounding box)
  const w = Number.isFinite(pn.w) ? pn.w : 5;
  const h = Number.isFinite(pn.h) ? pn.h : 5;
  const t = Number.isFinite(pn.thk) ? pn.thk : 0;
  // same rules as generatePanelParts: 0 = auto · unknown material = plywood
  const mat = pn.material ?? "plywood";
  const thk = t > 0 ? t : mat === "mdf" ? S.mdfThk : mat === "back" ? S.backThk : S.bodyThk;
  const W = Math.max(5, w);
  const H = Math.max(5, h);
  let mat3: THREE.Material;
  if (mat === "plywood") {
    const rawPly = plyMaterialById(S, pn.matId ?? null);
    const ply = rawPly.id === S.defaultPlyId
      ? { ...rawPly, color: S.colorPlywood, opacity: clampOp(S.opacityPlywood) }
      : rawPly;
    mat3 = ply && ply.solid ? plyBoxMat(ply) : woodMat(W, H, ply, true);
  } else if (mat === "back") {
    mat3 = makeBackPanelMaterial(S);
  } else {
    const finish = pn.finish ?? S.mdfFinish ?? "white";
    const mdfCustomized = !!S.colorMdf && S.colorMdf.toLowerCase() !== "#d6cfc3";
    mat3 =
      finish === "oak"
        ? woodMat(W, H, { ...OAK_MDF_PLY, color: mdfCustomized ? S.colorMdf : OAK_MDF_PLY.color, opacity: clampOp(S.opacityMdf) }, true)
        : new THREE.MeshStandardMaterial({ color: S.colorMdf, roughness: 0.55, metalness: 0.02, ...trans(S.opacityMdf) });
  }
  const m = box(W, H, thk, mat3, "panel");
  // stands on the floor, floating 60mm in front of the cabinet wall plane so
  // it reads as a separate object
  m.position.set(W / 2, H / 2, thk / 2 + 60);
  g.add(m);
  // geometry is in mm — scale to metres like every cabinet group, so the panel
  // is the same size as the cut part instead of 1000× too big (which inflated
  // the scene bounding box and broke the camera framing)
  g.scale.setScalar(0.001);
  return g;
}

/* ================= viewer ================= */

const _tmpVec = new THREE.Vector3();
const _tmpBox = new THREE.Box3();

let cachedIsSoftwareGl: boolean | null = null;
function detectSoftwareGl(): boolean {
  if (cachedIsSoftwareGl !== null) return cachedIsSoftwareGl;
  if (typeof document === "undefined") {
    cachedIsSoftwareGl = false;
    return false;
  }
  try {
    const cv = document.createElement("canvas");
    const gl = cv.getContext("webgl2") || cv.getContext("webgl");
    if (!gl) {
      cachedIsSoftwareGl = true;
      return true;
    }
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? "");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    cachedIsSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    cachedIsSoftwareGl = false;
  }
  return cachedIsSoftwareGl;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = 256;
  cv.height = 256;
  const ctx = cv.getContext("2d")!;
  const g = ctx.createRadialGradient(128, 128, 10, 128, 128, 124);
  g.addColorStop(0, "rgba(0,0,0,0.52)");
  g.addColorStop(0.55, "rgba(0,0,0,0.22)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export type CameraPreset = "iso" | "top" | "bottom" | "front" | "back" | "side" | "left" | "right" | "reset";

/**
 * Camera preset direction (from target toward camera) + camera up vector.
 * Top/Bottom look along ±Y, so up is -Z: the cabinet FRONT (+Z) sits at
 * the bottom of the screen in both, no flip/mirror. Bottom is tilted
 * slightly toward the front so the underside, bottom panel and kick read
 * clearly. Exported for tests.
 */
export const CAMERA_PRESET_VECTORS: Record<CameraPreset, { dir: [number, number, number]; up: [number, number, number] }> = {
  iso:    { dir: [1.15, 0.8, 1.45],  up: [0, 1, 0] },
  top:    { dir: [0, 1, 0.02],       up: [0, 0, -1] },
  bottom: { dir: [0, -1, 0.18],      up: [0, 0, -1] },
  front:  { dir: [0, 0.16, 1.6],     up: [0, 1, 0] },
  back:   { dir: [0, 0.2, -1.6],     up: [0, 1, 0] },
  side:   { dir: [1.6, 0.24, 0.02],  up: [0, 1, 0] },
  right:  { dir: [1.6, 0.24, 0.02],  up: [0, 1, 0] },
  left:   { dir: [-1.6, 0.24, 0.02], up: [0, 1, 0] },
  reset:  { dir: [1.15, 0.8, 1.45],  up: [0, 1, 0] },
};

/**
 * Mouse-wheel zoom helpers (exported for tests). OrbitControls already
 * normalises deltaMode (line/page) and ctrl-pinch internally; these mirror
 * that maths so the behaviour is pinned by tests and the distance limits
 * stay sensible for the scene size: you cannot zoom inside the cabinet or
 * so far out the kitchen is lost.
 */
export function normalizeWheelDelta(deltaY: number, deltaMode: number, ctrlKey = false): number {
  let d = deltaY;
  if (deltaMode === 1) d *= 16; // lines -> px
  else if (deltaMode === 2) d *= 100; // pages -> px
  if (ctrlKey) d *= 10; // trackpad pinch
  return d;
}
/** Multiplicative distance scale for one wheel event (>1 = zoom out). */
export function wheelZoomScale(deltaY: number, deltaMode: number, ctrlKey = false, zoomSpeed = 1): number {
  const d = normalizeWheelDelta(deltaY, deltaMode, ctrlKey);
  // ~0.95^zoomSpeed per 100px notch, proportional for trackpads.
  return Math.pow(0.95, (-d / 100) * zoomSpeed);
}
export function cameraLimitsForRadius(radius: number): { min: number; max: number } {
  const r = Math.max(0.3, radius);
  return { min: Math.max(0.35, r * 0.35), max: Math.min(40, Math.max(12, r * 14)) };
}
export function clampZoomDistance(distance: number, radius: number): number {
  const { min, max } = cameraLimitsForRadius(radius);
  return Math.min(max, Math.max(min, distance));
}

export interface ViewerOptions {
  spacing: number;
  showDims: boolean;
  followLayout?: boolean;
  /** raw project panels — standing boxes on the floor (auto-flow after the row) */
  panels?: PanelItem[];
  /** Multi-wall Room Mode architectural walls, countertops & fillers */
  room?: RoomConfig | null;
  onContextLost?: (lost: boolean) => void;
}

export class CabinetViewer {
  private renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private ro: ResizeObserver;
  private raf = 0;
  private resizeTimer = 0;
  private afterDrawTimer = 0;
  private renderBusy = false;
  private renderDirty = false;
  private isSoftwareGl: boolean;
  private quality: "default" | "light";
  private pixelRatio = 1;
  private lastTickTs = 0;
  private container: HTMLElement;
  private built: BuiltCabinet[] = [];
  private builtWrap = new THREE.Group();
  private roomGroup = new THREE.Group();
  private selectionGroup = new THREE.Group();
  private selectedCabId: string | null = null;
  private selectedPanelKey: string | null = null;
  private selectedWallId: string | null = null;
  private selectedOpeningId: string | null = null;
  private contactShadow: THREE.Mesh;
  private envTex: THREE.Texture | null = null;
  private camTransition: { pos: THREE.Vector3; target: THREE.Vector3; startedAt?: number } | null = null;
  /** raw project panels — standing boxes on the floor (auto-flow after the row) */
  private panelGroups: THREE.Group[] = [];
  private center = new THREE.Vector3(1.5, 0.45, 0);
  private radius = 2.2;
  /** camera has been framed once; rebuilds must not snap the user's zoom */
  private hasFramedCamera = false;
  /** user orbited/zoomed/panned — setData must preserve their camera */
  private userMovedCamera = false;
  private hemiLight: THREE.HemisphereLight;
  private dirLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;
  private groundMesh: THREE.Mesh;
  private gridLight: THREE.GridHelper;
  private gridDark: THREE.GridHelper;
  private theme: "light" | "dark" =
    typeof document !== "undefined" && document.documentElement.classList.contains("dark") ? "dark" : "light";
  private lightingMood: ShowroomLightingMood | null = null;
  private floorMaterial: ShowroomFloorMaterial | null = null;
  private showGridOverride: boolean | null = null;
  private autoOrbit = false;
  private lastW = 0;
  private lastH = 0;
  private lastDimsData: { cab: Cabinet; S: Settings }[] = [];
  doorsOpen = false;
  drawersOpen = false;
  /** target explode scale (0 assembled … 1 exploded) */
  private explodedTarget = 0;
  /** current damped explode scale (0..1) */
  private explodedK = 0;
  /** show 3D panel ID labels during exploded view (off by default — clean) */
  private explodedLabelsFlag = DEFAULT_EXPLODED_LABELS;
  /** ONE camera fit per explode change (see ExplodeFitScheduler) */
  private explodeFit = new ExplodeFitScheduler();
  private assemblyFit = new ExplodeFitScheduler();
  private explodeFitTimer = 0;
  private assemblyFitTimer = 0;
  /** bounds key of the last setData-driven fit (rebuild churn guard) */
  private lastDataFitKey = "";
  /** camera fits actually performed (diagnostics / harness sampling) */
  cameraFitCount = 0;
  private explodedLabelsGroup = new THREE.Group();
  /** live label sprites + their meshes (positions updated, never rebuilt per frame) */
  private explodedLabelEntries: { sp: THREE.Sprite; mesh: THREE.Mesh }[] = [];
  /** dimension-overlay on/off, restored when leaving the exploded state */
  private dimsFlag = true;
  layerVis: Record<Tag, boolean> = { carcass: true, door: true, drawer: true, shelf: true, back: true, handle: true, kick: true, panel: true };
  private xrayEnabled = false;
  private xrayOpacity = 0.14;
  private xrayShowDoors = true;
  private xrayTransparentDoors = true;
  private xrayTransparentOuterPanels = true;
  private xrayShowInternals = true;
  private xrayBackups: { mesh: THREE.Mesh; mat: THREE.Material | THREE.Material[]; vis: boolean; renderOrder: number }[] = [];
  private xrayEdges: THREE.LineSegments[] = [];
  private xrayMats: THREE.Material[] = [];
  private constructionColorMode = true;
  private constructionBackups: { mesh: THREE.Mesh; mat: THREE.Material | THREE.Material[] }[] = [];
  private constructionMats: THREE.Material[] = [];
  private constructionEdges: THREE.LineSegments[] = [];
  private hideMdfDoorsFlag = false;
  private hiddenMdfMeshes: { obj: THREE.Object3D; vis: boolean }[] = [];
  private replacedDoorNodes: { obj: THREE.Object3D; vis: boolean }[] = [];
  private lastStudioReplacedIds = new Set<string>();
  private studioHideDoorsFlag = false;
  private studioElementsGroup = new THREE.Group();
  private assemblyExplode = 0;
  /** target assembly-explode spread (damped toward in tick, like component explode) */
  private assemblyExplodeTarget = 0;
  private assemblyBadgesGroup = new THREE.Group();
  private assemblyBadgeEntries: { sp: THREE.Sprite; b: BuiltCabinet }[] = [];
  private lastBadges: { cabId: string; label: string }[] | null = null;
  /** Easy Mode 3D grid layers (planes/ghosts/colour/isolation/separation). */
  private easyGridGroup = new THREE.Group();
  private easyGridState: EasyGridSceneState | null = null;
  private easyGridBackups: { mesh: THREE.Mesh; mat: THREE.Material | THREE.Material[] }[] = [];
  private easyGridMats: THREE.Material[] = [];
  /** Hide Fronts: door/drawer/flap/glass fronts + handles hidden, inside visible. */
  private frontsHiddenFlag = false;
  private hiddenFrontEntries: FrontVisibilityEntry[] = [];
  private disposed = false;
  private visible = true;
  private contextLost = false;
  private io: IntersectionObserver | null = null;
  private onContextLostCb?: (lost: boolean) => void;
  private handleVisibilityChange = () => {
    if (!document.hidden) this.requestRender();
  };
  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.onContextLostCb?.(true);
  };
  private handleContextRestored = () => {
    this.contextLost = false;
    this.onContextLostCb?.(false);
    this.requestRender();
  };

  private requestRender = () => {
    if (this.disposed || this.contextLost || !this.visible || document.hidden) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }
    if (this.raf) return;
    this.raf = requestAnimationFrame(this.tick);
  };

  private cancelPendingExplodeFits() {
    if (this.explodeFitTimer) { window.clearTimeout(this.explodeFitTimer); this.explodeFitTimer = 0; }
    if (this.assemblyFitTimer) { window.clearTimeout(this.assemblyFitTimer); this.assemblyFitTimer = 0; }
    this.explodeFit.invalidate();
    this.assemblyFit.invalidate();
  }

  constructor(container: HTMLElement, quality: "default" | "light" = "default", onContextLost?: (lost: boolean) => void) {
    this.container = container;
    this.onContextLostCb = onContextLost;
    this.quality = quality;
    this.isSoftwareGl = detectSoftwareGl();
    this.pixelRatio = this.getRenderPixelRatio();
    const w = container.clientWidth || 800;
    const h = container.clientHeight || 500;
    this.lastW = w;
    this.lastH = h;
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.renderer.domElement.style.display = "block";
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    const isDark = this.theme === "dark";
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = isDark ? 0.98 : 0.94;
    this.renderer.domElement.addEventListener("webglcontextlost", this.handleContextLost);
    this.renderer.domElement.addEventListener("webglcontextrestored", this.handleContextRestored);
    container.appendChild(this.renderer.domElement);

    activeViewerTheme = this.theme;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(isDark ? "#191715" : "#ece7df");
    this.scene.fog = new THREE.Fog(isDark ? "#191715" : "#ece7df", 26, 70);

    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const roomEnv = new RoomEnvironment();
      this.envTex = pmrem.fromScene(roomEnv, 0.04).texture;
      this.scene.environment = this.envTex;
      roomEnv.dispose();
      pmrem.dispose();
    } catch {
      // ignore if headless GL lacks PMREM support
    }

    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.02, 200);
    this.camera.position.set(2.6, 1.6, 3.4);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    // 0.12 settles in ~0.5s: smooth but stops, no long drift/jam.
    this.controls.dampingFactor = 0.12;
    this.controls.rotateSpeed = 0.9;
    this.controls.zoomSpeed = 1;
    // Wheel zooms toward the cursor point (three r185), proportional to
    // deltaY incl. trackpad pinch / line-mode wheels (normalised inside
    // OrbitControls). Listener is on the canvas only, so wheel over UI
    // panels scrolls the panel, never the camera.
    this.controls.zoomToCursor = true;
    this.controls.panSpeed = 0.9;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.015;
    const lim0 = cameraLimitsForRadius(this.radius);
    this.controls.minDistance = lim0.min;
    this.controls.maxDistance = lim0.max;
    this.controls.target.set(0.8, 0.45, 0);
    this.controls.addEventListener("start", () => {
      // User grabbed the camera (orbit / wheel zoom / pan): cancel any
      // transition AND any pending debounced explode fit so nothing yanks
      // the view while zooming, and remember the camera is theirs now —
      // rebuilds (setData) must preserve their zoom, never snap back.
      this.userMovedCamera = true;
      this.camTransition = null;
      this.cancelPendingExplodeFits();
    });
    this.controls.addEventListener("change", this.requestRender);
    document.addEventListener("visibilitychange", this.handleVisibilityChange);

    this.hemiLight = new THREE.HemisphereLight(
      isDark ? "#f2e8da" : "#f7f3ed",
      isDark ? "#28211a" : "#c7b8a3",
      isDark ? 0.86 : 0.96,
    );
    this.scene.add(this.hemiLight);
    this.dirLight = new THREE.DirectionalLight(isDark ? "#ffebd2" : "#fff4e2", isDark ? 1.68 : 1.46);
    this.dirLight.castShadow = !this.isSoftwareGl;
    const shadowResolution = quality === "light" ? 1024 : 2048;
    this.dirLight.shadow.mapSize.set(shadowResolution, shadowResolution);
    this.dirLight.shadow.bias = -0.0005;
    this.dirLight.shadow.normalBias = 0.02;
    this.scene.add(this.dirLight, this.dirLight.target);
    this.fillLight = new THREE.DirectionalLight(isDark ? "#d8cbb8" : "#dce5ea", isDark ? 0.48 : 0.44);
    this.fillLight.position.set(-4, 3, -5);
    this.scene.add(this.fillLight);

    this.groundMesh = new THREE.Mesh(
      new THREE.CircleGeometry(45, 64),
      new THREE.MeshStandardMaterial({ color: isDark ? "#221f1b" : "#dfd8cc", roughness: 0.96, metalness: 0.01 }),
    );
    this.groundMesh.rotation.x = -Math.PI / 2;
    this.groundMesh.receiveShadow = true;
    this.scene.add(this.groundMesh);

    const shadowTex = createContactShadowTexture();
    this.contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: isDark ? 0.5 : 0.28, depthWrite: false }),
    );
    this.contactShadow.rotation.x = -Math.PI / 2;
    this.contactShadow.position.y = 0.001;
    this.scene.add(this.contactShadow);

    this.gridLight = new THREE.GridHelper(45, 90, "#bdb3a3", "#cfc7b9");
    (this.gridLight.material as THREE.Material).transparent = true;
    (this.gridLight.material as THREE.Material).opacity = 0.42;
    this.gridLight.position.y = 0.002;
    this.gridLight.visible = !isDark;
    this.scene.add(this.gridLight);

    this.gridDark = new THREE.GridHelper(45, 90, "#3a342d", "#292520");
    (this.gridDark.material as THREE.Material).transparent = true;
    (this.gridDark.material as THREE.Material).opacity = 0.55;
    this.gridDark.position.y = 0.002;
    this.gridDark.visible = isDark;
    this.scene.add(this.gridDark);

    this.scene.add(this.builtWrap);
    this.studioElementsGroup.name = "studioElements";
    this.scene.add(this.studioElementsGroup);
    this.scene.add(this.roomGroup);
    this.scene.add(this.selectionGroup);
    this.scene.add(this.assemblyBadgesGroup);
    this.easyGridGroup.name = "easyGridLayers";
    this.scene.add(this.easyGridGroup);
    this.explodedLabelsGroup.name = "explodedPanelLabels";
    this.scene.add(this.explodedLabelsGroup);

    this.ro = new ResizeObserver(() => {
      if (this.resizeTimer || this.disposed) return;
      this.resizeTimer = window.setTimeout(() => {
        this.resizeTimer = 0;
        if (!this.disposed) this.resize();
      }, 0);
    });
    this.ro.observe(container);

    // only render while the canvas is actually on screen
    this.io = new IntersectionObserver((es) => {
      this.visible = es.some((e) => e.isIntersecting);
      if (this.visible) this.requestRender();
    }, { threshold: 0.01 });
    this.io.observe(container);
    this.requestRender();
  }

  setTheme(theme: "light" | "dark") {
    if (this.disposed || this.theme === theme) return;
    this.theme = theme;
    activeViewerTheme = theme;
    this.applyEnvironmentVisuals();

    // Refresh dimension sprites cleanly for the active theme
    this.built.forEach((b, idx) => {
      const payload = this.lastDimsData[idx];
      if (!payload) return;
      b.dims.children.forEach((c) => disposeObject(c));
      b.dims.clear();
      buildDims(payload.cab, payload.S, b.dims);
      b.dims.visible = this.explodedK > 0.01 ? false : this.dimsFlag;
    });
    this.applyXrayInternal();
    this.refreshSelectionHighlight();
    this.requestRender();
  }

  setLightingMood(mood: ShowroomLightingMood | null) {
    if (this.disposed || this.lightingMood === mood) return;
    this.lightingMood = mood;
    this.applyEnvironmentVisuals();
    this.requestRender();
  }

  setFloorMaterial(floor: ShowroomFloorMaterial | null) {
    if (this.disposed || this.floorMaterial === floor) return;
    this.floorMaterial = floor;
    this.applyEnvironmentVisuals();
    this.requestRender();
  }

  setGridVisible(show: boolean | null) {
    if (this.disposed || this.showGridOverride === show) return;
    this.showGridOverride = show;
    this.applyEnvironmentVisuals();
    this.requestRender();
  }

  setAutoOrbit(enabled: boolean) {
    if (this.disposed || this.autoOrbit === enabled) return;
    this.autoOrbit = enabled;
    this.controls.autoRotate = enabled;
    this.controls.autoRotateSpeed = 0.85;
    if (enabled) this.camTransition = null;
    this.requestRender();
  }

  private applyEnvironmentVisuals() {
    const isDark = this.lightingMood === "dramatic" || (!this.lightingMood && this.theme === "dark");
    const moodCfg: Record<
      ShowroomLightingMood,
      {
        bg: string;
        exposure: number;
        hemiSky: string;
        hemiGround: string;
        hemiInt: number;
        dirColor: string;
        dirInt: number;
        fillColor: string;
        fillInt: number;
        shadowOp: number;
        groundColor: string;
      }
    > = {
      daylight: {
        bg: "#edf1f5",
        exposure: 1.0,
        hemiSky: "#ffffff",
        hemiGround: "#d2cfc9",
        hemiInt: 1.12,
        dirColor: "#fff8ed",
        dirInt: 1.48,
        fillColor: "#d6e5f5",
        fillInt: 0.56,
        shadowOp: 0.24,
        groundColor: "#e4e6e9",
      },
      warm: {
        bg: "#f1e8dc",
        exposure: 1.02,
        hemiSky: "#fff6ea",
        hemiGround: "#c7b299",
        hemiInt: 0.98,
        dirColor: "#ffe5c2",
        dirInt: 1.62,
        fillColor: "#ebd7c1",
        fillInt: 0.44,
        shadowOp: 0.3,
        groundColor: "#dfd3c2",
      },
      gallery: {
        bg: "#e7e9ed",
        exposure: 0.97,
        hemiSky: "#f8f9fb",
        hemiGround: "#bfc3c9",
        hemiInt: 0.9,
        dirColor: "#f7f5f2",
        dirInt: 1.68,
        fillColor: "#d2dae4",
        fillInt: 0.5,
        shadowOp: 0.34,
        groundColor: "#d8dbe0",
      },
      dramatic: {
        bg: "#16191f",
        exposure: 1.08,
        hemiSky: "#c8d0dc",
        hemiGround: "#1c1917",
        hemiInt: 0.62,
        dirColor: "#ffd9a8",
        dirInt: 2.05,
        fillColor: "#7e9ec2",
        fillInt: 0.6,
        shadowOp: 0.58,
        groundColor: "#1f2228",
      },
    };

    if (this.lightingMood) {
      const mCfg = moodCfg[this.lightingMood];
      this.renderer.toneMappingExposure = mCfg.exposure;
      this.scene.background = new THREE.Color(mCfg.bg);
      this.scene.fog = new THREE.Fog(mCfg.bg, 26, 70);
      this.hemiLight.color.set(mCfg.hemiSky);
      this.hemiLight.groundColor.set(mCfg.hemiGround);
      this.hemiLight.intensity = mCfg.hemiInt;
      this.dirLight.color.set(mCfg.dirColor);
      this.dirLight.intensity = mCfg.dirInt;
      this.fillLight.color.set(mCfg.fillColor);
      this.fillLight.intensity = mCfg.fillInt;
      (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = mCfg.shadowOp;
      const gMat = this.groundMesh.material as THREE.MeshStandardMaterial;
      if (this.floorMaterial) {
        const tex = createShowroomFloorBaseTexture(this.floorMaterial).clone();
        tex.repeat.set(34, 34);
        tex.needsUpdate = true;
        if (gMat.map) gMat.map.dispose();
        gMat.map = tex;
        gMat.color.set("#ffffff");
        gMat.roughness = SHOWROOM_FLOOR_ROUGHNESS[this.floorMaterial].roughness;
        gMat.metalness = SHOWROOM_FLOOR_ROUGHNESS[this.floorMaterial].metalness;
      } else {
        if (gMat.map) {
          gMat.map.dispose();
          gMat.map = null;
        }
        gMat.color.set(mCfg.groundColor);
        gMat.roughness = 0.96;
        gMat.metalness = 0.01;
      }
      gMat.needsUpdate = true;
    } else {
      this.renderer.toneMappingExposure = isDark ? 0.98 : 0.94;
      this.scene.background = new THREE.Color(isDark ? "#191715" : "#ece7df");
      this.scene.fog = new THREE.Fog(isDark ? "#191715" : "#ece7df", 26, 70);
      this.hemiLight.color.set(isDark ? "#f2e8da" : "#f7f3ed");
      this.hemiLight.groundColor.set(isDark ? "#28211a" : "#c7b8a3");
      this.hemiLight.intensity = isDark ? 0.86 : 0.96;
      this.dirLight.color.set(isDark ? "#ffebd2" : "#fff4e2");
      this.dirLight.intensity = isDark ? 1.68 : 1.46;
      this.fillLight.color.set(isDark ? "#d8cbb8" : "#dce5ea");
      this.fillLight.intensity = isDark ? 0.48 : 0.44;
      const gMat = this.groundMesh.material as THREE.MeshStandardMaterial;
      if (this.floorMaterial) {
        const tex = createShowroomFloorBaseTexture(this.floorMaterial).clone();
        tex.repeat.set(34, 34);
        tex.needsUpdate = true;
        if (gMat.map) gMat.map.dispose();
        gMat.map = tex;
        gMat.color.set("#ffffff");
        gMat.roughness = SHOWROOM_FLOOR_ROUGHNESS[this.floorMaterial].roughness;
        gMat.metalness = SHOWROOM_FLOOR_ROUGHNESS[this.floorMaterial].metalness;
      } else {
        if (gMat.map) {
          gMat.map.dispose();
          gMat.map = null;
        }
        gMat.color.set(isDark ? "#221f1b" : "#dfd8cc");
        gMat.roughness = 0.96;
        gMat.metalness = 0.01;
      }
      gMat.needsUpdate = true;
      (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = isDark ? 0.5 : 0.28;
    }

    const showGrid = this.showGridOverride !== null ? this.showGridOverride : true;
    this.gridLight.visible = showGrid && !isDark;
    this.gridDark.visible = showGrid && isDark;
  }

  private afterDraw(cb: () => void) {
    try {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync === "function") {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (this.disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            this.afterDrawTimer = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            this.afterDrawTimer = window.setTimeout(cb, 80);
          }
        };
        this.afterDrawTimer = window.setTimeout(poll, 5);
        return;
      }
    } catch {}
    this.afterDrawTimer = window.setTimeout(cb, 80);
  }

  private tick = (now: number) => {
    this.raf = 0;
    if (this.disposed || this.contextLost || !this.visible || document.hidden) return;
    this.renderBusy = true;
    this.renderDirty = false;
    const dt = this.lastTickTs > 0 ? Math.min(0.1, Math.max(0.001, (now - this.lastTickTs) / 1000)) : 1 / 60;
    this.lastTickTs = now;

    let animating = false;

    if (this.camTransition) {
      const lambda = 10;
      this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, this.camTransition.pos.x, lambda, dt);
      this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, this.camTransition.pos.y, lambda, dt);
      this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, this.camTransition.pos.z, lambda, dt);
      this.controls.target.x = THREE.MathUtils.damp(this.controls.target.x, this.camTransition.target.x, lambda, dt);
      this.controls.target.y = THREE.MathUtils.damp(this.controls.target.y, this.camTransition.target.y, lambda, dt);
      this.controls.target.z = THREE.MathUtils.damp(this.controls.target.z, this.camTransition.target.z, lambda, dt);
      if (
        (this.camera.position.distanceTo(this.camTransition.pos) < 0.004 &&
          this.controls.target.distanceTo(this.camTransition.target) < 0.004) ||
        // Stall guard: a goal the OrbitControls clamps make unreachable
        // (polar/distance) must snap-complete, not damp-fight forever.
        (this.camTransition.startedAt !== undefined && now - this.camTransition.startedAt > 1400)
      ) {
        this.camera.position.copy(this.camTransition.pos);
        this.controls.target.copy(this.camTransition.target);
        this.camTransition = null;
      } else {
        animating = true;
      }
    }

    if (Math.abs(this.assemblyExplodeTarget - this.assemblyExplode) > 0.002) {
      this.assemblyExplode = THREE.MathUtils.damp(this.assemblyExplode, this.assemblyExplodeTarget, 10, dt);
      this.applyAssemblyExplodeInternal();
      this.updateAssemblyBadgePositions();
      animating = true;
    } else if (this.assemblyExplode !== this.assemblyExplodeTarget) {
      this.assemblyExplode = this.assemblyExplodeTarget;
      this.applyAssemblyExplodeInternal();
      this.updateAssemblyBadgePositions();
    }
    // NO camera fit in the tick loop, ever: fitting is claimed once per
    // explode change in setExploded/setAssemblyExplode (preset = immediate,
    // slider = debounced on release). A settle-fit here restarted the
    // camera transition repeatedly — the zoom in/out "jam".

    if (Math.abs(this.explodedTarget - this.explodedK) > 0.002) {
      const nextK = THREE.MathUtils.damp(this.explodedK, this.explodedTarget, 10, dt);
      this.applyExplodedPositions(nextK);
      animating = true;
    } else if (this.explodedK !== this.explodedTarget) {
      this.applyExplodedPositions(this.explodedTarget);
    }

    if (this.controls.autoRotate) animating = true;
    // Damping residual: OrbitControls decays spherical/pan deltas inside
    // update(); if the camera is still moving, keep the frame loop alive
    // until it settles and stops (otherwise zoom froze mid-damp, then the
    // next wheel notch jumped).
    const camBefore = this.camera.position.clone();
    const tgtBefore = this.controls.target.clone();
    this.controls.update();
    if (
      this.camera.position.distanceToSquared(camBefore) > 1e-10 ||
      this.controls.target.distanceToSquared(tgtBefore) > 1e-10
    ) animating = true;
    this.updateFloorVisibility();

    this.built.forEach((b) => {
      b.doors.forEach((d) => {
        const target = this.doorsOpen ? 1 : 0;
        if (Math.abs(target - d.cur) > 0.001) {
          d.cur = THREE.MathUtils.damp(d.cur, target, 9, dt);
          animating = true;
        } else {
          d.cur = target;
        }
      });
      b.drawers.forEach((dr) => {
        const target = this.drawersOpen && (!dr.hidden || this.doorsOpen) ? 1 : 0;
        if (Math.abs(target - dr.cur) > 0.001) {
          dr.cur = THREE.MathUtils.damp(dr.cur, target, 9, dt);
          animating = true;
        } else {
          dr.cur = target;
        }
      });
      applyBuiltOpenState(b, this.doorsOpen, this.drawersOpen);
    });

    this.renderer.render(this.scene, this.camera);

    const finish = () => {
      this.renderBusy = false;
      if (animating || this.renderDirty) this.requestRender();
    };
    if (this.isSoftwareGl) this.afterDraw(finish);
    else finish();
  };

  /** Bottom view: floor disc/grid/shadow would block the underside. */
  private updateFloorVisibility() {
    const underFloor = this.camera.position.y < 0.01;
    this.groundMesh.visible = !underFloor;
    const showGrid = this.showGridOverride !== null ? this.showGridOverride : true;
    this.gridLight.visible = !underFloor && showGrid && this.theme !== "dark";
    this.gridDark.visible = !underFloor && showGrid && this.theme === "dark";
    this.contactShadow.visible = !underFloor && this.built.length > 0;
  }

  private resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w < 1 || h < 1) return;
    const pixelRatio = this.getRenderPixelRatio();
    if (w === this.lastW && h === this.lastH && pixelRatio === this.pixelRatio) return;
    this.lastW = w;
    this.lastH = h;
    if (pixelRatio !== this.pixelRatio) {
      this.pixelRatio = pixelRatio;
      this.renderer.setPixelRatio(pixelRatio);
    }
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.requestRender();
    // NO refit on resize/split-resize while exploded: aspect-only update.
    // Refit-on-resize fed the camera jam (layout jitter -> fit -> jitter);
    // the user can press Fit explicitly.
  }

  private getRenderPixelRatio() {
    const minPixelRatio = 2;
    const maxPixelRatio = this.isSoftwareGl ? 2 : this.quality === "light" ? 2.5 : 3;
    return Math.min(Math.max(window.devicePixelRatio || 1, minPixelRatio), maxPixelRatio);
  }

  setData(cabs: Cabinet[], S: Settings, opts: ViewerOptions) {
    activeViewerTheme = this.theme;
    woodOpacity = clampOp(S.opacityPlywood); // carcass panels use the plywood texture
    mats = m(S);
    this.dimsFlag = opts.showDims;
    if (opts.onContextLost) this.onContextLostCb = opts.onContextLost;
    // Explode state survives a rebuild: fresh cabinets capture their
    // assembled bases at build time and the current target amount is
    // re-applied instantly below — no snap to assembled + replay.
    this.clearXrayVisuals();
    this.clearConstructionColors();
    this.clearHideMdfDoors();
    this.clearEasyGridVisuals();
    this.hiddenFrontEntries = [];
    this.clearAssemblyBadges();
    this.clearExplodedLabels();
    this.explodedK = 0;
    this.assemblyExplode = this.assemblyExplodeTarget;
    this.built.forEach((b) => disposeObject(b.group));
    this.built = [];
    this.lastDimsData = [];
    this.panelGroups.forEach((g) => disposeObject(g));
    this.panelGroups = [];
    this.builtWrap.clear();

    const spacing = isFinite(opts.spacing) ? opts.spacing : 0;
    const laid = (cab: Cabinet) =>
      opts.followLayout && !!cab.layout && Number.isFinite(cab.layout.x) && Number.isFinite(cab.layout.y);
    let x = 0;
    cabs.forEach((cab) => {
      if (laid(cab)) {
        const q = Number.isFinite(cab.qty) ? Math.max(1, Math.ceil(cab.qty || 1)) : 1;
        x = Math.max(x, cab.layout!.x + q * (cab.width + spacing));
      }
    });
    const useCategoryColors = !!opts.room && (opts.room.roomColorMode ?? "category") === "category";
    cabs.forEach((cab) => {
      const q = Math.max(1, cab.qty || 1);
      const cabS = cabinetDisplaySettings(cab, S, useCategoryColors);
      mats = m(cabS);
      for (let i = 0; i < q; i++) {
        const bc = buildCabinetGroup(cab, cabS);
        bc.group.scale.setScalar(0.001);
        const rotDeg = cab.plan?.rotDeg && Number.isFinite(cab.plan.rotDeg) ? cab.plan.rotDeg : 0;
        if (opts.room) {
          const theta = THREE.MathUtils.degToRad(rotDeg);
          const cos = Math.cos(theta);
          const sin = Math.sin(theta);
          const corners: [number, number][] = [
            [0, 0],
            [cab.width, 0],
            [0, -cab.depth],
            [cab.width, -cab.depth],
          ];
          let minLx = Infinity;
          let minLz = Infinity;
          for (const [lx, lz] of corners) {
            const rx = lx * cos + lz * sin;
            const rz = -lx * sin + lz * cos;
            if (rx < minLx) minLx = rx;
            if (rz < minLz) minLz = rz;
          }
          const baseX = Number.isFinite(cab.plan?.x) ? cab.plan!.x : laid(cab) ? cab.layout!.x : x;
          const baseZ = Number.isFinite(cab.plan?.z) ? cab.plan!.z : 0;
          const baseY = laid(cab) ? cab.layout!.y : 0;
          bc.group.rotation.y = theta;
          bc.group.position.x = (baseX + i * (cab.width + spacing) - minLx) / 1000;
          bc.group.position.y = baseY / 1000;
          bc.group.position.z = (baseZ - minLz) / 1000;
          if (!Number.isFinite(cab.plan?.x) && !laid(cab)) x += cab.width + spacing;
        } else {
          if (laid(cab)) {
            bc.group.position.x = (cab.layout!.x + i * (cab.width + spacing)) / 1000;
            bc.group.position.y = cab.layout!.y / 1000;
          } else {
            bc.group.position.x = x / 1000;
            bc.group.position.y = 0;
            x += cab.width + spacing;
          }
          bc.group.position.z = (Number.isFinite(cab.plan?.z) ? cab.plan!.z : 0) / 1000;
          if (rotDeg) {
            bc.group.rotation.y = -THREE.MathUtils.degToRad(rotDeg);
          }
        }
        bc.group.userData.easyBasePos = bc.group.position.clone();
        bc.dims.visible = opts.showDims;
        applyBuiltOpenState(bc, this.doorsOpen, this.drawersOpen, true);
        this.builtWrap.add(bc.group);
        this.built.push(bc);
        this.lastDimsData.push({ cab, S });
        this.applyLayers(bc);
      }
      if (cabS !== S) mats = m(S);
    });

    if (opts.panels && opts.panels.length) {
      let px = x + 80;
      opts.panels.forEach((pn) => {
        if (!pn || !(pn.w > 0) || !(pn.h > 0)) return;
        const grp = buildPanel3D(pn, S);
        const laidP = opts.followLayout && !!pn.layout && Number.isFinite(pn.layout.x) && Number.isFinite(pn.layout.y ?? 0);
        if (laidP) {
          grp.position.x = pn.layout!.x / 1000;
          grp.position.y = (pn.layout!.y ?? 0) / 1000;
        } else {
          grp.position.x = px / 1000;
          px += Math.max(50, pn.w) + 60;
        }
        const pz = pn.plan && Number.isFinite(pn.plan.z) ? pn.plan.z : 0;
        grp.position.z = pz / 1000;
        this.builtWrap.add(grp);
        this.panelGroups.push(grp);
        this.applyVis(grp);
      });
    }

    // Room Mode architectural walls, continuous countertops, cutouts & fillers (non-modelBounds helper group)
    this.roomGroup.children.forEach((c) => disposeObject(c));
    this.roomGroup.clear();
    if (opts.room) {
      buildRoom3D(opts.room, cabs, S, this.roomGroup, this.theme, this.floorMaterial);
    }

    const bbox = _tmpBox.setFromObject(this.builtWrap);
    if (opts.room) {
      const roomBounds = new THREE.Box3().setFromObject(this.roomGroup);
      if (!roomBounds.isEmpty()) bbox.union(roomBounds);
    }
    if (!bbox.isEmpty()) {
      const prevCenter = this.center.clone();
      const prevRadius = this.radius;
      bbox.getCenter(this.center);
      const size = bbox.getSize(_tmpVec);
      this.radius = Math.max(size.x, size.y, size.z, 0.6) / 2;
      const lim = cameraLimitsForRadius(this.radius);
      this.controls.minDistance = lim.min;
      this.controls.maxDistance = lim.max;
      // Frame only the first time, or when the scene changed drastically
      // (new project / room). NEVER snap on every rebuild: React identity
      // churn + edits called setData constantly, resetting the user's
      // wheel zoom back to radius*2.6 — the zoom "problem". While
      // exploded the claimed fit below handles framing once.
      const drastic =
        !this.hasFramedCamera ||
        prevCenter.distanceTo(this.center) > Math.max(prevRadius, this.radius) * 1.5 ||
        this.radius / Math.max(0.01, prevRadius) > 1.9 ||
        prevRadius / Math.max(0.01, this.radius) > 1.9;
      if (
        drastic && !this.userMovedCamera &&
        this.explodedTarget <= 0.001 && this.assemblyExplodeTarget <= 0.001
      ) {
        const dir = this.camera.position.clone().sub(this.controls.target).normalize();
        this.controls.target.copy(this.center);
        this.camera.position.copy(this.center.clone().addScaledVector(dir, this.radius * 2.6));
        this.hasFramedCamera = true;
      } else if (!this.hasFramedCamera) {
        this.hasFramedCamera = true;
      }
      this.dirLight.position.set(this.center.x + this.radius * 1.4, this.radius * 2.6 + 1.2, this.center.z + this.radius * 1.8);
      this.dirLight.target.position.copy(this.center);
      const sc = this.dirLight.shadow.camera;
      sc.left = -this.radius * 1.7;
      sc.right = this.radius * 1.7;
      sc.top = this.radius * 1.7;
      sc.bottom = -this.radius * 1.7;
      sc.far = 60;
      sc.updateProjectionMatrix();

      this.contactShadow.visible = true;
      this.contactShadow.position.set(this.center.x, 0.001, this.center.z);
      this.contactShadow.scale.set(Math.max(1.2, size.x * 1.55), Math.max(1.2, size.z * 1.9), 1);
    } else {
      this.contactShadow.visible = false;
    }
    this.applyAssemblyExplodeInternal();
    this.applyConstructionColorsInternal();
    this.applyXrayInternal();
    this.applyHideMdfDoorsInternal();
    // Easy grid layers + Hide Fronts survive rebuilds like explode/open state.
    this.applyEasyGridInternal();
    this.applyFrontsHiddenInternal();
    this.refreshAssemblyBadges();
    if (this.explodedTarget > 0.001 || this.assemblyExplodeTarget > 0.001) {
      // Re-apply the preserved explode amount to the fresh meshes now.
      if (this.explodedTarget > 0.001) this.applyExplodedPositions(this.explodedTarget);
      // Fit ONCE per distinct exploded bounds: identical rebuilds (React
      // identity churn) must not refit — that was a camera-jam trigger.
      const fb = this.sceneBoundsForFraming();
      const key = fb.isEmpty() ? "" :
        [fb.min.x, fb.min.y, fb.min.z, fb.max.x, fb.max.y, fb.max.z]
          .map((v) => v.toFixed(2)).join(",") +
        `|${this.explodedTarget.toFixed(2)}|${this.assemblyExplodeTarget.toFixed(2)}`;
      if (key && key !== this.lastDataFitKey) {
        this.lastDataFitKey = key;
        this.fitToView(1.1);
      }
    } else {
      this.lastDataFitKey = "";
    }
    this.refreshSelectionHighlight();
    this.requestRender();
  }

  setSelectedCabinet(cabId: string | null) {
    if (this.selectedCabId === cabId) return;
    this.selectedCabId = cabId;
    this.reapplyExplodeForSelection();
    this.refreshSelectionHighlight();
    this.requestRender();
  }

  setSelectedPanel(cabId: string | null, panelKey: string | null) {
    if (this.selectedCabId === cabId && this.selectedPanelKey === panelKey) return;
    const cabChanged = this.selectedCabId !== cabId;
    this.selectedCabId = cabId;
    this.selectedPanelKey = panelKey;
    if (cabChanged) this.reapplyExplodeForSelection();
    this.refreshSelectionHighlight();
    this.requestRender();
  }

  /** Selection decides WHICH cabinet explodes in a room (see
   *  explodeScaleForCabinet), so a selection change while exploded
   *  re-applies immediately — but does NOT refit the camera (fit is
   *  claimed once per explode change; Fit button reframes on demand). */
  private reapplyExplodeForSelection() {
    if (this.explodedTarget <= 0.001 && this.explodedK <= 0.001) return;
    this.applyExplodedPositions(this.explodedK);
  }

  setSelectedRoomItem(wallId: string | null, openingId: string | null) {
    if (this.selectedWallId === wallId && this.selectedOpeningId === openingId) return;
    this.selectedWallId = wallId;
    this.selectedOpeningId = openingId;
    this.refreshSelectionHighlight();
    this.requestRender();
  }

  private refreshSelectionHighlight() {
    this.selectionGroup.children.forEach((child) => disposeObject(child));
    this.selectionGroup.clear();
    const isLight = this.theme === "light";
    const selColor = isLight ? "#0284c7" : "#38bdf8";
    const panelColor = isLight ? "#c2590b" : "#fb923c";

    if (this.selectedCabId) {
      this.built.forEach((b) => {
        if (b.group.userData?.cabId !== this.selectedCabId) return;
        const box3 = new THREE.Box3().setFromObject(b.group);
        if (!box3.isEmpty()) {
          const helper = new THREE.Box3Helper(box3, new THREE.Color(selColor));
          (helper.material as THREE.LineBasicMaterial).transparent = true;
          (helper.material as THREE.LineBasicMaterial).opacity = 0.88;
          this.selectionGroup.add(helper);
        }
        if (this.selectedPanelKey) {
          b.group.updateWorldMatrix(true, true);
          b.group.traverse((obj) => {
            if (obj.userData?.panelKey !== this.selectedPanelKey) return;
            const pBox = new THREE.Box3().setFromObject(obj);
            if (pBox.isEmpty()) return;
            pBox.expandByScalar(0.004);
            const pHelp = new THREE.Box3Helper(pBox, new THREE.Color(panelColor));
            (pHelp.material as THREE.LineBasicMaterial).transparent = true;
            (pHelp.material as THREE.LineBasicMaterial).opacity = 0.98;
            this.selectionGroup.add(pHelp);
          });
        }
      });
    }

    if (this.selectedWallId || this.selectedOpeningId) {
      this.roomGroup.updateWorldMatrix(true, true);
      this.roomGroup.traverse((obj) => {
        const matchOpening = this.selectedOpeningId && obj.userData?.openingId === this.selectedOpeningId;
        const matchWall = !this.selectedOpeningId && this.selectedWallId && obj.userData?.wallId === this.selectedWallId && !obj.userData?.openingId;
        if (!matchOpening && !matchWall) return;
        const box3 = new THREE.Box3().setFromObject(obj);
        if (box3.isEmpty()) return;
        box3.expandByScalar(0.005);
        const helper = new THREE.Box3Helper(box3, new THREE.Color(matchOpening ? panelColor : selColor));
        (helper.material as THREE.LineBasicMaterial).transparent = true;
        (helper.material as THREE.LineBasicMaterial).opacity = 0.9;
        this.selectionGroup.add(helper);
      });
    }
  }

  setShowDims(v: boolean) {
    this.dimsFlag = v;
    this.built.forEach((b) => (b.dims.visible = this.explodedK > 0.01 ? false : v));
    this.requestRender();
  }

  private applyLayers(bc: BuiltCabinet) {
    bc.group.traverse((o) => {
      const tag = (o as THREE.Mesh).userData?.tag as Tag | undefined;
      if (tag && tag in this.layerVis) o.visible = this.layerVis[tag];
    });
  }

  private applyVis(root: THREE.Object3D) {
    root.traverse((o) => {
      const tag = (o as THREE.Mesh).userData?.tag as Tag | undefined;
      if (tag && tag in this.layerVis) o.visible = this.layerVis[tag];
    });
  }

  setLayer(tag: string, vis: boolean) {
    this.layerVis[tag as Tag] = vis;
    this.built.forEach((b) => this.applyLayers(b));
    this.panelGroups.forEach((g) => this.applyVis(g));
    if (this.xrayEnabled) this.applyXrayInternal();
    this.requestRender();
  }

  private clearXrayVisuals() {
    for (const bk of this.xrayBackups) {
      bk.mesh.material = bk.mat;
      bk.mesh.visible = bk.vis;
      bk.mesh.renderOrder = bk.renderOrder;
    }
    this.xrayBackups = [];
    for (const line of this.xrayEdges) {
      line.parent?.remove(line);
      line.geometry.dispose();
    }
    this.xrayEdges = [];
    for (const mat of this.xrayMats) {
      mat.dispose();
    }
    this.xrayMats = [];
  }

  private isInternalXrayMesh(mesh: THREE.Mesh, cabW: number, cabH: number): boolean {
    const tag = mesh.userData?.tag as Tag | undefined;
    if (tag === "shelf" || tag === "drawer") return true;
    const key = typeof mesh.userData?.panelKey === "string" ? mesh.userData.panelKey : "";
    if (key.startsWith("upright:") || key.startsWith("divider:") || key.startsWith("splitter:")) return true;
    if (tag === "carcass") {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const bb = mesh.geometry.boundingBox;
      if (bb) {
        const gw = bb.max.x - bb.min.x;
        const gh = bb.max.y - bb.min.y;
        const base = (mesh.userData.basePos as THREE.Vector3 | undefined) ?? mesh.position;
        // Thin vertical interior partition inside side walls
        if (gw <= 26 && base.x > cabW * 0.08 && base.x < cabW * 0.92) return true;
        // Thin horizontal interior shelf / splitter / row divider away from outer top/bottom
        if (gh <= 26 && base.y > cabH * 0.11 && base.y < cabH * 0.92) return true;
      }
    }
    return false;
  }

  private applyXrayInternal(forceLightPaper = false) {
    this.clearXrayVisuals();
    if (!this.xrayEnabled || this.built.length === 0) return;

    const isDark = !forceLightPaper && this.theme === "dark";
    const opacity = THREE.MathUtils.clamp(this.xrayOpacity, 0.04, 0.55);
    const carcassShellMat = new THREE.MeshStandardMaterial({
      color: isDark ? "#7fa6cf" : "#64748b",
      transparent: true,
      opacity,
      depthWrite: false,
      roughness: 0.45,
      metalness: 0.05,
      side: THREE.FrontSide,
    });
    const doorShellMat = new THREE.MeshStandardMaterial({
      color: isDark ? "#38bdf8" : "#0284c7",
      transparent: true,
      opacity: Math.min(opacity * 0.9, 0.24),
      depthWrite: false,
      roughness: 0.3,
      metalness: 0.05,
      side: THREE.FrontSide,
    });
    const studioDoorGlassMat = new THREE.MeshStandardMaterial({
      color: isDark ? "#7dd3fc" : "#0ea5e9",
      transparent: true,
      opacity: Math.min(opacity * 0.55, 0.14),
      depthWrite: false,
      roughness: 0.12,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    // Back panel keeps its teal-grey identity in X-ray (more opaque than
    // the carcass shell) so the inside back is recognisable.
    const backShellMat = new THREE.MeshStandardMaterial({
      color: BACK_PANEL_COLOR,
      transparent: true,
      opacity: Math.min(0.62, opacity + 0.22),
      depthWrite: false,
      roughness: 0.7,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const backEdgeMat = new THREE.LineBasicMaterial({
      color: isDark ? "#8fc7ba" : "#33544d",
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
    });
    const edgeColor = isDark ? "#bae6fd" : "#0f172a";
    const edgeMat = new THREE.LineBasicMaterial({
      color: edgeColor,
      transparent: true,
      opacity: isDark ? 0.52 : 0.42,
      depthWrite: false,
    });
    const doorEdgeMat = new THREE.LineBasicMaterial({
      color: isDark ? "#38bdf8" : "#0284c7",
      transparent: true,
      opacity: isDark ? 0.58 : 0.46,
      depthWrite: false,
    });
    this.xrayMats.push(carcassShellMat, doorShellMat, studioDoorGlassMat, edgeMat, doorEdgeMat, backShellMat, backEdgeMat);

    for (const b of this.built) {
      const W = Math.max(1, b.width);
      const H = Math.max(1, b.height);
      b.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const tag = mesh.userData?.tag as Tag | undefined;
        const isDoorOrHandle =
          tag === "door" ||
          tag === "handle" ||
          Boolean(mesh.userData?.isMdfDoor || mesh.userData?.isMdfDoorVisual || mesh.userData?.isGlassDoor || mesh.userData?.isStudioDoor);
        if (!tag && !isDoorOrHandle) return;
        if (tag === "panel") return;

        // Keep shelves, drawers, and inner dividers 100% solid & opaque (unless user hides internals)
        if (!isDoorOrHandle && this.isInternalXrayMesh(mesh, W, H)) {
          this.xrayBackups.push({ mesh, mat: mesh.material, vis: mesh.visible, renderOrder: mesh.renderOrder });
          mesh.visible = this.xrayShowInternals;
          mesh.renderOrder = 1;
          return;
        }

        this.xrayBackups.push({ mesh, mat: mesh.material, vis: mesh.visible, renderOrder: mesh.renderOrder });
        if (isDoorOrHandle) {
          if (!this.xrayShowDoors) {
            mesh.visible = false;
            return;
          }
          if (!this.xrayTransparentDoors) {
            mesh.renderOrder = 3;
            return;
          }
          if (tag === "handle") {
            mesh.material = doorShellMat;
            mesh.renderOrder = 3;
            return;
          }
          mesh.material = mesh.userData?.isGlassDoor ? studioDoorGlassMat : doorShellMat;
          mesh.renderOrder = 3;
          if (mesh.geometry) {
            const edgesGeo = new THREE.EdgesGeometry(mesh.geometry, 25);
            const line = new THREE.LineSegments(edgesGeo, doorEdgeMat);
            line.raycast = () => {};
            line.renderOrder = 10;
            mesh.add(line);
            this.xrayEdges.push(line);
          }
          return;
        }

        if (isBackPanelMesh(mesh)) {
          mesh.material = backShellMat;
          mesh.renderOrder = 2;
          if (mesh.geometry) {
            const line = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 25), backEdgeMat);
            line.raycast = () => {};
            line.renderOrder = 10;
            mesh.add(line);
            this.xrayEdges.push(line);
          }
          return;
        }

        if (!this.xrayTransparentOuterPanels) {
          mesh.renderOrder = 2;
          return;
        }

        mesh.material = carcassShellMat;
        mesh.renderOrder = 2;

        if (mesh.geometry) {
          const edgesGeo = new THREE.EdgesGeometry(mesh.geometry, 25);
          const line = new THREE.LineSegments(edgesGeo, edgeMat);
          line.raycast = () => {};
          line.renderOrder = 10;
          mesh.add(line);
          this.xrayEdges.push(line);
        }
      });
    }

    // Apply X-Ray pass across ALL Assembly-level Studio doors & decorative covers
    if (this.studioElementsGroup.children.length > 0) {
      this.studioElementsGroup.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const isStudioDoor = Boolean(mesh.userData?.isStudioDoor);
        const isStudioGlass = Boolean(mesh.userData?.isStudioGlass);
        this.xrayBackups.push({ mesh, mat: mesh.material, vis: mesh.visible, renderOrder: mesh.renderOrder });
        if (isStudioDoor) {
          if (!this.xrayShowDoors) {
            mesh.visible = false;
            return;
          }
          if (!this.xrayTransparentDoors) {
            mesh.renderOrder = 3;
            return;
          }
          mesh.material = isStudioGlass ? studioDoorGlassMat : doorShellMat;
          mesh.renderOrder = 3;
          if (mesh.geometry && !isStudioGlass) {
            const edgesGeo = new THREE.EdgesGeometry(mesh.geometry, 25);
            const line = new THREE.LineSegments(edgesGeo, doorEdgeMat);
            line.raycast = () => {};
            line.renderOrder = 10;
            mesh.add(line);
            this.xrayEdges.push(line);
          }
          return;
        }
        // Studio covers/fillers act as outer shell panels in X-Ray
        if (!this.xrayTransparentOuterPanels) {
          mesh.renderOrder = 2;
          return;
        }
        mesh.material = carcassShellMat;
        mesh.renderOrder = 2;
        if (mesh.geometry) {
          const edgesGeo = new THREE.EdgesGeometry(mesh.geometry, 25);
          const line = new THREE.LineSegments(edgesGeo, edgeMat);
          line.raycast = () => {};
          line.renderOrder = 10;
          mesh.add(line);
          this.xrayEdges.push(line);
        }
      });
    }
  }

  /**
   * Toggle multi-layer X-Ray mode across both cabinet carcass/doors AND Studio presentation elements.
   */
  setXray(opts: {
    enabled: boolean;
    opacity?: number;
    showDoors?: boolean;
    transparentDoors?: boolean;
    transparentOuterPanels?: boolean;
    showInternals?: boolean;
  }) {
    const nextEnabled = !!opts.enabled;
    const nextOpacity = opts.opacity !== undefined ? THREE.MathUtils.clamp(opts.opacity, 0.04, 0.55) : this.xrayOpacity;
    const nextShowDoors = opts.showDoors !== undefined ? !!opts.showDoors : this.xrayShowDoors;
    const nextTransparentDoors =
      opts.transparentDoors !== undefined ? !!opts.transparentDoors : this.xrayTransparentDoors;
    const nextTransparentOuterPanels =
      opts.transparentOuterPanels !== undefined ? !!opts.transparentOuterPanels : this.xrayTransparentOuterPanels;
    const nextShowInternals = opts.showInternals !== undefined ? !!opts.showInternals : this.xrayShowInternals;
    if (
      nextEnabled === this.xrayEnabled &&
      Math.abs(nextOpacity - this.xrayOpacity) < 0.001 &&
      nextShowDoors === this.xrayShowDoors &&
      nextTransparentDoors === this.xrayTransparentDoors &&
      nextTransparentOuterPanels === this.xrayTransparentOuterPanels &&
      nextShowInternals === this.xrayShowInternals
    ) {
      return;
    }
    this.xrayEnabled = nextEnabled;
    this.xrayOpacity = nextOpacity;
    this.xrayShowDoors = nextShowDoors;
    this.xrayTransparentDoors = nextTransparentDoors;
    this.xrayTransparentOuterPanels = nextTransparentOuterPanels;
    this.xrayShowInternals = nextShowInternals;
    this.applyXrayInternal();
    // Grid layer colours sit on top of X-ray as a translucent tint.
    if (this.easyGridState) this.applyEasyGridInternal();
    this.requestRender();
  }

  private clearConstructionColors() {
    for (const bk of this.constructionBackups) {
      bk.mesh.material = bk.mat;
    }
    this.constructionBackups = [];
    for (const line of this.constructionEdges) {
      line.parent?.remove(line);
      line.geometry.dispose();
    }
    this.constructionEdges = [];
    for (const mat of this.constructionMats) {
      mat.dispose();
    }
    this.constructionMats = [];
  }

  private applyConstructionColorsInternal() {
    this.clearConstructionColors();
    if (!this.constructionColorMode || this.built.length === 0) return;

    const overpassMat = new THREE.MeshStandardMaterial({
      color: CONSTRUCTION_COLORS.overpass,
      roughness: 0.48,
      metalness: 0.05,
    });
    const innerMat = new THREE.MeshStandardMaterial({
      color: CONSTRUCTION_COLORS.inner,
      roughness: 0.62,
      metalness: 0.04,
    });
    const backMat = new THREE.MeshStandardMaterial({
      color: CONSTRUCTION_COLORS.back,
      roughness: 0.72,
      metalness: 0.02,
    });
    const frontMat = new THREE.MeshStandardMaterial({
      color: "#cbd5e1",
      roughness: 0.52,
      metalness: 0.05,
    });
    const edgeOverpassMat = new THREE.LineBasicMaterial({ color: CONSTRUCTION_COLORS.overpassStroke, transparent: true, opacity: 0.68 });
    const edgeInnerMat = new THREE.LineBasicMaterial({ color: CONSTRUCTION_COLORS.innerStroke, transparent: true, opacity: 0.48 });
    this.constructionMats.push(overpassMat, innerMat, backMat, frontMat, edgeOverpassMat, edgeInnerMat);

    for (const b of this.built) {
      const cab = b.group.userData?.cab as Cabinet | undefined;
      const entry = this.lastDimsData.find((d) => d.cab.id === cab?.id);
      if (!cab || !entry) continue;
      const roles = resolveCabinetConstructionRoles(cab, entry.S);
      const W = Math.max(1, b.width);
      const H = Math.max(1, b.height);

      b.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        if (mesh.userData?.visualOnly) return;
        const tag = mesh.userData?.tag as Tag | undefined;
        if (!tag || tag === "handle" || tag === "panel") return;
        const key = typeof mesh.userData?.panelKey === "string" ? mesh.userData.panelKey : "";

        let role = roles.roleOfPanel(key);
        if (role === "other") {
          if (tag === "back") role = "back";
          else if (tag === "door") role = "front";
          else if (tag === "shelf" || tag === "drawer") role = "inner";
          else if (tag === "carcass") {
            if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
            const bb = mesh.geometry.boundingBox;
            if (bb) {
              const gw = bb.max.x - bb.min.x;
              const gh = bb.max.y - bb.min.y;
              if (gh <= 28 && gw >= W * 0.75) {
                role = roles.topPriority === "overpass" || roles.bottomPriority === "overpass" ? "overpass" : "inner";
              } else if (gw <= 28 && gh >= H * 0.7) {
                role = roles.ruleKind === "vertical-overpass" ? "overpass" : "inner";
              } else {
                role = "inner";
              }
            } else {
              role = "inner";
            }
          }
        }
        if (role === "other") return;

        this.constructionBackups.push({ mesh, mat: mesh.material });
        mesh.userData.constructionRole = role;
        mesh.material =
          role === "overpass"
            ? overpassMat
            : role === "back"
              ? backMat
              : role === "front"
                ? frontMat
                : innerMat;

        if ((role === "overpass" || role === "inner" || role === "back") && mesh.geometry) {
          const line = new THREE.LineSegments(
            new THREE.EdgesGeometry(mesh.geometry, 28),
            role === "overpass" ? edgeOverpassMat : edgeInnerMat,
          );
          line.raycast = () => {};
          mesh.add(line);
          this.constructionEdges.push(line);
        }
      });
    }
  }

  /**
   * Toggle Construction Color Mode (Amber for overpass panels, Slate neutral for inner panels).
   * Presentation-only: never mutates actual material assignments.
   */
  setConstructionColorMode(enabled: boolean) {
    const next = !!enabled;
    if (next === this.constructionColorMode) return;
    this.constructionColorMode = next;
    const prevXray = this.xrayEnabled;
    if (prevXray) this.clearXrayVisuals();
    this.applyConstructionColorsInternal();
    if (prevXray) this.applyXrayInternal();
    if (this.easyGridState) this.applyEasyGridInternal();
    this.requestRender();
  }

  private clearHideMdfDoors() {
    for (const entry of this.hiddenMdfMeshes) {
      entry.obj.visible = entry.vis;
    }
    this.hiddenMdfMeshes = [];
  }

  private clearReplacedCabinetDoors() {
    for (const entry of this.replacedDoorNodes) {
      entry.obj.visible = entry.vis;
    }
    this.replacedDoorNodes = [];
  }

  private applyReplacedCabinetDoors() {
    this.clearReplacedCabinetDoors();
    if (this.studioHideDoorsFlag || this.lastStudioReplacedIds.size === 0) return;
    for (let i = 0; i < this.built.length; i++) {
      const cabId = this.lastDimsData[i]?.cab?.id ?? "";
      const baseId = cabId.includes("#") ? cabId.split("#")[0] : cabId;
      if (!this.lastStudioReplacedIds.has(cabId) && !this.lastStudioReplacedIds.has(baseId)) continue;
      for (const d of this.built[i].doors) {
        this.replacedDoorNodes.push({ obj: d.node, vis: d.node.visible });
        d.node.visible = false;
      }
    }
  }

  /** Compute bounding box across both cabinet meshes AND visible Studio presentation elements. */
  private sceneBoundsForFraming(): THREE.Box3 {
    const isolating = Boolean(this.easyGridState && this.easyGridState.activeLayer !== 0);
    const bbox = modelBounds(this.builtWrap, { visibleOnly: isolating });
    // Display decor (arch frame, closures/gypsum above the top rows,
    // island tile back) can extend beyond the cabinet bounds — frame it
    // too, without pulling in the floor/walls helper geometry.
    if (!isolating && this.roomGroup.children.length > 0) {
      this.roomGroup.updateWorldMatrix(true, true);
      const t = new THREE.Box3();
      this.roomGroup.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (!m.isMesh || !m.geometry || !m.userData?.displayOnly) return;
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        if (m.geometry.boundingBox) {
          t.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
          bbox.union(t);
        }
      });
    }
    if (this.studioElementsGroup.children.length > 0) {
      this.studioElementsGroup.updateWorldMatrix(true, true);
      const t = new THREE.Box3();
      this.studioElementsGroup.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (!m.isMesh || !m.geometry) return;
        // Skip hidden ancestors (e.g. hidden Studio doors)
        let cur: THREE.Object3D | null = m;
        while (cur) {
          if (!cur.visible) return;
          cur = cur.parent;
        }
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        if (m.geometry.boundingBox) {
          t.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
          bbox.union(t);
        }
      });
    }
    return bbox;
  }

  private applyHideMdfDoorsInternal() {
    this.clearHideMdfDoors();
    if (!this.hideMdfDoorsFlag) return;
    for (const b of this.built) {
      b.group.traverse((o) => {
        if (o.userData?.isMdfDoor || o.userData?.isMdfDoorVisual || o.userData?.isGlassDoor) {
          this.hiddenMdfMeshes.push({ obj: o, vis: o.visible });
          o.visible = false;
        }
      });
    }
    this.studioElementsGroup.traverse((o) => {
      if (o.userData?.isStudioDoor) {
        this.hiddenMdfMeshes.push({ obj: o, vis: o.visible });
        o.visible = false;
      }
    });
  }

  setHideMdfDoors(hide: boolean) {
    const next = !!hide;
    if (next === this.hideMdfDoorsFlag) return;
    this.hideMdfDoorsFlag = next;
    this.applyHideMdfDoorsInternal();
    this.requestRender();
  }


  /* ================= Easy Mode 3D grid layers + Hide Fronts ================= */

  private easyLayerOf(b: BuiltCabinet): number | null {
    if (!this.easyGridState) return null;
    const cabId = b.group.userData?.cabId as string | undefined;
    if (!cabId) return null;
    const baseId = cabId.includes("#") ? cabId.split("#")[0] : cabId;
    return this.easyGridState.layerByCabId[cabId] ?? this.easyGridState.layerByCabId[baseId] ?? null;
  }

  private easyLayerOffsetMm(b: BuiltCabinet): number {
    const layer = this.easyLayerOf(b);
    if (!layer || !this.easyGridState) return 0;
    return (layer - 1) * Math.max(0, this.easyGridState.separationMm || 0);
  }

  /** Reset cabinet Y to its assembled base + layer separation offset. */
  private applyEasyLayerOffsets() {
    for (const b of this.built) {
      const base =
        (b.group.userData.asmBasePos as THREE.Vector3 | undefined) ??
        (b.group.userData.easyBasePos as THREE.Vector3 | undefined);
      if (!base) continue;
      if (this.assemblyExplode > 0.001) continue; // assembly explode adds the offset itself
      b.group.position.y = base.y + this.easyLayerOffsetMm(b) / 1000;
    }
  }

  private easyGridHiddenGroups: THREE.Object3D[] = [];
  private clearEasyGridVisuals() {
    for (const g of this.easyGridHiddenGroups) g.visible = true;
    this.easyGridHiddenGroups = [];
    for (const bk of this.easyGridBackups) bk.mesh.material = bk.mat;
    this.easyGridBackups = [];
    for (const mat of this.easyGridMats) mat.dispose();
    this.easyGridMats = [];
    this.easyGridGroup.children.forEach((c) => disposeObject(c));
    this.easyGridGroup.clear();
    // Positions back to assembled base (offset re-added by apply when on).
    for (const b of this.built) {
      const base =
        (b.group.userData.asmBasePos as THREE.Vector3 | undefined) ??
        (b.group.userData.easyBasePos as THREE.Vector3 | undefined);
      if (base && this.assemblyExplode <= 0.001) b.group.position.y = base.y;
    }
  }

  private applyEasyGridInternal() {
    this.clearEasyGridVisuals();
    const state = this.easyGridState;
    if (!state || this.built.length === 0) return;
    const sep = Math.max(0, state.separationMm || 0);
    const colorOf = new Map(state.planes.map((pl) => [pl.layer, pl.color]));

    // Cabinet colour by layer; non-active layers ghost when isolating.
    // With X-ray on the layer colour becomes a translucent tint so the
    // inside (shelves/drawers) still shows through.
    const layerMats = new Map<number, THREE.Material>();
    for (const pl of state.planes) {
      const mat = new THREE.MeshStandardMaterial({
        color: pl.color,
        roughness: 0.55,
        metalness: 0.03,
        transparent: this.xrayEnabled,
        opacity: this.xrayEnabled ? 0.38 : 1,
        depthWrite: !this.xrayEnabled,
      });
      layerMats.set(pl.layer, mat);
      this.easyGridMats.push(mat);
    }
    // Brighter teal for the back panel inside layer colours (Bottom green /
    // Mid blue would otherwise swallow the muted teal-grey), stripes kept.
    const gridBackStripe = getBackStripeTexture();
    const gridBackMat = new THREE.MeshStandardMaterial({
      color: "#2f9e9b",
      ...(gridBackStripe ? { map: gridBackStripe } : {}),
      roughness: 0.7,
      metalness: 0.02,
      transparent: this.xrayEnabled,
      opacity: this.xrayEnabled ? 0.55 : 1,
      depthWrite: !this.xrayEnabled,
    });
    this.easyGridMats.push(gridBackMat);
    const ghostMat = new THREE.MeshStandardMaterial({
      color: "#94a3b8",
      roughness: 0.8,
      metalness: 0,
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
    });
    this.easyGridMats.push(ghostMat);

    // Cabinets keep REALISTIC material colours (oak/FENIX/glass/stone/tile,
    // back panel own teal). Layer identity = coloured shelf plane + label.
    // Only X-ray mode tints translucent. Choosing a layer HIDES the others
    // completely (default) or ghosts them (option).
    const hideOthers = (state.isolateMode ?? "hide") === "hide";
    if (state.activeLayer !== 0 && hideOthers) {
      for (const g of [this.roomGroup, this.studioElementsGroup]) {
        if (g.visible) { g.visible = false; this.easyGridHiddenGroups.push(g); }
      }
    }
    for (const b of this.built) {
      const layer = this.easyLayerOf(b);
      if (!layer) continue;
      const isolated = state.activeLayer !== 0 && state.activeLayer !== layer;
      if (isolated && hideOthers) {
        b.group.visible = false;
        this.easyGridHiddenGroups.push(b.group);
        continue;
      }
      const dimsMeshes = new Set<THREE.Object3D>();
      b.dims.traverse((o) => dimsMeshes.add(o));
      b.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || dimsMeshes.has(o)) return;
        if (mesh.userData?.tag === "handle") return; // handles stay metal
        if (!isolated && isBackPanelMesh(mesh)) {
          this.easyGridBackups.push({ mesh, mat: mesh.material });
          mesh.material = gridBackMat;
          return;
        }
        if (isolated) {
          this.easyGridBackups.push({ mesh, mat: mesh.material });
          mesh.material = ghostMat;
          return;
        }
        if (this.xrayEnabled) {
          this.easyGridBackups.push({ mesh, mat: mesh.material });
          mesh.material = layerMats.get(layer) ?? ghostMat;
        }
        // else: realistic material stays untouched
      });
    }
    this.applyEasyLayerOffsets();
    if (this.assemblyExplode > 0.001) this.applyAssemblyExplodeInternal();

    // Coloured translucent grid shelf planes with labels.
    const bbox = new THREE.Box3().setFromObject(this.builtWrap);
    let minX = -3, maxX = 3, minZ = -2, maxZ = 2;
    if (!bbox.isEmpty()) {
      minX = bbox.min.x - 0.35; maxX = bbox.max.x + 0.35;
      minZ = bbox.min.z - 0.35; maxZ = bbox.max.z + 0.35;
    }
    const noRay = (o: THREE.Object3D) => { o.raycast = () => {}; };
    for (const pl of state.planes) {
      if (state.activeLayer !== 0 && state.activeLayer !== pl.layer) continue;
      const y = (pl.yMm + (pl.layer - 1) * sep) / 1000 + 0.004;
      const w = Math.max(0.1, maxX - minX);
      const d = Math.max(0.1, maxZ - minZ);
      const planeMat = new THREE.MeshBasicMaterial({
        color: pl.color, transparent: true,
        opacity: state.activeLayer === pl.layer ? 0.26 : sep > 0 ? 0.2 : 0.13,
        depthWrite: false, side: THREE.DoubleSide,
      });
      this.easyGridMats.push(planeMat);
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, d), planeMat);
      plane.rotation.x = -Math.PI / 2;
      plane.position.set((minX + maxX) / 2, y, (minZ + maxZ) / 2);
      plane.renderOrder = 1;
      noRay(plane);
      this.easyGridGroup.add(plane);

      const pts: THREE.Vector3[] = [];
      for (let x = Math.ceil(minX * 2) / 2; x <= maxX; x += 0.5) {
        pts.push(new THREE.Vector3(x, y, minZ), new THREE.Vector3(x, y, maxZ));
      }
      for (let z = Math.ceil(minZ * 2) / 2; z <= maxZ; z += 0.5) {
        pts.push(new THREE.Vector3(minX, y, z), new THREE.Vector3(maxX, y, z));
      }
      const lineMat = new THREE.LineBasicMaterial({ color: pl.color, transparent: true, opacity: 0.55, depthWrite: false });
      this.easyGridMats.push(lineMat);
      const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), lineMat);
      lines.renderOrder = 2;
      noRay(lines);
      this.easyGridGroup.add(lines);

      const borderPts = [
        new THREE.Vector3(minX, y, minZ), new THREE.Vector3(maxX, y, minZ),
        new THREE.Vector3(maxX, y, maxZ), new THREE.Vector3(minX, y, maxZ),
        new THREE.Vector3(minX, y, minZ),
      ];
      const borderMat = new THREE.LineBasicMaterial({ color: pl.color, transparent: true, opacity: 0.95, depthWrite: false });
      this.easyGridMats.push(borderMat);
      const border = new THREE.Line(new THREE.BufferGeometry().setFromPoints(borderPts), borderMat);
      border.renderOrder = 3;
      noRay(border);
      this.easyGridGroup.add(border);
      const label = textSprite(pl.label, colorOf.get(pl.layer));
      label.scale.multiplyScalar((sep > 0 ? 2.6 : 1.9) / 1000);
      label.position.set(minX + label.scale.x / 2, y + 0.22, maxZ - 0.05);
      label.renderOrder = 26;
      noRay(label);
      this.easyGridGroup.add(label);
    }

    // Empty extension ghost cells ("NOTHING / EMPTY" above a bottom cabinet).
    if (state.activeLayer === 0 || state.activeLayer === 2) {
      const ghostFill = new THREE.MeshBasicMaterial({
        color: "#f97316", transparent: true, opacity: 0.07, depthWrite: false,
      });
      const ghostEdge = new THREE.LineDashedMaterial({
        color: "#ea580c", transparent: true, opacity: 0.9, dashSize: 0.09, gapSize: 0.06, depthWrite: false,
      });
      this.easyGridMats.push(ghostFill, ghostEdge);
      for (const cell of state.emptyCells) {
        const w = Math.max(0.05, cell.widthMm / 1000);
        const h = Math.max(0.05, cell.heightMm / 1000);
        const d = Math.max(0.05, cell.depthMm / 1000);
        const cx = (cell.xMm + cell.widthMm / 2) / 1000;
        const cy = (cell.yMm + sep + cell.heightMm / 2) / 1000;
        const cz = (cell.zMm + cell.depthMm / 2) / 1000;
        const geo = new THREE.BoxGeometry(w, h, d);
        const fill = new THREE.Mesh(geo, ghostFill);
        fill.position.set(cx, cy, cz);
        fill.renderOrder = 1;
        noRay(fill);
        this.easyGridGroup.add(fill);
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), ghostEdge);
        edges.position.copy(fill.position);
        edges.computeLineDistances();
        edges.renderOrder = 3;
        noRay(edges);
        this.easyGridGroup.add(edges);
        const label = textSprite(cell.label, "#ea580c");
        label.scale.multiplyScalar(0.85 / 1000);
        label.position.set(cx, cy + h / 2 + 0.14, cz);
        label.renderOrder = 26;
        noRay(label);
        this.easyGridGroup.add(label);
      }
    }
    this.refreshSelectionHighlight();
  }

  /**
   * Easy Mode 3D GRID LAYERS: coloured layer planes + labels, cabinets
   * coloured by layer, isolate one layer (others ghost), empty-extension
   * ghost cells, and vertical layer separation. Null turns it off and
   * restores exact previous materials/positions. Display only.
   */
  setEasyGridLayers(state: EasyGridSceneState | null) {
    this.easyGridState = state;
    this.applyEasyGridInternal();
    if (!state && this.xrayEnabled) {
      // Rebuild X-ray from the restored materials.
      this.clearXrayVisuals();
      this.applyXrayInternal();
    }
    this.refreshSelectionHighlight();
    this.requestRender();
  }

  private applyFrontsHiddenInternal() {
    this.hiddenFrontEntries = applyFrontsHidden(
      [...this.built.map((b) => b.group), this.studioElementsGroup, this.roomGroup],
      this.frontsHiddenFlag,
      this.hiddenFrontEntries,
    );
  }

  /**
   * Hide Fronts / Show Fronts: hide every door, drawer, flap and glass
   * front plus handles (and oven/microwave decor fronts) so the inside —
   * shelves, drawer boxes, dividers, sink/oven space — is visible.
   * Carcass, backs and worktop/stone/tile decor stay. Restoring returns
   * the exact previous visibility; the flag survives scene rebuilds and
   * composes with layer isolation, X-ray and doors/drawers open state.
   */
  setFrontsHidden(hidden: boolean) {
    const next = !!hidden;
    if (next === this.frontsHiddenFlag) return;
    this.frontsHiddenFlag = next;
    this.applyFrontsHiddenInternal();
    this.requestRender();
  }

  /**
   * Render assembly-level presentation-only doors, black-frame glass doors,
   * side/top/bottom cover panels, fillers, and end panels. Strictly isolated from CNC.
   */
  setStudioElements(
    solved: SolvedStudioElement[],
    roomBounds?: { backStartX: number; leftStartZ: number; leftLen?: number; rightWallX: number; rightStartZ: number } | null,
    hideDoors = false,
  ) {
    while (this.studioElementsGroup.children.length > 0) {
      const child = this.studioElementsGroup.children[0];
      child.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          const m = o.material;
          if (Array.isArray(m)) m.forEach((mm) => mm.dispose());
          else m.dispose();
        }
      });
      this.studioElementsGroup.remove(child);
    }

    this.studioHideDoorsFlag = Boolean(hideDoors);
    this.lastStudioReplacedIds = new Set<string>();

    if (!solved || solved.length === 0) {
      this.clearReplacedCabinetDoors();
      this.requestRender();
      return;
    }

    const mm = 0.001;
    let wrapOffX = 0;
    let wrapOffZ = 0;
    if (this.built.length > 0) {
      const wb = modelBounds(this.builtWrap);
      if (!wb.isEmpty()) {
        wrapOffX = this.builtWrap.position.x;
        wrapOffZ = this.builtWrap.position.z;
      }
    }
    this.studioElementsGroup.position.set(wrapOffX, 0, wrapOffZ);

    for (const s of solved) {
      if (s.isDoor && s.replacedCabinetIds?.length) {
        s.replacedCabinetIds.forEach((id) => this.lastStudioReplacedIds.add(id));
        s.replacedInstanceKeys?.forEach((k) => this.lastStudioReplacedIds.add(k));
      }
      if (hideDoors && s.isDoor) continue;

      const el = s.element;
      const wallGroup = new THREE.Group();
      wallGroup.userData.visualOnly = true;
      wallGroup.userData.isStudioDoor = s.isDoor;

      let wx = s.localX * mm;
      let wz = s.localZ * mm;
      if (roomBounds) {
        if (s.wall === "back") {
          wx = (roomBounds.backStartX + s.localX) * mm;
          wz = s.localZ * mm;
        } else if (s.wall === "left") {
          wx = s.localZ * mm;
          wz = (roomBounds.leftStartZ + (roomBounds.leftLen ?? 0) - s.localX) * mm;
          wallGroup.rotation.y = Math.PI / 2;
        } else if (s.wall === "right") {
          wx = (roomBounds.rightWallX - s.localZ) * mm;
          wz = (roomBounds.rightStartZ + s.localX) * mm;
          wallGroup.rotation.y = -Math.PI / 2;
        }
      }
      wallGroup.position.set(wx, s.localY * mm, wz);
      wallGroup.userData.studioKind = el.kind;
      wallGroup.userData.studioWall = s.wall;
      wallGroup.userData.studioWidthMm = s.width;
      wallGroup.userData.studioHeightMm = s.height;
      wallGroup.userData.studioDepthMm = s.depth;
      wallGroup.userData.studioBasePos = wallGroup.position.clone();
      wallGroup.userData.studioParentIds = s.attachedParentIds ?? el.targetCabinetIds;
      wallGroup.userData.attachedParentInstanceKeys = s.attachedParentInstanceKeys ?? el.targetCabinetIds;

      const wM = s.width * mm;
      const hM = s.height * mm;
      const dM = s.depth * mm;
      const effectiveStyle = s.doorStyle ?? (el.kind === "black-frame-glass" ? "black-frame-glass" : "finger-pull-mdf");

      if (s.isDoor && effectiveStyle === "black-frame-glass") {
        const leaves = Math.max(1, s.panelCount ?? el.doorCount ?? Math.max(1, Math.round(s.width / 500)));
        const lw = wM / leaves;
        const gapM = el.kind === "sliding-door" ? 0 : 0.002;
        const fw = Math.max(0.014, (el.frameWidthMm ?? 32) * mm);
        const fMat = new THREE.MeshStandardMaterial({ color: "#14171c", roughness: 0.34, metalness: 0.72 });
        const gMat = new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(el.color ?? "#1e293b"),
          transparent: true,
          opacity: el.glassOpacity ?? 0.32,
          roughness: 0.08,
          metalness: 0.05,
          clearcoat: 1.0,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        for (let i = 0; i < leaves; i++) {
          const zShift = el.kind === "sliding-door" && i % 2 === 1 ? dM + 0.008 : 0;
          const effLw = Math.max(0.04, lw - gapM);
          const cx = lw * i + lw / 2;
          const leafParentKey = s.leafParentInstanceKeys?.[i] ?? s.attachedParentInstanceKeys?.[0] ?? "";
          const leafGrp = new THREE.Group();
          leafGrp.position.set(cx, 0, dM / 2 + zShift);
          leafGrp.userData.isStudioDoor = true;
          leafGrp.userData.isStudioDoorLeaf = true;
          leafGrp.userData.visualOnly = true;
          leafGrp.userData.parentInstanceKey = leafParentKey;
          leafGrp.userData.studioParentIds = s.attachedParentIds ?? el.targetCabinetIds;
          leafGrp.userData.studioBaseLeafPos = leafGrp.position.clone();

          const pane = new THREE.Mesh(
            new THREE.BoxGeometry(Math.max(0.02, effLw - fw * 2), Math.max(0.02, hM - fw * 2), 0.006),
            gMat,
          );
          pane.position.set(0, hM / 2, 0);
          pane.renderOrder = 4;
          pane.userData.isStudioDoor = true;
          pane.userData.isStudioGlass = true;
          pane.userData.visualOnly = true;
          pane.userData.parentInstanceKey = leafParentKey;
          leafGrp.add(pane);
          const bars: [number, number, number, number][] = [
            [effLw, fw, 0, hM - fw / 2],
            [effLw, fw, 0, fw / 2],
            [fw, Math.max(0.02, hM - fw * 2), -effLw / 2 + fw / 2, hM / 2],
            [fw, Math.max(0.02, hM - fw * 2), effLw / 2 - fw / 2, hM / 2],
          ];
          for (const [bw, bh, bx, by] of bars) {
            const bMesh = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, dM), fMat);
            bMesh.position.set(bx, by, 0);
            bMesh.userData.isStudioDoor = true;
            bMesh.userData.visualOnly = true;
            bMesh.userData.parentInstanceKey = leafParentKey;
            leafGrp.add(bMesh);
          }
          wallGroup.add(leafGrp);
        }
      } else if (s.isDoor) {
        const leaves = Math.max(1, s.panelCount ?? el.doorCount ?? Math.max(1, Math.round(s.width / 500)));
        const lwMm = s.width / leaves;
        const gapMm = el.kind === "sliding-door" ? 0 : Math.min(4, Math.max(2, s.doorGapMm || 2));
        const leafWMm = Math.max(20, lwMm - gapMm);
        const leafHMm = Math.max(20, s.height);
        const doorHex = el.color ?? "#e5e7eb";
        const mat = new THREE.MeshStandardMaterial({
          color: doorHex,
          roughness: 0.48,
          metalness: 0.04,
        });
        for (let i = 0; i < leaves; i++) {
          const zShiftMm = el.kind === "sliding-door" && i % 2 === 1 ? s.depth + 8 : 0;
          const cxMm = lwMm * i + lwMm / 2;
          const leafParentKey = s.leafParentInstanceKeys?.[i] ?? s.attachedParentInstanceKeys?.[0] ?? "";
          const leafGrp = new THREE.Group();
          leafGrp.scale.setScalar(mm);
          leafGrp.position.set(cxMm * mm, 0, (s.depth / 2 + zShiftMm) * mm);
          leafGrp.userData.isStudioDoor = true;
          leafGrp.userData.isStudioDoorLeaf = true;
          leafGrp.userData.visualOnly = true;
          leafGrp.userData.parentInstanceKey = leafParentKey;
          leafGrp.userData.studioParentIds = s.attachedParentIds ?? el.targetCabinetIds;
          leafGrp.userData.studioBaseLeafPos = leafGrp.position.clone();

          const leafMesh = new THREE.Mesh(new THREE.BoxGeometry(leafWMm, leafHMm, s.depth), mat);
          leafMesh.position.set(0, leafHMm / 2, 0);
          leafMesh.userData.isStudioDoor = true;
          leafMesh.userData.visualOnly = true;
          leafMesh.userData.parentInstanceKey = leafParentKey;
          leafGrp.add(leafMesh);

          if (effectiveStyle === "engraved-mdf") {
            const engGrp = buildDecorativeEngravingGroupMm(
              leafWMm,
              leafHMm,
              s.depth,
              {
                enabled: true,
                pattern: el.engravingPattern ?? "fluted",
                orientation: el.engravingOrientation ?? "vertical",
                spacingMm: el.engravingSpacingMm ?? 42,
                grooveWidthMm: el.engravingGrooveWidthMm ?? 10,
                grooveDepthMm: el.engravingGrooveDepthMm ?? 4,
                edgeOffsetMm: el.engravingEdgeOffsetMm ?? 24,
                bitDiaMm: 12,
              },
              0,
              true,
            );
            if (engGrp) {
              engGrp.traverse((ch) => {
                ch.userData.isStudioDoor = true;
                ch.userData.parentInstanceKey = leafParentKey;
              });
              leafGrp.add(engGrp);
            }
          } else if (effectiveStyle === "finger-pull-mdf") {
            const leafSide: "left" | "right" = leaves === 1 ? "right" : i % 2 === 0 ? "right" : "left";
            const reqLen = el.handleLengthMm ?? 400;
            const effLen = Math.max(80, Math.min(reqLen, leafHMm - 60));
            const baseFloorY = el.handleBottomFromFloorMm ?? (leafHMm > 1350 ? 900 : Math.max(60, (leafHMm - effLen) / 2));
            const localBottom = Math.max(30, Math.min(leafHMm - effLen - 30, baseFloorY - s.localY));
            const midYMm = localBottom + effLen / 2;
            const pullGrp = buildVisualMdfHandleGroupMm({
              dw: leafWMm,
              dh: leafHMm,
              thk: s.depth,
              leafXCenter: 0,
              leafSide,
              doorHex,
              isHoriz: false,
              style: "recessed",
              lengthMm: effLen,
              midYMm,
              bitDiaMm: 12,
              insetFromEdgeMm: 60,
              grooveProfile: "ball-nose",
              finish: el.handleFinish ?? "match",
              isStudioDoor: true,
            });
            pullGrp.traverse((ch) => {
              ch.userData.isStudioDoor = true;
              ch.userData.parentInstanceKey = leafParentKey;
            });
            leafGrp.add(pullGrp);
          }
          wallGroup.add(leafGrp);
        }
      } else {
        // Side / Top / Bottom Cover / Filler / End Panel
        const mat = new THREE.MeshStandardMaterial({
          color: el.color ?? "#d6cfc3",
          roughness: 0.52,
          metalness: 0.04,
        });
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(wM, hM, dM), mat);
        mesh.position.set(wM / 2, hM / 2, dM / 2);
        mesh.userData.visualOnly = true;
        wallGroup.add(mesh);
      }

      this.studioElementsGroup.add(wallGroup);
    }
    this.applyReplacedCabinetDoors();
    this.applyHideMdfDoorsInternal();
    this.applyFrontsHiddenInternal();
    if (this.assemblyExplode > 0.01) {
      this.applyAssemblyExplodeInternal();
    }
    if (this.explodedK > 0.01) {
      this.applyExplodedPositions(this.explodedK);
    }
    if (this.xrayEnabled) {
      this.applyXrayInternal();
    }
    this.requestRender();
  }

  /** World centre of a cabinet at its assembled base position, honouring
   *  room rotation (A1 right / B1 left / island 180): the old
   *  bp + (w/2, h/2, d/2) centre was wrong for every rotated cabinet, so
   *  side-wall cabinets spread from a phantom centre. */
  private cabinetCentreAt(b: BuiltCabinet, bp: THREE.Vector3): THREE.Vector3 {
    const local = new THREE.Vector3(b.width / 2, b.height / 2, -b.depth / 2);
    local.applyEuler(new THREE.Euler(0, b.group.rotation.y, 0));
    return new THREE.Vector3(bp.x + local.x * 0.001, bp.y + local.y * 0.001, bp.z + local.z * 0.001);
  }

  private applyAssemblyExplodeInternal() {
    if (this.built.length === 0) return;
    // Ensure base positions are saved first
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (const b of this.built) {
      if (!b.group.userData.asmBasePos) {
        b.group.userData.asmBasePos = b.group.position.clone();
      }
      const bp = b.group.userData.asmBasePos as THREE.Vector3;
      const c = this.cabinetCentreAt(b, bp);
      if (c.x < minX) minX = c.x;
      if (c.x > maxX) maxX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.y > maxY) maxY = c.y;
      if (c.z < minZ) minZ = c.z;
      if (c.z > maxZ) maxZ = c.z;
    }
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const centerZ = (minZ + maxZ) / 2;
    const k = THREE.MathUtils.clamp(this.assemblyExplode, 0, 1);

    const deltaByCabId = new Map<string, THREE.Vector3>();
    for (let i = 0; i < this.built.length; i++) {
      const b = this.built[i];
      const cabId = this.lastDimsData[i]?.cab?.id ?? "";
      const baseId = cabId.includes("#") ? cabId.split("#")[0] : cabId;
      const bp = b.group.userData.asmBasePos as THREE.Vector3;
      if (k <= 0.001) {
        b.group.position.copy(bp);
        const zero = new THREE.Vector3(0, 0, 0);
        if (cabId) deltaByCabId.set(cabId, zero);
        if (baseId && !deltaByCabId.has(baseId)) deltaByCabId.set(baseId, zero);
        continue;
      }
      const c = this.cabinetCentreAt(b, bp);
      const dx = c.x - centerX;
      const dy = c.y - centerY;
      const dz = c.z - centerZ;
      const spreadX = dx * 0.4 * k;
      const spreadY = Math.max(0, dy * 0.36 * k + (dy > 0.05 ? 0.09 * k : 0));
      const spreadZ = dz * 0.34 * k + (dy > 0.05 ? 0.06 * k : 0);
      b.group.position.set(bp.x + spreadX, bp.y + spreadY, bp.z + spreadZ);
      const dVec = new THREE.Vector3(spreadX, spreadY, spreadZ);
      if (cabId) deltaByCabId.set(cabId, dVec);
      if (baseId && !deltaByCabId.has(baseId)) deltaByCabId.set(baseId, dVec);
    }

    // Move attached Studio doors (splitting spanning door leaves onto their parent cabinets!)
    // and move covers/fillers with the mean displacement of their attached parent cabinet group.
    const yAxis = new THREE.Vector3(0, 1, 0);
    for (const child of this.studioElementsGroup.children) {
      const grp = child as THREE.Group;
      const bp = grp.userData?.studioBasePos as THREE.Vector3 | undefined;
      if (!bp) continue;
      if (grp.userData?.isStudioDoor) {
        // Door leaves carry the assembly delta; the group itself only
        // carries the component-explode offset (applied afterwards).
        grp.userData.asmDelta = new THREE.Vector3(0, 0, 0);
        grp.position.copy(bp);
        grp.children.forEach((leafObj) => {
          const leaf = leafObj as THREE.Group;
          const baseLeafPos = leaf.userData?.studioBaseLeafPos as THREE.Vector3 | undefined;
          if (!baseLeafPos) return;
          if (k <= 0.001) {
            leaf.position.copy(baseLeafPos);
            return;
          }
          const parentKey = String(leaf.userData?.parentInstanceKey ?? "");
          const baseParent = parentKey.includes("#") ? parentKey.split("#")[0] : parentKey;
          const worldDelta = deltaByCabId.get(parentKey) ?? deltaByCabId.get(baseParent);
          if (!worldDelta) {
            leaf.position.copy(baseLeafPos);
            return;
          }
          const localDelta = worldDelta.clone().applyAxisAngle(yAxis, -grp.rotation.y);
          leaf.position.copy(baseLeafPos).add(localDelta);
        });
      } else {
        if (k <= 0.001) {
          grp.userData.asmDelta = new THREE.Vector3(0, 0, 0);
          grp.position.copy(bp);
          continue;
        }
        const parentKeys = (grp.userData?.attachedParentInstanceKeys as string[] | undefined) ?? [];
        const matchedDeltas = parentKeys
          .map((pk) => deltaByCabId.get(pk) ?? deltaByCabId.get(pk.includes("#") ? pk.split("#")[0] : pk))
          .filter((d): d is THREE.Vector3 => Boolean(d));
        if (matchedDeltas.length > 0) {
          const avg = new THREE.Vector3(0, 0, 0);
          matchedDeltas.forEach((d) => avg.add(d));
          avg.divideScalar(matchedDeltas.length);
          const extraLift = grp.userData?.studioKind === "top-cover" ? 0.12 * k : grp.userData?.studioKind === "bottom-cover" ? -0.06 * k : 0;
          const targetY = Math.max(0, bp.y + avg.y + extraLift);
          grp.userData.asmDelta = new THREE.Vector3(avg.x, targetY - bp.y, avg.z);
          grp.position.set(bp.x + avg.x, targetY, bp.z + avg.z);
        } else {
          grp.userData.asmDelta = new THREE.Vector3(0, 0, 0);
          grp.position.copy(bp);
        }
      }
    }
    // Easy grid layer separation composes on top of the assembly spread
    // (positions above are recomputed from base, so this stays idempotent).
    if (this.easyGridState && this.easyGridState.separationMm > 0) {
      for (const b of this.built) {
        b.group.position.y += this.easyLayerOffsetMm(b) / 1000;
      }
    }
    // Component explode composes on top of the assembly spread (Studio
    // parts mode runs both): re-apply so studio covers/doors keep both
    // offsets instead of whichever ran last erasing the other.
    if (this.explodedK > 0.001) this.applyExplodedPositions(this.explodedK);
  }

  /**
   * Separate whole cabinets outward radially (0 = flush assembled, 1 = fully exploded)
   * without mutating any underlying Cabinet geometry or saved coordinates.
   */
  setAssemblyExplode(spread: number) {
    const next = THREE.MathUtils.clamp(Number.isFinite(spread) ? spread : 0, 0, 1);
    if (next === this.assemblyExplodeTarget) { this.requestRender(); return; }
    const token = this.assemblyFit.beginChange();
    if (this.assemblyFitTimer) { window.clearTimeout(this.assemblyFitTimer); this.assemblyFitTimer = 0; }
    const stepJump = Math.abs(next - this.assemblyExplodeTarget);
    this.assemblyExplodeTarget = next;
    const fitOnce = () => {
      if (!this.assemblyFit.claim(token, next)) return;
      const cur = this.assemblyExplode;
      this.assemblyExplode = next;
      this.applyAssemblyExplodeInternal();
      this.fitToView(next > 0.01 ? 1.1 : 1.08);
      if (!this.isSoftwareGl && cur !== next) {
        this.assemblyExplode = cur;
        this.applyAssemblyExplodeInternal();
      }
      this.updateAssemblyBadgePositions();
    };
    if (stepJump > 0.25) { // single-step preset jump, not cumulative slider travel
      if (this.isSoftwareGl) {
        this.assemblyExplode = next;
        this.applyAssemblyExplodeInternal();
        this.updateAssemblyBadgePositions();
        this.refreshSelectionHighlight();
      }
      fitOnce(); // preset jump: one immediate fit to predicted bounds
    } else {
      if (this.isSoftwareGl) {
        this.assemblyExplode = next;
        this.applyAssemblyExplodeInternal();
        this.updateAssemblyBadgePositions();
      }
      // Slider drag: one debounced fit on release, never per tick.
      this.assemblyFitTimer = window.setTimeout(() => {
        this.assemblyFitTimer = 0;
        if (!this.disposed) fitOnce();
      }, 280);
    }
    this.requestRender();
  }

  private updateAssemblyBadgePositions() {
    if (this.assemblyBadgeEntries.length === 0) return;
    const badgeScale = Math.max(0.24, Math.min(0.55, this.radius * 0.24));
    for (const { sp, b } of this.assemblyBadgeEntries) {
      const c = this.cabinetCentreAt(b, b.group.position);
      const normal = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(0, b.group.rotation.y, 0));
      sp.position.set(
        c.x + normal.x * (b.depth * 0.0005 + 0.04),
        b.group.position.y + b.height * 0.001 + badgeScale * 0.25,
        c.z + normal.z * (b.depth * 0.0005 + 0.04),
      );
    }
  }

  private clearAssemblyBadges() {
    this.assemblyBadgeEntries = [];
    this.assemblyBadgesGroup.children.forEach((child) => {
      const sp = child as THREE.Sprite;
      if (sp.material) {
        const m = sp.material as THREE.SpriteMaterial;
        m.map?.dispose();
        m.dispose();
      }
    });
    this.assemblyBadgesGroup.clear();
  }

  private createBadgeSprite(label: string): THREE.Sprite {
    const cv = document.createElement("canvas");
    cv.width = 192;
    cv.height = 96;
    const ctx = cv.getContext("2d");
    if (ctx) {
      ctx.clearRect(0, 0, cv.width, cv.height);
      const r = 38;
      const x = 16;
      const y = 10;
      const w = cv.width - 32;
      const h = cv.height - 20;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      ctx.fillStyle = "#0284c7";
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();

      ctx.font = "700 44px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label.slice(0, 6), cv.width / 2, cv.height / 2 + 2);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.renderOrder = 25;
    sp.raycast = () => {};
    return sp;
  }

  private refreshAssemblyBadges() {
    this.clearAssemblyBadges();
    if (!this.lastBadges || this.lastBadges.length === 0 || this.built.length === 0) return;
    const labelMap = new Map(this.lastBadges.map((b) => [b.cabId, b.label]));
    const badgeScale = Math.max(0.24, Math.min(0.55, this.radius * 0.24));
    for (const b of this.built) {
      const cabId = b.group.userData?.cabId as string | undefined;
      if (!cabId) continue;
      const label = labelMap.get(cabId);
      if (!label) continue;
      const sp = this.createBadgeSprite(label);
      sp.scale.set(badgeScale, badgeScale * 0.5, 1);
      this.assemblyBadgesGroup.add(sp);
      this.assemblyBadgeEntries.push({ sp, b });
    }
    this.updateAssemblyBadgePositions();
  }

  /** Show or hide floating cabinet callout badges (e.g. C1..C6) anchored above each cabinet. */
  setAssemblyBadges(badges: { cabId: string; label: string }[] | null) {
    this.lastBadges = badges && badges.length > 0 ? badges : null;
    this.refreshAssemblyBadges();
    this.requestRender();
  }

  /**
   * Synchronously capture all 3 assembly drawing plates (Solid Iso, X-Ray Iso, Exploded Iso)
   * with crisp framing and zero grid clutter, restoring the user's exact viewport afterwards.
   */
  captureAssemblyViews(opts: {
    badges: { cabId: string; label: string }[];
    explodeSpread: number;
    xrayOpacity: number;
    xrayShowDoors: boolean;
    scale?: number;
  }): { isoPng: string; xrayPng: string; explodedPng: string } {
    const prevCamPos = this.camera.position.clone();
    const prevTarget = this.controls.target.clone();
    const prevTransition = this.camTransition;
    const prevRatio = this.renderer.getPixelRatio();
    const prevLightVis = this.gridLight.visible;
    const prevDarkVis = this.gridDark.visible;
    const prevSelVis = this.selectionGroup.visible;
    const prevXray = this.xrayEnabled;
    const prevXrayOp = this.xrayOpacity;
    const prevXrayDoors = this.xrayShowDoors;
    const prevAsmExplode = this.assemblyExplode;
    const prevPartExplode = this.explodedTarget;
    const prevBadges = this.lastBadges;
    const prevDimsFlag = this.dimsFlag;
    const prevBg = this.scene.background instanceof THREE.Color ? this.scene.background.clone() : null;
    const prevFog = this.scene.fog;
    const prevGroundColor = (this.groundMesh.material as THREE.MeshStandardMaterial).color.clone();
    const prevShadowOp = (this.contactShadow.material as THREE.MeshBasicMaterial).opacity;

    const snapIsoCamera = () => {
      const bbox = modelBounds(this.builtWrap);
      if (!bbox.isEmpty()) {
        bbox.getCenter(this.center);
        const size = bbox.getSize(_tmpVec);
        this.radius = Math.max(size.x, size.y, size.z, 0.6) / 2;
      }
      const d = new THREE.Vector3(1.12, 0.72, 1.52).normalize();
      this.controls.target.copy(this.center);
      this.camera.position.copy(this.center.clone().addScaledVector(d, this.radius * 2.55));
      this.camera.lookAt(this.center);
      this.controls.update();
    };

    try {
      this.camTransition = null;
      this.gridLight.visible = false;
      this.gridDark.visible = false;
      this.selectionGroup.visible = false;
      // Clean white studio paper background for crisp CAD A3 sheets
      this.scene.background = new THREE.Color("#f8fafc");
      this.scene.fog = null;
      (this.groundMesh.material as THREE.MeshStandardMaterial).color.set("#f1f5f9");
      (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = 0.16;

      this.dimsFlag = false;
      this.built.forEach((b) => (b.dims.visible = false));
      this.applyExplodedPositions(0);

      const scale = Math.max(1, Math.min(2, opts.scale ?? 1.4));
      const targetRatio = Math.min(3, (this.pixelRatio || 1.5) * scale);
      if (targetRatio > prevRatio) this.renderer.setPixelRatio(targetRatio);

      // 1. Solid Isometric View
      this.xrayEnabled = false;
      this.applyXrayInternal();
      this.assemblyExplode = 0;
      this.applyAssemblyExplodeInternal();
      this.lastBadges = null;
      this.refreshAssemblyBadges();
      snapIsoCamera();
      this.renderer.render(this.scene, this.camera);
      const isoPng = this.renderer.domElement.toDataURL("image/png");

      // 2. X-Ray Internal View (translucent shell + solid shelves/drawers/dividers + badges)
      this.xrayEnabled = true;
      this.xrayOpacity = THREE.MathUtils.clamp(opts.xrayOpacity, 0.06, 0.45);
      this.xrayShowDoors = opts.xrayShowDoors;
      this.applyXrayInternal(true);
      this.lastBadges = opts.badges;
      this.refreshAssemblyBadges();
      snapIsoCamera();
      this.renderer.render(this.scene, this.camera);
      const xrayPng = this.renderer.domElement.toDataURL("image/png");

      // 3. Exploded Assembly View with Cabinet Numbers
      this.xrayEnabled = false;
      this.applyXrayInternal();
      this.assemblyExplode = Math.max(0.25, Math.min(1, opts.explodeSpread || 0.45));
      this.applyAssemblyExplodeInternal();
      this.lastBadges = opts.badges;
      this.refreshAssemblyBadges();
      snapIsoCamera();
      this.renderer.render(this.scene, this.camera);
      const explodedPng = this.renderer.domElement.toDataURL("image/png");

      return { isoPng, xrayPng, explodedPng };
    } catch {
      return { isoPng: "", xrayPng: "", explodedPng: "" };
    } finally {
      this.gridLight.visible = prevLightVis;
      this.gridDark.visible = prevDarkVis;
      this.selectionGroup.visible = prevSelVis;
      if (prevBg) this.scene.background = prevBg;
      this.scene.fog = prevFog;
      (this.groundMesh.material as THREE.MeshStandardMaterial).color.copy(prevGroundColor);
      (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = prevShadowOp;
      this.xrayEnabled = prevXray;
      this.xrayOpacity = prevXrayOp;
      this.xrayShowDoors = prevXrayDoors;
      this.applyXrayInternal();
      this.assemblyExplode = prevAsmExplode;
      this.applyAssemblyExplodeInternal();
      this.applyExplodedPositions(prevPartExplode);
      this.dimsFlag = prevDimsFlag;
      this.built.forEach((b) => (b.dims.visible = this.explodedK > 0.01 ? false : prevDimsFlag));
      this.lastBadges = prevBadges;
      this.refreshAssemblyBadges();
      this.camera.position.copy(prevCamPos);
      this.controls.target.copy(prevTarget);
      this.camTransition = prevTransition;
      this.controls.update();
      if (this.renderer.getPixelRatio() !== prevRatio) this.renderer.setPixelRatio(prevRatio);
      this.requestRender();
    }
  }

  /**
   * Synchronously capture 4 crisp studio PNGs (Top, Left, Iso, Front) on a clean white
   * backdrop for the standalone HTML Studio Report, restoring the user's exact viewport afterwards.
   */
  captureAssemblyFourViews(opts: {
    badges?: { cabId: string; label: string }[] | null;
    scale?: number;
  } = {}): { topPng: string; leftPng: string; isoPng: string; frontPng: string } {
    const prevCamPos = this.camera.position.clone();
    const prevTarget = this.controls.target.clone();
    const prevTransition = this.camTransition;
    const prevRatio = this.renderer.getPixelRatio();
    const prevLightVis = this.gridLight.visible;
    const prevDarkVis = this.gridDark.visible;
    const prevSelVis = this.selectionGroup.visible;
    const prevXray = this.xrayEnabled;
    const prevAsmExplode = this.assemblyExplode;
    const prevPartExplode = this.explodedTarget;
    const prevBadges = this.lastBadges;
    const prevDimsFlag = this.dimsFlag;
    const prevBg = this.scene.background instanceof THREE.Color ? this.scene.background.clone() : null;
    const prevFog = this.scene.fog;
    const prevGroundColor = (this.groundMesh.material as THREE.MeshStandardMaterial).color.clone();
    const prevShadowOp = (this.contactShadow.material as THREE.MeshBasicMaterial).opacity;

    const snapView = (dirVec: THREE.Vector3, distMult: number) => {
      const bbox = modelBounds(this.builtWrap);
      if (!bbox.isEmpty()) {
        bbox.getCenter(this.center);
        const size = bbox.getSize(_tmpVec);
        this.radius = Math.max(size.x, size.y, size.z, 0.6) / 2;
      }
      const d = dirVec.clone().normalize();
      this.controls.target.copy(this.center);
      this.camera.position.copy(this.center.clone().addScaledVector(d, this.radius * distMult));
      this.camera.lookAt(this.center);
      this.controls.update();
    };

    try {
      this.camTransition = null;
      this.gridLight.visible = false;
      this.gridDark.visible = false;
      this.selectionGroup.visible = false;
      this.scene.background = new THREE.Color("#ffffff");
      this.scene.fog = null;
      (this.groundMesh.material as THREE.MeshStandardMaterial).color.set("#f8fafc");
      (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = 0.14;

      this.dimsFlag = false;
      this.built.forEach((b) => (b.dims.visible = false));
      this.xrayEnabled = false;
      this.applyXrayInternal();
      this.assemblyExplode = 0;
      this.applyAssemblyExplodeInternal();
      this.applyExplodedPositions(0);
      this.lastBadges = opts.badges && opts.badges.length > 0 ? opts.badges : null;
      this.refreshAssemblyBadges();

      const scale = Math.max(1, Math.min(2, opts.scale ?? 1.35));
      const targetRatio = Math.min(3, (this.pixelRatio || 1.5) * scale);
      if (targetRatio > prevRatio) this.renderer.setPixelRatio(targetRatio);

      // 1. Top
      snapView(new THREE.Vector3(0.01, 1.0, 0.08), 3.1);
      this.renderer.render(this.scene, this.camera);
      const topPng = this.renderer.domElement.toDataURL("image/png");

      // 2. Left
      snapView(new THREE.Vector3(-1.55, 0.24, 0.04), 2.9);
      this.renderer.render(this.scene, this.camera);
      const leftPng = this.renderer.domElement.toDataURL("image/png");

      // 3. Iso
      snapView(new THREE.Vector3(1.12, 0.72, 1.52), 2.75);
      this.renderer.render(this.scene, this.camera);
      const isoPng = this.renderer.domElement.toDataURL("image/png");

      // 4. Front
      snapView(new THREE.Vector3(0, 0.16, 1.65), 2.8);
      this.renderer.render(this.scene, this.camera);
      const frontPng = this.renderer.domElement.toDataURL("image/png");

      return { topPng, leftPng, isoPng, frontPng };
    } catch {
      return { topPng: "", leftPng: "", isoPng: "", frontPng: "" };
    } finally {
      this.gridLight.visible = prevLightVis;
      this.gridDark.visible = prevDarkVis;
      this.selectionGroup.visible = prevSelVis;
      if (prevBg) this.scene.background = prevBg;
      this.scene.fog = prevFog;
      (this.groundMesh.material as THREE.MeshStandardMaterial).color.copy(prevGroundColor);
      (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = prevShadowOp;
      this.xrayEnabled = prevXray;
      this.applyXrayInternal();
      this.assemblyExplode = prevAsmExplode;
      this.applyAssemblyExplodeInternal();
      this.applyExplodedPositions(prevPartExplode);
      this.dimsFlag = prevDimsFlag;
      this.built.forEach((b) => (b.dims.visible = this.explodedK > 0.01 ? false : prevDimsFlag));
      this.lastBadges = prevBadges;
      this.refreshAssemblyBadges();
      this.camera.position.copy(prevCamPos);
      this.controls.target.copy(prevTarget);
      this.camTransition = prevTransition;
      this.controls.update();
      if (this.renderer.getPixelRatio() !== prevRatio) this.renderer.setPixelRatio(prevRatio);
      this.requestRender();
    }
  }

  /**
   * Capture a full high-resolution studio documentation pack on a crisp white backdrop
   * with tight auto-centered bounding-box framing (with margin for readability).
   * Includes optional doorless front capture for MDF cabinets, restoring exact user state in finally{}.
   */
  captureStudioSixViews(opts: {
    badges?: { cabId: string; label: string }[] | null;
    includeNoDoorsFront?: boolean;
    explodeSpread?: number;
    xrayOpacity?: number;
    constructionColorMode?: boolean;
    scale?: number;
  } = {}): {
    isoPng: string;
    frontPng: string;
    frontNoDoorsPng: string;
    sidePng: string;
    topPng: string;
    xrayPng: string;
    explodedPng: string;
  } {
    const prevCamPos = this.camera.position.clone();
    const prevTarget = this.controls.target.clone();
    const prevTransition = this.camTransition;
    const prevRatio = this.renderer.getPixelRatio();
    const prevLightVis = this.gridLight.visible;
    const prevDarkVis = this.gridDark.visible;
    const prevSelVis = this.selectionGroup.visible;
    const prevXray = this.xrayEnabled;
    const prevXrayOp = this.xrayOpacity;
    const prevXrayDoors = this.xrayShowDoors;
    const prevAsmExplode = this.assemblyExplode;
    const prevPartExplode = this.explodedTarget;
    const prevBadges = this.lastBadges;
    const prevDimsFlag = this.dimsFlag;
    const prevConstruction = this.constructionColorMode;
    const prevHideMdf = this.hideMdfDoorsFlag;
    const prevBg = this.scene.background instanceof THREE.Color ? this.scene.background.clone() : null;
    const prevFog = this.scene.fog;
    const prevGroundColor = (this.groundMesh.material as THREE.MeshStandardMaterial).color.clone();
    const prevShadowOp = (this.contactShadow.material as THREE.MeshBasicMaterial).opacity;

    const frameTight = (dirVec: THREE.Vector3, marginMult = 1.14) => {
      const bbox = this.sceneBoundsForFraming();
      if (bbox.isEmpty()) return;
      bbox.getCenter(this.center);
      const size = bbox.getSize(_tmpVec);
      this.radius = Math.max(size.x, size.y, size.z, 0.5) / 2;

      const d = dirVec.clone().normalize();
      const up = Math.abs(d.y) > 0.94 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
      const right = new THREE.Vector3().crossVectors(up, d).normalize();
      const camUp = new THREE.Vector3().crossVectors(d, right).normalize();

      const corners: THREE.Vector3[] = [];
      for (const x of [bbox.min.x, bbox.max.x]) {
        for (const y of [bbox.min.y, bbox.max.y]) {
          for (const z of [bbox.min.z, bbox.max.z]) {
            corners.push(new THREE.Vector3(x, y, z).sub(this.center));
          }
        }
      }
      let halfW = 0.25;
      let halfH = 0.25;
      let halfD = 0.25;
      for (const c of corners) {
        halfW = Math.max(halfW, Math.abs(c.dot(right)));
        halfH = Math.max(halfH, Math.abs(c.dot(camUp)));
        halfD = Math.max(halfD, Math.abs(c.dot(d)));
      }

      const vFov = THREE.MathUtils.degToRad(this.camera.fov);
      const aspect = Math.max(0.4, this.camera.aspect || 1.4);
      const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
      const distV = (halfH * marginMult) / Math.tan(vFov / 2);
      const distH = (halfW * marginMult) / Math.tan(hFov / 2);
      const dist = Math.max(distV, distH) + halfD * 1.02;

      this.controls.target.copy(this.center);
      this.camera.position.copy(this.center.clone().addScaledVector(d, Math.max(0.55, dist)));
      this.camera.lookAt(this.center);
      this.controls.update();
    };

    try {
      this.camTransition = null;
      this.gridLight.visible = false;
      this.gridDark.visible = false;
      this.selectionGroup.visible = false;
      this.scene.background = new THREE.Color("#ffffff");
      this.scene.fog = null;
      (this.groundMesh.material as THREE.MeshStandardMaterial).color.set("#ffffff");
      (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = 0.12;

      this.dimsFlag = false;
      this.built.forEach((b) => (b.dims.visible = false));
      this.clearXrayVisuals();
      this.xrayEnabled = false;
      this.assemblyExplode = 0;
      this.applyAssemblyExplodeInternal();
      this.applyExplodedPositions(0);
      this.hideMdfDoorsFlag = false;
      this.clearHideMdfDoors();

      if (opts.constructionColorMode !== undefined) {
        this.constructionColorMode = opts.constructionColorMode;
        this.applyConstructionColorsInternal();
      }
      this.lastBadges = opts.badges && opts.badges.length > 0 ? opts.badges : null;
      this.refreshAssemblyBadges();

      const scale = Math.max(1.25, Math.min(2.2, opts.scale ?? 1.6));
      const targetRatio = Math.min(3, (this.pixelRatio || 1.5) * scale);
      if (targetRatio > prevRatio) this.renderer.setPixelRatio(targetRatio);

      // 1. Isometric
      frameTight(new THREE.Vector3(1.12, 0.72, 1.52), 1.14);
      this.renderer.render(this.scene, this.camera);
      const isoPng = this.renderer.domElement.toDataURL("image/png");

      // 2. Front (WITH doors)
      frameTight(new THREE.Vector3(0, 0.04, 1.0), 1.12);
      this.renderer.render(this.scene, this.camera);
      const frontPng = this.renderer.domElement.toDataURL("image/png");

      // 3. Front (WITHOUT MDF doors — reveals shelves, dividers, drawers)
      let frontNoDoorsPng = "";
      if (opts.includeNoDoorsFront) {
        this.hideMdfDoorsFlag = true;
        this.applyHideMdfDoorsInternal();
        frameTight(new THREE.Vector3(0, 0.04, 1.0), 1.12);
        this.renderer.render(this.scene, this.camera);
        frontNoDoorsPng = this.renderer.domElement.toDataURL("image/png");
        this.hideMdfDoorsFlag = false;
        this.clearHideMdfDoors();
      }

      // 4. Side (Left elevation)
      frameTight(new THREE.Vector3(-1.0, 0.06, 0.04), 1.14);
      this.renderer.render(this.scene, this.camera);
      const sidePng = this.renderer.domElement.toDataURL("image/png");

      // 5. Top
      frameTight(new THREE.Vector3(0.01, 1.0, 0.08), 1.16);
      this.renderer.render(this.scene, this.camera);
      const topPng = this.renderer.domElement.toDataURL("image/png");

      // 6. X-Ray Internal
      this.xrayEnabled = true;
      this.xrayOpacity = THREE.MathUtils.clamp(opts.xrayOpacity ?? 0.14, 0.06, 0.45);
      this.xrayShowDoors = true;
      this.applyXrayInternal(true);
      frameTight(new THREE.Vector3(1.12, 0.72, 1.52), 1.14);
      this.renderer.render(this.scene, this.camera);
      const xrayPng = this.renderer.domElement.toDataURL("image/png");
      this.xrayEnabled = false;
      this.clearXrayVisuals();

      // 7. Exploded Assembly / Parts
      if (this.built.length === 1) {
        this.applyExplodedPositions(Math.max(0.55, Math.min(1, opts.explodeSpread ?? 0.78)));
      } else {
        this.assemblyExplode = Math.max(0.28, Math.min(1, opts.explodeSpread ?? 0.45));
        this.applyAssemblyExplodeInternal();
      }
      if (this.constructionColorMode) this.applyConstructionColorsInternal();
      frameTight(new THREE.Vector3(1.15, 0.74, 1.5), 1.16);
      this.renderer.render(this.scene, this.camera);
      const explodedPng = this.renderer.domElement.toDataURL("image/png");

      return { isoPng, frontPng, frontNoDoorsPng, sidePng, topPng, xrayPng, explodedPng };
    } catch {
      return { isoPng: "", frontPng: "", frontNoDoorsPng: "", sidePng: "", topPng: "", xrayPng: "", explodedPng: "" };
    } finally {
      this.gridLight.visible = prevLightVis;
      this.gridDark.visible = prevDarkVis;
      this.selectionGroup.visible = prevSelVis;
      if (prevBg) this.scene.background = prevBg;
      this.scene.fog = prevFog;
      (this.groundMesh.material as THREE.MeshStandardMaterial).color.copy(prevGroundColor);
      (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = prevShadowOp;
      this.clearXrayVisuals();
      this.constructionColorMode = prevConstruction;
      this.applyConstructionColorsInternal();
      this.xrayEnabled = prevXray;
      this.xrayOpacity = prevXrayOp;
      this.xrayShowDoors = prevXrayDoors;
      this.applyXrayInternal();
      this.hideMdfDoorsFlag = prevHideMdf;
      this.applyHideMdfDoorsInternal();
      this.applyReplacedCabinetDoors();
      this.assemblyExplode = prevAsmExplode;
      this.applyAssemblyExplodeInternal();
      this.applyExplodedPositions(prevPartExplode);
      this.dimsFlag = prevDimsFlag;
      this.built.forEach((b) => (b.dims.visible = this.explodedK > 0.01 ? false : prevDimsFlag));
      this.lastBadges = prevBadges;
      this.refreshAssemblyBadges();
      this.camera.position.copy(prevCamPos);
      this.controls.target.copy(prevTarget);
      this.camTransition = prevTransition;
      this.controls.update();
      if (this.renderer.getPixelRatio() !== prevRatio) this.renderer.setPixelRatio(prevRatio);
      this.requestRender();
    }
  }

  setDoorsOpen(open: boolean) {
    this.doorsOpen = open;
    this.requestRender();
  }

  setDrawersOpen(open: boolean) {
    this.drawersOpen = open;
    this.requestRender();
  }

  /** Fit entire active assembly/cabinet (including visible Studio doors/covers) cleanly inside viewport. */
  fitToView(marginMult = 1.14, dirOverride?: THREE.Vector3) {
    const bbox = this.sceneBoundsForFraming();
    if (bbox.isEmpty()) return;
    bbox.getCenter(this.center);
    const size = bbox.getSize(_tmpVec);
    this.radius = Math.max(size.x, size.y, size.z, 0.5) / 2;
    const d = dirOverride ? dirOverride.clone() : this.camera.position.clone().sub(this.controls.target);
    if (d.lengthSq() < 1e-4) d.set(1.15, 0.8, 1.45);
    d.normalize();
    const up = Math.abs(d.y) > 0.94 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(up, d).normalize();
    const camUp = new THREE.Vector3().crossVectors(d, right).normalize();
    let halfW = 0.25, halfH = 0.25, halfD = 0.25;
    for (const x of [bbox.min.x, bbox.max.x]) {
      for (const y of [bbox.min.y, bbox.max.y]) {
        for (const z of [bbox.min.z, bbox.max.z]) {
          const c = new THREE.Vector3(x, y, z).sub(this.center);
          halfW = Math.max(halfW, Math.abs(c.dot(right)));
          halfH = Math.max(halfH, Math.abs(c.dot(camUp)));
          halfD = Math.max(halfD, Math.abs(c.dot(d)));
        }
      }
    }
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const aspect = Math.max(0.4, this.camera.aspect || 1.4);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
    const dist = Math.max((halfH * marginMult) / Math.tan(vFov / 2), (halfW * marginMult) / Math.tan(hFov / 2)) + halfD * 1.02;
    const goalPos = this.center.clone().addScaledVector(d, Math.max(0.6, dist));
    // Dedupe: already there, or already transitioning to the same goal —
    // a repeated fit must not restart the camera move (zoom jam).
    if (this.camTransition &&
        this.camTransition.pos.distanceTo(goalPos) < 0.002 &&
        this.camTransition.target.distanceTo(this.center) < 0.002) return;
    if (!this.camTransition &&
        this.camera.position.distanceTo(goalPos) < 0.002 &&
        this.controls.target.distanceTo(this.center) < 0.002) return;
    this.cameraFitCount++;
    if (this.isSoftwareGl) {
      this.controls.target.copy(this.center);
      this.camera.position.copy(goalPos);
      this.controls.update();
      this.camTransition = null;
    } else {
      this.camTransition = { pos: goalPos, target: this.center.clone(), startedAt: performance.now() };
    }
    this.requestRender();
  }

  /**
   * Capture all 6 standard camera views + X-Ray + Exploded + per-wall front elevations
   * oriented perpendicular to each wall's real normal (straight, L-shape, U-shape).
   */
  captureAllViewsAndWalls(opts: {
    badges?: { cabId: string; label: string }[] | null;
    activeWalls?: ("back" | "left" | "right")[];
    includeNoDoorsFront?: boolean;
    explodeSpread?: number;
    xrayOpacity?: number;
    constructionColorMode?: boolean;
    scale?: number;
  } = {}): {
    isoPng: string;
    frontPng: string;
    frontNoDoorsPng: string;
    backPng: string;
    leftPng: string;
    rightPng: string;
    sidePng: string;
    topPng: string;
    xrayPng: string;
    explodedPng: string;
    wallCaptures: Array<{ wallId: "back" | "left" | "right"; label: string; png: string }>;
  } {
    const base = this.captureStudioSixViews(opts);
    const prevCamPos = this.camera.position.clone();
    const prevTarget = this.controls.target.clone();
    const prevBg = this.scene.background instanceof THREE.Color ? this.scene.background.clone() : null;
    const prevFog = this.scene.fog;
    const prevLightVis = this.gridLight.visible;
    const prevDarkVis = this.gridDark.visible;
    const prevSelVis = this.selectionGroup.visible;

    const frameDir = (dirVec: THREE.Vector3, marginMult = 1.14) => {
      const bbox = this.sceneBoundsForFraming();
      if (bbox.isEmpty()) return;
      bbox.getCenter(this.center);
      const d = dirVec.clone().normalize();
      const up = Math.abs(d.y) > 0.94 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
      const right = new THREE.Vector3().crossVectors(up, d).normalize();
      const camUp = new THREE.Vector3().crossVectors(d, right).normalize();
      let halfW = 0.25, halfH = 0.25, halfD = 0.25;
      for (const x of [bbox.min.x, bbox.max.x]) {
        for (const y of [bbox.min.y, bbox.max.y]) {
          for (const z of [bbox.min.z, bbox.max.z]) {
            const c = new THREE.Vector3(x, y, z).sub(this.center);
            halfW = Math.max(halfW, Math.abs(c.dot(right)));
            halfH = Math.max(halfH, Math.abs(c.dot(camUp)));
            halfD = Math.max(halfD, Math.abs(c.dot(d)));
          }
        }
      }
      const vFov = THREE.MathUtils.degToRad(this.camera.fov);
      const hFov = 2 * Math.atan(Math.tan(vFov / 2) * Math.max(0.4, this.camera.aspect || 1.4));
      const dist = Math.max((halfH * marginMult) / Math.tan(vFov / 2), (halfW * marginMult) / Math.tan(hFov / 2)) + halfD * 1.02;
      this.controls.target.copy(this.center);
      this.camera.position.copy(this.center.clone().addScaledVector(d, Math.max(0.55, dist)));
      this.camera.lookAt(this.center);
      this.controls.update();
    };

    const wallCaptures: Array<{ wallId: "back" | "left" | "right"; label: string; png: string }> = [];
    let backPng = "";
    let rightPng = "";
    try {
      this.gridLight.visible = false;
      this.gridDark.visible = false;
      this.selectionGroup.visible = false;
      this.scene.background = new THREE.Color("#ffffff");
      this.scene.fog = null;

      frameDir(new THREE.Vector3(0, 0.08, -1.0), 1.14);
      this.renderer.render(this.scene, this.camera);
      backPng = this.renderer.domElement.toDataURL("image/png");

      frameDir(new THREE.Vector3(1.0, 0.06, 0.04), 1.14);
      this.renderer.render(this.scene, this.camera);
      rightPng = this.renderer.domElement.toDataURL("image/png");

      const walls: ("back" | "left" | "right")[] =
        opts.activeWalls && opts.activeWalls.length > 0 ? opts.activeWalls : ["back"];
      for (const wid of walls) {
        const dir =
          wid === "left"
            ? new THREE.Vector3(1.0, 0.06, 0.02)
            : wid === "right"
              ? new THREE.Vector3(-1.0, 0.06, 0.02)
              : new THREE.Vector3(0, 0.06, 1.0);
        frameDir(dir, 1.16);
        this.renderer.render(this.scene, this.camera);
        wallCaptures.push({
          wallId: wid,
          label: wid === "back" ? "Back Wall Front Elevation" : wid === "left" ? "Left Wall Front Elevation" : "Right Wall Front Elevation",
          png: this.renderer.domElement.toDataURL("image/png"),
        });
      }
    } finally {
      this.gridLight.visible = prevLightVis;
      this.gridDark.visible = prevDarkVis;
      this.selectionGroup.visible = prevSelVis;
      if (prevBg) this.scene.background = prevBg;
      this.scene.fog = prevFog;
      this.camera.position.copy(prevCamPos);
      this.controls.target.copy(prevTarget);
      this.controls.update();
      this.requestRender();
    }

    return {
      ...base,
      backPng,
      leftPng: base.sidePng,
      rightPng,
      wallCaptures,
    };
  }

  setView(preset: CameraPreset) {
    const v = CAMERA_PRESET_VECTORS[preset];
    const d = new THREE.Vector3(...v.dir).normalize();
    // Bottom view: camera below the cabinet looking up. The normal orbit
    // clamp (maxPolarAngle ~90°) made this impossible — relax it only
    // for Bottom, restore for every other preset. Camera up = -Z for
    // Top/Bottom so the front edge is at the bottom of the screen.
    this.controls.maxPolarAngle = preset === "bottom" ? Math.PI - 0.02 : Math.PI / 2 - 0.015;
    this.camera.up.set(...v.up);
    this.cancelPendingExplodeFits();
    // Frame the CURRENT bounds (exploded included) along the preset
    // direction — one transition, owned by fitToView (no jam loop).
    this.fitToView(1.08, d);
    this.controls.update();
  }

  /**
   * Explode / re-assemble every built cabinet (scale 0 = assembled, 1 = fully
   * exploded). Smoothly damped in tick() when animated, or snapped when already equal.
   */
  setExploded(scale: number) {
    const k = Math.max(0, Math.min(1, Number.isFinite(scale) ? scale : 0));
    // Repeated call with the same target (React effect after rebuild,
    // slider re-render): strict no-op. It must not begin a new change,
    // invalidate a pending fit, or refit — a camera-jam trigger.
    if (k === this.explodedTarget) { this.requestRender(); return; }
    const token = this.explodeFit.beginChange();
    if (this.explodeFitTimer) { window.clearTimeout(this.explodeFitTimer); this.explodeFitTimer = 0; }
    const stepJump = Math.abs(k - this.explodedTarget);
    this.explodedTarget = k;
    const fitOnce = () => {
      if (!this.explodeFit.claim(token, k)) return; // stale or already fitted
      // Fit to the PREDICTED target bounds, then restore the mid-flight
      // part positions so the animation continues inside the frame.
      const cur = this.explodedK;
      this.applyExplodedPositions(k);
      this.fitToView(k > 0.01 ? 1.1 : 1.08);
      if (!this.isSoftwareGl && cur !== k) this.applyExplodedPositions(cur);
    };
    if (stepJump > 0.25) { // single-step preset jump, not cumulative slider travel
      if (this.isSoftwareGl) this.applyExplodedPositions(k);
      fitOnce(); // Closed/Half/Full preset: fit once, immediately
    } else {
      if (this.isSoftwareGl) this.applyExplodedPositions(k);
      // Slider drag: NO fit while dragging. One debounced fit after the
      // value stops changing (release); each tick invalidates the last.
      this.explodeFitTimer = window.setTimeout(() => {
        this.explodeFitTimer = 0;
        if (!this.disposed) fitOnce();
      }, 280);
    }
    this.requestRender();
  }

  /** Toggle 3D panel ID labels rendered during Exploded View. */
  setExplodedLabels(show: boolean) {
    this.explodedLabelsFlag = Boolean(show);
    this.refreshExplodedLabels();
    this.requestRender();
  }

  /** Reframe camera tightly around all currently exploded meshes and Studio elements. */
  fitExploded() {
    // Explicit user Fit: cancel any pending debounced fit so this is the
    // only camera move, then fit once.
    this.cancelPendingExplodeFits();
    this.fitToView(1.1);
  }

  /** Return smoothly to assembled 0% view and ground floor Y=0. */
  resetExploded() {
    const token = this.explodeFit.beginChange();
    this.assemblyFit.beginChange();
    if (this.explodeFitTimer) { window.clearTimeout(this.explodeFitTimer); this.explodeFitTimer = 0; }
    if (this.assemblyFitTimer) { window.clearTimeout(this.assemblyFitTimer); this.assemblyFitTimer = 0; }
    this.explodedTarget = 0;
    this.assemblyExplodeTarget = 0;
    if (this.isSoftwareGl) {
      this.assemblyExplode = 0;
      this.applyAssemblyExplodeInternal();
      this.applyExplodedPositions(0);
      if (this.explodeFit.claim(token, 0)) this.fitToView(1.08);
    } else {
      // ONE fit, to the predicted assembled bounds; parts then damp
      // closed inside that frame. No settle-fit in tick afterwards.
      const curK = this.explodedK;
      const curAsm = this.assemblyExplode;
      this.assemblyExplode = 0;
      this.applyAssemblyExplodeInternal();
      this.applyExplodedPositions(0);
      if (this.explodeFit.claim(token, 0)) this.fitToView(1.08);
      this.assemblyExplode = curAsm;
      this.applyAssemblyExplodeInternal();
      this.applyExplodedPositions(curK);
    }
    this.requestRender();
  }

  /** Rotate camera orbit horizontally by delta radians around the exploded center. */
  rotateExplodedBy(deltaRad: number) {
    const off = _tmpVec.copy(this.camera.position).sub(this.controls.target);
    const cos = Math.cos(deltaRad);
    const sin = Math.sin(deltaRad);
    const nx = off.x * cos - off.z * sin;
    const nz = off.x * sin + off.z * cos;
    off.x = nx;
    off.z = nz;
    this.camera.position.copy(this.controls.target).add(off);
    this.controls.update();
    this.requestRender();
  }

  private clearExplodedLabels() {
    this.explodedLabelEntries = [];
    this.explodedLabelsGroup.children.forEach((child) => {
      const sp = child as THREE.Sprite;
      if (sp.material) {
        const m = sp.material as THREE.SpriteMaterial;
        m.map?.dispose();
        m.dispose();
      }
    });
    this.explodedLabelsGroup.clear();
  }

  private refreshExplodedLabels() {
    this.clearExplodedLabels();
    if (!this.explodedLabelsFlag || this.explodedK <= 0.05) return;
    this.builtWrap.updateWorldMatrix(true, true);
    const bb = new THREE.Box3();
    const ctr = new THREE.Vector3();

    this.built.forEach((b, ci) => {
      if (explodeScaleForCabinet(b.cabId ?? (b.group.userData?.cabId as string | undefined), this.selectedCabId, this.built.length) <= 0) return;
      const cabTag = `C${String(ci + 1).padStart(2, "0")}`;
      let shIdx = 0;
      let dvIdx = 0;
      let drIdx = 0;
      const seenKeys = new Set<string>();
      b.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !mesh.visible || !mesh.geometry) return;
        const tag = mesh.userData?.tag as Tag | undefined;
        const pk = String(mesh.userData?.panelKey ?? "");
        if (!tag || tag === "handle" || tag === "panel") return;
        // Pick one clean label per semantic role/panel to keep viewport readable
        let code = "";
        if (pk === "side-L" || pk === "left" || pk === "left-side") code = `${cabTag}-LS`;
        else if (pk === "side-R" || pk === "right" || pk === "right-side") code = `${cabTag}-RS`;
        else if (pk === "bottom") code = `${cabTag}-BT`;
        else if (pk === "top") code = `${cabTag}-TP`;
        else if (pk === "back" || pk.startsWith("back:")) code = `${cabTag}-BK`;
        else if (pk === "kick-front") code = `${cabTag}-TK`;
        else if (tag === "shelf") {
          shIdx += 1;
          if (shIdx <= 3) code = `${cabTag}-SH${String(shIdx).padStart(2, "0")}`;
        } else if (pk.startsWith("upright:") || pk.startsWith("divider:") || pk.startsWith("div:") || pk.startsWith("up:")) {
          dvIdx += 1;
          if (dvIdx <= 3) code = `${cabTag}-DV${String(dvIdx).padStart(2, "0")}`;
        } else if (pk === "drawer-front") {
          drIdx += 1;
          if (drIdx <= 3) code = `${cabTag}-DR${String(drIdx).padStart(2, "0")}`;
        } else if (tag === "door") {
          code = `${cabTag}-DOOR`;
        }
        if (!code || seenKeys.has(code)) return;
        seenKeys.add(code);
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        if (!mesh.geometry.boundingBox) return;
        bb.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
        bb.getCenter(ctr);
        const sp = textSprite(code, pk === "bottom" ? "#ea580c" : undefined);
        sp.position.set(ctr.x, ctr.y + 0.03, ctr.z + 0.02);
        sp.scale.multiplyScalar(0.58);
        sp.renderOrder = 20;
        if (sp.material) (sp.material as THREE.SpriteMaterial).depthTest = false;
        this.explodedLabelsGroup.add(sp);
        this.explodedLabelEntries.push({ sp, mesh });
      });
    });
  }

  /** Move existing label sprites with their parts (no texture rebuild). */
  private updateExplodedLabelPositions() {
    if (this.explodedLabelEntries.length === 0) return;
    this.builtWrap.updateWorldMatrix(true, true);
    const bb = new THREE.Box3();
    const ctr = new THREE.Vector3();
    for (const { sp, mesh } of this.explodedLabelEntries) {
      if (!mesh.geometry?.boundingBox) continue;
      bb.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
      bb.getCenter(ctr);
      sp.position.set(ctr.x, ctr.y + 0.03, ctr.z + 0.02);
    }
  }

  private applyExplodedPositions(scale: number) {
    const k = Math.max(0, Math.min(1, scale));
    const entering = k > 0.01 && this.explodedK <= 0.01;

    // Reset lift first so we can measure raw minimum Y cleanly
    this.builtWrap.position.y = 0;
    this.studioElementsGroup.position.y = 0;

    // Cached cabinet-local transforms (see collectExplodeEntries): cheap
    // enough for 45 cabinets every animation frame, exact at k=0, and
    // correct under room rotation + door/drawer open state.
    for (const b of this.built) {
      // Room/multi: only the selected cabinet explodes (full), or all
      // gently when nothing is selected — see explodeScaleForCabinet.
      const cabScale = explodeScaleForCabinet(
        b.cabId ?? (b.group.userData?.cabId as string | undefined),
        this.selectedCabId,
        this.built.length,
      );
      // Flush neighbours/wall/worktop: sides, back and top travel less
      // so they do not interpenetrate the next cabinet or the wall.
      applyBuiltExplode(b, k * cabScale,
        this.built.length > 1 ? { side: 0.25, back: 0.3, top: 0.4 } : undefined);
      if (b.dims) b.dims.visible = k * cabScale <= 0.01 ? this.dimsFlag : false;
    }

    // Explode Studio presentation doors & covers outward along their own
    // wall-local normals, composed on top of the assembly-explode delta
    // (parts mode runs both spreads at once).
    this.studioElementsGroup.children.forEach((child) => {
      const grp = child as THREE.Group;
      const bp = grp.userData?.studioBasePos as THREE.Vector3 | undefined;
      if (!bp) return;
      const asmDelta = (grp.userData?.asmDelta as THREE.Vector3 | undefined) ?? new THREE.Vector3();
      if (grp.userData?.isStudioDoor && this.assemblyExplode <= 0.001) {
        grp.children.forEach((leafObj) => {
          const leaf = leafObj as THREE.Group;
          const baseLeafPos = leaf.userData?.studioBaseLeafPos as THREE.Vector3 | undefined;
          if (baseLeafPos) leaf.position.copy(baseLeafPos);
        });
      }
      const kind = String(grp.userData?.studioKind ?? "");
      // Same per-cabinet rule as the cabinets: a studio door/cover only
      // travels with a cabinet that is actually exploding.
      const parentKeys = [
        ...((grp.userData?.attachedParentInstanceKeys as string[] | undefined) ?? []),
        ...grp.children.map((c) => String(c.userData?.parentInstanceKey ?? "")).filter(Boolean),
      ];
      const elScale = parentKeys.length
        ? Math.max(...parentKeys.map((pk) => explodeScaleForCabinet(pk, this.selectedCabId, this.built.length)))
        : explodeScaleForCabinet(null, this.selectedCabId, this.built.length);
      const ek = k * elScale;
      const localOff = new THREE.Vector3(0, 0, 0);
      if (ek > 0.001) {
        if (grp.userData?.isStudioDoor) localOff.z = 0.35 * ek;
        else if (kind === "top-cover") localOff.y = 0.24 * ek;
        else if (kind === "bottom-cover") {
          localOff.y = -0.12 * ek;
          localOff.z = 0.08 * ek;
        } else if (kind === "side-cover-l") localOff.x = -0.22 * ek;
        else if (kind === "side-cover-r" || kind === "end-panel") localOff.x = 0.22 * ek;
        else if (kind === "back-cover") localOff.z = -0.24 * ek;
        else if (kind === "filler") localOff.z = 0.14 * ek;
        localOff.applyAxisAngle(new THREE.Vector3(0, 1, 0), grp.rotation.y);
      }
      grp.position.copy(bp).add(asmDelta).add(localOff);
    });

    // Lift just enough that exploded bottom/kick parts never sink beneath
    // the floor (small clearance — the old 160mm float detached the whole
    // kitchen from its walls/window in Room view).
    if (k > 0.01) {
      this.builtWrap.updateWorldMatrix(true, true);
      this.studioElementsGroup.updateWorldMatrix(true, true);
      const fullBox = this.sceneBoundsForFraming();
      if (!fullBox.isEmpty()) {
        const minClearance = 0.012 * k;
        if (fullBox.min.y < minClearance) {
          const lift = minClearance - fullBox.min.y;
          this.builtWrap.position.y = lift;
          this.studioElementsGroup.position.y = lift;
        }
        if (entering) {
          const maxExtent = fullBox.getSize(_tmpVec).length();
          this.camera.far = Math.max(200, maxExtent * 16);
          this.camera.updateProjectionMatrix();
        }
      }
      (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = 0.12;
    } else {
      (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = this.theme === "dark" ? 0.5 : 0.28;
    }

    this.explodedK = k;
    // Labels: build once when entering, then just move the sprites.
    if (!this.explodedLabelsFlag || k <= 0.05) {
      if (this.explodedLabelEntries.length > 0) this.clearExplodedLabels();
    } else if (this.explodedLabelEntries.length === 0) {
      this.refreshExplodedLabels();
    } else {
      this.updateExplodedLabelPositions();
    }
    // Camera fitting is owned by setExploded/setAssemblyExplode only
    // (one claimed fit per change) — never here, where k is mid-flight.
    // The selection wire-box would balloon around the exploded parts;
    // hide it while exploded, restore when assembled.
    this.selectionGroup.visible = k <= 0.01;
    if (k <= 0.01 && (this.selectedCabId || this.selectedWallId || this.selectedOpeningId)) {
      this.refreshSelectionHighlight();
    }
  }

  /** re-fit camera target + framing to the current physical bounds (including visible Studio elements) */
  reframe() {
    const bbox = this.sceneBoundsForFraming();
    if (!bbox.isEmpty()) {
      bbox.getCenter(this.center);
      const size = bbox.getSize(_tmpVec);
      this.radius = Math.max(size.x, size.y, size.z, 0.6) / 2;
      this.dirLight.position.set(this.center.x + this.radius * 1.4, this.radius * 2.6 + 1.2, this.center.z + this.radius * 1.8);
      this.dirLight.target.position.copy(this.center);
    }
    this.controls.target.copy(this.center);
    this.requestRender();
  }

  /**
   * Headless screenshot: re-renders the scene synchronously and captures the
   * canvas in the SAME task (works without preserveDrawingBuffer).
   */
  snapshot(mime = "image/jpeg", quality = 0.85): string {
    try {
      this.updateFloorVisibility();
      this.renderer.render(this.scene, this.camera);
      return this.renderer.domElement.toDataURL(mime, quality);
    } catch {
      return "";
    }
  }

  /**
   * Synchronous high-resolution PNG render capture. Temporarily hides floor grid helpers
   * when requested, scales renderer pixelRatio for crisp print/client presentations,
   * renders and reads back immediately, then restores previous viewport state.
   */
  captureCleanPng(opts: { scale?: number; hideGrid?: boolean } = {}): string {
    const prevRatio = this.renderer.getPixelRatio();
    const prevLightVis = this.gridLight.visible;
    const prevDarkVis = this.gridDark.visible;
    try {
      if (opts.hideGrid) {
        this.gridLight.visible = false;
        this.gridDark.visible = false;
      }
      const scale = Math.max(1, Math.min(2.5, opts.scale ?? 1.5));
      const targetRatio = Math.min(4, (this.pixelRatio || 1.5) * scale);
      if (targetRatio > prevRatio) {
        this.renderer.setPixelRatio(targetRatio);
      }
      this.renderer.render(this.scene, this.camera);
      return this.renderer.domElement.toDataURL("image/png");
    } catch {
      return "";
    } finally {
      this.gridLight.visible = prevLightVis;
      this.gridDark.visible = prevDarkVis;
      if (this.renderer.getPixelRatio() !== prevRatio) {
        this.renderer.setPixelRatio(prevRatio);
      }
      this.requestRender();
    }
  }


  /**
   * REAL render (not a viewport screenshot): 2560px PNG, PCFSoft shadows
   * at 4096, warm ceiling + window daylight, ACES tone mapping, clean
   * background, grid/labels/selection hidden, material env/reflection
   * boosted (glass, metal handles, oak grain already procedural).
   * Restores viewport/camera/state exactly; never fights wheel zoom.
   */
  async renderRealPng(opts: {
    view?: "current" | "iso";
    closedAssembled?: boolean;
    widthPx?: number;
    onProgress?: (pct: number, label: string) => void;
  } = {}): Promise<string> {
    const progress = opts.onProgress ?? (() => {});
    const tick = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
    progress(5, "Preparing render…");
    await tick();
    const prev = {
      w: this.lastW || this.container.clientWidth || 800,
      h: this.lastH || this.container.clientHeight || 500,
      ratio: this.renderer.getPixelRatio(),
      bg: this.scene.background,
      fog: this.scene.fog,
      exposure: this.renderer.toneMappingExposure,
      shadowType: this.renderer.shadowMap.type,
      shadowEnabled: this.renderer.shadowMap.enabled,
      gridL: this.gridLight.visible,
      gridD: this.gridDark.visible,
      sel: this.selectionGroup.visible,
      easyGrid: this.easyGridGroup.visible,
      camPos: this.camera.position.clone(),
      target: this.controls.target.clone(),
      doors: this.doorsOpen,
      drawers: this.drawersOpen,
      frontsHidden: this.frontsHiddenFlag,
      construction: this.constructionColorMode,
      xray: this.xrayEnabled,
      shadowOp: (this.contactShadow.material as THREE.MeshBasicMaterial).opacity,
      dirShadowSize: this.dirLight.shadow.mapSize.x,
    };
    const addedLights: THREE.Light[] = [];
    const matBackup: { mat: THREE.MeshStandardMaterial; rough: number; metal: number; env: number }[] = [];
    try {
      if (opts.closedAssembled) {
        this.setDoorsOpen(false);
        this.setDrawersOpen(false);
        if (this.frontsHiddenFlag) this.setFrontsHidden(false);
        this.easyGridGroup.visible = false;
        if (this.constructionColorMode) this.setConstructionColorMode(false);
        if (this.xrayEnabled) this.setXray({ enabled: false });
      }
      progress(25, "Lighting: warm ceiling + window daylight…");
      await tick();
      this.gridLight.visible = false;
      this.gridDark.visible = false;
      this.selectionGroup.visible = false;
      this.scene.background = new THREE.Color("#f2ede4");
      this.scene.fog = null;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.0;
      this.renderer.shadowMap.enabled = !this.isSoftwareGl;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.dirLight.shadow.mapSize.set(this.isSoftwareGl ? 1024 : 4096, this.isSoftwareGl ? 1024 : 4096);
      if (this.dirLight.shadow.map) { this.dirLight.shadow.map.dispose(); this.dirLight.shadow.map = null; }
      (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = 0.34;
      const c = this.center;
      const r = Math.max(1, this.radius);
      const ceiling = new THREE.PointLight("#ffd9a8", 5, 0, 1.8);
      ceiling.position.set(c.x, c.y + r * 1.7 + 1.2, c.z + r * 0.4);
      const windowLight = new THREE.DirectionalLight("#dfeaf2", 1.1);
      windowLight.position.set(c.x - r * 2.2, c.y + r * 1.4, c.z + r * 1.8);
      windowLight.target.position.copy(c);
      addedLights.push(ceiling, windowLight);
      this.scene.add(ceiling, windowLight, windowLight.target);
      // Material polish: env reflection up, glass clearer, handles metal.
      this.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          const sm = m as THREE.MeshStandardMaterial;
          if (!sm || !("roughness" in sm) || matBackup.some((b) => b.mat === sm)) continue;
          matBackup.push({ mat: sm, rough: sm.roughness, metal: sm.metalness, env: sm.envMapIntensity });
          sm.envMapIntensity = Math.max(sm.envMapIntensity || 1, 1.15);
          if (mesh.userData?.tag === "handle") { sm.metalness = 0.9; sm.roughness = 0.28; }
          if (sm.transparent && sm.opacity < 0.6) { sm.roughness = Math.min(sm.roughness, 0.12); sm.metalness = Math.max(sm.metalness, 0.1); }
        }
      });
      if (opts.view === "iso") {
        // Frame from real visible bounds (centre/radius may be stale after
        // layer isolation) so the render never comes out blank/inside.
        const bbox = modelBounds(this.builtWrap, { visibleOnly: true });
        const rc = bbox.isEmpty() ? c : bbox.getCenter(new THREE.Vector3());
        const size = bbox.isEmpty() ? new THREE.Vector3(r, r, r) : bbox.getSize(new THREE.Vector3());
        const rr = Math.max(size.x, size.y, size.z, 0.6) / 2;
        const dir = new THREE.Vector3(1.05, 0.62, 1.35).normalize();
        this.controls.target.copy(rc);
        this.camera.position.copy(rc.clone().addScaledVector(dir, rr * 3.4 + 0.8));
        this.camera.lookAt(rc);
      }
      progress(55, "Rendering 2560px…");
      await tick();
      const targetW = Math.max(1280, Math.min(3840, opts.widthPx ?? 2560));
      const aspect = prev.w / Math.max(1, prev.h);
      const targetH = Math.round(targetW / aspect);
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(targetW, targetH, false);
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.render(this.scene, this.camera);
      // Second pass after shadow map settles (soft contact shadows).
      this.renderer.render(this.scene, this.camera);
      // Capture NOW, same task as render (no preserveDrawingBuffer).
      const url = this.renderer.domElement.toDataURL("image/png");
      progress(90, "Finishing image…");
      progress(100, "Render ready");
      return url;
    } catch {
      return "";
    } finally {
      for (const l of addedLights) { this.scene.remove(l); l.dispose?.(); }
      for (const b of matBackup) { b.mat.roughness = b.rough; b.mat.metalness = b.metal; b.mat.envMapIntensity = b.env; }
      this.renderer.setPixelRatio(prev.ratio);
      this.renderer.setSize(prev.w, prev.h, false);
      this.camera.aspect = prev.w / Math.max(1, prev.h);
      this.camera.updateProjectionMatrix();
      this.scene.background = prev.bg;
      this.scene.fog = prev.fog;
      this.renderer.toneMappingExposure = prev.exposure;
      this.renderer.shadowMap.type = prev.shadowType;
      this.renderer.shadowMap.enabled = prev.shadowEnabled;
      this.dirLight.shadow.mapSize.set(prev.dirShadowSize, prev.dirShadowSize);
      if (this.dirLight.shadow.map) { this.dirLight.shadow.map.dispose(); this.dirLight.shadow.map = null; }
      this.gridLight.visible = prev.gridL;
      this.gridDark.visible = prev.gridD;
      this.selectionGroup.visible = prev.sel;
      this.easyGridGroup.visible = prev.easyGrid;
      (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = prev.shadowOp;
      this.camera.position.copy(prev.camPos);
      this.controls.target.copy(prev.target);
      this.controls.update();
      if (opts.closedAssembled) {
        this.setDoorsOpen(prev.doors);
        this.setDrawersOpen(prev.drawers);
        if (prev.frontsHidden) this.setFrontsHidden(true);
        if (prev.construction) this.setConstructionColorMode(true);
        if (prev.xray) this.setXray({ enabled: true });
      }
      this.requestRender();
    }
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.resizeTimer);
    clearTimeout(this.afterDrawTimer);
    if (this.explodeFitTimer) window.clearTimeout(this.explodeFitTimer);
    if (this.assemblyFitTimer) window.clearTimeout(this.assemblyFitTimer);
    this.io?.disconnect();
    this.ro.disconnect();
    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    this.renderer.domElement.removeEventListener("webglcontextlost", this.handleContextLost);
    this.renderer.domElement.removeEventListener("webglcontextrestored", this.handleContextRestored);
    this.clearXrayVisuals();
    this.clearConstructionColors();
    this.clearHideMdfDoors();
    this.clearEasyGridVisuals();
    this.hiddenFrontEntries = applyFrontsHidden([], false, this.hiddenFrontEntries);
    this.clearAssemblyBadges();
    this.clearExplodedLabels();
    this.built.forEach((b) => disposeObject(b.group));
    this.panelGroups.forEach((g) => disposeObject(g));
    this.panelGroups = [];
    this.roomGroup.children.forEach((c) => disposeObject(c));
    this.roomGroup.clear();
    this.selectionGroup.children.forEach((c) => disposeObject(c));
    this.selectionGroup.clear();
    disposeObject(this.contactShadow);
    this.envTex?.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

/* ---- room filler / display-decor rendering (arch, tile, appliances) ---- */

let tileTex: THREE.CanvasTexture | null = null;
/** Patterned-tile hint texture (drawing material B): cream ground with a
 *  terracotta diamond motif. A colour/pattern hint only — not a measured
 *  tile layout. */
function getTileTexture(): THREE.CanvasTexture {
  if (tileTex) return tileTex;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#e9ddc8";
  ctx.fillRect(0, 0, 256, 256);
  const cell = 64;
  for (let gy = 0; gy < 4; gy++) {
    for (let gx = 0; gx < 4; gx++) {
      const cx = gx * cell + cell / 2;
      const cy = gy * cell + cell / 2;
      ctx.strokeStyle = "rgba(146,84,52,0.85)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 24);
      ctx.lineTo(cx + 24, cy);
      ctx.lineTo(cx, cy + 24);
      ctx.lineTo(cx - 24, cy);
      ctx.closePath();
      ctx.stroke();
      ctx.fillStyle = (gx + gy) % 2 === 0 ? "#a8552f" : "#7d8a6a";
      ctx.beginPath();
      ctx.arc(cx, cy, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(146,84,52,0.55)";
      for (const [dx, dy] of [[-24, -24], [24, -24], [-24, 24], [24, 24]] as const) {
        ctx.beginPath();
        ctx.arc(cx + dx, cy + dy, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.strokeStyle = "rgba(120,96,70,0.5)";
  ctx.lineWidth = 2;
  for (let i = 0; i <= 4; i++) {
    ctx.beginPath();
    ctx.moveTo(i * cell, 0);
    ctx.lineTo(i * cell, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i * cell);
    ctx.lineTo(256, i * cell);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.userData.__shared = true;
  tileTex = tex;
  return tex;
}

/**
 * Material for a room filler strip. Honours the strip's own finish/decor:
 * oak finish (or decor "oak") renders warm oak with grain, white/FENIX
 * renders warm white, and display decor kinds (tile, dark appliance
 * glass, stone, gypsum, steel, glass) render as themselves. Previously
 * every MDF filler took the global MDF colour, so an oak arch frame /
 * oak band rendered the same colour as a white filler.
 */
function fillerMaterial(
  f: FillerStrip,
  S: Settings,
  isCategoryColor: boolean,
  arch: ReturnType<typeof getArchitecturalPalette>,
): THREE.Material {
  if (isCategoryColor && !f.displayOnly && !f.decor) {
    return new THREE.MeshStandardMaterial({ color: arch.filler3D, roughness: 0.55 });
  }
  const decor = f.decor ?? (f.finish === "oak" ? "oak" : f.finish === "white" ? "fenix" : undefined);
  const extruded = f.shape === "archPanel" || f.shape === "archFrame";
  // ExtrudeGeometry UVs are in shape millimetres; box UVs are 0..1.
  const repeatX = extruded ? 1 / 600 : Math.max(0.25, f.width / 600);
  const repeatY = extruded ? 1 / 600 : Math.max(0.25, f.height / 600);
  switch (decor) {
    case "oak":
      return new THREE.MeshStandardMaterial({
        map: getWoodTextureVariant(repeatX, repeatY, true),
        color: f.decorColor ?? "#a9743f",
        roughness: 0.62,
        metalness: 0.04,
      });
    case "fenix":
      return new THREE.MeshStandardMaterial({ color: f.decorColor ?? "#f4f1ea", roughness: 0.5, metalness: 0.02 });
    case "tile":
    case "tile-b": { // TILE_B decorative tile — patterned, never stone
      const map = getTileTexture().clone();
      map.needsUpdate = true;
      map.repeat.set(extruded ? 1 / 300 : Math.max(0.5, f.width / 300), extruded ? 1 / 300 : Math.max(0.5, f.height / 300));
      return new THREE.MeshStandardMaterial({ map, color: f.decorColor ?? "#ffffff", roughness: 0.35, metalness: 0.02 });
    }
    case "appliance":
      // Dark glass oven/microwave front (display decor only).
      return new THREE.MeshStandardMaterial({ color: f.decorColor ?? "#17191d", roughness: 0.16, metalness: 0.35 });
    case "steel":
      return new THREE.MeshStandardMaterial({ color: f.decorColor ?? "#c9ccd4", roughness: 0.3, metalness: 0.85 });
    case "stone":
    case "stone-a": // STONE_A worktop/splashback/arch shelves: pale warm stone
      return new THREE.MeshStandardMaterial({ color: f.decorColor ?? "#e8e2d6", roughness: 0.28, metalness: 0.08 });
    case "stone-b": // STONE_B second stone (unverified assignment): darker cool stone, distinct from STONE_A and TILE_B
      return new THREE.MeshStandardMaterial({ color: f.decorColor ?? "#8d8578", roughness: 0.38, metalness: 0.05 });
    case "gypsum":
      return new THREE.MeshStandardMaterial({ color: f.decorColor ?? "#efece6", roughness: 0.95, metalness: 0 });
    case "glass":
      return new THREE.MeshStandardMaterial({
        color: f.decorColor ?? "#b9cdd6",
        roughness: 0.08,
        metalness: 0.1,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      });
    default:
      return f.mat === "mdf"
        ? new THREE.MeshStandardMaterial({ color: f.decorColor ?? S.colorMdf, roughness: 0.6 })
        : new THREE.MeshStandardMaterial({ color: f.decorColor ?? plyMaterialById(S, f.matId ?? null).color, roughness: 0.72 });
  }
}

/**
 * Geometric arch decor: an extruded shape whose top is a true semicircular
 * arc (48 curve segments), not a flat image. "archPanel" is a solid
 * arched panel (tile back); "archFrame" is the arched surround ring
 * around an opening of archInnerWidthMm (oak frame). Radius is approx
 * from the drawing (inner width / 2, e.g. ~380mm for a ~760mm opening).
 * Geometry is centred so rotDeg rotates about the strip centre.
 */
function archDecorGeometry(f: FillerStrip): THREE.ExtrudeGeometry {
  const w = Math.max(40, f.width);
  const h = Math.max(40, f.height);
  const shape = new THREE.Shape();
  if (f.shape === "archFrame") {
    const rOut = w / 2;
    const centreY = h - rOut;
    shape.moveTo(0, 0);
    shape.lineTo(w, 0);
    shape.lineTo(w, centreY);
    shape.absarc(w / 2, centreY, rOut, 0, Math.PI, false);
    shape.lineTo(0, 0);
    const innerW = Math.max(40, Math.min(w - 20, f.archInnerWidthMm ?? w - 100));
    const rIn = Math.max(20, Math.min(innerW / 2, f.archRadiusMm ?? innerW / 2));
    const inset = (w - innerW) / 2;
    const hole = new THREE.Path();
    hole.moveTo(inset, 0);
    hole.lineTo(inset, centreY);
    hole.absarc(w / 2, centreY, rIn, Math.PI, 0, true);
    hole.lineTo(w - inset, 0);
    hole.lineTo(inset, 0);
    shape.holes.push(hole);
  } else {
    const r = Math.max(20, Math.min(w / 2, f.archRadiusMm ?? w / 2));
    const springY = h - r;
    shape.moveTo(0, 0);
    shape.lineTo(w, 0);
    shape.lineTo(w, springY);
    shape.absarc(w / 2, springY, r, 0, Math.PI, false);
    shape.lineTo(0, 0);
  }
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(2, f.depth),
    bevelEnabled: false,
    curveSegments: 48,
  });
  geo.translate(-w / 2, -h / 2, -Math.max(2, f.depth) / 2);
  return geo;
}

function buildRoom3D(
  room: RoomConfig,
  cabs: Cabinet[],
  S: Settings,
  root: THREE.Group,
  theme: "light" | "dark",
  floorMaterialOverride?: ShowroomFloorMaterial | null,
) {
  const grp = new THREE.Group();
  grp.scale.setScalar(0.001);
  const arch = getArchitecturalPalette(theme === "dark");
  const isCategoryColor = (room.roomColorMode ?? "category") === "category";
  const walls = room.walls ?? [];
  const wallXs = walls.flatMap((wall) => [wall.x1, wall.x2]);
  const wallZs = walls.flatMap((wall) => [wall.y1, wall.y2]);
  const minX = wallXs.length ? Math.min(0, ...wallXs) : 0;
  const minZ = wallZs.length ? Math.min(0, ...wallZs) : 0;
  const wallWidth = wallXs.length ? Math.max(...wallXs) - minX : 0;
  const wallDepth = wallZs.length ? Math.max(...wallZs) - minZ : 0;
  const floorWidth = wallWidth >= 500 ? wallWidth : 3600;
  const floorDepth = wallDepth >= 500 ? wallDepth : 3000;
  const floorMaxX = wallWidth >= 500 ? Math.max(...wallXs) : minX + floorWidth;
  const floorMaxZ = wallDepth >= 500 ? Math.max(...wallZs) : minZ + floorDepth;
  const resolvedFloor = floorMaterialOverride ?? room.showroomFloor ?? null;
  const closedPoly = detectClosedRoomLoop(walls);
  let floorMap: THREE.CanvasTexture | null = null;
  if (resolvedFloor) {
    floorMap = createShowroomFloorBaseTexture(resolvedFloor).clone();
    if (closedPoly && closedPoly.length >= 3) floorMap.repeat.set(1 / 1200, 1 / 1200);
    else floorMap.repeat.set(Math.max(1, floorWidth / 1200), Math.max(1, floorDepth / 1200));
    floorMap.needsUpdate = true;
  }
  const floorMat = new THREE.MeshStandardMaterial({
    color: resolvedFloor ? "#ffffff" : arch.floor3D,
    map: floorMap,
    roughness: resolvedFloor ? SHOWROOM_FLOOR_ROUGHNESS[resolvedFloor].roughness : 0.92,
    metalness: resolvedFloor ? SHOWROOM_FLOOR_ROUGHNESS[resolvedFloor].metalness : 0.02,
  });

  if (closedPoly && closedPoly.length >= 3) {
    const shape = new THREE.Shape(closedPoly.map((p) => new THREE.Vector2(p.x, -p.y)));
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 8, bevelEnabled: false });
    const floorPoly = new THREE.Mesh(geo, floorMat);
    floorPoly.rotation.x = -Math.PI / 2;
    floorPoly.position.y = -8;
    floorPoly.receiveShadow = true;
    grp.add(floorPoly);
  } else {
    const floor = new THREE.Mesh(new THREE.BoxGeometry(floorWidth, 8, floorDepth), floorMat);
    floor.position.set((minX + floorMaxX) / 2, -4, (minZ + floorMaxZ) / 2);
    floor.receiveShadow = true;
    grp.add(floor);
  }

  if (room.showWallsIn3D) {
    const wallMat = new THREE.MeshStandardMaterial({
      color: arch.wall3D,
      roughness: 0.85,
      metalness: 0.03,
      transparent: true,
      opacity: 0.62,
    });
    const wallCapMat = new THREE.MeshStandardMaterial({
      color: arch.wallCap3D,
      roughness: 0.55,
      metalness: 0.1,
    });
    const doorFrameMat = new THREE.MeshStandardMaterial({
      color: arch.door3DFrame,
      roughness: 0.52,
      metalness: 0.1,
    });
    const winFrameMat = new THREE.MeshStandardMaterial({
      color: arch.window3DFrame,
      roughness: 0.45,
      metalness: 0.18,
    });
    const archFrameMat = new THREE.MeshStandardMaterial({
      color: arch.archway3DFrame,
      roughness: 0.5,
      metalness: 0.1,
    });
    const doorLeafMat = new THREE.MeshStandardMaterial({
      color: arch.door3DLeaf,
      roughness: 0.62,
      metalness: 0.05,
    });
    const winGlassMat = new THREE.MeshStandardMaterial({
      color: arch.window3DGlass,
      roughness: 0.08,
      metalness: 0.12,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });

    const openings = room.openings ?? [];
    for (const w of walls) {
      const { nx, ny, len } = wallUnitAndNormal(w, walls);
      if (len < 20) continue;

      const wallGrp = new THREE.Group();
      const outward = w.thickness / 2 + 2;
      wallGrp.position.set(w.x1 - nx * outward, 0, w.y1 - ny * outward);
      wallGrp.rotation.y = -Math.atan2(w.y2 - w.y1, w.x2 - w.x1);
      wallGrp.userData = { wallId: w.id };

      // Crisp wall top coping accent strip
      const coping = new THREE.Mesh(new THREE.BoxGeometry(len, 14, w.thickness + 6), wallCapMat);
      coping.position.set(len / 2, w.height + 7, 0);
      coping.userData = { wallId: w.id };
      wallGrp.add(coping);

      const wallOpenings = openings
        .filter((op) => op.wallId === w.id)
        .map((op) => ({
          ...op,
          start: Math.max(0, Math.min(len - 40, op.offsetMm)),
          end: Math.max(40, Math.min(len, op.offsetMm + op.widthMm)),
        }))
        .sort((a, b) => a.start - b.start);

      const addWallSeg = (xStart: number, xEnd: number, yBot: number, yTop: number) => {
        const segW = xEnd - xStart;
        const segH = yTop - yBot;
        if (segW < 5 || segH < 5) return;
        const m = new THREE.Mesh(new THREE.BoxGeometry(segW, segH, w.thickness), wallMat);
        m.position.set(xStart + segW / 2, yBot + segH / 2, 0);
        m.receiveShadow = true;
        m.userData = { wallId: w.id };
        wallGrp.add(m);
      };

      let cursor = 0;
      for (const op of wallOpenings) {
        if (op.start > cursor) addWallSeg(cursor, op.start, 0, w.height);
        const opW = Math.max(40, op.end - op.start);
        const opTop = Math.min(w.height, op.sillMm + op.heightMm);
        if (op.sillMm > 5) addWallSeg(op.start, op.end, 0, op.sillMm);
        if (opTop < w.height - 5) addWallSeg(op.start, op.end, opTop, w.height);

        const opGrp = new THREE.Group();
        opGrp.position.set(op.start + opW / 2, op.sillMm, 0);
        opGrp.userData = { wallId: w.id, openingId: op.id };

        const frameMat = op.kind === "window" ? winFrameMat : op.kind === "archway" ? archFrameMat : doorFrameMat;

        // Architectural jambs + header frame
        const jambT = 36;
        const jDepth = w.thickness + 16;
        const leftJamb = new THREE.Mesh(new THREE.BoxGeometry(jambT, op.heightMm, jDepth), frameMat);
        leftJamb.position.set(-opW / 2 + jambT / 2, op.heightMm / 2, 0);
        leftJamb.userData = { wallId: w.id, openingId: op.id };
        const rightJamb = new THREE.Mesh(new THREE.BoxGeometry(jambT, op.heightMm, jDepth), frameMat);
        rightJamb.position.set(opW / 2 - jambT / 2, op.heightMm / 2, 0);
        rightJamb.userData = { wallId: w.id, openingId: op.id };
        const topHead = new THREE.Mesh(new THREE.BoxGeometry(opW, jambT, jDepth), frameMat);
        topHead.position.set(0, op.heightMm - jambT / 2, 0);
        topHead.userData = { wallId: w.id, openingId: op.id };
        opGrp.add(leftJamb, rightJamb, topHead);

        if (op.kind === "window") {
          const sill = new THREE.Mesh(new THREE.BoxGeometry(opW + 40, 32, w.thickness + 36), frameMat);
          sill.position.set(0, 16, 0);
          sill.userData = { wallId: w.id, openingId: op.id };
          const pane = new THREE.Mesh(new THREE.BoxGeometry(Math.max(40, opW - jambT * 2), Math.max(40, op.heightMm - jambT * 2), 18), winGlassMat);
          pane.position.set(0, op.heightMm / 2, 0);
          pane.userData = { wallId: w.id, openingId: op.id };
          const mullion = new THREE.Mesh(new THREE.BoxGeometry(24, Math.max(40, op.heightMm - jambT * 2), 28), frameMat);
          mullion.position.set(0, op.heightMm / 2, 0);
          mullion.userData = { wallId: w.id, openingId: op.id };
          opGrp.add(sill, pane, mullion);
        } else if (op.kind === "door") {
          const leafW = Math.max(60, opW - jambT * 2);
          const leafH = Math.max(120, op.heightMm - jambT);
          const swingLeft = op.swing !== "right";
          const inwardSign = op.openInward !== false ? 1 : -1;
          const hingePivot = new THREE.Group();
          hingePivot.position.set(swingLeft ? -leafW / 2 : leafW / 2, 0, outward * inwardSign);
          hingePivot.rotation.y = (swingLeft ? 1 : -1) * inwardSign * 0.42;
          const leaf = new THREE.Mesh(new THREE.BoxGeometry(leafW, leafH, 42), doorLeafMat);
          leaf.position.set(swingLeft ? leafW / 2 : -leafW / 2, leafH / 2, 0);
          leaf.castShadow = true;
          leaf.userData = { wallId: w.id, openingId: op.id };
          hingePivot.add(leaf);
          opGrp.add(hingePivot);
        }

        wallGrp.add(opGrp);
        cursor = op.end;
      }
      if (cursor < len) addWallSeg(cursor, len, 0, w.height);

      grp.add(wallGrp);
    }
  }

  for (const f of room.fillers ?? []) {
    const mat = fillerMaterial(f, S, isCategoryColor, arch);
    const isArch = f.shape === "archPanel" || f.shape === "archFrame";
    const fm = new THREE.Mesh(
      isArch ? archDecorGeometry(f) : new THREE.BoxGeometry(f.width, f.height, f.depth),
      mat,
    );
    fm.position.set(f.x + f.width / 2, f.y + f.height / 2, f.z + f.depth / 2);
    if (f.rotDeg) fm.rotation.y = THREE.MathUtils.degToRad(f.rotDeg);
    fm.castShadow = true;
    fm.receiveShadow = true;
    fm.userData = { fillerId: f.id, displayOnly: !!f.displayOnly, decor: f.decor };
    grp.add(fm);
  }

  if (room.showCountertopIn3D && room.countertop.enabled) {
    const slabs = computeAutoCountertopRuns(cabs, room);
    const edgeProfile = room.countertop.edgeProfile ?? "eased";
    const isTimber = /oak|walnut|timber|wood|teak/i.test(room.countertop.materialName ?? "");
    const ctMat = new THREE.MeshStandardMaterial({
      color: room.countertop.color || "#cbd5e1",
      roughness: isTimber ? 0.56 : 0.28,
      metalness: isTimber ? 0.04 : 0.1,
    });
    const sinkCutMat = new THREE.MeshBasicMaterial({ color: "#06b6d4", transparent: true, opacity: 0.68 });
    const hobCutMat = new THREE.MeshBasicMaterial({ color: "#f97316", transparent: true, opacity: 0.68 });
    for (const slab of slabs) {
      const top = new THREE.Mesh(new THREE.BoxGeometry(slab.width, slab.thickness, slab.depth), ctMat);
      top.position.set(slab.x + slab.width / 2, slab.y + slab.thickness / 2, slab.z + slab.depth / 2);
      top.castShadow = true;
      top.receiveShadow = true;
      grp.add(top);

      if (edgeProfile === "beveled" || edgeProfile === "bullnose") {
        const lipH = edgeProfile === "bullnose" ? Math.max(8, slab.thickness * 0.45) : 6;
        const lipD = 6;
        const lip = new THREE.Mesh(new THREE.BoxGeometry(slab.width, lipH, lipD), ctMat);
        lip.position.set(slab.x + slab.width / 2, slab.y + slab.thickness - lipH / 2, slab.z + slab.depth + lipD / 2 - 2);
        lip.castShadow = true;
        grp.add(lip);
      } else if (edgeProfile === "waterfall" && slab.y > 0) {
        const legH = slab.y;
        const legT = slab.thickness;
        const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(legT, legH, slab.depth), ctMat);
        leftLeg.position.set(slab.x + legT / 2, legH / 2, slab.z + slab.depth / 2);
        leftLeg.castShadow = true;
        leftLeg.receiveShadow = true;
        grp.add(leftLeg);

        const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(legT, legH, slab.depth), ctMat);
        rightLeg.position.set(slab.x + slab.width - legT / 2, legH / 2, slab.z + slab.depth / 2);
        rightLeg.castShadow = true;
        rightLeg.receiveShadow = true;
        grp.add(rightLeg);
      }

      if (slab.backsplashH > 0) {
        // Splashback belongs on the slab edge against a wall — not always
        // the min-z edge (that put it on the FRONT edge of a back-wall run
        // and on the stool side of an island). Pick the slab edge closest
        // to an axis-aligned wall line; a slab near no wall (island) gets
        // no splashback. With no walls at all, keep the legacy min-z edge.
        const bsY = slab.y + slab.thickness + slab.backsplashH / 2;
        let best: { dist: number; edge: "zMin" | "zMax" | "xMin" | "xMax" } | null = null;
        for (const w of walls) {
          if (Math.abs(w.y1 - w.y2) < 1) {
            // Horizontal wall (constant z = w.y1), spanning x w.x1..w.x2.
            const lo = Math.min(w.x1, w.x2);
            const hi = Math.max(w.x1, w.x2);
            if (slab.x + slab.width < lo || slab.x > hi) continue;
            for (const [edge, z] of [["zMin", slab.z], ["zMax", slab.z + slab.depth]] as const) {
              const dist = Math.abs(z - w.y1);
              if (!best || dist < best.dist) best = { dist, edge };
            }
          } else if (Math.abs(w.x1 - w.x2) < 1) {
            // Vertical wall (constant x = w.x1), spanning z w.y1..w.y2.
            const lo = Math.min(w.y1, w.y2);
            const hi = Math.max(w.y1, w.y2);
            if (slab.z + slab.depth < lo || slab.z > hi) continue;
            for (const [edge, x] of [["xMin", slab.x], ["xMax", slab.x + slab.width]] as const) {
              const dist = Math.abs(x - w.x1);
              if (!best || dist < best.dist) best = { dist, edge };
            }
          }
        }
        const edge = walls.length === 0 ? "zMin" : best && best.dist <= 300 ? best.edge : null;
        if (edge === "zMin" || edge === "zMax") {
          const bs = new THREE.Mesh(new THREE.BoxGeometry(slab.width, slab.backsplashH, 18), ctMat);
          bs.position.set(
            slab.x + slab.width / 2,
            bsY,
            edge === "zMin" ? slab.z + 9 : slab.z + slab.depth - 9,
          );
          grp.add(bs);
        } else if (edge === "xMin" || edge === "xMax") {
          const bs = new THREE.Mesh(new THREE.BoxGeometry(18, slab.backsplashH, slab.depth), ctMat);
          bs.position.set(
            edge === "xMin" ? slab.x + 9 : slab.x + slab.width - 9,
            bsY,
            slab.z + slab.depth / 2,
          );
          grp.add(bs);
        }
      }

      for (const co of slab.cutouts) {
        const isSink = `${co.id} ${co.label ?? ""}`.toLowerCase().includes("sink");
        const cm = new THREE.Mesh(new THREE.BoxGeometry(co.width, 4, co.depth), isSink ? sinkCutMat : hobCutMat);
        cm.position.set(slab.x + co.x + co.width / 2, slab.y + slab.thickness + 2, slab.z + co.z + co.depth / 2);
        grp.add(cm);
      }
    }
  }

  root.add(grp);
}

function disposeObject(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) {
      mat.forEach((item) => {
        if (!item.userData?.__shared) item.dispose();
      });
    } else if (mat && !mat.userData?.__shared) {
      const spriteMap = (mat as THREE.SpriteMaterial).map;
      if (spriteMap && !spriteMap.userData?.__shared) spriteMap.dispose();
      mat.dispose();
    }
  });
}
