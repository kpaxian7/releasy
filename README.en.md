# Releasy

**[中文](./README.md)** | **English**

**Releasy** is a local-first, open-source (**Apache-2.0**) desktop release console that unifies **Apple App Store Connect** and **Google Play Console** metadata editing, multi-locale release notes, screenshot preparation, binary uploads (`.ipa` / `.aab`), and review submissions into a single 4-step workbench.

- **Zero Cloud Login, Zero Relay Server**: No proprietary backend, telemetry, or account wall. All store API requests go directly from your local Electron main process to official Apple and Google endpoints. *(Note: when Google's Reporting API has no live serving record for an app, Releasy performs one read-only HTTP status check against the public `play.google.com` listing page to distinguish never-published draft apps.)*
- **OS-Keychain Credential Encryption**: App Store Connect `.p8` private keys, Google Play service-account JSON keys, and BYOK AI API keys are encrypted locally via Electron `safeStorage` (macOS Keychain, Windows DPAPI, Linux Secret Service / KWallet — weak `basic_text` fallback on Linux is explicitly blocked).
- **BYOK OpenAI-Compatible Translation**: Connect OpenAI, DeepSeek, OpenRouter, or a local Ollama / LM Studio server to batch-translate metadata and release notes with store character-limit checks and automatic shortening. Raw store error messages are never sent to external LLMs unless you explicitly opt in or click translate.

---

## Key Features

1. **Dual-Store App Pairing & Multi-Account Isolation**
   - Connect multiple App Store Connect API keys and Google Play service accounts. Pair your iOS and Android apps into one workspace (or manage single-platform apps standalone) with strict fail-closed account resolution.
2. **Unified 4-Step Release Pipeline**
   - **`01` Basic Info**: Side-by-side or unified editing of app names, subtitles / short descriptions, full descriptions, keywords, support/marketing/privacy URLs, and App Store review contact & demo credentials.
   - **`02` What's New**: Manage multi-locale release notes in one place with one-click BYOK AI translation and per-store character limit validation.
   - **`03` Screenshots**: Drag-and-drop PNG / JPEG dimension validation, automatic alpha-channel stripping on white background for iOS screenshots (preserving ICC/sRGB color profiles), remote reordering, deletion, and cross-store reuse.
   - **`04` Binary & Submit**:
     - **App Store**: Local `.ipa` `Info.plist` inspection (XML & binary plist, ZIP64 supported), chunked direct upload via the App Store Connect Build Upload API, export compliance configuration, manual/automatic release selection, and review submission.
     - **Google Play**: Local `.aab` protobuf `AndroidManifest.xml` inspection, App Bundle upload with SHA-256 deduplication, safe edit commits (`ERROR_IF_IN_REVIEW` by default so active reviews are never silently canceled), and Managed Publishing support.
3. **Instant Store Error Classification**
   - Built-in classifier recognizes common submission blockers (compliance 409/419, duplicate build numbers, first-release draft restrictions, in-review conflicts) with direct deep links to the exact App Store Connect or Play Console page.

---

## Architecture

Releasy uses a layered **Electron Main Process (ESM) + Sandboxed Narrow Preload (`window.releasy`) + React 19 / TypeScript / Vite Renderer** architecture:

```text
releasy/
├── shared/
│   └── locales.js              # Single source of truth for store locale mappings & bilingual names
├── electron/
│   ├── main.js                 # App lifecycle & single-instance lock
│   ├── window.js               # Sandboxed BrowserWindow, strict CSP, external URL guard
│   ├── preload.cjs             # contextIsolation + sandbox narrow IPC bridge (window.releasy)
│   ├── ipc/                    # Domain-split IPC handlers with sender & file-path guards
│   ├── adapters/
│   │   ├── apple/              # App Store Connect REST & Build Upload API adapter
│   │   ├── google/             # Google Play Android Publisher v3 & Reporting API adapter
│   │   └── translation.js      # BYOK OpenAI-compatible translator, auto-shortener & LRU cache
│   └── services/               # SafeStorage vault, atomic JSON storage, ZIP/Plist/PNG parsers
├── src/
│   ├── App.tsx                 # Top-level workbench shell
│   ├── electron.d.ts           # Typed window.releasy IPC contract
│   ├── extensions/             # Open-Core extension seam for optional workbench plugins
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

- **Node.js** `>= 20` (LTS 20 or 22 recommended)
- **OS**: macOS, Windows, or Linux (on Linux, an active Secret Service keyring such as `gnome-keyring` or `kwallet` is required)

### Commands

```bash
# 1. Install dependencies
npm install

# 2. Start development mode (Vite HMR + Electron main process)
npm run dev

# 3. Run unit tests
npm test

# 4. Type-check and build the renderer bundle
npm run build

# 5. Run headless Electron sandbox smoke tests (requires npm run build first)
npm run smoke

# 6. Launch desktop app against built dist/
npm start
```

---

## License, Trademarks & Open-Core

- **License**: The source code in this repository is licensed under the **[Apache License, Version 2.0](./LICENSE)** (see also [NOTICE](./NOTICE)). Contributions are welcome under the DCO — see [CONTRIBUTING.md](./CONTRIBUTING.md).
- **Trademarks**: Per Section 6 of Apache-2.0, this license does not grant rights to the "Releasy" name or logos. Publicly redistributed forks or modified binaries must use distinct branding — see [TRADEMARKS.md](./TRADEMARKS.md).
- **Open-Core**: Alongside this open-source release workbench, the authors maintain **Releasy Pro**, a commercial edition adding ASO optimization intelligence, store screenshot/graphic authoring tools, and signed desktop installers.
- **Security**: To report a security issue privately, please follow [SECURITY.md](./SECURITY.md).
