import { Bell, LoaderCircle, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import type { NoticeLogEntry } from "../../app/useNotifications";
import { NOTICE_ICONS } from "../shared/ToastStack";

/**
 * 侧栏底部的「消息」入口(取代原来的常驻状态卡):
 * 静息时一行显示最近一条消息(按级别着色),后台有任务时显示转圈;
 * 有未读的警告/错误时带红色角标;点开向上弹出消息记录,可回看本次会话的全部提示。
 */

interface ActivityCenterProps {
  log: NoticeLogEntry[];
  unread: number;
  /** 后台有任务在进行(拉取/同步/上传等) */
  busy: boolean;
  /** 当前状态文案(busy 时显示「正在…」) */
  statusText: string;
  onOpen: () => void;
  onClear: () => void;
}

function formatTime(at: number, language: string): string {
  const diff = Date.now() - at;
  if (diff < 45_000) return language === "en" ? "just now" : "刚刚";
  if (diff < 3_600_000) {
    const minutes = Math.max(1, Math.round(diff / 60_000));
    return language === "en" ? `${minutes} min ago` : `${minutes} 分钟前`;
  }
  return new Date(at).toLocaleTimeString(language === "en" ? "en-US" : "zh-CN", {
    hour: "2-digit",
    minute: "2-digit"
  });
}

export function ActivityCenter({ log, unread, busy, statusText, onOpen, onClear }: ActivityCenterProps) {
  const { t, language } = useI18n();
  const [open, setOpen] = useState(false);
  // 侧栏 overflow:hidden 且只有 248px 宽:消息记录用 fixed 定位,按入口按钮的位置向上展开
  const [anchor, setAnchor] = useState<{ left: number; bottom: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const latest = log[0];
  const LatestIcon = latest ? NOTICE_ICONS[latest.level] : Bell;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // 打开期间新到的警告/错误也算已读
  useEffect(() => {
    if (open && unread > 0) onOpen();
  }, [open, unread, onOpen]);

  const level = busy ? "busy" : latest?.level ?? "idle";
  const text = busy ? statusText : latest?.text ?? t("notice.empty");

  return (
    <div className={`nt-activity${open ? " is-open" : ""}`} ref={rootRef}>
      {open && anchor ? (
        <div
          className="nt-log"
          role="dialog"
          aria-label={t("notice.logTitle")}
          style={{ left: anchor.left, bottom: anchor.bottom }}
        >
          <div className="nt-log-head">
            <strong>{t("notice.logTitle")}</strong>
            <span className="nt-log-count">{log.length}</span>
            <span className="nt-log-spacer" />
            {log.length > 0 ? (
              <button type="button" className="nt-log-clear" onClick={onClear}>
                <Trash2 size={13} />
                {t("notice.clear")}
              </button>
            ) : null}
          </div>
          {log.length === 0 ? (
            <div className="nt-log-empty">{t("notice.empty")}</div>
          ) : (
            <ul className="nt-log-list">
              {log.map((entry) => {
                const Icon = NOTICE_ICONS[entry.level];
                return (
                  <li key={entry.id} className={`nt-log-item is-${entry.level}`}>
                    <Icon size={14} strokeWidth={2} aria-hidden="true" />
                    <span className="nt-log-text">{entry.text}</span>
                    <time className="nt-log-time">{formatTime(entry.at, language)}</time>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
      <button
        type="button"
        ref={triggerRef}
        className={`nt-activity-trigger is-${level}`}
        aria-expanded={open}
        title={text}
        onClick={() => {
          const rect = triggerRef.current?.getBoundingClientRect();
          if (rect) setAnchor({ left: rect.left, bottom: window.innerHeight - rect.top + 8 });
          setOpen((value) => !value);
        }}
      >
        <span className="nt-activity-icon" aria-hidden="true">
          {busy ? <LoaderCircle size={14} className="spin" /> : <LatestIcon size={14} strokeWidth={2} />}
        </span>
        {/* key=text:新消息到来时重放一次淡入,轻微提示「这里变了」 */}
        <span className="nt-activity-text" key={text}>
          {text}
        </span>
        {unread > 0 ? <span className="nt-activity-badge">{unread > 9 ? "9+" : unread}</span> : null}
      </button>
    </div>
  );
}
