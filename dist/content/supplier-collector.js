"use strict";
(() => {
  // src/shared/utils.ts
  function base64FromArrayBuffer(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }
  function matchesFilename(name, pattern, fallback) {
    const target = (pattern || fallback || "").toLowerCase();
    if (!target) return true;
    const lower = name.toLowerCase();
    return lower === target || lower.includes(target) || target.includes(lower);
  }
  var PRICELIST_EXT = /\.(xlsx?|csv|xml|zip|txt)(\?|$)/i;
  function isLikelyFileDownloadUrl(href) {
    try {
      const url = new URL(href);
      const full = `${url.pathname}${url.search}`.toLowerCase();
      if (PRICELIST_EXT.test(url.pathname)) {
        return true;
      }
      if (/download|export|price|остат|прайс|excel|xls|выгруз|csv/i.test(full)) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
  var SUPPLIER_EXPORT_URLS = {
    "client.drivebike.ru": "/dealer/catalog/export?type=full-range"
  };
  function resolveSupplierExportUrl(siteUrlOrHost, downloadUrl) {
    const rawDownload = downloadUrl?.trim() || "";
    if (rawDownload) {
      try {
        const abs = /^https?:\/\//i.test(rawDownload) ? rawDownload : `https://${siteUrlOrHost.replace(/^https?:\/\//i, "").split("/")[0]}${rawDownload.startsWith("/") ? rawDownload : `/${rawDownload}`}`;
        if (isLikelyFileDownloadUrl(abs)) {
          return abs;
        }
      } catch {
      }
    }
    let host = siteUrlOrHost.trim();
    try {
      host = new URL(/^https?:\/\//i.test(host) ? host : `https://${host}`).hostname;
    } catch {
      host = host.replace(/^https?:\/\//i, "").split("/")[0];
    }
    host = host.replace(/^www\./i, "").toLowerCase();
    const path = SUPPLIER_EXPORT_URLS[host];
    if (!path) {
      return null;
    }
    return `https://${host}${path}`;
  }
  function pricelistNameFromResponse(url, response, fallback) {
    const cd = response.headers.get("Content-Disposition") || "";
    const star = cd.match(/filename\*=UTF-8''([^;]+)/i);
    if (star?.[1]) {
      try {
        return decodeURIComponent(star[1]);
      } catch {
      }
    }
    const plain = cd.match(/filename="?([^";]+)"?/i);
    if (plain?.[1]) {
      return plain[1];
    }
    const fromUrl = filenameFromUrl(url, "");
    if (fromUrl && PRICELIST_EXT.test(fromUrl)) {
      return fromUrl;
    }
    const ct = (response.headers.get("Content-Type") || "").toLowerCase();
    const base = (fallback.replace(/\.(xlsx?|csv|xml)$/i, "") || "price").trim();
    if (ct.includes("csv") || /csv|export/i.test(url)) {
      return `${base}.csv`;
    }
    if (ct.includes("spreadsheet") || ct.includes("excel") || ct.includes("ms-excel")) {
      return `${base}.xlsx`;
    }
    return fallback;
  }
  function filenameFromUrl(url, fallback = "price.xlsx") {
    try {
      const parsed = new URL(url);
      const segment = parsed.pathname.split("/").pop() || "";
      const name = segment.split("?")[0];
      if (name && PRICELIST_EXT.test(name)) {
        return name;
      }
    } catch {
    }
    return fallback;
  }
  async function assertPricelistBlob(blob, fileName) {
    if (blob.size < 128) {
      throw new Error(
        `\xAB${fileName}\xBB \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u043C\u0430\u043B\u0435\u043D\u044C\u043A\u0438\u0439 (${blob.size} \u0431\u0430\u0439\u0442) \u2014 \u044D\u0442\u043E \u043D\u0435 \u043F\u0440\u0430\u0439\u0441.`
      );
    }
    const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
    const isHtml = head[0] === 60 || blob.type.includes("html") || blob.type.includes("text/html");
    if (isHtml) {
      throw new Error(
        "\u041F\u043E\u043B\u0443\u0447\u0435\u043D\u0430 HTML-\u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0430 \u0432\u043C\u0435\u0441\u0442\u043E \u0444\u0430\u0439\u043B\u0430. \u041D\u0430 \u0441\u0430\u0439\u0442\u0435 \u043F\u043E\u0441\u0442\u0430\u0432\u0449\u0438\u043A\u0430 \u043D\u0430\u0436\u043C\u0438\u0442\u0435 \xAB\u042D\u043A\u0441\u043F\u043E\u0440\u0442\xBB / \xAB\u0421\u043A\u0430\u0447\u0430\u0442\u044C \u043F\u0440\u0430\u0439\u0441\xBB (Excel, CSV), \u0437\u0430\u0442\u0435\u043C \u043F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u0435 \u0441\u0431\u043E\u0440."
      );
    }
    const isZip = head[0] === 80 && head[1] === 75;
    if (isZip) {
      return;
    }
    const isCsvLike = /\.csv|\.txt|\.xml/i.test(fileName) || blob.type.includes("csv") || blob.type.includes("text/plain");
    if (isCsvLike && !isHtml) {
      return;
    }
    if (PRICELIST_EXT.test(fileName)) {
      return;
    }
    throw new Error(
      `\xAB${fileName}\xBB \u043D\u0435 \u043F\u043E\u0445\u043E\u0436 \u043D\u0430 \u043F\u0440\u0430\u0439\u0441 (xlsx/csv/xml). \u0423\u043A\u0430\u0436\u0438\u0442\u0435 \xAB\u041F\u043E\u0434\u0441\u043A\u0430\u0437\u043A\u0443 \u0434\u043B\u044F \u0441\u043A\u0430\u0447\u0438\u0432\u0430\u043D\u0438\u044F\xBB \u0432 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0430\u0445 \u043F\u043E\u0441\u0442\u0430\u0432\u0449\u0438\u043A\u0430 \u0438\u043B\u0438 \u0441\u043A\u0430\u0447\u0430\u0439\u0442\u0435 \u0444\u0430\u0439\u043B \u0432\u0440\u0443\u0447\u043D\u0443\u044E \u043D\u0430 \u0441\u0430\u0439\u0442\u0435.`
    );
  }
  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // src/content/supplier-collector.ts
  var EXPORT_KEYWORDS = /экспорт|выгруз|скачать|excel|xlsx?|остат|прайс|прайс-лист|export|download|csv/i;
  function textMatches(el, hint) {
    if (!hint.trim()) {
      return false;
    }
    const text = elementLabel(el).toLowerCase();
    const hintLower = hint.trim().toLowerCase();
    return text.includes(hintLower) || hintLower.includes(text);
  }
  function elementLabel(el) {
    return [
      el.textContent,
      el.getAttribute("title"),
      el.getAttribute("aria-label"),
      el.getAttribute("data-original-title")
    ].filter(Boolean).join(" ").trim();
  }
  function looksLikeExportControl(el, hint) {
    const label = elementLabel(el);
    const href = el instanceof HTMLAnchorElement ? el.href : el.closest("a[href]")?.getAttribute("href") || "";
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
  function findCatalogExportLink(hint) {
    const links = Array.from(
      document.querySelectorAll("a[href]")
    ).filter((link) => isLikelyFileDownloadUrl(link.href));
    if (hint.trim()) {
      const hinted = links.find((link) => textMatches(link, hint));
      if (hinted) {
        return hinted;
      }
    }
    const drivebikeFull = links.find(
      (link) => /catalog\/export/i.test(link.href) && (/full-range/i.test(link.href) || /полный складской/i.test(link.textContent || ""))
    );
    if (drivebikeFull) {
      return drivebikeFull;
    }
    const pricelistCsv = links.find(
      (link) => /прайс-лист/i.test(link.textContent || "")
    );
    if (pricelistCsv) {
      return pricelistCsv;
    }
    return links[0] ?? null;
  }
  function findExportControl(hint) {
    const selectors = [
      "a[href]",
      "button",
      "[role='button']",
      "input[type='button']",
      "input[type='submit']",
      ".btn",
      "[class*='export']",
      "[class*='download']",
      "[onclick]"
    ];
    const seen = /* @__PURE__ */ new Set();
    const candidates = [];
    for (const selector of selectors) {
      for (const el of Array.from(document.querySelectorAll(selector))) {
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
  function tryOpenCatalogMenu() {
    for (const el of Array.from(
      document.querySelectorAll("a, button, span, li")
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
  async function waitForCloudflare(maxMs) {
    const started = Date.now();
    while (Date.now() - started < maxMs) {
      const title = document.title.toLowerCase();
      const body = document.body?.innerText?.toLowerCase() || "";
      const isChallenge = title.includes("just a moment") || title.includes("attention required") || body.includes("checking your browser") || body.includes("verify you are human");
      if (!isChallenge) {
        return;
      }
      await sleep(1e3);
    }
  }
  async function fetchFileFromUrl(url, fallbackName) {
    if (!isLikelyFileDownloadUrl(url)) {
      throw new Error(
        "\u0421\u0441\u044B\u043B\u043A\u0430 \u043D\u0435 \u0432\u0435\u0434\u0451\u0442 \u043D\u0430 \u0444\u0430\u0439\u043B \u043F\u0440\u0430\u0439\u0441\u0430. \u0423\u043A\u0430\u0436\u0438\u0442\u0435 URL \u044D\u043A\u0441\u043F\u043E\u0440\u0442\u0430 \u0432 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0430\u0445 \u043F\u043E\u0441\u0442\u0430\u0432\u0449\u0438\u043A\u0430."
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
  async function tryFetchFromCandidates(urls, fallbackName, pattern) {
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
      }
    }
    return null;
  }
  async function collectFile(request) {
    try {
      await waitForCloudflare(Math.min(request.timeoutMs, 12e4));
      const fallbackName = request.filenamePattern || "price.csv";
      const candidateUrls = [];
      if (request.downloadUrl?.trim()) {
        candidateUrls.push(request.downloadUrl.trim());
      }
      const knownExport = resolveSupplierExportUrl(
        window.location.origin,
        request.downloadUrl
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
        request.filenamePattern
      );
      if (fetched) {
        const buffer = await fetched.blob.arrayBuffer();
        return {
          type: "MC_COLLECT_RESULT",
          ok: true,
          base64: base64FromArrayBuffer(buffer),
          name: fetched.name,
          sourceUrl: fetched.sourceUrl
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
          sourceUrl: menuLink.href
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
            sourceUrl: afterClick.href
          };
        }
      }
      return {
        type: "MC_COLLECT_RESULT",
        ok: false,
        error: "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0441\u043A\u0430\u0447\u0430\u0442\u044C \u043F\u0440\u0430\u0439\u0441. DriveBike: \xAB\u041A\u0430\u0442\u0430\u043B\u043E\u0433 \u0442\u043E\u0432\u0430\u0440\u043E\u0432\xBB \u2192 \xAB\u041F\u0440\u0430\u0439\u0441-\u043B\u0438\u0441\u0442 CSV\xBB. \u041D\u0430\u0436\u043C\u0438\u0442\u0435 \xAB\u0421\u043E\u0431\u0440\u0430\u0442\u044C\xBB \u2014 \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u0435 \u043F\u043E\u043F\u0440\u043E\u0431\u0443\u0435\u0442 \u0441\u043A\u0430\u0447\u0430\u0442\u044C \u0430\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438. \u041B\u0438\u0431\u043E \u0443\u043A\u0430\u0436\u0438\u0442\u0435 \u043F\u043E\u0434\u0441\u043A\u0430\u0437\u043A\u0443 \xAB\u041F\u0440\u0430\u0439\u0441-\u043B\u0438\u0441\u0442 CSV (\u043F\u043E\u043B\u043D\u044B\u0439 \u0441\u043A\u043B\u0430\u0434\u0441\u043A\u043E\u0439\u2026)\xBB \u0432 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0430\u0445 \u043F\u043E\u0441\u0442\u0430\u0432\u0449\u0438\u043A\u0430."
      };
    } catch (error) {
      return {
        type: "MC_COLLECT_RESULT",
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  }
  chrome.runtime.onMessage.addListener(
    (message, _sender, sendResponse) => {
      if (message?.type !== "MC_COLLECT_FILE") {
        return;
      }
      collectFile(message).then(sendResponse);
      return true;
    }
  );
})();
