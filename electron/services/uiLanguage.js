export function detectSystemUiLanguage(rawLocale) {
  const locale = String(rawLocale || process.env.LANG || "").trim().toLowerCase();
  if (!locale) return "zh-CN";
  return locale.startsWith("zh") ? "zh-CN" : "en";
}

let currentUiLanguage = detectSystemUiLanguage();

export function getUiLanguage() {
  return currentUiLanguage;
}

export function setUiLanguage(next) {
  currentUiLanguage = next === "en" ? "en" : "zh-CN";
  return currentUiLanguage;
}

export function msg(zhText, enText) {
  return currentUiLanguage === "en" ? enText : zhText;
}
