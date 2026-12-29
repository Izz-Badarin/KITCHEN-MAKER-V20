import { Router, type NextFunction, type Request, type Response } from "express";
import { getGeminiClient } from "../lib/geminiClient.ts";
import {
  DEFAULT_DRAWING_AI_MODEL,
  DRAWING_RESPONSE_SCHEMA,
  DRAWING_SYSTEM_INSTRUCTION,
  buildDrawingAnalysisPrompt,
} from "../../src/lib/drawingAiPrompt.ts";

const DRAWING_ANALYSIS_MODEL = process.env.GEMINI_MODEL?.trim() || DEFAULT_DRAWING_AI_MODEL;

const ALLOWED_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_BASE64_CHARS = 22_000_000; // ~16.5 MB binary

function createAnalyzeRateLimiter(maxRequests: number, windowMs: number) {
  const buckets = new Map<string, number[]>();
  const timer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [k, hits] of buckets.entries()) {
      const recent = hits.filter((t) => t > cutoff);
      if (recent.length === 0) buckets.delete(k);
      else buckets.set(k, recent);
    }
  }, windowMs);
  timer.unref();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip || req.socket.remoteAddress || "local";
    const now = Date.now();
    const recent = (buckets.get(key) ?? []).filter((t) => t > now - windowMs);
    if (recent.length >= maxRequests) {
      res.status(429).json({ error: "Too many drawing analysis requests. Wait a moment and retry." });
      return;
    }
    recent.push(now);
    buckets.set(key, recent);
    next();
  };
}

function parseDataUrl(dataUrl: string, fallbackMime?: string): { mimeType: string; base64: string } | null {
  const trimmed = dataUrl.trim();
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(trimmed);
  if (match) {
    return { mimeType: match[1], base64: match[2].replace(/\s+/g, "") };
  }
  if (fallbackMime && ALLOWED_MIMES.has(fallbackMime) && /^[A-Za-z0-9+/=\s]+$/.test(trimmed)) {
    return { mimeType: fallbackMime, base64: trimmed.replace(/\s+/g, "") };
  }
  return null;
}

function extractStatusAndMessage(err: unknown): { status: number; message: string; retryable: boolean } {
  const raw = err instanceof Error ? err.message : String(err);
  const obj = err as { status?: number; code?: string | number } | null;
  const code = typeof obj?.status === "number" ? obj.status : 0;

  if (code === 403 || /PERMISSION_DENIED/i.test(raw)) {
    return {
      status: 403,
      message: "API permission denied. Please verify the API key in AI Connection in the AI Drawing Import tab.",
      retryable: false,
    };
  }
  if (code === 400 && /API_KEY_INVALID|invalid api key/i.test(raw)) {
    return {
      status: 400,
      message: "Invalid API key. Please check your key in AI Connection in the AI Drawing Import tab.",
      retryable: false,
    };
  }
  if (code === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(raw)) {
    return {
      status: 429,
      message: "AI analysis quota or rate limit reached. Please retry in a moment or check AI Connection in the AI Drawing Import tab.",
      retryable: true,
    };
  }
  if (code === 404 || /NOT_FOUND/i.test(raw)) {
    return {
      status: 502,
      message: `Drawing analysis model (${DRAWING_ANALYSIS_MODEL}) was not found.`,
      retryable: false,
    };
  }
  if (code >= 500 || /ETIMEDOUT|ECONNRESET|fetch failed|overloaded|unavailable/i.test(raw)) {
    return {
      status: 503,
      message: "The drawing analysis service is temporarily unavailable. Please retry.",
      retryable: true,
    };
  }
  return {
    status: code >= 400 && code < 600 ? code : 500,
    message: raw || "Drawing analysis failed.",
    retryable: false,
  };
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export function createDrawingImportRouter(): Router {
  const router = Router();
  router.use(createAnalyzeRateLimiter(12, 60_000));

  router.post("/analyze", async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: "Drawing analysis is unavailable because no API key is configured in AI Connection in the AI Drawing Import tab.",
      });
      return;
    }

    const body = req.body as {
      imageDataUrl?: string;
      mimeType?: string;
      fileName?: string;
      pageIndex?: number;
      viewHint?: string;
      wallHint?: string;
      knownDrawingIds?: string[];
      extractedTexts?: string[];
    };

    if (!body?.imageDataUrl || typeof body.imageDataUrl !== "string") {
      res.status(400).json({ error: "Missing drawing image payload." });
      return;
    }

    if (body.imageDataUrl.length > MAX_BASE64_CHARS) {
      res.status(413).json({ error: "Drawing image is too large (max ~16 MB per page)." });
      return;
    }

    const parsed = parseDataUrl(body.imageDataUrl, body.mimeType);
    if (!parsed || !ALLOWED_MIMES.has(parsed.mimeType)) {
      res.status(400).json({ error: "Unsupported image format. Upload PDF, PNG, JPG, or WebP." });
      return;
    }

    const promptText = buildDrawingAnalysisPrompt({
      fileName: body.fileName,
      pageIndex: body.pageIndex,
      viewHint: body.viewHint,
      wallHint: body.wallHint,
      knownDrawingIds: body.knownDrawingIds,
      extractedTexts: Array.isArray(body.extractedTexts)
        ? body.extractedTexts.filter((v): v is string => typeof v === "string").slice(0, 300)
        : [],
    });
    const safeWallHint = typeof body.wallHint === "string" ? body.wallHint.slice(0, 60) : "";

    const maxAttempts = 3;
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const interaction = await ai.interactions.create({
          model: DRAWING_ANALYSIS_MODEL,
          system_instruction: DRAWING_SYSTEM_INSTRUCTION,
          store: false,
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: DRAWING_RESPONSE_SCHEMA,
          },
          input: [
            {
              type: "image",
              mime_type: parsed.mimeType,
              data: parsed.base64,
            },
            {
              type: "text",
              text: promptText,
            },
          ],
        });

        const rawText = interaction.output_text?.trim();
        if (!rawText) {
          res.status(502).json({ error: "The analysis returned an empty response. Please retry." });
          return;
        }

        let json: unknown;
        try {
          json = JSON.parse(rawText);
        } catch {
          const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(rawText);
          if (fenced) {
            json = JSON.parse(fenced[1].trim());
          } else {
            throw new Error("Could not parse structured JSON from drawing analysis.");
          }
        }

        if (!json || typeof json !== "object") {
          res.status(502).json({ error: "Invalid drawing analysis payload received." });
          return;
        }

        const payload = json as {
          viewKind?: string;
          wallLabel?: string;
          detectedUnit?: string;
          pageSummary?: string;
          cabinets?: unknown[];
          dimensionChains?: unknown[];
        };

        res.json({
          ok: true,
          model: DRAWING_ANALYSIS_MODEL,
          viewKind: payload.viewKind ?? "unknown",
          wallLabel: typeof payload.wallLabel === "string" ? payload.wallLabel : safeWallHint || "Wall A",
          detectedUnit: payload.detectedUnit ?? "unknown",
          pageSummary: typeof payload.pageSummary === "string" ? payload.pageSummary : "",
          cabinets: Array.isArray(payload.cabinets) ? payload.cabinets : [],
          dimensionChains: Array.isArray(payload.dimensionChains) ? payload.dimensionChains : [],
        });
        return;
      } catch (err) {
        lastError = err;
        const mapped = extractStatusAndMessage(err);
        if (!mapped.retryable || attempt === maxAttempts) {
          res.status(mapped.status).json({ error: mapped.message });
          return;
        }
        await sleep(500 * Math.pow(2, attempt - 1));
      }
    }

    const fallback = extractStatusAndMessage(lastError);
    res.status(fallback.status).json({ error: fallback.message });
  });

  return router;
}
