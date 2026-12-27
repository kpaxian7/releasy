import { useEffect, useState } from "react";
import { CircleAlert, ExternalLink, Lock, Pencil, Plus, RefreshCw } from "lucide-react";
import type { StoreKind, StoreVersion } from "../types";
import { useT } from "../i18n";
import { versionStatusKey } from "./checklist";
import { bindingDisplay, bindingModeOfBinding, type AppBinding } from "./bindings";

/**
 * 发布导航栏（主侧边栏「发布工作台」下方,进入绑定后展示）:
 * 当前应用卡（切换回绑定页）+ G/A switch + 当前端的版本列表 + 创建新版本。
 * 两端各自独立选版本（默认各选第一个）;switch 只切换列表展示的端,
 * 另一端的选中保持不变,可编辑性按端作用到操作台条目上。
 */

interface ReleaseRailProps {
  binding: AppBinding;
  versions: Record<StoreKind, StoreVersion[]>;
  versionsLoading: Record<StoreKind, boolean>;
  /** 该端版本拉取失败的原因（空串=无错）;失败不清空已有列表,仅在此提示 + 重试 */
  versionsError: Record<StoreKind, string>;
  selectedVersionIds: Record<StoreKind, string>;
  railStore: StoreKind;
  onRailStoreChange: (store: StoreKind) => void;
  /** 当前在设置页时点击应用卡可切回工作台主区 */
  onFocusWorkbench?: () => void;
  onSelectVersion: (store: StoreKind, versionId: string) => void;
  onRefreshVersions: () => void;
  onCreateVersion: (store: StoreKind) => void;
  /** 已绑定各端版本均已拉取完成;之前不展示「新建版本」（避免对着未知的版本列表新建） */
  versionsReady: boolean;
  /** 选中版本处于「等待手动发布」（AS 已过审待放行 / GP 带构建的草稿 release）→ 提示 + 跳网页发布 */
  manualReleasePending?: Record<StoreKind, boolean>;
  onOpenStoreConsole?: (store: StoreKind) => void;
  onPairOtherEnd: () => void;
  /** 右键版本行 → 修改版本号（仅可编辑版本出菜单） */
  onRenameVersion: (store: StoreKind, versionId: string) => void;
}

function glyphOf(name: string): string {
  return (name || "?").trim().slice(0, 2).toUpperCase();
}

function normVersion(value?: string): string {
  return String(value || "").trim().replace(/^v/i, "");
}

export function ReleaseRail(props: ReleaseRailProps) {
  const t = useT();
  const [lockTipOpen, setLockTipOpen] = useState(false);
  // 版本行右键菜单（仅可编辑版本）：点击别处 / Esc 关闭
  const [versionMenu, setVersionMenu] = useState<{
    store: StoreKind;
    versionId: string;
    x: number;
    y: number;
  } | null>(null);
  useEffect(() => {
    if (!versionMenu) return;
    const close = () => setVersionMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [versionMenu]);
  const display = bindingDisplay(props.binding);
  const mode = bindingModeOfBinding(props.binding);
  // 单端绑定不显示 switch,固定展示存在的那端
  const store: StoreKind = mode === "dual" ? props.railStore : mode;
  const list = props.versions[store];
  const busy = props.versionsLoading[store];
  const error = props.versionsError[store];
  const selectedId = props.selectedVersionIds[store];

  // 双端选中的版本不全可编辑 → switch 下方提示(感叹号点开)
  const selectedOf = (end: StoreKind): StoreVersion | undefined =>
    props.versions[end].find((version) => version.id === props.selectedVersionIds[end]);
  const appleLocked = mode === "dual" && selectedOf("apple")?.editable === false;
  const googleLocked = mode === "dual" && selectedOf("google")?.editable === false;
  const lockTip =
    appleLocked && googleLocked
      ? t("uc.railTipBothLocked")
      : appleLocked
      ? t("uc.railTipOneLocked", { store: "App Store" })
      : googleLocked
      ? t("uc.railTipOneLocked", { store: "Google Play" })
      : "";

  // 与 Step4 / 绑定卡同一套统一状态桶(versionStatusKey):准备提交/待审核/审核中/待发布/已上架/被拒绝/已撤回,
  // 不再用 console.versionState.* 逐状态词表(避免同一状态两处叫法不一致,如「可分发」vs「已上架」)
  const stateLabel = (version: StoreVersion): string => t(versionStatusKey(version.state));

  return (
    <div className="uc-rail">
      <section
        className={`uc-side-appcard${props.onFocusWorkbench ? " is-clickable" : ""}`}
        aria-label={t("uc.currentApp")}
        onClick={props.onFocusWorkbench}
      >
        {props.binding.apple && props.binding.google ? (
          <div className="uc-side-dual-icons">
            <button
              type="button"
              className={`uc-side-dual-tile is-apple${store === "apple" ? " is-front" : " is-back"}`}
              title={`App Store · ${props.binding.apple.name}`}
              aria-label={`App Store · ${props.binding.apple.name}`}
              onClick={() => props.onRailStoreChange("apple")}
            >
              {props.binding.apple.iconUrl ? (
                <img className="uc-glyph is-dual" src={props.binding.apple.iconUrl} alt="" />
              ) : (
                <span className="uc-glyph uc-side-glyph is-dual">{glyphOf(props.binding.apple.name)}</span>
              )}
            </button>
            <button
              type="button"
              className={`uc-side-dual-tile is-google${store === "google" ? " is-front" : " is-back"}`}
              title={`Google Play · ${props.binding.google.name}`}
              aria-label={`Google Play · ${props.binding.google.name}`}
              onClick={() => props.onRailStoreChange("google")}
            >
              {props.binding.google.iconUrl ? (
                <img className="uc-glyph is-dual" src={props.binding.google.iconUrl} alt="" />
              ) : (
                <span className="uc-glyph uc-side-glyph is-dual">{glyphOf(props.binding.google.name)}</span>
              )}
            </button>
          </div>
        ) : display.iconUrl ? (
          <img className="uc-glyph" src={display.iconUrl} alt="" />
        ) : (
          <span className="uc-glyph uc-side-glyph">{glyphOf(display.name)}</span>
        )}
        {props.binding.apple && props.binding.google && display.hasDistinctNames ? (
          <div className="uc-side-appname is-dual-names">
            <button
              type="button"
              className={`uc-side-name-row${store === "apple" ? " is-active" : ""}`}
              title={`App Store · ${props.binding.apple.name} (${props.binding.apple.identifier})`}
              onClick={() => props.onRailStoreChange("apple")}
            >
              <span className="uc-side-store-tag">{t("binding.storeTagApple")}</span>
              <span className="uc-side-name-text">{props.binding.apple.name}</span>
            </button>
            <button
              type="button"
              className={`uc-side-name-row${store === "google" ? " is-active" : ""}`}
              title={`Google Play · ${props.binding.google.name} (${props.binding.google.identifier})`}
              onClick={() => props.onRailStoreChange("google")}
            >
              <span className="uc-side-store-tag">{t("binding.storeTagGoogle")}</span>
              <span className="uc-side-name-text">{props.binding.google.name}</span>
            </button>
          </div>
        ) : (
          <div className="uc-side-appname">
            <strong>{display.name || t("common.unnamedApp")}</strong>
            <span className="uc-mono">
              {props.binding.apple && props.binding.google
                ? `${props.binding.apple.identifier} ⇄ ${props.binding.google.identifier}`
                : (props.binding.apple || props.binding.google)?.identifier}
            </span>
          </div>
        )}
      </section>

      {mode === "dual" ? (
        <div className="uc-rail-switch" role="tablist" aria-label={t("uc.railSwitchAria")}>
          <button
            type="button"
            role="tab"
            aria-selected={store === "google"}
            className={store === "google" ? "is-active" : ""}
            onClick={() => props.onRailStoreChange("google")}
          >
            Google Play
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={store === "apple"}
            className={store === "apple" ? "is-active" : ""}
            onClick={() => props.onRailStoreChange("apple")}
          >
            App Store
          </button>
        </div>
      ) : null}

      {lockTip ? (
        <div className="uc-rail-tip">
          <button
            type="button"
            className="uc-rail-tip-btn"
            aria-expanded={lockTipOpen}
            onClick={() => setLockTipOpen((open) => !open)}
          >
            <CircleAlert size={13} />
            <span>{t("uc.railTipLabel")}</span>
          </button>
          {lockTipOpen ? <p className="uc-rail-tip-pop">{lockTip}</p> : null}
        </div>
      ) : null}

      <section className="uc-side-block uc-side-releases" aria-label={t("uc.releases")}>
        <div className="uc-side-releases-head">
          <span className="uc-side-minilabel">{t("uc.releases")}</span>
          <button
            type="button"
            className="uc-side-iconbtn"
            aria-label={t("uc.refreshReleases")}
            title={t("uc.refreshReleases")}
            onClick={props.onRefreshVersions}
          >
            <RefreshCw size={13} className={busy ? "spin" : ""} />
          </button>
        </div>
        {list.length > 0 && error && !busy ? (
          // 列表保留(失败不清空),仅提示本次刷新失败 + 重试
          <button type="button" className="uc-side-stale" onClick={props.onRefreshVersions}>
            <CircleAlert size={12} />
            <span>{t("uc.releasesStale")}</span>
            <span className="uc-side-stale-retry">{t("uc.retry")}</span>
          </button>
        ) : null}
        {list.length === 0 ? (
          error && !busy ? (
            <div className="uc-side-empty uc-side-empty-error">
              <span>{t("uc.versionsLoadFailed")}</span>
              <button type="button" className="uc-side-newrelease" onClick={props.onRefreshVersions}>
                <RefreshCw size={13} />
                {t("uc.retry")}
              </button>
            </div>
          ) : (
            <div className="uc-side-empty">
              {busy ? t("uc.releasesLoading") : t("uc.noReleases")}
            </div>
          )
        ) : (
          list.map((version) => {
            const active = version.id === selectedId;
            const code = version.versionCodes?.[0];
            return (
              <button
                type="button"
                key={version.id}
                className={`uc-side-release ${active ? "is-active" : ""}`}
                title={
                  store === "google" && code
                    ? t("uc.gpVersionTitle", { name: normVersion(version.versionString), code })
                    : undefined
                }
                onClick={() => props.onSelectVersion(store, version.id)}
                onContextMenu={(event) => {
                  if (!version.editable) return; // 锁定版本（已上架/审核中等）不可改名
                  event.preventDefault();
                  event.stopPropagation();
                  const menuW = 160;
                  const menuH = 44;
                  const x = Math.max(8, Math.min(event.clientX, window.innerWidth - menuW - 8));
                  const y = Math.max(8, Math.min(event.clientY, window.innerHeight - menuH - 8));
                  setVersionMenu({ store, versionId: version.id, x, y });
                }}
              >
                <span className="uc-side-release-num">
                  <span className="uc-mono">
                    v{normVersion(version.versionString)}
                    {store === "google" && code && String(code) !== normVersion(version.versionString)
                      ? ` (${code})`
                      : ""}
                  </span>
                  {!version.editable ? (
                    <span className="uc-side-lock">
                      <Lock size={9} strokeWidth={2.5} />
                      {t("uc.lockedTag")}
                    </span>
                  ) : active ? (
                    <span className="uc-side-release-state">{t("uc.editing")}</span>
                  ) : null}
                </span>
                <span className="uc-side-release-state">{stateLabel(version)}</span>
              </button>
            );
          })
        )}
        {props.versionsReady ? (
          <button
            type="button"
            className="uc-side-newrelease"
            onClick={() => props.onCreateVersion(store)}
          >
            <Plus size={14} />
            {t("uc.newRelease")}
          </button>
        ) : null}
        {props.manualReleasePending?.[store] && props.onOpenStoreConsole ? (
          // 选中版本等待手动发布：官网侧才能放行（AS 有 API 但产品决定两端一致走网页;GP 无 API）
          <div className="uc-side-manualrelease">
            <span className="uc-side-manualrelease-hint">
              <CircleAlert size={13} />
              {store === "apple" ? t("uc.manualReleaseHintAs") : t("uc.manualReleaseHintGp")}
            </span>
            <button
              type="button"
              className="uc-side-newrelease uc-side-openconsole"
              onClick={() => props.onOpenStoreConsole?.(store)}
            >
              <ExternalLink size={14} />
              {t("uc.openConsoleRelease")}
            </button>
          </div>
        ) : store === "google" && selectedOf("google")?.state === "NOT_SENT_FOR_REVIEW" && props.onOpenStoreConsole ? (
          // 选中版本处于 GP「尚未送审的更改」：可在步骤 04 提交，也可一键去 Play Console 发布概览送审
          <div className="uc-side-manualrelease">
            <span className="uc-side-manualrelease-hint">
              <CircleAlert size={13} />
              {t("uc.notSentHintGp")}
            </span>
            <button
              type="button"
              className="uc-side-newrelease uc-side-openconsole"
              onClick={() => props.onOpenStoreConsole?.("google")}
            >
              <ExternalLink size={14} />
              {t("uc.openConsoleSendReview")}
            </button>
          </div>
        ) : null}
        {mode !== "dual" ? (
          <button type="button" className="uc-side-pair" onClick={props.onPairOtherEnd}>
            <Plus size={13} />
            {t("uc.pairOtherEnd", { store: mode === "apple" ? "Google Play" : "App Store" })}
          </button>
        ) : null}
      </section>

      {versionMenu ? (
        <div className="uc-rail-menu" style={{ left: versionMenu.x, top: versionMenu.y }}>
          <button
            type="button"
            className="uc-rail-menu-item"
            onClick={() => {
              props.onRenameVersion(versionMenu.store, versionMenu.versionId);
              setVersionMenu(null);
            }}
          >
            <Pencil size={13} />
            {t("uc.renameVersion")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
