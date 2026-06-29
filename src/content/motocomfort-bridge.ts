import { BRIDGE_SOURCE, PAGE_SOURCE } from "../shared/types";
import type { SupplierConfig } from "../shared/types";
import { extractSuppliersList } from "../shared/supplier-normalize";
import { blobFromBase64, normalizeSiteUrl, WEBASYST_API_HEADERS, resolveApiUrl } from "../shared/utils";
import { UPLOAD_STAGING_KEY } from "../shared/upload-staging";

declare global {
  interface Window {
    __MC_PRICELIST_BRIDGE__?: boolean;
  }
}

if (window.__MC_PRICELIST_BRIDGE__) {
  // Already initialized on this page (manifest + inject).
} else {
  window.__MC_PRICELIST_BRIDGE__ = true;
  bootBridge();
}

function bootBridge() {
const ALLOWED_PAGE_ORIGINS = new Set<string>([
  "https://motocomfort.ru",
  "https://www.motocomfort.ru",
]);

let spaSuppliersCache: SupplierConfig[] = [];

function rememberSuppliersFromBody(url: string, body: string) {
  if (!url.includes("madmdfactory")) {
    return;
  }
  if (!/(supplier|config|file)/i.test(url)) {
    return;
  }
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const suppliers = extractSuppliersList(parsed);
    if (suppliers.length) {
      spaSuppliersCache = suppliers;
    }
  } catch {
    // ignore non-JSON
  }
}

function installNetworkTap() {
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await originalFetch(input, init);
    try {
      const url =
        typeof input === "string"
          ? input
          : input instanceof Request
            ? input.url
            : String(input);
      if (url.includes("madmdfactory")) {
        void response
          .clone()
          .text()
          .then((text) => rememberSuppliersFromBody(url, text))
          .catch(() => {});
      }
    } catch {
      // ignore tap errors
    }
    return response;
  };

  const Xhr = window.XMLHttpRequest;
  const open = Xhr.prototype.open;
  const send = Xhr.prototype.send;
  Xhr.prototype.open = function (
    method: string,
    url: string | URL,
    async?: boolean,
    username?: string | null,
    password?: string | null,
  ) {
    (this as XMLHttpRequest & { __mcUrl?: string }).__mcUrl = String(url);
    return open.call(this, method, url, async ?? true, username, password);
  };
  Xhr.prototype.send = function (body?: Document | XMLHttpRequestBodyInit | null) {
    this.addEventListener("load", () => {
      const url = (this as XMLHttpRequest & { __mcUrl?: string }).__mcUrl || "";
      if (url.includes("madmdfactory") && typeof this.responseText === "string") {
        rememberSuppliersFromBody(url, this.responseText);
      }
    });
    return send.call(this, body);
  };
}

installNetworkTap();

interface TabFetchMessage {
  type: "MC_API_FETCH";
  url: string;
  method?: string;
  headers?: Record<string, string>;
  bodyBase64?: string;
}

interface TabUploadMessage {
  type: "MC_API_UPLOAD";
  url: string;
  supplierId: number;
  fileField: string;
  fileName: string;
  fileBase64: string;
  sourceUrl?: string;
}

const FETCH_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 120_000;

function mergeApiHeaders(extra?: Record<string, string>): Record<string, string> {
  return { ...WEBASYST_API_HEADERS, ...(extra || {}) };
}

function readCsrfToken(): string | null {
  const meta = document.querySelector('meta[name="csrf-token"]')?.getAttribute("content");
  if (meta?.trim()) {
    return meta.trim();
  }
  const input = document.querySelector<HTMLInputElement>('input[name="_csrf"]');
  if (input?.value?.trim()) {
    return input.value.trim();
  }
  const bodyCsrf = document.body?.getAttribute("data-wa-csrf");
  if (bodyCsrf?.trim()) {
    return bodyCsrf.trim();
  }
  const waGlobal = (window as unknown as { wa_csrf?: string }).wa_csrf;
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

function uploadReferer(): string {
  return window.location.href.split("#")[0];
}

function reply(origin: string, payload: Record<string, unknown>) {
  window.postMessage({ source: BRIDGE_SOURCE, ...payload }, origin);
}

function isAllowedOrigin(origin: string): boolean {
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

async function performFetch(message: TabFetchMessage) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const init: RequestInit = {
      method: message.method || "GET",
      credentials: "include",
      headers: mergeApiHeaders(message.headers),
      signal: controller.signal,
    };
    if (message.bodyBase64) {
      init.body = blobFromBase64(message.bodyBase64);
    }
    const response = await fetch(resolveApiUrl(message.url, window.location.href), init);
    return {
      ok: response.ok,
      status: response.status,
      body: await response.text(),
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("Таймаут запроса к API (20 с)");
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

async function performUpload(message: TabUploadMessage) {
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
    message.fileName,
  );
  if (message.sourceUrl) {
    form.append("source_url", message.sourceUrl);
  }

  const headers = mergeApiHeaders({ Referer: uploadReferer() });

  return new Promise<{ ok: boolean; status: number; body: string }>((resolve, reject) => {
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
        body: xhr.responseText,
      });
    };
    xhr.onerror = () => reject(new Error("Сетевая ошибка при загрузке файла"));
    xhr.ontimeout = () => reject(new Error("Таймаут загрузки файла (120 с)"));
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
    performFetch(message as TabFetchMessage)
      .then(sendResponse)
      .catch((error) => {
        sendResponse({
          ok: false,
          status: 0,
          body: JSON.stringify({
            status: "fail",
            errors: [error instanceof Error ? error.message : String(error)],
          }),
        });
      });
    return true;
  }

  if (message?.type === "MC_API_UPLOAD") {
    performUpload(message as TabUploadMessage)
      .then(sendResponse)
      .catch((error) => {
        sendResponse({
          ok: false,
          status: 0,
          body: JSON.stringify({
            status: "fail",
            errors: [error instanceof Error ? error.message : String(error)],
          }),
        });
      });
    return true;
  }

  if (message?.type === "MC_API_UPLOAD_STAGED") {
    const stagingKey = String(
      (message as { stagingKey?: string }).stagingKey || UPLOAD_STAGING_KEY,
    );
    chrome.storage.local.get(stagingKey, (data) => {
      const staged = data[stagingKey] as TabUploadMessage | undefined;
      if (!staged?.url) {
        sendResponse({
          ok: false,
          status: 0,
          body: JSON.stringify({
            status: "fail",
            errors: ["Нет данных файла для загрузки"],
          }),
        });
        return;
      }
      performUpload(staged)
        .then(sendResponse)
        .catch((error) => {
          sendResponse({
            ok: false,
            status: 0,
            body: JSON.stringify({
              status: "fail",
              errors: [error instanceof Error ? error.message : String(error)],
            }),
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
            error: chrome.runtime.lastError.message,
          });
          return;
        }
        reply(event.origin, {
          type: "MC_PRICELIST_STATUS",
          requestId,
          ok: response?.ok,
          ...(response?.ok ? { data: response.data } : { error: response?.error }),
        });
      },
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
            error: chrome.runtime.lastError.message,
          });
          return;
        }
        reply(event.origin, {
          type: "MC_PRICELIST_STATUS",
          requestId,
          ok: response?.ok,
          ...(response?.ok ? { data: response.data } : { error: response?.error }),
        });
      },
    );
  }
});

} // bootBridge
