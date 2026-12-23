import type { TranslationKey, UiLanguage } from "../i18n";
import type { StoreKind } from "../types";

export type TranslateFn = (key: TranslationKey, vars?: Record<string, string | number>) => string;

export interface ClassifiedStoreError {
  store?: StoreKind;
  httpStatus?: number;
  titleKey: TranslationKey;
  titleVars?: Record<string, string | number>;
  /** 为空时直接将 rawError 经清洗/翻译后作为主说明展示 */
  summaryKey?: TranslationKey;
  summaryVars?: Record<string, string | number>;
  /** 命中了明确的本地化分类时为 true；未命中时由弹窗自动清洗并异步翻译展示 */
  knownCategory: boolean;
  /** 对应的商店后台处理地址（为空则不渲染跳转按钮） */
  consoleUrl?: string;
  consoleLabelKey?: TranslationKey;
  rawError: string;
}

export interface ClassifyContext {
  store?: StoreKind;
  appleId?: string;
  packageName?: string;
  buildLabel?: string;
}

function inferStore(raw: string, explicit?: StoreKind): StoreKind | undefined {
  if (explicit) return explicit;
  if (/app store|appStore|asc\b|reviewSubmission|cfBundle/i.test(raw)) return "apple";
  if (/google play|play console|androidpublisher|versionCode|CHANGES_ALREADY_IN_REVIEW/i.test(raw)) {
    return "google";
  }
  return undefined;
}

function extractHttpStatus(raw: string): number | undefined {
  const match = raw.match(/(?:^|[\s:(])([45]\d{2})(?=[\s:)\]|]|$)/);
  if (!match) return undefined;
  const code = Number.parseInt(match[1], 10);
  return code >= 400 && code <= 599 ? code : undefined;
}

function ascUrl(appleId: string | undefined, section: "inflight" | "info" | "privacy" | "pricing" | "agreements"): string {
  if (section === "agreements") return "https://appstoreconnect.apple.com/agreements";
  const cleanId = String(appleId || "").trim();
  if (!cleanId) return "https://appstoreconnect.apple.com/apps";
  if (section === "info") return `https://appstoreconnect.apple.com/apps/${cleanId}/distribution/info`;
  if (section === "privacy") return `https://appstoreconnect.apple.com/apps/${cleanId}/distribution/privacy`;
  if (section === "pricing") return `https://appstoreconnect.apple.com/apps/${cleanId}/distribution/pricing`;
  return `https://appstoreconnect.apple.com/apps/${cleanId}/distribution/ios/version/inflight`;
}

function playUrl(packageName: string | undefined): string {
  const cleanPkg = String(packageName || "").trim();
  return cleanPkg
    ? `https://play.google.com/apps/publish/?package=${encodeURIComponent(cleanPkg)}`
    : "https://play.google.com/console";
}

/**
 * 剥离商店报错中的技术前缀、HTTP 状态码、方括号枚举码与 JSON:API 字段路径，只保留可读核心句子。
 * 例如：
 *   "App Store Connect build upload failed: 409 [ENTITY_ERROR.ATTRIBUTE.INVALID.DUPLICATE] The bundle version must be higher... (/data/attributes/cfBundleVersion)"
 * → "The bundle version must be higher..."
 */
export function cleanRawStoreError(raw: string): string {
  let s = String(raw || "").trim();
  if (!s) return "";

  // 剥离外层中文括号包裹（如 "提交审核失败（App Store Connect ...）" / "版本列表读取失败（...）"）
  for (let i = 0; i < 3; i += 1) {
    const wrapped = s.match(/^[^()（）]{1,30}(?:失败|错误|异常|被拒|受阻|未完成)\s*[（(]([\s\S]+)[)）]$/);
    if (!wrapped) break;
    s = wrapped[1].trim();
  }

  // 剥离外层适配器或状态前缀（可多层嵌套）
  const prefixRe =
    /^(?:App Store(?:\s+Connect)?[^:]{0,45}failed(?:\s+at\s+[\w-]+)?|Google Play[^:]{0,45}failed|Apple reported|[^:：\n]{1,28}(?:失败|错误|未成功)|上传失败|处理失败)\s*[:：]\s*/i;
  for (let i = 0; i < 4; i += 1) {
    const next = s.replace(prefixRe, "").trim();
    if (next === s) break;
    s = next;
  }

  // 剥离前置 HTTP 状态码（如 "409 " / "422: "）
  s = s.replace(/^[45]\d{2}\s*[:：-]?\s*/, "");

  // 若含 associatedErrors 箭头（"There are still unresolved issues -> [CODE] Detail"），优先取箭头后的具体子错误
  if (s.includes("->")) {
    const parts = s.split("->").map((p) => p.trim()).filter(Boolean);
    if (parts.length > 1) s = parts.slice(1).join("；");
  }

  // 剥离方括号内的全大写错误码（如 "[ENTITY_ERROR.ATTRIBUTE.INVALID.DUPLICATE]"）
  s = s.replace(/\[[A-Z0-9_.-]{4,}\]\s*/g, "");

  // 剥离尾随或内联的 JSON:API 指针（如 "(/data/attributes/cfBundleVersion)"）
  s = s.replace(/\s*\(\/data\/[A-Za-z0-9_./-]+\)/g, "");

  return s.replace(/\s{2,}/g, " ").trim() || String(raw || "").trim();
}

/**
 * 同步匹配高频商店错误并返回友好本地化文案；matched=false 表示未命中静态规则，可继续走云端翻译。
 */
export function humanizeStoreError(
  raw: string,
  t: TranslateFn,
  ctx: ClassifyContext = {}
): { text: string; matched: boolean; cleaned: string } {
  const src = String(raw || "").trim();
  if (!src) return { text: "", matched: true, cleaned: "" };
  const store = inferStore(src, ctx.store);
  const code = String(ctx.buildLabel || "").trim();

  // ── iOS 构建上传 / 处理常见错误 ─────────────────────────────
  if (
    /bundle version must be higher|INVALID\.DUPLICATE.*cfBundleVersion|cfBundleVersion.*duplicate|Redundant Binary Upload|bundle version[^.]*already[^.]*used/i.test(
      src
    )
  ) {
    return {
      text: code ? t("storeErr.iosDuplicateBuild", { code }) : t("storeErr.iosDuplicateBuildNoCode"),
      matched: true,
      cleaned: src
    };
  }
  if (/CFBundleIdentifier|bundle ?id[^.]*(?:mismatch|does not match|must match|invalid)/i.test(src)) {
    return { text: t("storeErr.iosBundleIdMismatch"), matched: true, cleaned: src };
  }
  if (/cfBundleShortVersionString|short version string[^.]*(?:higher|invalid)|closed version train/i.test(src)) {
    return { text: t("storeErr.iosShortVersionInvalid"), matched: true, cleaned: src };
  }
  if (
    /provisioning profile|code ?sign|Invalid Signature|Missing Provisioning|certificate[^.]*(?:expired|invalid|revoked)|entitlement/i.test(
      src
    )
  ) {
    return { text: t("storeErr.iosSigningInvalid"), matched: true, cleaned: src };
  }
  if (/NS\w*UsageDescription|privacy[^.]*usage description/i.test(src)) {
    return { text: t("storeErr.iosMissingUsageDesc"), matched: true, cleaned: src };
  }
  if (/\bAppIcon\b|CFBundleIcon|icon[^.]*missing/i.test(src) && store === "apple") {
    return { text: t("storeErr.iosMissingIcon"), matched: true, cleaned: src };
  }
  if (
    store === "apple" &&
    (/versionString.*(?:already exists|DUPLICATE)|INVALID\.DUPLICATE.*versionString|cannot create a new version/i.test(src))
  ) {
    return { text: t("storeErr.iosVersionExists"), matched: true, cleaned: src };
  }
  if (store === "apple" && /appEncryptionDeclaration|non-exempt encryption/i.test(src)) {
    return { text: t("storeErr.iosComplianceMissing"), matched: true, cleaned: src };
  }
  if (store === "apple" && /contactPhone|phone[^.]*(?:invalid|format)/i.test(src)) {
    return { text: t("storeErr.iosPhoneFormat"), matched: true, cleaned: src };
  }

  // ── Google Play 构建上传常见错误 ───────────────────────────
  if (/version ?code[^.]*(already|been) used/i.test(src)) {
    return {
      text: code ? t("uc.aabVersionCodeTaken", { code }) : t("errModal.gpVersionCodeTaken.summary"),
      matched: true,
      cleaned: src
    };
  }
  if (/package ?name[^.]*(?:must match|mismatch|different)|wrong package name/i.test(src)) {
    return { text: t("storeErr.gpBundleIdMismatch"), matched: true, cleaned: src };
  }
  if (/signed with the wrong key|upload certificate|certificate[^.]*sha1|not signed|jarsigner/i.test(src)) {
    return { text: t("storeErr.gpSigningInvalid"), matched: true, cleaned: src };
  }
  if (/a draft release[^.]*already exists/i.test(src)) {
    return { text: t("uc.gpDraftExists"), matched: true, cleaned: src };
  }

  // ── 复用提交/合规分类器的已知分类 ─────────────────────────
  const classified = classifyStoreError(src, ctx);
  if (classified.knownCategory && classified.summaryKey) {
    return {
      text: t(classified.summaryKey, classified.summaryVars),
      matched: true,
      cleaned: src
    };
  }

  const cleaned = cleanRawStoreError(src);
  return { text: cleaned, matched: false, cleaned };
}

const errorTranslationCache = new Map<string, string>();
const errorTranslationInflight = new Map<string, Promise<string>>();

/**
 * 是否需要调用翻译接口：仅中文界面下、且清洗后的文本以英文为主时触发翻译。
 */
function needsChineseTranslation(text: string, uiLanguage: UiLanguage): boolean {
  if (uiLanguage !== "zh-CN" || !text) return false;
  // 排除常见固定英文专有名词后，若仍含连续 3 个及以上英文词组成的短语，则判定存在未翻译英文报错
  const withoutProperNouns = text.replace(
    /\b(?:App Store Connect|App Store|Google Play Console|Google Play|Play Console|Service Account JSON|Service Account|TestFlight|Provisioning Profile|Bundle ID|Info\.plist|Releasy)\b/gi,
    " "
  );
  if (/(?:[A-Za-z]{2,}\s+){2,}[A-Za-z]{2,}/.test(withoutProperNouns)) return true;
  const cjkCount = (withoutProperNouns.match(/[\u4e00-\u9fff]/g) || []).length;
  return cjkCount === 0 && /[A-Za-z]{4,}/.test(withoutProperNouns);
}

/**
 * 将商店报错转换为适合直接展示在页面上的文案：
 * 1) 命中本地高频错误规则 → 立即返回精准中文/英文指引（0ms，无需联网/登录）；
 * 2) 未命中的长尾英文错误（中文界面下）→ 先剥离状态码与技术路径，再调翻译服务翻成中文（带缓存与超时兜底）。
 */
export async function translateStoreErrorAsync(
  raw: string,
  uiLanguage: UiLanguage,
  t: TranslateFn,
  ctx: ClassifyContext = {},
  options: { force?: boolean } = {}
): Promise<string> {
  const { text, matched, cleaned } = humanizeStoreError(raw, t, ctx);
  if (matched || !needsChineseTranslation(cleaned, uiLanguage)) {
    return text;
  }

  const cached = errorTranslationCache.get(cleaned);
  if (cached) return cached;

  const api = typeof window !== "undefined" ? window.releasy : undefined;
  if (!api?.translate) return cleaned;

  if (!options.force) {
    try {
      const cfg = await api.getAiConfig?.();
      if (!cfg?.configured || !cfg?.translateErrors) {
        return cleaned;
      }
    } catch {
      return cleaned;
    }
  }

  const existing = errorTranslationInflight.get(cleaned);
  if (existing) return existing;

  const job = (async () => {
    try {
      const res = await Promise.race([
        api.translate({
          text: cleaned,
          sourceLanguage: "en",
          targetLanguages: ["zh-CN"]
        }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000))
      ]);
      const zh = res && !res.fallback ? res.translations?.["zh-CN"]?.trim() : "";
      if (zh) {
        errorTranslationCache.set(cleaned, zh);
        return zh;
      }
      return cleaned;
    } catch {
      return cleaned;
    } finally {
      errorTranslationInflight.delete(cleaned);
    }
  })();

  errorTranslationInflight.set(cleaned, job);
  return job;
}

export function classifyStoreError(rawError: string, ctx: ClassifyContext = {}): ClassifiedStoreError {
  const raw = String(rawError || "").trim();
  const store = inferStore(raw, ctx.store);
  const httpStatus = extractHttpStatus(raw);

  // 1. 网络超时 / 连接中断（跨端通用）
  if (
    /timed? ?out|econnreset|econnrefused|enotfound|eai_again|socket disconnected|socket hang up|fetch failed|before secure tls/i.test(
      raw
    )
  ) {
    return {
      store,
      httpStatus,
      titleKey: "errModal.network.title",
      summaryKey: "errModal.network.summary",
      knownCategory: true,
      rawError: raw
    };
  }

  // 2. Google Play 专属规则
  if (store === "google" || /CHANGES_ALREADY_IN_REVIEW|already have changes in review/i.test(raw)) {
    if (/CHANGES_ALREADY_IN_REVIEW|already have changes in review/i.test(raw)) {
      return {
        store: "google",
        httpStatus: httpStatus ?? 400,
        titleKey: "errModal.gpInReview.title",
        summaryKey: "errModal.gpInReview.summary",
        knownCategory: true,
        consoleUrl: playUrl(ctx.packageName),
        consoleLabelKey: "errModal.openPlay",
        rawError: raw
      };
    }
    if (/version ?code[^.]*(already|been) used|已被.*占用/i.test(raw)) {
      return {
        store: "google",
        httpStatus,
        titleKey: "errModal.gpVersionCodeTaken.title",
        summaryKey: "errModal.gpVersionCodeTaken.summary",
        knownCategory: true,
        consoleUrl: playUrl(ctx.packageName),
        consoleLabelKey: "errModal.openPlay",
        rawError: raw
      };
    }
    if (/draft app|only releases with status draft/i.test(raw)) {
      return {
        store: "google",
        httpStatus: httpStatus ?? 400,
        titleKey: "errModal.gpDraftApp.title",
        summaryKey: "errModal.gpDraftApp.summary",
        knownCategory: true,
        consoleUrl: playUrl(ctx.packageName),
        consoleLabelKey: "errModal.openPlay",
        rawError: raw
      };
    }
    if (
      /data.?safety|content.?rating|target.?audience|privacy.?policy|app.?content|policy.?declaration|advertising.?id|financial.?features|health.?apps/i.test(
        raw
      )
    ) {
      return {
        store: "google",
        httpStatus,
        titleKey: "errModal.gpPolicy.title",
        summaryKey: "errModal.gpPolicy.summary",
        knownCategory: true,
        consoleUrl: playUrl(ctx.packageName),
        consoleLabelKey: "errModal.openPlay",
        rawError: raw
      };
    }
  }

  // 3. App Store Connect 专属合规 / 构建 / 状态规则
  if (store === "apple") {
    if (
      /bundle version must be higher|INVALID\.DUPLICATE.*cfBundleVersion|cfBundleVersion.*duplicate|Redundant Binary Upload/i.test(
        raw
      )
    ) {
      const code = String(ctx.buildLabel || "").trim();
      return {
        store: "apple",
        httpStatus,
        titleKey: "errModal.genericStore.title",
        titleVars: { store: "App Store Connect" },
        summaryKey: code ? "storeErr.iosDuplicateBuild" : "storeErr.iosDuplicateBuildNoCode",
        summaryVars: code ? { code } : undefined,
        knownCategory: true,
        rawError: raw
      };
    }

    // 3a. 中国大陆 ICP 备案号 / 游戏版号 / 监管资质
    if (
      /\bicp\b|icp.?number|internet content provider|mainland china|china.*filing|regulatory.*approval|game.*approval|isbn|备案|版号/i.test(
        raw
      )
    ) {
      return {
        store: "apple",
        httpStatus,
        titleKey: "errModal.ascIcp.title",
        summaryKey: "errModal.ascIcp.summary",
        knownCategory: true,
        consoleUrl: ascUrl(ctx.appleId, "info"),
        consoleLabelKey: "errModal.openAsc",
        rawError: raw
      };
    }

    // 3b. 协议 / 税务 / 银行业务待签署
    if (/agreement|AGREEMENT_REQUIRED|FORBIDDEN_ERROR\.CONTRACT|\btax\b|banking|paid.?applications/i.test(raw)) {
      return {
        store: "apple",
        httpStatus,
        titleKey: "errModal.ascAgreement.title",
        summaryKey: "errModal.ascAgreement.summary",
        knownCategory: true,
        consoleUrl: ascUrl(ctx.appleId, "agreements"),
        consoleLabelKey: "errModal.openAgreements",
        rawError: raw
      };
    }

    // 3c. App 隐私披露问卷未完成
    if (
      /app.?privacy|data.?usage|APP_DATA_USAGE|privacy.?nutrition|privacy.*questionnaire|privacy.*publish/i.test(raw)
    ) {
      return {
        store: "apple",
        httpStatus,
        titleKey: "errModal.ascPrivacy.title",
        summaryKey: "errModal.ascPrivacy.summary",
        knownCategory: true,
        consoleUrl: ascUrl(ctx.appleId, "privacy"),
        consoleLabelKey: "errModal.openAsc",
        rawError: raw
      };
    }

    // 3d. 年龄分级问卷未完成
    if (/age.?rating|ageRatingDeclaration|AGE_RATING|content.?descriptions/i.test(raw)) {
      return {
        store: "apple",
        httpStatus,
        titleKey: "errModal.ascAgeRating.title",
        summaryKey: "errModal.ascAgeRating.summary",
        knownCategory: true,
        consoleUrl: ascUrl(ctx.appleId, "info"),
        consoleLabelKey: "errModal.openAsc",
        rawError: raw
      };
    }

    // 3e. 欧盟数字服务法案 (DSA / Trader Status)
    if (/digital services act|\bdsa\b|trader.?status|european union.*compliance|EU_TRADER/i.test(raw)) {
      return {
        store: "apple",
        httpStatus,
        titleKey: "errModal.ascDsa.title",
        summaryKey: "errModal.ascDsa.summary",
        knownCategory: true,
        consoleUrl: ascUrl(ctx.appleId, "agreements"),
        consoleLabelKey: "errModal.openAsc",
        rawError: raw
      };
    }

    // 3f. App 审核联系信息 / 演示账号缺失或格式不符
    if (
      /appStoreReviewDetail|review.?detail|contactFirstName|contactLastName|contactPhone|contactEmail|demoAccount|demo.?password/i.test(
        raw
      )
    ) {
      return {
        store: "apple",
        httpStatus,
        titleKey: "errModal.ascReviewDetail.title",
        summaryKey: "errModal.ascReviewDetail.summary",
        knownCategory: true,
        consoleUrl: ascUrl(ctx.appleId, "inflight"),
        consoleLabelKey: "errModal.openAsc",
        rawError: raw
      };
    }

    // 3g. 价格计划 / 销售地区 / 内容版权声明
    if (/contentRights|appPriceSchedule|PRICE_SCHEDULE|\bpricing\b|availability|territor(?:y|ies)/i.test(raw)) {
      return {
        store: "apple",
        httpStatus,
        titleKey: "errModal.ascPricing.title",
        summaryKey: "errModal.ascPricing.summary",
        knownCategory: true,
        consoleUrl: ascUrl(ctx.appleId, "pricing"),
        consoleLabelKey: "errModal.openAsc",
        rawError: raw
      };
    }
  }

  // 4. 权限不足 / 密钥失效（401 / 403）
  if (
    httpStatus === 401 ||
    (httpStatus === 403 && /permission|forbidden|not authorized|caller does not have permission/i.test(raw)) ||
    /caller does not have permission|invalid_grant|unauthorized_client/i.test(raw)
  ) {
    return {
      store,
      httpStatus,
      titleKey: "errModal.authDenied.title",
      summaryKey: "errModal.authDenied.summary",
      knownCategory: true,
      consoleUrl: store === "apple" ? ascUrl(ctx.appleId, "inflight") : store === "google" ? playUrl(ctx.packageName) : undefined,
      consoleLabelKey: store === "apple" ? "errModal.openAsc" : store === "google" ? "errModal.openPlay" : undefined,
      rawError: raw
    };
  }

  // 5. 未命中具体规则的商店错误：不再展示英文原始报文，交由弹窗调用 translateStoreErrorAsync 翻译后展示
  if (
    store === "apple" &&
    (httpStatus === 409 ||
      httpStatus === 419 ||
      httpStatus === 422 ||
      /UNRESOLVED_ISSUES|STATE_ERROR|ENTITY_STATE_INVALID|ASSOCIATED_ERRORS|cannot be submitted/i.test(raw))
  ) {
    return {
      store: "apple",
      httpStatus,
      titleKey: "errModal.ascStateConflict.title",
      knownCategory: false,
      consoleUrl: ascUrl(ctx.appleId, "inflight"),
      consoleLabelKey: "errModal.openAsc",
      rawError: raw
    };
  }

  if (store) {
    const storeName = store === "apple" ? "App Store Connect" : "Google Play";
    return {
      store,
      httpStatus,
      titleKey: "errModal.genericStore.title",
      titleVars: { store: storeName },
      knownCategory: false,
      consoleUrl: store === "apple" ? ascUrl(ctx.appleId, "inflight") : playUrl(ctx.packageName),
      consoleLabelKey: store === "apple" ? "errModal.openAsc" : "errModal.openPlay",
      rawError: raw
    };
  }

  return {
    titleKey: "errModal.genericApp.title",
    knownCategory: false,
    rawError: raw
  };
}
