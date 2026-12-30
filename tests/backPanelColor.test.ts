import * as THREE from "three";
import { DEFAULT_SETTINGS, makeCabinet, mkDoor } from "../src/lib/defaults";
import { BACK_PANEL_COLOR, CONSTRUCTION_COLORS, constructionRoleColor, resolveCabinetConstructionRoles } from "../src/lib/constructionViz";
import { resolvePanelAppearance } from "../src/lib/colorResolve";
import { buildCabinetGroup, isBackPanelMesh, makeBackPanelMaterial, resolveBackPanelColor } from "../src/three/scene";
import type { Cabinet, Settings } from "../src/types";

/* Node has no DOM — scene.ts bakes textures on a 2D canvas. */
(globalThis as any).document = {
  createElement: () => {
    const ctx = {
      font: "", fillStyle: "", strokeStyle: "", lineWidth: 1, textAlign: "", textBaseline: "",
      createLinearGradient: () => ({ addColorStop: () => {} }),
      fillRect: () => {}, clearRect: () => {}, fill: () => {}, beginPath: () => {},
      moveTo: () => {}, lineTo: () => {}, stroke: () => {}, ellipse: () => {}, arc: () => {},
      rect: () => {}, roundRect: () => {}, fillText: () => {}, strokeText: () => {},
      measureText: (t: string) => ({ width: (t || "").length * 30 }),
    };
    return { width: 0, height: 0, style: {}, getContext: () => ctx };
  },
};

let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  if (ok) console.log("  PASS  " + label);
  else { failures++; console.log("  FAIL  " + label + (detail ? " — " + detail : "")); }
};
const hexOf = (m: THREE.Material) =>
  "#" + ((m as THREE.MeshStandardMaterial).color?.getHexString() ?? "");

function doorCabinet(mut?: (c: Cabinet) => void, S: Settings = { ...DEFAULT_SETTINGS }) {
  const c = makeCabinet("doorBase", 600, 870, 576, "BackColour");
  c.hasFronts = true;
  c.hasToeKick = true;
  c.kickHeight = 100;
  c.isKitchen = true;
  c.rows = [{ id: "r1", h: 770, columns: [{ id: "c1", width: 0, shelves: 2, drawers: [], door: mkDoor("double") } as any] }];
  mut?.(c);
  return buildCabinetGroup(c, S);
}
const meshes = (root: THREE.Object3D) => {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh); });
  return out;
};

/* Colour resolution: legacy migrated, custom respected, default distinct */
check("default colorBack is the teal-grey", DEFAULT_SETTINGS.colorBack === BACK_PANEL_COLOR, DEFAULT_SETTINGS.colorBack);
check("legacy brown migrated on display", resolveBackPanelColor("#9a8268") === BACK_PANEL_COLOR);
check("empty falls back to teal-grey", resolveBackPanelColor("") === BACK_PANEL_COLOR && resolveBackPanelColor(undefined) === BACK_PANEL_COLOR);
check("custom back colour respected", resolveBackPanelColor("#123456") === "#123456");
check("back colour differs from carcass/front/kick defaults",
  ![DEFAULT_SETTINGS.colorPlywood, DEFAULT_SETTINGS.colorMdf, DEFAULT_SETTINGS.colorKick].includes(BACK_PANEL_COLOR as any));
check("construction back = same teal-grey, distinct from inner/front/overpass",
  CONSTRUCTION_COLORS.back === BACK_PANEL_COLOR &&
  CONSTRUCTION_COLORS.back !== CONSTRUCTION_COLORS.inner &&
  CONSTRUCTION_COLORS.back !== CONSTRUCTION_COLORS.front &&
  CONSTRUCTION_COLORS.back !== CONSTRUCTION_COLORS.overpass);
check("legend label", constructionRoleColor("back").label === "Back panel 5mm");

/* Material assignment on a real built cabinet */
{
  const b = doorCabinet();
  const backs = meshes(b.group).filter(isBackPanelMesh);
  check("back panel mesh exists", backs.length >= 1, `${backs.length}`);
  check("back mesh material is teal-grey back material",
    backs.every((m) => hexOf(m.material as THREE.Material) === BACK_PANEL_COLOR &&
      (m.material as THREE.MeshStandardMaterial).userData.isBackPanelMaterial === true),
    backs.map((m) => hexOf(m.material as THREE.Material)).join(","));
  const carcass = meshes(b.group).filter((m) => m.userData.tag === "carcass");
  check("carcass is not back colour", carcass.length > 0 && carcass.every((m) => hexOf(m.material as THREE.Material) !== BACK_PANEL_COLOR));
  const doors = meshes(b.group).filter((m) => m.userData.tag === "door");
  check("doors are not back colour", doors.length > 0 && doors.every((m) => hexOf(m.material as THREE.Material) !== BACK_PANEL_COLOR));
}

/* Legacy settings + finish colour + plywood back: back still distinct */
{
  const legacy: Settings = { ...DEFAULT_SETTINGS, colorBack: "#9a8268" };
  const b = doorCabinet((c) => { c.roomFinishColor = "#a9743f"; }, legacy);
  const backs = meshes(b.group).filter(isBackPanelMesh);
  check("legacy settings + oak finish: back still teal-grey",
    backs.length >= 1 && backs.every((m) => hexOf(m.material as THREE.Material) === BACK_PANEL_COLOR));
}
{
  const b = doorCabinet((c) => { c.backMaterial = "plywood" as any; });
  const backs = meshes(b.group).filter(isBackPanelMesh);
  check("plywood back still gets distinct display colour",
    backs.length >= 1 && backs.every((m) => hexOf(m.material as THREE.Material) === BACK_PANEL_COLOR));
}

/* Drawer bottom/back keep drawer-box colour, not cabinet-back colour */
{
  const c = makeCabinet("base", 600, 870, 576, "DrawersBack");
  c.hasFronts = true;
  c.isKitchen = true;
  c.rows = [{ id: "r1", h: 770, columns: [{ id: "c1", width: 0, shelves: 0, door: null, drawers: [
    { id: "d1", hidden: false, frontHeight: 385, slideDepthCm: 50, frontMdf: true },
  ] } as any] }];
  const b = buildCabinetGroup(c, { ...DEFAULT_SETTINGS });
  const drawerMeshes = meshes(b.group).filter((m) => m.userData.tag === "drawer");
  check("drawer box parts exist and none uses back material",
    drawerMeshes.length > 2 &&
    drawerMeshes.every((m) => !(m.material as THREE.MeshStandardMaterial).userData.isBackPanelMaterial));
  check("drawer parts are not back-panel meshes", drawerMeshes.every((m) => !isBackPanelMesh(m)));
}

/* Niche back is decorative MDF, not the 5mm back */
{
  const b = doorCabinet((c) => {
    (c.rows[0].columns[0] as any).mdfBack = true;
    (c.rows[0].columns[0] as any).mdfBackThk = 19;
  });
  const niche = meshes(b.group).filter((m) => m.userData.panelKey === "niche-back");
  check("niche back tagged separately", niche.length >= 1, `${niche.length}`);
  check("niche back is not a back-panel mesh / material",
    niche.every((m) => !isBackPanelMesh(m) &&
      !(m.material as THREE.MeshStandardMaterial).userData.isBackPanelMaterial));
  const roles = resolveCabinetConstructionRoles(
    (() => { const c = makeCabinet("doorBase", 600, 870, 576, "x"); return c; })(),
    { ...DEFAULT_SETTINGS },
  );
  check("construction role: niche-back = other, back = back",
    roles.roleOfPanel("niche-back") === "other" && roles.roleOfPanel("back") === "back" &&
    roles.roleOfPanel("back:div1") === "back");
}

/* colorResolve back role + material factory */
{
  const cab = makeCabinet("doorBase", 600, 870, 576, "x");
  const legacy: Settings = { ...DEFAULT_SETTINGS, colorBack: "#9a8268" };
  check("resolvePanelAppearance back migrates legacy",
    resolvePanelAppearance(cab, legacy, "back", "back").color === BACK_PANEL_COLOR);
  const mat = makeBackPanelMaterial(legacy);
  check("makeBackPanelMaterial teal-grey + flagged",
    hexOf(mat) === BACK_PANEL_COLOR && mat.userData.isBackPanelMaterial === true);
}

if (failures) { console.log(`\n${failures} FAILURES`); process.exit(1); }
console.log("\nALL PASS");
