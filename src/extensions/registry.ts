import type { ReactNode } from "react";
import type { MetadataPair } from "../console/unified";
import type { StoreKind } from "../types";

/**
 * Open-Core 工作台插件扩展点注册表：
 * Apache-2.0 开源核心保持零商业耦合；外部或商业版（如 Releasy Pro 的 ASO 优化建议、商店截图工坊）
 * 可在应用启动入口通过 registerWorkbenchExtension 挂载可选能力面板，无需侵入核心四步发布组件。
 */
export type WorkbenchExtensionSlot =
  | "step1:aso-advisor"
  | "step2:notes-assistant"
  | "step3:graphics-studio"
  | "step4:preflight-extra";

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

export function registerWorkbenchExtension(extension: WorkbenchExtension): () => void {
  registry.set(extension.id, extension);
  return () => {
    registry.delete(extension.id);
  };
}

export function getWorkbenchExtensions(slot?: WorkbenchExtensionSlot): WorkbenchExtension[] {
  const all = Array.from(registry.values());
  return slot ? all.filter((ext) => ext.slot === slot) : all;
}
