import { useCallback, useRef, useState } from "react";
import { useT } from "../i18n";
import type { MetadataLocale, MetadataState, StoreKind } from "../types";
import { suggestNextVersionString } from "./helpers";
import type { ReleaseStoreState } from "./useReleaseStoreState";
import type { RemoteMetadataActions } from "./useRemoteMetadata";
import type { StatusBridge } from "./useStatusBridge";
import type { StoreAccountsState } from "./useStoreAccounts";

const appApi = window.releasy;

export type CreateVersionPromptState =
  | { mode: "create"; store?: StoreKind; suggested: string; error?: string }
  | { mode: "rename"; store: StoreKind; versionId: string; original: string; error?: string }
  | null;

interface UseVersionLifecycleDeps {
  accounts: StoreAccountsState;
  release: ReleaseStoreState;
  remote: RemoteMetadataActions;
  status: StatusBridge;
}

/**
 * 版本创建与重命名生命周期：
 * - 单端新建（App Store 版本 / Google Play 正式轨道草稿 release）与双端同名同建；
 * - 新建期间整窗忙碌锁定、App Store 新版本清空更新说明并继承上一版本基础信息；
 * - 可编辑版本重命名及 Google Play 派生版本 ID（production:<名字/versionCode>）缓存无损迁移。
 */
export function useVersionLifecycle({ accounts, release, remote, status }: UseVersionLifecycleDeps) {
  const t = useT();
  const { apps, selectedApps, selectedAppsRef } = accounts;
  const {
    setWorkspace,
    activeBindingIdRef,
    accountOf,
    resolveGooglePackageName,
    metadata,
    setMetadata,
    metadataRef,
    updateMetadata,
    deploy,
    updateDeploy,
    resetVersionDeploy,
    versions,
    setUcVersionsReady,
    setSelectedVersionIds,
    selectedVersionIdsRef,
    settledVersionIdRef,
    setConsoleBootLoading,
    versionDataCache,
    cacheVersionState,
    loadedVersionIdRef,
    partialFetchRef
  } = release;
  const { fetchMetadataForStore, refreshVersionsForStore, loadAppleReviewDetail, selectVersionForStore } = remote;
  const { withLoading, setStatusText, openStoreError } = status;

  const [createVersionPrompt, setCreateVersionPrompt] = useState<CreateVersionPromptState>(null);
  const [createVersionInput, setCreateVersionInput] = useState("");
  const [ucCreatingVersion, setUcCreatingVersion] = useState("");
  const ucCreatingVersionRef = useRef(false);

  const createAppStoreVersion = () => {
    const current = deploy.apple;
    const suggested =
      suggestNextVersionString(versions.apple) ||
      current.versionString ||
      metadata.apple.appStoreVersionString ||
      "";
    setCreateVersionInput(suggested);
    setCreateVersionPrompt({ mode: "create", store: "apple", suggested });
  };

  const handleCreateVersionFor = (store: StoreKind) => {
    setWorkspace("unified");
    if (store === "apple") {
      createAppStoreVersion();
      return;
    }
    const suggested =
      suggestNextVersionString(versions.google) || suggestNextVersionString(versions.apple) || "";
    setCreateVersionInput(suggested);
    setCreateVersionPrompt({ mode: "create", store: "google", suggested });
  };

  const openRenameVersion = (store: StoreKind, versionId: string) => {
    const target = versions[store].find((item) => item.id === versionId);
    if (!target || !target.editable) return;
    setCreateVersionInput(target.versionString || "");
    setCreateVersionPrompt({
      mode: "rename",
      store,
      versionId,
      original: target.versionString || ""
    });
  };

  const migrateGoogleVersionId = useCallback(
    (fromId: string, toId: string) => {
      if (!fromId || !toId || fromId === toId) return;
      const cache = versionDataCache.current.google;
      if (cache[fromId]) {
        cache[toId] = cache[fromId];
        delete cache[fromId];
      }
      const appId = selectedAppsRef.current.google;
      if (appId) {
        const fromPartialKey = `google:${appId}:${fromId}`;
        if (partialFetchRef.current[fromPartialKey]) {
          partialFetchRef.current[`google:${appId}:${toId}`] = partialFetchRef.current[fromPartialKey];
          delete partialFetchRef.current[fromPartialKey];
        }
      }
      if (loadedVersionIdRef.current.google === fromId) {
        loadedVersionIdRef.current.google = toId;
        selectedVersionIdsRef.current = { ...selectedVersionIdsRef.current, google: toId };
        settledVersionIdRef.current = { ...settledVersionIdRef.current, google: toId };
        setSelectedVersionIds((current) => ({ ...current, google: toId }));
      }
    },
    [
      loadedVersionIdRef,
      partialFetchRef,
      selectedAppsRef,
      selectedVersionIdsRef,
      setSelectedVersionIds,
      settledVersionIdRef,
      versionDataCache
    ]
  );

  const runCreateVersionFlow = async (nextVersion: string, flow: () => Promise<void>) => {
    if (ucCreatingVersionRef.current) return;
    ucCreatingVersionRef.current = true;
    setUcCreatingVersion(nextVersion);
    (document.activeElement as HTMLElement | null)?.blur?.();
    try {
      await flow();
    } finally {
      ucCreatingVersionRef.current = false;
      setUcCreatingVersion("");
    }
  };

  const createGoogleVersionRemote = async (nextVersion: string): Promise<boolean> => {
    const pkg = resolveGooglePackageName();
    if (!pkg) {
      setStatusText(t("status.createVersionFailed", { reason: "missing packageName" }));
      return false;
    }
    let ok = false;
    let createdId = "";
    await withLoading("create-version", async () => {
      let result: { ok: boolean; changesNotSentForReview?: boolean; reason?: string } | undefined;
      try {
        result = await appApi?.createGooglePlayDraftRelease?.({
          packageName: pkg,
          releaseName: nextVersion,
          track: "production",
          accountId: accountOf("google")
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        openStoreError(t("status.createVersionFailed", { reason }), "google");
        return;
      }
      if (!result?.ok) {
        const reason =
          (result as { code?: string } | undefined)?.code === "draft_exists"
            ? t("uc.gpDraftExists")
            : result?.reason || t("status.operationFailed");
        openStoreError(t("status.createVersionFailed", { reason }), "google");
        return;
      }
      if (result.changesNotSentForReview) {
        setStatusText(t("uc.gpSavedNotSentForReview"), { level: "warning" });
      } else {
        setStatusText(t("status.versionCreated", { version: nextVersion }), { level: "success" });
      }
      const list = await refreshVersionsForStore("google");
      const norm = (value: string) => String(value || "").trim().replace(/^v/i, "");
      const created = Array.isArray(list)
        ? list.find((item) => norm(item.versionString) === norm(nextVersion))
        : undefined;
      if (created && loadedVersionIdRef.current.google !== created.id) createdId = created.id;
      ok = true;
    });
    if (createdId) await selectVersionForStore(createdId, "google");
    return ok;
  };

  const createAppleVersionRemote = async (nextVersion: string, dualCreate: boolean) => {
    setConsoleBootLoading((prev) => ({ ...prev, apple: true }));
    if (dualCreate) setUcVersionsReady({ apple: false, google: false });
    let appleCreated = false;
    await withLoading("create-version", async () => {
      const selectedAppId = selectedApps.apple;
      const appleApp = apps.apple.find((item) => item.id === selectedAppId);
      const current = deploy.apple;
      const prevContent = metadataRef.current.apple;
      const prevHasContent = Boolean(
        prevContent.primary?.description?.trim() ||
          prevContent.primary?.keywords?.trim() ||
          Object.values(prevContent.translations || {}).some(
            (loc) => loc?.description?.trim() || loc?.keywords?.trim()
          )
      );
      const result = await appApi?.createAppStoreVersion({
        appleId: appleApp?.appleId || selectedAppId,
        selectedAppId,
        versionString: nextVersion,
        copyright: prevContent.copyright || current.copyright,
        releaseType: prevContent.releaseType || current.releaseType,
        usesIdfa: typeof prevContent.usesIdfa === "boolean" ? prevContent.usesIdfa : current.usesIdfa,
        accountId: accountOf("apple")
      });
      if (!result) {
        setStatusText(t("status.apiNotReadyForVersion"));
        return;
      }
      if (!result.ok) {
        updateDeploy("apple", {
          status: "error",
          logs: [t("status.createVersionFailedLog", { reason: result.reason })]
        });
        openStoreError(t("status.createVersionFailed", { reason: result.reason }), "apple");
        return;
      }
      appleCreated = true;
      const leavingId = selectedVersionIdsRef.current.apple;
      if (leavingId && loadedVersionIdRef.current.apple === leavingId) cacheVersionState("apple", leavingId);
      resetVersionDeploy("apple");
      updateDeploy("apple", {
        status: "done",
        versionString: result.data.versionString || nextVersion,
        logs: result.logs || [t("status.versionCreated", { version: result.data.versionString || nextVersion })]
      });
      updateMetadata("apple", {
        appStoreVersionId: result.data.id,
        appStoreVersionString: result.data.versionString || nextVersion,
        appStoreState: result.data.appStoreState
      });
      selectedVersionIdsRef.current = { ...selectedVersionIdsRef.current, apple: result.data.id || "" };
      setSelectedVersionIds((prev) => ({ ...prev, apple: result.data.id || "" }));
      await refreshVersionsForStore("apple");
      if (result.data.id && selectedAppId) {
        await fetchMetadataForStore("apple", selectedAppId, metadata.apple.defaultLocale, result.data.id);
        void loadAppleReviewDetail(result.data.id);
        if (loadedVersionIdRef.current.apple === result.data.id) {
          const newVersionId = result.data.id;
          const clearNotes = (loc: MetadataLocale): MetadataLocale => ({ ...loc, releaseNotes: "" });
          const fetchedApple = metadataRef.current.apple;
          let nextApple: MetadataState = {
            ...fetchedApple,
            primary: clearNotes(fetchedApple.primary),
            translations: Object.fromEntries(
              Object.entries(fetchedApple.translations).map(([code, loc]) => [code, clearNotes(loc)])
            )
          };
          if (prevHasContent) {
            const inheritKeys: (keyof MetadataLocale)[] = [
              "description",
              "keywords",
              "promotionalText",
              "websiteUrl",
              "supportUrl"
            ];
            const fillFromPrev = (base: MetadataLocale, prev?: MetadataLocale): MetadataLocale => {
              if (!prev) return base;
              const out = { ...base };
              for (const key of inheritKeys) {
                const cur = out[key];
                const val = prev[key];
                if (
                  (typeof cur !== "string" || cur.trim() === "") &&
                  typeof val === "string" &&
                  val.trim() !== ""
                ) {
                  out[key] = val;
                }
              }
              return out;
            };
            const nextTranslations = { ...nextApple.translations };
            for (const [locale, prevLoc] of Object.entries(prevContent.translations || {})) {
              nextTranslations[locale] = fillFromPrev(
                nextTranslations[locale] ?? { ...prevLoc, releaseNotes: "" },
                prevLoc
              );
            }
            nextApple = {
              ...nextApple,
              primary: fillFromPrev(nextApple.primary, prevContent.primary),
              translations: nextTranslations
            };
          }
          const cached = versionDataCache.current.apple[newVersionId];
          if (cached) {
            versionDataCache.current.apple[newVersionId] = { ...cached, metadata: nextApple };
          }
          setMetadata((currentState) => ({ ...currentState, apple: nextApple }));
        }
      }
      setStatusText(
        prevHasContent
          ? t("status.versionCreatedInherited", { version: result.data.versionString || nextVersion })
          : t("status.versionCreated", { version: result.data.versionString || nextVersion }),
        { level: appleCreated ? "success" : "info" }
      );
    });
    setConsoleBootLoading((prev) => ({ ...prev, apple: false }));
    try {
      if (dualCreate && appleCreated) {
        await createGoogleVersionRemote(nextVersion);
      }
    } finally {
      if (dualCreate) setUcVersionsReady({ apple: true, google: true });
    }
  };

  const submitCreateVersion = async (dual?: boolean) => {
    const nextVersion = createVersionInput.trim();
    const prompt = createVersionPrompt;
    if (!prompt) return;
    const dualCreate = Boolean(dual) && prompt.mode === "create";
    if (!nextVersion) {
      setCreateVersionPrompt({ ...prompt, error: t("dialog.createVersionEmpty") });
      return;
    }
    if (prompt.mode === "rename" && nextVersion === prompt.original) {
      setCreateVersionPrompt(null);
      return;
    }
    if (prompt.mode === "rename") {
      const norm = (value: string) => String(value || "").trim().replace(/^v/i, "");
      const duplicate = versions[prompt.store].some(
        (item) => item.id !== prompt.versionId && norm(item.versionString) === norm(nextVersion)
      );
      if (duplicate) {
        setCreateVersionPrompt({ ...prompt, error: t("dialog.renameVersionDuplicate", { version: nextVersion }) });
        return;
      }
    }
    if (prompt.mode === "create" && (dualCreate || prompt.store === "google")) {
      const norm = (value: string) => String(value || "").trim().replace(/^v/i, "");
      if (versions.google.some((item) => norm(item.versionString) === norm(nextVersion))) {
        setCreateVersionPrompt({ ...prompt, error: t("dialog.renameVersionDuplicate", { version: nextVersion }) });
        return;
      }
    }
    setCreateVersionPrompt(null);
    if (prompt.mode === "create") {
      await runCreateVersionFlow(nextVersion, async () => {
        if (prompt.store === "google" && !dualCreate) {
          await createGoogleVersionRemote(nextVersion);
          return;
        }
        await createAppleVersionRemote(nextVersion, dualCreate);
      });
      return;
    }
    if (prompt.mode === "rename" && prompt.store === "google") {
      const startBindingId = activeBindingIdRef.current;
      const startAppId = selectedAppsRef.current.google || selectedApps.google;
      const pkg = resolveGooglePackageName();
      let gpRenameNotSent = false;
      await withLoading("rename-version", async () => {
        try {
          const draftResult = await appApi?.createGooglePlayDraftRelease?.({
            packageName: pkg,
            releaseName: nextVersion,
            track: "production",
            accountId: accountOf("google"),
            mode: "rename",
            previousName: prompt.original
          });
          if (draftResult && !draftResult.ok) {
            openStoreError(t("uc.gpRenameRemoteFailed", { reason: draftResult.reason || "unknown" }), "google");
            return;
          }
          if (draftResult?.changesNotSentForReview) gpRenameNotSent = true;
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          openStoreError(t("uc.gpRenameRemoteFailed", { reason }), "google");
          return;
        }
        if (
          activeBindingIdRef.current !== startBindingId ||
          (selectedAppsRef.current.google || "") !== startAppId
        ) {
          return;
        }
        if (gpRenameNotSent) {
          setStatusText(t("uc.gpSavedNotSentForReview"), { level: "warning" });
        } else {
          setStatusText(t("status.versionRenamed", { version: nextVersion }), { level: "success" });
        }
        const renamedFrom = prompt.versionId;
        const list = await refreshVersionsForStore("google");
        if (
          activeBindingIdRef.current !== startBindingId ||
          (selectedAppsRef.current.google || "") !== startAppId
        ) {
          return;
        }
        const norm = (value: string) => String(value || "").trim().replace(/^v/i, "");
        const renamed = Array.isArray(list)
          ? list.find((item) => norm(item.versionString) === norm(nextVersion))
          : undefined;
        if (renamed) {
          migrateGoogleVersionId(renamedFrom, renamed.id);
        } else {
          const fallbackId = settledVersionIdRef.current.google;
          if (fallbackId && loadedVersionIdRef.current.google !== fallbackId) {
            await selectVersionForStore(fallbackId, "google");
          }
        }
      });
      return;
    }
    if (prompt.mode === "rename") {
      if (typeof appApi?.renameAppStoreVersion !== "function") {
        setStatusText(t("status.renameVersionUnavailable"));
        return;
      }
      await withLoading("rename-version", async () => {
        const selectedAppId = selectedApps.apple;
        const appleApp = apps.apple.find((item) => item.id === selectedAppId);
        const result = await appApi.renameAppStoreVersion({
          appleId: appleApp?.appleId || selectedAppId,
          selectedAppId,
          appStoreVersionId: prompt.versionId,
          versionString: nextVersion,
          accountId: accountOf("apple")
        });
        if (!result) {
          setStatusText(t("status.apiNotReadyForVersion"));
          return;
        }
        if (!result.ok) {
          openStoreError(t("status.renameVersionFailed", { reason: result.reason }), "apple");
          return;
        }
        const renamedTo = result.data.versionString || nextVersion;
        if (loadedVersionIdRef.current.apple === prompt.versionId) {
          updateMetadata("apple", { appStoreVersionString: renamedTo });
          updateDeploy("apple", { versionString: renamedTo });
        }
        const cachedEntry = versionDataCache.current.apple[prompt.versionId];
        if (cachedEntry) {
          versionDataCache.current.apple[prompt.versionId] = {
            ...cachedEntry,
            metadata: { ...cachedEntry.metadata, appStoreVersionString: renamedTo },
            deploy: { ...cachedEntry.deploy, versionString: renamedTo }
          };
        }
        await refreshVersionsForStore("apple");
        setStatusText(t("status.versionRenamed", { version: renamedTo }), { level: "success" });
      });
    }
  };

  return {
    createVersionPrompt,
    setCreateVersionPrompt,
    createVersionInput,
    setCreateVersionInput,
    ucCreatingVersion,
    handleCreateVersionFor,
    openRenameVersion,
    submitCreateVersion,
    migrateGoogleVersionId
  };
}

export type VersionLifecycleActions = ReturnType<typeof useVersionLifecycle>;
