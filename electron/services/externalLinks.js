/**
 * 允许通过系统默认浏览器打开的外部 HTTPS 域名白名单：
 * 仅放行 Apple / Google 官方开发者后台、文档与项目仓库，拦截非 HTTPS 及任意第三方外跳。
 */
export const ALLOWED_EXTERNAL_HOSTS = new Set([
  "appstoreconnect.apple.com",
  "developer.apple.com",
  "play.google.com",
  "console.cloud.google.com",
  "github.com"
]);

/**
 * @param {string} rawUrl
 * @returns {boolean}
 */
export function isAllowedExternalUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return false;
    return ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}
