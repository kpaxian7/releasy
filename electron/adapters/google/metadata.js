import { readSecret } from "../../services/vault.js";
import {
  GOOGLE_BUNDLE_UPLOAD_TIMEOUT_MS,
  GOOGLE_CHANGES_IN_REVIEW,
  GOOGLE_IMAGE_DOWNLOAD_TIMEOUT_MS,
  GOOGLE_IMAGE_UPLOAD_TIMEOUT_MS,
  GOOGLE_REQUEST_TIMEOUT_MS,
  PLAY_SUPPORTED_LANGS,
  TRACK_MAP,
  acquireGoogleEditLock,
  authorizeGooglePublisher,
  buildLocalizedReleaseNotes,
  commitGoogleEdit,
  fileExists,
  fromPlayLanguage,
  googleErrorMessage,
  googleHttpStatus,
  googlePublisherIssue,
  getGoogleApis,
  invalidateGoogleServingCache,
  isChangesNotSentForReviewRequired,
  isGoogleAuthRejected,
  isGoogleChangesInReviewError,
  isPreSendGoogleError,
  isProductionReleaseServing,
  isTransientGoogleError,
  pickPrimaryListing,
  pickTrackRelease,
  preparedFallback,
  probeGooglePublisherApi,
  probeGoogleServingState,
  readGoogleReleaseState,
  sameVersionCodes,
  sleep,
  toPlayLanguage,
  withGoogleRetry,
  withTimeout,
  writeGoogleReleaseState
} from "./client.js";

async function readGoogleReleaseNotes({ publisher, packageName, editId, track, versionCodes, defaultLocale, logs }) {
  // 轨道读失败要报错(由调用方转为拉取失败):吞成空说明会成为同步基线,看起来像版本说明被清空
  let tracks = [];
  try {
    const tracksRes = await withGoogleRetry("tracks.list", () => publisher.edits.tracks.list({ packageName, editId }));
    tracks = tracksRes?.data?.tracks || [];
  } catch (err) {
    const status = err?.code || err?.response?.status;
    if (status !== 404) throw err;
  }
  const { release } = pickTrackRelease(tracks, track, versionCodes);
  const notes = release?.releaseNotes || [];
  if (!notes.length) return { primary: "", translations: {} };

  const defaultLocalCode = fromPlayLanguage(toPlayLanguage(defaultLocale || "en"));
  const byLocale = {};
  for (const note of notes) {
    if (!note?.language) continue;
    byLocale[fromPlayLanguage(note.language)] = note.text || "";
  }
  logs.push(`Read Google Play release notes from ${track || "production"}.`);
  // 主语言只取主语言自己的说明:曾退到「第一个语言」,下次同步会把它写到主语言下
  return {
    primary: byLocale[defaultLocalCode] || "",
    translations: byLocale
  };
}

/**
 * @returns {Promise<{ updated: boolean, skippedReason?: string }>} 是否实际写入了 release notes;
 * 有说明要写却没写成时给出 skippedReason,由调用方报告为部分成功(曾只写日志,界面显示同步成功)。
 */
async function updateGoogleReleaseNotes({ publisher, packageName, editId, track, versionCodes, metadata, logs }) {
  // 含翻译:同步「更新内容」要把所有已填语言的版本说明都推上去,而不是只推主语言
  // (此前误用 includeTranslations:false,导致 GP 上只有主语言、其余语言版本说明为空)。
  const releaseNotes = buildLocalizedReleaseNotes(metadata, metadata?.defaultLocale);
  if (!releaseNotes.length) return { updated: false };
  if (!track) {
    logs.push("Skipped Google Play release notes update: no selected track.");
    return { updated: false, skippedReason: "release notes not synced: no release selected" };
  }
  const tracksRes = await withGoogleRetry("tracks.list", () => publisher.edits.tracks.list({ packageName, editId }));
  const tracks = tracksRes?.data?.tracks || [];
  const selectedTrack = tracks.find((item) => item.track === track);
  const releases = selectedTrack?.releases || [];

  // 选定要写说明的 release:
  //  - 有 versionCode(已上传 AAB)→ 精确匹配该构建的 release;
  //  - 无 AAB → 写到草稿 release(status==="draft");绝不碰已上架(completed)的 release,
  //    避免把新版本说明误写到线上版本(这正是此前没 versionCode 就一刀切跳过的顾虑,
  //    现改为精确锁定草稿——GP API 本就支持给草稿 release 写版本说明,无需 AAB)。
  let release = null;
  if (Array.isArray(versionCodes) && versionCodes.length > 0) {
    release = releases.find((item) => sameVersionCodes(item.versionCodes || [], versionCodes)) || null;
  } else {
    const drafts = releases.filter((item) => item.status === "draft");
    release = drafts.find((item) => !(item.versionCodes || []).length) || drafts[0] || null;
  }
  if (!selectedTrack || !release) {
    logs.push(`Skipped Google Play release notes update: no matching/draft release on track "${track}".`);
    return {
      updated: false,
      skippedReason: `release notes not synced: no matching release on track "${track}" (refresh the release list)`
    };
  }

  const nextReleases = (selectedTrack.releases || []).map((item) =>
    item === release || sameVersionCodes(item.versionCodes || [], release.versionCodes || [])
      ? { ...item, releaseNotes }
      : item
  );
  await publisher.edits.tracks.update({
    packageName,
    editId,
    track: selectedTrack.track,
    requestBody: { ...selectedTrack, releases: nextReleases }
  });
  logs.push(
    `Updated release notes on Google Play track "${selectedTrack.track}" (${releaseNotes.length} locale(s): ${releaseNotes
      .map((note) => note.language)
      .join(", ")}).`
  );
  return { updated: true };
}

const PLAY_IMAGE_TYPES = [
  { type: "icon", label: "icon" },
  { type: "phoneScreenshots", label: "phone" },
  { type: "sevenInchScreenshots", label: "tablet7" },
  { type: "tenInchScreenshots", label: "tablet10" },
  // 预览大图（Feature Graphic 1024×500）：商店页头图，上传/读取与截图同管道
  { type: "featureGraphic", label: "feature" }
];

async function listPlayImageGroup({ publisher, packageName, editId, language, imageType, logs }) {
  try {
    const res = await publisher.edits.images.list({
      packageName,
      editId,
      language,
      imageType
    });
    const images = res?.data?.images || [];
    return images
      .map((image, index) => {
        const url = image?.url || image?.sha1 || "";
        if (!url || !url.startsWith("http")) return null;
        return {
          url,
          id: image?.id || "",
          fileName: `${imageType}-${language}-${String(index + 1).padStart(2, "0")}.png`,
          label: imageType,
          // 归一为应用内部码（如 ja-JP→ja），与元数据语言集、画廊展示语言过滤对齐
          locale: fromPlayLanguage(language)
        };
      })
      .filter(Boolean);
  } catch (err) {
    logs.push(
      `images.list ${imageType}/${language} skipped: ${err?.message || err?.errors?.[0]?.message || String(err)}.`
    );
    return [];
  }
}

export async function fetchGoogleMetadata({ packageName, defaultLocale, track, versionCodes, accountId, credentials } = {}) {
  const credential = credentials
    ? { value: credentials }
    : await readSecret("google", "service-account", { accountId }).catch(() => null);
  const serviceAccount = credential?.value || null;
  const resolvedPackageName = (packageName || "").trim();

  if (!serviceAccount?.client_email || !serviceAccount?.private_key) {
    return { ok: false, reason: "missing service-account credential" };
  }
  if (!resolvedPackageName) {
    return { ok: false, reason: "missing packageName / selected app" };
  }

  const google = getGoogleApis();

  const releaseEdit = await acquireGoogleEditLock(resolvedPackageName);
  try {
    const auth = await authorizeGooglePublisher(google, serviceAccount);
    const publisher = google.androidpublisher({ version: "v3", auth, timeout: GOOGLE_REQUEST_TIMEOUT_MS, retry: false });

    const insertRes = await publisher.edits.insert({ packageName: resolvedPackageName });
    const editId = insertRes.data.id;
    const logs = [`Opened read-only edit ${editId} for ${resolvedPackageName}.`];

    // listing / 商店详情读失败要整体报错:曾吞成空,空内容成为同步基线后,
    // 用户改一个联系方式就会把其它联系方式在 Play 上清空,listing 也会被当成「新语言」整体覆盖
    let listings = [];
    let details = null;
    try {
      const listRes = await withGoogleRetry("listings.list", () =>
        publisher.edits.listings.list({ packageName: resolvedPackageName, editId })
      );
      listings = listRes.data.listings || [];
      const detailsRes = await withGoogleRetry("details.get", () =>
        publisher.edits.details.get({ packageName: resolvedPackageName, editId })
      );
      details = detailsRes.data || null;
    } catch (err) {
      await publisher.edits.delete({ packageName: resolvedPackageName, editId }).catch(() => {});
      throw err;
    }

    const primary = pickPrimaryListing(listings, defaultLocale, details?.defaultLanguage);
    const primaryLocalCode = primary ? fromPlayLanguage(primary.language) : defaultLocale;

    let releaseNotes;
    try {
      releaseNotes = await readGoogleReleaseNotes({
        publisher,
        packageName: resolvedPackageName,
        editId,
        track,
        versionCodes,
        defaultLocale: primaryLocalCode,
        logs
      });
    } catch (err) {
      await publisher.edits.delete({ packageName: resolvedPackageName, editId }).catch(() => {});
      throw err;
    }

    // 全部语言 × 全部图片类型(含 10 寸平板与预览大图):曾限 4 个语言、16 张,
    // 其余语言显示为空、预览大图常年读不到,排序时还会因列表不全被拒
    const assetLanguages = Array.from(
      new Set(
        [
          primary?.language || toPlayLanguage(defaultLocale || "en"),
          ...(listings || []).map((listing) => listing?.language).filter(Boolean)
        ]
      )
    );
    const jobs = [];
    for (const language of assetLanguages) {
      for (const group of PLAY_IMAGE_TYPES) {
        if (group.type === "icon" && language !== assetLanguages[0]) continue;
        jobs.push({ language, imageType: group.type });
      }
    }
    const jobResults = new Array(jobs.length);
    let nextJob = 0;
    await Promise.all(
      Array.from({ length: Math.min(4, jobs.length) }, async () => {
        while (nextJob < jobs.length) {
          const index = nextJob++;
          jobResults[index] = await listPlayImageGroup({
            publisher,
            packageName: resolvedPackageName,
            editId,
            language: jobs[index].language,
            imageType: jobs[index].imageType,
            logs
          });
        }
      })
    );
    let remoteAppIconUrl = "";
    const remoteScreenshots = [];
    jobs.forEach((job, index) => {
      const images = jobResults[index] || [];
      if (job.imageType === "icon") {
        if (!remoteAppIconUrl && images[0]?.url) remoteAppIconUrl = images[0].url;
      } else {
        remoteScreenshots.push(...images);
      }
    });
    if (remoteAppIconUrl) logs.push("Read Google Play app icon asset URL.");
    if (remoteScreenshots.length) {
      logs.push(`Collected ${remoteScreenshots.length} Google Play screenshot asset URL(s).`);
    }

    try {
      await publisher.edits.delete({ packageName: resolvedPackageName, editId });
      logs.push(`Discarded read-only edit ${editId}.`);
    } catch {
      // edits expire automatically; ignore cleanup errors
    }

    const translations = {};
    for (const listing of listings) {
      if (!listing?.language) continue;
      if (primary && listing.language === primary.language) continue;
      const localCode = fromPlayLanguage(listing.language);
      translations[localCode] = {
        appName: listing.title || "",
        subtitle: listing.shortDescription || "",
        description: listing.fullDescription || "",
        releaseNotes: releaseNotes.translations?.[localCode] || ""
      };
    }

    if (primaryLocalCode && releaseNotes.translations?.[primaryLocalCode]) {
      delete translations[primaryLocalCode];
    }

    return {
      ok: true,
      logs,
      data: {
        defaultLocale: primary ? fromPlayLanguage(primary.language) : defaultLocale,
        googleDefaultLanguage: details?.defaultLanguage ? fromPlayLanguage(details.defaultLanguage) : "",
        // 应用级商店详情(走 edits.details,非按语言 listing)——回读以便往返与差异对比。
        contactEmail: details?.contactEmail || "",
        contactPhone: details?.contactPhone || "",
        contactWebsite: details?.contactWebsite || "",
        privacyUrl: "",
        appIconUrl: remoteAppIconUrl || "",
        primary: primary
          ? {
              appName: primary.title || "",
              subtitle: primary.shortDescription || "",
              description: primary.fullDescription || "",
              releaseNotes: releaseNotes.primary || ""
            }
          : null,
        translations,
        availableLanguages: listings.map((item) => fromPlayLanguage(item.language)),
        remoteAssets: {
          appIconUrl: remoteAppIconUrl || "",
          appPreviews: [],
          screenshots: remoteScreenshots
        }
      }
    };
  } catch (err) {
    const message =
      err?.errors?.[0]?.message ||
      err?.response?.data?.error?.message ||
      err?.message ||
      String(err);
    return { ok: false, reason: `Google Play API call failed: ${message}` };
  } finally {
    releaseEdit();
  }
}


// section: "basic" 只同步 listing(名称/简短/完整描述),"releaseNotes" 只同步版本说明;不传则全量
export async function pushGoogleMetadata({ packageName, metadata, track, versionCodes, accountId, section } = {}) {
  const credential = await readSecret("google", "service-account", { accountId }).catch(() => null);
  const serviceAccount = credential?.value || null;
  const resolvedPackageName = (packageName || "").trim();

  if (!serviceAccount?.client_email || !serviceAccount?.private_key) {
    return { ok: false, reason: "missing service-account credential" };
  }
  if (!resolvedPackageName) {
    return { ok: false, reason: "missing packageName / selected app" };
  }
  if (!metadata) {
    return { ok: false, reason: "no metadata payload to push" };
  }

  const google = getGoogleApis();

  const logs = [];
  const releaseEdit = await acquireGoogleEditLock(resolvedPackageName);
  let publisher = null;
  let editId = null;
  try {
    const auth = await authorizeGooglePublisher(google, serviceAccount);
    logs.push(`Authorized as ${serviceAccount.client_email}.`);

    publisher = google.androidpublisher({ version: "v3", auth, timeout: GOOGLE_REQUEST_TIMEOUT_MS, retry: false });
    const insertRes = await publisher.edits.insert({ packageName: resolvedPackageName });
    editId = insertRes.data.id;
    logs.push(`Opened edit ${editId}.`);

    const primaryLocalCode = metadata.defaultLocale || "en";
    const primaryLanguage = toPlayLanguage(primaryLocalCode);

    // 先列出已存在的语言列表：patch 只能改已存在的 listing，新语言要用 update 创建。
    // 同时缓存每个语言的现有内容,供"差异跳过"——未改的语言不重传。
    const existingListingLangs = new Set();
    const existingListings = new Map();
    if (section !== "releaseNotes") {
      try {
        const listRes = await publisher.edits.listings.list({ packageName: resolvedPackageName, editId });
        for (const item of listRes.data.listings || []) {
          if (item?.language) {
            existingListingLangs.add(item.language);
            existingListings.set(item.language, item);
          }
        }
      } catch (err) {
        // 读不到现有 listing 时不能继续:所有语言都会被当成「新语言」用 update 整体覆盖
        // (清掉宣传视频等未发送的字段),且跳过差异比对
        await publisher.edits.delete({ packageName: resolvedPackageName, editId }).catch(() => {});
        throw err;
      }
    }

    const listingTasks = [];
    const listingFailures = [];
    const queueListingWrite = (language, payload, label) => {
      // GP 不支持该语言码 → 跳过（不发请求，避免「language not currently supported」噪声/失败）。
      // 线上已存在的 listing 语言一定受支持(映射表之外的如 zh-HK/en-IN 也算),不能跳过
      if (!PLAY_SUPPORTED_LANGS.has(language) && !existingListingLangs.has(language)) {
        logs.push(`Listing ${label} (${language}) skipped: not a Google Play store-listing language.`);
        return;
      }
      const requestBody = {
        language,
        ...(payload.title !== undefined ? { title: payload.title } : {}),
        ...(payload.shortDescription !== undefined ? { shortDescription: payload.shortDescription } : {}),
        ...(payload.fullDescription !== undefined ? { fullDescription: payload.fullDescription } : {})
      };
      if (Object.keys(requestBody).length === 1) return;
      // 已存在 → patch（部分更新，保留 video 等未传字段）；不存在 → update（创建该语言 listing）。
      const exists = existingListingLangs.has(language);
      // 差异跳过:已存在且本次要写的字段与远端逐一相同 → 不发请求(避免无谓的全量重传)。
      if (exists) {
        const remote = existingListings.get(language) || {};
        const changed = ["title", "shortDescription", "fullDescription"].some(
          (key) => requestBody[key] !== undefined && (remote[key] || "") !== requestBody[key]
        );
        if (!changed) {
          logs.push(`Listing ${label} (${language}) unchanged; skipped.`);
          return;
        }
      }
      listingTasks.push(async () => {
        try {
          await withGoogleRetry(
            `listings.${exists ? "patch" : "update"}(${language})`,
            () =>
              exists
                ? publisher.edits.listings.patch({ packageName: resolvedPackageName, editId, language, requestBody })
                : publisher.edits.listings.update({ packageName: resolvedPackageName, editId, language, requestBody }),
            { logs }
          );
          logs.push(`${exists ? "Updated" : "Created"} listing ${label} (${language}).`);
        } catch (err) {
          const reason = googleErrorMessage(err);
          logs.push(`Listing ${label} (${language}) ${exists ? "patch" : "create"} skipped: ${reason}.`);
          listingFailures.push(`${language}: ${reason}`);
        }
      });
    };

    const buildListingPayload = (locale) => ({
      title: typeof locale?.appName === "string" && locale.appName.trim() ? locale.appName.trim().slice(0, 50) : undefined,
      shortDescription:
        typeof locale?.subtitle === "string" && locale.subtitle.trim()
          ? locale.subtitle.trim().slice(0, 80)
          : undefined,
      fullDescription:
        typeof locale?.description === "string" && locale.description.trim()
          ? locale.description.trim().slice(0, 4000)
          : undefined
    });

    if (section !== "releaseNotes") {
      const seenLanguages = new Set([primaryLanguage]);
      if (metadata.primary) {
        queueListingWrite(primaryLanguage, buildListingPayload(metadata.primary), "primary");
      }

      if (metadata.translations && typeof metadata.translations === "object") {
        for (const [localCode, localeData] of Object.entries(metadata.translations)) {
          if (!localeData || localCode === primaryLocalCode) continue;
          const language = toPlayLanguage(localCode);
          if (seenLanguages.has(language)) continue;
          seenLanguages.add(language);
          queueListingWrite(language, buildListingPayload(localeData), localCode);
        }
      }

      // 同一 edit 内串行写入各语言，避免 20+ 并发请求撞 Play 并发 edit 409/429
      for (const task of listingTasks) {
        await task();
      }
    }

    // 应用级商店详情(联系邮箱/电话/网站)走 edits.details,而非按语言 listing。
    // 用 patch 做部分更新,避免清掉 defaultLanguage 等未改字段;先读远端详情,逐项比对(含清空)。
    let detailsUpdated = false;
    let detailsFailReason = "";
    if (section !== "releaseNotes") {
      const hasContactKeys =
        typeof metadata.contactEmail === "string" ||
        typeof metadata.contactPhone === "string" ||
        typeof metadata.contactWebsite === "string";
      const trimStr = (value) => (typeof value === "string" ? value.trim() : "");
      const desired = {
        contactEmail: trimStr(metadata.contactEmail),
        contactPhone: trimStr(metadata.contactPhone),
        contactWebsite: trimStr(metadata.contactWebsite)
      };
      if (hasContactKeys) {
        let remote = null;
        try {
          const cur = await withGoogleRetry(
            "details.get",
            () => publisher.edits.details.get({ packageName: resolvedPackageName, editId }),
            { logs }
          );
          remote = cur.data || {};
        } catch (err) {
          const reason = googleErrorMessage(err);
          detailsFailReason = `联系信息读取失败：${reason}`;
          logs.push(`details.get failed: ${reason}.`);
        }
        if (remote) {
          const patch = {};
          for (const key of ["contactEmail", "contactPhone", "contactWebsite"]) {
            if (typeof metadata[key] !== "string") continue;
            if (desired[key] !== trimStr(remote[key])) {
              patch[key] = desired[key];
            }
          }
          const changedKeys = Object.keys(patch);
          if (changedKeys.length) {
            try {
              await withGoogleRetry(
                "details.patch",
                () =>
                  publisher.edits.details.patch({
                    packageName: resolvedPackageName,
                    editId,
                    requestBody: patch
                  }),
                { logs }
              );
              detailsUpdated = true;
              logs.push(`Updated app details (${changedKeys.join(", ")}).`);
            } catch (err) {
              // GP 拒绝（如电话非 E.164 格式）：不再静默吞掉，记下原因并向上 surface 为部分失败。
              const reason = googleErrorMessage(err);
              detailsFailReason = changedKeys.includes("contactPhone")
                ? `联系电话同步失败：${reason}（需完整有效的 E.164 号码：+国家码+完整本地号，如中国 +8613800138000、美国 +12025550123；只加国家码但位数不足同样会被判无效）`
                : `联系信息（${changedKeys.join(", ")}）同步失败：${reason}`;
              logs.push(`details.patch (${changedKeys.join(", ")}) failed: ${reason}.`);
            }
          } else {
            logs.push("App details (contact info) unchanged; skipped.");
          }
        }
      }
    }

    const notesResult =
      section === "basic"
        ? { updated: false }
        : await updateGoogleReleaseNotes({
            publisher,
            packageName: resolvedPackageName,
            editId,
            track,
            versionCodes,
            metadata,
            logs
          });
    const notesUpdated = notesResult.updated;

    // 任何一项没写成都按部分成功上报(listing 被拒/说明没找到 release/联系信息被拒),
    // 界面不能显示「已同步」并推进基线
    const failureReasons = [
      ...(listingFailures.length ? [`listing update failed (${listingFailures.join("; ")})`] : []),
      ...(notesResult.skippedReason ? [notesResult.skippedReason] : []),
      ...(detailsFailReason ? [detailsFailReason] : [])
    ];
    const succeededListingWrites = listingTasks.length - listingFailures.length;

    // 分区同步可能整个 edit 都没改动（如本区内容与线上一致）；提交空 edit 会报错,直接丢弃。
    if (succeededListingWrites <= 0 && !notesUpdated && !detailsUpdated) {
      await publisher.edits.delete({ packageName: resolvedPackageName, editId }).catch(() => {});
      logs.push("Nothing to sync in this section; edit discarded.");
      return failureReasons.length
        ? { ok: true, partial: true, reason: failureReasons.join(" | "), logs }
        : { ok: true, logs };
    }

    const commitRes = await commitGoogleEdit(publisher, { packageName: resolvedPackageName, editId });
    logs.push(`Committed edit ${commitRes.data.id || editId}.`);

    if (failureReasons.length) {
      return { ok: true, partial: true, reason: failureReasons.join(" | "), logs };
    }
    return { ok: true, logs };
  } catch (err) {
    // 未提交的 edit 一并丢弃(重复 delete 无害)
    if (publisher && editId) {
      await publisher.edits.delete({ packageName: resolvedPackageName, editId }).catch(() => {});
    }
    const message =
      err?.errors?.[0]?.message ||
      err?.response?.data?.error?.message ||
      err?.message ||
      String(err);
    return { ok: false, reason: `Google Play API call failed: ${message}`, logs };
  } finally {
    releaseEdit();
  }
}

