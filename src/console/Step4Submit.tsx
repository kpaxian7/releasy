import { useEffect, useState, type ReactNode } from "react";
import { ArrowRight, ExternalLink, Info, RefreshCw, UploadCloud, X } from "lucide-react";
import type { AppleBuildOption, DeployState, GoogleBundleOption, LocalUploadEntry, StoreKind } from "../types";
import { useT } from "../i18n";
import { versionStatusKey, type ChecklistResult } from "./checklist";
import type { BindingMode, MetadataPair } from "./unified";
import { isComplianceMissing } from "../components/shared/ComplianceModal";
import { useBackdropDismiss } from "../components/shared/useBackdropDismiss";
import { sortBuildsNewestFirst } from "../app/helpers";

/**
 * 步骤 04 · 安装包与提交：
 * 左 AS 列（TestFlight 构建单选 / 出口合规 / 手动发布）+ 右 GP 列（.aab 拖放 / 手动发布），
 * 下方 5×双端检查清单（联动跳转）与三提交按钮（仅 AS / 仅 GP / 双端）。
 */

interface Step4SubmitProps {
  pair: MetadataPair;
  mode: BindingMode;
  deploy: Record<StoreKind, DeployState>;
  checklist: ChecklistResult;
  buildsLoading: boolean;
  submitting: boolean;
  readOnly: boolean;
  /** 按端只读:该端选中版本不可编辑时,该端列与提交按钮置灰 */
  readOnlyByStore: Record<StoreKind, boolean>;
  onRefreshBuilds: () => void;
  onSelectBuild: (build: AppleBuildOption) => void;
  /** 打开出口合规设置（加密声明）模态——针对指定 build（在条目里点击触发）。 */
  onOpenCompliance: (build: AppleBuildOption) => void;
  /** AS 手动发布：MANUAL=批准后手动发布 / AFTER_APPROVAL=批准后自动发布。 */
  onReleaseTypeChange: (value: "MANUAL" | "AFTER_APPROVAL") => void;
  onIdfaChange: (value: boolean) => void;
  /** 上传 IPA 到 ASC(Build Upload API);上传后 ASC 处理几分钟,刷新构建列表可选中 */
  onPickIpa: () => void;
  onDropIpa: (file: File) => void;
  ipaUploading?: boolean;
  /** 上传中的产物占用拖拽区展示（logo+状态+loading），完成后拖拽区复原、成品出现在下方列表。 */
  localUploads: Record<StoreKind, LocalUploadEntry | null>;
  /** 关闭拖拽区的失败态（✕），恢复空闲可再次选择 */
  onDismissUpload: (store: StoreKind) => void;
  /** 整页拖入被拒绝(进行中/端锁定/类型不支持)时的提示 */
  onReject: (message: string) => void;
  onPickAab: () => void;
  onDropAab: (file: File) => void;
  aabUploading?: boolean;
  /** 选择 GP 已上传的 bundle（设为发布用 versionCode），类比 onSelectBuild。 */
  onSelectBundle: (bundle: GoogleBundleOption) => void;
  /** 重新拉取 GP bundle 列表（最新 3 个）。 */
  onRefreshBundles: () => void;
  bundlesLoading?: boolean;
  onDeployPatch: (store: StoreKind, patch: Partial<DeployState>) => void;
  onGoto: (step: 1 | 2 | 3, locale?: string) => void;
  onSubmitApple: () => void;
  onSubmitGoogle: () => void;
  onSubmitBoth: () => void;
  /** GP 首次提交（draft app）：不能经 API 送审，按钮改为跳转 Play Console。 */
  googleFirstSubmission?: boolean;
  onOpenGoogleConsole: () => void;
  /** 不可编辑（已上架/被拒绝）版本的展示信息：锁定端的构建列改为「大图标 + 版本 + 状态」卡片。 */
  lockedInfo: Record<StoreKind, { versionLabel: string; state: string; iconUrl?: string } | undefined>;
  extensionSlot?: ReactNode;
  onPrev: () => void;
}

export function Step4Submit(props: Step4SubmitProps) {
  const t = useT();
  const { pair, deploy, checklist } = props;
  // 整页文件拖入:>0 时显示全页虚线接收层(计数器抵消子元素 enter/leave 抖动)
  const [pageDrag, setPageDrag] = useState(0);
  const [confirmTarget, setConfirmTarget] = useState<"apple" | "google" | "both" | null>(null);
  const confirmBackdrop = useBackdropDismiss(() => {
    if (!props.submitting) setConfirmTarget(null);
  });

  useEffect(() => {
    if (!confirmTarget) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !props.submitting) setConfirmTarget(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmTarget, props.submitting]);

  useEffect(() => {
    const resetDrag = () => setPageDrag(0);
    window.addEventListener("dragend", resetDrag);
    window.addEventListener("blur", resetDrag);
    return () => {
      window.removeEventListener("dragend", resetDrag);
      window.removeEventListener("blur", resetDrag);
    };
  }, []);

  const apple = deploy.apple;
  const google = deploy.google;

  // 两端是否有上传/处理在途(在途时整页拖入报错并忽略；仅按真实上传状态与卡片阶段判定，避免 deploy.status 幽灵锁死)
  const appleBusy =
    Boolean(props.ipaUploading) ||
    props.localUploads.apple?.phase === "uploading" ||
    props.localUploads.apple?.phase === "processing";
  const googleBusy =
    Boolean(props.aabUploading) ||
    props.localUploads.google?.phase === "uploading";

  /** 整页拖入的分发:按扩展名区分 ipa/aab,端缺失/锁定/在途都拒绝并提示 */
  const handlePageDrop = (file: File) => {
    const name = (file.name || "").toLowerCase();
    if (name.endsWith(".ipa")) {
      if (!pair.apple) return props.onReject(t("uc.dropNoAppleEnd"));
      if (props.readOnlyByStore.apple) return props.onReject(t("uc.dropLockedEnd", { store: "App Store" }));
      if (appleBusy) return props.onReject(t("uc.dropBusyReject"));
      props.onDropIpa(file);
    } else if (name.endsWith(".aab")) {
      if (!pair.google) return props.onReject(t("uc.dropNoGoogleEnd"));
      if (props.readOnlyByStore.google) return props.onReject(t("uc.dropLockedEnd", { store: "Google Play" }));
      if (googleBusy) return props.onReject(t("uc.dropBusyReject"));
      props.onDropAab(file);
    } else {
      props.onReject(t("uc.dropUnsupported"));
    }
  };

  // 锁定端（已上架/被拒绝）构建列改为「大图标 + 版本 + 状态」卡片
  const renderLockedBuild = (store: StoreKind) => {
    const info = props.lockedInfo[store];
    return (
      <div className="uc-build-locked">
        {info?.iconUrl ? (
          <img className="uc-build-locked-icon" src={info.iconUrl} alt="" />
        ) : (
          <div className="uc-build-locked-icon is-empty" />
        )}
        <span className="uc-mono uc-build-locked-ver">{info?.versionLabel || "—"}</span>
        <span className="uc-build-locked-status">{t(versionStatusKey(info?.state))}</span>
        <span className="uc-build-locked-note">{t("uc.buildLocked")}</span>
      </div>
    );
  };

  // AS 构建最多展示最新 3 个，按上传时间从新到旧;当前选中项不在其中时替换掉第 3 个,
  // 仍按时间排序展示(不把选中项提到最前,否则顺序会随选中变化而错乱)
  const allAppleBuilds = sortBuildsNewestFirst(apple.appleBuilds || []);
  const latestThree = allAppleBuilds.slice(0, 3);
  const selectedBuild = allAppleBuilds.find((b) => b.id === apple.appleBuildId);
  const visibleAppleBuilds =
    !selectedBuild || latestThree.some((b) => b.id === selectedBuild.id)
      ? latestThree
      : sortBuildsNewestFirst([...latestThree.slice(0, 2), selectedBuild]);

  // 条目左侧「版本名称 / 版本号」上下两行(AS/GP 统一;缺失侧显示 —)
  const renderBuildName = (versionName: string, versionCode: string) => {
    const name = String(versionName || "").trim().replace(/^v/i, "");
    return (
      <span className="uc-build-name">
        <span className="uc-build-line">
          {t("uc.buildNameLabel")}: <span className="uc-mono">{name ? `v${name}` : "—"}</span>
        </span>
        <span className="uc-build-line">
          {t("uc.buildCodeLabel")}: <span className="uc-mono">{versionCode || "—"}</span>
        </span>
      </span>
    );
  };

  // 线上构建状态本地化（替代原样输出 processingState 小写英文）
  const buildStateText = (state: string) => {
    const normalized = (state || "").toUpperCase();
    if (normalized === "VALID") return t("uc.buildStateValid");
    if (normalized === "FAILED" || normalized === "INVALID") return t("uc.buildStateInvalid");
    return t("uc.buildStateProcessing");
  };

  /**
   * 拖拽区三态：空闲(可点/可拖) → 占用(产物 logo + 版本 + 上传中/处理中,锁定交互)
   * → 失败(红态 + 原因,点击重选 / ✕ 关闭)。成功后复原空闲,成品由下方列表刷新接管。
   */
  const renderDropzone = (store: StoreKind) => {
    const entry = props.localUploads[store];
    const busy = Boolean(entry && (entry.phase === "uploading" || entry.phase === "processing"));
    const failed = Boolean(
      entry && (entry.phase === "upload-failed" || entry.phase === "process-failed")
    );
    const locked =
      props.readOnly ||
      props.readOnlyByStore[store] ||
      busy ||
      (store === "apple" ? appleBusy : googleBusy);
    const pick = store === "apple" ? props.onPickIpa : props.onPickAab;
    const dropFile = store === "apple" ? props.onDropIpa : props.onDropAab;
    const title = entry
      ? entry.versionLabel && entry.buildLabel
        ? `${entry.versionLabel} (${entry.buildLabel})`
        : entry.versionLabel || entry.buildLabel || entry.fileName
      : "";
    return (
      <div
        className={`uc-dropzone${busy ? " is-busy" : ""}${failed ? " is-failed" : ""}`}
        role="button"
        tabIndex={0}
        aria-disabled={locked}
        onClick={locked ? undefined : pick}
        onKeyDown={(event) => {
          if (locked || event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            pick();
          }
        }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          // 不冒泡到整页拖入层,避免同一文件被处理两次;同时归零整页遮罩计数
          event.stopPropagation();
          setPageDrag(0);
          const file = event.dataTransfer.files?.[0];
          if (!file) return;
          const name = (file.name || "").toLowerCase();
          const expectedExt = store === "apple" ? ".ipa" : ".aab";
          if (!name.endsWith(expectedExt)) {
            handlePageDrop(file);
            return;
          }
          if (locked) {
            props.onReject(
              props.readOnly || props.readOnlyByStore[store]
                ? t("uc.dropLockedEnd", { store: store === "apple" ? "App Store" : "Google Play" })
                : t("uc.dropBusyReject")
            );
            return;
          }
          dropFile(file);
        }}
      >
        {entry ? (
          <div className="uc-dz-card">
            {entry.iconUrl ? (
              <img className="uc-dz-logo" src={entry.iconUrl} alt="" />
            ) : (
              <span className="uc-dz-logo is-badge uc-mono">
                {store === "apple" ? "IPA" : "AAB"}
              </span>
            )}
            <div className="uc-dz-info">
              <span className="uc-mono uc-dz-title" title={entry.fileName}>
                {title}
              </span>
              <span className={`uc-dz-status${failed ? " is-error" : ""}`}>
                {busy ? (
                  <>
                    <RefreshCw size={12} className="spin" />
                    {t(entry.phase === "uploading" ? "uc.entryUploading" : "uc.entryProcessing")}
                  </>
                ) : (
                  t(
                    entry.phase === "upload-failed"
                      ? "uc.entryUploadFailed"
                      : "uc.entryProcessFailed",
                    { reason: entry.reason || "" }
                  )
                )}
              </span>
              {failed ? <span className="uc-dim uc-dz-retry">{t("uc.dzRetryHint")}</span> : null}
            </div>
            {failed ? (
              <button
                type="button"
                className="uc-icon-button"
                aria-label={t("common.close")}
                onClick={(event) => {
                  event.stopPropagation();
                  props.onDismissUpload(store);
                }}
              >
                <X size={14} />
              </button>
            ) : null}
          </div>
        ) : (
          <>
            <span className="uc-dropzone-icon" aria-hidden="true">
              <UploadCloud size={18} />
            </span>
            <span className="uc-dropzone-main">
              {t(store === "apple" ? "uc.dropIpa" : "uc.dropAab")}
            </span>
            <span className="uc-dropzone-sub">
              {t(store === "apple" ? "uc.dropIpaHint" : "uc.dropAabHint")}
            </span>
          </>
        )}
      </div>
    );
  };

  const appleColumn = pair.apple ? (
    <section className="uc-card">
      <header className="uc-card-head">
        <h3>{t("uc.asBuildsTitle")}</h3>
        <button
          type="button"
          className="uc-icon-button"
          title={t("uc.refreshBuilds")}
          aria-label={t("uc.refreshBuilds")}
          onClick={props.onRefreshBuilds}
        >
          <RefreshCw size={14} className={props.buildsLoading ? "spin" : ""} />
        </button>
      </header>
      <div className="uc-card-body">
        {props.readOnlyByStore.apple ? renderLockedBuild("apple") : (
        <>
        {renderDropzone("apple")}

        <div className="uc-build-list" role="radiogroup" aria-label={t("uc.asBuildsTitle")}>
          {allAppleBuilds.length === 0 ? (
            <div className="uc-bind-empty">
              <span>{props.buildsLoading ? t("uc.buildsLoading") : t("uc.buildsEmpty")}</span>
            </div>
          ) : (
            visibleAppleBuilds.map((build) => {
              const checked = build.id === apple.appleBuildId;
              return (
                <label
                  key={build.id}
                  className={`uc-build-option${checked ? " is-checked" : ""}${build.expired ? " is-expired" : ""}`}
                >
                  <input
                    type="radio"
                    name="uc-as-build"
                    checked={checked}
                    disabled={
                      props.readOnly ||
                      props.readOnlyByStore.apple ||
                      Boolean(build.expired) ||
                      (Boolean(build.processingState) && build.processingState !== "VALID")
                    }
                    onChange={() => props.onSelectBuild(build)}
                  />
                  <span className="uc-build-dot" />
                  {renderBuildName(build.versionString, build.buildVersion)}
                  <span className="uc-build-desc">
                    {build.uploadedDate ? new Date(build.uploadedDate).toLocaleDateString() : ""} ·{" "}
                    {build.expired ? t("uc.buildExpired") : buildStateText(build.processingState)}
                  </span>
                  {/* col4 出口合规（仅 VALID 可设，点击弹窗）；非 VALID 占位保持列对齐 */}
                  {(build.processingState || "").toUpperCase() === "VALID" ? (
                    <button
                      type="button"
                      className={`uc-compliance-chip${isComplianceMissing(build) ? " is-missing" : ""}`}
                      disabled={props.readOnly || props.readOnlyByStore.apple || Boolean(build.expired)}
                      title={t("uc.exportCompliance")}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        props.onOpenCompliance(build);
                      }}
                    >
                      {isComplianceMissing(build)
                        ? t("uc.complianceChipMissing")
                        : t("uc.complianceChipOk")}
                    </button>
                  ) : (
                    <span />
                  )}
                  {/* col5 使用中（占位保持列对齐） */}
                  {checked ? (
                    <span className="uc-tag uc-tag-both uc-build-inuse">{t("uc.buildInUse")}</span>
                  ) : (
                    <span />
                  )}
                </label>
              );
            })
          )}
        </div>
        {allAppleBuilds.length > 3 ? <p className="uc-build-hint">{t("uc.buildListHint")}</p> : null}

        {/* 手动发布：MANUAL=批准后手动发布 / AFTER_APPROVAL=批准后自动发布。出口合规已移进上方条目。
            IDFA 行暂不展示（onIdfaChange/usesIdfa 逻辑保留备用）。 */}
        <div className="uc-toggle-row">
          <span>{t("uc.manualRelease")}</span>
          <span className="uc-toggle-controls">
            <button
              type="button"
              className={`uc-toggle${pair.apple?.releaseType === "MANUAL" ? " is-on" : ""}`}
              aria-label={t("uc.manualRelease")}
              disabled={props.readOnly || props.readOnlyByStore.apple}
              onClick={() =>
                props.onReleaseTypeChange(
                  pair.apple?.releaseType === "MANUAL" ? "AFTER_APPROVAL" : "MANUAL"
                )
              }
            />
          </span>
        </div>
        </>
        )}
      </div>
    </section>
  ) : null;

  const googleColumn = pair.google ? (
    <section className="uc-card">
      <header className="uc-card-head">
        <h3>{t("uc.gpBuildTitle")}</h3>
        <button
          type="button"
          className="uc-icon-button"
          title={t("uc.refreshBuilds")}
          aria-label={t("uc.refreshBuilds")}
          onClick={props.onRefreshBundles}
        >
          <RefreshCw size={14} className={props.bundlesLoading ? "spin" : ""} />
        </button>
      </header>
      <div className="uc-card-body">
        {props.readOnlyByStore.google ? renderLockedBuild("google") : (
        <>
        {renderDropzone("google")}

        {/* GP 已上传的 bundle 列表（最新 3 个，可选；与 AS 构建列表同布局：入口在上、列表在下） */}
        <div className="uc-build-list">
          {google.googleBundles && google.googleBundles.length > 0 ? (
            google.googleBundles.map((bundle) => {
              const selected = google.googleVersionCode === bundle.versionCode;
              return (
                <label
                  key={bundle.versionCode}
                  className={`uc-build-option${selected ? " is-checked" : ""}`}
                >
                  <input
                    type="radio"
                    name="gp-bundle"
                    checked={selected}
                    disabled={props.readOnly || props.readOnlyByStore.google}
                    onChange={() => props.onSelectBundle(bundle)}
                  />
                  <span className="uc-build-dot" />
                  {renderBuildName(bundle.name || "", String(bundle.versionCode))}
                  <span className="uc-build-desc">{t("uc.aabUploaded")}</span>
                  <span />
                  {selected ? (
                    <span className="uc-tag uc-tag-both uc-build-inuse">{t("uc.buildInUse")}</span>
                  ) : (
                    <span />
                  )}
                </label>
              );
            })
          ) : (
            <div className="uc-bind-empty">
              <span>{t("uc.aabListEmpty")}</span>
            </div>
          )}
        </div>
        {(google.googleBundles?.length ?? 0) > 0 ? (
          <p className="uc-build-hint">{t("uc.buildListHint")}</p>
        ) : null}

        {/* 轨道信息不展示（只做正式轨道,无切换意义）;发布仍固定走 production。 */}

        {/* 手动发布：开=release 建为 draft（不上线，之后在 Console 手动发布）；关=审核后自动上线。 */}
        <div className="uc-toggle-row">
          <span>{t("uc.manualRelease")}</span>
          <span className="uc-toggle-controls">
            <button
              type="button"
              className={`uc-toggle${google.googleManualRelease ? " is-on" : ""}`}
              aria-label={t("uc.manualRelease")}
              disabled={props.readOnly || props.readOnlyByStore.google}
              onClick={() =>
                props.onDeployPatch("google", { googleManualRelease: !google.googleManualRelease })
              }
            />
          </span>
        </div>

        {!google.googleManualRelease ? (
          <>
            <div className="uc-toggle-row">
              <span>{t("uc.gpRolloutLabel")}</span>
              <span className="uc-rollout-controls">
                {([10, 20, 50, 100] as const).map((pct) => {
                  const active = (google.rollout || 100) === pct;
                  return (
                    <button
                      key={pct}
                      type="button"
                      className={`uc-rollout-preset uc-mono${active ? " is-on" : ""}`}
                      disabled={props.readOnly || props.readOnlyByStore.google}
                      onClick={() => props.onDeployPatch("google", { rollout: pct })}
                    >
                      {pct}%
                    </button>
                  );
                })}
                <span className="uc-rollout-input-wrap">
                  <input
                    type="number"
                    min={1}
                    max={100}
                    className="uc-rollout-input uc-mono"
                    aria-label={t("uc.gpRolloutLabel")}
                    disabled={props.readOnly || props.readOnlyByStore.google}
                    value={google.rollout || 100}
                    onChange={(event) => {
                      const raw = Number.parseInt(event.target.value, 10);
                      if (!Number.isFinite(raw)) return;
                      const clamped = Math.max(1, Math.min(100, raw));
                      props.onDeployPatch("google", { rollout: clamped });
                    }}
                  />
                  <span>%</span>
                </span>
              </span>
            </div>
            {(google.rollout || 100) < 100 ? (
              <p className="uc-build-hint">{t("uc.gpRolloutHint", { pct: google.rollout || 100 })}</p>
            ) : null}
          </>
        ) : null}
        </>
        )}
      </div>
    </section>
  ) : null;

  const showApple = Boolean(pair.apple);
  const showGoogle = Boolean(pair.google);
  // 清单/提交按端「可编辑」而非「存在」：锁定端不进清单、不出提交按钮；两端全锁则整块隐藏
  const appleEditable = showApple && !props.readOnlyByStore.apple;
  const googleEditable = showGoogle && !props.readOnlyByStore.google;
  const anyEditable = appleEditable || googleEditable;
  const checklistSingle = !(appleEditable && googleEditable);

  return (
    <div
      className="uc-step4-body"
      onDragEnter={(event) => {
        if (props.readOnly) return;
        if (!Array.from(event.dataTransfer?.types || []).includes("Files")) return;
        event.preventDefault();
        setPageDrag((count) => count + 1);
      }}
      onDragOver={(event) => {
        if (pageDrag > 0) event.preventDefault();
      }}
      onDragLeave={() => setPageDrag((count) => Math.max(0, count - 1))}
      onDrop={(event) => {
        event.preventDefault();
        setPageDrag(0);
        if (props.readOnly) return;
        const file = event.dataTransfer.files?.[0];
        if (file) handlePageDrop(file);
      }}
    >
      <div className="uc-step-scroll">
        <div className={`uc-grid-2${props.mode !== "dual" ? " is-single" : ""}`}>
          {appleColumn}
          {googleColumn}
        </div>

        {anyEditable ? (
        <section className="uc-card">
          <header className="uc-card-head">
            <h3>{t("uc.checklistTitle")}</h3>
            <span
              className={`uc-pill${
                checklist.pendingCount || (googleEditable && props.googleFirstSubmission)
                  ? " uc-pill-warn"
                  : ""
              }`}
            >
              {checklist.pendingCount
                ? t("uc.pendingCount", { count: checklist.pendingCount })
                : googleEditable && props.googleFirstSubmission
                  ? t("uc.gpFirstSubmitBtn")
                  : t("uc.allReady")}
            </span>
          </header>
          <div className="uc-card-body">
            <div className={`uc-check-table${checklistSingle ? " is-single" : ""}`}>
              <div className="uc-check-row is-head">
                <span>{t("uc.checkColItem")}</span>
                {appleEditable ? <span>App Store</span> : null}
                {googleEditable ? <span>Google Play</span> : null}
              </div>
              {checklist.rows.map((row, index) => (
                <div className="uc-check-row" key={row.key}>
                  <span className="uc-check-name">
                    {`0${index + 1} `}
                    {t(row.labelKey)}
                  </span>
                  {(["apple", "google"] as const).map((store) => {
                    if (store === "apple" && !appleEditable) return null;
                    if (store === "google" && !googleEditable) return null;
                    const cell = row[store];
                    if (!cell) return <span key={store} />;
                    return (
                      <span className="uc-check-cell" key={store}>
                        <span className={cell.ok ? "uc-ok-mark" : "uc-warn-mark"}>
                          {t(cell.textKey, cell.textVars)}
                        </span>
                        {cell.tipText || cell.tip ? (
                          <span
                            className="uc-info-tip"
                            data-tip={cell.tipText ?? (cell.tip ? t(cell.tip) : "")}
                            tabIndex={0}
                          >
                            <Info size={13} />
                          </span>
                        ) : null}
                        {cell.action && !props.readOnly ? (
                          <button
                            type="button"
                            className="uc-link-button"
                            onClick={() => props.onGoto(cell.action!.step, cell.action!.locale)}
                          >
                            {t(cell.action.labelKey)}
                          </button>
                        ) : null}
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>

            <div className="uc-submit-bar">
              <span className="uc-entry-hint">{t("uc.submitHint")}</span>
              <span className="uc-entry-spacer" />
              {appleEditable && googleEditable ? (
                <>
                  <button
                    type="button"
                    className="uc-ghost-button"
                    disabled={!checklist.appleReady || props.submitting || props.readOnly || props.readOnlyByStore.apple}
                    onClick={() => setConfirmTarget("apple")}
                  >
                    {t("uc.submitAppleOnly")}
                  </button>
                  {props.googleFirstSubmission ? (
                    // 首发不能经 API 送审 → 改为跳转 Play Console
                    <button
                      type="button"
                      className="uc-ghost-button"
                      title={t("uc.gpFirstSubmitHint")}
                      onClick={props.onOpenGoogleConsole}
                    >
                      {t("uc.gpFirstSubmitBtn")}
                      <ExternalLink size={14} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="uc-ghost-button"
                      disabled={!checklist.googleReady || props.submitting || props.readOnly || props.readOnlyByStore.google}
                      onClick={() => setConfirmTarget("google")}
                    >
                      {t("uc.submitGoogleOnly")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="uc-primary-button uc-submit-main"
                    // 首发时 GP 不能在此提交 → 禁用双端，用户走「仅 App Store」+「去 Console」
                    disabled={!checklist.appleReady || !checklist.googleReady || props.googleFirstSubmission || props.submitting || props.readOnly || props.readOnlyByStore.apple || props.readOnlyByStore.google}
                    onClick={() => setConfirmTarget("both")}
                  >
                    {props.submitting ? t("uc.submitting") : t("uc.submitBoth")}
                    <ArrowRight size={15} />
                  </button>
                </>
              ) : googleEditable && props.googleFirstSubmission ? (
                // 单 GP 且首发 → 主按钮变跳转 Play Console
                <button
                  type="button"
                  className="uc-primary-button uc-submit-main"
                  title={t("uc.gpFirstSubmitHint")}
                  onClick={props.onOpenGoogleConsole}
                >
                  {t("uc.gpFirstSubmitBtn")}
                  <ExternalLink size={15} />
                </button>
              ) : (
                <button
                  type="button"
                  className="uc-primary-button uc-submit-main"
                  disabled={
                    (appleEditable ? !checklist.appleReady : !checklist.googleReady) ||
                    props.submitting ||
                    props.readOnly
                  }
                  onClick={() => setConfirmTarget(appleEditable ? "apple" : "google")}
                >
                  {props.submitting
                    ? t("uc.submitting")
                    : appleEditable
                    ? t("uc.submitAppleOnly")
                    : t("uc.submitGoogleOnly")}
                  <ArrowRight size={15} />
                </button>
              )}
            </div>
            {googleEditable && props.googleFirstSubmission ? (
              <p className="uc-entry-hint is-warn">{t("uc.gpFirstSubmitHint")}</p>
            ) : null}
            {checklist.pendingCount ? (
              <p className="uc-entry-hint is-warn">
                {t("uc.submitBlocked", { count: checklist.pendingCount })}
              </p>
            ) : googleEditable && props.googleFirstSubmission ? null : (
              <p className="uc-entry-hint">{t("uc.submitReadyHint")}</p>
            )}
          </div>
        </section>
        ) : null}

        {props.extensionSlot}
      </div>

      <div className="uc-panel-footer">
        <button type="button" className="uc-ghost-button" onClick={props.onPrev}>
          {t("uc.prevStep")}
        </button>
        <span className="uc-entry-hint">{t("uc.afterSubmitHint")}</span>
      </div>

      {confirmTarget ? (
        <div className="modal-overlay" role="dialog" aria-modal="true" {...confirmBackdrop}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <header className="modal-head">
              <strong>{t("uc.confirmSubmitTitle")}</strong>
              <span>{t("uc.confirmSubmitSubtitle")}</span>
            </header>
            <div className="modal-body">
              <div className="uc-confirm-list">
                {(confirmTarget === "apple" || confirmTarget === "both") && pair.apple ? (
                  <div className="uc-confirm-item">
                    <div className="uc-confirm-item-head">
                      <span>App Store</span>
                      <span className="uc-mono">
                        {selectedBuild
                          ? `v${selectedBuild.versionString.replace(/^v/i, "")} (${selectedBuild.buildVersion})`
                          : apple.appleBuildId || "—"}
                      </span>
                    </div>
                    <div className="uc-confirm-item-meta">
                      {pair.apple.releaseType === "MANUAL"
                        ? t("uc.confirmReleaseManual")
                        : t("uc.confirmReleaseAuto")}
                    </div>
                  </div>
                ) : null}
                {(confirmTarget === "google" || confirmTarget === "both") && pair.google ? (
                  <div className="uc-confirm-item">
                    <div className="uc-confirm-item-head">
                      <span>Google Play</span>
                      <span className="uc-mono">
                        {(() => {
                          const selectedGpBundle = (google.googleBundles || []).find(
                            (b) => b.versionCode === google.googleVersionCode
                          );
                          const name = selectedGpBundle?.name?.replace(/^v/i, "");
                          return name
                            ? `v${name} (${google.googleVersionCode})`
                            : String(google.googleVersionCode || "—");
                        })()}
                      </span>
                    </div>
                    <div className="uc-confirm-item-meta">
                      {google.googleManualRelease
                        ? t("uc.confirmGpDraft")
                        : (google.rollout || 100) < 100
                          ? t("uc.confirmGpStaged", { pct: google.rollout || 100 })
                          : t("uc.confirmGpFull")}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="secondary"
                disabled={props.submitting}
                onClick={() => setConfirmTarget(null)}
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className="primary"
                disabled={props.submitting}
                onClick={() => {
                  const target = confirmTarget;
                  setConfirmTarget(null);
                  if (target === "apple") props.onSubmitApple();
                  else if (target === "google") props.onSubmitGoogle();
                  else props.onSubmitBoth();
                }}
              >
                {t("uc.confirmSubmitAction")}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* 整页文件接收层:拖入任意位置皆可,自动按扩展名分流到对应商店 */}
      {pageDrag > 0 ? (
        <div className="uc-dropall">
          <div className="uc-dropall-box">
            <UploadCloud size={24} />
            <span className="uc-dropall-title">{t("uc.dropAllTitle")}</span>
            <span className="uc-dropall-hint">{t("uc.dropAllHint")}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
