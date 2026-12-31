import { app, BrowserWindow, dialog } from "electron";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerAllIpcHandlers } from "../electron/ipc/index.js";
import { seedMockAccountsIfNeeded } from "../electron/services/mockStore.js";
import { installCsp } from "../electron/window.js";
import { buildGradientPng } from "./setup-mock-kit.mjs";

// 冒烟测试：使用独立临时 userData 目录，在开启 sandbox: true + contextIsolation: true + preload.cjs 的真实安全边界下，
// 校验 window.releasy IPC 桥接、未授权路径拦截以及绑定页 → 连接引导页 → 返回绑定页 → 账号与设置页完整渲染无报错。
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const targetUrl = process.env.SMOKE_URL || pathToFileURL(path.join(rootDir, "dist", "index.html")).toString();
const STEP_TIMEOUT_MS = 8000;
const TOTAL_TIMEOUT_MS = 60000;

const smokeUserData = await fs.mkdtemp(path.join(os.tmpdir(), "releasy-smoke-userdata-"));
app.setPath("userData", smokeUserData);
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("use-mock-keychain");

registerAllIpcHandlers();

const rendererErrors = [];
let finished = false;

async function cleanupAndExit(code) {
  await fs.rm(smokeUserData, { recursive: true, force: true }).catch(() => {});
  process.exitCode = code;
  app.exit(code);
}

function fail(reason, detail) {
  if (finished) return;
  finished = true;
  console.error(`[smoke] FAIL — ${reason}`);
  if (detail !== undefined) {
    console.error(typeof detail === "string" ? detail : JSON.stringify(detail, null, 2));
  }
  if (rendererErrors.length > 0) {
    console.error("[smoke] renderer console errors:");
    for (const message of rendererErrors.slice(0, 10)) console.error(`  ${message}`);
  }
  void cleanupAndExit(1);
}

app.whenReady().then(async () => {
  installCsp();

  const win = new BrowserWindow({
    show: false,
    width: 1440,
    height: 960,
    webPreferences: {
      preload: path.join(rootDir, "electron", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.webContents.on("render-process-gone", (_event, details) => {
    fail("renderer crashed", details);
  });
  win.webContents.on("console-message", (event, ...legacyArgs) => {
    const level = event?.level ?? legacyArgs[0];
    const message = String(event?.message ?? legacyArgs[1]);
    if (level === "error" || level === 3) rendererErrors.push(message);
  });

  const watchdog = setTimeout(() => fail(`no result within ${TOTAL_TIMEOUT_MS}ms`), TOTAL_TIMEOUT_MS);

  try {
    await win.loadURL(targetUrl);
  } catch (err) {
    fail("loadURL threw", err?.message || String(err));
    return;
  }

  let result;
  try {
    result = await win.webContents.executeJavaScript(`
      (async () => {
        const STEP_TIMEOUT_MS = ${STEP_TIMEOUT_MS};
        window.confirm = () => true;
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const waitFor = async (probe) => {
          const deadline = Date.now() + STEP_TIMEOUT_MS;
          for (;;) {
            const value = probe();
            if (value) return value;
            if (Date.now() > deadline) return null;
            await wait(100);
          }
        };
        const buttonByText = (root, pattern) =>
          [...root.querySelectorAll("button")].find((button) => pattern.test(button.textContent || ""));
        const visibleButtons = () =>
          [...document.querySelectorAll("button")].map((button) => (button.textContent || "").trim()).slice(0, 40);

        if (typeof window.releasy !== "object" || !window.releasy) {
          return { stage: "preload-bridge-missing" };
        }
        if (typeof window.omnistore !== "undefined") {
          return { stage: "legacy-omnistore-still-exposed" };
        }

        // 校验未授权本机路径读取被主进程拦截（返回 null）
        const unauthorizedStat = await window.releasy.statFile("/etc/hosts");
        if (unauthorizedStat !== null) {
          return { stage: "unauthorized-file-stat-not-blocked" };
        }

        const accounts = await window.releasy.listAccounts();
        if (!accounts || !Array.isArray(accounts.apple?.accounts) || !Array.isArray(accounts.google?.accounts)) {
          return { stage: "ipc-accounts-list-failed", accounts };
        }

        // 1. 绑定页:没有任何账号时,两个商店各显示一组连接区块（标题在圆角框外 + 圆角卡片）
        const bindingPage = await waitFor(() => document.querySelector(".uc-bind-page"));
        if (!bindingPage) return { stage: "binding-page-timeout", buttons: visibleButtons() };
        const connectCards = await waitFor(() => {
          const cards = document.querySelectorAll(".uc-bind-page .uc-bind-connect-group");
          return cards.length >= 2 ? cards : null;
        });
        if (!connectCards) {
          return {
            stage: "connect-cards-timeout",
            connectCards: document.querySelectorAll(".uc-bind-page .uc-bind-connect-group").length
          };
        }
        if (
          !document.querySelector(".uc-bind-page .uc-bind-file-picker") ||
          document.querySelector(".uc-bind-page textarea")
        ) {
          return { stage: "apple-p8-file-picker-missing" };
        }
        if (
          document.querySelector(".sidebar") ||
          document.querySelector("#uc-bind-pending-title + .uc-bind-count")
        ) {
          return { stage: "home-sidebar-still-present-or-pending-count-shown" };
        }
        await document.fonts.ready;
        const heroWordmark = document.querySelector(".uc-bind-page .uc-home-wordmark");
        const heroTagline = document.querySelector(".uc-bind-page .uc-home-tagline");
        const searchKbd = document.querySelector(".uc-bind-page .uc-bind-kbd");
        const floatingSettings = document.querySelector(".home-floating-settings");
        if (!heroWordmark || !heroTagline || !searchKbd || !floatingSettings) {
          return {
            stage: "home-hero-or-floating-settings-missing",
            hasWordmark: Boolean(heroWordmark),
            hasTagline: Boolean(heroTagline),
            hasSearchKbd: Boolean(searchKbd),
            hasFloatingSettings: Boolean(floatingSettings)
          };
        }
        if ((heroTagline.textContent || "").trim() !== "Release, made easy") {
          return {
            stage: "home-tagline-text-mismatch",
            taglineText: heroTagline.textContent
          };
        }
        const taglineStyle = window.getComputedStyle(heroTagline);
        if (taglineStyle.fontWeight !== "100" || taglineStyle.color !== "rgb(0, 0, 0)") {
          return {
            stage: "home-tagline-style-mismatch",
            fontWeight: taglineStyle.fontWeight,
            color: taglineStyle.color
          };
        }
        const wordmarkStyle = window.getComputedStyle(heroWordmark);
        if (
          !wordmarkStyle.fontFamily.toLowerCase().includes("poppins") ||
          wordmarkStyle.fontStyle !== "italic" ||
          parseFloat(wordmarkStyle.fontSize) < 56
        ) {
          return {
            stage: "home-brand-wordmark-style-mismatch",
            fontFamily: wordmarkStyle.fontFamily,
            fontStyle: wordmarkStyle.fontStyle,
            fontSize: wordmarkStyle.fontSize
          };
        }

        // 2. 点「查看获取步骤」进入连接引导页
        const guideButton = buttonByText(connectCards[0], /查看获取步骤|How to get credentials/);
        if (!guideButton) return { stage: "guide-button-missing", buttons: visibleButtons() };
        guideButton.click();
        const guidePage = await waitFor(() => document.querySelector(".uc-cg-page"));
        if (!guidePage) return { stage: "guide-page-timeout", buttons: visibleButtons() };
        const guideSteps = guidePage.querySelectorAll(".uc-cg-step").length;

        // 2b. 切换到 Google Play 引导标签，校验两块 API 说明卡片正常渲染
        const googleGuideTab = buttonByText(guidePage, /Google Play Console/);
        if (!googleGuideTab) return { stage: "google-guide-tab-missing", buttons: visibleButtons() };
        googleGuideTab.click();
        const googleApiCards = await waitFor(() => {
          const cards = guidePage.querySelectorAll(".uc-cg-api-card");
          return cards.length === 2 ? cards : null;
        });
        if (!googleApiCards) {
          return {
            stage: "google-api-cards-missing",
            apiCards: guidePage.querySelectorAll(".uc-cg-api-card").length
          };
        }

        // 3. 返回绑定页
        const backButton = guidePage.querySelector(".uc-cg-head button");
        if (!backButton) return { stage: "guide-back-button-missing", buttons: visibleButtons() };
        backButton.click();
        const backOnBinding = await waitFor(
          () => !document.querySelector(".uc-cg-page") && document.querySelector(".uc-bind-page")
        );
        if (!backOnBinding) return { stage: "back-to-binding-timeout", buttons: visibleButtons() };

        // 4. 从首页左下角悬浮按钮进入「账号与设置」
        const settingsEntry = document.querySelector(".home-floating-settings");
        if (!settingsEntry) return { stage: "settings-entry-missing", buttons: visibleButtons() };
        settingsEntry.click();
        const settingsPage = await waitFor(() => document.querySelector("main .settings-grid"));
        if (!settingsPage) return { stage: "settings-page-timeout", buttons: visibleButtons() };

        return {
          stage: "ok",
          title: document.title,
          bridgeExposed: true,
          sandboxedIpcOk: true,
          bindingPage: true,
          connectCards: connectCards.length,
          guidePage: true,
          guideSteps,
          backToBinding: true,
          settingsPage: true,
          settingsPanels: settingsPage.querySelectorAll(".panel").length
        };
      })()
    `);
  } catch (err) {
    fail("executeJavaScript threw", err?.message || String(err));
    return;
  }
  clearTimeout(watchdog);
  if (finished) return;

  console.log(JSON.stringify(result, null, 2));

  if (!result || result.stage !== "ok") {
    fail(`renderer reported stage=${result?.stage || "unknown"}`);
    return;
  }
  if (result.guideSteps === 0) return fail("connect guide page rendered no steps");
  if (result.settingsPanels === 0) return fail("settings page rendered no panels");

  // 5. 开启沙盒 Mock 数据源，校验：
  //    a) 同名双端应用点「绑定」后留在绑定页、移入上方「已绑定」并同时展示两端不同图标；
  //    b) 异名双端应用（SketchPad Pro ⇄ SketchPad Android）在配对抽屉确认后留在绑定页、同时展示双图标与双名称；
  //    c) 点击已绑定条目进入工作台后，左侧栏应用卡同样展示双图标与双名称。
  let mockResult;
  const mockWatchdog = setTimeout(() => fail("mock smoke timeout after 30s"), 30000);
  try {
    process.env.RELEASY_MOCK = "1";
    const smokeTabletShotPath = path.join(smokeUserData, "smoke-dual-tablet-2048x2732.png");
    await fs.writeFile(
      smokeTabletShotPath,
      buildGradientPng({ width: 2048, height: 2732, topRgb: [37, 99, 235], bottomRgb: [109, 40, 217] })
    );
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [smokeTabletShotPath] });

    await seedMockAccountsIfNeeded();
    await win.loadURL(targetUrl);
    mockResult = await win.webContents.executeJavaScript(`
      (async () => {
        const STEP_TIMEOUT_MS = ${STEP_TIMEOUT_MS};
        window.confirm = () => true;
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const waitFor = async (probe) => {
          const deadline = Date.now() + STEP_TIMEOUT_MS;
          for (;;) {
            const value = probe();
            if (value) return value;
            if (Date.now() > deadline) return null;
            await wait(80);
          }
        };
        const waitUntilIdle = async () => {
          await wait(60);
          return waitFor(() => !document.querySelector(".uc-busy-blocker"));
        };
        const buttonByText = (root, pattern) =>
          [...root.querySelectorAll("button")].find((button) => pattern.test(button.textContent || ""));
        const setNativeValue = (el, val) => {
          const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
          setter.call(el, val);
          el.dispatchEvent(new Event("input", { bubbles: true }));
        };
        const fillEntry = async (labelPattern, val) => {
          const entry = [...document.querySelectorAll(".uc-entry")].find((item) =>
            labelPattern.test(item.querySelector(".uc-entry-label")?.textContent || "")
          );
          if (!entry) return false;
          const inputs = [...entry.querySelectorAll("input.uc-bare, textarea.uc-bare")].filter(
            (input) => !input.readOnly
          );
          if (inputs.length === 0) return false;
          for (const input of inputs) {
            setNativeValue(input, val);
            await wait(35);
          }
          return true;
        };
        const clickStepTab = async (stepPattern) => {
          const tab = [...document.querySelectorAll(".uc-step-tab")].find((btn) =>
            stepPattern.test(btn.textContent || "")
          );
          if (!tab) return false;
          tab.click();
          await wait(60);
          return true;
        };

        const pendingRows = await waitFor(() => {
          const rows = document.querySelectorAll(".uc-bind-page .uc-bind-prow");
          return rows.length >= 4 ? rows : null;
        });
        if (!pendingRows) return { stage: "mock-pending-rows-timeout" };

        // a) 绑定 PixelSnap（同名、双端不同图标）
        const pixelPending = [...pendingRows].find((row) => (row.textContent || "").includes("PixelSnap"));
        if (!pixelPending) return { stage: "mock-pixelsnap-row-missing" };
        const bindPairBtn = buttonByText(pixelPending, /^绑定$|^Bind$/);
        if (!bindPairBtn) return { stage: "mock-pixelsnap-bind-btn-missing" };
        bindPairBtn.click();

        const boundRow1 = await waitFor(() => document.querySelector(".uc-bind-page .uc-bind-row"));
        if (!boundRow1) return { stage: "mock-bound-row-not-created" };
        if (document.querySelector(".uc-workbench")) {
          return { stage: "mock-unexpectedly-entered-workbench-on-pair-bind" };
        }
        const dualImgs1 = [...boundRow1.querySelectorAll(".uc-bind-dual-icons img")];
        if (dualImgs1.length !== 2 || dualImgs1[0].getAttribute("src") === dualImgs1[1].getAttribute("src")) {
          return { stage: "mock-dual-icons-missing-or-identical", count: dualImgs1.length };
        }

        // b) 通过配对抽屉绑定异名应用 SketchPad Pro ⇄ SketchPad Android
        const sketchPending = [...document.querySelectorAll(".uc-bind-page .uc-bind-prow")].find((row) =>
          (row.textContent || "").includes("SketchPad Pro")
        );
        if (!sketchPending) return { stage: "mock-sketchpad-row-missing" };
        const openDrawerBtn = sketchPending.querySelector("button.uc-bind-slot");
        if (!openDrawerBtn) return { stage: "mock-sketchpad-slot-btn-missing" };
        openDrawerBtn.click();

        const drawer = await waitFor(() => document.querySelector(".uc-bind-drawer"));
        if (!drawer) return { stage: "mock-pair-drawer-timeout" };
        const candidateBtn = [...drawer.querySelectorAll(".uc-bind-cand")].find((btn) =>
          (btn.textContent || "").includes("SketchPad Android")
        );
        if (!candidateBtn) return { stage: "mock-sketchpad-candidate-missing" };
        candidateBtn.click();

        const confirmPairBtn = await waitFor(() => {
          const btn = buttonByText(drawer, /配对并绑定|Pair & bind/);
          return btn && !btn.disabled ? btn : null;
        });
        if (!confirmPairBtn) {
          return { stage: "mock-confirm-pair-btn-missing" };
        }
        confirmPairBtn.click();

        const sketchBoundRow = await waitFor(() =>
          [...document.querySelectorAll(".uc-bind-page .uc-bind-row")].find(
            (row) =>
              (row.textContent || "").includes("SketchPad Pro") &&
              (row.textContent || "").includes("SketchPad Android")
          )
        );
        if (!sketchBoundRow) return { stage: "mock-sketchpad-bound-row-missing" };
        if (document.querySelector(".uc-workbench")) {
          return { stage: "mock-unexpectedly-entered-workbench-on-drawer-bind" };
        }
        const nameRows = sketchBoundRow.querySelectorAll(".uc-bind-name-row");
        const sketchDualIcons = sketchBoundRow.querySelectorAll(".uc-bind-dual-icons .uc-bind-dual-tile");
        if (nameRows.length !== 2 || sketchDualIcons.length !== 2) {
          return {
            stage: "mock-dual-names-or-icons-mismatch",
            nameRows: nameRows.length,
            dualIcons: sketchDualIcons.length
          };
        }

        // 等待飞入动画落位后校验像素级严格网格对齐（图标同高无遮挡、iOS/Android 标签等宽、应用名与包名起始 X 轴严格一致、跨行对齐）
        await Promise.all(sketchBoundRow.getAnimations().map((anim) => anim.finished.catch(() => {})));
        const near = (a, b) => Math.abs(a - b) < 0.5;
        const iconRect0 = sketchDualIcons[0].getBoundingClientRect();
        const iconRect1 = sketchDualIcons[1].getBoundingClientRect();
        if (!near(iconRect0.top, iconRect1.top) || iconRect0.right > iconRect1.left + 0.5) {
          return { stage: "mock-dual-icons-misaligned", iconRect0, iconRect1 };
        }
        const tagRect0 = nameRows[0].querySelector(".uc-bind-store-tag").getBoundingClientRect();
        const tagRect1 = nameRows[1].querySelector(".uc-bind-store-tag").getBoundingClientRect();
        const nameRect0 = nameRows[0].querySelector(".uc-bind-app-name").getBoundingClientRect();
        const nameRect1 = nameRows[1].querySelector(".uc-bind-app-name").getBoundingClientRect();
        const idRect0 = nameRows[0].querySelector(".uc-bind-app-id").getBoundingClientRect();
        const idRect1 = nameRows[1].querySelector(".uc-bind-app-id").getBoundingClientRect();
        if (
          !near(tagRect0.left, tagRect1.left) ||
          !near(tagRect0.width, tagRect1.width) ||
          !near(nameRect0.left, nameRect1.left) ||
          !near(idRect0.left, idRect1.left)
        ) {
          return {
            stage: "mock-bound-row-columns-misaligned",
            tags: [tagRect0, tagRect1],
            names: [nameRect0, nameRect1],
            ids: [idRect0, idRect1]
          };
        }
        const row1TextLeft = boundRow1.querySelector(".uc-bind-app-text").getBoundingClientRect().left;
        const row2TextLeft = sketchBoundRow.querySelector(".uc-bind-app-text").getBoundingClientRect().left;
        if (!near(row1TextLeft, row2TextLeft)) {
          return { stage: "mock-cross-row-text-column-misaligned", row1TextLeft, row2TextLeft };
        }
        const moreBtnRect = sketchBoundRow.querySelector(".uc-bind-more").getBoundingClientRect();
        const enterChevRect = sketchBoundRow.querySelector(".uc-bind-enter-chev").getBoundingClientRect();
        if (
          moreBtnRect.right > enterChevRect.left + 2 ||
          sketchBoundRow.querySelectorAll(".uc-store-brand-icon").length !== 2
        ) {
          return { stage: "mock-bound-row-action-order-or-store-icons-mismatch", moreBtnRect, enterChevRect };
        }

        // c) 点击已绑定条目进入双应用可编辑工作台（SketchPad Pro ⇄ SketchPad Android）
        const enterBtn = sketchBoundRow.querySelector(".uc-bind-row-main");
        if (!enterBtn) return { stage: "mock-bound-row-main-btn-missing" };
        enterBtn.click();

        const workbench = await waitFor(() => document.querySelector(".uc-workbench"));
        if (!workbench) return { stage: "mock-enter-workbench-timeout" };
        const railDualTiles = document.querySelectorAll(".uc-side-appcard .uc-side-dual-tile");
        const railRows = document.querySelectorAll(".uc-side-appcard .uc-side-name-row");
        if (railDualTiles.length !== 2 || railRows.length !== 2) {
          return {
            stage: "mock-rail-dual-display-mismatch",
            railDualIcons: railDualTiles.length,
            railNameRows: railRows.length
          };
        }
        const railTag0 = railRows[0].querySelector(".uc-side-store-tag").getBoundingClientRect();
        const railTag1 = railRows[1].querySelector(".uc-side-store-tag").getBoundingClientRect();
        const railName0 = railRows[0].querySelector(".uc-side-name-text").getBoundingClientRect();
        const railName1 = railRows[1].querySelector(".uc-side-name-text").getBoundingClientRect();
        if (!near(railTag0.width, railTag1.width) || !near(railName0.left, railName1.left)) {
          return { stage: "mock-rail-tags-or-names-misaligned", railTag0, railTag1, railName0, railName1 };
        }
        if (document.querySelector(".uc-side-appcard .uc-side-switch")) {
          return { stage: "mock-rail-appcard-switch-btn-still-present" };
        }

        // d) 【流程 1 · 双应用可编辑 + 新增语言跨三步 & 移除语言同步清脏标记】
        const manageBtn = await waitFor(() => buttonByText(document, /管理语言|Manage languages/));
        if (!manageBtn) return { stage: "dual-manage-locales-btn-missing" };
        manageBtn.click();
        const localeDialog = await waitFor(() => document.querySelector(".uc-locale-dialog"));
        if (!localeDialog) return { stage: "dual-locale-dialog-timeout" };
        const addFrBtn = buttonByText(localeDialog, /法语（法国）|French .France./);
        if (!addFrBtn) return { stage: "dual-add-fr-chip-missing" };
        addFrBtn.click();
        const closeDialogBtn = buttonByText(localeDialog, /^完成$|^Done$/);
        closeDialogBtn.click();
        await waitFor(() => !document.querySelector(".uc-locale-dialog"));

        const frChipStep1 = await waitFor(() =>
          [...document.querySelectorAll(".uc-lang-chip")].find((btn) =>
            /法语（法国）|French .France./.test(btn.textContent || "")
          )
        );
        if (!frChipStep1 || !frChipStep1.classList.contains("is-pending")) {
          return { stage: "dual-fr-chip-not-pending-initially" };
        }
        frChipStep1.click();
        await wait(50);

        // 仅填应用名称与应用描述时，因 App Store 关键词与 Google Play 简短描述尚未填写，Step 1 仍应保持 pending
        await fillEntry(/^应用名称$|^App name$/i, "SketchPad FR");
        await fillEntry(/^应用描述$|^Description$/i, "Toile vectorielle infinie avec moteur haute précision.");
        const frChipPartial = [...document.querySelectorAll(".uc-lang-chip")].find((btn) =>
          /法语（法国）|French .France./.test(btn.textContent || "")
        );
        if (!frChipPartial || !frChipPartial.classList.contains("is-pending")) {
          return { stage: "dual-step1-falsely-ready-without-keywords-or-shortdesc" };
        }

        // 补齐关键词与简短描述后，Step 1 立即就绪（2/2），而 Step 2 仍为 1/2
        await fillEntry(/^关键词$|^Keywords$/i, "croquis,dessin,vecteur");
        await fillEntry(/^简短描述$|^Short description$/i, "Toile vectorielle infinie pour stylet");
        const step1Ready = await waitFor(() => {
          const chip = [...document.querySelectorAll(".uc-lang-chip")].find((btn) =>
            /法语（法国）|French .France./.test(btn.textContent || "")
          );
          return chip && !chip.classList.contains("is-pending");
        });
        if (!step1Ready) return { stage: "dual-step1-not-ready-after-all-required-fields" };
        const step2TabBefore = [...document.querySelectorAll(".uc-step-tab")][1]?.textContent || "";
        if (!step2TabBefore.includes("1/2")) {
          return { stage: "dual-step2-tab-count-wrong-before-whatsnew", step2TabBefore };
        }

        // 进入 Step 2（不先点 Step 1 同步云端），填写新增语言更新说明
        await clickStepTab(/02/);
        const frChipStep2 = await waitFor(() =>
          [...document.querySelectorAll(".uc-lang-chip")].find((btn) =>
            /法语（法国）|French .France./.test(btn.textContent || "")
          )
        );
        if (!frChipStep2 || !frChipStep2.classList.contains("is-pending")) {
          return { stage: "dual-step2-fr-chip-not-pending-before-fill" };
        }
        await fillEntry(/更新|What's New/i, "Performances des calques améliorées.");
        const step2Ready = await waitFor(() => {
          const chip = [...document.querySelectorAll(".uc-lang-chip")].find((btn) =>
            /法语（法国）|French .France./.test(btn.textContent || "")
          );
          return chip && !chip.classList.contains("is-pending");
        });
        if (!step2Ready) return { stage: "dual-step2-not-ready-after-whatsnew" };

        // 直接进入 Step 3（此时远端尚未创建 fr-FR 语言条目），上传双端平板截图并点同步云端，验证自动前置建档 + 双端截图落盘
        await clickStepTab(/03/);
        const uploadShotBtn = await waitFor(() => document.querySelector(".s3-create"));
        if (!uploadShotBtn) return { stage: "dual-step3-upload-btn-missing" };
        uploadShotBtn.click();
        const queuedCard = await waitFor(() => document.querySelector(".s3-panel .s3-pending-pill"));
        if (!queuedCard) return { stage: "dual-step3-shot-card-not-queued" };

        const syncStep3Btn = document.querySelector(".uc-panel-footer .uc-primary-button");
        if (!syncStep3Btn) return { stage: "dual-step3-sync-btn-missing" };
        syncStep3Btn.click();
        await waitUntilIdle();

        const appleRemoteAfterShot = await window.releasy.fetchRemoteMetadata({
          store: "apple",
          appleId: "6500100004",
          appStoreVersionId: "as_ver_sk_110"
        });
        const googleRemoteAfterShot = await window.releasy.fetchRemoteMetadata({
          store: "google",
          packageName: "com.mockstudio.sketchpad.gp"
        });
        if (
          !appleRemoteAfterShot?.ok ||
          !appleRemoteAfterShot.data?.translations?.["fr-FR"] ||
          !(appleRemoteAfterShot.data?.remoteAssets?.screenshots || []).some((s) => s.locale === "fr-FR") ||
          !googleRemoteAfterShot?.ok ||
          !googleRemoteAfterShot.data?.translations?.["fr-FR"] ||
          !(googleRemoteAfterShot.data?.remoteAssets?.screenshots || []).some((s) => s.locale === "fr-FR")
        ) {
          return {
            stage: "dual-step3-preflight-meta-or-shot-sync-failed",
            appleLocales: Object.keys(appleRemoteAfterShot?.data?.translations || {}),
            appleShots: (appleRemoteAfterShot?.data?.remoteAssets?.screenshots || []).length,
            googleLocales: Object.keys(googleRemoteAfterShot?.data?.translations || {}),
            googleShots: (googleRemoteAfterShot?.data?.remoteAssets?.screenshots || []).length
          };
        }

        // 返回 Step 1 移除 fr-FR 并同步云端，校验第一次同步后红点立即消失（removedLocales 基线对齐）
        await clickStepTab(/01/);
        const manageBtn2 = await waitFor(() => buttonByText(document, /管理语言|Manage languages/));
        manageBtn2.click();
        const localeDialog2 = await waitFor(() => document.querySelector(".uc-locale-dialog"));
        const frRow = [...localeDialog2.querySelectorAll(".uc-locale-row")].find((row) =>
          (row.textContent || "").includes("fr-FR")
        );
        const removeFrBtn = frRow?.querySelector("button.uc-icon-button");
        if (!removeFrBtn) return { stage: "dual-remove-fr-btn-missing" };
        removeFrBtn.click();
        buttonByText(localeDialog2, /^完成$|^Done$/).click();
        await waitFor(() => !document.querySelector(".uc-locale-dialog"));

        const syncStep1Btn = await waitFor(() => {
          const btn = document.querySelector(".uc-panel-footer .uc-primary-button");
          return btn && btn.querySelector(".unsynced-dot") ? btn : null;
        });
        if (!syncStep1Btn) return { stage: "dual-unsynced-dot-missing-after-remove-locale" };
        syncStep1Btn.click();
        await waitUntilIdle();
        const dotCleared = await waitFor(
          () => !document.querySelector(".uc-panel-footer .uc-primary-button .unsynced-dot")
        );
        if (!dotCleared) return { stage: "dual-unsynced-dot-stuck-after-remove-locale-sync" };

        // e) 【流程 2 · 双应用单端锁定（PixelSnap: iOS 审核中锁定 + Android 可编辑）& 解锁自动补建新增语言】
        const switchAppBtn = document.querySelector(".sidebar .switch-app-entry");
        if (!switchAppBtn || !/切换应用|Switch app/.test(switchAppBtn.textContent || "")) {
          return { stage: "mock-sidebar-switch-app-entry-missing" };
        }
        switchAppBtn.click();
        const backToBinding = await waitFor(
          () => !document.querySelector(".uc-workbench") && document.querySelector(".uc-bind-page")
        );
        if (!backToBinding) {
          return { stage: "mock-switch-app-did-not-return-to-binding-page" };
        }

        const pixelBoundRow = [...document.querySelectorAll(".uc-bind-page .uc-bind-row")].find((row) =>
          (row.textContent || "").includes("PixelSnap")
        );
        if (!pixelBoundRow) return { stage: "pixel-bound-row-missing" };
        pixelBoundRow.querySelector(".uc-bind-row-main").click();
        await waitFor(() => document.querySelector(".uc-workbench"));
        // 等待两端元数据就绪（韩语 chip 出现）
        const koChip = await waitFor(() =>
          [...document.querySelectorAll(".uc-lang-chip")].find((btn) => /韩语|Korean/.test(btn.textContent || ""))
        );
        if (!koChip) return { stage: "pixel-ko-chip-missing" };
        koChip.click();
        await wait(40);

        // 进入 Step 3：因 iOS 锁定且无 ko，默认面板应落在可写且含 ko 的 Google Play；切到 App Store 应提示未添加语言而非假回退
        await clickStepTab(/03/);
        const activeSeg = await waitFor(() => document.querySelector(".s3-segmented button.is-on"));
        if (!activeSeg || !(activeSeg.textContent || "").includes("Google Play")) {
          return { stage: "pixel-step3-did-not-default-to-writable-google", text: activeSeg?.textContent };
        }
        const appleSeg = buttonByText(document.querySelector(".s3-segmented"), /App Store/);
        appleSeg.click();
        const noLocaleBar = await waitFor(() => {
          const bar = document.querySelector(".s3-fallback-bar");
          return bar && /尚未启用|does not have/.test(bar.textContent || "") ? bar : null;
        });
        if (!noLocaleBar) return { stage: "pixel-step3-missing-no-locale-guard-on-apple" };

        // 验证 Step 3 语言选择弹窗标签文案（主语言 / 已使用主语言截图）以及不同尺寸独立分组（iPhone 6.9″ 与 iPhone 5.5″）
        document.querySelector(".s3-lang-chip").click();
        const shotLangModal = await waitFor(() => document.querySelector(".shot-lang-modal"));
        if (!shotLangModal) return { stage: "pixel-shot-lang-modal-missing" };
        const shotLangRows = [...shotLangModal.querySelectorAll(".shot-lang-row")];
        const zhLangRow = shotLangRows.find((r) => (r.querySelector(".lang-code")?.textContent || "") === "zh-CN");
        const enLangRow = shotLangRows.find((r) => (r.querySelector(".lang-code")?.textContent || "") === "en-US");
        const zhTagText = (zhLangRow?.querySelector(".lang-tag")?.textContent || "").trim();
        const enTagText = (enLangRow?.querySelector(".lang-tag")?.textContent || "").trim();
        if (
          !(zhTagText === "已配置该语言截图(主语言)" || zhTagText === "Configured (Primary)") ||
          !(enTagText === "已使用主语言截图" || enTagText === "Using primary screenshots")
        ) {
          return { stage: "pixel-shot-lang-tags-mismatch", zhTagText, enTagText };
        }
        zhLangRow.click();
        await waitFor(() => !document.querySelector(".shot-lang-modal"));
        const slot67 = await waitFor(() => document.querySelector('.s3-group[data-slot="APP_IPHONE_67"]'));
        const slot55 = await waitFor(() => document.querySelector('.s3-group[data-slot="APP_IPHONE_55"]'));
        if (!slot67 || !slot55) {
          return { stage: "pixel-multi-size-slot-groups-missing", has67: Boolean(slot67), has55: Boolean(slot55) };
        }

        // 在 iOS 锁定时新增意大利语（it），随后为 App Store 创建新版本 1.8.1 解锁，验证 iOS 自动补建 it 语言包
        await clickStepTab(/01/);
        const pixelManageBtn = await waitFor(() => buttonByText(document, /管理语言|Manage languages/));
        pixelManageBtn.click();
        const pixelLocaleDialog = await waitFor(() => document.querySelector(".uc-locale-dialog"));
        const addItBtn = buttonByText(pixelLocaleDialog, /意大利语|Italian/);
        if (!addItBtn) return { stage: "pixel-add-it-chip-missing" };
        addItBtn.click();
        buttonByText(pixelLocaleDialog, /^完成$|^Done$/).click();
        await waitFor(() => !document.querySelector(".uc-locale-dialog"));

        const itChip = await waitFor(() =>
          [...document.querySelectorAll(".uc-lang-chip")].find((btn) => /意大利语|Italian/.test(btn.textContent || ""))
        );
        if (!itChip) return { stage: "pixel-it-chip-missing" };
        itChip.click();
        await wait(40);
        await fillEntry(/^应用名称$|^App name$/i, "PixelSnap IT");

        // 切左侧发布栏到 App Store 并点击「创建新发布」解锁 iOS 端
        const railAppleTab = [...document.querySelectorAll(".uc-rail-switch button")].find(
          (btn) => (btn.textContent || "").trim() === "App Store"
        );
        if (!railAppleTab) return { stage: "pixel-rail-apple-tab-missing" };
        railAppleTab.click();
        await wait(60);
        const newAppleReleaseBtn = await waitFor(() => document.querySelector(".uc-side-newrelease"));
        if (!newAppleReleaseBtn) return { stage: "pixel-new-apple-release-btn-missing" };
        newAppleReleaseBtn.click();
        const createModalSubmit = await waitFor(() => document.querySelector(".modal .modal-actions .primary"));
        if (!createModalSubmit) return { stage: "pixel-create-version-modal-timeout" };
        createModalSubmit.click();
        await waitUntilIdle();
        await waitFor(() => !document.querySelector(".modal"));

        // 解锁后，意大利语下原本只读的 App Store 关键词输入框应变为可编辑，且 App Store 应用名称已自动镜像 PixelSnap IT
        const unlockedAppleEditable = await waitFor(() => {
          const kwEntry = [...document.querySelectorAll(".uc-entry")].find((item) =>
            /^关键词$|^Keywords$/i.test(item.querySelector(".uc-entry-label")?.textContent || "")
          );
          const kwInput = kwEntry?.querySelector("input.uc-bare");
          return kwInput && !kwInput.readOnly ? kwInput : null;
        });
        if (!unlockedAppleEditable) return { stage: "pixel-unlocked-apple-did-not-seed-added-locale" };

        // 进入 Step 4 校验提交前检查清单：01 基础信息明确指出意大利语缺失的具体字段（不再笼统写「N 项缺失」），02 更新内容展示「意大利语 待翻译」（不再暴露原始代码 it）
        await clickStepTab(/04/);
        const checkRows = await waitFor(() => {
          const rows = document.querySelectorAll(".uc-check-table .uc-check-row:not(.is-head)");
          return rows.length >= 2 ? rows : null;
        });
        if (!checkRows) return { stage: "pixel-step4-checklist-rows-missing" };
        const infoCells = [...checkRows[0].querySelectorAll(".uc-check-cell .uc-warn-mark")].map((el) =>
          (el.textContent || "").trim()
        );
        const wnCells = [...checkRows[1].querySelectorAll(".uc-check-cell .uc-warn-mark")].map((el) =>
          (el.textContent || "").trim()
        );
        const infoClear =
          infoCells.length === 2 &&
          infoCells.every((txt) => !txt.includes("项缺失")) &&
          (infoCells[0].includes("意大利语：缺应用描述、关键词") ||
            infoCells[0].includes("Italian: missing Description, Keywords")) &&
          (infoCells[1].includes("意大利语：缺简短描述、应用描述") ||
            infoCells[1].includes("Italian: missing Short description, Description"));
        const wnClear =
          wnCells.length === 2 &&
          wnCells.every(
            (txt) =>
              !txt.startsWith("it ") &&
              (txt.includes("意大利语 待翻译") || txt.includes("Italian pending translation"))
          );
        if (!infoClear || !wnClear) {
          return { stage: "pixel-step4-checklist-copy-not-humanized", infoCells, wnCells };
        }

        // 在无加密声明的 PixelSnap 上打开「出口合规」弹窗并选择非豁免算法，校验空状态跳转 ASC 链接与「重新读取」按钮可用
        const complianceChip = document.querySelector(".uc-compliance-chip");
        if (!complianceChip) return { stage: "pixel-step4-compliance-chip-missing" };
        complianceChip.click();
        const complianceModal = await waitFor(() => document.querySelector(".modal .encryption-options"));
        if (!complianceModal) return { stage: "pixel-compliance-modal-timeout" };
        const standardRadio = complianceModal.querySelector('input[type="radio"]');
        standardRadio.click();
        const emptyHintActions = await waitFor(() => document.querySelector(".modal .modal-hint-actions"));
        if (
          !emptyHintActions ||
          !emptyHintActions.querySelector("a.modal-hint-link") ||
          !emptyHintActions.querySelector("button.modal-hint-refresh")
        ) {
          return { stage: "pixel-compliance-empty-actions-missing" };
        }
        emptyHintActions.querySelector("button.modal-hint-refresh").click();
        await waitFor(() => document.querySelector(".modal .modal-hint-actions button.modal-hint-refresh"));
        document.querySelector(".modal .modal-actions .secondary").click();
        await waitFor(() => !document.querySelector(".modal"));

        // f) 【流程 3 · 单一应用可编辑流程（CloudVault Backup · Google Play 单端）+ 新增语言跨三步全链路】
        document.querySelector(".sidebar .switch-app-entry").click();
        const leaveConfirmDialog = await waitFor(() => document.querySelector('[data-testid="confirm-dialog"]'));
        if (leaveConfirmDialog) {
          const cancelText = (leaveConfirmDialog.querySelector('[data-action="cancel"]')?.textContent || "").trim();
          const confirmText = (leaveConfirmDialog.querySelector('[data-action="confirm"]')?.textContent || "").trim();
          if (cancelText === "OK" || confirmText === "OK") {
            return { stage: "confirm-dialog-unlocalized-buttons", cancelText, confirmText };
          }
          leaveConfirmDialog.querySelector('[data-action="confirm"]').click();
        }
        await waitFor(() => document.querySelector(".uc-bind-page"));
        const vaultPending = await waitFor(() =>
          [...document.querySelectorAll(".uc-bind-page .uc-bind-prow")].find((row) =>
            (row.textContent || "").includes("CloudVault Backup")
          )
        );
        if (!vaultPending) return { stage: "single-cloudvault-pending-row-missing" };
        const vaultBindBtn = vaultPending.querySelector(".uc-bind-actions button");
        if (!vaultBindBtn) return { stage: "single-cloudvault-bind-btn-missing" };
        vaultBindBtn.click();

        const vaultBound = await waitFor(() =>
          [...document.querySelectorAll(".uc-bind-page .uc-bind-row")].find((row) =>
            (row.textContent || "").includes("CloudVault Backup")
          )
        );
        if (!vaultBound) return { stage: "single-cloudvault-bound-row-missing" };
        vaultBound.querySelector(".uc-bind-row-main").click();
        await waitFor(() => document.querySelector(".uc-workbench"));

        // CloudVault 初始版本 v1.0.4 已完结锁定，新建草稿发布 v1.0.5 进入单端可编辑流程
        const newGpReleaseBtn = await waitFor(() => document.querySelector(".uc-side-newrelease"));
        if (!newGpReleaseBtn) return { stage: "single-new-gp-release-btn-missing" };
        newGpReleaseBtn.click();
        const createGpSubmit = await waitFor(() => document.querySelector(".modal .modal-actions .primary"));
        if (!createGpSubmit) return { stage: "single-create-gp-modal-timeout" };
        createGpSubmit.click();
        await waitUntilIdle();

        const singleEditableReady = await waitFor(() => {
          const input = document.querySelector(".uc-entry input.uc-bare");
          return input && !input.readOnly ? input : null;
        });
        if (!singleEditableReady) return { stage: "single-gp-draft-not-editable-after-create" };

        // 新增德语（de-DE），依次完成 Step 1 -> Step 2（直推云端自动升级建 listing）-> Step 3（上传并同步单端截图）
        const singleManageBtn = await waitFor(() => buttonByText(document, /管理语言|Manage languages/));
        singleManageBtn.click();
        const singleDialog = await waitFor(() => document.querySelector(".uc-locale-dialog"));
        const addDeBtn = buttonByText(singleDialog, /^德语$|^German$/);
        if (!addDeBtn) return { stage: "single-add-de-chip-missing" };
        addDeBtn.click();
        buttonByText(singleDialog, /^完成$|^Done$/).click();
        await waitFor(() => !document.querySelector(".uc-locale-dialog"));

        const deChip = await waitFor(() =>
          [...document.querySelectorAll(".uc-lang-chip")].find((btn) => /^德语$|^German$/.test(btn.textContent || ""))
        );
        if (!deChip) return { stage: "single-de-chip-missing" };
        deChip.click();
        await wait(40);
        await fillEntry(/^应用名称$|^App name$/i, "CloudVault Backup DE");
        await fillEntry(/^简短描述$|^Short description$/i, "Verschlüsselte lokale Sicherung & NAS-Sync");
        await fillEntry(/^应用描述$|^Description$/i, "Zero-Knowledge-Backup-Dienstprogramm für Android.");

        const singleStep1Ready = await waitFor(() => {
          const chip = [...document.querySelectorAll(".uc-lang-chip")].find((btn) =>
            /^德语$|^German$/.test(btn.textContent || "")
          );
          return chip && !chip.classList.contains("is-pending");
        });
        if (!singleStep1Ready) return { stage: "single-step1-de-not-ready" };

        await clickStepTab(/02/);
        const enChipStep2 = await waitFor(() =>
          [...document.querySelectorAll(".uc-lang-chip")].find((btn) =>
            /英语|English/.test(btn.textContent || "")
          )
        );
        if (!enChipStep2) return { stage: "single-step2-en-chip-missing" };
        enChipStep2.click();
        await wait(40);
        await fillEntry(/更新|What's New/i, "Faster local-first NAS archive sync.");
        const deChipStep2 = [...document.querySelectorAll(".uc-lang-chip")].find((btn) =>
          /^德语$|^German$/.test(btn.textContent || "")
        );
        if (!deChipStep2) return { stage: "single-step2-de-chip-missing" };
        deChipStep2.click();
        await wait(40);
        await fillEntry(/更新|What's New/i, "Schnellere lokale NAS-Synchronisierung.");
        const syncSingleStep2Btn = document.querySelector(".uc-panel-footer .uc-primary-button");
        if (!syncSingleStep2Btn) return { stage: "single-step2-sync-btn-missing" };
        syncSingleStep2Btn.click();
        await waitUntilIdle();

        await clickStepTab(/03/);
        const singleUploadBtn = await waitFor(() => document.querySelector(".s3-create"));
        if (!singleUploadBtn) return { stage: "single-step3-upload-btn-missing" };
        singleUploadBtn.click();
        const singleQueued = await waitFor(() => document.querySelector(".s3-panel .s3-pending-pill"));
        if (!singleQueued) return { stage: "single-step3-shot-card-not-queued" };

        // 未点同步直接去 Step 4 时，检查清单应显式提示截图有待同步项（提审自动推送）
        await clickStepTab(/04/);
        const step4PendingShotHint = await waitFor(() => {
          const wbText = document.querySelector(".uc-workbench")?.textContent || "";
          return wbText.includes("截图改动待同步") || wbText.includes("screenshot change(s) pending");
        });
        if (!step4PendingShotHint) return { stage: "single-step4-missing-pending-shot-checklist-hint" };

        await clickStepTab(/03/);
        await waitFor(() => document.querySelector(".s3-panel .s3-pending-pill"));
        document.querySelector(".uc-panel-footer .uc-primary-button").click();
        await waitUntilIdle();

        const vaultRemoteAfter = await window.releasy.fetchRemoteMetadata({
          store: "google",
          packageName: "com.mockstudio.cloudvault"
        });
        if (
          !vaultRemoteAfter?.ok ||
          vaultRemoteAfter.data?.translations?.["de-DE"]?.appName !== "CloudVault Backup DE" ||
          !(vaultRemoteAfter.data?.remoteAssets?.screenshots || []).some((s) => s.locale === "de-DE")
        ) {
          return {
            stage: "single-gp-locale-or-shot-sync-failed",
            deMeta: vaultRemoteAfter?.data?.translations?.["de-DE"],
            shots: vaultRemoteAfter?.data?.remoteAssets?.screenshots
          };
        }

        // g) 【账号解绑级联清理】移除 Google Play 账号 -> 单端 CloudVault 移出已绑定，双端 PixelSnap/SketchPad 自动降级为有效 App Store 单端；再移除 App Store 账号 -> 已绑定全部清空回到初始引导态
        document.querySelector(".sidebar .settings-entry").click();
        const gpRemoveBtn = await waitFor(() =>
          document.querySelector(".settings-accounts .account-block:first-child .settings-account-remove")
        );
        if (!gpRemoveBtn) return { stage: "settings-gp-remove-btn-missing" };
        gpRemoveBtn.click();
        const gpRemoveDialog = await waitFor(() => document.querySelector('[data-testid="confirm-dialog"]'));
        if (!gpRemoveDialog) return { stage: "settings-gp-remove-confirm-missing" };
        const gpRemoveDesc = gpRemoveDialog.querySelector("#releasy-confirm-desc")?.textContent || "";
        if (!gpRemoveDesc.includes("3")) {
          return { stage: "settings-gp-remove-affected-count-mismatch", gpRemoveDesc };
        }
        gpRemoveDialog.querySelector('[data-action="confirm"]').click();
        await waitFor(() => !document.querySelector('[data-testid="confirm-dialog"]'));
        await waitUntilIdle();

        const backHomeAfterGp = await waitFor(() => document.querySelector(".home-settings-backbar button"));
        if (!backHomeAfterGp) return { stage: "settings-back-home-after-gp-missing" };
        backHomeAfterGp.click();
        await waitFor(() => document.querySelector(".uc-bind-page"));

        const afterGpRows = [...document.querySelectorAll(".uc-bind-page .uc-bind-row")];
        if (
          afterGpRows.length !== 2 ||
          afterGpRows.some((row) => (row.textContent || "").includes("CloudVault Backup")) ||
          document.querySelectorAll(".uc-bind-page .uc-bind-dual-icons").length !== 0
        ) {
          return {
            stage: "cascade-after-gp-remove-mismatch",
            rowCount: afterGpRows.length,
            dualIconsLeft: document.querySelectorAll(".uc-bind-page .uc-bind-dual-icons").length
          };
        }

        // 降级后的 PixelSnap（仅剩 App Store）仍可正常进入单端工作台
        const pixelSingleRow = afterGpRows.find((row) => (row.textContent || "").includes("PixelSnap"));
        if (!pixelSingleRow) return { stage: "pixel-single-row-after-gp-remove-missing" };
        pixelSingleRow.querySelector(".uc-bind-row-main").click();
        const singleAppleWorkbench = await waitFor(() =>
          !document.querySelector(".uc-panel-failed") && document.querySelector(".uc-workbench .uc-entry")
            ? true
            : null
        );
        if (!singleAppleWorkbench) return { stage: "pixel-downgraded-apple-workbench-failed" };

        // 再移除 App Store 账号 -> 已绑定应彻底归零，双端连接卡片全部恢复
        document.querySelector(".sidebar .settings-entry").click();
        const appleRemoveBtn = await waitFor(() =>
          document.querySelector(".settings-accounts .account-block:last-child .settings-account-remove")
        );
        if (!appleRemoveBtn) return { stage: "settings-apple-remove-btn-missing" };
        appleRemoveBtn.click();
        const appleRemoveDialog = await waitFor(() => document.querySelector('[data-testid="confirm-dialog"]'));
        if (!appleRemoveDialog) return { stage: "settings-apple-remove-confirm-missing" };
        appleRemoveDialog.querySelector('[data-action="confirm"]').click();
        await waitFor(() => !document.querySelector('[data-testid="confirm-dialog"]'));
        await waitUntilIdle();

        const backHomeAfterApple = await waitFor(() => document.querySelector(".home-settings-backbar button"));
        if (!backHomeAfterApple) return { stage: "settings-back-home-after-apple-missing" };
        backHomeAfterApple.click();
        await waitFor(() => document.querySelector(".uc-bind-page"));
        if (
          document.querySelectorAll(".uc-bind-page .uc-bind-row").length !== 0 ||
          document.querySelectorAll(".uc-bind-page .uc-bind-connect").length !== 2
        ) {
          return {
            stage: "cascade-after-both-accounts-removed-mismatch",
            rowsLeft: document.querySelectorAll(".uc-bind-page .uc-bind-row").length,
            connectCards: document.querySelectorAll(".uc-bind-page .uc-bind-connect").length
          };
        }

        return {
          stage: "ok",
          boundCount: 3,
          dualIconsVerified: true,
          dualNamesVerified: true,
          railDualDisplayVerified: true,
          switchAppReturnedToBinding: true,
          dualEditableAddAndRemoveLocaleVerified: true,
          dualLockedSideGuardAndUnlockSeedVerified: true,
          singleEditableAddLocaleVerified: true,
          accountRemovalCascadeVerified: true
        };
      })()
    `);
  } catch (err) {
    clearTimeout(mockWatchdog);
    fail("mock binding smoke threw", err?.message || String(err));
    return;
  }
  clearTimeout(mockWatchdog);

  console.log(JSON.stringify({ mockBindingSmoke: mockResult }, null, 2));
  if (!mockResult || mockResult.stage !== "ok") {
    fail(`mock binding smoke reported stage=${mockResult?.stage || "unknown"}`, mockResult);
    return;
  }
  if (rendererErrors.length > 0) return fail("renderer logged console.error during smoke run");

  finished = true;
  console.log("[smoke] PASS");
  win.destroy();
  await cleanupAndExit(0);
});
