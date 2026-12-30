import { APPLE_FIELD_LIMITS, GOOGLE_FIELD_LIMITS } from "../../shared/limits.js";
import { getLocaleDisplayName } from "../../shared/locales.js";
import { isComplianceMissing } from "../components/shared/ComplianceModal";
import { dictionary, type TranslationKey, type UiLanguage } from "../i18n";
import type { DeployState, MetadataState, StoreKind } from "../types";
import {
  charLength,
  validateMetadataLocales,
  validateScreenshots,
  validateVersionAttributes,
  type ValidationIssue
} from "../utils/validation";
import type { ConsoleUiState } from "./bindings";
import { specOf } from "./fields";
import { fillWriteThroughLocales, getEntryValue, type MetadataPair } from "./unified";

/**
 * 提交前检查 · 双端清单（spec 步骤 04）。
 * 5 个检查项 × AS/GP 两列；待处理计数三处同源（页签徽标 / 卡片徽标 / 底部提示）。
 * GP 数据安全表为 Console 维护的信息位（info），不计入待处理、不阻塞提交。
 */

export interface CheckCell {
  ok: boolean;
  textKey: TranslationKey;
  textVars?: Record<string, string | number>;
  /** 信息位：展示为 ✓ 但属外部系统维护,不参与计数 */
  info?: boolean;
  /** 信息 tips：单元格文案后渲染 ⓘ 图标 + 悬浮说明 */
  tip?: TranslationKey;
  /** 动态拼接的多行悬浮明细（如多语言缺失明细），优先于 tip 渲染 */
  tipText?: string;
  action?: { step: 1 | 2 | 3; locale?: string; labelKey: TranslationKey };
}

function tr(
  lang: UiLanguage,
  key: TranslationKey,
  vars?: Record<string, string | number>
): string {
  const entry = dictionary[key];
  const template = entry?.[lang] ?? entry?.["zh-CN"] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : ""
  );
}

/** 中英文混排时若字段名以 ASCII 字母/数字结尾（如「技术支持 URL」），与紧随其后的中文动词间补一个半角空格。 */
function padCjkSuffix(prefix: string, lang: UiLanguage): string {
  if (lang !== "zh-CN") return prefix;
  return /[A-Za-z0-9]$/.test(prefix) ? `${prefix} ` : prefix;
}

function formatLocaleList(
  codes: string[],
  lang: UiLanguage,
  maxInline = 2
): { inline: string; full: string; truncated: boolean } {
  const sep = tr(lang, "uc.checkListSep");
  const names = codes.map((code) => getLocaleDisplayName(code, lang));
  const full = names.join(sep);
  if (names.length <= maxInline) {
    return { inline: full, full, truncated: false };
  }
  const preview = names.slice(0, maxInline).join(sep);
  const inline = tr(lang, "uc.checkLangsMore", {
    preview,
    total: names.length,
    rest: names.length - maxInline
  });
  return { inline, full, truncated: true };
}

function formatFieldList(
  fields: string[],
  lang: UiLanguage,
  maxInline = 3
): { inline: string; full: string; truncated: boolean } {
  const sep = tr(lang, "uc.checkListSep");
  const full = fields.join(sep);
  if (fields.length <= maxInline) {
    return { inline: full, full, truncated: false };
  }
  const preview = fields.slice(0, 2).join(sep);
  const inline = tr(lang, "uc.checkFieldsMore", {
    preview,
    total: fields.length,
    rest: fields.length - 2
  });
  return { inline, full, truncated: true };
}

type IssueKind = "missing" | "tooLong" | "invalid" | "localeEmpty";

function classifyBasicIssueKind(issue: ValidationIssue): IssueKind {
  if (issue.messageKey === "validation.localeMissing") return "localeEmpty";
  if (
    issue.messageKey === "validation.fieldTooLong" ||
    issue.messageKey === "validation.keywordsTooLong"
  ) {
    return "tooLong";
  }
  if (
    issue.messageKey === "validation.invalidUrl" ||
    issue.messageKey === "validation.invalidEmail"
  ) {
    return "invalid";
  }
  return "missing";
}

function basicIssueFieldLabel(
  store: StoreKind,
  issue: ValidationIssue,
  lang: UiLanguage
): string {
  if (issue.versionField === "copyright" || issue.messageKey === "validation.copyrightRequired") {
    return tr(lang, "uc.field.copyright");
  }
  if (issue.messageKey === "validation.invalidEmail") {
    return tr(lang, "uc.field.contactEmail");
  }
  switch (issue.field) {
    case "appName":
      return tr(lang, "uc.field.appName");
    case "subtitle":
      return tr(lang, store === "google" ? "uc.field.shortDesc" : "uc.field.subtitle");
    case "description":
      return tr(lang, "uc.field.desc");
    case "keywords":
      return tr(lang, "uc.field.keywords");
    case "promotionalText":
      return tr(lang, "uc.field.promotionalText");
    case "category":
      return tr(lang, "uc.field.category");
    case "supportUrl":
      return tr(lang, "uc.field.supportUrl");
    case "privacyUrl":
      return tr(lang, "uc.field.privacyUrl");
    case "websiteUrl":
      return tr(lang, store === "google" ? "uc.field.contactWebsite" : "uc.field.websiteUrl");
    default:
      return issue.field || "";
  }
}

interface IssueScopeBucket {
  missing: string[];
  tooLong: string[];
  invalid: string[];
  localeEmpty: boolean;
}

function createScopeBucket(): IssueScopeBucket {
  return { missing: [], tooLong: [], invalid: [], localeEmpty: false };
}

function pushUnique(list: string[], value: string) {
  if (value && !list.includes(value)) list.push(value);
}

function formatScopePredicate(
  bucket: IssueScopeBucket,
  lang: UiLanguage,
  isAppLevel: boolean
): { shortText: string; fullText: string; truncated: boolean } {
  const partSep = tr(lang, "uc.checkPartSep");
  const shortParts: string[] = [];
  const fullParts: string[] = [];
  let truncated = false;

  if (
    bucket.localeEmpty &&
    bucket.missing.length === 0 &&
    bucket.tooLong.length === 0 &&
    bucket.invalid.length === 0
  ) {
    const emptyText = tr(lang, "uc.checkIssueLocaleEmpty");
    return { shortText: emptyText, fullText: emptyText, truncated: false };
  }

  if (bucket.missing.length > 0) {
    const fmt = formatFieldList(bucket.missing, lang, 3);
    const key = isAppLevel ? "uc.checkIssueMissingApp" : "uc.checkIssueMissingLocale";
    shortParts.push(tr(lang, key, { fields: fmt.inline }));
    fullParts.push(tr(lang, key, { fields: fmt.full }));
    if (fmt.truncated) truncated = true;
  }
  if (bucket.tooLong.length > 0) {
    const fmt = formatFieldList(bucket.tooLong, lang, 3);
    shortParts.push(tr(lang, "uc.checkIssueTooLong", { fields: padCjkSuffix(fmt.inline, lang) }));
    fullParts.push(tr(lang, "uc.checkIssueTooLong", { fields: padCjkSuffix(fmt.full, lang) }));
    if (fmt.truncated) truncated = true;
  }
  if (bucket.invalid.length > 0) {
    const fmt = formatFieldList(bucket.invalid, lang, 3);
    const key = isAppLevel ? "uc.checkIssueInvalidApp" : "uc.checkIssueInvalidLocale";
    shortParts.push(tr(lang, key, { fields: padCjkSuffix(fmt.inline, lang) }));
    fullParts.push(tr(lang, key, { fields: padCjkSuffix(fmt.full, lang) }));
    if (fmt.truncated) truncated = true;
  }

  return {
    shortText: shortParts.join(partSep),
    fullText: fullParts.join(partSep),
    truncated
  };
}

const NON_LOCALIZED_WRITE_THROUGH_FIELDS = new Set(["supportUrl", "privacyUrl", "websiteUrl"]);

/**
 * 将步骤 01 的校验问题汇总为人类可读的缺失/超长/格式提示：
 * - 统一界面里「技术支持 URL / 隐私政策 URL / 营销网址」属不随语言变化的顶层字段，若为空或整体无效则归入应用级提示一次，不重复按 N 种语言展开；
 * - 缺失项完全相同的多个新增语言自动合并为「意大利语、法语（法国）：缺应用名称、应用描述、关键词」；
 * - 超过单行承载量时内联展示首条核心原因 + 计数，并在 ⓘ 悬浮气泡列出完整逐语言清单。
 */
function summarizeBasicInfoIssues(
  store: StoreKind,
  issues: ValidationIssue[],
  totalLocaleCount: number,
  lang: UiLanguage
): { detail: string; tipText?: string; targetLocale?: string } {
  // 统计透写网址字段在多少个语言报错：全量报错或单语言应用归为应用级；仅个别历史语言线上脏数据保留到对应语言名下
  const writeThroughLocaleCounts = new Map<string, number>();
  for (const issue of issues) {
    if (issue.locale && issue.field && NON_LOCALIZED_WRITE_THROUGH_FIELDS.has(issue.field)) {
      const key = `${issue.field}:${classifyBasicIssueKind(issue)}`;
      writeThroughLocaleCounts.set(key, (writeThroughLocaleCounts.get(key) || 0) + 1);
    }
  }

  const appBucket = createScopeBucket();
  const localeBuckets = new Map<string, IssueScopeBucket>();
  let firstSpecificLocale: string | undefined;

  for (const issue of issues) {
    const kind = classifyBasicIssueKind(issue);
    const label = basicIssueFieldLabel(store, issue, lang);
    const isWriteThroughAppWide =
      Boolean(issue.locale && issue.field && NON_LOCALIZED_WRITE_THROUGH_FIELDS.has(issue.field)) &&
      (totalLocaleCount <= 1 ||
        (writeThroughLocaleCounts.get(`${issue.field}:${kind}`) || 0) >= Math.min(2, totalLocaleCount));

    if (!issue.locale || isWriteThroughAppWide) {
      if (kind === "missing") pushUnique(appBucket.missing, label);
      else if (kind === "tooLong") pushUnique(appBucket.tooLong, label);
      else if (kind === "invalid") pushUnique(appBucket.invalid, label);
      continue;
    }

    if (!firstSpecificLocale) firstSpecificLocale = issue.locale;
    let bucket = localeBuckets.get(issue.locale);
    if (!bucket) {
      bucket = createScopeBucket();
      localeBuckets.set(issue.locale, bucket);
    }
    if (kind === "localeEmpty") bucket.localeEmpty = true;
    else if (kind === "missing") pushUnique(bucket.missing, label);
    else if (kind === "tooLong") pushUnique(bucket.tooLong, label);
    else if (kind === "invalid") pushUnique(bucket.invalid, label);
  }

  const clauses: { text: string; truncated: boolean }[] = [];
  const fullLines: string[] = [];

  const appPred = formatScopePredicate(appBucket, lang, true);
  if (appPred.shortText) {
    clauses.push({ text: appPred.shortText, truncated: appPred.truncated });
    fullLines.push(appPred.fullText);
  }

  // 按相同短描述合并语言（例如同时新增了 2~3 门尚未翻译的新语言）
  const mergedLocaleGroups: {
    codes: string[];
    shortPred: string;
    predTruncated: boolean;
  }[] = [];

  for (const [code, bucket] of localeBuckets.entries()) {
    const pred = formatScopePredicate(bucket, lang, false);
    if (!pred.shortText) continue;
    const langName = getLocaleDisplayName(code, lang);
    fullLines.push(tr(lang, "uc.checkLocalePrefix", { locales: langName, issue: pred.fullText }));
    const existing = mergedLocaleGroups.find((group) => group.shortPred === pred.shortText);
    if (existing) {
      existing.codes.push(code);
      if (pred.truncated) existing.predTruncated = true;
    } else {
      mergedLocaleGroups.push({
        codes: [code],
        shortPred: pred.shortText,
        predTruncated: pred.truncated
      });
    }
  }

  for (const group of mergedLocaleGroups) {
    const locFmt = formatLocaleList(group.codes, lang, 2);
    clauses.push({
      text: tr(lang, "uc.checkLocalePrefix", {
        locales: locFmt.inline,
        issue: group.shortPred
      }),
      truncated: locFmt.truncated || group.predTruncated
    });
  }

  if (clauses.length === 0) {
    return { detail: String(issues.length), targetLocale: firstSpecificLocale };
  }

  if (clauses.length === 1) {
    return {
      detail: clauses[0].text,
      tipText: clauses[0].truncated ? fullLines.join("\n") : undefined,
      targetLocale: firstSpecificLocale
    };
  }

  const clauseSep = tr(lang, "uc.checkClauseSep");
  const joinedTwo = `${clauses[0].text}${clauseSep}${clauses[1].text}`;
  const maxJoinedLen = lang === "zh-CN" ? 34 : 58;
  if (clauses.length === 2 && joinedTwo.length <= maxJoinedLen) {
    return {
      detail: joinedTwo,
      tipText: clauses[0].truncated || clauses[1].truncated ? fullLines.join("\n") : undefined,
      targetLocale: firstSpecificLocale
    };
  }

  return {
    detail: tr(lang, "uc.checkClausesMore", {
      first: clauses[0].text,
      rest: clauses.length - 1
    }),
    tipText: fullLines.join("\n"),
    targetLocale: firstSpecificLocale
  };
}

/** 版本状态 → 展示文案：Apple appStoreState 与 GP DRAFT/LIVE/IN_REVIEW 归一到同一组状态。 */
export function versionStatusKey(state?: string): TranslationKey {
  const s = String(state || "").toUpperCase();
  if (s === "WAITING_FOR_REVIEW") return "uc.statusWaiting";
  if (s === "IN_REVIEW") return "uc.statusInReview";
  if (s === "NOT_SENT_FOR_REVIEW") return "uc.statusNotSent";
  if (["PENDING_DEVELOPER_RELEASE", "PENDING_APPLE_RELEASE", "PROCESSING_FOR_APP_STORE", "APPROVED"].includes(s))
    return "uc.statusPendingRelease";
  if (["READY_FOR_SALE", "LIVE", "ACCEPTED", "REPLACED_WITH_NEW_VERSION"].includes(s)) return "uc.statusLive";
  // GP 分阶段发布中 / 已暂停(曾都落到「草稿」)
  if (s === "IN_ROLLOUT") return "uc.statusRollout";
  if (s === "HALTED") return "uc.statusHalted";
  // 被拒绝：审核打回 vs 开发者自己撤回
  if (["REJECTED", "METADATA_REJECTED", "INVALID_BINARY"].includes(s)) return "uc.statusRejected";
  if (["DEVELOPER_REJECTED", "REMOVED_FROM_SALE", "DEVELOPER_REMOVED_FROM_SALE"].includes(s))
    return "uc.statusWithdrawn";
  return "uc.statusPrepare"; // PREPARE_FOR_SUBMISSION / DRAFT / 未知 → 准备提交
}

export interface CheckRow {
  key: string;
  labelKey: TranslationKey;
  apple?: CheckCell;
  google?: CheckCell;
}

export interface ChecklistResult {
  rows: CheckRow[];
  pendingCount: number;
  appleReady: boolean;
  googleReady: boolean;
}

/**
 * 已选 AS 构建的出口合规是否缺失:构建本身未设置(且本地未设过),或选了「非豁免加密」却没有关联加密声明。
 * 曾只检查是否选了构建,构建上明明标着「合规缺失」清单仍是 ✓,送审时才被 ASC 拒绝。
 */
function appleBuildNotReady(apple: DeployState): boolean {
  const build = (apple.appleBuilds || []).find((item) => item.id === apple.appleBuildId);
  if (build?.expired) return true;
  const state = (build?.processingState || apple.appleBuildProcessingState || "").toUpperCase();
  if (apple.status === "processing" || (state && state !== "VALID")) return true;
  return false;
}

function appleComplianceMissing(apple: DeployState): boolean {
  const build = (apple.appleBuilds || []).find((item) => item.id === apple.appleBuildId);
  if (build && isComplianceMissing(build)) return true;
  const algorithm = apple.encryptionAlgorithm || (apple.usesNonExemptEncryption ? "standard" : "exempt");
  // 若 ASC 已为该构建配置了非豁免加密声明（且本地未重新清空/修改），不再因为列表不返回 declarationId 而误拦
  const serverConfirmedNonExempt = build?.usesNonExemptEncryption === true && !build.localComplianceSet;
  return algorithm !== "exempt" && !(apple.appEncryptionDeclarationId || "").trim() && !serverConfirmedNonExempt;
}

/** AS 已选构建的展示标签：有版本名则「名 (buildVersion)」，与 GP 对齐。 */
function appleBuildLabel(apple: DeployState): string {
  const build = (apple.appleBuilds || []).find((item) => item.id === apple.appleBuildId);
  const code = build?.buildVersion || apple.appleBuildVersion || apple.appleBuildId || "";
  const ver = String(build?.versionString || "").trim().replace(/^v/i, "");
  return ver && code && ver !== code ? `${ver} (${code})` : code;
}

/** GP 已选/已传 bundle 的展示标签：有版本名则「名 (versionCode)」，否则只 versionCode。 */
function googleBuildLabel(deploy: DeployState): string {
  const vc = deploy.googleVersionCode;
  if (!vc) return "";
  const bundle = deploy.googleBundles?.find((b) => b.versionCode === vc);
  return bundle?.name ? `${bundle.name} (${vc})` : String(vc);
}

export interface PendingShotStats {
  /** 待上传的新截图数（排除 Google 预览大图，用于校验有效截图数是否 > 0） */
  pendingUploadsNonFeature: number;
  /** 待删除的线上截图数（排除 Google 预览大图） */
  pendingDeletesNonFeature: number;
  /** 该端全部待同步截图操作总数（含预览大图上传/删除及顺序调整草稿） */
  totalPendingOps: number;
}

export function buildChecklist(args: {
  pair: MetadataPair;
  ui: ConsoleUiState;
  deploy: Record<StoreKind, DeployState>;
  /** GP 是否首次提交（draft app）——首发须去 Play Console，不能经 API 送审。 */
  googleFirstSubmission?: boolean;
  /** 两端当前选中版本的状态（用于「应用状态」行）。 */
  appleState?: string;
  googleState?: string;
  /** AS 应用的首个版本:没有「更新说明」,02 行不检查 AS 列。 */
  appleFirstVersion?: boolean;
  /** 步骤 03 按端未同步的截图上传/删除/排序统计 */
  shotStats?: Partial<Record<StoreKind, PendingShotStats>>;
  /** 当前界面语言（用于把 BCP-47 语言码与字段标识渲染为用户可读的语言名和字段名） */
  uiLanguage?: UiLanguage;
}): ChecklistResult {
  const {
    pair,
    ui,
    deploy,
    googleFirstSubmission,
    appleState,
    googleState,
    appleFirstVersion,
    shotStats,
    uiLanguage = "zh-CN"
  } = args;
  const rows: CheckRow[] = [];
  const wn = specOf("whatsnew");
  const storeLocaleCount = (meta?: MetadataState): number =>
    meta
      ? new Set([meta.defaultLocale, ...Object.keys(meta.translations || {})].filter(Boolean)).size
      : ui.locales.length;
  // 按端计算待翻译语言：检查该端所有非主语言译文中尚未填写更新说明的语言（不依赖历史版本的 ui.localeStatus 缓存）
  const pendingLocalesFor = (meta?: MetadataState): string[] => {
    if (!meta) return [];
    return Object.keys(meta.translations || {}).filter((code) => {
      if (!code || code === meta.defaultLocale) return false;
      const entry = meta.translations?.[code];
      return !entry || !String(entry.releaseNotes || "").trim();
    });
  };
  const applePendingLocales = pendingLocalesFor(pair.apple);
  const googlePendingLocales = pendingLocalesFor(pair.google);
  const gpNotesLimit = wn.limits?.google ?? GOOGLE_FIELD_LIMITS.releaseNotes;
  const asNotesLimit = wn.limits?.apple ?? APPLE_FIELD_LIMITS.releaseNotes;
  const gpOverLocales = pair.google
    ? ui.locales.filter(
        (code) => charLength(getEntryValue(pair, wn, code).google) > gpNotesLimit
      )
    : [];

  // 01 基础信息：先做透写字段补齐（与 pushMetadataRemote 同口径）再校验，点击「去完善」精准跳到出错语言
  const infoCell = (store: StoreKind, meta?: MetadataState): CheckCell | undefined => {
    if (!meta) return undefined;
    const totalLocales = storeLocaleCount(meta);
    const normalized = fillWriteThroughLocales(meta, store);
    const issues = [
      ...validateMetadataLocales(store, normalized).filter(
        // releaseNotes(更新说明)由 02 行单独检查,不算进 01 行(否则跳转步骤错位)
        (issue) => (issue.severity || "error") === "error" && issue.field !== "releaseNotes"
      ),
      // AS 版权在步骤 01 填写,ASC 送审必填(曾不在清单里,送审时才被拒)
      ...validateVersionAttributes(store, normalized)
    ];
    if (issues.length === 0) {
      return { ok: true, textKey: "uc.checkInfoOk", textVars: { count: totalLocales } };
    }
    const summary = summarizeBasicInfoIssues(store, issues, totalLocales, uiLanguage);
    return {
      ok: false,
      textKey: "uc.checkInfoMissing",
      textVars: { detail: summary.detail, count: issues.length },
      ...(summary.tipText ? { tipText: summary.tipText } : {}),
      action: { step: 1, locale: summary.targetLocale, labelKey: "uc.actionGotoFix" }
    };
  };
  rows.push({ key: "info", labelKey: "uc.step1", apple: infoCell("apple", pair.apple), google: infoCell("google", pair.google) });

  // 02 更新内容：缺翻译（按端）/ 超字数上限 / 主语言未填更新说明
  const notesIssues = (store: StoreKind, meta?: MetadataState) =>
    meta
      ? validateMetadataLocales(store, meta, { appleFirstVersion }).filter((issue) => issue.field === "releaseNotes")
      : [];
  const makeWnOverCell = (locales: string[], max: number): CheckCell => {
    const fmt = formatLocaleList(locales, uiLanguage, 2);
    return {
      ok: false,
      textKey: "uc.checkWnOver",
      textVars: { locales: fmt.inline, max },
      ...(fmt.truncated
        ? { tipText: tr(uiLanguage, "uc.checkWnOverTip", { locales: fmt.full, max }) }
        : {}),
      action: { step: 2, locale: locales[0], labelKey: "uc.actionGotoShorten" }
    };
  };
  const notesInvalidCell = (store: StoreKind, meta?: MetadataState): CheckCell | undefined => {
    const issues = notesIssues(store, meta);
    if (!issues.length) return undefined;
    const missingLocales: string[] = [];
    const overLocales: string[] = [];
    for (const issue of issues) {
      const code = issue.locale || meta?.defaultLocale || "";
      if (issue.messageKey === "validation.fieldTooLong") {
        pushUnique(overLocales, code);
      } else {
        pushUnique(missingLocales, code);
      }
    }
    if (missingLocales.length > 0) {
      const fmt = formatLocaleList(missingLocales, uiLanguage, 2);
      return {
        ok: false,
        textKey: "uc.checkWnMissing",
        textVars: { locales: fmt.inline },
        ...(fmt.truncated
          ? { tipText: tr(uiLanguage, "uc.checkWnMissing", { locales: fmt.full }) }
          : {}),
        action: { step: 2, locale: missingLocales[0], labelKey: "uc.actionGotoFix" }
      };
    }
    if (overLocales.length > 0) {
      return makeWnOverCell(overLocales, store === "google" ? gpNotesLimit : asNotesLimit);
    }
    return {
      ok: false,
      textKey: "uc.checkWnInvalid",
      textVars: { count: issues.length },
      action: { step: 2, locale: issues[0].locale, labelKey: "uc.actionGotoFix" }
    };
  };
  const makeWnPendingCell = (locales: string[]): CheckCell => {
    const fmt = formatLocaleList(locales, uiLanguage, 2);
    return {
      ok: false,
      textKey: "uc.checkWnPending",
      textVars: { locales: fmt.inline },
      ...(fmt.truncated
        ? { tipText: tr(uiLanguage, "uc.checkWnPendingTip", { locales: fmt.full }) }
        : {}),
      action: { step: 2, locale: locales[0], labelKey: "uc.actionGotoTranslate" }
    };
  };
  rows.push({
    key: "whatsnew",
    labelKey: "uc.step2",
    apple: pair.apple
      ? appleFirstVersion
        ? { ok: true, textKey: "uc.checkWnFirstVersion" }
        : applePendingLocales.length
        ? makeWnPendingCell(applePendingLocales)
        : notesInvalidCell("apple", pair.apple) ?? {
            ok: true,
            textKey: "uc.checkWnOk",
            textVars: { count: storeLocaleCount(pair.apple) }
          }
      : undefined,
    google: pair.google
      ? gpOverLocales.length
        ? makeWnOverCell(gpOverLocales, gpNotesLimit)
        : googlePendingLocales.length
        ? makeWnPendingCell(googlePendingLocales)
        : notesInvalidCell("google", pair.google) ?? { ok: true, textKey: "uc.checkWnGpOk" }
      : undefined
  });

  // 03 截图素材：综合线上已有截图与步骤 03 本地待上传/待删除草稿判断最终有效截图数，并显式提示未同步改动
  const shotsCell = (store: StoreKind, meta?: MetadataState): CheckCell | undefined => {
    if (!meta) return undefined;
    const onlineNonFeature = (meta.remoteAssets?.screenshots || []).filter((item) =>
      store === "google" ? String(item?.label || "").toLowerCase() !== "featuregraphic" : true
    ).length;
    const stats = shotStats?.[store];
    const effectiveCount = stats
      ? Math.max(0, onlineNonFeature - stats.pendingDeletesNonFeature) + stats.pendingUploadsNonFeature
      : validateScreenshots(meta, store).length > 0
        ? 0
        : 1;
    if (effectiveCount <= 0) {
      return { ok: false, textKey: "uc.checkShotsMissing", action: { step: 3, labelKey: "uc.actionGotoShots" } };
    }
    if (stats && stats.totalPendingOps > 0) {
      return {
        ok: true,
        textKey: "uc.checkShotsWillSync",
        textVars: { count: stats.totalPendingOps },
        action: { step: 3, labelKey: "uc.actionGotoShots" }
      };
    }
    return store === "google"
      ? { ok: true, textKey: "uc.checkShotsOkGp" }
      : { ok: true, textKey: "uc.checkShotsOk" };
  };
  rows.push({
    key: "shots",
    labelKey: "uc.step3",
    apple: shotsCell("apple", pair.apple),
    google: shotsCell("google", pair.google)
  });

  // 04 安装包（拦截已过期、处理中/失败、或出口合规缺失的 Apple 构建）
  rows.push({
    key: "build",
    labelKey: "uc.step4",
    apple: pair.apple
      ? deploy.apple.appleBuildId
        ? appleBuildNotReady(deploy.apple)
          ? {
              ok: false,
              textKey: "uc.checkBuildAsNotReady",
              textVars: { build: appleBuildLabel(deploy.apple) }
            }
          : appleComplianceMissing(deploy.apple)
          ? {
              ok: false,
              textKey: "uc.checkBuildAsCompliance",
              textVars: { build: appleBuildLabel(deploy.apple) }
            }
          : {
              ok: true,
              textKey: "uc.checkBuildAsOk",
              textVars: { build: appleBuildLabel(deploy.apple) }
            }
        : { ok: false, textKey: "uc.checkBuildAsMissing" }
      : undefined,
    google: pair.google
      ? deploy.google.googleVersionCode
        ? {
            ok: true,
            textKey: "uc.checkBuildGpOk",
            textVars: { build: googleBuildLabel(deploy.google) }
          }
        : deploy.google.status === "working"
          ? { ok: false, textKey: "uc.checkBuildGpUploading" }
          : deploy.google.status === "error"
            ? { ok: false, textKey: "uc.checkBuildGpUploadFailed" }
            : { ok: false, textKey: "uc.checkBuildGpMissing" }
      : undefined
  });

  // 合规问卷：AS IDFA 三态确认;GP 数据安全表为 Play Console 维护的信息位
  rows.push({
    key: "compliance",
    labelKey: "uc.checkCompliance",
    apple: pair.apple
      ? typeof pair.apple.usesIdfa === "boolean"
        ? { ok: true, textKey: "uc.checkIdfaOk" }
        // IDFA 暂不展示 → 未确认时也不阻塞提交（info 位，不计入 pending/appleReady）
        : { ok: true, info: true, textKey: "uc.checkIdfaSkipped" }
      : undefined,
    google: pair.google ? { ok: true, info: true, textKey: "uc.checkDataSafety" } : undefined
  });

  // 应用状态：两端各自当前版本状态（草稿/等待审核/审核中/待发布/已上架，词汇两端统一）。
  // GP 首发（draft app）额外标「首次发布」+ tips（须去 Play Console，不能经 API 送审）。
  if (pair.apple || pair.google) {
    rows.push({
      key: "appStatus",
      labelKey: "uc.checkAppStatus",
      apple: pair.apple ? { ok: true, info: true, textKey: versionStatusKey(appleState) } : undefined,
      google: pair.google
        ? googleFirstSubmission
          ? { ok: true, info: true, textKey: "uc.statusFirstSubmit", tip: "uc.gpFirstSubmitHint" }
          : { ok: true, info: true, textKey: versionStatusKey(googleState) }
        : undefined
    });
  }

  let pendingCount = 0;
  let appleReady = Boolean(pair.apple);
  let googleReady = Boolean(pair.google);
  for (const row of rows) {
    for (const store of ["apple", "google"] as const) {
      const cell = row[store];
      if (!cell || cell.ok || cell.info) continue;
      pendingCount += 1;
      if (store === "apple") appleReady = false;
      else googleReady = false;
    }
  }
  return { rows, pendingCount, appleReady, googleReady };
}
