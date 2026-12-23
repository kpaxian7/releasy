export type StoreKind = "google" | "apple";
export type WorkspaceKind = "settings" | "unified";
export type AppConsoleStep = "basic" | "screenshots" | "artifact";
export type VersionStatus = "editable" | "distributable";
/** 截图在步骤 03 里归到哪一组展示:手机 / 平板 / GP 预览大图(Feature Graphic 1024×500)。
 *  按像素尺寸判断,见 console/shots.ts 的 classifyShot。 */
export type DeviceClass = "phone" | "tablet" | "feature";

export interface StoreVersion {
  id: string;
  versionString: string;
  state: string;
  platform: string;
  editable: boolean;
  distributable: boolean;
  track?: string;
  releaseType?: string;
  createdDate?: string;
  versionCodes?: number[];
  userFraction?: number;
  source?: string;
}

export interface StoreVersionListResult {
  ok: boolean;
  versions: StoreVersion[];
  reason?: string;
}

export interface CredentialSummary {
  key: string;
  accountId?: string;
  updatedAt: string;
  summary: {
    label: string;
    detail?: string;
    fileName?: string;
  };
}

export interface BoundAccount {
  id: string;
  label: string;
  detail?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AccountIndexEntry {
  accounts: BoundAccount[];
  activeAccountId: string;
}

export type AccountIndex = Record<StoreKind, AccountIndexEntry>;

export interface StoreApp {
  id: string;
  name: string;
  platform: string;
  appIconUrl?: string;
  packageName?: string;
  appleId?: string;
  bundleId?: string;
  projectId?: string;
  issuerId?: string;
  source?: string;
}

/** 读 Google 应用列表时发现的 Android Publisher 问题：API 未启用，或服务账号没有权限 */
export interface GooglePublisherIssue {
  kind: "api-disabled" | "denied";
  reason: string;
}

export interface StoreAppListResult {
  ok: boolean;
  apps: StoreApp[];
  reason?: string;
  /** Google 密钥本身被拒（密钥无效，不只是读列表失败） */
  authFailed?: boolean;
  publisherIssue?: GooglePublisherIssue;
  logs?: string[];
}

/** 绑定页 Google 卡片的提示：账号已连接，但读列表或接口权限有问题 */
export interface GoogleAccountNotice {
  kind: "list-failed" | "no-apps" | "publisher";
  messages: string[];
}

export interface StoreAppCacheRecord {
  store: StoreKind;
  accountId: string;
  updatedAt: string;
  account: {
    id: string;
    label: string;
    detail?: string;
  };
  apps: StoreApp[];
}

export type StoreAppCacheMap = Partial<Record<StoreKind, Record<string, StoreAppCacheRecord>>>;

export interface MetadataLocale {
  appName: string;
  subtitle: string;
  promotionalText?: string;
  description: string;
  keywords: string;
  releaseNotes: string;
  websiteUrl?: string;
  supportUrl?: string;
  privacyUrl?: string;
  privacyChoicesUrl?: string;
}

export interface RemoteAsset {
  url: string;
  /** 商店侧资源 id（Apple appScreenshot id / GP image id），删除与排序用 */
  id?: string;
  /** Apple 截图集 id（locale × displayType），排序用 */
  setId?: string;
  fileName: string;
  label?: string;
  locale?: string;
  kind?: "image" | "video";
  thumbnailUrl?: string;
  mimeType?: string;
  state?: string;
}

export interface RemoteAssetBundle {
  appIconUrl?: string;
  appPreviews?: RemoteAsset[];
  screenshots: RemoteAsset[];
  fetchedAt?: string;
}

export interface MetadataState {
  selectedAppId: string;
  defaultLocale: string;
  category: string;
  websiteUrl: string;
  promotionalText?: string;
  privacyUrl: string;
  supportUrl?: string;
  copyright?: string;
  appIconUrl?: string;
  appInfoId?: string;
  appInfoState?: string;
  primaryCategoryId?: string;
  secondaryCategoryId?: string;
  privacyChoicesUrl?: string;
  contentRightsDeclaration?: string;
  appStoreVersionId?: string;
  appStoreVersionString?: string;
  appStoreState?: string;
  releaseType?: "MANUAL" | "AFTER_APPROVAL" | "SCHEDULED" | "";
  phasedReleaseEnabled?: boolean;
  phasedReleaseState?: string;
  usesIdfa?: boolean | null;
  googleDefaultLanguage?: string;
  /** Google Play 商店详情联系信息（应用级 edits.details；统一工作台 google 单端字段） */
  contactEmail?: string;
  contactPhone?: string;
  contactWebsite?: string;
  lockedFields?: string[];
  availableLanguages?: string[];
  /** 用户在本地明确移除、待下次同步时在远端一并删除的语言列表 */
  removedLocales?: string[];
  primary: MetadataLocale;
  // Cloud baseline of the primary language for this version. Captured on fetch and
  // refreshed on remote push; new localizations are seeded from this (not from the
  // possibly-unsynced live primary).
  primaryBackup?: MetadataLocale;
  translations: Record<string, MetadataLocale>;
  targetLanguages: string[];
  remoteAssets?: RemoteAssetBundle;
  _tempSnapshot?: string;
}

export interface AppReviewDetailDraft {
  contactFirstName: string;
  contactLastName: string;
  contactPhone: string;
  contactEmail: string;
  demoAccountRequired: boolean;
  demoAccountName: string;
  demoAccountPassword: string;
  notes: string;
}

export type ManualChecklistKey =
  | "appPrivacy"
  | "dsa"
  | "icp"
  | "tax"
  | "medicalDevice";

export type ManualChecklistState = Record<ManualChecklistKey, boolean>;

/**
 * 步骤 03 的一张本地待上传截图:用户在别处做好的图片文件。
 * 只存路径、尺寸和缩略图,原图在「同步云端」时由主进程按路径读取。
 */
export interface LocalShot {
  id: string;
  /** 本机绝对路径。同步前文件被移走或删除时,该张会报「找不到文件」 */
  filePath: string;
  fileName: string;
  width: number;
  height: number;
  /** 缩略图(JPEG dataURL),仅供画廊展示 */
  previewDataUrl: string;
  /** 归到哪一组展示(按尺寸判断,见 console/shots.ts 的 classifyShot) */
  deviceClass: DeviceClass;
  /** 这张图属于哪门语言(上传时面板正在看的语言) */
  locale: string;
  /** 各端的目标截图位:AS 是 ScreenshotDisplayType,GP 是 AppImageType;没有 = 该端不收这个尺寸 */
  targets: { apple?: string; google?: string };
  /** queued=待上传 / uploading=上传中 / uploaded=已上传 / failed=失败可重传 */
  status?: "queued" | "uploading" | "uploaded" | "failed";
  /** status==="failed" 时的失败原因,供 UI 展示 */
  reason?: string;
  /** 已经传到哪些端。某端可能因版本锁定被跳过,等它可写后再补传 */
  uploadedStores?: StoreKind[];
  /** 各端的上传成功时间(ISO):该端线上素材在此之后刷新过即已包含它,画廊不再重复展示本地卡 */
  uploadedAtByStore?: Partial<Record<StoreKind, string>>;
}

export interface AppleBuildOption {
  id: string;
  buildVersion: string;
  versionString: string;
  processingState: string;
  uploadedDate?: string;
  usesNonExemptEncryption?: boolean | null;
  encryptionAlgorithm?: "exempt" | "standard" | "proprietary" | "mixed";
  appEncryptionDeclarationId?: string;
  localComplianceSet?: boolean;
  // App Store Connect 在构建上传约 90 天后标记 expired；过期构建仍展示但不可提交。
  expired?: boolean;
}

export interface GoogleBundleOption {
  versionCode: number;
  /** 尽量从 tracks release 名补出的版本名（如 "1.1.2"）；无则只显示 versionCode。 */
  name?: string;
}

/**
 * 拖入安装包后立即插入构建列表的本地条目：上传中 →（仅 IPA）处理中 → 完成后清除、
 * 由刷新出的线上条目接管；失败则原地展示原因。会话内状态，切绑定即作废。
 */
export interface LocalUploadEntry {
  /** 会话内上传序号：后发上传直接接管槽位，先前上传的异步补丁按 seq 不匹配丢弃。 */
  seq: number;
  fileName: string;
  /** 所属应用图标（拖入时从当前选中应用取），拖拽区占用态展示；无则回退 IPA/AAB 徽标。 */
  iconUrl?: string;
  /** apple：营销版本号；google：versionName。解析失败为空，标题回退文件名。 */
  versionLabel: string;
  /** apple：构建号 CFBundleVersion；google：String(versionCode)。用于与线上列表去重。 */
  buildLabel: string;
  phase: "uploading" | "processing" | "upload-failed" | "process-failed";
  reason?: string;
}

export interface AppleEncryptionDeclaration {
  id: string;
  codeValue: string;
  documentName: string;
  state: string;
  uploadedDate?: string;
  exempt?: boolean | null;
  usesEncryption?: boolean | null;
  platform?: string;
}

export interface DeployState {
  artifactPath: string;
  artifactSize?: number;
  artifactModifiedAt?: string;
  track: string;
  rollout: number;
  versionString?: string;
  copyright?: string;
  releaseType?: "MANUAL" | "AFTER_APPROVAL" | "SCHEDULED";
  usesIdfa?: boolean;
  status: "idle" | "working" | "processing" | "ready" | "submitting" | "submitted" | "done" | "error";
  appleBuildId?: string;
  appleBuildVersion?: string;
  appleBuildProcessingState?: string;
  appleBuilds?: AppleBuildOption[];
  appleSubmissionId?: string;
  appleUploadStartedAt?: number;
  appleLatestBuildId?: string;
  /** 拖入 AAB 后立即上传得到的 bundle versionCode；发布时复用，跳过重传。 */
  googleVersionCode?: number;
  /** GP 已上传的 App Bundle 列表（最新 N 个，供选择，类比 AS 的 appleBuilds）。 */
  googleBundles?: GoogleBundleOption[];
  /** GP 手动发布：true=发布为草稿 release（status:draft，不上线，之后在 Console 手动发布）；
   *  false/缺省=自动（审核后全量/灰度上线）。AS 的「手动发布」用 metadata.releaseType=MANUAL。 */
  googleManualRelease?: boolean;
  encryptionAlgorithm?: "exempt" | "standard" | "proprietary" | "mixed";
  usesNonExemptEncryption?: boolean;
  appEncryptionDeclarationId?: string;
  reviewDetail?: AppReviewDetailDraft;
  reviewDetailId?: string;
  /** 仅当用户在界面修改过审核联系人/演示账号时为 true，避免拿载入时的旧快照覆盖他人在 ASC 网页上的修改 */
  reviewDetailDirty?: boolean;
  manualChecklist?: ManualChecklistState;
  logs: string[];
  _tempSnapshot?: string;
}

/** 本地 BYOK AI 翻译配置（脱敏返回，不含明文 API Key）。 */
export interface AiTranslationConfig {
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyPreview: string;
  configured: boolean;
  encryptionAvailable: boolean;
  encryptionBackend?: string;
  /** 是否允许在中文界面下自动把原始商店报错发给 BYOK AI 接口翻译（默认 false，保护隐私）。 */
  translateErrors: boolean;
}

export type AiTranslationSaveResult =
  | { ok: true; config: AiTranslationConfig }
  | { ok: false; reason: string };

export type AiTranslationTestResult =
  | { ok: true; latencyMs: number; model: string; sample: string }
  | { ok: false; reason: string };
