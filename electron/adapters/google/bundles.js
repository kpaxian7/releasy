import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { readSecret } from "../../services/vault.js";
import { readJson, updateJson } from "../../services/storage.js";
import { readZipEntry } from "../../services/archive.js";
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

function readVarint(buf, pos) {
  let shift = 0n;
  let value = 0n;
  while (pos < buf.length) {
    const byte = buf[pos];
    pos += 1;
    value |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value, pos };
    shift += 7n;
  }
  throw new Error("truncated varint");
}

function* protoFields(buf) {
  let pos = 0;
  while (pos < buf.length) {
    const tag = readVarint(buf, pos);
    pos = tag.pos;
    const fieldNo = Number(tag.value >> 3n);
    const wireType = Number(tag.value & 7n);
    if (wireType === 0) {
      const item = readVarint(buf, pos);
      pos = item.pos;
      yield { fieldNo, wireType, varint: item.value };
    } else if (wireType === 1) {
      pos += 8;
    } else if (wireType === 2) {
      const len = readVarint(buf, pos);
      pos = len.pos;
      const size = Number(len.value);
      yield { fieldNo, wireType, bytes: buf.subarray(pos, pos + size) };
      pos += size;
    } else if (wireType === 5) {
      pos += 4;
    } else {
      throw new Error(`unsupported wire type ${wireType}`);
    }
  }
}

function parseManifestVersions(buf) {
  // XmlNode.element(1) → XmlElement.attribute(4) → XmlAttribute{name(2), value(3), resource_id(5), compiled_item(6)}
  let element = null;
  for (const field of protoFields(buf)) {
    if (field.fieldNo === 1 && field.wireType === 2) {
      element = field.bytes;
      break;
    }
  }
  if (!element) return {};
  let versionCode;
  let versionName = "";
  for (const field of protoFields(element)) {
    if (field.fieldNo !== 4 || field.wireType !== 2) continue;
    let name = "";
    let value = "";
    let resourceId = 0;
    let compiled = null;
    for (const attr of protoFields(field.bytes)) {
      if (attr.fieldNo === 2 && attr.wireType === 2) name = attr.bytes.toString("utf8");
      else if (attr.fieldNo === 3 && attr.wireType === 2) value = attr.bytes.toString("utf8");
      else if (attr.fieldNo === 5 && attr.wireType === 0) resourceId = Number(attr.varint);
      else if (attr.fieldNo === 6 && attr.wireType === 2) compiled = attr.bytes;
    }
    const isCode = resourceId === 0x0101021b || name === "versionCode";
    const isName = resourceId === 0x0101021c || name === "versionName";
    if (!isCode && !isName) continue;
    // compiled_item: Item.prim(7)→Primitive.int_decimal(6)/int_hex(7)；Item.str(2)→String.value(1)
    let primInt;
    let strValue = "";
    if (compiled) {
      for (const item of protoFields(compiled)) {
        if (item.fieldNo === 7 && item.wireType === 2) {
          for (const prim of protoFields(item.bytes)) {
            if ((prim.fieldNo === 6 || prim.fieldNo === 7) && prim.wireType === 0) {
              primInt = Number(BigInt.asIntN(32, prim.varint));
            }
          }
        } else if (item.fieldNo === 2 && item.wireType === 2) {
          for (const str of protoFields(item.bytes)) {
            if (str.fieldNo === 1 && str.wireType === 2) strValue = str.bytes.toString("utf8");
          }
        }
      }
    }
    if (isCode) {
      const parsed = primInt ?? (value ? Number.parseInt(value, 10) : NaN);
      if (Number.isFinite(parsed)) versionCode = parsed;
    } else if (versionName === "") {
      versionName = value || strValue;
    }
  }
  return { versionCode, versionName };
}

// ===== AAB 版本名本地映射 =====
// GP API 的 bundles.list 只有 versionCode,不暴露 versionName;经本客户端上传的包在上传成功时
// 把 manifest 解析出的版本名落盘(userData/aab-name-cache.json,按 packageName 分桶),列表优先取之;
// release 反推到的名字也反哺进来——release 被新版本替换后旧 code 的名字不再丢失。
const AAB_NAME_CACHE_FILE = "aab-name-cache.json";

export async function readAabNameCache(packageName) {
  const cache = await readJson(AAB_NAME_CACHE_FILE, {});
  const bucket = cache?.[packageName];
  return bucket && typeof bucket === "object" ? bucket : {};
}

/** 记录 versionCode → versionName。overwrite=true 用于 manifest 解析结果(权威),否则不覆盖已有键。 */
export async function writeAabNames(packageName, entries, { overwrite = false } = {}) {
  if (!packageName || !entries) return;
  const pairs = Object.entries(entries).filter(([, name]) => Boolean(name));
  if (pairs.length === 0) return;
  await updateJson(AAB_NAME_CACHE_FILE, {}, (cache) => {
    const bucket = cache[packageName] && typeof cache[packageName] === "object" ? cache[packageName] : {};
    let changed = false;
    for (const [code, name] of pairs) {
      if (!overwrite && bucket[code]) continue;
      if (bucket[code] === String(name)) continue;
      bucket[code] = String(name);
      changed = true;
    }
    if (!changed) return undefined;
    cache[packageName] = bucket;
    return cache;
  });
}

/**
 * 从 AAB 本地解析 versionCode/versionName（拖入即识别，供列表条目立即展示）。
 * @returns {Promise<{ ok:boolean, versionCode?:number, versionName?:string, reason?:string }>}
 */
export async function readAabVersions(aabPath) {
  try {
    const entry = await readZipEntry(aabPath, "base/manifest/AndroidManifest.xml");
    if (!entry) return { ok: false, reason: "AndroidManifest.xml not found in AAB (base/manifest/)" };
    const { versionCode, versionName } = parseManifestVersions(entry.data);
    if (versionCode == null) return { ok: false, reason: "versionCode not found in AAB manifest" };
    return { ok: true, versionCode, versionName: versionName || "" };
  } catch (err) {
    return { ok: false, reason: `AAB manifest parse failed: ${err?.message || String(err)}` };
  }
}

/**
 * 拖入/选择 AAB 后立即上传到 Google Play（进 App bundle 资源库）并 commit 使其持久可用。
 * 返回 versionCode 供发布复用：publishGoogle 传入 versionCode 即跳过重传，直接挂到轨道 release。
 * 不挂轨道、只入库，所以不会触发审核；与 IPA 一拖即传到 ASC 对称。
 * @returns {Promise<{ ok:boolean, versionCode?:number, reason?:string, logs:string[] }>}
 */
export async function uploadGoogleBundle({ packageName, artifactPath, accountId } = {}) {
  const credential = await readSecret("google", "service-account", { accountId }).catch(() => null);
  const serviceAccount = credential?.value || null;
  const resolvedPackageName = (packageName || "").trim();
  if (!serviceAccount?.client_email || !serviceAccount?.private_key) {
    return { ok: false, reason: "missing service-account credential", logs: [] };
  }
  if (!resolvedPackageName) {
    return { ok: false, reason: "missing packageName / selected app", logs: [] };
  }
  if (!artifactPath || !(await fileExists(artifactPath))) {
    return { ok: false, reason: artifactPath ? "artifact file not found on disk" : "no artifact selected", logs: [] };
  }
  const google = getGoogleApis();

  const logs = [];
  const releaseEdit = await acquireGoogleEditLock(resolvedPackageName);
  let publisher = null;
  let editId = "";
  try {
    const auth = await authorizeGooglePublisher(google, serviceAccount);
    publisher = google.androidpublisher({ version: "v3", auth, timeout: GOOGLE_REQUEST_TIMEOUT_MS, retry: false });

    const insertRes = await withGoogleRetry(
      "edits.insert",
      () => publisher.edits.insert({ packageName: resolvedPackageName }),
      { logs }
    );
    editId = insertRes.data.id;
    const aabStream = (await import("node:fs")).createReadStream(artifactPath);
    const uploadRes = await publisher.edits.bundles.upload(
      {
        packageName: resolvedPackageName,
        editId,
        media: { mimeType: "application/octet-stream", body: aabStream }
      },
      { timeout: GOOGLE_BUNDLE_UPLOAD_TIMEOUT_MS }
    );
    const versionCode = uploadRes.data.versionCode;
    logs.push(`Uploaded bundle versionCode=${versionCode} (${path.basename(artifactPath)}).`);
    // commit 让 bundle 入库（不挂轨道）；发布时再用 versionCode 创建正式版 release。
    const commitRes = await commitGoogleEdit(publisher, { packageName: resolvedPackageName, editId });
    logs.push(`Committed bundle edit ${commitRes.data.id || editId}.`);
    // 记录本地版本名映射(GP API 不暴露 versionName):manifest 解析结果为权威,覆盖写
    let versionName = "";
    if (versionCode != null) {
      const meta = await readAabVersions(artifactPath).catch(() => null);
      if (meta?.ok && meta.versionName) {
        versionName = meta.versionName;
        await writeAabNames(resolvedPackageName, { [String(versionCode)]: meta.versionName }, { overwrite: true }).catch(() => {});
      }
    }
    return { ok: true, versionCode, versionName, logs };
  } catch (err) {
    const message =
      err?.errors?.[0]?.message || err?.response?.data?.error?.message || err?.message || String(err);
    // 「versionCode 已被占用」有两种情况:同一个包又拖了一次,或者重新打包时忘了递增 versionCode。
    // 只有库里那个包的内容与本地文件一致才能当作「已上传」;界面曾只凭这句报错就选用库里的包,
    // 第二种情况下发布出去的是旧二进制,而且全程没有提示
    let uploadedCode = null;
    if (publisher && editId && /version code[^.]*(already|been) used/i.test(message)) {
      uploadedCode = await findUploadedBundleByHash({
        publisher,
        packageName: resolvedPackageName,
        editId,
        artifactPath
      }).catch(() => null);
    }
    // 未提交的 edit 一并丢弃
    if (publisher && editId) {
      await publisher.edits.delete({ packageName: resolvedPackageName, editId }).catch(() => {});
    }
    if (uploadedCode != null) {
      let versionName = "";
      const meta = await readAabVersions(artifactPath).catch(() => null);
      if (meta?.ok && meta.versionName) {
        versionName = meta.versionName;
        await writeAabNames(resolvedPackageName, { [String(uploadedCode)]: meta.versionName }, { overwrite: true }).catch(() => {});
      }
      logs.push(`Bundle versionCode=${uploadedCode} is already in the library with identical content; reusing it.`);
      return { ok: true, versionCode: uploadedCode, versionName, alreadyUploaded: true, logs };
    }
    return { ok: false, reason: `Google Play bundle upload failed: ${message}`, logs };
  } finally {
    releaseEdit();
  }
}

/** 请求是否因本地超时被中止(gaxios 用 AbortSignal 实现 timeout)。 */
export function isGoogleAbortError(err) {
  return (
    err?.name === "AbortError" ||
    err?.cause?.name === "AbortError" ||
    err?.config?.signal?.aborted === true ||
    /operation was aborted|timed? ?out/i.test(String(err?.message || ""))
  );
}

/** 在 bundle 库里找与本地文件内容相同(sha256 一致)的包,返回它的 versionCode;没有则返回 null。 */
export async function findUploadedBundleByHash({ publisher, packageName, editId, artifactPath }) {
  const { createReadStream } = await import("node:fs");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(artifactPath)) hash.update(chunk);
  const localSha = hash.digest("hex").toLowerCase();
  const res = await publisher.edits.bundles.list({ packageName, editId });
  const match = (res.data.bundles || []).find((item) => String(item.sha256 || "").toLowerCase() === localSha);
  return match?.versionCode ?? null;
}

