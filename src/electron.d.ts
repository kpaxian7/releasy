import type {
  AccountIndex,
  AppleBuildOption,
  AppleEncryptionDeclaration,
  AppReviewDetailDraft,
  AiTranslationConfig,
  AiTranslationSaveResult,
  AiTranslationTestResult,
  CredentialSummary,
  DeployState,
  GooglePublisherIssue,
  RemoteAssetBundle,
  StoreApp,
  StoreAppCacheMap,
  StoreAppListResult,
  StoreKind,
  StoreVersionListResult
} from "./types";

/** 一张待上传的截图:渲染层只给文件路径,主进程读取并处理(带 alpha 的 PNG 会先去掉 alpha) */
type UploadImage = {
  shotId: string;
  filePath: string;
  appleDisplayType?: string;
  googleImageType?: string;
  /** 添加时读到的像素尺寸:同步时文件已是别的尺寸则该张记失败(changedFile),不会传进错的截图位 */
  width?: number;
  height?: number;
};
type UploadShotResult = {
  shotId: string;
  ok: boolean;
  reason?: string;
  /** 本机文件已不在原路径(被移走或删除) */
  missingFile?: boolean;
  /** 文件在添加后被换成了别的尺寸 */
  changedFile?: boolean;
  /** 这个截图位在线上已满(适配器按内容去重之后数的) */
  overLimit?: boolean;
  /** 单张文件体积超出目标商店上限（例如 Google Play 15 MB） */
  tooLarge?: boolean;
  actualMb?: number;
  maxMb?: number;
};
/** shots:inspect 的单张结果 */
type ShotFileInfo =
  | {
      ok: true;
      filePath: string;
      fileName: string;
      width: number;
      height: number;
      bytes: number;
      format: "png" | "jpeg";
      hasAlpha: boolean;
      previewDataUrl: string;
    }
  | {
      ok: false;
      filePath: string;
      fileName: string;
      /** extension=不是 PNG/JPEG;missing=文件不在;tooLarge=超过 30 MB;invalid=内容不是有效图片 */
      code: "extension" | "missing" | "tooLarge" | "invalid";
      reason: string;
    };
type UploadResult =
  | {
      ok: true;
      partial?: boolean;
      changesNotSentForReview?: boolean;
      reason?: string;
      results: UploadShotResult[];
      logs: string[];
    }
  | { ok: false; reason: string; results?: UploadShotResult[]; logs: string[] };

declare global {
  interface Window {
    releasy?: {
      getWorkspace: () => Promise<{ userData: string; encryptionAvailable: boolean; encryptionBackend?: string }>;
      selectFile: (options: {
        title?: string;
        properties?: string[];
        filters?: { name: string; extensions: string[] }[];
      }) => Promise<string | null>;
      selectFiles: (options: {
        title?: string;
        properties?: string[];
        filters?: { name: string; extensions: string[] }[];
      }) => Promise<string[]>;
      statFile: (filePath: string) => Promise<{
        filePath: string;
        fileName: string;
        size: number;
        modifiedAt: string;
      } | null>;
      /** 把拖拽进来的 File 解析为本机绝对路径（同步，Electron webUtils）。 */
      getPathForFile: (file: File) => string;
      bindAppleCredentials: (payload: {
        issuerId: string;
        keyId: string;
        p8FilePath?: string;
      }) => Promise<
        | null
        | { error: { code: string; message: string } }
        | {
            store: "apple";
            accountId: string;
            account: { id: string; label: string; detail?: string };
            /** Issuer ID 相同的旧账号:绑定迁移到 accountId 后由渲染层移除 */
            replacedAccountIds: string[];
            updatedAt: string;
            apps: StoreApp[];
            logs: string[];
            summaries: { key: string; summary: { label: string; detail?: string; fileName?: string } }[];
          }
      >;
      importCredentialFile: (payload: {
        store: StoreKind | "global";
        key: string;
        title?: string;
        filters?: { name: string; extensions: string[] }[];
      }) => Promise<
        | null
        | { error: { code: string; message: string } }
        | {
            store: StoreKind | "global";
            key: string;
            summary: { label: string; detail?: string; fileName?: string };
            accountId: string;
            account?: { id: string; label: string; detail?: string };
            apps?: StoreApp[];
            listOk?: boolean;
            listReason?: string;
            publisherIssue?: GooglePublisherIssue;
            updatedAt: string;
          }
      >;
      getCredentialSummary: (store: StoreKind | "global") => Promise<CredentialSummary[]>;
      listAccounts: () => Promise<AccountIndex>;
      removeAccount: (payload: {
        store: StoreKind;
        accountId: string;
      }) => Promise<{ ok: boolean; reason?: string; index?: AccountIndex }>;
      loadCachedApps: () => Promise<StoreAppCacheMap>;
      listApps: (payload: { store: StoreKind; accountId?: string }) => Promise<StoreAppListResult>;
      listVersions: (payload: {
        store: StoreKind;
        selectedAppId?: string;
        appleId?: string;
        packageName?: string;
        accountId?: string;
      }) => Promise<StoreVersionListResult>;
      saveMetadata: (payload: {
        store: StoreKind;
        data: unknown;
        packageName?: string;
        appleId?: string;
        selectedAppId?: string;
        appStoreVersionId?: string;
        googleTrack?: string;
        googleVersionCodes?: number[];
        remote?: boolean;
        /** 分区同步:basic=不含版本说明,releaseNotes=仅版本说明;缺省全量 */
        section?: "basic" | "releaseNotes";
        accountId?: string;
      }) => Promise<{
        store: StoreKind;
        savedAt: string;
        local: boolean;
        remote: boolean;
        partial?: boolean;
        fallback?: boolean;
        changesNotSentForReview?: boolean;
        reason?: string;
        logs: string[];
      }>;
      saveMetadataDraft: (payload: { key: string; data: unknown }) => Promise<{
        ok: boolean;
        savedAt?: string;
        reason?: string;
      }>;
      /** 读待上传截图文件的尺寸与缩略图(只读;一次最多 50 张,多的由调用方分批) */
      inspectShotFiles: (payload: { paths: string[] }) => Promise<ShotFileInfo[]>;
      getMetadataDraft: (payload: { key: string }) => Promise<{
        data: unknown;
        savedAt: string;
      } | null>;
      clearMetadataDraft: (payload: { key: string }) => Promise<{ ok: boolean; reason?: string }>;
      /** 按前缀批量清理草稿（解绑作废绑定下的内容草稿与截图队列） */
      clearMetadataDraftsByPrefix: (payload: { prefixes: string[] }) => Promise<{
        ok: boolean;
        removed: number;
        reason?: string;
      }>;
      fetchRemoteMetadata: (payload: {
        store: StoreKind;
        packageName?: string;
        appleId?: string;
        selectedAppId?: string;
        defaultLocale?: string;
        appStoreVersionId?: string;
        versionId?: string;
        googleTrack?: string;
        googleVersionCodes?: number[];
        accountId?: string;
      }) => Promise<
        | { ok: true; partial?: boolean; sectionErrors?: { section: string; reason: string }[]; logs: string[]; data: {
            partial?: boolean;
            sectionErrors?: { section: string; reason: string }[];
            defaultLocale?: string;
            websiteUrl?: string;
            promotionalText?: string;
            privacyUrl?: string;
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
            usesIdfa?: boolean | null;
            /** null = 读取失败、状态未知(推送时不得改动线上分阶段发布) */
            phasedReleaseEnabled?: boolean | null;
            phasedReleaseState?: string | null;
            googleDefaultLanguage?: string;
            contactEmail?: string;
            contactPhone?: string;
            contactWebsite?: string;
            lockedFields?: string[];
            primary: {
              appName: string;
              subtitle: string;
              promotionalText?: string;
              description: string;
              keywords?: string;
              releaseNotes?: string;
              websiteUrl?: string;
              supportUrl?: string;
              privacyUrl?: string;
              privacyChoicesUrl?: string;
            } | null;
            translations: Record<string, {
              appName: string;
              subtitle: string;
              promotionalText?: string;
              description: string;
              keywords?: string;
              releaseNotes: string;
              websiteUrl?: string;
              supportUrl?: string;
              privacyUrl?: string;
              privacyChoicesUrl?: string;
            }>;
            availableLanguages: string[];
            remoteAssets?: RemoteAssetBundle;
          } }
        | { ok: false; reason: string }
      >;
      createAppStoreVersion: (payload: {
        appleId?: string;
        selectedAppId?: string;
        versionString: string;
        copyright?: string;
        releaseType?: "MANUAL" | "AFTER_APPROVAL" | "SCHEDULED";
        usesIdfa?: boolean;
        accountId?: string;
      }) => Promise<
        | {
            ok: true;
            data: { id?: string; versionString?: string; appStoreState?: string; platform?: string };
            logs: string[];
          }
        | { ok: false; reason: string }
      >;
      renameAppStoreVersion: (payload: {
        appleId?: string;
        selectedAppId?: string;
        appStoreVersionId: string;
        versionString: string;
        accountId?: string;
      }) => Promise<
        | {
            ok: true;
            data: { id?: string; versionString?: string; appStoreState?: string };
            logs: string[];
          }
        | { ok: false; reason: string }
      >;
      translate: (payload: {
        text: string;
        sourceLanguage: string;
        targetLanguages: string[];
        /** 该字段字符上限:让后端 LLM 把每个译文压在此长度内(短字段才传) */
        maxLength?: number;
      }) => Promise<{
        translations: Record<string, string>;
        provider: string;
        fallback: boolean;
        reason?: string;
      }>;
      publish: (payload: {
        store: StoreKind;
        artifactPath: string;
        track?: string;
        rollout?: number;
        packageName?: string;
        selectedAppId?: string;
        appleId?: string;
        bundleId?: string;
        versionString?: string;
        buildVersion?: string;
        googleVersionCode?: number;
        googleManualRelease?: boolean;
        metadata?: unknown;
        pollIntervalMs?: number;
        pollMaxMs?: number;
        accountId?: string;
      }) => Promise<{
        status: string;
        stage?: string;
        changesNotSentForReview?: boolean;
        submittedAt: string;
        reason?: string;
        logs: string[];
        buildId?: string;
        buildVersion?: string;
        processingState?: string;
        usesNonExemptEncryption?: boolean | null;
        timedOut?: boolean;
        uploadStartedAt?: number;
      }>;
      pollAppStoreBuild: (payload: {
        appleId?: string;
        selectedAppId?: string;
        versionString?: string;
        buildVersion?: string;
        buildId?: string;
        uploadedAfter?: number;
        once?: boolean;
        pollIntervalMs?: number;
        pollMaxMs?: number;
        accountId?: string;
      }) => Promise<
        | {
            ok: true;
            status: "valid" | "processing";
            buildId?: string;
            buildVersion?: string;
            versionString?: string;
            processingState?: string;
            usesNonExemptEncryption?: boolean | null;
            timedOut?: boolean;
            logs: string[];
          }
        | {
            ok: false;
            status?: string;
            buildId?: string;
            processingState?: string;
            reason: string;
            logs: string[];
          }
      >;
      listAppStoreBuilds: (payload: {
        appleId?: string;
        selectedAppId?: string;
        versionString?: string;
        limit?: number;
        accountId?: string;
      }) => Promise<{
        ok: boolean;
        reason?: string;
        builds: AppleBuildOption[];
        logs: string[];
      }>;
      listAppStoreEncryptionDeclarations: (payload: {
        appleId?: string;
        selectedAppId?: string;
        accountId?: string;
      }) => Promise<{
        ok: boolean;
        reason?: string;
        declarations: AppleEncryptionDeclaration[];
        logs: string[];
      }>;
      setAppStoreBuildCompliance: (payload: {
        buildId: string;
        exportCompliance: {
          usesNonExemptEncryption: boolean;
          appEncryptionDeclarationId?: string;
        };
        accountId?: string;
      }) => Promise<
        | {
            ok: true;
            buildId: string;
            usesNonExemptEncryption: boolean;
            appEncryptionDeclarationId?: string;
            logs: string[];
          }
        | {
            ok: false;
            buildId?: string;
            reason: string;
            logs: string[];
          }
      >;
      submitAppStoreForReview: (payload: {
        appleId?: string;
        selectedAppId?: string;
        appStoreVersionId: string;
        buildId: string;
        platform?: "IOS";
        exportCompliance?: {
          usesNonExemptEncryption?: DeployState["usesNonExemptEncryption"];
          appEncryptionDeclarationId?: string;
        };
        accountId?: string;
      }) => Promise<
        | {
            ok: true;
            stage: string;
            buildId: string;
            appStoreVersionId: string;
            submissionId: string;
            reviewSubmissionItemId?: string;
            logs: string[];
          }
        | {
            ok: false;
            code?: string;
            extraItems?: string[];
            stage?: string;
            buildId?: string;
            reason: string;
            logs: string[];
          }
      >;
      fetchAppStoreReviewDetail: (payload: {
        appStoreVersionId: string;
        accountId?: string;
      }) => Promise<
        | { ok: true; data: (AppReviewDetailDraft & { id: string }) | null; logs: string[] }
        | { ok: false; reason: string; logs: string[] }
      >;
      saveAppStoreReviewDetail: (payload: {
        appStoreVersionId: string;
        draft: AppReviewDetailDraft;
        existingId?: string;
        accountId?: string;
      }) => Promise<
        | { ok: true; data: { id: string }; logs: string[] }
        | { ok: false; reason: string; logs: string[] }
      >;
      loadPrefs: () => Promise<{ uiLanguage: string; theme?: string }>;
      savePrefs: (payload: Partial<{ uiLanguage: string; theme: string }>) => Promise<{
        uiLanguage: string;
        theme?: string;
      }>;
      uploadAppStoreBuild: (payload: {
        artifactPath: string;
        fileName?: string;
        version?: string;
        platform?: string;
        selectedAppId?: string;
        appleId?: string;
        accountId?: string;
      }) => Promise<{
        ok: boolean;
        reason?: string;
        buildUploadId?: string;
        fileName?: string;
        fileSize?: number;
        cfBundleShortVersionString?: string;
        cfBundleVersion?: string;
        logs?: string[];
      }>;
      deleteAppStoreScreenshot: (payload: {
        screenshotId: string;
        accountId?: string;
      }) => Promise<{ ok: boolean; alreadyDeleted?: boolean; reason?: string }>;
      reorderAppStoreScreenshots: (payload: {
        screenshotSetId: string;
        orderedIds: string[];
        accountId?: string;
      }) => Promise<{ ok: boolean; reason?: string }>;
      deleteGooglePlayScreenshot: (payload: {
        selectedAppId?: string;
        packageName?: string;
        language?: string;
        imageType?: string;
        imageId?: string;
        imageUrl?: string;
        items?: {
          language?: string;
          imageType: string;
          imageId: string;
          imageUrl?: string;
        }[];
        accountId?: string;
      }) => Promise<{ ok: boolean; alreadyDeleted?: boolean; changesNotSentForReview?: boolean; reason?: string }>;
      reorderGooglePlayScreenshots: (payload: {
        selectedAppId?: string;
        packageName?: string;
        language?: string;
        imageType: string;
        orderedIds: string[];
        orderedUrls?: string[];
        accountId?: string;
      }) => Promise<{ ok: boolean; changesNotSentForReview?: boolean; reason?: string }>;
      uploadAppStoreScreenshots: (payload: {
        selectedAppId?: string;
        appleId?: string;
        appStoreVersionId?: string;
        locale: string;
        accountId?: string;
        images: UploadImage[];
      }) => Promise<UploadResult>;
      uploadGooglePlayScreenshots: (payload: {
        selectedAppId?: string;
        packageName?: string;
        locale: string;
        accountId?: string;
        images: UploadImage[];
      }) => Promise<UploadResult>;
      createGooglePlayDraftRelease: (payload: {
        selectedAppId?: string;
        packageName?: string;
        releaseName: string;
        track?: string;
        accountId?: string;
        /** create:已有草稿时拒绝(code=draft_exists);rename:只改已有草稿名,保留构建与说明 */
        mode?: "create" | "rename";
        previousName?: string;
      }) => Promise<{
        ok: boolean;
        code?: string;
        changesNotSentForReview?: boolean;
        reason?: string;
        logs?: string[];
      }>;
      uploadGooglePlayBundle: (payload: {
        selectedAppId?: string;
        packageName?: string;
        artifactPath: string;
        accountId?: string;
      }) => Promise<{
        ok: boolean;
        versionCode?: number;
        versionName?: string;
        /** versionCode 已被占用,且库里那个包与本地文件内容一致:没有重新上传,直接沿用 */
        alreadyUploaded?: boolean;
        changesNotSentForReview?: boolean;
        reason?: string;
        logs?: string[];
      }>;
      listGooglePlayBundles: (payload: {
        selectedAppId?: string;
        packageName?: string;
        accountId?: string;
        limit?: number;
      }) => Promise<{
        ok: boolean;
        bundles?: { versionCode: number; name?: string }[];
        /** 全轨道无已发布 release = draft app 首发，须去 Play Console 送审（不能经 API）。 */
        isFirstSubmission?: boolean;
        reason?: string;
      }>;
      /** 拖入 ipa/aab 后本地解析版本信息（拖入即识别，不发网络请求）。 */
      inspectArtifact: (payload: { path: string }) => Promise<{
        ok: boolean;
        kind?: "ipa" | "aab";
        /** ipa：营销版本号 CFBundleShortVersionString */
        versionString?: string;
        /** ipa：构建号 CFBundleVersion */
        buildVersion?: string;
        /** aab：versionCode */
        versionCode?: number;
        /** aab：versionName（可能为空串） */
        versionName?: string;
        reason?: string;
      }>;
      getAiConfig: (payload?: { baseUrl?: string }) => Promise<AiTranslationConfig>;
      saveAiConfig: (payload: {
        baseUrl?: string;
        model?: string;
        apiKey?: string;
        clearApiKey?: boolean;
        translateErrors?: boolean;
      }) => Promise<AiTranslationSaveResult>;
      testAiConfig: (payload?: { baseUrl?: string; model?: string }) => Promise<AiTranslationTestResult>;
    };
  }
}

export {};
