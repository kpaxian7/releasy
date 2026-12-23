import {
  APPLE_FIELD_LIMITS as SHARED_APPLE_LIMITS,
  GOOGLE_FIELD_LIMITS as SHARED_GOOGLE_LIMITS,
  unicodeLength
} from "../../shared/limits.js";
import type {
  AppConsoleStep,
  AppReviewDetailDraft,
  DeployState,
  ManualChecklistKey,
  MetadataState,
  StoreKind
} from "../types";
import type { TranslationKey } from "../i18n";

export type ValidationFieldKey =
  | "appName"
  | "subtitle"
  | "category"
  | "description"
  | "keywords"
  | "releaseNotes"
  | "promotionalText"
  | "websiteUrl"
  | "supportUrl"
  | "privacyUrl";

export type ValidationVersionField = "copyright" | "appStoreVersionString" | "usesIdfa";

export type ValidationReviewField = keyof AppReviewDetailDraft;

export type ValidationSeverity = "error" | "warning";

export interface ValidationIssue {
  step: AppConsoleStep;
  locale?: string;
  field?: ValidationFieldKey;
  versionField?: ValidationVersionField;
  reviewField?: ValidationReviewField;
  checklistKey?: ManualChecklistKey | "all";
  severity?: ValidationSeverity;
  messageKey: TranslationKey;
  messageVars?: Record<string, string | number>;
  requiresAsc?: boolean;
}

export interface ValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
}

// 必填字段。App Store 的副标题与宣传文本是选填(ASC 不要求),只校验长度——
// 曾按必填处理,任一语言没填副标题就拦下整个「同步云端」与提交
const APPLE_LOCALE_FIELDS: ValidationFieldKey[] = [
  "appName",
  "description",
  "keywords",
  "releaseNotes",
  "supportUrl"
];
const APPLE_OPTIONAL_LENGTH_FIELDS: ValidationFieldKey[] = ["subtitle", "promotionalText"];

const GOOGLE_LOCALE_FIELDS: ValidationFieldKey[] = [
  "appName",
  "subtitle",
  "description",
  "releaseNotes"
];

const KEYWORDS_MAX = SHARED_APPLE_LIMITS.keywords;

const APPLE_FIELD_LIMITS: Partial<Record<ValidationFieldKey, number>> = {
  appName: SHARED_APPLE_LIMITS.appName,
  subtitle: SHARED_APPLE_LIMITS.subtitle,
  description: SHARED_APPLE_LIMITS.description,
  promotionalText: SHARED_APPLE_LIMITS.promotionalText,
  releaseNotes: SHARED_APPLE_LIMITS.releaseNotes
};
const GOOGLE_FIELD_LIMITS: Partial<Record<ValidationFieldKey, number>> = {
  appName: SHARED_GOOGLE_LIMITS.appName,
  subtitle: SHARED_GOOGLE_LIMITS.shortDescription,
  description: SHARED_GOOGLE_LIMITS.description,
  releaseNotes: SHARED_GOOGLE_LIMITS.releaseNotes
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isFilled(value?: string) {
  return Boolean((value || "").trim());
}

export function charLength(value?: string): number {
  return unicodeLength(value);
}

function isValidHttpUrl(value?: string): boolean {
  const trimmed = (value || "").trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function localesToCheck(metadata: MetadataState): string[] {
  const out = [metadata.defaultLocale, ...Object.keys(metadata.translations || {})];
  return Array.from(new Set(out.filter(Boolean)));
}

function localeData(metadata: MetadataState, locale: string) {
  if (locale === metadata.defaultLocale) return metadata.primary;
  return metadata.translations?.[locale];
}

export function validateMetadataLocales(
  store: StoreKind,
  metadata: MetadataState,
  // App Store 应用的首个版本没有「更新说明」(ASC 拒绝写 whatsNew,适配器也不发送):不查这个字段
  options: { appleFirstVersion?: boolean } = {}
): ValidationIssue[] {
  const skipNotes = store === "apple" && options.appleFirstVersion === true;
  const fields = (store === "apple" ? APPLE_LOCALE_FIELDS : GOOGLE_LOCALE_FIELDS).filter(
    (field) => !(skipNotes && field === "releaseNotes")
  );
  const issues: ValidationIssue[] = [];
  if (store === "apple" && !isFilled(metadata.primaryCategoryId)) {
    issues.push({
      step: "basic",
      field: "category",
      severity: "error",
      messageKey: "validation.appFieldRequired",
      messageVars: { field: "category" }
    });
  }
  if (store === "google" && isFilled(metadata.contactEmail) && !EMAIL_RE.test((metadata.contactEmail || "").trim())) {
    issues.push({
      step: "basic",
      severity: "error",
      messageKey: "validation.invalidEmail"
    });
  }
  if (store === "google" && isFilled(metadata.contactWebsite) && !isValidHttpUrl(metadata.contactWebsite)) {
    issues.push({
      step: "basic",
      field: "websiteUrl",
      severity: "error",
      messageKey: "validation.invalidUrl",
      messageVars: { field: "websiteUrl" }
    });
  }
  for (const locale of localesToCheck(metadata)) {
    const data = localeData(metadata, locale);
    if (!data) {
      issues.push({
        step: "basic",
        locale,
        severity: "error",
        messageKey: "validation.localeMissing"
      });
      continue;
    }
    const limits = store === "apple" ? APPLE_FIELD_LIMITS : GOOGLE_FIELD_LIMITS;
    for (const field of fields) {
      const value = (data as unknown as Record<string, string | undefined>)[field];
      if (!isFilled(value)) {
        issues.push({
          step: "basic",
          locale,
          field,
          severity: "error",
          messageKey: "validation.fieldRequired",
          messageVars: { locale, field }
        });
        continue;
      }
      const max = limits[field];
      const count = charLength(value);
      if (max && count > max) {
        issues.push({
          step: "basic",
          locale,
          field,
          severity: "error",
          messageKey: "validation.fieldTooLong",
          messageVars: { locale, field, max, count }
        });
      }
    }
    if (store === "apple") {
      if (isFilled(data.supportUrl) && !isValidHttpUrl(data.supportUrl)) {
        issues.push({
          step: "basic",
          locale,
          field: "supportUrl",
          severity: "error",
          messageKey: "validation.invalidUrl",
          messageVars: { field: "supportUrl" }
        });
      }
      if (isFilled(data.websiteUrl) && !isValidHttpUrl(data.websiteUrl)) {
        issues.push({
          step: "basic",
          locale,
          field: "websiteUrl",
          severity: "error",
          messageKey: "validation.invalidUrl",
          messageVars: { field: "websiteUrl" }
        });
      }
      if (isFilled(data.privacyUrl) && !isValidHttpUrl(data.privacyUrl)) {
        issues.push({
          step: "basic",
          locale,
          field: "privacyUrl",
          severity: "error",
          messageKey: "validation.invalidUrl",
          messageVars: { field: "privacyUrl" }
        });
      }
      for (const field of APPLE_OPTIONAL_LENGTH_FIELDS) {
        const value = (data as unknown as Record<string, string | undefined>)[field] || "";
        const max = APPLE_FIELD_LIMITS[field];
        const count = charLength(value);
        if (max && count > max) {
          issues.push({
            step: "basic",
            locale,
            field,
            severity: "error",
            messageKey: "validation.fieldTooLong",
            messageVars: { locale, field, max, count }
          });
        }
      }
    }
    if (store === "apple" && data.keywords && charLength(data.keywords) > KEYWORDS_MAX) {
      issues.push({
        step: "basic",
        locale,
        field: "keywords",
        severity: "error",
        messageKey: "validation.keywordsTooLong",
        messageVars: { locale, max: KEYWORDS_MAX }
      });
    }
  }
  return issues;
}

export function validateAscOnlyFields(
  _store: StoreKind,
  _metadata: MetadataState
): ValidationIssue[] {
  return [];
}

export function validateVersionAttributes(
  store: StoreKind,
  metadata: MetadataState
): ValidationIssue[] {
  if (store !== "apple") return [];
  const issues: ValidationIssue[] = [];
  if (!isFilled(metadata.copyright)) {
    issues.push({
      step: "basic",
      versionField: "copyright",
      severity: "error",
      messageKey: "validation.copyrightRequired"
    });
  }
  return issues;
}

export function validateUsesIdfaConfirmed(
  _store: StoreKind,
  _metadata: MetadataState
): ValidationIssue[] {
  // IDFA 暂不展示（UI 已隐藏 IDFA 控件）→ 暂不强制确认，避免无处可设却被拦下提交。
  // 恢复 IDFA 展示时，恢复下方原校验逻辑：
  //   if (store !== "apple") return [];
  //   if (typeof metadata.usesIdfa === "boolean") return [];
  //   return [{ step: "basic", versionField: "usesIdfa", severity: "error", messageKey: "validation.usesIdfaMissing" }];
  return [];
}

export function validateScreenshots(metadata: MetadataState, store?: StoreKind): ValidationIssue[] {
  const screenshots = (metadata.remoteAssets?.screenshots || []).filter((item) =>
    store === "google" ? String(item?.label || "").toLowerCase() !== "featuregraphic" : true
  );
  if (screenshots.length === 0) {
    return [
      {
        step: "screenshots",
        severity: "warning",
        messageKey: "validation.screenshotsMissing"
      }
    ];
  }
  return [];
}

export function validateReviewBuild(store: StoreKind, deploy: DeployState): ValidationIssue[] {
  if (store === "apple") {
    if (!deploy.appleBuildId) {
      return [
        {
          step: "artifact",
          severity: "error",
          messageKey: "validation.appleBuildMissing"
        }
      ];
    }
    const build = (deploy.appleBuilds || []).find((item) => item.id === deploy.appleBuildId);
    const algorithm =
      deploy.encryptionAlgorithm || (deploy.usesNonExemptEncryption ? "standard" : "exempt");
    // ASC 上已设置好 usesNonExemptEncryption===true 且本次未在本地清空/重选声明时，不因列表中无 declarationId 而拦截
    const serverConfirmedNonExempt =
      build?.usesNonExemptEncryption === true && !build.localComplianceSet;
    if (
      algorithm !== "exempt" &&
      !(deploy.appEncryptionDeclarationId || "").trim() &&
      !serverConfirmedNonExempt
    ) {
      return [
        {
          step: "artifact",
          severity: "error",
          messageKey: "validation.complianceMissing"
        }
      ];
    }
    return [];
  }
  // GP 构建就绪 = 选中已有 bundle（googleVersionCode）或本次拖入上传（artifactPath）。
  if (!deploy.googleVersionCode && !deploy.artifactPath) {
    return [
      {
        step: "artifact",
        severity: "error",
        messageKey: "validation.googleArtifactMissing"
      }
    ];
  }
  return [];
}

export function validateReviewDetail(
  store: StoreKind,
  deploy: DeployState
): ValidationIssue[] {
  if (store !== "apple") return [];
  const draft: AppReviewDetailDraft | undefined = deploy.reviewDetail;
  const issues: ValidationIssue[] = [];
  const required: ValidationReviewField[] = [
    "contactFirstName",
    "contactLastName",
    "contactPhone",
    "contactEmail"
  ];
  for (const field of required) {
    if (!isFilled(draft?.[field] as string | undefined)) {
      issues.push({
        step: "basic",
        reviewField: field,
        severity: "error",
        messageKey: "validation.reviewFieldRequired",
        messageVars: { field }
      });
    }
  }
  if (draft?.contactEmail && isFilled(draft.contactEmail) && !EMAIL_RE.test(draft.contactEmail.trim())) {
    issues.push({
      step: "basic",
      reviewField: "contactEmail",
      severity: "error",
      messageKey: "validation.reviewEmailInvalid"
    });
  }
  if (draft?.demoAccountRequired) {
    if (!isFilled(draft.demoAccountName)) {
      issues.push({
        step: "basic",
        reviewField: "demoAccountName",
        severity: "error",
        messageKey: "validation.reviewFieldRequired",
        messageVars: { field: "demoAccountName" }
      });
    }
    if (!isFilled(draft.demoAccountPassword)) {
      issues.push({
        step: "basic",
        reviewField: "demoAccountPassword",
        severity: "error",
        messageKey: "validation.reviewFieldRequired",
        messageVars: { field: "demoAccountPassword" }
      });
    }
  }
  return issues;
}

export function validateSubmitReady(
  store: StoreKind,
  metadata: MetadataState,
  deploy: DeployState,
  options: { appleFirstVersion?: boolean } = {}
): ValidationResult {
  const issues = [
    ...validateMetadataLocales(store, metadata, options),
    ...validateAscOnlyFields(store, metadata),
    ...validateVersionAttributes(store, metadata),
    ...validateUsesIdfaConfirmed(store, metadata),
    ...validateScreenshots(metadata, store),
    ...validateReviewBuild(store, deploy),
    ...validateReviewDetail(store, deploy)
  ];
  const blocking = issues.filter((issue) => (issue.severity || "error") === "error");
  return { ok: blocking.length === 0, issues };
}

export function fieldKey(locale: string, field: ValidationFieldKey) {
  return `${locale}::${field}`;
}

export function versionFieldKey(field: ValidationVersionField) {
  return `__version__::${field}`;
}

export function reviewFieldKey(field: ValidationReviewField) {
  return `__review__::${field}`;
}

export function checklistFieldKey(key: ManualChecklistKey | "all") {
  return `__checklist__::${key}`;
}

export function buildInvalidFieldSet(issues: ValidationIssue[]): Set<string> {
  const set = new Set<string>();
  for (const issue of issues) {
    if ((issue.severity || "error") !== "error") continue;
    if (issue.locale && issue.field) {
      set.add(fieldKey(issue.locale, issue.field));
    }
    if (issue.versionField) {
      set.add(versionFieldKey(issue.versionField));
    }
    if (issue.reviewField) {
      set.add(reviewFieldKey(issue.reviewField));
    }
    if (issue.checklistKey) {
      set.add(checklistFieldKey(issue.checklistKey));
    }
  }
  return set;
}

function metadataSnapshot(metadata: MetadataState): string {
  const parts = [
    metadata.primary.appName,
    metadata.primary.subtitle,
    metadata.primary.description,
    metadata.primary.keywords,
    metadata.primary.releaseNotes,
    metadata.primary.promotionalText,
    metadata.primary.websiteUrl,
    metadata.primary.supportUrl,
    metadata.primary.privacyUrl,
    metadata.primary.privacyChoicesUrl,
    metadata.defaultLocale,
    metadata.category,
    metadata.websiteUrl,
    metadata.privacyUrl,
    metadata.supportUrl,
    metadata.copyright,
    metadata.primaryCategoryId,
    metadata.secondaryCategoryId,
    // 版本号、内容版权声明、分阶段发布、以及步骤 04 的 releaseType（手动/自动发布）不计入步骤 01 元数据快照
    String(metadata.usesIdfa),
    metadata.googleDefaultLanguage,
    metadata.contactEmail,
    metadata.contactPhone,
    metadata.contactWebsite,
    JSON.stringify(
      Object.keys(metadata.translations || {})
        .sort()
        .map((code) => [code, metadata.translations[code]])
    ),
    JSON.stringify([...(metadata.removedLocales || [])].sort()),
    JSON.stringify(metadata.targetLanguages)
  ];
  return parts.join("|");
}

function deploySnapshot(deploy: DeployState): string {
  const parts = [
    deploy.versionString,
    deploy.copyright,
    deploy.releaseType,
    String(deploy.usesIdfa),
    deploy.appleBuildId,
    deploy.encryptionAlgorithm,
    String(deploy.usesNonExemptEncryption),
    JSON.stringify(deploy.reviewDetail),
    JSON.stringify(deploy.manualChecklist)
  ];
  return parts.join("|");
}

export function hasUnsavedChanges(
  metadata: MetadataState,
  deploy: DeployState,
  metadataTempSnapshot?: string,
  deployTempSnapshot?: string
): boolean {
  const currentMetaSnap = metadataSnapshot(metadata);
  const currentDeploySnap = deploySnapshot(deploy);
  return currentMetaSnap !== (metadataTempSnapshot || "") || currentDeploySnap !== (deployTempSnapshot || "");
}

// Metadata-only dirty check for the "临时保存" button, which persists metadata
// (not deploy/review detail). Comparing only the metadata snapshot avoids false
// positives from deploy-side state that loads asynchronously (e.g. apple review
// detail) after a version is selected.
export function hasUnsavedMetadataChanges(
  metadata: MetadataState,
  metadataTempSnapshot?: string
): boolean {
  return metadataSnapshot(metadata) !== (metadataTempSnapshot || "");
}

export function updateTempSnapshot(
  metadata: MetadataState,
  deploy: DeployState
): { metadata: string; deploy: string } {
  return {
    metadata: metadataSnapshot(metadata),
    deploy: deploySnapshot(deploy)
  };
}

export type SyncSection = "basic" | "releaseNotes";

/**
 * 分区同步后的新基线:把 source 里属于 section 的字段写进 baseline,其余字段保持 baseline。
 * releaseNotes 区 = 主语言与各语言的 releaseNotes;basic 区 = 除 releaseNotes 外的全部内容。
 * 分区推送只更新了远端的一部分,基线也只能前进这一部分,否则另一区未推送的改动会被误判为已同步。
 */
export function mergeSectionIntoBaseline(
  baseline: MetadataState,
  source: MetadataState,
  section: SyncSection
): MetadataState {
  if (section === "releaseNotes") {
    const translations = { ...(baseline.translations || {}) };
    for (const [code, locale] of Object.entries(source.translations || {})) {
      // 基线里没有的新语言、且没写更新说明:releaseNotes 分区对它无内容可推,不能因此把它加进基线
      // (否则只是新增语言,步骤 02 的未同步红点也会亮)
      if (!translations[code] && !(locale.releaseNotes || "").trim()) continue;
      const base = translations[code] ?? {
        appName: "",
        subtitle: "",
        promotionalText: "",
        description: "",
        keywords: "",
        releaseNotes: "",
        websiteUrl: "",
        supportUrl: "",
        privacyUrl: "",
        privacyChoicesUrl: ""
      };
      translations[code] = { ...base, releaseNotes: locale.releaseNotes ?? "" };
    }
    return {
      ...baseline,
      primary: { ...baseline.primary, releaseNotes: source.primary.releaseNotes },
      translations
    };
  }
  const translations = Object.fromEntries(
    Object.entries(source.translations || {}).map(([code, locale]) => [
      code,
      { ...locale, releaseNotes: baseline.translations?.[code]?.releaseNotes ?? "" }
    ])
  );
  return {
    ...source,
    primary: { ...source.primary, releaseNotes: baseline.primary.releaseNotes },
    translations
  };
}

/** 某个同步分区相对基线是否有未推送的改动(基线缺失时按整体比较)。 */
export function hasUnsyncedSectionChanges(
  current: MetadataState,
  baseline: MetadataState | undefined,
  baselineSnapshot: string,
  section: SyncSection
): boolean {
  if (!baseline) return hasUnsavedMetadataChanges(current, baselineSnapshot);
  return metadataSnapshot(mergeSectionIntoBaseline(baseline, current, section)) !== metadataSnapshot(baseline);
}
