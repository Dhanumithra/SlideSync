import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import JSZip from "jszip";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export const SAMPLE_DECK_DATA = [
  {
    id: "sample-1",
    tag: "01 · Executive Summary",
    title: "Q4 Platform Scale & Latency Review",
    bullets: [
      "Global edge routing cut p99 websocket handshake time from 210ms to 64ms.",
      "Zero-install browser architecture eliminates native client friction across mobile & desktop.",
      "Normalized vector sync keeps bandwidth under 4 KB/s during live pointer telemetry.",
    ],
    note: "Welcome everyone. Today we review our Q4 latency milestones and live collaboration architecture.",
  },
  {
    id: "sample-2",
    tag: "02 · Core Projection",
    title: "Aspect-Locked Coordinate Geometry",
    bullets: [
      "Touch coordinates normalize into dimensionless [0, 1] space on the mobile controller.",
      "Both stage and mobile preview lock to identical slide aspect ratios for 1:1 stroke accuracy.",
      "High-DPI HTML5 canvases scale smoothly across Retina and 4K projector displays.",
    ],
    code: `function normalizePoint(clientX, clientY, rect) {
  const x = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  const y = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
  return { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) };
}`,
    note: "Highlight how [0, 1] normalization guarantees circles drawn on a phone stay perfectly round on a widescreen stage.",
  },
  {
    id: "sample-3",
    tag: "03 · Real-Time Sync",
    title: "Throttled Telemetry & Isolated State",
    bullets: [
      "Laser pointer coordinates rate-limit at 30ms with GPU-composited interpolation.",
      "Minimum-distance filtering (Δd ≥ 0.004) drops micro-jitter before network writes.",
      "Per-slide annotation buckets preserve ink cleanly when navigating back and forth.",
    ],
    note: "Demonstrate the red laser pointer around the bullet points, then switch to Draw mode to underline a key metric.",
  },
  {
    id: "sample-4",
    tag: "04 · System Diagramming",
    title: "Instant Whiteboard & Export Pipeline",
    bullets: [
      "One tap switches from slides to an isolated dot-grid whiteboard without losing slide ink.",
      "Chronological push IDs enable conflict-free multi-device undo across sessions.",
      "Export Annotated Slide composites high-res slide layers + ink into a single PNG.",
    ],
    note: "Tap Board Mode on the remote to sketch a quick microservice flow, then return to Slide 5 to close.",
  },
  {
    id: "sample-5",
    tag: "05 · Next Steps",
    title: "2027 Roadmap & Q&A",
    bullets: [
      "Drop any .pdf, .pptx, or image slide deck onto the Host stage to start presenting.",
      "Upload slides stay strictly in local browser memory — zero file storage servers required.",
      "Questions & Live Demo.",
    ],
    note: "Thank the audience and open the floor for questions.",
  },
];

export function createSampleDeck() {
  const speakerNotes = {};
  const slides = SAMPLE_DECK_DATA.map((item, index) => {
    speakerNotes[String(index)] = item.note || "";
    return {
      id: item.id,
      index,
      kind: "structured",
      aspectRatio: 16 / 9,
      tag: item.tag,
      title: item.title,
      bullets: item.bullets,
      code: item.code || "",
      images: [],
    };
  });

  return {
    title: "Q4 Platform Review (Sample Deck)",
    sourceType: "sample",
    slides,
    speakerNotes,
    warning: null,
    cleanup: () => {},
  };
}

function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  let line = "";
  let currentY = y;

  for (let i = 0; i < words.length; i++) {
    const testLine = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(testLine).width > maxWidth && line) {
      ctx.fillText(line, x, currentY);
      line = words[i];
      currentY += lineHeight;
    } else {
      line = testLine;
    }
  }
  if (line) {
    ctx.fillText(line, x, currentY);
    currentY += lineHeight;
  }
  return currentY;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load slide image"));
    img.src = src;
  });
}

function compressCanvasToJpeg(canvas, maxBytes = 190000) {
  let url = canvas.toDataURL("image/jpeg", 0.5);
  if (url.length > maxBytes) {
    url = canvas.toDataURL("image/jpeg", 0.35);
  }
  if (url.length > maxBytes) {
    url = canvas.toDataURL("image/jpeg", 0.22);
  }
  return url;
}

/**
 * Renders a structured (Sample or PPTX) slide onto an HTML5 canvas so both
 * Host PNG export and Mobile compressed JPEG preview look crisp and identical.
 */
export async function renderStructuredSlideToCanvas(slide, targetWidth = 1280) {
  const aspect = slide.aspectRatio || 16 / 9;
  const width = targetWidth;
  const height = Math.round(targetWidth / aspect);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  // Obsidian studio backdrop
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, "#111520");
  grad.addColorStop(0.55, "#0B0D12");
  grad.addColorStop(1, "#141824");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle gold accent glow
  const glow = ctx.createRadialGradient(width * 0.9, height * 0.1, 0, width * 0.9, height * 0.1, width * 0.35);
  glow.addColorStop(0, "rgba(245, 158, 11, 0.14)");
  glow.addColorStop(1, "rgba(245, 158, 11, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  const pad = Math.round(width * 0.065);
  let cursorY = Math.round(height * 0.14);

  if (slide.tag) {
    ctx.fillStyle = "#fbbf24";
    ctx.font = `600 ${Math.round(width * 0.017)}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(slide.tag.toUpperCase(), pad, cursorY);
    cursorY += Math.round(height * 0.085);
  }

  ctx.fillStyle = "#fafafa";
  ctx.font = `700 ${Math.round(width * 0.04)}px system-ui, -apple-system, sans-serif`;
  cursorY = wrapCanvasText(
    ctx,
    slide.title || `Slide ${slide.index + 1}`,
    pad,
    cursorY,
    width - pad * 2,
    Math.round(width * 0.048)
  );
  cursorY += Math.round(height * 0.03);

  const hasImage = Array.isArray(slide.images) && slide.images.length > 0;
  const contentMaxWidth = hasImage ? Math.round((width - pad * 2) * 0.56) : width - pad * 2;

  ctx.fillStyle = "#d4d4d8";
  const bulletSize = Math.round(width * 0.021);
  ctx.font = `400 ${bulletSize}px system-ui, -apple-system, sans-serif`;
  const lineH = Math.round(bulletSize * 1.48);

  for (const bullet of (slide.bullets || []).slice(0, 7)) {
    if (cursorY > height - pad) break;
    ctx.fillStyle = "#f59e0b";
    ctx.beginPath();
    ctx.arc(pad + 6, cursorY - bulletSize * 0.32, Math.max(3, width * 0.004), 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#e4e4e7";
    cursorY = wrapCanvasText(ctx, bullet, pad + Math.round(width * 0.022), cursorY, contentMaxWidth - Math.round(width * 0.022), lineH);
    cursorY += Math.round(height * 0.018);
  }

  if (hasImage) {
    try {
      const img = await loadImage(slide.images[0]);
      const boxX = pad + contentMaxWidth + Math.round(width * 0.03);
      const boxW = width - pad - boxX;
      const boxY = Math.round(height * 0.25);
      const boxH = Math.round(height * 0.6);
      const scale = Math.min(boxW / img.naturalWidth, boxH / img.naturalHeight);
      const drawW = img.naturalWidth * scale;
      const drawH = img.naturalHeight * scale;
      ctx.drawImage(img, boxX + (boxW - drawW) / 2, boxY + (boxH - drawH) / 2, drawW, drawH);
    } catch {
      // ignore missing media image
    }
  }

  return canvas;
}

/**
 * Generates a lightweight <=640px JPEG thumbnail for Firebase activeSlidePreview
 * and returns { previewUrl, aspectRatio }.
 */
export async function generateSlidePreview(slide) {
  if (!slide) return { previewUrl: "", aspectRatio: 16 / 9 };

  if (slide.cachedPreviewUrl && slide.aspectRatio) {
    return { previewUrl: slide.cachedPreviewUrl, aspectRatio: slide.aspectRatio };
  }

  const maxWidth = 640;

  if (slide.kind === "pdf" && slide.pdfDoc) {
    const page = await slide.pdfDoc.getPage(slide.pageNumber);
    const baseViewport = page.getViewport({ scale: 1 });
    const aspectRatio = baseViewport.width / baseViewport.height || 16 / 9;
    const scale = Math.min(1.5, maxWidth / baseViewport.width);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
    }

    const previewUrl = compressCanvasToJpeg(canvas);
    slide.aspectRatio = aspectRatio;
    slide.cachedPreviewUrl = previewUrl;
    return { previewUrl, aspectRatio };
  }

  if (slide.kind === "image" && slide.imageUrl) {
    const img = await loadImage(slide.imageUrl);
    const aspectRatio = img.naturalWidth / img.naturalHeight || 16 / 9;
    const width = Math.min(maxWidth, img.naturalWidth || maxWidth);
    const height = Math.max(1, Math.round(width / aspectRatio));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#0b0d12";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
    }

    const previewUrl = compressCanvasToJpeg(canvas);
    slide.aspectRatio = aspectRatio;
    slide.cachedPreviewUrl = previewUrl;
    return { previewUrl, aspectRatio };
  }

  const canvas = await renderStructuredSlideToCanvas(slide, maxWidth);
  const previewUrl = compressCanvasToJpeg(canvas);
  const aspectRatio = slide.aspectRatio || 16 / 9;
  slide.cachedPreviewUrl = previewUrl;
  return { previewUrl, aspectRatio };
}

/**
 * Renders a crisp high-resolution canvas for PDF slides on the Host stage or PNG export.
 */
export async function renderPdfPageToCanvas(slide, targetWidth = 1920) {
  if (!slide?.pdfDoc) return null;
  const page = await slide.pdfDoc.getPage(slide.pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = Math.min(3, Math.max(1, targetWidth / baseViewport.width));
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
  }
  return canvas;
}

async function parsePdfFile(file) {
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: buffer });
  const pdfDoc = await loadingTask.promise;

  if (!pdfDoc || pdfDoc.numPages < 1) {
    throw new Error("The uploaded PDF contains no pages.");
  }

  const firstPage = await pdfDoc.getPage(1);
  const vp1 = firstPage.getViewport({ scale: 1 });
  const defaultAspect = vp1.width / vp1.height || 16 / 9;

  const slides = [];
  const speakerNotes = {};
  for (let p = 1; p <= pdfDoc.numPages; p++) {
    slides.push({
      id: `pdf-p-${p}`,
      index: p - 1,
      kind: "pdf",
      pageNumber: p,
      pdfDoc,
      aspectRatio: defaultAspect,
    });
    speakerNotes[String(p - 1)] = "";
  }

  return {
    title: file.name,
    sourceType: "pdf",
    slides,
    speakerNotes,
    warning: null,
    cleanup: () => {
      pdfDoc.destroy().catch(() => {});
    },
  };
}

function getElementsByLocalName(root, localName) {
  const all = root.getElementsByTagName("*");
  const matched = [];
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName === localName) {
      matched.push(all[i]);
    }
  }
  return matched;
}

function resolveZipPath(baseDir, relativeTarget) {
  const parts = `${baseDir}/${relativeTarget}`.split("/");
  const stack = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") stack.pop();
    else stack.push(part);
  }
  return stack.join("/");
}

async function parsePptxFile(file) {
  const buffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buffer);
  const parser = new DOMParser();

  let aspectRatio = 16 / 9;
  const orderedSlidePaths = [];

  // 1. Read presentation.xml for exact slide order and dimensions
  const presXmlText = await zip.file("ppt/presentation.xml")?.async("text");
  const presRelsText = await zip.file("ppt/_rels/presentation.xml.rels")?.async("text");

  if (presXmlText) {
    const presDoc = parser.parseFromString(presXmlText, "application/xml");
    const sldSz = getElementsByLocalName(presDoc, "sldSz")[0];
    if (sldSz) {
      const cx = Number(sldSz.getAttribute("cx"));
      const cy = Number(sldSz.getAttribute("cy"));
      if (cx > 0 && cy > 0) {
        aspectRatio = cx / cy;
      }
    }

    if (presRelsText) {
      const relsDoc = parser.parseFromString(presRelsText, "application/xml");
      const relMap = new Map();
      for (const rel of getElementsByLocalName(relsDoc, "Relationship")) {
        const id = rel.getAttribute("Id");
        const target = rel.getAttribute("Target");
        if (id && target) relMap.set(id, target);
      }

      for (const sldId of getElementsByLocalName(presDoc, "sldId")) {
        const rId =
          sldId.getAttribute("r:id") ||
          sldId.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
        const target = rId ? relMap.get(rId) : null;
        if (target) {
          orderedSlidePaths.push(resolveZipPath("ppt", target));
        }
      }
    }
  }

  // Fallback to numeric slide sorting if presentation.xml relationships weren't resolved
  if (orderedSlidePaths.length === 0) {
    const fallback = Object.keys(zip.files)
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    orderedSlidePaths.push(...fallback);
  }

  if (orderedSlidePaths.length === 0) {
    throw new Error("No slides found inside the .pptx archive.");
  }

  const createdUrls = [];
  const slides = [];
  const speakerNotes = {};

  for (let i = 0; i < orderedSlidePaths.length; i++) {
    const slidePath = orderedSlidePaths[i];
    const slideXmlText = await zip.file(slidePath)?.async("text");
    if (!slideXmlText) continue;

    const slideDoc = parser.parseFromString(slideXmlText, "application/xml");
    let title = "";
    const bullets = [];

    for (const sp of getElementsByLocalName(slideDoc, "sp")) {
      const ph = getElementsByLocalName(sp, "ph")[0];
      const phType = ph?.getAttribute("type") || "";
      const isTitleShape = phType === "title" || phType === "ctrTitle";

      const paragraphs = getElementsByLocalName(sp, "p")
        .map((pEl) =>
          getElementsByLocalName(pEl, "t")
            .map((tEl) => tEl.textContent || "")
            .join("")
            .trim()
        )
        .filter(Boolean);

      if (paragraphs.length === 0) continue;

      if (isTitleShape && !title) {
        title = paragraphs.join(" ");
      } else if (!title && paragraphs.length === 1 && paragraphs[0].length <= 80 && bullets.length === 0) {
        title = paragraphs[0];
      } else {
        bullets.push(...paragraphs);
      }
    }

    // Parse slide relationships for embedded images and speaker notes
    const fileName = slidePath.split("/").pop();
    const relPath = `ppt/slides/_rels/${fileName}.rels`;
    const relText = await zip.file(relPath)?.async("text");
    const slideImages = [];
    let noteText = "";

    if (relText) {
      const relDoc = parser.parseFromString(relText, "application/xml");
      const relEntries = getElementsByLocalName(relDoc, "Relationship");

      const rIdToPath = new Map();
      for (const rel of relEntries) {
        const id = rel.getAttribute("Id");
        const type = rel.getAttribute("Type") || "";
        const target = rel.getAttribute("Target") || "";
        if (!target) continue;
        const resolved = resolveZipPath("ppt/slides", target);
        if (id) rIdToPath.set(id, resolved);

        if (type.includes("notesSlide")) {
          const noteXml = await zip.file(resolved)?.async("text");
          if (noteXml) {
            const noteDoc = parser.parseFromString(noteXml, "application/xml");
            const noteParas = getElementsByLocalName(noteDoc, "p")
              .map((pEl) =>
                getElementsByLocalName(pEl, "t")
                  .map((tEl) => tEl.textContent || "")
                  .join("")
                  .trim()
              )
              .filter((t) => t && !/^\d+$/.test(t));
            noteText = noteParas.join("\n");
          }
        }
      }

      for (const blip of getElementsByLocalName(slideDoc, "blip")) {
        const embedId =
          blip.getAttribute("r:embed") ||
          blip.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "embed");
        const mediaPath = embedId ? rIdToPath.get(embedId) : null;
        if (mediaPath && zip.file(mediaPath)) {
          const blob = await zip.file(mediaPath).async("blob");
          const url = URL.createObjectURL(blob);
          createdUrls.push(url);
          slideImages.push(url);
        }
      }
    }

    speakerNotes[String(slides.length)] = noteText;
    slides.push({
      id: `pptx-${slides.length + 1}`,
      index: slides.length,
      kind: "structured",
      aspectRatio,
      tag: `Slide ${slides.length + 1}`,
      title: title || `Slide ${slides.length + 1}`,
      bullets,
      images: slideImages,
    });
  }

  return {
    title: file.name,
    sourceType: "pptx",
    slides,
    speakerNotes,
    warning:
      "PPTX slides are extracted client-side. Export your deck as .pdf from PowerPoint or Google Slides to preserve exact custom fonts, layouts, and diagrams.",
    cleanup: () => {
      createdUrls.forEach((url) => URL.revokeObjectURL(url));
    },
  };
}

async function parseImageFiles(imageFiles) {
  const sorted = [...imageFiles].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
  );

  const createdUrls = [];
  const slides = [];
  const speakerNotes = {};

  for (let i = 0; i < sorted.length; i++) {
    const file = sorted[i];
    const url = URL.createObjectURL(file);
    createdUrls.push(url);

    let aspectRatio = 16 / 9;
    try {
      const img = await loadImage(url);
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        aspectRatio = img.naturalWidth / img.naturalHeight;
      }
    } catch {
      // keep 16/9 fallback
    }

    slides.push({
      id: `img-${i + 1}`,
      index: i,
      kind: "image",
      imageUrl: url,
      title: file.name,
      aspectRatio,
    });
    speakerNotes[String(i)] = "";
  }

  return {
    title: sorted.length === 1 ? sorted[0].name : `${sorted.length} Slide Images`,
    sourceType: "images",
    slides,
    speakerNotes,
    warning: null,
    cleanup: () => {
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    },
  };
}

/**
 * Parses uploaded FileList / File[] (.pdf, .pptx, or sequence of PNG/JPG/WebP images).
 */
export async function parseUploadedDeck(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) {
    throw new Error("No files selected.");
  }

  const pdfFile = files.find((f) => /\.pdf$/i.test(f.name));
  if (pdfFile) {
    return parsePdfFile(pdfFile);
  }

  const pptxFile = files.find((f) => /\.pptx$/i.test(f.name));
  if (pptxFile) {
    return parsePptxFile(pptxFile);
  }

  const imageFiles = files.filter((f) =>
    /\.(png|jpe?g|webp|gif)$/i.test(f.name) || f.type.startsWith("image/")
  );
  if (imageFiles.length > 0) {
    return parseImageFiles(imageFiles);
  }

  throw new Error("Unsupported file format. Please upload a .pdf, .pptx, or PNG/JPG slide images.");
}
