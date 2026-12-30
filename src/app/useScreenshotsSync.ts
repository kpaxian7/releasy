import { useRef, useState } from "react";
import { storeLabels } from "../constants";
import { bindingEnd } from "../console/bindings";
import {
  APPLE_SHOT_LIMIT,
  classifyShot,
  GOOGLE_SHOT_LIMIT,
  googleSlotOf,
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

  const ucShotsSyncCloud = async (
    ucStore: StoreKind,
    options?: { onlyStore?: StoreKind }
  ): Promise<boolean> => {
    if (!appApi || !activeBinding || shotsSyncingRef.current) return false;
    const onlyStore = options?.onlyStore;
    const all = localShotsRef.current[ucStore];
    const targetStores = (onlyStore ? [onlyStore] : (["apple", "google"] as StoreKind[])).filter((store) =>
      Boolean(bindingEnd(activeBinding, store))
    );
    const scopedContext: ShotStoreContext = onlyStore
      ? { ...(ucShotContext[onlyStore] ? { [onlyStore]: ucShotContext[onlyStore] } : {}) }
      : ucShotContext;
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
      (shot) => shot.status !== "uploading" && shotPendingStores(shot, scopedContext).length > 0
    );
    if (items.length === 0 && totalDeletes === 0 && totalOrders === 0) return true;
    if (perStore.every((p) => p.blocked || p.locked)) {
      setStatusText(perStore.find((p) => p.blocked)?.blocked || t("uc.buildLocked"));
      return false;
    }

    const ids = new Set(items.map((shot) => shot.id));
    const pendingBefore = new Map(items.map((shot) => [shot.id, shotPendingStores(shot, scopedContext)]));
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
        if (!synced) return false;
      }
    }

    setLocalShots((current) => ({
      ...current,
      [ucStore]: current[ucStore].map((shot) =>
        ids.has(shot.id) ? { ...shot, status: "uploading" as const, reason: undefined } : shot
      )
    }));
    setStatusText(t("shot.syncUploading", { count: items.length }));

    let syncAllOk = false;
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

        // 1. 先执行「待删除」草稿（Google Play 在单个 Edit 事务内批量删除并单次 commit；Apple 逐张调用且对 404 幂等容错）
        let deletedOk = 0;
        let gpNotSentForReview = false;
        const deleteFailures: string[] = [];
        const deletedIds: Record<StoreKind, Set<string>> = { apple: new Set(), google: new Set() };
        for (const p of activeTargets) {
          const pendingDeletes = pendingRemoteDeletes[p.store].filter((asset) => Boolean(asset.id));
          if (pendingDeletes.length === 0) continue;

          if (p.store === "google") {
            let result: { ok: boolean; changesNotSentForReview?: boolean; reason?: string } | undefined;
            try {
              result = await appApi.deleteGooglePlayScreenshot({
                packageName: p.storeApp?.packageName || p.appId,
                accountId: p.accountId,
                items: pendingDeletes.map((asset) => ({
                  language: asset.locale,
                  imageType: asset.label || "",
                  imageId: asset.id as string,
                  imageUrl: asset.url
                }))
              });
            } catch (err) {
              result = { ok: false, reason: err instanceof Error ? err.message : String(err) };
            }
            if (result?.ok) {
              if (result.changesNotSentForReview) gpNotSentForReview = true;
              deletedOk += pendingDeletes.length;
              for (const asset of pendingDeletes) {
                if (asset.id) deletedIds.google.add(asset.id);
              }
              setPendingRemoteDeletes((current) => ({
                ...current,
                google: current.google.filter((item) => !item.id || !deletedIds.google.has(item.id))
              }));
              setMetadata((current) => {
                const meta = current.google;
                if (!meta.remoteAssets) return current;
                return {
                  ...current,
                  google: {
                    ...meta,
                    remoteAssets: {
                      ...meta.remoteAssets,
                      screenshots: (meta.remoteAssets.screenshots || []).filter(
                        (item) => !(item.id && deletedIds.google.has(item.id))
                      )
                    }
                  }
                };
              });
            } else {
              deleteFailures.push(`[${storeName(p.store)}] ${result?.reason || t("status.operationFailed")}`);
            }
            continue;
          }

          for (const asset of pendingDeletes) {
            if (!asset.id) continue;
            let result: { ok: boolean; reason?: string } | undefined;
            try {
              result = await appApi.deleteAppStoreScreenshot({ screenshotId: asset.id, accountId: p.accountId });
            } catch (err) {
              result = { ok: false, reason: err instanceof Error ? err.message : String(err) };
            }
            if (result?.ok) {
              deletedOk += 1;
              deletedIds.apple.add(asset.id);
              setPendingRemoteDeletes((current) => ({
                ...current,
                apple: current.apple.filter((item) => item.id !== asset.id)
              }));
              setMetadata((current) => {
                const meta = current.apple;
                if (!meta.remoteAssets) return current;
                return {
                  ...current,
                  apple: {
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
          flags:
            | {
                missingFile?: boolean;
                changedFile?: boolean;
                overLimit?: boolean;
                tooLarge?: boolean;
                actualMb?: number;
                maxMb?: number;
              }
            | undefined,
          locale: string,
          limit: number
        ) => {
          if (flags?.missingFile) return t("shot.fileMissing");
          if (flags?.changedFile) return t("shot.fileChanged");
          if (flags?.overLimit) return t("shot.overLimit", { max: limit });
          if (flags?.tooLarge) {
            return t("shot.overFileSizeLimit", {
              actual: flags.actualMb ?? "?",
              max: flags.maxMb ?? 15
            });
          }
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
                tooLarge?: boolean;
                actualMb?: number;
                maxMb?: number;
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
        if (refreshStores.size > 0) {
          // 在解除同步遮罩前等待远端素材重拉完成，确保 Google deleteall 重排产生的新 image.id 与新上传截图在线上立即可操作
          await Promise.all(
            Array.from(refreshStores).map((store) =>
              refreshRemoteAssetsForStore(store, { force: true, silent: true, assetsOnly: true, afterWrite: true })
            )
          );
        }

        // 垃圾回收已在所有绑定目标端上传完成且已被最新 remoteAssets 吸收的本地队列条目，避免 Base64 缩略图在磁盘无限堆积
        const allBoundStores = (["apple", "google"] as StoreKind[]).filter((store) =>
          Boolean(bindingEnd(activeBinding, store))
        );
        setLocalShots((current) => {
          const list = current[ucStore];
          if (!list.length) return current;
          const pruned = list.filter((shot) => {
            if (shot.status !== "uploaded") return true;
            const relevantStores = allBoundStores.filter((store) => Boolean(shot.targets[store]));
            if (relevantStores.length === 0) return false;
            const absorbedAll = relevantStores.every((store) => {
              if (!shot.uploadedStores?.includes(store)) return false;
              const uploadedIso = shot.uploadedAtByStore?.[store];
              const fetchedIso = metadataRef.current[store].remoteAssets?.fetchedAt;
              if (!uploadedIso || !fetchedIso) return false;
              return Date.parse(fetchedIso) >= Date.parse(uploadedIso);
            });
            return !absorbedAll;
          });
          return pruned.length === list.length ? current : { ...current, [ucStore]: pruned };
        });

        syncAllOk = failedCount === 0;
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
    return syncAllOk;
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

      // 预先统计当前语言在各端各槽位已占用的有效张数（线上未标删 + 本地尚未传到该端的队列项），在添加阶段即时拦截超限
      const deletedIdSet: Record<StoreKind, Set<string>> = {
        apple: new Set(pendingRemoteDeletes.apple.map((item) => item.id || "").filter(Boolean)),
        google: new Set(pendingRemoteDeletes.google.map((item) => item.id || "").filter(Boolean))
      };
      const slotUsage: Record<StoreKind, Map<string, number>> = {
        apple: new Map(),
        google: new Map()
      };
      for (const store of boundStores) {
        for (const asset of metadataRef.current[store].remoteAssets?.screenshots || []) {
          if (normLoc(asset.locale) !== targetLocaleNorm) continue;
          if (asset.id && deletedIdSet[store].has(asset.id)) continue;
          const slotKey =
            store === "apple" ? (asset.label || "").trim() : googleSlotOf(asset.label || asset.fileName);
          if (!slotKey) continue;
          slotUsage[store].set(slotKey, (slotUsage[store].get(slotKey) || 0) + 1);
        }
        for (const queued of localShotsRef.current[queueStore]) {
          if (normLoc(queued.locale) !== targetLocaleNorm) continue;
          if (queued.uploadedStores?.includes(store)) continue;
          const slotKey = queued.targets[store];
          if (!slotKey) continue;
          slotUsage[store].set(slotKey, (slotUsage[store].get(slotKey) || 0) + 1);
        }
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
          targets: { ...targets },
          status: "queued"
        };
        const sizeStores = boundStores.filter((store) => shot.targets[store]);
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
        const writableMatchingStores = localeMatchingStores.filter((store) => Boolean(ucShotContext[store]?.writable));
        if (writableMatchingStores.length === 0) {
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

        // Google 预览大图（1024×500，单语种仅 1 张）：新拖入的预览大图直接替换当前语言待上传的旧预览大图，不重复堆叠
        if (deviceClass === "feature") {
          for (const prevQueued of localShotsRef.current[queueStore]) {
            if (
              prevQueued.deviceClass === "feature" &&
              normLoc(prevQueued.locale) === targetLocaleNorm &&
              !prevQueued.uploadedStores?.includes("google")
            ) {
              replaced.add(prevQueued.id);
            }
          }
          const prevAddedFeatureIdx = added.findIndex(
            (item) => item.deviceClass === "feature" && normLoc(item.locale) === targetLocaleNorm
          );
          if (prevAddedFeatureIdx >= 0) {
            added.splice(prevAddedFeatureIdx, 1);
          }
        } else {
          // 常规截图槽位（App Store 每槽 10 张，Google Play 每槽 8 张）：仅向未满的可写端分配目标，若全部已满则即时拦截提示
          let anyRoom = false;
          for (const store of writableMatchingStores) {
            const slotKey = shot.targets[store];
            if (!slotKey) continue;
            const limit = store === "apple" ? APPLE_SHOT_LIMIT : GOOGLE_SHOT_LIMIT;
            const used = slotUsage[store].get(slotKey) || 0;
            if (used < limit) {
              anyRoom = true;
            } else {
              delete shot.targets[store];
            }
          }
          if (!anyRoom) {
            const maxLimit = Math.max(
              ...writableMatchingStores.map((store) => (store === "apple" ? APPLE_SHOT_LIMIT : GOOGLE_SHOT_LIMIT))
            );
            rejected.push(`${info.fileName}：${t("shot.fileReject.slotFull", { max: maxLimit })}`);
            continue;
          }
          for (const store of writableMatchingStores) {
            const slotKey = shot.targets[store];
            if (slotKey) {
              slotUsage[store].set(slotKey, (slotUsage[store].get(slotKey) || 0) + 1);
            }
          }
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

export type ScreenshotsSyncActions = ReturnType<typeof useScreenshotsSync>;
