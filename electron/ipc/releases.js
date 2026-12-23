import path from "node:path";
import {
  createAppleVersion,
  fetchAppleReviewDetail,
  listAppleBuilds,
  listAppleEncryptionDeclarations,
  pollAppleBuild,
  publishApple,
  readIpaVersions,
  renameAppleVersion,
  setAppleBuildCompliance,
  submitAppleForReview,
  uploadAppleBuild,
  upsertAppleReviewDetail
} from "../adapters/apple/index.js";
import {
  createGoogleDraftRelease,
  listGoogleBundles,
  publishGoogle,
  readAabVersions,
  uploadGoogleBundle
} from "../adapters/google/index.js";
import { errorMessage, resolveAccountId } from "../services/appCache.js";
import { assertAuthorizedFilePath, handleIpc } from "./security.js";

export function registerReleasesIpc() {
  handleIpc("appstore:create-version", async (_event, payload) => {
    const accountId = await resolveAccountId("apple", payload);
    return createAppleVersion({
      appleId: payload?.appleId || payload?.selectedAppId,
      versionString: payload?.versionString,
      copyright: payload?.copyright,
      releaseType: payload?.releaseType,
      usesIdfa: payload?.usesIdfa,
      accountId
    });
  });

  handleIpc("appstore:rename-version", async (_event, payload) => {
    const accountId = await resolveAccountId("apple", payload);
    return renameAppleVersion({
      appleId: payload?.appleId || payload?.selectedAppId,
      appStoreVersionId: payload?.appStoreVersionId,
      versionString: payload?.versionString,
      accountId
    });
  });

  handleIpc("appstore:upload-build", async (_event, payload = {}) => {
    const safePath = await assertAuthorizedFilePath(payload.artifactPath);
    const accountId = await resolveAccountId("apple", payload);
    return uploadAppleBuild({
      artifactPath: safePath,
      fileName: payload.fileName,
      appleId: payload.appleId || payload.selectedAppId,
      platform: payload.platform,
      accountId
    });
  });

  handleIpc("googleplay:create-draft-release", async (_event, payload = {}) => {
    const accountId = await resolveAccountId("google", payload);
    return createGoogleDraftRelease({
      packageName: payload.packageName || payload.selectedAppId,
      releaseName: payload.releaseName,
      track: payload.track || "production",
      accountId,
      mode: payload.mode === "rename" ? "rename" : "create",
      previousName: payload.previousName || ""
    });
  });

  handleIpc("googleplay:list-bundles", async (_event, payload = {}) => {
    const accountId = await resolveAccountId("google", payload);
    return listGoogleBundles({
      packageName: payload.packageName || payload.selectedAppId,
      accountId,
      limit: payload.limit || 3
    });
  });

  handleIpc("googleplay:upload-bundle", async (_event, payload = {}) => {
    const safePath = await assertAuthorizedFilePath(payload.artifactPath);
    const accountId = await resolveAccountId("google", payload);
    return uploadGoogleBundle({
      packageName: payload.packageName || payload.selectedAppId,
      artifactPath: safePath,
      accountId
    });
  });

  handleIpc("artifact:inspect", async (_event, payload = {}) => {
    const rawPath = String(payload?.path || "").trim();
    if (!rawPath) return { ok: false, reason: "missing artifact path" };
    let filePath = "";
    try {
      filePath = await assertAuthorizedFilePath(rawPath);
    } catch (err) {
      return { ok: false, reason: errorMessage(err) };
    }
    const ext = path.extname(filePath).toLowerCase();
    if (ext === ".ipa") {
      const result = await readIpaVersions(filePath);
      return result.ok
        ? {
            ok: true,
            kind: "ipa",
            versionString: result.cfBundleShortVersionString,
            buildVersion: result.cfBundleVersion
          }
        : { ok: false, kind: "ipa", reason: result.reason };
    }
    if (ext === ".aab") {
      const result = await readAabVersions(filePath);
      return result.ok
        ? { ok: true, kind: "aab", versionCode: result.versionCode, versionName: result.versionName }
        : { ok: false, kind: "aab", reason: result.reason };
    }
    return { ok: false, reason: `unsupported artifact type: ${ext || "unknown"}` };
  });

  handleIpc("deploy:publish", async (_event, payload) => {
    const store = payload?.store === "apple" ? "apple" : "google";
    const rawArtifactPath = String(payload?.artifactPath || "").trim();
    const artifactPath = rawArtifactPath ? await assertAuthorizedFilePath(rawArtifactPath) : "";
    const fileName = artifactPath ? path.basename(artifactPath) : "";
    const accountId = await resolveAccountId(store, payload);

    if (store === "google") {
      return publishGoogle({
        artifactPath,
        fileName,
        track: payload?.track,
        rollout: payload?.rollout,
        packageName: payload?.packageName || payload?.selectedAppId,
        versionString: payload?.versionString,
        accountId,
        versionCode: payload?.googleVersionCode,
        manualRelease: payload?.googleManualRelease,
        metadata: payload?.metadata
      });
    }
    return publishApple({
      artifactPath,
      fileName,
      track: payload?.track,
      appleId: payload?.appleId || payload?.selectedAppId,
      bundleId: payload?.bundleId,
      selectedAppId: payload?.selectedAppId,
      versionString: payload?.versionString,
      buildVersion: payload?.buildVersion,
      pollIntervalMs: payload?.pollIntervalMs,
      pollMaxMs: payload?.pollMaxMs,
      accountId
    });
  });

  handleIpc("appstore:poll-build", async (_event, payload) => {
    const accountId = await resolveAccountId("apple", payload);
    return pollAppleBuild({
      appleId: payload?.appleId || payload?.selectedAppId,
      versionString: payload?.versionString,
      buildVersion: payload?.buildVersion,
      buildId: payload?.buildId,
      uploadedAfter: payload?.uploadedAfter,
      once: payload?.once,
      pollIntervalMs: payload?.pollIntervalMs,
      pollMaxMs: payload?.pollMaxMs,
      accountId
    });
  });

  handleIpc("appstore:list-builds", async (_event, payload) => {
    const accountId = await resolveAccountId("apple", payload);
    return listAppleBuilds({
      appleId: payload?.appleId || payload?.selectedAppId,
      versionString: payload?.versionString,
      limit: payload?.limit,
      accountId
    });
  });

  handleIpc("appstore:submit-review", async (_event, payload) => {
    const accountId = await resolveAccountId("apple", payload);
    return submitAppleForReview({
      appleId: payload?.appleId || payload?.selectedAppId,
      appStoreVersionId: payload?.appStoreVersionId,
      buildId: payload?.buildId,
      platform: payload?.platform,
      exportCompliance: payload?.exportCompliance,
      accountId
    });
  });

  handleIpc("appstore:list-encryption-declarations", async (_event, payload) => {
    const accountId = await resolveAccountId("apple", payload);
    return listAppleEncryptionDeclarations({
      appleId: payload?.appleId || payload?.selectedAppId,
      accountId
    });
  });

  handleIpc("appstore:fetch-review-detail", async (_event, payload) => {
    const accountId = await resolveAccountId("apple", payload);
    return fetchAppleReviewDetail({
      appStoreVersionId: payload?.appStoreVersionId,
      accountId
    });
  });

  handleIpc("appstore:save-review-detail", async (_event, payload) => {
    const accountId = await resolveAccountId("apple", payload);
    return upsertAppleReviewDetail({
      appStoreVersionId: payload?.appStoreVersionId,
      draft: payload?.draft,
      existingId: payload?.existingId,
      accountId
    });
  });

  handleIpc("appstore:set-build-compliance", async (_event, payload) => {
    const accountId = await resolveAccountId("apple", payload);
    return setAppleBuildCompliance({
      buildId: payload?.buildId,
      exportCompliance: payload?.exportCompliance,
      accountId
    });
  });
}
