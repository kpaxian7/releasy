export type UiLanguage = "zh-CN" | "en";

export const uiLanguageOptions: { value: UiLanguage; label: string }[] = [
  { value: "zh-CN", label: "简体中文" },
  { value: "en", label: "English" }
];

export function detectBrowserUiLanguage(): UiLanguage {
  if (typeof navigator !== "undefined") {
    const lang = (navigator.language || "").trim().toLowerCase();
    if (lang) return lang.startsWith("zh") ? "zh-CN" : "en";
  }
  return "zh-CN";
}

export const DEFAULT_UI_LANGUAGE: UiLanguage = detectBrowserUiLanguage();

type Entry = Record<UiLanguage, string>;

export const dictionary = {
  "common.unnamedApp": { "zh-CN": "未命名应用", "en": "Untitled app" },
  "common.none": { "zh-CN": "无", "en": "None" },
  "common.notLoaded": { "zh-CN": "未读取", "en": "Not loaded" },
  "common.cancel": { "zh-CN": "取消", "en": "Cancel" },
  "common.close": { "zh-CN": "关闭", "en": "Close" },

  "status.ready": { "zh-CN": "本地工作台已就绪", "en": "Local workspace ready" },
  "status.aabUploading": { "zh-CN": "正在上传 AAB 到 Google Play…", "en": "Uploading AAB to Google Play…" },
  "status.aabUploaded": { "zh-CN": "AAB 已上传（版本号 {code}），发布时直接使用", "en": "AAB uploaded (versionCode {code}); used directly at publish" },
  "status.aabUploadFailed": { "zh-CN": "AAB 上传失败：{reason}", "en": "AAB upload failed: {reason}" },
  "status.encryptionAvailable": { "zh-CN": "系统加密存储可用", "en": "System encrypted storage available" },
  "status.encryptionUnavailable": { "zh-CN": "系统加密存储不可用", "en": "System encrypted storage unavailable" },
  "status.operationFailed": { "zh-CN": "操作失败", "en": "Operation failed" },
  "status.appListLoading": {
    "zh-CN": "正在读取账号应用...",
    "en": "Loading account apps..."
  },
  "status.appListAutoLoading": {
    "zh-CN": "正在恢复 {store} 账号应用列表...",
    "en": "Restoring {store} account apps..."
  },
  "status.cachedAppsReady": {
    "zh-CN": "已恢复本地账号应用列表",
    "en": "Restored cached account apps"
  },
  "status.cachedAppsRestored": {
    "zh-CN": "已从本地恢复 {account} 的 {count} 个应用",
    "en": "Restored {count} cached app(s) for {account}"
  },
  "status.appListFailed": {
    "zh-CN": "应用列表读取失败（{reason}）",
    "en": "Failed to load app list ({reason})"
  },
  "status.googleReportingApiDisabled": {
    "zh-CN": "Google Play Developer Reporting API 未启用。Releasy 靠它列出账号下的应用，请在 Google Cloud 启用后再刷新。",
    "en": "Google Play Developer Reporting API is not enabled. Releasy needs it to list your apps. Enable it in Google Cloud, then refresh."
  },
  "status.googlePublisherApiDisabled": {
    "zh-CN": "Google Play Android Developer API 未启用。Releasy 靠它读写应用内容，进入应用、同步和发布都会失败，请在 Google Cloud 启用后再刷新。",
    "en": "Google Play Android Developer API is not enabled. Releasy needs it to read and update your apps, so opening an app, syncing and publishing will fail. Enable it in Google Cloud, then refresh."
  },
  "status.googlePublisherDenied": {
    "zh-CN": "Android Developer API 拒绝了访问（{reason}）。应用列表能读到，但进入应用、同步和发布可能失败。请在 Play Console 的「用户和权限」确认教程第 5 步的 4 项都已勾选，授权生效后再刷新。",
    "en": "The Android Developer API denied access ({reason}). The app list loads, but opening an app, syncing and publishing may fail. Check all 4 permissions from step 5 of the guide under “Users and permissions” in Play Console, then refresh once they apply."
  },
  "status.googleAuthRejected": {
    "zh-CN": "Google 拒绝了这把服务账号密钥（{reason}）。请确认密钥没有被删除或停用、服务账号还在、电脑时间准确；刚创建的密钥可能要等一两分钟才能用。",
    "en": "Google rejected this service account key ({reason}). Check that the key hasn't been deleted or disabled, the service account still exists, and your computer's clock is correct. A new key can take a minute or two to start working."
  },
  "status.googleKeyNotSaved": { "zh-CN": "密钥没有保存。{reason}", "en": "The key wasn't saved. {reason}" },
  "status.googleNetworkFailed": {
    "zh-CN": "连不上 googleapis.com（{reason}）。在中国大陆需要开启全局或 TUN 模式的代理，连通后再刷新。",
    "en": "Can't reach googleapis.com ({reason}). If your network blocks it, use a global or TUN-mode proxy, then refresh."
  },
  "status.googleNoApps": {
    "zh-CN": "这个服务账号暂时读不到任何应用，这不代表账号下没有应用。Play Console 的授权通常 24 小时内生效，也可能超过 36 小时。请确认应用已在 Play Console 创建、已邀请这个服务账号并勾选了教程第 5 步的权限，稍后再刷新。",
    "en": "This service account can't see any apps yet, which doesn't mean the account has none. Play Console permissions usually apply within 24 hours but can take more than 36. Check that the app exists in Play Console and that you invited this service account with the permissions from step 5 of the guide, then refresh later."
  },
  "status.appListNoApps": {
    "zh-CN": "账号下没有读取到可管理应用",
    "en": "No manageable apps found under this account"
  },
  "status.appListCount": {
    "zh-CN": "已读取 {count} 个应用，请选择一个进入工作台",
    "en": "Loaded {count} apps. Select one to continue."
  },
  "status.apiNotReadyForApps": {
    "zh-CN": "Electron API 未就绪，无法读取应用列表",
    "en": "Electron API is not ready; cannot read app list"
  },
  "status.apiNotReadyForRemote": {
    "zh-CN": "Electron API 未就绪，无法读取线上信息",
    "en": "Electron API is not ready; cannot read remote metadata"
  },
  "status.remoteFetchFailed": {
    "zh-CN": "线上信息读取失败（{reason}）",
    "en": "Failed to fetch remote metadata ({reason})"
  },
  "status.remoteFetchPartial": {
    "zh-CN": "部分线上信息未能读取（{sections}），其余已载入；可点重试",
    "en": "Some remote metadata failed to load ({sections}); the rest loaded. Retry to fill the gaps."
  },
  "status.remoteFetched": {
    "zh-CN": "已拉取 {store} 线上信息",
    "en": "Fetched {store} remote metadata"
  },
  "status.versionRestored": {
    "zh-CN": "已从本地缓存恢复该版本信息",
    "en": "Restored this version from local cache"
  },
  "status.metaSavedLocal": {
    "zh-CN": "{store} 元数据已保存为本地副本",
    "en": "{store} metadata saved as a local copy"
  },
  "status.metaPushedRemote": {
    "zh-CN": "{store} 元数据已保存本地副本并同步到云端",
    "en": "{store} metadata saved locally and synced to cloud"
  },
  "status.metaPushedRemotePartial": {
    "zh-CN": "{store} 元数据已保存本地副本，部分云端同步被跳过（{reason}）",
    "en": "{store} metadata saved locally; part of cloud sync was skipped ({reason})"
  },
  "status.metaSavedLocalFallback": {
    "zh-CN": "已保存本地副本，云端同步失败（{reason}）",
    "en": "Saved local copy; cloud sync failed ({reason})"
  },
  "status.appSelected": {
    "zh-CN": "已选择 {name}",
    "en": "Selected {name}"
  },
  "status.apiNotReadyForVersion": {
    "zh-CN": "Electron API 未就绪，无法创建 App Store 版本",
    "en": "Electron API is not ready; cannot create App Store version"
  },
  "status.createVersionFailed": {
    "zh-CN": "创建版本失败（{reason}）",
    "en": "Failed to create version ({reason})"
  },
  "status.createVersionFailedLog": {
    "zh-CN": "创建版本失败：{reason}",
    "en": "Failed to create version: {reason}"
  },
  "status.versionCreated": {
    "zh-CN": "已创建 App Store 版本 {version}",
    "en": "Created App Store version {version}"
  },
  "status.versionCreatedInherited": {
    "zh-CN": "已创建 App Store 版本 {version} · 已带入上一版本的基础信息(更新内容除外),请检查后同步云端",
    "en": "Created App Store version {version} · inherited the previous version's basic info (except What's New); review and sync"
  },
  "status.versionRenamed": {
    "zh-CN": "版本号已更新为 {version}",
    "en": "Version renamed to {version}"
  },
  "status.renameVersionFailed": {
    "zh-CN": "修改版本号失败（{reason}）",
    "en": "Failed to rename version ({reason})"
  },
  "status.renameVersionUnavailable": {
    "zh-CN": "改名接口暂不可用，请关闭并重新启动 Releasy",
    "en": "Rename API unavailable — please quit and relaunch Releasy"
  },
  "status.publishPreparing": {
    "zh-CN": "正在准备发布任务...",
    "en": "Preparing publish task..."
  },
  "status.publishAdapterReady": {
    "zh-CN": "发布适配器已完成准备",
    "en": "Publish adapter is ready"
  },
  "status.appStoreBuildProcessing": {
    "zh-CN": "IPA 已上传，App Store Connect 正在处理构建...",
    "en": "IPA uploaded. App Store Connect is processing the build..."
  },
  "status.appStoreBuildReady": {
    "zh-CN": "构建处理完成，可以设置合规信息并提交审核",
    "en": "Build processed. Set compliance details and submit for review."
  },
  "status.appStoreBuildFailed": {
    "zh-CN": "构建上传或处理失败（{reason}）",
    "en": "Build upload or processing failed ({reason})"
  },
  "status.googlePublishFailed": {
    "zh-CN": "Google Play 提交失败（{reason}）",
    "en": "Google Play submit failed ({reason})"
  },
  "status.appStoreSubmitFailed": {
    "zh-CN": "提交审核失败（{reason}）",
    "en": "Failed to submit for review ({reason})"
  },
  "status.appStoreReviewSubmitted": {
    "zh-CN": "已提交 App Store 审核",
    "en": "Submitted for App Store review"
  },
  "status.apiNotReadyDesktopRequired": {
    "zh-CN": "Electron API 未就绪，请通过桌面客户端运行",
    "en": "Electron API is not ready; please run the desktop app"
  },
  "status.appleBoundNoMatch": {
    "zh-CN": "App Store Connect 绑定成功，但没有找到匹配的应用",
    "en": "App Store Connect bound, but no matching apps were found"
  },
  "status.appleBoundCount": {
    "zh-CN": "App Store Connect 已绑定，读取到 {count} 个应用，请选择一个进入工作台",
    "en": "App Store Connect bound; loaded {count} apps. Select one to continue."
  },
  "status.appleKeyReplaced": {
    "zh-CN": "密钥已更换，{count} 个绑定已改用新密钥",
    "en": "Key replaced. Bindings moved to the new key: {count}"
  },
  "status.remoteAssetsFetched": {
    "zh-CN": "已刷新线上素材，读取到 {count} 个预览/截图",
    "en": "Remote assets refreshed; found {count} preview/screenshot item(s)"
  },
  "status.remoteAssetsNoScreenshots": {
    "zh-CN": "已刷新线上素材，当前版本没有可用预览或截图",
    "en": "Remote assets refreshed; no previews or screenshots are available for this version"
  },

  "sidebar.settingsEntry": { "zh-CN": "账号与设置", "en": "Accounts & Settings" },
  "sidebar.switchApp": { "zh-CN": "切换应用", "en": "Switch app" },
  "sidebar.chooseApp": { "zh-CN": "选择应用", "en": "Choose app" },

  "notice.regionLabel": { "zh-CN": "通知", "en": "Notifications" },
  "notice.level.success": { "zh-CN": "已完成", "en": "Done" },
  "notice.level.info": { "zh-CN": "提示", "en": "Note" },
  "notice.level.warning": { "zh-CN": "需要注意", "en": "Heads up" },
  "notice.level.error": { "zh-CN": "出错了", "en": "Something went wrong" },
  "notice.logTitle": { "zh-CN": "消息记录", "en": "Activity" },
  "notice.clear": { "zh-CN": "清空", "en": "Clear" },
  "notice.empty": { "zh-CN": "暂无消息", "en": "No messages yet" },

  "binding.viewGuide": { "zh-CN": "查看获取步骤", "en": "How to get credentials" },

  "settings.currentAccount": { "zh-CN": "使用中", "en": "Active" },
  "settings.replaceKey": { "zh-CN": "更换密钥", "en": "Replace key" },
  "settings.replaceKeyTip": {
    "zh-CN": "密钥丢失或轮换时使用，已绑定的应用不用重新绑定",
    "en": "Use this when a key is lost or rotated. Your bound apps stay bound"
  },
  "settings.removeAccount": { "zh-CN": "移除", "en": "Remove" },
  "settings.removeAccountConfirm": { "zh-CN": "确认移除(删除该账号凭据)", "en": "Confirm (delete credentials)" },
  "settings.removeAccountTip": {
    "zh-CN": "移除关联账号将删除该商店账号的全部凭据配置",
    "en": "Removing an account deletes all of its stored credentials"
  },
  "settings.bindOnBindingPage": {
    "zh-CN": "凭据绑定在「发布工作台 → 应用绑定页」对应列完成。",
    "en": "Bind credentials in the Release Console binding page."
  },

  "binding.emptyList": { "zh-CN": "暂无应用", "en": "No apps yet" },
  "binding.enter": { "zh-CN": "进入工作台", "en": "Open console" },
  "binding.unbind": { "zh-CN": "解绑", "en": "Unbind" },
  "binding.created": { "zh-CN": "已创建绑定「{name}」", "en": "Binding \"{name}\" created" },
  "binding.deleted": { "zh-CN": "已解绑「{name}」，相关草稿已作废", "en": "\"{name}\" unbound; drafts discarded" },
  "binding.bindAndEnter": { "zh-CN": "配对并绑定", "en": "Pair & bind" },
  "binding.storeTagApple": { "zh-CN": "iOS", "en": "iOS" },
  "binding.storeTagGoogle": { "zh-CN": "Android", "en": "Android" },
  "binding.drawerMissingBody": { "zh-CN": "它可能只在 {store} 上架。先单独绑定，以后在应用的「···」菜单里补绑 {other}。", "en": "It may only be on {store}. Bind it on its own and pair {other} later from the app's ··· menu." },
  "binding.drawerMissingTitle": { "zh-CN": "{other} 里没有这个应用？", "en": "Not on {other}?" },
  "binding.drawerHidden": { "zh-CN": "{store} 里共 {total} 个应用，已绑定的 {hidden} 个不显示。", "en": "{total} apps on {store}; {hidden} already bound are hidden." },
  "binding.drawerSimilar": { "zh-CN": "名称相近", "en": "similar name" },
  "binding.drawerInPair": { "zh-CN": "已和 {store}「{name}」排成一对", "en": "lined up with {store} \"{name}\"" },
  "binding.drawerEmpty": { "zh-CN": "没有可选的应用。", "en": "No apps to choose from." },
  "binding.drawerSearch": { "zh-CN": "搜索 {store} 应用", "en": "Search {store} apps" },
  "binding.drawerPickBelow": { "zh-CN": "{store} · 从下方选一个", "en": "{store} · pick one below" },
  "binding.drawerTitle": { "zh-CN": "给「{name}」找 {store} 里的同一个应用", "en": "Find \"{name}\" on {store}" },
  "binding.drawerEyebrowComplete": { "zh-CN": "补绑", "en": "Complete pair" },
  "binding.drawerEyebrow": { "zh-CN": "配对", "en": "Pair" },
  "binding.unbindKeep": { "zh-CN": "商店里的应用、已提交和已上架的版本都不受影响，之后可以重新绑定。", "en": "The store apps and any submitted or live versions are not affected. You can bind them again later." },
  "binding.unbindBody": { "zh-CN": "它在 Releasy 里的草稿、语言设置和本地截图队列会一起清除。", "en": "Its drafts, language settings and local screenshot queue in Releasy will be cleared." },
  "binding.unbindTitle": { "zh-CN": "解绑「{name}」？", "en": "Unbind \"{name}\"?" },
  "binding.googleNoticeListFailed": { "zh-CN": "Google Play 已连接，但应用列表读取失败", "en": "Google Play is connected, but its app list couldn't be loaded" },
  "binding.googleNoticeNoApps": { "zh-CN": "Google Play 已连接，但还没读到应用", "en": "Google Play is connected, but no apps are visible yet" },
  "binding.googleNoticePublisher": { "zh-CN": "Google Play 已连接，但 Android Developer API 不可用", "en": "Google Play is connected, but the Android Developer API isn't available" },
  "binding.googleNoticeReimport": { "zh-CN": "换一个密钥文件", "en": "Use another key file" },
  "binding.connectAppleNote": {
    "zh-CN": "填写 Issuer ID 与 Key ID，并上传从 App Store Connect 下载的 .p8 私钥文件。",
    "en": "Enter your Issuer ID and Key ID, then select the .p8 private key file downloaded from App Store Connect."
  },
  "binding.connectGoogleNote": { "zh-CN": "选择 Google Cloud 服务账号的 .json 密钥文件。", "en": "Choose the .json key file of a Google Cloud service account." },
  "binding.connectHint": { "zh-CN": "连接后才能读取 {store} 里的应用。", "en": "Connect to read your {store} apps." },
  "binding.connectTitle": { "zh-CN": "连接 {store}", "en": "Connect {store}" },
  "binding.replaceKeyTitle": { "zh-CN": "更换 App Store 密钥", "en": "Replace App Store key" },
  "binding.replaceKeyHint": {
    "zh-CN": "同一 Issuer ID 的新密钥会接替旧密钥，已绑定的应用不用重新绑定。",
    "en": "A new key with the same Issuer ID takes over, and your bound apps keep working."
  },
  "binding.replaceKeyOtherTeam": {
    "zh-CN": "Issuer ID 不同时会作为新账号添加，已有绑定不变。",
    "en": "A different Issuer ID is added as a new account, and existing bindings stay as they are."
  },
  "binding.replaceKeySubmit": { "zh-CN": "更换密钥", "en": "Replace key" },
  "binding.replaceKeySaveFailed": {
    "zh-CN": "绑定迁移没有保存成功，请重新提交一次。",
    "en": "Couldn't save the binding migration. Please submit again."
  },
  "binding.notFoundHint": { "zh-CN": "没找到？先在 App Store Connect 或 Play Console 里创建应用，再点「刷新商店应用」。", "en": "Missing an app? Create it in App Store Connect or Play Console, then click Refresh store apps." },
  "binding.slotNeedsAccount": { "zh-CN": "连接 {store} 后才能配对", "en": "Connect {store} to pair" },
  "binding.slotPick": { "zh-CN": "选择 {store} 应用", "en": "Select {store} app" },
  "binding.bindOnly": { "zh-CN": "仅绑定 {store}", "en": "Bind {store} only" },
  "binding.bindPair": { "zh-CN": "绑定", "en": "Bind" },
  "binding.notSame": { "zh-CN": "不是同一个", "en": "Not the same app" },
  "binding.sameName": { "zh-CN": "名称相同", "en": "Same name" },
  "binding.allBound": { "zh-CN": "商店里的应用都绑定好了。", "en": "Every store app is bound." },
  "binding.pendingEnterHint": {
    "zh-CN": "绑定应用后，点击已绑定条目即可进入发布工作台",
    "en": "Bind an app below, then click the bound row to open the release console"
  },
  "binding.pendingHint": { "zh-CN": "商店里读到、还没绑定的应用。名称相同的两端已排在同一行，点「绑定」才会生效。", "en": "Store apps that aren't bound yet. Apps with the same name on both stores share a row; nothing is bound until you click Bind." },
  "binding.pendingTitle": { "zh-CN": "待绑定", "en": "Not bound yet" },
  "binding.pairOtherEnd": { "zh-CN": "补绑 {store} 应用…", "en": "Pair a {store} app…" },
  "binding.unbindMenu": { "zh-CN": "解绑…", "en": "Unbind…" },
  "binding.moreActions": { "zh-CN": "「{name}」的更多操作", "en": "More actions for \"{name}\"" },
  "binding.notBound": { "zh-CN": "未绑定", "en": "Not bound" },
  "binding.noMatch": { "zh-CN": "没有匹配的应用。", "en": "No matching apps." },
  "binding.boundTitle": { "zh-CN": "已绑定", "en": "Bound" },
  "binding.refreshStores": { "zh-CN": "刷新商店应用", "en": "Refresh store apps" },
  "binding.searchPlaceholder": { "zh-CN": "搜索名称、Bundle ID 或包名", "en": "Search name, bundle ID or package" },
  "binding.searchLabel": { "zh-CN": "搜索应用", "en": "Search apps" },
  "binding.firstSubtitleNoAccount": { "zh-CN": "先连接商店账号，Releasy 才能读取你的应用。", "en": "Connect a store account first so Releasy can read your apps." },
  "binding.firstSubtitle": { "zh-CN": "读到 App Store {apple} 个、Google Play {google} 个应用。名称相同的已经排在同一行，逐个确认就行；只在一个商店上架的应用可以单独绑定。", "en": "Found {apple} App Store and {google} Google Play apps. Apps with the same name are lined up in one row—confirm each pair. Apps on only one store can be bound on their own." },
  "binding.pendingTooltip": {
    "zh-CN": "商店里读到但尚未绑定的应用；同名应用已自动并排，点击「绑定」生效后点击已绑定条目即可进入发布工作台",
    "en": "Unbound store apps. Same-name apps share a row; click Bind to confirm, then click the bound row to open the release console"
  },
  "binding.brandTagline": {
    "zh-CN": "Release, made easy",
    "en": "Release, made easy"
  },
  "binding.firstTitle": { "zh-CN": "把两个商店里的应用配成对", "en": "Pair your apps across both stores" },
  "binding.subtitle": { "zh-CN": "点一行进入发布工作台。商店里还没绑定的应用排在下方「待绑定」。", "en": "Click a row to open its release console. Store apps that aren't bound yet are listed under \"Not bound yet\"." },
  "binding.title": { "zh-CN": "选择应用", "en": "Choose an app" },

  "uc.currentApp": { "zh-CN": "当前应用", "en": "Current app" },
  "uc.switch": { "zh-CN": "切换", "en": "Switch" },
  "uc.releases": { "zh-CN": "发布列表", "en": "Releases" },
  "uc.refreshReleases": { "zh-CN": "刷新发布列表", "en": "Refresh releases" },
  "uc.releasesLoading": { "zh-CN": "正在读取两端版本…", "en": "Loading versions..." },
  "uc.noReleases": { "zh-CN": "暂无发布，点下方创建", "en": "No releases yet" },
  "uc.editing": { "zh-CN": "编辑中", "en": "Editing" },
  "uc.newRelease": { "zh-CN": "创建新发布", "en": "New release" },
  "uc.releaseTitle": { "zh-CN": "发布 {version}", "en": "Release {version}" },
  "uc.releaseWord": { "zh-CN": "发布", "en": "Release" },
  "uc.noReleaseSelected": { "zh-CN": "选择或创建一个发布", "en": "Pick or create a release" },
  "uc.versionsLoadFailed": { "zh-CN": "版本拉取失败", "en": "Failed to load versions" },
  "uc.retry": { "zh-CN": "重试", "en": "Retry" },
  "uc.releasesStale": {
    "zh-CN": "刷新失败 · 显示的是上次结果",
    "en": "Refresh failed · showing last result"
  },
  "uc.versionsLoadFailedStore": {
    "zh-CN": "{store} 版本加载失败,该端内容暂未显示",
    "en": "{store} versions failed to load; its content is hidden"
  },
  "uc.stepsAria": { "zh-CN": "发布步骤", "en": "Release steps" },
  "uc.step1": { "zh-CN": "基础信息", "en": "Basic info" },
  "uc.step2": { "zh-CN": "更新内容", "en": "What's new" },
  "uc.step3": { "zh-CN": "截图素材", "en": "Screenshots" },
  "uc.step4": { "zh-CN": "安装包与提交", "en": "Builds & submit" },
  "uc.stepPending": { "zh-CN": "待完善", "en": "Pending" },
  "uc.stepComing": { "zh-CN": "建设中", "en": "Coming" },
  "uc.stepComplete": { "zh-CN": "完整", "en": "Complete" },
  "uc.stepShotsMissing": { "zh-CN": "缺 {count} 项", "en": "{count} missing" },
  "uc.stepShotsReady": { "zh-CN": "就绪", "en": "Ready" },
  "uc.stepSubmittable": { "zh-CN": "可提交", "en": "Submittable" },
  "uc.field.appName": { "zh-CN": "应用名称", "en": "App name" },
  "uc.field.subtitle": { "zh-CN": "副标题", "en": "Subtitle" },
  "uc.field.shortDesc": { "zh-CN": "简短描述", "en": "Short description" },
  "uc.field.keywords": { "zh-CN": "关键词", "en": "Keywords" },
  "uc.field.promotionalText": { "zh-CN": "宣传文本", "en": "Promotional text" },
  "uc.field.desc": { "zh-CN": "应用描述", "en": "Description" },
  "uc.field.whatsnew": { "zh-CN": "更新说明", "en": "What's new" },
  "uc.field.privacyUrl": { "zh-CN": "隐私政策 URL", "en": "Privacy policy URL" },
  "uc.field.supportUrl": { "zh-CN": "技术支持 URL", "en": "Support URL" },
  "uc.field.websiteUrl": { "zh-CN": "营销网址", "en": "Marketing URL" },
  "uc.field.copyright": { "zh-CN": "版权", "en": "Copyright" },
  "uc.field.contactEmail": { "zh-CN": "联系邮箱", "en": "Contact email" },
  "uc.field.contactPhone": { "zh-CN": "联系电话", "en": "Contact phone" },
  "uc.field.contactWebsite": { "zh-CN": "联系网站", "en": "Contact website" },
  "uc.field.category": { "zh-CN": "应用分类", "en": "Category" },
  "uc.tagBoth": { "zh-CN": "双端", "en": "Both stores" },
  "uc.tagOnly": { "zh-CN": "仅 {store}", "en": "{store} only" },
  "uc.tagTipBoth": {
    "zh-CN": "双端共用字段：编辑一次，提交时会同时进入 App Store 与 Google Play。",
    "en": "Shared field: edit once and it is submitted to both App Store and Google Play."
  },
  "uc.tagTipOnly": {
    "zh-CN": "{store} 专属字段：仅 {store} 有此字段，提交时只会进入 {store}。",
    "en": "{store}-only field: it exists on {store} only and is submitted there."
  },
  "uc.tagTipSingle": {
    "zh-CN": "当前为单端绑定，该字段将提交到 {store}。",
    "en": "Single-store binding: this field is submitted to {store}."
  },
  "uc.syncCloud": { "zh-CN": "同步云端", "en": "Sync to cloud" },
  "uc.syncNoChanges": { "zh-CN": "无改动,已是最新,无需上传", "en": "No changes — already up to date" },
  "uc.lockedTipAll": {
    "zh-CN": "当前选中的版本均处于只读锁定状态（审核中或已上架）；如需修改请新建版本",
    "en": "Selected store versions are locked (in review or live). Create a new release to make changes."
  },
  "uc.lockedTipStore": {
    "zh-CN": "{store} 当前选中的版本处于只读锁定状态（审核中或已上架），可在左侧切换至草稿版本或创建新发布后修改",
    "en": "The selected {store} version is locked (in review or live). Switch to an editable draft or create a new release on the left."
  },
  "uc.railTipLabel": { "zh-CN": "存在不可编辑的版本", "en": "Locked version selected" },
  "uc.railTipBothLocked": {
    "zh-CN": "当前 App Store 与 Google Play 选中的版本均不可编辑，工作台处于只读状态。如需修改内容，请新建发布版本。",
    "en": "Both selected versions are locked, so the workbench is read-only. Create a new release to make changes."
  },
  "uc.railTipOneLocked": {
    "zh-CN": "当前 {store} 选中的版本不可编辑，该端内容为只读。如需修改 {store} 的内容，请为其新建发布版本。",
    "en": "The selected {store} version is locked and read-only. Create a new {store} release to make changes."
  },
  "uc.lockOn": { "zh-CN": "已锁定:两端同步,改一处两端同时改", "en": "Locked: synced — editing one updates both" },
  "uc.lockOff": { "zh-CN": "未锁定:两端各自独立编辑", "en": "Unlocked: each store edited independently" },
  "uc.lockDisabledTip": {
    "zh-CN": "某端选中的版本已发布(只读),无法把两端锁成同步;切到可编辑版本或新建发布后再锁",
    "en": "A selected version is live (read-only); can't lock both sides in sync. Pick an editable version or create a new release first."
  },
  "uc.actionSplitTip": {
    "zh-CN": "让两端分开填写不同内容",
    "en": "Let the two stores hold different content"
  },
  "uc.actionUnsplitTip": {
    "zh-CN": "合并两端,改回一致(以 App Store 内容为准)",
    "en": "Merge both stores back to identical (using App Store content)"
  },
  "uc.pendingPlaceholder": {
    "zh-CN": "待翻译 · 点「翻译全部」或手动输入",
    "en": "Pending · use Translate all or type manually"
  },
  "uc.localeBarTitle": { "zh-CN": "本地化", "en": "Localization" },
  "uc.localeBarShared": { "zh-CN": "语言集全步骤共用", "en": "Shared across all steps" },
  "uc.translateAll": { "zh-CN": "翻译全部", "en": "Translate all" },
  "uc.translating": { "zh-CN": "翻译中…", "en": "Translating..." },
  "uc.syncingCloud": { "zh-CN": "正在同步云端…", "en": "Syncing to cloud..." },
  "uc.submittingReview": { "zh-CN": "正在提交审核…", "en": "Submitting for review..." },
  "uc.submittingReviewHint": {
    "zh-CN": "正在推送内容并提交到商店,完成前请勿操作",
    "en": "Pushing content and submitting to the stores. Please wait until it finishes."
  },
  "uc.creatingVersion": { "zh-CN": "正在新建版本 {version}…", "en": "Creating version {version}..." },
  "uc.creatingVersionHint": {
    "zh-CN": "正在商店创建版本并载入内容,完成前请勿操作",
    "en": "Creating the version in the stores and loading it. Please wait until it finishes."
  },
  "uc.syncingCloudHint": { "zh-CN": "正在逐项上报有改动的内容,请稍候(仅上报改动项)", "en": "Uploading changed items only, please wait" },
  "uc.manageLocales": { "zh-CN": "管理语言", "en": "Manage languages" },
  "uc.moreLocales": { "zh-CN": "更多语言", "en": "More languages" },
  "uc.localeDialogTitle": { "zh-CN": "本地化", "en": "Localization" },
  "uc.localeDialogSubtitle": {
    "zh-CN": "以主语言为基准 · 语言集对「基础信息 / 更新内容 / 截图素材」同时生效",
    "en": "Primary language is the source · applies to steps 01/02/03 together"
  },
  "uc.localeAdded": { "zh-CN": "已添加 · {count}", "en": "Added · {count}" },
  "uc.localeProgressTip": { "zh-CN": "每行右侧显示三个步骤的完成度", "en": "Per-step readiness on the right" },
  "uc.localePrimary": { "zh-CN": "主语言", "en": "Primary" },
  "uc.localePending": { "zh-CN": "待翻译", "en": "Pending" },
  "uc.localeDone": { "zh-CN": "已翻译", "en": "Translated" },
  "uc.progressInfo": { "zh-CN": "信息", "en": "Info" },
  "uc.progressWhatsnew": { "zh-CN": "更新", "en": "Notes" },
  "uc.progressShots": { "zh-CN": "截图", "en": "Shots" },
  "uc.localePrimaryNoDelete": { "zh-CN": "主语言不可删除", "en": "Primary language cannot be removed" },
  "uc.localeRemove": { "zh-CN": "删除{name}", "en": "Remove {name}" },
  "uc.localeAddTitle": { "zh-CN": "添加语言", "en": "Add language" },
  "uc.localeAddTip": { "zh-CN": "点击即加入上方列表 · 新语言默认「待翻译」", "en": "Click to add · new languages start pending" },
  "uc.localeSearchPlaceholder": { "zh-CN": "搜索语言...", "en": "Search languages..." },
  "uc.localeService": {
    "zh-CN": "翻译服务 · 本地直连（OpenAI 兼容）",
    "en": "Translation · Direct BYOK (OpenAI-compatible)"
  },
  "uc.localeDoneBtn": { "zh-CN": "完成", "en": "Done" },
  "uc.card.basicInfo": { "zh-CN": "应用基础信息", "en": "App basic info" },
  "uc.card.categoryLinks": { "zh-CN": "分类与链接", "en": "Category & links" },
  "uc.privacyGpManualNote": {
    "zh-CN": "隐私政策网址只同步到 App Store。Google Play 的隐私政策不在此填写，需在 Play Console「应用内容 → 隐私权政策」手动设置（Google API 不支持读写该字段）。",
    "en": "The privacy policy URL syncs to App Store only. Google Play's privacy policy isn't set here — configure it in Play Console under App content → Privacy policy (the Google API has no field for it)."
  },
  "uc.notLocalizedPill": { "zh-CN": "不随语言变化", "en": "Not localized" },
  "uc.editingLocalePill": { "zh-CN": "正在编辑:{locale}", "en": "Editing: {locale}" },
  "uc.editingLocalePending": { "zh-CN": "(待翻译)", "en": " (pending)" },
  "uc.categoryPlaceholder": { "zh-CN": "选择分类", "en": "Pick a category" },
  "uc.categoryNone": { "zh-CN": "无", "en": "None" },
  "uc.railAsPrimary": { "zh-CN": "AS · 主分类", "en": "AS · primary" },
  "uc.railAsSecondary": { "zh-CN": "AS · 次分类", "en": "AS · secondary" },
  "uc.railGpCategory": { "zh-CN": "GP · 类别", "en": "GP · category" },
  "uc.gpCategoryPlaceholder": { "zh-CN": "在 Play Console 设置 · API 不支持", "en": "Set in Play Console · not via API" },
  "uc.gpCategoryNoApiTip": { "zh-CN": "Google Play 未提供修改应用类别的公开 API,只能在 Play Console 网页维护", "en": "Google Play has no public API to change the app category — manage it in Play Console" },
  "uc.nextStep": { "zh-CN": "下一步", "en": "Next" },
  "uc.toastSplit": { "zh-CN": "已改为两端独立:App Store 与 Google Play 各自维护", "en": "Independent now: stores edited separately" },
  "uc.toastUnsplit": { "zh-CN": "已改回两端一致:以 App Store 内容为准", "en": "Identical again, from App Store content" },
  "uc.toastLocaleAdded": { "zh-CN": "已添加 {name} · 待翻译", "en": "{name} added · pending" },
  "uc.toastLocaleRemoved": { "zh-CN": "已移除 {name}", "en": "{name} removed" },
  "uc.toastTranslated": { "zh-CN": "已从主语言覆盖翻译 {count} 种语言", "en": "{count} languages overwritten from primary" },
  "uc.toastTranslatedOverLimit": {
    "zh-CN": "已翻译 {count} 种语言，其中 {over} 条压缩后仍超字数上限，请在提交前检查里按语言精简",
    "en": "{count} languages translated; {over} item(s) still exceed the limit — see pre-submit checks"
  },
  "uc.toastAllReady": { "zh-CN": "所有语言均已就绪", "en": "All languages ready" },
  "uc.toastTranslateStopped": { "zh-CN": "已取消翻译", "en": "Translation cancelled" },
  "uc.someLangsUnsupported": {
    "zh-CN": "部分语言未翻译(引擎不支持或失败,可重试)",
    "en": "some languages not translated (unsupported or failed; retry)"
  },
  "uc.translateStaleTip": {
    "zh-CN": "主语言内容已更新,其它语言可能对不齐 · 点此重新翻译",
    "en": "Source content changed — re-translate to resync"
  },
  "uc.toastTranslateCanceled": {
    "zh-CN": "翻译结果已丢弃(期间切换了发布或绑定)",
    "en": "Translation discarded (release or binding changed meanwhile)"
  },
  "uc.toastTranslateFailed": { "zh-CN": "翻译失败:{reason}", "en": "Translation failed: {reason}" },
  "uc.toastTranslatePartial": {
    "zh-CN": "已翻译 {count} 种语言,部分失败:{reason}",
    "en": "{count} languages translated; some failed: {reason}"
  },
  "uc.toastAutoSplit": {
    "zh-CN": "检测到 {count} 个字段两端内容不一致,已自动分端(可在字段上恢复同步)",
    "en": "{count} fields differ between stores and were auto-split (restore sync per field)"
  },
  "uc.localePrimaryMark": { "zh-CN": "主", "en": "src" },
  "uc.localeChipPendingTip": {
    "zh-CN": "当前步骤下该语言仍有内容待翻译或补充",
    "en": "Incomplete in this step — click “Translate all” or fill manually"
  },
  "uc.checkShotsOkGp": {
    "zh-CN": "已有截图 · 置顶大图请在 Play Console 核对",
    "en": "Screenshots present · check feature graphic in Play Console"
  },
  "uc.checkShotsWillSync": {
    "zh-CN": "已就绪（{count} 项截图改动待同步，提审时自动推送）",
    "en": "Ready ({count} screenshot change(s) pending, auto-synced on submit)"
  },
  "uc.wnFirstVersionHint": {
    "zh-CN": "App Store 规定首次上架的应用（第 1 个版本）不提供「更新说明」字段，无需填写；从第 2 个版本起自动开放编辑。",
    "en": "App Store does not support “What's New” on an app's initial version; this field unlocks starting from your second release."
  },
  "uc.wnFirstVersionTip": {
    "zh-CN": "App Store 规定应用首次上架（第 1 个版本）无「更新说明」字段，无需填写；发布第 2 个版本时会自动开放编辑",
    "en": "App Store does not allow “What's New” on an app's first version; editable starting from your second release."
  },
  "uc.wnFirstVersionPlaceholder": {
    "zh-CN": "首次上架无需填写更新说明（第 2 个版本起开放）",
    "en": "Not used for an app's initial App Store launch (unlocks on v2+)"
  },
  "uc.wnWarnGpSingle": {
    "zh-CN": "Google Play 超过 500 字,请精简文案",
    "en": "Over Google Play's 500-char limit; please shorten"
  },
  "uc.toastSeeded": {
    "zh-CN": "补绑完成:已有端内容已成为同步值,新端专属字段待填",
    "en": "Paired: existing content became the synced value; new-store fields are empty"
  },
  "uc.pairOtherEnd": { "zh-CN": "补绑 {store}", "en": "Pair {store}" },
  "uc.langUnit": { "zh-CN": "语言", "en": "languages" },
  "uc.railSwitchAria": { "zh-CN": "切换商店端", "en": "Switch store" },
  "uc.gpVersionTitle": {
    "zh-CN": "版本名 {name} · versionCode {code}",
    "en": "versionName {name} · versionCode {code}"
  },
  "uc.manualReleaseHintAs": {
    "zh-CN": "已通过审核 · 等待你手动发布",
    "en": "Approved · waiting for your release"
  },
  "uc.manualReleaseHintGp": {
    "zh-CN": "草稿已带构建 · 需在 Play Console 发布",
    "en": "Draft has a build · publish in Play Console"
  },
  "uc.notSentHintGp": {
    "zh-CN": "更改尚未送审 · 可在步骤 04 提交或前往 Play Console 送审",
    "en": "Changes not sent for review · submit in Step 04 or in Play Console"
  },
  "uc.openConsoleSendReview": { "zh-CN": "去 Play Console 送审", "en": "Open Play Console" },
  "uc.gpSavedNotSentForReview": {
    "zh-CN": "更改已保存到 Google Play「尚未送审的更改」，请前往 Play Console「发布概览」点击发送以供审核",
    "en": "Changes were saved under “Changes not yet sent for review”. Open Play Console → Publishing overview to send them for review."
  },
  "uc.openConsoleRelease": { "zh-CN": "去网页发布", "en": "Release on the web" },
  "uc.toastGpLocked": {
    "zh-CN": "有一端选中的是已上架的只读版本，暂时不能恢复两端一致",
    "en": "One side is a read-only live version, so the two sides can't be re-synced right now"
  },

  "binding.completePair": { "zh-CN": "确认补绑", "en": "Complete pair" },
  "binding.paired": { "zh-CN": "已补绑「{name}」", "en": "\"{name}\" paired" },

  "uc.card.whatsnew": { "zh-CN": "本次更新 · 一份文案,双端使用", "en": "This update · one text, both stores" },
  "uc.wnWarnGp": {
    "zh-CN": "Google Play 超过 500 字:点「分端编辑」单独为 GP 写精简版,或直接缩短文案",
    "en": "Over Google Play's 500-char limit: split the field to write a shorter GP version, or shorten the text"
  },
  "uc.prevStep": { "zh-CN": "上一步", "en": "Back" },
  "uc.asBuildsTitle": { "zh-CN": "App Store · 构建版本", "en": "App Store · builds" },
  "uc.refreshBuilds": { "zh-CN": "刷新构建列表", "en": "Refresh builds" },
  "uc.buildsLoading": { "zh-CN": "正在读取 TestFlight 构建…", "en": "Loading TestFlight builds..." },
  "uc.buildsEmpty": { "zh-CN": "暂无构建,先用 Xcode/CI 上传后刷新", "en": "No builds yet; upload via Xcode/CI then refresh" },
  "uc.buildExpired": { "zh-CN": "已过期", "en": "Expired" },
  "uc.buildInUse": { "zh-CN": "使用中", "en": "In use" },
  "uc.exportCompliance": { "zh-CN": "出口合规", "en": "Export compliance" },
  "uc.complianceChipMissing": { "zh-CN": "出口合规 ⚠", "en": "Compliance ⚠" },
  "uc.complianceChipOk": { "zh-CN": "出口合规 ✓", "en": "Compliance ✓" },
  "uc.manualRelease": { "zh-CN": "手动发布", "en": "Manual release" },
  "uc.aabListEmpty": { "zh-CN": "尚未上传 .aab", "en": "No .aab uploaded yet" },
  "uc.buildNameLabel": { "zh-CN": "版本名称", "en": "Version name" },
  "uc.buildCodeLabel": { "zh-CN": "版本号", "en": "Version code" },

  "s3.stateLive": { "zh-CN": "已上架", "en": "Live" },
  "s3.stateDraft": { "zh-CN": "草稿", "en": "Draft" },
  "s3.stateNotSent": { "zh-CN": "尚未送审", "en": "Not sent for review" },
  "s3.groupPhone": { "zh-CN": "手机截图", "en": "Phone screenshots" },
  "s3.groupTablet": { "zh-CN": "平板截图", "en": "Tablet screenshots" },
  "s3.groupFeature": { "zh-CN": "预览大图", "en": "Feature graphic" },
  "s3.slotAppleDisplay": { "zh-CN": "{device} 显示屏", "en": "{device} Display" },
  "s3.slotDeviceScreenshots": { "zh-CN": "{device} 截图", "en": "{device} screenshots" },
  "s3.slotGoogleTablet10": { "zh-CN": "10 吋平板截图", "en": "10-inch tablet screenshots" },
  "s3.slotGoogleTablet7": { "zh-CN": "7 吋平板截图", "en": "7-inch tablet screenshots" },
  "s3.slotNotApplicable": {
    "zh-CN": "其它尺寸（仅上传至 {otherStore}）",
    "en": "Other sizes ({otherStore} only)"
  },
  "s3.shotCount": { "zh-CN": "{count} 张", "en": "{count} item(s)" },
  "s3.shotCountWithLimit": { "zh-CN": "{count} / {max} 张", "en": "{count} / {max}" },
  "s3.pendingCount": { "zh-CN": "{count} 待同步", "en": "{count} pending" },
  "s3.pendingBadge": { "zh-CN": "待同步", "en": "Pending" },
  "s3.notApplicableBadge": { "zh-CN": "本端不收", "en": "Not for this store" },
  "s3.rejectAppleSize": {
    "zh-CN": "App Store 只收各机型的标准尺寸，这张图不在其中，只会传到 Google Play。常用尺寸（横竖均可）：{sizes}",
    "en": "App Store only accepts each device's standard sizes and this isn't one of them, so this image only goes to Google Play. Common sizes (either orientation): {sizes}"
  },
  "s3.rejectAppleNoFeature": {
    "zh-CN": "预览大图是 Google Play 专有的，App Store 没有这个位置",
    "en": "The feature graphic is Google Play only; App Store has no such slot"
  },
  "s3.rejectGoogleSide": {
    "zh-CN": "Google Play 要求截图每边不小于 320 像素、不超过 3840 像素（平板 7680），这张图只会传到 App Store",
    "en": "Google Play needs each side to be at least 320 px and at most 3840 px (7680 for tablets), so this image only goes to App Store"
  },
  "s3.rejectGoogleRatio": {
    "zh-CN": "Google Play 要求长边不超过短边的 2 倍，这张图只会传到 App Store",
    "en": "Google Play needs the long side to be at most twice the short side, so this image only goes to App Store"
  },
  "s3.rejectNoLocale": {
    "zh-CN": "这一端还没有「{lang}」这门语言，这张图不会传到这一端",
    "en": "This store doesn't have {lang} yet, so this image won't be sent here"
  },
  "s3.rejectUsesPrimary": {
    "zh-CN": "「{lang}」在这一端改用主语言的截图，这张图不会传到这一端",
    "en": "{lang} uses the primary language's screenshots on this store, so this image won't be sent here"
  },
  "s3.specApple": {
    "zh-CN": "App Store 只收各机型的标准尺寸（横竖均可）。常用：iPhone {phone}；iPad {tablet}。每组最多 10 张",
    "en": "App Store only accepts each device's standard sizes (either orientation). Common: iPhone {phone}; iPad {tablet}. Up to 10 per set"
  },
  "s3.specGoogle": {
    "zh-CN": "Google Play：每边 320–3840 像素，长边不超过短边的 2 倍，每类最多 8 张；预览大图固定 1024×500",
    "en": "Google Play: each side 320–3840 px, long side at most twice the short side, up to 8 per type; feature graphic is exactly 1024×500"
  },
  "s3.uploadHint": {
    "zh-CN": "选择做好的 PNG / JPEG 图片，添加到「{lang}」；也可以把图片直接拖进来",
    "en": "Pick finished PNG / JPEG images to add to {lang}, or drag them in"
  },
  "s3.emptyTitle": { "zh-CN": "这门语言还没有截图", "en": "No screenshots for this language yet" },
  "s3.emptyHint": {
    "zh-CN": "把做好的 PNG / JPEG 图片拖到这里，或点右上角「上传截图」",
    "en": "Drag finished PNG / JPEG images here, or click Upload at the top right"
  },
  "s3.failedBadge": { "zh-CN": "上传失败", "en": "Failed" },
  "s3.dragHint": { "zh-CN": "拖拽排序（决定上传顺序）", "en": "Drag to reorder (upload order)" },
  "s3.fallbackPill": { "zh-CN": "主语言 · {lang}", "en": "Primary · {lang}" },
  "s3.fallbackHint": {
    "zh-CN": "{lang}未单独配置截图，商店默认使用主语言「{primary}」的截图，无需同步云端；如需单独配图可直接在此上传。",
    "en": "{lang} has no custom screenshots — the store automatically uses {primary} screenshots with no cloud sync needed. Upload here only if you want locale-specific images."
  },
  "s3.storeNoLocaleHint": {
    "zh-CN": "{store} 当前版本尚未启用「{lang}」本地化，无法在该端上传此语言截图。",
    "en": "{store} does not have the {lang} localization enabled on the selected version."
  },
  "s3.switchStorePanel": {
    "zh-CN": "切换到 {store}",
    "en": "Switch to {store}"
  },
  "s3.switchPrimaryLocale": {
    "zh-CN": "切回{lang}",
    "en": "Switch to {lang}"
  },
  "s3.dropLangHint": {
    "zh-CN": "{lang} 已有专属截图；可删除并改用{primary}截图",
    "en": "{lang} has its own screenshots; you can drop them and fall back to {primary}"
  },
  "s3.dropLangBtn": { "zh-CN": "删除本语言截图", "en": "Delete this locale's shots" },
  "s3.dropLangConfirm": { "zh-CN": "确认删除？同步云端后生效", "en": "Confirm? Applies on next cloud sync" },
  "s3.dropLangDone": {
    "zh-CN": "已标记删除 · 同步云端后此语言回退{primary}截图",
    "en": "Marked for deletion · falls back to {primary} after cloud sync"
  },
  "s3.dropLangUndo": {
    "zh-CN": "全部撤销",
    "en": "Undo all"
  },
  "s3.fallbackEdit": { "zh-CN": "切换到主语言后可删除、拖拽排序", "en": "Switch to primary to edit/reorder" },
  "s3.fallbackEditShort": { "zh-CN": "编辑", "en": "Edit" },
  "s3.langGlyph": { "zh-CN": "文A", "en": "Aa" },
  "s3.langTotal": { "zh-CN": "共 {count} 种", "en": "{count} total" },
  "s3.fetchedAt": { "zh-CN": "读取于 {time}", "en": "Fetched at {time}" },
  "s3.deleteTitle": { "zh-CN": "删除这张截图？", "en": "Delete this screenshot?" },
  "s3.deleteBodyLocal": {
    "zh-CN": "将从待上传队列移除这张还没同步的截图，本机的图片文件和线上已有内容都不受影响。",
    "en": "Removes this unsynced image from the upload queue. The file on disk and online content are unaffected."
  },
  "s3.deleteBodyUploaded": {
    "zh-CN": "将从队列移除这条记录。已上传到商店的线上截图不受影响；要删除线上的那张，请在线上截图上点删除再同步。",
    "en": "Removes this entry from the queue. The copy already in the store is unaffected; to delete that one, mark the online screenshot for deletion and sync."
  },
  "s3.deleteConfirm": { "zh-CN": "删除截图", "en": "Delete screenshot" },
  "s3.markedDelete": { "zh-CN": "待同步云端", "en": "Pending sync" },
  "s3.undoDelete": { "zh-CN": "撤销删除", "en": "Undo delete" },
  "s3.orderPending": { "zh-CN": "顺序待同步", "en": "Order pending sync" },
  "s3.remoteChangesDone": { "zh-CN": "线上更改已同步（{count} 项）", "en": "{count} online change(s) synced" },
  "s3.markDeleteHint": { "zh-CN": "标记删除：点「同步云端」后才从商店移除", "en": "Mark for deletion; applied on sync" },

  "uc.gpBuildTitle": { "zh-CN": "Google Play · 构建版本", "en": "Google Play · build" },
  "uc.dropAab": { "zh-CN": "拖放 .aab 至此处上传", "en": "Drop .aab here" },
  "uc.dropAabHint": { "zh-CN": "或点击选择文件", "en": "or click to pick a file" },
  "uc.aabUploaded": { "zh-CN": "已上传 ✓", "en": "uploaded ✓" },
  "uc.dropIpa": { "zh-CN": "上传 IPA", "en": "Upload IPA" },
  "uc.dropIpaHint": { "zh-CN": "点击或拖入已签名的 .ipa → 上传到 App Store Connect", "en": "Click or drop a signed .ipa → upload to App Store Connect" },
  "uc.ipaUploading": { "zh-CN": "正在上传 {name}…", "en": "Uploading {name}..." },
  "uc.ipaUploaded": { "zh-CN": "IPA 已上传 · App Store Connect 处理中,稍后刷新构建列表可选中", "en": "IPA uploaded · App Store Connect is processing; refresh builds shortly to select it" },
  "uc.ipaUploadFailed": { "zh-CN": "IPA 上传失败:{reason}", "en": "IPA upload failed: {reason}" },
  "uc.ipaProcessed": { "zh-CN": "构建处理完成 · 请在下方选择并填写出口合规", "en": "Build processed · select it below and set export compliance" },
  "uc.ipaProcessingSlow": { "zh-CN": "构建仍在处理 · 稍后点刷新查看", "en": "Build still processing · refresh later to check" },
  "uc.ipaProcessFailed": { "zh-CN": "构建处理失败:{reason}", "en": "Build processing failed: {reason}" },
  "uc.entryUploading": { "zh-CN": "上传中…", "en": "Uploading…" },
  "uc.entryProcessing": { "zh-CN": "处理中(约需几分钟)", "en": "Processing (a few minutes)" },
  "uc.entryUploadFailed": { "zh-CN": "上传失败:{reason}", "en": "Upload failed: {reason}" },
  "uc.entryProcessFailed": { "zh-CN": "处理失败:{reason}", "en": "Processing failed: {reason}" },
  "uc.dzRetryHint": { "zh-CN": "点击重新选择文件", "en": "Click to pick another file" },
  "uc.lockedTag": { "zh-CN": "锁定", "en": "Locked" },
  "uc.dropAllTitle": { "zh-CN": "松手上传安装包", "en": "Drop to upload" },
  "uc.dropAllHint": {
    "zh-CN": "自动识别:.ipa → App Store · .aab → Google Play",
    "en": "Auto-detected: .ipa → App Store · .aab → Google Play"
  },
  "uc.dropBusyReject": {
    "zh-CN": "已有安装包正在上传/处理中,本次拖入已忽略",
    "en": "An upload is already in progress — this drop was ignored"
  },
  "uc.dropUnsupported": {
    "zh-CN": "仅支持 .ipa 或 .aab 安装包文件",
    "en": "Only .ipa or .aab files are supported"
  },
  "uc.dropNoAppleEnd": {
    "zh-CN": "当前绑定没有 App Store 端,无法上传 IPA",
    "en": "This binding has no App Store side — IPA upload unavailable"
  },
  "uc.dropNoGoogleEnd": {
    "zh-CN": "当前绑定没有 Google Play 端,无法上传 AAB",
    "en": "This binding has no Google Play side — AAB upload unavailable"
  },
  "uc.dropLockedEnd": {
    "zh-CN": "{store} 当前版本已锁定,不能上传安装包",
    "en": "The {store} version is locked — uploads are disabled"
  },
  "uc.buildStateValid": { "zh-CN": "可用", "en": "Ready" },
  "uc.buildStateProcessing": { "zh-CN": "处理中", "en": "Processing" },
  "uc.buildStateInvalid": { "zh-CN": "处理失败", "en": "Failed" },
  "uc.checklistTitle": { "zh-CN": "提交前检查 · 双端清单", "en": "Pre-submit checklist" },
  "uc.checkColItem": { "zh-CN": "检查项", "en": "Item" },
  "uc.pendingCount": { "zh-CN": "{count} 项待处理", "en": "{count} pending" },
  "uc.allReady": { "zh-CN": "全部就绪", "en": "All ready" },
  "uc.checkInfoOk": { "zh-CN": "完整 · {count} 语言", "en": "Complete · {count} languages" },
  "uc.checkInfoMissing": { "zh-CN": "{detail}", "en": "{detail}" },
  "uc.checkListSep": { "zh-CN": "、", "en": ", " },
  "uc.checkPartSep": { "zh-CN": "，", "en": ", " },
  "uc.checkClauseSep": { "zh-CN": "；", "en": "; " },
  "uc.checkFieldsMore": { "zh-CN": "{preview}等 {total} 项", "en": "{preview} +{rest} more" },
  "uc.checkLangsMore": { "zh-CN": "{preview}等 {total} 种语言", "en": "{preview} & {rest} more" },
  "uc.checkClausesMore": { "zh-CN": "{first}（另有 {rest} 处）", "en": "{first} (+{rest} more)" },
  "uc.checkLocalePrefix": { "zh-CN": "{locales}：{issue}", "en": "{locales}: {issue}" },
  "uc.checkIssueMissingApp": { "zh-CN": "缺{fields}", "en": "Missing {fields}" },
  "uc.checkIssueMissingLocale": { "zh-CN": "缺{fields}", "en": "missing {fields}" },
  "uc.checkIssueTooLong": { "zh-CN": "{fields}超长", "en": "{fields} too long" },
  "uc.checkIssueInvalidApp": { "zh-CN": "{fields}格式有误", "en": "Invalid {fields}" },
  "uc.checkIssueInvalidLocale": { "zh-CN": "{fields}格式有误", "en": "invalid {fields}" },
  "uc.checkIssueLocaleEmpty": { "zh-CN": "未填写内容", "en": "no content yet" },
  "uc.actionGotoFix": { "zh-CN": "去完善", "en": "Fix" },
  "uc.checkWnPending": { "zh-CN": "{locales} 待翻译", "en": "{locales} pending translation" },
  "uc.checkWnPendingTip": { "zh-CN": "待翻译语言：{locales}", "en": "Pending translation: {locales}" },
  "uc.checkWnOk": { "zh-CN": "完整 · {count} 语言", "en": "Complete · {count} languages" },
  "uc.checkWnFirstVersion": { "zh-CN": "首个版本无需更新说明", "en": "Not needed for the first version" },
  "uc.checkWnOver": { "zh-CN": "{locales} 超 {max} 字", "en": "{locales} over {max} chars" },
  "uc.checkWnOverTip": { "zh-CN": "超 {max} 字：{locales}", "en": "Over {max} chars: {locales}" },
  "uc.checkWnMissing": { "zh-CN": "{locales}：缺更新说明", "en": "{locales}: missing What's new" },
  "uc.checkWnGpOk": { "zh-CN": "完整 · 字数 ≤500 ✓", "en": "Complete · ≤500 ✓" },
  "uc.actionGotoTranslate": { "zh-CN": "去翻译", "en": "Translate" },
  "uc.actionGotoShorten": { "zh-CN": "去精简", "en": "Shorten" },
  "uc.checkShotsMissing": { "zh-CN": "缺截图素材", "en": "Screenshots missing" },
  "uc.checkShotsOk": { "zh-CN": "素材就绪", "en": "Assets ready" },
  "uc.actionGotoShots": { "zh-CN": "去补齐", "en": "Complete" },
  "uc.checkBuildAsOk": { "zh-CN": "已选构建 ({build})", "en": "Build ({build})" },
  "uc.checkBuildAsMissing": { "zh-CN": "未选择构建", "en": "No build selected" },
  "uc.checkBuildGpOk": { "zh-CN": "已选构建 ({build})", "en": "Build ({build})" },
  "uc.checkBuildGpMissing": { "zh-CN": "未上传 .aab", "en": ".aab missing" },
  "uc.checkBuildGpUploading": { "zh-CN": ".aab 上传中…", "en": ".aab uploading…" },
  "uc.checkBuildGpUploadFailed": { "zh-CN": ".aab 上传失败,请重试", "en": ".aab upload failed; retry" },
  "uc.checkCompliance": { "zh-CN": "合规问卷", "en": "Compliance" },
  "uc.checkIdfaOk": { "zh-CN": "IDFA 已确认", "en": "IDFA confirmed" },
  "uc.checkIdfaSkipped": { "zh-CN": "IDFA 暂不要求", "en": "IDFA not required for now" },
  "uc.checkDataSafety": { "zh-CN": "数据安全表 · Play Console 维护", "en": "Data safety · in Play Console" },
  "uc.checkAppStatus": { "zh-CN": "应用状态", "en": "App status" },
  "uc.statusPrepare": { "zh-CN": "草稿", "en": "Draft" },
  "uc.statusNotSent": { "zh-CN": "尚未送审", "en": "Not sent for review" },
  "uc.statusWaiting": { "zh-CN": "等待审核", "en": "Waiting for review" },
  "uc.statusInReview": { "zh-CN": "审核中", "en": "In review" },
  "uc.statusPendingRelease": { "zh-CN": "待发布", "en": "Pending release" },
  "uc.statusLive": { "zh-CN": "已上架", "en": "Live" },
  "uc.statusRejected": { "zh-CN": "审核被拒", "en": "Rejected" },
  "uc.statusWithdrawn": { "zh-CN": "已撤回审核", "en": "Withdrawn by developer" },
  "uc.statusRollout": { "zh-CN": "分阶段发布中", "en": "Rolling out" },
  "uc.statusHalted": { "zh-CN": "已暂停发布", "en": "Rollout halted" },
  "uc.confirmLeaveTitle": {
    "zh-CN": "放弃未同步的修改？",
    "en": "Discard unsynced changes?"
  },
  "uc.confirmLeaveUnsynced": {
    "zh-CN": "当前有尚未同步到商店的修改，离开后这些修改会丢失。确定离开？",
    "en": "You have changes that are not synced to the stores yet. They will be lost if you leave. Leave anyway?"
  },
  "uc.confirmKeepEditing": { "zh-CN": "继续编辑", "en": "Keep editing" },
  "uc.confirmLeaveAction": { "zh-CN": "放弃修改", "en": "Discard & leave" },
  "uc.aabVersionCodeTaken": {
    "zh-CN": "versionCode {code} 已被 Google Play 上另一个包占用，这个文件没有上传。请递增 versionCode 后重新打包",
    "en": "versionCode {code} is already used by a different bundle on Google Play, so this file was not uploaded. Increase the versionCode and rebuild."
  },
  "uc.gpChangesInReview": {
    "zh-CN": "这个应用有改动正在 Google 审核中，这次没有提交，以免取消审核。请等审核结束，或到 Play Console 取消后再试",
    "en": "This app already has changes in review, so nothing was submitted, to avoid canceling that review. Wait for it to finish, or cancel it in Play Console, then try again."
  },

  "errModal.badgeHttp": { "zh-CN": "{store} · HTTP {code}", "en": "{store} · HTTP {code}" },
  "errModal.badgeStore": { "zh-CN": "{store} · 操作受阻", "en": "{store} · Action blocked" },
  "errModal.badgeGeneral": { "zh-CN": "操作受阻", "en": "Action failed" },
  "errModal.close": { "zh-CN": "知道了", "en": "Got it" },
  "errModal.openAsc": { "zh-CN": "前往 App Store Connect 处理", "en": "Open App Store Connect" },
  "errModal.openAgreements": { "zh-CN": "前往协议、税务和银行业务", "en": "Open Agreements & Tax" },
  "errModal.openPlay": { "zh-CN": "前往 Google Play Console 处理", "en": "Open Google Play Console" },
  "errModal.ascIcp.title": {
    "zh-CN": "需在 App Store Connect 补齐备案或监管资质",
    "en": "ICP filing or regulatory approval required in App Store Connect"
  },
  "errModal.ascIcp.summary": {
    "zh-CN": "中国大陆区上架要求填写有效的 ICP 备案号（或相关出版/网络游戏版号资质），Apple 未开放该项 API。请前往 App Store Connect「App 信息」页面补齐后再返回重试。",
    "en": "Distribution in mainland China requires a valid ICP filing number or regulatory approval, which cannot be set via API. Complete it under App Information in App Store Connect, then try again."
  },
  "errModal.ascAgreement.title": {
    "zh-CN": "存在待签署的 Apple 协议、税务或银行信息",
    "en": "Pending Apple agreement, tax, or banking update"
  },
  "errModal.ascAgreement.summary": {
    "zh-CN": "当前开发者账号有尚未同意的最新协议或待完善的税务/银行信息，在此之前 Apple 会拦截版本提交与更新。请由「账户持有人」前往网页端完成处理。",
    "en": "Your developer account has an unsigned agreement or pending tax/banking update. Ask the Account Holder to complete it in App Store Connect before submitting."
  },
  "errModal.ascPrivacy.title": {
    "zh-CN": "需在 App Store Connect 完成「App 隐私」披露",
    "en": "App Privacy questionnaire required in App Store Connect"
  },
  "errModal.ascPrivacy.summary": {
    "zh-CN": "提交审核前必须在网页端填写并发布「App 隐私」数据收集问卷（Apple 未提供该问卷的写入 API）。请前往网页端完成后再回来提交。",
    "en": "You must complete and publish the App Privacy questionnaire in App Store Connect before submitting (Apple provides no API for it)."
  },
  "errModal.ascAgeRating.title": {
    "zh-CN": "需在 App Store Connect 确认「年龄分级」问卷",
    "en": "Age Rating declaration required in App Store Connect"
  },
  "errModal.ascAgeRating.summary": {
    "zh-CN": "当前应用缺少完整的年龄分级声明（或 Apple 更新了分级问卷题目需重新确认）。请前往 App Store Connect「App 信息」完成后再提交。",
    "en": "The Age Rating declaration is incomplete or needs re-confirmation in App Store Connect under App Information."
  },
  "errModal.ascDsa.title": {
    "zh-CN": "需在 App Store Connect 完成欧盟合规（DSA）申报",
    "en": "EU Digital Services Act (DSA) compliance required"
  },
  "errModal.ascDsa.summary": {
    "zh-CN": "分发范围包含欧盟地区时，Apple 要求在网页端完成《数字服务法案》交易商状态声明。请前往 App Store Connect 处理后再提交。",
    "en": "Apps distributed in the EU must declare trader status under the Digital Services Act in App Store Connect."
  },
  "errModal.ascReviewDetail.title": {
    "zh-CN": "需在 App Store Connect 完善「App 审核信息」",
    "en": "App Review Information incomplete in App Store Connect"
  },
  "errModal.ascReviewDetail.summary": {
    "zh-CN": "App Store 要求提供有效的审核联系人姓名、带国际区号的电话（如 +86）与邮箱；若应用需登录还须填写演示账号。请前往版本页底部补齐后再提交。",
    "en": "Valid review contact details (including phone country code) or demo account credentials are missing. Fill them in at the bottom of the version page in App Store Connect."
  },
  "errModal.ascPricing.title": {
    "zh-CN": "需在 App Store Connect 确认价格、销售范围或版权声明",
    "en": "Pricing, availability, or content rights required in App Store Connect"
  },
  "errModal.ascPricing.summary": {
    "zh-CN": "提交前需在 App Store Connect 确认应用价格计划、上架国家/地区范围或第三方内容版权声明。请前往网页端补齐后再试。",
    "en": "Confirm your app's pricing schedule, territory availability, or third-party content rights in App Store Connect before submitting."
  },
  "errModal.ascStateConflict.title": {
    "zh-CN": "App Store Connect 拦截了本次提交，需前往网页端核查",
    "en": "Submission blocked by App Store Connect"
  },
  "errModal.gpInReview.title": {
    "zh-CN": "Google Play 当前有改动正在审核中",
    "en": "Changes are already in review on Google Play"
  },
  "errModal.gpInReview.summary": {
    "zh-CN": "为避免自动撤回正在进行的审核，本次未覆盖提交。请等待当前审核结束，或前往 Play Console「发布概览」手动取消审核后再试。",
    "en": "Nothing was submitted so your active Google Play review isn't canceled. Wait for the review to finish, or cancel it in Play Console → Publishing overview."
  },
  "errModal.gpPolicy.title": {
    "zh-CN": "需在 Play Console 完成「应用内容」合规申报",
    "en": "App content declarations required in Google Play Console"
  },
  "errModal.gpPolicy.summary": {
    "zh-CN": "Google Play 要求先在网页端完成隐私权政策、数据安全表、内容分级、目标受众或广告 ID 等合规声明（API 不支持直接填写）。请前往 Play Console「应用内容」补齐后再试。",
    "en": "Complete the required App content declarations (Privacy policy, Data safety, Content rating, Target audience, or Advertising ID) in Play Console before submitting."
  },
  "errModal.gpDraftApp.title": {
    "zh-CN": "应用尚未完成首次发布，需在 Play Console 手动送审",
    "en": "First release must be submitted in Google Play Console"
  },
  "errModal.gpDraftApp.summary": {
    "zh-CN": "Google Play 要求新应用的首次正式发布必须在 Play Console 网页端完成全部设置并手动送审；首发上线后后续版本即可在此一键提交。",
    "en": "Google requires an app's very first release to be finalized and sent for review in Play Console. Subsequent updates can be submitted directly from Releasy."
  },
  "errModal.gpVersionCodeTaken.title": {
    "zh-CN": "该 versionCode 已被 Google Play 上另一个安装包占用",
    "en": "versionCode is already used on Google Play"
  },
  "errModal.gpVersionCodeTaken.summary": {
    "zh-CN": "当前安装包与线上同 versionCode 构建内容不同，Google Play 不允许覆盖已有构建号。请递增 versionCode 重新打包后再上传。",
    "en": "A different bundle with this versionCode already exists on Google Play. Increment versionCode, rebuild the .aab, and upload again."
  },
  "errModal.authDenied.title": {
    "zh-CN": "商店接口权限不足或密钥已失效",
    "en": "Store API permission denied or key expired"
  },
  "errModal.authDenied.summary": {
    "zh-CN": "商店拒绝了当前 API 凭证的请求。请检查 App Store Connect 密钥是否具备「App 管理」职能，或 Google Play 服务账号是否已授予完整发布权限。",
    "en": "The store rejected the current API credentials. Verify your App Store Connect key has the App Manager role or your Google Play service account has release permissions."
  },
  "errModal.network.title": {
    "zh-CN": "连接商店接口超时或网络中断",
    "en": "Store connection timed out or network interrupted"
  },
  "errModal.network.summary": {
    "zh-CN": "请求未能在限定时间内送达商店服务器。请检查本机网络与代理连接（访问 Google 接口需开启全局或 TUN 模式代理）后重试。",
    "en": "Could not reach the store API in time. Check your network or proxy connection and try again."
  },
  "errModal.genericStore.title": {
    "zh-CN": "{store} 拒绝了本次操作",
    "en": "{store} rejected this action"
  },
  "errModal.genericApp.title": {
    "zh-CN": "操作未能完成",
    "en": "Operation could not be completed"
  },
  "errModal.translating": {
    "zh-CN": "正在翻译商店返回的错误说明…",
    "en": "Formatting error details…"
  },
  "errModal.translateBtn": {
    "zh-CN": "使用 AI 翻译此报错",
    "en": "Translate with AI"
  },

  "storeErr.iosDuplicateBuild": {
    "zh-CN": "构建号 {code} 已存在或低于线上已上传版本，请递增 Build 号重新打包后再上传",
    "en": "Build number {code} already exists or is lower than a previously uploaded build. Increment CFBundleVersion and rebuild."
  },
  "storeErr.iosDuplicateBuildNoCode": {
    "zh-CN": "该构建号已存在或低于线上已上传版本，请递增 Build 号重新打包后再上传",
    "en": "This build number already exists or is lower than a previously uploaded build. Increment CFBundleVersion and rebuild."
  },
  "storeErr.iosBundleIdMismatch": {
    "zh-CN": "安装包 Bundle ID 与当前选中的 App Store 应用不一致，请核对打包配置",
    "en": "The IPA Bundle ID does not match the selected App Store app. Check your Xcode bundle identifier."
  },
  "storeErr.iosShortVersionInvalid": {
    "zh-CN": "安装包版本名称低于线上已发布版本或格式无效，请调高版本号后重新打包",
    "en": "CFBundleShortVersionString is lower than a published version or invalid. Increase the marketing version and rebuild."
  },
  "storeErr.iosSigningInvalid": {
    "zh-CN": "安装包签名、证书或描述文件（Provisioning Profile）无效，请使用 App Store 分发证书重新打包",
    "en": "Invalid code signature, certificate, or provisioning profile. Re-sign the archive for App Store distribution."
  },
  "storeErr.iosMissingUsageDesc": {
    "zh-CN": "安装包 Info.plist 缺少系统隐私权限用途说明（UsageDescription），请补齐后重新打包",
    "en": "Missing required privacy usage description in Info.plist. Add the missing key and rebuild."
  },
  "storeErr.iosMissingIcon": {
    "zh-CN": "安装包缺少合规的应用图标（AppIcon），请补齐图标资源后重新打包",
    "en": "The IPA is missing required app icon assets. Check AppIcon in your project and rebuild."
  },
  "storeErr.iosVersionExists": {
    "zh-CN": "该版本号在 App Store Connect 中已存在，或当前存在尚未完成的待发布版本",
    "en": "This version already exists in App Store Connect, or another editable version is still open."
  },
  "storeErr.iosComplianceMissing": {
    "zh-CN": "构建的出口合规加密声明尚未完成配置，请先选择或创建加密声明",
    "en": "Export compliance encryption declaration is incomplete for this build."
  },
  "storeErr.iosPhoneFormat": {
    "zh-CN": "联系电话格式不符合 App Store 要求，请带上国际区号（例如 +8613800138000）",
    "en": "Phone number format is invalid for App Store Connect; include the country code (e.g. +1...)."
  },
  "storeErr.gpBundleIdMismatch": {
    "zh-CN": "AAB 包名与当前选中的 Google Play 应用不一致，请核对 applicationId",
    "en": "The AAB package name does not match the selected Google Play app."
  },
  "storeErr.gpSigningInvalid": {
    "zh-CN": "AAB 签名密钥与 Google Play 登记的上传密钥不一致，请使用正确的签名密钥重新打包",
    "en": "The AAB is signed with the wrong upload key. Sign it with the upload key registered in Google Play."
  },

  "uc.gpDraftExists": {
    "zh-CN": "Google Play 正式轨道上已有草稿版本，请先完成它或在 Play Console 删除后再新建",
    "en": "A draft release already exists on the Google Play production track. Finish it or delete it in Play Console first."
  },
  "uc.submitBlockedPartial": {
    "zh-CN": "部分内容未能同步到 {store}（{reason}），已暂停提交审核",
    "en": "Some content could not be synced to {store} ({reason}); submission paused"
  },
  "uc.pushBlockedNotLoaded": {
    "zh-CN": "{store} 当前选中的版本内容还没载入成功，这次没有同步。请点发布列表的刷新重新载入后再试",
    "en": "The selected {store} version hasn't loaded yet, so nothing was synced. Refresh the release list to reload, then try again."
  },
  "uc.versionLoadReverted": {
    "zh-CN": "{store} 这个版本没能载入（{reason}），已回到之前的版本",
    "en": "Couldn't load this {store} version ({reason}); switched back to the previous version"
  },
  "uc.pushBlockedPartialFetch": {
    "zh-CN": "{store} 这个版本有部分内容没读到（{sections}），为免清空线上内容，这次没有同步。请点发布列表的刷新重新载入后再试",
    "en": "Part of this {store} version failed to load ({sections}). Nothing was synced, to avoid clearing live content. Refresh the release list to reload, then try again."
  },
  "uc.checkBuildAsCompliance": {
    "zh-CN": "构建 {build} 尚未设置出口合规",
    "en": "Build {build} has no export compliance set"
  },
  "uc.checkBuildAsNotReady": {
    "zh-CN": "构建 {build} 不可提交（处理中或已过期）",
    "en": "Build {build} is not ready (processing or expired)"
  },
  "uc.checkWnInvalid": {
    "zh-CN": "{count} 处更新说明缺失或超长",
    "en": "{count} release-note issue(s): missing or too long"
  },
  "uc.statusFirstSubmit": { "zh-CN": "草稿（首次发布）", "en": "Draft (first release)" },
  "uc.buildListHint": { "zh-CN": "仅展示最新 3 个构建", "en": "Showing latest 3 builds only" },
  "uc.buildLocked": { "zh-CN": "当前版本不可编辑", "en": "This version is not editable" },
  "uc.gpFirstSubmitBtn": { "zh-CN": "去 Play Console 首发", "en": "First release in Play Console" },
  "uc.gpFirstSubmitHint": { "zh-CN": "Google Play 首次提交须在 Play Console 完成,不能在此提交", "en": "First Google Play submission must be done in Play Console" },
  "uc.submitHint": { "zh-CN": "就绪后可分端提交,也可双端一键同时提交审核", "en": "Submit per store or both at once" },
  "uc.submitAppleOnly": { "zh-CN": "仅提交 App Store", "en": "Submit App Store only" },
  "uc.submitGoogleOnly": { "zh-CN": "仅提交 Google Play", "en": "Submit Google Play only" },
  "uc.submitBoth": { "zh-CN": "双端提交审核", "en": "Submit both for review" },
  "uc.submitting": { "zh-CN": "提交中…", "en": "Submitting..." },
  "uc.submitBlocked": {
    "zh-CN": "尚有 {count} 项待处理:完成对应端的待处理项后解锁该端提交,双端提交需全部通过",
    "en": "{count} pending: resolve a store's items to unlock its submit; both-stores submit needs all green"
  },
  "uc.submitReadyHint": { "zh-CN": "检查全部通过,可提交审核", "en": "All checks passed; ready to submit" },
  "uc.afterSubmitHint": { "zh-CN": "提交后可在「发布列表」跟踪两端审核状态", "en": "Track review status in the release list" },

  "settings.eyebrow": { "zh-CN": "Settings", "en": "Settings" },
  "settings.title": { "zh-CN": "账号与设置", "en": "Accounts & Settings" },
  "settings.appearance": { "zh-CN": "界面外观", "en": "Appearance" },
  "settings.uiLanguage": { "zh-CN": "界面语言", "en": "Interface language" },
  "settings.theme": { "zh-CN": "主题", "en": "Theme" },
  "settings.themeLight": { "zh-CN": "浅色", "en": "Light" },
  "settings.themeDark": { "zh-CN": "深色", "en": "Dark" },
  "settings.accountsTitle": { "zh-CN": "账号管理", "en": "Account Management" },

  "shot.syncSkippedLocked": {
    "zh-CN": "{stores} 当前版本不可编辑，截图没有同步到该端；等它有可编辑的版本后再点「同步云端」",
    "en": "{stores}: the current version can't be edited, so screenshots were not synced there. Sync again once it has an editable version."
  },
  "shot.syncUploaded": { "zh-CN": "已上传 {count} 张到云端", "en": "Uploaded {count} screenshot(s) to the cloud" },
  "shot.syncPartialFailed": { "zh-CN": "{count} 张上传失败，可重试", "en": "{count} screenshot(s) failed to upload — you can retry" },
  "shot.syncPartialFailedDetail": {
    "zh-CN": "{count} 项同步失败：{reason}",
    "en": "{count} item(s) failed to sync: {reason}"
  },
  "shot.fileMissing": {
    "zh-CN": "找不到这张图片的文件，可能被移动或删除了。请删除这张后重新添加",
    "en": "The image file can't be found; it may have been moved or deleted. Remove this item and add it again."
  },
  "shot.fileChanged": {
    "zh-CN": "这个文件在添加后被换成了别的尺寸。把它重新添加一次，按新尺寸归位后再同步",
    "en": "This file was replaced with a different size after it was added. Add it again so it is matched to the right slot, then sync."
  },
  "shot.needLocaleSynced": {
    "zh-CN": "商店里还没有 {locale} 这门语言，请先在步骤 01 同步基础信息",
    "en": "The store doesn't have the {locale} localization yet. Sync basic info in step 01 first."
  },
  "shot.overLimit": {
    "zh-CN": "这一组已达到 {max} 张上限，请先删除线上的旧截图再同步",
    "en": "This set already has the maximum of {max}. Delete some online screenshots first, then sync."
  },
  "shot.overFileSizeLimit": {
    "zh-CN": "图片体积为 {actual} MB，超出该商店单张 {max} MB 的上传上限",
    "en": "Image is {actual} MB, exceeding the store's {max} MB per-image upload limit"
  },
  "shot.fileReject.extension": { "zh-CN": "只支持 PNG 和 JPEG", "en": "only PNG and JPEG are supported" },
  "shot.fileReject.missing": { "zh-CN": "找不到文件", "en": "file not found" },
  "shot.fileReject.tooLarge": { "zh-CN": "文件超过 30 MB", "en": "file is larger than 30 MB" },
  "shot.fileReject.slotFull": {
    "zh-CN": "该尺寸分组已满 {max} 张上限（请先删除旧图再添加）",
    "en": "this size slot already has the maximum of {max} screenshots (delete existing ones first)"
  },
  "shot.fileReject.invalid": { "zh-CN": "不是有效的 PNG 或 JPEG 图片", "en": "not a valid PNG or JPEG image" },
  "shot.fileReject.size": {
    "zh-CN": "已绑定的商店都不接受 {size} 这个尺寸",
    "en": "no bound store accepts {size}"
  },
  "shot.fileReject.locale": {
    "zh-CN": "这个尺寸只有 {stores} 接受，而它还没有 {locale} 这门语言",
    "en": "only {stores} accepts this size, and it doesn't have the {locale} localization yet"
  },
  "shot.fileReject.locked": {
    "zh-CN": "这个尺寸只有 {stores} 接受，而它的当前版本已锁定不可修改",
    "en": "only {stores} accepts this size, and its selected version is currently read-only"
  },
  "shot.filesAdded": { "zh-CN": "已添加 {count} 张截图，点「同步云端」上传", "en": "Added {count} screenshot(s). Click Sync to upload." },
  "shot.filesAlreadyQueued": {
    "zh-CN": "{count} 张图片已在待上传队列里，已按现在的文件更新",
    "en": "{count} image(s) were already in the upload queue and have been refreshed from the current files"
  },
  "shot.filesRejected": {
    "zh-CN": "{count} 个文件没有添加：{detail}",
    "en": "{count} file(s) were not added: {detail}"
  },
  "shot.syncNeedVersion": { "zh-CN": "请先选择或创建一个 App Store 版本", "en": "Select or create an App Store version first" },
  "shot.syncUploading": { "zh-CN": "正在上传 {count} 张截图到云端…", "en": "Uploading {count} screenshot(s)…" },
  "shot.untitledShot": { "zh-CN": "未命名截图", "en": "Untitled" },
  "shot.upload": { "zh-CN": "上传截图", "en": "Upload" },
  "shot.delete": { "zh-CN": "删除", "en": "Delete" },
  "shot.localization": { "zh-CN": "本地化", "en": "Localization" },
  "shot.langPrimaryTag": { "zh-CN": "已配置该语言截图(主语言)", "en": "Configured (Primary)" },
  "shot.langPrimaryEmptyTag": { "zh-CN": "未配置截图(主语言)", "en": "No screenshots (Primary)" },
  "shot.galleryLangSubtitle": {
    "zh-CN": "选择画廊展示的语言；语言集合与「基础信息」一致",
    "en": "Pick the locale the gallery shows; the set matches Basic Info"
  },
  "shot.langConfiguredTag": { "zh-CN": "已配置该语言截图", "en": "Configured" },
  "shot.langFallbackTag": { "zh-CN": "已使用主语言截图", "en": "Using primary screenshots" },
  "shot.langEmptyTag": { "zh-CN": "未配置截图", "en": "No screenshots" },

  "ai.title": { "zh-CN": "AI 翻译（自带密钥 · BYOK）", "en": "AI Translation (BYOK)" },
  "ai.desc": {
    "zh-CN": "本地直连任意 OpenAI 兼容接口驱动工作台「翻译全部」，无需登录任何账号。API Key 经系统钥匙串（safeStorage）加密保存在本机。",
    "en": "Connect directly to any OpenAI-compatible endpoint for multi-locale translation with zero account login. Your API key is encrypted locally via system keychain (safeStorage)."
  },
  "ai.statusReady": { "zh-CN": "已配置", "en": "Configured" },
  "ai.statusUnset": { "zh-CN": "未配置", "en": "Not configured" },
  "ai.presetsLabel": { "zh-CN": "快速预设", "en": "Quick presets" },
  "ai.baseUrl": { "zh-CN": "接口地址（Base URL）", "en": "Base URL" },
  "ai.model": { "zh-CN": "模型名称（Model）", "en": "Model" },
  "ai.apiKey": { "zh-CN": "API Key", "en": "API Key" },
  "ai.savedKeyMask": { "zh-CN": "已加密保存：{mask}", "en": "Encrypted locally: {mask}" },
  "ai.apiKeyKeepPlaceholder": { "zh-CN": "留空则保留当前已保存的密钥，输入新值即覆盖", "en": "Leave blank to keep saved key, or enter a new key to overwrite" },
  "ai.save": { "zh-CN": "保存配置", "en": "Save config" },
  "ai.test": { "zh-CN": "测试连接", "en": "Test connection" },
  "ai.testing": { "zh-CN": "测试中…", "en": "Testing..." },
  "ai.clearKey": { "zh-CN": "清除密钥", "en": "Clear key" },
  "ai.saved": { "zh-CN": "AI 翻译配置已保存在本地", "en": "AI translation settings saved locally" },
  "ai.keyCleared": { "zh-CN": "已清除本地保存的 AI 密钥", "en": "Cleared locally stored AI API key" },
  "ai.testOk": { "zh-CN": "连接正常 · {model}（{ms} ms）", "en": "Connected · {model} ({ms} ms)" },
  "ai.translateErrorsLabel": {
    "zh-CN": "自动使用 AI 翻译未识别的英文商店报错（原始报错可能含应用名或包名，默认关闭；关闭时仍可在报错弹窗手动点击翻译）",
    "en": "Automatically translate unrecognized store errors with AI (raw errors may contain app/package names; off by default)"
  },

  "setup.issuerId": { "zh-CN": "Issuer ID", "en": "Issuer ID" },
  "setup.keyId": { "zh-CN": "Key ID", "en": "Key ID" },
  "setup.bindingApple": {
    "zh-CN": "正在绑定并读取应用...",
    "en": "Binding and loading apps..."
  },
  "setup.bindApple": {
    "zh-CN": "绑定并读取 App Store 应用",
    "en": "Bind & load App Store apps"
  },
  "setup.p8FileLabel": { "zh-CN": ".p8 私钥文件", "en": ".p8 private key file" },
  "setup.pickP8File": {
    "zh-CN": "选择 .p8 私钥文件，或将文件拖入此处",
    "en": "Choose .p8 private key file, or drop it here"
  },
  "setup.browseFile": { "zh-CN": "选择文件", "en": "Browse" },
  "setup.replaceFile": { "zh-CN": "重新选择", "en": "Change" },
  "setup.clearFile": { "zh-CN": "移除所选文件", "en": "Remove selected file" },
  "setup.p8InvalidExt": {
    "zh-CN": "仅支持导入 .p8 格式的私钥文件",
    "en": "Only .p8 private key files are supported"
  },
  "setup.p8IndividualKeyWarn": {
    "zh-CN": "该文件名以 ApiKey_ 开头，通常属于「个人密钥」；团队应用发布请确认使用「团队密钥」（AuthKey_ 开头）。",
    "en": "Filenames starting with ApiKey_ usually belong to an Individual Key; use a Team Key (AuthKey_ prefix) for app releases."
  },
  "setup.bindingGoogle": {
    "zh-CN": "正在验证密钥并读取应用...",
    "en": "Verifying the key and loading apps..."
  },
  "setup.serviceAccountJson": { "zh-CN": "Service Account JSON", "en": "Service Account JSON" },

  "accounts.removeConfirmTitle": {
    "zh-CN": "移除 {store} 账号凭证？",
    "en": "Remove {store} account?"
  },
  "accounts.removeConfirm": {
    "zh-CN": "移除后会清除该 {store} 账号的本地加密凭证与应用列表缓存，确认继续？",
    "en": "Removing this {store} account clears its local encrypted credentials and cached app list. Continue?"
  },
  "accounts.removeConfirmWithBindings": {
    "zh-CN": "移除后会清除该 {store} 账号的本地凭证与缓存，并同步清理首页关联的 {count} 个应用绑定（仅绑定 {store} 的应用将移出「已绑定」并清除草稿；双端绑定将解除 {store} 端配对并保留另一端）。确认继续？",
    "en": "Removing this {store} account clears its local credentials and cache, and unbinds {store} from {count} bound app(s) on the home page (single-store apps and their drafts are removed; dual-store apps keep the other store). Continue?"
  },
  "accounts.removeConfirmAction": {
    "zh-CN": "确认移除",
    "en": "Remove account"
  },
  "accounts.removed": {
    "zh-CN": "已移除 {store} 账号凭证",
    "en": "Removed {store} account credentials"
  },
  "accounts.removedWithBindings": {
    "zh-CN": "已移除 {store} 账号凭证，并同步清理 {count} 个关联应用绑定",
    "en": "Removed {store} credentials and updated {count} bound app(s)"
  },
  "accounts.removeFailed": { "zh-CN": "解绑账号失败：{reason}", "en": "Failed to remove account: {reason}" },

  "credentials.empty": { "zh-CN": "暂无安全记录", "en": "No secure records yet" },
  "credentials.encrypted": { "zh-CN": "已加密", "en": "Encrypted" },

  "validation.fieldRequired": {
    "zh-CN": "本地化 {locale} 的字段 {field} 还没填",
    "en": "Locale {locale} is missing field {field}"
  },
  "validation.appFieldRequired": {
    "zh-CN": "字段 {field} 还没填",
    "en": "Field {field} is required"
  },
  "validation.invalidUrl": {
    "zh-CN": "网址格式无效（需以 http:// 或 https:// 开头）：{field}",
    "en": "Invalid URL (must start with http:// or https://): {field}"
  },
  "validation.invalidEmail": {
    "zh-CN": "联系邮箱格式无效",
    "en": "Invalid contact email address"
  },
  "validation.localeMissing": {
    "zh-CN": "本地化 {locale} 的内容尚未生成",
    "en": "Locale {locale} has no content yet"
  },
  "validation.keywordsTooLong": {
    "zh-CN": "本地化 {locale} 的关键词超过 {max} 字符上限",
    "en": "Locale {locale} keywords exceed {max} characters"
  },
  "validation.fieldTooLong": {
    "zh-CN": "语言 {locale} 的 {field} 超长：{count}/{max} 字符，商店会拒绝，请精简",
    "en": "Locale {locale} {field} too long: {count}/{max} characters"
  },
  "validation.screenshotsMissing": {
    "zh-CN": "暂未上传截图，可上线前在 App Store Connect 补充（不阻断提交）",
    "en": "No screenshots yet — please add them in App Store Connect before launch (warning only)"
  },
  "validation.usesIdfaMissing": {
    "zh-CN": "请在基础信息中确认本版本是否使用 IDFA",
    "en": "Confirm whether this version uses IDFA in Basic info"
  },
  "validation.reviewFieldRequired": {
    "zh-CN": "审核信息缺少必填项：{field}",
    "en": "Review info is missing a required field: {field}"
  },
  "validation.reviewEmailInvalid": {
    "zh-CN": "联系邮箱格式不正确",
    "en": "Contact email is invalid"
  },
  "validation.appleBuildMissing": {
    "zh-CN": "请先在构建产物里选择一个 VALID 的 build",
    "en": "Select a VALID build in the Artifact step first"
  },
  "validation.complianceMissing": {
    "zh-CN": "该 build 的出口合规声明还没设置",
    "en": "Encryption declaration for this build is not set"
  },
  "validation.googleArtifactMissing": {
    "zh-CN": "请先上传 AAB 构建产物",
    "en": "Upload an AAB artifact first"
  },
  "validation.pushBlocked": {
    "zh-CN": "缺少必填字段，无法同步到云端：{detail}",
    "en": "Required fields missing; cannot push to store: {detail}"
  },
  "validation.field.appName": { "zh-CN": "应用名称", "en": "App name" },
  "validation.field.subtitle": { "zh-CN": "副标题", "en": "Subtitle" },
  "validation.field.shortDesc": { "zh-CN": "简短描述", "en": "Short description" },
  "validation.field.category": { "zh-CN": "应用分类", "en": "Category" },
  "validation.field.description": { "zh-CN": "描述", "en": "Description" },
  "validation.field.keywords": { "zh-CN": "关键词", "en": "Keywords" },
  "validation.field.releaseNotes": { "zh-CN": "更新说明", "en": "Release notes" },
  "validation.field.promotionalText": { "zh-CN": "推广文本", "en": "Promotional text" },
  "validation.field.websiteUrl": { "zh-CN": "营销网址", "en": "Marketing URL" },
  "validation.field.supportUrl": { "zh-CN": "技术支持网址", "en": "Support URL" },
  "validation.field.privacyUrl": { "zh-CN": "隐私政策网址", "en": "Privacy policy URL" },
  "validation.copyrightRequired": {
    "zh-CN": "缺少版权信息",
    "en": "Copyright is required"
  },

  "remoteMedia.refresh": { "zh-CN": "刷新线上素材", "en": "Refresh remote assets" },
  "remoteMedia.selectApp": { "zh-CN": "请先选择一个应用", "en": "Select an app first" },
  "remoteMedia.loading": { "zh-CN": "正在读取线上素材", "en": "Loading remote media" },

  "deploy.complianceSaveFailed": { "zh-CN": "出口合规保存失败：{reason}", "en": "Compliance save failed: {reason}" },
  "deploy.complianceSaved": { "zh-CN": "出口合规已更新", "en": "Compliance saved" },
  "deploy.exportComplianceModalTitle": { "zh-CN": "出口合规", "en": "Export compliance" },
  "deploy.exportComplianceModalSubtitle": {
    "zh-CN": "为构建 {build} 选择加密类型，提交后会同步到 App Store Connect。",
    "en": "Choose the encryption type for build {build}; the choice is saved to App Store Connect."
  },
  "deploy.exportComplianceCancel": { "zh-CN": "取消", "en": "Cancel" },
  "deploy.exportComplianceSave": { "zh-CN": "保存", "en": "Save" },
  "deploy.exportComplianceSaving": { "zh-CN": "保存中…", "en": "Saving…" },
  "deploy.encryptionQuestion": {
    "zh-CN": "你的 App 采用了哪种类型的加密算法?",
    "en": "What type of encryption algorithm does your app use?"
  },
  "deploy.encryptionExempt": {
    "zh-CN": "不使用以上任一种",
    "en": "None of the algorithms above"
  },
  "deploy.encryptionStandard": {
    "zh-CN": "标准加密算法",
    "en": "Standard encryption algorithm"
  },
  "deploy.encryptionProprietary": {
    "zh-CN": "专有或非标准加密算法",
    "en": "Proprietary or non-standard encryption"
  },
  "deploy.encryptionMixed": {
    "zh-CN": "兼用上述两种",
    "en": "Both standard and proprietary"
  },
  "deploy.exportComplianceCallout": {
    "zh-CN": "请确认你已了解美国出口管制法规的相关要求。如果不确定如何选择，请咨询法律顾问后再提交。",
    "en": "Make sure you understand U.S. export regulations. Consult legal counsel if you are unsure which option to choose."
  },
  "deploy.exportComplianceLearnMore": {
    "zh-CN": "进一步了解",
    "en": "Learn more"
  },
  "deploy.encryptionDeclarationId": {
    "zh-CN": "加密声明 (App Encryption Declaration)",
    "en": "App Encryption Declaration"
  },
  "deploy.encryptionDeclarationLoading": { "zh-CN": "正在读取声明列表…", "en": "Loading declarations…" },
  "deploy.encryptionDeclarationEmpty": {
    "zh-CN": "该 App 名下还没有可用的加密声明",
    "en": "No encryption declarations exist for this app yet"
  },
  "deploy.encryptionDeclarationCreate": {
    "zh-CN": "前往 App Store Connect 创建",
    "en": "Create one in App Store Connect"
  },
  "deploy.encryptionDeclarationRefresh": {
    "zh-CN": "重新读取",
    "en": "Refresh"
  },
  "deploy.encryptionDeclarationPickPlaceholder": {
    "zh-CN": "选择一个加密声明",
    "en": "Pick a declaration"
  },
  "deploy.encryptionDeclarationOption": {
    "zh-CN": "{name} · {state}",
    "en": "{name} · {state}"
  },
  "deploy.encryptionDeclarationListFailed": {
    "zh-CN": "读取声明列表失败：{reason}",
    "en": "Loading declarations failed: {reason}"
  },
  "deploy.reviewDetail.title": {
    "zh-CN": "审核联系人与 Demo 信息",
    "en": "Review contact & demo info"
  },
  "deploy.reviewDetail.hint": {
    "zh-CN": "提交审核前苹果会用这些联系方式与备注；Demo 账号不会写入日志。",
    "en": "Apple uses these details during review. Demo credentials are not written to logs."
  },
  "deploy.reviewDetail.contactFirstName": { "zh-CN": "联系人 名", "en": "Contact first name" },
  "deploy.reviewDetail.contactLastName": { "zh-CN": "联系人 姓", "en": "Contact last name" },
  "deploy.reviewDetail.contactPhone": { "zh-CN": "联系电话", "en": "Contact phone" },
  "deploy.reviewDetail.contactEmail": { "zh-CN": "联系邮箱", "en": "Contact email" },
  "deploy.reviewDetail.demoAccountRequired": {
    "zh-CN": "需要提供 Demo 账号",
    "en": "Provide a demo account"
  },
  "deploy.reviewDetail.demoAccountName": { "zh-CN": "Demo 用户名", "en": "Demo username" },
  "deploy.reviewDetail.demoAccountPassword": { "zh-CN": "Demo 密码", "en": "Demo password" },
  "deploy.reviewDetail.notes": { "zh-CN": "给审核员的备注", "en": "Notes to reviewer" },
  "deploy.checklist.appPrivacy": {
    "zh-CN": "已填写隐私营养标签 (App Privacy)",
    "en": "App Privacy details completed"
  },
  "deploy.checklist.dsa": {
    "zh-CN": "已完成 DSA 贸易商信息",
    "en": "DSA trader information provided"
  },
  "deploy.checklist.icp": {
    "zh-CN": "中国大陆 ICP 备案号已填写（如适用）",
    "en": "China ICP filing number provided (if applicable)"
  },
  "deploy.checklist.tax": {
    "zh-CN": "税务与协议信息无未完成项",
    "en": "Tax and agreements are up to date"
  },
  "deploy.checklist.medicalDevice": {
    "zh-CN": "医疗器械 / 受监管类目声明已确认（如不适用也请勾选）",
    "en": "Regulated category declarations confirmed (tick even if not applicable)"
  },

  "dialog.pickAab": { "zh-CN": "选择 AAB 构建产物", "en": "Pick AAB artifact" },
  "dialog.pickIpa": { "zh-CN": "选择 IPA 构建产物", "en": "Pick IPA artifact" },
  "dialog.pickAppleP8": {
    "zh-CN": "导入 App Store Connect .p8 私钥文件",
    "en": "Import App Store Connect .p8 private key"
  },
  "dialog.pickGoogleJson": {
    "zh-CN": "导入 Google Service Account JSON",
    "en": "Import Google Service Account JSON"
  },
  "dialog.createVersionTitle": {
    "zh-CN": "创建 App Store 新版本",
    "en": "Create new App Store version"
  },
  "dialog.createVersionSubtitle": {
    "zh-CN": "输入新版本号，将在 App Store Connect 上创建可编辑版本",
    "en": "Enter a new version string; an editable version will be created in App Store Connect"
  },
  "dialog.createGoogleVersionTitle": {
    "zh-CN": "创建 Google Play 新版本",
    "en": "Create new Google Play version"
  },
  "dialog.createGoogleVersionSubtitle": {
    "zh-CN": "输入版本名，将在 Google Play 正式版轨道上创建草稿",
    "en": "Enter a version name; a draft release will be created on the Google Play production track"
  },
  "dialog.createBothVersionsTitle": {
    "zh-CN": "两端同时新建版本",
    "en": "Create versions on both stores"
  },
  "dialog.createVersionLabel": {
    "zh-CN": "版本号",
    "en": "Version string"
  },
  "dialog.createBothEnds": {
    "zh-CN": "同时新建两端版本",
    "en": "Create on both stores"
  },
  "dialog.createBothEndsHint": {
    "zh-CN": "App Store 与 Google Play 各建一个同名版本",
    "en": "Same version name on App Store and Google Play"
  },
  "dialog.createVersionEmpty": {
    "zh-CN": "请输入版本号",
    "en": "Please enter a version string"
  },
  "dialog.createVersionSubmit": {
    "zh-CN": "创建",
    "en": "Create"
  },
  "dialog.createVersionSubmitting": {
    "zh-CN": "创建中…",
    "en": "Creating…"
  },
  "dialog.renameVersionTitle": {
    "zh-CN": "修改版本号",
    "en": "Rename version"
  },
  "dialog.renameVersionSubtitle": {
    "zh-CN": "当前版本号 {current}，输入新的版本号将同步到商店",
    "en": "Current version {current}; the new value will be saved to the store"
  },
  "dialog.renameVersionDuplicate": {
    "zh-CN": "版本号 {version} 已存在，请换一个",
    "en": "Version {version} already exists"
  },

  "uc.renameVersion": { "zh-CN": "修改版本号", "en": "Rename version" },
  "uc.gpRenameRemoteFailed": {
    "zh-CN": "本地已改名，Google Play 侧草稿改名失败：{reason}",
    "en": "Renamed locally; Google Play draft rename failed: {reason}"
  },

  "dialog.renameVersionSubmit": {
    "zh-CN": "保存",
    "en": "Save"
  },
  "dialog.renameVersionSubmitting": {
    "zh-CN": "保存中…",
    "en": "Saving…"
  },

  "console.submitted": {
    "zh-CN": "{store} 版本 {version} 已提交",
    "en": "{store} version {version} submitted"
  },
  "console.versionsFailed": {
    "zh-CN": "版本列表读取失败（{reason}）",
    "en": "Failed to load versions ({reason})"
  },
  "console.versionsLoaded": {
    "zh-CN": "已展示最近 {count} 个版本",
    "en": "Showing the latest {count} version(s)"
  },

  "guidePage.back": { "zh-CN": "返回应用绑定", "en": "Back to app pairing" },
  "guidePage.title": { "zh-CN": "连接开发者账号", "en": "Connect developer account" },
  "guidePage.apple.title": { "zh-CN": "配置 App Store Connect API 密钥", "en": "Configure App Store Connect API Key" },
  "guidePage.google.title": { "zh-CN": "配置 Google Play 服务账号密钥", "en": "Configure Google Play Service Account" },
  "guidePage.apple.intro": {
    "zh-CN": "通过 App Store Connect 团队 API 密钥授权 Releasy 直连 Apple 官方接口，用于读取应用、同步元数据与截图、上传构建及提交审核。",
    "en": "Authorize Releasy with an App Store Connect Team API key to connect directly to Apple's official APIs for reading apps, syncing metadata and screenshots, uploading builds, and submitting for review."
  },
  "guidePage.google.intro": {
    "zh-CN": "在 Google Cloud 创建服务账号并在 Play Console 授予发布权限，导入 JSON 密钥后即可直连 Google 官方接口管理商店信息与版本发布。",
    "en": "Create a Google Cloud service account, grant it release permissions in Play Console, and import its JSON key to manage listings and releases directly via Google's official APIs."
  },
  "guidePage.factWho": { "zh-CN": "操作权限要求", "en": "Required role" },
  "guidePage.factTime": { "zh-CN": "预计耗时", "en": "Estimated time" },
  "guidePage.factResult": { "zh-CN": "需获取凭据", "en": "Credentials needed" },
  "guidePage.apple.who": {
    "zh-CN": "账户持有人（Account Holder）或「管理」职能成员",
    "en": "Account Holder or Admin role"
  },
  "guidePage.apple.time": {
    "zh-CN": "约 2–3 分钟（首次开通 API 需账户持有人提交申请）",
    "en": "2–3 minutes (one-time API activation required if never used before)"
  },
  "guidePage.apple.result": { "zh-CN": "Issuer ID、密钥 ID 与 .p8 私钥文件", "en": "Issuer ID, Key ID, and .p8 private key file" },
  "guidePage.google.who": {
    "zh-CN": "Play Console 账号所有者或管理员",
    "en": "Play Console account owner or admin"
  },
  "guidePage.google.time": {
    "zh-CN": "配置约 5–8 分钟（Play 权限同步通常需数分钟至 24 小时）",
    "en": "5–8 minutes (Play Console permission propagation may take up to 24 hours)"
  },
  "guidePage.google.result": { "zh-CN": "服务账号 .json 密钥文件", "en": "Service Account .json key file" },
  "guidePage.sectionAsc": { "zh-CN": "App Store Connect 配置步骤", "en": "In App Store Connect" },
  "guidePage.sectionCloud": { "zh-CN": "Google Cloud 配置步骤", "en": "In Google Cloud Console" },
  "guidePage.sectionPlay": { "zh-CN": "Google Play Console 授权步骤", "en": "In Google Play Console" },
  "guidePage.sectionReleasy": { "zh-CN": "在 Releasy 完成绑定", "en": "Back in Releasy" },
  "guidePage.linkAscKeys": { "zh-CN": "前往 App Store Connect 密钥页", "en": "Open App Store Connect API Keys" },
  "guidePage.linkCloudProject": { "zh-CN": "前往新建 Google Cloud 项目", "en": "Open New Cloud Project" },
  "guidePage.linkApiLibrary": { "zh-CN": "找不到入口？直达 API 库", "en": "Can't find it? Open API Library" },
  "guidePage.linkApiDirect": { "zh-CN": "直达开启页", "en": "Direct link" },
  "guidePage.linkCloudSa": { "zh-CN": "找不到入口？直达「服务账号」页", "en": "Can't find it? Open Service Accounts" },
  "guidePage.linkPlayUsers": { "zh-CN": "找不到入口？直达「用户和权限」", "en": "Can't find it? Open Users & permissions" },
  "guidePage.apiLabelHow": { "zh-CN": "开启方式", "en": "How to enable" },
  "guidePage.apiLabelRole": { "zh-CN": "接口作用", "en": "Purpose" },
  "guidePage.apple.s1.title": { "zh-CN": "创建团队 API 密钥", "en": "Create a Team API key" },
  "guidePage.apple.s1.branchToggle": {
    "zh-CN": "无此按钮 / 看不到「团队密钥」？",
    "en": "Missing “+” or “Team Keys”?"
  },
  "guidePage.apple.s1.branchTitle": {
    "zh-CN": "未显示「团队密钥」或创建按钮的排查方式",
    "en": "If “Team Keys” or the create button is unavailable"
  },
  "guidePage.apple.s1.branchBody": {
    "zh-CN": "团队首次启用 API：页面上方会提示「请求访问权限」，需由账户持有人点击并同意条款后提交，审核通过即可创建密钥\n当前账号职能不足：仅账户持有人或拥有「管理」职能的成员可见「团队密钥」并创建密钥\n企业开发者计划限制：Apple Developer Enterprise Program 账号不支持 App Store Connect 团队发布密钥",
    "en": "First-time API activation: if a “Request Access” banner appears, the Account Holder must submit the request and accept the terms before keys can be generated\nInsufficient account role: only the Account Holder or users with the “Admin” role can view “Team Keys” and create keys\nEnterprise Program limitation: Apple Developer Enterprise Program accounts do not support App Store Connect team keys"
  },
  "guidePage.apple.s1.body": {
    "zh-CN": "进入「用户和访问」→「集成」，左侧选择「App Store Connect API」，确认顶部处于「团队密钥」标签（勿选「个人密钥」）\n点击列表标题「有效」右侧的蓝色「+」按钮新建密钥（若列表为空，则点击「生成 API 密钥」）\n输入密钥名称（如 `Releasy`），将「访问」权限设为「App 管理」，点击「生成」",
    "en": "Go to “Users and Access” → “Integrations”, select “App Store Connect API” on the left, and confirm the “Team Keys” tab is active (do not select “Individual Keys”)\nClick the blue “+” button next to the “Active” heading to add a key (or click “Generate API Key” if the list is empty)\nEnter a key name (e.g. `Releasy`), set “Access” to “App Manager”, and click “Generate”"
  },
  "guidePage.apple.s1.note": {
    "zh-CN": "「访问」权限须选择「App 管理」或「管理」：更低权限无法同时覆盖元数据编辑、构建上传与提交审核，且密钥生成后无法修改权限。若本地已存有此权限的团队密钥 `.p8` 文件，无需重复创建，可直接跳至第 3 步拷贝对应 ID 绑定。",
    "en": "Set “Access” to “App Manager” or “Admin”: lower roles lack full permissions for metadata updates, build uploads, and review submissions, and permissions cannot be changed after creation. If you already hold the `.p8` file for an existing “App Manager” or “Admin” team key, skip to Step 3 and reuse it."
  },
  "guidePage.apple.s2.title": { "zh-CN": "下载 .p8 私钥文件", "en": "Download the .p8 private key" },
  "guidePage.apple.s2.body": {
    "zh-CN": "在列表中找到刚创建的密钥，点击右侧「下载 API 密钥」并将 `.p8` 文件保存到本地\n确认下载的文件名以 `AuthKey_` 开头（如 `AuthKey_59G29V8A69.p8`）；若以 `ApiKey_` 开头则属于个人密钥，需切回「团队密钥」标签重新生成",
    "en": "Locate the newly created key in the table, click “Download API Key” on the right, and save the `.p8` file locally\nConfirm the downloaded filename starts with `AuthKey_` (e.g. `AuthKey_59G29V8A69.p8`); a file starting with `ApiKey_` is an Individual Key and must be replaced with one created under “Team Keys”"
  },
  "guidePage.apple.s2.note": {
    "zh-CN": "每个 `.p8` 私钥文件仅可下载一次，刷新或离开页面后下载入口将永久关闭，请妥善保管。",
    "en": "Each `.p8` private key file can only be downloaded once — the download action is permanently disabled after refreshing or leaving the page."
  },
  "guidePage.apple.s3.title": { "zh-CN": "拷贝 Issuer ID 与密钥 ID", "en": "Copy Issuer ID and Key ID" },
  "guidePage.apple.s3.body": {
    "zh-CN": "Issuer ID：位于页面上方「团队密钥」说明下方，点击右侧「拷贝」\n密钥 ID（Key ID）：在列表「密钥 ID」列定位到对应密钥（如 `59G29V8A69`），鼠标悬停后点击「拷贝密钥 ID」",
    "en": "Issuer ID: displayed above the table under the “Team Keys” description — click “Copy” beside it\nKey ID: locate the key in the “Key ID” column (e.g. `59G29V8A69`), hover over it, and click “Copy Key ID”"
  },
  "guidePage.apple.done.title": { "zh-CN": "导入凭据并绑定", "en": "Import credentials and bind" },
  "guidePage.apple.done.body": {
    "zh-CN": "返回应用绑定页，填入拷贝的 Issuer ID，并选择（或拖入）刚下载的 `.p8` 私钥文件\n若文件名为标准 `AuthKey_<密钥ID>.p8`，Key ID 会自动填入，也可手动核对或填写\n点击「绑定并读取 App Store 应用」完成验证与连接",
    "en": "Return to the pairing page, enter your Issuer ID, and select (or drop in) the downloaded `.p8` private key file\nStandard `AuthKey_<KeyID>.p8` filenames auto-fill the Key ID field automatically, or enter Key ID manually\nClick “Bind & load App Store apps” to verify and connect"
  },
  "guidePage.google.s1.title": { "zh-CN": "准备 Google Cloud 项目", "en": "Prepare a Google Cloud project" },
  "guidePage.google.s1.body": {
    "zh-CN": "新建一个 Google Cloud 项目（名称自定，点击「创建」后会自动进入该项目的首页信息中心），或直接切换至已有项目\n使用的 Google Cloud 账号无需与 Play Console 登录账号一致，也无需在 Play Console 后台关联项目",
    "en": "Create a new Google Cloud project (clicking “Create” takes you straight to the project dashboard), or switch to an existing project\nThe Google Cloud account does not need to match your Play Console login, and no project linking in Play Console is required"
  },
  "guidePage.google.s2.title": { "zh-CN": "启用所需的两项 Google Play API", "en": "Enable the two required Google Play APIs" },
  "guidePage.google.s2.entry": {
    "zh-CN": "在上一步创建后进入的项目首页（Dashboard）点击「API 和服务」→ 左侧选择「库」（或展开左上角「导航菜单 ☰」→「API 和服务」→「库」），确认顶部项目选择器为当前项目后，依次开启下方两项接口。",
    "en": "From the Project Dashboard, click “APIs & Services” → “Library” in the left sidebar (or open the top-left “Navigation menu ☰” → “APIs & Services” → “Library”), confirm your target project is selected at the top, and enable both APIs below."
  },
  "guidePage.google.s2.api1.how": {
    "zh-CN": "在「API 库」搜索 `Google Play Developer Reporting API`，进入详情页后点击「启用」。",
    "en": "Search for `Google Play Developer Reporting API` in the API Library, open it, and click “Enable”."
  },
  "guidePage.google.s2.api1.desc": {
    "zh-CN": "用于检索开发者账号下的应用列表，并读取各应用的线上版本与发布状态。",
    "en": "Lists apps accessible to your account and reads their live versions and serving status."
  },
  "guidePage.google.s2.api2.how": {
    "zh-CN": "返回「API 库」搜索 `Google Play Android Developer API`，进入详情页后点击「启用」。",
    "en": "Return to the API Library, search for `Google Play Android Developer API`, open it, and click “Enable”."
  },
  "guidePage.google.s2.api2.desc": {
    "zh-CN": "用于读写商店商品详情、上传截图与 AAB 构建包、管理测试/正式发布轨道及提交审核。",
    "en": "Reads and updates store listings, uploads screenshots and AAB bundles, and manages release tracks and review submissions."
  },
  "guidePage.google.s3.title": { "zh-CN": "创建服务账号", "en": "Create a service account" },
  "guidePage.google.s3.entry": {
    "zh-CN": "在项目首页点击「IAM 和管理」→ 左侧选择「服务账号」（若当前仍在 API 页面，点击左上角「导航菜单 ☰」→「IAM 和管理」→「服务账号」），确认顶部仍选中当前项目。",
    "en": "From the Project Dashboard, click “IAM & Admin” → “Service Accounts” on the left (or from any page, open the top-left “Navigation menu ☰” → “IAM & Admin” → “Service Accounts”) and verify your target project is active."
  },
  "guidePage.google.s3.body": {
    "zh-CN": "点击页面顶部的「+ 创建服务账号」进入三步创建流程\n第 1 步「创建服务账号」：填写「服务账号名称」（如 `releasy-publisher`，下方服务账号 ID 会自动生成），点击「创建并继续」\n第 2 步「权限（可选）」与第 3 步「具有访问权限的主体（可选）」：均保持留空（无需在「选择角色」中选择任何项），直接点击底部的「完成」",
    "en": "Click “+ Create service account” at the top to open the 3-step creation form\nStep 1 “Service account details”: enter a “Service account name” (e.g. `releasy-publisher`) and click “Create and continue”\nStep 2 “Permissions (optional)” and Step 3 “Principals with access (optional)”: leave both blank (do not select any role) and click “Done” at the bottom"
  },
  "guidePage.google.s3.note": {
    "zh-CN": "第 2 步「权限（可选）」中的「选择角色」用于分配 Google Cloud 云资源（如服务器、存储桶）的内部 IAM 权限，第 3 步用于允许其他 Google 账号代管此服务账号；Releasy 仅访问 Google Play 商店，这两步无需填写，应用发布权限将在第 5 步于 Play Console 内单独授予。",
    "en": "“Select a role” under Step 2 “Permissions (optional)” grants internal Google Cloud IAM access (for VMs, storage buckets, etc.), while Step 3 delegates management of the service account itself. Releasy only calls Google Play APIs, so leave both blank — store permissions are granted inside Play Console in Step 5."
  },
  "guidePage.google.s4.title": { "zh-CN": "生成并下载 JSON 密钥", "en": "Generate and download a JSON key" },
  "guidePage.google.s4.body": {
    "zh-CN": "创建完成后会自动返回「服务账号」列表页，先复制该账号的「电子邮件」地址（以 `.iam.gserviceaccount.com` 结尾，供下一步授权使用）\n点击该服务账号进入详情页，切换至顶部「密钥」标签页\n点击「添加密钥」→「创建新密钥」，密钥类型选择 `JSON` 后点击「创建」，浏览器将自动下载 `.json` 密钥文件",
    "en": "Back on the “Service Accounts” list, copy the new account's “Email” address (ending in `.iam.gserviceaccount.com`) for the next step\nClick the service account to open its details page and switch to the “Keys” tab\nClick “Add key” → “Create new key”, choose `JSON`, and click “Create” to download the `.json` key file"
  },
  "guidePage.google.s4.note": {
    "zh-CN": "该 JSON 私钥文件仅在创建时下载一次，请妥善保管；新生成的密钥通常在 1 分钟左右生效。",
    "en": "This JSON private key file is only downloaded once upon creation — store it securely. Newly issued keys may take up to a minute to activate."
  },
  "guidePage.google.s5.title": { "zh-CN": "在 Play Console 邀请服务账号并授权", "en": "Invite the service account in Play Console" },
  "guidePage.google.s5.entry": {
    "zh-CN": "登录 Google Play Console 首页，在左侧导航栏点击「用户和权限」。",
    "en": "Open Google Play Console and select “Users and permissions” in the left navigation sidebar."
  },
  "guidePage.google.s5.body": {
    "zh-CN": "点击右上角「邀请新用户」，在「电子邮件地址」栏粘贴上一步复制的服务账号邮箱\n在下方权限区切换至「账号权限」标签，勾选以下 4 项权限，点击右下角「邀请用户」并在确认弹窗中点击「发送邀请」（服务账号无需查收邮件确认，发送邀请即完成授权）",
    "en": "Click “Invite new users” at the top right and paste the service account email into “Email address”\nUnder “Account permissions”, select the 4 permissions below, click “Invite user”, and confirm “Send invite” (service accounts do not require email confirmation — access is granted upon sending)"
  },
  "guidePage.google.perm1": {
    "zh-CN": "查看应用信息和批量下载报告（只读）",
    "en": "View app information and download bulk reports (read-only)"
  },
  "guidePage.google.perm2": { "zh-CN": "管理商店发布", "en": "Manage store presence" },
  "guidePage.google.perm3": { "zh-CN": "将应用发布到测试轨道", "en": "Release apps to testing tracks" },
  "guidePage.google.perm4": {
    "zh-CN": "发布为正式版，排除设备以及使用 Play 应用签名功能",
    "en": "Release to production, exclude devices, and use Play App Signing"
  },
  "guidePage.google.s5.aside": {
    "zh-CN": "如需仅对指定应用授权，可改在「应用权限」中添加目标应用：将第 1 项替换为应用级的「查看应用信息（只读）」，其余 3 项保持一致（后续新建应用需手动补充授权）。",
    "en": "To restrict access to specific apps, assign them under “App permissions” instead: use “View app information (read-only)” for the first item and keep the other three permissions enabled."
  },
  "guidePage.google.s5.note": {
    "zh-CN": "Google Play 权限变更并非全部实时生效，部分账号可能需要数分钟至 24 小时完成权限同步。",
    "en": "Google Play permission changes may take anywhere from a few minutes up to 24 hours to fully propagate."
  },
  "guidePage.google.done.title": { "zh-CN": "导入 JSON 密钥文件", "en": "Import the JSON key file" },
  "guidePage.google.done.body": {
    "zh-CN": "返回应用绑定页，点击「Service Account JSON」并选择刚下载的 `.json` 文件\nReleasy 会在保存前校验密钥有效性，鉴权失败的密钥不会被写入本地凭据库\n若账号已连接但暂未列出应用，可能是 Play Console 权限仍在同步中，可稍后点击右上角「刷新商店应用」",
    "en": "Return to the pairing page, click “Service Account JSON”, and select the downloaded `.json` key file\nReleasy validates authentication before saving and rejects invalid keys automatically\nIf no apps appear immediately after connecting, Play Console permissions may still be propagating — click “Refresh store apps” later"
  },
  "guidePage.ready": { "zh-CN": "返回应用绑定页", "en": "Back to app pairing" },
  "guidePage.secureNote": {
    "zh-CN": "所有私钥均通过操作系统钥匙串在本地加密存储，仅由本机直连 Apple / Google 官方 API，绝不经过任何第三方服务器。",
    "en": "All private keys are encrypted locally via your OS keychain and used exclusively to call official Apple and Google APIs directly from your machine."
  },
  "guidePage.shot.apple1": { "zh-CN": "在「团队密钥」标签下创建「App 管理」密钥", "en": "Create an “App Manager” key under “Team Keys”" },
  "guidePage.shot.apple2": { "zh-CN": "下载新创建密钥的 .p8 私钥文件", "en": "Download the .p8 private key on the new key's row" },
  "guidePage.shot.apple3": { "zh-CN": "拷贝页面上方的 Issuer ID 与列表中的密钥 ID", "en": "Copy the Issuer ID above the table and Key ID in the list" },
  "guidePage.shot.google1": { "zh-CN": "启用 Google Play 相关 API", "en": "Enable the required Google Play APIs" },
  "guidePage.shot.google2": { "zh-CN": "创建 Google Cloud 服务账号", "en": "Create the Google Cloud service account" },
  "guidePage.shot.google3": { "zh-CN": "在服务账号「密钥」标签页创建 JSON 密钥", "en": "Create a JSON key under the service account “Keys” tab" },
  "guidePage.shot.google4": { "zh-CN": "在 Play Console 邀请服务账号并勾选权限", "en": "Invite the service account and grant permissions in Play Console" },
  "guidePage.faqTitle": { "zh-CN": "常见问题排查", "en": "Troubleshooting" },
  "guidePage.apple.faq1.q": {
    "zh-CN": "看不到「团队密钥」标签或新建密钥按钮",
    "en": "“Team Keys” tab or key creation button is missing"
  },
  "guidePage.apple.faq1.a": {
    "zh-CN": "请确认当前登录账号具备账户持有人（Account Holder）或「管理」（Admin）职能\n若团队首次使用 App Store Connect API，需先由账户持有人在「集成」页点击「请求访问权限」并完成协议确认\nApple Developer Enterprise Program（企业内部发版计划）不支持 App Store Connect 团队密钥",
    "en": "Verify that your signed-in account holds the Account Holder or Admin role\nIf your team has never used the App Store Connect API, the Account Holder must first click “Request Access” under “Integrations”\nApple Developer Enterprise Program accounts do not support App Store Connect team keys"
  },
  "guidePage.apple.faq2.q": { "zh-CN": "绑定时返回 401 鉴权失败", "en": "401 Unauthorized when binding" },
  "guidePage.apple.faq2.a": {
    "zh-CN": "核对 Issuer ID 与密钥 ID 是否存在首尾缺漏，且所导入的 `.p8` 文件与该密钥 ID 相匹配\n确认下载文件名为 `AuthKey_` 开头（团队密钥）；若以 `ApiKey_` 开头，说明误在「个人密钥」标签下创建，请切回「团队密钥」重新生成\n检查本机系统时间与标准时间偏差是否过大（JWT 签名校验对时钟偏移敏感）",
    "en": "Confirm that the Issuer ID and Key ID have no typos and match the imported `.p8` file\nVerify that the key was created under “Team Keys” (filenames start with `AuthKey_`); files starting with `ApiKey_` come from “Individual Keys” and must be replaced with a team key\nCheck that your system clock is synchronized (ES256 JWT authentication rejects skewed timestamps)"
  },
  "guidePage.apple.faq3.q": { "zh-CN": "绑定时返回 403 权限不足", "en": "403 Forbidden when binding" },
  "guidePage.apple.faq3.a": {
    "zh-CN": "若错误信息包含 `agreement`：说明账号存在待签署的开发者协议或税务更新，请由账户持有人前往 App Store Connect「协议、税务和银行业务」完成确认\n其他 403 错误：通常因密钥已被撤销，或创建时所选访问权限低于「App 管理」，请重新创建一个「App 管理」权限的团队密钥",
    "en": "If the error mentions `agreement`, the Account Holder must accept pending agreements under “Agreements, Tax, and Banking” in App Store Connect\nOtherwise, the key may have been revoked or created with a role below “App Manager” — generate a new “App Manager” team key"
  },
  "guidePage.apple.faq4.q": { "zh-CN": "提示 .p8 私钥格式无效或内容损坏", "en": "Invalid or corrupted .p8 private key error" },
  "guidePage.apple.faq4.a": {
    "zh-CN": "请确认上传的是从 App Store Connect「团队密钥」页原样下载的 `.p8` 私钥文件（勿将 `.cer` / `.p12` 证书或描述文件改后缀导入）\n若文件曾被文本编辑器修改导致首尾标记行或换行受损，请在 App Store Connect 重新生成并下载新的 `.p8` 文件",
    "en": "Confirm the selected file is the original `.p8` private key downloaded from App Store Connect “Team Keys” (not a renamed `.cer`, `.p12`, or provisioning profile)\nIf the file was altered or truncated in a text editor, generate and download a fresh `.p8` key in App Store Connect"
  },
  "guidePage.apple.faq5.q": { "zh-CN": "账号连接成功，但未读取到任何应用", "en": "Connected successfully, but no apps appear" },
  "guidePage.apple.faq5.a": {
    "zh-CN": "当前开发者团队下尚未创建 App Store 应用记录。请先在 App Store Connect 新建 App，随后回到绑定页点击「刷新商店应用」",
    "en": "No app records exist under this developer team yet. Create the app in App Store Connect first, then click “Refresh store apps”"
  },
  "guidePage.apple.faq6.q": { "zh-CN": "遗失了已下载的 .p8 私钥文件", "en": "Lost a previously downloaded .p8 file" },
  "guidePage.apple.faq6.a": {
    "zh-CN": "Apple 不支持重新下载历史 `.p8` 文件。请在 App Store Connect「团队密钥」页撤销旧密钥并重新生成一个密钥\n打开 Releasy「账号与设置」，点击对应 App Store 账号旁的「更换密钥」，填入原 Issuer ID 以及新的密钥 ID 与 `.p8` 文件\n已绑定的应用会自动平滑切换至新密钥，无需解除或重新配对",
    "en": "Apple does not allow re-downloading existing `.p8` files. Revoke the old key under “Team Keys” and create a new one\nIn Releasy “Accounts & Settings”, click “Replace key” next to your App Store account and enter your existing Issuer ID with the new Key ID and `.p8`\nExisting app bindings migrate to the new key automatically without unbinding"
  },
  "guidePage.google.faq1.q": { "zh-CN": "创建 JSON 密钥时被组织策略拦截", "en": "Organization policy blocks creating a JSON key" },
  "guidePage.google.faq1.a": {
    "zh-CN": "2024 年 5 月后新建的 Google Cloud 组织默认启用了 `iam.disableServiceAccountKeyCreation` 安全策略\n可联系组织管理员在当前 Cloud 项目级别豁免该策略，或在符合团队安全规范的前提下使用非受限项目创建服务账号",
    "en": "Google Cloud organizations created after May 2024 enable `iam.disableServiceAccountKeyCreation` by default\nAsk your Google Cloud Organization Policy Administrator to exempt this project, or use a project outside the restricted organization policy in accordance with your security guidelines"
  },
  "guidePage.google.faq2.q": { "zh-CN": "导入成功后未显示 Google Play 应用列表", "en": "App list is empty after importing the JSON key" },
  "guidePage.google.faq2.a": {
    "zh-CN": "请查看绑定页 Google Play 提示卡上的具体诊断原因，修正后点击右上角「刷新商店应用」\n若提示暂未读到应用：请核对 Play Console 中受邀邮箱是否为 `.gserviceaccount.com` 服务账号邮箱，且第 5 步的 4 项权限已勾选（新授权可能尚在同步中）\n若提示 API 未启用：请返回第 2 步确认两项 Google Play API 均已在同一 Cloud 项目内启用",
    "en": "Check the diagnostic banner on the Google Play section of the pairing page, resolve the issue, and click “Refresh store apps”\nIf no apps are returned yet, verify that the invited address ends with `.gserviceaccount.com` and holds all 4 permissions from Step 5 (new grants may still be propagating)\nIf an API disabled message appears, ensure both APIs in Step 2 are enabled on the exact Cloud project that owns the service account"
  },
  "guidePage.google.faq3.q": {
    "zh-CN": "提示 API has not been used in project or it is disabled",
    "en": "Error: “API has not been used in project or it is disabled”"
  },
  "guidePage.google.faq3.a": {
    "zh-CN": "服务账号所属的 Google Cloud 项目尚未开启全部两项必需接口。请返回第 2 步核对并启用，等待数分钟生效后重试",
    "en": "One of the two required APIs is not enabled in the service account's Google Cloud project. Enable both in Step 2 and retry after a few minutes"
  },
  "guidePage.google.faq4.q": {
    "zh-CN": "同步或提交时提示 The caller does not have permission",
    "en": "Error: “The caller does not have permission”"
  },
  "guidePage.google.faq4.a": {
    "zh-CN": "服务账号在 Play Console 中缺少对应权限。请前往 Play Console「用户和权限」核对第 5 步列出的 4 项权限是否均已授予该服务账号",
    "en": "The service account lacks required permissions in Play Console. Check “Users and permissions” in Play Console and confirm all 4 permissions from Step 5 are granted"
  },
  "guidePage.google.faq5.q": {
    "zh-CN": "提示 Package not found，或仅允许保存为草稿",
    "en": "Error: “Package not found”, or releases can only be saved as drafts"
  },
  "guidePage.google.faq5.a": {
    "zh-CN": "该应用尚未在 Play Console 完成首次上架初始化。受 Google 官方接口限制，全新应用的首次建包与首发提审须在 Play Console 网页端手动完成，后续版本即可全程通过 API 管理",
    "en": "The app has not completed its initial setup on Google Play. Google requires the very first upload and initial submission of a new app to be completed in the Play Console web UI before API releases are unlocked"
  },
  "guidePage.google.faq6.q": { "zh-CN": "导入 JSON 文件时提示缺少必要字段", "en": "Missing required fields when importing JSON" },
  "guidePage.google.faq6.a": {
    "zh-CN": "导入的文件不是服务账号私钥（例如误选了 OAuth 2.0 客户端 ID 凭据文件）。请确认文件下载自服务账号详情页的「密钥」标签（包含 `type: \"service_account\"` 与 `private_key` 字段）",
    "en": "The selected file is not a Service Account key (for example, an OAuth 2.0 Client ID JSON was chosen instead). Download the JSON key from the service account's “Keys” tab containing `type: \"service_account\"` and `private_key`"
  },
  "guidePage.google.faq7.q": { "zh-CN": "Google 鉴权或应用列表读取连接超时", "en": "Connection timeout during Google auth or app loading" },
  "guidePage.google.faq7.a": {
    "zh-CN": "本机无法直连 `*.googleapis.com`。若处于受限网络环境（如中国大陆），请开启系统级全局代理或 TUN 模式后再试",
    "en": "Your machine could not reach `*.googleapis.com`. If your network restricts Google services, enable a system-wide or TUN-mode proxy and retry"
  },
  "guidePage.google.faq8.q": { "zh-CN": "绑定时提示 Google 拒绝了该服务账号密钥", "en": "Google rejected the service account key during binding" },
  "guidePage.google.faq8.a": {
    "zh-CN": "请前往 Google Cloud 服务账号「密钥」标签页，确认该密钥未被撤销或禁用\n校准本机系统时间（OAuth JWT 换取令牌要求系统时钟准确）\n若密钥刚创建不足 1 分钟，请稍候片刻再重新导入",
    "en": "Confirm in the Google Cloud service account “Keys” tab that the key is active and has not been deleted or disabled\nVerify that your computer's system clock is accurate\nIf the key was created just seconds ago, wait a minute and import it again"
  },
  "uc.gpRolloutLabel": {
    "zh-CN": "分阶段发布比例",
    "en": "Staged rollout"
  },
  "uc.gpRolloutHint": {
    "zh-CN": "当前按 {pct}% 灰度发布（inProgress）；设为 100% 则全量上线",
    "en": "Staged rollout at {pct}% (inProgress); set to 100% for a full rollout"
  },
  "uc.confirmSubmitTitle": {
    "zh-CN": "确认提交审核",
    "en": "Confirm review submission"
  },
  "uc.confirmSubmitSubtitle": {
    "zh-CN": "即将推送未同步内容并向商店正式提交审核，请核对本次发布配置：",
    "en": "Unsynced changes will be pushed and the selected release(s) submitted for store review:"
  },
  "uc.confirmSubmitAction": {
    "zh-CN": "确认并提交",
    "en": "Confirm & Submit"
  },
  "uc.confirmReleaseAuto": {
    "zh-CN": "过审后自动发布",
    "en": "Automatic release after approval"
  },
  "uc.confirmReleaseManual": {
    "zh-CN": "过审后手动发布",
    "en": "Manual release after approval"
  },
  "uc.confirmGpDraft": {
    "zh-CN": "保存为草稿（受控手动发布）",
    "en": "Save as draft (manual release)"
  },
  "uc.confirmGpStaged": {
    "zh-CN": "分阶段灰度发布（{pct}%）",
    "en": "Staged rollout ({pct}%)"
  },
  "uc.confirmGpFull": {
    "zh-CN": "全量发布（100%）",
    "en": "Full rollout (100%)"
  }
} satisfies Record<string, Entry>;

export type TranslationKey = keyof typeof dictionary;
