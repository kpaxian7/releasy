import {
  fetchAppleMetadata,
  listAppleApps,
  listAppleVersions,
  pushAppleMetadata
} from "../adapters/apple/index.js";
import {
  fetchGoogleMetadata,
  listGoogleApps,
  listGoogleVersions,
  pushGoogleMetadata
} from "../adapters/google/index.js";
import {
  errorMessage,
  loadAccountAppCache,
  resolveAccountId,
  saveAccountAppCache
} from "../services/appCache.js";
import {
  clearDraftEntriesByPrefix,
  clearDraftEntry,
  getDraftEntry,
  saveDraftEntry
} from "../services/drafts.js";
import {
  isMockMode,
  mockFetchAppleMetadata,
  mockFetchGoogleMetadata,
  mockListAppleApps,
  mockListAppleVersions,
  mockListGoogleApps,
  mockListGoogleVersions,
  mockPushAppleMetadata,
  mockPushGoogleMetadata
} from "../services/mockStore.js";
import { handleIpc } from "./security.js";

export function registerMetadataIpc() {
  handleIpc("store:app-cache", async () => loadAccountAppCache(), {
    onError: () => ({})
  });

  handleIpc("store:list-apps", async (_event, payload) => {
    const store = payload?.store === "apple" ? "apple" : "google";
    const accountId = await resolveAccountId(store, payload);
    console.info("[store:list-apps] start", { store, accountId });
    try {
      const result = isMockMode()
        ? store === "google"
          ? mockListGoogleApps()
          : mockListAppleApps()
        : store === "google"
          ? await listGoogleApps({ accountId })
          : await listAppleApps({ accountId });
      if (!result?.ok) {
        console.warn("[store:list-apps] failed", { store, reason: result?.reason || "unknown error" });
      } else if (accountId) {
        await saveAccountAppCache(store, accountId, result.apps || []).catch((err) => {
          console.warn("[store:app-cache] save failed", { store, reason: errorMessage(err) });
        });
        console.info("[store:list-apps] done", { store, count: result.apps?.length || 0 });
      }
      return result;
    } catch (err) {
      const reason = errorMessage(err);
      console.error("[store:list-apps] exception", { store, reason });
      return { ok: false, apps: [], reason };
    }
  });

  handleIpc("store:list-versions", async (_event, payload) => {
    const store = payload?.store === "apple" ? "apple" : "google";
    if (isMockMode()) {
      return store === "apple"
        ? mockListAppleVersions({ appleId: payload?.appleId || payload?.selectedAppId })
        : mockListGoogleVersions({ packageName: payload?.packageName || payload?.selectedAppId });
    }
    const accountId = await resolveAccountId(store, payload);
    if (store === "apple") {
      return listAppleVersions({ appleId: payload?.appleId || payload?.selectedAppId, accountId });
    }
    return listGoogleVersions({ packageName: payload?.packageName || payload?.selectedAppId, accountId });
  });

  handleIpc("metadata:save", async (_event, payload) => {
    const store = payload?.store;
    if (store !== "apple" && store !== "google") {
      return {
        store: store || "google",
        savedAt: new Date().toISOString(),
        local: false,
        remote: false,
        fallback: true,
        reason: `Unsupported store: ${String(store || "")}`,
        logs: [`Unsupported store: ${String(store || "")}.`]
      };
    }

    const data = payload?.data || {};
    const packageName = (payload?.packageName || "").trim();
    const appleId = (payload?.appleId || payload?.selectedAppId || data?.selectedAppId || "").trim();
    const appStoreVersionId = (payload?.appStoreVersionId || data?.appStoreVersionId || "").trim();
    const remote = payload?.remote === true;
    const section =
      payload?.section === "basic" || payload?.section === "releaseNotes" ? payload.section : undefined;
    const accountId = await resolveAccountId(store, payload);

    const savedAt = new Date().toISOString();
    const baseResult = {
      store,
      savedAt,
      local: true,
      remote: false,
      logs: []
    };

    if (!remote) return baseResult;

    if (store === "apple") {
      const pushed = isMockMode()
        ? mockPushAppleMetadata({ appleId, appStoreVersionId, metadata: data, section })
        : await pushAppleMetadata({
            appleId,
            appStoreVersionId,
            metadata: data,
            accountId,
            section
          });
      if (pushed.ok) {
        return {
          ...baseResult,
          remote: true,
          partial: Boolean(pushed.partial),
          reason: pushed.reason,
          logs: [...baseResult.logs, ...(pushed.logs || [])]
        };
      }
      return {
        ...baseResult,
        remote: false,
        fallback: true,
        reason: pushed.reason,
        logs: [...baseResult.logs, ...(pushed.logs || []), `Remote sync failed: ${pushed.reason}.`]
      };
    }

    const pushed = isMockMode()
      ? mockPushGoogleMetadata({
          packageName,
          metadata: data,
          versionCodes: payload?.googleVersionCodes,
          section
        })
      : await pushGoogleMetadata({
          packageName,
          metadata: data,
          track: payload?.googleTrack,
          versionCodes: payload?.googleVersionCodes,
          accountId,
          section
        });
    if (pushed.ok) {
      return {
        ...baseResult,
        remote: true,
        partial: pushed.partial || undefined,
        ...(pushed.changesNotSentForReview ? { changesNotSentForReview: true } : {}),
        reason: pushed.reason || undefined,
        logs: [...baseResult.logs, ...(pushed.logs || [])]
      };
    }
    return {
      ...baseResult,
      remote: false,
      fallback: true,
      reason: pushed.reason,
      logs: [...baseResult.logs, ...(pushed.logs || []), `Remote sync failed: ${pushed.reason}.`]
    };
  });

  handleIpc("metadata:fetch-remote", async (_event, payload) => {
    const store = payload?.store === "apple" ? "apple" : "google";
    if (isMockMode()) {
      return store === "apple"
        ? mockFetchAppleMetadata({
            appleId: payload?.appleId || payload?.selectedAppId,
            appStoreVersionId: payload?.appStoreVersionId || payload?.versionId
          })
        : mockFetchGoogleMetadata({
            packageName: payload?.packageName || payload?.selectedAppId,
            versionCodes: payload?.googleVersionCodes
          });
    }
    const accountId = await resolveAccountId(store, payload);
    if (store === "apple") {
      return fetchAppleMetadata({
        appleId: payload?.appleId || payload?.selectedAppId,
        defaultLocale: payload?.defaultLocale,
        appStoreVersionId: payload?.appStoreVersionId || payload?.versionId,
        accountId
      });
    }
    return fetchGoogleMetadata({
      packageName: payload?.packageName,
      defaultLocale: payload?.defaultLocale,
      track: payload?.googleTrack,
      versionCodes: payload?.googleVersionCodes,
      accountId
    });
  });

  // 注意：save-draft 绝不调用 authorizeFilePath，渲染层写入任何草稿内容都无法绕过主进程文件路径白名单
  handleIpc("metadata:save-draft", async (_event, payload) =>
    saveDraftEntry(payload?.key, payload?.data)
  );

  handleIpc(
    "metadata:get-draft",
    async (_event, payload) => getDraftEntry(payload?.key),
    { onError: () => null }
  );

  handleIpc("metadata:clear-draft", async (_event, payload) =>
    clearDraftEntry(payload?.key)
  );

  handleIpc("metadata:clear-drafts-by-prefix", async (_event, payload) =>
    clearDraftEntriesByPrefix(payload?.prefixes)
  );
}
