import { useRef, useState } from "react";
import { storeLabels } from "../constants";
import { bindingEnd } from "../console/bindings";
import {
  APPLE_SHOT_LIMIT,
  classifyShot,
  GOOGLE_SHOT_LIMIT,
  SHOT_INSPECT_BATCH,
  shotPendingStores,
  shotTargetsStore,
  type ShotStoreContext
} from "../console/shots";
import { useT, type TranslationKey } from "../i18n";
import type { LocalShot, RemoteAsset, StoreKind } from "../types";
import type { MetadataSyncActions } from "./useMetadataSync";
import type { ReleaseStoreState } from "./useReleaseStoreState";
import type { RemoteMetadataActions } from "./useRemoteMetadata";
import type { ShotsDraftStore } from "./useShotsDraftStore";
import type { StatusBridge } from "./useStatusBridge";
import type { StoreAccountsState } from "./useStoreAccounts";

const appApi = window.releasy;

interface UseScreenshotsSyncDeps {
  accounts: StoreAccountsState;
  release: ReleaseStoreState;
  remote: RemoteMetadataActions;
  metadataSync: MetadataSyncActions;
  shotsDraft: ShotsDraftStore;
  status: StatusBridge;
}

/**
 * 步骤 03 · 截图素材本地添加与云端同步：
 * - 分批读取本地截图像素尺寸与缩略图，校验商店槽位尺寸与目标语言归属；
 * - 管理线上截图的「待删除」与「顺序调整」本地草稿；
 * - 「同步云端」依次执行先删、后排、再按端按语言上传，按端独立记录已传状态以支持单端重试。
 */
export function useScreenshotsSync({
  accounts,
  release,
  remote,
  metadataSync,
  shotsDraft,
  status
}: UseScreenshotsSyncDeps) {
  const t = useT();
  const { apps, selectedApps, selectedAppsRef } = accounts;
  const {
    activeBinding,
    activeBindingIdRef,
    accountOf,
    metadata,
    setMetadata,
    metadataRef,
    selectedVersionIds,
    pendingRemoteDeletes,
    setPendingRemoteDeletes,
    pendingRemoteOrders,
    setPendingRemoteOrders,
    tempSnapshotsRef,
    ucReadOnlyByStore,
    ucShotContext
  } = release;
  const { refreshRemoteAssetsForStore } = remote;
  const { localShots, setLocalShots, pickShotFiles } = shotsDraft;
  const { withLoading, localizeStoreError, showUcToast, pushNotice, setStatusText, openStoreError } = status;

  const localShotsRef = useRef(localShots);
  localShotsRef.current = localShots;

  const shotsSyncingRef = useRef(false);
  const [shotsSyncing, setShotsSyncing] = useState(false);

  const shotsAddingRef = useRef(false);
  const [shotsAdding, setShotsAdding] = useState(false);

  const toggleRemoteDelete = (store: StoreKind, asset: RemoteAsset) => {
    if (!asset.id) return;
    setPendingRemoteDeletes((current) => {
      const list = current[store];
      const exists = list.some((item) => item.id === asset.id);
      return {
        ...current,
        [store]: exists ? list.filter((item) => item.id !== asset.id) : [...list, asset]
      };
    });
  };

  const stageRemoteOrder = (store: StoreKind, orderKey: string, orderedAssets: RemoteAsset[] | null) => {
    setPendingRemoteOrders((current) => {
      const next = { ...current[store] };
      if (orderedAssets) next[orderKey] = orderedAssets;
      else delete next[orderKey];
      return { ...current, [store]: next };
    });
  };

  const ucShotsSyncCloud = async (ucStore: StoreKind) => {
    if (!appApi || !activeBinding || shotsSyncingRef.current) return;
    const all = localShots[ucStore];
    const targetStores = (["apple", "google"] as StoreKind[]).filter((store) =>
      Boolean(bindingEnd(activeBinding, store))
    );
    const perStore = targetStores.map((store) => {
      const appId = selectedApps[store];
      const storeApp = apps[store].find((item) => item.id === appId);
      const versionId =
        store === "apple" ? selectedVersionIds.apple || metadata.apple.appStoreVersionId || "" : "";
      const locked = ucReadOnlyByStore[store];
      const blocked = !appId
        ? t("remoteMedia.selectApp")
        : store === "apple" && !versionId
          ? t("shot.syncNeedVersion")
          : undefined;
      return { store, appId, storeApp, versionId, accountId: accountOf(store), blocked, locked };
    });

    const writableStores = perStore.filter((p) => !p.locked).map((p) => p.store);
    const totalDeletes = writableStores.reduce((sum, store) => sum + pendingRemoteDeletes[store].length, 0);
    const totalOrders = writableStores.reduce(
      (sum, store) => sum + Object.keys(pendingRemoteOrders[store]).length,
      0
    );
    const items = all.filter(
      (shot) => shot.status !== "uploading" && shotPendingStores(shot, ucShotContext).length > 0
    );
    if (items.length === 0 && totalDeletes === 0 && totalOrders === 0) return;
    if (perStore.every((p) => p.blocked || p.locked)) {
      setStatusText(perStore.find((p) => p.blocked)?.blocked || t("uc.buildLocked"));
      return;
    }

    const ids = new Set(items.map((shot) => shot.id));
    const pendingBefore = new Map(items.map((shot) => [shot.id, shotPendingStores(shot, ucShotContext)]));
    const needs = (shot: LocalShot, store: StoreKind) => Boolean(pendingBefore.get(shot.id)?.includes(store));

    shotsSyncingRef.current = true;
    setShotsSyncing(true);

    // 若待传截图中包含刚新增但尚未同步至远端的语言（远端尚无 versionLocalization / store listing），
    // 先自动同步该端的基础信息以在远端建出语言条目；若基础信息必填项未填妥则由校验提示引导补全并中止本次截图上传。
    const normLoc = (val?: string) => (val || "").toLowerCase().replace(/_/g, "-");
    for (const p of perStore) {
      if (p.blocked || p.locked) continue;
      const base = tempSnapshotsRef.current[p.store].base;
      if (!base) continue;
      const remoteLocales = new Set(
        [base.defaultLocale, ...Object.keys(base.translations || {})].map(normLoc).filter(Boolean)
      );
      const hasUnsyncedShotLocale = items.some(
        (shot) => needs(shot, p.store) && !remoteLocales.has(normLoc(shot.locale))
      );
      if (hasUnsyncedShotLocale) {
        let synced = false;
        try {
          synced = await metadataSync.pushMetadataRemote(p.store, "basic");
        } finally {
          if (!synced) {
            shotsSyncingRef.current = false;
            setShotsSyncing(false);
          }
        }
        if (!synced) return;
      }
    }

    setLocalShots((current) => ({
      ...current,
      [ucStore]: current[ucStore].map((shot) =>
        ids.has(shot.id) ? { ...shot, status: "uploading" as const, reason: undefined } : shot
      )
    }));
    setStatusText(t("shot.syncUploading", { count: items.length }));

    await withLoading("shots-sync", async () => {
      try {
        const failedByShot = new Map<string, string>();
        const failedStores = new Map<string, Set<StoreKind>>();
        const markFailed = (shotId: string, store: StoreKind, reason: string) => {
          if (!failedByShot.has(shotId)) failedByShot.set(shotId, reason);
          const stores = failedStores.get(shotId);
          if (stores) stores.add(store);
          else failedStores.set(shotId, new Set([store]));
        };
        const storeName = (store: StoreKind) => (store === "apple" ? "App Store" : "Google Play");

        for (const p of perStore) {
          if (!p.blocked || p.locked) continue;
          for (const shot of items) {
            if (needs(shot, p.store)) markFailed(shot.id, p.store, `[${storeName(p.store)}] ${p.blocked}`);
          }
        }
        const activeTargets = perStore.filter((p) => !p.blocked && !p.locked);
        const activeStores = activeTargets.map((p) => p.store);

        // 1. 先执行「待删除」草稿
        let deletedOk = 0;
        let gpNotSentForReview = false;
        const deleteFailures: string[] = [];
        const deletedIds: Record<StoreKind, Set<string>> = { apple: new Set(), google: new Set() };
        for (const p of activeTargets) {
          for (const asset of pendingRemoteDeletes[p.store]) {
            if (!asset.id) continue;
            let result: { ok: boolean; changesNotSentForReview?: boolean; reason?: string } | undefined;
            try {
              result =
                p.store === "apple"
                  ? await appApi.deleteAppStoreScreenshot({ screenshotId: asset.id, accountId: p.accountId })
                  : await appApi.deleteGooglePlayScreenshot({
                      packageName: p.storeApp?.packageName || p.appId,
                      language: asset.locale,
                      imageType: asset.label || "",
                      imageId: asset.id,
                      imageUrl: asset.url,
                      accountId: p.accountId
                    });
            } catch (err) {
              result = { ok: false, reason: err instanceof Error ? err.message : String(err) };
            }
            if (result?.ok) {
              if (p.store === "google" && result.changesNotSentForReview) gpNotSentForReview = true;
              deletedOk += 1;
              deletedIds[p.store].add(asset.id);
              setPendingRemoteDeletes((current) => ({
                ...current,
                [p.store]: current[p.store].filter((item) => item.id !== asset.id)
              }));
              setMetadata((current) => {
                const meta = current[p.store];
                if (!meta.remoteAssets) return current;
                return {
                  ...current,
                  [p.store]: {
                    ...meta,
                    remoteAssets: {
                      ...meta.remoteAssets,
                      screenshots: (meta.remoteAssets.screenshots || []).filter((item) =>
                        item.id && asset.id ? item.id !== asset.id : item.url !== asset.url
                      )
                    }
                  }
                };
              });
            } else {
              deleteFailures.push(`[${storeName(p.store)}] ${result?.reason || t("status.operationFailed")}`);
            }
          }
        }

        // 2. 应用「顺序调整」草稿
        let ordersOk = 0;
        for (const p of activeTargets) {
          const currentRemoteShots = metadataRef.current[p.store].remoteAssets?.screenshots || [];
          for (const [orderKey, orderedAssets] of Object.entries(pendingRemoteOrders[p.store])) {
            const effective = orderedAssets.filter((asset) => asset.id && !deletedIds[p.store].has(asset.id));
            const bySet = new Map<string, RemoteAsset[]>();
            for (const asset of effective) {
              const setKey = p.store === "apple" ? asset.setId || "" : `${asset.label || ""}|${asset.locale || ""}`;
              const list = bySet.get(setKey);
              if (list) list.push(asset);
              else bySet.set(setKey, [asset]);
            }
            let allOk = true;
            for (const setAssets of bySet.values()) {
              const first = setAssets[0];
              const orderedIds = setAssets.map((asset) => asset.id as string);
              if (p.store === "google") {
                const naturalSetIds = currentRemoteShots
                  .filter(
                    (item) =>
                      item.id &&
                      !deletedIds.google.has(item.id) &&
                      (item.label || "") === (first.label || "") &&
                      (item.locale || "").toLowerCase().replace(/_/g, "-") ===
                        (first.locale || "").toLowerCase().replace(/_/g, "-")
                  )
                  .map((item) => item.id as string);
                if (
                  naturalSetIds.length === orderedIds.length &&
                  naturalSetIds.every((id, idx) => id === orderedIds[idx])
                ) {
                  continue;
                }
              }
              let result: { ok: boolean; changesNotSentForReview?: boolean; reason?: string } | undefined;
              try {
                result =
                  p.store === "apple"
                    ? await appApi.reorderAppStoreScreenshots({
                        screenshotSetId: first.setId || "",
                        orderedIds,
                        accountId: p.accountId
                      })
                    : await appApi.reorderGooglePlayScreenshots({
                        packageName: p.storeApp?.packageName || p.appId,
                        language: first.locale,
                        imageType: first.label || "",
                        orderedIds,
                        orderedUrls: setAssets.map((asset) => asset.url),
                        accountId: p.accountId
                      });
              } catch (err) {
                result = { ok: false, reason: err instanceof Error ? err.message : String(err) };
              }
              if (result?.ok && p.store === "google" && result.changesNotSentForReview) {
                gpNotSentForReview = true;
              }
              if (!result?.ok) {
                allOk = false;
                deleteFailures.push(`[${storeName(p.store)}] ${result?.reason || t("status.operationFailed")}`);
              }
            }
            if (!allOk) continue;
            ordersOk += 1;
            setPendingRemoteOrders((current) => {
              const next = { ...current[p.store] };
              delete next[orderKey];
              return { ...current, [p.store]: next };
            });
            if (effective.length === 0) continue;
            setMetadata((current) => {
              const meta = current[p.store];
              const shots = meta.remoteAssets?.screenshots || [];
              const keyOf = (item: RemoteAsset) => item.id || item.url;
              const orderKeys = effective.map(keyOf);
              const inGroup = new Set(orderKeys);
              const firstIndex = shots.findIndex((item) => inGroup.has(keyOf(item)));
              if (firstIndex < 0 || !meta.remoteAssets) return current;
              const others = shots.filter((item) => !inGroup.has(keyOf(item)));
              const ordered = orderKeys
                .map((key) => shots.find((item) => keyOf(item) === key))
                .filter((item): item is RemoteAsset => Boolean(item));
              const merged = [...others];
              merged.splice(Math.min(firstIndex, merged.length), 0, ...ordered);
              return {
                ...current,
                [p.store]: {
                  ...meta,
                  remoteAssets: { ...meta.remoteAssets, screenshots: merged }
                }
              };
            });
          }
        }

        // 3. 按端按语言上传待传截图
        const succeeded = new Map<string, Set<StoreKind>>();
        const explain = (
          reason: string | undefined,
          flags: { missingFile?: boolean; changedFile?: boolean; overLimit?: boolean } | undefined,
          locale: string,
          limit: number
        ) => {
          if (flags?.missingFile) return t("shot.fileMissing");
          if (flags?.changedFile) return t("shot.fileChanged");
          if (flags?.overLimit) return t("shot.overLimit", { max: limit });
          if (/no version localization|no store listing/i.test(reason || "")) {
            return t("shot.needLocaleSynced", { locale });
          }
          return reason ? localizeStoreError(reason) : t("status.operationFailed");
        };

        for (const p of activeTargets) {
          const byLocale = new Map<string, LocalShot[]>();
          for (const shot of items) {
            if (!needs(shot, p.store)) continue;
            const list = byLocale.get(shot.locale);
            if (list) list.push(shot);
            else byLocale.set(shot.locale, [shot]);
          }
          const limit = p.store === "apple" ? APPLE_SHOT_LIMIT : GOOGLE_SHOT_LIMIT;
          for (const [locale, shots] of byLocale) {
            const images = shots.map((shot) => ({
              shotId: shot.id,
              filePath: shot.filePath,
              width: shot.width,
              height: shot.height,
              ...(p.store === "apple"
                ? { appleDisplayType: shot.targets.apple }
                : { googleImageType: shot.targets.google })
            }));
            let result: {
              ok: boolean;
              changesNotSentForReview?: boolean;
              reason?: string;
              results?: {
                shotId: string;
                ok: boolean;
                reason?: string;
                missingFile?: boolean;
                changedFile?: boolean;
                overLimit?: boolean;
              }[];
            };
            try {
              result =
                p.store === "apple"
                  ? await appApi.uploadAppStoreScreenshots({
                      selectedAppId: p.appId,
                      appleId: p.storeApp?.appleId || p.appId,
                      appStoreVersionId: p.versionId,
                      locale,
                      accountId: p.accountId,
                      images
                    })
                  : await appApi.uploadGooglePlayScreenshots({
                      selectedAppId: p.appId,
                      packageName: p.storeApp?.packageName || p.appId,
                      locale,
                      accountId: p.accountId,
                      images
                    });
            } catch (err) {
              result = { ok: false, reason: err instanceof Error ? err.message : String(err) };
            }
            if (result.ok && p.store === "google" && result.changesNotSentForReview) {
              gpNotSentForReview = true;
            }
            const prefix = `[${storeName(p.store)}/${locale}]`;
            const failedResults = new Map(
              (result.results || []).filter((item) => !item.ok).map((item) => [item.shotId, item])
            );
            for (const shot of shots) {
              const failed = failedResults.get(shot.id);
              if (failed || !result.ok) {
                markFailed(
                  shot.id,
                  p.store,
                  `${prefix} ${explain(failed?.reason || (result.ok ? undefined : result.reason), failed, locale, limit)}`
                );
                continue;
              }
              const stores = succeeded.get(shot.id);
              if (stores) stores.add(p.store);
              else succeeded.set(shot.id, new Set([p.store]));
            }
          }
        }

        const uploadedAt = new Date().toISOString();
        setLocalShots((current) => ({
          ...current,
          [ucStore]: current[ucStore].map((shot) => {
            if (!ids.has(shot.id)) return shot;
            const done = succeeded.get(shot.id);
            const uploadedStores = Array.from(new Set([...(shot.uploadedStores || []), ...(done || [])]));
            const uploadedAtByStore = { ...shot.uploadedAtByStore };
            for (const store of done || []) uploadedAtByStore[store] = uploadedAt;
            const reason = failedByShot.get(shot.id);
            if (reason) return { ...shot, status: "failed" as const, reason, uploadedStores, uploadedAtByStore };
            return { ...shot, status: "uploaded" as const, reason: undefined, uploadedStores, uploadedAtByStore };
          })
        }));

        const storesWithUploads = activeStores.filter((store) =>
          items.some((shot) => succeeded.get(shot.id)?.has(store))
        );
        const lockedContext: ShotStoreContext = {};
        for (const p of perStore) {
          const entry = ucShotContext[p.store];
          if (p.locked && entry) lockedContext[p.store] = { ...entry, writable: true };
        }
        const skippedStores = perStore
          .filter((p) => p.locked && all.some((shot) => shotPendingStores(shot, lockedContext).includes(p.store)))
          .map((p) => storeName(p.store));
        const failedCount = failedByShot.size + deleteFailures.length;
        const firstReason = (failedByShot.values().next().value as string | undefined) ?? deleteFailures[0];
        if (failedCount > 0) {
          console.warn("[shots:sync] failures", {
            uploads: Object.fromEntries(failedByShot),
            deletes: deleteFailures
          });
        }
        if (failedCount === 0) {
          if (gpNotSentForReview) {
            setStatusText(t("uc.gpSavedNotSentForReview"), { level: "warning" });
          } else {
            setStatusText(
              items.length > 0
                ? t("shot.syncUploaded", { count: items.length })
                : t("s3.remoteChangesDone", { count: deletedOk + ordersOk }),
              { level: "success" }
            );
          }
        } else {
          openStoreError(
            firstReason
              ? t("shot.syncPartialFailedDetail", { count: failedCount, reason: firstReason })
              : t("shot.syncPartialFailed", { count: failedCount }),
            activeStores.length === 1 ? activeStores[0] : undefined
          );
        }
        if (skippedStores.length > 0 && items.length > 0) {
          showUcToast(t("shot.syncSkippedLocked", { stores: skippedStores.join(" / ") }), "warning");
        }

        const refreshStores = new Set<StoreKind>(deletedOk > 0 || ordersOk > 0 ? activeStores : []);
        storesWithUploads.forEach((store) => refreshStores.add(store));
        for (const store of refreshStores) {
          void refreshRemoteAssetsForStore(store, { force: true, silent: true, assetsOnly: true, afterWrite: true });
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : t("status.operationFailed");
        setLocalShots((current) => ({
          ...current,
          [ucStore]: current[ucStore].map((shot) =>
            ids.has(shot.id) ? { ...shot, status: "failed" as const, reason } : shot
          )
        }));
        openStoreError(reason, ucStore);
      } finally {
        shotsSyncingRef.current = false;
        setShotsSyncing(false);
      }
    });
  };

  const addShotFiles = async (queueStore: StoreKind, locale: string, paths?: string[]) => {
    if (!appApi?.inspectShotFiles || !activeBinding || shotsAddingRef.current) return;
    const startBindingId = activeBinding.id;
    const startAppId = selectedAppsRef.current[queueStore];
    const stillHere = () =>
      activeBindingIdRef.current === startBindingId && selectedAppsRef.current[queueStore] === startAppId;
    shotsAddingRef.current = true;
    setShotsAdding(true);
    try {
      const picked = paths ?? (await pickShotFiles());
      if (picked.length === 0 || !stillHere()) return;
      const infos: Awaited<ReturnType<typeof appApi.inspectShotFiles>> = [];
      for (let offset = 0; offset < picked.length; offset += SHOT_INSPECT_BATCH) {
        infos.push(...(await appApi.inspectShotFiles({ paths: picked.slice(offset, offset + SHOT_INSPECT_BATCH) })));
        if (!stillHere()) return;
      }
      const boundStores = (["apple", "google"] as StoreKind[]).filter((store) => bindingEnd(activeBinding, store));
      const normLoc = (code?: string) => (code || "").toLowerCase().replace(/_/g, "-");
      const targetLocaleNorm = normLoc(locale);
      const existingByPath = new Map<string, LocalShot>();
      for (const shot of localShotsRef.current[queueStore]) {
        if (normLoc(shot.locale) === targetLocaleNorm) existingByPath.set(shot.filePath, shot);
      }
      const added: LocalShot[] = [];
      const rejected: string[] = [];
      const replaced = new Set<string>();
      const refreshed = new Map<string, LocalShot>();
      const seenBatchPaths = new Set<string>();
      let busy = 0;
      for (const info of infos) {
        if (!info.ok) {
          rejected.push(`${info.fileName}：${t(`shot.fileReject.${info.code}` as TranslationKey)}`);
          continue;
        }
        if (seenBatchPaths.has(info.filePath)) continue;
        seenBatchPaths.add(info.filePath);
        const existing = existingByPath.get(info.filePath);
        if (existing?.status === "uploading") {
          busy += 1;
          continue;
        }
        const { deviceClass, targets } = classifyShot(info.width, info.height);
        const shot: LocalShot = {
          id: `shot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          filePath: info.filePath,
          fileName: info.fileName,
          width: info.width,
          height: info.height,
          previewDataUrl: info.previewDataUrl,
          deviceClass,
          locale,
          targets,
          status: "queued"
        };
        const sizeStores = boundStores.filter((store) => targets[store]);
        if (sizeStores.length === 0) {
          rejected.push(`${info.fileName}：${t("shot.fileReject.size", { size: `${info.width}×${info.height}` })}`);
          continue;
        }
        const localeMatchingStores = sizeStores.filter((store) => shotTargetsStore(shot, store, ucShotContext));
        if (localeMatchingStores.length === 0) {
          rejected.push(
            `${info.fileName}：${t("shot.fileReject.locale", {
              stores: sizeStores.map((store) => storeLabels[store]).join(" / "),
              locale
            })}`
          );
          continue;
        }
        if (!localeMatchingStores.some((store) => Boolean(ucShotContext[store]?.writable))) {
          rejected.push(
            `${info.fileName}：${t("shot.fileReject.locked", {
              stores: localeMatchingStores.map((store) => storeLabels[store]).join(" / ")
            })}`
          );
          continue;
        }
        if (existing && refreshed.has(existing.id)) continue;
        const existingDone =
          existing && existing.status === "uploaded" && shotPendingStores(existing, ucShotContext).length === 0;
        if (existing && !existingDone) {
          refreshed.set(existing.id, { ...shot, id: existing.id });
          continue;
        }
        if (existing) replaced.add(existing.id);
        added.push(shot);
      }
      if (added.length > 0 || refreshed.size > 0) {
        setLocalShots((current) => ({
          ...current,
          [queueStore]: [
            ...current[queueStore]
              .filter((item) => !replaced.has(item.id))
              .map((item) => (item.status === "uploading" ? item : (refreshed.get(item.id) ?? item))),
            ...added
          ]
        }));
      }
      const notes: string[] = [];
      if (added.length > 0) notes.push(t("shot.filesAdded", { count: added.length }));
      if (refreshed.size + busy > 0) notes.push(t("shot.filesAlreadyQueued", { count: refreshed.size + busy }));
      if (notes.length > 0) {
        setStatusText(notes.join(" · "));
        if (added.length === 0) showUcToast(notes.join(" · "));
      }
      if (rejected.length > 0) {
        pushNotice(
          "error",
          t("shot.filesRejected", { count: rejected.length, detail: rejected.slice(0, 3).join("；") })
        );
      }
    } catch (err) {
      pushNotice("error", err instanceof Error ? err.message : t("status.operationFailed"));
    } finally {
      shotsAddingRef.current = false;
      setShotsAdding(false);
    }
  };

  return {
    shotsSyncing,
    shotsAdding,
    ucShotsSyncCloud,
    addShotFiles,
    toggleRemoteDelete,
    stageRemoteOrder
  };
}
