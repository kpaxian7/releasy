import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  ASC_BASE_URL,
  appleError,
  ascDelete,
  ascGet,
  ascPatch,
  ascPost,
  ascRequestRaw,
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
import {
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_POLL_MAX_MS,
  ISSUER_ID_PATTERN,
  KEY_ID_PATTERN,
  PUBLISH_STAGE,
  TRACK_INTENT_LABEL,
  fileExists,
  findAltool,
  lastLines,
  linkEncryptionDeclaration,
  lookupBuild,
  maskKnownSecrets,
  pollAppleBuild,
  publishErrorResult,
  runCommand,
  setAppleBuildCompliance
} from "./builds.js";

export async function fetchAppleReviewDetail({ appStoreVersionId, accountId } = {}) {
  const versionId = String(appStoreVersionId || "").trim();
  if (!versionId) return { ok: false, reason: "missing App Store version id", logs: [] };

  const credentials = await readAppleApiCredentials(accountId);
  if (!credentials.ok) return { ok: false, reason: credentials.reason, logs: [] };

  const logs = [];
  try {
    const token = createAppStoreConnectToken(credentials);
    const url = new URL(`${ASC_BASE_URL}/v1/appStoreVersions/${versionId}/appStoreReviewDetail`);
    url.searchParams.set(
      "fields[appStoreReviewDetails]",
      "contactFirstName,contactLastName,contactPhone,contactEmail,demoAccountName,demoAccountPassword,demoAccountRequired,notes"
    );
    const result = await ascGet(url.toString(), token);
    const data = result?.data;
    if (!data) {
      logs.push(`No appStoreReviewDetail attached to version ${versionId}.`);
      return { ok: true, data: null, logs };
    }
    const attrs = data.attributes || {};
    return {
      ok: true,
      data: {
        id: data.id,
        contactFirstName: attrs.contactFirstName || "",
        contactLastName: attrs.contactLastName || "",
        contactPhone: attrs.contactPhone || "",
        contactEmail: attrs.contactEmail || "",
        demoAccountRequired: attrs.demoAccountRequired === true,
        demoAccountName: attrs.demoAccountName || "",
        demoAccountPassword: attrs.demoAccountPassword || "",
        notes: attrs.notes || ""
      },
      logs
    };
  } catch (err) {
    if (err?.httpStatus === 404) {
      logs.push(`appStoreReviewDetail returned 404 for version ${versionId}; treating as not yet created.`);
      return { ok: true, data: null, logs };
    }
    return { ok: false, reason: appleError("App Store review detail fetch failed", err), logs };
  }
}

export async function upsertAppleReviewDetail({ appStoreVersionId, draft, existingId, accountId } = {}) {
  const versionId = String(appStoreVersionId || "").trim();
  if (!versionId) return { ok: false, reason: "missing App Store version id", logs: [] };
  if (!draft || typeof draft !== "object") {
    return { ok: false, reason: "missing review detail draft", logs: [] };
  }

  const credentials = await readAppleApiCredentials(accountId);
  if (!credentials.ok) return { ok: false, reason: credentials.reason, logs: [] };

  const logs = [];
  const demoRequired = draft.demoAccountRequired === true;
  const attributes = withoutUndefined({
    contactFirstName: String(draft.contactFirstName || "").trim(),
    contactLastName: String(draft.contactLastName || "").trim(),
    contactPhone: String(draft.contactPhone || "").trim(),
    contactEmail: String(draft.contactEmail || "").trim(),
    demoAccountRequired: demoRequired,
    demoAccountName: demoRequired ? String(draft.demoAccountName || "").trim() : undefined,
    demoAccountPassword: demoRequired ? String(draft.demoAccountPassword || "") : undefined,
    notes: String(draft.notes || "")
  });

  try {
    const token = createAppStoreConnectToken(credentials);
    let detailId = String(existingId || "").trim();
    if (!detailId) {
      const existing = await fetchAppleReviewDetail({ appStoreVersionId: versionId, accountId });
      if (!existing?.ok) {
        return {
          ok: false,
          reason: existing?.reason || "App Store review detail lookup failed",
          logs: [...logs, ...(existing?.logs || [])]
        };
      }
      if (existing.data?.id) {
        detailId = existing.data.id;
      }
    }

    if (detailId) {
      const result = await ascPatch(`${ASC_BASE_URL}/v1/appStoreReviewDetails/${detailId}`, token, {
        data: {
          type: "appStoreReviewDetails",
          id: detailId,
          attributes
        }
      });
      logs.push(`Updated appStoreReviewDetail ${detailId} for version ${versionId}.`);
      return {
        ok: true,
        data: { id: result?.data?.id || detailId },
        logs
      };
    }

    try {
      const result = await ascPost(`${ASC_BASE_URL}/v1/appStoreReviewDetails`, token, {
        data: {
          type: "appStoreReviewDetails",
          attributes,
          relationships: {
            appStoreVersion: {
              data: { type: "appStoreVersions", id: versionId }
            }
          }
        }
      });
      logs.push(`Created appStoreReviewDetail for version ${versionId}.`);
      return { ok: true, data: { id: result?.data?.id }, logs };
    } catch (postErr) {
      if (!isAlreadyExistsConflict(postErr)) throw postErr;
      const existing2 = await fetchAppleReviewDetail({ appStoreVersionId: versionId, accountId });
      const fallbackId = existing2?.ok ? existing2.data?.id : "";
      if (!fallbackId) throw postErr;
      const result = await ascPatch(`${ASC_BASE_URL}/v1/appStoreReviewDetails/${fallbackId}`, token, {
        data: {
          type: "appStoreReviewDetails",
          id: fallbackId,
          attributes
        }
      });
      logs.push(`Updated appStoreReviewDetail ${fallbackId} (after 409 conflict).`);
      return { ok: true, data: { id: result?.data?.id || fallbackId }, logs };
    }
  } catch (err) {
    return {
      ok: false,
      reason: appleError("App Store review detail save failed", err),
      logs
    };
  }
}

export async function submitAppleForReview({
  appleId,
  appStoreVersionId,
  buildId,
  platform = "IOS",
  exportCompliance,
  accountId
} = {}) {
  const id = String(appleId || "").trim();
  const versionId = String(appStoreVersionId || "").trim();
  const buildIdStr = String(buildId || "").trim();
  if (!id) return { ok: false, reason: "missing App Store app id", logs: [] };
  if (!versionId) return { ok: false, reason: "missing App Store version id", logs: [] };
  if (!buildIdStr) return { ok: false, reason: "missing build id", logs: [] };

  const credentials = await readAppleApiCredentials(accountId);
  if (!credentials.ok) return { ok: false, reason: credentials.reason, logs: [] };

  const logs = [];
  let stage = PUBLISH_STAGE.encryption;

  try {
    const token = createAppStoreConnectToken(credentials);
    if (
      exportCompliance &&
      Object.prototype.hasOwnProperty.call(exportCompliance, "usesNonExemptEncryption")
    ) {
      const usesNonExempt = exportCompliance.usesNonExemptEncryption === true;
      const declarationId = String(exportCompliance.appEncryptionDeclarationId || "").trim();
      const currentBuild = await lookupBuild({ token, buildId: buildIdStr }).catch(() => null);
      const currentValue = currentBuild?.attributes?.usesNonExemptEncryption;
      if (!usesNonExempt) {
        if (currentValue === false) {
          logs.push(`Build ${buildIdStr} already marked as not using non-exempt encryption; skip PATCH.`);
        } else {
          await ascPatch(`${ASC_BASE_URL}/v1/builds/${buildIdStr}`, token, {
            data: {
              type: "builds",
              id: buildIdStr,
              attributes: { usesNonExemptEncryption: false }
            }
          });
          logs.push(`Marked build ${buildIdStr} as not using non-exempt encryption.`);
        }
      } else if (declarationId) {
        const linked = await linkEncryptionDeclaration({
          token,
          buildId: buildIdStr,
          declarationId,
          currentValue,
          logs
        });
        if (!linked) {
          return {
            ok: false,
            stage,
            buildId: buildIdStr,
            reason: "App Store Connect did not confirm linking the encryption declaration to this build.",
            logs
          };
        }
      } else if (currentValue === true) {
        // 构建已在 ASC 配置过非豁免加密声明，跳过重复关联
        logs.push(`Build ${buildIdStr} already configured with non-exempt encryption in ASC; keeping existing declaration.`);
      } else {
        return {
          ok: false,
          stage,
          buildId: buildIdStr,
          reason:
            "build declares non-exempt encryption but no appEncryptionDeclarationId was provided",
          logs
        };
      }
    }

    stage = PUBLISH_STAGE.binding;
    await ascPatch(
      `${ASC_BASE_URL}/v1/appStoreVersions/${versionId}/relationships/build`,
      token,
      { data: { type: "builds", id: buildIdStr } }
    );
    logs.push(`Bound build ${buildIdStr} to App Store version ${versionId}.`);

    // 复用未提交的送审草稿(READY_FOR_REVIEW)或被拒后待处理的送审(UNRESOLVED_ISSUES):
    // 1) 若某送审单已包含当前 versionId，直接复用；若处于 UNRESOLVED_ISSUES 且条目为 REJECTED，
    //    ASC 要求先 PATCH reviewSubmissionItems { resolved: true } 再提交送审单。
    // 2) 若需要新建条目，只能放进 READY_FOR_REVIEW 草稿或新建送审单（绝不能向 UNRESOLVED_ISSUES POST 新条目）。
    stage = PUBLISH_STAGE.creating;
    let openSubmissions = [];
    try {
      const openUrl = new URL("/v1/reviewSubmissions", ASC_BASE_URL);
      openUrl.searchParams.set("filter[app]", id);
      openUrl.searchParams.set("filter[platform]", platform);
      openUrl.searchParams.set("filter[state]", "READY_FOR_REVIEW,UNRESOLVED_ISSUES");
      openUrl.searchParams.set("fields[reviewSubmissions]", "state,platform");
      openUrl.searchParams.set("limit", "10");
      const openRes = await ascGet(openUrl.toString(), token);
      openSubmissions = Array.isArray(openRes?.data) ? openRes.data : [];
    } catch (err) {
      logs.push(`Open review submission lookup skipped: ${err?.message || String(err)}.`);
    }

    let submissionId = "";
    let submissionState = "";
    let itemId = "";
    let existingItemState = "";

    for (const sub of openSubmissions) {
      const subId = sub?.id;
      if (!subId) continue;
      try {
        const itemsUrl = new URL(`/v1/reviewSubmissions/${subId}/items`, ASC_BASE_URL);
        itemsUrl.searchParams.set("include", "appStoreVersion");
        itemsUrl.searchParams.set("fields[reviewSubmissionItems]", "state,appStoreVersion");
        itemsUrl.searchParams.set("limit", "50");
        const itemsRes = await ascGet(itemsUrl.toString(), token);
        const foundItem = (itemsRes?.data || []).find(
          (item) => item?.relationships?.appStoreVersion?.data?.id === versionId
        );
        if (foundItem?.id) {
          submissionId = subId;
          submissionState = String(sub?.attributes?.state || "").toUpperCase();
          itemId = foundItem.id;
          existingItemState = String(foundItem?.attributes?.state || "").toUpperCase();
          logs.push(
            `Reusing reviewSubmission ${submissionId} (${submissionState}) containing version ${versionId} (item ${itemId}, state=${existingItemState || "?"}).`
          );
          break;
        }
      } catch (err) {
        logs.push(`Review submission items lookup for ${subId} skipped: ${err?.message || String(err)}.`);
      }
    }

    if (!submissionId) {
      const readyDraft = openSubmissions.find(
        (sub) => String(sub?.attributes?.state || "").toUpperCase() === "READY_FOR_REVIEW"
      );
      if (readyDraft?.id) {
        submissionId = readyDraft.id;
        submissionState = "READY_FOR_REVIEW";
        logs.push(`Reusing open READY_FOR_REVIEW reviewSubmission ${submissionId}.`);
      }
    }

    if (!submissionId) {
      const submissionRes = await ascPost(`${ASC_BASE_URL}/v1/reviewSubmissions`, token, {
        data: {
          type: "reviewSubmissions",
          attributes: { platform },
          relationships: { app: { data: { type: "apps", id } } }
        }
      });
      submissionId = submissionRes?.data?.id || "";
      submissionState = String(submissionRes?.data?.attributes?.state || "READY_FOR_REVIEW").toUpperCase();
      if (!submissionId) {
        return {
          ok: false,
          stage,
          buildId: buildIdStr,
          reason: "review submission creation returned no id",
          logs
        };
      }
      logs.push(`Created reviewSubmission ${submissionId}.`);
    }

    stage = PUBLISH_STAGE.item;
    if (itemId && submissionState === "UNRESOLVED_ISSUES" && existingItemState === "REJECTED") {
      await ascPatch(`${ASC_BASE_URL}/v1/reviewSubmissionItems/${itemId}`, token, {
        data: {
          type: "reviewSubmissionItems",
          id: itemId,
          attributes: { resolved: true }
        }
      });
      logs.push(`Marked rejected reviewSubmissionItem ${itemId} as resolved.`);
    } else if (!itemId) {
      const itemRes = await ascPost(`${ASC_BASE_URL}/v1/reviewSubmissionItems`, token, {
        data: {
          type: "reviewSubmissionItems",
          relationships: {
            reviewSubmission: { data: { type: "reviewSubmissions", id: submissionId } },
            appStoreVersion: { data: { type: "appStoreVersions", id: versionId } }
          }
        }
      });
      itemId = itemRes?.data?.id || "";
      logs.push(`Created reviewSubmissionItem ${itemId}.`);
    }

    stage = PUBLISH_STAGE.submitting;
    await ascPatch(`${ASC_BASE_URL}/v1/reviewSubmissions/${submissionId}`, token, {
      data: {
        type: "reviewSubmissions",
        id: submissionId,
        attributes: { submitted: true }
      }
    });
    logs.push(`Submitted reviewSubmission ${submissionId} for review.`);

    return {
      ok: true,
      stage: PUBLISH_STAGE.submitted,
      buildId: buildIdStr,
      appStoreVersionId: versionId,
      submissionId,
      reviewSubmissionItemId: itemId,
      logs
    };
  } catch (err) {
    return {
      ok: false,
      stage,
      buildId: buildIdStr,
      reason: appleError(`App Store Connect submission failed at ${stage}`, err),
      logs
    };
  }
}

export async function publishApple({
  artifactPath,
  fileName,
  track,
  appleId,
  bundleId,
  selectedAppId,
  versionString,
  buildVersion,
  pollIntervalMs,
  pollMaxMs,
  accountId
} = {}) {
  if (process.platform !== "darwin") {
    return publishErrorResult({
      stage: PUBLISH_STAGE.preflight,
      reason: `non-macOS host (${process.platform}); altool/Transporter requires macOS`
    });
  }

  const fields = await readSecret("apple", "api-fields", { accountId }).catch(() => null);
  const p8 = await readSecret("apple", "p8-key", { accountId }).catch(() => null);
  const issuerId = (fields?.value?.issuerId || "").trim();
  const keyId = (fields?.value?.keyId || "").trim();
  const p8Pem = typeof p8?.value === "string" ? p8.value.trim() : "";

  if (!issuerId || !keyId) {
    return publishErrorResult({
      stage: PUBLISH_STAGE.preflight,
      reason: "missing App Store Connect API fields (issuerId/keyId)"
    });
  }
  if (!KEY_ID_PATTERN.test(keyId) || !ISSUER_ID_PATTERN.test(issuerId)) {
    return publishErrorResult({
      stage: PUBLISH_STAGE.preflight,
      reason: "issuerId/keyId format looks invalid; refusing to call altool"
    });
  }
  if (!p8Pem) {
    return publishErrorResult({
      stage: PUBLISH_STAGE.preflight,
      reason: "missing .p8 private key"
    });
  }
  if (!artifactPath || !(await fileExists(artifactPath))) {
    return publishErrorResult({
      stage: PUBLISH_STAGE.preflight,
      reason: artifactPath ? "artifact file not found on disk" : "no artifact selected"
    });
  }
  if (path.extname(artifactPath).toLowerCase() !== ".ipa") {
    return publishErrorResult({
      stage: PUBLISH_STAGE.preflight,
      reason: "artifact is not an .ipa file"
    });
  }

  const altoolPath = await findAltool();
  if (!altoolPath) {
    return publishErrorResult({
      stage: PUBLISH_STAGE.preflight,
      reason: "xcrun altool not available on this host (Xcode command line tools required)"
    });
  }

  const intent = TRACK_INTENT_LABEL[track] || "App Store";
  const logs = [
    `Upload intent: ${intent}.`,
    `Resolved altool at ${altoolPath}.`,
    `Target IPA: ${path.basename(artifactPath)}.`
  ];
  if (selectedAppId || appleId) logs.push(`Apple ID: ${appleId || selectedAppId}.`);
  if (bundleId) logs.push(`Bundle ID: ${bundleId}.`);
  console.info("[apple:publish] preflight ok", {
    fileName: path.basename(artifactPath),
    track,
    appleId: appleId || selectedAppId || undefined,
    bundleId: bundleId || undefined,
    versionString: versionString || undefined,
    buildVersion: buildVersion || undefined
  });

  const tempDir = await fs.mkdtemp(
    path.join(os.tmpdir(), `releasy-asc-${crypto.randomBytes(6).toString("hex")}-`)
  );
  const keyFilePath = path.join(tempDir, `AuthKey_${keyId}.p8`);

  try {
    await fs.writeFile(keyFilePath, p8Pem, { mode: 0o600 });

    const args = [
      "altool",
      "--upload-app",
      "-f",
      artifactPath,
      "-t",
      "ios",
      "--apiKey",
      keyId,
      "--apiIssuer",
      issuerId,
      "--output-format",
      "xml"
    ];

    const uploadStartedAt = Date.now();
    const result = await runCommand("xcrun", args, {
      env: { ...process.env, API_PRIVATE_KEYS_DIR: tempDir }
    });
    console.info("[apple:publish] altool finished", {
      code: result.code,
      uploadStartedAt,
      stdoutTail: maskKnownSecrets(lastLines(result.stdout, 2), [issuerId, keyId]),
      stderrTail: maskKnownSecrets(lastLines(result.stderr, 3), [issuerId, keyId])
    });

    if (result.code === 0) {
      logs.push(`altool reported success for ${path.basename(artifactPath)}.`);
      const tail = maskKnownSecrets(lastLines(result.stdout, 2), [issuerId, keyId]);
      if (tail) logs.push(`altool: ${tail}`);
      logs.push("IPA upload accepted; waiting for App Store Connect build processing.");
      return {
        status: "processing",
        stage: PUBLISH_STAGE.polling,
        submittedAt: new Date().toISOString(),
        processingState: "PROCESSING",
        uploadStartedAt,
        logs
      };
    }

    const summary =
      maskKnownSecrets(lastLines(result.stderr, 3), [issuerId, keyId]) ||
      maskKnownSecrets(lastLines(result.stdout, 3), [issuerId, keyId]) ||
      result.error ||
      `altool exited with code ${result.code}`;
    return publishErrorResult({ reason: `altool upload failed: ${summary}`, extraLogs: logs });
  } catch (err) {
    return publishErrorResult({
      reason: `altool invocation threw: ${err?.message || String(err)}`,
      extraLogs: logs
    });
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

