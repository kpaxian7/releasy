import { Lock, ShieldCheck } from "lucide-react";
import type { CredentialSummary } from "../../types";
import { useT } from "../../i18n";

/**
 * 把同一 Apple 账号的「API 字段 + p8 私钥」两条合并成一条展示。按 accountId 分组:
 * 曾只合并找到的第一对(可能来自不同账号),并把其余账号的同类条目全部过滤掉,第二个 Apple 账号因此不显示。
 */
function compactCredentialSummaries(summaries: CredentialSummary[]) {
  const isAppleKey = (item: CredentialSummary) => item.key.endsWith(":api-fields") || item.key.endsWith(":p8-key");
  const groups = new Map<string, { api?: CredentialSummary; p8?: CredentialSummary }>();
  for (const item of summaries) {
    if (!isAppleKey(item)) continue;
    const group = groups.get(item.accountId || "") || {};
    if (item.key.endsWith(":api-fields")) group.api = item;
    else group.p8 = item;
    groups.set(item.accountId || "", group);
  }
  const merged: CredentialSummary[] = [];
  for (const [accountId, { api, p8 }] of groups) {
    if (!api || !p8) {
      // 不成对的保留原样展示
      if (api) merged.push(api);
      if (p8) merged.push(p8);
      continue;
    }
    const updatedAts = [api.updatedAt, p8.updatedAt].filter(Boolean).sort();
    merged.push({
      key: accountId ? `apple:${accountId}:connect-api` : "apple:connect-api",
      accountId,
      updatedAt: updatedAts[updatedAts.length - 1] || api.updatedAt,
      summary: {
        label: api.summary.label || "App Store Connect API",
        detail: [api.summary.detail, p8.summary.fileName || p8.summary.label].filter(Boolean).join(" / "),
        fileName: p8.summary.fileName
      }
    });
  }
  return [...merged, ...summaries.filter((item) => !isAppleKey(item))];
}

export function CredentialList({
  summaries,
  accountId
}: {
  summaries: CredentialSummary[];
  accountId?: string;
}) {
  const t = useT();
  const filtered = accountId
    ? summaries.filter((item) => (item.accountId || "") === accountId)
    : summaries;
  const items = compactCredentialSummaries(filtered);

  if (!items.length) {
    return (
      <div className="empty-state">
        <Lock size={18} />
        <span>{t("credentials.empty")}</span>
      </div>
    );
  }

  return (
    <div className="credential-list">
      {items.map((item) => (
        <div className="credential-row" key={item.key}>
          <ShieldCheck size={18} />
          <span>
            <strong>{item.summary.label}</strong>
            <small>{item.summary.detail || item.summary.fileName || t("credentials.encrypted")}</small>
          </span>
        </div>
      ))}
    </div>
  );
}
