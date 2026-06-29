import type { FileAcquisition } from "../shared/types";
import type { CollectedFile } from "../shared/types";
import { matchesFilename, originFromUrl, sleep, assertPricelistBlob, withTimeout, resolveSupplierBrowseUrl, isPricelistFileName } from "../shared/utils";
import { hasHostPermission } from "../shared/permissions";
import type { SupplierCollectResult } from "../shared/types";

const PAGE_LOAD_TIMEOUT_MS = 120_000;
const COLLECT_TIMEOUT_MS = 180_000;

async function assertHostPermission(siteUrl: string): Promise<void> {
  const origin = originFromUrl(siteUrl);
  if (!origin) {
    throw new Error(`Некорректный site_url: ${siteUrl}`);
  }
  if (!(await hasHostPermission(siteUrl))) {
    throw new Error(
      `Нет доступа к ${origin}. В popup нажмите «Перейти на сайт» и разрешите доступ.`,
    );
  }
}

export function waitForTabComplete(tabId: number, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();

    const listener = (
      updatedTabId: number,
      info: chrome.tabs.TabChangeInfo,
    ) => {
      if (updatedTabId !== tabId || info.status !== "complete") {
        return;
      }
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };

    chrome.tabs.onUpdated.addListener(listener);

    chrome.tabs.get(tabId, (tab) => {
      if (chrome.runtime.lastError) {
        chrome.tabs.onUpdated.removeListener(listener);
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (tab.status === "complete") {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
        return;
      }
      if (Date.now() - started > timeoutMs) {
        chrome.tabs.onUpdated.removeListener(listener);
        reject(new Error("Таймаут загрузки страницы поставщика"));
      }
    });

    setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error("Таймаут загрузки страницы поставщика"));
    }, timeoutMs);
  });
}

function collectViaContentScript(
  tabId: number,
  acquisition: FileAcquisition,
  filename: string,
): Promise<CollectedFile> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error("Таймаут сбора файла на сайте поставщика"));
    }, COLLECT_TIMEOUT_MS);

    chrome.tabs.sendMessage(
      tabId,
      {
        type: "MC_COLLECT_FILE",
        downloadUrl: acquisition.download_url || "",
        downloadHint: acquisition.download_hint || "",
        filenamePattern: acquisition.filename_pattern || filename,
        timeoutMs: COLLECT_TIMEOUT_MS,
      },
      (response: SupplierCollectResult | undefined) => {
        clearTimeout(timeout);
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!response?.ok || !response.base64) {
          reject(new Error(response?.error || "Файл не найден на странице"));
          return;
        }

        const bytes = Uint8Array.from(atob(response.base64), (c) =>
          c.charCodeAt(0),
        );
        resolve({
          blob: new Blob([bytes]),
          name: response.name || filename,
          sourceUrl: response.sourceUrl || acquisition.site_url,
        });
      },
    );
  });
}

async function injectCollectorScript(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content/supplier-collector.js"],
  });
}

async function setupDownloadInterceptor(
  tabId: number,
  pattern: string,
  fallbackName: string,
): Promise<{
  waitForDownload: () => Promise<CollectedFile>;
  cleanup: () => void;
}> {
  let resolveDownload: ((file: CollectedFile) => void) | null = null;
  let rejectDownload: ((error: Error) => void) | null = null;

  const downloadPromise = new Promise<CollectedFile>((resolve, reject) => {
    resolveDownload = resolve;
    rejectDownload = reject;
  });

  const tab = await chrome.tabs.get(tabId);
  const tabOrigin = tab.url ? originFromUrl(tab.url) : null;

  const onCreated = (item: chrome.downloads.DownloadItem) => {
    const itemTabId = (item as chrome.downloads.DownloadItem & { tabId?: number })
      .tabId;
    const downloadUrl = item.finalUrl || item.url || "";

    if (itemTabId !== undefined && itemTabId !== -1 && itemTabId !== tabId) {
      return;
    }

    if (itemTabId === -1 && tabOrigin) {
      const dlOrigin = originFromUrl(downloadUrl);
      if (dlOrigin && dlOrigin !== tabOrigin) {
        return;
      }
    }

    const fileName = item.filename?.split(/[/\\]/).pop() || item.filename || "";
    const nameLooksLikePricelist = isPricelistFileName(fileName);
    if (
      !nameLooksLikePricelist &&
      !matchesFilename(fileName, pattern, fallbackName)
    ) {
      return;
    }

    chrome.downloads.cancel(item.id, () => {
      fetch(downloadUrl, { credentials: "include" })
        .then((response) => {
          if (!response.ok) {
            throw new Error(`HTTP ${response.status} при скачивании`);
          }
          return response.blob();
        })
        .then(async (blob) => {
          const resolvedName = fileName || fallbackName;
          await assertPricelistBlob(blob, resolvedName);
          resolveDownload?.({
            blob,
            name: resolvedName,
            sourceUrl: downloadUrl,
          });
        })
        .catch((error) => {
          rejectDownload?.(
            error instanceof Error ? error : new Error(String(error)),
          );
        });
    });
  };

  chrome.downloads.onCreated.addListener(onCreated);

  return {
    waitForDownload: () => downloadPromise,
    cleanup: () => {
      chrome.downloads.onCreated.removeListener(onCreated);
    },
  };
}

export async function collectWebFileInTab(
  tabId: number,
  acquisition: FileAcquisition,
  supplierFilename: string,
): Promise<CollectedFile> {
  const pattern = acquisition.filename_pattern || supplierFilename;
  const interceptor = await setupDownloadInterceptor(
    tabId,
    pattern,
    supplierFilename,
  );

  try {
    await injectCollectorScript(tabId);

    try {
      return await withTimeout(
        collectViaContentScript(tabId, acquisition, supplierFilename),
        10_000,
        "Автопоиск ссылки не дал файл",
      );
    } catch {
      // wait for user to click export / download on supplier site
    }

    return await withTimeout(
      interceptor.waitForDownload(),
      COLLECT_TIMEOUT_MS - 10_000,
      "За это время нажмите «Экспорт» / Excel на странице каталога — расширение перехватит скачивание.",
    );
  } finally {
    interceptor.cleanup();
  }
}

export async function collectWebFile(
  acquisition: FileAcquisition,
  supplierFilename: string,
): Promise<CollectedFile> {
  const siteUrl = acquisition.site_url?.trim();
  if (!siteUrl) {
    throw new Error("Не указан site_url в настройках поставщика");
  }

  await assertHostPermission(siteUrl);

  const browseUrl = resolveSupplierBrowseUrl(acquisition);
  const tab = await chrome.tabs.create({
    url: browseUrl,
    active: true,
  });
  if (!tab.id) {
    throw new Error("Не удалось открыть вкладку поставщика");
  }

  const tabId = tab.id;

  try {
    await waitForTabComplete(tabId, PAGE_LOAD_TIMEOUT_MS);
    await sleep(1500);
    return await collectWebFileInTab(tabId, acquisition, supplierFilename);
  } finally {
    try {
      await chrome.tabs.remove(tabId);
    } catch {
      // tab may already be closed by user
    }
  }
}
