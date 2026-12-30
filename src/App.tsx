import { Check, CircleAlert, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { defaultReviewDetail } from "./constants";
import { applyTheme, DEFAULT_THEME, normalizeTheme, type ThemeMode } from "./app/theme";
import { useAppBindings } from "./app/useAppBindings";
import { useArtifactBuilds } from "./app/useArtifactBuilds";
import { useConsoleLocales } from "./app/useConsoleLocales";
import { useMetadataSync } from "./app/useMetadataSync";
import { useReleaseStoreState } from "./app/useReleaseStoreState";
import { useRemoteMetadata } from "./app/useRemoteMetadata";
import { useReviewSubmit } from "./app/useReviewSubmit";
import { useScreenshotsSync } from "./app/useScreenshotsSync";
import { useShotsDraftStore } from "./app/useShotsDraftStore";
import { useStatusBridge, type StoreErrorContext } from "./app/useStatusBridge";
import { useStoreAccounts } from "./app/useStoreAccounts";
import { useVersionLifecycle } from "./app/useVersionLifecycle";
import { HomeTopBar } from "./components/layout/HomeTopBar";
import { Sidebar } from "./components/layout/Sidebar";
import { SettingsView } from "./components/settings/SettingsView";
import { ComplianceModal, type ComplianceUpdate } from "./components/shared/ComplianceModal";
import { ConfirmDialog } from "./components/shared/ConfirmDialog";
import { StoreErrorModal } from "./components/shared/StoreErrorModal";
import { ToastStack } from "./components/shared/ToastStack";
import { CreateVersionDialog } from "./components/workspace/CreateVersionDialog";
import { BindingPage } from "./console/BindingPage";
import { bindingEnd } from "./console/bindings";
import { ConnectGuidePage } from "./console/ConnectGuidePage";
import { LocaleBar } from "./console/LocaleBar";
import { LocaleDialog } from "./console/LocaleDialog";
import { ReleaseRail } from "./console/ReleaseRail";
import { Step1Basic } from "./console/Step1Basic";
import { Step2WhatsNew } from "./console/Step2WhatsNew";
import { Step3Screenshots } from "./console/Step3Screenshots";
import { Step4Submit } from "./console/Step4Submit";
import { Workbench } from "./console/Workbench";
import { WorkbenchSyncOverlay } from "./console/WorkbenchSyncOverlay";
import { ExtensionSlot } from "./extensions/ExtensionSlot";
import { DEFAULT_UI_LANGUAGE, I18nProvider, useT, type UiLanguage } from "./i18n";
import type { StoreKind } from "./types";

const appApi = window.releasy;

interface AppShellProps {
  uiLanguage: UiLanguage;
  onLanguageChange: (next: UiLanguage) => void | Promise<void>;
  theme: ThemeMode;
  onThemeChange: (next: ThemeMode) => void | Promise<void>;
}

function AppInner({ uiLanguage, onLanguageChange, theme, onThemeChange }: AppShellProps) {
  const t = useT();
  const errorContextRef = useRef<StoreErrorContext>({ appleId: "", packageName: "" });

  const status = useStatusBridge({ uiLanguage, errorContextRef });
  const storeAccounts = useStoreAccounts();
  const shotsDraft = useShotsDraftStore({ selectedApps: storeAccounts.selectedApps });
  const release = useReleaseStoreState({ accounts: storeAccounts, localShots: shotsDraft.localShots });
  const remote = useRemoteMetadata({ accounts: storeAccounts, release, status });
  const metadataSync = useMetadataSync({ accounts: storeAccounts, release, status });
  const bindingActions = useAppBindings({
    accounts: storeAccounts,
    release,
    remote,
    metadataSync,
    shotsDraft,
    status
  });
  const locales = useConsoleLocales({
    uiLanguage,
    release,
    bindingActions,
    shotsDraft,
    status
  });
  const versionLifecycle = useVersionLifecycle({
    accounts: storeAccounts,
    release,
    remote,
    status
  });
  const screenshots = useScreenshotsSync({
    accounts: storeAccounts,
    release,
    remote,
    metadataSync,
    shotsDraft,
    status
  });
  const artifactBuilds = useArtifactBuilds({
    uiLanguage,
    accounts: storeAccounts,
    release,
    status
  });
  const reviewSubmit = useReviewSubmit({
    accounts: storeAccounts,
    release,
    remote,
    metadataSync,
    screenshots,
    artifactBuilds,
    versionLifecycle,
    status
  });

  const { accounts, activeAccountId, credentialSummaries, apps, selectedApps, appListMessages, googleNotice } =
    storeAccounts;
  const {
    workspace,
    setWorkspace,
    unifiedStep,
    setUnifiedStep,
    railStore,
    setRailStore,
    bindings,
    setActiveBindingId,
    activeBinding,
    consoleUi,
    setConsoleUi,
    metadata,
    updateMetadata,
    deploy,
    updateDeploy,
    versions,
    versionsLoading,
    versionsError,
    ucVersionsReady,
    selectedVersionIds,
    consoleBootLoading,
    remoteAssetsLoading,
    localUploads,
    setLocalUploads,
    pendingRemoteDeletes,
    pendingRemoteOrders,
    googleFirstSubmission,
    appleEncryptionDeclarations,
    appleEncryptionDeclarationsLoading,
    appleEncryptionDeclarationsError,
    ucSelectedVersions,
    ucReadOnlyByStore,
    ucShotContext,
    ucManualReleasePending,
    ucAppleFirstVersion,
    ucDualCreateEligible,
    ucLockedInfo,
    metadataPair,
    ucPresentStores,
    ucReadOnly,
    ucMode,
    ucChecklist
  } = release;

  // 同步当前应用上下文给关键报错弹窗分类器（无需反转 hook 依赖顺序）
  const curAppleId = selectedApps.apple;
  const curGoogleId = selectedApps.google;
  errorContextRef.current = {
    appleId:
      activeBinding?.apple?.appleId ||
      apps.apple.find((item) => item.id === curAppleId)?.appleId ||
      activeBinding?.apple?.appId ||
      curAppleId ||
      "",
    packageName:
      activeBinding?.google?.identifier ||
      activeBinding?.google?.appId ||
      apps.google.find((item) => item.id === curGoogleId)?.packageName ||
      curGoogleId ||
      ""
  };

  const homeAccountLabels = {
    apple: (() => {
      const id = activeAccountId.apple;
      if (!id) return null;
      const account = accounts.apple.find((item) => item.id === id);
      return account ? { label: account.label, detail: account.detail } : { label: id };
    })(),
    google: (() => {
      const id = activeAccountId.google;
      if (!id) return null;
      const account = accounts.google.find((item) => item.id === id);
      return account ? { label: account.label, detail: account.detail } : { label: id };
    })()
  };

  const isHomeCanvas = !activeBinding;
  const handleGoHome = () => {
    bindingActions.setConnectGuideStore(null);
    setActiveBindingId("");
    setWorkspace("unified");
  };

  return (
    <div className={`shell${isHomeCanvas ? " is-home-shell" : ""}`}>
      {activeBinding ? (
        <Sidebar
          workspace={workspace}
          hasActiveBinding={Boolean(activeBinding)}
          showChooseApp={false}
          onSwitchApp={() => {
            void (async () => {
              if (metadataSync.ucUnsyncedAnyVersion() && !(await bindingActions.confirmDiscardUnsynced())) {
                return;
              }
              handleGoHome();
            })();
          }}
          unifiedRail={
            <ReleaseRail
              binding={activeBinding}
              versions={versions}
              versionsLoading={versionsLoading}
              versionsError={versionsError}
              selectedVersionIds={selectedVersionIds}
              railStore={railStore}
              onRailStoreChange={(nextStore) => {
                setWorkspace("unified");
                setRailStore(nextStore);
              }}
              onFocusWorkbench={workspace !== "unified" ? () => setWorkspace("unified") : undefined}
              onSelectVersion={bindingActions.handleRailSelectVersion}
              onRefreshVersions={() => {
                void bindingActions.handleRefreshReleases();
              }}
              onCreateVersion={versionLifecycle.handleCreateVersionFor}
              versionsReady={ucVersionsReady.apple && ucVersionsReady.google}
              manualReleasePending={ucManualReleasePending}
              onOpenStoreConsole={(store) =>
                window.open(bindingActions.storeConsoleUrl(store), "_blank", "noreferrer")
              }
              onRenameVersion={versionLifecycle.openRenameVersion}
              onPairOtherEnd={() => {
                void (async () => {
                  if (metadataSync.ucUnsyncedAnyVersion() && !(await bindingActions.confirmDiscardUnsynced())) return;
                  bindingActions.setPairingBindingId(activeBinding.id);
                  setActiveBindingId("");
                  setWorkspace("unified");
                })();
              }}
            />
          }
          onChooseWorkspace={setWorkspace}
        />
      ) : null}

      <main
        className={`main${isHomeCanvas ? " is-home-canvas" : ""}${
          workspace === "unified" && activeBinding ? " uc-flush" : ""
        }`}
      >
        {isHomeCanvas ? (
          <HomeTopBar
            workspace={workspace}
            onGoHome={handleGoHome}
            onOpenSettings={() => setWorkspace("settings")}
          />
        ) : workspace === "unified" ? (
          <div className="uc-dragstrip" aria-hidden="true" />
        ) : null}
        {status.statusText && workspace === "settings" && (
          <div className="status-bar">
            {status.loadingKey ? <RefreshCw size={14} className="spin" /> : <Check size={14} />}
            <span>{status.statusText}</span>
          </div>
        )}

        {workspace === "settings" ? (
          <SettingsView
            googleSummaries={credentialSummaries.google}
            appleSummaries={credentialSummaries.apple}
            accounts={accounts}
            activeAccountId={activeAccountId}
            uiLanguage={uiLanguage}
            onRemoveAccount={(store, accountId) => {
              void bindingActions.handleRemoveAccount(store, accountId);
            }}
            onReplaceAppleKey={() => {
              void (async () => {
                if (metadataSync.ucUnsyncedAnyVersion() && !(await bindingActions.confirmDiscardUnsynced())) return;
                bindingActions.setReplacingAppleKey(true);
                bindingActions.setConnectGuideStore(null);
                setActiveBindingId("");
                setWorkspace("unified");
              })();
            }}
            onNotice={status.setStatusText}
            onLanguageChange={onLanguageChange}
            theme={theme}
            onThemeChange={onThemeChange}
          />
        ) : activeBinding ? (
          <>
            <Workbench
              binding={activeBinding}
              appleVersion={ucSelectedVersions.apple}
              googleVersion={ucSelectedVersions.google}
              pendingVersion={versionLifecycle.ucCreatingVersion || undefined}
              step={unifiedStep}
              overlay={
                <WorkbenchSyncOverlay
                  translating={locales.ucTranslating}
                  submitting={reviewSubmit.ucSubmitting}
                  creatingVersion={versionLifecycle.ucCreatingVersion || undefined}
                  syncing={metadataSync.metaSyncing || status.loadingKey === "push-meta" || screenshots.shotsSyncing}
                  progress={locales.ucTranslateProgress}
                  onCancelTranslate={locales.cancelTranslate}
                />
              }
              stepStates={{
                1: ucChecklist
                  ? ucChecklist.rows.find((row) => row.key === "info") &&
                    [
                      ucChecklist.rows.find((row) => row.key === "info")?.apple,
                      ucChecklist.rows.find((row) => row.key === "info")?.google
                    ].some((cell) => cell && !cell.ok)
                    ? t("uc.stepPending")
                    : t("uc.stepComplete")
                  : t("uc.editing"),
                2: consoleUi
                  ? ucMode === "apple" && ucAppleFirstVersion && !ucReadOnlyByStore.apple
                    ? t("uc.stepComplete")
                    : `${consoleUi.locales.filter((code) => locales.isStep2LocaleReady(code)).length}/${consoleUi.locales.length} ${t("uc.langUnit")}`
                  : t("uc.stepPending"),
                3: ucChecklist
                  ? (() => {
                      const row = ucChecklist.rows.find((item) => item.key === "shots");
                      const missing = [row?.apple, row?.google].filter((cell) => cell && !cell.ok).length;
                      return missing ? t("uc.stepShotsMissing", { count: missing }) : t("uc.stepShotsReady");
                    })()
                  : t("uc.stepPending"),
                4: ucChecklist
                  ? ucChecklist.pendingCount
                    ? t("uc.pendingCount", { count: ucChecklist.pendingCount })
                    : t("uc.stepSubmittable")
                  : t("uc.stepPending")
              }}
              onStepChange={setUnifiedStep}
              hideStepTabs={bindingActions.ucFirstBootPending}
            >
              {consoleUi &&
              !(
                (activeBinding.apple && consoleBootLoading.apple) ||
                (activeBinding.google && consoleBootLoading.google)
              ) ? (
                !ucVersionsReady.apple || !ucVersionsReady.google ? (
                  <div className="uc-panel-placeholder">{t("uc.releasesLoading")}</div>
                ) : ucPresentStores.length === 0 ? (
                  (() => {
                    const err = (["apple", "google"] as StoreKind[])
                      .filter((store) => bindingEnd(activeBinding, store))
                      .map((store) => versionsError[store])
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <div className="uc-panel-failed">
                        <div className="uc-panel-failed-title">
                          {err ? t("uc.versionsLoadFailed") : t("uc.noReleaseSelected")}
                        </div>
                        {err ? <div className="uc-panel-failed-reason">{err}</div> : null}
                        <button
                          type="button"
                          className="uc-primary-button"
                          disabled={status.loadingKey === "fetch-versions"}
                          onClick={bindingActions.handleRefreshReleases}
                        >
                          {t("uc.retry")}
                        </button>
                      </div>
                    );
                  })()
                ) : (
                  <>
                    {(["apple", "google"] as StoreKind[])
                      .filter(
                        (store) =>
                          bindingEnd(activeBinding, store) && versionsError[store] && !metadataPair[store]
                      )
                      .map((store) => (
                        <div className="uc-fail-banner" key={store}>
                          <CircleAlert size={14} />
                          <span>
                            {t("uc.versionsLoadFailedStore", {
                              store: store === "apple" ? "App Store" : "Google Play"
                            })}
                          </span>
                          <button
                            type="button"
                            className="uc-ghost-button"
                            disabled={status.loadingKey === "fetch-versions"}
                            onClick={bindingActions.handleRefreshReleases}
                          >
                            {t("uc.retry")}
                          </button>
                        </div>
                      ))}

                    {unifiedStep === 1 ? (
                      <Step1Basic
                        pair={metadataPair}
                        mode={ucMode}
                        ui={consoleUi}
                        readOnly={ucReadOnly}
                        readOnlyByStore={ucReadOnlyByStore}
                        stepLocaleStatus={locales.localeStatusByStep[1]}
                        localeControls={
                          <LocaleBar
                            embedded
                            readOnly={ucReadOnly}
                            locales={consoleUi.locales}
                            status={locales.localeStatusByStep[1]}
                            active={consoleUi.activeLocale}
                            translating={locales.ucTranslating}
                            stale={locales.ucTranslateStaleByStep[1]}
                            onSelect={(code) => setConsoleUi({ ...consoleUi, activeLocale: code })}
                            onTranslateAll={() => void locales.translateUnified({ step: 1 })}
                            onManage={() => locales.setLocaleDialogOpen(true)}
                          />
                        }
                        onEntryChange={locales.handleEntryChange}
                        onToggleSplit={locales.handleToggleSplit}
                        onMetaPatch={updateMetadata}
                         appleReviewDetail={deploy.apple.reviewDetail}
                        onAppleReviewDetailChange={(patch) =>
                          updateDeploy("apple", {
                            reviewDetail: { ...(deploy.apple.reviewDetail || defaultReviewDetail), ...patch },
                            reviewDetailDirty: true
                          })
                        }
                        extensionSlot={
                          <ExtensionSlot
                            slot="step1:extra"
                            context={{
                              activeLocale: consoleUi.activeLocale,
                              presentStores: ucPresentStores,
                              pair: metadataPair,
                              readOnly: ucReadOnly
                            }}
                          />
                        }
                        unsynced={metadataSync.ucUnsyncedBasic}
                        busy={
                          metadataSync.metaSyncing ||
                          status.loadingKey === "save-meta" ||
                          status.loadingKey === "push-meta"
                        }
                        onSyncCloud={() => void metadataSync.ucSyncSection("basic")}
                        onNext={() => setUnifiedStep(2)}
                      />
                    ) : unifiedStep === 2 ? (
                      <Step2WhatsNew
                        pair={metadataPair}
                        mode={ucMode}
                        ui={consoleUi}
                        appleFirstVersion={ucAppleFirstVersion && !ucReadOnlyByStore.apple}
                        readOnly={ucReadOnly}
                        readOnlyByStore={ucReadOnlyByStore}
                        stepLocaleStatus={locales.localeStatusByStep[2]}
                        localeControls={
                          <LocaleBar
                            embedded
                            readOnly={
                              ucReadOnly ||
                              (ucMode === "apple" && ucAppleFirstVersion && !ucReadOnlyByStore.apple)
                            }
                            locales={consoleUi.locales}
                            status={locales.localeStatusByStep[2]}
                            active={consoleUi.activeLocale}
                            translating={locales.ucTranslating}
                            stale={locales.ucTranslateStaleByStep[2]}
                            onSelect={(code) => setConsoleUi({ ...consoleUi, activeLocale: code })}
                            onTranslateAll={() => void locales.translateUnified({ step: 2 })}
                            onManage={() => locales.setLocaleDialogOpen(true)}
                          />
                        }
                        onEntryChange={locales.handleEntryChange}
                        onToggleSplit={locales.handleToggleSplit}
                        extensionSlot={
                          <ExtensionSlot
                            slot="step2:extra"
                            context={{
                              activeLocale: consoleUi.activeLocale,
                              presentStores: ucPresentStores,
                              pair: metadataPair,
                              readOnly: ucReadOnly
                            }}
                          />
                        }
                        onPrev={() => setUnifiedStep(1)}
                        unsynced={metadataSync.ucUnsyncedNotes}
                        busy={
                          metadataSync.metaSyncing ||
                          status.loadingKey === "save-meta" ||
                          status.loadingKey === "push-meta"
                        }
                        onSyncCloud={() => void metadataSync.ucSyncSection("releaseNotes")}
                        onNext={() => setUnifiedStep(3)}
                      />
                    ) : unifiedStep === 3 ? (
                      (() => {
                        const shotsStore: StoreKind = activeBinding.apple ? "apple" : "google";
                        return (
                          <Step3Screenshots
                            present={{
                              apple: Boolean(activeBinding.apple),
                              google: Boolean(activeBinding.google)
                            }}
                            metadata={metadata}
                            selectedVersions={ucSelectedVersions}
                            readOnlyByStore={ucReadOnlyByStore}
                            loading={remoteAssetsLoading}
                            localShots={shotsDraft.localShots[shotsStore]}
                            shotContext={ucShotContext}
                            viewLocale={consoleUi.activeLocale}
                            readOnly={ucReadOnly}
                            syncing={screenshots.shotsSyncing}
                            onSelectLocale={(code) =>
                              setConsoleUi((prev) => (prev ? { ...prev, activeLocale: code } : prev))
                            }
                            onChangeLocalShots={(shots) =>
                              shotsDraft.setLocalShots((current) => ({ ...current, [shotsStore]: shots }))
                            }
                            onAddShots={(locale, paths) => void screenshots.addShotFiles(shotsStore, locale, paths)}
                            adding={screenshots.shotsAdding}
                            onRefreshRemote={(store) =>
                              void remote.refreshRemoteAssetsForStore(store, { force: true, assetsOnly: true })
                            }
                            pendingRemoteDeletes={pendingRemoteDeletes}
                            onToggleRemoteDelete={screenshots.toggleRemoteDelete}
                            pendingRemoteOrders={pendingRemoteOrders}
                            onStageRemoteOrder={screenshots.stageRemoteOrder}
                            extensionSlot={
                              <ExtensionSlot
                                slot="step3:extra"
                                context={{
                                  activeLocale: consoleUi.activeLocale,
                                  presentStores: ucPresentStores,
                                  pair: metadataPair,
                                  readOnly: ucReadOnly
                                }}
                              />
                            }
                            onSyncCloud={() => void screenshots.ucShotsSyncCloud(shotsStore)}
                            onPrev={() => setUnifiedStep(2)}
                            onNext={() => setUnifiedStep(4)}
                          />
                        );
                      })()
                    ) : unifiedStep === 4 && ucChecklist ? (
                      <>
                        <Step4Submit
                          pair={metadataPair}
                          mode={ucMode}
                          deploy={deploy}
                          checklist={ucChecklist}
                          buildsLoading={artifactBuilds.appleBuildsLoading}
                          submitting={reviewSubmit.ucSubmitting || status.loadingKey === "publish"}
                          readOnly={ucReadOnly}
                          readOnlyByStore={ucReadOnlyByStore}
                          onRefreshBuilds={() => void artifactBuilds.refreshAppleBuilds({ force: true })}
                          onSelectBuild={artifactBuilds.selectAppleBuild}
                          onOpenCompliance={artifactBuilds.openComplianceModal}
                          onReleaseTypeChange={(value) => updateMetadata("apple", { releaseType: value })}
                          onIdfaChange={(value) => updateMetadata("apple", { usesIdfa: value })}
                          onPickIpa={() => void artifactBuilds.pickAppleArtifactUnified()}
                          onDropIpa={(file) => void artifactBuilds.dropAppleArtifactUnified(file)}
                          ipaUploading={artifactBuilds.ipaUploading}
                          localUploads={localUploads}
                          onDismissUpload={(store) =>
                            setLocalUploads((current) => ({ ...current, [store]: null }))
                          }
                          onReject={(message) => status.pushNotice("error", message)}
                          onPickAab={() => void artifactBuilds.pickGoogleArtifactUnified()}
                          onDropAab={(file) => void artifactBuilds.dropGoogleArtifactUnified(file)}
                          aabUploading={artifactBuilds.aabUploading}
                          onSelectBundle={artifactBuilds.selectGoogleBundle}
                          onRefreshBundles={() => void artifactBuilds.refreshGoogleBundles({ manual: true })}
                          bundlesLoading={artifactBuilds.googleBundlesLoading}
                          onDeployPatch={updateDeploy}
                          onGoto={(step, locale) => {
                            if (locale) setConsoleUi({ ...consoleUi, activeLocale: locale });
                            setUnifiedStep(step);
                          }}
                          onSubmitApple={reviewSubmit.handleSubmitApple}
                          onSubmitGoogle={reviewSubmit.handleSubmitGoogle}
                          onSubmitBoth={reviewSubmit.handleSubmitBoth}
                          googleFirstSubmission={googleFirstSubmission}
                          onOpenGoogleConsole={() =>
                            window.open("https://play.google.com/console", "_blank", "noreferrer")
                          }
                          lockedInfo={ucLockedInfo}
                          extensionSlot={
                            <ExtensionSlot
                              slot="step4:extra"
                              context={{
                                activeLocale: consoleUi.activeLocale,
                                presentStores: ucPresentStores,
                                pair: metadataPair,
                                readOnly: ucReadOnly
                              }}
                            />
                          }
                          onPrev={() => setUnifiedStep(3)}
                        />
                        {artifactBuilds.complianceBuild ? (
                          <ComplianceModal
                            build={artifactBuilds.complianceBuild}
                            initial={
                              artifactBuilds.complianceBuild.id === deploy.apple.appleBuildId
                                ? {
                                    encryptionAlgorithm:
                                      artifactBuilds.complianceBuild.encryptionAlgorithm ||
                                      (deploy.apple.encryptionAlgorithm as ComplianceUpdate["encryptionAlgorithm"]) ||
                                      (artifactBuilds.complianceBuild.usesNonExemptEncryption ? "standard" : "exempt"),
                                    appEncryptionDeclarationId:
                                      artifactBuilds.complianceBuild.appEncryptionDeclarationId ||
                                      deploy.apple.appEncryptionDeclarationId ||
                                      ""
                                  }
                                : {
                                    encryptionAlgorithm:
                                      artifactBuilds.complianceBuild.encryptionAlgorithm ||
                                      (artifactBuilds.complianceBuild.usesNonExemptEncryption ? "standard" : "exempt"),
                                    appEncryptionDeclarationId:
                                      artifactBuilds.complianceBuild.appEncryptionDeclarationId || ""
                                  }
                            }
                            saving={artifactBuilds.complianceSaving}
                            errorReason={artifactBuilds.complianceError}
                            declarations={appleEncryptionDeclarations}
                            declarationsLoading={appleEncryptionDeclarationsLoading}
                            declarationsError={appleEncryptionDeclarationsError}
                            appleAppId={
                              apps.apple.find((a) => a.id === selectedApps.apple)?.appleId ||
                              activeBinding.apple?.appleId
                            }
                            onFetchDeclarations={artifactBuilds.fetchAppleEncryptionDeclarations}
                            onClose={artifactBuilds.closeComplianceModal}
                            onSave={artifactBuilds.handleSaveCompliance}
                          />
                        ) : null}
                      </>
                    ) : (
                      <div className="uc-panel-placeholder">{t("uc.stepComing")}</div>
                    )}
                  </>
                )
              ) : (
                <div className="uc-panel-placeholder">{t("uc.releasesLoading")}</div>
              )}
            </Workbench>

            {consoleUi ? (
              <LocaleDialog
                open={locales.localeDialogOpen}
                locales={consoleUi.locales}
                status={consoleUi.localeStatus}
                primary={
                  consoleUi.locales.find((code) => consoleUi.localeStatus[code] === "source") ||
                  consoleUi.locales[0]
                }
                progressOf={locales.localeProgressOf}
                readOnly={ucReadOnly}
                protectedCodes={Array.from(
                  new Set(
                    (["apple", "google"] as StoreKind[])
                      .filter((store) => bindingEnd(activeBinding, store))
                      .flatMap((store) => {
                        const meta = metadata[store];
                        const lockedLocales = ucReadOnlyByStore[store]
                          ? [...Object.keys(meta.translations || {}), ...(meta.availableLanguages || [])]
                          : [];
                        return [meta.defaultLocale, ...lockedLocales].filter(Boolean);
                      })
                  )
                )}
                onAdd={locales.handleAddUnifiedLocale}
                onRemove={locales.handleRemoveUnifiedLocale}
                onClose={() => locales.setLocaleDialogOpen(false)}
              />
            ) : null}
          </>
        ) : bindingActions.connectGuideStore ? (
          <ConnectGuidePage
            store={bindingActions.connectGuideStore}
            onSwitchStore={bindingActions.setConnectGuideStore}
            onBack={() => bindingActions.setConnectGuideStore(null)}
          />
        ) : (
          <BindingPage
            bindings={bindings}
            apps={apps}
            appListMessages={appListMessages}
            googleNotice={googleNotice}
            accountLabels={homeAccountLabels}
            loadingStore={bindingActions.bindingFetching}
            pairingBinding={bindings.find((item) => item.id === bindingActions.pairingBindingId) || null}
            onRefreshApps={bindingActions.refreshAppsForBindingPage}
            onCreateBinding={bindingActions.handleCreateBinding}
            onEnterBinding={bindingActions.enterBinding}
            onDeleteBinding={bindingActions.handleDeleteBinding}
            onStartPairing={(binding) => bindingActions.setPairingBindingId(binding.id)}
            onCancelPairing={() => bindingActions.setPairingBindingId("")}
            onCompletePairing={bindingActions.handleCompletePairing}
            onBindAccount={bindingActions.bindStoreAccountInline}
            onOpenGuide={bindingActions.setConnectGuideStore}
            replacingAppleKey={bindingActions.replacingAppleKey}
            onCancelReplaceKey={() => bindingActions.setReplacingAppleKey(false)}
          />
        )}
      </main>

      {versionLifecycle.createVersionPrompt && (
        <CreateVersionDialog
          prompt={versionLifecycle.createVersionPrompt}
          input={versionLifecycle.createVersionInput}
          submitting={status.loadingKey === "create-version" || status.loadingKey === "rename-version"}
          dualOffer={ucDualCreateEligible}
          onInputChange={(value) => {
            versionLifecycle.setCreateVersionInput(value);
            if (versionLifecycle.createVersionPrompt?.error) {
              versionLifecycle.setCreateVersionPrompt({
                ...versionLifecycle.createVersionPrompt,
                error: undefined
              });
            }
          }}
          onCancel={() => versionLifecycle.setCreateVersionPrompt(null)}
          onSubmit={(opts) => void versionLifecycle.submitCreateVersion(opts?.dual)}
        />
      )}

      {reviewSubmit.ucSubmitting ||
      versionLifecycle.ucCreatingVersion ||
      screenshots.shotsSyncing ||
      metadataSync.metaSyncing ? (
        <div className="uc-busy-blocker" aria-hidden="true" />
      ) : null}

      <ConfirmDialog
        request={status.confirmDialog}
        onConfirm={() => status.resolveConfirm(true)}
        onCancel={() => status.resolveConfirm(false)}
      />

      {status.storeErrorModal ? (
        <StoreErrorModal error={status.storeErrorModal} onClose={() => status.setStoreErrorModal(null)} />
      ) : null}

      <ToastStack toasts={status.notifications.toasts} onDismiss={status.notifications.dismiss} />
    </div>
  );
}

function App() {
  const [uiLanguage, setUiLanguage] = useState<UiLanguage>(DEFAULT_UI_LANGUAGE);
  const [theme, setTheme] = useState<ThemeMode>(DEFAULT_THEME);
  const [prefsLoaded, setPrefsLoaded] = useState(false);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    let cancelled = false;
    async function loadPrefs() {
      if (!appApi) {
        setPrefsLoaded(true);
        return;
      }
      try {
        const prefs = await appApi.loadPrefs();
        if (!cancelled && prefs?.uiLanguage) {
          setUiLanguage(prefs.uiLanguage === "en" ? "en" : "zh-CN");
        }
        if (!cancelled) setTheme(normalizeTheme(prefs?.theme));
      } catch (err) {
        console.warn("[prefs:load] failed", err);
      } finally {
        if (!cancelled) setPrefsLoaded(true);
      }
    }
    void loadPrefs();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLanguageChange = async (next: UiLanguage) => {
    setUiLanguage(next);
    if (appApi) {
      await appApi.savePrefs({ uiLanguage: next }).catch((err) => {
        console.warn("[prefs:save] failed", err);
      });
    }
  };

  const handleThemeChange = async (next: ThemeMode) => {
    setTheme(next);
    if (appApi) {
      await appApi.savePrefs({ theme: next }).catch((err) => {
        console.warn("[prefs:save] failed", err);
      });
    }
  };

  if (!prefsLoaded) {
    return <div className="shell" />;
  }

  return (
    <I18nProvider language={uiLanguage}>
      <AppInner
        uiLanguage={uiLanguage}
        onLanguageChange={handleLanguageChange}
        theme={theme}
        onThemeChange={handleThemeChange}
      />
    </I18nProvider>
  );
}

export default App;
