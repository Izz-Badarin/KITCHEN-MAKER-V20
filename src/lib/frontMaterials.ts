import type { Cabinet } from "../types";

/**
 * Easy front-material choice (Oak / FENIX / Glass / Stone / Tile / custom).
 * Stored on the cabinet (frontMaterial + roomFinishColor/scope) so it
 * persists in the project, is undoable through project history, shows in
 * every 3D view, and the cut list front parts carry the material name.
 */
export type FrontMaterialCode = "oak" | "fenix" | "glass" | "stone" | "tile" | "custom";

export interface FrontMaterial {
  code: FrontMaterialCode;
  name: string;
  color: string;
}

export const FRONT_MATERIALS: FrontMaterial[] = [
  { code: "oak", name: "Natural oak veneer (E)", color: "#a9743f" },
  { code: "fenix", name: "FENIX 0029 Bianco Male (D)", color: "#f4f1ea" },
  { code: "glass", name: "Glass", color: "#b9cdd6" },
  { code: "stone", name: "Stone", color: "#cfc8bb" },
  { code: "tile", name: "Decorative tile", color: "#c98a5e" },
];

export function frontMaterialByCode(code: FrontMaterialCode, customColor?: string): FrontMaterial {
  if (code === "custom") {
    return { code, name: `Custom colour ${customColor ?? ""}`.trim(), color: customColor ?? "#888888" };
  }
  return FRONT_MATERIALS.find((m) => m.code === code) ?? FRONT_MATERIALS[1];
}

/** Read the front material from drawing text (materialName / notes / name). */
export function frontMaterialFromText(text: string): FrontMaterial | null {
  const t = text.toLowerCase();
  // Oak first: oak notes often also mention FENIX elsewhere in the sheet.
  if (/natural oak|oak veneer|oak frame|oak band|\(e\)|veneer front/.test(t)) return FRONT_MATERIALS[0];
  if (/glass/.test(t) && !/fenix|oak/.test(t.split("glass")[0].slice(-40))) {
    if (/glass doors|glass front|glass cabinet/.test(t)) return FRONT_MATERIALS[2];
  }
  if (/fenix|bianco/.test(t)) return FRONT_MATERIALS[1];
  if (/oak|walnut|timber/.test(t)) return FRONT_MATERIALS[0];
  if (/glass/.test(t)) return FRONT_MATERIALS[2];
  return null;
}

/** Apply a front material to a cabinet (returns a new cabinet object). */
export function applyFrontMaterial(cab: Cabinet, mat: FrontMaterial): Cabinet {
  return {
    ...cab,
    frontMaterial: { code: mat.code, name: mat.name, color: mat.color },
    roomFinishColor: mat.color,
    roomFinishScope: "fronts",
  };
}

/** Effective display front material: explicit choice, else drawing text. */
export function effectiveFrontMaterial(cab: Cabinet): FrontMaterial | null {
  if (cab.frontMaterial) return cab.frontMaterial;
  const text = [
    cab.name,
    cab.drawingRef?.translatedNotes ?? "",
    cab.drawingRef?.originalLabel ?? "",
  ].join(" ");
  return frontMaterialFromText(text);
}
