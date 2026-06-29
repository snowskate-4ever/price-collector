import { appendLog } from "../shared/event-log";
import type { BackgroundMessage } from "../shared/types";

function actionLabel(type: BackgroundMessage["type"]): string {
  switch (type) {
    case "CONNECT":
      return "Подключение";
    case "STATUS":
      return "Проверка статуса";
    case "GET_CONFIG":
      return "Загрузка config";
    case "START_COLLECTION":
      return "Сбор прайсов";
    case "OPEN_SUPPLIER_SITE":
      return "Сайт поставщика";
    case "COLLECT_WEB_SUPPLIER":
      return "Сбор с сайта";
    case "RETRY_PENDING_UPLOAD":
      return "Повтор загрузки";
    case "GO_AND_UPLOAD_PRICELIST":
      return "Перейти и загрузить прайс";
    case "UPLOAD_FILE":
      return "Загрузка файла";
    case "GET_ACTIVE_TAB_CONTEXT":
      return "Контекст вкладки";
    default:
      return type;
  }
}

function successDetail(
  type: BackgroundMessage["type"],
  data: unknown,
): string | undefined {
  if (!data || typeof data !== "object") {
    return undefined;
  }
  const record = data as Record<string, unknown>;

  switch (type) {
    case "CONNECT":
      return `${record.siteName} (${record.userName})`;
    case "GET_CONFIG": {
      const suppliers = record.suppliers;
      return Array.isArray(suppliers)
        ? `Поставщиков: ${suppliers.length}`
        : undefined;
    }
    case "COLLECT_WEB_SUPPLIER":
    case "RETRY_PENDING_UPLOAD":
    case "GO_AND_UPLOAD_PRICELIST":
    case "UPLOAD_FILE":
      return String(record.original_name || "");
    case "OPEN_SUPPLIER_SITE":
      return String(record.supplierName || "");
    case "START_COLLECTION": {
      const suppliers = record.suppliers;
      return Array.isArray(suppliers)
        ? `Обработано: ${suppliers.length}`
        : undefined;
    }
    default:
      return undefined;
  }
}

export async function logActionStart(type: BackgroundMessage["type"]): Promise<void> {
  if (
    type === "GET_EVENT_LOG" ||
    type === "CLEAR_EVENT_LOG" ||
    type === "LOG_EVENT" ||
    type === "GET_COLLECTION_STATE" ||
    type === "GET_ACTIVE_TAB_CONTEXT" ||
    type === "GET_PENDING_UPLOAD" ||
    type === "STATUS" ||
    type.startsWith("MC_BRIDGE_")
  ) {
    return;
  }
  await appendLog({
    level: "info",
    message: `${actionLabel(type)}…`,
  });
}

export async function logActionSuccess(
  type: BackgroundMessage["type"],
  data?: unknown,
): Promise<void> {
  if (
    type === "GET_EVENT_LOG" ||
    type === "CLEAR_EVENT_LOG" ||
    type === "LOG_EVENT" ||
    type === "GET_COLLECTION_STATE" ||
    type === "GET_ACTIVE_TAB_CONTEXT" ||
    type === "GET_PENDING_UPLOAD" ||
    type === "STATUS" ||
    type.startsWith("MC_BRIDGE_")
  ) {
    return;
  }
  await appendLog({
    level: "ok",
    message: `${actionLabel(type)}: OK`,
    detail: successDetail(type, data),
  });
}

export async function logActionError(
  type: BackgroundMessage["type"],
  error: string,
): Promise<void> {
  if (
    type === "GET_EVENT_LOG" ||
    type === "CLEAR_EVENT_LOG" ||
    type === "LOG_EVENT" ||
    type === "GET_COLLECTION_STATE" ||
    type === "GET_ACTIVE_TAB_CONTEXT" ||
    type === "GET_PENDING_UPLOAD" ||
    type === "STATUS" ||
    type.startsWith("MC_BRIDGE_")
  ) {
    return;
  }
  await appendLog({
    level: "error",
    message: `${actionLabel(type)}: ${error}`,
  });
}
