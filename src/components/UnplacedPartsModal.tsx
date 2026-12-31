import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Search, X } from "lucide-react";
import type { Settings } from "../types";
import { MATERIAL_LABEL } from "../types";
import { partMatName, plyMaterialById } from "../lib/defaults";
import type { NestGroup, UnplacedPart } from "../lib/nesting";
import { Btn, Chip } from "./ui";

export interface UnplacedRow extends UnplacedPart {
  groupKey: string;
  matId: string | null;
  indexInGroup: number;
}

interface UnplacedPartsModalProps {
  open: boolean;
  onClose: () => void;
  groups: NestGroup[];
  settings: Settings;
  onOpenCutList?: () => void;
  onSetUnlimitedAndRenest?: () => void;
  onInsertUnplaced?: (groupKey?: string) => void;
  onInsertSingleUnplaced?: (groupKey: string, indexInGroup: number) => void;
  onMoveUnplacedToCut?: (groupKey?: string) => void;
  onMoveSingleUnplacedToCut?: (groupKey: string, indexInGroup: number) => void;
}

function unplacedMatLabel(row: UnplacedRow, settings: Settings): string {
  if (row.material === "back" || row.material === "plywood") {
    const m = plyMaterialById(settings, row.matId);
    const name = row.material === "back"
      ? partMatName(settings, { material: "back", matId: row.matId })
      : m ? m.name : "Plywood";
    return `${name} — ${row.thickness}mm`;
  }
  return `${MATERIAL_LABEL[row.material]} — ${row.thickness}mm`;
}

export function UnplacedPartsModal({
  open,
  onClose,
  groups,
  settings,
  onOpenCutList,
  onSetUnlimitedAndRenest,
  onInsertUnplaced,
  onInsertSingleUnplaced,
  onMoveUnplacedToCut,
  onMoveSingleUnplacedToCut,
}: UnplacedPartsModalProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [filterMat, setFilterMat] = useState("all");

  useEffect(() => {
    if (!open) return;
    setSearchQuery("");
    setFilterMat("all");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const rows = useMemo<UnplacedRow[]>(() => {
    const out: UnplacedRow[] = [];
    for (const g of groups) {
      (g.unplacedParts ?? []).forEach((u, indexInGroup) => {
        out.push({ ...u, groupKey: g.key, matId: g.matId, indexInGroup });
      });
    }
    return out;
  }, [groups]);

  const matOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of rows) {
      if (!seen.has(r.groupKey)) seen.set(r.groupKey, unplacedMatLabel(r, settings));
    }
    return [...seen.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [rows, settings]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((r) => {
      if (filterMat !== "all" && r.groupKey !== filterMat) return false;
      if (!q) return true;
      const sz = `${Math.round(r.w)}x${Math.round(r.h)} ${Math.round(r.w)}×${Math.round(r.h)}`;
      return `${r.name} ${r.cabName} ${r.reason} ${sz}`.toLowerCase().includes(q);
    });
  }, [rows, filterMat, searchQuery]);

  const hasSheetLimitRow = useMemo(
    () => rows.some((r) => /sheet limit/i.test(r.reason)),
    [rows],
  );

  const insertableCount = useMemo(
    () => (filterMat === "all" ? rows : filtered).filter((r) => Boolean(r.part)).length,
    [rows, filtered, filterMat],
  );

  if (!open) return null;

  return (
    <div
      data-esc-layer="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="Unplaced Parts"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/65 dark:bg-[#050911]/80 p-3 sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-[6px] border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#0b121e] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-white/[0.08] bg-slate-50/90 dark:bg-[#09101a] px-4 py-3">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <AlertTriangle size={16} className="shrink-0 text-rose-600 dark:text-rose-400" />
              <h2 className="font-display text-[14px] font-semibold text-ink-100">
                Unplaced Parts
              </h2>
              <Chip tone="red">{rows.length} pcs</Chip>
            </div>
            <p className="text-[11.5px] text-ink-400">
              {insertableCount > 0
                ? "Add returned parts back into open space on existing sheets, or move them to Cut List (Cut) to skip NC export for now and unblock your other sheets."
                : "These parts could not fit onto any sheet. Review the reason, or move them to Cut List (Cut) to skip NC export for now. You can restore them anytime."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Unplaced Parts modal"
            className="shrink-0 rounded-[4px] p-1 text-ink-400 hover:bg-slate-200/70 hover:text-ink-100 dark:hover:bg-white/[0.08]"
          >
            <X size={16} />
          </button>
        </div>

        {rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#0b121e] px-4 py-2.5">
            <label className="relative flex-1 min-w-[180px] max-w-xs">
              <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search part, cabinet, reason…"
                aria-label="Search unplaced parts"
                className="inp !w-full !pl-8 !pr-7 !py-1.5 text-[12px]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-400 hover:text-ink-100"
                >
                  <X size={12} />
                </button>
              )}
            </label>
            <select
              value={filterMat}
              onChange={(e) => setFilterMat(e.target.value)}
              aria-label="Filter unplaced parts by material"
              className="inp !w-auto !py-1.5 !px-2 text-[12px]"
            >
              <option value="all">All materials</option>
              {matOptions.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
            {(searchQuery || filterMat !== "all") && (
              <Btn size="sm" variant="ghost" onClick={() => { setSearchQuery(""); setFilterMat("all"); }}>
                Clear filters
              </Btn>
            )}
          </div>
        )}

        <div className="min-h-[180px] flex-1 overflow-auto bg-white dark:bg-[#0b121e]">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center text-[13px] text-ink-400">
              {rows.length === 0 ? "No unplaced parts." : "No unplaced parts match your filters."}
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-[12px]">
              <thead className="sticky top-0 z-10 bg-slate-100/95 dark:bg-[#0f1726] text-[10.5px] font-semibold uppercase tracking-[0.04em] text-ink-400">
                <tr className="border-b border-slate-200 dark:border-white/[0.08]">
                  <th className="px-4 py-2">Part</th>
                  <th className="px-3 py-2">Cabinet</th>
                  <th className="px-3 py-2">Material</th>
                  <th className="px-3 py-2 text-right">Size (mm)</th>
                  <th className="px-4 py-2">Reason</th>
                  {(onInsertSingleUnplaced || onMoveSingleUnplacedToCut) && <th className="px-3 py-2 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/75 dark:divide-white/[0.06]">
                {filtered.map((r, idx) => (
                  <tr key={`${r.groupKey}-${r.cabName}-${r.name}-${idx}`} className="hover:bg-rose-50/40 dark:hover:bg-rose-500/[0.05]">
                    <td className="px-4 py-2 font-medium text-ink-100">{r.name}</td>
                    <td className="px-3 py-2 text-ink-200">{r.cabName}</td>
                    <td className="px-3 py-2 text-[11.5px] text-ink-300">{unplacedMatLabel(r, settings)}</td>
                    <td className="px-3 py-2 text-right font-mono text-[11.5px] tabular-nums text-ink-200 whitespace-nowrap">
                      {Math.round(r.w * 10) / 10} × {Math.round(r.h * 10) / 10}
                    </td>
                    <td className="px-4 py-2 text-[11.5px] text-rose-700 dark:text-rose-300">{r.reason}</td>
                    {(onInsertSingleUnplaced || onMoveSingleUnplacedToCut) && (
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {onInsertSingleUnplaced && r.part && (
                            <Btn
                              size="sm"
                              variant="default"
                              onClick={() => onInsertSingleUnplaced(r.groupKey, r.indexInGroup)}
                              title="Add this part into existing open space (or append a new sheet) without moving other parts"
                            >
                              Add to Nest
                            </Btn>
                          )}
                          {onMoveSingleUnplacedToCut && (
                            <Btn
                              size="sm"
                              variant="ok"
                              onClick={() => onMoveSingleUnplacedToCut(r.groupKey, r.indexInGroup)}
                              title="Move this part to Cut List → Cut and exclude it from nesting & NC export (restore anytime)"
                            >
                              Move to Cut
                            </Btn>
                          )}
                          {!onMoveSingleUnplacedToCut && (!onInsertSingleUnplaced || !r.part) && (
                            <span className="text-[10.5px] text-ink-500">—</span>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-white/[0.08] bg-slate-50/90 dark:bg-[#09101a] px-4 py-2.5">
          <div className="font-mono text-[11px] tabular-nums text-ink-400">
            Showing {filtered.length} of {rows.length} unplaced part{rows.length === 1 ? "" : "s"}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {insertableCount > 0 && onInsertUnplaced && (
              <Btn
                size="sm"
                variant="primary"
                onClick={() => onInsertUnplaced(filterMat === "all" ? undefined : filterMat)}
                title="Insert returned parts into existing open pockets first, adding new sheet(s) at the end only for leftovers"
              >
                Add {filterMat === "all" ? "All" : "Filtered"} to Nest ({insertableCount})
              </Btn>
            )}
            {(filterMat === "all" ? rows.length : filtered.length) > 0 && onMoveUnplacedToCut && (
              <Btn
                size="sm"
                variant="ok"
                onClick={() => onMoveUnplacedToCut(filterMat === "all" ? undefined : filterMat)}
                title="Move these unplaced parts to Cut List → Cut and exclude them from nesting & NC export so remaining sheets export cleanly. Restore anytime."
              >
                Move {filterMat === "all" ? "All" : "Filtered"} to Cut ({filterMat === "all" ? rows.length : filtered.length})
              </Btn>
            )}
            {hasSheetLimitRow && onSetUnlimitedAndRenest && (
              <Btn
                size="sm"
                variant="primary"
                onClick={() => {
                  onClose();
                  onSetUnlimitedAndRenest();
                }}
              >
                Set Max Sheets to 0 &amp; Re-nest
              </Btn>
            )}
            {onOpenCutList && (
              <Btn size="sm" variant="ghost" onClick={() => { onClose(); onOpenCutList(); }}>
                Open Cut List
              </Btn>
            )}
            <Btn size="sm" variant="default" onClick={onClose}>
              Close
            </Btn>
          </div>
        </div>
      </div>
    </div>
  );
}
