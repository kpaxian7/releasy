import { app, BrowserWindow } from "electron";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerAllIpcHandlers } from "../electron/ipc/index.js";
import { seedMockAccountsIfNeeded } from "../electron/services/mockStore.js";
import { installCsp } from "../electron/window.js";

// 冒烟测试：使用独立临时 userData 目录，在开启 sandbox: true + contextIsolation: true + preload.cjs 的真实安全边界下，
// 校验 window.releasy IPC 桥接、未授权路径拦截以及绑定页 → 连接引导页 → 返回绑定页 → 账号与设置页完整渲染无报错。
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const targetUrl = process.env.SMOKE_URL || pathToFileURL(path.join(rootDir, "dist", "index.html")).toString();
const STEP_TIMEOUT_MS = 8000;
const TOTAL_TIMEOUT_MS = 45000;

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
    const message = event?.message ?? legacyArgs[1];
    if (level === "error" || level === 3) rendererErrors.push(String(message));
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
          document.querySelector(".sidebar .nt-activity") ||
          document.querySelector("#uc-bind-pending-title + .uc-bind-count")
        ) {
          return { stage: "sidebar-status-or-pending-count-still-present" };
        }
        await document.fonts.ready;
        const brandMark = document.querySelector(".sidebar .brand-mark");
        const brandWordmark = document.querySelector(".sidebar .brand-wordmark");
        if (!brandMark || !brandWordmark) {
          return { stage: "sidebar-brand-elements-missing" };
        }
        const wordmarkStyle = window.getComputedStyle(brandWordmark);
        if (
          !wordmarkStyle.fontFamily.toLowerCase().includes("poppins") ||
          wordmarkStyle.fontStyle !== "italic" ||
          Math.abs(brandMark.getBoundingClientRect().height - brandWordmark.getBoundingClientRect().height) > 1
        ) {
          return {
            stage: "sidebar-brand-wordmark-style-mismatch",
            fontFamily: wordmarkStyle.fontFamily,
            fontStyle: wordmarkStyle.fontStyle,
            markHeight: brandMark.getBoundingClientRect().height,
            wordmarkHeight: brandWordmark.getBoundingClientRect().height
          };
        }
        const sidebarText = (document.querySelector(".sidebar")?.textContent || "");
        if (/App Deployer|发布工作台|Release Console/.test(sidebarText)) {
          return { stage: "legacy-sidebar-subtitle-or-release-console-still-present", sidebarText };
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

        // 4. 从侧栏进入「账号与设置」
        const settingsEntry = buttonByText(
          document.querySelector(".sidebar") || document,
          /账号与设置|Accounts & Settings/
        );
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
  try {
    process.env.RELEASY_MOCK = "1";
    await seedMockAccountsIfNeeded();
    await win.loadURL(targetUrl);
    mockResult = await win.webContents.executeJavaScript(`
      (async () => {
        const STEP_TIMEOUT_MS = ${STEP_TIMEOUT_MS};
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
        const buttonByText = (root, pattern) =>
          [...root.querySelectorAll("button")].find((button) => pattern.test(button.textContent || ""));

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

        // c) 点击已绑定条目进入工作台，校验左侧栏顶部应用卡同时展示双图标与双名称且标签/名称严格对齐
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

        return {
          stage: "ok",
          boundCount: 2,
          dualIconsVerified: true,
          dualNamesVerified: true,
          railDualDisplayVerified: true,
          switchAppReturnedToBinding: true
        };
      })()
    `);
  } catch (err) {
    fail("mock binding smoke threw", err?.message || String(err));
    return;
  }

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
