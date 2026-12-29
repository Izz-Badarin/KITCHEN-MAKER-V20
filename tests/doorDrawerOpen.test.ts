import * as THREE from "three";
import { DEFAULT_SETTINGS, makeCabinet, mkDoor } from "../src/lib/defaults";
import { applyBuiltOpenState, buildCabinetGroup } from "../src/three/scene";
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

/* Double doors (fridge A1-06 shape): leaves mirror, free edges swing OUT (+z local) */
{
  const c = makeCabinet("fridgeHousing", 1200, 2140, 626, "Fridge");
  c.hasFronts = true;
  c.rows = [{ id: "r1", h: 2040, columns: [{ id: "c1", width: 0, shelves: 0, drawers: [], door: mkDoor("double") } as any] }];
  const b = buildCabinetGroup(c, S);
  check("double door: 2 swing leaves", b.doors.length === 2 && b.doors.every((d) => d.mode === "swing"), `${b.doors.length}`);
  check("double door: opposite hinge signs", b.doors[0].sign === -1 && b.doors[1].sign === 1);
  b.group.updateMatrixWorld(true);
  const closed = b.doors.map((d) => world(d.node.children[0]));
  const pivots = b.doors.map((d) => world(d.node));
  applyBuiltOpenState(b, true, false, true);
  b.group.updateMatrixWorld(true);
  const open = b.doors.map((d) => world(d.node.children[0]));
  check("double door: both leaves move out of cabinet (+z)", open.every((p, i) => p.z > closed[i].z + 100),
    open.map((p, i) => `${closed[i].z.toFixed(0)}->${p.z.toFixed(0)}`).join(" "));
  check("double door: hinges stay fixed", b.doors.every((d, i) => world(d.node).distanceTo(pivots[i]) < 1e-6));
  check("double door: left leaf swings left, right leaf swings right",
    open[0].x < closed[0].x && open[1].x > closed[1].x);
  applyBuiltOpenState(b, false, false, true);
  b.group.updateMatrixWorld(true);
  check("double door: closes back to start", b.doors.every((d, i) => world(d.node.children[0]).distanceTo(closed[i]) < 1e-6));
}

/* Single door left + right swing */
for (const swing of ["left", "right"] as const) {
  const c = makeCabinet("doorBase", 600, 870, 576, "Single");
  c.hasFronts = true;
  c.rows = [{ id: "r1", h: 770, columns: [{ id: "c1", width: 0, shelves: 1, drawers: [], door: mkDoor("single", { swing }) } as any] }];
  const b = buildCabinetGroup(c, S);
  b.group.updateMatrixWorld(true);
  const closed = world(b.doors[0].node.children[0]);
  applyBuiltOpenState(b, true, false, true);
  b.group.updateMatrixWorld(true);
  const open = world(b.doors[0].node.children[0]);
  check(`single door swing ${swing}: opens outward (+z), never into cabinet`, open.z > closed.z + 100, `${closed.z.toFixed(0)}->${open.z.toFixed(0)}`);
}

/* Lift-up flap: top hinge, bottom edge lifts up AND out, no side swing */
{
  const c = makeCabinet("wall", 1000, 500, 326, "Flap");
  c.hasFronts = true;
  c.rows = [{ id: "r1", h: 500, columns: [{ id: "c1", width: 0, shelves: 1, drawers: [], door: mkDoor("single", { liftUp: true, handlePos: "bottom" }) } as any] }];
  const b = buildCabinetGroup(c, S);
  check("flap: one flap-mode leaf", b.doors.length === 1 && b.doors[0].mode === "flap");
  b.group.updateMatrixWorld(true);
  const pivotClosed = world(b.doors[0].node);
  const leafClosed = world(b.doors[0].node.children[0]);
  applyBuiltOpenState(b, true, false, true);
  b.group.updateMatrixWorld(true);
  const leafOpen = world(b.doors[0].node.children[0]);
  check("flap: pivot (top edge) fixed", world(b.doors[0].node).distanceTo(pivotClosed) < 1e-6);
  check("flap: leaf lifts up and out", leafOpen.y > leafClosed.y + 100 && leafOpen.z > leafClosed.z + 100,
    `y ${leafClosed.y.toFixed(0)}->${leafOpen.y.toFixed(0)} z ${leafClosed.z.toFixed(0)}->${leafOpen.z.toFixed(0)}`);
  check("flap: no sideways swing", Math.abs(leafOpen.x - leafClosed.x) < 1e-6);
}

/* Drawers: front + box slide out together; hidden drawer waits for door */
{
  const c = makeCabinet("base", 600, 870, 576, "Drawers");
  c.hasFronts = true;
  c.isKitchen = true;
  c.rows = [{ id: "r1", h: 770, columns: [{ id: "c1", width: 0, shelves: 0, door: null, drawers: [
    { id: "d1", hidden: false, frontHeight: 385, slideDepthCm: 50, frontMdf: true },
    { id: "d2", hidden: true, frontHeight: 385, slideDepthCm: 50, frontMdf: true },
  ] } as any] }];
  const b = buildCabinetGroup(c, S);
  check("drawers: 2 animated groups", b.drawers.length === 2, `${b.drawers.length}`);
  check("kitchen drawer box has sides (front+bottom+back+2 sides+handle >= 6 children)",
    b.drawers[0].node.children.length >= 6, `${b.drawers[0].node.children.length}`);
  b.group.updateMatrixWorld(true);
  const closed = b.drawers.map((d) => world(d.node));
  applyBuiltOpenState(b, false, true, true); // drawers only, doors closed
  b.group.updateMatrixWorld(true);
  check("visible drawer slides out (+z)", world(b.drawers[0].node).z > closed[0].z + 100);
  check("hidden drawer stays in while door closed", Math.abs(world(b.drawers[1].node).z - closed[1].z) < 1e-6);
  applyBuiltOpenState(b, true, true, true); // doors open too
  b.group.updateMatrixWorld(true);
  check("hidden drawer slides out once door open", world(b.drawers[1].node).z > closed[1].z + 100);
}

/* Room rotations: local +z opening must follow cabinet front normal in world */
for (const rotDeg of [0, 90, 180, 270]) {
  const c = makeCabinet("base", 600, 870, 576, "Rot");
  c.hasFronts = true;
  c.isKitchen = true;
  c.rows = [{ id: "r1", h: 770, columns: [{ id: "c1", width: 0, shelves: 0, door: null, drawers: [
    { id: "d1", hidden: false, frontHeight: 770, slideDepthCm: 50, frontMdf: true },
  ] } as any] }];
  const b = buildCabinetGroup(c, S);
  b.group.scale.setScalar(0.001);
  b.group.rotation.y = THREE.MathUtils.degToRad(rotDeg);
  b.group.updateMatrixWorld(true);
  const closed = world(b.drawers[0].node);
  applyBuiltOpenState(b, false, true, true);
  b.group.updateMatrixWorld(true);
  const open = world(b.drawers[0].node);
  const delta = open.clone().sub(closed);
  // Cabinet front normal in world for rotation.y = rotDeg (local +z)
  const normal = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(0, THREE.MathUtils.degToRad(rotDeg), 0));
  check(`rot ${rotDeg}: drawer slides along front normal`, delta.dot(normal) > 0.1 && delta.length() > 0.1,
    `delta=${delta.toArray().map((v) => v.toFixed(3)).join(",")} normal=${normal.toArray().map((v) => v.toFixed(2)).join(",")}`);
}

if (failures) { console.log(`\n${failures} FAILURES`); process.exit(1); }
console.log("\nAll door/drawer open tests passed");
