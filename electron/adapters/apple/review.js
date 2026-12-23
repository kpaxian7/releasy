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
import { msg } from "../../services/uiLanguage.js";
import { PUBLISH_STAGE, linkEncryptionDeclaration, lookupBuild } from "./builds.js";

const SUBMISSION_ITEM_RELATIONSHIPS = [
  "appStoreVersion",
  "appCustomProductPageVersion",
  "appStoreVersionExperiment",
  "appStoreVersionExperimentV2",
  "appEvent",
  "backgroundAssetVersion",
  "gameCenterAchievementVersion",
  "gameCenterActivityVersion",
  "gameCenterChallengeVersion",
  "gameCenterLeaderboardSetVersion",
  "gameCenterLeaderboardVersion",
  "inAppPurchaseV2",
  "subscription"
];

function describeSubmissionItem(item) {
  const rels = item?.relationships || {};
  for (const key of SUBMISSION_ITEM_RELATIONSHIPS) {
    const data = rels[key]?.data;
    if (data?.id) return `${key}:${data.id}`;
  }
  for (const [key, rel] of Object.entries(rels)) {
    if (key === "reviewSubmission") continue;
    if (rel?.data?.id) return `${key}:${rel.data.id}`;
  }
  return `reviewSubmissionItem:${item?.id || "unknown"}`;
}

export async function fetchAppleReviewDetail({ appStoreVersionId, accountId } = /** @type {any} */ ({})) {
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

export async function upsertAppleReviewDetail({ appStoreVersionId, draft, existingId, accountId } = /** @type {any} */ ({})) {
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
  accountId,
  allowNonVersionItems = false
} = /** @type {any} */ ({})) {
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
    /** @type {{ id: string, state: string, activeItems: any[], otherItems: string[] }[]} */
    const inspectedOpen = [];

    for (const sub of openSubmissions) {
      const subId = sub?.id;
      if (!subId) continue;
      const subState = String(sub?.attributes?.state || "").toUpperCase();
      try {
        const itemsUrl = new URL(`/v1/reviewSubmissions/${subId}/items`, ASC_BASE_URL);
        itemsUrl.searchParams.set(
          "include",
          "appStoreVersion,appCustomProductPageVersion,appStoreVersionExperiment,appEvent"
        );
        itemsUrl.searchParams.set("limit", "50");
        const itemsRes = await ascGet(itemsUrl.toString(), token).catch(async () => {
          // 某些账号角色或未来 ASC 版本若不支持部分 include，回退为不限字段的全量关系读取
          const plainItemsUrl = new URL(`/v1/reviewSubmissions/${subId}/items`, ASC_BASE_URL);
          plainItemsUrl.searchParams.set("limit", "50");
          return ascGet(plainItemsUrl.toString(), token);
        });
        const allItems = Array.isArray(itemsRes?.data) ? itemsRes.data : [];
        const activeItems = allItems.filter(
          (item) => String(item?.attributes?.state || "").toUpperCase() !== "REMOVED"
        );
        const foundItem = activeItems.find(
          (item) => item?.relationships?.appStoreVersion?.data?.id === versionId
        );
        const otherItems = activeItems
          .filter((item) => item !== foundItem)
          .map((item) => describeSubmissionItem(item));

        inspectedOpen.push({ id: subId, state: subState, activeItems, otherItems });

        if (foundItem?.id) {
          if (otherItems.length > 0 && !allowNonVersionItems) {
            const extraDesc = otherItems.join(", ");
            const reason = msg(
              `当前 App Store Connect 开放审核单（${subId}）中除本版本外还包含其他待审条目（${extraDesc}）。为避免误提交团队其他成员暂存的内购、活动或自定义产品页，已中止自动送审；请先在 App Store Connect 网页端确认或清理该审核单。`,
              `Open App Store Connect review submission (${subId}) also contains other staged items (${extraDesc}). Automatic submission was halted to avoid unintentionally submitting someone else's items; please review or clear that submission in App Store Connect first.`
            );
            logs.push(`Aborted: reviewSubmission ${subId} contains extra items (${extraDesc}).`);
            return {
              ok: false,
              code: "SUBMISSION_HAS_OTHER_ITEMS",
              stage,
              buildId: buildIdStr,
              extraItems: otherItems,
              reason,
              logs
            };
          }
          submissionId = subId;
          submissionState = subState;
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
      const emptyReadyDraft = inspectedOpen.find(
        (sub) => sub.state === "READY_FOR_REVIEW" && sub.activeItems.length === 0
      );
      if (emptyReadyDraft) {
        submissionId = emptyReadyDraft.id;
        submissionState = "READY_FOR_REVIEW";
        logs.push(`Reusing empty READY_FOR_REVIEW reviewSubmission ${submissionId}.`);
      } else {
        const occupiedReadyDraft = inspectedOpen.find(
          (sub) => sub.state === "READY_FOR_REVIEW" && sub.otherItems.length > 0
        );
        if (occupiedReadyDraft && !allowNonVersionItems) {
          const extraDesc = occupiedReadyDraft.otherItems.join(", ");
          const reason = msg(
            `App Store Connect 中已存在包含其他待审条目（${extraDesc}）的开放审核单（${occupiedReadyDraft.id}）。为防止将这些条目连同本版本一并送审，请先在 App Store Connect 网页端处理该审核单后再试。`,
            `An open App Store Connect review submission (${occupiedReadyDraft.id}) already contains other staged items (${extraDesc}). To avoid submitting them together with this version, please submit or clear that review submission in App Store Connect first.`
          );
          logs.push(`Aborted: open READY_FOR_REVIEW submission ${occupiedReadyDraft.id} has items (${extraDesc}).`);
          return {
            ok: false,
            code: "SUBMISSION_HAS_OTHER_ITEMS",
            stage,
            buildId: buildIdStr,
            extraItems: occupiedReadyDraft.otherItems,
            reason,
            logs
          };
        }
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
