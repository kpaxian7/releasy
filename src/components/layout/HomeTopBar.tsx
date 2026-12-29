import { ArrowLeft, Settings } from "lucide-react";
import type { StoreKind, WorkspaceKind } from "../../types";
import { useT } from "../../i18n";
import brandLogo from "../../assets/brand-logo.png";

interface HomeTopBarProps {
  workspace: WorkspaceKind;
  inGuide: boolean;
  accountLabels: Record<StoreKind, { label: string; detail?: string } | null>;
  onGoHome: () => void;
  onOpenSettings: () => void;
}

const isMacPlatform =
  typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "");

export function HomeTopBar({
  workspace,
  inGuide,
  accountLabels,
  onGoHome,
  onOpenSettings
}: HomeTopBarProps) {
  const t = useT();
  const inSettings = workspace === "settings";
  const canGoHome = inSettings || inGuide;

  const brandContent = (
    <>
      <div className="brand-mark">
        <img src={brandLogo} alt="" />
      </div>
      <strong className="brand-wordmark">Releasy</strong>
    </>
  );

  const renderStoreBadge = (store: StoreKind, title: string) => {
    const account = accountLabels[store];
    const connected = Boolean(account);
    const tip = connected
      ? `${title} · ${account?.label || ""}`
      : t("home.storeUnconnectedTip", { store: title });
    return (
      <span
        key={store}
        className={`home-store-pill${connected ? " is-connected" : ""}`}
        title={tip}
      >
        <span className="home-store-dot" aria-hidden="true" />
        <span>{title}</span>
      </span>
    );
  };

  return (
    <header className={`home-topbar${isMacPlatform ? " is-mac" : ""}`}>
      <div className="home-topbar-inner">
        {canGoHome ? (
          <button
            type="button"
            className="home-brand is-clickable"
            onClick={onGoHome}
            title={t("sidebar.chooseApp")}
          >
            {brandContent}
          </button>
        ) : (
          <div className="home-brand">{brandContent}</div>
        )}

        <div className="home-topbar-actions">
          <div className="home-store-pills" aria-label={t("home.storeStatusAria")}>
            {renderStoreBadge("apple", "App Store")}
            {renderStoreBadge("google", "Google Play")}
          </div>

          <span className="home-topbar-sep" aria-hidden="true" />

          {inSettings ? (
            <button type="button" className="home-nav-btn" onClick={onGoHome}>
              <ArrowLeft size={14} strokeWidth={1.85} />
              <span>{t("sidebar.chooseApp")}</span>
            </button>
          ) : null}

          <button
            type="button"
            className={`home-nav-btn settings-entry${inSettings ? " is-active" : ""}`}
            onClick={inSettings ? onGoHome : onOpenSettings}
          >
            <Settings size={15} strokeWidth={1.8} />
            <span>{t("sidebar.settingsEntry")}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
