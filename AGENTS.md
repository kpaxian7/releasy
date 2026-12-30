# Releasy Agent & Contributor Guide

## Project Overview

Releasy is a local-first, open-source (**Apache-2.0**) Electron desktop release console for **Apple App Store Connect** and **Google Play Console**, with zero cloud login and zero proprietary relay servers.

- **Shared definitions**:
  - `shared/locales.js` (+ `shared/locales.d.ts`) — single source of truth for store locale mappings and bilingual locale display names.
  - `shared/limits.js` (+ `shared/limits.d.ts`) — single source of truth for Apple/Google Unicode code-point field limits (`unicodeLength`, `sliceUnicode`).
- **Renderer**: React 19 + TypeScript + Vite under `src/`.
  - Domain state & sync hooks: `src/app/use*.ts` (including debounced unsynced text draft auto-save & restore).
  - Unified console views (binding page, credential guide, release rail, 4-step workbench): `src/console/`.
  - Workbench extension slots: `src/extensions/registry.ts` + `src/extensions/ExtensionSlot.tsx` (`step1:extra`..`step4:extra`).
  - Layout, notifications, error modal & settings (Appearance + BYOK AI Translation + Store Accounts): `src/components/`.
  - Modular `coss` design-system stylesheets (Light & Dark themes): `src/styles/` (`index.css`, `tokens.css`, `base-layout.css`, `primitives.css`, `shell.css`, `binding.css`, `workbench.css`, `settings-dialogs.css`, `notifications.css`).
- **Main process**: Electron ESM entry at `electron/main.js` + window lifecycle/CSP in `electron/window.js`.
  - IPC security & dedicated path allowlist (`authorized-paths.json`): `electron/ipc/security.js`.
  - Domain IPC handlers: `electron/ipc/` (`system.js`, `accounts.js`, `metadata.js`, `screenshots.js`, `releases.js`, `index.js`).
  - Store & AI adapters:
    - `electron/adapters/apple/` — App Store Connect REST API & Build Upload API.
    - `electron/adapters/google/` — Google Play Android Publisher v3 & Reporting API (`@googleapis/*` subpackages, `withGoogleEdit` transaction helper).
    - `electron/adapters/translation.js` — Local BYOK OpenAI-compatible `/chat/completions` translator with Unicode length checking, auto-shortening, and local LRU cache.
  - Local services: `electron/services/` (`vault.js`, `aiConfig.js`, `accounts.js`, `credentials.js`, `appCache.js`, `drafts.js`, `archive.js`, `images.js`, `storage.js`, `uiLanguage.js`).
- **Preload bridge**: Sandboxed CommonJS preload at `electron/preload.cjs` exposing `window.releasy` (typed in `src/electron.d.ts`).
- **Tests**: Unit tests in `tests/*.test.mjs` (`node:test`) and Electron UI smoke test in `scripts/smoke-render.mjs`.

## Commands

- `npm run dev` — starts Vite and Electron together.
- `npm run dev:mock` — generates local mock fixtures (`mock-kit/`) and launches Vite + Electron in isolated `.mock-userdata` Mock Sandbox mode.
- `npm run lint` — runs ESLint across `electron/`, `shared/`, `src/`, `scripts/`, and `tests/`.
- `npm run typecheck` — runs `tsc --noEmit` (renderer) and `tsc -p tsconfig.main.json --noEmit` (`checkJs: true` across `electron/`, `shared/`, and `scripts/`).
- `npm test` — runs unit tests via Node's built-in test runner.
- `npm run build` — runs `npm run typecheck` and builds the Vite renderer bundle into `dist/`.
- `npm run smoke` — launches headless Electron against `dist/` (testing both standalone and sandboxed preload modes) and verifies clean rendering without errors.
- `npm start` — launches Electron against the built output.
- `npm run pack` / `npm run dist` — builds unpacked desktop bundle or full installer packages via `electron-builder` (`electron-builder.yml` + `build-resources/`) into `release/`.

## Engineering Rules

- **Strict Local-First Boundary**: Never introduce calls to proprietary backend servers or telemetry endpoints. External network traffic must go directly from the Electron main process to Apple, Google, or the user-configured BYOK AI endpoint.
- **Electron Security Boundaries**:
  - Keep `nodeIntegration: false`, `contextIsolation: true`, and `sandbox: true`.
  - Keep production renderer CSP `connect-src 'self'` (`electron/window.js`); perform all external HTTP requests in the main process via `handleIpc` channels declared in `electron/preload.cjs` and `src/electron.d.ts`.
  - Register all IPC handlers via `handleIpc` (`electron/ipc/security.js`) so sender frames are verified (honoring `VITE_DEV_SERVER_URL` strictly when `!app.isPackaged`), return shapes match `src/electron.d.ts` on error, and file paths are checked against the main-process-only `authorized-paths.json` registry (never hydrate path authorization from renderer-writable drafts).
  - Encrypt all store credentials and AI API keys via `electron/services/vault.js` (`Electron safeStorage`, rejecting Linux `basic_text` fallback). Keep BYOK AI API keys isolated per provider origin (`keysByOrigin`) and require `https://` for non-loopback AI endpoints. Never log or expose raw secrets to the renderer.
- **Store Safety Guards**:
  - Account resolution (`resolveAccountId`) must remain **fail-closed** when an explicit `accountId` is provided, and credential re-imports (`persistAccountWithSecrets`) must snapshot and roll back existing vault entries on write failure.
  - Google Play edit commits (`commitGoogleEdit`) must default to `ERROR_IF_IN_REVIEW`, never silently cancel an active review, and propagate `changesNotSentForReview` across all write flows.
  - App Store review submissions (`submitAppleForReview`) must inspect open `reviewSubmissions` items and refuse to silently submit non-version items staged by teammates.
- **UI, i18n & Styling**:
  - Design tokens live in `src/styles/tokens.css` (light default, dark via `<html data-theme="dark">` + `.dark`).
  - Use `:where(:root[data-theme="dark"])` (`0` specificity) for dark-mode control tinting.
  - Maintain full `zh-CN` and `en` parity across `src/i18n/dictionary.ts` and main-process user-facing error messages.
- **Validation**:
  - `tsconfig.json` enforces `strict`, `noUnusedLocals`, and `noUnusedParameters` on `src/`, `tsconfig.main.json` enforces `checkJs: true` across `electron/`, `shared/`, and `scripts/`, and `eslint.config.mjs` enforces clean static analysis across JS and TS.
  - Always run `npm run lint`, `npm test`, `npm run build`, and `npm run smoke` after modifying TypeScript, CSS, Electron startup, preload, or IPC handlers.
