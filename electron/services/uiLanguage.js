export const DEFAULT_UI_LANGUAGE = "zh-CN";

let currentUiLanguage = DEFAULT_UI_LANGUAGE;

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
