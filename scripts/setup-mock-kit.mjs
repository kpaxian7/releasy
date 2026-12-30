import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const defaultKitDir = path.join(rootDir, "mock-kit");
const defaultMockUserDataDir = path.join(rootDir, ".mock-userdata");

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * 生成真实合法的渐变色块 PNG（无需任何第三方图像库，可被 shots:inspect 与 stripPngAlpha 完整解析）。
 * @param {{ width: number; height: number; topRgb: [number, number, number]; bottomRgb: [number, number, number]; alpha?: boolean }} opts
 */
export function buildGradientPng({ width, height, topRgb, bottomRgb, alpha = false }) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bitDepth
  ihdr[9] = alpha ? 6 : 2; // RGBA vs RGB

  const channels = alpha ? 4 : 3;
  const rowLen = 1 + width * channels;
  const raw = Buffer.alloc(rowLen * height);

  // 为控制生成耗时且保持清晰色块层次，按行线性插值并在中部绘制白色卡片区
  const cardLeft = Math.floor(width * 0.12);
  const cardRight = Math.floor(width * 0.88);
  const cardTop = Math.floor(height * 0.2);
  const cardBottom = Math.floor(height * 0.8);

  for (let y = 0; y < height; y += 1) {
    const t = height > 1 ? y / (height - 1) : 0;
    const baseR = Math.round(topRgb[0] + (bottomRgb[0] - topRgb[0]) * t);
    const baseG = Math.round(topRgb[1] + (bottomRgb[1] - topRgb[1]) * t);
    const baseB = Math.round(topRgb[2] + (bottomRgb[2] - topRgb[2]) * t);
    const rowOffset = y * rowLen;
    raw[rowOffset] = 0; // filter: None

    // 先构造背景整行，再覆盖中部卡片带，速度极快（2048×2732 仅几毫秒）
    const bgPixel = alpha
      ? Buffer.from([baseR, baseG, baseB, 235])
      : Buffer.from([baseR, baseG, baseB]);
    const cardPixel = alpha
      ? Buffer.from([
          Math.min(255, baseR + 42),
          Math.min(255, baseG + 42),
          Math.min(255, baseB + 42),
          255
        ])
      : Buffer.from([
          Math.min(255, baseR + 42),
          Math.min(255, baseG + 42),
          Math.min(255, baseB + 42)
        ]);

    const inCardY = y >= cardTop && y <= cardBottom;
    for (let x = 0; x < width; x += 1) {
      const px = inCardY && x >= cardLeft && x <= cardRight ? cardPixel : bgPixel;
      px.copy(raw, rowOffset + 1 + x * channels);
    }
  }

  const idat = zlib.deflateSync(raw, { level: 1 });
  const srgb = Buffer.from([0]);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("sRGB", srgb),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

function buildSingleEntryZip(entryName, payload) {
  const nameBuf = Buffer.from(entryName, "utf8");
  const compBuf = zlib.deflateRawSync(payload);

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(8, 8);
  localHeader.writeUInt32LE(compBuf.length, 18);
  localHeader.writeUInt32LE(payload.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);

  const cdOffset = 30 + nameBuf.length + compBuf.length;
  const cdHeader = Buffer.alloc(46);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(20, 4);
  cdHeader.writeUInt16LE(20, 6);
  cdHeader.writeUInt16LE(8, 10);
  cdHeader.writeUInt32LE(compBuf.length, 20);
  cdHeader.writeUInt32LE(payload.length, 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt32LE(0, 42);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdHeader.length + nameBuf.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([localHeader, nameBuf, compBuf, cdHeader, nameBuf, eocd]);
}

export function buildMockIpaBuffer({ versionString, buildVersion, bundleId = "com.mockstudio.focusflow" }) {
  const xmlPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key>
  <string>${bundleId}</string>
  <key>CFBundleName</key>
  <string>FocusFlow</string>
  <key>CFBundleShortVersionString</key>
  <string>${versionString}</string>
  <key>CFBundleVersion</key>
  <string>${buildVersion}</string>
</dict>
</plist>`;
  return buildSingleEntryZip("Payload/FocusFlow.app/Info.plist", Buffer.from(xmlPlist, "utf8"));
}

function encodeVarint(num) {
  let n = BigInt(num);
  const bytes = [];
  do {
    let b = Number(n & 0x7fn);
    n >>= 7n;
    if (n > 0n) b |= 0x80;
    bytes.push(b);
  } while (n > 0n);
  return Buffer.from(bytes);
}

function pbVarint(fieldNo, value) {
  return Buffer.concat([encodeVarint((fieldNo << 3) | 0), encodeVarint(value)]);
}

function pbBytes(fieldNo, buf) {
  const data = Buffer.isBuffer(buf) ? buf : Buffer.from(buf, "utf8");
  return Buffer.concat([encodeVarint((fieldNo << 3) | 2), encodeVarint(data.length), data]);
}

export function buildMockAabBuffer({ versionCode, versionName }) {
  const codePrim = pbVarint(6, versionCode);
  const codeItem = pbBytes(7, codePrim);
  const codeAttr = Buffer.concat([pbBytes(2, "versionCode"), pbVarint(5, 0x0101021b), pbBytes(6, codeItem)]);
  const nameAttr = Buffer.concat([pbBytes(2, "versionName"), pbBytes(3, versionName), pbVarint(5, 0x0101021c)]);
  const element = Buffer.concat([pbBytes(2, "manifest"), pbBytes(4, codeAttr), pbBytes(4, nameAttr)]);
  const manifestProto = pbBytes(1, element);
  return buildSingleEntryZip("base/manifest/AndroidManifest.xml", manifestProto);
}

function generateEcP8Pem() {
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return String(privateKey.export({ type: "pkcs8", format: "pem" }));
}

function generateGoogleServiceAccountJson() {
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = String(privateKey.export({ type: "pkcs8", format: "pem" }));
  return JSON.stringify(
    {
      type: "service_account",
      project_id: "mock-studio-sandbox",
      private_key_id: "mock7777aaaa8888bbbb9999cccc0000dddd1111",
      private_key: pem,
      client_email: "mock-publisher@mock-studio-sandbox.iam.gserviceaccount.com",
      client_id: "109876543210987654321",
      auth_uri: "https://accounts.google.com/o/oauth2/auth",
      token_uri: "https://oauth2.googleapis.com/token",
      auth_provider_x509_cert_url: "https://www.googleapis.com/oauth2/v1/certs",
      client_x509_cert_url:
        "https://www.googleapis.com/robot/v1/metadata/x509/mock-publisher%40mock-studio-sandbox.iam.gserviceaccount.com",
      universe_domain: "googleapis.com"
    },
    null,
    2
  );
}

const MOCK_GUIDE_MD = `# Releasy 本地全流程 Mock 测试包说明

本目录由 \`npm run mock:kit\` 自动生成，包含可通过真实格式解析器校验的测试密钥、各尺寸截图与安装包文件。
Mock 模式下使用独立的 \`.mock-userdata/\` 沙盒目录，**绝不会修改或污染你真实的本地账号凭据与草稿**。

## 1. 两种启动方式

- **直接测试应用配对 + 4 步发布工作台（已预置双端测试账号）**：
  \`\`\`bash
  npm run dev:mock
  \`\`\`
- **从零测试首次未绑定首页 + 引导页 + 上传密钥绑定全流程（每次启动自动清空沙盒）**：
  \`\`\`bash
  npm run dev:mock:fresh
  \`\`\`

## 2. 本目录测试文件清单

### \`credentials/\`（账号绑定与换密钥测试）
- \`AuthKey_MOCK99KEY1.p8\`：标准团队密钥文件（拖入或选择后会自动填入 \`Key ID: MOCK99KEY1\`；\`Issuer ID\` 可填 \`11111111-2222-3333-4444-555555555555\`）。
- \`AuthKey_ROTATE2KEY.p8\`：第二把团队密钥（用于在「账号与设置 → 更换密钥」测试同一 Issuer ID 下的平滑轮换迁移）。
- \`ApiKey_INDIV00001.p8\`：以 \`ApiKey_\` 开头的文件（用于测试绑定页「个人密钥」即时告警提示）。
- \`google-service-account.json\`：合法的 Google Cloud 服务账号 JSON 私钥文件。

### \`screenshots/\`（步骤 03 截图分类、多尺寸独立分组、透明通道剥离与尺寸拦截测试）
- \`iphone-69-01.png\` / \`iphone-69-02.png\`（\`1290×2796\`）：同时命中 App Store **iPhone 6.9″** 与 Google Play **手机截图**。
- \`iphone-65-01.png\`（\`1284×2778\`）：同时命中 App Store **iPhone 6.5″** 与 Google Play **手机截图**。
- \`iphone-55-01.png\`（\`1242×2208\`）：同时命中 App Store **iPhone 5.5″** 与 Google Play **手机截图**。
- \`ipad-13-01.png\`（\`2048×2732\`）：同时命中 App Store **iPad 13″** 与 Google Play **10 吋平板截图**。
- \`ipad-11-01.png\`（\`1668×2388\`）：同时命中 App Store **iPad 11″** 与 Google Play **10 吋平板截图**。
- \`android-tablet7-01.png\`（\`900×1440\`）：命中 Google Play **7 吋平板截图**（App Store 侧归入“其它尺寸”提示组）。
- \`google-feature-1024x500.png\`（\`1024×500\`）：Google Play 专属 **预览大图（Feature Graphic）**。
- \`iphone-alpha-1290x2796.png\`（\`1290×2796\` 带 Alpha 透明通道）：验证同步云端时自动白底剥离透明通道。
- \`custom-square-800x800.png\`（\`800×800\`）：验证非 App Store 标准尺寸时“仅 Google Play 接收、App Store 跳过”的提示。

### \`artifacts/\`（步骤 04 构建上传、轮询与版本解析测试）
- \`FocusFlow-2.4.0-build240.ipa\` / \`FocusFlow-2.5.0-build250.ipa\`：真实包含 \`Payload/FocusFlow.app/Info.plist\` 的 IPA 包（拖入后会走 \`UPLOADING → PROCESSING → VALID\` 模拟处理流）。
- \`FocusFlow-2.4.0-vc240.aab\` / \`FocusFlow-2.5.0-vc250.aab\`：真实包含 Protobuf \`AndroidManifest.xml\` 的 AAB 包。

## 3. 预置的 5 组典型应用测试场景

1. **FocusFlow - 番茄钟与专注笔记**（双端同名可配对 · 主流程全功能测试）：
   - App Store 含可编辑草稿 \`v2.4.0\`（含未填出口合规的 Build \`240\`、已填合规的 Build \`239\`、已过期 Build \`190\`）及线上只读版 \`v2.3.1\`；
   - Google Play 含草稿 \`v2.4.0\` 与 20% 分阶段灰度版 \`v2.3.1\`；
   - 日语（\`ja\`）故意未传线上截图，切到步骤 03 选「日语」可测试 **主语言截图回退视图**。
2. **PixelSnap - 智能修图室**（单端审核锁定 + 双端文案/语种差异测试）：
   - App Store \`v1.8.0\` 处于 \`IN_REVIEW\`（只读锁定），Google Play \`v1.8.0\` 处于 \`DRAFT\`（可编辑），且两端描述与语种故意不同，可测试双端差异提示与单端新建版本。
3. **NotePulse - 极简语音备忘**（提交前检查清单全项告警测试）：
   - \`v1.0.0\` 故意留空分类、关键词、隐私政策网址、截图、IDFA、构建包与审核联系人，切到步骤 04 可逐项测试检查清单的「去完善 / 去补齐」跳转。
4. **SketchPad Pro**（仅 App Store）+ **SketchPad Android**（仅 Google Play）：
   - 名称不同但相近，可测试待绑定列表中的「+ 在 Google Play 里选一个配对」抽屉及「名称相近」推荐，或先单端绑定再从 \`···\` 菜单「补绑」。
5. **CloudVault Backup**（仅 Google Play，且仅有已完结版本 \`1.0.4\`）：
   - 测试单端纯 Android 绑定及通过左侧栏「+ 新建版本」开启新草稿发布。

## 4. 商店报错弹窗（StoreErrorModal）触发暗语

在任意可编辑应用的 **描述 / 更新说明 / 审核备注** 中填入以下标记后点击「同步云端」或「提交审核」，可触发对应的高优报错引导弹窗：
- \`[MOCK_ERR_ICP]\`：模拟中国大陆区缺少 ICP 备案号报错弹窗
- \`[MOCK_ERR_AGREEMENT]\`：模拟 Apple 开发者协议/税务待签署 403 报错弹窗
- \`[MOCK_ERR_IN_REVIEW]\`：模拟 Google Play 已有变更在审（\`CHANGES_ALREADY_IN_REVIEW\`）保护拦截提示
`;

/**
 * @param {{ kitDir?: string; mockUserDataDir?: string; fresh?: boolean; quiet?: boolean }} [opts]
 */
export async function generateMockKit(opts = {}) {
  const kitDir = opts.kitDir || defaultKitDir;
  const mockUserDataDir = opts.mockUserDataDir || defaultMockUserDataDir;
  const fresh = Boolean(opts.fresh);

  if (fresh) {
    await fs.rm(mockUserDataDir, { recursive: true, force: true });
  }

  const credDir = path.join(kitDir, "credentials");
  const shotsDir = path.join(kitDir, "screenshots");
  const artifactsDir = path.join(kitDir, "artifacts");
  await Promise.all([
    fs.mkdir(credDir, { recursive: true }),
    fs.mkdir(shotsDir, { recursive: true }),
    fs.mkdir(artifactsDir, { recursive: true })
  ]);

  const readmePath = path.join(kitDir, "README.md");
  const markerPath = path.join(credDir, "google-service-account.json");
  const alreadyGenerated = await fs
    .stat(markerPath)
    .then(() => true)
    .catch(() => false);

  if (!alreadyGenerated || fresh) {
    await Promise.all([
      fs.writeFile(path.join(credDir, "AuthKey_MOCK99KEY1.p8"), generateEcP8Pem(), "utf8"),
      fs.writeFile(path.join(credDir, "AuthKey_ROTATE2KEY.p8"), generateEcP8Pem(), "utf8"),
      fs.writeFile(path.join(credDir, "ApiKey_INDIV00001.p8"), generateEcP8Pem(), "utf8"),
      fs.writeFile(markerPath, generateGoogleServiceAccountJson(), "utf8"),
      fs.writeFile(
        path.join(shotsDir, "iphone-69-01.png"),
        buildGradientPng({ width: 1290, height: 2796, topRgb: [37, 99, 235], bottomRgb: [124, 58, 237] })
      ),
      fs.writeFile(
        path.join(shotsDir, "iphone-69-02.png"),
        buildGradientPng({ width: 1290, height: 2796, topRgb: [15, 118, 110], bottomRgb: [37, 99, 235] })
      ),
      fs.writeFile(
        path.join(shotsDir, "ipad-13-01.png"),
        buildGradientPng({ width: 2048, height: 2732, topRgb: [79, 70, 229], bottomRgb: [14, 165, 233] })
      ),
      fs.writeFile(
        path.join(shotsDir, "google-feature-1024x500.png"),
        buildGradientPng({ width: 1024, height: 500, topRgb: [30, 58, 138], bottomRgb: [109, 40, 217] })
      ),
      fs.writeFile(
        path.join(shotsDir, "iphone-alpha-1290x2796.png"),
        buildGradientPng({
          width: 1290,
          height: 2796,
          topRgb: [236, 72, 153],
          bottomRgb: [249, 115, 22],
          alpha: true
        })
      ),
      fs.writeFile(
        path.join(shotsDir, "custom-square-800x800.png"),
        buildGradientPng({ width: 800, height: 800, topRgb: [51, 65, 85], bottomRgb: [15, 23, 42] })
      ),
      fs.writeFile(
        path.join(artifactsDir, "FocusFlow-2.4.0-build240.ipa"),
        buildMockIpaBuffer({ versionString: "2.4.0", buildVersion: "240" })
      ),
      fs.writeFile(
        path.join(artifactsDir, "FocusFlow-2.5.0-build250.ipa"),
        buildMockIpaBuffer({ versionString: "2.5.0", buildVersion: "250" })
      ),
      fs.writeFile(
        path.join(artifactsDir, "FocusFlow-2.4.0-vc240.aab"),
        buildMockAabBuffer({ versionCode: 240, versionName: "2.4.0" })
      ),
      fs.writeFile(
        path.join(artifactsDir, "FocusFlow-2.5.0-vc250.aab"),
        buildMockAabBuffer({ versionCode: 250, versionName: "2.5.0" })
      )
    ]);
  }

  const extraShots = [
    {
      name: "iphone-65-01.png",
      opts: { width: 1284, height: 2778, topRgb: /** @type {[number, number, number]} */ ([37, 99, 235]), bottomRgb: /** @type {[number, number, number]} */ ([8, 145, 178]) }
    },
    {
      name: "iphone-55-01.png",
      opts: { width: 1242, height: 2208, topRgb: /** @type {[number, number, number]} */ ([2, 132, 199]), bottomRgb: /** @type {[number, number, number]} */ ([67, 56, 202]) }
    },
    {
      name: "ipad-11-01.png",
      opts: { width: 1668, height: 2388, topRgb: /** @type {[number, number, number]} */ ([3, 105, 161]), bottomRgb: /** @type {[number, number, number]} */ ([79, 70, 229]) }
    },
    {
      name: "android-tablet7-01.png",
      opts: { width: 900, height: 1440, topRgb: /** @type {[number, number, number]} */ ([4, 120, 87]), bottomRgb: /** @type {[number, number, number]} */ ([2, 132, 199]) }
    }
  ];
  await Promise.all(
    extraShots.map(async ({ name, opts: shotOpts }) => {
      const targetPath = path.join(shotsDir, name);
      const exists = fresh
        ? false
        : await fs
            .stat(targetPath)
            .then(() => true)
            .catch(() => false);
      if (!exists) {
        await fs.writeFile(targetPath, buildGradientPng(shotOpts));
      }
    })
  );

  await fs.writeFile(readmePath, MOCK_GUIDE_MD, "utf8");

  if (!opts.quiet) {
    console.log(
      `[mock-kit] Ready at ${kitDir}${fresh ? ` (cleared sandbox ${mockUserDataDir})` : ""}`
    );
  }
  return { kitDir, mockUserDataDir };
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const fresh = process.argv.includes("--fresh");
  await generateMockKit({ fresh });
}
