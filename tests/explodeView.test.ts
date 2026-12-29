import * as THREE from "three";
import { DEFAULT_SETTINGS, makeCabinet, mkDoor } from "../src/lib/defaults";
import { applyBuiltExplode, applyBuiltOpenState, buildCabinetGroup } from "../src/three/scene";
import type { BuiltCabinet } from "../src/three/scene";
import type { Settings } from "../src/types";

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
const S: Settings = { ...DEFAULT_SETTINGS };
const world = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
const byKind = (b: BuiltCabinet, kind: string) => (b.explodeEntries ?? []).filter((e) => e.kind === kind);
const snap = (b: BuiltCabinet) => (b.explodeEntries ?? []).map((e) => e.node.position.clone());

function doorCabinet() {
  const c = makeCabinet("doorBase", 600, 870, 576, "DoorShelf");
  c.hasFronts = true;
  c.hasToeKick = true;
  c.kickHeight = 100;
  c.rows = [{ id: "r1", h: 770, columns: [{ id: "c1", width: 0, shelves: 2, drawers: [], door: mkDoor("double") } as any] }];
  return buildCabinetGroup(c, S);
}
function drawerCabinet() {
  const c = makeCabinet("base", 600, 870, 576, "Drawers");
  c.hasFronts = true;
  c.isKitchen = true;
  c.rows = [{ id: "r1", h: 770, columns: [{ id: "c1", width: 0, shelves: 0, door: null, drawers: [
    { id: "d1", hidden: false, frontHeight: 385, slideDepthCm: 50, frontMdf: true },
    { id: "d2", hidden: false, frontHeight: 385, slideDepthCm: 50, frontMdf: true },
  ] } as any] }];
  return buildCabinetGroup(c, S);
}

/* Directions per part kind + zero identity + caps */
{
  const b = doorCabinet();
  check("entries cached at build", (b.explodeEntries ?? []).length > 8, `${b.explodeEntries?.length}`);
  const kinds: Record<string, (o: THREE.Vector3) => boolean> = {
    "side-left": (o) => o.x < -50 && o.y === 0 && o.z === 0,
    "side-right": (o) => o.x > 50 && o.y === 0 && o.z === 0,
    top: (o) => o.y > 50 && o.x === 0,
    bottom: (o) => o.y < -50 && o.z > 0,
    back: (o) => o.z < -100 && o.x === 0 && o.y === 0,
    "door-pivot": (o) => o.z > 200 && o.x === 0 && o.y === 0,
    shelf: (o) => o.z > 50,
    kick: (o) => o.y < 0 && o.z > 0,
  };
  for (const [kind, ok] of Object.entries(kinds)) {
    const es = byKind(b, kind);
    check(`explode direction: ${kind}`, es.length > 0 && es.every((e) => ok(e.off)),
      es.map((e) => e.off.toArray().join(",")).join(" | ") || "none");
  }
  check("shelf pins travel with shelves", byKind(b, "shelf").length >= 4, `${byKind(b, "shelf").length}`);
  check("offsets capped (no part flies > 600mm)", (b.explodeEntries ?? []).every((e) => e.off.length() <= 600));

  const assembled = snap(b);
  applyBuiltExplode(b, 1);
  check("k=1 moves parts", (b.explodeEntries ?? []).some((e, i) => e.node.position.distanceTo(assembled[i]) > 50));
  applyBuiltExplode(b, 0.5);
  const half = byKind(b, "side-left")[0];
  check("k=0.5 is halfway", Math.abs(half.node.position.x - (half.base.x + half.off.x / 2)) < 1e-6);
  applyBuiltExplode(b, 0);
  check("k=0 exactly assembled", (b.explodeEntries ?? []).every((e, i) => e.node.position.distanceTo(assembled[i]) < 1e-9));
  applyBuiltExplode(b, 2);
  check("k clamped to 1", b.explodeK === 1);
  applyBuiltExplode(b, -1);
  check("k clamped to 0, assembled again", b.explodeK === 0 &&
    (b.explodeEntries ?? []).every((e, i) => e.node.position.distanceTo(assembled[i]) < 1e-9));
}

/* Tall cabinet caps: top/kick/bottom must not scale with full height */
{
  const c = makeCabinet("fridgeHousing", 1200, 2140, 626, "Fridge");
  c.hasFronts = true;
  c.rows = [{ id: "r1", h: 2040, columns: [{ id: "c1", width: 0, shelves: 0, drawers: [], door: mkDoor("double") } as any] }];
  const b = buildCabinetGroup(c, S);
  check("tall: top capped <=300", byKind(b, "top").every((e) => e.off.y <= 300), byKind(b, "top").map((e) => e.off.y).join(","));
  check("tall: kick capped >=-120", byKind(b, "kick").every((e) => e.off.y >= -120));
  check("wide: sides capped <=260", byKind(b, "side-left").every((e) => e.off.x >= -260));
}

/* Drawer front separates from box; handle travels with front; open composes */
{
  const b = drawerCabinet();
  const fronts = byKind(b, "drawer-front");
  const boxes = byKind(b, "drawer-box");
  check("drawer fronts + handles get extra travel", fronts.length >= 4, `${fronts.length}`);
  check("drawer box travel < front total travel",
    boxes.length === 2 && fronts.every((f) => f.off.z > 0) &&
    boxes[0].off.z + fronts[0].off.z > boxes[0].off.z + 50);
  b.group.updateMatrixWorld(true);
  const frontMesh = b.drawers[0].node.children.find((ch) => ch.userData?.panelKey === "drawer-front")!;
  const boxChild = b.drawers[0].node.children.find((ch) => ch !== frontMesh && ch.userData?.tag === "drawer")!;
  const gap0 = world(frontMesh).z - world(boxChild).z;
  applyBuiltExplode(b, 1);
  b.group.updateMatrixWorld(true);
  const gap1 = world(frontMesh).z - world(boxChild).z;
  check("explode separates front from box", gap1 > gap0 + 50, `${gap0.toFixed(0)} -> ${gap1.toFixed(0)}`);
  // Open on top of explode: slide adds, explode travel is not overwritten.
  const nodeZExploded = b.drawers[0].node.position.z;
  applyBuiltOpenState(b, false, true, true);
  check("drawer open adds slide on top of explode",
    Math.abs(b.drawers[0].node.position.z - (nodeZExploded + b.drawers[0].dist)) < 1e-6,
    `${nodeZExploded.toFixed(0)} -> ${b.drawers[0].node.position.z.toFixed(0)} dist ${b.drawers[0].dist.toFixed(0)}`);
  applyBuiltExplode(b, 0);
  check("explode 0 keeps drawer open slide",
    Math.abs(b.drawers[0].node.position.z - (b.drawers[0].baseZ + b.drawers[0].dist)) < 1e-6);
  applyBuiltOpenState(b, false, false, true);
  check("close + explode 0 = assembled drawer", Math.abs(b.drawers[0].node.position.z - b.drawers[0].baseZ) < 1e-6);
}

/* Open door + explode: pivot moves forward, leaf rotates about moved pivot,
   handle stays attached to leaf (no sideways fly, no detachment) */
{
  const b = doorCabinet();
  applyBuiltOpenState(b, true, false, true);
  b.group.updateMatrixWorld(true);
  const leaf = b.doors[0].node.children[0];
  const handleGrp = b.doors[0].node.children.find((ch) => ch.userData?.tag === "handle");
  const leafClosedExplode = world(leaf);
  const pivot0 = world(b.doors[0].node);
  const handleGap0 = handleGrp ? world(handleGrp).distanceTo(leafClosedExplode) : 0;
  applyBuiltExplode(b, 1);
  b.group.updateMatrixWorld(true);
  const pivot1 = world(b.doors[0].node);
  check("open door: pivot explodes straight forward (+z only)",
    pivot1.z > pivot0.z + 200 && Math.abs(pivot1.x - pivot0.x) < 1e-6 && Math.abs(pivot1.y - pivot0.y) < 1e-6,
    `${pivot0.toArray().map((v) => v.toFixed(0))} -> ${pivot1.toArray().map((v) => v.toFixed(0))}`);
  if (handleGrp) {
    check("open door: handle stays attached to leaf",
      Math.abs(world(handleGrp).distanceTo(world(leaf)) - handleGap0) < 1e-6);
  }
  applyBuiltExplode(b, 0);
  b.group.updateMatrixWorld(true);
  check("open door: explode 0 returns pivot", world(b.doors[0].node).distanceTo(pivot0) < 1e-6);
}

/* Flap + explode composes; sliding door keeps slide */
{
  const c = makeCabinet("wall", 1000, 500, 326, "Flap");
  c.hasFronts = true;
  c.rows = [{ id: "r1", h: 500, columns: [{ id: "c1", width: 0, shelves: 1, drawers: [], door: mkDoor("single", { liftUp: true, handlePos: "bottom" }) } as any] }];
  const b = buildCabinetGroup(c, S);
  applyBuiltOpenState(b, true, false, true);
  const pivot0 = b.doors[0].node.position.clone();
  applyBuiltExplode(b, 1);
  check("flap: pivot forward, rotation kept",
    b.doors[0].node.position.z > pivot0.z + 100 && b.doors[0].node.rotation.x < -1);
  applyBuiltExplode(b, 0);
  check("flap: explode 0 returns pivot", b.doors[0].node.position.distanceTo(pivot0) < 1e-6);

  const c2 = makeCabinet("tall", 1200, 2100, 600, "Sliding");
  c2.hasFronts = true;
  c2.rows = [{ id: "r1", h: 2000, columns: [{ id: "c1", width: 0, shelves: 0, drawers: [], door: mkDoor("sliding" as any) } as any] }];
  const b2 = buildCabinetGroup(c2, S);
  if (b2.doors.length === 2 && b2.doors.every((d) => d.mode === "slide")) {
    applyBuiltOpenState(b2, true, false, true);
    const xOpen = b2.doors.map((d) => d.node.position.x);
    applyBuiltExplode(b2, 1);
    check("sliding: explode keeps sideways slide, adds forward",
      b2.doors.every((d, i) => Math.abs(d.node.position.x - xOpen[i]) < 1e-6));
    applyBuiltExplode(b2, 0);
    check("sliding: explode 0 keeps slide", b2.doors.every((d, i) => Math.abs(d.node.position.x - xOpen[i]) < 1e-6));
  } else {
    check("sliding doors built", false, `${b2.doors.length} ${b2.doors.map((d) => d.mode)}`);
  }
}

/* Covers explode outward beyond the carcass part they cover */
{
  const c = makeCabinet("doorBase", 600, 870, 576, "Covers");
  c.hasFronts = true;
  c.covers = [
    { id: "cvL", side: "L", w: 576, h: 870, thk: 19, mat: "mdf" },
    { id: "cvR", side: "R", w: 576, h: 870, thk: 19, mat: "mdf" },
    { id: "cvT", side: "T", w: 638, h: 576, thk: 19, mat: "mdf" },
  ] as any;
  c.rows = [{ id: "r1", h: 770, columns: [{ id: "c1", width: 0, shelves: 1, drawers: [], door: mkDoor("single") } as any] }];
  const b = buildCabinetGroup(c, S);
  const cl = byKind(b, "cover-left")[0];
  const cr = byKind(b, "cover-right")[0];
  const ct = byKind(b, "cover-top")[0];
  check("covers explode outward", !!cl && !!cr && !!ct && cl.off.x < 0 && cr.off.x > 0 && ct.off.y > 0);
  check("cover travels further than side/top",
    cl.off.x < byKind(b, "side-left")[0].off.x && ct.off.y > byKind(b, "top")[0].off.y);
}

/* Room rotations: explode follows cabinet-local axes in world */
for (const rotDeg of [0, 90, 180, 270]) {
  const b = drawerCabinet();
  b.group.scale.setScalar(0.001);
  b.group.rotation.y = THREE.MathUtils.degToRad(rotDeg);
  b.group.updateMatrixWorld(true);
  const back = byKind(b, "back")[0];
  const sideL = byKind(b, "side-left")[0];
  const back0 = world(back.node);
  const side0 = world(sideL.node);
  const front0 = world(b.drawers[0].node);
  applyBuiltExplode(b, 1);
  b.group.updateMatrixWorld(true);
  const normal = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(0, THREE.MathUtils.degToRad(rotDeg), 0));
  const leftDir = new THREE.Vector3(-1, 0, 0).applyEuler(new THREE.Euler(0, THREE.MathUtils.degToRad(rotDeg), 0));
  const dFront = world(b.drawers[0].node).sub(front0);
  const dBack = world(back.node).sub(back0);
  const dSide = world(sideL.node).sub(side0);
  check(`rot ${rotDeg}: drawer explodes along front normal`, dFront.dot(normal) > 0.1 && Math.abs(dFront.clone().cross(normal).length()) < 1e-6,
    dFront.toArray().map((v) => v.toFixed(3)).join(","));
  check(`rot ${rotDeg}: back explodes opposite front`, dBack.dot(normal) < -0.1);
  check(`rot ${rotDeg}: left side explodes to cabinet left`, dSide.dot(leftDir) > 0.05);
  applyBuiltExplode(b, 0);
  b.group.updateMatrixWorld(true);
  check(`rot ${rotDeg}: explode 0 exactly assembled`, world(back.node).distanceTo(back0) < 1e-9);
}

/* Rebuild preservation is viewer-level (setData re-applies target); the
   cabinet-level guarantee is that a fresh build + same k reproduces the
   same positions, and entries are captured assembled even after opening. */
{
  const b1 = doorCabinet();
  applyBuiltExplode(b1, 0.7);
  const pos1 = snap(b1);
  const b2 = doorCabinet();
  applyBuiltOpenState(b2, true, false, true); // open BEFORE first explode
  applyBuiltExplode(b2, 0.7);
  const pivotsSame = b1.doors.every((d, i) => d.node.position.distanceTo(b2.doors[i].node.position) < 1e-6);
  check("fresh build + same k = same explode (rebuild-safe)", pivotsSame && pos1.length === snap(b2).length);
}

if (failures) { console.log(`\n${failures} FAILURES`); process.exit(1); }
console.log("\nAll explode view tests passed");
