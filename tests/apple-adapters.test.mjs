import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pollAppleBuild } from "../electron/adapters/apple/builds.js";
import { readAppleApiCredentials } from "../electron/adapters/apple/client.js";
import { pushAppleMetadata } from "../electron/adapters/apple/metadata.js";
import { submitAppleForReview } from "../electron/adapters/apple/review.js";
import { deleteAppleScreenshot } from "../electron/adapters/apple/screenshots.js";
import { writeJson } from "../electron/services/storage.js";
import { saveSecret, setSafeStorageForTests } from "../electron/services/vault.js";
import { unicodeLength } from "../shared/limits.js";

function createMockSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "keychain",
    encryptString: (plain) => Buffer.from(`enc:${plain}`, "utf8"),
    decryptString: (buf) => {
      const str = buf.toString("utf8");
      if (!str.startsWith("enc:")) {
        throw new Error("Keychain failed to decrypt corrupted payload");
      }
      return str.slice(4);
    }
  };
}

function generateAppleCredentials() {
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return {
    issuerId: "11111111-2222-3333-4444-555555555555",
    keyId: "KEY1234567",
    privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString()
  };
}

async function withTempAppleVault(fn) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "releasy-apple-test-"));
  const prevDir = process.env.RELEASY_USER_DATA_DIR;
  const prevFetch = globalThis.fetch;
  process.env.RELEASY_USER_DATA_DIR = tempDir;
  setSafeStorageForTests(createMockSafeStorage());
  try {
    const creds = generateAppleCredentials();
    await saveSecret("apple", "api-fields", { issuerId: creds.issuerId, keyId: creds.keyId }, { label: "API" });
    await saveSecret("apple", "p8-key", creds.privateKey, { label: "AuthKey.p8" });
    await fn({ tempDir, creds });
  } finally {
    globalThis.fetch = prevFetch;
    setSafeStorageForTests(null);
    if (prevDir === undefined) delete process.env.RELEASY_USER_DATA_DIR;
    else process.env.RELEASY_USER_DATA_DIR = prevDir;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

function jsonResponse(body, status = 200) {
  return new Response(body === null ? "" : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

test("readAppleApiCredentials surfaces VAULT_DECRYPT_FAILED instead of missing credentials", async () => {
  await withTempAppleVault(async () => {
    await writeJson("secure-vault.json", {
      "apple:api-fields": {
        serviceName: "releasy",
        updatedAt: new Date().toISOString(),
        cipherText: Buffer.from("corrupted-ciphertext", "utf8").toString("base64")
      }
    });
    const res = await readAppleApiCredentials();
    assert.equal(res.ok, false);
    assert.equal(res.code, "VAULT_DECRYPT_FAILED");
    assert.match(res.reason, /decrypt/i);
  });
});

test("pollAppleBuild transitions PROCESSING -> VALID and reads preReleaseVersion with currentToken", async () => {
  await withTempAppleVault(async () => {
    let pollCount = 0;
    const seenAuthHeaders = [];
    globalThis.fetch = async (url, init = {}) => {
      seenAuthHeaders.push(init.headers?.Authorization || "");
      const parsed = new URL(String(url));
      if (parsed.pathname === "/v1/builds/b_100") {
        pollCount += 1;
        const state = pollCount === 1 ? "PROCESSING" : "VALID";
        return jsonResponse({
          data: {
            id: "b_100",
            type: "builds",
            attributes: {
              version: "42",
              processingState: state,
              usesNonExemptEncryption: false
            }
          }
        });
      }
      if (parsed.pathname === "/v1/builds/b_100/preReleaseVersion") {
        return jsonResponse({
          data: {
            id: "prv_1",
            type: "preReleaseVersions",
            attributes: { version: "2.3.0" }
          }
        });
      }
      throw new Error(`Unexpected URL in pollAppleBuild test: ${parsed.pathname}`);
    };

    const result = await pollAppleBuild({
      appleId: "1234567890",
      buildId: "b_100",
      pollIntervalMs: 2000,
      pollMaxMs: 10000
    });

    assert.equal(result.ok, true);
    assert.equal(result.status, "valid");
    assert.equal(result.buildId, "b_100");
    assert.equal(result.buildVersion, "42");
    assert.equal(result.versionString, "2.3.0");
    assert.equal(pollCount, 2);
    assert.ok(seenAuthHeaders.every((hdr) => hdr.startsWith("Bearer ") && hdr.length > 30));
  });
});

test("pushAppleMetadata slices emoji fields by Unicode code points and deletes removedLocales", async () => {
  await withTempAppleVault(async () => {
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
      const parsed = new URL(String(url));
      const method = init.method || "GET";
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ method, pathname: parsed.pathname, body });

      if (method === "GET" && parsed.pathname === "/v1/appStoreVersions/ver_1/appStoreVersionLocalizations") {
        return jsonResponse({
          data: [
            { id: "vloc_en", attributes: { locale: "en-US", description: "Old" } },
            { id: "vloc_ja", attributes: { locale: "ja", description: "Old JA" } },
            { id: "vloc_fr", attributes: { locale: "fr-FR", description: "To delete" } }
          ]
        });
      }
      if (method === "GET" && parsed.pathname === "/v1/apps/app_1/appStoreVersions") {
        return jsonResponse({
          data: [{ id: "ver_0" }, { id: "ver_1" }]
        });
      }
      if (method === "GET" && parsed.pathname === "/v1/appInfos/info_1/appInfoLocalizations") {
        return jsonResponse({
          data: [
            { id: "iloc_en", attributes: { locale: "en-US", name: "Old Name" } },
            { id: "iloc_fr", attributes: { locale: "fr-FR", name: "Old FR" } }
          ]
        });
      }
      if (method === "GET" && parsed.pathname === "/v1/appInfos/info_1") {
        return jsonResponse({
          data: {
            id: "info_1",
            relationships: {
              primaryCategory: { data: { id: "UTILITIES" } },
              secondaryCategory: { data: null }
            }
          }
        });
      }
      if (method === "GET" && parsed.pathname === "/v1/appStoreVersions/ver_1") {
        return jsonResponse({
          data: {
            id: "ver_1",
            attributes: { copyright: "2026 Acme", releaseType: "AFTER_APPROVAL" }
          }
        });
      }
      if (method === "DELETE") {
        return new Response("", { status: 204 });
      }
      return jsonResponse({ data: { id: "ok" } });
    };

    // 35 code points containing multi-byte astral emojis -> must slice cleanly to 30 code points
    const longEmojiName = "🚀".repeat(35);
    const res = await pushAppleMetadata({
      appleId: "app_1",
      appStoreVersionId: "ver_1",
      metadata: {
        defaultLocale: "en-US",
        appInfoId: "info_1",
        primaryCategoryId: "UTILITIES",
        copyright: "2026 Acme",
        releaseType: "AFTER_APPROVAL",
        primary: {
          appName: longEmojiName,
          subtitle: "✨".repeat(34),
          description: "Updated primary description",
          keywords: "release,store",
          releaseNotes: "Bug fixes",
          supportUrl: "https://example.com/support"
        },
        translations: {
          ja: {
            appName: "アプリ",
            subtitle: "サブ",
            description: "新しい説明",
            keywords: "ツール",
            releaseNotes: "改善",
            supportUrl: "https://example.com/support"
          }
        },
        // Include defaultLocale "en-US" in removedLocales to verify primary locale protection, plus "fr-FR"
        removedLocales: ["en-US", "fr-FR"]
      }
    });

    assert.equal(res.ok, true);
    const infoPatch = calls.find((c) => c.method === "PATCH" && c.pathname === "/v1/appInfoLocalizations/iloc_en");
    assert.ok(infoPatch);
    assert.equal(unicodeLength(infoPatch.body.data.attributes.name), 30);
    assert.equal(infoPatch.body.data.attributes.name, "🚀".repeat(30));
    assert.equal(unicodeLength(infoPatch.body.data.attributes.subtitle), 30);

    const deletedPaths = calls.filter((c) => c.method === "DELETE").map((c) => c.pathname);
    assert.deepEqual(deletedPaths, [
      "/v1/appStoreVersionLocalizations/vloc_fr",
      "/v1/appInfoLocalizations/iloc_fr"
    ]);
  });
});

test("submitAppleForReview binds build, creates reviewSubmission and item, and submits", async () => {
  await withTempAppleVault(async () => {
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
      const parsed = new URL(String(url));
      const method = init.method || "GET";
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ method, pathname: parsed.pathname, body });

      if (method === "GET" && parsed.pathname === "/v1/builds/build_9") {
        return jsonResponse({
          data: { id: "build_9", attributes: { usesNonExemptEncryption: null } }
        });
      }
      if (method === "GET" && parsed.pathname === "/v1/reviewSubmissions") {
        return jsonResponse({ data: [] });
      }
      if (method === "POST" && parsed.pathname === "/v1/reviewSubmissions") {
        return jsonResponse({
          data: { id: "sub_77", attributes: { state: "READY_FOR_REVIEW" } }
        });
      }
      if (method === "POST" && parsed.pathname === "/v1/reviewSubmissionItems") {
        return jsonResponse({
          data: { id: "item_88" }
        });
      }
      return jsonResponse({ data: { id: "ok" } });
    };

    const result = await submitAppleForReview({
      appleId: "app_1",
      appStoreVersionId: "ver_1",
      buildId: "build_9",
      exportCompliance: { usesNonExemptEncryption: false }
    });

    assert.equal(result.ok, true);
    assert.equal(result.submissionId, "sub_77");
    assert.equal(result.reviewSubmissionItemId, "item_88");

    assert.ok(
      calls.some(
        (c) =>
          c.method === "PATCH" &&
          c.pathname === "/v1/builds/build_9" &&
          c.body?.data?.attributes?.usesNonExemptEncryption === false
      )
    );
    assert.ok(
      calls.some(
        (c) =>
          c.method === "PATCH" &&
          c.pathname === "/v1/appStoreVersions/ver_1/relationships/build" &&
          c.body?.data?.id === "build_9"
      )
    );
    assert.ok(
      calls.some(
        (c) =>
          c.method === "PATCH" &&
          c.pathname === "/v1/reviewSubmissions/sub_77" &&
          c.body?.data?.attributes?.submitted === true
      )
    );
  });
});

test("submitAppleForReview refuses to silently submit an open reviewSubmission containing other staged items", async () => {
  await withTempAppleVault(async () => {
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
      const parsed = new URL(String(url));
      const method = init.method || "GET";
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ method, pathname: parsed.pathname, body });

      if (method === "GET" && parsed.pathname === "/v1/builds/build_9") {
        return jsonResponse({
          data: { id: "build_9", attributes: { usesNonExemptEncryption: false } }
        });
      }
      if (method === "GET" && parsed.pathname === "/v1/reviewSubmissions") {
        return jsonResponse({
          data: [{ id: "sub_shared", attributes: { state: "READY_FOR_REVIEW", platform: "IOS" } }]
        });
      }
      if (method === "GET" && parsed.pathname === "/v1/reviewSubmissions/sub_shared/items") {
        return jsonResponse({
          data: [
            {
              id: "item_iap",
              attributes: { state: "READY_FOR_REVIEW" },
              relationships: {
                inAppPurchaseV2: { data: { type: "inAppPurchases", id: "iap_pro_tier" } }
              }
            }
          ]
        });
      }
      return jsonResponse({ data: { id: "ok" } });
    };

    const blocked = await submitAppleForReview({
      appleId: "app_1",
      appStoreVersionId: "ver_1",
      buildId: "build_9",
      exportCompliance: { usesNonExemptEncryption: false }
    });

    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, "SUBMISSION_HAS_OTHER_ITEMS");
    assert.deepEqual(blocked.extraItems, ["inAppPurchaseV2:iap_pro_tier"]);
    assert.equal(
      calls.some((c) => c.method === "PATCH" && c.pathname.startsWith("/v1/reviewSubmissions/")),
      false
    );
  });
});

test("deleteAppleScreenshot treats HTTP 404 as idempotent success and propagates real errors", async () => {
  await withTempAppleVault(async () => {
    let statusToReturn = 404;
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          errors: [{ status: String(statusToReturn), code: statusToReturn === 404 ? "NOT_FOUND" : "FORBIDDEN" }]
        }),
        { status: statusToReturn, headers: { "content-type": "application/json" } }
      );

    const alreadyGone = await deleteAppleScreenshot({ screenshotId: "shot_already_deleted" });
    assert.equal(alreadyGone.ok, true);
    assert.equal(alreadyGone.alreadyDeleted, true);

    statusToReturn = 403;
    const forbidden = await deleteAppleScreenshot({ screenshotId: "shot_forbidden" });
    assert.equal(forbidden.ok, false);
  });
});
