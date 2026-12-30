import { useRef, useState } from "react";
import { storeLabels } from "../constants";
import { useT } from "../i18n";
import type { StoreKind } from "../types";
import type { ArtifactBuildsActions } from "./useArtifactBuilds";
import type { MetadataSyncActions } from "./useMetadataSync";
import type { ReleaseStoreState } from "./useReleaseStoreState";
import type { RemoteMetadataActions } from "./useRemoteMetadata";
import type { ScreenshotsSyncActions } from "./useScreenshotsSync";
import type { StatusBridge } from "./useStatusBridge";
import type { StoreAccountsState } from "./useStoreAccounts";
import type { VersionLifecycleActions } from "./useVersionLifecycle";

const appApi = window.releasy;

interface UseReviewSubmitDeps {
  accounts: StoreAccountsState;
  release: ReleaseStoreState;
  remote: RemoteMetadataActions;
  metadataSync: MetadataSyncActions;
  screenshots: ScreenshotsSyncActions;
  artifactBuilds: ArtifactBuildsActions;
  versionLifecycle: VersionLifecycleActions;
  status: StatusBridge;
}

/**
 * 步骤 04 · 提交审核与发布流：
 * - 整窗锁定与防重入（runSubmitFlow）；
 * - 提交前强制推送未同步元数据，部分成功即中止送审；
 * - App Store 仅在用户修改过审核联系人时回写并提交 reviewSubmissions；Google Play 发布轨道并乐观更新状态。
 */
export function useReviewSubmit({
  accounts,
  release,
  remote,
  metadataSync,
  screenshots,
  artifactBuilds,
  versionLifecycle,
  status
}: UseReviewSubmitDeps) {
  const t = useT();
  const { apps, selectedApps, selectedAppsRef } = accounts;
  const {
    activeBinding,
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
    stopAppleProcessingMonitor
  } = release;
  const { refreshVersionsForStore } = remote;
  const { pushMetadataRemote } = metadataSync;
  const { pollAppleBuildOnce } = artifactBuilds;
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

        if (ucStore === "apple") {
          if (current.status === "processing") {
            await pollAppleBuildOnce("manual");
            return;
          }
          if (!current.appleBuildId) {
            updateDeploy("apple", { status: "error", logs: [t("status.operationFailed")] });
            openStoreError(
              t("status.appStoreSubmitFailed", { reason: "Please select a processed build before submitting." }),
              "apple"
            );
            return;
          }

          stopAppleProcessingMonitor();
          updateDeploy("apple", { status: "submitting", logs: [t("status.publishPreparing")] });
          const reviewDraft = current.reviewDetail;
          const targetVersionId = selectedVersionIds.apple || metadata.apple.appStoreVersionId || "";
          if (
            current.reviewDetailDirty &&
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
            updateDeploy("apple", {
              ...(saveResult.data?.id ? { reviewDetailId: saveResult.data.id } : {}),
              reviewDetailDirty: false
            });
          }

          const result = await appApi?.submitAppStoreForReview({
            appleId,
            selectedAppId,
            appStoreVersionId: targetVersionId,
            buildId: current.appleBuildId,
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

        updateDeploy("google", {
          status: "working",
          logs: [t("status.publishPreparing")]
        });
        console.info("[deploy:publish] renderer request", {
          store: "google",
          artifactPath: current.artifactPath ? current.artifactPath.split(/[\\/]/).pop() : "",
          track: current.track,
          selectedAppId,
          packageName,
          bundleId,
          versionString
        });
        const result = await appApi?.publish({
          store: "google",
          artifactPath: current.artifactPath,
          track: current.track,
          rollout: current.rollout,
          selectedAppId,
          packageName,
          versionString,
          googleVersionCode: current.googleVersionCode,
          googleManualRelease: current.googleManualRelease,
          metadata: metadataRef.current.google,
          accountId: accountOf("google")
        });
        console.info("[deploy:publish] renderer result", {
          store: "google",
          status: result?.status,
          stage: result?.stage,
          reason: result?.reason,
          logs: result?.logs
        });
        if (!result || result.status !== "submitted") {
          updateDeploy("google", {
            status: "error",
            logs: result?.logs?.length ? result.logs : [result?.reason || t("status.operationFailed")]
          });
          openStoreError(
            t("status.googlePublishFailed", { reason: result?.reason || t("status.operationFailed") }),
            "google"
          );
          return;
        }
        const gpNotSentForReview = result.changesNotSentForReview === true;
        if (current.googleVersionCode && !current.googleManualRelease && !gpNotSentForReview) {
          googleSubmittedCodesRef.current.add(`${selectedAppId}:${current.googleVersionCode}`);
        }
        updateDeploy("google", {
          status: "done",
          googleVersionCode:
            gpNotSentForReview || current.googleManualRelease ? current.googleVersionCode : undefined,
          logs: result?.logs || [t("status.publishAdapterReady")]
        });
        const submitNotice = gpNotSentForReview
          ? t("uc.gpSavedNotSentForReview")
          : t("console.submitted", { store: storeLabels.google, version: versionString });
        setStatusText(submitNotice, {
          level: gpNotSentForReview ? "warning" : "success"
        });
        succeeded = true;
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

  const syncStoreScreenshotsBeforeSubmit = async (store: StoreKind): Promise<boolean> => {
    const queueStore: StoreKind = activeBinding?.apple ? "apple" : "google";
    return screenshots.ucShotsSyncCloud(queueStore, { onlyStore: store });
  };

  const handleSubmitApple = () =>
    void runSubmitFlow(async () => {
      if (!(await pushMetadataRemote("apple", undefined, { requireComplete: true }))) return;
      if (!(await syncStoreScreenshotsBeforeSubmit("apple"))) return;
      await submitVersionForReview("apple");
    });

  const handleSubmitGoogle = () =>
    void runSubmitFlow(async () => {
      if (!(await pushMetadataRemote("google", undefined, { requireComplete: true }))) return;
      if (!(await syncStoreScreenshotsBeforeSubmit("google"))) return;
      await submitVersionForReview("google");
    });

  const handleSubmitBoth = () =>
    void runSubmitFlow(async () => {
      if (!(await pushMetadataRemote("apple", undefined, { requireComplete: true }))) return;
      if (!(await syncStoreScreenshotsBeforeSubmit("apple"))) return;
      if (!(await submitVersionForReview("apple"))) return;
      if (!(await pushMetadataRemote("google", undefined, { requireComplete: true }))) return;
      if (!(await syncStoreScreenshotsBeforeSubmit("google"))) return;
      await submitVersionForReview("google");
    });

  return {
    ucSubmitting,
    handleSubmitApple,
    handleSubmitGoogle,
    handleSubmitBoth
  };
}

export type ReviewSubmitActions = ReturnType<typeof useReviewSubmit>;
