# Page Capture

A lightweight screenshot extension for Brave, inspired by Firefox Screenshots. Capture individual webpage elements, custom regions, or entire pages — including pages that scroll horizontally and vertically.

> **WARNING: This extension is fully vibe coded and should be used with care.** It has not been independently security-audited or comprehensively tested in Brave. Review the source before using it on sensitive webpages. Use at your own risk.

## Features

- Automatically detects webpage regions using Firefox's original DOM selection heuristics.
- Select, move, or resize a custom screenshot region.
- Capture full pages across both scrolling axes.
- Copy screenshots to the clipboard or save them as PNG.
- Automatically close the screenshot preview after copying or initiating a download.

All processing is local. There is no telemetry, backend, or external runtime dependency.

## Installation

1. Download and extract the extension.
2. Open `brave://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the folder containing `manifest.json`.
4. Pin Page Capture to your toolbar.

## Usage

- Click the toolbar icon or press `Ctrl+Shift+S` (`Cmd+Shift+S` on macOS).
- Hover and click an element, or drag to select a custom region.
- Click **Full page** to capture the entire scrollable document.
- Click **Copy image** or **Save PNG**. Press `Esc` to cancel.

Change the shortcut at `brave://extensions/shortcuts`.

## Limitations

- Does not work on restricted browser pages such as `brave://extensions`.
- Full-page captures may be affected by infinite scrolling, sticky elements, and nested scroll containers.
- Full-page captures are limited to 96 tiles, 80 megapixels, and 32,767 pixels per axis.

The extension requests only temporary active-tab access, script injection, and clipboard write permissions.

## Changelog

### v1.1.1

- Automatically close the preview after a successful copy or PNG download initiation.
- Keep the preview open if copying fails.

### v1.1.0

- Renamed Region Snap to Page Capture.
- Added horizontal and vertical full-page screenshot stitching.
- Added progress, cancellation, and scroll-position restoration.

### v1.0.0

- Initial release with Firefox-based region detection, manual selection, resizing, clipboard copy, and PNG export.

## License and attribution

Licensed under the [Mozilla Public License 2.0](LICENSE).

The region detection algorithm is adapted from [Firefox's overlayHelpers.mjs](https://github.com/mozilla-firefox/firefox/blob/main/browser/components/screenshots/overlayHelpers.mjs). See [NOTICE.md](NOTICE.md) for attribution.

Page Capture is an independent project, not affiliated with Mozilla or Brave.
