import type { NestGroup } from "./nesting";
import { idbGet, idbRemove, idbSet } from "./storage";

export interface SavedNestingSnapshot {
  groups: NestGroup[];
  partsSig: string;
  settingsSig: string;
  matKey: string;
  savedAt: number;
  skipNestSig?: string;
}

const STORAGE_PREFIX = "ccd_saved_nesting_v1::";
const memoryCache = new Map<string, SavedNestingSnapshot>();
const idbHydrationInFlight = new Map<string, Promise<SavedNestingSnapshot | null>>();
const mutationRev = new Map<string, number>();
type SavedNestingListener = (snap: SavedNestingSnapshot | null) => void;
const listenersByScope = new Map<string, Set<SavedNestingListener>>();

function storageKey(scope: string): string {
  return `${STORAGE_PREFIX}${scope || "default"}`;
}

function bumpRev(key: string): number {
  const next = (mutationRev.get(key) ?? 0) + 1;
  mutationRev.set(key, next);
  return next;
}

function notifyListeners(key: string, snap: SavedNestingSnapshot | null): void {
  const set = listenersByScope.get(key);
  if (!set || set.size === 0) return;
  for (const fn of [...set]) {
    try {
      fn(snap);
    } catch (err) {
      console.warn("[savedNesting] listener error", err);
    }
  }
}

/**
 * Subscribe to live saved-layout changes (save or clear) for a workspace scope.
 * Keeps Nesting, Sheet Prep, and CNC Output synchronized without auto re-nesting.
 */
export function subscribeSavedNesting(
  scope: string,
  listener: SavedNestingListener,
): () => void {
  const key = scope || "default";
  let set = listenersByScope.get(key);
  if (!set) {
    set = new Set();
    listenersByScope.set(key, set);
  }
  set.add(listener);
  return () => {
    const cur = listenersByScope.get(key);
    if (!cur) return;
    cur.delete(listener);
    if (cur.size === 0) listenersByScope.delete(key);
  };
}

export function getSavedNestingRev(scope = "default"): number {
  return mutationRev.get(scope || "default") ?? 0;
}

function normalizeSnapshot(raw: unknown): SavedNestingSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const parsed = raw as Partial<SavedNestingSnapshot>;
  if (!Array.isArray(parsed.groups) || parsed.groups.length === 0) return null;
  return {
    groups: parsed.groups as NestGroup[],
    partsSig: typeof parsed.partsSig === "string" ? parsed.partsSig : "",
    settingsSig: typeof parsed.settingsSig === "string" ? parsed.settingsSig : "",
    matKey: typeof parsed.matKey === "string" ? parsed.matKey : "all",
    savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : Date.now(),
    ...(typeof parsed.skipNestSig === "string" ? { skipNestSig: parsed.skipNestSig } : {}),
  };
}

/**
 * Synchronous read from memory cache or legacy localStorage.
 * For large 700+ part snapshots persisted in IndexedDB, call hydrateSavedNesting(scope).
 */
export function getSavedNesting(scope = "default"): SavedNestingSnapshot | null {
  const key = scope || "default";
  const inMem = memoryCache.get(key);
  if (inMem) return inMem;
  if (typeof window === "undefined" || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(storageKey(key));
    if (!raw) return null;
    const snap = normalizeSnapshot(JSON.parse(raw));
    if (!snap) return null;
    memoryCache.set(key, snap);
    return snap;
  } catch (err) {
    console.warn("[savedNesting] failed reading localStorage snapshot", err);
    return null;
  }
}

/**
 * Async hydration from IndexedDB (primary store for large 700+ part nestings).
 * Migrates legacy localStorage snapshots into IndexedDB on first read.
 * Never overwrites a newer in-memory mutation that occurred while hydrating.
 */
export function hydrateSavedNesting(scope = "default"): Promise<SavedNestingSnapshot | null> {
  const key = scope || "default";
  const inMem = memoryCache.get(key);
  if (inMem) return Promise.resolve(inMem);
  const existing = idbHydrationInFlight.get(key);
  if (existing) return existing;

  const startRev = mutationRev.get(key) ?? 0;
  const task = (async () => {
    try {
      if (typeof indexedDB !== "undefined") {
        const raw = await idbGet(storageKey(key));
        if ((mutationRev.get(key) ?? 0) !== startRev) {
          return memoryCache.get(key) ?? null;
        }
        if (raw) {
          const snap = normalizeSnapshot(JSON.parse(raw));
          if (snap) {
            memoryCache.set(key, snap);
            return snap;
          }
        }
      }
      if ((mutationRev.get(key) ?? 0) !== startRev) {
        return memoryCache.get(key) ?? null;
      }
      // Fallback: check legacy localStorage and migrate once into IndexedDB
      const legacy = getSavedNesting(key);
      if (legacy && typeof indexedDB !== "undefined") {
        void idbSet(storageKey(key), JSON.stringify(legacy));
      }
      return legacy;
    } catch (err) {
      console.warn("[savedNesting] failed hydrating IndexedDB snapshot", err);
      return memoryCache.get(key) ?? getSavedNesting(key);
    } finally {
      idbHydrationInFlight.delete(key);
    }
  })();

  idbHydrationInFlight.set(key, task);
  return task;
}

export interface SaveNestingResult {
  persisted: boolean;
  bytes: number;
  storage?: "localStorage" | "indexedDB" | "memory";
  reason?: string;
}

export function saveNestingSnapshot(scope: string, snapshot: SavedNestingSnapshot): SaveNestingResult {
  const key = scope || "default";
  memoryCache.set(key, snapshot);
  bumpRev(key);

  let serialized = "";
  try {
    serialized = JSON.stringify(snapshot);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to serialize nesting snapshot";
    console.warn("[savedNesting] serialize failed", err);
    notifyListeners(key, snapshot);
    return { persisted: false, bytes: 0, storage: "memory", reason: msg };
  }

  // Always mirror large & small snapshots into IndexedDB asynchronously (handles 50+ MB jobs cleanly)
  const hasIdb = typeof indexedDB !== "undefined";
  if (hasIdb) {
    void idbSet(storageKey(key), serialized).then((ok) => {
      if (!ok) console.warn("[savedNesting] IndexedDB write returned false for scope", key);
    });
  }

  let result: SaveNestingResult;
  // Fast synchronous path in localStorage only when under ~2 MB to avoid quota stalls
  if (typeof window !== "undefined" && window.localStorage && serialized.length <= 2_000_000) {
    try {
      window.localStorage.setItem(storageKey(key), serialized);
      result = { persisted: true, bytes: serialized.length, storage: "localStorage" };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Storage quota exceeded";
      // Remove any older smaller localStorage entry so sync reads cannot pull back stale sheets
      try {
        window.localStorage.removeItem(storageKey(key));
      } catch {
        // ignore cleanup error
      }
      if (hasIdb) {
        result = { persisted: true, bytes: serialized.length, storage: "indexedDB", reason: msg };
      } else {
        result = { persisted: false, bytes: serialized.length, storage: "memory", reason: msg };
      }
    }
  } else if (hasIdb) {
    // Clear stale smaller localStorage entry so future sync reads don't show outdated sheets
    try {
      window.localStorage?.removeItem(storageKey(key));
    } catch {
      // ignore cleanup error
    }
    result = { persisted: true, bytes: serialized.length, storage: "indexedDB" };
  } else {
    result = {
      persisted: false,
      bytes: serialized.length,
      storage: "memory",
      reason: "Snapshot too large for localStorage and IndexedDB is unavailable",
    };
  }

  notifyListeners(key, snapshot);
  return result;
}

export function clearSavedNesting(scope = "default"): void {
  const key = scope || "default";
  memoryCache.delete(key);
  bumpRev(key);
  if (typeof indexedDB !== "undefined") {
    void idbRemove(storageKey(key));
  }
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      window.localStorage.removeItem(storageKey(key));
    } catch (err) {
      console.warn("[savedNesting] failed clearing localStorage snapshot", err);
    }
  }
  notifyListeners(key, null);
}
