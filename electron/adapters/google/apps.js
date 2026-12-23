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
import { readAabNameCache, writeAabNames } from "./bundles.js";
import { fetchGoogleMetadata } from "./metadata.js";

// credentials:绑定时先验证后保存,直接传刚解析的服务账号,此时保险库里还没有它
export async function listGoogleApps({ manualId, accountId, credentials } = {}) {
  const credential = credentials
    ? { value: credentials }
    : await readSecret("google", "service-account", { accountId }).catch(() => null);
  const serviceAccount = credential?.value || null;
  const projectId = serviceAccount?.project_id || "";
  const clientEmail = serviceAccount?.client_email || "";
  const trimmedManual = manualId?.trim();

  if (!serviceAccount?.client_email || !serviceAccount?.private_key) {
    return { ok: false, apps: [], reason: "missing service-account credential" };
  }

  const google = getGoogleApis();

  const normalizeApp = (app) => {
    const packageName = app.packageName || app.name?.replace(/^apps\//, "") || "";
    return {
      id: packageName,
      name: app.displayName || packageName,
      platform: "Android",
      packageName,
      source: "google-play",
      projectId,
      clientEmail
    };
  };

  let publisher = null;
  try {
    console.info("[google:list-apps] authorizing service account", { hasManualId: Boolean(trimmedManual) });
    const auth = new google.auth.JWT({
      email: serviceAccount.client_email,
      key: serviceAccount.private_key,
      scopes: [
        "https://www.googleapis.com/auth/playdeveloperreporting",
        "https://www.googleapis.com/auth/androidpublisher"
      ]
    });
    await withTimeout(auth.authorize(), 15_000, "Google Play authorization timed out");
    publisher = google.androidpublisher({ version: "v3", auth, timeout: GOOGLE_REQUEST_TIMEOUT_MS, retry: false });

    const reporting = google.playdeveloperreporting({ version: "v1alpha1", auth });
    const apps = [];
    let pageToken;
    do {
      const result = await withTimeout(
        reporting.apps.search({ pageSize: 200, pageToken }),
        20_000,
        "Google Play app search timed out"
      );
      apps.push(...(result.data.apps || []).map(normalizeApp).filter((app) => app.packageName));
      pageToken = result.data.nextPageToken;
    } while (pageToken);

    const filtered = trimmedManual
      ? apps.filter((app) =>
          [app.packageName, app.name].some((value) => value?.toLowerCase().includes(trimmedManual.toLowerCase()))
        )
      : apps;

    let publisherIssue = null;
    try {
      await enrichGoogleAppsWithIcons({
        publisher,
        apps: filtered,
        onPublisherError: (err) => {
          publisherIssue ||= googlePublisherIssue(err);
        }
      });
      if (filtered.length === 0) publisherIssue = await probeGooglePublisherApi(publisher);
    } catch (err) {
      console.warn("[google:list-apps] icon enrichment skipped", { reason: googleErrorMessage(err) });
    }

    return {
      ok: true,
      apps: filtered,
      ...(publisherIssue ? { publisherIssue } : {}),
      logs: [`Loaded ${filtered.length} Google Play app${filtered.length === 1 ? "" : "s"}.`]
    };
  } catch (err) {
    if (trimmedManual) {
      const probed = await fetchGoogleMetadata({
        packageName: trimmedManual,
        defaultLocale: "en",
        accountId,
        credentials: serviceAccount
      });
      if (probed.ok) {
        return {
          ok: true,
          apps: [
            {
              id: trimmedManual,
              name: probed.data.primary?.appName || trimmedManual,
              platform: "Android",
              appIconUrl: probed.data.appIconUrl || probed.data.remoteAssets?.appIconUrl || "",
              packageName: trimmedManual,
              source: "androidpublisher-validation",
              projectId,
              clientEmail
            }
          ],
          logs: ["Validated packageName through Android Publisher metadata API."]
        };
      }
    }

    const message = googleErrorMessage(err);
    if (isGoogleAuthRejected(err)) {
      return { ok: false, apps: [], authFailed: true, reason: `Google service account rejected: ${message}` };
    }
    // 两个 API 常常一起漏开:Reporting 被拒时顺带看 Publisher,别让用户修完一个才发现另一个
    const httpStatus = googleHttpStatus(err);
    const publisherIssue =
      publisher && (httpStatus === 401 || httpStatus === 403) ? await probeGooglePublisherApi(publisher) : null;
    return {
      ok: false,
      apps: [],
      reason: `Google Play app search failed: ${message}`,
      ...(publisherIssue ? { publisherIssue } : {})
    };
  }
}

async function readGoogleAppIcon({ publisher, packageName, onPublisherError, timeoutMs = 8_000 }) {
  // 图标抓取也要串行化：否则它与同包名的 fetchGoogleMetadata 并发开 edit 会互相作废。
  // 用真正的 AbortController 传入底层请求，超时时立刻中止 HTTP 并释放 edit 锁，不再长时间堵住后续操作。
  const releaseEdit = await acquireGoogleEditLock(packageName);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const reqOpts = { signal: controller.signal, timeout: timeoutMs };
  let editId = "";
  try {
    const editRes = await publisher.edits.insert({ packageName }, reqOpts);
    editId = editRes.data.id;
    let listings = [];
    try {
      const listRes = await publisher.edits.listings.list({ packageName, editId }, reqOpts);
      listings = listRes.data.listings || [];
    } catch {
      listings = [];
    }
    const languages = Array.from(
      new Set(
        [
          ...listings.map((listing) => listing?.language).filter(Boolean),
          "en-US"
        ]
      )
    ).slice(0, 4);
    let iconUrl = "";
    for (const language of languages) {
      if (controller.signal.aborted) break;
      try {
        const res = await publisher.edits.images.list(
          {
            packageName,
            editId,
            language,
            imageType: "icon"
          },
          reqOpts
        );
        const images = res?.data?.images || [];
        const first = images.find((image) => typeof image?.url === "string" && image.url.startsWith("http"));
        if (first?.url) {
          iconUrl = first.url;
          break;
        }
      } catch {
        // ignore per-language failures
      }
    }
    return iconUrl;
  } catch (err) {
    if (!controller.signal.aborted) onPublisherError?.(err);
    return "";
  } finally {
    clearTimeout(timer);
    if (editId) {
      await publisher.edits
        .delete({ packageName, editId }, { timeout: 3_000 })
        .catch(() => {});
    }
    releaseEdit();
  }
}

async function enrichGoogleAppsWithIcons({ publisher, apps, onPublisherError }) {
  const targets = apps.filter((app) => app && !app.appIconUrl && app.packageName);
  if (targets.length === 0) return;
  const concurrency = 6;
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, targets.length) }, async () => {
    while (cursor < targets.length) {
      const index = cursor++;
      const target = targets[index];
      let iconUrl = "";
      try {
        iconUrl = await readGoogleAppIcon({
          publisher,
          packageName: target.packageName,
          onPublisherError,
          timeoutMs: 8_000
        });
      } catch {
        iconUrl = "";
      }
      if (!iconUrl) {
        try {
          iconUrl = await fetchPlayStoreIcon(target.packageName);
        } catch {
          iconUrl = "";
        }
      }
      if (iconUrl) target.appIconUrl = iconUrl;
    }
  });
  await Promise.all(workers);
}

async function fetchPlayStoreIcon(packageName) {
  if (!packageName) return "";
  const url = `https://play.google.com/store/apps/details?id=${encodeURIComponent(packageName)}&hl=en`;
  try {
    const res = await fetch(url, {
      headers: {
        "user-agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        "accept-language": "en-US,en;q=0.9"
      },
      redirect: "follow",
      signal: AbortSignal.timeout(8_000)
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return "";
    }
    const html = await res.text();
    return pickPlayStoreIconUrl(html);
  } catch {
    return "";
  }
}

function pickPlayStoreIconUrl(html) {
  if (!html) return "";
  const ogMatch = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
  if (ogMatch?.[1]) return ogMatch[1];
  const itempropMatch = html.match(/<img[^>]+itemprop=["']image["'][^>]+src=["']([^"']+)["']/i);
  if (itempropMatch?.[1]) return itempropMatch[1];
  return "";
}

// edits.commit 不指定行为时默认 CANCEL_IN_REVIEW_AND_SUBMIT（会撤回审核中改动）；
// Releasy 在 commitGoogleEdit 中统一默认使用 ERROR_IF_IN_REVIEW，保护已有审核不被静默打断。

const TRACK_ORDER = ["production", "beta", "alpha", "internal"];

function googleStateFromTrack(trackId, releaseStatus) {
  if (trackId === "production") {
    if (releaseStatus === "completed") return "LIVE";
    if (releaseStatus === "inProgress") return "IN_ROLLOUT";
    if (releaseStatus === "halted") return "HALTED";
    return "DRAFT";
  }
  if (trackId === "beta") return "OPEN_TESTING";
  if (trackId === "alpha") return "CLOSED_TESTING";
  if (trackId === "internal") return "INTERNAL_TESTING";
  return (releaseStatus || "DRAFT").toUpperCase();
}


/**
 * 从 Play release 名提取人类可读的版本名:
 * "30209 (3.2.9)" → "3.2.9";"3.2.9 (30209)" → "3.2.9";纯 code("30209")原样;自定义名原样。
 * versionCode 另有 versionCodes 字段承载,展示层避免重复拼接。
 */
export function googleMarketingVersion(name, versionCodes = []) {
  const raw = String(name || "").trim();
  const codeFirst = raw.match(/^(\d+)\s*\((.+)\)$/);
  if (codeFirst && codeFirst[2] && (versionCodes.length === 0 || versionCodes.map(String).includes(codeFirst[1]))) {
    return codeFirst[2].trim();
  }
  const nameFirst = raw.match(/^(.+?)\s*\((\d+)\)$/);
  if (nameFirst && nameFirst[1]) return nameFirst[1].trim();
  return raw || versionCodes.join(",");
}

export async function listGoogleVersions({ packageName, accountId } = {}) {
  const credential = await readSecret("google", "service-account", { accountId }).catch(() => null);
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
    // 读失败要报错:曾吞成空列表,渲染层随即把已显示的版本清空、选中重置,
    // 抵消了它「失败保留旧列表」的设计。只有 404(还没有任何轨道)才是真的空。
    let tracksRes;
    try {
      tracksRes = await withGoogleRetry("tracks.list", () =>
        publisher.edits.tracks.list({ packageName: resolvedPackageName, editId })
      );
    } catch (err) {
      const status = err?.code || err?.response?.status;
      if (status !== 404) {
        await publisher.edits.delete({ packageName: resolvedPackageName, editId }).catch(() => {});
        throw err;
      }
      tracksRes = { data: { tracks: [] } };
    }
    try {
      await publisher.edits.delete({ packageName: resolvedPackageName, editId });
    } catch {
      // ignore
    }

    const tracks = tracksRes?.data?.tracks || [];
    const prodTrack = tracks.find((item) => item?.track === "production");
    const hasCandidateLiveRelease = (prodTrack?.releases || []).some(
      (rel) => rel?.status === "completed" || rel?.status === "inProgress"
    );
    const [persisted, serving] = await Promise.all([
      readGoogleReleaseState(resolvedPackageName),
      hasCandidateLiveRelease
        ? probeGoogleServingState(google, auth, resolvedPackageName)
        : Promise.resolve(null)
    ]);
    if (
      serving &&
      serving.servingProductionCodes.size > 0 &&
      persisted.submittedCodes.some((code) => serving.servingProductionCodes.has(code))
    ) {
      await writeGoogleReleaseState(resolvedPackageName, (prev) => ({
        ...prev,
        submittedCodes: prev.submittedCodes.filter((code) => !serving.servingProductionCodes.has(code))
      }));
    }

    const versions = [];
    for (const track of tracks) {
      if (track.track !== "production") continue;
      for (const release of track.releases || []) {
        const versionString = googleMarketingVersion(release.name, release.versionCodes || []);
        if (!versionString) continue;
        let state = googleStateFromTrack(track.track, release.status);
        if (
          (state === "LIVE" || state === "IN_ROLLOUT") &&
          !isProductionReleaseServing(release.versionCodes, serving, persisted)
        ) {
          const isSubmittedInReview =
            !persisted.notSentForReview &&
            (release.versionCodes || []).some((code) => persisted.submittedSet.has(String(code)));
          state = isSubmittedInReview ? "IN_REVIEW" : "NOT_SENT_FOR_REVIEW";
        }
        const distributable = ["LIVE", "IN_ROLLOUT", "OPEN_TESTING", "CLOSED_TESTING", "INTERNAL_TESTING"].includes(state);
        // 暂停(HALTED)与审核中(IN_REVIEW)均锁定只读；尚未送审(NOT_SENT_FOR_REVIEW)与草稿(DRAFT)保持可编辑
        const editable = !distributable && state !== "HALTED" && state !== "IN_REVIEW";
        versions.push({
          id: `${track.track}:${(release.versionCodes || []).join("-") || versionString}`,
          versionString,
          state,
          platform: "Android",
          track: track.track,
          versionCodes: release.versionCodes || [],
          userFraction: release.userFraction || 0,
          releaseNotes: release.releaseNotes || [],
          editable,
          distributable,
          source: "google-play"
        });
      }
    }

    versions.sort((a, b) => {
      const aIdx = TRACK_ORDER.indexOf(a.track || "");
      const bIdx = TRACK_ORDER.indexOf(b.track || "");
      if (aIdx !== bIdx) return aIdx - bIdx;
      return String(b.versionString).localeCompare(String(a.versionString), undefined, { numeric: true });
    });

    return { ok: true, versions };
  } catch (err) {
    const message =
      err?.errors?.[0]?.message ||
      err?.response?.data?.error?.message ||
      err?.message ||
      String(err);
    return { ok: false, reason: `Google Play version list failed: ${message}` };
  } finally {
    releaseEdit();
  }
}

/**
 * 列出 app 已上传的 App Bundle（最新 N 个，按 versionCode 倒序）。与 AS 的构建列表对应。
 * bundles.list 只返回 versionCode/sha256（无版本名/日期），交叉 tracks 的 release.name 尽量补版本名。
 * 顺带回传 isFirstSubmission（全轨道无已发布 release = draft app 首发，须去 Console 送审）。
 * @returns {Promise<{ ok:boolean, bundles?:{versionCode:number,name?:string}[], isFirstSubmission?:boolean, reason?:string }>}
 */
export async function listGoogleBundles({ packageName, accountId, limit = 3 } = {}) {
  const credential = await readSecret("google", "service-account", { accountId }).catch(() => null);
  const serviceAccount = credential?.value || null;
  const resolvedPackageName = (packageName || "").trim();
  if (!serviceAccount?.client_email || !serviceAccount?.private_key) {
    return { ok: false, reason: "missing service-account credential", bundles: [] };
  }
  if (!resolvedPackageName) {
    return { ok: false, reason: "missing packageName / selected app", bundles: [] };
  }
  const google = getGoogleApis();

  const releaseEdit = await acquireGoogleEditLock(resolvedPackageName);
  try {
    const auth = await authorizeGooglePublisher(google, serviceAccount);
    const publisher = google.androidpublisher({ version: "v3", auth, timeout: GOOGLE_REQUEST_TIMEOUT_MS, retry: false });
    const insertRes = await withGoogleRetry("edits.insert", () =>
      publisher.edits.insert({ packageName: resolvedPackageName })
    );
    const editId = insertRes.data.id;

    // 读失败直接报错:曾吞成空,轨道读失败会被判成「从未发布(首发)」,把已上线应用的提交按钮禁掉
    let bundlesRes;
    let tracksRes;
    try {
      bundlesRes = await withGoogleRetry("bundles.list", () =>
        publisher.edits.bundles.list({ packageName: resolvedPackageName, editId })
      );
      // 交叉 tracks 拿版本名（仅已挂 release 的 versionCode 有名字）；全新应用 404 视作空轨道
      tracksRes = await withGoogleRetry("tracks.list", () =>
        publisher.edits.tracks.list({ packageName: resolvedPackageName, editId })
      ).catch((err) => {
        const status = err?.code || err?.response?.status;
        if (status === 404) return { data: { tracks: [] } };
        throw err;
      });
    } catch (err) {
      await publisher.edits.delete({ packageName: resolvedPackageName, editId }).catch(() => {});
      throw err;
    }
    const nameByCode = new Map();
    // 首发判定：仅非 internal 轨（production / beta / alpha / closed）有「非 draft 且带 versionCode」的 release，
    // 才算已正式发布；仅发过 internal 测试轨的仍是 draft app，不能经 API 提审。
    let hasPublishedRelease = false;
    for (const track of tracksRes?.data?.tracks || []) {
      const isReviewedTrack = track?.track !== "internal";
      for (const release of track.releases || []) {
        if (isReviewedTrack && release.status && release.status !== "draft" && (release.versionCodes?.length || 0) > 0) {
          hasPublishedRelease = true;
        }
        const nm = googleMarketingVersion(release.name, release.versionCodes || []);
        for (const code of release.versionCodes || []) {
          if (nm && !nameByCode.has(String(code))) nameByCode.set(String(code), nm);
        }
      }
    }
    const isFirstSubmission = !hasPublishedRelease;
    // 读完即弃（read-only edit）
    await publisher.edits.delete({ packageName: resolvedPackageName, editId }).catch(() => {});

    // 版本名优先级:本地映射(经本客户端上传时从 manifest 解析,权威) → release 反推 → 无(前端显示 —)
    const localNames = await readAabNameCache(resolvedPackageName).catch(() => ({}));
    const bundles = (bundlesRes?.data?.bundles || [])
      .map((b) => ({ versionCode: Number(b.versionCode) }))
      .filter((b) => Number.isFinite(b.versionCode))
      .sort((a, b) => b.versionCode - a.versionCode)
      .slice(0, Math.max(1, limit))
      .map((b) => {
        const code = String(b.versionCode);
        const nm = localNames[code] || nameByCode.get(code);
        return nm && String(nm) !== code ? { ...b, name: String(nm) } : b;
      });
    // 反哺:release 反推到而本地映射缺的名字顺手记下——release 被替换后旧 code 名字不再丢失
    const capture = {};
    for (const [code, nm] of nameByCode) {
      if (nm && !localNames[code] && String(nm) !== code) capture[code] = nm;
    }
    await writeAabNames(resolvedPackageName, capture).catch(() => {});
    return { ok: true, bundles, isFirstSubmission };
  } catch (err) {
    const message =
      err?.errors?.[0]?.message || err?.response?.data?.error?.message || err?.message || String(err);
    return { ok: false, reason: `Google Play bundle list failed: ${message}`, bundles: [] };
  } finally {
    releaseEdit();
  }
}

