import {
  ChevronDown,
  GripVertical,
  Image as ImageIcon,
  Info,
  Languages,
  Pencil,
  RefreshCw,
  Trash2,
  Upload,
  X
} from "lucide-react";
import { useEffect, useMemo, useState, type DragEvent, type ReactNode } from "react";
import type { LocalShot, MetadataState, RemoteAsset, StoreKind, StoreVersion } from "../types";
import { useI18n } from "../i18n";
import { versionStatusKey } from "./checklist";
import { useBackdropDismiss } from "../components/shared/useBackdropDismiss";
import { localeNameOf } from "./LocaleDialog";
import {
  APPLE_SHOT_LIMIT,
  GOOGLE_SHOT_LIMIT,
  appleSizesHint,
  appleSlotMeta,
  classifyShot,
  googleSlotOf,
  shotPendingStores,
  shotTargetsStore,
  shotUploadedTo,
  type GoogleShotSlotKey,
  type ShotStoreContext
} from "./shots";

/**
 * 步骤 03 · 截图素材：单一 store panel + 面板内 AS/GP segmented 切换；
 * 截图在别处做好，这里上传图片文件（按钮选择或拖入），按像素尺寸归到两端的截图位；
 * 手机/平板/预览大图分组网格（线上素材 + 本地待上传图片合流，后者带「待同步」徽章）；
 * GP 语言无素材 → 主语言回退（白蒙版；分组标题右侧标注主语言 + 编辑按钮切回主语言）；
 * 删除走二次确认弹窗；
 * 成品卡可拖拽排序（决定上传顺序）；底栏 上一步/同步云端(计数)/下一步。
 */

interface Step3ScreenshotsProps {
  /** 双端在场情况（绑定端） */
  present: Record<StoreKind, boolean>;
  metadata: Record<StoreKind, MetadataState>;
  selectedVersions: Record<StoreKind, StoreVersion | undefined>;
  loading: Record<StoreKind, boolean>;
  /** 本地待上传的截图(当前绑定的整个队列,各语言都在里面) */
  localShots: LocalShot[];
  /** 两端的截图上下文(是否可写、有哪些语言),与同步流程共用同一份 */
  shotContext: ShotStoreContext;
  viewLocale: string;
  readOnly?: boolean;
  /** 按端只读(该端选中的版本已上架/审核中):同步会跳过锁定端,这里也不能对它标记删除/排序 */
  readOnlyByStore: Record<StoreKind, boolean>;
  syncing?: boolean;
  onSelectLocale: (code: string) => void;
  onChangeLocalShots: (shots: LocalShot[]) => void;
  /** 添加截图到某门语言:不给路径时打开文件对话框,拖入时带上文件路径 */
  onAddShots: (locale: string, paths?: string[]) => void;
  /** 正在读取刚添加的文件 */
  adding?: boolean;
  onRefreshRemote: (store: StoreKind) => void;
  /** 线上截图「待删除」草稿（按端）：标记后计入同步计数，点同步云端才执行删除。 */
  pendingRemoteDeletes: Record<StoreKind, RemoteAsset[]>;
  /** 标记/恢复一张线上截图的待删除状态。 */
  onToggleRemoteDelete: (store: StoreKind, asset: RemoteAsset) => void;
  /** 线上截图「顺序调整」草稿（按端，key=组|语言 → 新顺序资产）：同步云端时才应用。 */
  pendingRemoteOrders: Record<StoreKind, Record<string, RemoteAsset[]>>;
  /** 暂存/清除某组线上截图的新顺序（orderedAssets 为 null 表示恢复原序）。 */
  onStageRemoteOrder: (store: StoreKind, orderKey: string, orderedAssets: RemoteAsset[] | null) => void;
  extensionSlot?: ReactNode;
  onSyncCloud: () => void;
  onPrev: () => void;
  onNext: () => void;
}

function normLocale(code?: string): string {
  return (code || "").toLowerCase().replace(/_/g, "-");
}

const NOT_APPLICABLE_SLOT = "__not_applicable__";
const GOOGLE_SLOT_ORDER: GoogleShotSlotKey[] = [
  "phoneScreenshots",
  "tenInchScreenshots",
  "sevenInchScreenshots",
  "featureGraphic"
];

/** 线上素材按具体截图槽位归组（App Store 按 ScreenshotDisplayType 各尺寸独立分组；Google Play 按手机/10吋/7吋/预览大图分组） */
function slotOfRemote(store: StoreKind, asset: RemoteAsset): string {
  if (store === "apple") return (asset.label || "").trim() || "APPLE_UNKNOWN";
  return googleSlotOf(asset.label || asset.fileName);
}

/** 线上素材的标注:App Store 显示机型短标签;Google Play 显示语种 */
function remoteDims(store: StoreKind, asset: RemoteAsset): string {
  if (store !== "apple") return "";
  return appleSlotMeta(asset.label || "").label;
}

/** 本地图片的标注:像素尺寸 */
function createdDims(shot: LocalShot): string {
  return `${shot.width}×${shot.height}`;
}

interface SlotSection {
  slotKey: string;
  title: string;
  sizesHint?: string;
  defaultWide: boolean;
  maxCount?: number;
}

/** 拖入的是不是文件。注意:在页面里拖一张 <img> 也带 Files 类型,所以卡片里的图片都设了 draggable={false}
 *  (拖拽源回到卡片本身,不带 Files),两种拖拽靠这个类型就能分开 */
function isFileDrag(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types || []).includes("Files");
}

/** 网格里的一张卡：线上素材或本地成品 */
type GalleryCard =
  | { kind: "remote"; key: string; asset: RemoteAsset }
  | { kind: "created"; key: string; shot: LocalShot };

export function Step3Screenshots(props: Step3ScreenshotsProps) {
  const { t, language } = useI18n();
  const langBackdrop = useBackdropDismiss(() => setLangOpen(false));
  const deleteBackdrop = useBackdropDismiss(() => setDeleteTarget(null));
  const preferredStore = (): StoreKind => {
    const viewNorm = normLocale(props.viewLocale);
    const hasViewOn = (kind: StoreKind) =>
      props.present[kind] &&
      !props.readOnlyByStore[kind] &&
      Array.from(props.shotContext[kind]?.locales || []).some((code) => normLocale(code) === viewNorm);
    if (hasViewOn("apple")) return "apple";
    if (hasViewOn("google")) return "google";
    if (props.present.apple && !props.readOnlyByStore.apple) return "apple";
    if (props.present.google && !props.readOnlyByStore.google) return "google";
    return props.present.apple ? "apple" : "google";
  };
  const firstStore: StoreKind = props.present.apple ? "apple" : "google";
  const [panelStore, setPanelStore] = useState<StoreKind>(preferredStore);
  const [fileDragOver, setFileDragOver] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  // 删除确认弹窗仅用于本地成品；线上图删除走「标记待删除→同步云端执行」，草稿本身即缓冲
  const [deleteTarget, setDeleteTarget] = useState<{ kind: "created"; shot: LocalShot } | null>(null);
  // 拖拽排序（本地待传卡）：同槽位内进行
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragSlot, setDragSlot] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  // 拖拽排序（线上卡）：同槽位内进行，落定后暂存新顺序，点「同步云端」时提交
  const [remoteDragKey, setRemoteDragKey] = useState<string | null>(null);
  const [remoteDropIndex, setRemoteDropIndex] = useState<number | null>(null);
  const [remoteDragSlot, setRemoteDragSlot] = useState<string | null>(null);

  useEffect(() => {
    if (!langOpen && !deleteTarget) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (deleteTarget) setDeleteTarget(null);
      else if (langOpen) setLangOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [langOpen, deleteTarget]);

  const store = props.present[panelStore] ? panelStore : firstStore;
  const storeLocked = props.readOnlyByStore[store];
  // 可写的端:已绑定且未锁定。待同步的口径与 App 的同步流程一致(见 shotPendingStores)
  const writableStores = (["apple", "google"] as StoreKind[]).filter((kind) => props.shotContext[kind]?.writable);
  const meta = props.metadata[store];
  const version = props.selectedVersions[store];
  const allLocal = props.localShots;

  const langLabel = (code: string) => localeNameOf(code, language);

  // 语言集与基础信息步同源：主语言 + translations/availableLanguages（按归一化码去重并排除主语言）
  const targetLanguages = useMemo(() => {
    const primaryNorm = normLocale(meta.defaultLocale);
    const seen = new Set<string>();
    const list: string[] = [];
    for (const code of [...Object.keys(meta.translations || {}), ...(meta.availableLanguages || [])]) {
      if (!code) continue;
      const norm = normLocale(code);
      if (norm === primaryNorm || seen.has(norm)) continue;
      seen.add(norm);
      list.push(code);
    }
    return list.sort((a, b) =>
      langLabel(a).localeCompare(langLabel(b), language === "en" ? "en" : "zh-Hans-CN")
    );
  }, [meta.translations, meta.availableLanguages, meta.defaultLocale, language]);

  const viewLang = props.viewLocale || meta.defaultLocale;
  const isPrimaryLang = normLocale(viewLang) === normLocale(meta.defaultLocale);
  const storeHasViewLang =
    isPrimaryLang ||
    Array.from(props.shotContext[store]?.locales || []).some((code) => normLocale(code) === normLocale(viewLang));
  const otherStoreKind: StoreKind = store === "apple" ? "google" : "apple";
  const otherStoreHasViewLang =
    props.present[otherStoreKind] &&
    Array.from(props.shotContext[otherStoreKind]?.locales || []).some(
      (code) => normLocale(code) === normLocale(viewLang)
    );
  /** 顺序草稿的 key：具体截图槽位 × 当前展示语言（操作仅在非回退的精确语言视图下开放） */
  const orderKeyOf = (slotKey: string) => `${slotKey}|${normLocale(viewLang)}`;

  // 线上素材按展示语言过滤；精确命中与否决定「语言回退」状态
  const allRemote = meta.remoteAssets?.screenshots || [];
  const exactRemote = allRemote.filter((asset) => normLocale(asset.locale) === normLocale(viewLang));
  const primaryRemote = allRemote.filter(
    (asset) => normLocale(asset.locale) === normLocale(meta.defaultLocale)
  );
  // 本地图片按语言归属:当前语言自己的,和主语言的(语言回退视图里作镜像展示)
  const ownLocal = allLocal.filter((shot) => normLocale(shot.locale) === normLocale(viewLang));
  const primaryLocal = allLocal.filter((shot) => normLocale(shot.locale) === normLocale(meta.defaultLocale));
  const remoteFetchedAt = meta.remoteAssets?.fetchedAt ? Date.parse(meta.remoteAssets.fetchedAt) : 0;
  // 已传到本端、且本端线上素材在那之后读过 → 线上那张就是它,本地这条不再展示(记录还留在队列里)
  const absorbedHere = (shot: LocalShot) => {
    const at = shot.uploadedAtByStore?.[store];
    return Boolean(shotUploadedTo(shot, store) && at && remoteFetchedAt >= Date.parse(at));
  };
  // 这张图会不会出现在本面板:预览大图只在 GP 端;本端不收的图只在它还没传完时留着说明原因
  const shownHere = (shot: LocalShot) =>
    (shot.deviceClass !== "feature" || store === "google") &&
    !absorbedHere(shot) &&
    (shotTargetsStore(shot, store, props.shotContext) || shot.status !== "uploaded");
  // 本端「这门语言自己的截图」只算以本端为目标的本地图(加上面的线上图)。只传另一端的不算——
  // 曾不分端:本端明明没有这门语言的截图,却显示「已有专属截图」,点「删除本语言截图」删掉的是另一端要传的图
  const isOwnHere = (shot: LocalShot) => shotTargetsStore(shot, store, props.shotContext) && !absorbedHere(shot);
  const createdHasLang = ownLocal.some(isOwnHere);
  // 语言回退：本端确实包含该语言 && 非主语言 && 该语言在本端既无线上素材、也没有以本端为目标的本地图片 → 展示主语言内容 + 蒙版
  const fallbackActive =
    storeHasViewLang &&
    !isPrimaryLang &&
    exactRemote.length === 0 &&
    !createdHasLang &&
    (primaryRemote.length > 0 || primaryLocal.some(isOwnHere));
  // 画廊里展示的本地图片
  const created = fallbackActive ? primaryLocal : ownLocal;

  // 「删除本语言截图,改用主语言」：线上图全部标记待删（同步云端才执行）+ 清除该语言顺序草稿 + 移除该语言的本地图片。
  // 全部标记完即视为已提交待删。
  const [confirmDropLang, setConfirmDropLang] = useState(false);
  const dropLangMarked =
    !isPrimaryLang &&
    exactRemote.length > 0 &&
    exactRemote.every(
      (asset) => Boolean(asset.id) && props.pendingRemoteDeletes[store].some((item) => item.id === asset.id)
    ) &&
    !createdHasLang;
  const dropLangShots = () => {
    setConfirmDropLang(false);
    for (const asset of exactRemote) {
      const marked =
        Boolean(asset.id) && props.pendingRemoteDeletes[store].some((item) => item.id === asset.id);
      if (!marked && asset.id) props.onToggleRemoteDelete(store, asset);
    }
    const orderSuffix = `|${normLocale(viewLang)}`;
    for (const key of Object.keys(props.pendingRemoteOrders[store])) {
      if (key.endsWith(orderSuffix)) {
        props.onStageRemoteOrder(store, key, null);
      }
    }
    // 本地图片只处理以本端为目标的:另一端也要的留下(只是不再传到本端),只传本端的才移除
    const other: StoreKind = store === "apple" ? "google" : "apple";
    const next = allLocal.flatMap((shot): LocalShot[] => {
      if (normLocale(shot.locale) !== normLocale(viewLang)) return [shot];
      if (!shotTargetsStore(shot, store, props.shotContext)) return [shot];
      if (!shotTargetsStore(shot, other, props.shotContext)) return [];
      const targets = { ...shot.targets };
      delete targets[store];
      // 另一端已经传好的话这张就没有待办了(否则它会带着本端的失败状态一直挂在面板上)
      return [
        shotUploadedTo(shot, other)
          ? { ...shot, targets, status: "uploaded" as const, reason: undefined }
          : { ...shot, targets }
      ];
    });
    if (next.length !== allLocal.length || next.some((shot, index) => shot !== allLocal[index])) {
      props.onChangeLocalShots(next);
    }
  };
  // 仅在精确命中本语言或处于语言回退视图时才展示远端图，绝不把其它语言或主语言远端图混进非回退视图
  const remoteShots = exactRemote.length > 0 ? exactRemote : fallbackActive ? primaryRemote : [];
  // 展示的线上图是否就是本语言自己的:不是时(借主语言的图)只能看、加蒙版,不能删改排序
  const remoteIsExact = exactRemote.length > 0;

  /** 本地图片在本端归属的截图槽位（本端不收的图统一归入 NOT_APPLICABLE_SLOT 提示组，不混入有效槽位计数） */
  const slotOfCreated = (shot: LocalShot): string => {
    if (!shotTargetsStore(shot, store, props.shotContext)) return NOT_APPLICABLE_SLOT;
    const target = store === "apple" ? shot.targets.apple : shot.targets.google;
    return target || NOT_APPLICABLE_SLOT;
  };

  const visibleCreated = created.filter(shownHere);

  // 按当前端实际存在的尺寸/槽位生成独立分组（例如 App Store 的 iPhone 6.9″、iPhone 6.5″、iPhone 5.5″、iPad 13″ 各自成组）
  const slotSections: SlotSection[] = (() => {
    const usedSlots = new Set<string>();
    for (const asset of remoteShots) usedSlots.add(slotOfRemote(store, asset));
    for (const shot of visibleCreated) usedSlots.add(slotOfCreated(shot));

    const sections: SlotSection[] = [];
    if (store === "apple") {
      const appleSlots = Array.from(usedSlots)
        .filter((key) => key !== NOT_APPLICABLE_SLOT)
        .sort((a, b) => appleSlotMeta(a).order - appleSlotMeta(b).order);
      for (const slotKey of appleSlots) {
        const info = appleSlotMeta(slotKey);
        sections.push({
          slotKey,
          title: info.isScreenSize
            ? t("s3.slotAppleDisplay", { device: info.label })
            : t("s3.slotDeviceScreenshots", { device: info.label }),
          sizesHint: info.sizesHint || undefined,
          defaultWide: info.deviceClass === "tablet",
          maxCount: APPLE_SHOT_LIMIT
        });
      }
    } else {
      for (const slotKey of GOOGLE_SLOT_ORDER) {
        if (!usedSlots.has(slotKey)) continue;
        if (slotKey === "phoneScreenshots") {
          sections.push({
            slotKey,
            title: t("s3.groupPhone"),
            defaultWide: false,
            maxCount: GOOGLE_SHOT_LIMIT
          });
        } else if (slotKey === "tenInchScreenshots") {
          sections.push({
            slotKey,
            title: t("s3.slotGoogleTablet10"),
            defaultWide: true,
            maxCount: GOOGLE_SHOT_LIMIT
          });
        } else if (slotKey === "sevenInchScreenshots") {
          sections.push({
            slotKey,
            title: t("s3.slotGoogleTablet7"),
            defaultWide: true,
            maxCount: GOOGLE_SHOT_LIMIT
          });
        } else if (slotKey === "featureGraphic") {
          sections.push({
            slotKey,
            title: t("s3.groupFeature"),
            sizesHint: "1024×500",
            defaultWide: true,
            maxCount: 1
          });
        }
      }
    }

    if (usedSlots.has(NOT_APPLICABLE_SLOT)) {
      sections.push({
        slotKey: NOT_APPLICABLE_SLOT,
        title: t("s3.slotNotApplicable", { otherStore: store === "apple" ? "Google Play" : "App Store" }),
        defaultWide: false
      });
    }
    return sections;
  })();

  // 按槽位分组合流：线上在前（既有顺序或暂存新序），本地待传追加在后
  const slotCards = (slotKey: string): GalleryCard[] => {
    let remoteOfSlot = remoteShots.filter((asset) => slotOfRemote(store, asset) === slotKey);
    const staged = props.pendingRemoteOrders[store][orderKeyOf(slotKey)];
    if (staged) {
      const rank = new Map(staged.map((asset, index) => [asset.id, index]));
      remoteOfSlot = [...remoteOfSlot].sort((a, b) => {
        const ra = a.id && rank.has(a.id) ? (rank.get(a.id) as number) : Number.MAX_SAFE_INTEGER;
        const rb = b.id && rank.has(b.id) ? (rank.get(b.id) as number) : Number.MAX_SAFE_INTEGER;
        return ra - rb;
      });
    }
    const remote: GalleryCard[] = remoteOfSlot.map((asset, index) => ({
      kind: "remote",
      key: `r-${asset.url}-${index}`,
      asset
    }));
    const own: GalleryCard[] = visibleCreated
      .filter((shot) => slotOfCreated(shot) === slotKey)
      .map((shot) => ({ kind: "created", key: `c-${shot.id}`, shot }));
    return [...remote, ...own];
  };

  // 线上截图可操作条件：非只读、本端未锁定；语言回退视图展示的是主语言内容，不在回退视图下直接操作
  // （先经「编辑」切回主语言）。曾对 GP 恒放行(图属 listing),但「同步云端」会跳过锁定端:
  // 标记的删除/排序永远不执行,计数一直挂着,还被报成同步成功
  const canEditRemote =
    !props.readOnly &&
    !storeLocked &&
    !fallbackActive &&
    remoteIsExact &&
    // AS 截图挂在版本上:没有选中可编辑版本时同样不可改
    (store === "google" || Boolean(version?.editable));
  // 回退视图是主语言内容的纯镜像：成品卡同样不可拖拽/删除（那边怎么样这里就展示什么样）
  const canEditCreated = !props.readOnly && !fallbackActive;

  const isMarkedDelete = (asset: RemoteAsset) =>
    Boolean(asset.id) && props.pendingRemoteDeletes[store].some((item) => item.id === asset.id);

  // 这张图在本面板这一端是否还没传上去(用于卡片徽标与分组计数;本端锁定时不计为待同步)
  const pendingHere = (shot: LocalShot) =>
    shot.status !== "uploading" &&
    Boolean(props.shotContext[store]?.writable) &&
    shotTargetsStore(shot, store, props.shotContext) &&
    !shotUploadedTo(shot, store);
  /** 本端不收这张图的原因(收则返回空串):尺寸不符,或本端没有这门语言 */
  const rejectNote = (shot: LocalShot): string => {
    if (shotTargetsStore(shot, store, props.shotContext)) return "";
    const reject = classifyShot(shot.width, shot.height).rejects[store];
    if (reject === "appleSize") return t("s3.rejectAppleSize", { sizes: appleSizesHint(shot.deviceClass) });
    if (reject === "appleNoFeature") return t("s3.rejectAppleNoFeature");
    if (reject === "googleSide") return t("s3.rejectGoogleSide");
    if (reject === "googleRatio") return t("s3.rejectGoogleRatio");
    // 尺寸本端收、本端也有这门语言,却不以本端为目标:是「删除本语言截图,改用主语言」时留给另一端的图
    const hasLocale = Array.from(props.shotContext[store]?.locales || []).some(
      (code) => normLocale(code) === normLocale(shot.locale)
    );
    return t(hasLocale ? "s3.rejectUsesPrimary" : "s3.rejectNoLocale", { lang: langLabel(shot.locale) });
  };
  // 同步计数 = 还要传到可写端的图片(所有语言) + 可写端待删除/待排序的线上图(锁定端不执行,不计入)
  const pendingCount =
    allLocal.filter((shot) => shot.status !== "uploading" && shotPendingStores(shot, props.shotContext).length > 0)
      .length +
    writableStores.reduce(
      (sum, kind) =>
        sum + props.pendingRemoteDeletes[kind].length + Object.keys(props.pendingRemoteOrders[kind]).length,
      0
    );

  const stateRaw = (version?.state || "").toUpperCase();
  const stateLive = version?.distributable || ["READY_FOR_SALE", "LIVE"].includes(stateRaw);
  const stateLabel = version?.versionString
    ? `${version.versionString.replace(/^v/i, "") ? `v${version.versionString.replace(/^v/i, "")}` : ""} · ${
        stateLive
          ? t("s3.stateLive")
          : stateRaw === "NOT_SENT_FOR_REVIEW"
            ? t("s3.stateNotSent")
            : version.editable
              ? t("s3.stateDraft")
              : t(versionStatusKey(version.state))
      }`
    : t("common.none");
  const fetchedAt = meta.remoteAssets?.fetchedAt
    ? new Date(meta.remoteAssets.fetchedAt).toLocaleString()
    : t("common.notLoaded");

  /** 某槽位的线上资产列表（与 slotCards 的 remote 段同源） */
  const slotRemote = (slotKey: string): RemoteAsset[] =>
    slotCards(slotKey)
      .filter((card): card is Extract<GalleryCard, { kind: "remote" }> => card.kind === "remote")
      .map((card) => card.asset);

  /** 某槽位的本地待传成品列表（与 slotCards 的 created 段同源，同槽位内拖拽用） */
  const slotCreated = (slotKey: string): LocalShot[] =>
    visibleCreated.filter((shot) => slotOfCreated(shot) === slotKey);

  /** 某槽位「未加顺序草稿时」的自然线上顺序（用于判断拖回原位 → 清草稿） */
  const naturalRemote = (slotKey: string): RemoteAsset[] =>
    remoteShots.filter((asset) => slotOfRemote(store, asset) === slotKey);

  /** 线上卡拖拽落定：本地暂存新顺序（点「同步云端」才应用到商店）；拖回原序则清草稿 */
  const commitRemoteDrag = (slotKey: string) => {
    const key = remoteDragKey;
    const to = remoteDropIndex;
    setRemoteDragKey(null);
    setRemoteDropIndex(null);
    setRemoteDragSlot(null);
    if (key == null || to == null) return;
    const list = slotRemote(slotKey);
    const from = slotCards(slotKey).findIndex((card) => card.kind === "remote" && card.key === key);
    if (from < 0) return;
    const next = [...list];
    const [moved] = next.splice(from, 1);
    const target = to > from ? to - 1 : to;
    next.splice(Math.max(0, Math.min(next.length, target)), 0, moved);
    if (next.every((asset, index) => asset === list[index])) return;
    const natural = naturalRemote(slotKey);
    const backToNatural =
      next.length === natural.length && next.every((asset, index) => asset === natural[index]);
    props.onStageRemoteOrder(store, orderKeyOf(slotKey), backToNatural ? null : next);
  };

  /** 拖拽排序落定：把 dragId 成品移动到同槽位 dropIndex 之前 */
  const commitDrag = (slotKey: string) => {
    const id = dragId;
    const targetIndex = dropIndex;
    setDragId(null);
    setDragSlot(null);
    setDropIndex(null);
    if (id == null || targetIndex == null) return;
    const list = slotCreated(slotKey);
    const from = list.findIndex((shot) => shot.id === id);
    if (from < 0) return;
    const next = [...list];
    const [moved] = next.splice(from, 1);
    const to = targetIndex > from ? targetIndex - 1 : targetIndex;
    next.splice(Math.max(0, Math.min(next.length, to)), 0, moved);
    if (next.every((shot, idx) => shot.id === list[idx].id)) return;
    // 只重排本槽位这几张图在队列里的相对位置，其它槽位与其它语言不动
    const shown = new Set(list.map((shot) => shot.id));
    let cursor = 0;
    props.onChangeLocalShots(allLocal.map((shot) => (shown.has(shot.id) ? next[cursor++] : shot)));
  };

  const renderCard = (card: GalleryCard, section: SlotSection, index: number) => {
    const { slotKey, defaultWide } = section;
    // 本地图片按自己的横竖方向决定卡片形状;线上图拿不到像素,按该槽位默认方向(手机竖、平板和预览大图横)
    const wide = card.kind === "created" ? card.shot.width > card.shot.height : defaultWide;
    const pending = card.kind === "created" && pendingHere(card.shot);
    const failed = pending && card.kind === "created" && card.shot.status === "failed";
    // 本端不收这张图(尺寸不符或没有这门语言):标出来并说明原因,它只会传到另一端
    const notApplicable = card.kind === "created" ? rejectNote(card.shot) : "";
    const createdList = slotCreated(slotKey);
    const createdIndex = card.kind === "created" ? createdList.findIndex((s) => s.id === card.shot.id) : -1;
    // 槽位内线上卡序号（拖拽定位用）
    const remoteList = slotRemote(slotKey);
    const remoteIndex = card.kind === "remote" ? remoteList.findIndex((a) => a === card.asset) : -1;
    const markedDelete = card.kind === "remote" && isMarkedDelete(card.asset);
    const createdDraggable = card.kind === "created" && canEditCreated && !notApplicable;
    const remoteDraggable =
      card.kind === "remote" && canEditRemote && Boolean(card.asset.id) && !markedDelete;
    return (
      <figure
        key={card.key}
        className={`s3-card${wide ? " is-wide" : ""}${markedDelete ? " is-marked-delete" : ""}${
          notApplicable ? " is-not-applicable" : ""
        }${
          (dragId && card.kind === "created" && card.shot.id === dragId) ||
          (remoteDragKey && card.kind === "remote" && card.key === remoteDragKey)
            ? " is-dragging"
            : ""
        }`}
        draggable={createdDraggable || remoteDraggable}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "move";
          // 每次开始拖都把另一类卡片的拖拽状态清掉:被拖的卡片中途被刷新卸载时收不到 dragend,
          // 上一次的状态会留着
          if (createdDraggable && card.kind === "created") {
            setDragId(card.shot.id);
            setDragSlot(slotKey);
            setRemoteDragKey(null);
            setRemoteDropIndex(null);
            setRemoteDragSlot(null);
          } else if (remoteDraggable) {
            setDragId(null);
            setDragSlot(null);
            setDropIndex(null);
            setRemoteDragKey(card.key);
            setRemoteDragSlot(slotKey);
          }
        }}
        onDragEnd={(event) => {
          // 拖到卡片之外松手或按 Esc 取消时 dropEffect 为 none:不落定,恢复原状
          if (event.dataTransfer.dropEffect === "none") {
            setDragId(null);
            setDragSlot(null);
            setDropIndex(null);
            setRemoteDragKey(null);
            setRemoteDropIndex(null);
            setRemoteDragSlot(null);
            return;
          }
          if (card.kind === "created") commitDrag(slotKey);
          else commitRemoteDrag(slotKey);
        }}
        onDragOver={(event) => {
          // 拖入文件不是排序(交给面板的文件拖入处理)
          if (isFileDrag(event)) return;
          const rect = event.currentTarget.getBoundingClientRect();
          const before = event.clientX < rect.left + rect.width / 2;
          if (card.kind === "created" && dragId != null && dragSlot === slotKey && !notApplicable) {
            event.preventDefault();
            setDropIndex(before ? createdIndex : createdIndex + 1);
          } else if (card.kind === "remote" && remoteDragKey != null && remoteDragSlot === slotKey) {
            event.preventDefault();
            setRemoteDropIndex(before ? remoteIndex : remoteIndex + 1);
          }
        }}
      >
        {(dragId != null && dragSlot === slotKey && card.kind === "created" && dropIndex === createdIndex) ||
        (remoteDragKey != null &&
          remoteDragSlot === slotKey &&
          card.kind === "remote" &&
          remoteDropIndex === remoteIndex) ? (
          <span className="s3-insert" aria-hidden="true" />
        ) : null}
        <div className="s3-card-pic">
          {card.kind === "remote" ? (
            <img src={card.asset.url} alt="" loading="lazy" draggable={false} />
          ) : card.shot.previewDataUrl ? (
            <img src={card.shot.previewDataUrl} alt="" draggable={false} />
          ) : (
            <span className="s3-card-nopreview">
              <ImageIcon size={18} />
            </span>
          )}
          {fallbackActive || (card.kind === "remote" && !remoteIsExact) ? (
            <span className="s3-card-mask" aria-hidden="true" />
          ) : null}
          {pending ? (
            <span className={`s3-pending-pill${failed ? " is-failed" : ""}`} title={failed ? card.shot.reason : undefined}>
              <i />
              {failed ? t("s3.failedBadge") : t("s3.pendingBadge")}
            </span>
          ) : null}
          {notApplicable ? (
            <span className="s3-pending-pill is-muted" title={notApplicable}>
              {t("s3.notApplicableBadge")}
            </span>
          ) : null}
          {markedDelete && card.kind === "remote" ? (
            <>
              <span className="s3-delete-pill">
                <i />
                {t("s3.markedDelete")}
              </span>
              <button
                type="button"
                className="s3-undo-delete"
                onClick={() => props.onToggleRemoteDelete(store, card.asset)}
              >
                {t("s3.undoDelete")}
              </button>
            </>
          ) : null}
          {createdDraggable ||
          (card.kind === "remote" && canEditRemote && card.asset.id && !markedDelete) ? (
            <span className="s3-card-hover">
              <span className="s3-card-grip" title={t("s3.dragHint")}>
                <GripVertical size={13} />
              </span>
              <button
                type="button"
                className="s3-card-delete"
                title={card.kind === "remote" ? t("s3.markDeleteHint") : t("shot.delete")}
                onClick={() => {
                  if (card.kind === "created") setDeleteTarget({ kind: "created", shot: card.shot });
                  // 线上卡：标记待删除（草稿），同步云端才执行；再点徽章可恢复
                  else props.onToggleRemoteDelete(store, card.asset);
                }}
              >
                <Trash2 size={13} />
              </button>
            </span>
          ) : null}
        </div>
        <figcaption className="uc-mono">
          {String(index + 1).padStart(2, "0")}
          <i>·</i>
          {card.kind === "remote" ? remoteDims(store, card.asset) || card.asset.locale || "" : createdDims(card.shot)}
        </figcaption>
      </figure>
    );
  };

  const renderSection = (section: SlotSection) => {
    const cards = slotCards(section.slotKey);
    if (cards.length === 0) return null;
    const groupPending = cards.filter((card) => card.kind === "created" && pendingHere(card.shot)).length;
    const activeCount = cards.filter((card) => !(card.kind === "remote" && isMarkedDelete(card.asset))).length;
    return (
      <div className="s3-group" key={section.slotKey} data-slot={section.slotKey}>
        <div className="s3-group-head">
          <span className="s3-group-title">
            <ImageIcon size={14} />
            <span>{section.title}</span>
            {section.sizesHint ? <span className="s3-group-dims uc-mono">{section.sizesHint}</span> : null}
            {fallbackActive ? (
              <span className="s3-group-fallback">
                <i>{t("s3.fallbackPill", { lang: langLabel(meta.defaultLocale) })}</i>
                {!props.readOnly ? (
                  <button
                    type="button"
                    title={t("s3.fallbackEdit")}
                    onClick={() => props.onSelectLocale(meta.defaultLocale)}
                  >
                    <Pencil size={11} />
                    {t("s3.fallbackEditShort")}
                  </button>
                ) : null}
              </span>
            ) : null}
          </span>
          <span className="s3-group-meta">
            {props.pendingRemoteOrders[store][orderKeyOf(section.slotKey)] ? (
              <span className="s3-group-pending">{t("s3.orderPending")}</span>
            ) : null}
            <span>
              {section.maxCount
                ? t("s3.shotCountWithLimit", { count: activeCount, max: section.maxCount })
                : t("s3.shotCount", { count: cards.length })}
            </span>
            {groupPending > 0 ? (
              <span className="s3-group-pending">· {t("s3.pendingCount", { count: groupPending })}</span>
            ) : null}
          </span>
        </div>
        <div className="s3-card-row">{cards.map((card, index) => renderCard(card, section, index))}</div>
      </div>
    );
  };

  // 有没有可展示的卡片(队列里已被线上那张取代的记录不算,否则面板既没有卡片也没有空状态)
  const hasAny = slotSections.length > 0;

  // 拖入图片文件即添加到当前语言(只读、本端锁定或本端未包含该语言时不接收);主进程会再按内容校验一遍
  const canAdd = !props.readOnly && !storeLocked && storeHasViewLang && !props.adding;
  // 不用「是否正在拖卡片」的状态来挡:被拖的卡片中途被刷新卸载时收不到 dragend,状态会一直留着,
  // 之后拖入文件就再也没有反应。卡片拖拽不带 Files 类型,按类型区分就够了
  const onFileDragOver = (event: DragEvent<HTMLElement>) => {
    if (!canAdd || !isFileDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!fileDragOver) setFileDragOver(true);
  };
  const onFileDrop = (event: DragEvent<HTMLElement>) => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    setFileDragOver(false);
    if (!canAdd) return;
    const api = window.releasy;
    const paths = Array.from(event.dataTransfer.files || [])
      .map((file) => api?.getPathForFile?.(file) || "")
      .filter(Boolean);
    if (paths.length > 0) props.onAddShots(viewLang, paths);
  };
  // 本端收哪些尺寸(面板里常驻一行说明,不用等上传被拒才知道)
  const specHint =
    store === "apple"
      ? t("s3.specApple", { phone: appleSizesHint("phone"), tablet: appleSizesHint("tablet") })
      : t("s3.specGoogle");

  return (
    <>
      <div className="uc-step-scroll">
      <section
        className={`s3-panel${fileDragOver ? " is-file-over" : ""}`}
        onDragOver={onFileDragOver}
        onDragLeave={(event) => {
          // 只在真正离开面板时取消高亮(在子元素之间移动也会触发 dragleave)
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFileDragOver(false);
        }}
        onDrop={onFileDrop}
      >
        <div className="s3-panel-head">
          {props.present.apple && props.present.google ? (
            <div className="s3-segmented">
              {(["apple", "google"] as StoreKind[]).map((option) => (
                <button
                  key={option}
                  type="button"
                  className={store === option ? "is-on" : ""}
                  onClick={() => setPanelStore(option)}
                >
                  {option === "apple" ? "App Store" : "Google Play"}
                </button>
              ))}
            </div>
          ) : (
            <div className="s3-segmented">
              <button type="button" className="is-on">
                {store === "apple" ? "App Store" : "Google Play"}
              </button>
            </div>
          )}
          <div className="s3-head-actions">
            <button type="button" className="s3-lang-chip" onClick={() => setLangOpen(true)}>
              <i>{t("s3.langGlyph")}</i>
              <strong>{langLabel(viewLang)}</strong>
              <span>{t("s3.langTotal", { count: targetLanguages.length + 1 })}</span>
              <ChevronDown size={12} />
            </button>
            {!props.readOnly && !storeLocked && storeHasViewLang ? (
              <button
                type="button"
                className="s3-create"
                disabled={props.adding}
                title={t("s3.uploadHint", { lang: langLabel(viewLang) })}
                onClick={() => props.onAddShots(viewLang)}
              >
                {props.adding ? <RefreshCw size={14} className="spin" /> : <Upload size={14} />}
                {t("shot.upload")}
              </button>
            ) : null}
          </div>
        </div>

        <div className="s3-status-line">
          <i className={`s3-dot${stateLive ? " is-live" : ""}`} />
          <strong>{stateLabel}</strong>
          <span>·</span>
          <span>{t("s3.fetchedAt", { time: fetchedAt })}</span>
          <button
            type="button"
            className="s3-refresh"
            title={t("remoteMedia.refresh")}
            onClick={() => props.onRefreshRemote(store)}
          >
            <RefreshCw size={12} className={props.loading[store] ? "spin" : ""} />
          </button>
        </div>

        <p className="s3-spec-line">
          <Info size={12} />
          <span>{specHint}</span>
        </p>

        <div className="s3-hairline" />

        {!storeHasViewLang ? (
          <div className="s3-fallback-bar">
            <Info size={13} />
            <span>
              {t("s3.storeNoLocaleHint", {
                store: store === "apple" ? "App Store" : "Google Play",
                lang: langLabel(viewLang)
              })}
            </span>
            {otherStoreHasViewLang ? (
              <button type="button" onClick={() => setPanelStore(otherStoreKind)}>
                {t("s3.switchStorePanel", {
                  store: otherStoreKind === "apple" ? "App Store" : "Google Play"
                })}
              </button>
            ) : (
              <button type="button" onClick={() => props.onSelectLocale(meta.defaultLocale)}>
                {t("s3.switchPrimaryLocale", { lang: langLabel(meta.defaultLocale) })}
              </button>
            )}
          </div>
        ) : fallbackActive ? (
          <div className="s3-fallback-bar">
            <Info size={13} />
            <span>
              {t("s3.fallbackHint", {
                lang: langLabel(viewLang),
                primary: langLabel(meta.defaultLocale),
                code: viewLang
              })}
            </span>
            {/* 回退视图仅作主语言镜像展示;要给这门语言单独配图,直接在这里上传即可 */}
          </div>
        ) : null}

        {/* 非主语言且有专属截图：提供「删除本语言截图,改用主语言」——先本地标记,同步云端才执行 */}
        {!isPrimaryLang &&
        !fallbackActive &&
        !props.readOnly &&
        !storeLocked &&
        (store === "google" || Boolean(version?.editable)) &&
        (exactRemote.length > 0 || createdHasLang) ? (
          <div className="s3-fallback-bar s3-droplang-bar">
            <Info size={13} />
            <span>
              {dropLangMarked
                ? t("s3.dropLangDone", { primary: langLabel(meta.defaultLocale) })
                : t("s3.dropLangHint", { lang: langLabel(viewLang), primary: langLabel(meta.defaultLocale) })}
            </span>
            {!dropLangMarked ? (
              <button
                type="button"
                className={confirmDropLang ? "is-confirm" : ""}
                onBlur={() => setConfirmDropLang(false)}
                onClick={() => {
                  if (!confirmDropLang) {
                    setConfirmDropLang(true);
                    return;
                  }
                  dropLangShots();
                }}
              >
                {confirmDropLang ? t("s3.dropLangConfirm") : t("s3.dropLangBtn")}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  for (const asset of exactRemote) {
                    const marked =
                      Boolean(asset.id) && props.pendingRemoteDeletes[store].some((item) => item.id === asset.id);
                    if (marked && asset.id) props.onToggleRemoteDelete(store, asset);
                  }
                }}
              >
                {t("s3.dropLangUndo")}
              </button>
            )}
          </div>
        ) : null}

        {!hasAny ? (
          <div className="s3-empty">
            {props.loading[store] ? <RefreshCw size={20} className="spin" /> : <ImageIcon size={20} />}
            <span>{props.loading[store] ? t("remoteMedia.loading") : t("s3.emptyTitle")}</span>
            {!props.loading[store] && !props.readOnly && !storeLocked && storeHasViewLang ? (
              <span>{t("s3.emptyHint")}</span>
            ) : null}
          </div>
        ) : (
          <>{slotSections.map((section) => renderSection(section))}</>
        )}
      </section>
      {props.extensionSlot}
      </div>

      <div className="uc-panel-footer">
        <button type="button" className="uc-ghost-button" onClick={props.onPrev}>
          {t("uc.prevStep")}
        </button>
        <div className="uc-panel-footer-group">
          {!props.readOnly ? (
            <button
              type="button"
              className="uc-primary-button s3-sync"
              disabled={pendingCount === 0 || props.syncing}
              onClick={props.onSyncCloud}
            >
              {pendingCount > 0 ? <i className="s3-sync-dot" /> : null}
              {t("uc.syncCloud")}
              {pendingCount > 0 ? <span className="s3-sync-count uc-mono">{pendingCount}</span> : null}
            </button>
          ) : null}
          <button type="button" className="uc-ghost-button" onClick={props.onNext}>
            {t("uc.nextStep")}
          </button>
        </div>
      </div>

      {langOpen ? (
        <div className="modal-overlay" role="dialog" aria-modal="true" {...langBackdrop}>
          <div className="locale-modal shot-lang-modal" onClick={(event) => event.stopPropagation()}>
            <div className="locale-modal-head">
              <span className="locale-modal-icon">
                <Languages size={16} />
              </span>
              <div className="locale-modal-title">
                <strong>{t("shot.localization")}</strong>
                <span>{t("shot.galleryLangSubtitle")}</span>
              </div>
              <button type="button" className="locale-modal-close" aria-label={t("common.close")} onClick={() => setLangOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="locale-modal-body">
              <div className="shot-lang-list">
                {(() => {
                  const hasActiveShotsForLocale = (loc: string) =>
                    allLocal.some((shot) => normLocale(shot.locale) === normLocale(loc) && isOwnHere(shot)) ||
                    allRemote.some((asset) => normLocale(asset.locale) === normLocale(loc) && !isMarkedDelete(asset));
                  const primaryHasShots = hasActiveShotsForLocale(meta.defaultLocale);
                  return [meta.defaultLocale, ...targetLanguages].filter(Boolean).map((code) => {
                    const active = normLocale(code) === normLocale(viewLang);
                    const isPrimary = normLocale(code) === normLocale(meta.defaultLocale);
                    const ownConfigured = hasActiveShotsForLocale(code);
                    const tagLabel = isPrimary
                      ? t(primaryHasShots ? "shot.langPrimaryTag" : "shot.langPrimaryEmptyTag")
                      : ownConfigured
                        ? t("shot.langConfiguredTag")
                        : t(primaryHasShots ? "shot.langFallbackTag" : "shot.langEmptyTag");
                    return (
                      <button
                        type="button"
                        key={code}
                        className={`shot-lang-row ${active ? "active" : ""}`}
                        onClick={() => {
                          props.onSelectLocale(code);
                          setLangOpen(false);
                        }}
                      >
                        <span>{langLabel(code)}</span>
                        <span className="lang-code">{code}</span>
                        <span className={`lang-tag ${ownConfigured ? "ok" : ""}`}>{tagLabel}</span>
                      </button>
                    );
                  });
                })()}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {deleteTarget ? (
        <div className="modal-overlay" role="dialog" aria-modal="true" {...deleteBackdrop}>
          <div className="s3-delete-modal" onClick={(event) => event.stopPropagation()}>
            <div className="s3-delete-head">
              <span className="s3-delete-icon">
                <Trash2 size={16} />
              </span>
              <div>
                <strong>{t("s3.deleteTitle")}</strong>
                <p>
                  {shotUploadedTo(deleteTarget.shot, store) ? t("s3.deleteBodyUploaded") : t("s3.deleteBodyLocal")}
                </p>
              </div>
            </div>
            <div className="s3-delete-preview">
              {deleteTarget.shot.previewDataUrl ? <img src={deleteTarget.shot.previewDataUrl} alt="" /> : null}
              <div>
                <strong>{deleteTarget.shot.fileName || t("shot.untitledShot")}</strong>
                <span className="uc-mono">
                  {createdDims(deleteTarget.shot)} · {viewLang} · {store === "apple" ? "App Store" : "Google Play"}
                </span>
              </div>
            </div>
            <div className="s3-delete-actions">
              <button type="button" className="s3-btn-cancel" onClick={() => setDeleteTarget(null)}>
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className="s3-btn-danger"
                onClick={() => {
                  // 与 dropLangShots 一致：双端共用截图仅剥离当前端目标，避免在单端弹窗里误删另一端待传图
                  const targetId = deleteTarget.shot.id;
                  const other: StoreKind = store === "apple" ? "google" : "apple";
                  const next = allLocal.flatMap((item): LocalShot[] => {
                    if (item.id !== targetId) return [item];
                    if (!shotTargetsStore(item, other, props.shotContext)) return [];
                    const targets = { ...item.targets };
                    delete targets[store];
                    return [
                      shotUploadedTo(item, other)
                        ? { ...item, targets, status: "uploaded" as const, reason: undefined }
                        : { ...item, targets }
                    ];
                  });
                  props.onChangeLocalShots(next);
                  setDeleteTarget(null);
                }}
              >
                {t("s3.deleteConfirm")}
              </button>
            </div>
          </div>
        </div>
      ) : null}

    </>
  );
}
