import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { readIpaVersions } from "../electron/adapters/apple/builds.js";
import { readAabVersions } from "../electron/adapters/google/bundles.js";
import { parseAppleP8, parseGoogleServiceAccount } from "../electron/services/credentials.js";
import { readImageInfo, stripPngAlpha } from "../electron/services/images.js";
import {
  isMockMode,
  mockFetchAppleMetadata,
  mockFetchGoogleMetadata,
  mockListAppleApps,
  mockListGoogleApps,
  mockListGoogleVersions,
  mockPollAppleBuild,
  mockPublishGoogle,
  mockPushAppleMetadata,
  mockPushGoogleMetadata,
  mockSetAppleBuildCompliance,
  mockSubmitAppleForReview,
  mockUploadAppleBuild,
  mockUploadAppleScreenshots,
  mockUploadGoogleBundle,
  mockUploadGoogleScreenshots,
  resetMockStoreForTests
} from "../electron/services/mockStore.js";
import { buildGradientPng, generateMockKit } from "../scripts/setup-mock-kit.mjs";

test("isMockMode strictly refuses activation when app is packaged", () => {
  const prev = process.env.RELEASY_MOCK;
  try {
    process.env.RELEASY_MOCK = "1";
    assert.equal(isMockMode({ isPackaged: false }), true);
    assert.equal(isMockMode({ isPackaged: true }), false);
  } finally {
    if (prev === undefined) delete process.env.RELEASY_MOCK;
    else process.env.RELEASY_MOCK = prev;
  }
});

test("generateMockKit creates valid credentials, screenshots, IPA, and AAB fixtures, and mockStore mutates end-to-end", async () => {
  resetMockStoreForTests();
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "releasy-mock-kit-test-"));
  const kitDir = path.join(tempRoot, "mock-kit");
  const mockUserDataDir = path.join(tempRoot, ".mock-userdata");

  try {
    await generateMockKit({ kitDir, mockUserDataDir, fresh: true, quiet: true });

    // 1. 校验生成的 .p8 与 .json 私钥均能通过生产级解析器
    const p8Raw = await fs.readFile(path.join(kitDir, "credentials", "AuthKey_MOCK99KEY1.p8"), "utf8");
    assert.ok(parseAppleP8(p8Raw).value.includes("BEGIN PRIVATE KEY"));

    const saPath = path.join(kitDir, "credentials", "google-service-account.json");
    const saRaw = await fs.readFile(saPath, "utf8");
    const parsedSa = parseGoogleServiceAccount(saRaw, saPath);
    assert.equal(parsedSa.value.project_id, "mock-studio-sandbox");

    // 2. 校验生成的截图（含 RGBA 透明通道自动剥离）尺寸与格式合法
    const phoneBytes = await fs.readFile(path.join(kitDir, "screenshots", "iphone-69-01.png"));
    assert.deepEqual(readImageInfo(phoneBytes), {
      format: "png",
      width: 1290,
      height: 2796,
      hasAlpha: false
    });

    const alphaBytes = await fs.readFile(path.join(kitDir, "screenshots", "iphone-alpha-1290x2796.png"));
    assert.equal(readImageInfo(alphaBytes)?.hasAlpha, true);
    const strippedAlpha = await stripPngAlpha(alphaBytes);
    assert.equal(readImageInfo(strippedAlpha)?.hasAlpha, false);

    // 3. 校验生成的 IPA 与 AAB 能被二进制解析器读出真实版本号
    const ipaPath = path.join(kitDir, "artifacts", "FocusFlow-2.5.0-build250.ipa");
    const ipaInfo = await readIpaVersions(ipaPath);
    assert.deepEqual(ipaInfo, {
      ok: true,
      cfBundleShortVersionString: "2.5.0",
      cfBundleVersion: "250"
    });

    const aabPath = path.join(kitDir, "artifacts", "FocusFlow-2.5.0-vc250.aab");
    const aabInfo = await readAabVersions(aabPath);
    assert.deepEqual(aabInfo, {
      ok: true,
      versionCode: 250,
      versionName: "2.5.0"
    });

    // 4. 校验 Mock 商店引擎完整写链路：元数据推送 / 报错暗语 / IPA 上传轮询提审 / AAB 灰度发布
    assert.equal(mockListAppleApps().apps.length, 4);
    assert.equal(mockListGoogleApps().apps.length, 5);

    const icpErr = mockPushAppleMetadata({
      appleId: "6500100001",
      appStoreVersionId: "as_ver_ff_240",
      metadata: {
        defaultLocale: "zh-CN",
        primary: { description: "测试触发 [MOCK_ERR_ICP]" }
      }
    });
    assert.equal(icpErr.ok, false);
    assert.match(icpErr.reason || "", /ICP filing number/);

    const pushed = mockPushAppleMetadata({
      appleId: "6500100001",
      appStoreVersionId: "as_ver_ff_240",
      metadata: {
        defaultLocale: "zh-CN",
        primary: { appName: "FocusFlow Pro", description: "更新后的描述" },
        removedLocales: ["ja"]
      }
    });
    assert.equal(pushed.ok, true);
    const fetchedAfter = mockFetchAppleMetadata({ appleId: "6500100001", appStoreVersionId: "as_ver_ff_240" });
    assert.equal(fetchedAfter.ok, true);
    if (fetchedAfter.ok) {
      assert.equal(fetchedAfter.data.primary?.appName, "FocusFlow Pro");
      assert.equal("ja" in fetchedAfter.data.translations, false);
    }

    const uploadedIpa = await mockUploadAppleBuild({
      artifactPath: ipaPath,
      fileName: "FocusFlow-2.5.0-build250.ipa",
      appleId: "6500100001"
    });
    assert.equal(uploadedIpa.ok, true);
    const polled = await mockPollAppleBuild({
      appleId: "6500100001",
      buildVersion: "250",
      once: false
    });
    assert.equal(polled.ok && polled.status, "valid");
    if (polled.ok && polled.buildId) {
      const comp = mockSetAppleBuildCompliance({
        buildId: polled.buildId,
        exportCompliance: { usesNonExemptEncryption: false }
      });
      assert.equal(comp.ok, true);
      const submitted = mockSubmitAppleForReview({
        appleId: "6500100001",
        appStoreVersionId: "as_ver_ff_240",
        buildId: polled.buildId
      });
      assert.equal(submitted.ok, true);
    }

    const uploadedAab = await mockUploadGoogleBundle({
      packageName: "com.mockstudio.focusflow",
      artifactPath: aabPath
    });
    assert.equal(uploadedAab.ok && uploadedAab.versionCode, 250);
    const publishedGp = await mockPublishGoogle({
      artifactPath: "",
      packageName: "com.mockstudio.focusflow",
      track: "production",
      rollout: 0.25,
      versionString: "2.5.0",
      versionCode: 250
    });
    assert.equal(publishedGp.status, "submitted");
    const gpVersions = mockListGoogleVersions({ packageName: "com.mockstudio.focusflow" });
    assert.equal(gpVersions.versions[0]?.state, "IN_PROGRESS");
    assert.equal(gpVersions.versions[0]?.userFraction, 0.25);
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
    resetMockStoreForTests();
  }
});

test("mockStore requires remote localization or store listing before uploading screenshots for newly added locales", () => {
  resetMockStoreForTests();
  try {
    const tabletPng = buildGradientPng({
      width: 2048,
      height: 2732,
      topRgb: [37, 99, 235],
      bottomRgb: [109, 40, 217]
    });

    // 1. 未推送新增语言基础信息前，双端截图上传均拒绝（对齐真实 ASC / Google Play API）
    const rejectedApple = mockUploadAppleScreenshots({
      appleId: "6500100004",
      versionId: "as_ver_sk_110",
      localeCode: "fr-FR",
      images: [
        {
          shotId: "shot-fr-1",
          fileName: "ipad-fr-01.png",
          displayType: "APP_IPAD_PRO_3GEN_129",
          bytes: tabletPng,
          mimeType: "image/png"
        }
      ]
    });
    assert.equal(rejectedApple.ok, false);
    assert.match(rejectedApple.reason || "", /no version localization for fr-FR/);

    const rejectedGoogle = mockUploadGoogleScreenshots({
      packageName: "com.mockstudio.sketchpad.gp",
      language: "fr-FR",
      images: [
        {
          shotId: "shot-fr-1",
          fileName: "ipad-fr-01.png",
          imageType: "tenInchScreenshots",
          bytes: tabletPng,
          mimeType: "image/png"
        }
      ]
    });
    assert.equal(rejectedGoogle.ok, false);
    assert.match(rejectedGoogle.reason || "", /no store listing for fr-FR/);

    // 2. 先推送 basic 元数据建出远端语言条目后，双端新增语言截图上传成功并可回读
    assert.equal(
      mockPushAppleMetadata({
        appleId: "6500100004",
        appStoreVersionId: "as_ver_sk_110",
        section: "basic",
        metadata: {
          defaultLocale: "en-US",
          translations: {
            "fr-FR": {
              appName: "SketchPad Pro",
              subtitle: "Toile vectorielle iPad",
              description: "Toile vectorielle infinie pour Apple Pencil.",
              keywords: "croquis,dessin,vecteur"
            }
          }
        }
      }).ok,
      true
    );
    assert.equal(
      mockPushGoogleMetadata({
        packageName: "com.mockstudio.sketchpad.gp",
        section: "basic",
        metadata: {
          defaultLocale: "en-US",
          translations: {
            "fr-FR": {
              appName: "SketchPad Android",
              subtitle: "Toile vectorielle infinie pour stylet",
              description: "Toile vectorielle fluide pour tablettes Android."
            }
          }
        }
      }).ok,
      true
    );

    const uploadedApple = mockUploadAppleScreenshots({
      appleId: "6500100004",
      versionId: "as_ver_sk_110",
      localeCode: "fr-FR",
      images: [
        {
          shotId: "shot-fr-1",
          fileName: "ipad-fr-01.png",
          displayType: "APP_IPAD_PRO_3GEN_129",
          bytes: tabletPng,
          mimeType: "image/png"
        }
      ]
    });
    assert.equal(uploadedApple.ok, true);

    const uploadedGoogle = mockUploadGoogleScreenshots({
      packageName: "com.mockstudio.sketchpad.gp",
      language: "fr-FR",
      images: [
        {
          shotId: "shot-fr-1",
          fileName: "ipad-fr-01.png",
          imageType: "tenInchScreenshots",
          bytes: tabletPng,
          mimeType: "image/png"
        }
      ]
    });
    assert.equal(uploadedGoogle.ok, true);

    const appleAfter = mockFetchAppleMetadata({ appleId: "6500100004", appStoreVersionId: "as_ver_sk_110" });
    const googleAfter = mockFetchGoogleMetadata({ packageName: "com.mockstudio.sketchpad.gp" });
    assert.equal(
      appleAfter.ok && appleAfter.data.remoteAssets.screenshots.some((item) => item.locale === "fr-FR"),
      true
    );
    assert.equal(
      googleAfter.ok && googleAfter.data.remoteAssets.screenshots.some((item) => item.locale === "fr-FR"),
      true
    );
  } finally {
    resetMockStoreForTests();
  }
});
