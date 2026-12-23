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
import { upsertAccount } from "../electron/services/accounts.js";
import { AccountResolutionError, resolveAccountId } from "../electron/services/appCache.js";
import { parseAppleP8, parseGoogleServiceAccount } from "../electron/services/credentials.js";
import {
  encryptValue,
  isStrongEncryptionAvailable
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
