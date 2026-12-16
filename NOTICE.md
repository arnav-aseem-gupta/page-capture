# Source attribution and license

Page Capture is an independent, unofficial extension for Chromium-based browsers.
It is not affiliated with, endorsed by, or distributed by Mozilla or Brave.

The region detection algorithm in region-detector.js is adapted from Mozilla
Firefox's browser/components/screenshots/overlayHelpers.mjs, under the Mozilla
Public License, version 2.0 (MPL-2.0). The unmodified retrieved upstream file is
included at vendor/overlayHelpers.mjs, with its original notice preserved.

Source:
https://github.com/mozilla-firefox/firefox/blob/main/browser/components/screenshots/overlayHelpers.mjs

Raw snapshot retrieved on 2026-12-16:
https://raw.githubusercontent.com/mozilla-firefox/firefox/main/browser/components/screenshots/overlayHelpers.mjs

SHA-256 of the exact retrieved file:
bc6d8ea13e1dbf1cff39fb11f040f5599396fa727f905c49e49280ac6fc8d963

The branch is mutable; the bundled snapshot and hash identify the precise bytes
used. No upstream commit ID was independently established.

Adaptation details:

- Retains the original minimum/maximum constants, heading exclusion map,
  getBestRectForElement and evenBetterElement logic and maximum setters.
- Converts the exported functions to a closure-scoped classic injected script.
- Adds a null guard for the sibling rectangle before calculating the union.
- Replaces Firefox-specific getElementFromPoint actor IPC and
  openOrClosedShadowRoot property with Chromium-compatible hit testing.
- Uses chrome.dom.openOrClosedShadowRoot where available and ordinary open
  shadowRoot otherwise; bounds recursion to prevent loops.
- Recurses into accessible same-origin iframes; other frames fall back to
  their outer box. Transformed frames are only approximate.
- Adapts the dynamic maximums from Mozilla's ScreenshotsOverlayChild.sys.mjs
  (viewport width + 100, minimum 1000; height + 100, minimum 700).
- Clips the result to visible viewport for Chromium's captureVisibleTab API.
- Uses its own overlay, input handling, capture/crop, full-page stitching and preview logic. The
  visual treatment and icons are original to this extension.

All distributed extension source and tests are provided under MPL-2.0.
See LICENSE for the full license text. Mozilla and Firefox are trademarks of
their respective owners; Brave is a trademark of its respective owner.
