import { collectWebFileInTab, waitForTabComplete } from "../collectors/web-collector";
import { config, upload, ensureConnected, connect, ApiError } from "./api-client";
import { findBackendTab, resolveBackendTabForUpload } from "./tab-api";
import type { SupplierConfig } from "../shared/types";
import { appendLog } from "../shared/event-log";
import {
  getSiteUrl,
  getSuppliersCache,
  setSuppliersCache,
  getSession,
  setPendingUpload,
  clearPendingUpload,
  getPendingUpload,
} from "../shared/storage";
import {
  isExtensionWebSupplier,
  originFromUrl,
  supplierSiteMatches,
  filesPageUrl,
  normalizeSiteUrl,
  base64FromArrayBuffer,
  blobFromBase64,
} from "../shared/utils";

async function loadSupplier(supplierId: number): Promise<SupplierConfig> {
  const cached = await getSuppliersCache();
  const fromCache = cached.find((s) => s.id === supplierId);
  if (fromCache) {
    return fromCache;
  }

  const siteUrl = await getSiteUrl();
  await ensureConnected();
  const cfg = await config();
  await setSuppliersCache(cfg.suppliers);
  const supplier = cfg.suppliers.find((s) => s.id === supplierId);
  if (!supplier) {
    throw new Error(`Поставщик #${supplierId} не найден в config`);
  }
  return supplier;
}

async function assertHostPermission(siteUrl: string): Promise<void> {
  const origin = originFromUrl(siteUrl);
  if (!origin) {
    throw new Error(`Некорректный site_url: ${siteUrl}`);
  }
  const has = await chrome.permissions.contains({ origins: [`${origin}/*`] });
  if (!has) {
    throw new Error(
      `Нет доступа к ${origin}. В popup нажмите «Перейти на сайт» и разрешите доступ.`,
    );
  }
}

export async function injectSupplierPanel(
  tabId: number,
  supplier: SupplierConfig,
): Promise<void> {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content/supplier-site-panel.js"],
    });
  } catch {
    // panel may already be injected
  }

  await chrome.tabs.sendMessage(tabId, {
    type: "MC_SHOW_SUPPLIER_PANEL",
    supplierId: supplier.id,
    supplierName: supplier.name,
  });
}

export async function openSupplierSite(
  supplierId: number,
  existingTabId?: number,
): Promise<{
  tabId: number;
  supplierName: string;
}> {
  const supplier = await loadSupplier(supplierId);
  if (!isExtensionWebSupplier(supplier)) {
    throw new Error("Поставщик не в режиме «Сайт поставщика»");
  }

  const siteUrl = supplier.file_acquisition.site_url?.trim();
  if (!siteUrl) {
    throw new Error("Не указан URL сайта поставщика");
  }

  await assertHostPermission(siteUrl);

  let tabId = existingTabId;

  if (tabId) {
    await chrome.tabs.update(tabId, { active: true });
  } else {
    const tabs = await chrome.tabs.query({ url: `${originFromUrl(siteUrl)}/*` });
    for (const tab of tabs) {
      if (tab.id && tab.url && supplierSiteMatches(tab.url, siteUrl)) {
        tabId = tab.id;
        await chrome.tabs.update(tabId, { active: true });
        break;
      }
    }
  }

  if (!tabId) {
    throw new Error(
      "Вкладка поставщика не передана. Откройте сайт кнопкой «Перейти на сайт» в popup.",
    );
  }

  try {
    await waitForTabComplete(tabId, 120_000);
  } catch {
    // panel can still be shown while page loads
  }

  await injectSupplierPanel(tabId, supplier);

  return { tabId, supplierName: supplier.name };
}

export async function findSupplierTab(
  supplier: SupplierConfig,
): Promise<number | null> {
  const siteUrl = supplier.file_acquisition.site_url?.trim();
  if (!siteUrl) {
    return null;
  }
  const origin = originFromUrl(siteUrl);
  if (!origin) {
    return null;
  }

  const tabs = await chrome.tabs.query({ url: `${origin}/*` });
  for (const tab of tabs) {
    if (tab.id && tab.url && supplierSiteMatches(tab.url, siteUrl)) {
      return tab.id;
    }
  }
  return null;
}

export async function focusBackendTab(): Promise<void> {
  const siteUrl = await getSiteUrl();
  try {
    await resolveBackendTabForUpload(siteUrl, {
      focus: true,
      waitMs: 3_000,
      preferActive: true,
    });
    return;
  } catch {
    // open below
  }

  const session = await getSession();
  const url = session?.backendUrl
    ? filesPageUrl(session.backendUrl)
    : `${normalizeSiteUrl(siteUrl)}/webasyst/shop/?plugin=madmdfactory#/files`;

  await chrome.tabs.create({ url, active: true });
}

function isSessionError(message: string): boolean {
  return /сессия|вкладка motocomfort|войдите|shop-script|webasyst/i.test(message);
}

async function rememberCollectedFile(
  supplier: SupplierConfig,
  collected: { blob: Blob; name: string; sourceUrl?: string },
): Promise<void> {
  const fileBase64 = base64FromArrayBuffer(await collected.blob.arrayBuffer());
  await setPendingUpload({
    supplierId: supplier.id,
    supplierName: supplier.name,
    fileName: collected.name,
    fileBase64,
    sourceUrl: collected.sourceUrl,
    savedAt: new Date().toISOString(),
  });
  await appendLog({
    level: "info",
    message: "Прайс скачан, ожидает загрузки",
    detail: `${supplier.name}: ${collected.name}`,
  });
}

export async function goAndUploadPendingPricelist(
  supplierId?: number,
): Promise<{ original_name: string; supplierName: string }> {
  const pending = await getPendingUpload();
  if (!pending) {
    throw new Error(
      "Нет сохранённого прайса. Сначала нажмите «Собрать файл прайсов» на сайте поставщика.",
    );
  }
  if (supplierId && pending.supplierId !== supplierId) {
    throw new Error(
      `Сохранён прайс для «${pending.supplierName}». Откройте этого поставщика или соберите заново.`,
    );
  }

  const siteUrl = await getSiteUrl();

  await appendLog({
    level: "info",
    message: "Перейти и загрузить прайс",
    detail: `${pending.supplierName}: ${pending.fileName}`,
  });

  let tabId: number;
  try {
    tabId = await resolveBackendTabForUpload(siteUrl, {
      focus: true,
      waitMs: 120_000,
      preferActive: true,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    await appendLog({ level: "error", message: "Сессия Shop-Script", detail: msg });
    throw new Error(
      `${msg} Войдите на вкладке motocomfort (plugin=madmdfactory), F5, затем нажмите кнопку снова.`,
    );
  }

  await appendLog({
    level: "info",
    message: "Вкладка Shop-Script готова",
    detail: `tab #${tabId}`,
  });

  await appendLog({ level: "info", message: "Подключение к API motocomfort…" });
  try {
    await connect(siteUrl, tabId);
  } catch (error) {
    const msg = error instanceof ApiError ? error.message : String(error);
    await appendLog({ level: "error", message: "Подключение к API", detail: msg });
    throw new Error(
      `${msg} На вкладке Shop-Script нажмите F5, войдите и повторите «Перейти и загрузить прайс».`,
    );
  }

  await appendLog({
    level: "info",
    message: "Загрузка файла на motocomfort…",
    detail: pending.fileName,
  });

  try {
    const result = await upload(
      pending.supplierId,
      blobFromBase64(pending.fileBase64),
      pending.fileName,
      pending.sourceUrl,
      tabId,
    );
    await clearPendingUpload();
    await appendLog({
      level: "ok",
      message: "Прайс загружен на motocomfort",
      detail: `${pending.supplierName}: ${result.original_name}`,
    });
    return {
      original_name: result.original_name,
      supplierName: pending.supplierName,
    };
  } catch (error) {
    const msg = error instanceof ApiError ? error.message : String(error);
    await appendLog({ level: "error", message: "Загрузка прайса", detail: msg });
    throw new Error(`Не удалось загрузить «${pending.fileName}»: ${msg}`);
  }
}

export async function retryPendingUpload(
  supplierId?: number,
): Promise<{ original_name: string; supplierName: string }> {
  const pending = await getPendingUpload();
  if (!pending) {
    throw new Error(
      "Нет сохранённого прайса. Сначала нажмите «Собрать файл прайсов» на сайте поставщика.",
    );
  }
  if (supplierId && pending.supplierId !== supplierId) {
    throw new Error(
      `Сохранён прайс для «${pending.supplierName}». Откройте этого поставщика или соберите заново.`,
    );
  }

  try {
    await connect(await getSiteUrl());
  } catch (error) {
    const msg = error instanceof ApiError ? error.message : String(error);
    throw new Error(
      `${msg} Откройте Shop-Script (plugin=madmdfactory), F5, в popup «Подключить», затем «Повторить загрузку».`,
    );
  }

  try {
    const result = await upload(
      pending.supplierId,
      blobFromBase64(pending.fileBase64),
      pending.fileName,
      pending.sourceUrl,
    );
    await clearPendingUpload();
    return {
      original_name: result.original_name,
      supplierName: pending.supplierName,
    };
  } catch (error) {
    const msg = error instanceof ApiError ? error.message : String(error);
    if (isSessionError(msg)) {
      throw new Error(
        `Не удалось загрузить «${pending.fileName}»: ${msg} В popup нажмите «Войти в бэкенд», войдите, F5, «Подключить», затем «Повторить загрузку».`,
      );
    }
    throw new Error(`Не удалось загрузить «${pending.fileName}»: ${msg}`);
  }
}

export async function collectWebSupplier(
  supplierId: number,
  tabId?: number,
): Promise<{ original_name: string; supplierName: string }> {
  const supplier = await loadSupplier(supplierId);
  if (!isExtensionWebSupplier(supplier)) {
    throw new Error("Поставщик не в режиме «Сайт поставщика»");
  }

  const acquisition = supplier.file_acquisition;
  const targetTabId = tabId ?? (await findSupplierTab(supplier));
  if (!targetTabId) {
    throw new Error(
      "Откройте сайт поставщика и пройдите антибот, затем нажмите «Собрать файл прайсов».",
    );
  }

  await assertHostPermission(acquisition.site_url);

  let collected;
  try {
    collected = await collectWebFileInTab(
      targetTabId,
      acquisition,
      supplier.filename,
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new Error(`Не удалось скачать файл с сайта поставщика: ${msg}`);
  }

  await rememberCollectedFile(supplier, collected);

  try {
    await ensureConnected();
  } catch (error) {
    const msg = error instanceof ApiError ? error.message : String(error);
    throw new Error(
      `Файл «${collected.name}» скачан. ${msg} Нажмите «Перейти и загрузить прайс» в popup или на панели DriveBike.`,
    );
  }

  try {
    const result = await upload(
      supplier.id,
      collected.blob,
      collected.name,
      collected.sourceUrl,
    );

    await clearPendingUpload();

    return {
      original_name: result.original_name,
      supplierName: supplier.name,
    };
  } catch (error) {
    const msg = error instanceof ApiError ? error.message : String(error);
    if (isSessionError(msg)) {
      throw new Error(
        `Файл «${collected.name}» скачан, но загрузка на motocomfort не удалась: ${msg} Нажмите «Перейти и загрузить прайс».`,
      );
    }
    throw new Error(`Файл «${collected.name}» скачан, но загрузка не удалась: ${msg}`);
  }
}

export async function getActiveTabSupplierContext(): Promise<{
  tabId: number | null;
  tabUrl: string | null;
  matchedSupplierId: number | null;
}> {
  const [active] = await chrome.tabs.query({
    active: true,
    currentWindow: true,
  });
  const tabUrl = active?.url || null;
  const tabId = active?.id ?? null;

  if (!tabUrl) {
    return { tabId, tabUrl, matchedSupplierId: null };
  }

  const suppliers = await getSuppliersCache();
  for (const supplier of suppliers) {
    if (!isExtensionWebSupplier(supplier)) {
      continue;
    }
    const siteUrl = supplier.file_acquisition.site_url?.trim();
    if (siteUrl && supplierSiteMatches(tabUrl, siteUrl)) {
      return { tabId, tabUrl, matchedSupplierId: supplier.id };
    }
  }

  return { tabId, tabUrl, matchedSupplierId: null };
}
