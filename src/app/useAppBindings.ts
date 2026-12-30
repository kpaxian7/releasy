import { useCallback, useEffect, useRef, useState } from "react";
import { storeLabels } from "../constants";
import type { BindingSelection } from "../console/BindingPage";
import {
  bindingDisplay,
  bindingEnd,
  deleteBinding,
  loadBindings,
  migrateAppleBindings,
  newBindingId,
  pruneBindingsForRemovedAccount,
  saveBindings,
  stripAccountFromBindings,
  type AppBinding,
  type BindingEnd
} from "../console/bindings";
import { useT } from "../i18n";
import type { GoogleAccountNotice, GooglePublisherIssue, StoreApp, StoreAppListResult, StoreKind } from "../types";
import type { MetadataSyncActions } from "./useMetadataSync";
import type { ReleaseStoreState } from "./useReleaseStoreState";
import type { RemoteMetadataActions } from "./useRemoteMetadata";
import type { ShotsDraftStore } from "./useShotsDraftStore";
import type { StatusBridge } from "./useStatusBridge";
import type { StoreAccountsState } from "./useStoreAccounts";

const appApi = window.releasy;

// 与 electron/adapters/google.js 的 listGoogleApps 返回的 reason 对应
const GOOGLE_AUTH_REJECTED_PREFIX = "Google service account rejected: ";
const GOOGLE_NETWORK_FAILURE_RE =
  /timed out|etimedout|econnreset|econnrefused|enotfound|eai_again|socket|fetch failed|network|\btls\b/i;

interface UseAppBindingsDeps {
  accounts: StoreAccountsState;
  release: ReleaseStoreState;
  remote: RemoteMetadataActions;
  metadataSync: MetadataSyncActions;
  shotsDraft: ShotsDraftStore;
  status: StatusBridge;
}

/**
 * 应用绑定域（步骤 00-A）与应用级引导生命周期：
 * - 启动恢复缓存应用与绑定列表、窗口关闭未同步拦截；
 * - 绑定创建/进入/解绑/补绑配对、就地绑定商店凭据及 Apple 团队密钥轮换自动迁移；
 * - 绑定卡片图标/名称同步、后台 60s 刷新线上最新状态快照、进入绑定后的双端版本首轮加载。
 */
export function useAppBindings({
  accounts,
  release,
  remote,
  metadataSync,
  shotsDraft,
  status
}: UseAppBindingsDeps) {
  const t = useT();
  const {
    accounts: accountMap,
    activeAccountId,
    apps,
    setApps,
    selectedApps,
    setSelectedApps,
    setAppListMessages,
    setGoogleNotice,
    accountCacheReady,
    setAccountCacheReady,
    autoFetchedApps,
    bindingAppsFetchedRef,
    selectedAppsRef,
    activeAccountIdRef,
    refreshCredentialSummaries,
    restoreCachedApps,
    refreshAccounts
  } = accounts;

  const {
    workspace,
    setWorkspace,
    setUnifiedStep,
    setRailStore,
    bindings,
    setBindings,
    bindingsRef,
    activeBindingId,
    setActiveBindingId,
    activeBindingIdRef,
    activeBinding,
    ucDivergenceKeyRef,
    updateMetadata,
    updateDeploy,
    versions,
    ucVersionsReady,
    setUcVersionsReady,
    selectedVersionIdsRef,
    settledVersionIdRef,
    consoleBootLoading,
    googleSubmittedCodesRef,
    setAppleEncryptionDeclarations,
    setAppleEncryptionDeclarationsError,
    setPendingRemoteDeletes,
    setPendingRemoteOrders,
    appleBuildRefreshKey,
    versionDataCache,
    loadedVersionIdRef,
    resetStoreState,
    ucPresentStores
  } = release;

  const { refreshVersionsForStore, selectVersionForStore, selectAppForStore } = remote;
  const { ucUnsyncedBasic, ucUnsyncedNotes, ucUnsyncedShotDrafts, ucUnsyncedAnyVersion } = metadataSync;

  const { discardShotsQueue, migrateShotsQueue } = shotsDraft;
  const { withLoading, setStatusText, requestConfirm } = status;

  const confirmDiscardUnsynced = useCallback(
    () =>
      requestConfirm({
        title: t("uc.confirmLeaveTitle"),
        message: t("uc.confirmLeaveUnsynced"),
        confirmLabel: t("uc.confirmLeaveAction"),
        cancelLabel: t("uc.confirmKeepEditing"),
        danger: true
      }),
    [requestConfirm, t]
  );

  const [bindingFetching, setBindingFetching] = useState<StoreKind | null>(null);
  const [pairingBindingId, setPairingBindingId] = useState("");
  const [connectGuideStore, setConnectGuideStore] = useState<StoreKind | null>(null);
  const [replacingAppleKey, setReplacingAppleKey] = useState(false);
  const [ucBootedIds, setUcBootedIds] = useState<Record<string, boolean>>({});

  /** 补绑完成后的内容合并任务（按 bindingId 索引，用户后续点击进入该绑定工作台时执行） */
  const pendingSeedRef = useRef<Record<string, { from: StoreKind; to: StoreKind }>>({});
  const bindingsLoadedRef = useRef(false);
  const reconciledOrphanBindingsRef = useRef(false);
  const unifiedVersionsFetchedRef = useRef("");
  const bootStartedRef = useRef(false);
  const bindingStatusFetchedAtRef = useRef<Record<string, number>>({});
  const [accountsLoadedOk, setAccountsLoadedOk] = useState(false);
  const [bindingsLoaded, setBindingsLoaded] = useState(false);

  const unsyncedAnyVersionRef = useRef<() => boolean>(() => false);
  unsyncedAnyVersionRef.current = () => Boolean(activeBinding) && ucUnsyncedAnyVersion();

  // 编辑内容只在内存里:还有未同步的修改时拦下窗口卸载(关窗、重新加载、退出),由主进程弹确认
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!unsyncedAnyVersionRef.current()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  // 启动只跑一次
  useEffect(() => {
    if (bootStartedRef.current) return;
    bootStartedRef.current = true;
    async function boot() {
      if (appApi) {
        const workspaceInfo = await appApi.getWorkspace();
        setStatusText(
          workspaceInfo.encryptionAvailable ? t("status.ready") : t("status.encryptionUnavailable")
        );
        const accountIndex = await refreshAccounts();
        if (accountIndex) setAccountsLoadedOk(true);
        await refreshCredentialSummaries();
        const cachedApps = await appApi.loadCachedApps();
        if (accountIndex && restoreCachedApps(cachedApps, accountIndex.activeAccountId)) {
          setStatusText(t("status.cachedAppsReady"));
        }
      }
    }
    boot()
      .catch((error) => setStatusText(error.message))
      .finally(() => setAccountCacheReady(true));
  }, [refreshAccounts, refreshCredentialSummaries, restoreCachedApps, setAccountCacheReady, setStatusText, t]);

  useEffect(() => {
    if (bindingsLoadedRef.current) return;
    bindingsLoadedRef.current = true;
    void loadBindings().then((loaded) => {
      bindingsRef.current = loaded;
      setBindings(loaded);
      setBindingsLoaded(true);
    });
  }, [bindingsRef, setBindings]);

  // 启动自愈：若历史版本曾移除过商店账号而遗留了指向失效 accountId 的僵尸绑定，在账号索引与绑定列表均就绪后自动剥离/清理一次
  useEffect(() => {
    if (reconciledOrphanBindingsRef.current || !accountsLoadedOk || !bindingsLoaded) return;
    reconciledOrphanBindingsRef.current = true;
    void (async () => {
      let current = bindingsRef.current;
      let changed = false;
      for (const store of ["apple", "google"] as StoreKind[]) {
        const validIds = accountMap[store].map((item) => item.id);
        const pruned = await pruneBindingsForRemovedAccount(current, {
          store,
          removedAccountId: "__startup_reconcile__",
          remainingAccountIds: validIds
        });
        if (pruned.strippedEnds.length > 0) {
          changed = true;
          current = pruned.bindings;
          for (const { end } of pruned.strippedEnds) {
            discardShotsQueue(store, end.appId);
          }
        }
      }
      if (changed) {
        bindingsRef.current = current;
        setBindings(current);
      }
    })();
  }, [accountMap, accountsLoadedOk, bindingsLoaded, bindingsRef, discardShotsQueue, setBindings]);

  // 应用列表就绪后，用最新 name/icon 反向刷新绑定索引
  useEffect(() => {
    if (!bindings.length) return;
    const lookup: Record<StoreKind, Map<string, StoreApp>> = {
      apple: new Map(apps.apple.map((app) => [app.id, app])),
      google: new Map(apps.google.map((app) => [app.id, app]))
    };
    let changed = false;
    const next = bindings.map((binding) => {
      let updated = binding;
      (["apple", "google"] as StoreKind[]).forEach((store) => {
        const end = bindingEnd(binding, store);
        if (!end) return;
        const fresh = lookup[store].get(end.appId);
        if (!fresh) return;
        const nextIcon = fresh.appIconUrl || end.iconUrl;
        const nextName = fresh.name || end.name;
        if (nextIcon === end.iconUrl && nextName === end.name) return;
        changed = true;
        updated = { ...updated, [store]: { ...end, iconUrl: nextIcon, name: nextName } };
      });
      return updated;
    });
    if (changed) {
      setBindings(next);
      void saveBindings(next);
    }
  }, [apps.apple, apps.google, bindings, setBindings]);

  // 绑定页可见时后台刷新各绑定两端的「线上最新版本状态」快照(60s 节流)
  useEffect(() => {
    if (workspace !== "unified" || activeBindingId || !bindings.length || !appApi?.listVersions) return;
    const now = Date.now();
    const jobs: { bindingId: string; store: StoreKind; end: BindingEnd }[] = [];
    bindings.forEach((binding) => {
      (["apple", "google"] as StoreKind[]).forEach((store) => {
        const end = bindingEnd(binding, store);
        if (!end) return;
        const key = `${binding.id}:${store}:${end.appId}`;
        if (now - (bindingStatusFetchedAtRef.current[key] || 0) < 60_000) return;
        bindingStatusFetchedAtRef.current[key] = now;
        jobs.push({ bindingId: binding.id, store, end });
      });
    });
    if (!jobs.length) return;
    void Promise.all(
      jobs.map(async ({ bindingId, store, end }) => {
        try {
          const payload =
            store === "google"
              ? { store, selectedAppId: end.appId, packageName: end.appId, accountId: end.accountId || undefined }
              : {
                  store,
                  selectedAppId: end.appId,
                  appleId: end.appleId || end.appId,
                  accountId: end.accountId || undefined
                };
          const result = await appApi.listVersions(payload);
          if (!result.ok || !result.versions?.length) return null;
          let list = result.versions;
          if (store === "google") {
            const norm = (value: string) => String(value || "").trim().replace(/^v/i, "");
            list = list
              .slice()
              .sort((a, b) => norm(b.versionString).localeCompare(norm(a.versionString), undefined, { numeric: true }));
          }
          const latest = list[0];
          const state =
            store === "google" &&
            latest.state === "NOT_SENT_FOR_REVIEW" &&
            (latest.versionCodes || []).some((code) => googleSubmittedCodesRef.current.has(`${end.appId}:${code}`))
              ? "IN_REVIEW"
              : latest.state || "";
          return {
            bindingId,
            store,
            status: {
              version: String(latest.versionString || "").trim().replace(/^v/i, ""),
              state,
              checkedAt: new Date().toISOString()
            }
          };
        } catch {
          return null;
        }
      })
    ).then((updates) => {
      const valid = updates.filter((item): item is NonNullable<typeof item> => Boolean(item));
      if (!valid.length) return;
      let changed = false;
      const next = bindingsRef.current.map((binding) => {
        const mine = valid.filter((item) => item.bindingId === binding.id);
        if (!mine.length) return binding;
        const endStatus = { ...(binding.endStatus || {}) };
        let localChanged = false;
        mine.forEach((item) => {
          const prev = endStatus[item.store];
          if (prev && prev.version === item.status.version && prev.state === item.status.state) return;
          endStatus[item.store] = item.status;
          localChanged = true;
        });
        if (!localChanged) return binding;
        changed = true;
        return { ...binding, endStatus };
      });
      if (!changed) return;
      bindingsRef.current = next;
      setBindings(next);
      void saveBindings(next);
    });
  }, [activeBindingId, bindings, bindingsRef, googleSubmittedCodesRef, setBindings, workspace]);

  const formatAppListFailureReason = useCallback(
    (store: StoreKind, reason = "unknown error") => {
      if (store !== "google") return reason;
      if (
        /playdeveloperreporting\.googleapis\.com/i.test(reason) ||
        /Google Play Developer Reporting API/i.test(reason)
      ) {
        return t("status.googleReportingApiDisabled");
      }
      if (reason.startsWith(GOOGLE_AUTH_REJECTED_PREFIX)) {
        return t("status.googleAuthRejected", { reason: reason.slice(GOOGLE_AUTH_REJECTED_PREFIX.length) });
      }
      if (GOOGLE_NETWORK_FAILURE_RE.test(reason)) {
        return t("status.googleNetworkFailed", { reason: reason.replace(/^Google Play app search failed: /, "") });
      }
      return reason;
    },
    [t]
  );

  const googleImportErrorMessage = useCallback(
    (error: { code: string; message: string }) =>
      error.code === "GOOGLE_AUTH_FAILED"
        ? t("status.googleKeyNotSaved", { reason: formatAppListFailureReason("google", error.message) })
        : error.message,
    [formatAppListFailureReason, t]
  );

  const googleAccountNotice = useCallback(
    (result: Pick<StoreAppListResult, "ok" | "apps" | "reason" | "publisherIssue">): GoogleAccountNotice | null => {
      const issue = result.publisherIssue;
      const publisherMessages = !issue
        ? []
        : [
            issue.kind === "api-disabled"
              ? t("status.googlePublisherApiDisabled")
              : t("status.googlePublisherDenied", { reason: issue.reason })
          ];
      if (!result.ok) {
        return {
          kind: "list-failed",
          messages: [formatAppListFailureReason("google", result.reason), ...publisherMessages]
        };
      }
      if (result.apps.length === 0) {
        return { kind: "no-apps", messages: [t("status.googleNoApps"), ...publisherMessages] };
      }
      return publisherMessages.length > 0 ? { kind: "publisher", messages: publisherMessages } : null;
    },
    [formatAppListFailureReason, t]
  );

  const applyGoogleImportResult = useCallback(
    (result: {
      apps?: StoreApp[];
      listOk?: boolean;
      listReason?: string;
      publisherIssue?: GooglePublisherIssue;
    }) => {
      const nextApps = result.apps || [];
      const ok = result.listOk !== false;
      if (nextApps.length > 0) setApps((current) => ({ ...current, google: nextApps }));
      setGoogleNotice(
        googleAccountNotice({ ok, apps: nextApps, reason: result.listReason, publisherIssue: result.publisherIssue })
      );
      const message = !ok
        ? t("status.appListFailed", { reason: formatAppListFailureReason("google", result.listReason) })
        : nextApps.length === 0
          ? t("status.googleNoApps")
          : t("status.appListCount", { count: nextApps.length });
      setAppListMessages((current) => ({ ...current, google: message }));
      setStatusText(message);
    },
    [formatAppListFailureReason, googleAccountNotice, setAppListMessages, setApps, setGoogleNotice, setStatusText, t]
  );

  const fetchAppsForStore = useCallback(
    async (store: StoreKind) => {
      const accountId = activeAccountId[store];
      if (!accountId) return null;
      const loadingMessage = t("status.appListLoading");
      setAppListMessages((current) => ({ ...current, [store]: loadingMessage }));
      setStatusText(loadingMessage);
      console.info("[store:list-apps] request", { store, accountId });

      let result;
      try {
        result = await appApi?.listApps({ store, accountId });
        if (activeAccountIdRef.current[store] !== accountId) return null;
        if (!result) {
          const message = t("status.apiNotReadyForApps");
          setAppListMessages((current) => ({ ...current, [store]: message }));
          setStatusText(message);
          return null;
        }
      } catch (err) {
        if (activeAccountIdRef.current[store] !== accountId) return null;
        const reason = err instanceof Error ? err.message : String(err || "unknown error");
        console.error("[store:list-apps] failed", { store, reason });
        const message = t("status.appListFailed", { reason });
        if (!selectedAppsRef.current[store]) {
          setApps((current) => ({ ...current, [store]: [] }));
          setSelectedApps((current) => ({ ...current, [store]: "" }));
          updateMetadata(store, { selectedAppId: "" });
        }
        if (store === "google") setGoogleNotice(googleAccountNotice({ ok: false, apps: [], reason }));
        setAppListMessages((current) => ({ ...current, [store]: message }));
        setStatusText(message);
        return { ok: false, apps: [], reason };
      }

      if (!result.ok) {
        const reason = formatAppListFailureReason(store, result.reason || "unknown error");
        console.warn("[store:list-apps] returned failure", { store, reason });
        const message = t("status.appListFailed", { reason });
        if (store === "google") setGoogleNotice(googleAccountNotice(result));
        setAppListMessages((current) => ({ ...current, [store]: message }));
        setStatusText(message);
        return result;
      }

      if (store === "google") setGoogleNotice(googleAccountNotice(result));
      setApps((current) => ({ ...current, [store]: result.apps || [] }));
      const currentSelected = selectedAppsRef.current[store];
      const activeEnd = bindingsRef.current.find((item) => item.id === activeBindingIdRef.current)?.[store];
      const keepSelected =
        Boolean(currentSelected) &&
        ((result.apps || []).some((app) => app.id === currentSelected) || activeEnd?.appId === currentSelected);
      if (!keepSelected && currentSelected) {
        setSelectedApps((current) => ({ ...current, [store]: "" }));
        updateMetadata(store, { selectedAppId: "" });
        if (store === "apple") {
          appleBuildRefreshKey.current = "";
          updateDeploy("apple", { appleBuilds: [], appleBuildId: undefined });
          setAppleEncryptionDeclarations([]);
          setAppleEncryptionDeclarationsError(undefined);
        }
      }
      console.info("[store:list-apps] loaded", { store, count: result.apps.length });

      const message =
        result.apps.length === 0
          ? t(store === "google" ? "status.googleNoApps" : "status.appListNoApps")
          : t("status.appListCount", { count: result.apps.length });
      setAppListMessages((current) => ({ ...current, [store]: message }));
      setStatusText(message);
      return result;
    },
    [
      activeAccountId,
      activeAccountIdRef,
      activeBindingIdRef,
      appleBuildRefreshKey,
      bindingsRef,
      formatAppListFailureReason,
      googleAccountNotice,
      selectedAppsRef,
      setAppListMessages,
      setAppleEncryptionDeclarations,
      setAppleEncryptionDeclarationsError,
      setApps,
      setGoogleNotice,
      setSelectedApps,
      setStatusText,
      t,
      updateDeploy,
      updateMetadata
    ]
  );

  // 进入绑定页时为两列各自动拉一次应用列表
  useEffect(() => {
    if (workspace !== "unified" || !accountCacheReady) return;
    (["apple", "google"] as StoreKind[]).forEach((store) => {
      if (bindingAppsFetchedRef.current[store]) return;
      if (!activeAccountId[store]) return;
      bindingAppsFetchedRef.current[store] = true;
      autoFetchedApps.current[store] = true;
      if (apps[store].length > 0) return;
      setBindingFetching(store);
      void withLoading("fetch-apps", async () => {
        await fetchAppsForStore(store);
      }).finally(() => setBindingFetching(null));
    });
  }, [
    accountCacheReady,
    activeAccountId,
    apps,
    autoFetchedApps,
    bindingAppsFetchedRef,
    fetchAppsForStore,
    withLoading,
    workspace
  ]);

  useEffect(() => {
    if (!accountCacheReady || !appApi) return;
    for (const store of ["google", "apple"] as StoreKind[]) {
      if (autoFetchedApps.current[store]) continue;
      if (!activeAccountId[store]) continue;
      if (apps[store].length > 0) continue;
      autoFetchedApps.current[store] = true;
      const message = t("status.appListAutoLoading", { store: storeLabels[store] });
      setAppListMessages((current) => ({ ...current, [store]: message }));
      setStatusText(message);
      void fetchAppsForStore(store);
    }
  }, [
    accountCacheReady,
    accountMap,
    activeAccountId,
    apps,
    autoFetchedApps,
    fetchAppsForStore,
    setAppListMessages,
    setStatusText,
    t
  ]);

  // 统一工作台：进入绑定后，为绑定的两端各拉一次版本列表并进入自动选中的版本
  useEffect(() => {
    if (workspace !== "unified" || !activeBindingId) return;
    const binding = bindings.find((item) => item.id === activeBindingId);
    if (!binding) return;
    (["apple", "google"] as StoreKind[]).forEach((store) => {
      const end = bindingEnd(binding, store);
      if (!end) return;
      if (selectedApps[store] !== end.appId) return;
      const key = `${activeBindingId}:${store}:${end.appId}`;
      if (unifiedVersionsFetchedRef.current.includes(key)) return;
      unifiedVersionsFetchedRef.current += `|${key}`;
      const startBindingId = activeBindingId;
      void refreshVersionsForStore(store)
        .then((ok) => {
          if (activeBindingIdRef.current !== startBindingId || selectedAppsRef.current[store] !== end.appId) {
            return;
          }
          if (!ok) {
            unifiedVersionsFetchedRef.current = unifiedVersionsFetchedRef.current.split(`|${key}`).join("");
            return;
          }
          const versionId = settledVersionIdRef.current[store];
          if (versionId && loadedVersionIdRef.current[store] !== versionId) {
            void selectVersionForStore(versionId, store);
          }
        })
        .finally(() => {
          if (activeBindingIdRef.current !== startBindingId || selectedAppsRef.current[store] !== end.appId) {
            return;
          }
          setUcVersionsReady((current) => (current[store] ? current : { ...current, [store]: true }));
        });
    });
  }, [
    activeBindingId,
    activeBindingIdRef,
    bindings,
    loadedVersionIdRef,
    refreshVersionsForStore,
    selectVersionForStore,
    selectedApps,
    selectedAppsRef,
    setUcVersionsReady,
    settledVersionIdRef,
    workspace
  ]);

  // 绑定「首次加载完成」标记
  const ucBootLoading = Boolean(
    (activeBinding?.apple && consoleBootLoading.apple) || (activeBinding?.google && consoleBootLoading.google)
  );
  useEffect(() => {
    if (!activeBinding || ucBootedIds[activeBinding.id]) return;
    const versionsReady = ucVersionsReady.apple && ucVersionsReady.google;
    if (!ucBootLoading && versionsReady && ucPresentStores.length > 0) {
      setUcBootedIds((prev) => ({ ...prev, [activeBinding.id]: true }));
    }
  }, [activeBinding, ucBootLoading, ucBootedIds, ucPresentStores.length, ucVersionsReady]);
  const ucFirstBootPending = Boolean(activeBinding && !ucBootedIds[activeBinding.id]);

  const migrateBindingsToAppleKey = async (
    result: { accountId: string; replacedAccountIds: string[]; apps: StoreApp[] },
    knownAccountIds: string[]
  ): Promise<number | null> => {
    const target = {
      accountId: result.accountId,
      replacedAccountIds: result.replacedAccountIds,
      knownAccountIds,
      visibleAppIds: result.apps.map((app) => app.id)
    };
    const { bindings: next, migrated } = migrateAppleBindings(bindingsRef.current, target);
    if (migrated === 0 && result.replacedAccountIds.length === 0) return 0;
    setBindings((current) => migrateAppleBindings(current, target).bindings);
    if (!(await saveBindings(next))) return null;
    for (const accountId of result.replacedAccountIds) {
      await appApi?.removeAccount({ store: "apple", accountId });
    }
    return migrated;
  };

  const bindStoreAccountInline = async (
    store: StoreKind,
    fields?: { issuerId: string; keyId: string; p8FilePath: string }
  ): Promise<string | null> => {
    if (!appApi) return t("status.apiNotReadyDesktopRequired");
    try {
      if (store === "google") {
        const result = await appApi.importCredentialFile({
          store: "google",
          key: "service-account",
          title: t("dialog.pickGoogleJson"),
          filters: [{ name: "JSON", extensions: ["json"] }]
        });
        if (!result) return null;
        if ("error" in result) return googleImportErrorMessage(result.error);
        resetStoreState("google");
        bindingAppsFetchedRef.current.google = true;
        autoFetchedApps.current.google = true;
        await refreshAccounts();
        await refreshCredentialSummaries();
        applyGoogleImportResult(result);
        return null;
      }
      const result = await appApi.bindAppleCredentials({
        issuerId: fields?.issuerId || "",
        keyId: fields?.keyId || "",
        p8FilePath: fields?.p8FilePath || undefined
      });
      if (!result) return null;
      if ("error" in result) return result.error.message;
      resetStoreState("apple");
      bindingAppsFetchedRef.current.apple = true;
      autoFetchedApps.current.apple = true;
      const index = await refreshAccounts();
      await refreshCredentialSummaries();
      setApps((current) => ({ ...current, apple: result.apps }));
      const migrated = await migrateBindingsToAppleKey(
        result,
        (index?.accounts.apple || []).map((item) => item.id)
      );
      if (migrated === null) return t("binding.replaceKeySaveFailed");
      if (result.replacedAccountIds.length > 0) {
        await refreshAccounts();
        await refreshCredentialSummaries();
      }
      setReplacingAppleKey(false);
      const message =
        result.apps.length === 0
          ? t("status.appleBoundNoMatch")
          : t("status.appleBoundCount", { count: result.apps.length });
      setAppListMessages((current) => ({ ...current, apple: message }));
      setStatusText(migrated > 0 ? t("status.appleKeyReplaced", { count: migrated }) : message, { level: "success" });
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : String(err || t("status.operationFailed"));
    }
  };

  const handleRemoveAccount = useCallback(
    async (store: StoreKind, accountId: string) => {
      if (!appApi) return;
      const storeName = storeLabels[store];
      const previewRemainingIds = accountMap[store].map((item) => item.id).filter((id) => id !== accountId);
      const preview = stripAccountFromBindings(bindingsRef.current, {
        store,
        removedAccountId: accountId,
        remainingAccountIds: previewRemainingIds
      });
      const previewAffectedCount = preview.removedCount + preview.unpairedCount;
      const confirmed = await requestConfirm({
        title: t("accounts.removeConfirmTitle", { store: storeName }),
        message:
          previewAffectedCount > 0
            ? t("accounts.removeConfirmWithBindings", { store: storeName, count: previewAffectedCount })
            : t("accounts.removeConfirm", { store: storeName }),
        confirmLabel: t("accounts.removeConfirmAction"),
        cancelLabel: t("common.cancel"),
        danger: true
      });
      if (!confirmed) return;
      const inBinding = Boolean(activeBindingIdRef.current);
      if (inBinding && unsyncedAnyVersionRef.current() && !(await confirmDiscardUnsynced())) return;
      const result = await appApi.removeAccount({ store, accountId });
      if (!result?.ok) {
        setStatusText(t("accounts.removeFailed", { reason: result?.reason || t("status.operationFailed") }));
        return;
      }
      const wasActive = activeAccountId[store] === accountId;
      const nextAccounts = await refreshAccounts();
      await refreshCredentialSummaries();

      const remainingIds = (nextAccounts?.accounts[store] || []).map((item) => item.id);
      if (store === "apple") {
        // 双端绑定因移除 Apple 降级为 Google 单端前，将尚未同步到 Google 的待传截图从 apple 主队列迁回 google 队列
        const remainingSet = new Set(remainingIds);
        for (const binding of bindingsRef.current) {
          const appleEnd = binding.apple;
          const googleEnd = binding.google;
          if (!appleEnd || !googleEnd) continue;
          const strippingApple =
            appleEnd.accountId === accountId ||
            (appleEnd.accountId ? !remainingSet.has(appleEnd.accountId) : remainingSet.size === 0);
          if (strippingApple) {
            await migrateShotsQueue("apple", appleEnd.appId, "google", googleEnd.appId, {
              pendingOnlyForStore: "google"
            });
          }
        }
      }
      const pruned = await pruneBindingsForRemovedAccount(bindingsRef.current, {
        store,
        removedAccountId: accountId,
        remainingAccountIds: remainingIds
      });
      if (pruned.strippedEnds.length > 0) {
        for (const { bindingId, end } of pruned.strippedEnds) {
          delete pendingSeedRef.current[bindingId];
          discardShotsQueue(store, end.appId);
          for (const key of Object.keys(bindingStatusFetchedAtRef.current)) {
            if (key.startsWith(`${bindingId}:${store}:`)) {
              delete bindingStatusFetchedAtRef.current[key];
            }
          }
        }
        const affectedIds = new Set(pruned.strippedEnds.map((item) => item.bindingId));
        setUcBootedIds((prev) => {
          if (!Object.keys(prev).some((id) => affectedIds.has(id))) return prev;
          const next = { ...prev };
          affectedIds.forEach((id) => delete next[id]);
          return next;
        });
        setPairingBindingId((prev) => (prev && affectedIds.has(prev) ? "" : prev));
        unifiedVersionsFetchedRef.current = "";
        bindingsRef.current = pruned.bindings;
        setBindings(pruned.bindings);
      }

      if (inBinding) setActiveBindingId("");
      if (store === "apple" && remainingIds.length === 0) {
        setReplacingAppleKey(false);
      }
      if (wasActive || remainingIds.length === 0) {
        bindingAppsFetchedRef.current[store] = false;
        resetStoreState(store);
      }

      const cleanedCount = pruned.removedCount + pruned.unpairedCount;
      setStatusText(
        cleanedCount > 0
          ? t("accounts.removedWithBindings", { store: storeName, count: cleanedCount })
          : t("accounts.removed", { store: storeName }),
        { level: "success" }
      );
    },
    [
      accountMap,
      activeAccountId,
      activeBindingIdRef,
      bindingAppsFetchedRef,
      bindingsRef,
      confirmDiscardUnsynced,
      discardShotsQueue,
      migrateShotsQueue,
      refreshAccounts,
      refreshCredentialSummaries,
      requestConfirm,
      resetStoreState,
      setActiveBindingId,
      setBindings,
      setStatusText,
      t
    ]
  );

  const bindingEndFromApp = (store: StoreKind, app: StoreApp): BindingEnd => ({
    accountId: activeAccountId[store] || "",
    appId: app.id,
    identifier: (store === "apple" ? app.bundleId : app.packageName) || app.id,
    name: app.name,
    iconUrl: app.appIconUrl,
    ...(store === "apple" ? { appleId: app.appleId } : {})
  });

  const enterBinding = (binding: AppBinding) => {
    activeBindingIdRef.current = binding.id;
    setActiveBindingId(binding.id);
    setUnifiedStep(1);
    setRailStore(binding.apple ? "apple" : "google");
    setUcVersionsReady({ apple: !binding.apple, google: !binding.google });
    if (binding.google) updateDeploy("google", { track: "production" });
    unifiedVersionsFetchedRef.current = "";
    (["apple", "google"] as StoreKind[]).forEach((store) => {
      const end = bindingEnd(binding, store);
      if (end) selectAppForStore(store, end.appId, { iconUrl: end.iconUrl });
    });
  };

  const handleCreateBinding = (selection: BindingSelection, options?: { enter?: boolean }): AppBinding | null => {
    if (!selection.apple && !selection.google) return null;
    const now = new Date().toISOString();
    const binding: AppBinding = {
      id: newBindingId(),
      ...(selection.apple ? { apple: bindingEndFromApp("apple", selection.apple) } : {}),
      ...(selection.google ? { google: bindingEndFromApp("google", selection.google) } : {}),
      createdAt: now,
      updatedAt: now
    };
    const next = [...bindings, binding];
    setBindings(next);
    void saveBindings(next);
    setStatusText(t("binding.created", { name: bindingDisplay(binding).name || t("common.unnamedApp") }), {
      level: "success"
    });
    if (options?.enter === true) enterBinding(binding);
    return binding;
  };

  const handleDeleteBinding = (binding: AppBinding) => {
    delete pendingSeedRef.current[binding.id];
    (["apple", "google"] as StoreKind[]).forEach((store) => {
      const end = bindingEnd(binding, store);
      if (!end) return;
      versionDataCache.current[store] = {};
      loadedVersionIdRef.current[store] = "";
      discardShotsQueue(store, end.appId);
    });
    const latest = bindingsRef.current;
    setBindings((current) => current.filter((item) => item.id !== binding.id));
    if (activeBindingIdRef.current === binding.id) setActiveBindingId("");
    void deleteBinding(latest, binding.id).then(() => {
      setStatusText(t("binding.deleted", { name: bindingDisplay(binding).name || t("common.unnamedApp") }));
    });
  };

  const handleCompletePairing = (
    store: StoreKind,
    app: StoreApp,
    options?: { enter?: boolean }
  ): AppBinding | null => {
    const binding = bindings.find((item) => item.id === pairingBindingId);
    if (!binding || bindingEnd(binding, store)) return null;
    if (store === "apple" && binding.google?.appId) {
      void migrateShotsQueue("google", binding.google.appId, "apple", app.id);
    }
    const updated: AppBinding = {
      ...binding,
      [store]: bindingEndFromApp(store, app),
      updatedAt: new Date().toISOString()
    };
    const next = bindings.map((item) => (item.id === binding.id ? updated : item));
    setBindings(next);
    void saveBindings(next);
    pendingSeedRef.current = {
      ...pendingSeedRef.current,
      [binding.id]: {
        from: store === "apple" ? "google" : "apple",
        to: store
      }
    };
    setPairingBindingId("");
    setStatusText(t("binding.paired", { name: bindingDisplay(updated).name || t("common.unnamedApp") }), {
      level: "success"
    });
    if (options?.enter === true) enterBinding(updated);
    return updated;
  };

  const handleRailSelectVersion = (store: StoreKind, versionId: string) => {
    setWorkspace("unified");
    const alreadyLoaded =
      selectedVersionIdsRef.current[store] === versionId && loadedVersionIdRef.current[store] === versionId;
    if (!alreadyLoaded) void selectVersionForStore(versionId, store);
    const version = versions[store].find((item) => item.id === versionId);
    if (activeBinding && version?.editable) {
      const tag = `v${String(version.versionString || "").replace(/^v/i, "")}`;
      if (activeBinding.lastEditedVersion !== tag) {
        const next = bindings.map((item) =>
          item.id === activeBinding.id
            ? { ...item, lastEditedVersion: tag, updatedAt: new Date().toISOString() }
            : item
        );
        setBindings(next);
        void saveBindings(next);
      }
    }
  };

  const reloadReleaseDetail = async (store: StoreKind) => {
    const ok = await refreshVersionsForStore(store);
    if (!ok) return;
    const versionId = settledVersionIdRef.current[store];
    if (!versionId) return;
    const prevCached = versionDataCache.current[store]?.[versionId];
    const prevLoaded = loadedVersionIdRef.current[store];
    if (versionDataCache.current[store]) delete versionDataCache.current[store][versionId];
    loadedVersionIdRef.current[store] = "";
    ucDivergenceKeyRef.current = "";
    await selectVersionForStore(versionId, store);
    if (
      loadedVersionIdRef.current[store] !== versionId &&
      selectedVersionIdsRef.current[store] === versionId &&
      prevCached
    ) {
      versionDataCache.current[store][versionId] = prevCached;
      loadedVersionIdRef.current[store] = prevLoaded;
    }
  };

  const handleRefreshReleases = async () => {
    if (!activeBinding) return;
    if ((ucUnsyncedBasic || ucUnsyncedNotes || ucUnsyncedShotDrafts) && !(await confirmDiscardUnsynced())) return;
    const stores = (["apple", "google"] as StoreKind[]).filter((store) => bindingEnd(activeBinding, store));
    setPendingRemoteDeletes((current) => ({
      ...current,
      ...Object.fromEntries(stores.map((store) => [store, []]))
    }));
    setPendingRemoteOrders((current) => ({
      ...current,
      ...Object.fromEntries(stores.map((store) => [store, {}]))
    }));
    void withLoading("fetch-versions", async () => {
      await Promise.all(stores.map((store) => reloadReleaseDetail(store)));
    });
  };

  const storeConsoleUrl = useCallback(
    (store: StoreKind) => {
      if (store === "apple") {
        const appleId = apps.apple.find((item) => item.id === selectedApps.apple)?.appleId || selectedApps.apple;
        return appleId
          ? `https://appstoreconnect.apple.com/apps/${appleId}/distribution/info`
          : "https://appstoreconnect.apple.com/";
      }
      const packageName =
        apps.google.find((item) => item.id === selectedApps.google)?.packageName || selectedApps.google;
      return packageName
        ? `https://play.google.com/apps/publish/?package=${encodeURIComponent(packageName)}`
        : "https://play.google.com/console";
    },
    [apps, selectedApps]
  );

  const refreshAppsForBindingPage = (store: StoreKind) => {
    setBindingFetching(store);
    void withLoading("fetch-apps", async () => {
      await fetchAppsForStore(store);
    }).finally(() => setBindingFetching(null));
  };

  return {
    bindingFetching,
    pairingBindingId,
    setPairingBindingId,
    connectGuideStore,
    setConnectGuideStore,
    replacingAppleKey,
    setReplacingAppleKey,
    ucFirstBootPending,
    pendingSeedRef,
    bindStoreAccountInline,
    confirmDiscardUnsynced,
    handleRemoveAccount,
    enterBinding,
    handleCreateBinding,
    handleDeleteBinding,
    handleCompletePairing,
    handleRailSelectVersion,
    handleRefreshReleases,
    refreshAppsForBindingPage,
    storeConsoleUrl
  };
}

export type AppBindingsActions = ReturnType<typeof useAppBindings>;
