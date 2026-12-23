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

- **Zero Server Intermediary**: Credentials never leave the user's machine except to sign official JWT/OAuth requests directly to Apple (`api.appstoreconnect.apple.com`) and Google (`*.googleapis.com`), or to authenticate against the user's configured BYOK AI endpoint.
- **OS Keychain Encryption**: Secrets are encrypted at rest via Electron `safeStorage` (`electron/services/vault.js`). On Linux, Releasy explicitly rejects the weak `basic_text` fallback backend and requires a real system keyring (`gnome-keyring` / `kwallet`).
- **Renderer Isolation**: BrowserWindows run with `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, and a strict Content-Security-Policy (`connect-src 'self'` in production).
- **IPC Sender & File Path Guards**: All IPC handlers validate `event.senderFrame` origin and catch unhandled errors cleanly. File-inspection and upload IPCs only read host paths explicitly selected via native file dialogs, authorized drag-and-drop (`webUtils.getPathForFile`), or user-persisted screenshot queues.
- **Opt-In Error Translation**: Raw store error messages are never sent to external BYOK AI endpoints unless the user explicitly enables error translation in Settings or clicks the manual translate action.
