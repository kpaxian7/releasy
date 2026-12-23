import fs from "node:fs/promises";
import path from "node:path";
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
import {
  findUploadedBundleByHash,
  isGoogleAbortError,
  readAabVersions,
  writeAabNames
} from "./bundles.js";
import { googleMarketingVersion } from "./apps.js";

export async function publishGoogle({
  artifactPath,
  fileName,
  track,
  rollout,
  packageName,
  versionString,
  accountId,
  // 拖入时已上传的 bundle versionCode：传入则发布时跳过重传，直接挂轨道。
  versionCode: uploadedVersionCode,
  // 手动发布：true → release 建为 draft（不上线，之后在 Console 手动发布）。
  manualRelease,
  metadata
}) {
  const credential = await readSecret("google", "service-account", { accountId }).catch(() => null);
  const serviceAccount = credential?.value || null;
  const resolvedPackageName = (packageName || "").trim();
  const aabExists = await fileExists(artifactPath);

  if (!serviceAccount?.client_email || !serviceAccount?.private_key) {
    return preparedFallback({
      artifactPath,
      fileName,
      track,
      reason: "missing service-account credential"
    });
  }
  if (!resolvedPackageName) {
    return preparedFallback({
      artifactPath,
      fileName,
      track,
      reason: "missing packageName / selected app"
    });
  }
  // 已有上传好的 versionCode 时无需本地文件（直接用它建 release）；否则才要求 AAB 在盘上。
  if (!uploadedVersionCode && (!artifactPath || !aabExists)) {
    return preparedFallback({
      artifactPath,
      fileName,
      track,
      reason: artifactPath ? "artifact file not found on disk" : "no artifact selected"
    });
  }

  const google = getGoogleApis();
  const logs = [];
  const trackId = TRACK_MAP[track] || track || "production";

  // 内存传入的当前应用元数据说明作为兜底（优先级低于远端草稿 release 上已同步的说明，且绝不跨应用串读）
  let releaseNotesPayload = [];
  if (metadata && typeof metadata === "object") {
    releaseNotesPayload = buildLocalizedReleaseNotes(metadata, metadata.defaultLocale);
    if (releaseNotesPayload.length > 0) {
      logs.push(`In-memory release notes available for ${releaseNotesPayload.length} locale(s).`);
    }
  }

  const releaseEdit = await acquireGoogleEditLock(resolvedPackageName);
  // 提到 try 外，便于 catch 里清理未提交的 edit（commit 成功会在 try 内 return，不进 catch）。
  let publisher = null;
  let editId = null;
  try {
    const auth = await authorizeGooglePublisher(google, serviceAccount);
    logs.push(`Authorized as ${serviceAccount.client_email}.`);

    publisher = google.androidpublisher({ version: "v3", auth, timeout: GOOGLE_REQUEST_TIMEOUT_MS, retry: false });

    const insertRes = await withGoogleRetry(
      "edits.insert",
      () => publisher.edits.insert({ packageName: resolvedPackageName }),
      { logs }
    );
    editId = insertRes.data.id;
    logs.push(`Opened edit ${editId} for ${resolvedPackageName}.`);

    let versionCode = uploadedVersionCode;
    if (versionCode) {
      // 拖入时已上传过 → 直接复用，不再重传。
      logs.push(`Reusing uploaded bundle versionCode=${versionCode}.`);
    } else {
      const uploadRes = await withGoogleRetry(
        "bundles.upload",
        async () => {
          // 重试时必须重建读流（用过的流已耗尽，不能复用）。
          const aabStream = (await import("node:fs")).createReadStream(artifactPath);
          return publisher.edits.bundles.upload(
            {
              packageName: resolvedPackageName,
              editId,
              media: { mimeType: "application/octet-stream", body: aabStream }
            },
            { timeout: GOOGLE_BUNDLE_UPLOAD_TIMEOUT_MS }
          );
        },
        // 上传非幂等:只在请求肯定未送达时重试,否则可能重复入库同一 versionCode 而报错
        { logs, retryIf: isPreSendGoogleError }
      );
      versionCode = uploadRes.data.versionCode;
      logs.push(`Uploaded bundle versionCode=${versionCode} (${path.basename(artifactPath)}).`);
    }

    // 防御：到这里 versionCode 必须是有效正整数，否则会发出 versionCodes:["undefined"] 被 GP 拒。
    if (!Number.isFinite(Number(versionCode)) || Number(versionCode) <= 0) {
      throw new Error(`invalid bundle versionCode: ${versionCode}`);
    }

    const rolloutFraction = Number(rollout);
    const useStaged =
      !manualRelease &&
      trackId === "production" &&
      Number.isFinite(rolloutFraction) &&
      rolloutFraction > 0 &&
      rolloutFraction < 100;

    // 读「全部」轨道（诊断 + 继承草稿）。commit 会校验所有轨道，故全量打印——若报错的「非 draft 且无
    // version code」release 在别的轨道（internal/alpha/beta），日志能直接看到。404 = 还没有任何轨道。
    const tracksRes = await withGoogleRetry(
      "tracks.list",
      () => publisher.edits.tracks.list({ packageName: resolvedPackageName, editId }),
      { logs }
    ).catch((err) => {
      const status = err?.code || err?.response?.status;
      if (status === 404) return { data: { tracks: [] } };
      throw err;
    });
    const allTracks = tracksRes?.data?.tracks || [];
    logs.push(
      `Tracks before update: ${JSON.stringify(
        allTracks.map((tk) => ({
          track: tk?.track,
          releases: (tk?.releases || []).map((r) => ({
            status: r?.status,
            codes: r?.versionCodes || [],
            name: r?.name
          }))
        }))
      )}.`
    );
    const existingReleases = allTracks.find((tk) => tk?.track === trackId)?.releases || [];
    const existingDraft = existingReleases.find((r) => r?.status === "draft");
    const hasNonDraftExisting =
      trackId === "production" &&
      existingReleases.some((r) => r?.status === "completed" || r?.status === "inProgress");
    const [persistedState, servingState] = await Promise.all([
      readGoogleReleaseState(resolvedPackageName),
      hasNonDraftExisting
        ? probeGoogleServingState(google, auth, resolvedPackageName)
        : Promise.resolve(null)
    ]);
    const normVer = (val) => String(val || "").trim().replace(/^v/i, "");
    const requestedName = normVer(versionString);
    const existingByCode = existingReleases.find((r) =>
      (r?.versionCodes || []).map(String).includes(String(versionCode))
    );
    const existingByName = requestedName
      ? existingReleases.find(
          (r) => normVer(googleMarketingVersion(r?.name, r?.versionCodes || [])) === requestedName
        )
      : null;
    const unsubmittedSource = [existingByCode, existingByName].find(
      (r) =>
        r &&
        r.status !== "draft" &&
        trackId === "production" &&
        !isProductionReleaseServing(r.versionCodes, servingState, persistedState)
    );

    // 把「用户已建好、已填更新内容的草稿或尚未送审版本」升级为本次发布的 release：
    // 始终带 versionCode（否则 GP 报 “Only releases with status draft may be created without version codes”）；
    // 继承版本名与已同步更新内容；整轨只保留有效线上版本与本次 release。
    // 手动发布 → draft（不上线，之后在 Console 手动发）；否则灰度 inProgress / 全量 completed。
    const release = {
      status: manualRelease ? "draft" : useStaged ? "inProgress" : "completed",
      versionCodes: [String(versionCode)]
    };
    const inheritedName =
      existingDraft?.name ||
      requestedName ||
      (unsubmittedSource ? googleMarketingVersion(unsubmittedSource.name, unsubmittedSource.versionCodes || []) : "");
    if (inheritedName) release.name = inheritedName;
    if (useStaged) {
      release.userFraction = Number((rolloutFraction / 100).toFixed(4));
    }
    // 草稿或尚未送审版本上的说明是提交前刚同步到云端的权威版本,优先用它
    if (existingDraft?.releaseNotes?.length) {
      release.releaseNotes = existingDraft.releaseNotes;
    } else if (unsubmittedSource?.releaseNotes?.length) {
      release.releaseNotes = unsubmittedSource.releaseNotes;
    } else if (releaseNotesPayload.length) {
      release.releaseNotes = releaseNotesPayload;
    }
    // 全量(completed)发布取代整个轨道;草稿(手动发布)与灰度(inProgress)仅保留线上真正在服务的版本,
    // 排除同 versionCode 或尚未送审的旧条目,避免重复 versionCode 400 报错
    const canKeepAlongside = (r) => {
      if (!r?.status || r.status === "draft") return false;
      if ((r.versionCodes || []).map(String).includes(String(versionCode))) return false;
      if (
        trackId === "production" &&
        (r.status === "completed" || r.status === "inProgress") &&
        !isProductionReleaseServing(r.versionCodes, servingState, persistedState)
      ) {
        return false;
      }
      return true;
    };
    const releases =
      release.status === "completed"
        ? [release]
        : release.status === "inProgress"
          ? [release, ...existingReleases.filter((r) => r?.status === "completed" && canKeepAlongside(r))]
          : [release, ...existingReleases.filter(canKeepAlongside)];

    await withGoogleRetry(
      "tracks.update",
      () =>
        publisher.edits.tracks.update({
          packageName: resolvedPackageName,
          editId,
          track: trackId,
          requestBody: { track: trackId, releases }
        }),
      { logs }
    );
    logs.push(
      `Updated track "${trackId}"${
        useStaged ? ` with staged rollout ${rolloutFraction}%` : ""
      } (status=${release.status}, versionCode=${versionCode}).`
    );

    // commit 只在「请求未送达」(TLS 未建立/连不上)时重试:连接中断或 5xx 时服务端可能已生效,
    // 重提会 4xx,把已上线的发布误报为失败。
    const commitRes = await withGoogleRetry(
      "edits.commit",
      () => commitGoogleEdit(publisher, { packageName: resolvedPackageName, editId }),
      { logs, retryIf: isPreSendGoogleError }
    );
    logs.push(`Committed edit ${commitRes.data.id || editId}.`);

    const notSent = commitRes?.changesNotSentForReview === true;
    await writeGoogleReleaseState(resolvedPackageName, (prev) => {
      const codeStr = String(versionCode);
      if (manualRelease || notSent) {
        return {
          ...prev,
          submittedCodes: prev.submittedCodes.filter((c) => c !== codeStr),
          notSentForReview: notSent ? true : prev.notSentForReview
        };
      }
      return {
        ...prev,
        submittedCodes: [...prev.submittedCodes, codeStr],
        notSentForReview: false
      };
    });

    return {
      status: "submitted",
      ...(notSent ? { changesNotSentForReview: true } : {}),
      submittedAt: new Date().toISOString(),
      logs
    };
  } catch (err) {
    const message =
      err?.errors?.[0]?.message ||
      err?.response?.data?.error?.message ||
      err?.message ||
      String(err);
    // 真·API 调用失败时明确报错——不要再伪装成 "prepared"（renderer 会把非 error 状态当作已提交，
    // 于是硬失败被掩盖、selected bundle 还被清掉）。凭据/依赖缺失等「演示态」仍走上面的 preparedFallback。
    logs.push(`Google Play API call failed: ${message}`);
    // 丢弃这次未提交的 edit（commit 失败说明没提交成功），避免遗留半成品事务；下次发布会另开新 edit。
    if (publisher && editId) {
      await publisher.edits
        .delete({ packageName: resolvedPackageName, editId })
        .then(() => logs.push(`Discarded uncommitted edit ${editId}.`))
        .catch(() => {});
    }
    return { status: "error", reason: `Google Play API call failed: ${message}`, logs };
  } finally {
    releaseEdit();
  }
}

/**
 * 在某轨道创建一个「草稿」发布版本（release），不需要 AAB/versionCode。
 * 对应用户在 Play Console「正式版 → 创建新的发布版本 → 只填版本名 → 保存」得到的草稿。
 * TrackRelease.versionCodes 在 v3 API 是可选字段，draft 状态允许空 versionCodes（仅 name + status）。
 * 不覆盖轨道上已有的非草稿 release（正式/灰度/暂停），仅替换已有草稿（一个轨道至多一个草稿）。
 * @returns {Promise<{ ok:boolean, reason?:string, logs:string[] }>}
 */
export async function createGoogleDraftRelease({
  packageName,
  releaseName,
  track = "production",
  accountId,
  // "create":轨道上已有草稿时拒绝(一轨一草,新建会把已有草稿连同说明/已挂构建一起删掉);
  // "rename":只改已有草稿的名字,保留其 versionCodes 与版本说明。
  mode = "create",
  previousName = ""
} = {}) {
  const credential = await readSecret("google", "service-account", { accountId }).catch(() => null);
  const serviceAccount = credential?.value || null;
  const resolvedPackageName = (packageName || "").trim();
  const name = (releaseName || "").trim();

  if (!serviceAccount?.client_email || !serviceAccount?.private_key) {
    return { ok: false, reason: "missing service-account credential", logs: [] };
  }
  if (!resolvedPackageName) {
    return { ok: false, reason: "missing packageName / selected app", logs: [] };
  }
  if (!name) {
    return { ok: false, reason: "missing release name", logs: [] };
  }

  const google = getGoogleApis();

  const logs = [];
  const releaseEdit = await acquireGoogleEditLock(resolvedPackageName);
  let publisher = null;
  let editId = null;
  try {
    const auth = await authorizeGooglePublisher(google, serviceAccount);

    publisher = google.androidpublisher({ version: "v3", auth, timeout: GOOGLE_REQUEST_TIMEOUT_MS, retry: false });
    const insertRes = await publisher.edits.insert({ packageName: resolvedPackageName });
    editId = insertRes.data.id;
    logs.push(`Opened edit ${editId} for ${resolvedPackageName}.`);

    // 读现有轨道，保留非草稿 release（正式/灰度/暂停），仅以新草稿替换已有草稿。
    // 只把「轨道/版本不存在(404)」当作空 releases；限流/网络/5xx 等瞬时错误必须抛出——
    // 否则会被误当成「轨道本来没有 release」，紧接着的 tracks.update 整体替换会抹掉线上正式/灰度版本。
    const trackRes = await publisher.edits.tracks
      .get({ packageName: resolvedPackageName, editId, track })
      .catch((err) => {
        const status = err?.code || err?.response?.status;
        if (status === 404) return { data: { releases: [] } };
        throw err;
      });
    const existing = trackRes?.data?.releases || [];
    const keep = existing.filter((release) => release?.status !== "draft");
    const drafts = existing.filter((release) => release?.status === "draft");
    let nextReleases;
    if (mode === "rename") {
      const normVer = (val) => String(val || "").trim().replace(/^v/i, "");
      const prevNorm = normVer(previousName);
      let target =
        drafts.find(
          (release) =>
            String(release?.name || "").trim() === String(previousName || "").trim() ||
            (prevNorm && normVer(googleMarketingVersion(release?.name, release?.versionCodes || [])) === prevNorm)
        ) || (drafts.length === 1 ? drafts[0] : null);
      if (!target && track === "production" && keep.length > 0) {
        const [persistedState, servingState] = await Promise.all([
          readGoogleReleaseState(resolvedPackageName),
          probeGoogleServingState(google, auth, resolvedPackageName)
        ]);
        const unsubmitted = keep.filter(
          (release) =>
            (release?.status === "completed" || release?.status === "inProgress") &&
            !isProductionReleaseServing(release.versionCodes, servingState, persistedState) &&
            !(release.versionCodes || []).some((code) => persistedState.submittedSet.has(String(code)))
        );
        target =
          unsubmitted.find(
            (release) =>
              String(release?.name || "").trim() === String(previousName || "").trim() ||
              (prevNorm && normVer(googleMarketingVersion(release?.name, release?.versionCodes || [])) === prevNorm)
          ) || (unsubmitted.length === 1 ? unsubmitted[0] : null);
      }
      if (!target) {
        await publisher.edits.delete({ packageName: resolvedPackageName, editId }).catch(() => {});
        return { ok: false, reason: "draft release to rename was not found; refresh and retry", logs };
      }
      const renamed = { ...target, name };
      // 原位替换目标版本，避免同轨存在其它版本时被一并抹掉
      nextReleases = existing.map((release) => (release === target ? renamed : release));
    } else {
      if (drafts.length > 0) {
        await publisher.edits.delete({ packageName: resolvedPackageName, editId }).catch(() => {});
        const existingName = drafts[0]?.name || "";
        return {
          ok: false,
          code: "draft_exists",
          reason: `a draft release${existingName ? ` "${existingName}"` : ""} already exists on track "${track}"; finish or delete it before creating another`,
          logs
        };
      }
      nextReleases = [{ name, status: "draft" }, ...keep];
    }

    await publisher.edits.tracks.update({
      packageName: resolvedPackageName,
      editId,
      track,
      requestBody: { track, releases: nextReleases }
    });
    logs.push(`Set draft release "${name}" on track "${track}".`);

    const commitRes = await commitGoogleEdit(publisher, { packageName: resolvedPackageName, editId });
    logs.push(`Committed edit ${commitRes.data.id || editId}.`);

    return { ok: true, logs };
  } catch (err) {
    // 失败时丢弃未提交的 edit,不在 Play 上留下半成品事务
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

