import {
  normalizeSiteUrl,
  base64FromArrayBuffer,
  sleep,
  withTimeout,
  API_TIMEOUT_MS,
  buildConnectUrl,
  buildStatusUrl,
  filesPageUrl,
  WEBASYST_API_HEADERS,
  isHtmlLoginPage,
} from "../shared/utils";
import type { ConfigResponse } from "../shared/types";
import { buildConfigResponse } from "../shared/supplier-normalize";
import { getSession } from "../shared/storage";
import {
  UPLOAD_STAGING_KEY,
  stageUploadPayload,
  clearUploadStaging,
} from "../shared/upload-staging";

export interface TabFetchResult {
  ok: boolean;
  status: number;
  body: string;
}

export interface TabUploadPayload {
  url: string;
  supplierId: number;
  fileField: string;
  fileName: string;
  fileBase64: string;
  sourceUrl?: string;
}

const UPLOAD_TIMEOUT_MS = 120_000;

function hostFromSiteUrl(siteUrl: string): string {
  return new URL(normalizeSiteUrl(siteUrl)).hostname.replace(/^www\./, "");
}

function isMotocomfortBackendTab(tabUrl: string, siteHost: string): boolean {
  try {
    const parsed = new URL(tabUrl);
    const tabHost = parsed.hostname.replace(/^www\./, "");
    if (tabHost !== siteHost) {
      return false;
    }
    return (
      parsed.pathname.includes("/webasyst") ||
      parsed.search.includes("plugin=madmdfactory")
    );
  } catch {
    return false;
  }
}

function tabPriorityScore(tabUrl: string): number {
  if (tabUrl.includes("plugin=madmdfactory")) {
    return 30;
  }
  if (tabUrl.includes("/webasyst/shop")) {
    return 20;
  }
  if (tabUrl.includes("/webasyst")) {
    return 10;
  }
  return 0;
}

function listBackendTabs(
  tabs: chrome.tabs.Tab[],
  siteHost: string,
): chrome.tabs.Tab[] {
  return tabs
    .filter(
      (tab) => tab.id && tab.url && isMotocomfortBackendTab(tab.url, siteHost),
    )
    .sort((a, b) => {
      const byScore =
        tabPriorityScore(b.url || "") - tabPriorityScore(a.url || "");
      if (byScore !== 0) {
        return byScore;
      }
      return (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0);
    });
}

export async function findBackendTab(siteUrl: string): Promise<number | null> {
  const host = hostFromSiteUrl(siteUrl);
  const tabs = await chrome.tabs.query({});
  const candidates = listBackendTabs(tabs, host);
  return candidates[0]?.id ?? null;
}

async function waitForTabComplete(tabId: number, timeoutMs: number): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === "complete") {
      return;
    }
    await sleep(300);
  }
  throw new Error("Таймаут загрузки вкладки Shop-Script");
}

async function probeTabSession(tabId: number, siteUrl: string): Promise<boolean> {
  try {
    await ensureBridgeScript(tabId);
    const statusUrl = buildStatusUrl(siteUrl);
    const statusResult = await sendTabMessage<TabFetchResult>(
      tabId,
      {
        type: "MC_API_FETCH",
        url: statusUrl,
        method: "GET",
        headers: { ...WEBASYST_API_HEADERS },
      },
      API_TIMEOUT_MS,
    );
    const statusBody = statusResult.body?.trim() || "";
    if (statusResult.ok && !statusBody.startsWith("<")) {
      try {
        const parsed = JSON.parse(statusBody) as Record<string, unknown>;
        const data = (parsed.data as Record<string, unknown> | undefined) ?? parsed;
        if (data.connected === true) {
          return true;
        }
      } catch {
        // try connect below
      }
    }

    const result = await sendTabMessage<TabFetchResult>(
      tabId,
      {
        type: "MC_API_FETCH",
        url: buildConnectUrl(siteUrl),
        method: "GET",
        headers: { ...WEBASYST_API_HEADERS },
      },
      API_TIMEOUT_MS,
    );
    const body = result.body?.trim() || "";
    if (!result.ok || body.startsWith("<")) {
      return false;
    }
    try {
      const parsed = JSON.parse(body) as Record<string, unknown>;
      const data = (parsed.data as Record<string, unknown> | undefined) ?? parsed;
      if (data.endpoints && typeof data.endpoints === "object") {
        return true;
      }
      const user = data.user as Record<string, unknown> | undefined;
      if (user && Number(user.id) > 0) {
        return true;
      }
    } catch {
      // fall through
    }
    return body.includes("endpoints");
  } catch {
    return false;
  }
}

export interface BackendSessionOptions {
  /** Переключить вкладку Shop-Script на передний план (только по явной команде пользователя). */
  focus?: boolean;
  /** Сначала проверить активную вкладку окна. */
  preferActive?: boolean;
  waitMs?: number;
}

export async function resolveBackendTabForUpload(
  siteUrl: string,
  options: BackendSessionOptions = {},
): Promise<number> {
  const host = hostFromSiteUrl(siteUrl);
  const preferActive = options.preferActive !== false;

  if (preferActive) {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (active?.id && active.url && isMotocomfortBackendTab(active.url, host)) {
      if (await probeTabSession(active.id, siteUrl)) {
        if (options.focus) {
          await chrome.tabs.update(active.id, { active: true });
        }
        return active.id;
      }
    }
  }

  return waitForBackendSession(siteUrl, options.waitMs ?? 90_000, options);
}

export async function waitForBackendSession(
  siteUrl: string,
  waitMs = 90_000,
  options: BackendSessionOptions = {},
): Promise<number> {
  const focus = options.focus === true;
  const host = hostFromSiteUrl(siteUrl);
  const tabs = await chrome.tabs.query({});
  const candidates = listBackendTabs(tabs, host);

  for (const tab of candidates) {
    if (!tab.id) {
      continue;
    }
    if (await probeTabSession(tab.id, siteUrl)) {
      if (focus) {
        await chrome.tabs.update(tab.id, { active: true });
      }
      return tab.id;
    }
  }

  for (const tab of candidates) {
    if (!tab.id) {
      continue;
    }
    try {
      await chrome.tabs.reload(tab.id);
      await waitForTabComplete(tab.id, 45_000);
      if (await probeTabSession(tab.id, siteUrl)) {
        if (focus) {
          await chrome.tabs.update(tab.id, { active: true });
        }
        return tab.id;
      }
    } catch {
      // try next tab
    }
  }

  const session = await getSession();
  const url = session?.backendUrl
    ? filesPageUrl(session.backendUrl)
    : `${normalizeSiteUrl(siteUrl)}/webasyst/shop/?plugin=madmdfactory#/files`;

  const created = await chrome.tabs.create({ url, active: focus });
  if (!created.id) {
    throw new Error("Не удалось открыть вкладку Shop-Script");
  }

  const tabId = created.id;
  await waitForTabComplete(tabId, 60_000);
  await ensureBridgeScript(tabId);

  const started = Date.now();
  while (Date.now() - started < waitMs) {
    if (await probeTabSession(tabId, siteUrl)) {
      if (focus) {
        await chrome.tabs.update(tabId, { active: true });
      }
      return tabId;
    }
    await sleep(2000);
  }

  throw new Error(
    "Сессия Shop-Script не активна. Откройте motocomfort → Shop-Script (plugin=madmdfactory), войдите, F5, затем «Подключить» в popup.",
  );
}

export async function ensureBackendTabReady(siteUrl: string): Promise<number> {
  return waitForBackendSession(siteUrl, 45_000, { focus: false });
}

async function ensureBridgeScript(tabId: number): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const pong = await chrome.tabs.sendMessage(tabId, {
        type: "MC_BRIDGE_PING",
      });
      if (pong?.ok) {
        return;
      }
    } catch {
      // listener not ready yet
    }

    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ["content/motocomfort-bridge.js"],
      });
    } catch {
      // tab may not allow injection
    }

    await sleep(400);
  }

  throw new Error(
    "Не удалось подключиться к вкладке бэкенда. Обновите Shop-Script (F5), войдите в аккаунт и нажмите «Подключить».",
  );
}

async function sendTabMessage<T>(
  tabId: number,
  message: object,
  timeoutMs = API_TIMEOUT_MS,
): Promise<T> {
  await ensureBridgeScript(tabId);
  return withTimeout(
    new Promise<T>((resolve, reject) => {
      chrome.tabs.sendMessage(tabId, message, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(response as T);
      });
    }),
    timeoutMs,
    "Таймаут запроса к вкладке бэкенда. Обновите страницу Shop-Script (F5).",
  );
}

async function withBackendTab<T>(
  siteUrl: string,
  run: (tabId: number) => Promise<T>,
  tabId?: number,
): Promise<T> {
  const resolvedTabId = tabId ?? (await ensureBackendTabReady(siteUrl));
  return run(resolvedTabId);
}

export async function fetchViaBackendTab(
  siteUrl: string,
  url: string,
  init: RequestInit = {},
  tabId?: number,
): Promise<TabFetchResult> {
  return withBackendTab(siteUrl, async (resolvedTabId) => {
    let bodyBase64: string | undefined;
    if (init.body instanceof Blob) {
      bodyBase64 = base64FromArrayBuffer(await init.body.arrayBuffer());
    } else if (typeof init.body === "string") {
      bodyBase64 = btoa(init.body);
    }

    const headers: Record<string, string> = { ...WEBASYST_API_HEADERS };
    if (init.headers) {
      const h = new Headers(init.headers);
      h.forEach((value, key) => {
        headers[key] = value;
      });
    }

    const result = await sendTabMessage<TabFetchResult>(resolvedTabId, {
      type: "MC_API_FETCH",
      url,
      method: init.method || "GET",
      headers,
      bodyBase64,
    });

    if (!result || typeof result.status !== "number") {
      throw new Error("Пустой ответ от вкладки бэкенда");
    }

    return result;
  }, tabId);
}

export async function uploadViaBackendTab(
  siteUrl: string,
  payload: TabUploadPayload,
  tabId?: number,
): Promise<TabFetchResult> {
  let resolvedTabId = tabId;
  if (resolvedTabId) {
    if (!(await probeTabSession(resolvedTabId, siteUrl))) {
      resolvedTabId = undefined;
    }
  }
  if (!resolvedTabId) {
    resolvedTabId = await resolveBackendTabForUpload(siteUrl, {
      focus: false,
      preferActive: true,
    });
  }

  const session = await getSession();
  const pluginUrl = session?.backendUrl
    ? filesPageUrl(session.backendUrl)
    : `${normalizeSiteUrl(siteUrl)}/webasyst/shop/?plugin=madmdfactory#/files`;

  const tab = await chrome.tabs.get(resolvedTabId);
  const currentUrl = tab.url || "";
  if (!currentUrl.includes("plugin=madmdfactory")) {
    await chrome.tabs.update(resolvedTabId, { url: pluginUrl, active: false });
    await waitForTabComplete(resolvedTabId, 60_000);
  }
  await ensureBridgeScript(resolvedTabId);

  await stageUploadPayload(payload);
  try {
    const attemptUpload = () =>
      sendTabMessage<TabFetchResult>(
        resolvedTabId,
        {
          type: "MC_API_UPLOAD_STAGED",
          stagingKey: UPLOAD_STAGING_KEY,
        },
        UPLOAD_TIMEOUT_MS,
      );

    let result = await attemptUpload();
    const body = result.body?.trim() || "";
    const looksLikeLogin = body.startsWith("<") && isHtmlLoginPage(body);

    if (looksLikeLogin) {
      await chrome.tabs.reload(resolvedTabId);
      await waitForTabComplete(resolvedTabId, 45_000);
      await ensureBridgeScript(resolvedTabId);
      result = await attemptUpload();
    }

    if (!result || typeof result.status !== "number") {
      throw new Error("Пустой ответ от вкладки бэкенда при загрузке");
    }

    return result;
  } finally {
    await clearUploadStaging();
  }
}

export function hasBackendTabHint(siteUrl: string): Promise<boolean> {
  return findBackendTab(siteUrl).then((id) => id !== null);
}

export async function getSpaConfigFromTab(
  siteUrl: string,
): Promise<ConfigResponse | null> {
  const tabId = await findBackendTab(siteUrl);
  if (!tabId) {
    return null;
  }

  try {
    const response = await sendTabMessage<{
      ok: boolean;
      suppliers?: ConfigResponse["suppliers"];
    }>(tabId, { type: "MC_GET_SPA_CACHE" });

    if (!response?.ok || !response.suppliers?.length) {
      return null;
    }

    return buildConfigResponse(response.suppliers, "spa_cache");
  } catch {
    return null;
  }
}
