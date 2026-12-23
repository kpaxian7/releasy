const { contextBridge, ipcRenderer, webUtils } = require("electron");

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

contextBridge.exposeInMainWorld("releasy", {
  getWorkspace: () => invoke("workspace:get"),
  selectFile: (options) => invoke("file:select", options),
  selectFiles: (options) => invoke("file:select-many", options),
  statFile: (filePath) => invoke("file:stat", filePath),
  // 拖拽上传：把 File 解析成本机绝对路径，并同步向主进程登记该路径到受控读取白名单
  getPathForFile: (file) => {
    const resolved = webUtils.getPathForFile(file);
    if (resolved) {
      ipcRenderer.send("file:authorize-dropped", resolved);
    }
    return resolved;
  },
  bindAppleCredentials: (payload) => invoke("credentials:bind-apple", payload),
  importCredentialFile: (payload) => invoke("credentials:import-file", payload),
  getCredentialSummary: (store) => invoke("credentials:summary", store),
  listAccounts: () => invoke("accounts:list"),
  removeAccount: (payload) => invoke("accounts:remove", payload),
  loadCachedApps: () => invoke("store:app-cache"),
  listApps: (payload) => invoke("store:list-apps", payload),
  listVersions: (payload) => invoke("store:list-versions", payload),
  saveMetadata: (payload) => invoke("metadata:save", payload),
  saveMetadataDraft: (payload) => invoke("metadata:save-draft", payload),
  inspectShotFiles: (payload) => invoke("shots:inspect", payload),
  getMetadataDraft: (payload) => invoke("metadata:get-draft", payload),
  clearMetadataDraft: (payload) => invoke("metadata:clear-draft", payload),
  clearMetadataDraftsByPrefix: (payload) => invoke("metadata:clear-drafts-by-prefix", payload),
  fetchRemoteMetadata: (payload) => invoke("metadata:fetch-remote", payload),
  createAppStoreVersion: (payload) => invoke("appstore:create-version", payload),
  renameAppStoreVersion: (payload) => invoke("appstore:rename-version", payload),
  translate: (payload) => invoke("translation:translate", payload),
  publish: (payload) => invoke("deploy:publish", payload),
  pollAppStoreBuild: (payload) => invoke("appstore:poll-build", payload),
  listAppStoreBuilds: (payload) => invoke("appstore:list-builds", payload),
  listAppStoreEncryptionDeclarations: (payload) => invoke("appstore:list-encryption-declarations", payload),
  setAppStoreBuildCompliance: (payload) => invoke("appstore:set-build-compliance", payload),
  submitAppStoreForReview: (payload) => invoke("appstore:submit-review", payload),
  fetchAppStoreReviewDetail: (payload) => invoke("appstore:fetch-review-detail", payload),
  saveAppStoreReviewDetail: (payload) => invoke("appstore:save-review-detail", payload),
  loadPrefs: () => invoke("prefs:load"),
  savePrefs: (payload) => invoke("prefs:save", payload),
  uploadAppStoreScreenshots: (payload) => invoke("appstore:upload-screenshots", payload),
  deleteAppStoreScreenshot: (payload) => invoke("appstore:delete-screenshot", payload),
  reorderAppStoreScreenshots: (payload) => invoke("appstore:reorder-screenshots", payload),
  deleteGooglePlayScreenshot: (payload) => invoke("googleplay:delete-screenshot", payload),
  reorderGooglePlayScreenshots: (payload) => invoke("googleplay:reorder-screenshots", payload),
  uploadAppStoreBuild: (payload) => invoke("appstore:upload-build", payload),
  uploadGooglePlayScreenshots: (payload) => invoke("googleplay:upload-screenshots", payload),
  createGooglePlayDraftRelease: (payload) => invoke("googleplay:create-draft-release", payload),
  uploadGooglePlayBundle: (payload) => invoke("googleplay:upload-bundle", payload),
  listGooglePlayBundles: (payload) => invoke("googleplay:list-bundles", payload),
  inspectArtifact: (payload) => invoke("artifact:inspect", payload),
  getAiConfig: (payload) => invoke("ai:get-config", payload),
  saveAiConfig: (payload) => invoke("ai:save-config", payload),
  testAiConfig: (payload) => invoke("ai:test-config", payload)
});
