import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { useT, type UiLanguage } from "../i18n";
import type { StoreKind } from "../types";
import {
  classifyStoreError,
  humanizeStoreError,
  translateStoreErrorAsync,
  type ClassifiedStoreError
} from "../utils/storeErrorClassifier";
import { useNotifications, type NoticeLevel } from "./useNotifications";

// 状态/提示文案里出现这些词即按「错误」级别处理(弹红色通知卡)
const ERROR_TEXT_RE = /失败|错误|无法|不可用|超时|被拒|拒绝|failed|error/i;

export interface StoreErrorContext {
  appleId: string;
  packageName: string;
}

export interface ConfirmDialogRequest {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
}

interface UseStatusBridgeDeps {
  uiLanguage: UiLanguage;
  errorContextRef: MutableRefObject<StoreErrorContext>;
}

/**
 * 通知、状态文案、加载标记与商店关键报错弹窗桥接层：
 * - 统一收口原始商店英文报错的本地化映射与后台异步翻译回写；
 * - 区分右上角轻通知卡（showUcToast / pushNotice / setStatusText）与阻塞式居中报错弹窗（openStoreError）。
 */
export function useStatusBridge({ uiLanguage, errorContextRef }: UseStatusBridgeDeps) {
  const t = useT();
  const notifications = useNotifications();
  const { notify, update: updateNotice } = notifications;

  const [statusText, setStatusTextRaw] = useState(t("status.ready"));
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [storeErrorModal, setStoreErrorModal] = useState<ClassifiedStoreError | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogRequest | null>(null);
  const confirmResolverRef = useRef<((accepted: boolean) => void) | null>(null);

  const resolveConfirm = useCallback((accepted: boolean) => {
    const resolver = confirmResolverRef.current;
    confirmResolverRef.current = null;
    setConfirmDialog(null);
    resolver?.(accepted);
  }, []);

  const requestConfirm = useCallback((request: ConfirmDialogRequest): Promise<boolean> => {
    if (confirmResolverRef.current) {
      confirmResolverRef.current(false);
      confirmResolverRef.current = null;
    }
    return new Promise<boolean>((resolve) => {
      confirmResolverRef.current = resolve;
      setConfirmDialog(request);
    });
  }, []);

  const localizeStoreError = useCallback(
    (text: string) => {
      if (!text) return text;
      if (text.includes("CHANGES_ALREADY_IN_REVIEW")) return t("uc.gpChangesInReview");
      // 仅在文本含连续英文单词（疑似原始接口报错）时做清洗映射，保留原本纯中文界面提示原貌
      if (!/[A-Za-z]{4,}/.test(text)) return text;
      return humanizeStoreError(text, t).text;
    },
    [t]
  );

  /** 中文界面下仍夹着英文原始报错时,异步翻译后改写已发出的那条通知 */
  const translateNoticeLater = useCallback(
    (id: number, raw: string, shown: string) => {
      if (!id || uiLanguage !== "zh-CN" || !/[A-Za-z]{4,}/.test(shown)) return;
      void translateStoreErrorAsync(raw, uiLanguage, t).then((translated) => {
        if (translated && translated !== shown) updateNotice(id, translated);
      });
    },
    [t, uiLanguage, updateNotice]
  );

  /** 操作反馈类提示:弹右上角通知卡;未指定级别时按文案判断(含失败类词→错误,否则→提示)。 */
  const showUcToast = useCallback(
    (text: string, level?: NoticeLevel) => {
      const localized = localizeStoreError(text);
      notify(level ?? (ERROR_TEXT_RE.test(localized) ? "error" : "info"), localized);
    },
    [localizeStoreError, notify]
  );

  /** 只更新状态并记入消息记录,不弹通知卡(原因已在拖拽区/弹窗等就地展示时用) */
  const setStatusTextState = useCallback(
    (text: string, level?: NoticeLevel) => {
      setStatusTextRaw(text);
      notify(level ?? (ERROR_TEXT_RE.test(text) ? "error" : "info"), text, { toast: false });
    },
    [notify]
  );

  const pushNotice = useCallback(
    (kind: "info" | "error", text: string) => {
      const shown = kind === "error" ? localizeStoreError(text) : text;
      const id = notify(kind, shown);
      if (kind === "error") translateNoticeLater(id, text, shown);
    },
    [localizeStoreError, notify, translateNoticeLater]
  );

  /**
   * 状态写入的统一入口:每条都进消息记录(侧栏底部入口显示最新一条)。
   * 只有成功完成的操作、警告、错误才弹右上角通知卡;拉取/载入这类后台进度(info)只记录。
   */
  const setStatusText = useCallback(
    (raw: string, opts: { level?: NoticeLevel; toast?: boolean } = {}) => {
      const text = localizeStoreError(raw);
      setStatusTextRaw(text);
      const level: NoticeLevel = opts.level ?? (text !== raw || ERROR_TEXT_RE.test(text) ? "error" : "info");
      const id = notify(level, text, { toast: opts.toast ?? level !== "info" });
      if (level === "error") translateNoticeLater(id, raw, text);
    },
    [localizeStoreError, notify, translateNoticeLater]
  );

  const openStoreError = useCallback(
    (rawReason: string, store?: StoreKind) => {
      const text = localizeStoreError(rawReason);
      // 已弹居中模态窗,不再重复弹通知卡;只记入消息记录便于事后回看
      setStatusTextState(text, "error");
      const { appleId, packageName } = errorContextRef.current;
      setStoreErrorModal(classifyStoreError(rawReason, { store, appleId, packageName }));
    },
    [errorContextRef, localizeStoreError, setStatusTextState]
  );

  useEffect(() => {
    setStatusText(t("status.ready"));
  }, [setStatusText, t]);

  const withLoading = useCallback(
    async (key: string, fn: () => Promise<void>) => {
      setLoadingKey(key);
      try {
        await fn();
      } catch (err: unknown) {
        setStatusText(err instanceof Error ? err.message : t("status.operationFailed"));
      } finally {
        setLoadingKey((current) => (current === key ? null : current));
      }
    },
    [setStatusText, t]
  );

  return {
    notifications,
    statusText,
    loadingKey,
    withLoading,
    storeErrorModal,
    setStoreErrorModal,
    confirmDialog,
    requestConfirm,
    resolveConfirm,
    localizeStoreError,
    showUcToast,
    pushNotice,
    setStatusText,
    setStatusTextState,
    openStoreError
  };
}

export type StatusBridge = ReturnType<typeof useStatusBridge>;
