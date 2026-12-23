import type { ReactNode } from "react";
import type { MetadataPair } from "../console/unified";
import type { StoreKind } from "../types";

/**
 * 工作台通用扩展插槽注册表：
 * 核心保持中立，外部扩展或可选插件可在应用入口通过 registerWorkbenchExtension 向四步工作台挂载附加面板。
 */
export type WorkbenchExtensionSlot =
  | "step1:extra"
  | "step2:extra"
  | "step3:extra"
  | "step4:extra";

export interface WorkbenchExtensionContext {
  activeLocale: string;
  presentStores: StoreKind[];
  pair: MetadataPair;
  readOnly: boolean;
}

export interface WorkbenchExtension {
  id: string;
  slot: WorkbenchExtensionSlot;
  title: { "zh-CN": string; en: string };
  render: (ctx: WorkbenchExtensionContext) => ReactNode;
}

const registry = new Map<string, WorkbenchExtension>();
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of listeners) listener();
}

export function registerWorkbenchExtension(extension: WorkbenchExtension): () => void {
  registry.set(extension.id, extension);
  notifyListeners();
  return () => {
    if (registry.delete(extension.id)) {
      notifyListeners();
    }
  };
}

export function subscribeWorkbenchExtensions(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getWorkbenchExtensions(slot?: WorkbenchExtensionSlot): WorkbenchExtension[] {
  const all = Array.from(registry.values());
  return slot ? all.filter((ext) => ext.slot === slot) : all;
}
