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
  FORBIDDEN_KEYS,
  errorMessage,
  loadAccountAppCache,
  resolveAccountId,
  saveAccountAppCache
} from "../services/appCache.js";
import { readJson, updateJson } from "../services/storage.js";
import { authorizeFilePath, handleIpc } from "./security.js";

const DRAFTS_FILE = "metadata-drafts.json";

export function registerMetadataIpc() {
  handleIpc("store:app-cache", async () => loadAccountAppCache());

  handleIpc("store:list-apps", async (_event, payload) => {
    const store = payload?.store === "apple" ? "apple" : "google";
    const accountId = await resolveAccountId(store, payload);
    console.info("[store:list-apps] start", { store, accountId });
    try {
      const result =
        store === "google" ? await listGoogleApps({ accountId }) : await listAppleApps({ accountId });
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
      const pushed = await pushAppleMetadata({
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

    const pushed = await pushGoogleMetadata({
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

  handleIpc("metadata:save-draft", async (_event, payload) => {
    const key = String(payload?.key || "").trim();
    if (!key || FORBIDDEN_KEYS.has(key)) return { ok: false, reason: "invalid draft key" };
    // 若保存的是截图队列草稿，把其中已在当前会话验证过的路径同步留存在授权集合中
    if (key.startsWith("shots:") && Array.isArray(payload?.data)) {
      for (const shot of payload.data) {
        if (typeof shot?.filePath === "string" && shot.filePath.trim()) {
          authorizeFilePath(shot.filePath);
        }
      }
    }
    const savedAt = new Date().toISOString();
    await updateJson(DRAFTS_FILE, {}, (drafts) => {
      drafts[key] = { data: payload?.data ?? null, savedAt };
      return drafts;
    });
    return { ok: true, savedAt };
  });

  handleIpc("metadata:get-draft", async (_event, payload) => {
    const key = String(payload?.key || "").trim();
    if (!key || FORBIDDEN_KEYS.has(key)) return null;
    const drafts = await readJson(DRAFTS_FILE, {});
    return Object.hasOwn(drafts, key) ? drafts[key] || null : null;
  });

  handleIpc("metadata:clear-draft", async (_event, payload) => {
    const key = String(payload?.key || "").trim();
    if (!key || FORBIDDEN_KEYS.has(key)) return { ok: false, reason: "invalid draft key" };
    await updateJson(DRAFTS_FILE, {}, (drafts) => {
      if (!Object.hasOwn(drafts, key)) return undefined;
      delete drafts[key];
      return drafts;
    });
    return { ok: true };
  });

  handleIpc("metadata:clear-drafts-by-prefix", async (_event, payload) => {
    const prefixes = Array.isArray(payload?.prefixes)
      ? payload.prefixes.map((item) => String(item || "").trim()).filter(Boolean)
      : [];
    if (prefixes.length === 0) return { ok: false, reason: "missing prefixes", removed: 0 };
    let removed = 0;
    await updateJson(DRAFTS_FILE, {}, (drafts) => {
      for (const key of Object.keys(drafts)) {
        if (prefixes.some((prefix) => key.startsWith(prefix))) {
          delete drafts[key];
          removed += 1;
        }
      }
      return removed > 0 ? drafts : undefined;
    });
    return { ok: true, removed };
  });
}
