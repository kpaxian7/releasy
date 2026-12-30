import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { withGoogleEdit } from "../electron/adapters/google/client.js";
import { pushGoogleMetadata } from "../electron/adapters/google/metadata.js";
import { createGoogleDraftRelease } from "../electron/adapters/google/releases.js";
import { deleteGoogleScreenshot } from "../electron/adapters/google/screenshots.js";
import {
  assertAuthorizedFilePath,
  isTrustedSenderFrame,
  resetAuthorizedFilePathsForTests
} from "../electron/ipc/security.js";
import {
  getAiTranslationConfig,
  normalizeBaseUrl,
  readAiTranslationRuntime,
  saveAiTranslationConfig
} from "../electron/services/aiConfig.js";
import {
  BINDINGS_STORE_FILE,
  BINDING_UI_STORE_FILE,
  METADATA_DRAFTS_FILE,
  SCREENSHOT_QUEUES_FILE,
  clearDraftEntriesByPrefix,
  getDraftEntry,
  resolveDraftBucketFile,
  saveDraftEntry
} from "../electron/services/drafts.js";
import { readJson, writeJson } from "../electron/services/storage.js";
import { saveSecret, setSafeStorageForTests } from "../electron/services/vault.js";
import { APPLE_FIELD_LIMITS, GOOGLE_FIELD_LIMITS, sliceUnicode, unicodeLength } from "../shared/limits.js";

function createMockSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "keychain",
    encryptString: (plain) => Buffer.from(`enc:${plain}`, "utf8"),
    decryptString: (buf) => buf.toString("utf8").replace(/^enc:/, "")
  };
}

async function withTempUserData(fn) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "releasy-gp-drafts-test-"));
  const prevDir = process.env.RELEASY_USER_DATA_DIR;
  process.env.RELEASY_USER_DATA_DIR = tempDir;
  setSafeStorageForTests(createMockSafeStorage());
  resetAuthorizedFilePathsForTests();
  try {
    await fn(tempDir);
  } finally {
    resetAuthorizedFilePathsForTests();
    setSafeStorageForTests(null);
    if (prevDir === undefined) delete process.env.RELEASY_USER_DATA_DIR;
    else process.env.RELEASY_USER_DATA_DIR = prevDir;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

test("shared Unicode limits enforce 30 code points for both Apple and Google app titles without lone surrogates", () => {
  assert.equal(APPLE_FIELD_LIMITS.appName, 30);
  assert.equal(GOOGLE_FIELD_LIMITS.appName, 30);
  const emojiTitle = "🎉✨🚀".repeat(12); // 36 code points, 72 UTF-16 code units
  assert.equal(unicodeLength(emojiTitle), 36);
  const sliced = sliceUnicode(emojiTitle, 30);
  assert.equal(unicodeLength(sliced), 30);
  // Ensure valid UTF-16 with zero lone surrogates
  assert.equal(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(sliced), false);
});

test("withGoogleEdit serializes concurrent package edits and cleans up edit on error or readOnly", async () => {
  await withTempUserData(async () => {
    const timeline = [];
    const deletedEdits = [];
    let counter = 0;
    const mockPublisher = {
      edits: {
        insert: async () => {
          counter += 1;
          const id = `edit_${counter}`;
          timeline.push(`insert:${id}`);
          return { data: { id } };
        },
        delete: async ({ editId }) => {
          deletedEdits.push(editId);
          timeline.push(`delete:${editId}`);
          return {};
        },
        commit: async ({ editId }) => {
          timeline.push(`commit:${editId}`);
          return { data: { id: editId } };
        }
      }
    };

    const p1 = withGoogleEdit(
      { packageName: "com.acme.demo", readOnly: true, publisherOverride: mockPublisher },
      async ({ editId }) => {
        timeline.push(`work:${editId}:start`);
        await new Promise((r) => setTimeout(r, 25));
        timeline.push(`work:${editId}:end`);
        return "done-1";
      }
    );

    const p2 = withGoogleEdit(
      { packageName: "com.acme.demo", publisherOverride: mockPublisher },
      async ({ editId }) => {
        timeline.push(`work:${editId}:throw`);
        throw new Error("boom");
      }
    );

    assert.equal(await p1, "done-1");
    await assert.rejects(() => p2, /boom/);

    // Edit 2 must NOT insert until Edit 1 finishes and deletes its readOnly edit
    assert.deepEqual(timeline, [
      "insert:edit_1",
      "work:edit_1:start",
      "work:edit_1:end",
      "delete:edit_1",
      "insert:edit_2",
      "work:edit_2:throw",
      "delete:edit_2"
    ]);
    assert.deepEqual(deletedEdits, ["edit_1", "edit_2"]);
  });
});

test("pushGoogleMetadata enforces 30-code-point title limit and deletes removedLocales listings", async () => {
  await withTempUserData(async () => {
    const patched = [];
    const deleted = [];
    const committed = [];

    const mockPublisher = {
      edits: {
        insert: async () => ({ data: { id: "e_100" } }),
        delete: async () => ({}),
        commit: async (args) => {
          committed.push(args);
          return { data: { id: args.editId } };
        },
        listings: {
          list: async () => ({
            data: {
              listings: [
                { language: "en-US", title: "Old", shortDescription: "Old", fullDescription: "Old" },
                { language: "ja-JP", title: "旧", shortDescription: "旧", fullDescription: "旧" },
                { language: "de-DE", title: "Alt", shortDescription: "Alt", fullDescription: "Alt" }
              ]
            }
          }),
          patch: async ({ language, requestBody }) => {
            patched.push({ language, requestBody });
            return { data: requestBody };
          },
          update: async ({ language, requestBody }) => {
            patched.push({ language, requestBody });
            return { data: requestBody };
          },
          delete: async ({ language }) => {
            deleted.push(language);
            return {};
          }
        },
        details: {
          get: async () => ({ data: { contactEmail: "hi@example.com" } }),
          patch: async () => ({ data: {} })
        },
        tracks: {
          list: async () => ({
            data: {
              tracks: [{ track: "production", releases: [{ status: "draft", versionCodes: ["10"] }] }]
            }
          }),
          update: async () => ({ data: {} })
        }
      }
    };

    const res = await pushGoogleMetadata({
      packageName: "com.acme.demo",
      track: "production",
      versionCodes: ["10"],
      publisherOverride: mockPublisher,
      metadata: {
        defaultLocale: "en-US",
        primary: {
          appName: "🌟".repeat(35),
          subtitle: "Short summary",
          description: "Full description",
          releaseNotes: "New features"
        },
        translations: {
          ja: {
            appName: "日本語タイトル",
            subtitle: "短い説明",
            description: "詳しい説明",
            releaseNotes: "更新内容"
          }
        },
        // Primary en-US must be protected; de-DE must be deleted
        removedLocales: ["en-US", "de-DE"]
      }
    });

    assert.equal(res.ok, true);
    const enPatch = patched.find((p) => p.language === "en-US");
    assert.ok(enPatch);
    assert.equal(unicodeLength(enPatch.requestBody.title), 30);
    assert.equal(enPatch.requestBody.title, "🌟".repeat(30));
    assert.deepEqual(deleted, ["de-DE"]);
    assert.equal(committed.length, 1);
    assert.equal(committed[0].changesInReviewBehavior, "ERROR_IF_IN_REVIEW");
  });
});

test("aiConfig isolates API keys per origin, migrates legacy key strictly to stored origin, and blocks remote http://", async () => {
  await withTempUserData(async () => {
    assert.throws(() => normalizeBaseUrl("http://api.openai.com/v1"), /https:\/\//);
    assert.equal(normalizeBaseUrl("http://127.0.0.1:11434/v1/"), "http://127.0.0.1:11434/v1");
    assert.equal(normalizeBaseUrl("http://localhost:11434/v1"), "http://localhost:11434/v1");

    const badSave = await saveAiTranslationConfig({
      baseUrl: "http://api.deepseek.com/v1",
      model: "deepseek-chat",
      apiKey: "sk-deepseek-secret"
    });
    assert.equal(badSave.ok, false);

    const savedOpenAi = await saveAiTranslationConfig({
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o-mini",
      apiKey: "sk-openai-1234567890"
    });
    assert.equal(savedOpenAi.ok, true);
    assert.equal(savedOpenAi.config.hasApiKey, true);

    // Querying another provider origin MUST NOT see or leak the OpenAI key
    const deepseekView = await getAiTranslationConfig({ baseUrl: "https://api.deepseek.com/v1" });
    assert.equal(deepseekView.hasApiKey, false);
    assert.equal(deepseekView.apiKeyPreview, "");

    const deepseekRuntime = await readAiTranslationRuntime({ baseUrl: "https://api.deepseek.com/v1" });
    assert.equal(deepseekRuntime.apiKey, "");
    assert.equal(deepseekRuntime.configured, false);

    // Legacy single-key vault record must bind only to stored ai-translation.json origin
    await writeJson("ai-translation.json", {
      baseUrl: "https://openrouter.ai/api/v1",
      model: "openai/gpt-4o-mini",
      translateErrors: false
    });
    await saveSecret("global", "ai-translation-key", { apiKey: "sk-legacy-openrouter-9999" }, { label: "Legacy" });

    const orRuntime = await readAiTranslationRuntime({ baseUrl: "https://openrouter.ai/api/v1" });
    assert.equal(orRuntime.apiKey, "sk-legacy-openrouter-9999");

    const otherRuntime = await readAiTranslationRuntime({ baseUrl: "https://api.deepseek.com/v1" });
    assert.equal(otherRuntime.apiKey, "");
  });
});

test("domain-split drafts isolate storage files, never authorize file paths, and packaged IPC ignores VITE_DEV_SERVER_URL", async () => {
  await withTempUserData(async () => {
    assert.equal(resolveDraftBucketFile("__bindings__:v1"), BINDINGS_STORE_FILE);
    assert.equal(resolveDraftBucketFile("binding::b1::ui"), BINDING_UI_STORE_FILE);
    assert.equal(resolveDraftBucketFile("shots:apple:123"), SCREENSHOT_QUEUES_FILE);
    assert.equal(resolveDraftBucketFile("apple::123::ver_1"), METADATA_DRAFTS_FILE);

    await saveDraftEntry("__bindings__:v1", [{ id: "b1" }]);
    await saveDraftEntry("binding::b1::ui", { activeLocale: "en-US" });
    await saveDraftEntry("shots:apple:123", [{ id: "s1", filePath: "/etc/passwd" }]);
    await saveDraftEntry("apple::123::ver_1", { defaultLocale: "en-US" });

    const bindingsDisk = await readJson(BINDINGS_STORE_FILE, {});
    const shotsDisk = await readJson(SCREENSHOT_QUEUES_FILE, {});
    assert.equal(bindingsDisk.schemaVersion, 1);
    assert.ok(bindingsDisk.entries["__bindings__:v1"]);
    assert.equal(shotsDisk.schemaVersion, 1);
    assert.ok(shotsDisk.entries["shots:apple:123"]);

    // Saving a draft entry containing filePath MUST NEVER authorize that host path
    await assert.rejects(
      () => assertAuthorizedFilePath("/etc/passwd"),
      (err) => err?.code === "UNAUTHORIZED_FILE_PATH"
    );

    // Legacy fallback read from metadata-drafts.json works seamlessly
    await writeJson(METADATA_DRAFTS_FILE, {
      "binding::legacy::ui": { data: { activeLocale: "ja" }, savedAt: "2026-01-01T00:00:00.000Z" }
    });
    const legacyUi = await getDraftEntry("binding::legacy::ui");
    assert.deepEqual(legacyUi?.data, { activeLocale: "ja" });

    const cleared = await clearDraftEntriesByPrefix(["shots:apple:123", "binding::"]);
    assert.equal(cleared.ok, true);
    assert.equal(await getDraftEntry("shots:apple:123"), null);
    assert.equal(await getDraftEntry("binding::b1::ui"), null);

    // Packaged app MUST reject VITE_DEV_SERVER_URL sender frames
    const prevDevUrl = process.env.VITE_DEV_SERVER_URL;
    process.env.VITE_DEV_SERVER_URL = "http://localhost:5173";
    try {
      const devEvent = { senderFrame: { url: "http://localhost:5173/index.html" } };
      assert.equal(isTrustedSenderFrame(devEvent, { isPackaged: false }), true);
      assert.equal(isTrustedSenderFrame(devEvent, { isPackaged: true }), false);
    } finally {
      if (prevDevUrl === undefined) delete process.env.VITE_DEV_SERVER_URL;
      else process.env.VITE_DEV_SERVER_URL = prevDevUrl;
    }
  });
});

test("Google Play metadata, screenshot, and draft write flows propagate changesNotSentForReview when automatic review is refused", async () => {
  await withTempUserData(async () => {
    const commitCalls = [];
    const makeRefusingCommit = () => async (args) => {
      commitCalls.push(args);
      if (!args.changesNotSentForReview) {
        const err = new Error("Changes cannot be sent for review automatically. Please set the query parameter changesNotSentForReview to true.");
        err.code = 400;
        throw err;
      }
      return { data: { id: args.editId } };
    };

    const mockPublisher = {
      edits: {
        insert: async () => ({ data: { id: "e_nsfr" } }),
        delete: async () => ({}),
        commit: makeRefusingCommit(),
        listings: {
          list: async () => ({ data: { listings: [] } }),
          update: async ({ requestBody }) => ({ data: requestBody })
        },
        details: {
          get: async () => ({ data: {} }),
          patch: async () => ({ data: {} })
        },
        tracks: {
          get: async () => ({ data: { releases: [] } }),
          list: async () => ({ data: { tracks: [{ track: "production", releases: [{ status: "draft" }] }] } }),
          update: async () => ({ data: {} })
        },
        images: {
          list: async () => ({ data: { images: [{ id: "img_1", url: "https://play-lh.googleusercontent.com/a" }] } }),
          delete: async () => ({})
        }
      }
    };

    const metaRes = await pushGoogleMetadata({
      packageName: "com.acme.nsfr",
      track: "production",
      publisherOverride: mockPublisher,
      metadata: {
        defaultLocale: "en-US",
        primary: { appName: "Acme", subtitle: "Sub", description: "Desc", releaseNotes: "Notes" },
        translations: {}
      }
    });
    assert.equal(metaRes.ok, true);
    assert.equal(metaRes.changesNotSentForReview, true);

    const delShotRes = await deleteGoogleScreenshot({
      packageName: "com.acme.nsfr",
      language: "en-US",
      imageType: "phoneScreenshots",
      imageId: "img_1",
      publisherOverride: mockPublisher
    });
    assert.equal(delShotRes.ok, true);
    assert.equal(delShotRes.changesNotSentForReview, true);

    const draftRes = await createGoogleDraftRelease({
      packageName: "com.acme.nsfr",
      releaseName: "1.2.0",
      track: "production",
      publisherOverride: mockPublisher
    });
    assert.equal(draftRes.ok, true);
    assert.equal(draftRes.changesNotSentForReview, true);
  });
});

test("deleteGoogleScreenshot batches multiple items in one edit commit and discards edit when all targets are already absent", async () => {
  await withTempUserData(async () => {
    let inserts = 0;
    let commits = 0;
    let discards = 0;
    const deletedCalls = [];

    const mockPublisher = {
      edits: {
        insert: async () => {
          inserts += 1;
          return { data: { id: `edit_${inserts}` } };
        },
        delete: async () => {
          discards += 1;
          return {};
        },
        commit: async ({ editId }) => {
          commits += 1;
          return { data: { id: editId } };
        },
        images: {
          list: async ({ language, imageType }) => {
            if (language === "en-US" && imageType === "phoneScreenshots") {
              return { data: { images: [{ id: "p_1" }, { id: "p_2" }] } };
            }
            if (language === "ja-JP" && imageType === "tenInchScreenshots") {
              return { data: { images: [{ id: "t_1" }] } };
            }
            return { data: { images: [] } };
          },
          delete: async ({ language, imageType, imageId }) => {
            deletedCalls.push(`${language}:${imageType}:${imageId}`);
            return {};
          }
        }
      }
    };

    const batchRes = await deleteGoogleScreenshot({
      packageName: "com.acme.batchdel",
      publisherOverride: mockPublisher,
      items: [
        { language: "en-US", imageType: "phoneScreenshots", imageId: "p_1" },
        { language: "en-US", imageType: "phoneScreenshots", imageId: "p_already_gone" },
        { language: "ja", imageType: "tenInchScreenshots", imageId: "t_1" }
      ]
    });
    assert.equal(batchRes.ok, true);
    assert.equal(inserts, 1);
    assert.equal(commits, 1);
    assert.equal(discards, 0);
    assert.deepEqual(deletedCalls, ["en-US:phoneScreenshots:p_1", "ja-JP:tenInchScreenshots:t_1"]);

    // When all requested images were already deleted externally, edit is discarded without committing
    const noopRes = await deleteGoogleScreenshot({
      packageName: "com.acme.batchdel",
      publisherOverride: mockPublisher,
      items: [{ language: "en-US", imageType: "phoneScreenshots", imageId: "missing_99" }]
    });
    assert.equal(noopRes.ok, true);
    assert.equal(noopRes.alreadyDeleted, true);
    assert.equal(inserts, 2);
    assert.equal(commits, 1);
    assert.equal(discards, 1);
  });
});
