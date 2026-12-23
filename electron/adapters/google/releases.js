import path from "node:path";
import {
  GOOGLE_BUNDLE_UPLOAD_TIMEOUT_MS,
  TRACK_MAP,
  buildLocalizedReleaseNotes,
  commitGoogleEdit,
  fileExists,
  googleErrorMessage,
  isPreSendGoogleError,
  isProductionReleaseServing,
  preparedFallback,
  probeGoogleServingState,
  readGoogleReleaseState,
  readGoogleServiceAccount,
  withGoogleEdit,
  withGoogleRetry,
  writeGoogleReleaseState
} from "./client.js";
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
  manualRelease,
  metadata,
  publisherOverride = undefined
}) {
  const resolvedPackageName = (packageName || "").trim();
  const aabExists = await fileExists(artifactPath);

  let serviceAccount = null;
  if (!publisherOverride) {
    const cred = await readGoogleServiceAccount(accountId);
    if (!cred.ok) {
      return preparedFallback({
        fileName,
        track,
        reason: cred.reason
      });
    }
    serviceAccount = cred.serviceAccount;
  }
  if (!resolvedPackageName) {
    return preparedFallback({
      fileName,
      track,
      reason: "missing packageName / selected app"
    });
  }
  if (!uploadedVersionCode && (!artifactPath || !aabExists)) {
    return preparedFallback({
      fileName,
      track,
      reason: artifactPath ? "artifact file not found on disk" : "no artifact selected"
    });
  }

  const logs = [];
  const trackId = TRACK_MAP[track] || track || "production";

  let releaseNotesPayload = [];
  if (metadata && typeof metadata === "object") {
    releaseNotesPayload = buildLocalizedReleaseNotes(metadata, metadata.defaultLocale);
    if (releaseNotesPayload.length > 0) {
      logs.push(`In-memory release notes available for ${releaseNotesPayload.length} locale(s).`);
    }
  }

  try {
    return await withGoogleEdit(
      { packageName: resolvedPackageName, credentials: serviceAccount, retryInsert: true, logs, publisherOverride },
      async ({ google, auth, publisher, editId, markFinalized }) => {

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
          hasNonDraftExisting && auth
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
        markFinalized();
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
      }
    );
  } catch (err) {
    const message = googleErrorMessage(err);
    logs.push(`Google Play API call failed: ${message}`);
    return { status: "error", reason: `Google Play API call failed: ${message}`, logs };
  }
}

export async function createGoogleDraftRelease({
  packageName,
  releaseName,
  track = "production",
  accountId,
  mode = "create",
  previousName = "",
  publisherOverride
} = /** @type {any} */ ({})) {
  const resolvedPackageName = (packageName || "").trim();
  const name = (releaseName || "").trim();
  if (!resolvedPackageName) {
    return { ok: false, reason: "missing packageName / selected app", logs: [] };
  }
  if (!name) {
    return { ok: false, reason: "missing release name", logs: [] };
  }
  let serviceAccount = null;
  if (!publisherOverride) {
    const cred = await readGoogleServiceAccount(accountId);
    if (!cred.ok) {
      return { ok: false, reason: cred.reason, logs: [] };
    }
    serviceAccount = cred.serviceAccount;
  }

  const logs = [];
  try {
    return await withGoogleEdit(
      { packageName: resolvedPackageName, credentials: serviceAccount, logs, publisherOverride },
      async ({ google, auth, publisher, editId, commit, discardEdit }) => {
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
          if (!target && track === "production" && keep.length > 0 && auth) {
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
            await discardEdit();
            return { ok: false, reason: "draft release to rename was not found; refresh and retry", logs };
          }
          const renamed = { ...target, name };
          nextReleases = existing.map((release) => (release === target ? renamed : release));
        } else {
          if (drafts.length > 0) {
            await discardEdit();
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

        const commitRes = await commit();
        return {
          ok: true,
          ...(commitRes?.changesNotSentForReview ? { changesNotSentForReview: true } : {}),
          logs
        };
      }
    );
  } catch (err) {
    return { ok: false, reason: `Google Play API call failed: ${googleErrorMessage(err)}`, logs };
  }
}

