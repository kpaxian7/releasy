import path from "node:path";
import {
  deleteAppleScreenshot,
  reorderAppleScreenshots,
  uploadAppleScreenshots
} from "../adapters/apple/index.js";
import {
  deleteGoogleScreenshot,
  reorderGoogleScreenshots,
  uploadGoogleScreenshots
} from "../adapters/google/index.js";
import { errorMessage, resolveAccountId } from "../services/appCache.js";
import { inspectStoreImage, prepareStoreImage } from "../services/images.js";
import {
  isMockMode,
  mockDeleteAppleScreenshot,
  mockDeleteGoogleScreenshot,
  mockReorderAppleScreenshots,
  mockReorderGoogleScreenshots,
  mockUploadAppleScreenshots,
  mockUploadGoogleScreenshots
} from "../services/mockStore.js";
import { assertAuthorizedFilePath, handleIpc } from "./security.js";

async function uploadShotFiles(images, upload, { maxBytes } = /** @type {any} */ ({})) {
  const prepared = [];
  const failures = [];
  for (const image of Array.isArray(images) ? images : []) {
    let safePath;
    try {
      safePath = await assertAuthorizedFilePath(image?.filePath);
    } catch (err) {
      failures.push({
        shotId: image?.shotId,
        ok: false,
        reason: errorMessage(err)
      });
      continue;
    }
    const file = await prepareStoreImage(safePath).catch((err) => ({
      ok: /** @type {const} */ (false),
      reason: errorMessage(err),
      missing: false
    }));
    const sizeChanged =
      file.ok &&
      Number.isFinite(image?.width) &&
      Number.isFinite(image?.height) &&
      (file.width !== image.width || file.height !== image.height);
    if (sizeChanged) {
      failures.push({
        shotId: image?.shotId,
        ok: false,
        changedFile: true,
        reason: `file changed since it was added (was ${image.width}x${image.height}, now ${file.width}x${file.height})`
      });
    } else if (file.ok && maxBytes && file.bytes.length > maxBytes) {
      const actualMb = Number((file.bytes.length / 1024 / 1024).toFixed(1));
      const maxMb = Math.floor(maxBytes / 1024 / 1024);
      failures.push({
        shotId: image?.shotId,
        ok: false,
        tooLarge: true,
        actualMb,
        maxMb,
        reason: `file is ${actualMb.toFixed(1)} MB, over the store's ${maxMb} MB upload limit`
      });
    } else if (file.ok) {
      prepared.push({ ...image, filePath: safePath, bytes: file.bytes, fileName: file.fileName, mimeType: file.mimeType });
    } else {
      failures.push({ shotId: image?.shotId, ok: false, reason: file.reason, missingFile: file.missing === true });
    }
  }
  if (prepared.length === 0) {
    return {
      ok: false,
      reason: failures[0]?.reason || "no screenshots to upload",
      results: failures,
      logs: []
    };
  }
  const uploaded = await upload(prepared);
  if (failures.length === 0) return uploaded;
  return {
    ...uploaded,
    ...(uploaded.ok ? { partial: true, reason: uploaded.reason || failures[0].reason } : {}),
    results: [...(uploaded.results || []), ...failures]
  };
}

export function registerScreenshotsIpc() {
  handleIpc("shots:inspect", async (_event, payload) => {
    const paths = Array.isArray(payload?.paths) ? payload.paths.slice(0, 50) : [];
    const results = [];
    for (const filePath of paths) {
      try {
        const safePath = await assertAuthorizedFilePath(filePath);
        results.push(await inspectStoreImage(safePath));
      } catch (err) {
        results.push({
          ok: false,
          filePath,
          fileName: path.basename(String(filePath || "")),
          code: "invalid",
          reason: errorMessage(err)
        });
      }
    }
    return results;
  }, { onError: () => [] });

  handleIpc("appstore:upload-screenshots", async (_event, payload = {}) => {
    if (isMockMode()) {
      return uploadShotFiles(payload.images, async (images) =>
        mockUploadAppleScreenshots({
          appleId: payload.appleId || payload.selectedAppId,
          versionId: payload.appStoreVersionId,
          localeCode: payload.locale,
          images
        })
      );
    }
    const accountId = await resolveAccountId("apple", payload);
    return uploadShotFiles(payload.images, (images) =>
      uploadAppleScreenshots({
        appleId: payload.appleId || payload.selectedAppId,
        versionId: payload.appStoreVersionId,
        localeCode: payload.locale,
        accountId,
        images
      })
    );
  });

  handleIpc("appstore:delete-screenshot", async (_event, payload = {}) => {
    if (isMockMode()) return mockDeleteAppleScreenshot({ screenshotId: payload.screenshotId });
    const accountId = await resolveAccountId("apple", payload);
    return deleteAppleScreenshot({ screenshotId: payload.screenshotId, accountId });
  });

  handleIpc("appstore:reorder-screenshots", async (_event, payload = {}) => {
    if (isMockMode()) {
      return mockReorderAppleScreenshots({
        screenshotSetId: payload.screenshotSetId,
        orderedIds: payload.orderedIds
      });
    }
    const accountId = await resolveAccountId("apple", payload);
    return reorderAppleScreenshots({
      screenshotSetId: payload.screenshotSetId,
      orderedIds: payload.orderedIds,
      accountId
    });
  });

  handleIpc("googleplay:upload-screenshots", async (_event, payload = {}) => {
    if (isMockMode()) {
      return uploadShotFiles(
        payload.images,
        async (images) =>
          mockUploadGoogleScreenshots({
            packageName: payload.packageName || payload.selectedAppId,
            language: payload.locale,
            images
          }),
        { maxBytes: 15_728_640 }
      );
    }
    const accountId = await resolveAccountId("google", payload);
    return uploadShotFiles(
      payload.images,
      (images) =>
        uploadGoogleScreenshots({
          packageName: payload.packageName || payload.selectedAppId,
          language: payload.locale,
          accountId,
          images
        }),
      { maxBytes: 15_728_640 }
    );
  });

  handleIpc("googleplay:delete-screenshot", async (_event, payload = {}) => {
    if (isMockMode()) {
      return mockDeleteGoogleScreenshot({
        packageName: payload.packageName || payload.selectedAppId,
        imageId: payload.imageId,
        imageUrl: payload.imageUrl,
        items: payload.items
      });
    }
    const accountId = await resolveAccountId("google", payload);
    return deleteGoogleScreenshot({
      packageName: payload.packageName || payload.selectedAppId,
      language: payload.language,
      imageType: payload.imageType,
      imageId: payload.imageId,
      imageUrl: payload.imageUrl,
      items: payload.items,
      accountId
    });
  });

  handleIpc("googleplay:reorder-screenshots", async (_event, payload = {}) => {
    if (isMockMode()) {
      return mockReorderGoogleScreenshots({
        packageName: payload.packageName || payload.selectedAppId,
        language: payload.language,
        imageType: payload.imageType,
        orderedIds: payload.orderedIds
      });
    }
    const accountId = await resolveAccountId("google", payload);
    return reorderGoogleScreenshots({
      packageName: payload.packageName || payload.selectedAppId,
      language: payload.language,
      imageType: payload.imageType,
      orderedIds: payload.orderedIds,
      orderedUrls: payload.orderedUrls,
      accountId
    });
  });
}
