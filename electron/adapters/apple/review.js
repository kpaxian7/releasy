import {
  ASC_BASE_URL,
  appleError,
  ascGet,
  ascPatch,
  ascPost,
  createAppStoreConnectToken,
  isAlreadyExistsConflict,
  readAppleApiCredentials,
  withoutUndefined
} from "./client.js";
import { PUBLISH_STAGE, linkEncryptionDeclaration, lookupBuild } from "./builds.js";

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
