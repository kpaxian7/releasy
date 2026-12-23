# Releasy Open-Source Roadmap (TODO)

> 商业与开源定位：**Apache-2.0 开源核心 + 闭源 Releasy Pro 模块（ASO 优化建议、商店截图工坊等）+ 商标保护（Open-Core）**。

---

## 已完成 · v0.1.0 开源首发基线

### 许可证、品牌与治理文档
- [x] `LICENSE` 切换为官方 **Apache-2.0** 协议全文，并新增 `NOTICE` 版权与归属说明
- [x] `package.json` 与 `package-lock.json` 统一包名 `releasy` 与 `"license": "Apache-2.0"`
- [x] 新增 `TRADEMARKS.md`：明确开源版与商业版 Releasy Pro 的边界，Fork 再分发须更换名称与图标
- [x] 新增 `CONTRIBUTING.md`（采用 DCO `Signed-off-by`）、`SECURITY.md`、`CODE_OF_CONDUCT.md`、`CHANGELOG.md`、`.editorconfig` 及 `.github/`（Issue/PR 模板 + 三平台 GitHub Actions CI）
- [x] 更新中文 `README.md`、新增完整英文 `README.en.md`，并更新 `AGENTS.md` / `CLAUDE.md`

### 历史裁剪残留清理
- [x] 全面统一命名：`window.omnistore` 改为 `window.releasy`，窗口标题、`vault.js` `SERVICE_NAME` 与临时目录前缀全部统一为 `releasy`
- [x] 移除渲染层未使用的死 IPC：`platform:get`、`accounts:set-active`、`metadata:load`、`appstore:cancel-review-submission`
- [x] 移除只写不读且按商店全局覆盖的 `metadata.json`（Google 发布改为内存直传当前应用说明，杜绝跨应用串读）
- [x] 移除开源版不存在的旧数据迁移 `migrateLegacyAccountStorage` 与未实现占位分支
- [x] 重命名 `legacy-layout.css` 为 `base-layout.css`，并在 `tsconfig.json` 中正式开启 `noUnusedParameters: true`
- [x] 移除有崩溃隐患的 `dev:web` 脚本，将 `electron` 与 `@vitejs/plugin-react` 归入 `devDependencies`

### 高风险行为与安全隐私加固
- [x] **Google Play 提交保护**：移除 30 分钟内存启发式静默撤回逻辑，`commitGoogleEdit` 默认严格采用 `ERROR_IF_IN_REVIEW`
- [x] **账号解析改为 Fail-Closed**：显式传入的绑定 `accountId` 若已失效/被删，直接抛出 `ACCOUNT_NOT_FOUND` 阻断跨账号操作，绝不静默切换至其他激活账号
- [x] **Linux 密钥环强度检查**：`vault.js` 检测并拒绝 `safeStorage` 的 `basic_text` 明文/弱混淆回退后端，要求启用 `gnome-keyring` 或 `kwallet`
- [x] **沙盒与 IPC 边界加固**：`BrowserWindow` 显式开启 `sandbox: true`；`electron/ipc/security.js` 统一校验 `event.senderFrame` 来源、捕获未处理异常，并对所有文件读取/上传 IPC 实施本机路径授权白名单拦截
- [x] **CSP 与 AI 隐私默认保护**：`img-src` 收窄至 Apple / Google 官方图标截图 CDN；原始商店报错的 AI 翻译默认关闭（支持在设置中显式开启或在报错弹窗手动点击翻译）

### 跨进程收敛、深度安全加固与自动化测试
- [x] 收敛单一语种注册表 `shared/locales.js` 与单一 Unicode 码点字段上限/安全裁剪模块 `shared/limits.js`（统一 Apple / Google 标题 30 码点上限，杜绝 UTF-16 截断孤立代理项）
- [x] 升级 `electron` 45 与 `vite` 6.4（消除全部 `npm audit` 漏洞），约束 Node `>=20.0.0 <26.0.0`（附 `.nvmrc` 锁定 LTS `22`，规避 Node 26 下 Electron 解压问题），并将 196 MB `googleapis` 单体包替换为轻量子包 `@googleapis/androidpublisher` + `@googleapis/playdeveloperreporting` + `google-auth-library`
- [x] 接入 ESLint 10（`npm run lint`）与主进程 TypeScript `checkJs: true` 类型检查（`tsconfig.main.json` / `npm run typecheck`），修复 `pollAppleBuild` 轮询作用域崩溃并清理废弃的 `publishApple`（`altool`）残留链路
- [x] **安全纵深加固**：
  - BYOK AI API Key 按服务商 Origin 隔离存储（`keysByOrigin`），且非本机回环地址强制要求 `https://`
  - 本机文件路径授权白名单独立至仅主进程写入的 `authorized-paths.json`（彻底封堵通过 `metadata:save-draft` 注入未授权路径）
  - 外部浏览器跳转严格校验 `ALLOWED_EXTERNAL_HOSTS`（仅放行 Apple / Google 官方后台与项目 GitHub 的 `https://` 链接）
  - 账号凭据导入/重绑采用内存预加密与旧凭据快照回滚（`persistAccountWithSecrets`），杜绝重绑保存异常误删既有可用凭据
  - 打包态（`app.isPackaged`）强制忽略 `VITE_DEV_SERVER_URL`，IPC 异常按 `src/electron.d.ts` 声明返回精确回退类型，凭据库解密失败明确区分 `VAULT_DECRYPT_FAILED`
- [x] **核心功能闭环与事务收敛**：
  - 实现双端移除语言的远端同步删除（ASC `DELETE` 版本/应用信息本地化 + Google Play `edits.listings.delete`，主语言受保护）
  - 步骤 01 补齐 App Store 审核联系信息与演示账号编辑卡片，并改为仅 `reviewDetailDirty` 时回写（避免旧快照覆盖团队网页端修改）
  - 步骤 04 补齐 Google Play 分阶段灰度发布比例控件（`1%–100%`）与提审前二次确认弹窗
  - App Store 提审前检查开放 `reviewSubmissions` 内的全部条目，存在其他待审内购/活动/自定义页时自动中止以防误提
  - Google Play 适配器提炼统一事务辅助函数 `withGoogleEdit()`，并在元数据、截图、AAB 与草稿全链路透传 `changesNotSentForReview` 状态提示
- [x] **分域本地持久化与崩溃草稿恢复**：按命名空间拆分为带 `schemaVersion` 的 `bindings.json`、`binding-ui.json`、`screenshot-queues.json` 与 `metadata-drafts.json`（平滑兼容旧文件读取），并补齐未同步文本改动的防抖自动保存与启动恢复
- [x] 建立通用中立的工作台扩展插槽 `src/extensions/`（`step1:extra`–`step4:extra`）并在四步工作台挂载 `<ExtensionSlot>`
- [x] 自动按系统/浏览器语言匹配默认中英界面、清理冗余 CSS 与内部注释、完整披露 `play.google.com` 公开页只读请求，并补齐 Apple / Google 适配器、安全护栏与持久化单元测试集

---

## 待办 · 品牌法务与分发构建（外部配套）

- [ ] 申请注册「Releasy」商标（中国 + 目标海外市场），注册前完成近似商标检索
- [ ] 接入 `electron-builder` 或 `Electron Forge` 桌面安装包构建流水线（`.dmg` / `.exe` / `.AppImage`）
- [ ] 配置 macOS Developer ID 代码签名与 Notarization、Windows 代码签名
- [ ] 接入 `electron-updater` 与 GitHub Releases 自动更新

---

## 待办 · v0.2+ 架构演进路线

### 1. 主进程 TypeScript 化与共享 IPC Schema
- [ ] 主进程 `electron/` 迁移至 TypeScript，建立跨进程共享的 `ipc-contract.ts`（含运行时入参校验 schema），自动推导 `preload` 与渲染层类型，消除 payload 历史别名字段
- [ ] 统一所有 IPC 返回 `Result<T, StoreError>` 结构，将错误分类前移至 adapter 层，替代渲染层基于文本正则的错误识别与 `ERROR_TEXT_RE`

### 2. `StoreProvider` 抽象与更多商店接入
- [ ] 提炼标准 `StoreProvider` 接口（`listApps / listVersions / fetchListing / pushListing / uploadArtifact / submit / capabilities`），渲染层完全按 `capabilities` 驱动，为接入华为、小米、OPPO、vivo、Mac App Store 等商店做准备

### 3. UI 无关的 `core` 编排层与 CLI
- [ ] 将多步发布编排（推元数据 → 传包 → 提审、部分失败恢复）从 React hooks 抽离到独立的 `core` 层，并在此基础上提供面向 CI/CD 的 CLI

### 4. 长任务 Job 进度流与可取消机制
- [ ] 主进程引入 Job 模型（`jobId` + `webContents.send` 进度事件 + `AbortController` 取消），为大体积 `.ipa` / `.aab` 上传和构建处理轮询提供实时进度条与中途取消能力，替代整窗阻塞遮罩

### 5. 渲染层外部 Store 与国际化包拆分
- [ ] 引入轻量外部状态库（如 Zustand）按领域拆分 slice，消除 hooks 间大对象循环传参与手写 ref 镜像，将 `loadingKey` 改为按操作维度管理
- [ ] 将 `src/i18n/dictionary.ts` 拆分为按语种独立的 JSON 语言包，进一步降低社区贡献多语言翻译的门槛
