/**
 * Dependency-free ASCII DXF reader for AI Drawing Import.
 *
 * CAD drawings (often Hebrew, dimensions in cm) arrive as DXF; the existing
 * src/lib/dxf.ts is export-only, so this module parses an uploaded DXF into
 * plain geometry + text/dimension ground truth that can be rendered to a
 * page image and fed to the AI analyzer / Damo package.
 *
 * Coordinates in the result are RAW drawing units; multiply by `unitToMm`
 * to get millimetres. Dimension `valueMm` is already converted.
 */

export interface DxfTextItem {
  text: string;
  x: number;
  y: number;
  layer: string;
  height: number;
}

export interface DxfDimensionItem {
  text: string;
  valueMm: number | null;
  x: number;
  y: number;
  layer: string;
}

export interface DxfSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  layer: string;
}

export interface DxfCircle {
  cx: number;
  cy: number;
  r: number;
  layer: string;
}

export interface ParsedDxfDrawing {
  units: "mm" | "cm" | "m" | "in" | "ft" | "unknown";
  /** Multiply raw coordinates by this to get mm (1 if unknown). */
  unitToMm: number;
  texts: DxfTextItem[];
  dimensions: DxfDimensionItem[];
  segments: DxfSegment[];
  circles: DxfCircle[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null;
  warnings: string[];
}

const MAX_SEGMENTS = 20000;
const MAX_TEXTS = 2000;
const MAX_DIMENSIONS = 2000;
const MAX_CIRCLES = 5000;
const MAX_BLOCK_DEPTH = 8;

interface Pair {
  code: number;
  value: string;
}

interface RawEntity {
  type: string;
  pairs: Pair[];
}

interface BlockDef {
  name: string;
  baseX: number;
  baseY: number;
  entities: RawEntity[];
}

/** Affine transform: x' = a*x + c*y + e, y' = b*x + d*y + f. */
interface Transform {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

const IDENTITY: Transform = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

function compose(outer: Transform, inner: Transform): Transform {
  return {
    a: outer.a * inner.a + outer.c * inner.b,
    b: outer.b * inner.a + outer.d * inner.b,
    c: outer.a * inner.c + outer.c * inner.d,
    d: outer.b * inner.c + outer.d * inner.d,
    e: outer.a * inner.e + outer.c * inner.f + outer.e,
    f: outer.b * inner.e + outer.d * inner.f + outer.f,
  };
}

function applyPoint(t: Transform, x: number, y: number): { x: number; y: number } {
  return { x: t.a * x + t.c * y + t.e, y: t.b * x + t.d * y + t.f };
}

/** Approximate uniform scale factor of a transform (for heights/radii). */
function transformScale(t: Transform): number {
  const det = Math.abs(t.a * t.d - t.b * t.c);
  return det > 0 ? Math.sqrt(det) : 1;
}

interface CollectState {
  texts: DxfTextItem[];
  dimensions: DxfDimensionItem[];
  segments: DxfSegment[];
  circles: DxfCircle[];
  warnings: string[];
  warnedTruncate: Set<string>;
  warnedMissingBlock: Set<string>;
  unitToMm: number;
  skipPaperSpace: boolean;
}

function warnOnce(state: CollectState, set: Set<string>, key: string, message: string) {
  if (set.has(key)) return;
  set.add(key);
  state.warnings.push(message);
}

function pushSegment(state: CollectState, seg: DxfSegment) {
  if (state.segments.length >= MAX_SEGMENTS) {
    warnOnce(state, state.warnedTruncate, "segments", `DXF has more than ${MAX_SEGMENTS} lines; extra lines were skipped in the preview.`);
    return;
  }
  if (![seg.x1, seg.y1, seg.x2, seg.y2].every(Number.isFinite)) return;
  state.segments.push(seg);
}

function pushText(state: CollectState, item: DxfTextItem) {
  if (!item.text) return;
  if (state.texts.length >= MAX_TEXTS) {
    warnOnce(state, state.warnedTruncate, "texts", `DXF has more than ${MAX_TEXTS} text items; extra text was skipped.`);
    return;
  }
  state.texts.push(item);
}

/* ================= Text cleaning ================= */

/** Decode DXF text escapes and strip MTEXT formatting codes. */
function cleanDxfText(raw: string): string {
  let s = raw ?? "";
  // Protect escaped literal characters while formatting codes are stripped.
  const ESC_BS = "\uE000";
  const ESC_LB = "\uE001";
  const ESC_RB = "\uE002";
  s = s.replace(/\\\\/g, ESC_BS).replace(/\\\{/g, ESC_LB).replace(/\\\}/g, ESC_RB);
  // \U+XXXX unicode escapes (common for Hebrew in older CAD exports).
  s = s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  // MTEXT paragraph / space codes.
  s = s.replace(/\\P/g, " ").replace(/\\~/g, " ");
  // Stacked fraction \S1/2; -> 1/2
  s = s.replace(/\\S([^;]*);/g, "$1");
  // Formatting codes with arguments: \fArial|b0; \C1; \H2.5x; \W0.8; \Q15; \T1; \A1; \p...;
  s = s.replace(/\\[fFcChHwWqQtTaApP][^;\\]*;/g, "");
  // Toggle codes without arguments: underline/overline/strikethrough on/off.
  s = s.replace(/\\[LlOoKk]/g, "");
  // Any remaining unknown \X code: drop the code, keep following text.
  s = s.replace(/\\[A-Za-z]/g, "");
  // Grouping braces.
  s = s.replace(/[{}]/g, "");
  // Classic %% codes.
  s = s
    .replace(/%%d/gi, "°")
    .replace(/%%c/gi, "Ø")
    .replace(/%%p/gi, "±")
    .replace(/%%[uo]/gi, "")
    .replace(/%%%/g, "%");
  s = s.split(ESC_BS).join("\\").split(ESC_LB).join("{").split(ESC_RB).join("}");
  return s.replace(/\s+/g, " ").trim();
}

/* ================= Tokenizer / sections ================= */

function tokenize(content: string): Pair[] {
  const lines = content.split(/\r\n|\r|\n/);
  const pairs: Pair[] = [];
  let badLines = 0;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const codeText = lines[i].trim();
    if (codeText === "") {
      // Blank line breaks pairing; resync by stepping one line.
      i -= 1;
      continue;
    }
    const code = Number(codeText);
    if (!Number.isInteger(code)) {
      badLines += 1;
      i -= 1; // try to resync on the next line
      if (badLines > 50) break;
      continue;
    }
    pairs.push({ code, value: lines[i + 1] });
  }
  return pairs;
}

function splitEntities(pairs: Pair[]): RawEntity[] {
  const entities: RawEntity[] = [];
  let current: RawEntity | null = null;
  for (const pair of pairs) {
    if (pair.code === 0) {
      current = { type: pair.value.trim().toUpperCase(), pairs: [] };
      entities.push(current);
    } else if (current) {
      current.pairs.push(pair);
    }
  }
  return entities;
}

function getValue(entity: RawEntity, code: number): string | undefined {
  return entity.pairs.find((p) => p.code === code)?.value;
}

function getNum(entity: RawEntity, code: number, fallback = 0): number {
  const raw = getValue(entity, code);
  if (raw === undefined) return fallback;
  const n = Number(raw.trim());
  return Number.isFinite(n) ? n : fallback;
}

function getLayer(entity: RawEntity): string {
  return (getValue(entity, 8) ?? "0").trim() || "0";
}

function isPaperSpace(entity: RawEntity): boolean {
  return getNum(entity, 67, 0) === 1;
}

/* ================= Entity processing ================= */

function addPolylineSegments(
  state: CollectState,
  points: Array<{ x: number; y: number }>,
  closed: boolean,
  layer: string,
  t: Transform,
) {
  const pts = points.map((p) => applyPoint(t, p.x, p.y));
  for (let i = 0; i + 1 < pts.length; i++) {
    pushSegment(state, { x1: pts[i].x, y1: pts[i].y, x2: pts[i + 1].x, y2: pts[i + 1].y, layer });
  }
  if (closed && pts.length > 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (first.x !== last.x || first.y !== last.y) {
      pushSegment(state, { x1: last.x, y1: last.y, x2: first.x, y2: first.y, layer });
    }
  }
}

function formatMeasured(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function processEntities(
  entities: RawEntity[],
  blocks: Map<string, BlockDef>,
  t: Transform,
  depth: number,
  state: CollectState,
) {
  const scale = transformScale(t);
  for (let i = 0; i < entities.length; i++) {
    const entity = entities[i];
    if (state.skipPaperSpace && isPaperSpace(entity)) {
      // Still need to consume sub-entities of skipped POLYLINE/INSERT.
      if (entity.type === "POLYLINE") {
        while (i + 1 < entities.length && (entities[i + 1].type === "VERTEX" || entities[i + 1].type === "SEQEND")) i++;
      } else if (entity.type === "INSERT") {
        while (i + 1 < entities.length && (entities[i + 1].type === "ATTRIB" || entities[i + 1].type === "SEQEND")) i++;
      }
      continue;
    }
    const layer = getLayer(entity);

    switch (entity.type) {
      case "TEXT": {
        const pos = applyPoint(t, getNum(entity, 10), getNum(entity, 20));
        pushText(state, {
          text: cleanDxfText(getValue(entity, 1) ?? ""),
          x: pos.x,
          y: pos.y,
          layer,
          height: Math.abs(getNum(entity, 40, 0)) * scale,
        });
        break;
      }
      case "MTEXT": {
        // Group 3 holds continuation chunks, group 1 the final chunk.
        const chunks = entity.pairs.filter((p) => p.code === 3).map((p) => p.value);
        const tail = getValue(entity, 1) ?? "";
        const pos = applyPoint(t, getNum(entity, 10), getNum(entity, 20));
        pushText(state, {
          text: cleanDxfText(chunks.join("") + tail),
          x: pos.x,
          y: pos.y,
          layer,
          height: Math.abs(getNum(entity, 40, 0)) * scale,
        });
        break;
      }
      case "DIMENSION": {
        if (state.dimensions.length >= MAX_DIMENSIONS) {
          warnOnce(state, state.warnedTruncate, "dimensions", `DXF has more than ${MAX_DIMENSIONS} dimensions; extra dimensions were skipped.`);
          break;
        }
        const measuredRaw = getValue(entity, 42);
        const measured = measuredRaw !== undefined ? Number(measuredRaw.trim()) : NaN;
        const rawText = cleanDxfText(getValue(entity, 1) ?? "");
        let text = rawText;
        let valueMm: number | null = null;
        if (Number.isFinite(measured)) {
          valueMm = Math.abs(measured) * state.unitToMm * scale;
          if (!text || text.includes("<>")) {
            text = text ? text.replace("<>", formatMeasured(Math.abs(measured))) : formatMeasured(Math.abs(measured));
          }
        } else if (text) {
          const numeric = Number(text.replace(",", "."));
          if (Number.isFinite(numeric)) valueMm = Math.abs(numeric) * state.unitToMm * scale;
        }
        // Text midpoint (11/21) is the most useful anchor; fall back to def points.
        const hasTextPoint = getValue(entity, 11) !== undefined;
        const pos = hasTextPoint
          ? applyPoint(t, getNum(entity, 11), getNum(entity, 21))
          : applyPoint(t, getNum(entity, 10), getNum(entity, 20));
        state.dimensions.push({ text, valueMm, x: pos.x, y: pos.y, layer });
        break;
      }
      case "LINE": {
        const p1 = applyPoint(t, getNum(entity, 10), getNum(entity, 20));
        const p2 = applyPoint(t, getNum(entity, 11), getNum(entity, 21));
        pushSegment(state, { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, layer });
        break;
      }
      case "LWPOLYLINE": {
        const points: Array<{ x: number; y: number }> = [];
        let pendingX: number | null = null;
        for (const pair of entity.pairs) {
          if (pair.code === 10) {
            pendingX = Number(pair.value.trim());
          } else if (pair.code === 20 && pendingX !== null) {
            const y = Number(pair.value.trim());
            if (Number.isFinite(pendingX) && Number.isFinite(y)) points.push({ x: pendingX, y });
            pendingX = null;
          }
        }
        const closed = (getNum(entity, 70, 0) & 1) === 1;
        addPolylineSegments(state, points, closed, layer, t);
        break;
      }
      case "POLYLINE": {
        const points: Array<{ x: number; y: number }> = [];
        while (i + 1 < entities.length && entities[i + 1].type === "VERTEX") {
          i++;
          points.push({ x: getNum(entities[i], 10), y: getNum(entities[i], 20) });
        }
        if (i + 1 < entities.length && entities[i + 1].type === "SEQEND") i++;
        const closed = (getNum(entity, 70, 0) & 1) === 1;
        addPolylineSegments(state, points, closed, layer, t);
        break;
      }
      case "CIRCLE": {
        if (state.circles.length >= MAX_CIRCLES) {
          warnOnce(state, state.warnedTruncate, "circles", `DXF has more than ${MAX_CIRCLES} circles; extra circles were skipped.`);
          break;
        }
        const center = applyPoint(t, getNum(entity, 10), getNum(entity, 20));
        state.circles.push({ cx: center.x, cy: center.y, r: Math.abs(getNum(entity, 40, 0)) * scale, layer });
        break;
      }
      case "ARC": {
        const cx = getNum(entity, 10);
        const cy = getNum(entity, 20);
        const r = Math.abs(getNum(entity, 40, 0));
        let start = getNum(entity, 50, 0);
        let end = getNum(entity, 51, 360);
        while (end <= start) end += 360;
        const sweep = Math.min(end - start, 360);
        const steps = Math.max(2, Math.min(72, Math.ceil(sweep / 10)));
        const points: Array<{ x: number; y: number }> = [];
        for (let sIdx = 0; sIdx <= steps; sIdx++) {
          const ang = ((start + (sweep * sIdx) / steps) * Math.PI) / 180;
          points.push({ x: cx + r * Math.cos(ang), y: cy + r * Math.sin(ang) });
        }
        addPolylineSegments(state, points, false, layer, t);
        break;
      }
      case "ELLIPSE": {
        const cx = getNum(entity, 10);
        const cy = getNum(entity, 20);
        const mx = getNum(entity, 11);
        const my = getNum(entity, 21);
        const ratio = Math.abs(getNum(entity, 40, 1)) || 1;
        let start = getNum(entity, 41, 0);
        let end = getNum(entity, 42, Math.PI * 2);
        while (end <= start) end += Math.PI * 2;
        const steps = 48;
        const points: Array<{ x: number; y: number }> = [];
        for (let sIdx = 0; sIdx <= steps; sIdx++) {
          const ang = start + ((end - start) * sIdx) / steps;
          points.push({
            x: cx + mx * Math.cos(ang) - my * ratio * Math.sin(ang),
            y: cy + my * Math.cos(ang) + mx * ratio * Math.sin(ang),
          });
        }
        addPolylineSegments(state, points, false, layer, t);
        break;
      }
      case "SPLINE": {
        // Approximate with fit points (11/21) when present, else control
        // points (10/20). Good enough for the preview image.
        const fit: Array<{ x: number; y: number }> = [];
        const ctrl: Array<{ x: number; y: number }> = [];
        let pending: { code: number; x: number } | null = null;
        for (const pair of entity.pairs) {
          if (pair.code === 10 || pair.code === 11) {
            pending = { code: pair.code, x: Number(pair.value.trim()) };
          } else if ((pair.code === 20 || pair.code === 21) && pending) {
            const y = Number(pair.value.trim());
            if (Number.isFinite(pending.x) && Number.isFinite(y)) {
              (pending.code === 11 ? fit : ctrl).push({ x: pending.x, y });
            }
            pending = null;
          }
        }
        const pts = fit.length >= 2 ? fit : ctrl;
        if (pts.length >= 2) addPolylineSegments(state, pts, false, layer, t);
        break;
      }
      case "SOLID":
      case "3DFACE": {
        const pts = [
          { x: getNum(entity, 10), y: getNum(entity, 20) },
          { x: getNum(entity, 11), y: getNum(entity, 21) },
          { x: getNum(entity, 13), y: getNum(entity, 23) },
          { x: getNum(entity, 12), y: getNum(entity, 22) },
        ];
        addPolylineSegments(state, pts, true, layer, t);
        break;
      }
      case "POINT": {
        const p = applyPoint(t, getNum(entity, 10), getNum(entity, 20));
        pushSegment(state, { x1: p.x, y1: p.y, x2: p.x, y2: p.y, layer });
        break;
      }
      case "INSERT": {
        const blockName = (getValue(entity, 2) ?? "").trim();
        // Consume ATTRIB sub-entities that follow the INSERT.
        const attribs: RawEntity[] = [];
        while (i + 1 < entities.length && entities[i + 1].type === "ATTRIB") {
          i++;
          attribs.push(entities[i]);
        }
        if (i + 1 < entities.length && entities[i + 1].type === "SEQEND") i++;

        for (const attrib of attribs) {
          if (state.skipPaperSpace && isPaperSpace(attrib)) continue;
          const tag = cleanDxfText(getValue(attrib, 2) ?? "");
          const value = cleanDxfText(getValue(attrib, 1) ?? "");
          if (!value) continue;
          const pos = applyPoint(t, getNum(attrib, 10), getNum(attrib, 20));
          pushText(state, {
            text: tag ? `${tag}: ${value}` : value,
            x: pos.x,
            y: pos.y,
            layer: getLayer(attrib),
            height: Math.abs(getNum(attrib, 40, 0)) * scale,
          });
        }

        if (!blockName || blockName.startsWith("*")) break; // anonymous dim/geometry blocks
        const block = blocks.get(blockName) ?? blocks.get(blockName.toUpperCase());
        if (!block) {
          warnOnce(state, state.warnedMissingBlock, blockName, `DXF block "${blockName}" was not found; its contents were skipped.`);
          break;
        }
        if (depth >= MAX_BLOCK_DEPTH) {
          warnOnce(state, state.warnedMissingBlock, "__depth__", "DXF blocks are nested too deeply; deepest contents were skipped.");
          break;
        }
        const insertX = getNum(entity, 10);
        const insertY = getNum(entity, 20);
        const sx = getNum(entity, 41, 1) || 1;
        const sy = getNum(entity, 42, 1) || 1;
        const rot = (getNum(entity, 50, 0) * Math.PI) / 180;
        const cos = Math.cos(rot);
        const sin = Math.sin(rot);
        // local = translate(insert) * rotate * scale * translate(-base)
        const local: Transform = {
          a: cos * sx,
          b: sin * sx,
          c: -sin * sy,
          d: cos * sy,
          e: insertX - (cos * sx * block.baseX - sin * sy * block.baseY),
          f: insertY - (sin * sx * block.baseX + cos * sy * block.baseY),
        };
        processEntities(block.entities, blocks, compose(t, local), depth + 1, state);
        break;
      }
      default:
        // HATCH, SPLINE, ELLIPSE, POINT, SEQEND, VERTEX (consumed above), etc.
        break;
    }
  }
}

/* ================= Public API ================= */

/**
 * Decode DXF bytes to text. Hebrew CAD files are often Windows-1255
 * ($DWGCODEPAGE ANSI_1255), not UTF-8 — file.text() would garble every
 * label. Try strict UTF-8 first, then fall back to windows-1255.
 */
export function decodeDxfBytes(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(view);
  } catch {
    try {
      return new TextDecoder("windows-1255").decode(view);
    } catch {
      return new TextDecoder("utf-8").decode(view);
    }
  }
}

const INSUNITS_MAP: Record<number, { units: ParsedDxfDrawing["units"]; unitToMm: number }> = {
  1: { units: "in", unitToMm: 25.4 },
  2: { units: "ft", unitToMm: 304.8 },
  4: { units: "mm", unitToMm: 1 },
  5: { units: "cm", unitToMm: 10 },
  6: { units: "m", unitToMm: 1000 },
};

export function parseDxfDrawing(content: string, fileName?: string): ParsedDxfDrawing {
  const label = fileName ? ` "${fileName}"` : "";
  const head = (content ?? "").replace(/^\uFEFF/, "");
  if (/^AC1[0-9]{3}/.test(head.trimStart())) {
    throw new Error(
      `This file${label} is a DWG, which the app cannot read directly. In your CAD program, export/save it as DXF (ASCII) and upload the DXF instead.`,
    );
  }
  if (/^AutoCAD Binary DXF/.test(head) || head.includes("\u0000")) {
    throw new Error(
      `This DXF${label} is binary, so the app cannot read it. In your CAD program, save/export it as ASCII DXF (DXF text format) and upload again.`,
    );
  }

  const pairs = tokenize(head);
  if (pairs.length < 2) {
    throw new Error(
      `Could not read this DXF${label}. It may be binary or damaged — save/export it as ASCII DXF (DXF text format) and upload again.`,
    );
  }

  const warnings: string[] = [];
  let insUnits: number | null = null;
  const blocks = new Map<string, BlockDef>();
  let modelEntities: RawEntity[] = [];

  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i].code !== 0 || pairs[i].value.trim().toUpperCase() !== "SECTION") continue;
    const namePair = pairs[i + 1];
    if (!namePair || namePair.code !== 2) continue;
    const sectionName = namePair.value.trim().toUpperCase();
    const sectionPairs: Pair[] = [];
    let j = i + 2;
    for (; j < pairs.length; j++) {
      if (pairs[j].code === 0 && pairs[j].value.trim().toUpperCase() === "ENDSEC") break;
      sectionPairs.push(pairs[j]);
    }
    i = j;

    if (sectionName === "HEADER") {
      for (let k = 0; k + 1 < sectionPairs.length; k++) {
        if (sectionPairs[k].code === 9 && sectionPairs[k].value.trim() === "$INSUNITS") {
          const valuePair = sectionPairs[k + 1];
          const parsed = Number(valuePair.value.trim());
          if (Number.isFinite(parsed)) insUnits = parsed;
        }
      }
    } else if (sectionName === "BLOCKS") {
      const entities = splitEntities(sectionPairs);
      let currentBlock: BlockDef | null = null;
      for (const entity of entities) {
        if (entity.type === "BLOCK") {
          currentBlock = {
            name: (getValue(entity, 2) ?? "").trim(),
            baseX: getNum(entity, 10),
            baseY: getNum(entity, 20),
            entities: [],
          };
        } else if (entity.type === "ENDBLK") {
          if (currentBlock && currentBlock.name) {
            blocks.set(currentBlock.name, currentBlock);
            blocks.set(currentBlock.name.toUpperCase(), currentBlock);
          }
          currentBlock = null;
        } else if (currentBlock) {
          currentBlock.entities.push(entity);
        }
      }
    } else if (sectionName === "ENTITIES") {
      modelEntities = splitEntities(sectionPairs);
    }
  }

  let units: ParsedDxfDrawing["units"] = "unknown";
  let unitToMm = 1;
  if (insUnits !== null && INSUNITS_MAP[insUnits]) {
    units = INSUNITS_MAP[insUnits].units;
    unitToMm = INSUNITS_MAP[insUnits].unitToMm;
  } else {
    warnings.push(
      insUnits === null || insUnits === 0
        ? "DXF does not declare its units ($INSUNITS missing) — check dimension values carefully; they may be cm, not mm."
        : `DXF units code ${insUnits} is not recognised — check dimension values carefully.`,
    );
  }

  // Paper space: skip it when model-space entities also exist; if the whole
  // drawing is paper space, keep it (better than an empty page) and warn.
  const hasPaper = modelEntities.some(isPaperSpace);
  const hasModel = modelEntities.some((e) => !isPaperSpace(e));
  const skipPaperSpace = hasPaper && hasModel;
  if (hasPaper && !hasModel) {
    warnings.push("DXF drawing is in paper space only; showing paper-space contents.");
  }

  const state: CollectState = {
    texts: [],
    dimensions: [],
    segments: [],
    circles: [],
    warnings,
    warnedTruncate: new Set(),
    warnedMissingBlock: new Set(),
    unitToMm,
    skipPaperSpace,
  };
  processEntities(modelEntities, blocks, IDENTITY, 0, state);

  if (
    state.texts.length === 0 &&
    state.dimensions.length === 0 &&
    state.segments.length === 0 &&
    state.circles.length === 0
  ) {
    throw new Error(
      `No readable lines, text, or dimensions were found in this DXF${label}. ` +
        "The drawing may be only in a layout/paper space, or it uses external references (XREF). " +
        "In your CAD program: bind XREFs, put the drawing in Model space, save as ASCII DXF, and upload again.",
    );
  }

  let bounds: ParsedDxfDrawing["bounds"] = null;
  const extend = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (!bounds) bounds = { minX: x, minY: y, maxX: x, maxY: y };
    else {
      bounds.minX = Math.min(bounds.minX, x);
      bounds.minY = Math.min(bounds.minY, y);
      bounds.maxX = Math.max(bounds.maxX, x);
      bounds.maxY = Math.max(bounds.maxY, y);
    }
  };
  for (const seg of state.segments) {
    extend(seg.x1, seg.y1);
    extend(seg.x2, seg.y2);
  }
  for (const circle of state.circles) {
    extend(circle.cx - circle.r, circle.cy - circle.r);
    extend(circle.cx + circle.r, circle.cy + circle.r);
  }
  for (const text of state.texts) extend(text.x, text.y);
  for (const dim of state.dimensions) extend(dim.x, dim.y);

  return {
    units,
    unitToMm,
    texts: state.texts,
    dimensions: state.dimensions,
    segments: state.segments,
    circles: state.circles,
    bounds,
    warnings,
  };
}

/**
 * Human-readable ground-truth lines for the AI analyzer: exact printed
 * dimensions first, then text labels with positions (converted to mm).
 */
export function dxfExtractedTextLines(parsed: ParsedDxfDrawing, maxLines = 300): string[] {
  const lines: string[] = [];
  const seen = new Set<string>();
  const at = (x: number, y: number) =>
    `at (${Math.round(x * parsed.unitToMm)}, ${Math.round(y * parsed.unitToMm)}) mm`;

  for (const dim of parsed.dimensions) {
    let line: string;
    if (dim.valueMm !== null) {
      const value = formatMeasured(dim.valueMm);
      line =
        dim.text && dim.text !== formatMeasured(dim.valueMm / parsed.unitToMm)
          ? `DIMENSION "${dim.text}" = ${value} mm ${at(dim.x, dim.y)} layer ${dim.layer}`
          : `DIMENSION ${value} mm ${at(dim.x, dim.y)} layer ${dim.layer}`;
    } else if (dim.text) {
      line = `DIMENSION "${dim.text}" ${at(dim.x, dim.y)} layer ${dim.layer}`;
    } else {
      continue;
    }
    if (seen.has(line)) continue;
    seen.add(line);
    lines.push(line);
    if (lines.length >= maxLines) return lines;
  }

  for (const item of parsed.texts) {
    const line = `TEXT "${item.text}" ${at(item.x, item.y)} layer ${item.layer}`;
    if (seen.has(line)) continue;
    seen.add(line);
    lines.push(line);
    if (lines.length >= maxLines) return lines;
  }

  return lines;
}

/** Render parsed DXF geometry + text to a PNG data URL (browser only). */
export function renderDxfToDataUrl(
  parsed: ParsedDxfDrawing,
  maxDim = 2200,
): { dataUrl: string; widthPx: number; heightPx: number } {
  if (typeof document === "undefined") {
    throw new Error("DXF preview rendering needs a browser canvas.");
  }
  const bounds = parsed.bounds ?? { minX: 0, minY: 0, maxX: 100, maxY: 100 };
  const rawW = Math.max(bounds.maxX - bounds.minX, 1e-6);
  const rawH = Math.max(bounds.maxY - bounds.minY, 1e-6);
  const padRatio = 0.04;
  const scale = maxDim / Math.max(rawW, rawH) / (1 + padRatio * 2);
  const widthPx = Math.max(50, Math.min(maxDim, Math.ceil(rawW * scale * (1 + padRatio * 2))));
  const heightPx = Math.max(50, Math.min(maxDim, Math.ceil(rawH * scale * (1 + padRatio * 2))));

  const canvas = document.createElement("canvas");
  canvas.width = widthPx;
  canvas.height = heightPx;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable for DXF preview.");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, widthPx, heightPx);

  const padX = rawW * padRatio;
  const padY = rawH * padRatio;
  const px = (x: number) => (x - bounds.minX + padX) * scale;
  const py = (y: number) => heightPx - (y - bounds.minY + padY) * scale;

  ctx.strokeStyle = "#1f2937";
  ctx.lineWidth = Math.max(1, maxDim / 1400);
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const seg of parsed.segments) {
    ctx.moveTo(px(seg.x1), py(seg.y1));
    ctx.lineTo(px(seg.x2), py(seg.y2));
  }
  ctx.stroke();

  ctx.beginPath();
  for (const circle of parsed.circles) {
    ctx.moveTo(px(circle.cx) + circle.r * scale, py(circle.cy));
    ctx.arc(px(circle.cx), py(circle.cy), Math.max(circle.r * scale, 0.5), 0, Math.PI * 2);
  }
  ctx.stroke();

  ctx.fillStyle = "#111827";
  ctx.textBaseline = "alphabetic";
  for (const item of parsed.texts) {
    const fontPx = Math.max(8, Math.min(64, (item.height || rawH / 60) * scale));
    ctx.font = `${fontPx}px sans-serif`;
    ctx.fillText(item.text, px(item.x), py(item.y));
  }
  for (const dim of parsed.dimensions) {
    if (!dim.text) continue;
    const fontPx = Math.max(8, Math.min(48, (rawH / 70) * scale));
    ctx.font = `${fontPx}px sans-serif`;
    ctx.fillText(dim.text, px(dim.x), py(dim.y));
  }

  return { dataUrl: canvas.toDataURL("image/png"), widthPx, heightPx };
}
