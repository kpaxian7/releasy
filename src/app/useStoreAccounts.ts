import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import { storeLabels } from "../constants";
import type {
  BoundAccount,
  CredentialSummary,
  GoogleAccountNotice,
  StoreApp,
  StoreAppCacheMap,
  StoreKind
} from "../types";

const appApi = window.releasy;

/**
 * 账号域状态容器：每端绑定账号、激活账号、凭据摘要、应用列表与选择、Apple 凭据输入、绑定模式开关，
 * 以及账号切换/在途请求所需的同步 ref（selectedAppsRef / activeAccountIdRef / autoFetchedApps /
 * bindingAppsFetchedRef）。只含「纯账号」状态与不触达发布域的 handler（刷新账号/凭据、恢复缓存应用、
 * 进入/取消绑定模式）；跨域 handler（selectAppForStore / fetchAppsForStore / resetStoreState /
 * switchAccount / handleRemoveAccount / bindStoreAccountInline）仍留在 App 做 wiring。从 App.tsx 抽出，行为不变。
 */
export function useStoreAccounts() {
  const t = useT();
  const [accounts, setAccounts] = useState<Record<StoreKind, BoundAccount[]>>({ google: [], apple: [] });
  const [activeAccountId, setActiveAccountId] = useState<Record<StoreKind, string>>({ google: "", apple: "" });
  const [credentialSummaries, setCredentialSummaries] =
    useState<Record<string, CredentialSummary[]>>({ google: [], apple: [], global: [] });
  const [apps, setApps] = useState<Record<StoreKind, StoreApp[]>>({ google: [], apple: [] });
  const [selectedApps, setSelectedApps] = useState<Record<StoreKind, string>>({ google: "", apple: "" });
  const [appListMessages, setAppListMessages] = useState<Record<StoreKind, string>>({ google: "", apple: "" });
  const [googleNotice, setGoogleNotice] = useState<GoogleAccountNotice | null>(null);
  const [accountCacheReady, setAccountCacheReady] = useState(false);
  const autoFetchedApps = useRef<Record<StoreKind, boolean>>({ google: false, apple: false });
  const bindingAppsFetchedRef = useRef<Record<StoreKind, boolean>>({ google: false, apple: false });

  // 供异步流程（fetchAppsForStore）同步读取最新选中应用，避免清空仍有效的选择。
  const selectedAppsRef = useRef(selectedApps);
  useEffect(() => {
    selectedAppsRef.current = selectedApps;
  }, [selectedApps]);
  // 供 fetchAppsForStore 在 await 后复核账号是否已切换，丢弃上一账号的在途结果。
  const activeAccountIdRef = useRef(activeAccountId);
  useEffect(() => {
    activeAccountIdRef.current = activeAccountId;
  }, [activeAccountId]);

  const refreshCredentialSummaries = useCallback(async () => {
    if (!appApi) return null;
    const [google, apple, global] = await Promise.all([
      appApi.getCredentialSummary("google"),
      appApi.getCredentialSummary("apple"),
      appApi.getCredentialSummary("global")
    ]);
    const next = { google, apple, global };
    setCredentialSummaries(next);
    return next;
  }, []);

  const restoreCachedApps = useCallback(
    (cached: StoreAppCacheMap | null | undefined, activeIds: Record<StoreKind, string>) => {
      if (!cached) return false;
      // 在 updater 外先算好:React 可能稍后才执行 updater,在里面置位会让返回值总是 false
      const restoredApps: Partial<Record<StoreKind, StoreApp[]>> = {};
      for (const store of ["google", "apple"] as StoreKind[]) {
        const accountId = activeIds[store];
        const record = accountId ? cached[store]?.[accountId] : undefined;
        if (record?.apps?.length) restoredApps[store] = record.apps;
      }
      const restored = Object.keys(restoredApps).length > 0;
      if (restored) setApps((current) => ({ ...current, ...restoredApps }));
      setAppListMessages((current) => {
        const next = { ...current };
        for (const store of ["google", "apple"] as StoreKind[]) {
          const accountId = activeIds[store];
          const record = accountId ? cached[store]?.[accountId] : undefined;
          if (record) {
            next[store] = t("status.cachedAppsRestored", {
              count: record.apps.length || 0,
              account: record.account.label || storeLabels[store]
            });
          }
        }
        return next;
      });
      return restored;
    },
    [t]
  );

  const refreshAccounts = useCallback(async () => {
    if (!appApi) return null;
    const index = await appApi.listAccounts();
    const nextAccounts: Record<StoreKind, BoundAccount[]> = {
      google: index.google?.accounts || [],
      apple: index.apple?.accounts || []
    };
    const nextActive: Record<StoreKind, string> = {
      google: index.google?.activeAccountId || "",
      apple: index.apple?.activeAccountId || ""
    };
    setAccounts(nextAccounts);
    setActiveAccountId(nextActive);
    return { accounts: nextAccounts, activeAccountId: nextActive } satisfies {
      accounts: Record<StoreKind, BoundAccount[]>;
      activeAccountId: Record<StoreKind, string>;
    };
  }, []);

  return {
    accounts,
    setAccounts,
    activeAccountId,
    setActiveAccountId,
    credentialSummaries,
    setCredentialSummaries,
    apps,
    setApps,
    selectedApps,
    setSelectedApps,
    appListMessages,
    setAppListMessages,
    googleNotice,
    setGoogleNotice,
    accountCacheReady,
    setAccountCacheReady,
    autoFetchedApps,
    bindingAppsFetchedRef,
    selectedAppsRef,
    activeAccountIdRef,
    refreshCredentialSummaries,
    restoreCachedApps,
    refreshAccounts
  };
}

export type StoreAccountsState = ReturnType<typeof useStoreAccounts>;
