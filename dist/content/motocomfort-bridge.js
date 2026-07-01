"use strict";
(() => {
  // src/shared/types.ts
  var EMPTY_FILE_ACQUISITION = {
    enabled: 0,
    source_mode: "disabled",
    local_path: "",
    site_url: "",
    download_url: "",
    download_hint: "",
    login: "",
    filename_pattern: ""
  };
  var BRIDGE_SOURCE = "motocomfort-pricelist";
  var PAGE_SOURCE = "motocomfort-admin";

  // src/shared/utils.ts
  function normalizeSiteUrl(input) {
    const trimmed = input.trim().replace(/\/+$/, "");
    if (!trimmed) {
      throw new Error("\u0423\u043A\u0430\u0436\u0438\u0442\u0435 URL \u0441\u0430\u0439\u0442\u0430");
    }
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(withProtocol);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 URL \u0441\u0430\u0439\u0442\u0430");
    }
    return `${url.protocol}//${url.host}`;
  }
  function resolveApiUrl(url, pageHref) {
    const pageBase = pageHref.split("#")[0];
    return new URL(url, pageBase).href;
  }
  function blobFromBase64(base64, mimeType) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], {
      type: mimeType || "application/octet-stream"
    });
  }
  var WEBASYST_API_HEADERS = {
    "X-Requested-With": "XMLHttpRequest",
    Accept: "application/json, text/javascript, */*; q=0.01"
  };
  function unwrapWaPayload(parsed) {
    const inner = parsed.data;
    if (inner && typeof inner === "object" && !Array.isArray(inner)) {
      const record = inner;
      if ("endpoints" in record || "connected" in record || "suppliers" in record || "api_version" in record || "supplier_id" in record && "original_name" in record) {
        return record;
      }
    }
    return parsed;
  }

  // src/shared/supplier-normalize.ts
  function asRecord(value) {
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  }
  function normalizeSourceMode(raw) {
    const mode = String(raw || "").toLowerCase();
    if (mode === "web" || mode === "site" || mode === "extension") {
      return "extension_web";
    }
    if (mode === "local" || mode === "extension_web" || mode === "disabled") {
      return mode;
    }
    return mode || "disabled";
  }
  function normalizeFileAcquisition(raw) {
    const record = asRecord(raw);
    if (!record) {
      return { ...EMPTY_FILE_ACQUISITION };
    }
    return {
      enabled: record.enabled ?? record.file_enabled ?? 0,
      source_mode: normalizeSourceMode(
        record.source_mode ?? record.sourceMode ?? record.import_source
      ),
      local_path: String(record.local_path ?? record.localPath ?? ""),
      site_url: String(record.site_url ?? record.siteUrl ?? record.url ?? ""),
      download_url: String(record.download_url ?? record.downloadUrl ?? ""),
      download_hint: String(record.download_hint ?? record.downloadHint ?? ""),
      login: String(record.login ?? ""),
      filename_pattern: String(
        record.filename_pattern ?? record.filenamePattern ?? ""
      )
    };
  }
  function normalizeSupplierRecord(raw) {
    const record = asRecord(raw);
    if (!record) {
      return null;
    }
    const id = Number(record.id ?? record.supplier_id);
    if (!Number.isFinite(id) || id <= 0) {
      return null;
    }
    const nested = record.file_acquisition ?? record.fileAcquisition ?? record.file_settings ?? record.fileSettings;
    let fileAcquisition;
    if (nested) {
      fileAcquisition = normalizeFileAcquisition(nested);
    } else if ("source_mode" in record || "enabled" in record || "import_source" in record) {
      fileAcquisition = normalizeFileAcquisition(record);
    } else {
      fileAcquisition = { ...EMPTY_FILE_ACQUISITION };
    }
    return {
      id,
      name: String(record.name ?? record.supplier_name ?? `\u041F\u043E\u0441\u0442\u0430\u0432\u0449\u0438\u043A ${id}`),
      filename: String(record.filename ?? record.price_filename ?? ""),
      file_acquisition: fileAcquisition
    };
  }
  function extractSuppliersList(payload) {
    const unwrapped = unwrapWaPayload(payload);
    const candidates = [
      unwrapped.suppliers,
      unwrapped.data?.suppliers,
      unwrapped.items,
      unwrapped.list
    ];
    for (const candidate of candidates) {
      if (!Array.isArray(candidate)) {
        continue;
      }
      const suppliers = candidate.map(normalizeSupplierRecord).filter((item) => item !== null);
      if (suppliers.length) {
        return suppliers;
      }
    }
    return [];
  }

  // src/shared/upload-staging.ts
  var UPLOAD_STAGING_KEY = "mcUploadStaging";

  // src/content/motocomfort-bridge.ts
  if (window.__MC_PRICELIST_BRIDGE__) {
  } else {
    window.__MC_PRICELIST_BRIDGE__ = true;
    bootBridge();
  }
  function bootBridge() {
    const ALLOWED_PAGE_ORIGINS = /* @__PURE__ */ new Set([
      "https://motocomfort.ru",
      "https://www.motocomfort.ru"
    ]);
    let spaSuppliersCache = [];
    function rememberSuppliersFromBody(url, body) {
      if (!url.includes("madmdfactory")) {
        return;
      }
      if (!/(supplier|config|file)/i.test(url)) {
        return;
      }
      try {
        const parsed = JSON.parse(body);
        const suppliers = extractSuppliersList(parsed);
        if (suppliers.length) {
          spaSuppliersCache = suppliers;
        }
      } catch {
      }
    }
    function installNetworkTap() {
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const response = await originalFetch(input, init);
        try {
          const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
          if (url.includes("madmdfactory")) {
            void response.clone().text().then((text) => rememberSuppliersFromBody(url, text)).catch(() => {
            });
          }
        } catch {
        }
        return response;
      };
      const Xhr = window.XMLHttpRequest;
      const open = Xhr.prototype.open;
      const send = Xhr.prototype.send;
      Xhr.prototype.open = function(method, url, async, username, password) {
        this.__mcUrl = String(url);
        return open.call(this, method, url, async ?? true, username, password);
      };
      Xhr.prototype.send = function(body) {
        this.addEventListener("load", () => {
          const url = this.__mcUrl || "";
          if (url.includes("madmdfactory") && typeof this.responseText === "string") {
            rememberSuppliersFromBody(url, this.responseText);
          }
        });
        return send.call(this, body);
      };
    }
    installNetworkTap();
    const FETCH_TIMEOUT_MS = 2e4;
    const UPLOAD_TIMEOUT_MS = 12e4;
    function mergeApiHeaders(extra) {
      return { ...WEBASYST_API_HEADERS, ...extra || {} };
    }
    function readCsrfToken() {
      const meta = document.querySelector('meta[name="csrf-token"]')?.getAttribute("content");
      if (meta?.trim()) {
        return meta.trim();
      }
      const input = document.querySelector('input[name="_csrf"]');
      if (input?.value?.trim()) {
        return input.value.trim();
      }
      const bodyCsrf = document.body?.getAttribute("data-wa-csrf");
      if (bodyCsrf?.trim()) {
        return bodyCsrf.trim();
      }
      const waGlobal = window.wa_csrf;
      if (waGlobal?.trim()) {
        return waGlobal.trim();
      }
      for (const part of document.cookie.split(";")) {
        const trimmed = part.trim();
        if (trimmed.startsWith("_csrf=")) {
          const value = decodeURIComponent(trimmed.slice("_csrf=".length));
          if (value) {
            return value;
          }
        }
      }
      return null;
    }
    function uploadReferer() {
      return window.location.href.split("#")[0];
    }
    function reply(origin, payload) {
      window.postMessage({ source: BRIDGE_SOURCE, ...payload }, origin);
    }
    function isAllowedOrigin(origin) {
      if (ALLOWED_PAGE_ORIGINS.has(origin)) {
        return true;
      }
      try {
        const host = new URL(origin).hostname.replace(/^www\./, "");
        return host === "motocomfort.ru";
      } catch {
        return false;
      }
    }
    async function performFetch(message) {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      try {
        const init = {
          method: message.method || "GET",
          credentials: "include",
          headers: mergeApiHeaders(message.headers),
          signal: controller.signal
        };
        if (message.bodyBase64) {
          init.body = blobFromBase64(message.bodyBase64);
        }
        const response = await fetch(resolveApiUrl(message.url, window.location.href), init);
        return {
          ok: response.ok,
          status: response.status,
          body: await response.text()
        };
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          throw new Error("\u0422\u0430\u0439\u043C\u0430\u0443\u0442 \u0437\u0430\u043F\u0440\u043E\u0441\u0430 \u043A API (20 \u0441)");
        }
        throw error;
      } finally {
        window.clearTimeout(timer);
      }
    }
    async function performUpload(message) {
      const uploadUrl = resolveApiUrl(message.url, window.location.href);
      const form = new FormData();
      form.append("supplier_id", String(message.supplierId));
      const csrf = readCsrfToken();
      if (csrf) {
        form.append("_csrf", csrf);
      }
      form.append(
        message.fileField,
        blobFromBase64(message.fileBase64),
        message.fileName
      );
      if (message.sourceUrl) {
        form.append("source_url", message.sourceUrl);
      }
      const headers = mergeApiHeaders({ Referer: uploadReferer() });
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", uploadUrl, true);
        xhr.withCredentials = true;
        xhr.timeout = UPLOAD_TIMEOUT_MS;
        for (const [key, value] of Object.entries(headers)) {
          xhr.setRequestHeader(key, value);
        }
        xhr.onload = () => {
          resolve({
            ok: xhr.status >= 200 && xhr.status < 300,
            status: xhr.status,
            body: xhr.responseText
          });
        };
        xhr.onerror = () => reject(new Error("\u0421\u0435\u0442\u0435\u0432\u0430\u044F \u043E\u0448\u0438\u0431\u043A\u0430 \u043F\u0440\u0438 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0435 \u0444\u0430\u0439\u043B\u0430"));
        xhr.ontimeout = () => reject(new Error("\u0422\u0430\u0439\u043C\u0430\u0443\u0442 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438 \u0444\u0430\u0439\u043B\u0430 (120 \u0441)"));
        xhr.send(form);
      });
    }
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type === "MC_BRIDGE_PING") {
        sendResponse({ ok: true, source: BRIDGE_SOURCE });
        return;
      }
      if (message?.type === "MC_GET_SPA_CACHE") {
        sendResponse({ ok: true, suppliers: spaSuppliersCache });
        return;
      }
      if (message?.type === "MC_API_FETCH") {
        performFetch(message).then(sendResponse).catch((error) => {
          sendResponse({
            ok: false,
            status: 0,
            body: JSON.stringify({
              status: "fail",
              errors: [error instanceof Error ? error.message : String(error)]
            })
          });
        });
        return true;
      }
      if (message?.type === "MC_API_UPLOAD") {
        performUpload(message).then(sendResponse).catch((error) => {
          sendResponse({
            ok: false,
            status: 0,
            body: JSON.stringify({
              status: "fail",
              errors: [error instanceof Error ? error.message : String(error)]
            })
          });
        });
        return true;
      }
      if (message?.type === "MC_API_UPLOAD_STAGED") {
        const stagingKey = String(
          message.stagingKey || UPLOAD_STAGING_KEY
        );
        chrome.storage.local.get(stagingKey, (data) => {
          const staged = data[stagingKey];
          if (!staged?.url) {
            sendResponse({
              ok: false,
              status: 0,
              body: JSON.stringify({
                status: "fail",
                errors: ["\u041D\u0435\u0442 \u0434\u0430\u043D\u043D\u044B\u0445 \u0444\u0430\u0439\u043B\u0430 \u0434\u043B\u044F \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438"]
              })
            });
            return;
          }
          performUpload(staged).then(sendResponse).catch((error) => {
            sendResponse({
              ok: false,
              status: 0,
              body: JSON.stringify({
                status: "fail",
                errors: [error instanceof Error ? error.message : String(error)]
              })
            });
          });
        });
        return true;
      }
      return false;
    });
    window.addEventListener("message", (event) => {
      if (!isAllowedOrigin(event.origin)) {
        return;
      }
      const data = event.data;
      if (!data || data.source !== PAGE_SOURCE) {
        return;
      }
      const requestId = data.requestId;
      if (data.type === "MC_PRICELIST_PING") {
        reply(event.origin, { type: "MC_PRICELIST_PONG", requestId });
        return;
      }
      if (data.type === "MC_PRICELIST_CONNECT") {
        const siteUrl = normalizeSiteUrl(String(data.siteUrl || "https://motocomfort.ru"));
        chrome.runtime.sendMessage(
          { type: "MC_BRIDGE_CONNECT", siteUrl, requestId },
          (response) => {
            if (chrome.runtime.lastError) {
              reply(event.origin, {
                type: "MC_PRICELIST_STATUS",
                requestId,
                ok: false,
                error: chrome.runtime.lastError.message
              });
              return;
            }
            reply(event.origin, {
              type: "MC_PRICELIST_STATUS",
              requestId,
              ok: response?.ok,
              ...response?.ok ? { data: response.data } : { error: response?.error }
            });
          }
        );
        return;
      }
      if (data.type === "MC_PRICELIST_STATUS_REQUEST") {
        chrome.runtime.sendMessage(
          { type: "MC_BRIDGE_STATUS", requestId },
          (response) => {
            if (chrome.runtime.lastError) {
              reply(event.origin, {
                type: "MC_PRICELIST_STATUS",
                requestId,
                ok: false,
                error: chrome.runtime.lastError.message
              });
              return;
            }
            reply(event.origin, {
              type: "MC_PRICELIST_STATUS",
              requestId,
              ok: response?.ok,
              ...response?.ok ? { data: response.data } : { error: response?.error }
            });
          }
        );
      }
    });
  }
})();
