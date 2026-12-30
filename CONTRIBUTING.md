# Contributing to Releasy

Thank you for your interest in contributing to **Releasy**! Releasy is a local-first, open-source desktop release console for Apple App Store Connect and Google Play Console.

## Developer Certificate of Origin (DCO)

We use the [Developer Certificate of Origin (DCO 1.1)](https://developercertificate.org/) instead of a heavyweight CLA. Every commit in a Pull Request must include a `Signed-off-by` trailer matching the commit author:

```bash
git commit -s -m "feat: describe your change"
```

This adds:

```text
Signed-off-by: Your Name <your.email@example.com>
```

By signing off, you certify that you wrote the contribution or otherwise have the right to submit it under the project's **Apache License, Version 2.0**.

## Local Development Setup

### Prerequisites

- **Node.js** `>= 20` (LTS 20 or 22 recommended)
- **npm** `>= 10`

### Workflow

```bash
# Install dependencies
npm install

# Launch Vite dev server + Electron main process
npm run dev

# Launch isolated Mock Sandbox (no real Apple/Google credentials needed)
npm run dev:mock

# Run ESLint static analysis and unit tests
npm run lint
npm test

# Type-check and build production renderer bundle
npm run build

# Run headless Electron smoke test against dist/
npm run smoke

# Package unpacked desktop app bundle to verify electron-builder packaging
npm run pack
```

## Architecture & Security Guidelines

Before opening a Pull Request, make sure your changes respect Releasy's core boundaries:

1. **Strict Local-First**: Do **not** introduce telemetry, analytics, cloud accounts, or proprietary backend calls. All external traffic must go directly from the Electron main process to official store endpoints (Apple App Store Connect, Google APIs) or the user's configured BYOK AI endpoint.
2. **Electron Security**:
   - Keep `contextIsolation: true`, `sandbox: true`, and `nodeIntegration: false`.
   - Keep production CSP `connect-src 'self'`; perform external HTTP requests in the main process through typed IPC channels in `electron/preload.cjs` and `src/electron.d.ts`.
   - Never log or expose decrypted store credentials (`.p8` keys, service account JSON) or AI API keys to the renderer process.
   - Any new file-reading IPC must verify paths through `electron/ipc/security.js`.
3. **Bilingual UI & Theme Parity**:
   - Every user-facing string in the renderer must exist in both `zh-CN` and `en` in `src/i18n/dictionary.ts`.
   - Verify UI changes in both **Light** and **Dark** themes.
4. **Verification**:
   - `npm test`, `npm run build`, and `npm run smoke` must all pass cleanly before submitting a PR.

## Commit Message Convention

We follow [Conventional Commits](https://www.conventionalcommits.org/):

- `feat:` — new user-facing capability
- `fix:` — bug fix
- `refactor:` — internal code restructuring without behavior change
- `test:` — adding or updating automated tests
- `docs:` — documentation updates
- `chore:` — tooling, CI, or dependency maintenance
