# HarPocket

[简体中文](README.md) | English

**HarPocket** is a lightweight, privacy-first browser extension for **Firefox** and **Chromium-based browsers (Edge / Chrome)** that captures network requests and exports them as standard **HAR 1.2** files — without needing to keep DevTools open.

## Features

- **Cross-Browser Capture**:
  - **Firefox (MV2)**: Uses `webRequest` + `webRequest.filterResponseData()` for silent, zero-banner response body capture (also supports Firefox for Android 142+).
  - **Chromium (MV3)**: Uses `chrome.debugger` (CDP `Network` domain) to capture full request/response headers, redirects, and bodies — compatible with **Edge, Chrome, and other Chromium 109+ browsers**.
- **Flexible Capture Scope**:
  - Capture all tabs or restrict to the **current tab only**.
  - Optionally skip image/audio/video response bodies to keep exports compact.
- **Built-in Sensitive Data Scrubbing**:
  - Redacts sensitive headers (`Authorization`, `Cookie`, `Set-Cookie`, `X-API-Key`, etc.), cookies, JWTs, URL query/fragment tokens, userinfo credentials, and common JSON/form secret fields before export.
- **HAR 1.2 Compliant & Reverse-Engineering Friendly**:
  - Groups entries by tab into `pages`, preserves failed requests (`_error`), compression/wire sizes, and tracks dropped entries (`_droppedEntries`) when exceeding the 50,000-entry memory cap.
- **Local-Only & Multi-Language UI**:
  - 100% local processing with zero telemetry.
  - Supports **English**, **Simplified Chinese (简体中文)**, and **Traditional Chinese (繁體中文)** with light/dark themes.

## Installation

### From Releases / Add-on Stores
- **Firefox**: Install from Firefox Add-ons (AMO) or load `dist/firefox-mv2` via `about:debugging`.
- **Microsoft Edge / Chromium-based browsers**: Install from Microsoft Edge Add-ons, or enable Developer Mode in `edge://extensions` / `chrome://extensions` and load `dist/chrome-mv3` (from `harpocket-*-chromium.zip`).

### Build from Source

Requires **Node.js >= 20**.

```bash
npm install

# Run typecheck & unit tests
npm run typecheck
npm test

# Build production bundles
npm run build          # -> dist/chrome-mv3/
npm run build:firefox  # -> dist/firefox-mv2/

# Package release zips
npm run zip            # -> dist/harpocket-2.0.0-chromium.zip
npm run zip:firefox    # -> dist/harpocket-2.0.0-firefox.zip (+ sources.zip)
```

## Project Structure

```text
HarPocket/
├── .github/workflows/   # GitHub Actions CI
├── public/              # Static assets (_locales/, icons/)
├── src/
│   ├── adapters/        # Browser-specific capture engines (Firefox webRequest / Chromium CDP)
│   ├── core/            # Platform-agnostic HAR 1.2 builder, scrubber, downloader & types
│   ├── entrypoints/     # WXT entrypoints (background, popup, offscreen)
│   └── locales/         # Per-language UI locale files (en.json, zh_Hans.json, zh_Hant.json)
├── tests/               # Vitest unit tests
├── package.json
├── tsconfig.json
└── wxt.config.ts
```

## License

[MIT](LICENSE)
