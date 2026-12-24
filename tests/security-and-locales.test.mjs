import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAppStoreConnectToken } from "../electron/adapters/apple/client.js";
import { commitGoogleEdit } from "../electron/adapters/google/client.js";
import {
  assertAuthorizedFilePath,
  authorizeFilePath,
  resetAuthorizedFilePathsForTests
} from "../electron/ipc/security.js";
import { getAiTranslationConfig, saveAiTranslationConfig } from "../electron/services/aiConfig.js";
import { upsertAccount, persistAccountWithSecrets } from "../electron/services/accounts.js";
import { AccountResolutionError, resolveAccountId } from "../electron/services/appCache.js";
import { parseAppleP8, parseGoogleServiceAccount } from "../electron/services/credentials.js";
import { isAllowedExternalUrl } from "../electron/services/externalLinks.js";
import {
  encryptValue,
  isStrongEncryptionAvailable,
  readSecret,
  setSafeStorageForTests
} from "../electron/services/vault.js";
import {
  STORE_LOCALES,
  fromAppleLocale,
  fromPlayLanguage,
  getLocaleDisplayName,
  toAppleLocale,
  toPlayLanguage
} from "../shared/locales.js";

test("shared locale registry round-trips all 39 canonical store locales", () => {
  assert.equal(STORE_LOCALES.length, 39);
  for (const entry of STORE_LOCALES) {
    assert.equal(fromAppleLocale(toAppleLocale(entry.code)), entry.code);
    assert.equal(fromPlayLanguage(toPlayLanguage(entry.code)), entry.code);
    assert.ok(getLocaleDisplayName(entry.code, "zh-CN").length > 0);
    assert.ok(getLocaleDisplayName(entry.code, "en").length > 0);
  }
  assert.equal(toAppleLocale("zh-CN"), "zh-Hans");
  assert.equal(fromAppleLocale("zh-Hans"), "zh-CN");
  assert.equal(toPlayLanguage("zh-Hant"), "zh-TW");
  assert.equal(fromPlayLanguage("zh-TW"), "zh-Hant");
});

test("parseAppleP8 + createAppStoreConnectToken sign a valid ES256 JWT", () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", {
    namedCurve: "prime256v1"
  });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const parsed = parseAppleP8(pem);
  assert.equal(parsed.value, pem.trim());

  const token = createAppStoreConnectToken({
    issuerId: "11111111-2222-3333-4444-555555555555",
    keyId: "ABC1234567",
    privateKey: parsed.value
  });
  const [h, p, s] = token.split(".");
  assert.ok(h && p && s);
  const verified = crypto.verify(
    "sha256",
    Buffer.from(`${h}.${p}`),
    { key: publicKey, dsaEncoding: "ieee-p1363" },
    Buffer.from(s, "base64url")
  );
  assert.equal(verified, true);
});

test("parseGoogleServiceAccount validates service account JSON and RSA key", () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const json = JSON.stringify({
    type: "service_account",
    project_id: "demo-project",
    client_email: "deployer@demo-project.iam.gserviceaccount.com",
    private_key: pem
  });
  const parsed = parseGoogleServiceAccount(json, "sa.json");
  assert.equal(parsed.value.client_email, "deployer@demo-project.iam.gserviceaccount.com");
});

test("vault rejects Linux basic_text weak fallback backend", () => {
  const weakLinuxStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "basic_text",
    encryptString: (s) => Buffer.from(s)
  };
  assert.equal(isStrongEncryptionAvailable(weakLinuxStorage), false);
  assert.throws(() => encryptValue({ secret: "key" }, weakLinuxStorage), /basic_text|keyring|密钥环/);

  const strongKeyringStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (s) => Buffer.from(s, "utf8")
  };
  assert.equal(isStrongEncryptionAvailable(strongKeyringStorage), true);
  assert.ok(encryptValue({ secret: "key" }, strongKeyringStorage));
});

test("resolveAccountId is fail-closed when explicit accountId is missing", async () => {
  const tempUserData = await fs.mkdtemp(path.join(os.tmpdir(), "releasy-test-userdata-"));
  const prevEnv = process.env.RELEASY_USER_DATA_DIR;
  process.env.RELEASY_USER_DATA_DIR = tempUserData;
  try {
    await upsertAccount("apple", { id: "a_valid111", label: "Team A" });

    // No explicit accountId -> returns activeAccountId
    assert.equal(await resolveAccountId("apple", {}), "a_valid111");
    // Explicit valid accountId -> returns explicit accountId
    assert.equal(await resolveAccountId("apple", { accountId: "a_valid111" }), "a_valid111");
    // Explicit stale/deleted accountId -> MUST throw AccountResolutionError (never fall back to a_valid111)
    await assert.rejects(
      () => resolveAccountId("apple", { accountId: "a_deleted999" }),
      (err) => err instanceof AccountResolutionError && err.code === "ACCOUNT_NOT_FOUND"
    );
  } finally {
    if (prevEnv === undefined) delete process.env.RELEASY_USER_DATA_DIR;
    else process.env.RELEASY_USER_DATA_DIR = prevEnv;
    await fs.rm(tempUserData, { recursive: true, force: true });
  }
});

test("commitGoogleEdit defaults strictly to ERROR_IF_IN_REVIEW across consecutive commits", async () => {
  const tempUserData = await fs.mkdtemp(path.join(os.tmpdir(), "releasy-test-gp-"));
  const prevEnv = process.env.RELEASY_USER_DATA_DIR;
  process.env.RELEASY_USER_DATA_DIR = tempUserData;
  try {
    const behaviors = [];
    const mockPublisher = {
      edits: {
        commit: async ({ changesInReviewBehavior }) => {
          behaviors.push(changesInReviewBehavior);
          return { data: { id: "edit-1" } };
        }
      }
    };
    await commitGoogleEdit(mockPublisher, { packageName: "com.example.app", editId: "e1" });
    await commitGoogleEdit(mockPublisher, { packageName: "com.example.app", editId: "e2" });
    assert.deepEqual(behaviors, ["ERROR_IF_IN_REVIEW", "ERROR_IF_IN_REVIEW"]);

    await commitGoogleEdit(
      mockPublisher,
      { packageName: "com.example.app", editId: "e3" },
      { cancelInReview: true }
    );
    assert.equal(behaviors[2], "CANCEL_IN_REVIEW_AND_SUBMIT");
  } finally {
    if (prevEnv === undefined) delete process.env.RELEASY_USER_DATA_DIR;
    else process.env.RELEASY_USER_DATA_DIR = prevEnv;
    await fs.rm(tempUserData, { recursive: true, force: true });
  }
});

test("file path guard blocks unauthorized host files and allows registered paths", async () => {
  const tempUserData = await fs.mkdtemp(path.join(os.tmpdir(), "releasy-test-paths-"));
  const prevEnv = process.env.RELEASY_USER_DATA_DIR;
  process.env.RELEASY_USER_DATA_DIR = tempUserData;
  resetAuthorizedFilePathsForTests();
  try {
    await assert.rejects(
      () => assertAuthorizedFilePath("/etc/passwd"),
      (err) => err?.code === "UNAUTHORIZED_FILE_PATH"
    );

    const allowed = path.join(tempUserData, "shot-01.png");
    authorizeFilePath(allowed);
    assert.equal(await assertAuthorizedFilePath(allowed), path.resolve(allowed));
  } finally {
    resetAuthorizedFilePathsForTests();
    if (prevEnv === undefined) delete process.env.RELEASY_USER_DATA_DIR;
    else process.env.RELEASY_USER_DATA_DIR = prevEnv;
    await fs.rm(tempUserData, { recursive: true, force: true });
  }
});

test("isAllowedExternalUrl strictly permits https:// links on official store and project hosts", () => {
  assert.equal(isAllowedExternalUrl("https://appstoreconnect.apple.com/apps/123"), true);
  assert.equal(isAllowedExternalUrl("https://developer.apple.com/documentation/security"), true);
  assert.equal(isAllowedExternalUrl("https://play.google.com/console/u/0/developers"), true);
  assert.equal(isAllowedExternalUrl("https://console.cloud.google.com/iam-admin/serviceaccounts"), true);
  assert.equal(isAllowedExternalUrl("https://github.com/kpaxian7/releasy"), true);

  assert.equal(isAllowedExternalUrl("http://appstoreconnect.apple.com/apps/123"), false);
  assert.equal(isAllowedExternalUrl("https://evil.example.com/phish"), false);
  assert.equal(isAllowedExternalUrl("file:///etc/passwd"), false);
  assert.equal(isAllowedExternalUrl("javascript:alert(1)"), false);
});

test("persistAccountWithSecrets preserves existing working credentials when re-import fails mid-save", async () => {
  const tempUserData = await fs.mkdtemp(path.join(os.tmpdir(), "releasy-test-cred-rollback-"));
  const prevEnv = process.env.RELEASY_USER_DATA_DIR;
  process.env.RELEASY_USER_DATA_DIR = tempUserData;
  const mockStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "keychain",
    encryptString: (s) => Buffer.from(`enc:${s}`, "utf8"),
    decryptString: (b) => b.toString("utf8").replace(/^enc:/, "")
  };
  setSafeStorageForTests(mockStorage);
  try {
    // 1. Initial successful import
    await persistAccountWithSecrets({
      store: "apple",
      accountId: "a_team1",
      accountSummary: { label: "Key OLD", detail: "Issuer 1111" },
      secrets: [
        { key: "api-fields", value: { issuerId: "1111", keyId: "OLDKEY" }, summary: { label: "API" } },
        { key: "p8-key", value: "WORKING-PRIVATE-KEY-V1", summary: { label: "AuthKey.p8" } }
      ]
    });

    // 2. Re-import for the same accountId fails when writing accounts.json
    await assert.rejects(
      () =>
        persistAccountWithSecrets({
          store: "apple",
          accountId: "a_team1",
          accountSummary: { label: "Key NEW", detail: "Issuer 1111" },
          secrets: [
            { key: "api-fields", value: { issuerId: "1111", keyId: "OLDKEY" }, summary: { label: "API" } },
            { key: "p8-key", value: "UNCOMMITTED-KEY-V2", summary: { label: "AuthKey.p8" } }
          ],
          writeIndexOverride: async () => {
            throw new Error("simulated EBUSY on accounts.json");
          }
        }),
      /EBUSY/
    );

    // Working V1 credential MUST still be intact (not deleted and not left at V2!)
    const preserved = await readSecret("apple", "p8-key", { accountId: "a_team1" });
    assert.equal(preserved?.value, "WORKING-PRIVATE-KEY-V1");

    // 3. Brand-new account failing mid-save cleans up its new vault entry without leaving orphans
    await assert.rejects(
      () =>
        persistAccountWithSecrets({
          store: "google",
          accountId: "g_brandnew",
          accountSummary: { label: "sa@demo" },
          secrets: [{ key: "service-account", value: { client_email: "sa@demo" }, summary: { label: "sa.json" } }],
          writeIndexOverride: async () => {
            throw new Error("simulated disk full");
          }
        }),
      /disk full/
    );
    assert.equal(await readSecret("google", "service-account", { accountId: "g_brandnew" }), null);
  } finally {
    setSafeStorageForTests(null);
    if (prevEnv === undefined) delete process.env.RELEASY_USER_DATA_DIR;
    else process.env.RELEASY_USER_DATA_DIR = prevEnv;
    await fs.rm(tempUserData, { recursive: true, force: true });
  }
});

test("getAiTranslationConfig reads masked key status from summary without triggering keychain decryption", async () => {
  const tempUserData = await fs.mkdtemp(path.join(os.tmpdir(), "releasy-test-lazy-keychain-"));
  const prevEnv = process.env.RELEASY_USER_DATA_DIR;
  process.env.RELEASY_USER_DATA_DIR = tempUserData;
  let decryptCalls = 0;
  const spyStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "keychain",
    encryptString: (s) => Buffer.from(`enc:${s}`, "utf8"),
    decryptString: (b) => {
      decryptCalls += 1;
      return b.toString("utf8").replace(/^enc:/, "");
    }
  };
  setSafeStorageForTests(spyStorage);
  try {
    // 1. Fresh install: reading AI config must NOT decrypt anything
    const initial = await getAiTranslationConfig();
    assert.equal(initial.hasApiKey, false);
    assert.equal(decryptCalls, 0);

    // 2. Save an AI key (encrypts once)
    const saved = await saveAiTranslationConfig({
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o-mini",
      apiKey: "sk-proj-1234567890abcdef"
    });
    assert.equal(saved.ok, true);
    assert.equal(decryptCalls, 0);

    // 3. Opening Settings / reading AI config after saving reads summary masks WITHOUT calling decryptString!
    const loaded = await getAiTranslationConfig({ baseUrl: "https://api.openai.com/v1" });
    assert.equal(loaded.hasApiKey, true);
    assert.equal(loaded.apiKeyPreview, "sk-p••••cdef");
    assert.equal(decryptCalls, 0);
  } finally {
    setSafeStorageForTests(null);
    if (prevEnv === undefined) delete process.env.RELEASY_USER_DATA_DIR;
    else process.env.RELEASY_USER_DATA_DIR = prevEnv;
    await fs.rm(tempUserData, { recursive: true, force: true });
  }
});
