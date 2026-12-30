import type { DeployState, MetadataState, StoreKind } from "../types";
import { charLength, validateMetadataLocales, validateScreenshots, validateVersionAttributes } from "../utils/validation";
import { isComplianceMissing } from "../components/shared/ComplianceModal";
import type { TranslationKey } from "../i18n";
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
  action?: { step: 1 | 2 | 3; locale?: string; labelKey: TranslationKey };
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
}): ChecklistResult {
  const { pair, ui, deploy, googleFirstSubmission, appleState, googleState, appleFirstVersion, shotStats } = args;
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
  const gpOverLocales = pair.google
    ? ui.locales.filter(
        (code) => charLength(getEntryValue(pair, wn, code).google) > (wn.limits?.google ?? 500)
      )
    : [];

  // 01 基础信息：先做透写字段补齐（与 pushMetadataRemote 同口径）再校验，点击「去完善」精准跳到出错语言
  const infoCell = (store: StoreKind, meta?: MetadataState): CheckCell | undefined => {
    if (!meta) return undefined;
    const normalized = fillWriteThroughLocales(meta, store);
    const issues = [
      ...validateMetadataLocales(store, normalized).filter(
        // releaseNotes(更新说明)由 02 行单独检查,不算进 01 行(否则跳转步骤错位)
        (issue) => (issue.severity || "error") === "error" && issue.field !== "releaseNotes"
      ),
      // AS 版权在步骤 01 填写,ASC 送审必填(曾不在清单里,送审时才被拒)
      ...validateVersionAttributes(store, normalized)
    ];
    return issues.length === 0
      ? { ok: true, textKey: "uc.checkInfoOk", textVars: { count: storeLocaleCount(meta) } }
      : {
          ok: false,
          textKey: "uc.checkInfoMissing",
          textVars: { count: issues.length },
          action: { step: 1, locale: issues[0].locale, labelKey: "uc.actionGotoFix" }
        };
  };
  rows.push({ key: "info", labelKey: "uc.step1", apple: infoCell("apple", pair.apple), google: infoCell("google", pair.google) });

  // 02 更新内容：缺翻译（按端）/ GP 超 500 / 必填缺失或超长
  const notesIssues = (store: StoreKind, meta?: MetadataState) =>
    meta
      ? validateMetadataLocales(store, meta, { appleFirstVersion }).filter((issue) => issue.field === "releaseNotes")
      : [];
  const notesInvalidCell = (store: StoreKind, meta?: MetadataState): CheckCell | undefined => {
    const issues = notesIssues(store, meta);
    if (!issues.length) return undefined;
    return {
      ok: false,
      textKey: "uc.checkWnInvalid",
      textVars: { count: issues.length },
      action: { step: 2, locale: issues[0].locale, labelKey: "uc.actionGotoFix" }
    };
  };
  const makeWnPendingCell = (locales: string[]): CheckCell => ({
    ok: false,
    textKey: "uc.checkWnPending",
    textVars: { locales: locales.join(" / ") },
    action: { step: 2, locale: locales[0], labelKey: "uc.actionGotoTranslate" }
  });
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
        ? {
            ok: false,
            textKey: "uc.checkWnOver",
            textVars: { locales: gpOverLocales.join(" / ") },
            action: { step: 2, locale: gpOverLocales[0], labelKey: "uc.actionGotoShorten" }
          }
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
