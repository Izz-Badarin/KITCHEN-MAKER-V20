import type { DrawingExtractedCabinet } from "../types";

/**
 * Manufacturing-critical drawing warnings: unverified dimensions that must
 * block CNC/nesting (via preflight) until the cabinet is verified on site
 * or an override is explicitly recorded. Deliberately narrow — ordinary
 * notes ("shelf count is an assumption, confirm", material info, position
 * notes) do NOT block. Only dimension/opening uncertainty tied to cutting.
 */
const CRITICAL_PATTERNS: RegExp[] = [
  /\bblocked\b/,
  /\bdo not cut\b/,
  /\bbefore cutting\b/,
  /\bnot dimensioned\b/,
  /\b(depth|width|height|dimension|opening|radius)\b[^.]*\b(unknown|unverified|assumption|assumed|not dimensioned|no dimension|no evidence)\b/,
  /\b(unknown|unverified)\b[^.]*\b(depth|width|height|dimension|opening)\b/,
  /\b(check|confirm|verify|template)\b[^.]*\bon site\b[^.]*\b(depth|width|height|dimension|radius)\b/,
  /\b(depth|width|height|dimension|radius)\b[^.]*\b(check|confirm|verify|template)\b[^.]*\bon site\b/,
  /\b(verify units|unit missing|check unit scale|looks like cm instead|unit.*ambiguous)\b/,
];

export function isCriticalDrawingWarning(text: string): boolean {
  const s = text.toLowerCase();
  return CRITICAL_PATTERNS.some((pattern) => pattern.test(s));
}

/**
 * Critical warnings carried from a drawing item onto its generated
 * cabinet. A cabinet the user marked Verified (status/verifiedAt) is
 * exempt: verification is the recorded way to clear the guard, and
 * regenerating after verifying produces an unblocked cabinet.
 */
export function criticalDrawingWarnings(
  item: Pick<
    DrawingExtractedCabinet,
    "warnings" | "fieldStatus" | "unitAmbiguous" | "status" | "verifiedAt"
  >,
): string[] {
  if (item.status === "verified" || item.verifiedAt) return [];
  const out: string[] = [];
  for (const field of ["widthMm", "heightMm", "depthMm"] as const) {
    const status = item.fieldStatus?.[field];
    if (status === "conflicting" || status === "missing") {
      const label = field.replace("Mm", "");
      out.push(`Drawing ${label} is ${status} — verify the ${label} before cutting.`);
    }
  }
  if (item.fieldStatus?.unit === "conflicting" || item.unitAmbiguous) {
    out.push("Drawing units are ambiguous — verify units before cutting.");
  }
  for (const warning of item.warnings ?? []) {
    if (isCriticalDrawingWarning(warning)) out.push(warning);
  }
  return Array.from(new Set(out));
}
