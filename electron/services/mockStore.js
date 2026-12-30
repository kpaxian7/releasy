import { sliceUnicode } from "../../shared/limits.js";
import { STORE_LOCALES } from "../../shared/locales.js";
import { readIpaVersions } from "../adapters/apple/builds.js";
import { readAabVersions } from "../adapters/google/bundles.js";
import { readAiTranslationRuntime } from "./aiConfig.js";
import {
  deriveAppleAccountId,
  deriveGoogleAccountId,
  listAccounts,
  persistAccountWithSecrets,
  summarizeAppleAccount,
  summarizeGoogleAccount
} from "./accounts.js";
import { saveAccountAppCache } from "./appCache.js";
import { getElectronModule } from "./electronRuntime.js";

/**
 * 本地全流程沙盒 Mock 商店引擎（仅在非打包开发态且 RELEASY_MOCK=1 时生效）：
 * - 零外部网络请求（不连 App Store Connect / Google Play Console），完全隔离在独立 .mock-userdata；
 * - 完整保留本机文件白名单校验、.p8/.json 密钥格式校验、PNG 尺寸解析与去透明通道、IPA/AAB 二进制包解析；
 * - 支持可变内存态：元数据推送、语种增删、截图上传/排序/删除、新建与改名版本、构建上传轮询、合规设置、灰度比例与提审状态流转。
 */

/**
 * 打包态强制关闭 Mock 模式，确保生产安装包无法通过环境变量绕过真实商店鉴权。
 * @param {{ isPackaged?: boolean }} [opts]
 */
export function isMockMode(opts = {}) {
  const packaged =
    typeof opts.isPackaged === "boolean"
      ? opts.isPackaged
      : Boolean(getElectronModule()?.app?.isPackaged);
  if (packaged) return false;
  return process.env.RELEASY_MOCK === "1";
}

function svgDataUrl(svg) {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg.trim())}`;
}

function makeAppIcon(bg1, bg2, glyph) {
  return svgDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${bg1}" />
          <stop offset="100%" stop-color="${bg2}" />
        </linearGradient>
      </defs>
      <rect width="256" height="256" rx="56" fill="url(#g)" />
      <text x="128" y="148" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="88" font-weight="700" fill="#ffffff">${glyph}</text>
    </svg>
  `);
}

function makeMockShotUrl({ width, height, bg1, bg2, badge, title, subtitle }) {
  const isBanner = width > height * 1.35;
  const cx = Math.round(width / 2);
  if (isBanner) {
    const titleSize = Math.max(36, Math.round(height * 0.11));
    const subSize = Math.max(20, Math.round(height * 0.056));
    const badgeText = badge || "GOOGLE PLAY FEATURE";
    return svgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
        <defs>
          <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="${bg1}" />
            <stop offset="100%" stop-color="${bg2}" />
          </linearGradient>
        </defs>
        <rect width="${width}" height="${height}" fill="url(#bg)" />
        <circle cx="${Math.round(width * 0.85)}" cy="${Math.round(height * 0.2)}" r="${Math.round(height * 0.45)}" fill="rgba(255,255,255,0.08)" />
        <rect x="64" y="${Math.round(height * 0.18)}" width="240" height="40" rx="20" fill="rgba(255,255,255,0.18)" />
        <text x="184" y="${Math.round(height * 0.18) + 26}" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="17" font-weight="600" letter-spacing="1" fill="#ffffff">${badgeText}</text>
        <text x="64" y="${Math.round(height * 0.54)}" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="${titleSize}" font-weight="700" fill="#ffffff">${title}</text>
        <text x="64" y="${Math.round(height * 0.72)}" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="${subSize}" fill="rgba(255,255,255,0.86)">${subtitle}</text>
        <rect x="${Math.round(width * 0.64)}" y="${Math.round(height * 0.16)}" width="${Math.round(width * 0.3)}" height="${Math.round(height * 0.68)}" rx="24" fill="rgba(15,23,42,0.34)" stroke="rgba(255,255,255,0.28)" stroke-width="3" />
        <rect x="${Math.round(width * 0.67)}" y="${Math.round(height * 0.28)}" width="${Math.round(width * 0.18)}" height="20" rx="10" fill="rgba(255,255,255,0.75)" />
        <rect x="${Math.round(width * 0.67)}" y="${Math.round(height * 0.4)}" width="${Math.round(width * 0.24)}" height="14" rx="7" fill="rgba(255,255,255,0.36)" />
        <rect x="${Math.round(width * 0.67)}" y="${Math.round(height * 0.52)}" width="${Math.round(width * 0.24)}" height="88" rx="14" fill="rgba(255,255,255,0.16)" />
      </svg>
    `);
  }

  const titleSize = Math.max(32, Math.round(Math.min(width, height) * 0.064));
  const subSize = Math.max(20, Math.round(Math.min(width, height) * 0.036));
  const pillW = Math.round(width * 0.44);
  const pillH = Math.max(40, Math.round(height * 0.026));
  const pillY = Math.round(height * 0.065);
  const frameX = Math.round(width * 0.09);
  const frameY = Math.round(height * 0.27);
  const frameW = Math.round(width * 0.82);
  const frameH = Math.round(height * 0.67);
  const innerX = frameX + Math.round(frameW * 0.07);
  const innerW = Math.round(frameW * 0.86);
  const badgeLabel = badge || `${width}×${height}`;

  return svgDataUrl(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${bg1}" />
          <stop offset="100%" stop-color="${bg2}" />
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#bg)" />
      <circle cx="${Math.round(width * 0.86)}" cy="${Math.round(height * 0.1)}" r="${Math.round(width * 0.28)}" fill="rgba(255,255,255,0.09)" />
      <rect x="${Math.round(cx - pillW / 2)}" y="${pillY}" width="${pillW}" height="${pillH}" rx="${Math.round(pillH / 2)}" fill="rgba(255,255,255,0.2)" />
      <text x="${cx}" y="${Math.round(pillY + pillH * 0.67)}" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="${Math.max(18, Math.round(pillH * 0.44))}" font-weight="600" fill="#ffffff">${badgeLabel}</text>
      <text x="${cx}" y="${Math.round(height * 0.165)}" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="${titleSize}" font-weight="700" fill="#ffffff">${title}</text>
      <text x="${cx}" y="${Math.round(height * 0.215)}" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="${subSize}" fill="rgba(255,255,255,0.86)">${subtitle}</text>
      <rect x="${frameX}" y="${frameY}" width="${frameW}" height="${frameH}" rx="56" fill="rgba(15,23,42,0.42)" stroke="rgba(255,255,255,0.32)" stroke-width="6" />
      <rect x="${Math.round(cx - frameW * 0.12)}" y="${frameY + 24}" width="${Math.round(frameW * 0.24)}" height="16" rx="8" fill="rgba(255,255,255,0.28)" />
      <rect x="${innerX}" y="${frameY + Math.round(frameH * 0.1)}" width="${innerW}" height="${Math.round(frameH * 0.24)}" rx="28" fill="rgba(255,255,255,0.18)" />
      <rect x="${innerX + 28}" y="${frameY + Math.round(frameH * 0.15)}" width="${Math.round(innerW * 0.48)}" height="24" rx="12" fill="rgba(255,255,255,0.82)" />
      <rect x="${innerX + 28}" y="${frameY + Math.round(frameH * 0.21)}" width="${Math.round(innerW * 0.72)}" height="16" rx="8" fill="rgba(255,255,255,0.42)" />
      <rect x="${innerX}" y="${frameY + Math.round(frameH * 0.38)}" width="${Math.round(innerW * 0.47)}" height="${Math.round(frameH * 0.25)}" rx="26" fill="rgba(255,255,255,0.14)" />
      <rect x="${innerX + Math.round(innerW * 0.53)}" y="${frameY + Math.round(frameH * 0.38)}" width="${Math.round(innerW * 0.47)}" height="${Math.round(frameH * 0.25)}" rx="26" fill="rgba(255,255,255,0.14)" />
      <rect x="${innerX}" y="${frameY + Math.round(frameH * 0.67)}" width="${innerW}" height="${Math.round(frameH * 0.24)}" rx="28" fill="rgba(255,255,255,0.12)" />
    </svg>
  `);
}

function makeAppleMockSet({ idPrefix, setId, locale, displayType, width, height, badge, cards }) {
  return cards.map((card, idx) => ({
    id: `${idPrefix}_${idx + 1}`,
    setId,
    locale,
    label: displayType,
    fileName: `${idPrefix}-${String(idx + 1).padStart(2, "0")}.png`,
    url: makeMockShotUrl({
      width,
      height,
      bg1: card.bg1,
      bg2: card.bg2,
      badge: `${badge} · #${idx + 1}`,
      title: card.title,
      subtitle: card.subtitle
    }),
    state: "COMPLETE"
  }));
}

function makeGoogleMockSet({ idPrefix, locale, imageType, width, height, badge, cards }) {
  return cards.map((card, idx) => ({
    id: `${idPrefix}_${idx + 1}`,
    locale,
    label: imageType,
    fileName: `${idPrefix}-${String(idx + 1).padStart(2, "0")}.png`,
    url: makeMockShotUrl({
      width,
      height,
      bg1: card.bg1,
      bg2: card.bg2,
      badge: imageType === "featureGraphic" ? badge : `${badge} · #${idx + 1}`,
      title: card.title,
      subtitle: card.subtitle
    })
  }));
}

function clone(value) {
  return structuredClone(value);
}

const EDITABLE_APPLE_STATES = new Set([
  "PREPARE_FOR_SUBMISSION",
  "DEVELOPER_REJECTED",
  "REJECTED",
  "METADATA_REJECTED",
  "INVALID_BINARY"
]);

function isAppleEditable(state) {
  return EDITABLE_APPLE_STATES.has(String(state || "").toUpperCase());
}

/**
 * 检查是否包含用于测试 StoreErrorModal 的特殊触发词：
 * - [MOCK_ERR_ICP] -> 模拟中国大陆区缺少 ICP 备案号
 * - [MOCK_ERR_AGREEMENT] -> 模拟 Apple 待签署协议/税务更新 403
 * - [MOCK_ERR_IN_REVIEW] -> 模拟 Google Play CHANGES_ALREADY_IN_REVIEW
 */
function checkMockErrorTrigger(...texts) {
  const joined = texts.filter(Boolean).join("\n");
  if (joined.includes("[MOCK_ERR_ICP]")) {
    return "App Store Connect API 409 ENTITY_ERROR.ATTRIBUTE.INVALID: ICP filing number is required for distribution in China mainland.";
  }
  if (joined.includes("[MOCK_ERR_AGREEMENT]")) {
    return "App Store Connect API 403 FORBIDDEN_ERROR: An updated Program License Agreement must be signed in Agreements, Tax, and Banking.";
  }
  if (joined.includes("[MOCK_ERR_IN_REVIEW]")) {
    return "CHANGES_ALREADY_IN_REVIEW: Changes cannot be sent for review automatically because another change is currently in review.";
  }
  return null;
}

function buildInitialMockState() {
  const icons = {
    focus: makeAppIcon("#2563eb", "#7c3aed", "FF"),
    pixel: makeAppIcon("#ec4899", "#f97316", "PS"),
    pixelGp: makeAppIcon("#8b5cf6", "#06b6d4", "PA"),
    note: makeAppIcon("#059669", "#0d9488", "NP"),
    sketch: makeAppIcon("#4f46e5", "#06b6d4", "SK"),
    sketchGp: makeAppIcon("#0d9488", "#10b981", "SA"),
    vault: makeAppIcon("#334155", "#0f172a", "CV")
  };

  return {
    seq: 1000,
    /** @type {Record<string, any>} */
    appleApps: {
      "6500100001": {
        id: "6500100001",
        appleId: "6500100001",
        name: "FocusFlow - 番茄钟与专注笔记",
        bundleId: "com.mockstudio.focusflow",
        platform: "IOS",
        appIconUrl: icons.focus,
        defaultLocale: "zh-CN",
        primaryCategoryId: "PRODUCTIVITY",
        secondaryCategoryId: "UTILITIES",
        contentRightsDeclaration: "DOES_NOT_USE_THIRD_PARTY_CONTENT",
        encryptionDeclarations: [
          {
            id: "enc_decl_focus_01",
            codeValue: "ENC-FF-2026-STD",
            documentName: "FocusFlow Standard HTTPS Declaration.pdf",
            state: "APPROVED",
            uploadedDate: "2026-10-01T08:00:00Z",
            exempt: true,
            usesEncryption: true,
            platform: "IOS"
          }
        ],
        builds: [
          {
            id: "as_build_240",
            buildVersion: "240",
            versionString: "2.4.0",
            processingState: "VALID",
            uploadedDate: new Date(Date.now() - 2 * 3600_000).toISOString(),
            usesNonExemptEncryption: null,
            expired: false
          },
          {
            id: "as_build_239",
            buildVersion: "239",
            versionString: "2.4.0",
            processingState: "VALID",
            uploadedDate: new Date(Date.now() - 26 * 3600_000).toISOString(),
            usesNonExemptEncryption: false,
            expired: false
          },
          {
            id: "as_build_190",
            buildVersion: "190",
            versionString: "2.3.1",
            processingState: "VALID",
            uploadedDate: "2026-08-01T10:00:00Z",
            usesNonExemptEncryption: false,
            expired: true
          }
        ],
        versions: [
          {
            id: "as_ver_ff_240",
            versionString: "2.4.0",
            state: "PREPARE_FOR_SUBMISSION",
            platform: "IOS",
            releaseType: "AFTER_APPROVAL",
            createdDate: new Date(Date.now() - 24 * 3600_000).toISOString(),
            copyright: "© 2026 Mock Studio Inc.",
            usesIdfa: false,
            phasedReleaseEnabled: true,
            phasedReleaseState: "INACTIVE",
            selectedBuildId: "",
            reviewDetail: {
              id: "rev_ff_240",
              contactFirstName: "Zelong",
              contactLastName: "Wang",
              contactPhone: "+86 13800138000",
              contactEmail: "review@mockstudio.dev",
              demoAccountRequired: true,
              demoAccountName: "reviewer@mockstudio.dev",
              demoAccountPassword: "MockDemo#2026",
              notes: "测试账号已预置 Pro 订阅权限，点击首页右上角即可体验番茄统计与专注白噪音。"
            },
            locales: {
              "zh-CN": {
                appName: "FocusFlow - 番茄钟与专注笔记",
                subtitle: "沉浸式计时、白噪音与任务复盘",
                promotionalText: "全新 2.4 版本：新增桌面实时活动计时与周度专注热力图。",
                description:
                  "FocusFlow 将极简番茄工作法与轻量级双向链接笔记融为一体。\n\n核心特性：\n• 沉浸专注计时：支持灵动岛与桌面小组件实时展示剩余时长\n• 自然环境白噪音：雨声、篝火、咖啡馆等 12 种无损混音\n• 每日复盘热力图：按标签自动汇总每周深度工作时长，支持离线导出 Markdown",
                keywords: "番茄钟,专注,计时器,时间管理,学习打卡,白噪音,笔记,GTD",
                releaseNotes: "1. 新增桌面专注热力图小组件\n2. 优化离线数据同步速度与深色模式对比度\n3. 修复跨午夜计时的统计跨天偏移问题",
                websiteUrl: "https://focusflow.mockstudio.dev",
                supportUrl: "https://focusflow.mockstudio.dev/support",
                privacyUrl: "https://focusflow.mockstudio.dev/privacy",
                privacyChoicesUrl: ""
              },
              "en-US": {
                appName: "FocusFlow: Pomodoro & Notes",
                subtitle: "Deep work timer & white noise",
                promotionalText: "New in 2.4: Live Activities timer and weekly deep-work heatmaps!",
                description:
                  "FocusFlow combines a distraction-free Pomodoro timer with lightweight markdown notes.\n\nHighlights:\n• Live Activities & Home Screen widgets\n• 12 lossless ambient soundscapes\n• Weekly focus heatmaps with local-first Markdown export",
                keywords: "pomodoro,focus,timer,study,productivity,ambient,notes,deepwork",
                releaseNotes: "1. Added weekly focus heatmap widgets\n2. Faster offline sync and refined dark mode contrast\n3. Fixed midnight session rollover metrics",
                websiteUrl: "https://focusflow.mockstudio.dev/en",
                supportUrl: "https://focusflow.mockstudio.dev/en/support",
                privacyUrl: "https://focusflow.mockstudio.dev/en/privacy",
                privacyChoicesUrl: ""
              },
              ja: {
                appName: "FocusFlow - ポモドーロ集中タイマー",
                subtitle: "作業用BGMとシンプルな集中記録",
                promotionalText: "v2.4アップデート：週間ヒートマップウィジェットを追加しました。",
                description:
                  "FocusFlowは、シンプルなポモドーロ・タイマーと軽量メモを組み合わせた集中支援アプリです。\n\n• ロック画面・ウィジェットでのリアルタイム計測\n• 12種類の環境音ミキサー\n• 週間集中ヒートマップとMarkdownエクスポート",
                keywords: "ポモドーロ,集中,タイマー,勉強,作業用BGM,習慣,メモ",
                releaseNotes: "1. 週間集中ヒートマップウィジェットを追加\n2. ダークモードの視認性を改善",
                websiteUrl: "https://focusflow.mockstudio.dev/ja",
                supportUrl: "https://focusflow.mockstudio.dev/ja/support",
                privacyUrl: "https://focusflow.mockstudio.dev/ja/privacy",
                privacyChoicesUrl: ""
              }
            },
            screenshots: [
              ...makeAppleMockSet({
                idPrefix: "as_shot_ff_zh_69",
                setId: "as_set_ff_zh_69",
                locale: "zh-CN",
                displayType: "APP_IPHONE_67",
                width: 1290,
                height: 2796,
                badge: "iPhone 6.9″ · zh-CN",
                cards: [
                  { bg1: "#1d4ed8", bg2: "#4f46e5", title: "沉浸番茄专注计时", subtitle: "灵动岛与锁屏实时同步剩余时长" },
                  { bg1: "#6d28d9", bg2: "#2563eb", title: "每周深度工作热力图", subtitle: "按项目标签自动聚合专注时长" },
                  { bg1: "#0f766e", bg2: "#0284c7", title: "12 种无损环境白噪音", subtitle: "雨声、篝火、咖啡馆自由混音" },
                  { bg1: "#312e81", bg2: "#7c3aed", title: "轻量双向链接复盘笔记", subtitle: "离线优先 · 一键导出 Markdown" }
                ]
              }),
              ...makeAppleMockSet({
                idPrefix: "as_shot_ff_zh_65",
                setId: "as_set_ff_zh_65",
                locale: "zh-CN",
                displayType: "APP_IPHONE_65",
                width: 1284,
                height: 2778,
                badge: "iPhone 6.5″ · zh-CN",
                cards: [
                  { bg1: "#2563eb", bg2: "#0891b2", title: "极简无干扰时钟", subtitle: "全屏翻页钟与呼吸灯动效" },
                  { bg1: "#4338ca", bg2: "#7e22ce", title: "每日目标打卡追踪", subtitle: "连续专注勋章与时段分布统计" },
                  { bg1: "#0d9488", bg2: "#2563eb", title: "桌面交互小组件", subtitle: "不进应用一键开启 25 分钟番茄" }
                ]
              }),
              ...makeAppleMockSet({
                idPrefix: "as_shot_ff_zh_55",
                setId: "as_set_ff_zh_55",
                locale: "zh-CN",
                displayType: "APP_IPHONE_55",
                width: 1242,
                height: 2208,
                badge: "iPhone 5.5″ · zh-CN",
                cards: [
                  { bg1: "#0284c7", bg2: "#4338ca", title: "小屏沉浸番茄钟", subtitle: "紧凑布局单手轻松掌控" },
                  { bg1: "#7c3aed", bg2: "#db2777", title: "自定义专注节拍", subtitle: "支持 25/5、50/10 与心流正计时" },
                  { bg1: "#059669", bg2: "#0284c7", title: "周度复盘趋势报告", subtitle: "效率波峰时段一目了然" }
                ]
              }),
              ...makeAppleMockSet({
                idPrefix: "as_shot_ff_zh_ipad13",
                setId: "as_set_ff_zh_ipad13",
                locale: "zh-CN",
                displayType: "APP_IPAD_PRO_3GEN_129",
                width: 2048,
                height: 2732,
                badge: "iPad 13″ · zh-CN",
                cards: [
                  { bg1: "#0f766e", bg2: "#2563eb", title: "分屏专注与双链笔记", subtitle: "左屏计时混音 · 右屏大纲速记" },
                  { bg1: "#3730a3", bg2: "#0369a1", title: "全局键盘快捷键操控", subtitle: "外接妙控键盘效率翻倍" },
                  { bg1: "#1e40af", bg2: "#6d28d9", title: "年度知识图谱与热力看板", subtitle: "本地加密存储，零云端依赖" }
                ]
              }),
              ...makeAppleMockSet({
                idPrefix: "as_shot_ff_zh_ipad11",
                setId: "as_set_ff_zh_ipad11",
                locale: "zh-CN",
                displayType: "APP_IPAD_PRO_3GEN_11",
                width: 1668,
                height: 2388,
                badge: "iPad 11″ · zh-CN",
                cards: [
                  { bg1: "#0369a1", bg2: "#4f46e5", title: "随行学习专注工作台", subtitle: "课堂笔记与番茄时段自动关联" },
                  { bg1: "#047857", bg2: "#0f766e", title: "无损白噪音空间声场", subtitle: "自由叠加多轨自然雨林音效" }
                ]
              }),
              ...makeAppleMockSet({
                idPrefix: "as_shot_ff_en_69",
                setId: "as_set_ff_en_69",
                locale: "en-US",
                displayType: "APP_IPHONE_67",
                width: 1290,
                height: 2796,
                badge: "iPhone 6.9″ · en-US",
                cards: [
                  { bg1: "#1e40af", bg2: "#7c3aed", title: "Stay in Deep Flow", subtitle: "Live Activities & Dynamic Island timer" },
                  { bg1: "#0f766e", bg2: "#2563eb", title: "Weekly Focus Heatmaps", subtitle: "Visualize deep work streaks by tag" },
                  { bg1: "#4c1d95", bg2: "#2563eb", title: "12 Lossless Soundscapes", subtitle: "Mix rain, fireplace & cafe ambience" }
                ]
              }),
              ...makeAppleMockSet({
                idPrefix: "as_shot_ff_en_ipad13",
                setId: "as_set_ff_en_ipad13",
                locale: "en-US",
                displayType: "APP_IPAD_PRO_3GEN_129",
                width: 2048,
                height: 2732,
                badge: "iPad 13″ · en-US",
                cards: [
                  { bg1: "#1d4ed8", bg2: "#0d9488", title: "Split-View Notes & Timer", subtitle: "Local-first Markdown knowledge graph" },
                  { bg1: "#312e81", bg2: "#6d28d9", title: "Keyboard-First Workflow", subtitle: "Instant shortcuts for iPad Pro" }
                ]
              })
            ]
          },
          {
            id: "as_ver_ff_231",
            versionString: "2.3.1",
            state: "READY_FOR_SALE",
            platform: "IOS",
            releaseType: "AFTER_APPROVAL",
            createdDate: "2026-11-10T09:30:00Z",
            copyright: "© 2026 Mock Studio Inc.",
            usesIdfa: false,
            phasedReleaseEnabled: false,
            phasedReleaseState: "COMPLETE",
            selectedBuildId: "as_build_190",
            reviewDetail: null,
            locales: {
              "zh-CN": {
                appName: "FocusFlow - 番茄钟与专注笔记",
                subtitle: "沉浸式计时、白噪音与任务复盘",
                promotionalText: "稳定版 2.3.1 已全量上线。",
                description: "FocusFlow 线上已上架版本（用于测试只读锁定视图）。",
                keywords: "番茄钟,专注,计时器,白噪音",
                releaseNotes: "修复若干已知问题并提升稳定性。",
                websiteUrl: "https://focusflow.mockstudio.dev",
                supportUrl: "https://focusflow.mockstudio.dev/support",
                privacyUrl: "https://focusflow.mockstudio.dev/privacy",
                privacyChoicesUrl: ""
              }
            },
            screenshots: []
          }
        ]
      },
      "6500100002": {
        id: "6500100002",
        appleId: "6500100002",
        name: "PixelSnap - 智能修图室",
        bundleId: "com.mockstudio.pixelsnap",
        platform: "IOS",
        appIconUrl: icons.pixel,
        defaultLocale: "zh-CN",
        primaryCategoryId: "PHOTO_AND_VIDEO",
        secondaryCategoryId: "GRAPHICS_AND_DESIGN",
        contentRightsDeclaration: "DOES_NOT_USE_THIRD_PARTY_CONTENT",
        encryptionDeclarations: [],
        builds: [
          {
            id: "as_build_ps_180",
            buildVersion: "180",
            versionString: "1.8.0",
            processingState: "VALID",
            uploadedDate: new Date(Date.now() - 12 * 3600_000).toISOString(),
            usesNonExemptEncryption: false,
            expired: false
          }
        ],
        versions: [
          {
            id: "as_ver_ps_180",
            versionString: "1.8.0",
            state: "IN_REVIEW",
            platform: "IOS",
            releaseType: "MANUAL",
            createdDate: new Date(Date.now() - 18 * 3600_000).toISOString(),
            copyright: "© 2026 Mock Studio Inc.",
            usesIdfa: false,
            phasedReleaseEnabled: false,
            phasedReleaseState: "",
            selectedBuildId: "as_build_ps_180",
            reviewDetail: null,
            locales: {
              "zh-CN": {
                appName: "PixelSnap - 智能修图室",
                subtitle: "端侧无损抠图与胶片调色",
                promotionalText: "iOS 端正在审核中（用于测试单端审核锁定 + 双端文案差异对比）。",
                description: "PixelSnap iOS 版采用 CoreML 端侧推理，毫秒级完成发丝级人像与商品抠图。",
                keywords: "修图,抠图,滤镜,胶片,摄影,相册",
                releaseNotes: "新增 8 款复古胶片预设与批量导出。",
                websiteUrl: "https://pixelsnap.mockstudio.dev",
                supportUrl: "https://pixelsnap.mockstudio.dev/support",
                privacyUrl: "https://pixelsnap.mockstudio.dev/privacy",
                privacyChoicesUrl: ""
              },
              "en-US": {
                appName: "PixelSnap Photo Studio",
                subtitle: "On-device cutout & film looks",
                promotionalText: "",
                description: "Instant on-device subject cutout and analog film color grading.",
                keywords: "photo,editor,cutout,film,filter",
                releaseNotes: "Added 8 analog film presets and batch export.",
                websiteUrl: "https://pixelsnap.mockstudio.dev",
                supportUrl: "https://pixelsnap.mockstudio.dev/support",
                privacyUrl: "https://pixelsnap.mockstudio.dev/privacy",
                privacyChoicesUrl: ""
              }
            },
            screenshots: [
              ...makeAppleMockSet({
                idPrefix: "as_shot_ps_zh_69",
                setId: "as_set_ps_zh_67",
                locale: "zh-CN",
                displayType: "APP_IPHONE_67",
                width: 1290,
                height: 2796,
                badge: "iPhone 6.9″ · zh-CN",
                cards: [
                  { bg1: "#ea580c", bg2: "#db2777", title: "发丝级无损 AI 抠图", subtitle: "CoreML 端侧毫秒级主体分离" },
                  { bg1: "#9333ea", bg2: "#e11d48", title: "复古胶片调色实验室", subtitle: "内置 32 款经典负片与颗粒曲线" },
                  { bg1: "#0284c7", bg2: "#7c3aed", title: "RAW 批量精修流水线", subtitle: "百张商品图一键统一光影背景" },
                  { bg1: "#1e293b", bg2: "#475569", title: "100% 离线隐私安全", subtitle: "照片绝不上传云端服务器" }
                ]
              }),
              ...makeAppleMockSet({
                idPrefix: "as_shot_ps_zh_65",
                setId: "as_set_ps_zh_65",
                locale: "zh-CN",
                displayType: "APP_IPHONE_65",
                width: 1284,
                height: 2778,
                badge: "iPhone 6.5″ · zh-CN",
                cards: [
                  { bg1: "#db2777", bg2: "#7c3aed", title: "智能光影合成背景", subtitle: "自动匹配边缘环境光与自然投影" },
                  { bg1: "#d97706", bg2: "#dc2626", title: "胶片漏光与日期水印", subtitle: "还原 90 年代旁轴相机质感" }
                ]
              }),
              ...makeAppleMockSet({
                idPrefix: "as_shot_ps_zh_55",
                setId: "as_set_ps_zh_55",
                locale: "zh-CN",
                displayType: "APP_IPHONE_55",
                width: 1242,
                height: 2208,
                badge: "iPhone 5.5″ · zh-CN",
                cards: [
                  { bg1: "#be123c", bg2: "#9333ea", title: "胶片预设一键调色", subtitle: "实时对比原图与调色前后细节" },
                  { bg1: "#0369a1", bg2: "#6d28d9", title: "魔法消除路人与杂物", subtitle: "涂抹即净，纹理智能补全" },
                  { bg1: "#b45309", bg2: "#be185d", title: "高清 PNG 透明底直出", subtitle: "电商海报与证件照秒出片" }
                ]
              }),
              ...makeAppleMockSet({
                idPrefix: "as_shot_ps_zh_ipad13",
                setId: "as_set_ps_zh_ipad13",
                locale: "zh-CN",
                displayType: "APP_IPAD_PRO_3GEN_129",
                width: 2048,
                height: 2732,
                badge: "iPad 13″ · zh-CN",
                cards: [
                  { bg1: "#7e22ce", bg2: "#db2777", title: "桌面级多图层蒙版工作台", subtitle: "支持 Apple Pencil 压感边缘精修" },
                  { bg1: "#1d4ed8", bg2: "#9333ea", title: "专业色轮与直方图监看", subtitle: "广色域 Display P3 无损渲染" }
                ]
              })
            ]
          }
        ]
      },
      "6500100003": {
        id: "6500100003",
        appleId: "6500100003",
        name: "NotePulse - 极简语音备忘",
        bundleId: "com.mockstudio.notepulse",
        platform: "IOS",
        appIconUrl: icons.note,
        defaultLocale: "zh-CN",
        primaryCategoryId: "",
        secondaryCategoryId: "",
        contentRightsDeclaration: "",
        encryptionDeclarations: [],
        builds: [],
        versions: [
          {
            id: "as_ver_np_100",
            versionString: "1.0.0",
            state: "PREPARE_FOR_SUBMISSION",
            platform: "IOS",
            releaseType: "AFTER_APPROVAL",
            createdDate: new Date().toISOString(),
            copyright: "",
            usesIdfa: null,
            phasedReleaseEnabled: false,
            phasedReleaseState: "",
            selectedBuildId: "",
            reviewDetail: null,
            locales: {
              "zh-CN": {
                appName: "NotePulse - 极简语音备忘",
                subtitle: "",
                promotionalText: "",
                description: "用于测试提交前检查清单（故意留空分类、关键词、隐私网址、截图、IDFA、构建与审核联系人）。",
                keywords: "",
                releaseNotes: "",
                websiteUrl: "",
                supportUrl: "",
                privacyUrl: "",
                privacyChoicesUrl: ""
              }
            },
            screenshots: []
          }
        ]
      },
      "6500100004": {
        id: "6500100004",
        appleId: "6500100004",
        name: "SketchPad Pro",
        bundleId: "com.mockstudio.sketchpad",
        platform: "IOS",
        appIconUrl: icons.sketch,
        defaultLocale: "en-US",
        primaryCategoryId: "GRAPHICS_AND_DESIGN",
        secondaryCategoryId: "",
        contentRightsDeclaration: "DOES_NOT_USE_THIRD_PARTY_CONTENT",
        encryptionDeclarations: [],
        builds: [
          {
            id: "as_build_sk_110",
            buildVersion: "110",
            versionString: "1.1.0",
            processingState: "VALID",
            uploadedDate: new Date().toISOString(),
            usesNonExemptEncryption: false,
            expired: false
          }
        ],
        versions: [
          {
            id: "as_ver_sk_110",
            versionString: "1.1.0",
            state: "PREPARE_FOR_SUBMISSION",
            platform: "IOS",
            releaseType: "AFTER_APPROVAL",
            createdDate: new Date().toISOString(),
            copyright: "© 2026 Mock Studio Inc.",
            usesIdfa: false,
            phasedReleaseEnabled: false,
            phasedReleaseState: "",
            selectedBuildId: "as_build_sk_110",
            reviewDetail: {
              id: "rev_sk_110",
              contactFirstName: "Alex",
              contactLastName: "Chen",
              contactPhone: "+1 4155550199",
              contactEmail: "support@mockstudio.dev",
              demoAccountRequired: false,
              demoAccountName: "",
              demoAccountPassword: "",
              notes: ""
            },
            locales: {
              "en-US": {
                appName: "SketchPad Pro",
                subtitle: "Vector & pencil canvas on iPad",
                promotionalText: "",
                description: "Infinite vector canvas with low-latency Apple Pencil brush engine.",
                keywords: "sketch,drawing,vector,canvas,pencil",
                releaseNotes: "Improved layer blend performance.",
                websiteUrl: "https://sketchpad.mockstudio.dev",
                supportUrl: "https://sketchpad.mockstudio.dev/support",
                privacyUrl: "https://sketchpad.mockstudio.dev/privacy",
                privacyChoicesUrl: ""
              }
            },
            screenshots: [
              ...makeAppleMockSet({
                idPrefix: "as_shot_sk_en_69",
                setId: "as_set_sk_en_69",
                locale: "en-US",
                displayType: "APP_IPHONE_67",
                width: 1290,
                height: 2796,
                badge: "iPhone 6.9″ · en-US",
                cards: [
                  { bg1: "#4f46e5", bg2: "#06b6d4", title: "Pocket Vector Canvas", subtitle: "Infinite zoom from 10% to 64,000%" },
                  { bg1: "#0284c7", bg2: "#2563eb", title: "Precision Bezier Pen", subtitle: "Snap to smart guides & isometric grids" },
                  { bg1: "#7c3aed", bg2: "#0891b2", title: "Instant SVG & PDF Export", subtitle: "Clean vector paths ready for print" }
                ]
              }),
              ...makeAppleMockSet({
                idPrefix: "as_shot_sk_en_55",
                setId: "as_set_sk_en_55",
                locale: "en-US",
                displayType: "APP_IPHONE_55",
                width: 1242,
                height: 2208,
                badge: "iPhone 5.5″ · en-US",
                cards: [
                  { bg1: "#2563eb", bg2: "#0d9488", title: "One-Hand Quick Sketch", subtitle: "Radial tool wheel & gesture undo" },
                  { bg1: "#4338ca", bg2: "#0284c7", title: "Display P3 Color Swatches", subtitle: "Harmony generator & eyedropper" }
                ]
              }),
              ...makeAppleMockSet({
                idPrefix: "as_shot_sk_en_ipad13",
                setId: "as_set_sk_en_ipad13",
                locale: "en-US",
                displayType: "APP_IPAD_PRO_3GEN_129",
                width: 2048,
                height: 2732,
                badge: "iPad 13″ · en-US",
                cards: [
                  { bg1: "#312e81", bg2: "#0891b2", title: "120Hz Apple Pencil Engine", subtitle: "Sub-millisecond tilt & pressure response" },
                  { bg1: "#0f766e", bg2: "#2563eb", title: "Non-Destructive Boolean Ops", subtitle: "Live union, subtract & outline strokes" },
                  { bg1: "#4f46e5", bg2: "#7c3aed", title: "Multi-Artboard Studio", subtitle: "Design icon sets & UI flows side by side" },
                  { bg1: "#0369a1", bg2: "#0d9488", title: "Floating Reference Board", subtitle: "Pin moodboards while you illustrate" }
                ]
              }),
              ...makeAppleMockSet({
                idPrefix: "as_shot_sk_en_ipad11",
                setId: "as_set_sk_en_ipad11",
                locale: "en-US",
                displayType: "APP_IPAD_PRO_3GEN_11",
                width: 1668,
                height: 2388,
                badge: "iPad 11″ · en-US",
                cards: [
                  { bg1: "#1d4ed8", bg2: "#06b6d4", title: "Portable Vector Studio", subtitle: "Full desktop layer stack on iPad" },
                  { bg1: "#6d28d9", bg2: "#0284c7", title: "Custom Brush Dynamics", subtitle: "Build calligraphy & texture nibs" }
                ]
              })
            ]
          },
          {
            id: "as_ver_sk_100",
            versionString: "1.0.0",
            state: "READY_FOR_SALE",
            platform: "IOS",
            releaseType: "AFTER_APPROVAL",
            createdDate: "2026-10-15T09:00:00Z",
            copyright: "© 2026 Mock Studio Inc.",
            usesIdfa: false,
            phasedReleaseEnabled: false,
            phasedReleaseState: "COMPLETE",
            selectedBuildId: "",
            reviewDetail: null,
            locales: {
              "en-US": {
                appName: "SketchPad Pro",
                subtitle: "Vector & pencil canvas on iPad",
                promotionalText: "",
                description: "Initial App Store release of SketchPad Pro.",
                keywords: "sketch,drawing,vector,canvas,pencil",
                releaseNotes: "",
                websiteUrl: "https://sketchpad.mockstudio.dev",
                supportUrl: "https://sketchpad.mockstudio.dev/support",
                privacyUrl: "https://sketchpad.mockstudio.dev/privacy",
                privacyChoicesUrl: ""
              }
            },
            screenshots: []
          }
        ]
      }
    },

    /** @type {Record<string, any>} */
    googleApps: {
      "com.mockstudio.focusflow": {
        id: "com.mockstudio.focusflow",
        packageName: "com.mockstudio.focusflow",
        name: "FocusFlow - 番茄钟与专注笔记",
        platform: "ANDROID",
        appIconUrl: icons.focus,
        defaultLocale: "zh-CN",
        contactEmail: "support@mockstudio.dev",
        contactPhone: "+86 13800138000",
        contactWebsite: "https://focusflow.mockstudio.dev",
        privacyUrl: "https://focusflow.mockstudio.dev/privacy",
        bundles: [
          { versionCode: 240, name: "2.4.0" },
          { versionCode: 238, name: "2.4.0-rc1" },
          { versionCode: 231, name: "2.3.1" }
        ],
        versions: [
          {
            id: "production:2.4.0",
            versionString: "2.4.0",
            state: "DRAFT",
            platform: "ANDROID",
            editable: true,
            distributable: true,
            track: "production",
            versionCodes: [238],
            releaseNotes: {
              "zh-CN": "1. 新增桌面专注热力图小组件\n2. 优化离线数据同步速度与深色模式对比度\n3. 修复跨午夜计时的统计跨天偏移问题",
              "en-US": "1. Added weekly focus heatmap widgets\n2. Faster offline sync and refined dark mode contrast\n3. Fixed midnight session rollover metrics",
              ja: "1. 週間集中ヒートマップウィジェットを追加\n2. ダークモードの視認性を改善"
            }
          },
          {
            id: "production:2.3.1",
            versionString: "2.3.1",
            state: "IN_PROGRESS",
            platform: "ANDROID",
            editable: false,
            distributable: false,
            track: "production",
            userFraction: 0.2,
            versionCodes: [231],
            releaseNotes: {
              "zh-CN": "2.3.1 阶段性灰度发布（20%）。",
              "en-US": "2.3.1 staged rollout (20%)."
            }
          }
        ],
        listings: {
          "zh-CN": {
            appName: "FocusFlow - 番茄钟与专注笔记",
            subtitle: "沉浸式番茄工作法计时器、环境白噪音混音与轻量双链复盘笔记",
            description:
              "FocusFlow 将极简番茄工作法与轻量级双向链接笔记融为一体。\n\n核心特性：\n• 沉浸专注计时：支持灵动岛与桌面小组件实时展示剩余时长\n• 自然环境白噪音：雨声、篝火、咖啡馆等 12 种无损混音\n• 每日复盘热力图：按标签自动汇总每周深度工作时长，支持离线导出 Markdown"
          },
          "en-US": {
            appName: "FocusFlow: Pomodoro & Notes",
            subtitle: "Distraction-free Pomodoro timer, ambient sounds & weekly focus heatmaps",
            description:
              "FocusFlow combines a distraction-free Pomodoro timer with lightweight markdown notes.\n\nHighlights:\n• Live Activities & Home Screen widgets\n• 12 lossless ambient soundscapes\n• Weekly focus heatmaps with local-first Markdown export"
          },
          ja: {
            appName: "FocusFlow - ポモドーロ集中タイマー",
            subtitle: "作業用BGMミキサーと週間ヒートマップを備えたシンプルな集中タイマー",
            description:
              "FocusFlowは、シンプルなポモドーロ・タイマーと軽量メモを組み合わせた集中支援アプリです。\n\n• ロック画面・ウィジェットでのリアルタイム計測\n• 12種類の環境音ミキサー\n• 週間集中ヒートマップとMarkdownエクスポート"
          }
        },
        screenshots: [
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_ff_zh_phone",
            locale: "zh-CN",
            imageType: "phoneScreenshots",
            width: 1080,
            height: 1920,
            badge: "Android Phone · zh-CN",
            cards: [
              { bg1: "#1d4ed8", bg2: "#4f46e5", title: "沉浸番茄专注计时", subtitle: "状态栏实时通知与桌面微件" },
              { bg1: "#6d28d9", bg2: "#2563eb", title: "每周深度工作热力图", subtitle: "按标签统计高效心流时段" },
              { bg1: "#0f766e", bg2: "#0284c7", title: "12 种无损白噪音混音", subtitle: "支持后台播放与定时淡出" },
              { bg1: "#312e81", bg2: "#7c3aed", title: "离线双链复盘笔记", subtitle: "随时导出标准 Markdown 文件" }
            ]
          }),
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_ff_zh_tab10",
            locale: "zh-CN",
            imageType: "tenInchScreenshots",
            width: 1600,
            height: 2560,
            badge: "10″ Tablet · zh-CN",
            cards: [
              { bg1: "#0f766e", bg2: "#2563eb", title: "10 吋大屏双栏专注台", subtitle: "左侧番茄钟 · 右侧双向链接笔记" },
              { bg1: "#3730a3", bg2: "#0369a1", title: "年度专注热力看板", subtitle: "平板横竖屏自适应排布" },
              { bg1: "#1e40af", bg2: "#6d28d9", title: "多轨环境音调音台", subtitle: "独立调节每轨自然声场音量" }
            ]
          }),
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_ff_zh_tab7",
            locale: "zh-CN",
            imageType: "sevenInchScreenshots",
            width: 1200,
            height: 1920,
            badge: "7″ Tablet · zh-CN",
            cards: [
              { bg1: "#0284c7", bg2: "#4338ca", title: "7 吋随身阅读与计时", subtitle: "折叠屏与小尺寸平板专属适配" },
              { bg1: "#047857", bg2: "#0284c7", title: "每日任务番茄清单", subtitle: "拖拽排序今日待办优先级" }
            ]
          }),
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_ff_zh_fg",
            locale: "zh-CN",
            imageType: "featureGraphic",
            width: 1024,
            height: 500,
            badge: "FOCUSFLOW 2.4 · 置顶大图",
            cards: [
              { bg1: "#1e3a8a", bg2: "#6d28d9", title: "FocusFlow 专注笔记", subtitle: "番茄工作法 · 12 轨白噪音 · 本地 Markdown 知识库" }
            ]
          }),
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_ff_en_phone",
            locale: "en-US",
            imageType: "phoneScreenshots",
            width: 1080,
            height: 1920,
            badge: "Android Phone · en-US",
            cards: [
              { bg1: "#1e40af", bg2: "#7c3aed", title: "Stay in Deep Flow", subtitle: "Distraction-free Pomodoro & widgets" },
              { bg1: "#0f766e", bg2: "#2563eb", title: "Weekly Focus Heatmaps", subtitle: "Track deep work hours offline" },
              { bg1: "#4c1d95", bg2: "#2563eb", title: "Ambient Sound Mixer", subtitle: "12 lossless nature soundscapes" }
            ]
          }),
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_ff_en_fg",
            locale: "en-US",
            imageType: "featureGraphic",
            width: 1024,
            height: 500,
            badge: "FEATURE GRAPHIC · EN-US",
            cards: [
              { bg1: "#1d4ed8", bg2: "#7c3aed", title: "FocusFlow 2.4", subtitle: "Deep Work Timer · Ambient Mixer · Markdown Notes" }
            ]
          })
        ]
      },
      "com.mockstudio.pixelsnap": {
        id: "com.mockstudio.pixelsnap",
        packageName: "com.mockstudio.pixelsnap",
        name: "PixelSnap - 智能修图室",
        platform: "ANDROID",
        appIconUrl: icons.pixelGp,
        defaultLocale: "zh-CN",
        contactEmail: "pixelsnap@mockstudio.dev",
        contactPhone: "",
        contactWebsite: "https://pixelsnap.mockstudio.dev",
        privacyUrl: "https://pixelsnap.mockstudio.dev/privacy",
        bundles: [{ versionCode: 180, name: "1.8.0" }],
        versions: [
          {
            id: "production:1.8.0",
            versionString: "1.8.0",
            state: "DRAFT",
            platform: "ANDROID",
            editable: true,
            distributable: true,
            track: "production",
            versionCodes: [180],
            releaseNotes: {
              "zh-CN": "Android 端新增 Vulkan GPU 加速抠图与 8 款胶片滤镜。",
              "en-US": "Added Vulkan GPU cutout acceleration and 8 analog film presets.",
              ko: "Vulkan GPU 배경제거 가속 및 필름 필터 8종 추가"
            }
          }
        ],
        listings: {
          "zh-CN": {
            appName: "PixelSnap - 智能修图室",
            subtitle: "本地 GPU 极速人像抠图与复古胶片调色实验室",
            description: "PixelSnap Android 版基于端侧 Vulkan 加速（注意：此处故意与 iOS 描述不同，用于测试双端差异提示）。"
          },
          "en-US": {
            appName: "PixelSnap Photo Studio",
            subtitle: "Fast on-device GPU subject cutout and analog film presets",
            description: "Vulkan-accelerated subject cutout and batch photo workflow for Android."
          },
          ko: {
            appName: "PixelSnap - AI 사진 편집기",
            subtitle: "온디바이스 배경제거 및 감성 필름 필터",
            description: "기기 내 GPU 가속으로 빠르고 안전하게 사진을 편집하세요."
          }
        },
        screenshots: [
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_ps_zh_phone",
            locale: "zh-CN",
            imageType: "phoneScreenshots",
            width: 1080,
            height: 1920,
            badge: "Android Phone · zh-CN",
            cards: [
              { bg1: "#ea580c", bg2: "#db2777", title: "Vulkan 端侧极速抠图", subtitle: "发丝级边缘识别，离线秒出结果" },
              { bg1: "#9333ea", bg2: "#e11d48", title: "32 款经典胶片色彩", subtitle: "颗粒、暗角与卤化银高光模拟" },
              { bg1: "#0284c7", bg2: "#7c3aed", title: "百张商品图批量白底", subtitle: "电商主图与证件照一键导出" },
              { bg1: "#be123c", bg2: "#d97706", title: "AI 魔法消除笔", subtitle: "涂抹路人与杂物，背景自然还原" }
            ]
          }),
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_ps_zh_tab10",
            locale: "zh-CN",
            imageType: "tenInchScreenshots",
            width: 1600,
            height: 2560,
            badge: "10″ Tablet · zh-CN",
            cards: [
              { bg1: "#7e22ce", bg2: "#db2777", title: "大屏多图层精修台", subtitle: "支持触控笔压感蒙版涂抹" },
              { bg1: "#1d4ed8", bg2: "#9333ea", title: "RAW 无损色彩工作流", subtitle: "双屏前后对比与直方图实时预览" }
            ]
          }),
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_ps_zh_tab7",
            locale: "zh-CN",
            imageType: "sevenInchScreenshots",
            width: 1200,
            height: 1920,
            badge: "7″ Tablet · zh-CN",
            cards: [
              { bg1: "#c2410c", bg2: "#be185d", title: "折叠屏展开双栏修图", subtitle: "左侧相册胶卷 · 右侧实时滤镜" },
              { bg1: "#6d28d9", bg2: "#0284c7", title: "自定义调色预设库", subtitle: "一键同步个人胶片配方" }
            ]
          }),
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_ps_zh_fg",
            locale: "zh-CN",
            imageType: "featureGraphic",
            width: 1024,
            height: 500,
            badge: "PIXELSNAP 1.8 · 置顶大图",
            cards: [
              { bg1: "#be185d", bg2: "#ea580c", title: "PixelSnap 智能修图室", subtitle: "端侧无损抠图 · 复古胶片实验室 · 批量电商白底图" }
            ]
          }),
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_ps_en_phone",
            locale: "en-US",
            imageType: "phoneScreenshots",
            width: 1080,
            height: 1920,
            badge: "Android Phone · en-US",
            cards: [
              { bg1: "#db2777", bg2: "#7c3aed", title: "Instant On-Device Cutout", subtitle: "100% private Vulkan GPU inference" },
              { bg1: "#ea580c", bg2: "#be123c", title: "Analog Film Color Lab", subtitle: "32 authentic 35mm film emulations" },
              { bg1: "#2563eb", bg2: "#9333ea", title: "Batch Studio Export", subtitle: "Process 100+ product shots in seconds" }
            ]
          })
        ]
      },
      "com.mockstudio.notepulse": {
        id: "com.mockstudio.notepulse",
        packageName: "com.mockstudio.notepulse",
        name: "NotePulse - 极简语音备忘",
        platform: "ANDROID",
        appIconUrl: icons.note,
        defaultLocale: "zh-CN",
        contactEmail: "support@mockstudio.dev",
        contactPhone: "",
        contactWebsite: "",
        privacyUrl: "",
        bundles: [],
        versions: [
          {
            id: "production:1.0.0",
            versionString: "1.0.0",
            state: "DRAFT",
            platform: "ANDROID",
            editable: true,
            distributable: true,
            track: "production",
            versionCodes: [],
            releaseNotes: {
              "zh-CN": ""
            }
          }
        ],
        listings: {
          "zh-CN": {
            appName: "NotePulse - 极简语音备忘",
            subtitle: "",
            description: "用于测试提交前检查清单（故意留空简短描述、AAB 构建产物与截图）。"
          }
        },
        screenshots: []
      },
      "com.mockstudio.sketchpad.gp": {
        id: "com.mockstudio.sketchpad.gp",
        packageName: "com.mockstudio.sketchpad.gp",
        name: "SketchPad Android",
        platform: "ANDROID",
        appIconUrl: icons.sketchGp,
        defaultLocale: "en-US",
        contactEmail: "support@mockstudio.dev",
        contactPhone: "",
        contactWebsite: "https://sketchpad.mockstudio.dev",
        privacyUrl: "https://sketchpad.mockstudio.dev/privacy",
        bundles: [{ versionCode: 110, name: "1.1.0" }],
        versions: [
          {
            id: "production:1.1.0",
            versionString: "1.1.0",
            state: "DRAFT",
            platform: "ANDROID",
            editable: true,
            distributable: true,
            track: "production",
            versionCodes: [110],
            releaseNotes: {
              "en-US": "Improved stylus latency on Android tablets."
            }
          }
        ],
        listings: {
          "en-US": {
            appName: "SketchPad Android",
            subtitle: "Infinite vector sketching canvas for tablets and stylus",
            description: "Low-latency vector canvas designed for stylus tablets."
          }
        },
        screenshots: [
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_sk_en_phone",
            locale: "en-US",
            imageType: "phoneScreenshots",
            width: 1080,
            height: 1920,
            badge: "Android Phone · en-US",
            cards: [
              { bg1: "#0d9488", bg2: "#2563eb", title: "Pocket Vector Canvas", subtitle: "Infinite zoom & smart shape snapping" },
              { bg1: "#4f46e5", bg2: "#0891b2", title: "Precision Bezier Pen", subtitle: "Edit anchor handles with one thumb" },
              { bg1: "#0369a1", bg2: "#10b981", title: "SVG & Layered PDF Export", subtitle: "Ready for Figma, Illustrator & print" }
            ]
          }),
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_sk_en_tab10",
            locale: "en-US",
            imageType: "tenInchScreenshots",
            width: 1600,
            height: 2560,
            badge: "10″ Tablet · en-US",
            cards: [
              { bg1: "#0f766e", bg2: "#4f46e5", title: "Ultra-Low Latency Stylus", subtitle: "120Hz pressure & tilt brush engine" },
              { bg1: "#1d4ed8", bg2: "#0d9488", title: "Live Boolean Operations", subtitle: "Non-destructive vector path builder" },
              { bg1: "#312e81", bg2: "#0891b2", title: "Multi-Artboard Workspace", subtitle: "Split-screen reference & swatch dock" }
            ]
          }),
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_sk_en_tab7",
            locale: "en-US",
            imageType: "sevenInchScreenshots",
            width: 1200,
            height: 1920,
            badge: "7″ Tablet · en-US",
            cards: [
              { bg1: "#0284c7", bg2: "#0d9488", title: "Foldable & Compact Tablet UI", subtitle: "Adaptive floating tool palette" },
              { bg1: "#4338ca", bg2: "#06b6d4", title: "Isometric & Perspective Grids", subtitle: "Architectural sketching on the go" }
            ]
          }),
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_sk_en_fg",
            locale: "en-US",
            imageType: "featureGraphic",
            width: 1024,
            height: 500,
            badge: "SKETCHPAD 1.1 · FEATURE GRAPHIC",
            cards: [
              { bg1: "#0f766e", bg2: "#4f46e5", title: "SketchPad Vector Studio", subtitle: "Infinite Canvas · 120Hz Stylus Engine · SVG/PDF Export" }
            ]
          })
        ]
      },
      "com.mockstudio.cloudvault": {
        id: "com.mockstudio.cloudvault",
        packageName: "com.mockstudio.cloudvault",
        name: "CloudVault Backup",
        platform: "ANDROID",
        appIconUrl: icons.vault,
        defaultLocale: "en-US",
        contactEmail: "ops@mockstudio.dev",
        contactPhone: "",
        contactWebsite: "https://cloudvault.mockstudio.dev",
        privacyUrl: "https://cloudvault.mockstudio.dev/privacy",
        bundles: [{ versionCode: 42, name: "1.0.4" }],
        versions: [
          {
            id: "production:1.0.4",
            versionString: "1.0.4",
            state: "COMPLETED",
            platform: "ANDROID",
            editable: false,
            distributable: false,
            track: "production",
            versionCodes: [42],
            releaseNotes: {
              "en-US": "Initial stable release."
            }
          }
        ],
        listings: {
          "en-US": {
            appName: "CloudVault Backup",
            subtitle: "Encrypted local-first archive & NAS sync utility",
            description: "Zero-knowledge encrypted backup utility for Android."
          }
        },
        screenshots: [
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_cv_en_phone",
            locale: "en-US",
            imageType: "phoneScreenshots",
            width: 1080,
            height: 1920,
            badge: "Android Phone · en-US",
            cards: [
              { bg1: "#1e293b", bg2: "#0f172a", title: "Zero-Knowledge Encryption", subtitle: "Argon2id + AES-256-GCM local vault" },
              { bg1: "#0f766e", bg2: "#1e3a8a", title: "Automated LAN & NAS Sync", subtitle: "Incremental SFTP, WebDAV & SMB snapshots" },
              { bg1: "#334155", bg2: "#1d4ed8", title: "One-Tap Snapshot Restore", subtitle: "Browse & verify archive integrity offline" }
            ]
          }),
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_cv_en_tab10",
            locale: "en-US",
            imageType: "tenInchScreenshots",
            width: 1600,
            height: 2560,
            badge: "10″ Tablet · en-US",
            cards: [
              { bg1: "#0f172a", bg2: "#1e40af", title: "Repository Audit Dashboard", subtitle: "Inspect deduplicated snapshot trees" },
              { bg1: "#1e293b", bg2: "#0f766e", title: "Scheduled Backup Policies", subtitle: "Wi-Fi & charging-only silent triggers" }
            ]
          }),
          ...makeGoogleMockSet({
            idPrefix: "gp_shot_cv_en_fg",
            locale: "en-US",
            imageType: "featureGraphic",
            width: 1024,
            height: 500,
            badge: "CLOUDVAULT · FEATURE GRAPHIC",
            cards: [
              { bg1: "#0f172a", bg2: "#1d4ed8", title: "CloudVault Backup", subtitle: "Local-First Encrypted Archives & Direct NAS Sync" }
            ]
          })
        ]
      }
    },

    /** @type {Map<string, { readyAt: number; appleId: string; buildId: string }>} */
    pendingAppleUploads: new Map()
  };
}

let state = buildInitialMockState();

export function resetMockStoreForTests() {
  state = buildInitialMockState();
}

function nextId(prefix) {
  state.seq += 1;
  return `${prefix}_${state.seq}`;
}

/** @returns {{ ok: boolean; apps: any[]; reason?: string; logs: string[] }} */
export function mockListAppleApps() {
  const apps = Object.values(state.appleApps).map((app) => ({
    id: app.id,
    appleId: app.appleId,
    name: app.name,
    bundleId: app.bundleId,
    platform: app.platform,
    appIconUrl: app.appIconUrl,
    source: "mock"
  }));
  return { ok: true, apps, logs: [`[mock] loaded ${apps.length} App Store apps`] };
}

/** @returns {{ ok: boolean; apps: any[]; reason?: string; authFailed?: boolean; logs: string[] }} */
export function mockListGoogleApps() {
  const apps = Object.values(state.googleApps).map((app) => ({
    id: app.id,
    packageName: app.packageName,
    name: app.name,
    platform: app.platform,
    appIconUrl: app.appIconUrl,
    source: "mock"
  }));
  return { ok: true, apps, logs: [`[mock] loaded ${apps.length} Google Play apps`] };
}

/**
 * 启动时自动在 .mock-userdata 预置一套双端测试账号（除非设置了 RELEASY_MOCK_UNBOUND=1 用于测首次未绑定引导流）。
 */
export async function seedMockAccountsIfNeeded() {
  if (!isMockMode() || process.env.RELEASY_MOCK_UNBOUND === "1") return;
  const existing = await listAccounts();
  const hasApple = existing.apple.accounts.length > 0;
  const hasGoogle = existing.google.accounts.length > 0;
  if (hasApple && hasGoogle) return;

  if (!hasApple) {
    const issuerId = "11111111-2222-3333-4444-555555555555";
    const keyId = "MOCK99KEY1";
    const accountId = deriveAppleAccountId({ issuerId, keyId });
    const accountSummary = {
      ...summarizeAppleAccount({ issuerId, keyId }),
      label: "Mock Studio Apple Team (MOCK99KEY1)"
    };
    await persistAccountWithSecrets({
      store: "apple",
      accountId,
      accountSummary,
      secrets: [
        {
          key: "api-fields",
          value: { issuerId, keyId },
          summary: { label: "App Store Connect API (Mock)", detail: `${keyId} / ${issuerId.slice(0, 8)}...` }
        },
        {
          key: "p8-key",
          value: "MOCK_APPLE_PRIVATE_KEY",
          summary: { label: `AuthKey_${keyId}.p8`, detail: "Mock Sandbox Key", fileName: `AuthKey_${keyId}.p8` }
        }
      ]
    });
    await saveAccountAppCache("apple", accountId, mockListAppleApps().apps);
  }

  if (!hasGoogle) {
    const mockSa = {
      client_email: "mock-publisher@mock-studio-sandbox.iam.gserviceaccount.com",
      project_id: "mock-studio-sandbox"
    };
    const accountId = deriveGoogleAccountId(mockSa);
    const accountSummary = summarizeGoogleAccount(mockSa);
    await persistAccountWithSecrets({
      store: "google",
      accountId,
      accountSummary,
      secrets: [
        {
          key: "service-account",
          value: mockSa,
          summary: {
            label: mockSa.client_email,
            detail: `Project: ${mockSa.project_id} (Mock)`,
            fileName: "google-service-account.json"
          }
        }
      ]
    });
    await saveAccountAppCache("google", accountId, mockListGoogleApps().apps);
  }
}

export function mockListAppleVersions({ appleId }) {
  const app = state.appleApps[String(appleId || "").trim()];
  if (!app) return { ok: false, versions: [], reason: `Mock Apple app not found: ${appleId}` };
  const versions = app.versions.map((ver) => {
    const editable = isAppleEditable(ver.state);
    return {
      id: ver.id,
      versionString: ver.versionString,
      state: ver.state,
      platform: ver.platform,
      editable,
      distributable: editable,
      releaseType: ver.releaseType,
      createdDate: ver.createdDate,
      source: "mock"
    };
  });
  return { ok: true, versions };
}

export function mockListGoogleVersions({ packageName }) {
  const app = state.googleApps[String(packageName || "").trim()];
  if (!app) return { ok: false, versions: [], reason: `Mock Google app not found: ${packageName}` };
  return { ok: true, versions: clone(app.versions) };
}

export function mockFetchAppleMetadata({ appleId, appStoreVersionId }) {
  const app = state.appleApps[String(appleId || "").trim()];
  if (!app) return { ok: false, reason: `Mock Apple app not found: ${appleId}` };
  const ver =
    app.versions.find((item) => item.id === appStoreVersionId) ||
    app.versions[0];
  if (!ver) return { ok: false, reason: "No versions on mock Apple app" };

  const primaryLocale = app.defaultLocale || "zh-CN";
  const allLocales = Object.keys(ver.locales);
  const primary = clone(ver.locales[primaryLocale] || ver.locales[allLocales[0]] || null);
  /** @type {Record<string, any>} */
  const translations = {};
  for (const [code, loc] of Object.entries(ver.locales)) {
    if (code === primaryLocale) continue;
    translations[code] = { ...clone(loc), releaseNotes: loc.releaseNotes || "" };
  }

  return {
    ok: true,
    logs: [`[mock] fetched App Store metadata for ${app.name} (${ver.versionString})`],
    data: {
      defaultLocale: primaryLocale,
      websiteUrl: primary?.websiteUrl || "",
      promotionalText: primary?.promotionalText || "",
      privacyUrl: primary?.privacyUrl || "",
      supportUrl: primary?.supportUrl || "",
      copyright: ver.copyright || "",
      appIconUrl: app.appIconUrl,
      appInfoId: `appinfo_${app.id}`,
      appInfoState: ver.state,
      primaryCategoryId: app.primaryCategoryId || "",
      secondaryCategoryId: app.secondaryCategoryId || "",
      privacyChoicesUrl: primary?.privacyChoicesUrl || "",
      contentRightsDeclaration: app.contentRightsDeclaration || "",
      appStoreVersionId: ver.id,
      appStoreVersionString: ver.versionString,
      appStoreState: ver.state,
      releaseType: ver.releaseType || "AFTER_APPROVAL",
      usesIdfa: ver.usesIdfa,
      phasedReleaseEnabled: ver.phasedReleaseEnabled,
      phasedReleaseState: ver.phasedReleaseState || "",
      lockedFields: isAppleEditable(ver.state) ? [] : ["appName", "subtitle", "keywords", "privacyUrl"],
      primary,
      translations,
      availableLanguages: Object.keys(ver.locales),
      remoteAssets: {
        appIconUrl: app.appIconUrl,
        screenshots: clone(ver.screenshots || []),
        fetchedAt: new Date().toISOString()
      }
    }
  };
}

export function mockFetchGoogleMetadata({ packageName, versionCodes }) {
  const app = state.googleApps[String(packageName || "").trim()];
  if (!app) return { ok: false, reason: `Mock Google app not found: ${packageName}` };
  const targetVer =
    (Array.isArray(versionCodes) && versionCodes.length > 0
      ? app.versions.find((v) => (v.versionCodes || []).some((c) => versionCodes.includes(c)))
      : null) || app.versions[0];

  const primaryLocale = app.defaultLocale || "zh-CN";
  const basePrimary = app.listings[primaryLocale] || Object.values(app.listings)[0] || {
    appName: app.name,
    subtitle: "",
    description: ""
  };
  const primary = {
    appName: basePrimary.appName || "",
    subtitle: basePrimary.subtitle || "",
    description: basePrimary.description || "",
    keywords: "",
    releaseNotes: targetVer?.releaseNotes?.[primaryLocale] || "",
    websiteUrl: app.contactWebsite || "",
    supportUrl: "",
    privacyUrl: app.privacyUrl || ""
  };

  /** @type {Record<string, any>} */
  const translations = {};
  for (const [code, listing] of Object.entries(app.listings)) {
    if (code === primaryLocale) continue;
    translations[code] = {
      appName: listing.appName || "",
      subtitle: listing.subtitle || "",
      description: listing.description || "",
      keywords: "",
      releaseNotes: targetVer?.releaseNotes?.[code] || ""
    };
  }

  return {
    ok: true,
    logs: [`[mock] fetched Google Play metadata for ${app.packageName}`],
    data: {
      defaultLocale: primaryLocale,
      googleDefaultLanguage: primaryLocale,
      websiteUrl: app.contactWebsite || "",
      privacyUrl: app.privacyUrl || "",
      contactEmail: app.contactEmail || "",
      contactPhone: app.contactPhone || "",
      contactWebsite: app.contactWebsite || "",
      primary,
      translations,
      availableLanguages: Object.keys(app.listings),
      remoteAssets: {
        appIconUrl: app.appIconUrl,
        screenshots: clone(app.screenshots || []),
        fetchedAt: new Date().toISOString()
      }
    }
  };
}

export function mockPushAppleMetadata({ appleId, appStoreVersionId, metadata, section }) {
  const app = state.appleApps[String(appleId || "").trim()];
  if (!app) return { ok: false, reason: `Mock Apple app not found: ${appleId}`, logs: [] };
  const ver = app.versions.find((item) => item.id === appStoreVersionId) || app.versions[0];
  if (!ver) return { ok: false, reason: "Mock Apple version not found", logs: [] };
  if (!isAppleEditable(ver.state)) {
    return { ok: false, reason: `App Store version ${ver.versionString} is locked (${ver.state})`, logs: [] };
  }

  const triggeredErr = checkMockErrorTrigger(
    metadata?.primary?.description,
    metadata?.primary?.releaseNotes
  );
  if (triggeredErr) return { ok: false, reason: triggeredErr, logs: [triggeredErr] };

  const primaryLocale = metadata?.defaultLocale || app.defaultLocale || "zh-CN";
  app.defaultLocale = primaryLocale;

  if (section !== "releaseNotes") {
    if (metadata?.primaryCategoryId !== undefined) app.primaryCategoryId = metadata.primaryCategoryId;
    if (metadata?.secondaryCategoryId !== undefined) app.secondaryCategoryId = metadata.secondaryCategoryId;
    if (metadata?.copyright !== undefined) ver.copyright = metadata.copyright;
    if (metadata?.releaseType) ver.releaseType = metadata.releaseType;
    if (typeof metadata?.usesIdfa === "boolean") ver.usesIdfa = metadata.usesIdfa;
    if (typeof metadata?.phasedReleaseEnabled === "boolean") {
      ver.phasedReleaseEnabled = metadata.phasedReleaseEnabled;
    }
  }

  const applyLocale = (code, incoming) => {
    if (!incoming) return;
    const prev = ver.locales[code] || {
      appName: app.name,
      subtitle: "",
      promotionalText: "",
      description: "",
      keywords: "",
      releaseNotes: "",
      websiteUrl: "",
      supportUrl: "",
      privacyUrl: "",
      privacyChoicesUrl: ""
    };
    const next = { ...prev };
    if (section !== "releaseNotes") {
      if (incoming.appName !== undefined) next.appName = sliceUnicode(incoming.appName, 30);
      if (incoming.subtitle !== undefined) next.subtitle = sliceUnicode(incoming.subtitle, 30);
      if (incoming.promotionalText !== undefined) next.promotionalText = sliceUnicode(incoming.promotionalText, 170);
      if (incoming.description !== undefined) next.description = sliceUnicode(incoming.description, 4000);
      if (incoming.keywords !== undefined) next.keywords = sliceUnicode(incoming.keywords, 100);
      next.websiteUrl = incoming.websiteUrl ?? metadata?.websiteUrl ?? prev.websiteUrl;
      next.supportUrl = incoming.supportUrl ?? metadata?.supportUrl ?? prev.supportUrl;
      next.privacyUrl = incoming.privacyUrl ?? metadata?.privacyUrl ?? prev.privacyUrl;
      next.privacyChoicesUrl = incoming.privacyChoicesUrl ?? metadata?.privacyChoicesUrl ?? prev.privacyChoicesUrl;
    }
    if (section !== "basic" && incoming.releaseNotes !== undefined) {
      next.releaseNotes = sliceUnicode(incoming.releaseNotes, 4000);
    }
    ver.locales[code] = next;
  };

  applyLocale(primaryLocale, metadata?.primary);
  for (const [code, loc] of Object.entries(metadata?.translations || {})) {
    applyLocale(code, loc);
  }
  for (const removed of Array.isArray(metadata?.removedLocales) ? metadata.removedLocales : []) {
    if (removed !== primaryLocale) {
      delete ver.locales[removed];
      ver.screenshots = (ver.screenshots || []).filter((s) => s.locale !== removed);
    }
  }
  if (ver.locales[primaryLocale]?.appName) {
    app.name = ver.locales[primaryLocale].appName;
  }

  return {
    ok: true,
    partial: false,
    logs: [`[mock] pushed App Store ${section || "all"} metadata for ${app.name}`]
  };
}

export function mockPushGoogleMetadata({ packageName, metadata, versionCodes, section }) {
  const app = state.googleApps[String(packageName || "").trim()];
  if (!app) return { ok: false, reason: `Mock Google app not found: ${packageName}`, logs: [] };

  const triggeredErr = checkMockErrorTrigger(
    metadata?.primary?.description,
    metadata?.primary?.releaseNotes
  );
  if (triggeredErr) return { ok: false, reason: triggeredErr, logs: [triggeredErr] };

  const targetVer =
    (Array.isArray(versionCodes) && versionCodes.length > 0
      ? app.versions.find((v) => (v.versionCodes || []).some((c) => versionCodes.includes(c)))
      : null) || app.versions.find((v) => v.editable) || app.versions[0];

  const primaryLocale = metadata?.defaultLocale || app.defaultLocale || "zh-CN";
  app.defaultLocale = primaryLocale;

  if (section !== "releaseNotes") {
    if (metadata?.contactEmail !== undefined) app.contactEmail = metadata.contactEmail;
    if (metadata?.contactPhone !== undefined) app.contactPhone = metadata.contactPhone;
    if (metadata?.contactWebsite !== undefined) app.contactWebsite = metadata.contactWebsite;
    if (metadata?.privacyUrl !== undefined) app.privacyUrl = metadata.privacyUrl;
  }

  const applyListing = (code, incoming) => {
    if (!incoming) return;
    const prev = app.listings[code] || { appName: app.name, subtitle: "", description: "" };
    if (section !== "releaseNotes") {
      app.listings[code] = {
        appName: incoming.appName !== undefined ? sliceUnicode(incoming.appName, 30) : prev.appName,
        subtitle: incoming.subtitle !== undefined ? sliceUnicode(incoming.subtitle, 80) : prev.subtitle,
        description: incoming.description !== undefined ? sliceUnicode(incoming.description, 4000) : prev.description
      };
    }
    if (section !== "basic" && targetVer && incoming.releaseNotes !== undefined) {
      targetVer.releaseNotes = targetVer.releaseNotes || {};
      targetVer.releaseNotes[code] = sliceUnicode(incoming.releaseNotes, 500);
    }
  };

  applyListing(primaryLocale, metadata?.primary);
  for (const [code, loc] of Object.entries(metadata?.translations || {})) {
    applyListing(code, loc);
  }
  for (const removed of Array.isArray(metadata?.removedLocales) ? metadata.removedLocales : []) {
    if (removed !== primaryLocale) {
      delete app.listings[removed];
      if (targetVer?.releaseNotes) delete targetVer.releaseNotes[removed];
      app.screenshots = (app.screenshots || []).filter((s) => s.locale !== removed);
    }
  }
  if (app.listings[primaryLocale]?.appName) {
    app.name = app.listings[primaryLocale].appName;
  }

  return {
    ok: true,
    logs: [`[mock] pushed Google Play ${section || "all"} metadata for ${app.packageName}`]
  };
}

export function mockUploadAppleScreenshots({ appleId, versionId, localeCode, images }) {
  const app = state.appleApps[String(appleId || "").trim()];
  if (!app) return { ok: false, reason: `Mock Apple app not found: ${appleId}`, logs: [] };
  const ver = app.versions.find((item) => item.id === versionId) || app.versions[0];
  if (!ver) return { ok: false, reason: "Mock Apple version not found", logs: [] };
  if (!ver.locales || !ver.locales[localeCode]) {
    return {
      ok: false,
      reason: `no version localization for ${localeCode}`,
      results: [],
      logs: [`[mock] rejected screenshot upload: no version localization for ${localeCode}`]
    };
  }

  const results = [];
  for (const img of images) {
    const displayType = img.appleDisplayType || "APP_IPHONE_67";
    const setId = `mock_as_set_${ver.id}_${localeCode}_${displayType}`;
    const existingCount = (ver.screenshots || []).filter(
      (item) => item.locale === localeCode && item.label === displayType
    ).length;
    if (existingCount >= 10) {
      results.push({ shotId: img.shotId, ok: false, overLimit: true, reason: "App Store slot full (max 10)" });
      continue;
    }
    const dataUrl = `data:${img.mimeType || "image/png"};base64,${img.bytes.toString("base64")}`;
    const id = nextId("as_shot");
    ver.screenshots = ver.screenshots || [];
    ver.screenshots.push({
      id,
      setId,
      locale: localeCode,
      label: displayType,
      fileName: img.fileName || `${id}.png`,
      url: dataUrl,
      state: "COMPLETE"
    });
    results.push({ shotId: img.shotId, ok: true });
  }
  const allOk = results.every((r) => r.ok);
  return {
    ok: results.some((r) => r.ok),
    ...(allOk ? {} : { partial: true, reason: results.find((r) => !r.ok)?.reason }),
    results,
    logs: [`[mock] uploaded ${results.filter((r) => r.ok).length} App Store screenshot(s)`]
  };
}

export function mockDeleteAppleScreenshot({ screenshotId }) {
  for (const app of Object.values(state.appleApps)) {
    for (const ver of app.versions) {
      const before = (ver.screenshots || []).length;
      ver.screenshots = (ver.screenshots || []).filter((item) => item.id !== screenshotId);
      if (ver.screenshots.length !== before) return { ok: true };
    }
  }
  return { ok: true };
}

export function mockReorderAppleScreenshots({ screenshotSetId, orderedIds }) {
  const rank = new Map((orderedIds || []).map((id, idx) => [id, idx]));
  for (const app of Object.values(state.appleApps)) {
    for (const ver of app.versions) {
      const inSet = (ver.screenshots || []).filter((item) => item.setId === screenshotSetId);
      if (inSet.length === 0) continue;
      inSet.sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999));
      let cursor = 0;
      ver.screenshots = ver.screenshots.map((item) =>
        item.setId === screenshotSetId ? inSet[cursor++] : item
      );
      return { ok: true };
    }
  }
  return { ok: true };
}

export function mockUploadGoogleScreenshots({ packageName, language, images }) {
  const app = state.googleApps[String(packageName || "").trim()];
  if (!app) return { ok: false, reason: `Mock Google app not found: ${packageName}`, logs: [] };
  if (!app.listings || !app.listings[language]) {
    return {
      ok: false,
      reason: `no store listing for ${language}`,
      results: [],
      logs: [`[mock] rejected screenshot upload: no store listing for ${language}`]
    };
  }

  const results = [];
  for (const img of images) {
    const imageType = img.googleImageType || "phoneScreenshots";
    const limit = imageType === "featureGraphic" ? 1 : 8;
    app.screenshots = app.screenshots || [];
    if (imageType === "featureGraphic") {
      app.screenshots = app.screenshots.filter(
        (item) => !(item.locale === language && item.label === "featureGraphic")
      );
    }
    const existingCount = app.screenshots.filter(
      (item) => item.locale === language && item.label === imageType
    ).length;
    if (existingCount >= limit) {
      results.push({ shotId: img.shotId, ok: false, overLimit: true, reason: `Google Play slot full (max ${limit})` });
      continue;
    }
    const dataUrl = `data:${img.mimeType || "image/png"};base64,${img.bytes.toString("base64")}`;
    const id = nextId("gp_shot");
    app.screenshots.push({
      id,
      locale: language,
      label: imageType,
      fileName: img.fileName || `${id}.png`,
      url: dataUrl
    });
    results.push({ shotId: img.shotId, ok: true });
  }
  const allOk = results.every((r) => r.ok);
  return {
    ok: results.some((r) => r.ok),
    ...(allOk ? {} : { partial: true, reason: results.find((r) => !r.ok)?.reason }),
    results,
    logs: [`[mock] uploaded ${results.filter((r) => r.ok).length} Google Play screenshot(s)`]
  };
}

export function mockDeleteGoogleScreenshot({ packageName, imageId, imageUrl, items }) {
  const app = state.googleApps[String(packageName || "").trim()];
  if (!app) return { ok: false, reason: `Mock Google app not found: ${packageName}` };
  const targets =
    Array.isArray(items) && items.length > 0
      ? items.map((entry) => ({ id: entry?.imageId, url: entry?.imageUrl }))
      : [{ id: imageId, url: imageUrl }];
  app.screenshots = (app.screenshots || []).filter(
    (item) => !targets.some((target) => (target.id && item.id === target.id) || (target.url && item.url === target.url))
  );
  return { ok: true };
}

export function mockReorderGoogleScreenshots({ packageName, language, imageType, orderedIds }) {
  const app = state.googleApps[String(packageName || "").trim()];
  if (!app) return { ok: false, reason: `Mock Google app not found: ${packageName}` };
  const rank = new Map((orderedIds || []).map((id, idx) => [id, idx]));
  const matching = (app.screenshots || []).filter(
    (item) => item.locale === language && item.label === imageType
  );
  matching.sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999));
  let cursor = 0;
  app.screenshots = (app.screenshots || []).map((item) =>
    item.locale === language && item.label === imageType ? matching[cursor++] : item
  );
  return { ok: true };
}

export function mockCreateAppleVersion({ appleId, versionString, copyright, releaseType, usesIdfa }) {
  const app = state.appleApps[String(appleId || "").trim()];
  if (!app) return { ok: false, reason: `Mock Apple app not found: ${appleId}` };
  const cleanVer = String(versionString || "").trim();
  if (!cleanVer) return { ok: false, reason: "Missing versionString" };
  if (app.versions.some((v) => isAppleEditable(v.state))) {
    return {
      ok: false,
      reason: "An editable App Store version already exists. Submit or rename the existing draft version."
    };
  }
  const latest = app.versions[0];
  const clonedLocales = latest ? clone(latest.locales) : {};
  for (const loc of Object.values(clonedLocales)) {
    loc.releaseNotes = "";
  }
  const newVer = {
    id: nextId("as_ver"),
    versionString: cleanVer,
    state: "PREPARE_FOR_SUBMISSION",
    platform: "IOS",
    releaseType: releaseType || latest?.releaseType || "AFTER_APPROVAL",
    createdDate: new Date().toISOString(),
    copyright: copyright || latest?.copyright || "© 2026 Mock Studio Inc.",
    usesIdfa: typeof usesIdfa === "boolean" ? usesIdfa : (latest?.usesIdfa ?? false),
    phasedReleaseEnabled: false,
    phasedReleaseState: "",
    selectedBuildId: "",
    reviewDetail: latest?.reviewDetail ? clone(latest.reviewDetail) : null,
    locales: clonedLocales,
    screenshots: latest ? clone(latest.screenshots || []) : []
  };
  app.versions.unshift(newVer);
  return {
    ok: true,
    data: { id: newVer.id, versionString: newVer.versionString, appStoreState: newVer.state, platform: "IOS" },
    logs: [`[mock] created App Store version ${cleanVer}`]
  };
}

export function mockRenameAppleVersion({ appleId, appStoreVersionId, versionString }) {
  const app = state.appleApps[String(appleId || "").trim()];
  if (!app) return { ok: false, reason: `Mock Apple app not found: ${appleId}` };
  const ver = app.versions.find((item) => item.id === appStoreVersionId);
  if (!ver) return { ok: false, reason: "Version not found" };
  ver.versionString = String(versionString || "").trim() || ver.versionString;
  return {
    ok: true,
    data: { id: ver.id, versionString: ver.versionString, appStoreState: ver.state },
    logs: [`[mock] renamed App Store version to ${ver.versionString}`]
  };
}

export function mockCreateGoogleDraftRelease({ packageName, releaseName, track = "production", mode = "create" }) {
  const app = state.googleApps[String(packageName || "").trim()];
  if (!app) return { ok: false, reason: `Mock Google app not found: ${packageName}` };
  const cleanName = String(releaseName || "").trim();
  const existingDraft = app.versions.find((v) => v.track === track && v.state === "DRAFT");
  if (mode === "rename") {
    if (!existingDraft) return { ok: false, reason: "No editable draft release to rename" };
    existingDraft.versionString = cleanName;
    existingDraft.id = `${track}:${cleanName}`;
    return { ok: true, logs: [`[mock] renamed Google Play draft release to ${cleanName}`] };
  }
  if (existingDraft) {
    return { ok: false, code: "draft_exists", reason: `Draft release ${existingDraft.versionString} already exists` };
  }
  const latestBundle = app.bundles[0];
  app.versions.unshift({
    id: `${track}:${cleanName}`,
    versionString: cleanName,
    state: "DRAFT",
    platform: "ANDROID",
    editable: true,
    distributable: true,
    track,
    versionCodes: latestBundle ? [latestBundle.versionCode] : [],
    releaseNotes: { [app.defaultLocale || "zh-CN"]: "" }
  });
  return { ok: true, logs: [`[mock] created Google Play draft release ${cleanName}`] };
}

export async function mockUploadAppleBuild({ artifactPath, fileName, appleId }) {
  const app = state.appleApps[String(appleId || "").trim()];
  if (!app) return { ok: false, reason: `Mock Apple app not found: ${appleId}` };
  const parsed = await readIpaVersions(artifactPath);
  if (!parsed.ok) {
    return { ok: false, reason: parsed.reason };
  }
  const buildId = nextId("as_build");
  const buildUploadId = nextId("as_upload");
  const newBuild = {
    id: buildId,
    buildVersion: parsed.cfBundleVersion,
    versionString: parsed.cfBundleShortVersionString,
    processingState: "PROCESSING",
    uploadedDate: new Date().toISOString(),
    usesNonExemptEncryption: null,
    expired: false
  };
  app.builds.unshift(newBuild);
  state.pendingAppleUploads.set(buildId, {
    readyAt: Date.now() + 1200,
    appleId: app.id,
    buildId
  });
  return {
    ok: true,
    buildUploadId,
    fileName: fileName || "app.ipa",
    cfBundleShortVersionString: parsed.cfBundleShortVersionString,
    cfBundleVersion: parsed.cfBundleVersion,
    logs: [`[mock] accepted IPA ${parsed.cfBundleShortVersionString} (${parsed.cfBundleVersion})`]
  };
}

function settlePendingBuilds(app) {
  const now = Date.now();
  for (const build of app.builds) {
    const pending = state.pendingAppleUploads.get(build.id);
    if (pending && now >= pending.readyAt) {
      build.processingState = "VALID";
      state.pendingAppleUploads.delete(build.id);
    }
  }
}

export async function mockPollAppleBuild({ appleId, versionString, buildVersion, buildId, once }) {
  const app = state.appleApps[String(appleId || "").trim()];
  if (!app) return { ok: false, reason: `Mock Apple app not found: ${appleId}`, logs: [] };
  settlePendingBuilds(app);

  let match =
    (buildId ? app.builds.find((b) => b.id === buildId) : null) ||
    (buildVersion ? app.builds.find((b) => b.buildVersion === String(buildVersion)) : null) ||
    (versionString ? app.builds.find((b) => b.versionString === versionString) : null) ||
    app.builds[0];

  if (!match) {
    return { ok: false, status: "missing", reason: "No matching mock build found", logs: [] };
  }

  if (match.processingState === "PROCESSING" && !once) {
    await new Promise((resolve) => setTimeout(resolve, 1250));
    settlePendingBuilds(app);
  }

  const isValid = match.processingState === "VALID";
  return {
    ok: true,
    status: isValid ? /** @type {const} */ ("valid") : /** @type {const} */ ("processing"),
    buildId: match.id,
    buildVersion: match.buildVersion,
    versionString: match.versionString,
    processingState: match.processingState,
    usesNonExemptEncryption: match.usesNonExemptEncryption,
    logs: [`[mock] build ${match.buildVersion} state=${match.processingState}`]
  };
}

export function mockListAppleBuilds({ appleId, limit = 10 }) {
  const app = state.appleApps[String(appleId || "").trim()];
  if (!app) return { ok: false, reason: `Mock Apple app not found: ${appleId}`, builds: [], logs: [] };
  settlePendingBuilds(app);
  return {
    ok: true,
    builds: clone(app.builds.slice(0, limit)),
    logs: []
  };
}

export function mockListAppleEncryptionDeclarations({ appleId }) {
  const app = state.appleApps[String(appleId || "").trim()];
  if (!app) return { ok: false, reason: `Mock Apple app not found: ${appleId}`, declarations: [], logs: [] };
  return {
    ok: true,
    declarations: clone(app.encryptionDeclarations || []),
    logs: []
  };
}

export function mockSetAppleBuildCompliance({ buildId, exportCompliance }) {
  for (const app of Object.values(state.appleApps)) {
    const build = app.builds.find((item) => item.id === buildId);
    if (!build) continue;
    build.usesNonExemptEncryption = Boolean(exportCompliance?.usesNonExemptEncryption);
    build.appEncryptionDeclarationId = exportCompliance?.appEncryptionDeclarationId || undefined;
    return {
      ok: true,
      buildId: build.id,
      usesNonExemptEncryption: build.usesNonExemptEncryption,
      appEncryptionDeclarationId: build.appEncryptionDeclarationId,
      logs: [`[mock] updated export compliance on build ${build.buildVersion}`]
    };
  }
  return { ok: false, buildId, reason: `Mock build not found: ${buildId}`, logs: [] };
}

export function mockFetchAppleReviewDetail({ appStoreVersionId }) {
  for (const app of Object.values(state.appleApps)) {
    const ver = app.versions.find((item) => item.id === appStoreVersionId);
    if (ver) {
      return { ok: true, data: ver.reviewDetail ? clone(ver.reviewDetail) : null, logs: [] };
    }
  }
  return { ok: true, data: null, logs: [] };
}

export function mockSaveAppleReviewDetail({ appStoreVersionId, draft, existingId }) {
  for (const app of Object.values(state.appleApps)) {
    const ver = app.versions.find((item) => item.id === appStoreVersionId);
    if (!ver) continue;
    const id = existingId || ver.reviewDetail?.id || nextId("rev");
    ver.reviewDetail = { ...clone(draft), id };
    return { ok: true, data: { id }, logs: [`[mock] saved App Store review detail (${id})`] };
  }
  return { ok: false, reason: `Mock version not found: ${appStoreVersionId}`, logs: [] };
}

export function mockSubmitAppleForReview({ appleId, appStoreVersionId, buildId, exportCompliance }) {
  const app = state.appleApps[String(appleId || "").trim()];
  if (!app) return { ok: false, reason: `Mock Apple app not found: ${appleId}`, logs: [] };
  const ver = app.versions.find((item) => item.id === appStoreVersionId) || app.versions[0];
  if (!ver) return { ok: false, reason: "Mock Apple version not found", logs: [] };
  const build = app.builds.find((item) => item.id === buildId);
  if (!build) return { ok: false, reason: "Selected build does not exist", logs: [] };

  const triggeredErr = checkMockErrorTrigger(ver.reviewDetail?.notes);
  if (triggeredErr) return { ok: false, stage: "reviewSubmissions", buildId, reason: triggeredErr, logs: [triggeredErr] };

  if (typeof exportCompliance?.usesNonExemptEncryption === "boolean") {
    build.usesNonExemptEncryption = exportCompliance.usesNonExemptEncryption;
  }
  if (build.usesNonExemptEncryption === null || build.usesNonExemptEncryption === undefined) {
    return {
      ok: false,
      stage: "compliance",
      buildId,
      reason: "Export compliance is not set for the selected build.",
      logs: []
    };
  }

  ver.selectedBuildId = build.id;
  ver.state = "WAITING_FOR_REVIEW";
  const submissionId = nextId("sub");
  return {
    ok: true,
    stage: "submitted",
    buildId: build.id,
    appStoreVersionId: ver.id,
    submissionId,
    reviewSubmissionItemId: `${submissionId}_item`,
    logs: [`[mock] submitted ${app.name} v${ver.versionString} (build ${build.buildVersion}) for App Review`]
  };
}

export function mockListGoogleBundles({ packageName, limit = 5 }) {
  const app = state.googleApps[String(packageName || "").trim()];
  if (!app) return { ok: false, reason: `Mock Google app not found: ${packageName}` };
  return {
    ok: true,
    bundles: clone((app.bundles || []).slice(0, limit)),
    isFirstSubmission: false
  };
}

export async function mockUploadGoogleBundle({ packageName, artifactPath }) {
  const app = state.googleApps[String(packageName || "").trim()];
  if (!app) return { ok: false, reason: `Mock Google app not found: ${packageName}` };
  const parsed = await readAabVersions(artifactPath);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };

  const existing = app.bundles.find((b) => b.versionCode === parsed.versionCode);
  if (existing) {
    return {
      ok: true,
      versionCode: existing.versionCode,
      versionName: existing.name || parsed.versionName,
      alreadyUploaded: true,
      logs: [`[mock] AAB versionCode ${existing.versionCode} already present, reusing`]
    };
  }

  app.bundles.unshift({ versionCode: parsed.versionCode, name: parsed.versionName });
  const draft = app.versions.find((v) => v.editable);
  if (draft) {
    draft.versionCodes = [parsed.versionCode];
  }
  return {
    ok: true,
    versionCode: parsed.versionCode,
    versionName: parsed.versionName,
    logs: [`[mock] uploaded AAB versionCode ${parsed.versionCode} (${parsed.versionName})`]
  };
}

export async function mockPublishGoogle({
  artifactPath,
  track = "production",
  rollout = 1,
  packageName,
  versionString,
  versionCode,
  manualRelease,
  metadata
}) {
  const app = state.googleApps[String(packageName || "").trim()];
  if (!app) {
    return {
      status: "error",
      stage: "preflight",
      submittedAt: new Date().toISOString(),
      reason: `Mock Google app not found: ${packageName}`,
      logs: []
    };
  }

  const triggeredErr = checkMockErrorTrigger(
    /** @type {any} */ (metadata)?.primary?.releaseNotes,
    /** @type {any} */ (metadata)?.primary?.description
  );
  if (triggeredErr) {
    return {
      status: "error",
      stage: "commit",
      submittedAt: new Date().toISOString(),
      reason: triggeredErr,
      logs: [triggeredErr]
    };
  }

  let finalCode = versionCode;
  if (!finalCode && artifactPath) {
    const uploaded = await mockUploadGoogleBundle({ packageName, artifactPath });
    if (!uploaded.ok) {
      return {
        status: "error",
        stage: "upload-bundle",
        submittedAt: new Date().toISOString(),
        reason: uploaded.reason,
        logs: []
      };
    }
    finalCode = uploaded.versionCode;
  }
  if (!finalCode) finalCode = app.bundles[0]?.versionCode;
  if (!finalCode) {
    return {
      status: "error",
      stage: "preflight",
      submittedAt: new Date().toISOString(),
      reason: "No AAB versionCode selected or uploaded",
      logs: []
    };
  }

  const fraction = Number.isFinite(rollout) && rollout > 0 && rollout < 1 ? Number(rollout) : 1;
  const nextState = manualRelease ? "DRAFT" : fraction < 1 ? "IN_PROGRESS" : "COMPLETED";
  const editable = Boolean(manualRelease);

  let ver = app.versions.find((v) => v.track === track && v.editable);
  const relName = String(versionString || ver?.versionString || `${finalCode}`).trim();
  if (ver) {
    ver.versionString = relName;
    ver.id = `${track}:${relName}`;
    ver.state = nextState;
    ver.editable = editable;
    ver.distributable = editable;
    ver.versionCodes = [finalCode];
    if (nextState === "IN_PROGRESS") ver.userFraction = fraction;
    else delete ver.userFraction;
  } else {
    app.versions.unshift({
      id: `${track}:${relName}`,
      versionString: relName,
      state: nextState,
      platform: "ANDROID",
      editable,
      distributable: editable,
      track,
      ...(nextState === "IN_PROGRESS" ? { userFraction: fraction } : {}),
      versionCodes: [finalCode],
      releaseNotes: {}
    });
  }

  return {
    status: manualRelease ? "draft" : "submitted",
    stage: "committed",
    submittedAt: new Date().toISOString(),
    logs: [
      `[mock] committed Google Play ${track} release ${relName} (vc=${finalCode}, state=${nextState}${
        nextState === "IN_PROGRESS" ? `, rollout=${Math.round(fraction * 100)}%` : ""
      })`
    ]
  };
}

/**
 * Mock 模式下的翻译回退：
 * - 若用户在设置页配置了真实的 BYOK AI API Key，则返回 null 交由真实翻译适配器调用；
 * - 若未配置 AI Key，则即时生成带语种标签且严格遵守 maxLength 的模拟译文，方便无 Key 走通多语言翻译流程。
 */
export async function mockTranslateIfUnconfigured({ text, targetLanguages, maxLength }) {
  if (!isMockMode()) return null;
  const runtime = await readAiTranslationRuntime();
  if (runtime.ok) return null;

  const clean = String(text || "").trim();
  const targets = Array.isArray(targetLanguages) ? targetLanguages : [];
  /** @type {Record<string, string>} */
  const translations = {};
  for (const lang of targets) {
    const localeEntry = STORE_LOCALES.find((item) => item.code === lang);
    const tag = localeEntry ? localeEntry.code.toUpperCase() : String(lang).toUpperCase();
    const candidate = clean ? `[${tag}] ${clean}` : "";
    translations[lang] =
      Number.isFinite(maxLength) && maxLength > 0 ? sliceUnicode(candidate, maxLength) : candidate;
  }
  return {
    translations,
    provider: "mock-sandbox",
    fallback: false
  };
}
