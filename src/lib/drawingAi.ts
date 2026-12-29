import {
  DEFAULT_DRAWING_AI_MODEL,
  DRAWING_RESPONSE_SCHEMA,
  DRAWING_SYSTEM_INSTRUCTION,
  buildDrawingAnalysisPrompt,
} from "./drawingAiPrompt";
import type { RawAiCabinetPayload, RawAiChainPayload } from "./drawingImport";

/**
 * AI transport for Drawing Import. Three ways, in order:
 * 1. Desktop app: Electron main process holds the user's Gemini key
 *    encrypted (safeStorage/DPAPI) and calls Google — works in the
 *    installed offline Windows app, key never reaches the renderer.
 * 2. Configured AI server URL (user's own deployment of server.ts).
 * 3. Same-origin /api/v1/drawing/analyze (web dev / hosted web app).
 *
 * The API key is NEVER stored here or in project/settings data (those get
 * shared/exported). Only the non-secret server URL + model name persist.
 */

export interface DrawingAiConfig {
  serverUrl: string;
  model: string;
}

const CONFIG_KEY = "cnc-drawing-ai-config";

export function loadDrawingAiConfig(): DrawingAiConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DrawingAiConfig>;
      return {
        serverUrl: typeof parsed.serverUrl === "string" ? parsed.serverUrl : "",
        model:
          typeof parsed.model === "string" && parsed.model.trim()
            ? parsed.model.trim()
            : DEFAULT_DRAWING_AI_MODEL,
      };
    }
  } catch {
    /* storage unavailable */
  }
  return { serverUrl: "", model: DEFAULT_DRAWING_AI_MODEL };
}

export function saveDrawingAiConfig(config: DrawingAiConfig): void {
  try {
    localStorage.setItem(
      CONFIG_KEY,
      JSON.stringify({ serverUrl: config.serverUrl.trim(), model: config.model.trim() }),
    );
  } catch {
    /* storage unavailable */
  }
}

export function isDesktopAiAvailable(): boolean {
  return Boolean(window.cncDesktop?.aiDrawing?.analyze);
}

export interface AnalyzeDrawingPageArgs {
  imageDataUrl: string;
  mimeType: string;
  fileName: string;
  pageIndex: number;
  viewHint: string;
  wallHint: string;
  knownDrawingIds: string[];
  extractedTexts?: string[];
}

export interface AnalyzeDrawingPageResult {
  viewKind?: string;
  wallLabel?: string;
  detectedUnit?: string;
  pageSummary?: string;
  cabinets: RawAiCabinetPayload[];
  dimensionChains: RawAiChainPayload[];
}

export async function analyzeDrawingPage(
  args: AnalyzeDrawingPageArgs,
): Promise<AnalyzeDrawingPageResult> {
  const config = loadDrawingAiConfig();
  const promptText = buildDrawingAnalysisPrompt({
    fileName: args.fileName,
    pageIndex: args.pageIndex,
    viewHint: args.viewHint,
    wallHint: args.wallHint,
    knownDrawingIds: args.knownDrawingIds,
    extractedTexts: args.extractedTexts,
  });

  // 1. Desktop: main process + encrypted key.
  const desktop = window.cncDesktop?.aiDrawing;
  if (desktop?.analyze) {
    const status = await desktop.status().catch(() => null);
    if (!status?.configured) {
      throw new Error(
        "No AI key saved in this app yet. Open AI Connection above and paste your Gemini key once — or use Send to Damo (no key needed).",
      );
    }
    const res = await desktop.analyze({
      imageDataUrl: args.imageDataUrl,
      mimeType: args.mimeType,
      promptText,
      systemInstruction: DRAWING_SYSTEM_INSTRUCTION,
      responseSchema: DRAWING_RESPONSE_SCHEMA,
      model: config.model,
    });
    if (!res.ok) throw new Error(res.error || "AI analysis failed in the desktop app.");
    return {
      viewKind: res.viewKind,
      wallLabel: res.wallLabel,
      detectedUnit: res.detectedUnit,
      pageSummary: res.pageSummary,
      cabinets: (res.cabinets ?? []) as RawAiCabinetPayload[],
      dimensionChains: (res.dimensionChains ?? []) as RawAiChainPayload[],
    };
  }

  // 2/3. Server URL or same-origin API.
  const base = config.serverUrl.trim().replace(/\/+$/, "");
  const url = `${base}/api/v1/drawing/analyze`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        imageDataUrl: args.imageDataUrl,
        mimeType: args.mimeType,
        fileName: args.fileName,
        pageIndex: args.pageIndex,
        viewHint: args.viewHint,
        wallHint: args.wallHint,
        knownDrawingIds: args.knownDrawingIds,
        extractedTexts: args.extractedTexts ?? [],
      }),
    });
  } catch {
    throw new Error(
      base
        ? `Cannot reach your AI server at ${base}. Check the address in AI Connection, or use Send to Damo.`
        : "AI server is not reachable here. In the Windows app, save your Gemini key in AI Connection — or use Send to Damo (no key needed).",
    );
  }
  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    viewKind?: string;
    wallLabel?: string;
    detectedUnit?: string;
    pageSummary?: string;
    cabinets?: RawAiCabinetPayload[];
    dimensionChains?: RawAiChainPayload[];
  };
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error || `Drawing analysis failed (HTTP ${response.status}).`);
  }
  return {
    viewKind: payload.viewKind,
    wallLabel: payload.wallLabel,
    detectedUnit: payload.detectedUnit,
    pageSummary: payload.pageSummary,
    cabinets: payload.cabinets ?? [],
    dimensionChains: payload.dimensionChains ?? [],
  };
}
