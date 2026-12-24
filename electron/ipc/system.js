import { app, dialog } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { testAiTranslation, translate } from "../adapters/translation.js";
import { getAiTranslationConfig, saveAiTranslationConfig } from "../services/aiConfig.js";
import { mockTranslateIfUnconfigured } from "../services/mockStore.js";
import { readJson, updateJson } from "../services/storage.js";
import { msg } from "../services/uiLanguage.js";
import { getPassiveEncryptionStatus } from "../services/vault.js";
import {
  PREFS_FILE,
  applyNativeTheme,
  dialogParentFor,
  getDefaultPrefs,
  normalizeTheme,
  setUiLanguage
} from "../window.js";
import {
  assertAuthorizedFilePath,
  authorizeFilePath,
  authorizeFilePaths,
  handleIpc
} from "./security.js";

export function registerSystemIpc() {
  handleIpc("workspace:get", () => {
    const enc = getPassiveEncryptionStatus();
    return {
      userData: app.getPath("userData"),
      encryptionAvailable: enc.available,
      encryptionBackend: enc.backend
    };
  });

  handleIpc(
    "file:select",
    async (event, options) => {
      const opts = options || {};
      const parent = dialogParentFor(event);
      const dialogOptions = {
        title: opts.title || msg("选择文件", "Select file"),
        properties: opts.properties || ["openFile"],
        filters: opts.filters || [{ name: "All Files", extensions: ["*"] }]
      };
      const result = parent
        ? await dialog.showOpenDialog(parent, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions);
      if (result.canceled || result.filePaths.length === 0) return null;
      authorizeFilePath(result.filePaths[0]);
      return result.filePaths[0];
    },
    { onError: () => null }
  );

  handleIpc(
    "file:select-many",
    async (event, options) => {
      const opts = options || {};
      const parent = dialogParentFor(event);
      const dialogOptions = {
        title: opts.title || msg("选择文件", "Select files"),
        properties: opts.properties || ["openFile", "multiSelections"],
        filters: opts.filters || [{ name: "All Files", extensions: ["*"] }]
      };
      const result = parent
        ? await dialog.showOpenDialog(parent, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions);
      if (result.canceled) return [];
      authorizeFilePaths(result.filePaths);
      return result.filePaths;
    },
    { onError: () => [] }
  );

  handleIpc(
    "file:stat",
    async (_event, filePath) => {
      if (!filePath || typeof filePath !== "string") return null;
      try {
        const safePath = await assertAuthorizedFilePath(filePath);
        const stats = await fs.stat(safePath);
        return {
          filePath: safePath,
          fileName: path.basename(safePath),
          size: stats.size,
          modifiedAt: stats.mtime.toISOString()
        };
      } catch {
        return null;
      }
    },
    { onError: () => null }
  );

  handleIpc(
    "prefs:load",
    async () => {
      const defaults = getDefaultPrefs();
      const stored = await readJson(PREFS_FILE, {});
      return { ...defaults, ...stored };
    },
    { onError: () => getDefaultPrefs() }
  );

  handleIpc("prefs:save", async (_event, payload) => {
    const defaults = getDefaultPrefs();
    const patch = {};
    if (payload && "theme" in payload) patch.theme = normalizeTheme(payload.theme);
    if (payload && "uiLanguage" in payload) {
      patch.uiLanguage = payload.uiLanguage === "en" ? "en" : "zh-CN";
    }
    const next = await updateJson(PREFS_FILE, {}, (stored) => ({
      ...defaults,
      ...stored,
      ...patch
    }));
    if ("theme" in patch) applyNativeTheme(patch.theme);
    if ("uiLanguage" in patch) setUiLanguage(patch.uiLanguage);
    return next;
  });

  // ── 本地自带密钥（BYOK）AI 翻译 ───────────────────────────
  handleIpc("ai:get-config", async (_event, payload) => getAiTranslationConfig(payload || {}));
  handleIpc("ai:save-config", async (_event, payload) => saveAiTranslationConfig(payload || {}));
  handleIpc("ai:test-config", async (_event, payload) => testAiTranslation(payload || {}));
  handleIpc("translation:translate", async (_event, payload) => {
    const mocked = await mockTranslateIfUnconfigured(payload || {});
    if (mocked) return mocked;
    return translate(payload || {});
  });
}
