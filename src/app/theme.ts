/** 界面主题：浅色为默认；写到 <html data-theme> 并同步 .dark 类名，令牌见 src/theme.css。 */
export type ThemeMode = "light" | "dark";

export const DEFAULT_THEME: ThemeMode = "light";

export function normalizeTheme(value: unknown): ThemeMode {
  return value === "dark" ? "dark" : "light";
}

export function applyTheme(mode: ThemeMode) {
  document.documentElement.dataset.theme = mode;
  document.documentElement.classList.toggle("dark", mode === "dark");
}
