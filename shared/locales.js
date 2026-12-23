/**
 * 跨进程共享的商店语种注册表（单一事实来源）：
 * - code: Releasy 内部统一语种码
 * - apple: App Store Connect API 语种码
 * - google: Google Play Android Publisher API 语种码
 * - labelZh / labelEn: 中英双语界面显示名称
 */
export const STORE_LOCALES = [
  { code: "ar-SA", apple: "ar-SA", google: "ar", labelZh: "阿拉伯语", labelEn: "Arabic" },
  { code: "ca", apple: "ca", google: "ca", labelZh: "加泰罗尼亚语", labelEn: "Catalan" },
  { code: "cs", apple: "cs", google: "cs-CZ", labelZh: "捷克语", labelEn: "Czech" },
  { code: "da", apple: "da", google: "da-DK", labelZh: "丹麦语", labelEn: "Danish" },
  { code: "de-DE", apple: "de-DE", google: "de-DE", labelZh: "德语", labelEn: "German" },
  { code: "el", apple: "el", google: "el-GR", labelZh: "希腊语", labelEn: "Greek" },
  { code: "en-AU", apple: "en-AU", google: "en-AU", labelZh: "英语（澳大利亚）", labelEn: "English (Australia)" },
  { code: "en-CA", apple: "en-CA", google: "en-CA", labelZh: "英语（加拿大）", labelEn: "English (Canada)" },
  { code: "en-US", apple: "en-US", google: "en-US", labelZh: "英语（美国）", labelEn: "English (United States)" },
  { code: "en-GB", apple: "en-GB", google: "en-GB", labelZh: "英语（英国）", labelEn: "English (United Kingdom)" },
  { code: "es-ES", apple: "es-ES", google: "es-ES", labelZh: "西班牙语（西班牙）", labelEn: "Spanish (Spain)" },
  { code: "es-MX", apple: "es-MX", google: "es-419", labelZh: "西班牙语（墨西哥）", labelEn: "Spanish (Mexico)" },
  { code: "fi", apple: "fi", google: "fi-FI", labelZh: "芬兰语", labelEn: "Finnish" },
  { code: "fr-CA", apple: "fr-CA", google: "fr-CA", labelZh: "法语（加拿大）", labelEn: "French (Canada)" },
  { code: "fr-FR", apple: "fr-FR", google: "fr-FR", labelZh: "法语（法国）", labelEn: "French (France)" },
  { code: "he", apple: "he", google: "iw-IL", labelZh: "希伯来语", labelEn: "Hebrew" },
  { code: "hi", apple: "hi", google: "hi-IN", labelZh: "印地语", labelEn: "Hindi" },
  { code: "hr", apple: "hr", google: "hr", labelZh: "克罗地亚语", labelEn: "Croatian" },
  { code: "hu", apple: "hu", google: "hu-HU", labelZh: "匈牙利语", labelEn: "Hungarian" },
  { code: "id", apple: "id", google: "id", labelZh: "印度尼西亚语", labelEn: "Indonesian" },
  { code: "it", apple: "it", google: "it-IT", labelZh: "意大利语", labelEn: "Italian" },
  { code: "ja", apple: "ja", google: "ja-JP", labelZh: "日语", labelEn: "Japanese" },
  { code: "ko", apple: "ko", google: "ko-KR", labelZh: "韩语", labelEn: "Korean" },
  { code: "ms", apple: "ms", google: "ms", labelZh: "马来语", labelEn: "Malay" },
  { code: "nl-NL", apple: "nl-NL", google: "nl-NL", labelZh: "荷兰语", labelEn: "Dutch" },
  { code: "no", apple: "no", google: "no-NO", labelZh: "挪威语", labelEn: "Norwegian" },
  { code: "pl", apple: "pl", google: "pl-PL", labelZh: "波兰语", labelEn: "Polish" },
  { code: "pt-BR", apple: "pt-BR", google: "pt-BR", labelZh: "葡萄牙语（巴西）", labelEn: "Portuguese (Brazil)" },
  { code: "pt-PT", apple: "pt-PT", google: "pt-PT", labelZh: "葡萄牙语（葡萄牙）", labelEn: "Portuguese (Portugal)" },
  { code: "ro", apple: "ro", google: "ro", labelZh: "罗马尼亚语", labelEn: "Romanian" },
  { code: "ru", apple: "ru", google: "ru-RU", labelZh: "俄语", labelEn: "Russian" },
  { code: "sk", apple: "sk", google: "sk", labelZh: "斯洛伐克语", labelEn: "Slovak" },
  { code: "sv", apple: "sv", google: "sv-SE", labelZh: "瑞典语", labelEn: "Swedish" },
  { code: "th", apple: "th", google: "th", labelZh: "泰语", labelEn: "Thai" },
  { code: "tr", apple: "tr", google: "tr-TR", labelZh: "土耳其语", labelEn: "Turkish" },
  { code: "uk", apple: "uk", google: "uk", labelZh: "乌克兰语", labelEn: "Ukrainian" },
  { code: "vi", apple: "vi", google: "vi", labelZh: "越南语", labelEn: "Vietnamese" },
  { code: "zh-CN", apple: "zh-Hans", google: "zh-CN", labelZh: "简体中文", labelEn: "Chinese (Simplified)" },
  { code: "zh-Hant", apple: "zh-Hant", google: "zh-TW", labelZh: "繁体中文", labelEn: "Chinese (Traditional)" }
];

const SHORT_CODE_ALIASES = {
  en: "en-US",
  fr: "fr-FR",
  es: "es-ES",
  de: "de-DE",
  zh: "zh-CN"
};

const LOCAL_TO_APPLE = {};
const APPLE_TO_LOCAL = {
  "zh-CN": "zh-CN",
  "zh-TW": "zh-Hant",
  "ja-JP": "ja",
  "ko-KR": "ko",
  fr: "fr-FR",
  es: "es-ES"
};

const LOCAL_TO_GOOGLE = {};
const GOOGLE_TO_LOCAL = {};

for (const item of STORE_LOCALES) {
  LOCAL_TO_APPLE[item.code] = item.apple;
  if (!(item.apple in APPLE_TO_LOCAL)) {
    APPLE_TO_LOCAL[item.apple] = item.code;
  }
  LOCAL_TO_GOOGLE[item.code] = item.google;
  if (!(item.google in GOOGLE_TO_LOCAL)) {
    GOOGLE_TO_LOCAL[item.google] = item.code;
  }
}

for (const [alias, canonical] of Object.entries(SHORT_CODE_ALIASES)) {
  if (LOCAL_TO_APPLE[canonical]) LOCAL_TO_APPLE[alias] = LOCAL_TO_APPLE[canonical];
  if (LOCAL_TO_GOOGLE[canonical]) LOCAL_TO_GOOGLE[alias] = LOCAL_TO_GOOGLE[canonical];
}

export const PLAY_SUPPORTED_LANGS = new Set(STORE_LOCALES.map((item) => item.google));

export const toAppleLocale = (code) => LOCAL_TO_APPLE[code] || code;
export const fromAppleLocale = (code) => APPLE_TO_LOCAL[code] || code;

export const toPlayLanguage = (code) => LOCAL_TO_GOOGLE[code] || code;
export const fromPlayLanguage = (code) => GOOGLE_TO_LOCAL[code] || code;

export function getLocaleDisplayName(code, uiLanguage = "zh-CN") {
  const entry = STORE_LOCALES.find((item) => item.code === code);
  if (entry) {
    return uiLanguage === "en" ? entry.labelEn : entry.labelZh;
  }
  if (uiLanguage === "en") {
    try {
      const name = new Intl.DisplayNames(["en"], { type: "language" }).of(code);
      if (name && name !== code) return name;
    } catch {
      // ignore invalid BCP47 tags
    }
    if (code === "en") return "English";
  }
  return code;
}
