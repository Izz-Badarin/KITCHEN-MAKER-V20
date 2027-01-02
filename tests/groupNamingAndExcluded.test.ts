import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, makeCabinet } from "../src/lib/defaults";
import { allPartsMerged, partToggleId } from "../src/lib/model";
import {
  assignCabinetsToGroupWithNames,
  formatGroupNumberLabel,
  formatPartCabLabel,
  getCabinetGroups,
  nextGroupCabinetName,
  nextGroupNumber,
  renameGroupPrefixOnCabinets,
  renumberCabinetsInGroup,
  setGroupNumber,
  stripGroupPrefix,
} from "../src/lib/cabinetGroups";
import { canonicalNestableParts } from "../src/lib/nesting";
import type { CabinetGroup } from "../src/types";

const S = { ...DEFAULT_SETTINGS };
const groups: CabinetGroup[] = [
  { id: "g1", name: "Group 1", order: 0 },
  { id: "g2", name: "Kitchen Island", order: 1 },
];

// 1) Assigning into groups starts counting from 1 independently per group & type
let cabs = [
  makeCabinet("custom", 600, 720, 560, "Custom-01", S),
  makeCabinet("custom", 600, 720, 560, "Custom-02", S),
  makeCabinet("base", 700, 720, 560, "Base-01", S),
  makeCabinet("custom", 500, 720, 560, "Custom-03", S),
];

cabs = assignCabinetsToGroupWithNames(cabs, [cabs[0].id, cabs[1].id, cabs[2].id], "g1", groups);
assert.equal(cabs[0].name, "Group 1 - Custom Cab 1");
assert.equal(cabs[1].name, "Group 1 - Custom Cab 2");
assert.equal(cabs[2].name, "Group 1 - Base 1");

cabs = assignCabinetsToGroupWithNames(cabs, [cabs[3].id], "g2", groups);
assert.equal(cabs[3].name, "Kitchen Island - Custom Cab 1");
console.log("PASS 1: per-group numbering starts from 1 per group and cabinet type");

// 2) Moving between groups replaces (never stacks) the prefix & counts from 1 in destination
cabs = assignCabinetsToGroupWithNames(cabs, [cabs[1].id], "g2", groups);
assert.equal(cabs[1].name, "Kitchen Island - Custom Cab 2");
assert.equal(cabs[1].groupId, "g2");
console.log("PASS 2: moving between groups replaces prefix without stacking");

// 3) Moving to Ungrouped strips prefix cleanly
cabs = assignCabinetsToGroupWithNames(cabs, [cabs[1].id], null, groups);
assert.equal(cabs[1].name, "Custom Cab 2");
assert.equal(cabs[1].groupId, null);
assert.equal(stripGroupPrefix("Kitchen Island - Base 3", groups), "Base 3");
console.log("PASS 3: moving to Ungrouped strips group prefix cleanly");

// 4) formatPartCabLabel avoids double prefixing
assert.equal(formatPartCabLabel({ cabName: "Group 1 - Custom Cab 1", groupName: "Group 1" }), "Group 1 - Custom Cab 1");
assert.equal(formatPartCabLabel({ cabName: "Pantry", groupName: "Group 1" }), "[Group 1] Pantry");
console.log("PASS 4: formatPartCabLabel prevents duplicate prefixes");

// 5) Renaming a group updates grouped names but keeps custom names, and preserves skipNest IDs
const beforeParts = allPartsMerged(cabs, S);
const g1FirstParts = beforeParts.filter((p) => p.cabId === cabs[0].id);
const skipNest: Record<string, boolean> = {};
for (const p of g1FirstParts) skipNest[partToggleId(p)] = true;
const expectedExcludedPieces = g1FirstParts.reduce((a, p) => a + p.qty, 0);

const customCab = { ...cabs[2], name: "Corner Sink Special" };
cabs = [cabs[0], cabs[1], customCab, cabs[3]];
cabs = renameGroupPrefixOnCabinets(cabs, "g1", "Group 1", "Master Wardrobe");
assert.equal(cabs[0].name, "Master Wardrobe - Custom Cab 1");
assert.equal(cabs[2].name, "Corner Sink Special", "Manual custom cabinet name should remain intact on group rename");

const afterParts = allPartsMerged(cabs, S, undefined, undefined, undefined, skipNest);
const excluded = canonicalNestableParts(afterParts).filter((p) => p.skipNest);
const excludedPieces = excluded.reduce((a, p) => a + p.qty, 0);
assert.equal(excludedPieces, expectedExcludedPieces, "skipNest must survive cabinet renaming unchanged");
console.log(`PASS 5: group rename updates prefix, preserves custom names & ${excludedPieces} excluded pieces`);

// 6) nextGroupCabinetName fills the lowest free number starting from 1
const nextName = nextGroupCabinetName("Group 1", "custom", [
  { id: "a", name: "Group 1 - Custom Cab 1" },
  { id: "b", name: "Group 1 - Custom Cab 3" },
]);
assert.equal(nextName, "Group 1 - Custom Cab 2");

// 7) renumberCabinetsInGroup resets numbering from 1 cleanly
const renamedGroups = [{ id: "g1", name: "Master Wardrobe", order: 0 }, groups[1]];
const renumbered = renumberCabinetsInGroup(cabs, "g1", renamedGroups);
assert.equal(renumbered.count, 2);
assert.equal(renumbered.cabinets[0].name, "Master Wardrobe - Custom Cab 1");
assert.equal(renumbered.cabinets[2].name, "Master Wardrobe - Base 1");
console.log("PASS 6 & 7: lowest free number & group renumber work cleanly");

// 8) Persistent group numbers survive rename & stamp onto parts in 1..n order
const numberedGroups: CabinetGroup[] = getCabinetGroups({
  name: "Test",
  cabinetGroups: [
    { id: "g-alpha", name: "Zebra Kitchen", number: 1, order: 0 },
    { id: "g-beta", name: "Alpha Island", number: 2, order: 1 },
  ],
});
assert.equal(numberedGroups[0].number, 1);
assert.equal(numberedGroups[1].number, 2);
assert.equal(formatGroupNumberLabel(numberedGroups[0]), "#1 Zebra Kitchen");
assert.equal(nextGroupNumber(numberedGroups), 3);

// Legacy groups without explicit number receive stable 1..n numbers based on order
const legacyGroups = getCabinetGroups({
  name: "Legacy",
  cabinetGroups: [
    { id: "l2", name: "Alpha", order: 1 },
    { id: "l1", name: "Zebra", order: 0 },
  ],
});
assert.deepEqual(
  legacyGroups.map((g) => [g.id, g.number]),
  [["l1", 1], ["l2", 2]],
);
console.log("PASS 8: persistent group numbers survive rename & backfill legacy groups");

// 9) setGroupNumber reorders groups cleanly to unique 1..n numbers & preserves names
const threeGroups: CabinetGroup[] = [
  { id: "gA", name: "Kitchen", number: 1, order: 0 },
  { id: "gB", name: "Island", number: 2, order: 1 },
  { id: "gC", name: "Pantry", number: 3, order: 2 },
];
const movedUp = setGroupNumber(threeGroups, "gC", 1);
assert.deepEqual(
  movedUp.map((g) => [g.id, g.name, g.number, g.order]),
  [
    ["gC", "Pantry", 1, 0],
    ["gA", "Kitchen", 2, 1],
    ["gB", "Island", 3, 2],
  ],
);
const movedDown = setGroupNumber(movedUp, "gC", 99);
assert.deepEqual(
  movedDown.map((g) => [g.id, g.number, g.order]),
  [
    ["gA", 1, 0],
    ["gB", 2, 1],
    ["gC", 3, 2],
  ],
);
console.log("PASS 9: setGroupNumber reorders cleanly with unique 1..n numbers & clamping");

// 10) Custom extra panels link to Group or Cabinet and fall back to Free if target is missing
import { generatePanelParts } from "../src/lib/model";
import { DEFAULT_SETTINGS } from "../src/lib/defaults";
const panelGroups: CabinetGroup[] = [
  { id: "pg1", name: "Island", number: 1, order: 0 },
  { id: "pg2", name: "Pantry", number: 2, order: 1 },
];
const panelCabs = [
  { id: "pc1", name: "Island - Base 1", groupId: "pg1" } as any,
  { id: "pc2", name: "Loose Unit", groupId: null } as any,
];
const generatedPanels = generatePanelParts(
  [
    { id: "p-free", name: "Free Filler", w: 300, h: 120, thk: 16.5, material: "plywood" },
    { id: "p-grp", name: "Pantry Scribe", w: 280, h: 100, thk: 16.5, material: "plywood", groupId: "pg2" },
    { id: "p-cab", name: "Island Top Trim", w: 400, h: 100, thk: 16.5, material: "plywood", linkedCabId: "pc1" },
    { id: "p-cab-ungrouped", name: "Loose Trim", w: 200, h: 100, thk: 16.5, material: "plywood", linkedCabId: "pc2" },
    { id: "p-deleted-cab", name: "Orphan Cab Panel", w: 200, h: 100, thk: 16.5, material: "plywood", linkedCabId: "missing" },
    { id: "p-deleted-grp", name: "Orphan Grp Panel", w: 200, h: 100, thk: 16.5, material: "plywood", groupId: "missing" },
  ],
  DEFAULT_SETTINGS,
  panelCabs,
  panelGroups,
);
const byPanelId = Object.fromEntries(generatedPanels.map((p) => [p.cabId, p]));
assert.equal(byPanelId["panel:p-free"].groupId, undefined);
assert.equal(byPanelId["panel:p-free"].linkedCabId, undefined);
assert.equal(byPanelId["panel:p-grp"].groupId, "pg2");
assert.equal(byPanelId["panel:p-grp"].groupName, "Pantry");
assert.equal(byPanelId["panel:p-grp"].groupNumber, 2);
assert.equal(byPanelId["panel:p-cab"].linkedCabId, "pc1");
assert.equal(byPanelId["panel:p-cab"].linkedCabName, "Island - Base 1");
assert.equal(byPanelId["panel:p-cab"].groupId, "pg1");
assert.equal(byPanelId["panel:p-cab"].groupNumber, 1);
assert.equal(byPanelId["panel:p-cab-ungrouped"].linkedCabId, "pc2");
assert.equal(byPanelId["panel:p-cab-ungrouped"].groupId, undefined);
assert.equal(byPanelId["panel:p-deleted-cab"].linkedCabId, undefined);
assert.equal(byPanelId["panel:p-deleted-cab"].groupId, undefined);
assert.equal(byPanelId["panel:p-deleted-grp"].groupId, undefined);
console.log("PASS 10: custom extra panels link to group/cabinet and gracefully fall back to Free");

console.log("ALL GROUP NAMING & EXCLUDED PARTS CHECKS PASSED");
