import { useCallback, useEffect, useRef, useState } from "react";
import type { ComplianceUpdate } from "../components/shared/ComplianceModal";
import { useT, type UiLanguage } from "../i18n";
import type { AppleBuildOption, LocalUploadEntry, StoreKind } from "../types";
import { humanizeStoreError, translateStoreErrorAsync } from "../utils/storeErrorClassifier";
import {
  appleBuildStatusFromProcessingState,
  mergeAppleBuildOptions,
  mergeGoogleBundleList
} from "./helpers";
import {
  APPLE_PROCESSING_CHECK_INTERVAL_SECONDS,
  APPLE_PROCESSING_MAX_CHECKS,
  type ReleaseStoreState
} from "./useReleaseStoreState";
import type { StatusBridge } from "./useStatusBridge";
import type { StoreAccountsState } from "./useStoreAccounts";

const appApi = window.releasy;

interface UseArtifactBuildsDeps {
  uiLanguage: UiLanguage;
  accounts: StoreAccountsState;
  release: ReleaseStoreState;
  status: StatusBridge;
}

/**
 * 步骤 04 · 安装包（IPA / AAB）上传、构建列表刷新、处理状态轮询与出口合规管理。
 */
export function useArtifactBuilds({ uiLanguage, accounts, release, status }: UseArtifactBuildsDeps) {
  const t = useT();
  const { apps, selectedApps, selectedAppsRef } = accounts;
  const {
    workspace,
    unifiedStep,
    bindings,
    bindingsRef,
    activeBindingId,
    activeBindingIdRef,
    activeBinding,
    accountOf,
    resolveGooglePackageName,
    metadata,
    metadataRef,
    deploy,
    setDeploy,
    deployRef,
    updateDeploy,
    versions,
    versionsRef,
    selectedVersionIds,
    selectedVersionIdsRef,
    setLocalUploads,
    setGoogleFirstSubmission,
    setAppleEncryptionDeclarations,
    setAppleEncryptionDeclarationsLoading,
    setAppleEncryptionDeclarationsError,
    appleProcessingMonitor,
    setAppleProcessingMonitor,
    appleProcessingSecondsRemaining,
    startAppleProcessingMonitor,
    stopAppleProcessingMonitor,
    appleBuildRefreshKey,
    versionDataCache,
    ucSelectedVersions
  } = release;
  const { setStatusText, setStatusTextState } = status;

  const [ipaUploadingBinding, setIpaUploadingBinding] = useState("");
  const [aabUploadingBinding, setAabUploadingBinding] = useState("");
  const [appleBuildsLoading, setAppleBuildsLoading] = useState(false);
  const [googleBundlesLoading, setGoogleBundlesLoading] = useState(false);
  const [complianceBuild, setComplianceBuild] = useState<AppleBuildOption | null>(null);
  const [complianceSaving, setComplianceSaving] = useState(false);
  const [complianceError, setComplianceError] = useState<string | undefined>(undefined);

  const uploadSeqRef = useRef(0);
  const googleUploadSeqRef = useRef(0);

  const patchLocalUpload = (store: StoreKind, seq: number, entry: LocalUploadEntry | null) => {
    setLocalUploads((current) => (current[store]?.seq === seq ? { ...current, [store]: entry } : current));
  };

  const selectAppleBuild = useCallback(
    (build: AppleBuildOption) => {
      const buildStatus = appleBuildStatusFromProcessingState(build.processingState);
      const usesNonExempt = build.usesNonExemptEncryption === true;
      const encryptionAlgorithm: ComplianceUpdate["encryptionAlgorithm"] =
        build.encryptionAlgorithm || (usesNonExempt ? "standard" : "exempt");
      const appEncryptionDeclarationId = usesNonExempt ? build.appEncryptionDeclarationId || "" : "";
      updateDeploy("apple", {
        appleBuildId: build.id,
        appleBuildVersion: build.buildVersion,
        appleBuildProcessingState: build.processingState,
        usesNonExemptEncryption: usesNonExempt,
        encryptionAlgorithm,
        appEncryptionDeclarationId,
        status: buildStatus
      });
      if (buildStatus === "processing") {
        startAppleProcessingMonitor();
      } else {
        stopAppleProcessingMonitor();
      }
    },
    [startAppleProcessingMonitor, stopAppleProcessingMonitor, updateDeploy]
  );

  const refreshAppleBuilds = useCallback(
    async (options: { force?: boolean } = {}) => {
      const selectedAppId = selectedApps.apple;
      if (!selectedAppId || !appApi?.listAppStoreBuilds) return;
      const currentApp = apps.apple.find((item) => item.id === selectedAppId);
      const versionString =
        versions.apple.find((item) => item.id === selectedVersionIds.apple)?.versionString ||
        metadata.apple.appStoreVersionString ||
        deploy.apple.versionString ||
        "";
      const refreshKey = `apple:${selectedAppId}:${versionString}`;
      if (!options.force && appleBuildRefreshKey.current === refreshKey) return;
      appleBuildRefreshKey.current = refreshKey;
      const requestedVersionId = selectedVersionIdsRef.current.apple;
      setAppleBuildsLoading(true);
      try {
        const result = await appApi.listAppStoreBuilds({
          appleId: currentApp?.appleId || selectedAppId,
          selectedAppId,
          versionString,
          limit: 5,
          accountId: accountOf("apple")
        });
        if (!result.ok) {
          console.warn("[appstore:list-builds] renderer failed", result);
          appleBuildRefreshKey.current = "";
          setStatusText(result.reason || t("status.operationFailed"));
          return;
        }
        console.info("[appstore:list-builds] renderer result", result);
        if (
          selectedVersionIdsRef.current.apple !== requestedVersionId ||
          (selectedAppsRef.current.apple || "") !== selectedAppId
        ) {
          return;
        }
        setDeploy((state) => ({
          ...state,
          apple: {
            ...state.apple,
            appleBuilds: mergeAppleBuildOptions(
              state.apple.appleBuilds || [],
              result.builds,
              state.apple.appleBuildId,
              state.apple.appleBuildId ? 6 : 5
            )
          }
        }));
      } catch (err) {
        const reason = err instanceof Error ? err.message : t("status.operationFailed");
        console.error("[appstore:list-builds] renderer exception", { reason });
        appleBuildRefreshKey.current = "";
        setStatusText(reason);
      } finally {
        setAppleBuildsLoading(false);
      }
    },
    [
      accountOf,
      appleBuildRefreshKey,
      apps.apple,
      deploy.apple.versionString,
      metadata.apple.appStoreVersionString,
      selectedApps.apple,
      selectedAppsRef,
      selectedVersionIds.apple,
      selectedVersionIdsRef,
      setDeploy,
      setStatusText,
      t,
      versions.apple
    ]
  );
  const refreshAppleBuildsRef = useRef(refreshAppleBuilds);
  refreshAppleBuildsRef.current = refreshAppleBuilds;

  useEffect(() => {
    if (workspace !== "unified" || unifiedStep !== 4) return;
    if (!activeBindingId || !bindings.find((item) => item.id === activeBindingId)?.apple) return;
    void refreshAppleBuilds({ force: false });
  }, [activeBindingId, bindings, refreshAppleBuilds, unifiedStep, workspace]);

  const refreshGoogleBundles = useCallback(
    async (opts?: { preserveBundle?: { versionCode: number; name?: string }; manual?: boolean }) => {
      const currentBinding = bindingsRef.current.find((item) => item.id === activeBindingIdRef.current);
      const currentAppId = selectedAppsRef.current.google || selectedApps.google;
      const pkg =
        currentBinding?.google?.identifier ||
        currentBinding?.google?.appId ||
        apps.google.find((item) => item.id === currentAppId)?.packageName ||
        currentAppId ||
        "";
      if (!appApi?.listGooglePlayBundles || !pkg) return;
      const startBindingId = activeBindingIdRef.current;
      setGoogleBundlesLoading(true);
      try {
        const result = await appApi.listGooglePlayBundles({
          packageName: pkg,
          accountId: accountOf("google"),
          limit: 3
        });
        if (activeBindingIdRef.current !== startBindingId) return;
        if (result?.ok) {
          const incoming = [...(result.bundles || []), ...(opts?.preserveBundle ? [opts.preserveBundle] : [])];
          const merged = mergeGoogleBundleList(
            opts?.preserveBundle ? [opts.preserveBundle] : [],
            incoming,
            deployRef.current.google.googleVersionCode
          );
          updateDeploy("google", { googleBundles: merged });
          setGoogleFirstSubmission(Boolean(result.isFirstSubmission));
        } else if (opts?.manual && result?.reason) {
          setStatusText(result.reason);
        }
      } catch (err) {
        if (opts?.manual) {
          setStatusText(err instanceof Error ? err.message : t("status.operationFailed"));
        }
      } finally {
        setGoogleBundlesLoading(false);
      }
    },
    [
      accountOf,
      activeBindingIdRef,
      apps.google,
      bindingsRef,
      deployRef,
      selectedApps.google,
      selectedAppsRef,
      setGoogleFirstSubmission,
      setStatusText,
      t,
      updateDeploy
    ]
  );
  const refreshGoogleBundlesRef = useRef(refreshGoogleBundles);
  refreshGoogleBundlesRef.current = refreshGoogleBundles;

  useEffect(() => {
    if (workspace !== "unified" || unifiedStep !== 4) return;
    if (!activeBindingId || !bindings.find((item) => item.id === activeBindingId)?.google) return;
    void refreshGoogleBundles();
  }, [activeBindingId, bindings, refreshGoogleBundles, unifiedStep, workspace]);

  const selectGoogleBundle = (bundle: { versionCode: number }) => {
    updateDeploy("google", { googleVersionCode: bundle.versionCode });
  };

  const pollUploadedBuild = async (
    appleAppId: string,
    versionString: string,
    buildVersion: string,
    entry: LocalUploadEntry,
    startBinding: string,
    startAppId: string,
    startAccountId: string | undefined
  ) => {
    const stillSameContext = () =>
      activeBindingIdRef.current === startBinding &&
      selectedAppsRef.current.apple === startAppId &&
      accountOf("apple") === startAccountId;
    if (!appApi?.pollAppStoreBuild || !versionString || !buildVersion) {
      if (stillSameContext()) await refreshAppleBuildsRef.current({ force: true });
      patchLocalUpload("apple", entry.seq, null);
      return;
    }
    try {
      const poll = await appApi.pollAppStoreBuild({
        appleId: appleAppId,
        versionString,
        buildVersion,
        pollIntervalMs: 30000,
        pollMaxMs: 15 * 60 * 1000,
        accountId: startAccountId
      });
      if (!stillSameContext()) {
        patchLocalUpload("apple", entry.seq, null);
        return;
      }
      if (poll?.ok && poll.status === "valid") {
        await refreshAppleBuildsRef.current({ force: true });
        patchLocalUpload("apple", entry.seq, null);
        setStatusText(t("uc.ipaProcessed"), { level: "success" });
      } else if (poll && poll.status === "error" && poll.processingState) {
        const rawReason = poll.reason || t("status.operationFailed");
        const initial = humanizeStoreError(rawReason, t, { store: "apple", buildLabel: entry.buildLabel });
        patchLocalUpload("apple", entry.seq, {
          ...entry,
          phase: "process-failed",
          reason: initial.text
        });
        setStatusTextState(t("uc.ipaProcessFailed", { reason: initial.text }));
        if (!initial.matched) {
          void translateStoreErrorAsync(rawReason, uiLanguage, t, {
            store: "apple",
            buildLabel: entry.buildLabel
          }).then((translated) => {
            patchLocalUpload("apple", entry.seq, {
              ...entry,
              phase: "process-failed",
              reason: translated
            });
            setStatusTextState(t("uc.ipaProcessFailed", { reason: translated }));
          });
        }
      } else {
        await refreshAppleBuildsRef.current({ force: true });
        patchLocalUpload("apple", entry.seq, null);
        setStatusText(t("uc.ipaProcessingSlow"), { level: "warning" });
      }
    } catch {
      patchLocalUpload("apple", entry.seq, null);
      if (stillSameContext()) void refreshAppleBuildsRef.current({ force: true });
    }
  };

  const uploadAppleArtifactUnified = async (filePath: string) => {
    if (!appApi?.uploadAppStoreBuild) return;
    const appId = selectedAppsRef.current.apple || selectedApps.apple;
    const appleApp = apps.apple.find((item) => item.id === appId);
    const versionString = (
      ucSelectedVersions.apple?.versionString ||
      metadata.apple.appStoreVersionString ||
      ""
    ).replace(/^v/i, "");
    const fileName = filePath.split(/[\\/]/).pop() || "app.ipa";
    const startBinding = activeBindingIdRef.current;
    const startAccountId = accountOf("apple");
    const seq = ++uploadSeqRef.current;
    setIpaUploadingBinding(startBinding);
    try {
      const meta = await appApi.inspectArtifact?.({ path: filePath }).catch(() => null);
      if (
        activeBindingIdRef.current !== startBinding ||
        selectedAppsRef.current.apple !== appId ||
        accountOf("apple") !== startAccountId
      ) {
        return;
      }
      const entry: LocalUploadEntry = {
        seq,
        fileName,
        iconUrl: appleApp?.appIconUrl,
        versionLabel: (meta?.ok && meta.versionString) || "",
        buildLabel: (meta?.ok && meta.buildVersion) || "",
        phase: "uploading"
      };
      setLocalUploads((current) => ({ ...current, apple: entry }));
      setStatusText(t("uc.ipaUploading", { name: fileName }));
      let result: Awaited<ReturnType<NonNullable<typeof appApi>["uploadAppStoreBuild"]>> | undefined;
      try {
        result = await appApi.uploadAppStoreBuild({
          artifactPath: filePath,
          fileName,
          version: versionString || undefined,
          platform: "IOS",
          selectedAppId: appId,
          appleId: appleApp?.appleId || appId,
          accountId: startAccountId
        });
      } catch (err) {
        result = { ok: false, reason: err instanceof Error ? err.message : String(err) };
      }
      if (
        activeBindingIdRef.current !== startBinding ||
        selectedAppsRef.current.apple !== appId ||
        accountOf("apple") !== startAccountId
      ) {
        patchLocalUpload("apple", seq, null);
        return;
      }
      if (!result?.ok) {
        const rawReason = result?.reason || t("status.operationFailed");
        const initial = humanizeStoreError(rawReason, t, { store: "apple", buildLabel: entry.buildLabel });
        patchLocalUpload("apple", seq, { ...entry, phase: "upload-failed", reason: initial.text });
        setStatusTextState(t("uc.ipaUploadFailed", { reason: initial.text }));
        if (!initial.matched) {
          void translateStoreErrorAsync(rawReason, uiLanguage, t, {
            store: "apple",
            buildLabel: entry.buildLabel
          }).then((translated) => {
            patchLocalUpload("apple", seq, { ...entry, phase: "upload-failed", reason: translated });
            setStatusTextState(t("uc.ipaUploadFailed", { reason: translated }));
          });
        }
        return;
      }
      const processingEntry: LocalUploadEntry = {
        ...entry,
        versionLabel: result.cfBundleShortVersionString || entry.versionLabel,
        buildLabel: result.cfBundleVersion || entry.buildLabel,
        phase: "processing"
      };
      patchLocalUpload("apple", seq, processingEntry);
      setStatusText(t("uc.ipaUploaded"), { level: "success" });
      void pollUploadedBuild(
        appleApp?.appleId || appId,
        result.cfBundleShortVersionString || versionString,
        result.cfBundleVersion || "",
        processingEntry,
        startBinding,
        appId,
        startAccountId
      );
    } finally {
      setIpaUploadingBinding((current) => (current === startBinding ? "" : current));
    }
  };

  const pickAppleArtifactUnified = async () => {
    const filePath = await appApi?.selectFile({
      title: t("dialog.pickIpa"),
      filters: [{ name: "iOS App Archive", extensions: ["ipa"] }]
    });
    if (!filePath) return;
    await uploadAppleArtifactUnified(filePath);
  };

  const dropAppleArtifactUnified = async (file: File) => {
    const filePath = appApi?.getPathForFile?.(file);
    if (!filePath || !/\.ipa$/i.test(filePath)) return;
    await uploadAppleArtifactUnified(filePath);
  };

  const uploadGoogleBundleFlow = async (filePath: string) => {
    const pkg = resolveGooglePackageName();
    if (!pkg) {
      const reason = "missing packageName";
      updateDeploy("google", { status: "error", logs: [t("status.aabUploadFailed", { reason })] });
      setStatusText(t("status.aabUploadFailed", { reason }));
      return;
    }
    const startBinding = activeBindingIdRef.current;
    const startedAppId = selectedAppsRef.current.google || selectedApps.google;
    const startedVersionId = selectedVersionIdsRef.current.google;
    const startAccountId = accountOf("google");
    const seq = ++uploadSeqRef.current;
    const gpSeq = ++googleUploadSeqRef.current;
    const fileName = filePath.split(/[\\/]/).pop() || "app.aab";
    const iconUrl = apps.google.find((item) => item.id === startedAppId)?.appIconUrl;
    const stillSameUpload = () =>
      googleUploadSeqRef.current === gpSeq &&
      activeBindingIdRef.current === startBinding &&
      (selectedAppsRef.current.google || "") === startedAppId;

    setAabUploadingBinding(startBinding);
    updateDeploy("google", { status: "working", googleVersionCode: undefined, logs: [t("status.aabUploading")] });
    setStatusText(t("status.aabUploading"));
    const initialEntry: LocalUploadEntry = {
      seq,
      fileName,
      iconUrl,
      versionLabel: "",
      buildLabel: "",
      phase: "uploading"
    };
    setLocalUploads((current) => ({ ...current, google: initialEntry }));

    try {
      const meta = await appApi?.inspectArtifact?.({ path: filePath }).catch(() => null);
      if (!stillSameUpload()) {
        patchLocalUpload("google", seq, null);
        return;
      }
      const entry: LocalUploadEntry = {
        ...initialEntry,
        versionLabel: (meta?.ok && meta.versionName) || "",
        buildLabel: meta?.ok && meta.versionCode != null ? String(meta.versionCode) : ""
      };
      patchLocalUpload("google", seq, entry);

      let result:
        | {
            ok: boolean;
            versionCode?: number;
            versionName?: string;
            reason?: string;
            alreadyUploaded?: boolean;
            changesNotSentForReview?: boolean;
          }
        | undefined;
      try {
        result = await appApi?.uploadGooglePlayBundle?.({
          packageName: pkg,
          artifactPath: filePath,
          accountId: startAccountId
        });
      } catch (err) {
        result = { ok: false, reason: err instanceof Error ? err.message : String(err) };
      }

      if (!stillSameUpload()) {
        patchLocalUpload("google", seq, null);
        return;
      }

      if (result?.ok) {
        const numericCode = result.versionCode != null ? Number(result.versionCode) : undefined;
        const resolvedName = result.versionName || entry.versionLabel || undefined;
        const optimisticBundles =
          numericCode && Number.isFinite(numericCode)
            ? mergeGoogleBundleList(
                deployRef.current.google.googleBundles || [],
                [{ versionCode: numericCode, ...(resolvedName ? { name: resolvedName } : {}) }],
                numericCode
              )
            : deployRef.current.google.googleBundles || [];
        const codeLabel = numericCode ?? "";
        updateDeploy("google", {
          status: "ready",
          googleVersionCode: numericCode,
          googleBundles: optimisticBundles,
          logs: [t("status.aabUploaded", { code: codeLabel })]
        });
        if (selectedVersionIdsRef.current.google !== startedVersionId && startedVersionId) {
          const cached = versionDataCache.current.google[startedVersionId];
          if (cached && cached.deploy.status === "working") {
            versionDataCache.current.google[startedVersionId] = {
              ...cached,
              deploy: { ...cached.deploy, status: "ready", googleVersionCode: numericCode }
            };
          }
        }
        if (result.changesNotSentForReview) {
          setStatusText(t("uc.gpSavedNotSentForReview"), { level: "warning" });
        } else {
          setStatusText(t("status.aabUploaded", { code: codeLabel }), { level: "success" });
        }
        await refreshGoogleBundlesRef.current(
          numericCode && Number.isFinite(numericCode)
            ? { preserveBundle: { versionCode: numericCode, ...(resolvedName ? { name: resolvedName } : {}) } }
            : undefined
        );
        patchLocalUpload("google", seq, null);
      } else {
        const rawReason = result?.reason || "unknown";
        const initial = humanizeStoreError(rawReason, t, { store: "google", buildLabel: entry.buildLabel });
        patchLocalUpload("google", seq, { ...entry, phase: "upload-failed", reason: initial.text });
        updateDeploy("google", {
          status: "error",
          googleVersionCode: undefined,
          logs: [t("status.aabUploadFailed", { reason: initial.text })]
        });
        if (selectedVersionIdsRef.current.google !== startedVersionId && startedVersionId) {
          const cached = versionDataCache.current.google[startedVersionId];
          if (cached && cached.deploy.status === "working") {
            versionDataCache.current.google[startedVersionId] = {
              ...cached,
              deploy: { ...cached.deploy, status: "error", googleVersionCode: undefined }
            };
          }
        }
        setStatusTextState(t("status.aabUploadFailed", { reason: initial.text }));
        if (!initial.matched) {
          void translateStoreErrorAsync(rawReason, uiLanguage, t, {
            store: "google",
            buildLabel: entry.buildLabel
          }).then((translated) => {
            patchLocalUpload("google", seq, { ...entry, phase: "upload-failed", reason: translated });
            setStatusTextState(t("status.aabUploadFailed", { reason: translated }));
          });
        }
      }
    } finally {
      if (googleUploadSeqRef.current === gpSeq) {
        setAabUploadingBinding((current) => (current === startBinding ? "" : current));
        if (deployRef.current.google.status === "working") {
          updateDeploy("google", { status: "idle" });
        }
      }
    }
  };

  const applyGoogleArtifactUnified = (filePath: string, info?: { size?: number; modifiedAt?: string } | null) => {
    updateDeploy("google", {
      artifactPath: filePath,
      artifactSize: info?.size,
      artifactModifiedAt: info?.modifiedAt,
      status: "idle",
      googleVersionCode: undefined,
      logs: []
    });
    void uploadGoogleBundleFlow(filePath);
  };

  const pickGoogleArtifactUnified = async () => {
    const filePath = await appApi?.selectFile({
      title: t("dialog.pickAab"),
      filters: [{ name: "Android App Bundle", extensions: ["aab"] }]
    });
    if (!filePath) return;
    const info = await appApi?.statFile(filePath).catch(() => null);
    applyGoogleArtifactUnified(filePath, info);
  };

  const dropGoogleArtifactUnified = async (file: File) => {
    const filePath = appApi?.getPathForFile?.(file);
    if (!filePath || !/\.aab$/i.test(filePath)) return;
    const info = await appApi?.statFile(filePath).catch(() => null);
    applyGoogleArtifactUnified(filePath, info);
  };

  const fetchAppleEncryptionDeclarations = useCallback(async () => {
    const selectedAppId = selectedApps.apple;
    if (!appApi?.listAppStoreEncryptionDeclarations || !selectedAppId) return;
    const currentApp = apps.apple.find((item) => item.id === selectedAppId);
    setAppleEncryptionDeclarationsLoading(true);
    setAppleEncryptionDeclarationsError(undefined);
    try {
      const result = await appApi.listAppStoreEncryptionDeclarations({
        appleId: currentApp?.appleId || selectedAppId,
        selectedAppId,
        accountId: accountOf("apple")
      });
      if (!result.ok) {
        setAppleEncryptionDeclarations([]);
        setAppleEncryptionDeclarationsError(result.reason || t("status.operationFailed"));
        return;
      }
      setAppleEncryptionDeclarations(result.declarations);
    } catch (err) {
      const reason = err instanceof Error ? err.message : t("status.operationFailed");
      setAppleEncryptionDeclarations([]);
      setAppleEncryptionDeclarationsError(reason);
    } finally {
      setAppleEncryptionDeclarationsLoading(false);
    }
  }, [
    accountOf,
    apps.apple,
    selectedApps.apple,
    setAppleEncryptionDeclarations,
    setAppleEncryptionDeclarationsError,
    setAppleEncryptionDeclarationsLoading,
    t
  ]);

  const submitAppleCompliance = useCallback(
    async (payload: ComplianceUpdate) => {
      if (!appApi?.setAppStoreBuildCompliance) {
        return { ok: false, reason: t("status.apiNotReadyDesktopRequired") };
      }
      const usesNonExempt = payload.encryptionAlgorithm !== "exempt";
      const result = await appApi.setAppStoreBuildCompliance({
        buildId: payload.buildId,
        exportCompliance: {
          usesNonExemptEncryption: usesNonExempt,
          appEncryptionDeclarationId: usesNonExempt ? payload.appEncryptionDeclarationId : undefined
        },
        accountId: accountOf("apple")
      });
      if (!result.ok) {
        const reason = result.reason || t("status.operationFailed");
        setStatusText(t("deploy.complianceSaveFailed", { reason }));
        return { ok: false, reason };
      }
      setDeploy((state) => {
        const builds = state.apple.appleBuilds || [];
        const declId = usesNonExempt ? payload.appEncryptionDeclarationId || "" : "";
        const nextBuilds = builds.map((build) =>
          build.id === payload.buildId
            ? {
                ...build,
                usesNonExemptEncryption: usesNonExempt,
                encryptionAlgorithm: payload.encryptionAlgorithm,
                appEncryptionDeclarationId: declId,
                localComplianceSet: true
              }
            : build
        );
        const isSelected = state.apple.appleBuildId === payload.buildId;
        return {
          ...state,
          apple: {
            ...state.apple,
            appleBuilds: nextBuilds,
            usesNonExemptEncryption: isSelected ? usesNonExempt : state.apple.usesNonExemptEncryption,
            encryptionAlgorithm: isSelected ? payload.encryptionAlgorithm : state.apple.encryptionAlgorithm,
            appEncryptionDeclarationId: isSelected ? declId : state.apple.appEncryptionDeclarationId
          }
        };
      });
      setStatusText(t("deploy.complianceSaved"), { level: "success" });
      return { ok: true };
    },
    [accountOf, setDeploy, setStatusText, t]
  );

  const openComplianceModal = (build: AppleBuildOption) => {
    setComplianceError(undefined);
    setComplianceBuild(build);
  };

  const closeComplianceModal = () => {
    if (!complianceSaving) setComplianceBuild(null);
  };

  const handleSaveCompliance = async (payload: ComplianceUpdate) => {
    setComplianceSaving(true);
    setComplianceError(undefined);
    try {
      const res = await submitAppleCompliance(payload);
      if (res.ok) {
        setComplianceBuild(null);
      } else if (res.reason) {
        const initial = humanizeStoreError(res.reason, t, { store: "apple" });
        setComplianceError(initial.text);
        if (!initial.matched) {
          void translateStoreErrorAsync(res.reason, uiLanguage, t, { store: "apple" }).then((translated) =>
            setComplianceError(translated)
          );
        }
      }
    } catch (err) {
      const rawReason = err instanceof Error ? err.message : String(err);
      const initial = humanizeStoreError(rawReason, t, { store: "apple" });
      setComplianceError(initial.text);
      setStatusTextState(t("deploy.complianceSaveFailed", { reason: initial.text }));
    } finally {
      setComplianceSaving(false);
    }
  };

  const pollAppleBuildOnce = useCallback(
    async (mode: "auto" | "manual" = "manual") => {
      const current = deployRef.current.apple;
      const startBinding = activeBindingIdRef.current;
      const selectedAppId = selectedAppsRef.current.apple;
      const startVersionId = selectedVersionIdsRef.current.apple;
      const startAccountId = accountOf("apple");
      if (!startBinding || !selectedAppId || current.status !== "processing") return;
      const stillSameContext = () =>
        activeBindingIdRef.current === startBinding &&
        selectedAppsRef.current.apple === selectedAppId &&
        selectedVersionIdsRef.current.apple === startVersionId &&
        accountOf("apple") === startAccountId;

      const currentApp = apps.apple.find((item) => item.id === selectedAppId);
      const selectedVersion = versionsRef.current.apple.find((item) => item.id === startVersionId);
      const versionString =
        selectedVersion?.versionString ||
        metadataRef.current.apple.appStoreVersionString ||
        current.versionString ||
        "";
      const requestSummary = {
        mode,
        selectedAppId,
        appleId: currentApp?.appleId || selectedAppId,
        buildId: current.appleBuildId,
        versionString,
        checksDone: appleProcessingMonitor.checksDone
      };
      console.info("[appstore:poll-build] renderer request", requestSummary);

      setAppleProcessingMonitor((monitor) => {
        if (mode === "manual" && monitor.active) {
          appleProcessingSecondsRemaining.current = APPLE_PROCESSING_CHECK_INTERVAL_SECONDS;
        }
        return {
          ...monitor,
          active: monitor.active || mode === "auto",
          checking: true
        };
      });

      let result: Awaited<ReturnType<NonNullable<typeof appApi>["pollAppStoreBuild"]>> | undefined;
      try {
        result = await appApi?.pollAppStoreBuild({
          appleId: currentApp?.appleId || selectedAppId,
          selectedAppId,
          buildId: current.appleBuildId,
          versionString,
          uploadedAfter: current.appleUploadStartedAt,
          once: true,
          accountId: startAccountId
        });
        console.info("[appstore:poll-build] renderer result", {
          ...requestSummary,
          ok: result?.ok,
          status: result?.status,
          buildId: result?.buildId,
          processingState: result?.processingState,
          reason: result && "reason" in result ? result.reason : undefined,
          logs: result?.logs
        });
      } catch (err) {
        if (!stillSameContext()) {
          setAppleProcessingMonitor((monitor) => (monitor.checking ? { ...monitor, checking: false } : monitor));
          return;
        }
        const reason = err instanceof Error ? err.message : t("status.operationFailed");
        console.error("[appstore:poll-build] renderer exception", { ...requestSummary, reason });
        appleProcessingSecondsRemaining.current = 0;
        setDeploy((state) => ({
          ...state,
          apple: { ...state.apple, status: "error", logs: [reason] }
        }));
        setAppleProcessingMonitor((monitor) => ({ ...monitor, active: false, checking: false }));
        setStatusText(t("status.appStoreBuildFailed", { reason }));
        return;
      }

      if (!stillSameContext()) {
        setAppleProcessingMonitor((monitor) => (monitor.checking ? { ...monitor, checking: false } : monitor));
        return;
      }

      if (!result || !result.ok) {
        setDeploy((state) => ({
          ...state,
          apple: {
            ...state.apple,
            status: "error",
            appleBuildId: result?.buildId || state.apple.appleBuildId,
            appleBuildProcessingState: result?.processingState || state.apple.appleBuildProcessingState,
            logs: result?.logs?.length ? result.logs : [result?.reason || t("status.operationFailed")]
          }
        }));
        appleProcessingSecondsRemaining.current = 0;
        setAppleProcessingMonitor((monitor) => ({ ...monitor, active: false, checking: false }));
        setStatusText(t("status.appStoreBuildFailed", { reason: result?.reason || t("status.operationFailed") }));
        return;
      }

      if (result.status === "valid") {
        const resolvedBuild: AppleBuildOption | null = result.buildId
          ? {
              id: result.buildId,
              buildVersion: result.buildVersion || current.appleBuildVersion || "",
              versionString: result.versionString || "",
              processingState: result.processingState || "VALID",
              usesNonExemptEncryption: result.usesNonExemptEncryption ?? null
            }
          : null;
        setDeploy((state) => ({
          ...state,
          apple: {
            ...state.apple,
            status: "ready",
            appleBuildId: result.buildId || state.apple.appleBuildId,
            appleBuildVersion: result.buildVersion || state.apple.appleBuildVersion,
            appleBuildProcessingState: result.processingState,
            appleLatestBuildId: result.buildId || state.apple.appleLatestBuildId,
            appleBuilds: resolvedBuild
              ? mergeAppleBuildOptions(state.apple.appleBuilds || [], [resolvedBuild], resolvedBuild.id, 4)
              : state.apple.appleBuilds,
            usesNonExemptEncryption:
              result.usesNonExemptEncryption == null
                ? state.apple.usesNonExemptEncryption
                : result.usesNonExemptEncryption,
            encryptionAlgorithm:
              result.usesNonExemptEncryption == null
                ? state.apple.encryptionAlgorithm
                : result.usesNonExemptEncryption
                  ? state.apple.encryptionAlgorithm && state.apple.encryptionAlgorithm !== "exempt"
                    ? state.apple.encryptionAlgorithm
                    : "standard"
                  : "exempt",
            logs: result.logs
          }
        }));
        stopAppleProcessingMonitor();
        void refreshAppleBuildsRef.current({ force: true });
        setStatusText(t("status.appStoreBuildReady"), { level: "success" });
        return;
      }

      const processingBuild: AppleBuildOption | null = result.buildId
        ? {
            id: result.buildId,
            buildVersion: result.buildVersion || current.appleBuildVersion || "",
            versionString,
            processingState: result.processingState || "PROCESSING",
            usesNonExemptEncryption: result.usesNonExemptEncryption ?? null
          }
        : null;
      setDeploy((state) => ({
        ...state,
        apple: {
          ...state.apple,
          status: "processing",
          appleBuildId: result.buildId || state.apple.appleBuildId,
          appleBuildVersion: result.buildVersion || state.apple.appleBuildVersion,
          appleBuildProcessingState: result.processingState,
          appleLatestBuildId: result.buildId || state.apple.appleLatestBuildId,
          appleBuilds: processingBuild
            ? mergeAppleBuildOptions(state.apple.appleBuilds || [], [processingBuild], processingBuild.id, 4)
            : state.apple.appleBuilds,
          logs: result.logs
        }
      }));
      setStatusText(t("status.appStoreBuildProcessing"));
      setAppleProcessingMonitor((monitor) => {
        const checksDone =
          mode === "auto" ? Math.min(monitor.checksDone + 1, APPLE_PROCESSING_MAX_CHECKS) : monitor.checksDone;
        const active = mode === "auto" ? checksDone < APPLE_PROCESSING_MAX_CHECKS : monitor.active;
        appleProcessingSecondsRemaining.current = active ? APPLE_PROCESSING_CHECK_INTERVAL_SECONDS : 0;
        return { active, checksDone, checking: false };
      });
    },
    [
      accountOf,
      activeBindingIdRef,
      appleProcessingMonitor.checksDone,
      appleProcessingSecondsRemaining,
      apps.apple,
      deployRef,
      metadataRef,
      selectedAppsRef,
      selectedVersionIdsRef,
      setAppleProcessingMonitor,
      setDeploy,
      setStatusText,
      stopAppleProcessingMonitor,
      t,
      versionsRef
    ]
  );

  useEffect(() => {
    if (
      !activeBindingId ||
      deploy.apple.status !== "processing" ||
      !appleProcessingMonitor.active ||
      appleProcessingMonitor.checking
    ) {
      return;
    }
    if (appleProcessingMonitor.checksDone >= APPLE_PROCESSING_MAX_CHECKS) {
      appleProcessingSecondsRemaining.current = 0;
      setAppleProcessingMonitor((monitor) => ({ ...monitor, active: false }));
      return;
    }
    const timer = window.setInterval(() => {
      appleProcessingSecondsRemaining.current -= 1;
      if (appleProcessingSecondsRemaining.current <= 0) {
        window.clearInterval(timer);
        void pollAppleBuildOnce("auto");
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [
    activeBindingId,
    appleProcessingMonitor.active,
    appleProcessingMonitor.checking,
    appleProcessingMonitor.checksDone,
    appleProcessingSecondsRemaining,
    deploy.apple.status,
    pollAppleBuildOnce,
    setAppleProcessingMonitor
  ]);

  useEffect(() => {
    stopAppleProcessingMonitor();
  }, [selectedApps.apple, stopAppleProcessingMonitor]);

  return {
    ipaUploading: Boolean(activeBinding && ipaUploadingBinding === activeBinding.id),
    aabUploading: Boolean(activeBinding && aabUploadingBinding === activeBinding.id),
    appleBuildsLoading,
    googleBundlesLoading,
    complianceBuild,
    complianceSaving,
    complianceError,
    openComplianceModal,
    closeComplianceModal,
    handleSaveCompliance,
    selectAppleBuild,
    refreshAppleBuilds,
    pollAppleBuildOnce,
    fetchAppleEncryptionDeclarations,
    pickAppleArtifactUnified,
    dropAppleArtifactUnified,
    selectGoogleBundle,
    refreshGoogleBundles,
    pickGoogleArtifactUnified,
    dropGoogleArtifactUnified
  };
}

export type ArtifactBuildsActions = ReturnType<typeof useArtifactBuilds>;
