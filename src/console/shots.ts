import type { DeviceClass, LocalShot, MetadataState, StoreKind } from "../types";

/**
 * 步骤 03 截图的商店规则与本地待上传截图的状态判断。
 * 截图在别处做好,这里只负责:按像素尺寸判断它能进两端的哪个截图位、哪一端还没传。
 */

/** App Store 每个截图集(每语言 × 每个展示类型)最多 10 张;Google Play 每语言每类截图最多 8 张。 */
export const APPLE_SHOT_LIMIT = 10;
export const GOOGLE_SHOT_LIMIT = 8;
/** 主进程 shots:inspect 一次最多读 50 张(electron/main.js),添加时按这个数分批 */
export const SHOT_INSPECT_BATCH = 50;

interface AppleSlot {
  /** App Store Connect API 的 ScreenshotDisplayType */
  displayType: string;
  deviceClass: "phone" | "tablet";
  label: string;
  /** 提交时要用到的主力尺寸(界面上的尺寸说明只列这几档) */
  primary?: boolean;
  /** 接受的像素尺寸(竖向写法 宽×高;横向即宽高对调)。App Store 只收精确尺寸,不是范围 */
  sizes: [number, number][];
}

// 取自 Apple「截图规范」页(2026-11 核对)。App Store Connect API 没有公布「尺寸 → 类型」的对照表,
// 这里的对应关系与 fastlane 的一致。枚举里没有 APP_IPHONE_69:6.9″ 的三档像素归 APP_IPHONE_67。
// 2048×2732 同时出现在 13″ 和 12.9″ 两行,按先匹配到的 13″(必需的那一组)处理。
// 更小的机型不传也可以:App Store 会用大一档的截图缩放显示。
export const APPLE_SLOTS: AppleSlot[] = [
  {
    displayType: "APP_IPHONE_67",
    deviceClass: "phone",
    label: "iPhone 6.9″",
    primary: true,
    sizes: [
      [1320, 2868],
      [1290, 2796],
      [1260, 2736]
    ]
  },
  {
    displayType: "APP_IPHONE_65",
    deviceClass: "phone",
    label: "iPhone 6.5″",
    sizes: [
      [1284, 2778],
      [1242, 2688]
    ]
  },
  {
    displayType: "APP_IPHONE_61",
    deviceClass: "phone",
    label: "iPhone 6.1″",
    sizes: [
      [1179, 2556],
      [1206, 2622]
    ]
  },
  {
    displayType: "APP_IPHONE_58",
    deviceClass: "phone",
    label: "iPhone 5.8″",
    sizes: [
      [1170, 2532],
      [1125, 2436],
      [1080, 2340]
    ]
  },
  { displayType: "APP_IPHONE_55", deviceClass: "phone", label: "iPhone 5.5″", sizes: [[1242, 2208]] },
  { displayType: "APP_IPHONE_47", deviceClass: "phone", label: "iPhone 4.7″", sizes: [[750, 1334]] },
  {
    displayType: "APP_IPAD_PRO_3GEN_129",
    deviceClass: "tablet",
    label: "iPad 13″",
    primary: true,
    sizes: [
      [2064, 2752],
      [2048, 2732]
    ]
  },
  {
    displayType: "APP_IPAD_PRO_3GEN_11",
    deviceClass: "tablet",
    label: "iPad 11″",
    sizes: [
      [1668, 2420],
      [1668, 2388],
      [1640, 2360],
      [1512, 2316],
      [1488, 2266]
    ]
  },
  { displayType: "APP_IPAD_105", deviceClass: "tablet", label: "iPad 10.5″", sizes: [[1668, 2224]] },
  {
    displayType: "APP_IPAD_97",
    deviceClass: "tablet",
    label: "iPad 9.7″",
    sizes: [
      [1536, 2048],
      [768, 1024]
    ]
  }
];

export interface AppleSlotDisplayMeta {
  displayType: string;
  label: string;
  deviceClass: "phone" | "tablet";
  sizesHint: string;
  /** true 表示带屏幕尺寸号（标题渲染为 "{device} 显示屏"），false 表示设备类型名（标题渲染为 "{device} 截图"） */
  isScreenSize: boolean;
  /** 面板分组展示排序权重（手机大到小 -> 平板大到小 -> 其它设备） */
  order: number;
}

const LEGACY_APPLE_SLOTS: Record<
  string,
  { label: string; deviceClass: "phone" | "tablet"; sizesHint: string; isScreenSize: boolean; order: number }
> = {
  APP_IPHONE_40: { label: "iPhone 4″", deviceClass: "phone", sizesHint: "640×1136", isScreenSize: true, order: 65 },
  APP_IPHONE_35: { label: "iPhone 3.5″", deviceClass: "phone", sizesHint: "640×960", isScreenSize: true, order: 66 },
  APP_IPAD_PRO_129: {
    label: "iPad 12.9″",
    deviceClass: "tablet",
    sizesHint: "2048×2732",
    isScreenSize: true,
    order: 75
  },
  APP_DESKTOP: {
    label: "Mac",
    deviceClass: "tablet",
    sizesHint: "2880×1800 / 2560×1600",
    isScreenSize: false,
    order: 120
  },
  APP_APPLE_TV: {
    label: "Apple TV",
    deviceClass: "tablet",
    sizesHint: "3840×2160 / 1920×1080",
    isScreenSize: false,
    order: 130
  },
  APP_APPLE_VISION_PRO: {
    label: "Apple Vision Pro",
    deviceClass: "tablet",
    sizesHint: "3840×2160",
    isScreenSize: false,
    order: 140
  }
};

/** 解析 App Store Connect ScreenshotDisplayType 对应的分组标题、常用尺寸提示与排序权重。 */
export function appleSlotMeta(displayType: string): AppleSlotDisplayMeta {
  const key = (displayType || "").trim();
  const idx = APPLE_SLOTS.findIndex((slot) => slot.displayType === key);
  if (idx >= 0) {
    const slot = APPLE_SLOTS[idx];
    // 手机组权重 10..60，iPad 组权重 70..110（给 APP_IPAD_PRO_129 留出 75 插在 13″ 与 11″ 之间）
    const order = slot.deviceClass === "phone" ? (idx + 1) * 10 : 70 + (idx - 6) * 10;
    return {
      displayType: key,
      label: slot.label,
      deviceClass: slot.deviceClass,
      sizesHint: slot.sizes.map(([w, h]) => `${w}×${h}`).join(" / "),
      isScreenSize: true,
      order
    };
  }
  const legacy = LEGACY_APPLE_SLOTS[key];
  if (legacy) {
    return { displayType: key, ...legacy };
  }
  const upper = key.toUpperCase();
  const isTablet = upper.includes("IPAD") || upper.includes("DESKTOP") || upper.includes("TV");
  const fallbackLabel = key
    ? key
        .replace(/^APP_/i, "")
        .replace(/_/g, " ")
        .trim()
    : "App Store";
  return {
    displayType: key || "APPLE_UNKNOWN",
    label: fallbackLabel,
    deviceClass: isTablet ? "tablet" : "phone",
    sizesHint: "",
    isScreenSize: false,
    order: 200
  };
}

export type GoogleShotSlotKey =
  | "phoneScreenshots"
  | "tenInchScreenshots"
  | "sevenInchScreenshots"
  | "featureGraphic";

/** 归一化 Google Play 线上或本地截图所属槽位键。 */
export function googleSlotOf(imageType?: string): GoogleShotSlotKey {
  const tag = (imageType || "").toUpperCase();
  if (tag.includes("FEATURE")) return "featureGraphic";
  if (tag.includes("TENINCH") || tag.includes("TABLET10")) return "tenInchScreenshots";
  if (tag.includes("SEVENINCH") || tag.includes("TABLET7")) return "sevenInchScreenshots";
  return "phoneScreenshots";
}

/**
 * Google Play 截图(取自 Play Console 帮助,2026-11 核对):每边 320–3840 像素,长边不超过短边的 2 倍;
 * JPEG 或不带 alpha 的 24 位 PNG。平板(大屏)的说明另写着「1,080–7,680px」,与通用的 3840 上限有出入,
 * 官方没有按 7 吋 / 10 吋分别给数:平板只在超过 7680 时才拦,其余交给 Play 自己判断。
 */
export const GOOGLE_SHOT_MIN_SIDE = 320;
export const GOOGLE_SHOT_MAX_SIDE = 3840;
export const GOOGLE_TABLET_MAX_SIDE = 7680;
export const GOOGLE_SHOT_MAX_RATIO = 2;
/** 平板图的短边达到 1080 归 10 吋平板,否则归 7 吋(10 吋位的说明要求每边至少 1080) */
export const GOOGLE_TEN_INCH_MIN_SIDE = 1080;
/** 不在 App Store 尺寸表里的图:长边不超过短边的这个倍数算平板 */
const TABLET_MAX_RATIO = 1.7;
/** Google Play 预览大图(Feature Graphic)固定 1024×500。 */
export const GOOGLE_FEATURE_SIZE: [number, number] = [1024, 500];

export type ShotRejectReason =
  /** AS:尺寸不在接受的列表里 */
  | "appleSize"
  /** AS 没有预览大图这个位置 */
  | "appleNoFeature"
  /** GP:某一边小于 320,或大于上限(手机 3840,平板 7680) */
  | "googleSide"
  /** GP:长边超过短边的 2 倍 */
  | "googleRatio";

export interface ShotClassification {
  deviceClass: DeviceClass;
  targets: { apple?: string; google?: string };
  /** 某端不收这张图的原因(收的端没有条目) */
  rejects: Partial<Record<StoreKind, ShotRejectReason>>;
}

function appleSlotFor(width: number, height: number): AppleSlot | undefined {
  return APPLE_SLOTS.find((slot) =>
    slot.sizes.some(([w, h]) => (w === width && h === height) || (w === height && h === width))
  );
}

function googleScreenshotReject(width: number, height: number, deviceClass: DeviceClass): ShotRejectReason | undefined {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const maxSide = deviceClass === "tablet" ? GOOGLE_TABLET_MAX_SIDE : GOOGLE_SHOT_MAX_SIDE;
  if (short < GOOGLE_SHOT_MIN_SIDE || long > maxSide) return "googleSide";
  if (long > short * GOOGLE_SHOT_MAX_RATIO) return "googleRatio";
  return undefined;
}

/**
 * 按像素尺寸判断一张图归哪一组、能进两端的哪个截图位。
 * 分组规则:1024×500 是预览大图;命中 App Store 尺寸表的按表里的机型;
 * 其余按长宽比——长边不超过短边 1.7 倍的算平板,更细长的算手机。
 * Android 平板多是 16:10(1.6)或 5:3(1.667),iPad 是 4:3;手机截图是 16:9(1.778)或更细长。
 * 16:9 的平板图单看比例分不出来,会归到手机。
 */
export function classifyShot(width: number, height: number): ShotClassification {
  if (width === GOOGLE_FEATURE_SIZE[0] && height === GOOGLE_FEATURE_SIZE[1]) {
    return { deviceClass: "feature", targets: { google: "featureGraphic" }, rejects: { apple: "appleNoFeature" } };
  }
  const slot = appleSlotFor(width, height);
  const long = Math.max(width, height);
  const short = Math.max(1, Math.min(width, height));
  const deviceClass: DeviceClass = slot ? slot.deviceClass : long / short <= TABLET_MAX_RATIO ? "tablet" : "phone";
  const googleReject = googleScreenshotReject(width, height, deviceClass);
  const targets: ShotClassification["targets"] = {};
  const rejects: ShotClassification["rejects"] = {};
  if (slot) targets.apple = slot.displayType;
  else rejects.apple = "appleSize";
  if (googleReject) rejects.google = googleReject;
  else if (deviceClass !== "tablet") targets.google = "phoneScreenshots";
  // Google Play 的 7 吋和 10 吋平板是两个独立的截图位,一张图只进其中一个
  else targets.google = short >= GOOGLE_TEN_INCH_MIN_SIDE ? "tenInchScreenshots" : "sevenInchScreenshots";
  return { deviceClass, targets, rejects };
}

/** App Store 主力尺寸的说明(用于界面提示),如 "1320×2868 / 1290×2796 / 1260×2736"。 */
export function appleSizesHint(deviceClass: DeviceClass): string {
  return APPLE_SLOTS.filter((slot) => slot.deviceClass === deviceClass && slot.primary)
    .flatMap((slot) => slot.sizes.map(([w, h]) => `${w}×${h}`))
    .join(" / ");
}

/** 一端的截图上下文:是否可写(已绑定且版本未锁定)、有哪些语言。未绑定的端为 undefined。 */
export type ShotStoreContext = Partial<Record<StoreKind, { writable: boolean; locales: Set<string> }>>;

const normLocale = (code?: string) => (code || "").toLowerCase().replace(/_/g, "-");

/** 由绑定情况、按端只读状态和两端元数据得到截图上下文(步骤 03 与同步流程共用同一份)。 */
export function buildShotStoreContext(
  present: Record<StoreKind, boolean>,
  readOnlyByStore: Record<StoreKind, boolean>,
  metadata: Record<StoreKind, MetadataState>
): ShotStoreContext {
  const context: ShotStoreContext = {};
  for (const store of ["apple", "google"] as StoreKind[]) {
    if (!present[store]) continue;
    const meta = metadata[store];
    context[store] = {
      writable: !readOnlyByStore[store],
      locales: new Set([meta.defaultLocale, ...Object.keys(meta.translations || {})].filter(Boolean))
    };
  }
  return context;
}

/** 这张图是否以某端为目标:该端收这个尺寸,且该端有这门语言。 */
export function shotTargetsStore(shot: LocalShot, store: StoreKind, context: ShotStoreContext): boolean {
  const entry = context[store];
  if (!entry || !shot.targets[store]) return false;
  const locale = normLocale(shot.locale);
  for (const code of entry.locales) if (normLocale(code) === locale) return true;
  return false;
}

/** 这张图是否已传到某端。 */
export function shotUploadedTo(shot: LocalShot, store: StoreKind): boolean {
  return Boolean(shot.uploadedStores?.includes(store));
}

/** 这张图还要同步到哪些端:以它为目标、当前可写、且还没传过。 */
export function shotPendingStores(shot: LocalShot, context: ShotStoreContext): StoreKind[] {
  return (["apple", "google"] as StoreKind[]).filter(
    (store) => context[store]?.writable && shotTargetsStore(shot, store, context) && !shotUploadedTo(shot, store)
  );
}
