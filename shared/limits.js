/**
 * 跨进程共享的商店字段字符上限与 Unicode 码点工具（单一事实来源）：
 * UI 计数、提交前校验、AI 翻译长度约束与商店适配器全部复用此处定义，
 * 且统一按 Unicode 码点（code point）计数与截断，杜绝 UTF-16 `.slice()` 截断 emoji 产生孤立代理项乱码。
 */
export const APPLE_FIELD_LIMITS = {
  appName: 30,
  subtitle: 30,
  promotionalText: 170,
  keywords: 100,
  description: 4000,
  releaseNotes: 4000
};

export const GOOGLE_FIELD_LIMITS = {
  appName: 30,
  /** Google Play 简短描述（对应内部 MetadataLocale.subtitle / API shortDescription） */
  subtitle: 80,
  shortDescription: 80,
  description: 4000,
  releaseNotes: 500
};

export function unicodeLength(value) {
  return Array.from(String(value || "")).length;
}

export function sliceUnicode(value, max) {
  const str = String(value ?? "");
  if (!Number.isFinite(max) || max <= 0) return str;
  const chars = Array.from(str);
  return chars.length > max ? chars.slice(0, max).join("") : str;
}
