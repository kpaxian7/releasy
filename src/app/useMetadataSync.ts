import { useCallback, useEffect, useRef, useState } from "react";
import { storeLabels } from "../constants";
import { bindingEnd } from "../console/bindings";
import { UNIFIED_FIELDS } from "../console/fields";
import { localeNameOf } from "../console/LocaleDialog";
import { fillWriteThroughLocales, getEntryValue, setEntryValue, type MetadataPair } from "../console/unified";
import { useI18n, type TranslationKey } from "../i18n";
import type { MetadataState, StoreKind } from "../types";
import {
  hasUnsyncedSectionChanges,
  mergeSectionIntoBaseline,
  updateTempSnapshot,
  validateMetadataLocales,
  type SyncSection,
  type ValidationIssue
} from "../utils/validation";
import { draftKey, extractMetadataDraft } from "./helpers";
import type { ReleaseStoreState, SyncBaseline } from "./useReleaseStoreState";
import type { StatusBridge } from "./useStatusBridge";
import type { StoreAccountsState } from "./useStoreAccounts";

const appApi = window.releasy;

interface UseMetadataSyncDeps {
  accounts: StoreAccountsState;
  release: ReleaseStoreState;
  status: StatusBridge;
}

/**
 * 元数据云端推送与未同步基线比对域：
 * - 推送前跨端同步字段按语言补齐（healSyncedLocales）与步骤 01 透写网址补齐；
 * - 分区同步（basic / releaseNotes）与提交前按改动分区精确收敛；
 * - 未同步红点判定与离开绑定前的全版本内存改动扫描。
 */
export function useMetadataSync({ accounts, release, status }: UseMetadataSyncDeps) {
  const { t, language: uiLanguage } = useI18n();
  const { apps, selectedApps, selectedAppsRef } = accounts;
  const {
    workspace,
    setUnifiedStep,
    activeBinding,
    activeBindingIdRef,
    consoleUi,
    setConsoleUi,
    accountOf,
    resolveGooglePackageName,
    metadata,
    setMetadata,
    metadataRef,
    markLocaleLocalized,
    deployRef,
    updateDeploy,
    versions,
    versionsRef,
    selectedVersionIdsRef,
    pendingRemoteDeletes,
    pendingRemoteOrders,
    tempSnapshots,
    setTempSnapshots,
    tempSnapshotsRef,
    setRemoteSnapshots,
    remoteSnapshotsRef,
    versionDataCache,
    loadedVersionIdRef,
    partialFetchRef,
    ucReadOnlyByStore,
    ucAppleFirstVersion,
    ucPresentStores
  } = release;
  const { withLoading, showUcToast, setStatusText, setStatusTextState, openStoreError } = status;

  const [metaSyncing, setMetaSyncing] = useState(false);
  const metaSyncingRef = useRef(false);
  const savedDraftKeysRef = useRef<Set<string>>(new Set());
  const lastSavedDraftJsonRef = useRef<Record<string, string>>({});

  const resolveDraftAppId = useCallback(
    (store: StoreKind, fallbackAppId?: string): string => {
      const appId = fallbackAppId ?? (selectedAppsRef.current[store] || selectedApps[store]);
      const app = apps[store].find((item) => item.id === appId);
      if (store === "google") {
        return app?.packageName || resolveGooglePackageName() || appId || "";
      }
      return app?.appleId || activeBinding?.apple?.appleId || appId || "";
    },
    [activeBinding, apps, resolveGooglePackageName, selectedApps, selectedAppsRef]
  );

  // 未同步文本改动的本地防抖自动持久化：崩溃或退出重进后可在云端基线之上恢复编辑进度。
  useEffect(() => {
    if (!appApi?.saveMetadataDraft) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (const store of ucPresentStores) {
      const versionId = release.selectedVersionIds[store];
      if (!versionId || loadedVersionIdRef.current[store] !== versionId) continue;
      if (ucReadOnlyByStore[store]) continue;
      const baseline = tempSnapshots[store];
      if (!baseline.base) continue;
      const appIdentifier = resolveDraftAppId(store);
      if (!appIdentifier) continue;
      const key = draftKey(store, appIdentifier, versionId);
      const currentMeta = metadata[store];
      const appleReleaseTypeDirty =
        store === "apple" && (currentMeta.releaseType || "") !== (baseline.base.releaseType || "");
      const isDirty =
        appleReleaseTypeDirty ||
        hasUnsyncedSectionChanges(currentMeta, baseline.base, baseline.metadata, "basic") ||
        hasUnsyncedSectionChanges(currentMeta, baseline.base, baseline.metadata, "releaseNotes");
      if (isDirty) {
        savedDraftKeysRef.current.add(key);
        const payload = extractMetadataDraft(currentMeta);
        const serialized = JSON.stringify(payload);
        if (lastSavedDraftJsonRef.current[key] !== serialized) {
          timers.push(
            setTimeout(() => {
              lastSavedDraftJsonRef.current[key] = serialized;
              void appApi.saveMetadataDraft({ key, data: payload }).catch((err) => {
                console.warn("[metadata:save-draft] auto-save failed", err);
              });
            }, 500)
          );
        }
      } else if (savedDraftKeysRef.current.has(key)) {
        savedDraftKeysRef.current.delete(key);
        delete lastSavedDraftJsonRef.current[key];
        void appApi.clearMetadataDraft?.({ key }).catch((err) => {
          console.warn("[metadata:clear-draft] clear failed", err);
        });
      }
    }
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [
    loadedVersionIdRef,
    metadata,
    release.selectedVersionIds,
    resolveDraftAppId,
    tempSnapshots,
    ucPresentStores,
    ucReadOnlyByStore
  ]);

  const formatIssue = useCallback(
    (issue: ValidationIssue, store?: StoreKind) => {
      const vars: Record<string, string> = {};
      for (const [key, value] of Object.entries(issue.messageVars || {})) {
        vars[key] = String(value);
      }
      if (issue.field) {
        vars.field =
          store === "google" && issue.field === "subtitle"
            ? t("validation.field.shortDesc")
            : t(`validation.field.${issue.field}` as TranslationKey);
      }
      if (issue.reviewField) {
        vars.field = t(`deploy.reviewDetail.${issue.reviewField}` as TranslationKey);
      }
      if (issue.locale) {
        vars.locale = localeNameOf(issue.locale, uiLanguage);
      }
      return t(issue.messageKey, vars);
    },
    [t, uiLanguage]
  );

  const healSyncedLocales = useCallback(
    (target: StoreKind, meta: MetadataState, section?: "basic" | "releaseNotes"): MetadataState => {
      const other: StoreKind = target === "apple" ? "google" : "apple";
      if (!activeBinding || !bindingEnd(activeBinding, other)) return meta;
      if (!consoleUi || ucReadOnlyByStore[target] || ucReadOnlyByStore[other]) return meta;
      const otherVersionId = selectedVersionIdsRef.current[other];
      if (!otherVersionId || loadedVersionIdRef.current[other] !== otherVersionId) return meta;
      const split = new Set(consoleUi.splitFields);
      const otherMeta = metadataRef.current[other];
      let pair: MetadataPair = {
        apple: target === "apple" ? meta : otherMeta,
        google: target === "google" ? meta : otherMeta
      };
      let changed = false;
      for (const spec of UNIFIED_FIELDS) {
        if (!spec.localized || spec.stores.length !== 2 || split.has(spec.key)) continue;
        if (section === "basic" && spec.key === "whatsnew") continue;
        if (section === "releaseNotes" && spec.key !== "whatsnew") continue;
        if (target === "apple" && spec.key === "whatsnew" && ucAppleFirstVersion) continue;
        for (const code of consoleUi.locales) {
          const existsOnTarget = code === meta.defaultLocale || Boolean(meta.translations?.[code]);
          if (!existsOnTarget) continue;
          const value = getEntryValue(pair, spec, code);
          if (!value[target].trim() && value[other].trim()) {
            pair = setEntryValue(pair, spec, code, target, value[other]);
            changed = true;
          }
        }
      }
      return changed && pair[target] ? (pair[target] as MetadataState) : meta;
    },
    [activeBinding, consoleUi, loadedVersionIdRef, metadataRef, selectedVersionIdsRef, ucAppleFirstVersion, ucReadOnlyByStore]
  );

  const pushMetadataRemote = useCallback(
    async (
      ucStore: StoreKind,
      section?: "basic" | "releaseNotes",
      opts: { requireComplete?: boolean } = {}
    ): Promise<boolean> => {
      if (metaSyncingRef.current) return false;
      const startBindingId = activeBindingIdRef.current;
      const startAppId = selectedAppsRef.current[ucStore] || selectedApps[ucStore];
      const startVersionId = selectedVersionIdsRef.current[ucStore];
      const ucVersion =
        versionsRef.current[ucStore].find((item) => item.id === startVersionId) ||
        versions[ucStore].find((item) => item.id === startVersionId);
      const ucApp = apps[ucStore].find((item) => item.id === startAppId);
      let pushedOk = false;

      if (workspace === "unified" && loadedVersionIdRef.current[ucStore] !== startVersionId) {
        setStatusText(t("uc.pushBlockedNotLoaded", { store: storeLabels[ucStore] }), { level: "warning" });
        return false;
      }
      const partialSections = partialFetchRef.current[`${ucStore}:${startAppId}:${startVersionId}`];
      if (partialSections?.length) {
        setStatusText(
          t("uc.pushBlockedPartialFetch", {
            store: storeLabels[ucStore],
            sections: partialSections.join("、")
          }),
          { level: "warning" }
        );
        return false;
      }

      const baselineBeforePush = tempSnapshotsRef.current[ucStore];
      const currentMeta = metadataRef.current[ucStore];
      const normLoc = (val?: string) => (val || "").toLowerCase().replace(/_/g, "-");
      const hasBrandNewRemoteLocale = Boolean(
        baselineBeforePush.base &&
          Object.keys(currentMeta.translations || {}).some((code) => {
            const norm = normLoc(code);
            if (!norm || norm === normLoc(baselineBeforePush.base?.defaultLocale)) return false;
            return !Object.keys(baselineBeforePush.base?.translations || {}).some((b) => normLoc(b) === norm);
          })
      );
      // 尚未在远端创建过的新增语言若只推 releaseNotes，会产生无 listing / appInfoLocalization 的孤立说明，自动升级为全量校验与推送
      const requestedSection: "basic" | "releaseNotes" | undefined =
        section === "releaseNotes" && hasBrandNewRemoteLocale ? undefined : section;

      const healedMeta = healSyncedLocales(ucStore, currentMeta, requestedSection);
      const filledMeta =
        requestedSection === "releaseNotes" ? healedMeta : fillWriteThroughLocales(healedMeta, ucStore);
      if (filledMeta !== currentMeta) {
        setMetadata((current) => ({ ...current, [ucStore]: filledMeta }));
      }

      const localeIssues = validateMetadataLocales(ucStore, filledMeta, {
        appleFirstVersion: ucAppleFirstVersion
      }).filter((issue) =>
        !requestedSection
          ? true
          : requestedSection === "releaseNotes"
            ? issue.field === "releaseNotes"
            : issue.field !== "releaseNotes"
      );
      if (localeIssues.length > 0) {
        const detail = formatIssue(localeIssues[0], ucStore);
        setStatusText(t("validation.pushBlocked", { detail }), { level: "warning" });
        const issue = localeIssues[0];
        if (workspace === "unified") {
          setUnifiedStep(issue.field === "releaseNotes" ? 2 : 1);
          if (issue.locale) {
            const locale = issue.locale;
            setConsoleUi((prev) => (prev && prev.locales.includes(locale) ? { ...prev, activeLocale: locale } : prev));
          }
        }
        return false;
      }

      let effectiveSection: "basic" | "releaseNotes" | undefined = requestedSection;
      let remoteNeeded = true;
      if (!requestedSection && baselineBeforePush.base) {
        const basicUnsynced = hasUnsyncedSectionChanges(
          filledMeta,
          baselineBeforePush.base,
          baselineBeforePush.metadata,
          "basic"
        );
        const notesUnsynced = hasUnsyncedSectionChanges(
          filledMeta,
          baselineBeforePush.base,
          baselineBeforePush.metadata,
          "releaseNotes"
        );
        const appleReleaseTypeChanged =
          ucStore === "apple" && (filledMeta.releaseType || "") !== (baselineBeforePush.base.releaseType || "");
        const appleReviewDirty = ucStore === "apple" && Boolean(deployRef.current.apple.reviewDetailDirty);
        const needBasic = basicUnsynced || appleReleaseTypeChanged || appleReviewDirty;
        if (!needBasic && !notesUnsynced) {
          remoteNeeded = false;
        } else if (!needBasic && notesUnsynced) {
          effectiveSection = "releaseNotes";
        } else if (needBasic && !notesUnsynced) {
          effectiveSection = "basic";
        }
      }

      metaSyncingRef.current = true;
      setMetaSyncing(true);
      try {
        await withLoading("push-meta", async () => {
          const packageName = ucStore === "google" ? resolveGooglePackageName() : undefined;
          const appleId = ucStore === "apple" ? ucApp?.appleId || startAppId : undefined;
          const targetAppStoreVersionId =
            ucStore === "apple" ? startVersionId || filledMeta.appStoreVersionId : undefined;
          const syncPayload = {
            store: ucStore,
            section: effectiveSection,
            remote: remoteNeeded,
            hasPackageName: Boolean(packageName),
            hasAppleId: Boolean(appleId),
            appStoreVersionId: targetAppStoreVersionId,
            googleTrack: ucStore === "google" ? ucVersion?.track : undefined,
            releaseNotesLength: filledMeta.primary.releaseNotes?.length || 0
          };
          console.info("[metadata:sync] request", syncPayload);
          let result;
          try {
            result = await appApi?.saveMetadata({
              store: ucStore,
              data: filledMeta,
              packageName,
              appleId,
              appStoreVersionId: targetAppStoreVersionId,
              googleTrack: ucStore === "google" ? ucVersion?.track : undefined,
              googleVersionCodes: ucStore === "google" ? ucVersion?.versionCodes : undefined,
              remote: remoteNeeded,
              section: effectiveSection,
              accountId: accountOf(ucStore)
            });
          } catch (err) {
            console.error("[metadata:sync] exception", {
              ...syncPayload,
              reason: err instanceof Error ? err.message : String(err)
            });
            throw err;
          }
          if (!result) {
            console.error("[metadata:sync] no result", syncPayload);
            setStatusText(t("status.apiNotReadyForRemote"));
            return;
          }
          if (!remoteNeeded) {
            pushedOk = true;
            console.info("[metadata:sync] remote already in sync; skipped remote write", syncPayload);
            return;
          }
          const resultSummary = {
            store: ucStore,
            local: result.local,
            remote: result.remote,
            partial: result.partial,
            fallback: result.fallback,
            reason: result.reason,
            logs: result.logs
          };
          if (result.remote) {
            pushedOk = true;
            console.info("[metadata:sync] success", resultSummary);
          } else {
            console.warn("[metadata:sync] fallback", resultSummary);
          }
          const sameApp =
            activeBindingIdRef.current === startBindingId && (selectedAppsRef.current[ucStore] || "") === startAppId;
          const sameVersion = sameApp && selectedVersionIdsRef.current[ucStore] === startVersionId;
          const syncedMeta: MetadataState =
            effectiveSection !== "releaseNotes" ? { ...filledMeta, removedLocales: [] } : filledMeta;
          if (result?.remote && result.partial) {
            const partialMsg = t("status.metaPushedRemotePartial", {
              store: storeLabels[ucStore],
              reason: result.reason || "partial update"
            });
            if (!opts.requireComplete) openStoreError(partialMsg, ucStore);
            else setStatusTextState(partialMsg);
          } else if (result?.remote) {
            if (sameVersion) markLocaleLocalized(ucStore, syncedMeta.defaultLocale);
            if (ucStore === "google" && result.changesNotSentForReview) {
              setStatusText(t("uc.gpSavedNotSentForReview"), { level: "warning" });
            } else {
              setStatusText(t("status.metaPushedRemote", { store: storeLabels[ucStore] }), { level: "success" });
            }
            if (!effectiveSection && sameVersion) {
              const remoteSnap = updateTempSnapshot(syncedMeta, deployRef.current[ucStore]);
              remoteSnapshotsRef.current = { ...remoteSnapshotsRef.current, [ucStore]: remoteSnap };
              setRemoteSnapshots((current) => ({ ...current, [ucStore]: remoteSnap }));
            }
          } else if (result?.fallback) {
            openStoreError(
              result.reason || t("status.metaSavedLocalFallback", { reason: "remote push failed" }),
              ucStore
            );
          } else {
            setStatusText(t("status.metaSavedLocal", { store: storeLabels[ucStore] }));
          }

          if (result.remote && !result.partial) {
            if (sameVersion) {
              const previous = tempSnapshotsRef.current[ucStore];
              const nextBase =
                effectiveSection && previous.base
                  ? mergeSectionIntoBaseline(previous.base, syncedMeta, effectiveSection)
                  : syncedMeta;
              const snapshots: SyncBaseline = {
                ...updateTempSnapshot(nextBase, deployRef.current[ucStore]),
                base: nextBase
              };
              tempSnapshotsRef.current = { ...tempSnapshotsRef.current, [ucStore]: snapshots };
              setTempSnapshots((current) => ({ ...current, [ucStore]: snapshots }));
            } else if (sameApp && startVersionId) {
              const cached = versionDataCache.current[ucStore]?.[startVersionId];
              if (cached) {
                const nextBase =
                  effectiveSection && cached.temp.base
                    ? mergeSectionIntoBaseline(cached.temp.base, syncedMeta, effectiveSection)
                    : syncedMeta;
                const nextTemp: SyncBaseline = {
                  ...updateTempSnapshot(nextBase, cached.deploy),
                  base: nextBase
                };
                versionDataCache.current[ucStore][startVersionId] = {
                  ...cached,
                  temp: nextTemp,
                  remote: !effectiveSection ? updateTempSnapshot(syncedMeta, cached.deploy) : cached.remote
                };
              }
            }
          }

          if (result?.remote && !result.partial && effectiveSection !== "releaseNotes" && sameVersion) {
            setMetadata((current) => ({
              ...current,
              [ucStore]: {
                ...current[ucStore],
                removedLocales: [],
                ...(!effectiveSection ? { primaryBackup: { ...current[ucStore].primary } } : {})
              }
            }));
          }

          if (result?.remote && !result.partial && sameVersion) {
            const appIdentifier = resolveDraftAppId(ucStore, startAppId);
            if (startVersionId && appIdentifier) {
              const key = draftKey(ucStore, appIdentifier, startVersionId);
              const nextBaseline = tempSnapshotsRef.current[ucStore];
              const cleanedMeta = syncedMeta;
              const appleReleaseTypeStillDirty =
                ucStore === "apple" &&
                Boolean(nextBaseline.base) &&
                (cleanedMeta.releaseType || "") !== (nextBaseline.base?.releaseType || "");
              const stillDirty =
                appleReleaseTypeStillDirty ||
                hasUnsyncedSectionChanges(cleanedMeta, nextBaseline.base, nextBaseline.metadata, "basic") ||
                hasUnsyncedSectionChanges(cleanedMeta, nextBaseline.base, nextBaseline.metadata, "releaseNotes");
              if (!stillDirty) {
                savedDraftKeysRef.current.delete(key);
                delete lastSavedDraftJsonRef.current[key];
                if (appApi?.clearMetadataDraft) {
                  await appApi.clearMetadataDraft({ key });
                }
              } else if (appApi?.saveMetadataDraft) {
                const payload = extractMetadataDraft(cleanedMeta);
                lastSavedDraftJsonRef.current[key] = JSON.stringify(payload);
                savedDraftKeysRef.current.add(key);
                await appApi.saveMetadataDraft({ key, data: payload });
              }
            }
          }

          // 仅当用户在本次会话修改过审核联系信息（reviewDetailDirty === true）时才回写 ASC，
          // 杜绝拿载入时的旧快照覆盖团队成员期间在 ASC 网页端做的修改。
          if (
            ucStore === "apple" &&
            result.remote &&
            effectiveSection !== "releaseNotes" &&
            sameVersion &&
            deployRef.current.apple.reviewDetailDirty &&
            appApi?.saveAppStoreReviewDetail
          ) {
            const reviewDraft = deployRef.current.apple.reviewDetail;
            const targetVersionId = targetAppStoreVersionId || "";
            if (
              reviewDraft &&
              targetVersionId &&
              (reviewDraft.contactFirstName.trim() || reviewDraft.contactEmail.trim())
            ) {
              try {
                const reviewResult = await appApi.saveAppStoreReviewDetail({
                  appStoreVersionId: targetVersionId,
                  draft: reviewDraft,
                  existingId: deployRef.current.apple.reviewDetailId || undefined,
                  accountId: accountOf("apple")
                });
                if (reviewResult?.ok) {
                  if (selectedVersionIdsRef.current.apple === startVersionId) {
                    updateDeploy("apple", {
                      ...(reviewResult.data?.id ? { reviewDetailId: reviewResult.data.id } : {}),
                      reviewDetailDirty: false
                    });
                  }
                } else {
                  openStoreError(reviewResult?.reason || t("status.operationFailed"), "apple");
                }
              } catch (err) {
                console.warn("[metadata:sync] review detail save failed", err);
                openStoreError(err instanceof Error ? err.message : String(err), "apple");
              }
            } else if (selectedVersionIdsRef.current.apple === startVersionId) {
              updateDeploy("apple", { reviewDetailDirty: false });
            }
          }
          if (opts.requireComplete && result.remote && result.partial) {
            pushedOk = false;
            openStoreError(
              t("uc.submitBlockedPartial", {
                store: storeLabels[ucStore],
                reason: result.reason || "partial update"
              }),
              ucStore
            );
          }
        });
      } finally {
        metaSyncingRef.current = false;
        setMetaSyncing(false);
      }
      return pushedOk;
    },
    [
      accountOf,
      activeBindingIdRef,
      apps,
      deployRef,
      formatIssue,
      healSyncedLocales,
      loadedVersionIdRef,
      markLocaleLocalized,
      metadataRef,
      openStoreError,
      partialFetchRef,
      remoteSnapshotsRef,
      resolveDraftAppId,
      resolveGooglePackageName,
      selectedApps,
      selectedAppsRef,
      selectedVersionIdsRef,
      setConsoleUi,
      setMetadata,
      setRemoteSnapshots,
      setStatusText,
      setStatusTextState,
      setTempSnapshots,
      setUnifiedStep,
      t,
      tempSnapshotsRef,
      ucAppleFirstVersion,
      updateDeploy,
      versionDataCache,
      versions,
      versionsRef,
      withLoading,
      workspace
    ]
  );

  const ucSyncSection = useCallback(
    async (section: "basic" | "releaseNotes") => {
      let pushedAny = false;
      for (const store of ucPresentStores) {
        if (ucReadOnlyByStore[store]) continue;
        const baseline = tempSnapshotsRef.current[store];
        const reviewDirty = store === "apple" && section === "basic" && Boolean(deployRef.current.apple.reviewDetailDirty);
        if (
          !reviewDirty &&
          !hasUnsyncedSectionChanges(metadataRef.current[store], baseline.base, baseline.metadata, section)
        ) {
          continue;
        }
        pushedAny = true;
        const ok = await pushMetadataRemote(store, section);
        if (!ok) return;
      }
      if (!pushedAny) showUcToast(t("uc.syncNoChanges"));
    },
    [deployRef, metadataRef, pushMetadataRemote, showUcToast, t, tempSnapshotsRef, ucPresentStores, ucReadOnlyByStore]
  );

  const ucUnsyncedOf = (section: SyncSection) =>
    ucPresentStores.some(
      (store) =>
        !ucReadOnlyByStore[store] &&
        Boolean(loadedVersionIdRef.current[store]) &&
        ((store === "apple" && section === "basic" && Boolean(release.deploy.apple.reviewDetailDirty)) ||
          hasUnsyncedSectionChanges(
            metadata[store],
            tempSnapshots[store].base,
            tempSnapshots[store].metadata,
            section
          ))
    );
  const ucUnsyncedBasic = ucUnsyncedOf("basic");
  const ucUnsyncedNotes = ucUnsyncedOf("releaseNotes");
  const ucUnsyncedShotDrafts = ucPresentStores.some(
    (store) =>
      !ucReadOnlyByStore[store] &&
      (pendingRemoteDeletes[store].length > 0 || Object.keys(pendingRemoteOrders[store]).length > 0)
  );
  const ucUnsyncedAnyVersion = () =>
    ucUnsyncedBasic ||
    ucUnsyncedNotes ||
    ucUnsyncedShotDrafts ||
    ucPresentStores.some((store) =>
      Object.entries(versionDataCache.current[store] || {}).some(([versionId, entry]) => {
        if (versionId === loadedVersionIdRef.current[store]) return false;
        const version = versions[store].find((item) => item.id === versionId);
        if (version && !version.editable) return false;
        const hasCachedShotDrafts =
          store === "apple" &&
          ((entry.appleShotDeletes?.length || 0) > 0 || Object.keys(entry.appleShotOrders || {}).length > 0);
        return (
          hasCachedShotDrafts ||
          (["basic", "releaseNotes"] as SyncSection[]).some((section) =>
            hasUnsyncedSectionChanges(entry.metadata, entry.temp.base, entry.temp.metadata, section)
          )
        );
      })
    );

  return {
    metaSyncing,
    pushMetadataRemote,
    ucSyncSection,
    ucUnsyncedBasic,
    ucUnsyncedNotes,
    ucUnsyncedShotDrafts,
    ucUnsyncedAnyVersion
  };
}

export type MetadataSyncActions = ReturnType<typeof useMetadataSync>;
