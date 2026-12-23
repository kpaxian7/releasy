import { APPLE_FIELD_LIMITS } from "../../../shared/limits.js";
import {
  ASC_BASE_URL,
  appleError,
  ascDelete,
  ascGet,
  ascPatch,
  ascPost,
  clearableAttr,
  createAppStoreConnectToken,
  findLocalizationByLocalCode,
  fromAppleLocale,
  imageAssetUrl,
  isAlreadyExistsConflict,
  isCreateRelationshipBlocked,
  pickBuildIconUrl,
  pickLocalization,
  readAppleApiCredentials,
  stringAttr,
  toAppleLocale,
  withoutNull,
  withoutUndefined
} from "./client.js";
import { APPLE_EDITABLE_STATES } from "./apps.js";
import { sortActiveBuilds } from "./builds.js";

const SCREENSHOT_MAX_DIM = 1200;
// 按语言并发读取(每个语言内部仍串行),既不设全局上限又不至于对 ASC 打满并发
const ASSET_READ_CONCURRENCY = 4;

/** 主语言排前、其余保持原序。 */
function primaryFirst(versionLocalizations, primaryLocale) {
  const preferredLocale = fromAppleLocale(primaryLocale || "").toLowerCase();
  return [...versionLocalizations].sort((a, b) => {
    const aLocale = fromAppleLocale(a?.attributes?.locale || "").toLowerCase();
    const bLocale = fromAppleLocale(b?.attributes?.locale || "").toLowerCase();
    return (aLocale === preferredLocale ? 0 : 1) - (bLocale === preferredLocale ? 0 : 1);
  });
}

/** 有限并发地按序映射,结果按输入顺序拼接。 */
async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

// 读取全部语言 × 全部截图集(每集最多 10 张,ASC 上限)。曾设全应用 16 张的全局上限:
// 主语言两组截图就会被截断,非主语言一律显示为空,排序时还会把不完整的 id 列表提交给 ASC。
async function readVersionScreenshotAssets({ token, versionLocalizations, primaryLocale, logs }) {
  const ordered = primaryFirst(versionLocalizations, primaryLocale);
  const perLocale = await mapConcurrent(ordered, ASSET_READ_CONCURRENCY, async (localization) => {
    const results = [];
    const locId = localization?.id;
    const locale = localization?.attributes?.locale;
    if (!locId) return results;
    let sets;
    try {
      const setsUrl = new URL(
        `/v1/appStoreVersionLocalizations/${locId}/appScreenshotSets`,
        ASC_BASE_URL
      );
      setsUrl.searchParams.set("fields[appScreenshotSets]", "screenshotDisplayType");
      setsUrl.searchParams.set("limit", "50");
      const setsRes = await ascGet(setsUrl.toString(), token);
      sets = setsRes.data || [];
    } catch (err) {
      logs.push(`Screenshot sets for ${locale || locId} skipped: ${err?.message || String(err)}.`);
      return results;
    }

    for (const set of sets) {
      const setId = set?.id;
      const displayType = set?.attributes?.screenshotDisplayType || "";
      if (!setId) continue;
      try {
        const shotsUrl = new URL(`/v1/appScreenshotSets/${setId}/appScreenshots`, ASC_BASE_URL);
        shotsUrl.searchParams.set("fields[appScreenshots]", "imageAsset,fileName,assetDeliveryState");
        shotsUrl.searchParams.set("limit", "50");
        const shotsRes = await ascGet(shotsUrl.toString(), token);
        for (const shot of shotsRes.data || []) {
          const url = imageAssetUrl(shot?.attributes?.imageAsset, SCREENSHOT_MAX_DIM);
          if (!url) continue;
          results.push({
            url,
            id: shot.id,
            setId,
            fileName: shot?.attributes?.fileName || `${displayType || "screenshot"}-${shot.id}.png`,
            label: displayType || "",
            // 归一为应用内部码（如 zh-Hans→zh-CN），与元数据语言集、画廊展示语言过滤对齐
            locale: locale ? fromAppleLocale(locale) : "",
            kind: "image",
            state: shot?.attributes?.assetDeliveryState?.state || shot?.attributes?.assetDeliveryState || ""
          });
        }
      } catch (err) {
        logs.push(
          `Screenshots for set ${setId} skipped: ${err?.message || String(err)}.`
        );
      }
    }
    return results;
  });
  return perLocale.flat();
}

async function readVersionPreviewAssets({ token, versionLocalizations, primaryLocale, logs }) {
  const ordered = primaryFirst(versionLocalizations, primaryLocale);
  const perLocale = await mapConcurrent(ordered, ASSET_READ_CONCURRENCY, async (localization) => {
    const results = [];
    const locId = localization?.id;
    const locale = localization?.attributes?.locale;
    if (!locId) return results;
    let sets;
    try {
      const setsUrl = new URL(
        `/v1/appStoreVersionLocalizations/${locId}/appPreviewSets`,
        ASC_BASE_URL
      );
      setsUrl.searchParams.set("fields[appPreviewSets]", "previewType");
      setsUrl.searchParams.set("limit", "50");
      const setsRes = await ascGet(setsUrl.toString(), token);
      sets = setsRes.data || [];
    } catch (err) {
      logs.push(`App preview sets for ${locale || locId} skipped: ${err?.message || String(err)}.`);
      return results;
    }

    for (const set of sets) {
      const setId = set?.id;
      const previewType = set?.attributes?.previewType || "";
      if (!setId) continue;
      try {
        const previewsUrl = new URL(`/v1/appPreviewSets/${setId}/appPreviews`, ASC_BASE_URL);
        previewsUrl.searchParams.set(
          "fields[appPreviews]",
          "fileName,mimeType,videoUrl,previewFrameImage,previewImage,assetDeliveryState,videoDeliveryState"
        );
        previewsUrl.searchParams.set("limit", "10");
        const previewsRes = await ascGet(previewsUrl.toString(), token);
        for (const preview of previewsRes.data || []) {
          const attrs = preview?.attributes || {};
          const url = attrs.videoUrl || "";
          if (!url) continue;
          results.push({
            url,
            fileName: attrs.fileName || `${previewType || "preview"}-${preview.id}.mov`,
            label: previewType || "",
            // 归一为应用内部码（如 zh-Hans→zh-CN），与元数据语言集、画廊展示语言过滤对齐
            locale: locale ? fromAppleLocale(locale) : "",
            kind: "video",
            thumbnailUrl:
              imageAssetUrl(attrs.previewImage, SCREENSHOT_MAX_DIM) ||
              imageAssetUrl(attrs.previewFrameImage, SCREENSHOT_MAX_DIM),
            mimeType: attrs.mimeType || "video/quicktime",
            state: attrs.videoDeliveryState?.state || attrs.assetDeliveryState?.state || ""
          });
        }
      } catch (err) {
        logs.push(`App previews for set ${setId} skipped: ${err?.message || String(err)}.`);
      }
    }
    return results;
  });
  return perLocale.flat();
}


export async function fetchAppleMetadata({ appleId, defaultLocale, appStoreVersionId, accountId } = /** @type {any} */ ({})) {
  const appId = String(appleId || "").trim();
  const requestedVersionId = String(appStoreVersionId || "").trim();
  if (!appId) return { ok: false, reason: "missing App Store app id / selected app" };

  const credentials = await readAppleApiCredentials(accountId);
  if (!credentials.ok) return { ok: false, reason: credentials.reason };

  const logs = [];
  // 每个核心读各自容错:任一接口失败(确定性 4xx 或瞬时网络)只记录该段并返回兜底,
  // 不再让整批归零;sectionErrors 透传给上层,精确暴露"是哪个接口、什么状态码/原文"。
  const sectionErrors = [];
  const safeRead = async (label, fn, fallback) => {
    try {
      return await fn();
    } catch (err) {
      const reason = err?.message || String(err);
      logs.push(`[partial] ${label} failed: ${reason}`);
      sectionErrors.push({ section: label, reason });
      console.warn("[apple:metadata:section-failed]", { appId, label, reason });
      return fallback;
    }
  };

  try {
    const token = createAppStoreConnectToken(credentials);
    const appUrl = new URL(`/v1/apps/${appId}`, ASC_BASE_URL);
    appUrl.searchParams.set(
      "fields[apps]",
      "name,bundleId,sku,primaryLocale,contentRightsDeclaration,appStoreIcon,builds"
    );
    appUrl.searchParams.set("include", "appStoreIcon,builds");
    appUrl.searchParams.set("fields[builds]", "version,uploadedDate,processingState,iconAssetToken");
    appUrl.searchParams.set("fields[buildIcons]", "iconAsset,iconType,masked,name");
    appUrl.searchParams.set("limit[builds]", "3");
    // appStoreIcon 的 include 并非所有账号/接口版本都支持(listAppleApps 已为此做过回退);
    // 被拒时去掉图标再读一次,否则 app 段每次都失败,主语言/版权声明等字段随之丢失
    const appRes = await safeRead(
      "app",
      async () => {
        try {
          return await ascGet(appUrl.toString(), token);
        } catch (err) {
          if (err?.httpStatus !== 400) throw err;
          const plainUrl = new URL(`/v1/apps/${appId}`, ASC_BASE_URL);
          plainUrl.searchParams.set("fields[apps]", "name,bundleId,sku,primaryLocale,contentRightsDeclaration");
          logs.push(`App read with icon include rejected (${err?.message || err}); retried without icons.`);
          return ascGet(plainUrl.toString(), token);
        }
      },
      { data: null, included: [] }
    );
    const appAttrs = appRes.data?.attributes || {};
    logs.push(`Read App Store app ${appId}.`);

    const infosUrl = new URL(`/v1/apps/${appId}/appInfos`, ASC_BASE_URL);
    infosUrl.searchParams.set(
      "fields[appInfos]",
      "appStoreState,primaryCategory,secondaryCategory"
    );
    infosUrl.searchParams.set("include", "primaryCategory,secondaryCategory");
    infosUrl.searchParams.set("fields[appCategories]", "platforms");
    infosUrl.searchParams.set("limit", "5");
    const infosRes = await safeRead(
      "appInfos",
      () => ascGet(infosUrl.toString(), token),
      { data: [] }
    );
    const appInfos = Array.isArray(infosRes.data) ? infosRes.data : [];
    const appInfo =
      appInfos.find((item) => APPLE_EDITABLE_STATES.has(item?.attributes?.appStoreState || "")) ||
      appInfos[0] ||
      null;
    const appInfoId = appInfo?.id;
    const appInfoState = appInfo?.attributes?.appStoreState || "";
    const primaryCategoryId =
      appInfo?.relationships?.primaryCategory?.data?.id || "";
    const secondaryCategoryId =
      appInfo?.relationships?.secondaryCategory?.data?.id || "";
    const contentRightsDeclaration = appAttrs.contentRightsDeclaration || "";

    let appInfoLocalizations = [];
    if (appInfoId) {
      const locUrl = new URL(`/v1/appInfos/${appInfoId}/appInfoLocalizations`, ASC_BASE_URL);
      locUrl.searchParams.set(
        "fields[appInfoLocalizations]",
        "locale,name,subtitle,privacyPolicyUrl,privacyChoicesUrl"
      );
      locUrl.searchParams.set("limit", "200");
      const locRes = await safeRead(
        "appInfoLocalizations",
        () => ascGet(locUrl.toString(), token),
        { data: [] }
      );
      appInfoLocalizations = locRes.data || [];
      logs.push(`Read ${appInfoLocalizations.length} app info localization(s).`);
    }

    const versions = await safeRead(
      "appStoreVersions",
      async () => {
        const list = [];
        let nextUrl = new URL(`/v1/apps/${appId}/appStoreVersions`, ASC_BASE_URL);
        nextUrl.searchParams.set(
          "fields[appStoreVersions]",
          "platform,versionString,appStoreState,copyright,releaseType,usesIdfa,createdDate"
        );
        nextUrl.searchParams.set("filter[platform]", "IOS");
        nextUrl.searchParams.set("limit", "200");
        do {
          const res = await ascGet(nextUrl.toString(), token);
          list.push(...(res.data || []));
          // 明确请求某个版本且已命中时无需翻完所有历史页
          if (requestedVersionId && list.some((item) => item.id === requestedVersionId)) break;
          nextUrl = res.links?.next ? new URL(res.links.next) : null;
        } while (nextUrl && list.length < 1000);
        return list.sort((a, b) => {
          const diff = Date.parse(b.attributes?.createdDate || "") - Date.parse(a.attributes?.createdDate || "");
          return Number.isFinite(diff) ? diff : 0;
        });
      },
      []
    );
    let activeVersion = null;
    if (requestedVersionId) {
      activeVersion = versions.find((item) => item.id === requestedVersionId) || null;
      if (!activeVersion) {
        // 列表里没找到(可能列表读失败或分页未含)→ 按 id 直查兜底;同样走 safeRead,
        // 失败时记入 sectionErrors,而不是只写 logs(保持与其它读一致、对上层可见)。
        const versionUrl = new URL(`/v1/appStoreVersions/${requestedVersionId}`, ASC_BASE_URL);
        versionUrl.searchParams.set(
          "fields[appStoreVersions]",
          "platform,versionString,appStoreState,copyright,releaseType,usesIdfa"
        );
        const versionRes = await safeRead(
          "appStoreVersion",
          () => ascGet(versionUrl.toString(), token),
          { data: null }
        );
        activeVersion = versionRes.data || null;
        if (activeVersion) {
          logs.push(`Read selected App Store version ${requestedVersionId}.`);
        }
      }
    }
    // 明确请求了某个版本却读不到:不能回落到别的版本——界面会把 B 版本的内容显示在 A 下,
    // 推送时又写回 A(selectedVersionIds),等于用别的版本的文案覆盖 A
    if (requestedVersionId && !activeVersion) {
      return {
        ok: false,
        reason: `App Store version ${requestedVersionId} could not be read; refresh the release list and try again.`,
        logs
      };
    }
    activeVersion =
      activeVersion ||
      versions.find((item) => APPLE_EDITABLE_STATES.has(item.attributes?.appStoreState)) ||
      versions[0] ||
      null;

    if (activeVersion) {
      logs.push(
        `Active appStoreVersion ${activeVersion.id} attributes: versionString=${activeVersion.attributes?.versionString ?? ""}, appStoreState=${activeVersion.attributes?.appStoreState ?? ""}, copyright=${activeVersion.attributes?.copyright ?? ""}, releaseType=${activeVersion.attributes?.releaseType ?? ""}`
      );
    }

    let versionLocalizations = [];
    if (activeVersion?.id) {
      const versionLocUrl = new URL(`/v1/appStoreVersions/${activeVersion.id}/appStoreVersionLocalizations`, ASC_BASE_URL);
      versionLocUrl.searchParams.set(
        "fields[appStoreVersionLocalizations]",
        "locale,description,keywords,marketingUrl,promotionalText,supportUrl,whatsNew"
      );
      versionLocUrl.searchParams.set("limit", "200");
      const versionLocRes = await safeRead(
        "versionLocalizations",
        () => ascGet(versionLocUrl.toString(), token),
        { data: [] }
      );
      versionLocalizations = versionLocRes.data || [];
      logs.push(`Read ${versionLocalizations.length} version localization(s) for version ${activeVersion.id}.`);
    }

    // 分阶段发布不读:工作台没有这个开关,推送也不再写它。曾经每次拉取多一个请求,
    // 读失败还会记入 sectionErrors,把这个版本的全部推送挡住。

    let iconUrl = pickBuildIconUrl(appRes.included, 512);
    if (iconUrl) {
      logs.push("Read app icon asset from app information.");
    }
    try {
      if (!iconUrl) {
        const buildsUrl = new URL("/v1/builds", ASC_BASE_URL);
        buildsUrl.searchParams.set("filter[app]", appId);
        buildsUrl.searchParams.set("fields[builds]", "version,uploadedDate,processingState,iconAssetToken");
        buildsUrl.searchParams.set("sort", "-uploadedDate");
        buildsUrl.searchParams.set("limit", "3");
        const buildsRes = await ascGet(buildsUrl.toString(), token);
        const recentBuilds = sortActiveBuilds(buildsRes.data || []);
        const latestBuild = recentBuilds.find((build) => imageAssetUrl(build?.attributes?.iconAssetToken));
        const buildId = latestBuild?.id || recentBuilds[0]?.id;
        iconUrl = imageAssetUrl(latestBuild?.attributes?.iconAssetToken, 512);
        if (iconUrl) {
          logs.push("Read latest build icon asset token.");
        } else if (buildId) {
          const iconsUrl = new URL(`/v1/builds/${buildId}/icons`, ASC_BASE_URL);
          iconsUrl.searchParams.set("fields[buildIcons]", "iconAsset,iconType,masked,name");
          iconsUrl.searchParams.set("limit", "20");
          const iconsRes = await ascGet(iconsUrl.toString(), token);
          iconUrl = pickBuildIconUrl(iconsRes.data, 512);
          if (iconUrl) logs.push("Read latest build icon asset.");
        }
      }
    } catch (err) {
      logs.push(`Build icon lookup skipped: ${err?.message || String(err)}.`);
    }

    let previewAssets = [];
    try {
      previewAssets = await readVersionPreviewAssets({
        token,
        versionLocalizations,
        primaryLocale: defaultLocale || appAttrs.primaryLocale,
        logs
      });
      if (previewAssets.length) {
        logs.push(`Collected ${previewAssets.length} App Store preview asset URL(s).`);
      }
    } catch (err) {
      logs.push(`App Store preview asset lookup skipped: ${err?.message || String(err)}.`);
    }

    let screenshotAssets = [];
    try {
      screenshotAssets = await readVersionScreenshotAssets({
        token,
        versionLocalizations,
        primaryLocale: defaultLocale || appAttrs.primaryLocale,
        logs
      });
      if (screenshotAssets.length) {
        logs.push(`Collected ${screenshotAssets.length} App Store screenshot asset URL(s).`);
      }
    } catch (err) {
      logs.push(`App Store screenshot asset lookup skipped: ${err?.message || String(err)}.`);
    }

    // 主语言:请求的语言在商店上存在才用它;不存在(如只有英文的应用被要求 zh-CN)就改用应用真实
    // 主语言。此前会把英文内容贴上 zh-CN 标签作为主语言,推送时新建一个装着英文的 zh-Hans 本地化。
    const requestedLocalCode = String(defaultLocale || "").trim();
    const requestedExists = Boolean(
      requestedLocalCode &&
        (findLocalizationByLocalCode(versionLocalizations, requestedLocalCode) ||
          findLocalizationByLocalCode(appInfoLocalizations, requestedLocalCode))
    );
    const storePrimaryCode = fromAppleLocale(
      appAttrs.primaryLocale ||
        appInfoLocalizations[0]?.attributes?.locale ||
        versionLocalizations[0]?.attributes?.locale ||
        ""
    );
    const effectiveLocalCode = requestedExists ? requestedLocalCode : storePrimaryCode || requestedLocalCode;
    if (requestedLocalCode && !requestedExists && effectiveLocalCode !== requestedLocalCode) {
      logs.push(
        `Requested primary locale ${requestedLocalCode} does not exist on App Store Connect; using the app primary locale ${effectiveLocalCode}.`
      );
    }
    const primaryAppInfo = effectiveLocalCode
      ? findLocalizationByLocalCode(appInfoLocalizations, effectiveLocalCode)
      : pickLocalization(appInfoLocalizations, appAttrs.primaryLocale);
    const primaryVersion = effectiveLocalCode
      ? findLocalizationByLocalCode(versionLocalizations, effectiveLocalCode)
      : pickLocalization(versionLocalizations, primaryAppInfo?.attributes?.locale);
    // 不再从别的语言「借」内容填主语言:缺就是缺,由用户补写或翻译
    const fallbackVersion = primaryVersion || null;
    const primaryLocale =
      primaryVersion?.attributes?.locale ||
      primaryAppInfo?.attributes?.locale ||
      (effectiveLocalCode ? toAppleLocale(effectiveLocalCode) : "") ||
      appAttrs.primaryLocale ||
      defaultLocale;
    const translations = {};

    const primaryCode = primaryLocale;
    const byLocale = new Map();
    for (const item of appInfoLocalizations) {
      if (item.attributes?.locale) {
        byLocale.set(item.attributes.locale, { appInfo: item.attributes });
      }
    }
    for (const item of versionLocalizations) {
      if (!item.attributes?.locale) continue;
      byLocale.set(item.attributes.locale, {
        ...(byLocale.get(item.attributes.locale) || {}),
        version: item.attributes
      });
    }

    for (const [locale, value] of byLocale.entries()) {
      if (locale === primaryCode) continue;
      translations[fromAppleLocale(locale)] = {
        appName: value.appInfo?.name || "",
        subtitle: value.appInfo?.subtitle || "",
        promotionalText: value.version?.promotionalText || "",
        description: value.version?.description || "",
        keywords: value.version?.keywords || "",
        releaseNotes: value.version?.whatsNew || "",
        websiteUrl: value.version?.marketingUrl || "",
        supportUrl: value.version?.supportUrl || "",
        privacyUrl: value.appInfo?.privacyPolicyUrl || "",
        privacyChoicesUrl: value.appInfo?.privacyChoicesUrl || ""
      };
    }
    const lockedFields = appInfoState && !APPLE_EDITABLE_STATES.has(appInfoState)
      ? [
          "primary.appName",
          "translations.appName",
          "primary.subtitle",
          "translations.subtitle",
          "primary.privacyUrl",
          "translations.privacyUrl",
          "primary.privacyChoicesUrl",
          "translations.privacyChoicesUrl",
          "primaryCategoryId",
          "secondaryCategoryId"
        ]
      : [];

    if (sectionErrors.length) {
      logs.push(
        `Metadata partially loaded; ${sectionErrors.length} section(s) failed: ${sectionErrors
          .map((item) => item.section)
          .join(", ")}.`
      );
    }
    return {
      ok: true,
      partial: sectionErrors.length > 0,
      sectionErrors,
      logs,
      data: {
        partial: sectionErrors.length > 0,
        sectionErrors,
        defaultLocale: fromAppleLocale(primaryLocale),
        websiteUrl: fallbackVersion?.attributes?.marketingUrl || "",
        promotionalText: fallbackVersion?.attributes?.promotionalText || "",
        privacyUrl: primaryAppInfo?.attributes?.privacyPolicyUrl || "",
        privacyChoicesUrl: primaryAppInfo?.attributes?.privacyChoicesUrl || "",
        supportUrl: fallbackVersion?.attributes?.supportUrl || "",
        copyright: activeVersion?.attributes?.copyright || "",
        appIconUrl: iconUrl,
        appInfoId: appInfoId || "",
        appInfoState,
        primaryCategoryId,
        secondaryCategoryId,
        contentRightsDeclaration,
        appStoreVersionId: activeVersion?.id || "",
        appStoreVersionString: activeVersion?.attributes?.versionString || "",
        appStoreState: activeVersion?.attributes?.appStoreState || "",
        releaseType: activeVersion?.attributes?.releaseType || "",
        usesIdfa:
          typeof activeVersion?.attributes?.usesIdfa === "boolean"
            ? activeVersion.attributes.usesIdfa
            : null,
        lockedFields,
        primary: {
          appName: primaryAppInfo?.attributes?.name || appAttrs.name || "",
          subtitle: primaryAppInfo?.attributes?.subtitle || "",
          promotionalText: fallbackVersion?.attributes?.promotionalText || "",
          description: fallbackVersion?.attributes?.description || "",
          keywords: fallbackVersion?.attributes?.keywords || "",
          releaseNotes: fallbackVersion?.attributes?.whatsNew || "",
          websiteUrl: fallbackVersion?.attributes?.marketingUrl || "",
          supportUrl: fallbackVersion?.attributes?.supportUrl || "",
          privacyUrl: primaryAppInfo?.attributes?.privacyPolicyUrl || "",
          privacyChoicesUrl: primaryAppInfo?.attributes?.privacyChoicesUrl || ""
        },
        translations,
        availableLanguages: versionLocalizations
          .map((item) => fromAppleLocale(item.attributes?.locale || ""))
          .filter(Boolean),
        remoteAssets: {
          appIconUrl: iconUrl,
          appPreviews: previewAssets,
          screenshots: screenshotAssets
        }
      }
    };
  } catch (err) {
    return { ok: false, reason: appleError("App Store Connect metadata fetch failed", err), logs };
  }
}


async function readAppInfoLocalizationsForUpdate({ token, appInfoId, logs }) {
  if (!appInfoId) return [];
  const locUrl = new URL(`/v1/appInfos/${appInfoId}/appInfoLocalizations`, ASC_BASE_URL);
  locUrl.searchParams.set(
    "fields[appInfoLocalizations]",
    "locale,name,subtitle,privacyPolicyUrl,privacyChoicesUrl"
  );
  locUrl.searchParams.set("limit", "200");
  const locRes = await ascGet(locUrl.toString(), token);
  const localizations = locRes.data || [];
  logs?.push(`Read ${localizations.length} app info localization(s) for update.`);
  return localizations;
}

async function upsertAppInfoLocalization({ token, appInfoId, existing, localCode, localeData, logs }) {
  if (!appInfoId || !localeData) return null;
  const found = findLocalizationByLocalCode(existing, localCode);
  const locale = found?.attributes?.locale || toAppleLocale(localCode);
  const remote = found?.attributes || {};
  const attributes = withoutUndefined({
    name: stringAttr(localeData.appName, APPLE_FIELD_LIMITS.appName),
    subtitle: clearableAttr(localeData.subtitle, remote.subtitle, APPLE_FIELD_LIMITS.subtitle),
    privacyPolicyUrl: stringAttr(localeData.privacyUrl),
    // 界面没有这个字段的入口,本地值只是载入时的快照:线上已有值就不写(有人在 ASC 网页改过也不会被改回),
    // 线上为空时才补(新增语言沿用主语言的值);本地为空不清线上
    privacyChoicesUrl: remote.privacyChoicesUrl ? undefined : stringAttr(localeData.privacyChoicesUrl)
  });
  if (Object.keys(attributes).length === 0) return null;

  // 差异跳过:已存在该语言 app 信息本地化,且每个字段都与远端相同 → 不发请求。
  if (found?.id && found.attributes) {
    const unchanged = Object.entries(attributes).every(
      ([key, value]) => String(found.attributes[key] ?? "") === String(value ?? "")
    );
    if (unchanged) {
      logs.push(`App Store app info localization ${locale} unchanged; skipped.`);
      return { action: "unchanged", locale };
    }
  }

  if (found?.id) {
    await ascPatch(`${ASC_BASE_URL}/v1/appInfoLocalizations/${found.id}`, token, {
      data: { type: "appInfoLocalizations", id: found.id, attributes }
    });
    logs.push(`Updated App Store app info localization ${locale}.`);
    return { action: "updated", locale };
  }

  try {
    await ascPost(`${ASC_BASE_URL}/v1/appInfoLocalizations`, token, {
      data: {
        type: "appInfoLocalizations",
        attributes: { locale, ...withoutNull(attributes) },
        relationships: {
          appInfo: { data: { type: "appInfos", id: appInfoId } }
        }
      }
    });
    logs.push(`Created App Store app info localization ${locale}.`);
    return { action: "created", locale };
  } catch (err) {
    // 409 已存在(existing 过期/ASC 读写延迟):重新拉取 app info 本地化,找到后改用更新
    if (isAlreadyExistsConflict(err)) {
      const refreshed = await readAppInfoLocalizationsForUpdate({ token, appInfoId, logs });
      const existing2 = findLocalizationByLocalCode(refreshed, localCode);
      if (existing2?.id) {
        // 同上:这条本地化线上已有隐私选择网址时不覆盖
        const patchAttributes = existing2.attributes?.privacyChoicesUrl
          ? withoutUndefined({ ...attributes, privacyChoicesUrl: undefined })
          : attributes;
        await ascPatch(`${ASC_BASE_URL}/v1/appInfoLocalizations/${existing2.id}`, token, {
          data: { type: "appInfoLocalizations", id: existing2.id, attributes: patchAttributes }
        });
        logs.push(`Updated App Store app info localization ${locale} (after 409 conflict).`);
        return { action: "updated", locale };
      }
    }
    if (!isCreateRelationshipBlocked(err)) throw err;
    const reason = `App Store Connect cannot create a new app info localization relationship in the current state (${locale}). Add this localization in App Store Connect first, then sync again.`;
    logs.push(reason);
    return { action: "skipped", locale, reason };
  }
}

async function patchAppInfoRelationships({ token, appInfoId, metadata, logs }) {
  if (!appInfoId) return null;
  // 先读当前 appInfo 状态与分类关系：非可编辑态或分类无变化时跳过，避免锁定 appInfo 返回 409 误报 partial
  let remotePrimary = "";
  let remoteSecondary = "";
  let hasRemote = false;
  try {
    const infoUrl = new URL(`/v1/appInfos/${appInfoId}`, ASC_BASE_URL);
    infoUrl.searchParams.set("fields[appInfos]", "appStoreState,primaryCategory,secondaryCategory");
    const infoRes = await ascGet(infoUrl.toString(), token);
    const state = infoRes?.data?.attributes?.appStoreState || "";
    remotePrimary = infoRes?.data?.relationships?.primaryCategory?.data?.id || "";
    remoteSecondary = infoRes?.data?.relationships?.secondaryCategory?.data?.id || "";
    hasRemote = true;
    if (state && !APPLE_EDITABLE_STATES.has(state)) {
      logs.push(`App Store app info ${appInfoId} is in state ${state}; category update skipped.`);
      return { action: "unchanged" };
    }
  } catch {
    // 读取失败不阻断后续按需更新
  }

  const relationships = {};
  if (typeof metadata?.primaryCategoryId === "string" && metadata.primaryCategoryId.trim()) {
    const nextPrimary = metadata.primaryCategoryId.trim();
    if (!hasRemote || nextPrimary !== remotePrimary) {
      relationships.primaryCategory = {
        data: { type: "appCategories", id: nextPrimary }
      };
    }
  }
  if (typeof metadata?.secondaryCategoryId === "string") {
    const nextSecondary = metadata.secondaryCategoryId.trim();
    if (!hasRemote || nextSecondary !== remoteSecondary) {
      relationships.secondaryCategory = {
        data: nextSecondary ? { type: "appCategories", id: nextSecondary } : null
      };
    }
  }
  if (Object.keys(relationships).length === 0) {
    logs.push(`App Store app info categories for ${appInfoId} unchanged; skipped.`);
    return { action: "unchanged" };
  }

  try {
    await ascPatch(`${ASC_BASE_URL}/v1/appInfos/${appInfoId}`, token, {
      data: { type: "appInfos", id: appInfoId, relationships }
    });
    logs.push(`Updated App Store app info categories for ${appInfoId}.`);
    return { action: "updated" };
  } catch (err) {
    const reason = err?.message || String(err);
    logs.push(`App Store app info category update skipped: ${reason}.`);
    return { action: "skipped", reason };
  }
}

// 内容版权声明(contentRightsDeclaration)同样不随元数据回写:工作台没有入口,回写只会是空操作或旧值。
// 分阶段发布不在这里写:工作台没有这个开关,内存里只有载入时的状态。曾随每次推送按该状态回写,
// 用户在 ASC 网页开启分阶段发布后,下一次同步或提交会把它删掉,而且没有任何提示。

/** 该应用是否只有一个 iOS 版本(即首个版本)。查询失败按「不是」处理,由 ASC 自己把关。 */
async function isFirstAppleVersion({ token, appId, logs }) {
  try {
    const url = new URL(`/v1/apps/${appId}/appStoreVersions`, ASC_BASE_URL);
    url.searchParams.set("fields[appStoreVersions]", "versionString");
    url.searchParams.set("filter[platform]", "IOS");
    url.searchParams.set("limit", "2");
    const res = await ascGet(url.toString(), token);
    const first = (res.data || []).length === 1;
    if (first) logs?.push("First App Store version: release notes (whatsNew) are not sent.");
    return first;
  } catch {
    return false;
  }
}

export async function readVersionLocalizationsForUpdate({ token, versionId, logs }) {
  if (!versionId) return [];
  const locUrl = new URL(`/v1/appStoreVersions/${versionId}/appStoreVersionLocalizations`, ASC_BASE_URL);
  locUrl.searchParams.set(
    "fields[appStoreVersionLocalizations]",
    "locale,description,keywords,marketingUrl,promotionalText,supportUrl,whatsNew"
  );
  locUrl.searchParams.set("limit", "200");
  const locRes = await ascGet(locUrl.toString(), token);
  const localizations = locRes.data || [];
  logs?.push(`Read ${localizations.length} version localization(s) for update.`);
  return localizations;
}

export async function upsertVersionLocalization({
  token,
  versionId,
  existing,
  localCode,
  localeData,
  metadata,
  logs,
  section,
  skipWhatsNew
}) {
  if (!versionId || !localeData) return;
  const found = findLocalizationByLocalCode(existing, localCode);
  const locale = found?.attributes?.locale || toAppleLocale(localCode);
  const remote = found?.attributes || {};
  // 宣传文本只取本字段:曾用副标题兜底,宣传文本为空时每次推送都把副标题写进宣传文本
  // 网址字段仅在 localeData 未定义（undefined）时回退顶层默认，明确为空串时允许清空 marketingUrl 且不串写主语言网址
  const promotionalText = localeData.promotionalText;
  const marketingUrl = localeData.websiteUrl !== undefined ? localeData.websiteUrl : metadata?.websiteUrl;
  const supportUrl = localeData.supportUrl !== undefined ? localeData.supportUrl : metadata?.supportUrl;
  // 分区同步:"basic" 不带 whatsNew,"releaseNotes" 只带 whatsNew;首个版本一律不带(见 isFirstAppleVersion)
  const whatsNew = skipWhatsNew ? undefined : stringAttr(localeData.releaseNotes, APPLE_FIELD_LIMITS.releaseNotes);
  const attributes = withoutUndefined(
    section === "releaseNotes"
      ? { whatsNew }
      : {
          description: stringAttr(localeData.description, APPLE_FIELD_LIMITS.description),
          keywords: stringAttr(localeData.keywords, APPLE_FIELD_LIMITS.keywords),
          promotionalText: clearableAttr(promotionalText, remote.promotionalText, APPLE_FIELD_LIMITS.promotionalText),
          marketingUrl: clearableAttr(marketingUrl || "", remote.marketingUrl),
          supportUrl: stringAttr(supportUrl),
          ...(section === "basic" ? {} : { whatsNew })
        }
  );
  if (Object.keys(attributes).length === 0) return;

  // 差异跳过:已存在该语言本地化,且本次要写的每个字段都与远端相同 → 不发请求(按语言只推改过的)。
  if (found?.id && found.attributes) {
    const unchanged = Object.entries(attributes).every(
      ([key, value]) => String(found.attributes[key] ?? "") === String(value ?? "")
    );
    if (unchanged) {
      logs.push(`App Store version localization ${locale} unchanged; skipped.`);
      return { action: "unchanged", locale };
    }
  }

  if (found?.id) {
    await ascPatch(`${ASC_BASE_URL}/v1/appStoreVersionLocalizations/${found.id}`, token, {
      data: { type: "appStoreVersionLocalizations", id: found.id, attributes }
    });
    logs.push(`Updated App Store version localization ${locale}.`);
    return { action: "updated", locale };
  }

  try {
    await ascPost(`${ASC_BASE_URL}/v1/appStoreVersionLocalizations`, token, {
      data: {
        type: "appStoreVersionLocalizations",
        attributes: { locale, ...withoutNull(attributes) },
        relationships: {
          appStoreVersion: {
            data: { type: "appStoreVersions", id: versionId }
          }
        }
      }
    });
    logs.push(`Created App Store version localization ${locale}.`);
    return { action: "created", locale };
  } catch (err) {
    // 409 已存在(existing 过期/ASC 读写延迟):重新拉取该版本本地化,找到后改用更新
    if (isAlreadyExistsConflict(err)) {
      const refreshed = await readVersionLocalizationsForUpdate({ token, versionId, logs });
      const existing2 = findLocalizationByLocalCode(refreshed, localCode);
      if (existing2?.id) {
        await ascPatch(`${ASC_BASE_URL}/v1/appStoreVersionLocalizations/${existing2.id}`, token, {
          data: { type: "appStoreVersionLocalizations", id: existing2.id, attributes }
        });
        logs.push(`Updated App Store version localization ${locale} (after 409 conflict).`);
        return { action: "updated", locale };
      }
    }
    if (!isCreateRelationshipBlocked(err)) throw err;
    const reason = `App Store Connect cannot create a new version localization relationship in the current state (${locale}). The local copy was saved; add this localization in App Store Connect first, or sync an existing localization.`;
    logs.push(reason);
    return { action: "skipped", locale, reason };
  }
}

async function patchAppStoreVersionAttributes({ token, versionId, attributes, logs }) {
  if (!versionId) return null;
  const payload = withoutUndefined(attributes || {});
  if (Object.keys(payload).length === 0) return null;
  // 先与远端版本属性做差异比对，未改动的属性不发 PATCH
  let diffPayload = payload;
  try {
    const verUrl = new URL(`/v1/appStoreVersions/${versionId}`, ASC_BASE_URL);
    verUrl.searchParams.set("fields[appStoreVersions]", "copyright,releaseType,usesIdfa");
    const verRes = await ascGet(verUrl.toString(), token);
    const remote = verRes?.data?.attributes || {};
    diffPayload = {};
    for (const [key, value] of Object.entries(payload)) {
      const current = remote[key] ?? null;
      if (current !== value) diffPayload[key] = value;
    }
    if (Object.keys(diffPayload).length === 0) {
      logs.push(`App Store version ${versionId} attributes unchanged; skipped.`);
      return { action: "unchanged" };
    }
  } catch {
    // 读取失败时回退原 payload
  }
  try {
    await ascPatch(`${ASC_BASE_URL}/v1/appStoreVersions/${versionId}`, token, {
      data: {
        type: "appStoreVersions",
        id: versionId,
        attributes: diffPayload
      }
    });
    logs.push(`Updated App Store version ${versionId} attributes: ${Object.keys(diffPayload).join(", ")}.`);
    return { action: "updated", fields: Object.keys(diffPayload) };
  } catch (err) {
    const reason = err?.message || String(err);
    logs.push(`App Store version ${versionId} attribute update skipped: ${reason}.`);
    return { action: "skipped", reason };
  }
}

// section: "basic" 同步除 whatsNew 外的全部字段,"releaseNotes" 只同步 whatsNew;不传则全量
export async function pushAppleMetadata({ appleId, appStoreVersionId, metadata, accountId, section } = /** @type {any} */ ({})) {
  const appId = String(appleId || metadata?.selectedAppId || "").trim();
  const versionId = String(appStoreVersionId || metadata?.appStoreVersionId || "").trim();
  if (!appId) return { ok: false, reason: "missing App Store app id / selected app" };
  if (!versionId) return { ok: false, reason: "missing App Store version id" };
  if (!metadata) return { ok: false, reason: "no metadata payload to push" };

  const credentials = await readAppleApiCredentials(accountId);
  if (!credentials.ok) return { ok: false, reason: credentials.reason };

  const logs = [];
  try {
    const token = createAppStoreConnectToken(credentials);
    const versionLocalizations = await readVersionLocalizationsForUpdate({ token, versionId, logs });
    const primaryCode = metadata.defaultLocale || "en";
    // 应用的首个版本没有「更新说明」:ASC 拒绝写 whatsNew,同一请求里的描述、关键词也会跟着失败
    const skipWhatsNew = section !== "basic" && (await isFirstAppleVersion({ token, appId, logs }));

    // releaseNotes 分区只动 versionLocalization 的 whatsNew,跳过 app info / 分类 / 应用属性
    const touchAppInfo = section !== "releaseNotes";
    const appInfoId = touchAppInfo ? String(metadata?.appInfoId || "").trim() : "";
    const appInfoLocalizations = appInfoId
      ? await readAppInfoLocalizationsForUpdate({ token, appInfoId, logs })
      : [];

    const appInfoLocalePartials = [];
    let appInfoLocaleUpdate = null;
    if (appInfoId) {
      // 主语言失败与翻译语言同样按「部分成功」处理:直接抛出会让后面的版本本地化一律不推,
      // 而此前已写入的部分又真实生效,上层却被告知整体失败
      try {
        appInfoLocaleUpdate = await upsertAppInfoLocalization({
          token,
          appInfoId,
          existing: appInfoLocalizations,
          localCode: primaryCode,
          localeData: metadata.primary,
          logs
        });
      } catch (err) {
        const reason = `App info localization ${primaryCode} push failed: ${err?.message || String(err)}`;
        logs.push(reason);
        appInfoLocaleUpdate = { action: "skipped", reason };
      }
      if (metadata.translations && typeof metadata.translations === "object") {
        const seenAppInfoLocales = new Set([toAppleLocale(primaryCode).toLowerCase()]);
        for (const [localCode, localeData] of Object.entries(metadata.translations)) {
          const normApple = toAppleLocale(localCode).toLowerCase();
          if (!localeData || seenAppInfoLocales.has(normApple)) continue;
          seenAppInfoLocales.add(normApple);
          try {
            const result = await upsertAppInfoLocalization({
              token,
              appInfoId,
              existing: appInfoLocalizations,
              localCode,
              localeData,
              logs
            });
            if (result?.action === "skipped") {
              appInfoLocalePartials.push(result.reason || `App info localization ${localCode} skipped.`);
            }
          } catch (err) {
            const reason = `App info localization ${localCode} push failed: ${err?.message || String(err)}`;
            logs.push(reason);
            appInfoLocalePartials.push(reason);
          }
        }
      }
    }

    const appInfoCategoryUpdate = touchAppInfo
      ? await patchAppInfoRelationships({
          token,
          appInfoId,
          metadata,
          logs
        })
      : null;

    let versionUpdate = null;
    try {
      versionUpdate = await upsertVersionLocalization({
        token,
        versionId,
        existing: versionLocalizations,
        localCode: primaryCode,
        localeData: metadata.primary,
        metadata,
        logs,
        section,
        skipWhatsNew
      });
    } catch (err) {
      const reason = `Localization ${primaryCode} push failed: ${err?.message || String(err)}`;
      logs.push(reason);
      versionUpdate = { action: "skipped", reason };
    }

    const localePartials = [];
    if (metadata.translations && typeof metadata.translations === "object") {
      const seenVersionLocales = new Set([toAppleLocale(primaryCode).toLowerCase()]);
      for (const [localCode, localeData] of Object.entries(metadata.translations)) {
        const normApple = toAppleLocale(localCode).toLowerCase();
        if (!localeData || seenVersionLocales.has(normApple)) continue;
        seenVersionLocales.add(normApple);
        try {
          const result = await upsertVersionLocalization({
            token,
            versionId,
            existing: versionLocalizations,
            localCode,
            localeData,
            metadata,
            logs,
            section,
            skipWhatsNew
          });
          if (result?.action === "skipped") {
            localePartials.push(result.reason || `Localization ${localCode} skipped.`);
          }
        } catch (err) {
          const reason = `Localization ${localCode} push failed: ${err?.message || String(err)}`;
          logs.push(reason);
          localePartials.push(reason);
        }
      }
    }

    // 删除用户在本地明确移除的远端本地化（主语言受保护不删；仅在非 releaseNotes 分区同步时执行）
    if (touchAppInfo && Array.isArray(metadata.removedLocales) && metadata.removedLocales.length > 0) {
      const primaryApple = toAppleLocale(primaryCode).toLowerCase();
      const activeAppleLocales = new Set([
        primaryApple,
        ...Object.keys(metadata.translations || {}).map((code) => toAppleLocale(code).toLowerCase())
      ]);
      for (const removedCode of metadata.removedLocales) {
        const targetApple = toAppleLocale(removedCode).toLowerCase();
        if (!removedCode || activeAppleLocales.has(targetApple)) continue;
        const foundVer = findLocalizationByLocalCode(versionLocalizations, removedCode);
        if (foundVer?.id) {
          try {
            await ascDelete(`${ASC_BASE_URL}/v1/appStoreVersionLocalizations/${foundVer.id}`, token);
            logs.push(`Deleted App Store version localization ${foundVer.attributes?.locale || removedCode}.`);
          } catch (err) {
            const reason = `Delete version localization ${removedCode} failed: ${err?.message || String(err)}`;
            logs.push(reason);
            localePartials.push(reason);
          }
        }
        if (appInfoId) {
          const foundInfo = findLocalizationByLocalCode(appInfoLocalizations, removedCode);
          if (foundInfo?.id) {
            try {
              await ascDelete(`${ASC_BASE_URL}/v1/appInfoLocalizations/${foundInfo.id}`, token);
              logs.push(`Deleted App Store app info localization ${foundInfo.attributes?.locale || removedCode}.`);
            } catch (err) {
              logs.push(`App info localization ${removedCode} delete skipped: ${err?.message || String(err)}.`);
            }
          }
        }
      }
    }

    const versionAttrUpdate = touchAppInfo
      ? await patchAppStoreVersionAttributes({
          token,
          versionId,
          attributes: {
            // 只写界面上能改的属性。版本号只由新建和改名两个专用接口写:随元数据回写时用的是载入时的值,
            // 改名后缓存没跟上,或有人在 ASC 网页改过,就会被悄悄改回去
            copyright: typeof metadata.copyright === "string" ? metadata.copyright.trim() || null : undefined,
            releaseType:
              typeof metadata.releaseType === "string" && metadata.releaseType.trim()
                ? metadata.releaseType.trim()
                : undefined,
            // 三态：仅当用户明确选了「使用/不使用」(布尔) 才推送；「尚未确认」(null/undefined) 不覆盖远端
            usesIdfa: typeof metadata.usesIdfa === "boolean" ? metadata.usesIdfa : undefined
          },
          logs
        })
      : null;

    const partial =
      versionUpdate?.action === "skipped" ||
      localePartials.length > 0 ||
      versionAttrUpdate?.action === "skipped" ||
      appInfoLocaleUpdate?.action === "skipped" ||
      appInfoLocalePartials.length > 0 ||
      appInfoCategoryUpdate?.action === "skipped";
    const reason =
      versionUpdate?.reason ||
      localePartials[0] ||
      versionAttrUpdate?.reason ||
      appInfoLocaleUpdate?.reason ||
      appInfoLocalePartials[0] ||
      appInfoCategoryUpdate?.reason ||
      undefined;
    return {
      ok: true,
      partial,
      reason,
      logs
    };
  } catch (err) {
    return { ok: false, reason: appleError("App Store Connect metadata push failed", err), logs };
  }
}

