# Releasy Agent & Contributor Guide

## Project Overview

Releasy is a local-first, open-source (**Apache-2.0**) Electron desktop release console for **Apple App Store Connect** and **Google Play Console**, with zero cloud login and zero proprietary relay servers.

- **Shared definitions**: `shared/locales.js` (+ `shared/locales.d.ts`) — single source of truth for store locale mappings and bilingual locale display names.
- **Renderer**: React 19 + TypeScript + Vite under `src/`.
  - Domain state & sync hooks: `src/app/use*.ts`.
  - Unified console views (binding page, credential guide, release rail, 4-step workbench): `src/console/`.
  - Open-Core extension seam: `src/extensions/registry.ts`.
  - Layout, notifications, error modal & settings (Appearance + BYOK AI Translation + Store Accounts): `src/components/`.
  - Modular `coss` design-system stylesheets (Light & Dark themes): `src/styles/` (`index.css`, `tokens.css`, `base-layout.css`, `primitives.css`, `shell.css`, `binding.css`, `workbench.css`, `settings-dialogs.css`, `notifications.css`).
- **Main process**: Electron ESM entry at `electron/main.js` + window lifecycle/CSP in `electron/window.js`.
  - IPC security & path authorization: `electron/ipc/security.js`.
  - Domain IPC handlers: `electron/ipc/` (`system.js`, `accounts.js`, `metadata.js`, `screenshots.js`, `releases.js`, `index.js`).
  - Store & AI adapters:
    - `electron/adapters/apple/` — App Store Connect REST API & Build Upload API.
    - `electron/adapters/google/` — Google Play Android Publisher v3 & Reporting API.
    - `electron/adapters/translation.js` — Local BYOK OpenAI-compatible `/chat/completions` translator with Unicode length checking, auto-shortening, and local LRU cache.
  - Local services: `electron/services/` (`vault.js`, `aiConfig.js`, `accounts.js`, `credentials.js`, `appCache.js`, `archive.js`, `images.js`, `storage.js`).
- **Preload bridge**: Sandboxed CommonJS preload at `electron/preload.cjs` exposing `window.releasy` (typed in `src/electron.d.ts`).
- **Tests**: Unit tests in `tests/*.test.mjs` (`node:test`) and Electron UI smoke test in `scripts/smoke-render.mjs`.

## Commands

- `npm run dev` — starts Vite and Electron together.
- `npm test` — runs unit tests via Node's built-in test runner.
- `npm run build` — runs `tsc --noEmit` and builds the Vite renderer bundle into `dist/`.
- `npm run smoke` — launches headless Electron against `dist/` (testing both standalone and sandboxed preload modes) and verifies clean rendering without errors.
- `npm start` — launches Electron against the built output.

## Engineering Rules

- **Strict Local-First Boundary**: Never introduce calls to proprietary backend servers or telemetry endpoints. External network traffic must go directly from the Electron main process to Apple, Google, or the user-configured BYOK AI endpoint.
- **Electron Security Boundaries**:
  - Keep `nodeIntegration: false`, `contextIsolation: true`, and `sandbox: true`.
  - Keep production renderer CSP `connect-src 'self'` (`electron/window.js`); perform all external HTTP requests in the main process via `handleIpc` channels declared in `electron/preload.cjs` and `src/electron.d.ts`.
  - Register all IPC handlers via `handleIpc` (`electron/ipc/security.js`) so sender frames are verified and file paths are checked against the authorized path registry.
  - Encrypt all store credentials and AI API keys via `electron/services/vault.js` (`Electron safeStorage`, rejecting Linux `basic_text` fallback). Never log or expose raw secrets to the renderer.
- **Store Safety Guards**:
  - Account resolution (`resolveAccountId`) must remain **fail-closed** when an explicit `accountId` is provided.
  - Google Play edit commits (`commitGoogleEdit`) must default to `ERROR_IF_IN_REVIEW` and never silently cancel an active review without explicit user confirmation.
- **UI, i18n & Styling**:
  - Design tokens live in `src/styles/tokens.css` (light default, dark via `<html data-theme="dark">` + `.dark`).
  - Use `:where(:root[data-theme="dark"])` (`0` specificity) for dark-mode control tinting.
  - Maintain full `zh-CN` and `en` parity across `src/i18n/dictionary.ts` and main-process user-facing error messages.
- **Validation**:
  - `tsconfig.json` enforces `strict`, `noUnusedLocals`, and `noUnusedParameters`.
  - Always run `npm test`, `npm run build`, and `npm run smoke` after modifying TypeScript, CSS, Electron startup, preload, or IPC handlers.
