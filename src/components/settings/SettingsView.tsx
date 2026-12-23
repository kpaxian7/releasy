import {
  AppWindow,
  Check,
  KeyRound,
  Languages,
  MonitorSmartphone,
  Palette,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Zap
} from "lucide-react";
import { useEffect, useState } from "react";
import type { AiTranslationConfig, BoundAccount, CredentialSummary, StoreKind } from "../../types";
import { CredentialList } from "../shared/CredentialList";
import { PanelHeading } from "../shared/PanelHeading";
import { uiLanguageOptions, useT, type UiLanguage } from "../../i18n";
import type { ThemeMode } from "../../app/theme";

const AI_PRESETS = [
  { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  { id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini"
  },
  { id: "ollama", label: "Ollama (Local)", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5:7b" }
] as const;

interface SettingsViewProps {
  googleSummaries: CredentialSummary[];
  appleSummaries: CredentialSummary[];
  /** 已关联的商店账号（凭据绑定在绑定页完成;此处管理/移除） */
  accounts: Record<StoreKind, BoundAccount[]>;
  activeAccountId: Record<StoreKind, string>;
  uiLanguage: UiLanguage;
  onRemoveAccount: (store: StoreKind, accountId: string) => void;
  /** 去绑定页更换 App Store 密钥(同一团队的新密钥接替旧密钥,绑定不用重建) */
  onReplaceAppleKey: () => void;
  onLanguageChange: (next: UiLanguage) => void | Promise<void>;
  theme: ThemeMode;
  onThemeChange: (next: ThemeMode) => void | Promise<void>;
  onNotice?: (message: string) => void;
}

export function SettingsView(props: SettingsViewProps) {
  const t = useT();
  const [confirmingRemove, setConfirmingRemove] = useState("");

  // 本地 BYOK AI 翻译设置状态
  const [aiConfig, setAiConfig] = useState<AiTranslationConfig | null>(null);
  const [baseUrl, setBaseUrl] = useState("https://api.openai.com/v1");
  const [model, setModel] = useState("gpt-4o-mini");
  const [translateErrors, setTranslateErrors] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [aiSaving, setAiSaving] = useState(false);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiFeedback, setAiFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const refreshKeyStatusForUrl = async (nextBaseUrl: string) => {
    const api = window.releasy;
    if (!api?.getAiConfig) return;
    try {
      const cfg = await api.getAiConfig({ baseUrl: nextBaseUrl });
      if (cfg) setAiConfig(cfg);
    } catch {
      // ignore while typing incomplete URL
    }
  };

  useEffect(() => {
    let cancelled = false;
    const api = window.releasy;
    if (!api?.getAiConfig) return;
    void api.getAiConfig().then((cfg) => {
      if (cancelled || !cfg) return;
      setAiConfig(cfg);
      setBaseUrl(cfg.baseUrl);
      setModel(cfg.model);
      setTranslateErrors(Boolean(cfg.translateErrors));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSaveAi = async (clearApiKey = false) => {
    const api = window.releasy;
    if (!api?.saveAiConfig) return;
    setAiSaving(true);
    setAiFeedback(null);
    try {
      const res = await api.saveAiConfig({
        baseUrl,
        model,
        translateErrors,
        apiKey: clearApiKey ? undefined : apiKeyInput,
        clearApiKey
      });
      if (res.ok) {
        setAiConfig(res.config);
        setBaseUrl(res.config.baseUrl);
        setModel(res.config.model);
        setTranslateErrors(Boolean(res.config.translateErrors));
        setApiKeyInput("");
        const msg = clearApiKey ? t("ai.keyCleared") : t("ai.saved");
        setAiFeedback({ kind: "ok", text: msg });
        props.onNotice?.(msg);
      } else {
        setAiFeedback({ kind: "err", text: res.reason });
      }
    } finally {
      setAiSaving(false);
    }
  };

  const handleTestAi = async () => {
    const api = window.releasy;
    if (!api?.testAiConfig) return;
    setAiTesting(true);
    setAiFeedback(null);
    try {
      // 若表单有未保存的改动或刚填了新密钥，先自动保存再测连通性
      if (
        api.saveAiConfig &&
        (apiKeyInput.trim() ||
          baseUrl !== aiConfig?.baseUrl ||
          model !== aiConfig?.model ||
          translateErrors !== Boolean(aiConfig?.translateErrors))
      ) {
        const saved = await api.saveAiConfig({ baseUrl, model, translateErrors, apiKey: apiKeyInput });
        if (!saved.ok) {
          setAiFeedback({ kind: "err", text: saved.reason });
          return;
        }
        setAiConfig(saved.config);
        setBaseUrl(saved.config.baseUrl);
        setModel(saved.config.model);
        setTranslateErrors(Boolean(saved.config.translateErrors));
        setApiKeyInput("");
      }
      const res = await api.testAiConfig({ baseUrl, model });
      if (res.ok) {
        setAiFeedback({
          kind: "ok",
          text: t("ai.testOk", { model: res.model, ms: res.latencyMs })
        });
      } else {
        setAiFeedback({ kind: "err", text: res.reason });
      }
    } finally {
      setAiTesting(false);
    }
  };

  const renderAccountRows = (store: StoreKind) => {
    const list = props.accounts[store];
    if (list.length === 0) return null;
    return (
      <ul className="settings-account-list">
        {list.map((account) => {
          const key = `${store}:${account.id}`;
          const confirming = confirmingRemove === key;
          return (
            <li className="settings-account-row" key={account.id}>
              <div className="settings-account-name">
                <strong>{account.label}</strong>
                {account.detail ? <span>{account.detail}</span> : null}
              </div>
              {props.activeAccountId[store] === account.id ? (
                <span className="settings-account-active">{t("settings.currentAccount")}</span>
              ) : null}
              {store === "apple" ? (
                <button
                  className="secondary compact settings-account-replace"
                  title={t("settings.replaceKeyTip")}
                  onClick={props.onReplaceAppleKey}
                >
                  <KeyRound size={13} />
                  {t("settings.replaceKey")}
                </button>
              ) : null}
              <button
                className={`secondary compact settings-account-remove ${confirming ? "confirming" : ""}`}
                title={t("settings.removeAccountTip")}
                onClick={() => {
                  if (!confirming) {
                    setConfirmingRemove(key);
                    return;
                  }
                  setConfirmingRemove("");
                  props.onRemoveAccount(store, account.id);
                }}
                onBlur={() => setConfirmingRemove("")}
              >
                <Trash2 size={13} />
                {confirming ? t("settings.removeAccountConfirm") : t("settings.removeAccount")}
              </button>
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <>
      <header className="workspace-header">
        <div>
          <span className="eyebrow">{t("settings.eyebrow")}</span>
          <h1>{t("settings.title")}</h1>
        </div>
      </header>
      <section className="settings-grid">
        <div className="panel settings-appearance-panel">
          <PanelHeading icon={Palette} title={t("settings.appearance")} />
          <div className="form-grid">
            <label>
              <span>{t("settings.uiLanguage")}</span>
              <select
                value={props.uiLanguage}
                onChange={(e) => props.onLanguageChange(e.target.value as UiLanguage)}
              >
                {uiLanguageOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="settings-theme-row">
              <span id="settings-theme-label">{t("settings.theme")}</span>
              <div className="nd-seg" role="group" aria-labelledby="settings-theme-label">
                {(["light", "dark"] as ThemeMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={props.theme === mode}
                    onClick={() => props.onThemeChange(mode)}
                  >
                    {t(mode === "light" ? "settings.themeLight" : "settings.themeDark")}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="panel settings-ai-panel">
          <div className="panel-heading">
            <h2>
              <Languages size={16} />
              {t("ai.title")}
            </h2>
            <span className={`ai-status-badge ${aiConfig?.configured ? "is-ok" : ""}`}>
              {aiConfig?.configured ? t("ai.statusReady") : t("ai.statusUnset")}
            </span>
          </div>
          <p className="settings-ai-desc">{t("ai.desc")}</p>

          <div className="settings-ai-presets" role="group" aria-label={t("ai.presetsLabel")}>
            <span className="settings-ai-presets-label">{t("ai.presetsLabel")}</span>
            {AI_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`secondary compact${baseUrl === preset.baseUrl ? " is-selected" : ""}`}
                onClick={() => {
                  setBaseUrl(preset.baseUrl);
                  setModel(preset.model);
                  setApiKeyInput("");
                  setAiFeedback(null);
                  void refreshKeyStatusForUrl(preset.baseUrl);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="form-grid settings-ai-grid">
            <label>
              <span>{t("ai.baseUrl")}</span>
              <input
                type="url"
                value={baseUrl}
                placeholder="https://api.openai.com/v1"
                onChange={(e) => setBaseUrl(e.target.value)}
                onBlur={(e) => void refreshKeyStatusForUrl(e.target.value)}
              />
            </label>
            <label>
              <span>{t("ai.model")}</span>
              <input
                type="text"
                value={model}
                placeholder="gpt-4o-mini"
                onChange={(e) => setModel(e.target.value)}
              />
            </label>
            <label className="wide">
              <span className="field-label-row">
                <span>{t("ai.apiKey")}</span>
                {aiConfig?.hasApiKey ? (
                  <span className="uc-mono settings-ai-key-hint">
                    {t("ai.savedKeyMask", { mask: aiConfig.apiKeyPreview })}
                  </span>
                ) : null}
              </span>
              <input
                type="password"
                value={apiKeyInput}
                autoComplete="off"
                placeholder={aiConfig?.hasApiKey ? t("ai.apiKeyKeepPlaceholder") : "sk-..."}
                onChange={(e) => setApiKeyInput(e.target.value)}
              />
            </label>
            <label className="wide" style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 8 }}>
              <input
                type="checkbox"
                checked={translateErrors}
                onChange={(e) => setTranslateErrors(e.target.checked)}
                style={{ width: "auto" }}
              />
              <span>{t("ai.translateErrorsLabel")}</span>
            </label>
          </div>

          <div className="settings-ai-actions">
            <button
              type="button"
              className="primary"
              disabled={aiSaving || aiTesting}
              onClick={() => void handleSaveAi(false)}
            >
              {aiSaving ? <RefreshCw size={14} className="spin" /> : <Check size={14} />}
              {t("ai.save")}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={aiSaving || aiTesting}
              onClick={() => void handleTestAi()}
            >
              {aiTesting ? <RefreshCw size={14} className="spin" /> : <Zap size={14} />}
              {aiTesting ? t("ai.testing") : t("ai.test")}
            </button>
            {aiConfig?.hasApiKey ? (
              <button
                type="button"
                className="secondary"
                disabled={aiSaving || aiTesting}
                onClick={() => void handleSaveAi(true)}
              >
                <Trash2 size={14} />
                {t("ai.clearKey")}
              </button>
            ) : null}
            {aiFeedback ? (
              <span className={`settings-ai-feedback is-${aiFeedback.kind}`}>{aiFeedback.text}</span>
            ) : null}
          </div>
        </div>

        <div className="panel settings-accounts">
          <PanelHeading icon={ShieldCheck} title={t("settings.accountsTitle")} />
          <div className="accounts-row">
            <div className="account-block">
              <div className="section-title">
                <MonitorSmartphone size={15} />
                <span>Google Play</span>
              </div>
              {renderAccountRows("google")}
              <CredentialList summaries={props.googleSummaries} />
              {props.accounts.google.length === 0 ? (
                <p className="settings-bind-hint">{t("settings.bindOnBindingPage")}</p>
              ) : null}
            </div>
            <div className="account-block">
              <div className="section-title">
                <AppWindow size={15} />
                <span>App Store</span>
              </div>
              {renderAccountRows("apple")}
              <CredentialList summaries={props.appleSummaries} />
              {props.accounts.apple.length === 0 ? (
                <p className="settings-bind-hint">{t("settings.bindOnBindingPage")}</p>
              ) : null}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
