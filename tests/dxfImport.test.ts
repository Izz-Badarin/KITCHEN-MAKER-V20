import assert from "node:assert/strict";
import { decodeDxfBytes, dxfExtractedTextLines, parseDxfDrawing, renderDxfToDataUrl } from "../src/lib/dxfImport";

/** Build an ASCII DXF string from [groupCode, value] pairs. */
function dxf(pairs: Array<[number, string | number]>): string {
  return pairs.map(([code, value]) => `${code}\n${value}`).join("\n") + "\n";
}

const fixture = dxf([
  [0, "SECTION"], [2, "HEADER"],
  [9, "$INSUNITS"], [70, 5], // 5 = cm (Hebrew CAD drawings are usually cm)
  [0, "ENDSEC"],
  [0, "SECTION"], [2, "BLOCKS"],
  [0, "BLOCK"], [8, "0"], [2, "CAB"], [10, 0], [20, 0],
  [0, "TEXT"], [8, "NOTES"], [10, 10], [20, 10], [40, 2.5], [1, "ארון"],
  [0, "LINE"], [8, "CABINET"], [10, 0], [20, 0], [11, 60], [21, 0],
  [0, "ENDBLK"],
  [0, "ENDSEC"],
  [0, "SECTION"], [2, "ENTITIES"],
  // Plain Hebrew text
  [0, "TEXT"], [8, "NOTES"], [10, 100], [20, 200], [40, 3], [1, "מגירות"],
  // MTEXT with formatting codes and a continuation chunk
  [0, "MTEXT"], [8, "NOTES"], [10, 100], [20, 180], [40, 3],
  [3, "{\\fArial|b0;קלפה\\P"], [1, "60}"],
  // Unicode-escaped text + degree code
  [0, "TEXT"], [8, "NOTES"], [10, 100], [20, 160], [40, 3], [1, "\\U+05DE\\U+05D3\\U+05E4\\U+05D9\\U+05DD 90%%d"],
  // Dimension: measured 60 (cm) -> 600 mm, text "<>" means use measured
  [0, "DIMENSION"], [8, "DIM"], [10, 0], [20, 80], [11, 30], [21, 84], [1, "<>"], [42, 60],
  // Dimension with override text and no measurement group: parse number (cm)
  [0, "DIMENSION"], [8, "DIM"], [11, 17.5], [21, 90], [1, "35"],
  // Geometry
  [0, "LINE"], [8, "WALL"], [10, 0], [20, 100], [11, 60], [21, 100],
  [0, "LWPOLYLINE"], [8, "CABINET"], [70, 1],
  [10, 0], [20, 0], [10, 60], [20, 0], [10, 60], [20, 72], [10, 0], [20, 72],
  [0, "CIRCLE"], [8, "SINK"], [10, 30], [20, 36], [40, 10],
  [0, "ARC"], [8, "DOOR"], [10, 30], [20, 36], [40, 15], [50, 0], [51, 90],
  // Block insert at x=200 (block text lands at 210,10; block line 200..260)
  [0, "INSERT"], [8, "CABINET"], [2, "CAB"], [10, 200], [20, 0], [41, 1], [42, 1], [50, 0],
  [0, "ATTRIB"], [8, "NOTES"], [10, 200], [20, 20], [40, 2.5], [1, "C01"], [2, "ID"],
  [0, "SEQEND"],
  // Paper-space text must be skipped because model space exists
  [0, "TEXT"], [67, 1], [8, "TITLE"], [10, 5], [20, 5], [40, 3], [1, "PAPER ONLY"],
  [0, "ENDSEC"],
  [0, "EOF"],
]);

const parsed = parseDxfDrawing(fixture, "kitchen.dxf");

// Units: cm -> mm conversion factor 10, no unit warning
assert.equal(parsed.units, "cm");
assert.equal(parsed.unitToMm, 10);
assert.equal(parsed.warnings.length, 0, `unexpected warnings: ${parsed.warnings.join("; ")}`);

// Dimensions: 60 cm measured -> 600 mm; override "35" cm -> 350 mm
assert.equal(parsed.dimensions.length, 2);
assert.equal(parsed.dimensions[0].valueMm, 600);
assert.equal(parsed.dimensions[0].text, "60");
assert.equal(parsed.dimensions[1].valueMm, 350);

// Texts: Hebrew kept, MTEXT formatting stripped, \U+ decoded, %%d -> °
const textValues = parsed.texts.map((t) => t.text);
assert.ok(textValues.includes("מגירות"), `texts: ${textValues.join(" | ")}`);
assert.ok(textValues.includes("קלפה 60"), `texts: ${textValues.join(" | ")}`);
assert.ok(textValues.includes("מדפים 90°"), `texts: ${textValues.join(" | ")}`);
assert.ok(textValues.includes("ID: C01"), `texts: ${textValues.join(" | ")}`);
assert.ok(!textValues.includes("PAPER ONLY"), "paper-space text should be skipped");

// Block recursion: block TEXT ארון shifted by insert point (200,0) -> (210,10)
const blockText = parsed.texts.find((t) => t.text === "ארון");
assert.ok(blockText, "block text missing");
assert.equal(blockText.x, 210);
assert.equal(blockText.y, 10);

// Segments: LINE 1 + closed LWPOLYLINE 4 + ARC(90°/10°) 9 + block LINE 1 = 15
assert.equal(parsed.segments.length, 15);
assert.equal(parsed.circles.length, 1);
assert.equal(parsed.circles[0].r, 10);

// Bounds include block line end (260,0) and top text (100,200)
assert.deepEqual(parsed.bounds, { minX: 0, minY: 0, maxX: 260, maxY: 200 });

// Extracted ground-truth lines: dimensions first, mm values, no paper text
const lines = dxfExtractedTextLines(parsed);
assert.ok(lines[0].startsWith("DIMENSION 600 mm"), `first line: ${lines[0]}`);
assert.ok(lines.some((l) => l.includes("DIMENSION 350 mm")), lines.join("\n"));
assert.ok(lines.some((l) => l.includes('TEXT "מגירות"')), lines.join("\n"));
assert.ok(!lines.some((l) => l.includes("PAPER ONLY")));
assert.equal(dxfExtractedTextLines(parsed, 2).length, 2);

// Scaled/rotated insert: block line 0..60 scaled x2 rotated 90° -> vertical
const transformed = parseDxfDrawing(
  dxf([
    [0, "SECTION"], [2, "HEADER"], [9, "$INSUNITS"], [70, 4], [0, "ENDSEC"],
    [0, "SECTION"], [2, "BLOCKS"],
    [0, "BLOCK"], [2, "B"], [10, 0], [20, 0],
    [0, "LINE"], [10, 0], [20, 0], [11, 60], [21, 0],
    [0, "ENDBLK"], [0, "ENDSEC"],
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "INSERT"], [2, "B"], [10, 100], [20, 100], [41, 2], [42, 2], [50, 90],
    [0, "ENDSEC"], [0, "EOF"],
  ]),
);
assert.equal(transformed.units, "mm");
assert.equal(transformed.segments.length, 1);
const seg = transformed.segments[0];
assert.ok(Math.abs(seg.x1 - 100) < 1e-6 && Math.abs(seg.y1 - 100) < 1e-6);
assert.ok(Math.abs(seg.x2 - 100) < 1e-6 && Math.abs(seg.y2 - 220) < 1e-6, JSON.stringify(seg));

// Unknown units: warning + unitToMm 1
const noUnits = parseDxfDrawing(
  dxf([
    [0, "SECTION"], [2, "ENTITIES"],
    [0, "LINE"], [10, 0], [20, 0], [11, 10], [21, 0],
    [0, "ENDSEC"], [0, "EOF"],
  ]),
);
assert.equal(noUnits.units, "unknown");
assert.equal(noUnits.unitToMm, 1);
assert.ok(noUnits.warnings.some((w) => w.includes("$INSUNITS")));

// Binary DXF and DWG are rejected with clear English guidance
assert.throws(
  () => parseDxfDrawing("AutoCAD Binary DXF\r\n\u001a\u0000binary-bytes", "plan.dxf"),
  /binary.*ASCII DXF/s,
);
assert.throws(
  () => parseDxfDrawing("AC1032\u0000\u0000dwg-bytes", "plan.dwg"),
  /DWG.*DXF/s,
);

// Rendering needs a browser canvas; in Node it must throw, not crash obscurely
assert.throws(() => renderDxfToDataUrl(parsed), /browser canvas/);

// Windows-1255 Hebrew DXF bytes decode to real Hebrew, not garble
{
  const hebrew1255 = new Uint8Array([0xee, 0xe2, 0xe9, 0xf8, 0xe5, 0xfa]); // מגירות in cp1255
  assert.equal(decodeDxfBytes(hebrew1255.buffer), "מגירות");
  const utf8 = new TextEncoder().encode("מגירות");
  assert.equal(decodeDxfBytes(utf8.buffer as ArrayBuffer), "מגירות");
}

// ELLIPSE + SPLINE geometry is not silently dropped (blank-page bug)
{
  const p = parseDxfDrawing(
    dxf([
      [0, "SECTION"], [2, "ENTITIES"],
      [0, "ELLIPSE"], [10, 50], [20, 50], [11, 30], [21, 0], [40, 0.5], [41, 0], [42, 6.2832],
      [0, "SPLINE"], [70, 0], [11, 0], [21, 0], [11, 50], [21, 20], [11, 100], [21, 0],
      [0, "ENDSEC"], [0, "EOF"],
    ]),
  );
  assert.ok(p.segments.length >= 50, `ellipse+spline segments: ${p.segments.length}`);
  assert.ok(p.bounds && p.bounds.maxX >= 100);
}

// Empty DXF (layout/XREF only) fails with clear guidance, not a blank page
assert.throws(
  () =>
    parseDxfDrawing(
      dxf([[0, "SECTION"], [2, "ENTITIES"], [0, "ENDSEC"], [0, "EOF"]]),
      "empty.dxf",
    ),
  /No readable lines.*Model space/s,
);

console.log("PASS: dxfImport.test.ts — all DXF import checks passed.");
