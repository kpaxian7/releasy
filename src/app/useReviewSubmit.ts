import { useRef, useState } from "react";
import { storeLabels } from "../constants";
import { useT } from "../i18n";
import type { AppleBuildOption, StoreKind } from "../types";
import { mergeAppleBuildOptions } from "./helpers";
import type { ArtifactBuildsActions } from "./useArtifactBuilds";
import type { MetadataSyncActions } from "./useMetadataSync";
import type { ReleaseStoreState } from "./useReleaseStoreState";
import type { RemoteMetadataActions } from "./useRemoteMetadata";
import type { StatusBridge } from "./useStatusBridge";
import type { StoreAccountsState } from "./useStoreAccounts";
import type { VersionLifecycleActions } from "./useVersionLifecycle";

const appApi = window.releasy;

interface UseReviewSubmitDeps {
  accounts: StoreAccountsState;
  release: ReleaseStoreState;
  remote: RemoteMetadataActions;
  metadataSync: MetadataSyncActions;
  artifactBuilds: ArtifactBuildsActions;
  versionLifecycle: VersionLifecycleActions;
  status: StatusBridge;
}

/**
 * 步骤 04 · 提交审核与发布流：
 * - 整窗锁定与防重入（runSubmitFlow）；
 * - 提交前强制推送未同步元数据，部分成功即中止送审；
 * - App Store 审核联系人保存与送审、Google Play 发布提交及会话内审核态乐观更新。
 */
export function useReviewSubmit({
  accounts,
  release,
  remote,
  metadataSync,
  artifactBuilds,
  versionLifecycle,
  status
}: UseReviewSubmitDeps) {
  const t = useT();
  const { apps, selectedApps, selectedAppsRef } = accounts;
  const {
    accountOf,
    resolveGooglePackageName,
    metadata,
    metadataRef,
    deployRef,
    updateDeploy,
    versions,
    setVersions,
    versionsRef,
    selectedVersionIds,
    selectedVersionIdsRef,
    googleSubmittedCodesRef,
    startAppleProcessingMonitor,
    stopAppleProcessingMonitor
  } = release;
  const { refreshVersionsForStore } = remote;
  const { pushMetadataRemote } = metadataSync;
  const { pollAppleBuildOnce, refreshAppleBuilds } = artifactBuilds;
  const { migrateGoogleVersionId } = versionLifecycle;
  const { withLoading, setStatusText, openStoreError } = status;

  const [ucSubmitting, setUcSubmitting] = useState(false);
  const ucSubmittingRef = useRef(false);

  const runSubmitFlow = async (flow: () => Promise<void>) => {
    if (ucSubmittingRef.current) return;
    ucSubmittingRef.current = true;
    setUcSubmitting(true);
    (document.activeElement as HTMLElement | null)?.blur?.();
    try {
      await flow();
    } finally {
      ucSubmittingRef.current = false;
      setUcSubmitting(false);
    }
  };

  const submitVersionForReview = async (ucStore: StoreKind): Promise<boolean> => {
    const ucVersion = versions[ucStore].find((item) => item.id === selectedVersionIds[ucStore]);
    let succeeded = false;
    await withLoading("publish", async () => {
      try {
        const current = { ...deployRef.current[ucStore] };
        const selectedAppId = selectedAppsRef.current[ucStore] || selectedApps[ucStore];
        const currentApp = apps[ucStore].find((item) => item.id === selectedAppId);
        const versionString =
          ucVersion?.versionString ||
          metadataRef.current[ucStore].appStoreVersionString ||
          current.versionString ||
          "";
        const packageName =
          ucStore === "google" ? resolveGooglePackageName() || currentApp?.packageName || selectedAppId : undefined;
        const appleId = ucStore === "apple" ? currentApp?.appleId || selectedAppId : undefined;
        const bundleId = ucStore === "apple" ? currentApp?.bundleId : undefined;

        if (ucStore === "apple" && current.status === "processing") {
          await pollAppleBuildOnce("manual");
          return;
        }

        if (ucStore === "apple" && (current.appleBuildId || current.status === "ready")) {
          stopAppleProcessingMonitor();
          updateDeploy("apple", { status: "submitting", logs: [t("status.publishPreparing")] });
          const reviewDraft = current.reviewDetail;
          const targetVersionId = selectedVersionIds[ucStore] || metadata[ucStore].appStoreVersionId || "";
          if (
            reviewDraft &&
            targetVersionId &&
            (reviewDraft.contactFirstName.trim() || reviewDraft.contactEmail.trim()) &&
            appApi?.saveAppStoreReviewDetail
          ) {
            const saveResult = await appApi.saveAppStoreReviewDetail({
              appStoreVersionId: targetVersionId,
              draft: reviewDraft,
              existingId: current.reviewDetailId || undefined,
              accountId: accountOf("apple")
            });
            if (!saveResult?.ok) {
              updateDeploy("apple", {
                status: "ready",
                logs: saveResult?.logs?.length
                  ? saveResult.logs
                  : [saveResult?.reason || t("status.operationFailed")]
              });
              openStoreError(
                t("status.appStoreSubmitFailed", {
                  reason: saveResult?.reason || t("status.operationFailed")
                }),
                "apple"
              );
              return;
            }
            if (saveResult.data?.id) {
              updateDeploy("apple", { reviewDetailId: saveResult.data.id });
            }
          }
          const result = await appApi?.submitAppStoreForReview({
            appleId,
            selectedAppId,
            appStoreVersionId: targetVersionId,
            buildId: current.appleBuildId || "",
            platform: "IOS",
            exportCompliance: {
              usesNonExemptEncryption:
                (current.encryptionAlgorithm || (current.usesNonExemptEncryption ? "standard" : "exempt")) !== "exempt",
              appEncryptionDeclarationId: current.appEncryptionDeclarationId
            },
            accountId: accountOf("apple")
          });
          if (!result || !result.ok) {
            updateDeploy("apple", {
              status: "error",
              logs: result?.logs?.length ? result.logs : [result?.reason || t("status.operationFailed")]
            });
            openStoreError(
              t("status.appStoreSubmitFailed", { reason: result?.reason || t("status.operationFailed") }),
              "apple"
            );
            return;
          }
          updateDeploy("apple", {
            status: "submitted",
            appleSubmissionId: result.submissionId,
            logs: result.logs
          });
          const submittedVersionId = selectedVersionIdsRef.current.apple || targetVersionId;
          if (submittedVersionId) {
            const lockedVersions = versionsRef.current.apple.map((item) =>
              item.id === submittedVersionId ? { ...item, state: "WAITING_FOR_REVIEW", editable: false } : item
            );
            versionsRef.current = { ...versionsRef.current, apple: lockedVersions };
            setVersions((prev) => ({ ...prev, apple: lockedVersions }));
          }
          succeeded = true;
          setStatusText(t("status.appStoreReviewSubmitted"), { level: "success" });
          await refreshVersionsForStore("apple").catch(() => false);
          return;
        }

        updateDeploy(ucStore, {
          status: "working",
          appleBuildId: ucStore === "apple" ? undefined : current.appleBuildId,
          appleBuildVersion: ucStore === "apple" ? undefined : current.appleBuildVersion,
          appleBuildProcessingState: ucStore === "apple" ? undefined : current.appleBuildProcessingState,
          appleSubmissionId: ucStore === "apple" ? undefined : current.appleSubmissionId,
          appleUploadStartedAt: ucStore === "apple" ? Date.now() : current.appleUploadStartedAt,
          appleLatestBuildId: ucStore === "apple" ? undefined : current.appleLatestBuildId,
          logs: [t("status.publishPreparing")]
        });
        if (ucStore === "apple") stopAppleProcessingMonitor();
        console.info("[deploy:publish] renderer request", {
          store: ucStore,
          artifactPath: current.artifactPath ? current.artifactPath.split(/[\\/]/).pop() : "",
          track: current.track,
          selectedAppId,
          packageName,
          appleId,
          bundleId,
          versionString
        });
        const result = await appApi?.publish({
          store: ucStore,
          artifactPath: current.artifactPath,
          track: current.track,
          rollout: current.rollout,
          selectedAppId,
          packageName,
          appleId,
          bundleId,
          versionString,
          googleVersionCode: ucStore === "google" ? current.googleVersionCode : undefined,
          googleManualRelease: ucStore === "google" ? current.googleManualRelease : undefined,
          metadata: ucStore === "google" ? metadataRef.current.google : undefined,
          accountId: accountOf(ucStore)
        });
        console.info("[deploy:publish] renderer result", {
          store: ucStore,
          status: result?.status,
          stage: result?.stage,
          buildId: result?.buildId,
          processingState: result?.processingState,
          reason: result?.reason,
          logs: result?.logs
        });
        if (!result || result.status === "error" || (ucStore === "google" && result.status !== "submitted")) {
          updateDeploy(ucStore, {
            status: "error",
            appleBuildId: result?.buildId,
            appleBuildProcessingState: result?.processingState,
            logs: result?.logs?.length ? result.logs : [result?.reason || t("status.operationFailed")]
          });
          openStoreError(
            ucStore === "apple"
              ? t("status.appStoreBuildFailed", { reason: result?.reason || t("status.operationFailed") })
              : t("status.googlePublishFailed", { reason: result?.reason || t("status.operationFailed") }),
            ucStore
          );
          return;
        }
        const nextStatus =
          ucStore === "apple"
            ? result.status === "processed"
              ? "ready"
              : result.status === "processing"
                ? "processing"
                : "done"
            : "done";
        const deliveredBuild: AppleBuildOption | null =
          ucStore === "apple" && result.buildId
            ? {
                id: result.buildId,
                buildVersion: result.buildVersion || "",
                versionString,
                processingState: result.processingState || (nextStatus === "ready" ? "VALID" : "PROCESSING"),
                usesNonExemptEncryption: result.usesNonExemptEncryption ?? null
              }
            : null;
        const gpNotSentForReview = ucStore === "google" && result.changesNotSentForReview === true;
        if (
          ucStore === "google" &&
          current.googleVersionCode &&
          !current.googleManualRelease &&
          !gpNotSentForReview
        ) {
          googleSubmittedCodesRef.current.add(`${selectedAppId}:${current.googleVersionCode}`);
        }
        updateDeploy(ucStore, {
          status: nextStatus,
          googleVersionCode:
            ucStore === "google"
              ? gpNotSentForReview || current.googleManualRelease
                ? current.googleVersionCode
                : undefined
              : current.googleVersionCode,
          appleBuildId: ucStore === "apple" ? result.buildId : current.appleBuildId,
          appleBuildVersion: ucStore === "apple" ? result.buildVersion : current.appleBuildVersion,
          appleBuildProcessingState: ucStore === "apple" ? result.processingState : current.appleBuildProcessingState,
          appleUploadStartedAt:
            ucStore === "apple"
              ? result.uploadStartedAt ?? current.appleUploadStartedAt
              : current.appleUploadStartedAt,
          appleLatestBuildId:
            ucStore === "apple" && result.buildId ? result.buildId : current.appleLatestBuildId,
          appleBuilds:
            ucStore === "apple" && deliveredBuild
              ? mergeAppleBuildOptions(current.appleBuilds || [], [deliveredBuild], deliveredBuild.id, 4)
              : current.appleBuilds,
          usesNonExemptEncryption:
            ucStore === "apple" && result.usesNonExemptEncryption != null
              ? result.usesNonExemptEncryption
              : current.usesNonExemptEncryption,
          encryptionAlgorithm:
            ucStore === "apple" && result.usesNonExemptEncryption != null
              ? result.usesNonExemptEncryption
                ? current.encryptionAlgorithm && current.encryptionAlgorithm !== "exempt"
                  ? current.encryptionAlgorithm
                  : "standard"
                : "exempt"
              : current.encryptionAlgorithm,
          logs: result?.logs || [t("status.publishAdapterReady")]
        });
        const submitNotice = gpNotSentForReview
          ? t("uc.gpSavedNotSentForReview")
          : nextStatus === "ready"
            ? t("status.appStoreBuildReady")
            : nextStatus === "processing"
              ? t("status.appStoreBuildProcessing")
              : t("console.submitted", { store: storeLabels[ucStore], version: versionString });
        setStatusText(submitNotice, {
          level: gpNotSentForReview ? "warning" : nextStatus === "processing" ? "info" : "success"
        });
        succeeded = true;
        if (ucStore === "google") {
          const previousId = ucVersion?.id || "";
          if (!current.googleManualRelease && previousId) {
            const nextVersions = versionsRef.current.google.map((item) =>
              item.id === previousId
                ? gpNotSentForReview
                  ? { ...item, state: "NOT_SENT_FOR_REVIEW", editable: true, distributable: false }
                  : { ...item, state: "IN_REVIEW", editable: false, distributable: false }
                : item
            );
            versionsRef.current = { ...versionsRef.current, google: nextVersions };
            setVersions((prev) => ({ ...prev, google: nextVersions }));
          }
          const list = await refreshVersionsForStore("google").catch(() => false);
          const norm = (value: string) => String(value || "").trim().replace(/^v/i, "");
          const submitted = Array.isArray(list)
            ? list.find((item) => norm(item.versionString) === norm(versionString))
            : undefined;
          if (submitted) migrateGoogleVersionId(previousId, submitted.id);
        }
        if (ucStore === "apple" && nextStatus === "processing") {
          startAppleProcessingMonitor();
          void refreshAppleBuilds({ force: true });
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        updateDeploy(ucStore, { status: "error", logs: [reason] });
        openStoreError(
          ucStore === "apple"
            ? t("status.appStoreSubmitFailed", { reason })
            : t("status.googlePublishFailed", { reason }),
          ucStore
        );
      }
    });
    return succeeded;
  };

  const handleSubmitApple = () =>
    void runSubmitFlow(async () => {
      if (!(await pushMetadataRemote("apple", undefined, { requireComplete: true }))) return;
      await submitVersionForReview("apple");
    });

  const handleSubmitGoogle = () =>
    void runSubmitFlow(async () => {
      if (!(await pushMetadataRemote("google", undefined, { requireComplete: true }))) return;
      await submitVersionForReview("google");
    });

  const handleSubmitBoth = () =>
    void runSubmitFlow(async () => {
      if (!(await pushMetadataRemote("apple", undefined, { requireComplete: true }))) return;
      if (!(await submitVersionForReview("apple"))) return;
      if (!(await pushMetadataRemote("google", undefined, { requireComplete: true }))) return;
      await submitVersionForReview("google");
    });

  return {
    ucSubmitting,
    handleSubmitApple,
    handleSubmitGoogle,
    handleSubmitBoth
  };
}
