import type { CollectionState, SupplierConfig, SupplierProgress } from "../shared/types";
import { formatLogTime, type LogEntry } from "../shared/event-log";
import {
  backendLoginUrl,
  filesPageUrl,
  withTimeout,
  API_TIMEOUT_MS,
  supplierModeLabel,
  isExtensionWebSupplier,
  resolveSupplierBrowseUrl,
} from "../shared/utils";
import { requestHostPermission } from "../shared/permissions";

const siteUrlInput = document.getElementById("site-url") as HTMLInputElement;
const btnConnect = document.getElementById("btn-connect") as HTMLButtonElement;
const btnStatus = document.getElementById("btn-status") as HTMLButtonElement;
const btnLogin = document.getElementById("btn-login") as HTMLButtonElement;
const btnCollect = document.getElementById("btn-collect") as HTMLButtonElement;
const btnPickFile = document.getElementById("btn-pick-file") as HTMLButtonElement;
const btnRefreshSuppliers = document.getElementById(
  "btn-refresh-suppliers",
) as HTMLButtonElement;
const manualSupplier = document.getElementById(
  "manual-supplier",
) as HTMLSelectElement;
const filePicker = document.getElementById(
  "local-file-picker",
) as HTMLInputElement;
const connectionStatus = document.getElementById(
  "connection-status",
) as HTMLDivElement;
const progressList = document.getElementById("progress-list") as HTMLUListElement;
const eventLogList = document.getElementById("event-log") as HTMLUListElement;
const btnRefreshLog = document.getElementById("btn-refresh-log") as HTMLButtonElement;
const btnClearLog = document.getElementById("btn-clear-log") as HTMLButtonElement;
const filesLink = document.getElementById("files-link") as HTMLAnchorElement;
const pendingUploadCard = document.getElementById("pending-upload-card") as HTMLElement;
const pendingUploadInfo = document.getElementById("pending-upload-info") as HTMLParagraphElement;
const btnGoUpload = document.getElementById("btn-go-upload") as HTMLButtonElement;

let pollTimer: number | null = null;
let backendUrl = "";
let isConnected = false;
let activeTabSupplierId: number | null = null;

function sendMessage<T>(
  message: object,
  timeoutMs = API_TIMEOUT_MS,
): Promise<{ ok: boolean; data?: T; error?: string }> {
  const request = new Promise<{ ok: boolean; data?: T; error?: string }>((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(response ?? { ok: false, error: "Пустой ответ от расширения" });
    });
  });

  return withTimeout(
    request,
    timeoutMs,
    "Таймаут ожидания ответа расширения. Обновите расширение и страницу Shop-Script (F5).",
  ).catch((error) => ({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  }));
}

function setStatus(text: string, kind: "ok" | "error" | "neutral" | "warn") {
  connectionStatus.textContent = text;
  connectionStatus.className = `status ${kind}`;
}

function shouldOpenBackendOnError(message: string): boolean {
  return /вкладк|bridge|shop-script|webasyst|f5|сессия|истекла|не найдена/i.test(
    message,
  );
}

async function showCachedSuppliersOffline(warning: string) {
  const stored = await chrome.storage.local.get("suppliersCache");
  const suppliers = (stored.suppliersCache as SupplierConfig[]) || [];
  if (!suppliers.length) {
    return false;
  }
  setStatus(warning, "warn");
  await refreshActiveTabContext();
  renderSupplierConfig(suppliers);
  fillManualSupplierSelect(suppliers);
  btnRefreshSuppliers.disabled = false;
  btnCollect.disabled = suppliers.length === 0;
  return true;
}

function logFromPopup(
  level: LogEntry["level"],
  message: string,
  detail?: string,
): void {
  void sendMessage({ type: "LOG_EVENT", level, message, detail }).then(() =>
    loadEventLog(),
  );
}

function renderEventLog(entries: LogEntry[]) {
  eventLogList.innerHTML = "";
  if (!entries.length) {
    eventLogList.innerHTML = '<li class="supplier-meta">Пока пусто</li>';
    return;
  }

  for (const entry of entries) {
    const li = document.createElement("li");
    const head = document.createElement("div");
    head.className = "log-head";

    const badge = document.createElement("span");
    badge.className = `badge ${entry.level === "ok" ? "success" : entry.level}`;
    badge.textContent = entry.level;
    head.appendChild(badge);

    const time = document.createElement("span");
    time.className = "log-time";
    time.textContent = formatLogTime(entry.at);
    head.appendChild(time);

    const msg = document.createElement("span");
    msg.className = "log-msg";
    msg.textContent = entry.message;
    head.appendChild(msg);

    li.appendChild(head);

    if (entry.detail) {
      const detail = document.createElement("div");
      detail.className = "log-detail";
      detail.textContent = entry.detail;
      li.appendChild(detail);
    }

    eventLogList.appendChild(li);
  }
}

async function refreshPendingUploadCard(): Promise<void> {
  const response = await sendMessage<{
    supplierId: number;
    supplierName: string;
    fileName: string;
    savedAt: string;
  } | null>({ type: "GET_PENDING_UPLOAD" });

  const pending = response.ok ? response.data : null;
  if (pending?.fileName) {
    pendingUploadCard.hidden = false;
    pendingUploadInfo.textContent = `${pending.supplierName}: ${pending.fileName}`;
  } else {
    pendingUploadCard.hidden = true;
    pendingUploadInfo.textContent = "";
  }
}

async function goAndUploadFromPopup(): Promise<void> {
  btnGoUpload.disabled = true;
  setStatus("Открытие Shop-Script и загрузка прайса…", "neutral");
  await loadEventLog();

  const response = await sendMessage<{
    original_name: string;
    supplierName: string;
  }>({ type: "GO_AND_UPLOAD_PRICELIST" }, 180_000);

  await loadEventLog();

  if (!response.ok) {
    setStatus(response.error || "Ошибка загрузки", "error");
    logFromPopup("error", "Перейти и загрузить прайс", response.error);
    btnGoUpload.disabled = false;
    return;
  }

  setStatus(
    `Загружено (${response.data?.supplierName}): ${response.data?.original_name}`,
    "ok",
  );
  await refreshPendingUploadCard();
  btnGoUpload.disabled = false;
}

async function loadEventLog() {
  const response = await sendMessage<LogEntry[]>({ type: "GET_EVENT_LOG" });
  if (response.ok && response.data) {
    renderEventLog(response.data);
  }
}

function renderCollectionProgress(suppliers: SupplierProgress[]) {
  progressList.innerHTML = "";
  if (!suppliers.length) {
    progressList.innerHTML = "<li>Нет активного сбора</li>";
    return;
  }
  for (const item of suppliers) {
    const li = document.createElement("li");
    const badge = document.createElement("span");
    badge.className = `badge ${item.status}`;
    badge.textContent = item.status;
    li.appendChild(badge);
    li.appendChild(document.createTextNode(item.supplierName));
    if (item.message) {
      const msg = document.createElement("div");
      msg.className = "supplier-meta";
      msg.textContent = item.message;
      li.appendChild(msg);
    }
    progressList.appendChild(li);
  }
}

function renderSupplierConfig(suppliers: SupplierConfig[], fromSpaCache = false) {
  progressList.innerHTML = "";

  if (fromSpaCache) {
    const note = document.createElement("li");
    note.className = "supplier-meta";
    note.textContent =
      "Список из кэша SPA (action=config недоступен). Обновите #/suppliers и нажмите «Обновить».";
    progressList.appendChild(note);
  }

  if (!suppliers.length) {
    const hint = document.createElement("li");
    hint.className = "supplier-meta";
    hint.textContent =
      "Поставщиков для сбора нет (это нормально). Включите «Участвует в сборе расширением» в Поставщики → Настройки файла.";
    progressList.appendChild(hint);
    return;
  }

  for (const supplier of suppliers) {
    const fa = supplier.file_acquisition;
    const li = document.createElement("li");
    li.className = "supplier-row";

    const head = document.createElement("div");
    head.className = "supplier-row-head";

    const badge = document.createElement("span");
    badge.className = "badge success";
    badge.textContent = "вкл";
    head.appendChild(badge);

    const title = document.createElement("span");
    title.className = "supplier-name";
    title.textContent = supplier.name;
    head.appendChild(title);

    li.appendChild(head);

    const meta = document.createElement("div");
    meta.className = "supplier-meta";
    const mode = supplierModeLabel(fa?.source_mode);
    const parts = [mode];
    if (fa?.local_path) {
      parts.push(`путь: ${fa.local_path}`);
    }
    if (fa?.site_url) {
      parts.push(`сайт: ${resolveSupplierBrowseUrl(fa)}`);
    }
    meta.textContent = parts.join(" · ");
    li.appendChild(meta);

    if (isExtensionWebSupplier(supplier)) {
      const actions = document.createElement("div");
      actions.className = "supplier-actions";

      const onSite = activeTabSupplierId === supplier.id;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = onSite ? "primary compact" : "secondary compact";
      btn.textContent = onSite
        ? "Собрать файл прайсов"
        : "Перейти на сайт";
      btn.dataset.supplierId = String(supplier.id);
      btn.addEventListener("click", () => {
        if (onSite) {
          void collectWebSupplierFromPopup(supplier, btn);
        } else {
          void openSupplierSiteFromPopup(supplier, btn);
        }
      });
      actions.appendChild(btn);
      li.appendChild(actions);
    }

    progressList.appendChild(li);
  }
}

async function refreshActiveTabContext(): Promise<void> {
  const response = await sendMessage<{
    matchedSupplierId: number | null;
  }>({ type: "GET_ACTIVE_TAB_CONTEXT" });
  activeTabSupplierId = response.ok
    ? response.data?.matchedSupplierId ?? null
    : null;
}

async function openSupplierSiteFromPopup(
  supplier: SupplierConfig,
  btn: HTMLButtonElement,
) {
  const fa = supplier.file_acquisition;
  const siteUrl = fa.site_url?.trim();
  if (!siteUrl) {
    setStatus("Не указан URL сайта поставщика", "error");
    return;
  }
  const browseUrl = resolveSupplierBrowseUrl(fa);

  btn.disabled = true;
  setStatus("Открытие сайта поставщика…", "neutral");

  try {
    await requestHostPermission(siteUrl);
    const tab = await chrome.tabs.create({ url: browseUrl, active: true });
    if (!tab.id) {
      throw new Error("Не удалось открыть вкладку");
    }

    const response = await sendMessage<{ supplierName: string }>({
      type: "OPEN_SUPPLIER_SITE",
      supplierId: supplier.id,
      tabId: tab.id,
    });

    if (!response.ok) {
      setStatus(response.error || "Не удалось открыть сайт", "error");
      btn.disabled = false;
      return;
    }

    setStatus(
      `Сайт ${response.data?.supplierName || supplier.name} открыт. Пройдите антибот и нажмите «Собрать файл прайсов».`,
      "ok",
    );
    window.close();
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    setStatus(msg, "error");
    logFromPopup("error", "Переход на сайт поставщика", msg);
    btn.disabled = false;
  }
}

async function collectWebSupplierFromPopup(
  supplier: SupplierConfig,
  btn: HTMLButtonElement,
) {
  const siteUrl = supplier.file_acquisition.site_url?.trim();
  if (!siteUrl) {
    setStatus("Не указан URL сайта поставщика", "error");
    return;
  }

  btn.disabled = true;
    setStatus("Скачивание прайса… Нажмите «Экспорт» на сайте, если файл не скачается сам.", "neutral");

  try {
    await requestHostPermission(siteUrl);
    const response = await sendMessage<{
      original_name: string;
      supplierName: string;
    }>(
      {
        type: "COLLECT_WEB_SUPPLIER",
        supplierId: supplier.id,
      },
      180_000,
    );

    if (!response.ok) {
      setStatus(response.error || "Ошибка сбора", "error");
      logFromPopup("error", "Сбор с сайта", response.error);
      if (/shop-script|мотокомфорт|motocomfort|войдите|сессия/i.test(response.error || "")) {
        void sendMessage({ type: "OPEN_BACKEND_TAB" });
      }
      btn.disabled = false;
      return;
    }

    setStatus(
      `Загружено (${response.data?.supplierName}): ${response.data?.original_name}`,
      "ok",
    );
    await loadEventLog();
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    setStatus(msg, "error");
    logFromPopup("error", "Сбор с сайта", msg);
    btn.disabled = false;
  }
}

function fillManualSupplierSelect(suppliers: SupplierConfig[]) {
  manualSupplier.innerHTML = "";

  for (const supplier of suppliers) {
    const option = document.createElement("option");
    option.value = String(supplier.id);
    option.textContent = supplier.name;
    manualSupplier.appendChild(option);
  }

  if (!suppliers.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "— нет поставщиков —";
    manualSupplier.appendChild(option);
  }
}

async function loadSupplierList() {
  if (!isConnected) {
    progressList.innerHTML =
      "<li>Подключитесь к сайту, чтобы увидеть поставщиков</li>";
    return;
  }

  const response = await sendMessage<{ suppliers: SupplierConfig[]; status?: string }>({
    type: "GET_CONFIG",
  });

  if (!response.ok || !response.data) {
    progressList.innerHTML = `<li class="supplier-meta">${response.error || "Не удалось загрузить config"}</li>`;
    return;
  }

  const suppliers = response.data.suppliers ?? [];
  const fromCache =
    String(response.data.status || "").includes("spa_cache") ||
    String(response.data.status || "").includes("cached_offline");
  await refreshActiveTabContext();
  renderSupplierConfig(suppliers, fromCache);
  fillManualSupplierSelect(suppliers);

  if (String(response.data.status || "").includes("cached_offline")) {
    setStatus(
      "Данные из кэша. Для загрузки на сервер откройте Shop-Script (F5) и нажмите «Подключить».",
      "warn",
    );
  }

  btnCollect.disabled = suppliers.length === 0;
}

async function loadSiteUrl() {
  const stored = await chrome.storage.local.get("siteUrl");
  siteUrlInput.value = stored.siteUrl || "https://motocomfort.ru";
}

async function refreshStatus() {
  const response = await sendMessage<{
    connected: boolean;
    userName?: string;
    siteName?: string;
    hasSuppliersRight?: boolean;
    backendUrl?: string;
    error?: string;
  }>({ type: "STATUS" });

  isConnected = Boolean(response.ok && response.data?.connected);

  if (!isConnected) {
    const err =
      response.data?.error ||
      response.error ||
      "Не подключено. Войдите в бэкенд Webasyst в Chrome и нажмите «Подключить».";
    const shown = await showCachedSuppliersOffline(err);
    if (!shown) {
      setStatus(err, "error");
      btnCollect.disabled = true;
      btnPickFile.disabled = true;
      manualSupplier.disabled = true;
      btnRefreshSuppliers.disabled = true;
      progressList.innerHTML =
        "<li>Подключитесь к сайту, чтобы увидеть поставщиков</li>";
    } else {
      btnPickFile.disabled = true;
      manualSupplier.disabled = false;
    }
    return;
  }

  backendUrl = response.data!.backendUrl || "";
  if (backendUrl) {
    filesLink.href = filesPageUrl(backendUrl);
  }

  const rights = response.data!.hasSuppliersRight ? "есть права" : "нет прав";
  setStatus(
    `Подключено: ${response.data!.siteName} (${response.data!.userName}, ${rights})`,
    "ok",
  );
  btnPickFile.disabled = false;
  manualSupplier.disabled = false;
  btnRefreshSuppliers.disabled = false;

  await loadSupplierList();
}

async function pollCollectionState() {
  const response = await sendMessage<CollectionState>({
    type: "GET_COLLECTION_STATE",
  });
  if (!response.ok || !response.data) {
    return;
  }

  if (response.data.running && response.data.suppliers.length) {
    renderCollectionProgress(response.data.suppliers);
    btnCollect.disabled = true;
    if (pollTimer === null) {
      pollTimer = window.setInterval(pollCollectionState, 1000);
    }
    return;
  }

  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }

  if (isConnected) {
    await loadSupplierList();
  }
}

btnConnect.addEventListener("click", async () => {
  btnConnect.disabled = true;
  btnCollect.disabled = true;
  setStatus("Подключение…", "neutral");
  try {
    const response = await sendMessage(
      {
        type: "CONNECT",
        siteUrl: siteUrlInput.value,
      },
      45_000,
    );
    if (!response.ok) {
      const err = response.error || "Ошибка подключения";
      setStatus(
        shouldOpenBackendOnError(err)
          ? `${err} Откройте Shop-Script (plugin=madmdfactory), F5, войдите и повторите «Подключить».`
          : err,
        "error",
      );
      return;
    }
    await refreshStatus();
  } finally {
    btnConnect.disabled = false;
  }
});

btnStatus.addEventListener("click", () => refreshStatus());

btnRefreshSuppliers.addEventListener("click", () => loadSupplierList());

btnRefreshLog.addEventListener("click", () => loadEventLog());

btnClearLog.addEventListener("click", async () => {
  await sendMessage({ type: "CLEAR_EVENT_LOG" });
  await loadEventLog();
});

btnLogin.addEventListener("click", () => {
  const url = backendLoginUrl(siteUrlInput.value || "https://motocomfort.ru");
  chrome.tabs.create({ url });
});

btnGoUpload.addEventListener("click", () => {
  void goAndUploadFromPopup();
});

btnCollect.addEventListener("click", async () => {
  btnCollect.disabled = true;
  setStatus("Сбор прайсов…", "neutral");
  const response = await sendMessage<CollectionState>({ type: "START_COLLECTION" });
  if (!response.ok) {
    setStatus(response.error || "Ошибка сбора", "error");
    btnCollect.disabled = false;
    return;
  }
  if (response.data) {
    renderCollectionProgress(response.data.suppliers);
  }
  await refreshStatus();
  await pollCollectionState();
});

btnPickFile.addEventListener("click", () => {
  filePicker.click();
});

filePicker.addEventListener("change", async () => {
  const file = filePicker.files?.[0];
  if (!file) {
    return;
  }
  const supplierId = Number(manualSupplier.value);
  if (!supplierId) {
    setStatus("Выберите поставщика", "error");
    return;
  }

  setStatus("Загрузка файла…", "neutral");
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const fileBase64 = btoa(binary);

  const response = await sendMessage<{ original_name: string }>({
    type: "UPLOAD_FILE",
    supplierId,
    fileName: file.name,
    fileBase64,
  });

  if (!response.ok) {
    setStatus(response.error || "Ошибка загрузки", "error");
    return;
  }

  setStatus(`Загружено: ${response.data?.original_name || file.name}`, "ok");
  filePicker.value = "";
});

document.addEventListener("DOMContentLoaded", async () => {
  await loadSiteUrl();
  await loadEventLog();
  await refreshPendingUploadCard();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.eventLog) {
      renderEventLog((changes.eventLog.newValue as LogEntry[]) || []);
    }
    if (area === "local" && changes.pendingUpload) {
      void refreshPendingUploadCard();
    }
  });

  const session = await chrome.storage.local.get("session");
  if (session.session) {
    await refreshStatus();
  } else {
    setStatus("Нажмите «Подключить»", "neutral");
    btnCollect.disabled = true;
    btnRefreshSuppliers.disabled = true;
    progressList.innerHTML =
      "<li>Подключитесь к сайту, чтобы увидеть поставщиков</li>";
  }
  await pollCollectionState();
});
