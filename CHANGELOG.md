# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.1.0] - 2026-12-30

### Added
- Initial open-source release under **Apache License, Version 2.0** (with [TRADEMARKS.md](./TRADEMARKS.md) open-core brand policy).
- Dual-store app pairing and multi-account credential management for **Apple App Store Connect** (`.p8` ES256 JWT file picker) and **Google Play Console** (Service Account `.json` file picker), complete with built-in step-by-step credential onboarding guides and cascading cleanup on account removal.
- Unified 4-step release workbench:
  - `01` Basic metadata & dirty-tracked App Store review contact/demo account editing and sync
  - `02` Multi-locale release notes with BYOK OpenAI-compatible AI translation & Unicode code-point length shortening
  - `03` Display-size grouped screenshot management, dimension inspection, automatic iOS PNG alpha stripping, primary-language fallback status indicators, and batched remote delete/reorder/upload sync
  - `04` Local `.ipa` / `.aab` manifest inspection, chunked direct upload, export compliance declaration linking with inline ASC refresh, Google Play `1%–100%` staged rollout controls, humanized pre-submit checklist diagnostics, and confirmation-gated review submission (with Apple open `reviewSubmissions` extra-item protection and full-flow Google `changesNotSentForReview` reporting)
- Isolated end-to-end **Mock Sandbox** (`npm run dev:mock` / `npm run dev:mock:fresh`) with local test fixture generation (`scripts/setup-mock-kit.mjs`), strictly disabled in packaged builds.
- Domain-split local persistence (`bindings.json`, `binding-ui.json`, `screenshot-queues.json`, `metadata-drafts.json`) with debounced auto-save and crash recovery for unsynced text drafts, plus remote locale deletion sync on both App Store Connect and Google Play.
- Generic workbench extension slots (`step1:extra`..`step4:extra`) via `src/extensions/`.
- Sandboxed Electron 45 renderer (`sandbox: true`, `contextIsolation: true`), `ALLOWED_EXTERNAL_HOSTS` HTTPS external link allowlist, `!app.isPackaged`-gated dev sender verification, dedicated main-process `authorized-paths.json` allowlist, atomic credential re-import rollback, Linux keyring backend enforcement, per-origin BYOK AI key isolation with remote `https://` enforcement, and opt-in AI error translation.
- Cross-platform desktop packaging via `electron-builder` ([electron-builder.yml](./electron-builder.yml)) for macOS (`arm64` & `x64` `.dmg` / `.zip`) and Windows (`x64` NSIS `.exe` / `.zip`), plus automated tag-driven GitHub Release pipeline ([.github/workflows/release.yml](./.github/workflows/release.yml)).
- ESLint 10 static analysis (`npm run lint`), renderer + main-process TypeScript type-checking (`npm run typecheck`), Node built-in unit test suite (`npm test`), and headless Electron sandbox smoke tests (`npm run smoke`).
