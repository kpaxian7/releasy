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
  imageAssetFrom,
  imageAssetUrl,
  imageAssetUrlFromResource,
  includedById,
  isAlreadyExistsConflict,
  isCreateRelationshipBlocked,
  isUnsupportedQueryParam,
  pickBuildIconUrl,
  pickLocalization,
  putScreenshotChunks,
  readAppleApiCredentials,
  relatedIconUrl,
  relationshipItems,
  sleep,
  stringAttr,
  toAppleLocale,
  withoutNull,
  withoutUndefined
} from "./client.js";

export async function listAppleApps({ manualId, credentials, accountId } = {}) {
  const trimmedManual = manualId?.trim();
  const resolvedCredentials = credentials || (await readAppleApiCredentials(accountId));
  if (!resolvedCredentials.ok) {
    return { ok: false, apps: [], reason: resolvedCredentials.reason };
  }

  try {
    const token = createAppStoreConnectToken(resolvedCredentials);
    const apps = [];
    const appListUrl = (withIcons = true) => {
      const nextUrl = new URL("/v1/apps", ASC_BASE_URL);
      nextUrl.searchParams.set("fields[apps]", withIcons ? "name,bundleId,sku,primaryLocale,appStoreIcon" : "name,bundleId,sku,primaryLocale");
      if (withIcons) {
        nextUrl.searchParams.set("include", "appStoreIcon");
        nextUrl.searchParams.set("fields[buildIcons]", "iconAsset,iconType,masked,name");
      }
      nextUrl.searchParams.set("limit", "200");
      return nextUrl;
    };
    let withIcons = true;
    let url = appListUrl(withIcons);

    do {
      let data;
      try {
        data = await ascGet(url.toString(), token);
      } catch (err) {
        if (withIcons && err?.httpStatus === 400) {
          withIcons = false;
          apps.length = 0;
          url = appListUrl(false);
          continue;
        }
        throw err;
      }
      const included = includedById(data.included);
      apps.push(
        ...(data.data || []).map((item) => {
          const appIconUrl = withIcons ? relatedIconUrl(item, included, 256) : "";
          return {
            id: item.id,
            name: item.attributes?.name || item.attributes?.bundleId || item.id,
            platform: "iOS",
            appIconUrl,
            appleId: item.id,
            bundleId: item.attributes?.bundleId,
            issuerId: resolvedCredentials.issuerId,
            source: "app-store-connect"
          };
        })
      );
      url = data.links?.next ? new URL(data.links.next) : null;
    } while (url);

    const filtered = trimmedManual
      ? apps.filter((app) =>
          [app.appleId, app.bundleId, app.name].some((value) =>
            value?.toLowerCase().includes(trimmedManual.toLowerCase())
          )
        )
      : apps;

    return {
      ok: true,
      apps: filtered,
      logs: [`Loaded ${filtered.length} App Store app${filtered.length === 1 ? "" : "s"}.`]
    };
  } catch (err) {
    return {
      ok: false,
      apps: [],
      reason: `App Store Connect app list failed: ${err?.message || String(err)}`
    };
  }
}

// 可编辑 = ASC 允许改元数据、可(重新)送审的状态。READY_FOR_REVIEW 是已加入送审草稿但未提交;
// DEVELOPER_REMOVED_FROM_SALE 是已上架后下架的版本,不可编辑。
export const APPLE_EDITABLE_STATES = new Set([
  "PREPARE_FOR_SUBMISSION",
  "READY_FOR_REVIEW",
  "WAITING_FOR_EXPORT_COMPLIANCE",
  "DEVELOPER_REJECTED",
  "REJECTED",
  "METADATA_REJECTED",
  "INVALID_BINARY"
]);

// 已发布/待发布(线上可见或审核通过)的状态;审核中/等待审核不算已发布
export const APPLE_DISTRIBUTABLE_STATES = new Set([
  "READY_FOR_SALE",
  "APPROVED",
  "PROCESSING_FOR_APP_STORE",
  "PENDING_DEVELOPER_RELEASE",
  "PENDING_APPLE_RELEASE",
  "REPLACED_WITH_NEW_VERSION"
]);

export async function listAppleVersions({ appleId, accountId } = {}) {
  const appId = String(appleId || "").trim();
  if (!appId) return { ok: false, reason: "missing App Store app id" };

  const credentials = await readAppleApiCredentials(accountId);
  if (!credentials.ok) return { ok: false, reason: credentials.reason };

  try {
    const token = createAppStoreConnectToken(credentials);
    let url = new URL(`/v1/apps/${appId}/appStoreVersions`, ASC_BASE_URL);
    url.searchParams.set("fields[appStoreVersions]", "platform,versionString,appStoreState,createdDate,releaseType");
    url.searchParams.set("filter[platform]", "IOS");
    url.searchParams.set("limit", "200");

    const rawVersions = [];
    do {
      const res = await ascGet(url.toString(), token);
      rawVersions.push(...(res.data || []));
      url = res.links?.next ? new URL(res.links.next) : null;
    } while (url && rawVersions.length < 1000);

    const versions = rawVersions
      .map((item) => {
        const state = item.attributes?.appStoreState || "";
        return {
          id: item.id,
          versionString: item.attributes?.versionString || "",
          state,
          platform: item.attributes?.platform || "IOS",
          releaseType: item.attributes?.releaseType || "",
          createdDate: item.attributes?.createdDate || "",
          editable: APPLE_EDITABLE_STATES.has(state),
          distributable: APPLE_DISTRIBUTABLE_STATES.has(state),
          source: "app-store-connect"
        };
      })
      .sort((a, b) => {
        const dateDiff = Date.parse(b.createdDate || "") - Date.parse(a.createdDate || "");
        if (Number.isFinite(dateDiff) && dateDiff !== 0) return dateDiff;
        return String(b.versionString).localeCompare(String(a.versionString), undefined, { numeric: true });
      })
      .slice(0, 10);

    return { ok: true, versions };
  } catch (err) {
    return { ok: false, reason: appleError("App Store Connect version list failed", err) };
  }
}


export async function createAppleVersion({
  appleId,
  versionString,
  platform = "IOS",
  copyright,
  releaseType = "MANUAL",
  usesIdfa,
  accountId
} = {}) {
  const appId = String(appleId || "").trim();
  const resolvedVersion = String(versionString || "").trim();
  if (!appId) return { ok: false, reason: "missing App Store app id / selected app" };
  if (!resolvedVersion) return { ok: false, reason: "missing versionString" };

  const credentials = await readAppleApiCredentials(accountId);
  if (!credentials.ok) return { ok: false, reason: credentials.reason };

  try {
    const token = createAppStoreConnectToken(credentials);
    const body = {
      data: {
        type: "appStoreVersions",
        attributes: {
          platform,
          versionString: resolvedVersion,
          releaseType,
          ...(typeof usesIdfa === "boolean" ? { usesIdfa } : {}),
          ...(copyright ? { copyright } : {})
        },
        relationships: {
          app: {
            data: {
              type: "apps",
              id: appId
            }
          }
        }
      }
    };
    const result = await ascPost(`${ASC_BASE_URL}/v1/appStoreVersions`, token, body);
    return {
      ok: true,
      data: {
        id: result.data?.id,
        versionString: result.data?.attributes?.versionString,
        appStoreState: result.data?.attributes?.appStoreState,
        platform: result.data?.attributes?.platform
      },
      logs: [`Created App Store version ${resolvedVersion} for app ${appId}.`]
    };
  } catch (err) {
    return { ok: false, reason: appleError("App Store version creation failed", err) };
  }
}

export async function renameAppleVersion({ appleId, appStoreVersionId, versionString, accountId } = {}) {
  const versionId = String(appStoreVersionId || "").trim();
  const nextVersion = String(versionString || "").trim();
  if (!versionId) return { ok: false, reason: "missing appStoreVersionId" };
  if (!nextVersion) return { ok: false, reason: "missing versionString" };

  const credentials = await readAppleApiCredentials(accountId);
  if (!credentials.ok) return { ok: false, reason: credentials.reason };

  try {
    const token = createAppStoreConnectToken(credentials);
    const res = await ascPatch(`${ASC_BASE_URL}/v1/appStoreVersions/${versionId}`, token, {
      data: {
        type: "appStoreVersions",
        id: versionId,
        attributes: { versionString: nextVersion }
      }
    });
    return {
      ok: true,
      data: {
        id: res?.data?.id || versionId,
        versionString: res?.data?.attributes?.versionString || nextVersion,
        appStoreState: res?.data?.attributes?.appStoreState
      },
      logs: [`Renamed App Store version ${versionId} → ${nextVersion}.`]
    };
  } catch (err) {
    return { ok: false, reason: appleError("App Store version rename failed", err) };
  }
}

