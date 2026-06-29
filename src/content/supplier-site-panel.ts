let panelInitialized = false;

const PANEL_ID = "mc-pricelist-supplier-panel";

function ensureStyles() {
  if (document.getElementById("mc-pricelist-panel-style")) {
    return;
  }
  const style = document.createElement("style");
  style.id = "mc-pricelist-panel-style";
  style.textContent = `
    #${PANEL_ID} {
      position: fixed;
      bottom: 16px;
      right: 16px;
      z-index: 2147483646;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 12px;
      background: #1e3a5f;
      color: #fff;
      border-radius: 10px;
      box-shadow: 0 4px 20px rgba(0,0,0,.25);
      font: 13px/1.3 "Segoe UI", system-ui, sans-serif;
      max-width: min(420px, calc(100vw - 32px));
    }
    #${PANEL_ID} .mc-label {
      flex: 1;
      min-width: 0;
      opacity: .9;
      font-size: 12px;
    }
    #${PANEL_ID} .mc-label strong {
      display: block;
      color: #fff;
      font-size: 13px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    #${PANEL_ID} button {
      border: none;
      border-radius: 6px;
      padding: 8px 12px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      background: #2563eb;
      color: #fff;
      white-space: nowrap;
    }
    #${PANEL_ID} button:disabled {
      opacity: .6;
      cursor: wait;
    }
    #${PANEL_ID} .mc-status {
      font-size: 11px;
      margin-top: 4px;
      color: #bfdbfe;
    }
    #${PANEL_ID} .mc-status.warn {
      color: #fde68a;
    }
    #${PANEL_ID} .mc-status.ok {
      color: #bbf7d0;
    }
  `;
  document.documentElement.appendChild(style);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isUploadOnlyError(error: string): boolean {
  return /скачан, но загрузка/i.test(error);
}

function refreshPanelUi(
  supplierId: number,
  supplierName: string,
  pendingFileName?: string,
) {
  const btn = document.querySelector<HTMLButtonElement>("#mc-panel-collect");
  const statusEl = document.querySelector<HTMLDivElement>("#mc-panel-status");
  if (!btn || !statusEl) {
    return;
  }

  if (pendingFileName) {
    btn.textContent = "Перейти и загрузить прайс";
    btn.dataset.mode = "go-upload";
    statusEl.className = "mc-status warn";
    statusEl.textContent = `Прайс «${pendingFileName}» скачан. Нажмите «Перейти и загрузить прайс» или откройте popup расширения.`;
    return;
  }

  btn.textContent = "Собрать файл прайсов";
  btn.dataset.mode = "collect";
  statusEl.className = "mc-status";
  statusEl.textContent =
    "Нажмите «Собрать» — прайс CSV скачается автоматически (Каталог товаров → CSV)";
}

function renderPanel(supplierId: number, supplierName: string) {
  ensureStyles();

  let panel = document.getElementById(PANEL_ID);
  if (!panel) {
    panel = document.createElement("div");
    panel.id = PANEL_ID;
    document.documentElement.appendChild(panel);
  }

  panel.innerHTML = `
    <div class="mc-label">
      <span>Motocomfort — сбор прайса</span>
      <strong>${escapeHtml(supplierName)}</strong>
      <div class="mc-status" id="mc-panel-status">Нажмите «Собрать» — прайс CSV скачается автоматически</div>
    </div>
    <button type="button" id="mc-panel-collect" data-mode="collect">Собрать файл прайсов</button>
  `;

  const btn = panel.querySelector<HTMLButtonElement>("#mc-panel-collect");
  const statusEl = panel.querySelector<HTMLDivElement>("#mc-panel-status");

  chrome.runtime.sendMessage({ type: "GET_PENDING_UPLOAD" }, (response) => {
    const pending = response?.data as
      | { supplierId: number; fileName: string }
      | null
      | undefined;
    if (pending?.supplierId === supplierId && pending.fileName) {
      refreshPanelUi(supplierId, supplierName, pending.fileName);
    }
  });

  btn?.addEventListener("click", () => {
    if (!btn || btn.disabled) {
      return;
    }
    btn.disabled = true;
    const isGoUpload = btn.dataset.mode === "go-upload";
    const isRetry = btn.dataset.mode === "retry";
    if (statusEl) {
      statusEl.className = "mc-status";
      statusEl.textContent = isGoUpload
        ? "Открытие Shop-Script и загрузка…"
        : isRetry
          ? "Загрузка на motocomfort…"
          : "Скачивание прайса CSV…";
    }

    const messageType = isGoUpload
      ? "GO_AND_UPLOAD_PRICELIST"
      : isRetry
        ? "RETRY_PENDING_UPLOAD"
        : "COLLECT_WEB_SUPPLIER";

    chrome.runtime.sendMessage(
      isGoUpload || isRetry
        ? { type: messageType, supplierId }
        : { type: messageType, supplierId },
      (response) => {
        if (chrome.runtime.lastError) {
          if (statusEl) {
            statusEl.textContent = chrome.runtime.lastError.message || "Ошибка";
          }
          chrome.runtime.sendMessage({
            type: "LOG_EVENT",
            level: "error",
            message: "Сбор с панели на сайте",
            detail: chrome.runtime.lastError.message,
          });
          btn.disabled = false;
          return;
        }
        if (response?.ok) {
          if (statusEl) {
            statusEl.className = "mc-status ok";
            statusEl.textContent = `Загружено: ${response.data?.original_name || "файл"}`;
          }
          chrome.runtime.sendMessage({
            type: "LOG_EVENT",
            level: "ok",
            message: isGoUpload
              ? "Перейти и загрузить: OK"
              : isRetry
                ? "Повтор загрузки: OK"
                : "Сбор с панели: OK",
            detail: response.data?.original_name,
          });
          btn.textContent = "Готово";
          btn.dataset.mode = "done";
          return;
        }

        const err = response?.error || "Ошибка сбора";
        if (statusEl) {
          if (isUploadOnlyError(err)) {
            statusEl.className = "mc-status warn";
            const match = err.match(/«([^»]+)»/);
            refreshPanelUi(supplierId, supplierName, match?.[1]);
          } else {
            statusEl.className = "mc-status";
            statusEl.textContent = err;
          }
        }
        chrome.runtime.sendMessage({
          type: "LOG_EVENT",
          level: "error",
          message: "Сбор с панели на сайте",
          detail: err,
        });
        btn.disabled = false;
      },
    );
  });
}

if (!panelInitialized) {
  panelInitialized = true;

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "MC_SHOW_SUPPLIER_PANEL") {
      renderPanel(Number(message.supplierId), String(message.supplierName || ""));
    }
  });
}
