import { RefreshCw } from "lucide-react";
import { useT } from "../i18n";

/**
 * 统一工作台的遮罩：翻译进行中（带进度 + 取消）、提交审核/新建版本进行中或「同步云端」上报中（带提示语）。
 * 都不在时渲染 null。从 App.tsx 抽出，行为不变。
 */
interface WorkbenchSyncOverlayProps {
  translating: boolean;
  /** 提交审核整个流程进行中(推送元数据 + 送审);期间整窗锁定,这里显示提示卡片 */
  submitting?: boolean;
  /** 正在新建的版本号(创建并载入新版本期间整窗锁定) */
  creatingVersion?: string;
  syncing: boolean;
  progress: { done: number; total: number } | null;
  onCancelTranslate: () => void;
}

export function WorkbenchSyncOverlay({
  translating,
  submitting,
  creatingVersion,
  syncing,
  progress,
  onCancelTranslate
}: WorkbenchSyncOverlayProps) {
  const t = useT();
  if (!translating && !submitting && !creatingVersion && !syncing) return null;
  return (
    <div className="uc-translate-overlay">
      <div className="uc-translate-card">
        <RefreshCw size={18} className="spin" />
        <div className="uc-translate-text">
          {translating
            ? t("uc.translating")
            : submitting
            ? t("uc.submittingReview")
            : creatingVersion
            ? t("uc.creatingVersion", { version: creatingVersion.replace(/^v/i, "") })
            : t("uc.syncingCloud")}
        </div>
        {translating && progress && progress.total > 0 ? (
          <>
            <div className="uc-translate-bar">
              <span
                style={{
                  width: `${Math.min(100, Math.max(0, Math.round((progress.done / progress.total) * 100)))}%`
                }}
              />
            </div>
            <div className="uc-translate-count uc-mono">
              {progress.done}/{progress.total}
            </div>
          </>
        ) : null}
        {translating ? (
          <button type="button" className="uc-ghost-button" onClick={onCancelTranslate}>
            {t("common.cancel")}
          </button>
        ) : (
          <div className="uc-translate-count">
            {submitting
              ? t("uc.submittingReviewHint")
              : creatingVersion
              ? t("uc.creatingVersionHint")
              : t("uc.syncingCloudHint")}
          </div>
        )}
      </div>
    </div>
  );
}
