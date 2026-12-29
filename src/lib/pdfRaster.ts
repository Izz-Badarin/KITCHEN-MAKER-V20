import * as pdfjsLib from "pdfjs-dist";
// Inline the pdf.js worker CODE as text and start it from a blob: URL.
// The previous `?url` import became a huge data: URI in the single-file
// build, and the app CSP (script-src 'self' 'unsafe-inline' blob:) blocks
// data: scripts — so the worker AND pdf.js's fake-worker fallback both
// failed in the packaged app ("Setting up fake worker failed") and every
// PDF import died. blob: workers are allowed by the CSP.
import pdfjsWorkerCode from "pdfjs-dist/build/pdf.worker.min.mjs?raw";

let pdfWorkerReady = false;

function ensurePdfWorker(): void {
  if (pdfWorkerReady) return;
  const blobUrl = URL.createObjectURL(
    new Blob([pdfjsWorkerCode], { type: "text/javascript" }),
  );
  try {
    pdfjsLib.GlobalWorkerOptions.workerPort = new Worker(blobUrl, {
      type: "module",
    });
  } catch {
    // Older engines without module workers: let pdf.js spawn it itself.
    pdfjsLib.GlobalWorkerOptions.workerSrc = blobUrl;
  }
  pdfWorkerReady = true;
}

/** Short, simple-English reason — never dump data URIs / stack noise. */
export function friendlyImportError(err: unknown, fileName: string): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const clean = raw
    .replace(/data:[^\s"']+/g, "(inline data)")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
  if (/password/i.test(raw)) {
    return `${fileName}: this PDF is password protected. Remove the password, then upload again.`;
  }
  if (/invalid pdf|missing pdf|corrupt|damaged/i.test(raw)) {
    return `${fileName}: this PDF file looks damaged. Export/save it again as PDF, then upload again. (${clean})`;
  }
  if (/worker/i.test(raw)) {
    return `${fileName}: the PDF reader could not start. Close and reopen the app, then try again. (${clean})`;
  }
  if (!clean) return `${fileName}: could not read this file.`;
  return clean.startsWith(fileName) || clean.includes(`"${fileName}"`)
    ? clean
    : `${fileName}: ${clean}`;
}

export interface RasterizedDrawingPage {
  pageIndex: number;
  pageCount: number;
  widthPx: number;
  heightPx: number;
  mimeType: string;
  dataUrl: string;
  sourceKind: "pdf" | "image" | "dxf";
  /** Exact texts from the PDF text layer (empty for images/scans). */
  extractedTexts: string[];
}

const MAX_RENDER_DIM = 2200;
const MAX_PDF_PAGES = 12;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read image file."));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file."));
    reader.readAsDataURL(file);
  });
}

function getImageDimensions(dataUrl: string): Promise<{ widthPx: number; heightPx: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ widthPx: img.naturalWidth || 1200, heightPx: img.naturalHeight || 800 });
    img.onerror = () => reject(new Error("Failed to decode image dimensions."));
    img.src = dataUrl;
  });
}

function downscaleImageIfNeeded(
  dataUrl: string,
  mimeType: string,
  widthPx: number,
  heightPx: number,
): Promise<{ dataUrl: string; widthPx: number; heightPx: number; mimeType: string }> {
  const maxSide = Math.max(widthPx, heightPx);
  if (maxSide <= MAX_RENDER_DIM) {
    return Promise.resolve({ dataUrl, widthPx, heightPx, mimeType });
  }
  const scale = MAX_RENDER_DIM / maxSide;
  const targetW = Math.max(1, Math.round(widthPx * scale));
  const targetH = Math.max(1, Math.round(heightPx * scale));
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Canvas context unavailable for image scaling."));
        return;
      }
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const outMime = mimeType === "image/png" ? "image/png" : "image/jpeg";
      resolve({
        dataUrl: canvas.toDataURL(outMime, 0.92),
        widthPx: targetW,
        heightPx: targetH,
        mimeType: outMime,
      });
    };
    img.onerror = () => reject(new Error("Could not scale image."));
    img.src = dataUrl;
  });
}

/**
 * Rasterizes an uploaded architectural drawing (PDF, PNG, or JPG) in the browser
 * into crisp PNG/JPEG data URLs suitable for interactive zoom/pan viewing and AI analysis.
 */
export async function rasterizeDrawingFile(
  file: File,
  onProgress?: (label: string, ratio: number) => void,
): Promise<RasterizedDrawingPage[]> {
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

  if (!isPdf) {
    onProgress?.(`Loading ${file.name}...`, 0.35);
    const rawUrl = await readFileAsDataUrl(file);
    const dims = await getImageDimensions(rawUrl);
    const mime = file.type === "image/png" ? "image/png" : "image/jpeg";
    const scaled = await downscaleImageIfNeeded(rawUrl, mime, dims.widthPx, dims.heightPx);
    onProgress?.(`Ready: ${file.name}`, 1);
    return [
      {
        pageIndex: 0,
        pageCount: 1,
        widthPx: scaled.widthPx,
        heightPx: scaled.heightPx,
        mimeType: scaled.mimeType,
        dataUrl: scaled.dataUrl,
        sourceKind: "image",
        extractedTexts: [],
      },
    ];
  }

  onProgress?.(`Opening PDF ${file.name}...`, 0.1);
  const bytes = await file.arrayBuffer();
  ensurePdfWorker();
  let pdf: Awaited<ReturnType<typeof pdfjsLib.getDocument>["promise"]>;
  try {
    pdf = await pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;
  } catch (firstErr) {
    // One retry with a fresh worker (a previous failed import can leave
    // pdf.js's worker in a bad state). Then report a clear reason.
    try {
      pdfWorkerReady = false;
      pdfjsLib.GlobalWorkerOptions.workerPort = null;
      ensurePdfWorker();
      pdf = await pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;
    } catch {
      throw new Error(friendlyImportError(firstErr, file.name));
    }
  }
  const count = Math.min(pdf.numPages, MAX_PDF_PAGES);
  const pages: RasterizedDrawingPage[] = [];

  for (let p = 1; p <= count; p++) {
    onProgress?.(`Rendering page ${p} of ${count}...`, p / (count + 1));
    const page = await pdf.getPage(p);
    const baseViewport = page.getViewport({ scale: 1 });
    // Cap the long side at MAX_RENDER_DIM even for huge CAD sheets: the old
    // scale floor of 1.2 rendered ~2900px-wide pages, and PNG-encoding +
    // storing them took tens of seconds (looked like "import not working").
    const targetScale = Math.min(2.6, MAX_RENDER_DIM / Math.max(baseViewport.width, baseViewport.height, 1));
    const viewport = page.getViewport({ scale: targetScale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error(`Could not create canvas to render PDF page ${p}.`);
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    // JPEG on white: far smaller/faster to encode, store and display than
    // PNG for a full drawing sheet, still sharp at 2200px for AI reading.
    const dataUrl = canvas.toDataURL("image/jpeg", 0.92);

    // Exact printed texts from the PDF text layer (dimensions, Hebrew labels).
    // Scanned PDFs have none — then the AI/Damo reads the image only.
    let extractedTexts: string[] = [];
    try {
      const textContent = await page.getTextContent();
      const seen = new Set<string>();
      for (const item of textContent.items) {
        const str = "str" in item ? String(item.str).trim() : "";
        if (str && !seen.has(str)) {
          seen.add(str);
          extractedTexts.push(str);
        }
        if (extractedTexts.length >= 300) break;
      }
    } catch {
      extractedTexts = [];
    }
    pages.push({
      pageIndex: p - 1,
      pageCount: pdf.numPages,
      widthPx: canvas.width,
      heightPx: canvas.height,
      mimeType: "image/jpeg",
      dataUrl,
      sourceKind: "pdf",
      extractedTexts,
    });
    page.cleanup();
  }

  onProgress?.(`Rendered ${count} page${count === 1 ? "" : "s"}.`, 1);
  try {
    // cleanup() only — destroying the loading task would kill the shared
    // worker port and break the next PDF import.
    await pdf.cleanup();
  } catch {
    /* cleanup is best-effort */
  }
  return pages;
}

/**
 * Extracts a cropped PNG data URL for a normalized 0..1 bounding box with gentle padding,
 * used in the side-by-side Verify in 3D review view.
 */
export function cropImageRegion(
  sourceDataUrl: string,
  box: { x: number; y: number; w: number; h: number },
  padRatio = 0.08,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const iw = img.naturalWidth;
      const ih = img.naturalHeight;
      const padX = box.w * padRatio;
      const padY = box.h * padRatio;
      const sx = Math.max(0, (box.x - padX) * iw);
      const sy = Math.max(0, (box.y - padY) * ih);
      const sw = Math.min(iw - sx, (box.w + padX * 2) * iw);
      const sh = Math.min(ih - sy, (box.h + padY * 2) * ih);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(sw));
      canvas.height = Math.max(1, Math.round(sh));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Canvas context unavailable for crop."));
        return;
      }
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => reject(new Error("Could not crop source drawing image."));
    img.src = sourceDataUrl;
  });
}
