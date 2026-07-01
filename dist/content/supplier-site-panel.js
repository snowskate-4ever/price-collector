"use strict";
(() => {
  // src/content/supplier-site-panel.ts
  var panelInitialized = false;
  var PANEL_ID = "mc-pricelist-supplier-panel";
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
  function escapeHtml(text) {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function isUploadOnlyError(error) {
    return /скачан, но загрузка/i.test(error);
  }
  function refreshPanelUi(supplierId, supplierName, pendingFileName) {
    const btn = document.querySelector("#mc-panel-collect");
    const statusEl = document.querySelector("#mc-panel-status");
    if (!btn || !statusEl) {
      return;
    }
    if (pendingFileName) {
      btn.textContent = "\u041F\u0435\u0440\u0435\u0439\u0442\u0438 \u0438 \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044C \u043F\u0440\u0430\u0439\u0441";
      btn.dataset.mode = "go-upload";
      statusEl.className = "mc-status warn";
      statusEl.textContent = `\u041F\u0440\u0430\u0439\u0441 \xAB${pendingFileName}\xBB \u0441\u043A\u0430\u0447\u0430\u043D. \u041D\u0430\u0436\u043C\u0438\u0442\u0435 \xAB\u041F\u0435\u0440\u0435\u0439\u0442\u0438 \u0438 \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044C \u043F\u0440\u0430\u0439\u0441\xBB \u0438\u043B\u0438 \u043E\u0442\u043A\u0440\u043E\u0439\u0442\u0435 popup \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u044F.`;
      return;
    }
    btn.textContent = "\u0421\u043E\u0431\u0440\u0430\u0442\u044C \u0444\u0430\u0439\u043B \u043F\u0440\u0430\u0439\u0441\u043E\u0432";
    btn.dataset.mode = "collect";
    statusEl.className = "mc-status";
    statusEl.textContent = "\u041D\u0430\u0436\u043C\u0438\u0442\u0435 \xAB\u0421\u043E\u0431\u0440\u0430\u0442\u044C\xBB \u2014 \u043F\u0440\u0430\u0439\u0441 CSV \u0441\u043A\u0430\u0447\u0430\u0435\u0442\u0441\u044F \u0430\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438 (\u041A\u0430\u0442\u0430\u043B\u043E\u0433 \u0442\u043E\u0432\u0430\u0440\u043E\u0432 \u2192 CSV)";
  }
  function renderPanel(supplierId, supplierName) {
    ensureStyles();
    let panel = document.getElementById(PANEL_ID);
    if (!panel) {
      panel = document.createElement("div");
      panel.id = PANEL_ID;
      document.documentElement.appendChild(panel);
    }
    panel.innerHTML = `
    <div class="mc-label">
      <span>Motocomfort \u2014 \u0441\u0431\u043E\u0440 \u043F\u0440\u0430\u0439\u0441\u0430</span>
      <strong>${escapeHtml(supplierName)}</strong>
      <div class="mc-status" id="mc-panel-status">\u041D\u0430\u0436\u043C\u0438\u0442\u0435 \xAB\u0421\u043E\u0431\u0440\u0430\u0442\u044C\xBB \u2014 \u043F\u0440\u0430\u0439\u0441 CSV \u0441\u043A\u0430\u0447\u0430\u0435\u0442\u0441\u044F \u0430\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438</div>
    </div>
    <button type="button" id="mc-panel-collect" data-mode="collect">\u0421\u043E\u0431\u0440\u0430\u0442\u044C \u0444\u0430\u0439\u043B \u043F\u0440\u0430\u0439\u0441\u043E\u0432</button>
  `;
    const btn = panel.querySelector("#mc-panel-collect");
    const statusEl = panel.querySelector("#mc-panel-status");
    chrome.runtime.sendMessage({ type: "GET_PENDING_UPLOAD" }, (response) => {
      const pending = response?.data;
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
        statusEl.textContent = isGoUpload ? "\u041E\u0442\u043A\u0440\u044B\u0442\u0438\u0435 Shop-Script \u0438 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0430\u2026" : isRetry ? "\u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0430 \u043D\u0430 motocomfort\u2026" : "\u0421\u043A\u0430\u0447\u0438\u0432\u0430\u043D\u0438\u0435 \u043F\u0440\u0430\u0439\u0441\u0430 CSV\u2026";
      }
      const messageType = isGoUpload ? "GO_AND_UPLOAD_PRICELIST" : isRetry ? "RETRY_PENDING_UPLOAD" : "COLLECT_WEB_SUPPLIER";
      chrome.runtime.sendMessage(
        isGoUpload || isRetry ? { type: messageType, supplierId } : { type: messageType, supplierId },
        (response) => {
          if (chrome.runtime.lastError) {
            if (statusEl) {
              statusEl.textContent = chrome.runtime.lastError.message || "\u041E\u0448\u0438\u0431\u043A\u0430";
            }
            chrome.runtime.sendMessage({
              type: "LOG_EVENT",
              level: "error",
              message: "\u0421\u0431\u043E\u0440 \u0441 \u043F\u0430\u043D\u0435\u043B\u0438 \u043D\u0430 \u0441\u0430\u0439\u0442\u0435",
              detail: chrome.runtime.lastError.message
            });
            btn.disabled = false;
            return;
          }
          if (response?.ok) {
            if (statusEl) {
              statusEl.className = "mc-status ok";
              statusEl.textContent = `\u0417\u0430\u0433\u0440\u0443\u0436\u0435\u043D\u043E: ${response.data?.original_name || "\u0444\u0430\u0439\u043B"}`;
            }
            chrome.runtime.sendMessage({
              type: "LOG_EVENT",
              level: "ok",
              message: isGoUpload ? "\u041F\u0435\u0440\u0435\u0439\u0442\u0438 \u0438 \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044C: OK" : isRetry ? "\u041F\u043E\u0432\u0442\u043E\u0440 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438: OK" : "\u0421\u0431\u043E\u0440 \u0441 \u043F\u0430\u043D\u0435\u043B\u0438: OK",
              detail: response.data?.original_name
            });
            btn.textContent = "\u0413\u043E\u0442\u043E\u0432\u043E";
            btn.dataset.mode = "done";
            return;
          }
          const err = response?.error || "\u041E\u0448\u0438\u0431\u043A\u0430 \u0441\u0431\u043E\u0440\u0430";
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
            message: "\u0421\u0431\u043E\u0440 \u0441 \u043F\u0430\u043D\u0435\u043B\u0438 \u043D\u0430 \u0441\u0430\u0439\u0442\u0435",
            detail: err
          });
          btn.disabled = false;
        }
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
})();
