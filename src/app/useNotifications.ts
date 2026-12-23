import { useCallback, useEffect, useRef, useState } from "react";

/**
 * 统一通知中心:取代左下角状态行 + 顶部轻提示 + 顶部警告横条三套并行的提示通道。
 *
 * - 每条消息都进「消息记录」(侧栏底部入口,可回看);
 * - 只有值得打断的消息(成功完成的操作、警告、错误)才弹右上角通知卡;
 *   拉取列表/载入内容这类后台进度只记录,不弹卡,避免刷屏;
 * - 同一文案短时间内重复出现时合并成一张卡并计数,不堆叠。
 */

export type NoticeLevel = "success" | "info" | "warning" | "error";

export interface ToastItem {
  /** 最近一次合并进来的消息 id(update 按它改写文案) */
  id: number;
  /** 卡片自身的稳定 key:合并重复消息时不变,避免整卡重挂载重放入场动画 */
  key: number;
  level: NoticeLevel;
  text: string;
  /** 合并的重复次数(>1 时卡片显示 ×n) */
  count: number;
  /** 自动消失时长(毫秒);进度条走完即关闭,悬停暂停 */
  duration: number;
  /** 每次合并重复消息都换一个 key,让进度条从头开始 */
  cycle: number;
  lastAt: number;
  leaving?: boolean;
}

export interface NoticeLogEntry {
  id: number;
  level: NoticeLevel;
  text: string;
  at: number;
}

const MAX_TOASTS = 4;
const MAX_LOG = 60;
const LEAVE_MS = 180;
const DURATION: Record<NoticeLevel, number> = {
  success: 3600,
  info: 3600,
  warning: 6500,
  error: 10000
};

export interface NotifyOptions {
  /** false = 只记入消息记录,不弹通知卡 */
  toast?: boolean;
  duration?: number;
}

export function useNotifications() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [log, setLog] = useState<NoticeLogEntry[]>([]);
  // 自上次打开消息记录以来新增的警告/错误数(侧栏入口的角标)
  const [unread, setUnread] = useState(0);
  const seqRef = useRef(0);
  const leaveTimers = useRef<Set<number>>(new Set());

  useEffect(
    () => () => {
      leaveTimers.current.forEach((timer) => window.clearTimeout(timer));
      leaveTimers.current.clear();
    },
    []
  );

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.map((item) => (item.id === id ? { ...item, leaving: true } : item)));
    const timer = window.setTimeout(() => {
      leaveTimers.current.delete(timer);
      setToasts((current) => current.filter((item) => item.id !== id));
    }, LEAVE_MS);
    leaveTimers.current.add(timer);
  }, []);

  /** 发一条消息;返回 id,可用 update 在异步翻译回来后改写文案。 */
  const notify = useCallback((level: NoticeLevel, rawText: string, options: NotifyOptions = {}) => {
    const text = String(rawText || "").trim();
    if (!text) return 0;
    const id = ++seqRef.current;
    setLog((current) => {
      // 连续重复的同一条只保留最新时间,不在记录里刷屏
      if (current[0] && current[0].text === text && current[0].level === level) {
        return [{ ...current[0], id, at: Date.now() }, ...current.slice(1)];
      }
      return [{ id, level, text, at: Date.now() }, ...current].slice(0, MAX_LOG);
    });
    if (level === "error" || level === "warning") setUnread((count) => count + 1);
    if (options.toast === false) return id;
    const duration = options.duration ?? DURATION[level];
    setToasts((current) => {
      const now = Date.now();
      const same = current.find((item) => !item.leaving && item.text === text && item.level === level);
      if (same) {
        // 同一时刻从两条路径发出的同一句(如状态行 + 提示)只算一次;间隔一会儿再来才计数
        const repeat = now - same.lastAt > 1000;
        return current.map((item) =>
          item === same
            ? {
                ...item,
                id,
                lastAt: now,
                count: repeat ? item.count + 1 : item.count,
                cycle: item.cycle + 1,
                duration
              }
            : item
        );
      }
      const next: ToastItem = { id, key: id, level, text, count: 1, duration, cycle: 0, lastAt: now };
      // 新卡在最上;超出上限时直接丢掉最旧的
      return [next, ...current].slice(0, MAX_TOASTS);
    });
    return id;
  }, []);

  const update = useCallback((id: number, text: string) => {
    if (!id || !text) return;
    setToasts((current) => current.map((item) => (item.id === id ? { ...item, text } : item)));
    setLog((current) => current.map((item) => (item.id === id ? { ...item, text } : item)));
  }, []);

  const markRead = useCallback(() => setUnread(0), []);
  const clearLog = useCallback(() => {
    setLog([]);
    setUnread(0);
  }, []);

  return { toasts, log, unread, notify, update, dismiss, markRead, clearLog };
}
