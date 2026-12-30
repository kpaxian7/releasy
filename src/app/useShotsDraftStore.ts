import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import type { LocalShot, StoreKind } from "../types";

const appApi = window.releasy;

interface UseShotsDraftStoreDeps {
  selectedApps: Record<StoreKind, string>;
}

/**
 * 截图待上传队列：localShots（每端队列里的本地图片）、串行 IO 链、进入应用时的队列恢复，
 * 以及「自动落盘」——队列任何变化（添加/删除/状态流转）防抖后自动写入本地草稿；
 * 重启/切换应用回来队列仍在。队列里只有文件路径、尺寸和缩略图，不含原图。
 *
 * 两端队列各自独立恢复/落盘（统一工作台的队列在绑定主端上，未必等于旧工作区的
 * selectedStore——按端全量处理后不再有这个错位）。
 * loadedShotsKeyRef 守卫：某端从磁盘恢复完成前不落盘，防止把上一个应用的队列
 * 写进新应用的键。串行链 ref 必须与 chainShotsDraftOp 同处一地，避免读改写交错。
 */
export function useShotsDraftStore({ selectedApps }: UseShotsDraftStoreDeps) {
  const t = useT();
  const [localShots, setLocalShots] = useState<Record<StoreKind, LocalShot[]>>({ google: [], apple: [] });
  // 成品草稿 IO 串行链：恢复/自动落盘/跨店合并都是对同一文件的读改写，串行执行避免交错丢数据
  const shotsDraftChain = useRef<Promise<unknown>>(Promise.resolve());
  const chainShotsDraftOp = useCallback(<T,>(op: () => Promise<T>): Promise<T> => {
    const next = shotsDraftChain.current.then(op, op);
    shotsDraftChain.current = next.catch(() => undefined);
    return next;
  }, []);
  // 各端当前内存队列对应的草稿键（恢复完成后写入）；键不匹配 = 恢复未完成/应用已切换 → 禁止落盘
  const loadedShotsKeyRef = useRef<Record<StoreKind, string>>({ google: "", apple: "" });
  const localShotsRef = useRef(localShots);
  localShotsRef.current = localShots;
  // 记录上次已经落盘的队列引用：切换应用或关窗前立即 flush，避免 600ms 防抖丢失最后一次改动
  const flushedRef = useRef<Record<StoreKind, LocalShot[] | null>>({ google: null, apple: null });

  const flushPendingShots = useCallback(
    (storeFilter?: StoreKind) => {
      if (!appApi?.saveMetadataDraft) return;
      const stores: StoreKind[] = storeFilter ? [storeFilter] : ["google", "apple"];
      for (const store of stores) {
        const key = loadedShotsKeyRef.current[store];
        if (!key) continue;
        const data = localShotsRef.current[store];
        if (flushedRef.current[store] === data) continue;
        flushedRef.current[store] = data;
        void chainShotsDraftOp(() => appApi.saveMetadataDraft({ key, data }));
      }
    },
    [chainShotsDraftOp]
  );

  useEffect(() => {
    const onBeforeUnload = () => flushPendingShots();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [flushPendingShots]);

  /** 打开文件对话框选要上传的截图(商店只收 PNG / JPEG),返回本机路径。 */
  const pickShotFiles = useCallback(async (): Promise<string[]> => {
    if (!appApi) return [];
    const paths = await appApi.selectFiles({
      title: t("shot.upload"),
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg"] }]
    });
    return paths || [];
  }, [t]);

  // 进入某应用时载入该应用的「已制作」截图草稿（两端各自恢复）。
  // 切换应用前先 flush 旧应用的未落盘改动并立即清空内存队列，防止读盘失败时把上一应用的图误传到新应用。
  useEffect(() => {
    if (!appApi?.getMetadataDraft) return;
    let cancelled = false;
    for (const store of ["google", "apple"] as StoreKind[]) {
      const appId = selectedApps[store];
      const key = `shots:${store}:${appId || "none"}`;
      if (loadedShotsKeyRef.current[store] === key) continue; // 该端已是此应用的队列
      // 先落盘旧键的未保存改动，再切换键并立刻清空旧内存队列
      flushPendingShots(store);
      loadedShotsKeyRef.current[store] = "";
      flushedRef.current[store] = null;
      setLocalShots((current) => (current[store].length > 0 ? { ...current, [store]: [] } : current));
      void chainShotsDraftOp(async () => {
        let draft;
        try {
          draft = await appApi.getMetadataDraft({ key });
        } catch {
          return; // 读草稿失败：保持空队列且不解锁落盘，既不跨应用串图也不覆盖磁盘
        }
        // 「上传中」只是会话内的瞬时态:同步中途退出/切应用时它会被自动落盘,恢复后这些图既不在
        // 待上传里、也不计入待同步,永远不再上传。恢复时一律回到「待上传」。
        // 旧版本「应用内制作截图」留下的成品没有文件路径,无法再出图上传:恢复时丢弃
        let data = (Array.isArray(draft?.data) ? (draft.data as LocalShot[]) : [])
          .filter((shot) => shot && typeof shot.filePath === "string" && shot.filePath && shot.targets)
          .map((shot) => (shot.status === "uploading" ? { ...shot, status: "queued" as const } : shot));
        if (appId) {
          const stagedKey = `shots:${store}:none`;
          const stagedDraft = await appApi.getMetadataDraft({ key: stagedKey }).catch(() => undefined);
          const staged = (Array.isArray(stagedDraft?.data) ? (stagedDraft.data as LocalShot[]) : []).filter(
            (shot) => shot && typeof shot.filePath === "string" && shot.filePath && shot.targets
          );
          if (staged.length > 0) {
            // 按 id 去重：上次「save 成功但 clear 失败」时避免重复归并
            const known = new Set(data.map((shot) => shot.id));
            data = [...data, ...staged.filter((shot) => !known.has(shot.id))];
            try {
              await appApi.saveMetadataDraft({ key, data });
              await appApi.clearMetadataDraft({ key: stagedKey });
            } catch {
              // 归并落盘失败：保留 none 暂存（下次进入重试），内存先展示归并结果
            }
          }
        }
        if (!cancelled) {
          flushedRef.current[store] = data;
          loadedShotsKeyRef.current[store] = key;
          setLocalShots((current) => ({ ...current, [store]: data }));
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [selectedApps, chainShotsDraftOp, flushPendingShots]);

  // 自动落盘：队列变化（含清空）防抖 600ms 后写入各端草稿键。仅当该端已从此键恢复过
  // （loadedShotsKeyRef 匹配）才写，杜绝恢复完成前把旧队列串写到新应用。
  useEffect(() => {
    if (!appApi?.saveMetadataDraft) return;
    const timer = window.setTimeout(() => {
      for (const store of ["google", "apple"] as StoreKind[]) {
        const key = `shots:${store}:${selectedApps[store] || "none"}`;
        if (loadedShotsKeyRef.current[store] !== key) continue;
        const data = localShots[store];
        if (flushedRef.current[store] === data) continue;
        flushedRef.current[store] = data;
        void chainShotsDraftOp(() => appApi.saveMetadataDraft({ key, data }));
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [localShots, selectedApps, chainShotsDraftOp]);

  /**
   * 作废某个应用的截图队列(解绑时用)。磁盘上的草稿由解绑流程清掉;这里清内存里的那份——
   * 否则同一会话内重新配对这个应用时,键没变、不会重新读盘,旧队列(连同「已传到某端」的记录)
   * 会原样出现在新绑定里,还被自动落盘写回去。保留「已载入」标记:清空后的队列就是这个键的最新状态。
   */
  const discardShotsQueue = useCallback((store: StoreKind, appId: string) => {
    if (loadedShotsKeyRef.current[store] !== `shots:${store}:${appId}`) return;
    const empty: LocalShot[] = [];
    flushedRef.current[store] = empty;
    setLocalShots((current) => (current[store].length > 0 ? { ...current, [store]: empty } : current));
  }, []);

  /**
   * 补绑或单端降级时的截图队列迁移：
   * - Google 单端补绑 Apple 时，工作台主队列由 google 切为 apple，全量迁入；
   * - 双端绑定移除 Apple 降级为 Google 单端时（pendingOnlyForStore="google"），仅把尚未传到 Google 且以 Google 为目标的待传截图迁回 google 队列。
   */
  const migrateShotsQueue = useCallback(
    async (
      fromStore: StoreKind,
      fromAppId: string,
      toStore: StoreKind,
      toAppId: string,
      options?: { pendingOnlyForStore?: StoreKind }
    ) => {
      if (!appApi?.getMetadataDraft || !appApi?.saveMetadataDraft || !fromAppId || !toAppId) return;
      flushPendingShots(fromStore);
      const fromKey = `shots:${fromStore}:${fromAppId}`;
      const toKey = `shots:${toStore}:${toAppId}`;
      const filterStore = options?.pendingOnlyForStore;
      await chainShotsDraftOp(async () => {
        const fromDraft = await appApi.getMetadataDraft({ key: fromKey }).catch(() => null);
        const fromItems = (Array.isArray(fromDraft?.data) ? (fromDraft.data as LocalShot[]) : []).filter((shot) => {
          if (!shot || typeof shot.filePath !== "string" || !shot.filePath || !shot.targets) return false;
          if (!filterStore) return true;
          return Boolean(shot.targets[filterStore]) && !shot.uploadedStores?.includes(filterStore);
        });
        if (fromItems.length === 0) return;
        const toDraft = await appApi.getMetadataDraft({ key: toKey }).catch(() => null);
        const toItems = (Array.isArray(toDraft?.data) ? (toDraft.data as LocalShot[]) : []).filter(
          (shot) => shot && typeof shot.filePath === "string" && shot.filePath && shot.targets
        );
        const known = new Set(toItems.map((shot) => shot.id));
        const merged = [...toItems, ...fromItems.filter((shot) => !known.has(shot.id))];
        const saved = await appApi.saveMetadataDraft({ key: toKey, data: merged }).catch(() => null);
        if (!saved?.ok) return;
        await appApi.clearMetadataDraft?.({ key: fromKey }).catch(() => {});
        if (loadedShotsKeyRef.current[toStore] === toKey) {
          flushedRef.current[toStore] = merged;
          setLocalShots((current) => ({ ...current, [toStore]: merged }));
        }
        if (loadedShotsKeyRef.current[fromStore] === fromKey) {
          const empty: LocalShot[] = [];
          flushedRef.current[fromStore] = empty;
          setLocalShots((current) => ({ ...current, [fromStore]: empty }));
        }
      });
    },
    [chainShotsDraftOp, flushPendingShots]
  );

  return {
    localShots,
    setLocalShots,
    pickShotFiles,
    discardShotsQueue,
    migrateShotsQueue
  };
}

export type ShotsDraftStore = ReturnType<typeof useShotsDraftStore>;
