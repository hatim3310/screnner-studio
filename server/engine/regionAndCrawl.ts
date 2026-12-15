import type { CaptureMode, ClipRect } from '../../shared/schemas.js';

export const MAX_PDF_SINGLE_PAGE_PX = 19_200;

export interface DocumentMetrics {
  scrollX: number;
  scrollY: number;
  docWidth: number;
  docHeight: number;
}

export interface BoundingBoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfPagePlanInput {
  mode: CaptureMode;
  viewportWidth: number;
  viewportHeight: number;
  docWidth: number;
  docHeight: number;
  selectorClip?: BoundingBoxRect;
  clip?: ClipRect;
}

export interface PdfPagePlan {
  widthPx: number;
  heightPx: number;
  paginated: boolean;
  pageRanges?: string;
  cropRect?: BoundingBoxRect;
  isolateSelector: boolean;
  outputWidth: number;
  outputHeight: number;
}

export function computeSelectorClipRect(
  box: BoundingBoxRect,
  docMetrics: DocumentMetrics,
  padding: number,
): BoundingBoxRect {
  const safePad = Math.max(0, padding);
  const safeDocW = Math.max(1, Math.ceil(docMetrics.docWidth));
  const safeDocH = Math.max(1, Math.ceil(docMetrics.docHeight));

  const docLeft = box.x + docMetrics.scrollX;
  const docTop = box.y + docMetrics.scrollY;

  const x = Math.min(Math.max(0, Math.floor(docLeft - safePad)), safeDocW - 1);
  const y = Math.min(Math.max(0, Math.floor(docTop - safePad)), safeDocH - 1);
  const right = Math.min(safeDocW, Math.ceil(docLeft + box.width + safePad));
  const bottom = Math.min(safeDocH, Math.ceil(docTop + box.height + safePad));

  return {
    x,
    y,
    width: Math.max(1, right - x),
    height: Math.max(1, bottom - y),
  };
}

export function clampClipRectToDocument(
  clip: ClipRect,
  docWidth: number,
  docHeight: number,
): BoundingBoxRect {
  const safeDocW = Math.max(1, Math.ceil(docWidth));
  const safeDocH = Math.max(1, Math.ceil(docHeight));

  const x = Math.min(Math.max(0, Math.floor(clip.x)), safeDocW - 1);
  const y = Math.min(Math.max(0, Math.floor(clip.y)), safeDocH - 1);
  const right = Math.min(safeDocW, Math.ceil(clip.x + clip.width));
  const bottom = Math.min(safeDocH, Math.ceil(clip.y + clip.height));

  return {
    x,
    y,
    width: Math.max(1, right - x),
    height: Math.max(1, bottom - y),
  };
}

export function resolvePdfPagePlan(input: PdfPagePlanInput): PdfPagePlan {
  const vw = Math.max(1, Math.round(input.viewportWidth));
  const vh = Math.max(1, Math.round(input.viewportHeight));

  if (input.mode === 'viewport') {
    return {
      widthPx: vw,
      heightPx: vh,
      paginated: false,
      pageRanges: '1',
      isolateSelector: false,
      outputWidth: vw,
      outputHeight: vh,
    };
  }

  if (input.mode === 'fullpage') {
    const docH = Math.max(1, Math.ceil(input.docHeight));
    if (docH <= MAX_PDF_SINGLE_PAGE_PX) {
      return {
        widthPx: vw,
        heightPx: docH,
        paginated: false,
        pageRanges: '1',
        isolateSelector: false,
        outputWidth: vw,
        outputHeight: docH,
      };
    }
    return {
      widthPx: vw,
      heightPx: vh,
      paginated: true,
      isolateSelector: false,
      outputWidth: vw,
      outputHeight: vh,
    };
  }

  if (input.mode === 'selector') {
    if (!input.selectorClip) {
      throw new Error('A selector bounding box is required for selector PDF capture.');
    }
    const cropW = Math.max(1, Math.round(input.selectorClip.width));
    const cropH = Math.max(1, Math.round(input.selectorClip.height));
    const singlePage = cropH <= MAX_PDF_SINGLE_PAGE_PX;
    return {
      widthPx: cropW,
      heightPx: singlePage ? cropH : vh,
      paginated: !singlePage,
      ...(singlePage ? { pageRanges: '1' } : {}),
      cropRect: {
        x: Math.max(0, Math.round(input.selectorClip.x)),
        y: Math.max(0, Math.round(input.selectorClip.y)),
        width: cropW,
        height: cropH,
      },
      isolateSelector: true,
      outputWidth: cropW,
      outputHeight: singlePage ? cropH : vh,
    };
  }

  // mode === 'clip'
  if (!input.clip) {
    throw new Error('Clip coordinates (x, y, width, height) are required for region capture mode.');
  }
  const bounded = clampClipRectToDocument(input.clip, input.docWidth, input.docHeight);
  const singlePage = bounded.height <= MAX_PDF_SINGLE_PAGE_PX;
  return {
    widthPx: bounded.width,
    heightPx: singlePage ? bounded.height : vh,
    paginated: !singlePage,
    ...(singlePage ? { pageRanges: '1' } : {}),
    cropRect: bounded,
    isolateSelector: false,
    outputWidth: bounded.width,
    outputHeight: singlePage ? bounded.height : vh,
  };
}

export function canonicalizeCrawlUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return null;
    }
    u.hash = '';
    if (u.pathname.length > 1) {
      u.pathname = u.pathname.replace(/\/+$/, '') || '/';
    } else {
      u.pathname = '/';
    }
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Self-contained browser evaluation function for DOM region inspection.
 * Must NOT reference external closures because Playwright serializes it via .toString().
 */
export function evaluatePageInspection(): {
  title: string;
  docWidth: number;
  docHeight: number;
  boxes: Array<{
    selector: string;
    tag: string;
    label: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
} {
  const docWidth = Math.max(document.documentElement.scrollWidth, window.innerWidth);
  const docHeight = Math.min(Math.max(document.documentElement.scrollHeight, window.innerHeight), 12000);

  const isUnique = (sel: string): boolean => {
    if (!sel) return false;
    try {
      return document.querySelectorAll(sel).length === 1;
    } catch {
      return false;
    }
  };

  const buildUniqueSelector = (el: Element): string | null => {
    if (el.id) {
      const idSel = `#${CSS.escape(el.id)}`;
      if (isUnique(idSel)) {
        return idSel;
      }
    }

    const parts: string[] = [];
    let curr: Element | null = el;
    let depth = 0;

    while (curr && curr.nodeType === Node.ELEMENT_NODE && depth < 64) {
      depth += 1;
      const tag = curr.tagName.toLowerCase();

      if (curr !== el && curr.id) {
        const anchor = `#${CSS.escape(curr.id)}`;
        if (isUnique(anchor)) {
          const candidate = `${anchor} > ${parts.join(' > ')}`;
          if (isUnique(candidate)) {
            return candidate;
          }
        }
      }

      if (tag === 'html') {
        parts.unshift('html');
        break;
      }

      if (tag === 'body') {
        parts.unshift('body');
        const bodyCandidate = parts.join(' > ');
        if (isUnique(bodyCandidate)) {
          return bodyCandidate;
        }
        curr = curr.parentElement;
        continue;
      }

      const parent: Element | null = curr.parentElement;
      if (!parent) {
        parts.unshift(tag);
        break;
      }

      const siblings = Array.from(parent.children).filter(
        (c: Element) => c.tagName === curr?.tagName,
      );
      const segment =
        siblings.length > 1
          ? `${tag}:nth-of-type(${siblings.indexOf(curr) + 1})`
          : tag;
      parts.unshift(segment);

      const partial = parts.join(' > ');
      if (isUnique(partial)) {
        return partial;
      }

      curr = parent;
    }

    const assembled = parts.join(' > ');
    if (isUnique(assembled)) {
      return assembled;
    }

    const fallbackParts: string[] = [];
    let node: Element | null = el;
    let fallbackDepth = 0;
    while (node && node.nodeType === Node.ELEMENT_NODE && fallbackDepth < 64) {
      fallbackDepth += 1;
      const t = node.tagName.toLowerCase();
      const p: Element | null = node.parentElement;
      if (!p || t === 'html') {
        fallbackParts.unshift(t);
        break;
      }
      const sibs = Array.from(p.children).filter((c: Element) => c.tagName === node?.tagName);
      fallbackParts.unshift(
        sibs.length > 1 ? `${t}:nth-of-type(${sibs.indexOf(node) + 1})` : t,
      );
      node = p;
    }

    const fullPath = fallbackParts.join(' > ');
    return isUnique(fullPath) ? fullPath : null;
  };

  const candidateSelectors =
    'header, nav, main, section, article, aside, footer, form, [id], [role="banner"], [role="main"]';
  const nodes = Array.from(document.querySelectorAll(candidateSelectors));
  const seen = new Set<string>();
  const boxes: Array<{
    selector: string;
    tag: string;
    label: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }> = [];

  for (const el of nodes) {
    const rect = el.getBoundingClientRect();
    const x = Math.round(rect.left + window.scrollX);
    const y = Math.round(rect.top + window.scrollY);
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);

    if (width < 40 || height < 30 || x < 0 || y < 0 || y > docHeight) continue;
    const selector = buildUniqueSelector(el);
    if (!selector || !isUnique(selector) || seen.has(selector)) continue;
    seen.add(selector);

    const tag = el.tagName.toLowerCase();
    const heading = el.querySelector('h1, h2, h3')?.textContent?.trim().slice(0, 36);
    const label = el.id ? `${tag}#${el.id}` : heading ? `${tag} · ${heading}` : tag;

    boxes.push({ selector, tag, label, x, y, width, height });
    if (boxes.length >= 60) break;
  }

  return {
    title: document.title || window.location.hostname,
    docWidth,
    docHeight,
    boxes,
  };
}
