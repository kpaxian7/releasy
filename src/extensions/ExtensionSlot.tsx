import { useEffect, useState } from "react";
import { useI18n } from "../i18n";
import {
  getWorkbenchExtensions,
  subscribeWorkbenchExtensions,
  type WorkbenchExtensionContext,
  type WorkbenchExtensionSlot
} from "./registry";

interface ExtensionSlotProps {
  slot: WorkbenchExtensionSlot;
  context: WorkbenchExtensionContext;
}

export function ExtensionSlot({ slot, context }: ExtensionSlotProps) {
  const { language } = useI18n();
  const [, setRevision] = useState(0);

  useEffect(() => {
    return subscribeWorkbenchExtensions(() => setRevision((r) => r + 1));
  }, []);

  const extensions = getWorkbenchExtensions(slot);
  if (extensions.length === 0) return null;

  return (
    <div className="uc-extension-slot" data-slot={slot}>
      {extensions.map((ext) => (
        <section className="uc-card" key={ext.id}>
          <header className="uc-card-head">
            <h3>{ext.title[language] || ext.title.en}</h3>
          </header>
          <div className="uc-card-body">{ext.render(context)}</div>
        </section>
      ))}
    </div>
  );
}
