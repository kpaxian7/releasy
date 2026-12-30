# Releasy

**[中文](./README.md)** | **English**

**Releasy** is a local-first, open-source (**Apache-2.0**) desktop release console that unifies **Apple App Store Connect** and **Google Play Console** metadata editing, multi-locale release notes, screenshot preparation, binary uploads (`.ipa` / `.aab`), and review submissions into a single 4-step workbench.

- **Zero Cloud Login, Zero Relay Server**: No proprietary backend, telemetry, or account wall. All store API requests go directly from your local Electron main process to official Apple and Google endpoints. *(Note: because Google's official APIs do not expose live listing status or store icons directly, Releasy makes two credential-free read-only requests to the public `play.google.com/store/apps/details` listing page when needed — probing HTTP status to distinguish never-published draft apps when Reporting API has no record, and reading the public `og:image` tag to display the Google Play app icon.)*
- **OS-Keychain Credential Encryption & Origin Isolation**: App Store Connect `.p8` private keys, Google Play service-account JSON keys, and BYOK AI API keys are encrypted locally via Electron `safeStorage` (macOS Keychain, Windows DPAPI, Linux Secret Service / KWallet — weak `basic_text` fallback on Linux is explicitly blocked). BYOK AI keys are strictly isolated per provider origin and require `https://` for all non-loopback endpoints (`http://` is permitted only for local `localhost` / `127.0.0.1` / `::1` servers).
- **BYOK OpenAI-Compatible Translation**: Connect OpenAI, DeepSeek, OpenRouter, or a local Ollama / LM Studio server to batch-translate metadata and release notes with store character-limit checks and automatic shortening. Raw store error messages are never sent to external LLMs unless you explicitly opt in or click translate.

---

## Download & Install

Prebuilt desktop installers for macOS and Windows are available on **[GitHub Releases](https://github.com/kpaxian7/releasy/releases)**:

- **macOS (Apple Silicon M1–M4)**: `Releasy-<version>-mac-arm64.dmg`
- **macOS (Intel)**: `Releasy-<version>-mac-x64.dmg`
- **Windows (x64)**: `Releasy-<version>-win-x64-setup.exe`

> **Installation & First-Launch Notes**
> - **macOS**: Official release installers are signed with **Apple Developer ID** and **Notarized by Apple** — simply drag `Releasy.app` into `/Applications` and open it directly. *(Note: if you build an unsigned binary locally from source, run `xattr -cr /Applications/Releasy.app` once to clear quarantine.)*
> - **Windows**: Windows installers are currently unsigned community builds. If Windows SmartScreen displays *Windows protected your PC*, click **More info → Run anyway**.

---

## Key Features

1. **Dual-Store App Pairing & Multi-Account Isolation**
   - Connect multiple App Store Connect API keys and Google Play service accounts. Pair your iOS and Android apps into one workspace (or manage single-platform apps standalone) with strict fail-closed account resolution.
2. **Unified 4-Step Release Pipeline**
   - **`01` Basic Info**: Side-by-side or unified editing of app names, subtitles / short descriptions, full descriptions, keywords, support/marketing/privacy URLs, and App Store review contact & demo credentials.
   - **`02` What's New**: Manage multi-locale release notes in one place with one-click BYOK AI translation and per-store character limit validation.
   - **`03` Screenshots**: Drag-and-drop PNG / JPEG dimension validation, automatic alpha-channel stripping on white background for iOS screenshots (preserving ICC/sRGB color profiles), remote reordering, deletion, and cross-store reuse.
   - **`04` Binary & Submit**:
     - **App Store**: Local `.ipa` `Info.plist` inspection (XML & binary plist, ZIP64 supported), chunked direct upload via the App Store Connect Build Upload API, export compliance configuration, manual/automatic release selection, and confirmation-gated review submission (automatically guarding against open `reviewSubmissions` that contain other staged IAPs, events, or custom pages).
     - **Google Play**: Local `.aab` protobuf `AndroidManifest.xml` inspection, App Bundle upload with SHA-256 deduplication, `1%–100%` staged rollout controls, Managed Publishing support, safe edit commits (`ERROR_IF_IN_REVIEW` by default), and transparent `changesNotSentForReview` status reporting across all write operations.
3. **Instant Store Error Classification**
   - Built-in classifier recognizes common submission blockers (compliance 409/419, duplicate build numbers, first-release draft restrictions, in-review conflicts) with direct deep links to the exact App Store Connect or Play Console page.

---

## Architecture

Releasy uses a layered **Electron Main Process (ESM) + Sandboxed Narrow Preload (`window.releasy`) + React 19 / TypeScript / Vite Renderer** architecture:

```text
releasy/
├── build-resources/            # Desktop app icons (.icns / .ico / .png) & macOS Hardened Runtime entitlements
├── electron-builder.yml        # Cross-platform installer configuration (DMG / NSIS / ZIP / AppImage)
├── shared/
│   ├── locales.js              # Single source of truth for store locale mappings & bilingual names
│   └── limits.js               # Shared store field Unicode code-point limits & safe slicers
├── electron/
│   ├── main.js                 # App lifecycle & single-instance lock
│   ├── window.js               # Sandboxed BrowserWindow, strict CSP, external URL guard
│   ├── preload.cjs             # contextIsolation + sandbox narrow IPC bridge (window.releasy)
│   ├── ipc/                    # Domain-split IPC handlers with sender & dedicated file-path guards
│   ├── adapters/
│   │   ├── apple/              # App Store Connect REST & Build Upload API adapter
│   │   ├── google/             # Google Play Android Publisher v3 & Reporting API adapter (@googleapis/*)
│   │   └── translation.js      # BYOK OpenAI-compatible translator, auto-shortener & LRU cache
│   └── services/               # SafeStorage vault, domain-split local drafts, ZIP/Plist/PNG parsers
├── src/
│   ├── App.tsx                 # Top-level workbench shell
│   ├── electron.d.ts           # Typed window.releasy IPC contract
│   ├── extensions/             # Generic workbench extension slots (step1:extra..step4:extra)
│   ├── app/                    # Domain state & store sync React hooks
│   ├── console/                # Pairing view, onboarding guide, release rail & 4-step workbench
│   ├── components/             # Layout, activity center, settings & store error modal
│   ├── i18n/                   # Bilingual (zh-CN / en) dictionary & context
│   ├── utils/                  # Pre-submit validators & store error classifier
│   └── styles/                 # Modular coss design-system stylesheets (Light & Dark themes)
└── tests/                      # Zero-dependency unit tests powered by node:test
```

---

## Getting Started

### Prerequisites

- **Node.js** `>= 20.0.0 < 26.0.0` (LTS `22` recommended via `.nvmrc`; Node 26 is currently unsupported due to an upstream Electron zip-extraction issue)
- **OS**: macOS, Windows, or Linux (on Linux, an active Secret Service keyring such as `gnome-keyring` or `kwallet` is required)

### Commands

```bash
# 1. Install dependencies
npm install

# 2. Start development mode (Vite HMR + Electron main process)
npm run dev

# 2b. Try the full 4-step release workflow without store credentials (isolated .mock-userdata sandbox)
npm run dev:mock

# 3. Run ESLint and unit tests
npm run lint
npm test

# 4. Type-check (renderer + main process checkJs) and build the renderer bundle
npm run build

# 5. Run headless Electron sandbox smoke tests (requires npm run build first)
npm run smoke

# 6. Launch desktop app against built dist/
npm start

# 7. Package desktop installer for your current OS (outputs to release/)
npm run dist
```

---

## License, Trademarks & Open-Core

- **License**: The source code in this repository is licensed under the **[Apache License, Version 2.0](./LICENSE)** (see also [NOTICE](./NOTICE)). Contributions are welcome under the DCO — see [CONTRIBUTING.md](./CONTRIBUTING.md).
- **Trademarks**: Per Section 6 of Apache-2.0, this license does not grant rights to the "Releasy" name or logos. Publicly redistributed forks or modified binaries must use distinct branding — see [TRADEMARKS.md](./TRADEMARKS.md).
- **Open-Core**: Alongside this open-source release workbench, the authors maintain **Releasy Pro**, a commercial edition adding ASO optimization intelligence, store screenshot/graphic authoring tools, and signed desktop installers.
- **Security**: To report a security issue privately, please follow [SECURITY.md](./SECURITY.md).
