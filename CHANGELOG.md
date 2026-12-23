# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.1.0] - 2026-12-23

### Added
- Initial open-source release under **Apache License, Version 2.0** (with [TRADEMARKS.md](./TRADEMARKS.md) open-core brand policy).
- Dual-store app pairing and multi-account credential management for **Apple App Store Connect** (`.p8` ES256 JWT) and **Google Play Console** (Service Account JSON).
- Unified 4-step release workbench:
  - `01` Basic metadata & App Store review contact/demo account sync
  - `02` Multi-locale release notes with BYOK OpenAI-compatible AI translation & length shortening
  - `03` Screenshot dimension inspection, automatic iOS PNG alpha stripping, remote delete & reorder
  - `04` Local `.ipa` / `.aab` manifest inspection, chunked direct upload, export compliance, and review submission
- Sandboxed Electron renderer (`sandbox: true`, `contextIsolation: true`), IPC sender verification, authorized file-path guard, Linux keyring backend enforcement, and opt-in AI error translation.
- Node built-in unit test suite (`npm test`) covering ZIP/ZIP64, binary/XML plist, AAB protobuf manifest, PNG alpha stripping, JPEG headers, and locale mappings, plus headless Electron smoke tests (`npm run smoke`).
