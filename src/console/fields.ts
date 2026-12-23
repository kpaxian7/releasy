import { APPLE_FIELD_LIMITS, GOOGLE_FIELD_LIMITS } from "../../shared/limits.js";
import type { MetadataLocale, StoreKind } from "../types";

/**
 * 统一内容字段注册表。
 *
 * 一条审核信息 = 一个 Entry 条目，组件内同时容纳 App Store 与 Google Play 的内容。
 * SSOT 不是独立存储：统一值直接读写两端 MetadataState（双端各存一份，等于投影后的结果），
 * 「分端」只是允许两端的值出现差异（字段级 split 标记存于 ConsoleUiState）。
 */

/** Entry 条目形态：可同步 / 单端 / 结构差异 / 特殊计数 */
export type EntryForm = "synced" | "single" | "structural" | "dualCount";

export type UnifiedFieldKey =
  | "appName"
  | "subtitle"
  | "shortDesc"
  | "keywords"
  | "promotionalText"
  | "desc"
  | "whatsnew"
  | "privacyUrl"
  | "supportUrl"
  | "websiteUrl"
  | "copyright"
  | "contactEmail"
  | "contactPhone"
  | "contactWebsite";

export interface UnifiedFieldSpec {
  key: UnifiedFieldKey;
  form: EntryForm;
  /** 是否随语言变化；false 的字段写 MetadataState 顶层（可选透写到各语言） */
  localized: boolean;
  stores: StoreKind[];
  /** localized 字段在各端 MetadataLocale 中的落点（注意 GP 简短描述落在 subtitle） */
  localeField?: Partial<Record<StoreKind, keyof MetadataLocale>>;
  /** 非 localized 字段在各端 MetadataState 顶层的落点 */
  stateField?: Partial<Record<StoreKind, "websiteUrl" | "privacyUrl" | "supportUrl" | "copyright" | "contactEmail" | "contactPhone" | "contactWebsite">>;
  /** 非 localized 字段是否同时透写到所有语言的 MetadataLocale（适配器按语言读取时不丢） */
  writeThroughLocaleField?: keyof MetadataLocale;
  limits?: Partial<Record<StoreKind, number>>;
  /** 所属步骤：1=基础信息 2=更新内容 */
  step: 1 | 2;
}

export const UNIFIED_FIELDS: UnifiedFieldSpec[] = [
  {
    key: "appName",
    form: "synced",
    localized: true,
    stores: ["apple", "google"],
    localeField: { apple: "appName", google: "appName" },
    limits: { apple: APPLE_FIELD_LIMITS.appName, google: GOOGLE_FIELD_LIMITS.appName },
    step: 1
  },
  {
    key: "subtitle",
    form: "single",
    localized: true,
    stores: ["apple"],
    localeField: { apple: "subtitle" },
    limits: { apple: APPLE_FIELD_LIMITS.subtitle },
    step: 1
  },
  {
    // Google Play 简短描述：现有模型里落在 GP MetadataLocale.subtitle（适配器映射 shortDescription）
    key: "shortDesc",
    form: "single",
    localized: true,
    stores: ["google"],
    localeField: { google: "subtitle" },
    limits: { google: GOOGLE_FIELD_LIMITS.shortDescription },
    step: 1
  },
  {
    key: "keywords",
    form: "single",
    localized: true,
    stores: ["apple"],
    localeField: { apple: "keywords" },
    limits: { apple: APPLE_FIELD_LIMITS.keywords },
    step: 1
  },
  {
    key: "promotionalText",
    form: "single",
    localized: true,
    stores: ["apple"],
    localeField: { apple: "promotionalText" },
    limits: { apple: APPLE_FIELD_LIMITS.promotionalText },
    step: 1
  },
  {
    key: "desc",
    form: "synced",
    localized: true,
    stores: ["apple", "google"],
    localeField: { apple: "description", google: "description" },
    limits: { apple: APPLE_FIELD_LIMITS.description, google: GOOGLE_FIELD_LIMITS.description },
    step: 1
  },
  {
    key: "whatsnew",
    form: "dualCount",
    localized: true,
    stores: ["apple", "google"],
    localeField: { apple: "releaseNotes", google: "releaseNotes" },
    limits: { apple: APPLE_FIELD_LIMITS.releaseNotes, google: GOOGLE_FIELD_LIMITS.releaseNotes },
    step: 2
  },
  {
    // 隐私政策网址：仅 App Store。Google Play Developer API 没有隐私政策 URL 字段
    // （AppDetails 只有 defaultLanguage/contactEmail/contactPhone/contactWebsite，Listing 也无），
    // GP 的隐私政策只能在 Play Console「应用内容」手动设置，无法经 API 同步/读取。
    key: "privacyUrl",
    form: "single",
    localized: false,
    stores: ["apple"],
    stateField: { apple: "privacyUrl" },
    writeThroughLocaleField: "privacyUrl",
    step: 1
  },
  {
    key: "supportUrl",
    form: "single",
    localized: false,
    stores: ["apple"],
    stateField: { apple: "supportUrl" },
    writeThroughLocaleField: "supportUrl",
    step: 1
  },
  {
    // App Store「营销网址 / Marketing URL」(版本本地化的 marketingUrl);适配器已读写,补 UI 字段
    key: "websiteUrl",
    form: "single",
    localized: false,
    stores: ["apple"],
    stateField: { apple: "websiteUrl" },
    writeThroughLocaleField: "websiteUrl",
    step: 1
  },
  {
    key: "copyright",
    form: "single",
    localized: false,
    stores: ["apple"],
    stateField: { apple: "copyright" },
    step: 1
  },
  {
    key: "contactEmail",
    form: "single",
    localized: false,
    stores: ["google"],
    stateField: { google: "contactEmail" },
    step: 1
  },
  {
    key: "contactPhone",
    form: "single",
    localized: false,
    stores: ["google"],
    stateField: { google: "contactPhone" },
    step: 1
  },
  {
    key: "contactWebsite",
    form: "single",
    localized: false,
    stores: ["google"],
    stateField: { google: "contactWebsite" },
    step: 1
  }
];

const FIELD_MAP = new Map(UNIFIED_FIELDS.map((spec) => [spec.key, spec]));

export function specOf(key: UnifiedFieldKey): UnifiedFieldSpec {
  const spec = FIELD_MAP.get(key);
  if (!spec) throw new Error(`unknown unified field: ${key}`);
  return spec;
}

export function storeHasField(spec: UnifiedFieldSpec, store: StoreKind): boolean {
  return spec.stores.includes(store);
}

/** 同步态字数上限：取两端较严值；分端后各按各的 limits[store]。 */
export function strictLimit(spec: UnifiedFieldSpec): number | undefined {
  const values = spec.stores
    .map((store) => spec.limits?.[store])
    .filter((value): value is number => typeof value === "number");
  if (values.length === 0) return undefined;
  return Math.min(...values);
}
