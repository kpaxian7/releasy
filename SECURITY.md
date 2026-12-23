# Security Policy

Releasy handles sensitive app-publishing credentials on the user's local machine — including Apple App Store Connect `.p8` private keys, Google Cloud Service Account JSON keys, and BYOK AI API keys. We treat security vulnerabilities as top priority.

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.1.x` (`main`) | Yes |

## Reporting a Vulnerability

**Please do NOT report security vulnerabilities through public GitHub Issues or Discussions.**

Instead, report vulnerabilities privately via one of the following channels:

1. **GitHub Private Vulnerability Reporting** (preferred when enabled on the repository): use the *Security → Report a vulnerability* button.
2. **Email**: send a detailed report to **shawnlany.pro@gmail.com** with `[Releasy Security]` in the subject line.

Please include:
- Affected component/file (e.g., `electron/services/vault.js`, `electron/ipc/...`, `electron/preload.cjs`).
- Steps or a minimal proof-of-concept to reproduce the issue.
- Potential impact (credential exposure, sandbox escape, arbitrary file access, SSRF, etc.).

We aim to acknowledge receipt within **72 hours** and work with you on a coordinated fix and disclosure timeline.

## Security Architecture Summary

- **Zero Server Intermediary & Full Outbound Transparency**: Credentials never leave the user's machine except to sign official JWT/OAuth requests directly to Apple (`api.appstoreconnect.apple.com` and Apple's presigned build/asset upload storage URLs) and Google (`*.googleapis.com`), or to authenticate against the user's configured BYOK AI endpoint. The only other outbound requests are two credential-free read-only `GET` requests to the public `https://play.google.com/store/apps/details?id=<package>` page: (1) checking HTTP status when Play Developer Reporting API has no serving record so never-published draft apps are accurately detected (`electron/adapters/google/client.js`), and (2) reading the public `og:image` tag as a fallback icon lookup when Android Publisher API returns no icon URL (`electron/adapters/google/apps.js`).
- **OS Keychain Encryption & Per-Origin AI Key Isolation**: Secrets are encrypted at rest via Electron `safeStorage` (`electron/services/vault.js`). On Linux, Releasy explicitly rejects the weak `basic_text` fallback backend and requires a real system keyring (`gnome-keyring` / `kwallet`). BYOK AI API keys are stored per provider origin (`keysByOrigin` in `electron/services/aiConfig.js`) so switching presets or base URLs never leaks one provider's key to another, and remote AI endpoints strictly require `https://` (`http://` is restricted to loopback `localhost` / `127.0.0.1` / `::1`).
- **Renderer Isolation, External Host Allowlist & Packaged Dev-URL Guard**: BrowserWindows run with `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, and a strict Content-Security-Policy (`connect-src 'self'` in production). External browser navigation (`setWindowOpenHandler`, `will-navigate`, `will-frame-navigate`) is restricted strictly to `https://` URLs matching `ALLOWED_EXTERNAL_HOSTS` (`appstoreconnect.apple.com`, `developer.apple.com`, `play.google.com`, `console.cloud.google.com`, `github.com`). `VITE_DEV_SERVER_URL` is honored strictly when `!app.isPackaged` in both window loading and IPC sender verification.
- **IPC Sender & Dedicated File Path Allowlist**: All IPC handlers validate `event.senderFrame` origin and return type-accurate error fallbacks. File-inspection and upload IPCs check paths against a main-process-only `authorized-paths.json` registry populated exclusively via native open dialogs (`dialog.showOpenDialog`) or sandboxed drag-and-drop (`webUtils.getPathForFile`), never from renderer-writable draft files.
- **Opt-In Error Translation**: Raw store error messages are never sent to external BYOK AI endpoints unless the user explicitly enables error translation in Settings or clicks the manual translate action.
