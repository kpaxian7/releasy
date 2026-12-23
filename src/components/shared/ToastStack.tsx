import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from "lucide-react";
import { useT } from "../../i18n";
import type { NoticeLevel, ToastItem } from "../../app/useNotifications";

/**
 * 右上角通知卡堆叠(取代顶部居中轻提示与警告横条)。
 * 卡片底部进度条走完即自动关闭;鼠标悬停在堆叠上时全部暂停,方便读完长文案。
 */

export const NOTICE_ICONS: Record<NoticeLevel, typeof Info> = {
  success: CircleCheck,
  info: Info,
  warning: TriangleAlert,
  error: CircleAlert
};

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  const t = useT();
  if (toasts.length === 0) return null;
  return (
    <div className="nt-stack" aria-live="polite" role="region" aria-label={t("notice.regionLabel")}>
      {toasts.map((toast) => {
        const Icon = NOTICE_ICONS[toast.level];
        return (
          <div
            key={toast.key}
            className={`nt-toast is-${toast.level}${toast.leaving ? " is-leaving" : ""}`}
            role={toast.level === "error" ? "alert" : "status"}
          >
            <span className="nt-toast-icon" aria-hidden="true">
              <Icon size={15} strokeWidth={2} />
            </span>
            <div className="nt-toast-body">
              <span className="nt-toast-title">{t(`notice.level.${toast.level}`)}</span>
              <span className="nt-toast-text">{toast.text}</span>
            </div>
            {toast.count > 1 ? <span className="nt-toast-count">×{toast.count}</span> : null}
            <button
              type="button"
              className="nt-toast-close"
              aria-label={t("common.close")}
              onClick={() => onDismiss(toast.id)}
            >
              <X size={13} />
            </button>
            {/* 进度条动画结束 = 自动关闭;cycle 变化(合并了重复消息)时换 key 从头再走 */}
            <span
              key={toast.cycle}
              className="nt-toast-progress"
              style={{ animationDuration: `${toast.duration}ms` }}
              onAnimationEnd={() => onDismiss(toast.id)}
            />
          </div>
        );
      })}
    </div>
  );
}
