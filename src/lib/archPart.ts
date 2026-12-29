/**
 * Arch cut-part geometry — single source for 3D, cut list, nesting, DXF, CNC.
 *
 * An arch cabinet (e.g. master A2-02: 860 wide, opening 760, R380) must cut
 * parts with the TRUE arch shape, not plain rectangles:
 *  - front frame = outer rectangle with an arch opening (cutout kind "arch")
 *  - back/tile panel = arch-topped outline (sampled poly + true radius kept)
 * Coordinates: mm, origin bottom-left of the part, y up. The opening is a
 * rectangle from y=0 to the spring line, topped by a semicircle radius R.
 */
export interface ArchSpec {
  openingWidthMm: number;
  radiusMm: number;
  /** y of the arc centre / spring line from part bottom; default h - R. */
  springYMm?: number;
  frameMaterialName?: string;
  backMaterialName?: string;
}

export interface PartArch {
  kind: "frame" | "panel" | "header";
  openingWidthMm: number;
  radiusMm: number;
  springYMm: number;
  label: string;
}

export function archLabel(openingWidthMm: number, radiusMm: number): string {
  return `ARCH R${Math.round(radiusMm)} opening ${Math.round(openingWidthMm)}`;
}

export function makePartArch(
  kind: PartArch["kind"],
  openingWidthMm: number,
  radiusMm: number,
  springYMm: number,
): PartArch {
  return {
    kind,
    openingWidthMm: Math.round(openingWidthMm * 10) / 10,
    radiusMm: Math.round(radiusMm * 10) / 10,
    springYMm: Math.round(springYMm * 10) / 10,
    label: archLabel(openingWidthMm, radiusMm),
  };
}

/** Points along the semicircle, left spring point -> top -> right spring. */
export function archArcPoints(
  cx: number,
  springY: number,
  radius: number,
  segments = 48,
): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= segments; i++) {
    const a = Math.PI - (i / segments) * Math.PI;
    pts.push([cx + radius * Math.cos(a), springY + radius * Math.sin(a)]);
  }
  return pts;
}

/**
 * Arch-topped panel outline: width w, total height h, semicircle radius
 * r = min(w/2, given), spring line at h - r. Counter-clockwise from (0,0).
 */
export function archPanelOutline(
  w: number,
  h: number,
  radiusMm?: number,
  segments = 48,
): [number, number][] {
  const r = Math.min(w / 2, radiusMm && radiusMm > 0 ? radiusMm : w / 2, h);
  const springY = h - r;
  const cx = w / 2;
  const pts: [number, number][] = [[0, 0], [w, 0], [w, springY]];
  // arc right -> left over the top
  for (let i = 1; i < segments; i++) {
    const a = (i / segments) * Math.PI;
    pts.push([cx + r * Math.cos(a), springY + r * Math.sin(a)]);
  }
  pts.push([0, springY]);
  return pts;
}

/** True area of an arch-topped panel (rect below spring + semicircle). */
export function archPanelArea(w: number, h: number, radiusMm?: number): number {
  const r = Math.min(w / 2, radiusMm && radiusMm > 0 ? radiusMm : w / 2, h);
  return w * (h - r) + (Math.PI * r * r) / 2;
}

/** True area of an arch opening (rect below spring + semicircle). */
export function archOpeningArea(openingWidthMm: number, springYMm: number, radiusMm: number): number {
  return openingWidthMm * Math.max(0, springYMm) + (Math.PI * radiusMm * radiusMm) / 2;
}

/** True material area of a frame part (outer rect minus arch opening). */
export function archFrameArea(
  w: number,
  h: number,
  openingWidthMm: number,
  springYMm: number,
  radiusMm: number,
): number {
  return w * h - archOpeningArea(openingWidthMm, springYMm, radiusMm);
}

/** Polygon area (shoelace), absolute. */
export function polygonArea(pts: [number, number][]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    s += x1 * y2 - x2 * y1;
  }
  return Math.abs(s / 2);
}

/**
 * Parse arch numbers from drawing text. Accepts master wording
 * "clear76, R38" / "opening 760 R380" / "inner width approx 76 cm" /
 * "arch radius approx 38 cm". Values < 200 are read as cm.
 */
export function parseArchFromText(
  text: string,
  cabinetWidthMm: number,
): ArchSpec | null {
  const t = text.toLowerCase();
  if (!/arch/.test(t)) return null;
  const toMm = (v: number) => (v < 200 ? v * 10 : v);
  const openingM =
    t.match(/opening\s*(?:width\s*)?(?:approx\.?\s*)?(\d+(?:\.\d+)?)/) ||
    t.match(/clear\s*(\d+(?:\.\d+)?)/) ||
    t.match(/inner width approx\.?\s*(\d+(?:\.\d+)?)/);
  const radiusM =
    t.match(/\br\s*(\d+(?:\.\d+)?)\b/) ||
    t.match(/arch radius approx\.?\s*(\d+(?:\.\d+)?)/) ||
    t.match(/radius\s*(?:approx\.?\s*)?(\d+(?:\.\d+)?)/);
  const opening = openingM ? toMm(parseFloat(openingM[1])) : Math.max(100, cabinetWidthMm - 100);
  const radius = radiusM ? toMm(parseFloat(radiusM[1])) : opening / 2;
  return {
    openingWidthMm: Math.min(opening, cabinetWidthMm),
    radiusMm: Math.min(radius, opening / 2 + 1),
  };
}
