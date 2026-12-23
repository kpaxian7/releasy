import { registerAccountsIpc } from "./accounts.js";
import { registerMetadataIpc } from "./metadata.js";
import { registerReleasesIpc } from "./releases.js";
import { registerScreenshotsIpc } from "./screenshots.js";
import { registerSecurityIpc } from "./security.js";
import { registerSystemIpc } from "./system.js";

export function registerAllIpcHandlers() {
  registerSecurityIpc();
  registerSystemIpc();
  registerAccountsIpc();
  registerMetadataIpc();
  registerScreenshotsIpc();
  registerReleasesIpc();
}
