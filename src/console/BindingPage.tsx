import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRightLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  FileKey2,
  Info,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Upload,
  X
} from "lucide-react";
import type { GoogleAccountNotice, StoreApp, StoreKind } from "../types";
import { useT, type TranslationKey } from "../i18n";
import { useBackdropDismiss } from "../components/shared/useBackdropDismiss";
import { versionStatusKey } from "./checklist";
import { bindingDisplay, bindingEnd, isAppBound, type AppBinding, type BindingEnd } from "./bindings";

/**
 * 步骤 00-A · 选择应用 / 应用绑定页（画布「应用选择与绑定 · 重设计」）。
 *
 * - 已绑定：整行点击进入工作台；两端线上状态；「···」菜单放补绑与解绑（解绑走确认弹窗）。
 * - 待绑定：商店里读到、还没绑定的应用。两端名称相同的排在同一行作为建议，
 *   必须点「绑定」才生效（不按包名自动匹配）；只在一端的应用可单独绑定或打开配对面板手动选对端。
 * - 配对面板：右侧抽屉，新建配对与补绑共用。
 * - 首次进入（还没有绑定）只显示待绑定。
 */

export interface BindingSelection {
  apple?: StoreApp;
  google?: StoreApp;
}

interface BindingPageProps {
  bindings: AppBinding[];
  apps: Record<StoreKind, StoreApp[]>;
  appListMessages: Record<StoreKind, string>;
  /** Google 已连接但读不到应用或接口不可用时的提示，null = 没有问题 */
  googleNotice: GoogleAccountNotice | null;
  /** 当前账号 label/detail，null = 该端未连接 */
  accountLabels: Record<StoreKind, { label: string; detail?: string } | null>;
  loadingStore: StoreKind | null;
  /** 补绑模式：为单端绑定补另一端（打开配对面板） */
  pairingBinding?: AppBinding | null;
  onRefreshApps: (store: StoreKind) => void;
  /** 创建绑定（默认留在本页并上移至已绑定区域） */
  onCreateBinding: (selection: BindingSelection, options?: { enter?: boolean }) => AppBinding | null | void;
  onEnterBinding: (binding: AppBinding) => void;
  onDeleteBinding: (binding: AppBinding) => void;
  onStartPairing: (binding: AppBinding) => void;
  onCancelPairing: () => void;
  onCompletePairing: (store: StoreKind, app: StoreApp, options?: { enter?: boolean }) => AppBinding | null | void;
  /** 就地连接该端账号（google=选服务账号 JSON;apple=Issuer/Key + .p8 文件）;返回错误文案或 null */
  onBindAccount: (
    store: StoreKind,
    fields?: { issuerId: string; keyId: string; p8FilePath: string }
  ) => Promise<string | null>;
  /** 打开「连接商店账号」引导页 */
  onOpenGuide: (store: StoreKind) => void;
  /** 更换 App Store 密钥：已连接时也展开连接卡片（入口在设置页的账号行） */
  replacingAppleKey: boolean;
  onCancelReplaceKey: () => void;
}

interface PendingRow {
  key: string;
  apple?: StoreApp;
  google?: StoreApp;
}

/** 配对面板固定的一端（新建=待绑定里的应用；补绑=绑定已有的那端） */
interface FixedEnd {
  store: StoreKind;
  name: string;
  identifier: string;
  iconUrl?: string;
  app?: StoreApp;
}

type Tone = "ok" | "warn" | "red" | "muted";

const STORE_TITLES: Record<StoreKind, string> = { apple: "App Store", google: "Google Play" };
const STORES: StoreKind[] = ["apple", "google"];
const IS_MAC_PLATFORM =
  typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "");

function StoreBrandIcon(props: { store: StoreKind }) {
  const gradId = useId();
  if (props.store === "apple") {
    return (
      <svg className="uc-store-brand-icon" width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#26A6FF" />
            <stop offset="100%" stopColor="#0A7AFF" />
          </linearGradient>
        </defs>
        <rect width="16" height="16" rx="4" fill={`url(#${gradId})`} />
        <path
          d="M8 3.35 4.45 9.5m7.1 0L8 3.35M3.6 10.65h8.8M4.1 11.7l-.55.95m8.35-.95.55.95"
          stroke="#ffffff"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </svg>
    );
  }
  return (
    <svg className="uc-store-brand-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.4 1.75c-.25.25-.4.65-.4 1.15v10.2c0 .5.15.9.4 1.15l5.95-6.25L2.4 1.75Z" fill="#00D2FF" />
      <path d="m10.45 5.9-6.9-4.15c.35-.15.8-.1 1.25.15l6.95 4-1.3 1Z" fill="#00F076" />
      <path d="m10.45 10.1-1.3-1.1-5.6 5.25c.45.25.9.3 1.25.15l5.65-4.3Z" fill="#FF3A44" />
      <path
        d="m13.5 7.15-1.75-1-2.6 1.85 2.6 1.85 1.75-1c.65-.38.65-1.32 0-1.7Z"
        fill="#FFC900"
      />
    </svg>
  );
}
const GOOGLE_NOTICE_TITLES: Record<GoogleAccountNotice["kind"], TranslationKey> = {
  "list-failed": "binding.googleNoticeListFailed",
  "no-apps": "binding.googleNoticeNoApps",
  publisher: "binding.googleNoticePublisher"
};

function otherStore(store: StoreKind): StoreKind {
  return store === "apple" ? "google" : "apple";
}

function normalizedName(value: string): string {
  return (value || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/** 名称相近：只用于配对面板里的排序和提示，不代选。 */
function isSimilarName(left: string, right: string): boolean {
  const a = normalizedName(left);
  const b = normalizedName(right);
  if (!a || !b) return false;
  return a.includes(b) || b.includes(a) || (a.length >= 4 && a.slice(0, 4) === b.slice(0, 4));
}

function appIdentifier(store: StoreKind, app: StoreApp): string {
  return (store === "apple" ? app.bundleId : app.packageName) || app.id;
}

function glyphOf(name: string): string {
  return (name || "?").trim().slice(0, 2).toUpperCase();
}

function selectionOf(store: StoreKind, app: StoreApp): BindingSelection {
  return store === "apple" ? { apple: app } : { google: app };
}

function pairKey(apple: StoreApp, google: StoreApp): string {
  return `${apple.id}|${google.id}`;
}

function statusTone(key: TranslationKey): Tone {
  if (key === "uc.statusLive" || key === "uc.statusRollout") return "ok";
  if (key === "uc.statusRejected") return "red";
  if (
    key === "uc.statusWaiting" ||
    key === "uc.statusInReview" ||
    key === "uc.statusNotSent" ||
    key === "uc.statusPendingRelease" ||
    key === "uc.statusHalted"
  )
    return "warn";
  return "muted";
}

function AppIcon(props: { name: string; iconUrl?: string; size?: "md" | "lg" | "dual" }) {
  const [brokenUrl, setBrokenUrl] = useState("");
  const sizeClass = props.size === "lg" ? " is-lg" : props.size === "dual" ? " is-dual" : "";
  const className = `uc-bind-icon${sizeClass}`;
  const showImg = Boolean(props.iconUrl && brokenUrl !== props.iconUrl);
  return showImg ? (
    <img
      className={className}
      src={props.iconUrl}
      alt=""
      decoding="async"
      draggable={false}
      onError={() => setBrokenUrl(props.iconUrl || "")}
    />
  ) : (
    <span className={className} aria-hidden="true">
      {glyphOf(props.name)}
    </span>
  );
}

export function StoreMicroBadge(props: { store: StoreKind; className?: string }) {
  return (
    <span
      className={`uc-bind-store-pip is-${props.store}${props.className ? ` ${props.className}` : ""}`}
      aria-hidden="true"
    >
      {props.store === "apple" ? (
        <svg viewBox="0 0 16 16" width="8.5" height="8.5" fill="currentColor">
          <path d="M11.18 8.54c-.01-1.46 1.19-2.16 1.25-2.2-.68-1-1.74-1.13-2.11-1.15-.9-.09-1.76.53-2.21.53-.46 0-1.16-.52-1.91-.5-.98.01-1.89.57-2.39 1.45-1.02 1.77-.26 4.39.73 5.83.49.7 1.06 1.49 1.82 1.46.73-.03 1.01-.47 1.89-.47.88 0 1.13.47 1.9.46.79-.01 1.28-.72 1.76-1.42.56-.81.79-1.6.8-1.64-.02-.01-1.52-.59-1.53-2.35ZM9.73 4.24c.4-.49.68-1.17.6-1.85-.58.02-1.29.39-1.71.87-.37.43-.7 1.12-.61 1.79.65.05 1.31-.33 1.72-.81Z" />
        </svg>
      ) : (
        <svg viewBox="0 0 16 16" width="8" height="8" fill="currentColor">
          <path d="M3.4 2.35c-.25.24-.4.62-.4 1.1v9.1c0 .48.15.86.4 1.1l5.22-5.65L3.4 2.35Zm6.05 4.75L4.63 2.02l6.11 3.5-1.29 1.58Zm0 1.8 1.29 1.58-6.11 3.5 4.82-5.08Zm2.12-.17 1.49.85c.59.34.59.9 0 1.24l-1.49.85-1.39-1.47 1.39-1.47Z" />
        </svg>
      )}
    </span>
  );
}

function DualAppIcon(props: {
  apple: BindingEnd;
  google: BindingEnd;
  activeStore: StoreKind | null;
  onHoverStore?: (store: StoreKind | null) => void;
}) {
  return (
    <span
      className={`uc-bind-dual-icons${props.activeStore ? " has-focus" : ""}`}
      aria-hidden="true"
    >
      <span
        className={`uc-bind-dual-tile is-apple${
          props.activeStore === "apple" ? " is-front" : props.activeStore === "google" ? " is-back" : ""
        }`}
        data-store-part="apple"
        title={`App Store · ${props.apple.name}`}
        onPointerEnter={() => props.onHoverStore?.("apple")}
        onPointerLeave={() => props.onHoverStore?.(null)}
      >
        <AppIcon name={props.apple.name} iconUrl={props.apple.iconUrl} size="dual" />
        <StoreMicroBadge store="apple" />
      </span>
      <span
        className={`uc-bind-dual-tile is-google${
          props.activeStore === "google" ? " is-front" : props.activeStore === "apple" ? " is-back" : ""
        }`}
        data-store-part="google"
        title={`Google Play · ${props.google.name}`}
        onPointerEnter={() => props.onHoverStore?.("google")}
        onPointerLeave={() => props.onHoverStore?.(null)}
      >
        <AppIcon name={props.google.name} iconUrl={props.google.iconUrl} size="dual" />
        <StoreMicroBadge store="google" />
      </span>
    </span>
  );
}

function AppLabel(props: { name: string; identifier: string; iconUrl?: string }) {
  return (
    <span className="uc-bind-app">
      <AppIcon name={props.name} iconUrl={props.iconUrl} />
      <span className="uc-bind-app-text">
        <span className="uc-bind-app-name">{props.name}</span>
        <span className="uc-bind-app-id">{props.identifier}</span>
      </span>
    </span>
  );
}

interface PendingFlipSnapshot {
  targetBindingId: string;
  mode: "create" | "complete";
  completedStore?: StoreKind;
  sourceRect: DOMRect | null;
  boundRects: Map<string, DOMRect>;
  pendingRects: Map<string, DOMRect>;
  pendingHeadTop: number | null;
}

interface BoundAppRowProps {
  binding: AppBinding;
  justBound: boolean;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onEnter: () => void;
  onStartPairing: () => void;
  onRequestUnbind: () => void;
  rowRef: (el: HTMLDivElement | null) => void;
  renderLane: (binding: AppBinding, store: StoreKind, activeStore: StoreKind | null, onHoverStore: (s: StoreKind | null) => void) => React.ReactNode;
}

function BoundAppRow(props: BoundAppRowProps) {
  const t = useT();
  const [hoveredStore, setHoveredStore] = useState<StoreKind | null>(null);
  const { binding } = props;
  const display = bindingDisplay(binding);
  const name = display.name || t("common.unnamedApp");
  const missing = STORES.find((store) => !bindingEnd(binding, store));
  const apple = binding.apple;
  const google = binding.google;
  const handleHoverStore = (store: StoreKind | null) => {
    if (!display.isDual) return;
    setHoveredStore(store);
  };

  return (
    <div
      ref={props.rowRef}
      className={`uc-bind-row${props.menuOpen ? " is-menu-open" : ""}${props.justBound ? " is-just-bound" : ""}`}
      data-binding-id={binding.id}
    >
      <button
        type="button"
        className="uc-bind-row-main"
        onClick={props.onEnter}
        onPointerLeave={() => setHoveredStore(null)}
      >
        <span className="uc-bind-app">
          <span className="uc-bind-media">
            {apple && google ? (
              <DualAppIcon
                apple={apple}
                google={google}
                activeStore={hoveredStore}
                onHoverStore={handleHoverStore}
              />
            ) : (
              <AppIcon name={name} iconUrl={display.iconUrl} size="lg" />
            )}
          </span>

          {apple && google && display.hasDistinctNames ? (
            <span className="uc-bind-app-text is-dual-names">
              <span
                className={`uc-bind-name-row${
                  hoveredStore === "apple" ? " is-active" : hoveredStore === "google" ? " is-dim" : ""
                }`}
                data-store-part="apple"
                title={`App Store · ${apple.name} (${apple.identifier})`}
                onPointerEnter={() => handleHoverStore("apple")}
                onPointerLeave={() => handleHoverStore(null)}
              >
                <span className="uc-bind-store-tag">{t("binding.storeTagApple")}</span>
                <span className="uc-bind-app-name">{apple.name}</span>
                <span className="uc-bind-app-id">{apple.identifier}</span>
              </span>
              <span
                className={`uc-bind-name-row${
                  hoveredStore === "google" ? " is-active" : hoveredStore === "apple" ? " is-dim" : ""
                }`}
                data-store-part="google"
                title={`Google Play · ${google.name} (${google.identifier})`}
                onPointerEnter={() => handleHoverStore("google")}
                onPointerLeave={() => handleHoverStore(null)}
              >
                <span className="uc-bind-store-tag">{t("binding.storeTagGoogle")}</span>
                <span className="uc-bind-app-name">{google.name}</span>
                <span className="uc-bind-app-id">{google.identifier}</span>
              </span>
            </span>
          ) : (
            <span className="uc-bind-app-text">
              <span className="uc-bind-app-name is-lg">{name}</span>
              <span className="uc-bind-app-id">
                {apple && google ? (
                  apple.identifier === google.identifier ? (
                    apple.identifier
                  ) : (
                    <>
                      <span
                        className={`uc-bind-id-part${
                          hoveredStore === "apple" ? " is-active" : hoveredStore === "google" ? " is-dim" : ""
                        }`}
                        data-store-part="apple"
                        onPointerEnter={() => handleHoverStore("apple")}
                        onPointerLeave={() => handleHoverStore(null)}
                      >
                        {apple.identifier}
                      </span>
                      {" ⇄ "}
                      <span
                        className={`uc-bind-id-part${
                          hoveredStore === "google" ? " is-active" : hoveredStore === "apple" ? " is-dim" : ""
                        }`}
                        data-store-part="google"
                        onPointerEnter={() => handleHoverStore("google")}
                        onPointerLeave={() => handleHoverStore(null)}
                      >
                        {google.identifier}
                      </span>
                    </>
                  )
                ) : (
                  apple?.identifier || google?.identifier || ""
                )}
              </span>
            </span>
          )}
        </span>
        <span className="uc-bind-lanes">
          {STORES.map((store) => props.renderLane(binding, store, hoveredStore, handleHoverStore))}
        </span>
      </button>
      <div className="uc-bind-menu-wrap">
        <button
          type="button"
          className="uc-bind-more"
          aria-label={t("binding.moreActions", { name })}
          aria-expanded={props.menuOpen}
          onClick={props.onToggleMenu}
        >
          <MoreHorizontal size={18} />
        </button>
        {props.menuOpen ? (
          <div className="uc-bind-menu">
            <button
              type="button"
              className="uc-bind-menu-item"
              onClick={() => {
                props.onCloseMenu();
                props.onEnter();
              }}
            >
              {t("binding.enter")}
            </button>
            {missing ? (
              <button
                type="button"
                className="uc-bind-menu-item"
                onClick={() => {
                  props.onCloseMenu();
                  props.onStartPairing();
                }}
              >
                {t("binding.pairOtherEnd", { store: STORE_TITLES[missing] })}
              </button>
            ) : null}
            <span className="uc-bind-menu-sep" aria-hidden="true" />
            <button
              type="button"
              className="uc-bind-menu-item is-danger"
              onClick={() => {
                props.onCloseMenu();
                props.onRequestUnbind();
              }}
            >
              {t("binding.unbindMenu")}
            </button>
          </div>
        ) : null}
      </div>
      <button
        type="button"
        className="uc-bind-enter-chev"
        tabIndex={-1}
        aria-hidden="true"
        onClick={props.onEnter}
      >
        <ChevronRight size={17} className="uc-bind-chev" />
      </button>
    </div>
  );
}

export function BindingPage(props: BindingPageProps) {
  const t = useT();
  const [search, setSearch] = useState("");
  const [boundCollapsed, setBoundCollapsed] = useState(false);
  const [pendingCollapsed, setPendingCollapsed] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  // 「不是同一个」：本次会话内不再把这两个应用排成一对
  const [dismissedPairs, setDismissedPairs] = useState<string[]>([]);
  const [menuFor, setMenuFor] = useState("");
  const [unbindTarget, setUnbindTarget] = useState<AppBinding | null>(null);
  const unbindBackdrop = useBackdropDismiss(() => setUnbindTarget(null));
  const [pairFrom, setPairFrom] = useState<{ store: StoreKind; app: StoreApp } | null>(null);
  const [appleBind, setAppleBind] = useState({ issuerId: "", keyId: "", p8FilePath: "" });
  const [p8Dragging, setP8Dragging] = useState(false);
  const autoFilledKeyIdRef = useRef("");
  const [bindBusy, setBindBusy] = useState<Record<StoreKind, boolean>>({ apple: false, google: false });
  const [bindError, setBindError] = useState<Record<StoreKind, string>>({ apple: "", google: "" });
  const [justBoundId, setJustBoundId] = useState("");
  const justBoundTimerRef = useRef<number | null>(null);
  const replaceCardRef = useRef<HTMLDivElement>(null);
  const boundSectionRef = useRef<HTMLElement | null>(null);
  const pendingHeadRef = useRef<HTMLDivElement | null>(null);
  const boundRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const pendingRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const pendingFlipRef = useRef<PendingFlipSnapshot | null>(null);

  useEffect(() => {
    return () => {
      if (justBoundTimerRef.current !== null) {
        window.clearTimeout(justBoundTimerRef.current);
      }
    };
  }, []);

  const markJustBound = (bindingId: string) => {
    if (!bindingId) return;
    setJustBoundId(bindingId);
    if (justBoundTimerRef.current !== null) {
      window.clearTimeout(justBoundTimerRef.current);
    }
    justBoundTimerRef.current = window.setTimeout(() => {
      setJustBoundId((current) => (current === bindingId ? "" : current));
      justBoundTimerRef.current = null;
    }, 1800);
  };

  // 从设置页跳来时沿用了那边的滚动位置,卡片可能在视口外;取消/收起更换密钥时清理已选密钥路径与报错
  useEffect(() => {
    if (props.replacingAppleKey) {
      replaceCardRef.current?.scrollIntoView({ block: "center" });
    } else {
      autoFilledKeyIdRef.current = "";
      setAppleBind((current) =>
        current.p8FilePath || current.keyId ? { ...current, keyId: "", p8FilePath: "" } : current
      );
      setBindError((current) => (current.apple ? { ...current, apple: "" } : current));
    }
  }, [props.replacingAppleKey]);

  const connected = {
    apple: Boolean(props.accountLabels.apple),
    google: Boolean(props.accountLabels.google)
  };
  const firstRun = props.bindings.length === 0;
  const keyword = search.trim().toLowerCase();
  const matches = (...values: (string | undefined)[]) =>
    !keyword || values.some((value) => (value || "").toLowerCase().includes(keyword));

  const unbound = useMemo(
    () => ({
      apple: props.apps.apple.filter((app) => !isAppBound(props.bindings, "apple", app.id)),
      google: props.apps.google.filter((app) => !isAppBound(props.bindings, "google", app.id))
    }),
    [props.apps, props.bindings]
  );

  // 待绑定：两端名称相同的排成一行（建议），其余按端单列
  const pendingRows = useMemo(() => {
    const usedGoogle = new Set<string>();
    const pairs: PendingRow[] = [];
    const appleOnly: PendingRow[] = [];
    unbound.apple.forEach((apple) => {
      const name = normalizedName(apple.name);
      const google = name
        ? unbound.google.find(
            (candidate) =>
              !usedGoogle.has(candidate.id) &&
              normalizedName(candidate.name) === name &&
              !dismissedPairs.includes(pairKey(apple, candidate))
          )
        : undefined;
      if (google) {
        usedGoogle.add(google.id);
        pairs.push({ key: pairKey(apple, google), apple, google });
      } else {
        appleOnly.push({ key: `apple:${apple.id}`, apple });
      }
    });
    const googleOnly = unbound.google
      .filter((google) => !usedGoogle.has(google.id))
      .map((google): PendingRow => ({ key: `google:${google.id}`, google }));
    return [...pairs, ...appleOnly, ...googleOnly];
  }, [unbound, dismissedPairs]);

  const visiblePending = pendingRows.filter((row) =>
    matches(
      row.apple?.name,
      row.apple ? appIdentifier("apple", row.apple) : "",
      row.google?.name,
      row.google ? appIdentifier("google", row.google) : ""
    )
  );
  const visibleBound = props.bindings.filter((binding) =>
    matches(
      bindingDisplay(binding).name,
      binding.apple?.name,
      binding.apple?.identifier,
      binding.google?.identifier,
      binding.google?.name
    )
  );

  const findPendingRowElForApps = (appleId?: string, googleId?: string): HTMLDivElement | null => {
    const matched = pendingRows.find(
      (row) => (appleId && row.apple?.id === appleId) || (googleId && row.google?.id === googleId)
    );
    return (matched && pendingRowRefs.current.get(matched.key)) || null;
  };

  const captureFlipSnapshot = (sourceEl: HTMLElement | null) => {
    const sourceRect = sourceEl ? sourceEl.getBoundingClientRect() : null;
    const boundRects = new Map<string, DOMRect>();
    boundRowRefs.current.forEach((el, key) => {
      boundRects.set(key, el.getBoundingClientRect());
    });
    const pendingRects = new Map<string, DOMRect>();
    pendingRowRefs.current.forEach((el, key) => {
      pendingRects.set(key, el.getBoundingClientRect());
    });
    const pendingHeadTop = pendingHeadRef.current ? pendingHeadRef.current.getBoundingClientRect().top : null;
    return { sourceRect, boundRects, pendingRects, pendingHeadTop };
  };

  const createBindingWithMotion = (selection: BindingSelection, explicitSourceEl?: HTMLElement | null) => {
    const sourceEl = explicitSourceEl ?? findPendingRowElForApps(selection.apple?.id, selection.google?.id);
    const snapshot = captureFlipSnapshot(sourceEl);
    const created = props.onCreateBinding(selection, { enter: false });
    if (created?.id) {
      pendingFlipRef.current = {
        targetBindingId: created.id,
        mode: "create",
        ...snapshot
      };
      markJustBound(created.id);
    }
  };

  const completePairingWithMotion = (store: StoreKind, app: StoreApp) => {
    const sourceEl = findPendingRowElForApps(
      store === "apple" ? app.id : undefined,
      store === "google" ? app.id : undefined
    );
    const snapshot = captureFlipSnapshot(sourceEl);
    const targetFallbackId = props.pairingBinding?.id || "";
    const updated = props.onCompletePairing(store, app, { enter: false });
    const targetId = updated?.id || targetFallbackId;
    if (targetId) {
      pendingFlipRef.current = {
        targetBindingId: targetId,
        mode: "complete",
        completedStore: store,
        ...snapshot
      };
      markJustBound(targetId);
    }
  };

  useLayoutEffect(() => {
    const flip = pendingFlipRef.current;
    if (!flip) return;
    pendingFlipRef.current = null;

    const targetEl = boundRowRefs.current.get(flip.targetBindingId);
    if (!targetEl) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const destRect = targetEl.getBoundingClientRect();
    if (destRect.top < 64) {
      const nextScrollY = Math.max(0, window.scrollY + destRect.top - 108);
      window.scrollTo({ top: nextScrollY, behavior: reducedMotion ? "auto" : "smooth" });
    }

    if (reducedMotion || typeof targetEl.animate !== "function") return;

    // 1) 首次出现「已绑定」分区时让分区标题轻盈渐显，同时让「待绑定」标题与各行按各自真实位移平滑过渡
    if (flip.boundRects.size === 0) {
      const boundHead = boundSectionRef.current?.querySelector(".uc-bind-section-head");
      if (boundHead && typeof (boundHead as HTMLElement).animate === "function") {
        (boundHead as HTMLElement).animate(
          [
            { opacity: 0, transform: "translate3d(0, -8px, 0)" },
            { opacity: 1, transform: "translate3d(0, 0, 0)" }
          ],
          { duration: 280, easing: "cubic-bezier(0.16, 1, 0.3, 1)" }
        );
      }
    }
    if (flip.pendingHeadTop !== null && pendingHeadRef.current && typeof pendingHeadRef.current.animate === "function") {
      const nextHeadTop = pendingHeadRef.current.getBoundingClientRect().top;
      const headDeltaY = flip.pendingHeadTop - nextHeadTop;
      if (Math.abs(headDeltaY) > 1.5 && Math.abs(headDeltaY) < 600) {
        pendingHeadRef.current.animate(
          [
            { transform: `translate3d(0, ${headDeltaY}px, 0)` },
            { transform: "translate3d(0, 0, 0)" }
          ],
          { duration: 380, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
        );
      }
    }
    pendingRowRefs.current.forEach((el, key) => {
      const prev = flip.pendingRects.get(key);
      if (!prev || typeof el.animate !== "function") return;
      const next = el.getBoundingClientRect();
      const deltaY = prev.top - next.top;
      if (Math.abs(deltaY) > 1.5 && Math.abs(deltaY) < 600) {
        el.animate(
          [
            { transform: `translate3d(0, ${deltaY}px, 0)` },
            { transform: "translate3d(0, 0, 0)" }
          ],
          { duration: 380, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
        );
      }
    });

    // 2) 目标已绑定行从下方「待绑定」原位置平滑向上飞入「已绑定」槽位
    const rawDy = flip.sourceRect ? flip.sourceRect.top - destRect.top : 96;
    const dy = Math.max(40, Math.min(rawDy, Math.max(240, window.innerHeight * 0.78)));
    const rawDx = flip.sourceRect ? flip.sourceRect.left - destRect.left : 0;
    const dx = Math.max(-36, Math.min(36, rawDx));

    if (flip.mode === "create") {
      targetEl.style.zIndex = "25";
      const anim = targetEl.animate(
        [
          {
            transform: `translate3d(${dx}px, ${dy}px, 0) scale(0.975)`,
            opacity: 0.9,
            boxShadow:
              "0 18px 38px -10px rgb(0 0 0 / 0.24), 0 0 0 1.5px color-mix(in oklab, var(--success) 75%, transparent)"
          },
          {
            offset: 0.72,
            transform: "translate3d(0, -3px, 0) scale(1.008)",
            opacity: 1,
            boxShadow:
              "0 10px 24px -8px rgb(0 0 0 / 0.14), 0 0 0 1.5px color-mix(in oklab, var(--success) 65%, transparent)"
          },
          {
            transform: "translate3d(0, 0, 0) scale(1)",
            opacity: 1,
            boxShadow: "0 0 0 0 transparent"
          }
        ],
        { duration: 520, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
      );
      const clearZ = () => {
        targetEl.style.zIndex = "";
      };
      anim.onfinish = clearZ;
      anim.oncancel = clearZ;
    } else if (flip.mode === "complete" && flip.completedStore) {
      const incomingNodes = targetEl.querySelectorAll<HTMLElement>(
        `[data-store-part="${flip.completedStore}"]`
      );
      const partDy = Math.max(28, Math.min(dy * 0.45, 160));
      incomingNodes.forEach((node) => {
        node.animate?.(
          [
            { opacity: 0, transform: `translate3d(0, ${partDy}px, 0) scale(0.92)` },
            { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" }
          ],
          { duration: 460, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
        );
      });
      targetEl.animate(
        [
          { transform: "scale(0.992)" },
          { offset: 0.5, transform: "scale(1.008)" },
          { transform: "scale(1)" }
        ],
        { duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
      );
    }
  }, [props.bindings]);

  const refreshing = props.loadingStore !== null;
  const refreshAll = () => {
    STORES.forEach((store) => {
      if (connected[store]) props.onRefreshApps(store);
    });
  };

  const applyAppleP8Path = (filePath: string) => {
    const trimmed = filePath.trim();
    if (!trimmed) return;
    const baseName = trimmed.split(/[\\/]/).pop() || "";
    if (!baseName.toLowerCase().endsWith(".p8")) {
      setBindError((current) => ({ ...current, apple: t("setup.p8InvalidExt") }));
      return;
    }
    setBindError((current) => (current.apple ? { ...current, apple: "" } : current));
    const match = /^AuthKey_([A-Za-z0-9]{6,20})\.p8$/i.exec(baseName);
    const extractedKeyId = match ? match[1].toUpperCase() : "";
    setAppleBind((current) => {
      const shouldAutoFillKeyId =
        Boolean(extractedKeyId) &&
        (!current.keyId.trim() || current.keyId.trim() === autoFilledKeyIdRef.current);
      if (shouldAutoFillKeyId) {
        autoFilledKeyIdRef.current = extractedKeyId;
      }
      return {
        ...current,
        p8FilePath: trimmed,
        keyId: shouldAutoFillKeyId ? extractedKeyId : current.keyId
      };
    });
  };

  const handlePickAppleP8 = async () => {
    if (bindBusy.apple) return;
    const selected = await window.releasy?.selectFile({
      title: t("dialog.pickAppleP8"),
      filters: [{ name: "Private Key (.p8)", extensions: ["p8"] }]
    });
    if (selected) applyAppleP8Path(selected);
  };

  const handleClearAppleP8 = () => {
    if (bindBusy.apple) return;
    setAppleBind((current) => {
      const clearAutoKey = Boolean(autoFilledKeyIdRef.current) && current.keyId.trim() === autoFilledKeyIdRef.current;
      if (clearAutoKey) autoFilledKeyIdRef.current = "";
      return {
        ...current,
        p8FilePath: "",
        keyId: clearAutoKey ? "" : current.keyId
      };
    });
  };

  const handleDropAppleP8 = (file: File | undefined) => {
    setP8Dragging(false);
    if (bindBusy.apple || !file) return;
    if (!(file.name || "").toLowerCase().endsWith(".p8")) {
      setBindError((current) => ({ ...current, apple: t("setup.p8InvalidExt") }));
      return;
    }
    const resolved = window.releasy?.getPathForFile?.(file) || "";
    if (resolved) applyAppleP8Path(resolved);
  };

  const handleBindAccount = async (store: StoreKind) => {
    setBindBusy((current) => ({ ...current, [store]: true }));
    setBindError((current) => ({ ...current, [store]: "" }));
    try {
      const error = await props.onBindAccount(store, store === "apple" ? appleBind : undefined);
      if (error) {
        setBindError((current) => ({ ...current, [store]: error }));
      } else if (store === "apple") {
        autoFilledKeyIdRef.current = "";
        setAppleBind((current) => ({ ...current, keyId: "", p8FilePath: "" }));
      }
    } finally {
      setBindBusy((current) => ({ ...current, [store]: false }));
    }
  };

  // 配对面板：补绑模式优先（来自侧栏或行菜单）
  const pairing = props.pairingBinding ?? null;
  const pairingFixed: FixedEnd | null = (() => {
    if (!pairing) return null;
    const store: StoreKind = pairing.apple ? "apple" : "google";
    const end = bindingEnd(pairing, store);
    if (!end) return null;
    return { store, name: end.name, identifier: end.identifier, iconUrl: end.iconUrl };
  })();
  const newFixed: FixedEnd | null = pairFrom
    ? {
        store: pairFrom.store,
        name: pairFrom.app.name,
        identifier: appIdentifier(pairFrom.store, pairFrom.app),
        iconUrl: pairFrom.app.appIconUrl,
        app: pairFrom.app
      }
    : null;
  const drawerFixed = pairingFixed || newFixed;

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, []);

  // 全局 Escape 关闭弹窗/抽屉/行菜单，不依赖内部元素当前是否聚焦
  useEffect(() => {
    if (!unbindTarget && !drawerFixed && !menuFor) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (unbindTarget) setUnbindTarget(null);
      else if (drawerFixed) {
        if (pairing) props.onCancelPairing();
        else setPairFrom(null);
      } else if (menuFor) setMenuFor("");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [unbindTarget, drawerFixed, pairing, menuFor, props.onCancelPairing]);

  const lane = (
    binding: AppBinding,
    store: StoreKind,
    activeStore: StoreKind | null = null,
    onHoverStore?: (next: StoreKind | null) => void
  ) => {
    const end = bindingEnd(binding, store);
    const status = end ? binding.endStatus?.[store] : undefined;
    let value;
    if (!end) {
      value = <span className="uc-bind-lane-muted">{t("binding.notBound")}</span>;
    } else if (status) {
      const key = versionStatusKey(status.state);
      const tone = statusTone(key);
      value = (
        <>
          <span className="uc-bind-lane-ver">v{status.version}</span>
          <span className={`uc-bind-status-pill is-${tone}`}>
            <span className={`uc-bind-dot is-${tone}`} aria-hidden="true" />
            <span className={`uc-bind-lane-state is-${tone}`}>{t(key)}</span>
          </span>
        </>
      );
    } else {
      value = <span className="uc-bind-lane-muted">—</span>;
    }
    const focusClass =
      activeStore === store ? " is-active" : activeStore && activeStore !== store ? " is-dim" : "";
    return (
      <span
        className={`uc-bind-lane${focusClass}`}
        key={store}
        data-store-part={store}
        onPointerEnter={end && onHoverStore ? () => onHoverStore(store) : undefined}
        onPointerLeave={end && onHoverStore ? () => onHoverStore(null) : undefined}
      >
        <span className="uc-bind-lane-store">
          <StoreBrandIcon store={store} />
          <span>{STORE_TITLES[store]}</span>
        </span>
        <span className="uc-bind-lane-value">{value}</span>
      </span>
    );
  };

  const p8FileName = appleBind.p8FilePath.split(/[\\/]/).pop() || "";
  const p8LooksIndividual = /^ApiKey_/i.test(p8FileName);

  const renderConnect = (store: StoreKind, replacing = false) => (
    <div className="uc-bind-connect-group" key={store}>
      <div className="uc-bind-connect-outer-head">
        <h3 className="uc-bind-connect-heading">
          {replacing ? t("binding.replaceKeyTitle") : STORE_TITLES[store]}
        </h3>
        {replacing ? <span className="uc-bind-connect-hint">{t("binding.replaceKeyHint")}</span> : null}
        <button type="button" className="uc-bind-text-button" onClick={() => props.onOpenGuide(store)}>
          <BookOpen size={14} />
          {t("binding.viewGuide")}
        </button>
      </div>
      <div className="uc-bind-connect">
        {store === "google" ? (
          <div className="uc-bind-connect-body">
            <p className="uc-bind-connect-note">{t("binding.connectGoogleNote")}</p>
            <button
              type="button"
              className="uc-primary-button"
              disabled={bindBusy.google}
              onClick={() => void handleBindAccount("google")}
            >
              {bindBusy.google ? t("setup.bindingGoogle") : t("setup.serviceAccountJson")}
            </button>
          </div>
        ) : (
          <div className="uc-bind-connect-body">
            {replacing ? <p className="uc-bind-connect-note">{t("binding.replaceKeyOtherTeam")}</p> : null}
            <p className="uc-bind-connect-note">{t("binding.connectAppleNote")}</p>
            <div className="uc-bind-connect-fields">
              <label className="uc-bind-field">
                <span>{t("setup.issuerId")}</span>
                <input
                  className="uc-bind-input"
                  value={appleBind.issuerId}
                  placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                  onChange={(event) => setAppleBind((current) => ({ ...current, issuerId: event.target.value }))}
                />
              </label>
              <label className="uc-bind-field">
                <span>{t("setup.keyId")}</span>
                <input
                  className="uc-bind-input"
                  value={appleBind.keyId}
                  placeholder="ABC123DEFG"
                  onChange={(event) => setAppleBind((current) => ({ ...current, keyId: event.target.value }))}
                />
              </label>
            </div>
            <div className="uc-bind-field">
              <span id="uc-apple-p8-label">{t("setup.p8FileLabel")}</span>
              {p8FileName ? (
                <div
                  className={`uc-bind-file-picker is-filled${p8Dragging ? " is-dragging" : ""}`}
                  aria-labelledby="uc-apple-p8-label"
                  onDragEnter={(event) => {
                    event.preventDefault();
                    if (!bindBusy.apple) setP8Dragging(true);
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    if (!bindBusy.apple && !p8Dragging) setP8Dragging(true);
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                      setP8Dragging(false);
                    }
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    handleDropAppleP8(event.dataTransfer.files?.[0]);
                  }}
                >
                  <FileKey2 size={15} className="uc-bind-file-icon is-ok" aria-hidden="true" />
                  <span className="uc-bind-file-name">{p8FileName}</span>
                  <div className="uc-bind-file-actions">
                    <button
                      type="button"
                      className="uc-ghost-button uc-bind-file-change"
                      disabled={bindBusy.apple}
                      onClick={() => void handlePickAppleP8()}
                    >
                      {t("setup.replaceFile")}
                    </button>
                    <button
                      type="button"
                      className="uc-bind-file-clear"
                      disabled={bindBusy.apple}
                      aria-label={t("setup.clearFile")}
                      title={t("setup.clearFile")}
                      onClick={handleClearAppleP8}
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  className={`uc-bind-file-picker${p8Dragging ? " is-dragging" : ""}`}
                  role="button"
                  tabIndex={bindBusy.apple ? -1 : 0}
                  aria-labelledby="uc-apple-p8-label"
                  aria-disabled={bindBusy.apple}
                  onClick={bindBusy.apple ? undefined : () => void handlePickAppleP8()}
                  onKeyDown={(event) => {
                    if (bindBusy.apple || event.target !== event.currentTarget) return;
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      void handlePickAppleP8();
                    }
                  }}
                  onDragEnter={(event) => {
                    event.preventDefault();
                    if (!bindBusy.apple) setP8Dragging(true);
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    if (!bindBusy.apple && !p8Dragging) setP8Dragging(true);
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                      setP8Dragging(false);
                    }
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    handleDropAppleP8(event.dataTransfer.files?.[0]);
                  }}
                >
                  <Upload size={15} className="uc-bind-file-icon" aria-hidden="true" />
                  <span className="uc-bind-file-placeholder">{t("setup.pickP8File")}</span>
                  <span className="uc-bind-file-browse">{t("setup.browseFile")}</span>
                </div>
              )}
              {p8LooksIndividual ? <p className="uc-bind-file-warn">{t("setup.p8IndividualKeyWarn")}</p> : null}
            </div>
            <div className="uc-bind-connect-actions">
              <button
                type="button"
                className="uc-primary-button"
                disabled={
                  bindBusy.apple ||
                  !appleBind.issuerId.trim() ||
                  !appleBind.keyId.trim() ||
                  !appleBind.p8FilePath.trim()
                }
                onClick={() => void handleBindAccount("apple")}
              >
                {bindBusy.apple
                  ? t("setup.bindingApple")
                  : replacing
                    ? t("binding.replaceKeySubmit")
                    : t("setup.bindApple")}
              </button>
              {replacing ? (
                <button
                  type="button"
                  className="uc-ghost-button"
                  disabled={bindBusy.apple}
                  onClick={() => {
                    autoFilledKeyIdRef.current = "";
                    setAppleBind((current) => ({ ...current, keyId: "", p8FilePath: "" }));
                    setBindError((current) => ({ ...current, apple: "" }));
                    props.onCancelReplaceKey();
                  }}
                >
                  {t("common.cancel")}
                </button>
              ) : null}
            </div>
          </div>
        )}
        {bindError[store] ? <p className="uc-bind-error">{bindError[store]}</p> : null}
      </div>
    </div>
  );

  // 连接卡片在账号连接后就消失了:凭据已保存但有问题时,原因和下一步放在这张卡片上
  const renderGoogleNotice = (notice: GoogleAccountNotice) => (
    <div className="uc-bind-connect uc-bind-notice" role="status">
      <div className="uc-bind-connect-head">
        <span className="uc-bind-connect-title uc-bind-notice-title">
          <span className="uc-bind-dot is-warn" aria-hidden="true" />
          {t(GOOGLE_NOTICE_TITLES[notice.kind])}
        </span>
        <span className="uc-bind-connect-hint">{props.accountLabels.google?.label}</span>
        <button type="button" className="uc-bind-text-button" onClick={() => props.onOpenGuide("google")}>
          <BookOpen size={14} />
          {t("binding.viewGuide")}
        </button>
      </div>
      <div className="uc-bind-connect-body">
        {notice.messages.map((message) => (
          <p className="uc-bind-connect-note" key={message}>
            {message}
          </p>
        ))}
        <div className="uc-bind-notice-actions">
          <button
            type="button"
            className="uc-ghost-button"
            disabled={refreshing}
            onClick={() => props.onRefreshApps("google")}
          >
            <RefreshCw size={14} className={props.loadingStore === "google" ? "spin" : ""} />
            {t("binding.refreshStores")}
          </button>
          <button
            type="button"
            className="uc-bind-text-button"
            disabled={bindBusy.google}
            onClick={() => void handleBindAccount("google")}
          >
            {bindBusy.google ? t("setup.bindingGoogle") : t("binding.googleNoticeReimport")}
          </button>
        </div>
      </div>
      {bindError.google ? <p className="uc-bind-error">{bindError.google}</p> : null}
    </div>
  );

  const renderPendingCell = (row: PendingRow, store: StoreKind) => {
    const app = row[store];
    if (app) return <AppLabel name={app.name} identifier={appIdentifier(store, app)} iconUrl={app.appIconUrl} />;
    const from = otherStore(store);
    const fromApp = row[from];
    if (!connected[store] || !fromApp) {
      return <span className="uc-bind-slot is-off">{t("binding.slotNeedsAccount", { store: STORE_TITLES[store] })}</span>;
    }
    return (
      <button type="button" className="uc-bind-slot" onClick={() => setPairFrom({ store: from, app: fromApp })}>
        <Plus size={15} />
        {t("binding.slotPick", { store: STORE_TITLES[store] })}
      </button>
    );
  };

  const anyAccount = connected.apple || connected.google;

  return (
    <div className="uc-page uc-bind-page">
      <div className="uc-bind-wrap">
        <div className="uc-home-brand-hero">
          <div className="uc-home-wordmark brand-wordmark">Releasy</div>
          <p className="uc-home-tagline">{t("binding.brandTagline")}</p>
        </div>

        <header className="uc-bind-head">
          <div className="uc-bind-head-text">
            <h1>{t("binding.title")}</h1>
          </div>
          <div className="uc-bind-tools">
            <label className="uc-bind-search">
              <Search size={16} aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="search"
                value={search}
                aria-label={t("binding.searchLabel")}
                placeholder={t("binding.searchPlaceholder")}
                onChange={(event) => setSearch(event.target.value)}
              />
              <kbd className="uc-bind-kbd" aria-hidden="true">
                {IS_MAC_PLATFORM ? "⌘K" : "Ctrl K"}
              </kbd>
            </label>
            <button type="button" className="uc-ghost-button" disabled={!anyAccount || refreshing} onClick={refreshAll}>
              <RefreshCw size={14} className={refreshing ? "spin" : ""} />
              {t("binding.refreshStores")}
            </button>
          </div>
        </header>

        {props.replacingAppleKey && connected.apple ? (
          <div ref={replaceCardRef}>{renderConnect("apple", true)}</div>
        ) : null}

        {!firstRun ? (
          <section ref={boundSectionRef} className="uc-bind-section" aria-labelledby="uc-bind-bound-title">
            <div className="uc-bind-section-head">
              <button
                type="button"
                className="uc-bind-section-toggle"
                aria-expanded={!boundCollapsed}
                onClick={() => setBoundCollapsed((prev) => !prev)}
              >
                <h2 id="uc-bind-bound-title">{t("binding.boundTitle")}</h2>
                <span className="uc-bind-count">{props.bindings.length}</span>
                <ChevronDown
                  size={15}
                  className={`uc-bind-collapse-icon${boundCollapsed ? " is-collapsed" : ""}`}
                  aria-hidden="true"
                />
              </button>
            </div>
            {!boundCollapsed ? (
              <div
                className={`uc-bind-table${
                  visibleBound.some((item) => Boolean(item.apple && item.google)) ? " has-dual" : ""
                }`}
              >
                {visibleBound.length === 0 ? <p className="uc-bind-none">{t("binding.noMatch")}</p> : null}
                {visibleBound.map((binding) => (
                  <BoundAppRow
                    key={binding.id}
                    binding={binding}
                    justBound={justBoundId === binding.id}
                    menuOpen={menuFor === binding.id}
                    onToggleMenu={() => setMenuFor(menuFor === binding.id ? "" : binding.id)}
                    onCloseMenu={() => setMenuFor("")}
                    onEnter={() => props.onEnterBinding(binding)}
                    onStartPairing={() => props.onStartPairing(binding)}
                    onRequestUnbind={() => setUnbindTarget(binding)}
                    rowRef={(el) => {
                      if (el) boundRowRefs.current.set(binding.id, el);
                      else boundRowRefs.current.delete(binding.id);
                    }}
                    renderLane={lane}
                  />
                ))}
              </div>
            ) : null}
          </section>
        ) : null}

        <section className="uc-bind-section" aria-labelledby="uc-bind-pending-title">
          <div ref={pendingHeadRef} className="uc-bind-pending-intro">
            <div className="uc-bind-section-head">
              <button
                type="button"
                className="uc-bind-section-toggle"
                aria-expanded={!pendingCollapsed}
                onClick={() => setPendingCollapsed((prev) => !prev)}
              >
                <h2 id="uc-bind-pending-title">{t("binding.pendingTitle")}</h2>
                {pendingRows.length > 0 ? <span className="uc-bind-count">{pendingRows.length}</span> : null}
                <ChevronDown
                  size={15}
                  className={`uc-bind-collapse-icon${pendingCollapsed ? " is-collapsed" : ""}`}
                  aria-hidden="true"
                />
              </button>
              <span
                className="uc-info-tip uc-bind-info-tip"
                tabIndex={0}
                role="note"
                aria-label={t("binding.pendingTooltip")}
                data-tip={t("binding.pendingTooltip")}
              >
                <Info size={14} />
              </span>
            </div>
          </div>

          {!pendingCollapsed ? (
            <>
              {connected.google && props.googleNotice ? renderGoogleNotice(props.googleNotice) : null}

              {STORES.filter((store) => !connected[store]).map((store) => renderConnect(store))}

              {anyAccount ? (
                <div className="uc-bind-table">
                  <div className="uc-bind-grid uc-bind-grid-head" aria-hidden="true">
                    <span className="uc-bind-col-store">
                      <StoreBrandIcon store="apple" />
                      <span>App Store</span>
                    </span>
                    <span />
                    <span className="uc-bind-col-store">
                      <StoreBrandIcon store="google" />
                      <span>Google Play</span>
                    </span>
                    <span />
                  </div>
                  {visiblePending.length === 0 ? (
                    <p className="uc-bind-none">
                      {keyword
                        ? t("binding.noMatch")
                        : props.apps.apple.length + props.apps.google.length === 0
                          ? t("binding.emptyList")
                          : t("binding.allBound")}
                    </p>
                  ) : null}
                  {visiblePending.map((row) => {
                    const isPair = Boolean(row.apple && row.google);
                    const single: StoreKind | null = isPair ? null : row.apple ? "apple" : "google";
                    return (
                      <div
                        ref={(el) => {
                          if (el) pendingRowRefs.current.set(row.key, el);
                          else pendingRowRefs.current.delete(row.key);
                        }}
                        className="uc-bind-grid uc-bind-prow"
                        key={row.key}
                      >
                        {renderPendingCell(row, "apple")}
                        <ArrowRightLeft size={17} className="uc-bind-swap" aria-hidden="true" />
                        {renderPendingCell(row, "google")}
                        <span className="uc-bind-actions">
                          {isPair && row.apple && row.google ? (
                            <>
                              <button
                                type="button"
                                className="uc-bind-text-button"
                                onClick={() => setDismissedPairs((current) => [...current, row.key])}
                              >
                                {t("binding.notSame")}
                              </button>
                              <button
                                type="button"
                                className="uc-primary-button"
                                onClick={() =>
                                  createBindingWithMotion(
                                    { apple: row.apple, google: row.google },
                                    pendingRowRefs.current.get(row.key)
                                  )
                                }
                              >
                                {t("binding.bindPair")}
                              </button>
                            </>
                          ) : single ? (
                            <button
                              type="button"
                              className="uc-ghost-button"
                              onClick={() => {
                                const app = row[single];
                                if (app) {
                                  createBindingWithMotion(
                                    selectionOf(single, app),
                                    pendingRowRefs.current.get(row.key)
                                  );
                                }
                              }}
                            >
                              {t("binding.bindOnly", { store: STORE_TITLES[single] })}
                            </button>
                          ) : null}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {anyAccount &&
              STORES.some(
                (store) =>
                  connected[store] && props.apps[store].length === 0 && !(store === "google" && props.googleNotice)
              ) ? (
                <div className="uc-bind-foot">
                  {STORES.filter(
                    (store) =>
                      connected[store] && props.apps[store].length === 0 && !(store === "google" && props.googleNotice)
                  ).map((store) => (
                    <p key={store}>
                      {STORE_TITLES[store]} · {props.appListMessages[store] || t("binding.emptyList")}
                    </p>
                  ))}
                </div>
              ) : null}
            </>
          ) : null}
        </section>
      </div>

      {menuFor ? <div className="uc-bind-menu-scrim" aria-hidden="true" onClick={() => setMenuFor("")} /> : null}

      {drawerFixed ? (
        <PairDrawer
          key={pairing ? `pair:${pairing.id}` : `new:${drawerFixed.store}:${drawerFixed.app?.id}`}
          mode={pairing ? "complete" : "new"}
          fixed={drawerFixed}
          candidates={unbound[otherStore(drawerFixed.store)]}
          totalOther={props.apps[otherStore(drawerFixed.store)].length}
          otherConnected={connected[otherStore(drawerFixed.store)]}
          pairedWith={(app) => {
            const row = pendingRows.find(
              (item) => item.apple && item.google && item[otherStore(drawerFixed.store)]?.id === app.id
            );
            return row ? row[drawerFixed.store]?.name : undefined;
          }}
          onClose={() => (pairing ? props.onCancelPairing() : setPairFrom(null))}
          onBindSingle={() => {
            if (!drawerFixed.app) return;
            const fixedSelection = selectionOf(drawerFixed.store, drawerFixed.app);
            setPairFrom(null);
            createBindingWithMotion(fixedSelection);
          }}
          onConfirm={(app) => {
            const other = otherStore(drawerFixed.store);
            if (pairing) {
              completePairingWithMotion(other, app);
              return;
            }
            if (!drawerFixed.app) return;
            const combinedSelection = {
              ...selectionOf(drawerFixed.store, drawerFixed.app),
              ...selectionOf(other, app)
            };
            setPairFrom(null);
            createBindingWithMotion(combinedSelection);
          }}
        />
      ) : null}

      {unbindTarget ? (
        <div className="uc-scrim" {...unbindBackdrop}>
          <section
            className="uc-bind-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="uc-bind-unbind-title"
            onKeyDown={(event) => {
              if (event.key === "Escape") setUnbindTarget(null);
            }}
          >
            <h2 id="uc-bind-unbind-title">
              {t("binding.unbindTitle", { name: bindingDisplay(unbindTarget).name || t("common.unnamedApp") })}
            </h2>
            <p>{t("binding.unbindBody")}</p>
            <p className="uc-bind-dialog-dim">{t("binding.unbindKeep")}</p>
            <div className="uc-bind-dialog-ids">
              {STORES.map((store) => {
                const end = bindingEnd(unbindTarget, store);
                return end ? (
                  <span key={store}>
                    {STORE_TITLES[store]} · {end.identifier}
                  </span>
                ) : null;
              })}
            </div>
            <div className="uc-bind-dialog-actions">
              <button type="button" className="uc-ghost-button" autoFocus onClick={() => setUnbindTarget(null)}>
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className="uc-bind-danger"
                onClick={() => {
                  const target = unbindTarget;
                  setUnbindTarget(null);
                  props.onDeleteBinding(target);
                }}
              >
                {t("binding.unbind")}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}

interface PairDrawerProps {
  mode: "new" | "complete";
  fixed: FixedEnd;
  candidates: StoreApp[];
  totalOther: number;
  otherConnected: boolean;
  /** 该候选已和固定端所在商店的哪个应用排成建议对（返回对方名称） */
  pairedWith: (app: StoreApp) => string | undefined;
  onClose: () => void;
  onBindSingle: () => void;
  onConfirm: (app: StoreApp) => void;
}

function PairDrawer(props: PairDrawerProps) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<StoreApp | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const backdrop = useBackdropDismiss(props.onClose);
  const other = otherStore(props.fixed.store);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  const keyword = query.trim().toLowerCase();
  const list = props.candidates
    .filter(
      (app) =>
        !keyword ||
        app.name.toLowerCase().includes(keyword) ||
        appIdentifier(other, app).toLowerCase().includes(keyword)
    )
    .map((app) => ({ app, similar: isSimilarName(app.name, props.fixed.name) }))
    .sort((a, b) => Number(b.similar) - Number(a.similar));
  const hidden = props.totalOther - props.candidates.length;

  return (
    <div className="uc-scrim uc-bind-drawer-scrim" {...backdrop}>
      <section
        className="uc-bind-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="uc-bind-drawer-title"
        onKeyDown={(event) => {
          if (event.key === "Escape") props.onClose();
        }}
      >
        <header className="uc-bind-drawer-head">
          <div>
            <span className="uc-bind-drawer-eyebrow">
              {props.mode === "complete" ? t("binding.drawerEyebrowComplete") : t("binding.drawerEyebrow")}
            </span>
            <h2 id="uc-bind-drawer-title">
              {t("binding.drawerTitle", { name: props.fixed.name, store: STORE_TITLES[other] })}
            </h2>
          </div>
          <button type="button" className="uc-bind-more" aria-label={t("common.close")} onClick={props.onClose}>
            <X size={18} />
          </button>
        </header>

        <div className="uc-bind-drawer-body">
          <div className="uc-bind-preview">
            <div className="uc-bind-preview-card">
              <AppLabel name={props.fixed.name} identifier={props.fixed.identifier} iconUrl={props.fixed.iconUrl} />
              <span className="uc-bind-preview-store">{STORE_TITLES[props.fixed.store]}</span>
            </div>
            <ArrowRightLeft size={18} className="uc-bind-swap is-vertical" aria-hidden="true" />
            {picked ? (
              <div className="uc-bind-preview-card is-picked">
                <AppLabel name={picked.name} identifier={appIdentifier(other, picked)} iconUrl={picked.appIconUrl} />
                <span className="uc-bind-preview-store">{STORE_TITLES[other]}</span>
              </div>
            ) : (
              <div className="uc-bind-preview-card is-empty">
                {t("binding.drawerPickBelow", { store: STORE_TITLES[other] })}
              </div>
            )}
          </div>

          {props.otherConnected ? (
            <div className="uc-bind-drawer-list">
              <label className="uc-bind-search">
                <Search size={16} aria-hidden="true" />
                <input
                  ref={searchRef}
                  type="search"
                  value={query}
                  aria-label={t("binding.drawerSearch", { store: STORE_TITLES[other] })}
                  placeholder={t("binding.drawerSearch", { store: STORE_TITLES[other] })}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
              {list.length === 0 ? <p className="uc-bind-none">{t("binding.drawerEmpty")}</p> : null}
              {list.map(({ app, similar }) => {
                const on = picked?.id === app.id;
                const partner = props.pairedWith(app);
                const note = partner
                  ? t("binding.drawerInPair", { store: STORE_TITLES[props.fixed.store], name: partner })
                  : similar
                    ? t("binding.drawerSimilar")
                    : "";
                return (
                  <button
                    type="button"
                    key={app.id}
                    className={`uc-bind-cand${on ? " is-on" : ""}`}
                    aria-pressed={on}
                    onClick={() => setPicked(on ? null : app)}
                  >
                    <span className="uc-bind-radio" aria-hidden="true">
                      {on ? <Check size={12} strokeWidth={2.5} /> : null}
                    </span>
                    <AppIcon name={app.name} iconUrl={app.appIconUrl} />
                    <span className="uc-bind-app-text">
                      <span className="uc-bind-app-name">{app.name}</span>
                      <span className="uc-bind-app-id">
                        {appIdentifier(other, app)}
                        {note ? ` · ${note}` : ""}
                      </span>
                    </span>
                  </button>
                );
              })}
              {hidden > 0 ? (
                <p className="uc-bind-drawer-note">
                  {t("binding.drawerHidden", { store: STORE_TITLES[other], total: props.totalOther, hidden })}
                </p>
              ) : null}
            </div>
          ) : (
            <p className="uc-bind-none">{t("binding.slotNeedsAccount", { store: STORE_TITLES[other] })}</p>
          )}

          {props.mode === "new" ? (
            <div className="uc-bind-callout">
              <span className="uc-bind-callout-title">{t("binding.drawerMissingTitle", { other: STORE_TITLES[other] })}</span>
              <span>
                {t("binding.drawerMissingBody", {
                  store: STORE_TITLES[props.fixed.store],
                  other: STORE_TITLES[other]
                })}
              </span>
            </div>
          ) : null}
        </div>

        <footer className="uc-bind-drawer-foot">
          {props.mode === "new" ? (
            <button type="button" className="uc-ghost-button" onClick={props.onBindSingle}>
              {t("binding.bindOnly", { store: STORE_TITLES[props.fixed.store] })}
            </button>
          ) : (
            <button type="button" className="uc-ghost-button" onClick={props.onClose}>
              {t("common.cancel")}
            </button>
          )}
          <span className="uc-bind-drawer-spacer" />
          <button
            type="button"
            className="uc-primary-button"
            disabled={!picked}
            onClick={() => {
              if (picked) props.onConfirm(picked);
            }}
          >
            {props.mode === "complete" ? t("binding.completePair") : t("binding.bindAndEnter")}
          </button>
        </footer>
      </section>
    </div>
  );
}
