import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { defaultDeploy, defaultMetadata, defaultReviewDetail } from "../constants";
import { bindingModeOfBinding, type AppBinding, type ConsoleUiState } from "../console/bindings";
import { buildChecklist, type PendingShotStats } from "../console/checklist";
import { buildShotStoreContext, shotPendingStores } from "../console/shots";
import type { BindingMode, MetadataPair } from "../console/unified";
import type { UnifiedStep } from "../console/Workbench";
import { useI18n } from "../i18n";
import type {
  AppleEncryptionDeclaration,
  DeployState,
  LocalShot,
  LocalUploadEntry,
  MetadataState,
  RemoteAsset,
  StoreKind,
  StoreVersion,
  WorkspaceKind
} from "../types";
import type { StoreAccountsState } from "./useStoreAccounts";

type ReleasyApi = NonNullable<Window["releasy"]>;

export type SyncBaseline = { metadata: string; deploy: string; base?: MetadataState };

export interface VersionCacheEntry {
  metadata: MetadataState;
  deploy: DeployState;
  temp: SyncBaseline;
  remote: { metadata: string; deploy: string };
  /** Apple 截图挂在版本上：版本切换时一并隔离/恢复未同步的删排草稿 */
  appleShotDeletes?: RemoteAsset[];
  appleShotOrders?: Record<string, RemoteAsset[]>;
}

export const APPLE_PROCESSING_CHECK_INTERVAL_SECONDS = 30;
export const APPLE_PROCESSING_MAX_CHECKS = 4;

interface UseReleaseStoreStateDeps {
  accounts: StoreAccountsState;
  localShots: Record<StoreKind, LocalShot[]>;
}

/**
 * 统一发布工作台核心状态容器与派生视图选择器：
 * 持有跨业务域共享的绑定列表、元数据、部署态、版本列表、每版本内存缓存及全部同步镜像 ref，
 * 并保证 metadataRef / deployRef / pendingRemoteDeletesRef / pendingRemoteOrdersRef 在写入时同步对齐。
 */
export function useReleaseStoreState({ accounts, localShots }: UseReleaseStoreStateDeps) {
  const { language: uiLanguage } = useI18n();
  const {
    apps,
    setApps,
    selectedApps,
    setSelectedApps,
    setAppListMessages,
    setGoogleNotice,
    autoFetchedApps,
    selectedAppsRef,
    activeAccountIdRef
  } = accounts;

  const [workspace, setWorkspace] = useState<WorkspaceKind>("unified");
  const [unifiedStep, setUnifiedStep] = useState<UnifiedStep>(1);
  const [railStore, setRailStore] = useState<StoreKind>("apple");

  const [bindings, setBindings] = useState<AppBinding[]>([]);
  const [activeBindingId, setActiveBindingId] = useState("");
  const activeBindingIdRef = useRef("");
  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;

  const [consoleUi, setConsoleUi] = useState<ConsoleUiState | null>(null);
  const consoleUiRef = useRef<ConsoleUiState | null>(null);
  consoleUiRef.current = consoleUi;
  // 已做过双端差异检测的「绑定 + 两端已载入版本」组合,每个组合只自动分端一次
  const ucDivergenceKeyRef = useRef("");

  const [metadata, setMetadataState] = useState<Record<StoreKind, MetadataState>>({
    google: defaultMetadata,
    apple: { ...defaultMetadata, category: "Utilities" }
  });
  const [deploy, setDeployState] = useState<Record<StoreKind, DeployState>>({
    google: defaultDeploy,
    apple: { ...defaultDeploy, track: "app-store-review", rollout: 5 }
  });
  const metadataRef = useRef(metadata);
  const deployRef = useRef(deploy);
  metadataRef.current = metadata;
  deployRef.current = deploy;

  const setMetadata = useCallback((updater: SetStateAction<Record<StoreKind, MetadataState>>) => {
    const next = typeof updater === "function" ? updater(metadataRef.current) : updater;
    metadataRef.current = next;
    setMetadataState(next);
  }, []);

  const setDeploy = useCallback((updater: SetStateAction<Record<StoreKind, DeployState>>) => {
    const next = typeof updater === "function" ? updater(deployRef.current) : updater;
    deployRef.current = next;
    setDeployState(next);
  }, []);

  const [versions, setVersions] = useState<Record<StoreKind, StoreVersion[]>>({ google: [], apple: [] });
  const versionsRef = useRef(versions);
  useEffect(() => {
    versionsRef.current = versions;
  }, [versions]);

  // 本会话内「刚通过本应用提交到 GP」的 versionCode，用于把尚未送审兜底纠正为 IN_REVIEW（审核中）
  const googleSubmittedCodesRef = useRef<Set<string>>(new Set());
  const [selectedVersionIds, setSelectedVersionIds] = useState<Record<StoreKind, string>>({ google: "", apple: "" });
  const [versionsLoading, setVersionsLoading] = useState<Record<StoreKind, boolean>>({ google: false, apple: false });
  const [versionsError, setVersionsError] = useState<Record<StoreKind, string>>({ google: "", apple: "" });
  const [ucVersionsReady, setUcVersionsReady] = useState<Record<StoreKind, boolean>>({
    apple: true,
    google: true
  });
  const [consoleBootLoading, setConsoleBootLoading] = useState<Record<StoreKind, boolean>>({
    google: false,
    apple: false
  });
  const [remoteAssetsLoading, setRemoteAssetsLoading] = useState<Record<StoreKind, boolean>>({
    google: false,
    apple: false
  });

  const [localUploads, setLocalUploads] = useState<Record<StoreKind, LocalUploadEntry | null>>({
    apple: null,
    google: null
  });

  const [pendingRemoteDeletes, setPendingRemoteDeletesState] = useState<Record<StoreKind, RemoteAsset[]>>({
    google: [],
    apple: []
  });
  const pendingRemoteDeletesRef = useRef(pendingRemoteDeletes);
  pendingRemoteDeletesRef.current = pendingRemoteDeletes;
  const setPendingRemoteDeletes = useCallback((updater: SetStateAction<Record<StoreKind, RemoteAsset[]>>) => {
    const next = typeof updater === "function" ? updater(pendingRemoteDeletesRef.current) : updater;
    pendingRemoteDeletesRef.current = next;
    setPendingRemoteDeletesState(next);
  }, []);

  const [pendingRemoteOrders, setPendingRemoteOrdersState] = useState<
    Record<StoreKind, Record<string, RemoteAsset[]>>
  >({ google: {}, apple: {} });
  const pendingRemoteOrdersRef = useRef(pendingRemoteOrders);
  pendingRemoteOrdersRef.current = pendingRemoteOrders;
  const setPendingRemoteOrders = useCallback(
    (updater: SetStateAction<Record<StoreKind, Record<string, RemoteAsset[]>>>) => {
      const next = typeof updater === "function" ? updater(pendingRemoteOrdersRef.current) : updater;
      pendingRemoteOrdersRef.current = next;
      setPendingRemoteOrdersState(next);
    },
    []
  );

  const [googleFirstSubmission, setGoogleFirstSubmission] = useState(false);
  const [appleEncryptionDeclarations, setAppleEncryptionDeclarations] = useState<AppleEncryptionDeclaration[]>([]);
  const [appleEncryptionDeclarationsLoading, setAppleEncryptionDeclarationsLoading] = useState(false);
  const [appleEncryptionDeclarationsError, setAppleEncryptionDeclarationsError] = useState<string | undefined>(
    undefined
  );

  const [appleProcessingMonitor, setAppleProcessingMonitor] = useState({
    active: false,
    checksDone: 0,
    checking: false
  });
  const appleProcessingSecondsRemaining = useRef(0);
  const remoteAssetRefreshKeys = useRef<Record<StoreKind, string>>({ google: "", apple: "" });
  const appleBuildRefreshKey = useRef("");

  const [tempSnapshots, setTempSnapshots] = useState<Record<StoreKind, SyncBaseline>>({
    google: { metadata: "", deploy: "" },
    apple: { metadata: "", deploy: "" }
  });
  const [remoteSnapshots, setRemoteSnapshots] = useState<Record<StoreKind, { metadata: string; deploy: string }>>({
    google: { metadata: "", deploy: "" },
    apple: { metadata: "", deploy: "" }
  });

  const tempSnapshotsRef = useRef(tempSnapshots);
  const remoteSnapshotsRef = useRef(remoteSnapshots);
  const selectedVersionIdsRef = useRef(selectedVersionIds);
  const settledVersionIdRef = useRef<Record<StoreKind, string>>(selectedVersionIds);
  useEffect(() => {
    tempSnapshotsRef.current = tempSnapshots;
  }, [tempSnapshots]);
  useEffect(() => {
    remoteSnapshotsRef.current = remoteSnapshots;
  }, [remoteSnapshots]);
  useEffect(() => {
    selectedVersionIdsRef.current = selectedVersionIds;
  }, [selectedVersionIds]);

  const versionDataCache = useRef<Record<StoreKind, Record<string, VersionCacheEntry>>>({
    google: {},
    apple: {}
  });
  const cacheVersionState = useCallback((store: StoreKind, versionId: string) => {
    const id = String(versionId || "").trim();
    if (!id) return;
    versionDataCache.current[store][id] = {
      metadata: metadataRef.current[store],
      deploy: deployRef.current[store],
      temp: tempSnapshotsRef.current[store],
      remote: remoteSnapshotsRef.current[store],
      ...(store === "apple"
        ? {
            appleShotDeletes: pendingRemoteDeletesRef.current.apple,
            appleShotOrders: pendingRemoteOrdersRef.current.apple
          }
        : null)
    };
  }, []);

  const loadedVersionIdRef = useRef<Record<StoreKind, string>>({ google: "", apple: "" });
  const inflightMetaRef = useRef<
    Record<string, Promise<Awaited<ReturnType<ReleasyApi["fetchRemoteMetadata"]>> | null>>
  >({});
  const partialFetchRef = useRef<Record<string, string[]>>({});

  /**
   * 工作台里某端调用商店 API 用的账号:以当前绑定该端建立时的账号为准,没有再用全局激活账号。
   */
  const accountOf = useCallback(
    (store: StoreKind): string | undefined => {
      const binding = bindingsRef.current.find((item) => item.id === activeBindingIdRef.current);
      const boundEnd = binding?.[store];
      if (boundEnd) {
        return boundEnd.accountId || undefined;
      }
      return activeAccountIdRef.current[store] || undefined;
    },
    [activeAccountIdRef]
  );

  const activeBinding = useMemo(
    () => bindings.find((item) => item.id === activeBindingId) || null,
    [activeBindingId, bindings]
  );

  const resolveGooglePackageName = useCallback((): string => {
    const curBinding = bindingsRef.current.find((item) => item.id === activeBindingIdRef.current);
    const curAppId = selectedAppsRef.current.google || selectedApps.google;
    return (
      curBinding?.google?.identifier ||
      curBinding?.google?.appId ||
      apps.google.find((item) => item.id === curAppId)?.packageName ||
      curAppId ||
      ""
    );
  }, [apps.google, selectedApps.google, selectedAppsRef]);

  const updateMetadata = useCallback(
    (store: StoreKind, patch: Partial<MetadataState>) => {
      setMetadata((current) => ({ ...current, [store]: { ...current[store], ...patch } }));
    },
    [setMetadata]
  );

  const markLocaleLocalized = useCallback(
    (store: StoreKind, locale: string) => {
      if (!locale) return;
      setMetadata((current) => {
        const languages = current[store].availableLanguages || [];
        if (languages.includes(locale)) return current;
        return {
          ...current,
          [store]: {
            ...current[store],
            availableLanguages: [...languages, locale]
          }
        };
      });
    },
    [setMetadata]
  );

  const updateDeploy = useCallback(
    (store: StoreKind, patch: Partial<DeployState>) => {
      setDeploy((current) => ({ ...current, [store]: { ...current[store], ...patch } }));
    },
    [setDeploy]
  );

  const startAppleProcessingMonitor = useCallback(() => {
    appleProcessingSecondsRemaining.current = APPLE_PROCESSING_CHECK_INTERVAL_SECONDS;
    console.info("[appstore:processing-monitor] start", {
      intervalSeconds: APPLE_PROCESSING_CHECK_INTERVAL_SECONDS,
      maxChecks: APPLE_PROCESSING_MAX_CHECKS
    });
    setAppleProcessingMonitor({
      active: true,
      checksDone: 0,
      checking: false
    });
  }, []);

  const stopAppleProcessingMonitor = useCallback(() => {
    appleProcessingSecondsRemaining.current = 0;
    console.info("[appstore:processing-monitor] stop");
    setAppleProcessingMonitor({
      active: false,
      checksDone: 0,
      checking: false
    });
  }, []);

  // 换绑定：线上截图「待删除/顺序调整」草稿、本地上传条目与 Apple 轮询监视器一并作废（不跨绑定）
  useEffect(() => {
    activeBindingIdRef.current = activeBindingId;
    setPendingRemoteDeletes({ google: [], apple: [] });
    setPendingRemoteOrders({ google: {}, apple: {} });
    setLocalUploads({ apple: null, google: null });
    stopAppleProcessingMonitor();
  }, [activeBindingId, setPendingRemoteDeletes, setPendingRemoteOrders, stopAppleProcessingMonitor]);

  /**
   * 进入另一个版本(或另一个应用)时清掉「版本级」的构建/提交状态；应用级偏好与 GP bundle 列表保留。
   */
  const resetVersionDeploy = useCallback(
    (store: StoreKind) => {
      const resetPatch: Partial<DeployState> = {
        artifactPath: "",
        artifactSize: undefined,
        artifactModifiedAt: undefined,
        status: "idle",
        appleBuildId: undefined,
        appleBuildVersion: undefined,
        appleBuildProcessingState: undefined,
        appleBuilds: [],
        appleSubmissionId: undefined,
        appleUploadStartedAt: undefined,
        appleLatestBuildId: undefined,
        googleVersionCode: undefined,
        encryptionAlgorithm: defaultDeploy.encryptionAlgorithm,
        usesNonExemptEncryption: defaultDeploy.usesNonExemptEncryption,
        appEncryptionDeclarationId: "",
        reviewDetail: { ...defaultReviewDetail },
        reviewDetailId: undefined,
        logs: []
      };
      setDeploy((current) => ({
        ...current,
        [store]: {
          ...current[store],
          ...resetPatch
        }
      }));
      if (store === "apple") {
        appleBuildRefreshKey.current = "";
        stopAppleProcessingMonitor();
        setPendingRemoteDeletes((current) => ({ ...current, apple: [] }));
        setPendingRemoteOrders((current) => ({ ...current, apple: {} }));
      }
    },
    [setDeploy, setPendingRemoteDeletes, setPendingRemoteOrders, stopAppleProcessingMonitor]
  );

  const resetStoreState = useCallback(
    (store: StoreKind) => {
      selectedAppsRef.current = { ...selectedAppsRef.current, [store]: "" };
      versionsRef.current = { ...versionsRef.current, [store]: [] };
      selectedVersionIdsRef.current = { ...selectedVersionIdsRef.current, [store]: "" };
      settledVersionIdRef.current = { ...settledVersionIdRef.current, [store]: "" };
      tempSnapshotsRef.current = { ...tempSnapshotsRef.current, [store]: { metadata: "", deploy: "" } };
      remoteSnapshotsRef.current = { ...remoteSnapshotsRef.current, [store]: { metadata: "", deploy: "" } };
      for (const key of Object.keys(partialFetchRef.current)) {
        if (key.startsWith(`${store}:`)) delete partialFetchRef.current[key];
      }
      setApps((current) => ({ ...current, [store]: [] }));
      setSelectedApps((current) => ({ ...current, [store]: "" }));
      setAppListMessages((current) => ({ ...current, [store]: "" }));
      if (store === "google") {
        setGoogleNotice(null);
        setGoogleFirstSubmission(false);
      }
      setVersions((current) => ({ ...current, [store]: [] }));
      setVersionsError((current) => (current[store] ? { ...current, [store]: "" } : current));
      setSelectedVersionIds((current) => ({ ...current, [store]: "" }));
      setTempSnapshots((current) => ({ ...current, [store]: { metadata: "", deploy: "" } }));
      setRemoteSnapshots((current) => ({ ...current, [store]: { metadata: "", deploy: "" } }));
      setConsoleBootLoading((current) => ({ ...current, [store]: false }));
      setRemoteAssetsLoading((current) => ({ ...current, [store]: false }));
      setMetadata((current) => ({
        ...current,
        [store]: {
          ...defaultMetadata,
          ...(store === "apple" ? { category: "Utilities" } : null)
        }
      }));
      setDeploy((current) => ({
        ...current,
        [store]:
          store === "apple"
            ? { ...defaultDeploy, track: "app-store-review", rollout: 5 }
            : { ...defaultDeploy }
      }));
      if (store === "apple") {
        appleBuildRefreshKey.current = "";
        setAppleEncryptionDeclarations([]);
        setAppleEncryptionDeclarationsError(undefined);
        stopAppleProcessingMonitor();
      }
      autoFetchedApps.current[store] = false;
      remoteAssetRefreshKeys.current[store] = "";
      versionDataCache.current[store] = {};
      loadedVersionIdRef.current[store] = "";
    },
    [
      autoFetchedApps,
      selectedAppsRef,
      setAppListMessages,
      setApps,
      setDeploy,
      setGoogleNotice,
      setMetadata,
      setSelectedApps,
      stopAppleProcessingMonitor
    ]
  );

  // ---------- 统一工作台派生选择器 ----------
  const ucSelectedVersions: Record<StoreKind, StoreVersion | undefined> = useMemo(
    () => ({
      apple: activeBinding?.apple ? versions.apple.find((item) => item.id === selectedVersionIds.apple) : undefined,
      google: activeBinding?.google ? versions.google.find((item) => item.id === selectedVersionIds.google) : undefined
    }),
    [activeBinding, selectedVersionIds, versions]
  );

  const ucReadOnlyByStore: Record<StoreKind, boolean> = useMemo(
    () => ({
      apple: Boolean(ucSelectedVersions.apple && !ucSelectedVersions.apple.editable),
      google: Boolean(ucSelectedVersions.google && !ucSelectedVersions.google.editable)
    }),
    [ucSelectedVersions]
  );

  const ucShotContext = useMemo(
    () =>
      buildShotStoreContext(
        { apple: Boolean(activeBinding?.apple), google: Boolean(activeBinding?.google) },
        ucReadOnlyByStore,
        metadata
      ),
    [activeBinding, metadata, ucReadOnlyByStore]
  );

  const ucManualReleasePending: Record<StoreKind, boolean> = useMemo(
    () => ({
      apple: ucSelectedVersions.apple?.state === "PENDING_DEVELOPER_RELEASE",
      google: Boolean(
        ucSelectedVersions.google &&
          ucSelectedVersions.google.state === "DRAFT" &&
          (ucSelectedVersions.google.versionCodes || []).length > 0
      )
    }),
    [ucSelectedVersions]
  );

  const ucAppleFirstVersion = Boolean(activeBinding?.apple) && versions.apple.length === 1;

  const ucDualCreateEligible =
    Boolean(activeBinding?.apple && activeBinding?.google) &&
    (["apple", "google"] as StoreKind[]).every(
      (store) => versions[store].length > 0 && versions[store].every((item) => !item.editable)
    );

  const ucLockedInfo: Record<StoreKind, { versionLabel: string; state: string; iconUrl?: string } | undefined> =
    useMemo(
      () => ({
        apple: ucSelectedVersions.apple
          ? {
              versionLabel: ucSelectedVersions.apple.versionString,
              state: ucSelectedVersions.apple.state,
              iconUrl: metadata.apple?.appIconUrl
            }
          : undefined,
        google: ucSelectedVersions.google
          ? {
              versionLabel: ucSelectedVersions.google.versionString,
              state: ucSelectedVersions.google.state,
              iconUrl: metadata.google?.appIconUrl
            }
          : undefined
      }),
      [metadata.apple?.appIconUrl, metadata.google?.appIconUrl, ucSelectedVersions]
    );

  const metadataPair: MetadataPair = useMemo(
    () => ({
      apple: activeBinding?.apple && selectedVersionIds.apple ? metadata.apple : undefined,
      google: activeBinding?.google && selectedVersionIds.google ? metadata.google : undefined
    }),
    [activeBinding, metadata, selectedVersionIds]
  );

  const ucPresentStores = useMemo(
    () => (["apple", "google"] as StoreKind[]).filter((store) => Boolean(metadataPair[store])),
    [metadataPair]
  );

  const ucReadOnly = ucPresentStores.length > 0 && ucPresentStores.every((store) => ucReadOnlyByStore[store]);

  const ucMode: BindingMode =
    metadataPair.apple && metadataPair.google
      ? "dual"
      : metadataPair.apple
        ? "apple"
        : metadataPair.google
          ? "google"
          : activeBinding
            ? bindingModeOfBinding(activeBinding)
            : "dual";

  const ucShotStats = useMemo((): Partial<Record<StoreKind, PendingShotStats>> => {
    if (!activeBinding) return {};
    const queueStore: StoreKind = activeBinding.apple ? "apple" : "google";
    const queue = localShots[queueStore] || [];
    const stats: Partial<Record<StoreKind, PendingShotStats>> = {};
    for (const store of ["apple", "google"] as StoreKind[]) {
      if (!activeBinding[store] || ucReadOnlyByStore[store]) continue;
      const pendingUploads = queue.filter(
        (shot) => shot.status !== "uploading" && shotPendingStores(shot, ucShotContext).includes(store)
      );
      const pendingUploadsNonFeature = pendingUploads.filter((shot) =>
        store === "google" ? shot.deviceClass !== "feature" : true
      ).length;
      const deletes = pendingRemoteDeletes[store] || [];
      const pendingDeletesNonFeature = deletes.filter((item) =>
        store === "google" ? String(item.label || "").toLowerCase() !== "featuregraphic" : true
      ).length;
      const pendingOrders = Object.keys(pendingRemoteOrders[store] || {}).length;
      stats[store] = {
        pendingUploadsNonFeature,
        pendingDeletesNonFeature,
        totalPendingOps: pendingUploads.length + deletes.length + pendingOrders
      };
    }
    return stats;
  }, [activeBinding, localShots, pendingRemoteDeletes, pendingRemoteOrders, ucReadOnlyByStore, ucShotContext]);

  const ucChecklist = useMemo(
    () =>
      consoleUi
        ? buildChecklist({
            pair: {
              apple: ucReadOnlyByStore.apple ? undefined : metadataPair.apple,
              google: ucReadOnlyByStore.google ? undefined : metadataPair.google
            },
            ui: consoleUi,
            deploy,
            googleFirstSubmission,
            appleState: ucSelectedVersions.apple?.state,
            googleState: ucSelectedVersions.google?.state,
            appleFirstVersion: ucAppleFirstVersion,
            shotStats: ucShotStats,
            uiLanguage
          })
        : null,
    [
      consoleUi,
      deploy,
      googleFirstSubmission,
      metadataPair,
      ucAppleFirstVersion,
      ucReadOnlyByStore.apple,
      ucReadOnlyByStore.google,
      ucSelectedVersions.apple?.state,
      ucSelectedVersions.google?.state,
      ucShotStats,
      uiLanguage
    ]
  );

  return {
    workspace,
    setWorkspace,
    unifiedStep,
    setUnifiedStep,
    railStore,
    setRailStore,
    bindings,
    setBindings,
    bindingsRef,
    activeBindingId,
    setActiveBindingId,
    activeBindingIdRef,
    activeBinding,
    consoleUi,
    setConsoleUi,
    consoleUiRef,
    ucDivergenceKeyRef,
    accountOf,
    resolveGooglePackageName,
    metadata,
    setMetadata,
    metadataRef,
    updateMetadata,
    markLocaleLocalized,
    deploy,
    setDeploy,
    deployRef,
    updateDeploy,
    resetVersionDeploy,
    versions,
    setVersions,
    versionsRef,
    versionsLoading,
    setVersionsLoading,
    versionsError,
    setVersionsError,
    ucVersionsReady,
    setUcVersionsReady,
    selectedVersionIds,
    setSelectedVersionIds,
    selectedVersionIdsRef,
    settledVersionIdRef,
    consoleBootLoading,
    setConsoleBootLoading,
    remoteAssetsLoading,
    setRemoteAssetsLoading,
    localUploads,
    setLocalUploads,
    pendingRemoteDeletes,
    setPendingRemoteDeletes,
    pendingRemoteDeletesRef,
    pendingRemoteOrders,
    setPendingRemoteOrders,
    pendingRemoteOrdersRef,
    googleFirstSubmission,
    setGoogleFirstSubmission,
    googleSubmittedCodesRef,
    appleEncryptionDeclarations,
    setAppleEncryptionDeclarations,
    appleEncryptionDeclarationsLoading,
    setAppleEncryptionDeclarationsLoading,
    appleEncryptionDeclarationsError,
    setAppleEncryptionDeclarationsError,
    appleProcessingMonitor,
    setAppleProcessingMonitor,
    appleProcessingSecondsRemaining,
    startAppleProcessingMonitor,
    stopAppleProcessingMonitor,
    remoteAssetRefreshKeys,
    appleBuildRefreshKey,
    tempSnapshots,
    setTempSnapshots,
    tempSnapshotsRef,
    remoteSnapshots,
    setRemoteSnapshots,
    remoteSnapshotsRef,
    versionDataCache,
    cacheVersionState,
    loadedVersionIdRef,
    inflightMetaRef,
    partialFetchRef,
    resetStoreState,
    ucSelectedVersions,
    ucReadOnlyByStore,
    ucShotContext,
    ucManualReleasePending,
    ucAppleFirstVersion,
    ucDualCreateEligible,
    ucLockedInfo,
    metadataPair,
    ucPresentStores,
    ucReadOnly,
    ucMode,
    ucChecklist
  };
}

export type ReleaseStoreState = ReturnType<typeof useReleaseStoreState>;
