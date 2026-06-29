import type {
  SupplierCollectRequest,
  SupplierCollectResult,
} from "../shared/types";
import {
  assertPricelistBlob,
  base64FromArrayBuffer,
  isLikelyFileDownloadUrl,
  matchesFilename,
  pricelistNameFromResponse,
  resolveSupplierExportUrl,
  sleep,
} from "../shared/utils";

const EXPORT_KEYWORDS =
  /экспорт|выгруз|скачать|excel|xlsx?|остат|прайс|прайс-лист|export|download|csv/i;

function textMatches(el: Element, hint: string): boolean {
  if (!hint.trim()) {
    return false;
  }
  const text = elementLabel(el).toLowerCase();
  const hintLower = hint.trim().toLowerCase();
  return text.includes(hintLower) || hintLower.includes(text);
}

function elementLabel(el: Element): string {
  return [
    el.textContent,
    el.getAttribute("title"),
    el.getAttribute("aria-label"),
    el.getAttribute("data-original-title"),
  ]
    .filter(Boolean)
    .join(" ")
    .trim();
}

function looksLikeExportControl(el: Element, hint: string): boolean {
  const label = elementLabel(el);
  const href =
    el instanceof HTMLAnchorElement
      ? el.href
      : el.closest("a[href]")?.getAttribute("href") || "";

  if (hint && textMatches(el, hint)) {
    return true;
  }
  if (EXPORT_KEYWORDS.test(label)) {
    return true;
  }
  if (href && isLikelyFileDownloadUrl(href)) {
    return true;
  }
  if (/export|download/i.test(el.className)) {
    return true;
  }
  return false;
}

function findCatalogExportLink(hint: string): HTMLAnchorElement | null {
  const links = Array.from(
    document.querySelectorAll<HTMLAnchorElement>("a[href]"),
  ).filter((link) => isLikelyFileDownloadUrl(link.href));

  if (hint.trim()) {
    const hinted = links.find((link) => textMatches(link, hint));
    if (hinted) {
      return hinted;
    }
  }

  const drivebikeFull = links.find(
    (link) =>
      /catalog\/export/i.test(link.href) &&
      (/full-range/i.test(link.href) ||
        /полный складской/i.test(link.textContent || "")),
  );
  if (drivebikeFull) {
    return drivebikeFull;
  }

  const pricelistCsv = links.find((link) =>
    /прайс-лист/i.test(link.textContent || ""),
  );
  if (pricelistCsv) {
    return pricelistCsv;
  }

  return links[0] ?? null;
}

function findExportControl(hint: string): HTMLElement | null {
  const selectors = [
    "a[href]",
    "button",
    "[role='button']",
    "input[type='button']",
    "input[type='submit']",
    ".btn",
    "[class*='export']",
    "[class*='download']",
    "[onclick]",
  ];

  const seen = new Set<Element>();
  const candidates: HTMLElement[] = [];

  for (const selector of selectors) {
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
      if (seen.has(el)) {
        continue;
      }
      seen.add(el);
      if (!looksLikeExportControl(el, hint)) {
        continue;
      }
      candidates.push(el);
    }
  }

  if (!candidates.length) {
    return null;
  }

  if (hint.trim()) {
    const hinted = candidates.find((el) => textMatches(el, hint));
    if (hinted) {
      return hinted;
    }
  }

  return candidates[0] ?? null;
}

function tryOpenCatalogMenu(): void {
  for (const el of Array.from(
    document.querySelectorAll<HTMLElement>("a, button, span, li"),
  )) {
    const text = (el.textContent || "").trim();
    if (!/каталог товаров/i.test(text) || text.length > 40) {
      continue;
    }
    el.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    el.click();
    return;
  }
}

async function waitForCloudflare(maxMs: number): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < maxMs) {
    const title = document.title.toLowerCase();
    const body = document.body?.innerText?.toLowerCase() || "";
    const isChallenge =
      title.includes("just a moment") ||
      title.includes("attention required") ||
      body.includes("checking your browser") ||
      body.includes("verify you are human");
    if (!isChallenge) {
      return;
    }
    await sleep(1000);
  }
}

async function fetchFileFromUrl(
  url: string,
  fallbackName: string,
): Promise<{ blob: Blob; name: string }> {
  if (!isLikelyFileDownloadUrl(url)) {
    throw new Error(
      "Ссылка не ведёт на файл прайса. Укажите URL экспорта в настройках поставщика.",
    );
  }

  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const blob = await response.blob();
  const name = pricelistNameFromResponse(url, response, fallbackName);
  await assertPricelistBlob(blob, name);
  return { blob, name };
}

async function tryFetchFromCandidates(
  urls: string[],
  fallbackName: string,
  pattern: string,
): Promise<{ blob: Blob; name: string; sourceUrl: string } | null> {
  const unique = [...new Set(urls.filter(Boolean))];
  for (const url of unique) {
    if (!isLikelyFileDownloadUrl(url)) {
      continue;
    }
    try {
      const file = await fetchFileFromUrl(url, fallbackName);
      if (matchesFilename(file.name, pattern, fallbackName) || /\.csv|\.xlsx?/i.test(file.name)) {
        return { ...file, sourceUrl: url };
      }
    } catch {
      // try next URL
    }
  }
  return null;
}

async function collectFile(
  request: SupplierCollectRequest,
): Promise<SupplierCollectResult> {
  try {
    await waitForCloudflare(Math.min(request.timeoutMs, 120_000));
    const fallbackName = request.filenamePattern || "price.csv";

    const candidateUrls: string[] = [];

    if (request.downloadUrl?.trim()) {
      candidateUrls.push(request.downloadUrl.trim());
    }

    const knownExport = resolveSupplierExportUrl(
      window.location.origin,
      request.downloadUrl,
    );
    if (knownExport) {
      candidateUrls.push(knownExport);
    }

    const domLink = findCatalogExportLink(request.downloadHint);
    if (domLink?.href) {
      candidateUrls.push(domLink.href);
    }

    const fetched = await tryFetchFromCandidates(
      candidateUrls,
      fallbackName,
      request.filenamePattern,
    );
    if (fetched) {
      const buffer = await fetched.blob.arrayBuffer();
      return {
        type: "MC_COLLECT_RESULT",
        ok: true,
        base64: base64FromArrayBuffer(buffer),
        name: fetched.name,
        sourceUrl: fetched.sourceUrl,
      };
    }

    tryOpenCatalogMenu();
    await sleep(800);

    const menuLink = findCatalogExportLink(request.downloadHint);
    if (menuLink?.href) {
      const file = await fetchFileFromUrl(menuLink.href, fallbackName);
      const buffer = await file.blob.arrayBuffer();
      return {
        type: "MC_COLLECT_RESULT",
        ok: true,
        base64: base64FromArrayBuffer(buffer),
        name: file.name,
        sourceUrl: menuLink.href,
      };
    }

    const control = findExportControl(request.downloadHint);
    if (control) {
      control.click();
      await sleep(2500);
      const afterClick = findCatalogExportLink(request.downloadHint);
      if (afterClick?.href) {
        const file = await fetchFileFromUrl(afterClick.href, fallbackName);
        const buffer = await file.blob.arrayBuffer();
        return {
          type: "MC_COLLECT_RESULT",
          ok: true,
          base64: base64FromArrayBuffer(buffer),
          name: file.name,
          sourceUrl: afterClick.href,
        };
      }
    }

    return {
      type: "MC_COLLECT_RESULT",
      ok: false,
      error:
        "Не удалось скачать прайс. DriveBike: «Каталог товаров» → «Прайс-лист CSV». Нажмите «Собрать» — расширение попробует скачать автоматически. Либо укажите подсказку «Прайс-лист CSV (полный складской…)» в настройках поставщика.",
    };
  } catch (error) {
    return {
      type: "MC_COLLECT_RESULT",
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

chrome.runtime.onMessage.addListener(
  (message: SupplierCollectRequest, _sender, sendResponse) => {
    if (message?.type !== "MC_COLLECT_FILE") {
      return;
    }
    collectFile(message).then(sendResponse);
    return true;
  },
);
