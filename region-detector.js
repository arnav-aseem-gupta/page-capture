// Adapted from Mozilla Firefox browser/components/screenshots/overlayHelpers.mjs.
// See vendor/overlayHelpers.mjs and NOTICE.md for the original and changes.
(() => {
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// An autoselection smaller than these will be ignored entirely:
const MIN_DETECT_ABSOLUTE_HEIGHT = 10;
const MIN_DETECT_ABSOLUTE_WIDTH = 30;
// An autoselection smaller than these will not be preferred:
const MIN_DETECT_HEIGHT = 30;
const MIN_DETECT_WIDTH = 100;
// An autoselection bigger than either of these will be ignored:
let MAX_DETECT_HEIGHT = 700;
let MAX_DETECT_WIDTH = 1000;

const doNotAutoselectTags = {
  H1: true,
  H2: true,
  H3: true,
  H4: true,
  H5: true,
  H6: true,
};

/**
 * Gets the rect for an element if getBoundingClientRect exists
 *
 * @param ele The element to get the rect from
 * @returns The bounding client rect of the element or null
 */
function getBoundingClientRect(ele) {
  if (!ele.getBoundingClientRect) {
    return null;
  }

  return ele.getBoundingClientRect();
}

function setMaxDetectHeight(maxHeight) {
  MAX_DETECT_HEIGHT = maxHeight;
}

function setMaxDetectWidth(maxWidth) {
  MAX_DETECT_WIDTH = maxWidth;
}

/**
 * This function takes an element and finds a suitable rect to draw the hover box on
 *
 * @param {Element} ele The element to find a suitale rect of
 * @param {Document} doc The current document
 * @returns A suitable rect or null
 */
function getBestRectForElement(ele, doc) {
  let lastRect;
  let lastNode;
  let rect;
  let attemptExtend = false;
  let node = ele;
  while (node) {
    rect = getBoundingClientRect(node);
    if (!rect) {
      rect = lastRect;
      break;
    }
    if (rect.width < MIN_DETECT_WIDTH || rect.height < MIN_DETECT_HEIGHT) {
      // Avoid infinite loop for elements with zero or nearly zero height,
      // like non-clearfixed float parents with or without borders.
      break;
    }
    if (rect.width > MAX_DETECT_WIDTH || rect.height > MAX_DETECT_HEIGHT) {
      // Then the last rectangle is better
      rect = lastRect;
      attemptExtend = true;
      break;
    }
    if (rect.width >= MIN_DETECT_WIDTH && rect.height >= MIN_DETECT_HEIGHT) {
      if (!doNotAutoselectTags[node.tagName]) {
        break;
      }
    }
    lastRect = rect;
    lastNode = node;
    node = node.parentNode;
  }
  if (rect && node) {
    const evenBetter = evenBetterElement(node, doc);
    if (evenBetter) {
      node = lastNode = evenBetter;
      rect = getBoundingClientRect(evenBetter);
      attemptExtend = false;
    }
  }
  if (rect && attemptExtend) {
    let extendNode = lastNode.nextSibling;
    while (extendNode) {
      if (extendNode.nodeType === doc.ELEMENT_NODE) {
        break;
      }
      extendNode = extendNode.nextSibling;
      if (!extendNode) {
        const parentNode = lastNode.parentNode;
        for (let i = 0; i < parentNode.childNodes.length; i++) {
          if (parentNode.childNodes[i] === lastNode) {
            extendNode = parentNode.childNodes[i + 1];
          }
        }
      }
    }
    if (extendNode) {
      const extendRect = getBoundingClientRect(extendNode);
      if (extendRect) {
        let x = Math.min(rect.x, extendRect.x);
        let y = Math.min(rect.y, extendRect.y);
        let width = Math.max(rect.right, extendRect.right) - x;
        let height = Math.max(rect.bottom, extendRect.bottom) - y;
        const combinedRect = new DOMRect(x, y, width, height);
        if (
          combinedRect.width <= MAX_DETECT_WIDTH &&
          combinedRect.height <= MAX_DETECT_HEIGHT
        ) {
          rect = combinedRect;
        }
      }
    }
  }

  if (
    rect &&
    (rect.width < MIN_DETECT_ABSOLUTE_WIDTH ||
      rect.height < MIN_DETECT_ABSOLUTE_HEIGHT)
  ) {
    rect = null;
  }

  return rect;
}

/**
 * This finds a better element by looking for elements with role article
 *
 * @param {Element} node The currently hovered node
 * @param {Document} doc The current document
 * @returns A better node or null
 */
function evenBetterElement(node, doc) {
  let el = node.parentNode;
  const ELEMENT_NODE = doc.ELEMENT_NODE;
  while (el && el.nodeType === ELEMENT_NODE) {
    if (!el.getAttribute) {
      return null;
    }
    if (el.getAttribute("role") === "article") {
      const rect = getBoundingClientRect(el);
      if (!rect) {
        return null;
      }
      if (rect.width <= MAX_DETECT_WIDTH && rect.height <= MAX_DETECT_HEIGHT) {
        return el;
      }
      return null;
    }
    el = el.parentNode;
  }
  return null;
}


// Chromium-compatible composed hit-testing. Mozilla's actor IPC is not available.
function hitTest(x, y, doc) {
  let ele = doc.elementFromPoint(x, y);
  const seen = new Set();
  while (ele && !seen.has(ele)) {
    seen.add(ele);
    let root = ele.shadowRoot;
    try { root ||= globalThis.chrome?.dom?.openOrClosedShadowRoot?.(ele); } catch {}
    if (!root?.elementFromPoint) break;
    const next = root.elementFromPoint(x, y);
    if (!next || next === ele) break;
    ele = next;
  }
  return ele;
}
function detect(x, y, doc = document, depth = 0) {
  if (depth > 12) return null;
  setMaxDetectHeight(Math.max(doc.documentElement.clientHeight + 100, 700));
  setMaxDetectWidth(Math.max(doc.documentElement.clientWidth + 100, 1000));
  const ele = hitTest(x, y, doc);
  if (!ele) return null;
  if (ele.tagName === "IFRAME") {
    try {
      const child = ele.contentDocument;
      const win = ele.contentWindow;
      const b = ele.getBoundingClientRect();
      const sx = b.width / ele.offsetWidth, sy = b.height / ele.offsetHeight;
      if (child && win && sx > 0 && sy > 0) {
        const ox = b.left + ele.clientLeft * sx, oy = b.top + ele.clientTop * sy;
        const r = detect((x - ox) / sx, (y - oy) / sy, child, depth + 1);
        if (r) {
          const left = Math.max(ox, ox + r.left * sx);
          const top = Math.max(oy, oy + r.top * sy);
          const right = Math.min(ox + ele.clientWidth * sx, ox + r.right * sx);
          const bottom = Math.min(oy + ele.clientHeight * sy, oy + r.bottom * sy);
          if (right > left && bottom > top) return new DOMRect(left, top, right-left, bottom-top);
        }
      }
    } catch { /* cross-origin: select the frame itself */ }
  }
  return getBestRectForElement(ele, doc) ?? null;
}
globalThis.RegionSnapDetector = { detect, getBestRectForElement, setMaxDetectHeight, setMaxDetectWidth };

})();
