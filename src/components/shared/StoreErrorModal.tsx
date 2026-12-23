import { useEffect, useState } from "react";
import { CircleAlert, ExternalLink, Languages, RefreshCw } from "lucide-react";
import { useI18n } from "../../i18n";
import {
  humanizeStoreError,
  translateStoreErrorAsync,
  type ClassifiedStoreError
} from "../../utils/storeErrorClassifier";
import { useBackdropDismiss } from "./useBackdropDismiss";

interface StoreErrorModalProps {
  error: ClassifiedStoreError;
  onClose: () => void;
  onOpenConsole?: (url: string) => void;
}

export function StoreErrorModal({ error, onClose, onOpenConsole }: StoreErrorModalProps) {
  const { language, t } = useI18n();
  const [translatedSummary, setTranslatedSummary] = useState<string>("");
  const [translating, setTranslating] = useState(false);
  const [canManualTranslate, setCanManualTranslate] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (error.knownCategory && error.summaryKey) {
      setTranslatedSummary(t(error.summaryKey, error.summaryVars));
      setTranslating(false);
      setCanManualTranslate(false);
      return;
    }
    const initial = humanizeStoreError(error.rawError, t, { store: error.store });
    setTranslatedSummary(initial.text);
    if (initial.matched) {
      setTranslating(false);
      setCanManualTranslate(false);
      return;
    }
    setTranslating(true);
    void translateStoreErrorAsync(error.rawError, language, t, { store: error.store }).then((res) => {
      if (cancelled) return;
      setTranslatedSummary(res);
      setTranslating(false);
      // 若默认未开启自动 AI 报错翻译且当前仍是未翻译的英文原文，提供一键手动翻译按钮
      setCanManualTranslate(language === "zh-CN" && res === initial.cleaned && /[A-Za-z]{4,}/.test(res));
    });
    return () => {
      cancelled = true;
    };
  }, [error, language, t]);

  const handleManualTranslate = () => {
    setTranslating(true);
    setCanManualTranslate(false);
    void translateStoreErrorAsync(error.rawError, language, t, { store: error.store }, { force: true }).then((res) => {
      setTranslatedSummary(res);
      setTranslating(false);
    });
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const backdrop = useBackdropDismiss(onClose);

  const storeName =
    error.store === "apple"
      ? "App Store Connect"
      : error.store === "google"
        ? "Google Play"
        : "";
  const badgeText =
    storeName && error.httpStatus
      ? t("errModal.badgeHttp", { store: storeName, code: error.httpStatus })
      : storeName
        ? t("errModal.badgeStore", { store: storeName })
        : t("errModal.badgeGeneral");

  return (
    <div
      className="modal-overlay"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="store-err-modal-title"
      {...backdrop}
    >
      <div className="modal store-error-modal" onClick={(event) => event.stopPropagation()}>
        <header className="store-error-head">
          <div className="store-error-badge-row">
            <span className="store-error-badge">
              <CircleAlert size={13} />
              <span>{badgeText}</span>
            </span>
          </div>
          <strong id="store-err-modal-title">{t(error.titleKey, error.titleVars)}</strong>
        </header>

        <div className="modal-body store-error-body">
          {translating ? (
            <p className="store-error-summary is-translating">
              <RefreshCw size={13} className="spin" />
              <span>{t("errModal.translating")}</span>
            </p>
          ) : (
            <p className="store-error-summary">{translatedSummary}</p>
          )}
        </div>

        <footer className="modal-actions store-error-actions">
          <button type="button" className="uc-ghost-button" onClick={onClose}>
            {t("errModal.close")}
          </button>
          {canManualTranslate && !translating ? (
            <button type="button" className="uc-ghost-button" onClick={handleManualTranslate}>
              <Languages size={14} />
              <span>{t("errModal.translateBtn")}</span>
            </button>
          ) : null}
          {error.consoleUrl && error.consoleLabelKey ? (
            <button
              type="button"
              className="uc-primary-button"
              onClick={() => {
                if (onOpenConsole) onOpenConsole(error.consoleUrl!);
                else window.open(error.consoleUrl!, "_blank", "noreferrer");
                onClose();
              }}
            >
              <span>{t(error.consoleLabelKey)}</span>
              <ExternalLink size={14} />
            </button>
          ) : null}
        </footer>
      </div>
    </div>
  );
}
