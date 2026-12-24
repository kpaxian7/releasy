import { dialog } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { listAppleApps } from "../adapters/apple/index.js";
import { listGoogleApps } from "../adapters/google/index.js";
import {
  deriveAppleAccountId,
  deriveGoogleAccountId,
  findSupersededAppleAccounts,
  listAccounts,
  persistAccountWithSecrets,
  removeAccount,
  summarizeAppleAccount,
  summarizeGoogleAccount
} from "../services/accounts.js";
import { MAX_CREDENTIAL_FILE_BYTES, errorMessage, saveAccountAppCache } from "../services/appCache.js";
import { isMockMode, mockListAppleApps, mockListGoogleApps } from "../services/mockStore.js";
import {
  CredentialFormatError,
  parseAppleP8,
  parseGoogleServiceAccount
} from "../services/credentials.js";
import { msg } from "../services/uiLanguage.js";
import {
  listSecretSummaries,
  summarizeCredential
} from "../services/vault.js";
import { dialogParentFor } from "../window.js";
import { assertAuthorizedFilePath, authorizeFilePath, handleIpc } from "./security.js";

export function registerAccountsIpc() {
  handleIpc(
    "accounts:list",
    async () => listAccounts(),
    {
      onError: () => ({
        google: { accounts: [], activeAccountId: "" },
        apple: { accounts: [], activeAccountId: "" }
      })
    }
  );

  handleIpc("accounts:remove", async (_event, payload) => {
    const store = payload?.store;
    const accountId = String(payload?.accountId || "").trim();
    if (store !== "google" && store !== "apple") {
      return { ok: false, reason: "invalid store" };
    }
    if (!accountId) {
      return { ok: false, reason: "missing accountId" };
    }
    const index = await removeAccount(store, accountId);
    return { ok: true, index };
  });

  handleIpc("credentials:import-file", async (event, payload) => {
    const store = payload?.store;
    const key = payload?.key;
    if (store !== "google" || key !== "service-account") {
      return {
        error: {
          code: "INVALID_TARGET",
          message: msg("仅支持导入 Google 服务账号 JSON 密钥", "Only Google Service Account JSON keys are supported here")
        }
      };
    }

    const parent = dialogParentFor(event);
    /** @type {import("electron").OpenDialogOptions} */
    const dialogOptions = {
      title: payload?.title || msg("导入凭证文件", "Import credential file"),
      properties: ["openFile"],
      filters: payload?.filters || [{ name: "JSON", extensions: ["json"] }]
    };
    const result = parent
      ? await dialog.showOpenDialog(parent, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);

    if (result.canceled || result.filePaths.length === 0) return null;

    const filePath = authorizeFilePath(result.filePaths[0]);
    let raw;
    try {
      const stat = await fs.stat(filePath);
      if (stat.size > MAX_CREDENTIAL_FILE_BYTES) {
        return {
          error: {
            code: "INVALID_FORMAT",
            message: msg("凭证文件过大（上限 1 MB）", "Credential file is too large (max 1 MB)")
          }
        };
      }
      raw = await fs.readFile(filePath, "utf8");
    } catch (err) {
      return {
        error: {
          code: "READ_FAILED",
          message: errorMessage(err) || msg("读取凭证文件失败", "Failed to read credential file")
        }
      };
    }

    let value;
    try {
      value = parseGoogleServiceAccount(raw, filePath).value;
    } catch (err) {
      if (err instanceof CredentialFormatError) {
        return { error: { code: "INVALID_FORMAT", message: err.message } };
      }
      return {
        error: {
          code: "PARSE_FAILED",
          message: err.message || msg("凭证文件解析失败", "Failed to parse credential file")
        }
      };
    }

    let accountId;
    try {
      accountId = deriveGoogleAccountId(value);
    } catch (err) {
      return {
        error: { code: "INVALID_FORMAT", message: err.message || "service account missing client_email" }
      };
    }

    const appList = isMockMode() ? mockListGoogleApps() : await listGoogleApps({ credentials: value });
    if ("authFailed" in appList && appList.authFailed) {
      return { error: { code: "GOOGLE_AUTH_FAILED", message: appList.reason } };
    }

    const summary = summarizeCredential(store, key, value, filePath);
    const accountSummary = summarizeGoogleAccount(value);
    try {
      await persistAccountWithSecrets({
        store,
        accountId,
        accountSummary,
        secrets: [{ key, value, summary }]
      });
    } catch (err) {
      return {
        error: {
          code: "SAVE_FAILED",
          message: errorMessage(err) || msg("保存凭证失败", "Failed to save credentials")
        }
      };
    }

    if (appList?.ok) {
      await saveAccountAppCache("google", accountId, appList.apps || []).catch((err) => {
        console.warn("[store:app-cache] google save failed", errorMessage(err));
      });
    }

    return {
      store,
      key,
      summary,
      accountId,
      account: { id: accountId, ...accountSummary },
      apps: appList?.apps || [],
      listOk: Boolean(appList?.ok),
      listReason: appList?.ok ? undefined : appList?.reason,
      publisherIssue: "publisherIssue" in (appList || {}) ? /** @type {any} */ (appList).publisherIssue : undefined,
      updatedAt: new Date().toISOString()
    };
  });

  handleIpc("credentials:bind-apple", async (event, payload) => {
    const body = payload || {};
    const issuerId = String(body.issuerId || "").trim();
    const keyId = String(body.keyId || "").trim();
    const requestedFilePath = typeof body.p8FilePath === "string" ? body.p8FilePath.trim() : "";
    let rawP8;
    let filePath;

    if (!issuerId || !keyId) {
      return {
        error: {
          code: "MISSING_FIELDS",
          message: msg("请填写 Issuer ID 和 Key ID", "Please enter both Issuer ID and Key ID")
        }
      };
    }

    if (requestedFilePath) {
      try {
        filePath = await assertAuthorizedFilePath(requestedFilePath);
      } catch (err) {
        return {
          error: {
            code: /** @type {any} */ (err)?.code || "UNAUTHORIZED_FILE_PATH",
            message: errorMessage(err) || msg("未授权读取该 .p8 文件", "Unauthorized .p8 file path")
          }
        };
      }
    } else {
      const parent = dialogParentFor(event);
      /** @type {import("electron").OpenDialogOptions} */
      const dialogOptions = {
        title: msg("导入 App Store Connect .p8 私钥文件", "Import App Store Connect .p8 private key"),
        properties: ["openFile"],
        filters: [{ name: "Private Key (.p8)", extensions: ["p8"] }]
      };
      const result = parent
        ? await dialog.showOpenDialog(parent, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions);

      if (result.canceled || result.filePaths.length === 0) return null;
      filePath = authorizeFilePath(result.filePaths[0]);
    }

    try {
      const stat = await fs.stat(filePath);
      if (stat.size > MAX_CREDENTIAL_FILE_BYTES) {
        return {
          error: {
            code: "INVALID_FORMAT",
            message: msg(".p8 私钥文件过大（上限 1 MB）", ".p8 private key file is too large (max 1 MB)")
          }
        };
      }
      rawP8 = await fs.readFile(filePath, "utf8");
    } catch (err) {
      return {
        error: {
          code: "READ_FAILED",
          message: errorMessage(err) || msg("读取 .p8 文件失败", "Failed to read .p8 file")
        }
      };
    }

    let p8Value;
    try {
      p8Value = parseAppleP8(rawP8).value;
    } catch (err) {
      if (err instanceof CredentialFormatError) {
        return { error: { code: "INVALID_FORMAT", message: err.message } };
      }
      return {
        error: {
          code: "PARSE_FAILED",
          message: err.message || msg("凭证文件解析失败", "Failed to parse credential file")
        }
      };
    }

    const appList = isMockMode()
      ? mockListAppleApps()
      : await listAppleApps({
          credentials: { ok: true, issuerId, keyId, privateKey: p8Value }
        });
    if (!appList.ok) {
      return { error: { code: "ASC_VALIDATION_FAILED", message: appList.reason } };
    }

    const accountId = deriveAppleAccountId({ issuerId, keyId });
    const fieldsSummary = {
      label: "App Store Connect API",
      detail: `${keyId} / ${issuerId.slice(0, 8)}...`
    };
    const p8Summary = {
      label: filePath ? path.basename(filePath) : `AuthKey_${keyId}.p8`,
      detail: "App Store Connect API Key",
      fileName: filePath ? path.basename(filePath) : undefined
    };

    const accountSummary = summarizeAppleAccount({ issuerId, keyId });
    try {
      await persistAccountWithSecrets({
        store: "apple",
        accountId,
        accountSummary,
        secrets: [
          { key: "api-fields", value: { issuerId, keyId }, summary: fieldsSummary },
          { key: "p8-key", value: p8Value, summary: p8Summary }
        ]
      });
    } catch (err) {
      return {
        error: {
          code: "SAVE_FAILED",
          message: errorMessage(err) || msg("保存 Apple 凭证失败", "Failed to save Apple credentials")
        }
      };
    }

    await saveAccountAppCache("apple", accountId, appList.apps).catch((err) => {
      console.warn("[store:app-cache] apple save failed", errorMessage(err));
    });

    const replacedAccountIds = await findSupersededAppleAccounts({ issuerId, accountId });

    return {
      store: "apple",
      accountId,
      account: { id: accountId, ...accountSummary },
      replacedAccountIds,
      updatedAt: new Date().toISOString(),
      apps: appList.apps,
      logs: appList.logs || [],
      summaries: [
        { key: `apple:${accountId}:api-fields`, summary: fieldsSummary },
        { key: `apple:${accountId}:p8-key`, summary: p8Summary }
      ]
    };
  });

  handleIpc("credentials:summary", async (_event, store) => listSecretSummaries(store), {
    onError: () => []
  });
}
