import { ApiError, connect, status, config, upload, ensureConnected } from "./api-client";
import { runCollection, uploadPickedFile } from "./collection-runner";
import {
  getCollectionState,
  getSession,
  getSiteUrl,
  setSiteUrl,
  setSuppliersCache,
  getSuppliersCache,
  getPendingUpload,
} from "../shared/storage";
import type { BackgroundMessage } from "../shared/types";
import { coerceBool, extractSuppliersRight, extractUserRecord } from "../shared/utils";
import {
  collectWebSupplier,
  getActiveTabSupplierContext,
  openSupplierSite,
  focusBackendTab,
  retryPendingUpload,
  goAndUploadPendingPricelist,
} from "./web-supplier";
import { appendLog, clearLog, getLog } from "../shared/event-log";
import { logActionError, logActionStart, logActionSuccess } from "./message-log";

async function handleConnect(siteUrl: string) {
  const data = await connect(siteUrl);
  const payload = data as unknown as Record<string, unknown>;
  const userRecord = extractUserRecord(payload);
  const session = await getSession();

  return {
    connected: true,
    siteName: data.site?.name ?? session?.siteName ?? "Motocomfort",
    userName: String(
      userRecord?.name ?? data.user?.name ?? session?.userName ?? "Пользователь",
    ),
    hasSuppliersRight: coerceBool(
      extractSuppliersRight(userRecord, payload) ?? session?.hasSuppliersRight,
    ),
    backendUrl: data.site?.backend_url ?? session?.backendUrl ?? "",
    pluginVersion: data.plugin_version ?? "",
  };
}

async function handleStatus() {
  const session = await getSession();
  if (!session) {
    return {
      connected: false,
      error: "Нажмите «Подключить» (вкладка Shop-Script должна быть открыта).",
    };
  }

  try {
    const data = await status();
    const hasRight = coerceBool(
      data.has_suppliers_right ?? session.hasSuppliersRight,
    );
    return {
      connected: data.connected && hasRight,
      userName: data.user_name || session.userName,
      hasSuppliersRight: hasRight,
      backendUrl: session.backendUrl,
      siteName: session.siteName,
      error:
        data.connected && !hasRight
          ? "Нет прав plugin.madmdfactory.suppliers"
          : undefined,
    };
  } catch (error) {
    const message = error instanceof ApiError ? error.message : String(error);
    return { connected: false, error: message };
  }
}

chrome.runtime.onMessage.addListener((message: BackgroundMessage, sender, sendResponse) => {
  const action = message.type;

  const respond = async () => {

    if (action === "GET_EVENT_LOG") {
      return { ok: true, data: await getLog() };
    }
    if (action === "CLEAR_EVENT_LOG") {
      await clearLog();
      return { ok: true, data: [] };
    }
    if (action === "LOG_EVENT") {
      const { level, message: text, detail } = message as Extract<
        BackgroundMessage,
        { type: "LOG_EVENT" }
      >;
      await appendLog({ level, message: text, detail });
      return { ok: true };
    }

    await logActionStart(action);

    try {
      switch (message.type) {
        case "CONNECT": {
          await setSiteUrl(message.siteUrl);
          const result = await handleConnect(message.siteUrl);
          return { ok: true, data: result };
        }
        case "STATUS": {
          const result = await handleStatus();
          return { ok: true, data: result };
        }
        case "START_COLLECTION": {
          const state = await runCollection();
          return { ok: true, data: state };
        }
        case "GET_COLLECTION_STATE": {
          const state = await getCollectionState();
          return { ok: true, data: state };
        }
        case "GET_CONFIG": {
          try {
            await ensureConnected();
            const cfg = await config();
            await setSuppliersCache(cfg.suppliers);
            return { ok: true, data: cfg };
          } catch (error) {
            const cached = await getSuppliersCache();
            if (cached.length) {
              return {
                ok: true,
                data: {
                  generated_at: new Date().toISOString(),
                  suppliers: cached,
                  status: "cached_offline",
                },
              };
            }
            throw error;
          }
        }
        case "OPEN_SUPPLIER_SITE": {
          const { supplierId, tabId } = message as Extract<
            BackgroundMessage,
            { type: "OPEN_SUPPLIER_SITE" }
          >;
          const result = await openSupplierSite(supplierId, tabId);
          return { ok: true, data: result };
        }
        case "COLLECT_WEB_SUPPLIER": {
          const { supplierId, tabId } = message as Extract<
            BackgroundMessage,
            { type: "COLLECT_WEB_SUPPLIER" }
          >;
          const result = await collectWebSupplier(
            supplierId,
            tabId ?? sender.tab?.id,
          );
          return { ok: true, data: result };
        }
        case "RETRY_PENDING_UPLOAD": {
          const { supplierId } = message as Extract<
            BackgroundMessage,
            { type: "RETRY_PENDING_UPLOAD" }
          >;
          const result = await retryPendingUpload(supplierId);
          return { ok: true, data: result };
        }
        case "GO_AND_UPLOAD_PRICELIST": {
          const { supplierId } = message as Extract<
            BackgroundMessage,
            { type: "GO_AND_UPLOAD_PRICELIST" }
          >;
          const result = await goAndUploadPendingPricelist(supplierId);
          return { ok: true, data: result };
        }
        case "GET_PENDING_UPLOAD": {
          const pending = await getPendingUpload();
          return { ok: true, data: pending };
        }
        case "GET_ACTIVE_TAB_CONTEXT": {
          const ctx = await getActiveTabSupplierContext();
          return { ok: true, data: ctx };
        }
        case "OPEN_BACKEND_TAB": {
          await focusBackendTab();
          return { ok: true };
        }
        case "UPLOAD_FILE": {
          const { supplierId, fileName, fileBase64, sourceUrl } = message as {
            type: "UPLOAD_FILE";
            supplierId: number;
            fileName: string;
            fileBase64: string;
            sourceUrl?: string;
          };
          const bytes = Uint8Array.from(atob(fileBase64), (c) => c.charCodeAt(0));
          const result = await upload(
            supplierId,
            new Blob([bytes]),
            fileName,
            sourceUrl,
          );
          return { ok: true, data: result };
        }
        case "PICK_LOCAL_FILE": {
          return {
            ok: false,
            error: "Используйте file picker в popup",
          };
        }
        case "MC_BRIDGE_CONNECT": {
          await setSiteUrl(message.siteUrl);
          const result = await handleConnect(message.siteUrl);
          return { ok: true, data: { ...result, requestId: message.requestId } };
        }
        case "MC_BRIDGE_STATUS": {
          const result = await handleStatus();
          return { ok: true, data: { ...result, requestId: message.requestId } };
        }
        case "MC_BRIDGE_PING": {
          return {
            ok: true,
            data: {
              source: "motocomfort-pricelist",
              requestId: message.requestId,
            },
          };
        }
        default:
          return { ok: false, error: "Unknown message type" };
      }
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      return { ok: false, error: errMsg };
    }
  };

  respond().then((result) => {
    if (
      result?.ok &&
      action !== "GET_EVENT_LOG" &&
      action !== "CLEAR_EVENT_LOG" &&
      action !== "LOG_EVENT"
    ) {
      void logActionSuccess(action, result.data);
    } else if (!result?.ok && result?.error) {
      void logActionError(action, result.error);
    }
    sendResponse(result);
  });
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  // Session is established only when user clicks Connect in popup.
});

export { uploadPickedFile };
