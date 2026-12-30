import { useCallback } from "react";
import { defaultMetadata, defaultReviewDetail, storeLabels } from "../constants";
import { useT } from "../i18n";
import type { AppReviewDetailDraft, MetadataState, RemoteAsset, StoreKind, StoreVersion } from "../types";
import { updateTempSnapshot } from "../utils/validation";
import { applyMetadataDraft, draftKey, mergeGoogleBundleList } from "./helpers";
import type { ReleaseStoreState, SyncBaseline } from "./useReleaseStoreState";
import type { StatusBridge } from "./useStatusBridge";
import type { StoreAccountsState } from "./useStoreAccounts";

const appApi = window.releasy;

interface UseRemoteMetadataDeps {
  accounts: StoreAccountsState;
  release: ReleaseStoreState;
  status: StatusBridge;
}

/**
 * 远端元数据与版本读取域：
 * - 元数据拉取（含同键在途请求去重、写后等待、部分失败段登记、仅刷新素材模式）；
 * - 版本列表拉取（GP 数值倒序与会话内已提审状态纠正）；
 * - 应用与版本切换（离开时写入内存缓存、命中缓存还原、拉取失败回滚上一版本）。
 */
export function useRemoteMetadata({ accounts, release, status }: UseRemoteMetadataDeps) {
  const t = useT();
  const { apps, selectedApps, setSelectedApps, selectedAppsRef } = accounts;
  const {
    workspace,
    activeBinding,
    accountOf,
    resolveGooglePackageName,
    metadata,
    setMetadata,
    metadataRef,
    setDeploy,
    deployRef,
    updateDeploy,
    resetVersionDeploy,
    versions,
    setVersions,
    versionsRef,
    setVersionsLoading,
    setVersionsError,
    selectedVersionIds,
    setSelectedVersionIds,
    selectedVersionIdsRef,
    settledVersionIdRef,
    setConsoleBootLoading,
    setRemoteAssetsLoading,
    setPendingRemoteDeletes,
    setPendingRemoteOrders,
    setGoogleFirstSubmission,
    googleSubmittedCodesRef,
    setAppleEncryptionDeclarations,
    setAppleEncryptionDeclarationsError,
    remoteAssetRefreshKeys,
    setTempSnapshots,
    tempSnapshotsRef,
    setRemoteSnapshots,
    remoteSnapshotsRef,
    versionDataCache,
    cacheVersionState,
    loadedVersionIdRef,
    inflightMetaRef,
    partialFetchRef
  } = release;
  const { withLoading, showUcToast, setStatusText } = status;

  /**
   * 远端截图列表刷新后对账清理本地内存中的「待删除」与「待排序」草稿：
   * - 若待删除截图已在线上消失（如已在网页后台或前次同步中删除），自动移出待删除列表，杜绝 404 死锁；
   * - 若待排序草稿中的截图已被外部删除，剔除失效项并在不足 2 张或已与最新自然序一致时自动清除草稿。
   */
  const reconcileRemoteShotDrafts = useCallback(
    (store: StoreKind, freshScreenshots: RemoteAsset[] | undefined) => {
      if (!Array.isArray(freshScreenshots)) return;
      const liveById = new Map<string, RemoteAsset>();
      const liveUrls = new Set<string>();
      for (const shot of freshScreenshots) {
        if (shot.id) liveById.set(shot.id, shot);
        if (shot.url) liveUrls.add(shot.url);
      }

      setPendingRemoteDeletes((current) => {
        const prev = current[store];
        if (prev.length === 0) return current;
        const filtered = prev.filter((item) =>
          item.id ? liveById.has(item.id) : Boolean(item.url && liveUrls.has(item.url))
        );
        return filtered.length === prev.length ? current : { ...current, [store]: filtered };
      });

      setPendingRemoteOrders((current) => {
        const prevOrders = current[store];
        const entries = Object.entries(prevOrders);
        if (entries.length === 0) return current;
        let changed = false;
        const nextOrders: Record<string, RemoteAsset[]> = {};
        for (const [orderKey, staged] of entries) {
          const updated = staged
            .filter((item) => Boolean(item.id && liveById.has(item.id)))
            .map((item) => liveById.get(item.id as string) || item);
          if (updated.length < 2) {
            changed = true;
            continue;
          }
          if (updated.length !== staged.length || updated.some((item, idx) => item.url !== staged[idx]?.url)) {
            changed = true;
          }
          nextOrders[orderKey] = updated;
        }
        return changed ? { ...current, [store]: nextOrders } : current;
      });
    },
    [setPendingRemoteDeletes, setPendingRemoteOrders]
  );

  const fetchMetadataForStore = useCallback(
    async (
      store: StoreKind,
      appId: string,
      defaultLocale?: string,
      appStoreVersionId?: string,
      storeVersion?: StoreVersion,
      options: { assetsOnly?: boolean; afterWrite?: boolean } = {}
    ) => {
      if (!appApi) {
        setStatusText(t("status.apiNotReadyForRemote"));
        return null;
      }
      const requestedLocale = defaultLocale || metadataRef.current[store].defaultLocale;
      const intendedVersionId = (store === "apple" ? appStoreVersionId : storeVersion?.id) || "";
      const dedupeKey = `${store}:${appId}:${intendedVersionId}:${requestedLocale}:${options.assetsOnly ? "assets" : "full"}`;
      while (inflightMetaRef.current[dedupeKey]) {
        const inflight = inflightMetaRef.current[dedupeKey];
        if (!options.afterWrite) return inflight;
        await inflight.catch(() => undefined);
      }
      const run = (async () => {
        const selectedApp = apps[store].find((item) => item.id === appId);
        const requestedAt = new Date().toISOString();
        const result = await appApi.fetchRemoteMetadata({
          store,
          accountId: accountOf(store),
          packageName: store === "google" ? selectedApp?.packageName || appId : undefined,
          appleId: store === "apple" ? selectedApp?.appleId || appId : undefined,
          selectedAppId: appId,
          defaultLocale: requestedLocale,
          appStoreVersionId: store === "apple" ? appStoreVersionId : undefined,
          googleTrack: store === "google" ? storeVersion?.track : undefined,
          googleVersionCodes: store === "google" ? storeVersion?.versionCodes : undefined
        });
        console.info("[metadata:fetch] result", {
          store,
          ok: result.ok,
          partial: result.ok ? result.partial === true : undefined,
          reason: result.ok ? undefined : result.reason
        });
        if (result.ok && result.logs?.length) {
          console.info("[metadata:fetch] logs", result.logs);
        }
        if (!result.ok) {
          setStatusText(t("status.remoteFetchFailed", { reason: result.reason }), { level: "error" });
          return result;
        }

        if (intendedVersionId && selectedVersionIdsRef.current[store] !== intendedVersionId) {
          return result;
        }
        if (!intendedVersionId && (selectedVersionIdsRef.current[store] || loadedVersionIdRef.current[store])) {
          return result;
        }
        if (selectedAppsRef.current[store] !== appId) {
          return result;
        }

        if (options.assetsOnly) {
          const assets = result.data.remoteAssets;
          if (assets) {
            reconcileRemoteShotDrafts(store, assets.screenshots);
            setMetadata((current) => ({
              ...current,
              [store]: {
                ...current[store],
                remoteAssets: { ...assets, fetchedAt: requestedAt },
                appIconUrl: result.data.appIconUrl || assets.appIconUrl || current[store].appIconUrl
              }
            }));
          }
          return result;
        }

        const sectionErrors = result.data.sectionErrors || [];
        if (intendedVersionId) {
          const partialKey = `${store}:${appId}:${intendedVersionId}`;
          if (sectionErrors.length) {
            partialFetchRef.current[partialKey] = sectionErrors.map((item) => item.section);
          } else {
            delete partialFetchRef.current[partialKey];
          }
        }
        if (sectionErrors.length) {
          console.warn("[metadata:fetch] partial sections failed", sectionErrors);
          showUcToast(
            t("status.remoteFetchPartial", {
              sections: sectionErrors.map((item) => item.section).join("、")
            }),
            "warning"
          );
        }

        const remote = result.data;
        const isSameVersion = intendedVersionId !== "" && loadedVersionIdRef.current[store] === intendedVersionId;
        const liveCurrentStore = metadataRef.current[store];
        const currentStore = isSameVersion ? liveCurrentStore : defaultMetadata;
        const fallbackAppIcon = liveCurrentStore.selectedAppId === appId ? liveCurrentStore.appIconUrl : undefined;
        const nextPrimary = remote.primary
          ? {
              ...currentStore.primary,
              appName: remote.primary.appName || currentStore.primary.appName,
              subtitle: remote.primary.subtitle || currentStore.primary.subtitle,
              promotionalText:
                store === "google"
                  ? remote.primary.promotionalText || remote.promotionalText || ""
                  : remote.primary.promotionalText || remote.promotionalText || currentStore.primary.promotionalText,
              description: remote.primary.description || currentStore.primary.description,
              keywords: remote.primary.keywords || currentStore.primary.keywords || "",
              releaseNotes: remote.primary.releaseNotes || currentStore.primary.releaseNotes,
              websiteUrl: remote.primary.websiteUrl || remote.websiteUrl || currentStore.primary.websiteUrl || "",
              supportUrl: remote.primary.supportUrl || remote.supportUrl || currentStore.primary.supportUrl || "",
              privacyUrl: remote.primary.privacyUrl ?? remote.privacyUrl ?? currentStore.primary.privacyUrl ?? "",
              privacyChoicesUrl:
                remote.primary.privacyChoicesUrl ??
                remote.privacyChoicesUrl ??
                currentStore.primary.privacyChoicesUrl ??
                ""
            }
          : currentStore.primary;
        const nextTranslations = { ...currentStore.translations };
        for (const [code, locale] of Object.entries(remote.translations || {})) {
          const prev = nextTranslations[code] || {
            appName: "",
            subtitle: "",
            promotionalText: "",
            description: "",
            keywords: "",
            releaseNotes: "",
            websiteUrl: "",
            supportUrl: "",
            privacyUrl: "",
            privacyChoicesUrl: ""
          };
          nextTranslations[code] = {
            ...prev,
            appName: locale.appName || prev.appName || "",
            subtitle: locale.subtitle || prev.subtitle || "",
            promotionalText: locale.promotionalText || prev.promotionalText || "",
            description: locale.description || prev.description || "",
            keywords: locale.keywords || prev.keywords || "",
            releaseNotes: locale.releaseNotes || prev.releaseNotes || "",
            websiteUrl: locale.websiteUrl || prev.websiteUrl || "",
            supportUrl: locale.supportUrl || prev.supportUrl || "",
            privacyUrl: locale.privacyUrl ?? prev.privacyUrl ?? "",
            privacyChoicesUrl: locale.privacyChoicesUrl ?? prev.privacyChoicesUrl ?? ""
          };
        }
        if (remote.remoteAssets?.screenshots) {
          reconcileRemoteShotDrafts(store, remote.remoteAssets.screenshots);
        }
        const newMetadata: MetadataState = {
          ...currentStore,
          selectedAppId: appId,
          defaultLocale: remote.defaultLocale || requestedLocale || currentStore.defaultLocale,
          websiteUrl: remote.websiteUrl ?? currentStore.websiteUrl,
          promotionalText: remote.promotionalText ?? currentStore.promotionalText,
          privacyUrl: remote.privacyUrl ?? currentStore.privacyUrl,
          supportUrl: remote.supportUrl ?? currentStore.supportUrl,
          copyright: remote.copyright ?? currentStore.copyright,
          appIconUrl:
            remote.appIconUrl || remote.remoteAssets?.appIconUrl || currentStore.appIconUrl || fallbackAppIcon,
          appInfoId: remote.appInfoId ?? currentStore.appInfoId,
          appInfoState: remote.appInfoState ?? currentStore.appInfoState,
          primaryCategoryId: remote.primaryCategoryId ?? currentStore.primaryCategoryId,
          secondaryCategoryId: remote.secondaryCategoryId ?? currentStore.secondaryCategoryId,
          privacyChoicesUrl: remote.privacyChoicesUrl ?? currentStore.privacyChoicesUrl,
          contentRightsDeclaration: remote.contentRightsDeclaration ?? currentStore.contentRightsDeclaration,
          appStoreVersionId: remote.appStoreVersionId ?? currentStore.appStoreVersionId,
          appStoreVersionString: remote.appStoreVersionString ?? currentStore.appStoreVersionString,
          appStoreState: remote.appStoreState ?? currentStore.appStoreState,
          releaseType: remote.releaseType ?? currentStore.releaseType,
          usesIdfa:
            typeof remote.usesIdfa === "boolean"
              ? remote.usesIdfa
              : remote.usesIdfa === null
                ? null
                : currentStore.usesIdfa,
          phasedReleaseEnabled:
            remote.phasedReleaseEnabled === null
              ? undefined
              : remote.phasedReleaseEnabled ?? currentStore.phasedReleaseEnabled,
          phasedReleaseState:
            remote.phasedReleaseState === null
              ? undefined
              : remote.phasedReleaseState ?? currentStore.phasedReleaseState,
          googleDefaultLanguage: remote.googleDefaultLanguage ?? currentStore.googleDefaultLanguage,
          contactEmail: remote.contactEmail ?? currentStore.contactEmail,
          contactPhone: remote.contactPhone ?? currentStore.contactPhone,
          contactWebsite: remote.contactWebsite ?? currentStore.contactWebsite,
          lockedFields: remote.lockedFields ?? currentStore.lockedFields,
          availableLanguages: remote.availableLanguages ?? currentStore.availableLanguages,
          removedLocales: [],
          remoteAssets: remote.remoteAssets
            ? { ...remote.remoteAssets, fetchedAt: requestedAt }
            : currentStore.remoteAssets,
          primary: nextPrimary,
          primaryBackup: nextPrimary,
          translations: nextTranslations
        };

        const googleAttachedCode =
          store === "google" && storeVersion?.editable ? Number(storeVersion.versionCodes?.[0]) : NaN;
        const hydratedGoogleDeploy =
          store === "google" && storeVersion?.editable
            ? (() => {
                const cur = deployRef.current.google;
                const nextCode =
                  cur.googleVersionCode ??
                  (Number.isFinite(googleAttachedCode) && googleAttachedCode > 0 ? googleAttachedCode : undefined);
                const nextBundles =
                  nextCode && !(cur.googleBundles || []).some((b) => b.versionCode === nextCode)
                    ? mergeGoogleBundleList(
                        cur.googleBundles || [],
                        [{ versionCode: nextCode, name: storeVersion.versionString || undefined }],
                        nextCode
                      )
                    : cur.googleBundles;
                const nextRollout =
                  !isSameVersion &&
                  storeVersion.userFraction &&
                  storeVersion.userFraction > 0 &&
                  storeVersion.userFraction < 1
                    ? Math.round(storeVersion.userFraction * 100)
                    : cur.rollout;
                const nextManual = !isSameVersion
                  ? storeVersion.state === "DRAFT" && (storeVersion.versionCodes?.length || 0) > 0
                  : cur.googleManualRelease;
                return {
                  ...cur,
                  googleVersionCode: nextCode,
                  googleBundles: nextBundles,
                  rollout: nextRollout,
                  googleManualRelease: nextManual
                };
              })()
            : null;
        const effectiveDeploy =
          store === "apple" && typeof remote.usesIdfa === "boolean"
            ? { ...deployRef.current.apple, usesIdfa: remote.usesIdfa }
            : hydratedGoogleDeploy ?? deployRef.current[store];
        const remoteSnap = updateTempSnapshot(newMetadata, effectiveDeploy);
        const tempSnap: SyncBaseline = { ...remoteSnap, base: newMetadata };

        let effectiveMetadata = newMetadata;
        if (intendedVersionId && !options.assetsOnly && !options.afterWrite && !isSameVersion && appApi.getMetadataDraft) {
          const targetVer =
            store === "google"
              ? storeVersion || versionsRef.current.google.find((v) => v.id === intendedVersionId)
              : versionsRef.current.apple.find((v) => v.id === intendedVersionId);
          const isVersionEditable = !targetVer || targetVer.editable;
          const draftAppIdentifier =
            store === "google"
              ? selectedApp?.packageName || resolveGooglePackageName() || appId
              : selectedApp?.appleId || activeBinding?.apple?.appleId || appId;
          if (draftAppIdentifier) {
            const key = draftKey(store, draftAppIdentifier, intendedVersionId);
            try {
              const savedDraft = await appApi.getMetadataDraft({ key });
              if (savedDraft?.data) {
                if (isVersionEditable) {
                  const overlaid = applyMetadataDraft(newMetadata, savedDraft.data);
                  if (overlaid) {
                    effectiveMetadata = overlaid;
                  }
                } else if (appApi.clearMetadataDraft) {
                  void appApi.clearMetadataDraft({ key });
                }
              }
            } catch (err) {
              console.warn("[metadata:get-draft] restore failed", err);
            }
          }
          if (selectedVersionIdsRef.current[store] !== intendedVersionId || selectedAppsRef.current[store] !== appId) {
            return result;
          }
        }

        tempSnapshotsRef.current = { ...tempSnapshotsRef.current, [store]: tempSnap };
        remoteSnapshotsRef.current = { ...remoteSnapshotsRef.current, [store]: remoteSnap };
        if (intendedVersionId) {
          const existingCached = versionDataCache.current[store][intendedVersionId];
          versionDataCache.current[store][intendedVersionId] = {
            metadata: effectiveMetadata,
            deploy: effectiveDeploy,
            temp: tempSnap,
            remote: remoteSnap,
            ...(store === "apple" && existingCached
              ? {
                  appleShotDeletes: existingCached.appleShotDeletes,
                  appleShotOrders: existingCached.appleShotOrders
                }
              : null)
          };
        }
        setMetadata((current) => ({ ...current, [store]: effectiveMetadata }));
        setTempSnapshots((snap) => ({ ...snap, [store]: tempSnap }));
        setRemoteSnapshots((snap) => ({ ...snap, [store]: remoteSnap }));
        if (intendedVersionId) loadedVersionIdRef.current[store] = intendedVersionId;
        if (store === "apple" && typeof remote.usesIdfa === "boolean") {
          setDeploy((current) => ({
            ...current,
            apple: { ...current.apple, usesIdfa: remote.usesIdfa as boolean }
          }));
        } else if (store === "google" && hydratedGoogleDeploy) {
          setDeploy((current) => ({ ...current, google: hydratedGoogleDeploy }));
        }
        setStatusText(t("status.remoteFetched", { store: storeLabels[store] }));
        return result;
      })();
      inflightMetaRef.current[dedupeKey] = run;
      try {
        return await run;
      } finally {
        if (inflightMetaRef.current[dedupeKey] === run) {
          delete inflightMetaRef.current[dedupeKey];
        }
      }
    },
    [
      accountOf,
      activeBinding,
      apps,
      deployRef,
      inflightMetaRef,
      loadedVersionIdRef,
      metadataRef,
      partialFetchRef,
      remoteSnapshotsRef,
      resolveGooglePackageName,
      selectedAppsRef,
      selectedVersionIdsRef,
      setDeploy,
      setMetadata,
      setRemoteSnapshots,
      setStatusText,
      setTempSnapshots,
      showUcToast,
      t,
      tempSnapshotsRef,
      versionDataCache,
      versionsRef
    ]
  );

  const refreshVersionsForStore = useCallback(
    async (store: StoreKind) => {
      const appId = selectedApps[store] || selectedAppsRef.current[store];
      if (!appApi || !appId) return false;
      const accountId = accountOf(store);
      const currentApp = apps[store].find((item) => item.id === appId);
      setVersionsLoading((current) => ({ ...current, [store]: true }));
      try {
        const payload =
          store === "google"
            ? { store, selectedAppId: appId, packageName: currentApp?.packageName || appId, accountId }
            : { store, selectedAppId: appId, appleId: currentApp?.appleId || appId, accountId };
        const result = await appApi.listVersions(payload);
        if (selectedAppsRef.current[store] !== appId) return false;
        if (!result.ok) {
          const message = t("console.versionsFailed", { reason: result.reason || "unknown error" });
          setVersionsError((current) => ({ ...current, [store]: result.reason || message }));
          setStatusText(message);
          return false;
        }
        let merged = result.versions;
        if (store === "google") {
          const norm = (value: string) => String(value || "").trim().replace(/^v/i, "");
          merged = merged
            .slice()
            .sort((a, b) =>
              norm(b.versionString).localeCompare(norm(a.versionString), undefined, { numeric: true })
            );
          if (googleSubmittedCodesRef.current.size) {
            merged = merged.map((item) =>
              item.state === "NOT_SENT_FOR_REVIEW" &&
              (item.versionCodes || []).some((code) => googleSubmittedCodesRef.current.has(`${appId}:${code}`))
                ? { ...item, state: "IN_REVIEW", editable: false, distributable: false }
                : item
            );
          }
        }
        const visibleVersions = merged.slice(0, 3);
        versionsRef.current = { ...versionsRef.current, [store]: visibleVersions };
        setVersions((current) => ({ ...current, [store]: visibleVersions }));
        setVersionsError((current) => (current[store] ? { ...current, [store]: "" } : current));
        const prevSelected = selectedVersionIdsRef.current[store];
        const settledId = visibleVersions.some((item) => item.id === prevSelected)
          ? prevSelected
          : visibleVersions[0]?.id || "";
        settledVersionIdRef.current = { ...settledVersionIdRef.current, [store]: settledId };
        setSelectedVersionIds((current) => {
          const exists = visibleVersions.find((item) => item.id === current[store]);
          if (exists) return current;
          return { ...current, [store]: visibleVersions[0]?.id || "" };
        });
        setStatusText(t("console.versionsLoaded", { count: visibleVersions.length }));
        return visibleVersions;
      } finally {
        setVersionsLoading((current) => ({ ...current, [store]: false }));
      }
    },
    [
      accountOf,
      apps,
      googleSubmittedCodesRef,
      selectedApps,
      selectedAppsRef,
      selectedVersionIdsRef,
      setSelectedVersionIds,
      setStatusText,
      setVersions,
      setVersionsError,
      setVersionsLoading,
      settledVersionIdRef,
      t,
      versionsRef
    ]
  );

  const loadAppleReviewDetail = useCallback(
    async (versionId: string) => {
      const id = String(versionId || "").trim();
      if (!id || !appApi?.fetchAppStoreReviewDetail) return;
      try {
        const result = await appApi.fetchAppStoreReviewDetail({
          appStoreVersionId: id,
          accountId: accountOf("apple")
        });
        if (!result.ok) {
          console.warn("[appstore:fetch-review-detail] renderer failed", result);
          return;
        }
        if (selectedVersionIdsRef.current.apple !== id) return;
        const data = result.data;
        setDeploy((current) => {
          if (current.apple.reviewDetailDirty) return current;
          const previous = current.apple.reviewDetail || { ...defaultReviewDetail };
          const next: AppReviewDetailDraft = data
            ? {
                contactFirstName: data.contactFirstName || "",
                contactLastName: data.contactLastName || "",
                contactPhone: data.contactPhone || "",
                contactEmail: data.contactEmail || "",
                demoAccountRequired: data.demoAccountRequired === true,
                demoAccountName: data.demoAccountName || "",
                demoAccountPassword: data.demoAccountPassword || "",
                notes: data.notes || ""
              }
            : { ...defaultReviewDetail };
          return {
            ...current,
            apple: {
              ...current.apple,
              reviewDetail: { ...previous, ...next },
              reviewDetailId: data?.id || "",
              reviewDetailDirty: false
            }
          };
        });
      } catch (err) {
        console.error("[appstore:fetch-review-detail] renderer exception", err);
      }
    },
    [accountOf, selectedVersionIdsRef, setDeploy]
  );

  const refreshRemoteAssetsForStore = useCallback(
    async (
      store: StoreKind,
      options: {
        force?: boolean;
        appStoreVersionId?: string;
        silent?: boolean;
        assetsOnly?: boolean;
        afterWrite?: boolean;
      } = {}
    ) => {
      const appId = selectedApps[store] || selectedAppsRef.current[store];
      if (!appId) {
        setStatusText(t("remoteMedia.selectApp"));
        return;
      }
      const versionId =
        store === "apple"
          ? options.appStoreVersionId || selectedVersionIds[store] || metadata[store].appStoreVersionId || ""
          : "";
      const storeVersion =
        store === "google" ? versions[store].find((item) => item.id === selectedVersionIds[store]) : undefined;
      const refreshKey = `${store}:${appId}:${versionId || "latest"}:${metadata[store].defaultLocale}`;
      if (!options.force && remoteAssetRefreshKeys.current[store] === refreshKey) return;
      remoteAssetRefreshKeys.current[store] = refreshKey;

      setRemoteAssetsLoading((current) => ({ ...current, [store]: true }));
      try {
        const result = await fetchMetadataForStore(
          store,
          appId,
          metadata[store].defaultLocale,
          versionId || undefined,
          storeVersion,
          { assetsOnly: options.assetsOnly, afterWrite: options.afterWrite }
        );
        if (!result) return;
        if (!result.ok) {
          if (!options.silent) setStatusText(t("status.remoteFetchFailed", { reason: result.reason }));
          return;
        }
        const count =
          (result.data.remoteAssets?.appPreviews?.length || 0) +
          (result.data.remoteAssets?.screenshots.length || 0);
        const message =
          count > 0 ? t("status.remoteAssetsFetched", { count }) : t("status.remoteAssetsNoScreenshots");
        if (!options.silent) setStatusText(message);
      } catch (err: unknown) {
        setStatusText(err instanceof Error ? err.message : t("status.operationFailed"));
      } finally {
        setRemoteAssetsLoading((current) => ({ ...current, [store]: false }));
      }
    },
    [
      fetchMetadataForStore,
      metadata,
      remoteAssetRefreshKeys,
      selectedApps,
      selectedAppsRef,
      selectedVersionIds,
      setRemoteAssetsLoading,
      setStatusText,
      t,
      versions
    ]
  );

  const selectVersionForStore = useCallback(
    (versionId: string, store: StoreKind): Promise<void> => {
      const targetId = String(versionId || "").trim();
      const prevId = selectedVersionIdsRef.current[store];
      const leavingLoaded =
        Boolean(prevId) && prevId !== targetId && loadedVersionIdRef.current[store] === prevId;

      const enterTarget = (): Promise<void> => {
        selectedVersionIdsRef.current = { ...selectedVersionIdsRef.current, [store]: targetId };
        setSelectedVersionIds((current) => ({ ...current, [store]: targetId }));
        const appId = selectedApps[store] || selectedAppsRef.current[store];
        if (!appId) return Promise.resolve();
        const selectedVersion =
          versionsRef.current[store].find((item) => item.id === targetId) ||
          versions[store].find((item) => item.id === targetId);

        const cached = versionDataCache.current[store][targetId];
        if (cached) {
          setMetadata((current) => ({ ...current, [store]: cached.metadata }));
          setDeploy((current) => ({
            ...current,
            [store]:
              store === "google"
                ? { ...cached.deploy, googleBundles: current.google.googleBundles }
                : cached.deploy
          }));
          tempSnapshotsRef.current = { ...tempSnapshotsRef.current, [store]: cached.temp };
          remoteSnapshotsRef.current = { ...remoteSnapshotsRef.current, [store]: cached.remote };
          setTempSnapshots((current) => ({ ...current, [store]: cached.temp }));
          setRemoteSnapshots((current) => ({ ...current, [store]: cached.remote }));
          if (store === "apple") {
            const restoredDeletes = cached.appleShotDeletes || [];
            const restoredOrders = cached.appleShotOrders || {};
            setPendingRemoteDeletes((current) => ({ ...current, apple: restoredDeletes }));
            setPendingRemoteOrders((current) => ({ ...current, apple: restoredOrders }));
          }
          loadedVersionIdRef.current[store] = targetId;
          setConsoleBootLoading((current) => ({ ...current, [store]: false }));
          setStatusText(t("status.versionRestored"));
          return Promise.resolve();
        }

        if (prevId !== targetId) {
          resetVersionDeploy(store);
          if (store === "apple") {
            setPendingRemoteDeletes((current) => ({ ...current, apple: [] }));
            setPendingRemoteOrders((current) => ({ ...current, apple: {} }));
          }
        }
        setConsoleBootLoading((current) => ({ ...current, [store]: true }));
        return withLoading("fetch-meta", async () => {
          try {
            const fetched = await fetchMetadataForStore(
              store,
              appId,
              metadataRef.current[store].defaultLocale,
              store === "apple" ? targetId : undefined,
              store === "google" ? selectedVersion : undefined
            );
            if (loadedVersionIdRef.current[store] !== targetId) {
              if (selectedVersionIdsRef.current[store] === targetId) {
                const previous = prevId && prevId !== targetId ? versionDataCache.current[store][prevId] : undefined;
                if (previous) {
                  selectedVersionIdsRef.current = { ...selectedVersionIdsRef.current, [store]: prevId };
                  setSelectedVersionIds((current) => ({ ...current, [store]: prevId }));
                  setMetadata((current) => ({ ...current, [store]: previous.metadata }));
                  setDeploy((current) => ({
                    ...current,
                    [store]:
                      store === "google"
                        ? { ...previous.deploy, googleBundles: current.google.googleBundles }
                        : previous.deploy
                  }));
                  tempSnapshotsRef.current = { ...tempSnapshotsRef.current, [store]: previous.temp };
                  remoteSnapshotsRef.current = { ...remoteSnapshotsRef.current, [store]: previous.remote };
                  setTempSnapshots((current) => ({ ...current, [store]: previous.temp }));
                  setRemoteSnapshots((current) => ({ ...current, [store]: previous.remote }));
                  if (store === "apple") {
                    const restoredDeletes = previous.appleShotDeletes || [];
                    const restoredOrders = previous.appleShotOrders || {};
                    setPendingRemoteDeletes((current) => ({ ...current, apple: restoredDeletes }));
                    setPendingRemoteOrders((current) => ({ ...current, apple: restoredOrders }));
                  }
                  loadedVersionIdRef.current[store] = prevId;
                  setConsoleBootLoading((current) => ({ ...current, [store]: false }));
                  const reason = fetched && !fetched.ok ? fetched.reason : t("status.operationFailed");
                  showUcToast(t("uc.versionLoadReverted", { store: storeLabels[store], reason }), "warning");
                }
              }
              return;
            }
            if (store === "apple") {
              void loadAppleReviewDetail(targetId);
            }
          } finally {
            if (selectedVersionIdsRef.current[store] === targetId) {
              setConsoleBootLoading((current) => ({ ...current, [store]: false }));
            }
          }
        });
      };

      if (leavingLoaded) cacheVersionState(store, prevId);
      return enterTarget();
    },
    [
      cacheVersionState,
      fetchMetadataForStore,
      loadAppleReviewDetail,
      loadedVersionIdRef,
      metadataRef,
      remoteSnapshotsRef,
      resetVersionDeploy,
      selectedApps,
      selectedAppsRef,
      selectedVersionIdsRef,
      setConsoleBootLoading,
      setDeploy,
      setMetadata,
      setPendingRemoteDeletes,
      setPendingRemoteOrders,
      setRemoteSnapshots,
      setSelectedVersionIds,
      setStatusText,
      setTempSnapshots,
      showUcToast,
      t,
      tempSnapshotsRef,
      versionDataCache,
      versions,
      versionsRef,
      withLoading
    ]
  );

  const selectAppForStore = useCallback(
    (store: StoreKind, appId: string, fallback?: { iconUrl?: string }) => {
      selectedAppsRef.current = { ...selectedAppsRef.current, [store]: appId };
      setSelectedApps((current) => ({ ...current, [store]: appId }));
      versionDataCache.current[store] = {};
      loadedVersionIdRef.current[store] = "";
      setSelectedVersionIds((current) => ({ ...current, [store]: "" }));
      selectedVersionIdsRef.current = { ...selectedVersionIdsRef.current, [store]: "" };
      versionsRef.current = { ...versionsRef.current, [store]: [] };
      setVersions((current) => ({ ...current, [store]: [] }));
      setVersionsError((current) => (current[store] ? { ...current, [store]: "" } : current));
      settledVersionIdRef.current = { ...settledVersionIdRef.current, [store]: "" };
      resetVersionDeploy(store);
      const app = apps[store].find((item) => item.id === appId);
      if (store === "apple") {
        setAppleEncryptionDeclarations([]);
        setAppleEncryptionDeclarationsError(undefined);
      } else {
        setGoogleFirstSubmission(false);
        updateDeploy("google", { googleBundles: [], googleManualRelease: false });
      }
      setConsoleBootLoading((current) => ({ ...current, [store]: true }));
      const resetLocale = defaultMetadata.defaultLocale;
      tempSnapshotsRef.current = { ...tempSnapshotsRef.current, [store]: { metadata: "", deploy: "" } };
      remoteSnapshotsRef.current = { ...remoteSnapshotsRef.current, [store]: { metadata: "", deploy: "" } };
      setTempSnapshots((current) => ({ ...current, [store]: { metadata: "", deploy: "" } }));
      setRemoteSnapshots((current) => ({ ...current, [store]: { metadata: "", deploy: "" } }));
      setMetadata((current) => {
        const prev = current[store];
        const sameAppIcon = prev.selectedAppId === appId ? prev.appIconUrl : undefined;
        return {
          ...current,
          [store]: {
            ...defaultMetadata,
            ...(store === "apple" ? { category: "Utilities" } : null),
            selectedAppId: appId,
            appIconUrl: app?.appIconUrl || fallback?.iconUrl || sameAppIcon,
            defaultLocale: resetLocale,
            primary: { ...defaultMetadata.primary },
            translations: {},
            availableLanguages: [resetLocale]
          }
        };
      });
      setStatusText(t("status.appSelected", { name: app?.name || appId }));
      void withLoading("fetch-meta", async () => {
        try {
          await fetchMetadataForStore(store, appId, resetLocale);
        } finally {
          const selectedId = selectedVersionIdsRef.current[store];
          const versionLoadPending =
            workspace === "unified" && Boolean(selectedId) && loadedVersionIdRef.current[store] !== selectedId;
          if (!versionLoadPending && (!selectedAppsRef.current[store] || selectedAppsRef.current[store] === appId)) {
            setConsoleBootLoading((current) => ({ ...current, [store]: false }));
          }
        }
      });
    },
    [
      apps,
      fetchMetadataForStore,
      loadedVersionIdRef,
      remoteSnapshotsRef,
      resetVersionDeploy,
      selectedAppsRef,
      selectedVersionIdsRef,
      setAppleEncryptionDeclarations,
      setAppleEncryptionDeclarationsError,
      setConsoleBootLoading,
      setGoogleFirstSubmission,
      setMetadata,
      setRemoteSnapshots,
      setSelectedApps,
      setSelectedVersionIds,
      setStatusText,
      setTempSnapshots,
      setVersions,
      setVersionsError,
      settledVersionIdRef,
      t,
      tempSnapshotsRef,
      updateDeploy,
      versionDataCache,
      versionsRef,
      withLoading,
      workspace
    ]
  );

  return {
    fetchMetadataForStore,
    refreshRemoteAssetsForStore,
    refreshVersionsForStore,
    loadAppleReviewDetail,
    selectVersionForStore,
    selectAppForStore
  };
}

export type RemoteMetadataActions = ReturnType<typeof useRemoteMetadata>;
