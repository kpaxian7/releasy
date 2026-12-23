import type { MetadataLocale, MetadataState, StoreKind } from "../types";
import { storeHasField, UNIFIED_FIELDS, type UnifiedFieldSpec } from "./fields";

/**
 * 统一读写层：把两端 MetadataState 当作同一份发布内容的两份渲染。
 *
 * - 未分端：写入同步值 = 同一个值写进两端；
 * - 分端：按端写入，两端各自独立（split 标记由 ConsoleUiState 持有，不在这里）；
 * - 恢复同步：以 App Store 内容为准回写 Google Play（spec §3.3.3）。
 *
 * 全部为纯函数：传入 pair 返回新 pair，由调用方落进 React state。
 */

export interface MetadataPair {
  apple?: MetadataState;
  google?: MetadataState;
}

/** 绑定形态：双端 / 仅 App Store / 仅 Google Play（spec 步骤 00-A 单端绑定）。 */
export type BindingMode = "dual" | "apple" | "google";

export type EntryTarget = "sync" | StoreKind;

export interface EntryValue {
  apple: string;
  google: string;
  /** 两端值是否一致（UI 的同步/分端展示以 ConsoleUiState.splitFields 为准，此处仅供校对） */
  equal: boolean;
}

const STORES: StoreKind[] = ["apple", "google"];

function localeData(meta: MetadataState, locale: string): MetadataLocale | undefined {
  if (locale === meta.defaultLocale) return meta.primary;
  return meta.translations?.[locale];
}

function readLocaleField(meta: MetadataState | undefined, locale: string, field: keyof MetadataLocale): string {
  if (!meta) return "";
  const data = localeData(meta, locale);
  return (data?.[field] as string | undefined) ?? "";
}

function writeLocaleField(
  meta: MetadataState,
  locale: string,
  field: keyof MetadataLocale,
  value: string
): MetadataState {
  if (locale === meta.defaultLocale) {
    return { ...meta, primary: { ...meta.primary, [field]: value } };
  }
  const existing = meta.translations?.[locale];
  // 语言集由本地化栏统一管理；对不存在的语言写入时按空白语言包补建，避免丢字。
  const base: MetadataLocale = existing ?? {
    appName: "",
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
  return {
    ...meta,
    translations: { ...meta.translations, [locale]: { ...base, [field]: value } }
  };
}

function readStateField(meta: MetadataState | undefined, spec: UnifiedFieldSpec, store: StoreKind): string {
  if (!meta) return "";
  const field = spec.stateField?.[store];
  if (field) {
    const direct = (meta as unknown as Record<string, unknown>)[field];
    if (typeof direct === "string" && direct) return direct;
  }
  // 顶层为空时回落主语言的透写值（远端拉取可能只填了 locale 层）
  if (spec.writeThroughLocaleField) {
    return readLocaleField(meta, meta.defaultLocale, spec.writeThroughLocaleField);
  }
  return "";
}

function writeStateField(meta: MetadataState, spec: UnifiedFieldSpec, store: StoreKind, value: string): MetadataState {
  let next = meta;
  const field = spec.stateField?.[store];
  if (field) {
    next = { ...next, [field]: value };
  }
  if (spec.writeThroughLocaleField) {
    const localeField = spec.writeThroughLocaleField;
    next = {
      ...next,
      primary: { ...next.primary, [localeField]: value },
      translations: Object.fromEntries(
        Object.entries(next.translations || {}).map(([code, data]) => [code, { ...data, [localeField]: value }])
      )
    };
  }
  return next;
}

/**
 * 把"不随语言变化"的透写字段(技术支持 URL / 隐私政策 URL 等)用其规范值填进**每个**语言。
 * 这些字段是单值,但 ASC 按 locale 存储且我们按 locale 校验/上传;新增语言可能漏掉透写值
 * (如远端只填了顶层/主语言),同步前规范化一次,保证所有语言一致、不被「某语言缺该字段」拦截。
 */
export function fillWriteThroughLocales(meta: MetadataState, store: StoreKind): MetadataState {
  let next = meta;
  for (const spec of UNIFIED_FIELDS) {
    const localeField = spec.writeThroughLocaleField;
    if (!localeField || !storeHasField(spec, store)) continue;
    const value = readStateField(next, spec, store);
    if (!value) continue;
    // 只补空,不覆盖:线上各语言填了不同网址的应用(如按语言区分的隐私政策页)要保持原样。
    // 曾在每次推送前把所有语言统一成主语言的值,线上的按语言网址被悄悄抹平。
    // 用户在界面上改这个字段时仍走 writeStateField 写进全部语言,那是显式操作。
    const fill = (data: MetadataLocale): MetadataLocale =>
      String(data[localeField] ?? "").trim() ? data : { ...data, [localeField]: value };
    const stateField = spec.stateField?.[store];
    const record = next as unknown as Record<string, unknown>;
    if (stateField && !record[stateField]) next = { ...next, [stateField]: value };
    const primary = fill(next.primary);
    const before = Object.entries(next.translations || {});
    const after = before.map(([code, data]) => [code, fill(data)] as const);
    if (primary !== next.primary || after.some(([, data], index) => data !== before[index][1])) {
      next = { ...next, primary, translations: Object.fromEntries(after) };
    }
  }
  return next;
}

/** 读取一个统一字段在某语言下两端的当前值。非 localized 字段忽略 locale。 */
export function getEntryValue(pair: MetadataPair, spec: UnifiedFieldSpec, locale: string): EntryValue {
  const read = (store: StoreKind): string => {
    if (!storeHasField(spec, store)) return "";
    const meta = pair[store];
    if (!meta) return "";
    if (spec.localized) {
      const field = spec.localeField?.[store];
      return field ? readLocaleField(meta, locale, field) : "";
    }
    return readStateField(meta, spec, store);
  };
  const apple = read("apple");
  const google = read("google");
  return { apple, google, equal: apple === google };
}

function writeStore(
  pair: MetadataPair,
  spec: UnifiedFieldSpec,
  store: StoreKind,
  locale: string,
  value: string
): MetadataPair {
  const meta = pair[store];
  if (!meta || !storeHasField(spec, store)) return pair;
  if (spec.localized) {
    const field = spec.localeField?.[store];
    if (!field) return pair;
    return { ...pair, [store]: writeLocaleField(meta, locale, field, value) };
  }
  return { ...pair, [store]: writeStateField(meta, spec, store, value) };
}

/**
 * 写入统一字段。
 * - target="sync"：同一个值写进两端（单端绑定时只写存在的那端）；
 * - target="apple"/"google"：仅写该端（分端编辑）。
 */
export function setEntryValue(
  pair: MetadataPair,
  spec: UnifiedFieldSpec,
  locale: string,
  target: EntryTarget,
  value: string
): MetadataPair {
  if (target !== "sync") return writeStore(pair, spec, target, locale, value);
  let next = pair;
  for (const store of STORES) {
    next = writeStore(next, spec, store, locale, value);
  }
  return next;
}

/**
 * 恢复同步：以 App Store 内容为准回写 Google Play（所有语言同时生效，spec §3.3.3）。
 * 单端绑定不存在分端，调用方不应触发；防御性返回原 pair。
 */
export function unsplitEntry(pair: MetadataPair, spec: UnifiedFieldSpec, locales: string[]): MetadataPair {
  if (!pair.apple || !pair.google) return pair;
  let next = pair;
  if (spec.localized) {
    for (const locale of locales) {
      // AS 没有这门语言(GP 独有)或 GP 本身没有这门语言(避免单字段凭空创建 GP 残缺语言骨架)均跳过；
      // 若 AS 值为空而 GP 已有非空值（如 AS 首版无 whatsNew）也不应把 GP 内容抹空。
      if (!next.apple || !localeData(next.apple, locale)) continue;
      if (!next.google || !localeData(next.google, locale)) continue;
      const entry = getEntryValue(next, spec, locale);
      if (!entry.apple.trim() && entry.google.trim()) continue;
      next = writeStore(next, spec, "google", locale, entry.apple);
    }
    return next;
  }
  const value = readStateField(next.apple, spec, "apple");
  return writeStore(next, spec, "google", "", value);
}

/**
 * 补绑合并（spec 步骤 00-A）：已有端的内容直接成为同步值——把 from 端的双端共享字段
 * 复制到新接入的 to 端（所有语言）；to 端专属字段保持为空待填。
 */
export function seedStoreFromExisting(
  pair: MetadataPair,
  specs: UnifiedFieldSpec[],
  from: StoreKind,
  to: StoreKind,
  locales: string[]
): MetadataPair {
  let next = pair;
  for (const spec of specs) {
    if (!storeHasField(spec, from) || !storeHasField(spec, to)) continue;
    if (spec.localized) {
      for (const locale of locales) {
        const value = getEntryValue(next, spec, locale)[from];
        if (value) next = writeStore(next, spec, to, locale, value);
      }
    } else {
      const value = readStateField(next[from], spec, from);
      if (value) next = writeStore(next, spec, to, "", value);
    }
  }
  return next;
}

export function bindingModeOf(pair: MetadataPair): BindingMode {
  if (pair.apple && pair.google) return "dual";
  return pair.apple ? "apple" : "google";
}

/** 字数展示："n/max"，超限追加 " !"（按 Unicode 码点计数，与校验层一致）。 */
export function formatCount(value: string, max?: number): { text: string; over: boolean } {
  const n = Array.from(value || "").length;
  if (!max) return { text: String(n), over: false };
  const over = n > max;
  return { text: `${n}/${max}${over ? " !" : ""}`, over };
}
