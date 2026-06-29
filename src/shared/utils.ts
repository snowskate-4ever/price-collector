export function normalizeSiteUrl(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, "");
  if (!trimmed) {
    throw new Error("Укажите URL сайта");
  }
  const withProtocol = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  const url = new URL(withProtocol);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("Некорректный URL сайта");
  }
  return `${url.protocol}//${url.host}`;
}

export function buildConnectUrl(siteUrl: string): string {
  const base = normalizeSiteUrl(siteUrl);
  return `${base}/webasyst/shop/?plugin=madmdfactory&module=files&action=connect`;
}

export function buildUploadUrl(siteUrl: string): string {
  const base = normalizeSiteUrl(siteUrl);
  return `${base}/webasyst/shop/?plugin=madmdfactory&module=files&action=upload`;
}

export function resolveApiUrl(url: string, pageHref: string): string {
  const pageBase = pageHref.split("#")[0];
  return new URL(url, pageBase).href;
}

export function isHtmlLoginPage(html: string): boolean {
  const sample = html.slice(0, 12_000).toLowerCase();
  if (sample.includes('type="password"') || sample.includes("type='password'")) {
    return true;
  }
  if (sample.includes('name="password"') && /login|войти|auth/i.test(sample)) {
    return true;
  }
  return /(?:wa-login|login-form|auth\/login|войти в webasyst)/i.test(sample);
}

export function filesPageUrl(backendUrl: string): string {
  const base = backendUrl.replace(/\/+$/, "");
  return `${base}/shop/?plugin=madmdfactory#/files`;
}

export function blobFromBase64(base64: string, mimeType?: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], {
    type: mimeType || "application/octet-stream",
  });
}

export function base64FromArrayBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function filenameFromPath(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const parts = normalized.split("/");
  return parts[parts.length - 1] || "price.xlsx";
}

export function matchesFilename(
  name: string,
  pattern: string,
  fallback: string,
): boolean {
  const target = (pattern || fallback || "").toLowerCase();
  if (!target) return true;
  const lower = name.toLowerCase();
  return lower === target || lower.includes(target) || target.includes(lower);
}

const PRICELIST_EXT = /\.(xlsx?|csv|xml|zip|txt)(\?|$)/i;

/** When site_url is only the domain root, open this path instead. */
const SUPPLIER_ENTRY_PATHS: Readonly<Record<string, string>> = {
  "client.drivebike.ru": "/dealer/catalog",
};

/**
 * URL to open when user clicks «Перейти на сайт».
 * Prefers a concrete path in site_url; otherwise download_url (page, not file)
 * or a known catalog path for the supplier host.
 */
export function resolveSupplierBrowseUrl(fa: {
  site_url?: string;
  download_url?: string;
}): string {
  const siteUrl = fa.site_url?.trim() || "";
  const downloadUrl = fa.download_url?.trim() || "";

  const toAbsolute = (raw: string) =>
    /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;

  if (siteUrl) {
    try {
      const url = new URL(toAbsolute(siteUrl));
      const path = url.pathname.replace(/\/$/, "");
      if (path) {
        return url.href;
      }
      const host = url.hostname.replace(/^www\./i, "").toLowerCase();
      const entryPath = SUPPLIER_ENTRY_PATHS[host];
      if (entryPath) {
        return `${url.origin}${entryPath}`;
      }
      return url.href;
    } catch {
      // fall through
    }
  }

  if (downloadUrl && !isLikelyFileDownloadUrl(downloadUrl)) {
    return toAbsolute(downloadUrl);
  }

  return siteUrl;
}

export function isLikelyFileDownloadUrl(href: string): boolean {
  try {
    const url = new URL(href);
    const full = `${url.pathname}${url.search}`.toLowerCase();
    if (PRICELIST_EXT.test(url.pathname)) {
      return true;
    }
    if (
      /download|export|price|остат|прайс|excel|xls|выгруз|csv/i.test(full)
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isPricelistFileName(fileName: string): boolean {
  return PRICELIST_EXT.test(fileName.toLowerCase());
}

/** Default export endpoints when site_url is only the domain or catalog root. */
export const SUPPLIER_EXPORT_URLS: Readonly<Record<string, string>> = {
  "client.drivebike.ru": "/dealer/catalog/export?type=full-range",
};

export function resolveSupplierExportUrl(
  siteUrlOrHost: string,
  downloadUrl?: string,
): string | null {
  const rawDownload = downloadUrl?.trim() || "";
  if (rawDownload) {
    try {
      const abs = /^https?:\/\//i.test(rawDownload)
        ? rawDownload
        : `https://${siteUrlOrHost.replace(/^https?:\/\//i, "").split("/")[0]}${rawDownload.startsWith("/") ? rawDownload : `/${rawDownload}`}`;
      if (isLikelyFileDownloadUrl(abs)) {
        return abs;
      }
    } catch {
      // ignore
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

export function pricelistNameFromResponse(
  url: string,
  response: Response,
  fallback: string,
): string {
  const cd = response.headers.get("Content-Disposition") || "";
  const star = cd.match(/filename\*=UTF-8''([^;]+)/i);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      // ignore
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

export function filenameFromUrl(url: string, fallback = "price.xlsx"): string {
  try {
    const parsed = new URL(url);
    const segment = parsed.pathname.split("/").pop() || "";
    const name = segment.split("?")[0];
    if (name && PRICELIST_EXT.test(name)) {
      return name;
    }
  } catch {
    // ignore
  }
  return fallback;
}

export async function assertPricelistBlob(
  blob: Blob,
  fileName: string,
): Promise<void> {
  if (blob.size < 128) {
    throw new Error(
      `«${fileName}» слишком маленький (${blob.size} байт) — это не прайс.`,
    );
  }

  const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  const isHtml =
    head[0] === 0x3c ||
    blob.type.includes("html") ||
    blob.type.includes("text/html");
  if (isHtml) {
    throw new Error(
      "Получена HTML-страница вместо файла. На сайте поставщика нажмите «Экспорт» / «Скачать прайс» (Excel, CSV), затем повторите сбор.",
    );
  }

  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  if (isZip) {
    return;
  }
  const isCsvLike =
    /\.csv|\.txt|\.xml/i.test(fileName) ||
    blob.type.includes("csv") ||
    blob.type.includes("text/plain");
  if (isCsvLike && !isHtml) {
    return;
  }
  if (PRICELIST_EXT.test(fileName)) {
    return;
  }

  throw new Error(
    `«${fileName}» не похож на прайс (xlsx/csv/xml). Укажите «Подсказку для скачивания» в настройках поставщика или скачайте файл вручную на сайте.`,
  );
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      setTimeout(() => reject(new Error(message)), ms);
    }),
  ]);
}

export const API_TIMEOUT_MS = 20_000;

/** Webasyst returns login HTML for POST without these headers. */
export const WEBASYST_API_HEADERS: Readonly<Record<string, string>> = {
  "X-Requested-With": "XMLHttpRequest",
  Accept: "application/json, text/javascript, */*; q=0.01",
};

export function buildStatusUrl(siteUrl: string): string {
  const base = normalizeSiteUrl(siteUrl);
  return `${base}/webasyst/shop/?plugin=madmdfactory&module=files&action=status`;
}

export function isSupplierCollectionEnabled(
  fa?: { enabled?: unknown; source_mode?: string } | null,
): boolean {
  if (!fa) {
    return false;
  }
  if (!coerceBool(fa.enabled)) {
    return false;
  }
  const mode = String(fa.source_mode || "").toLowerCase();
  return mode !== "disabled" && mode !== "";
}

export function supplierModeLabel(mode: string | undefined): string {
  switch (String(mode || "").toLowerCase()) {
    case "local":
      return "Локальный файл";
    case "extension_web":
      return "Сайт";
    case "disabled":
      return "Отключено";
    default:
      return mode || "—";
  }
}

export function originFromUrl(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** Whether the browser tab is on the supplier site configured in file_acquisition. */
export function supplierSiteMatches(tabUrl: string, siteUrl: string): boolean {
  if (!tabUrl?.trim() || !siteUrl?.trim()) {
    return false;
  }
  try {
    const tab = new URL(tabUrl);
    const site = new URL(siteUrl);
    const normHost = (host: string) => host.replace(/^www\./i, "").toLowerCase();
    if (normHost(tab.hostname) !== normHost(site.hostname)) {
      return false;
    }
    const sitePath = site.pathname.replace(/\/$/, "");
    if (sitePath && sitePath !== "" && sitePath !== "/") {
      return tab.pathname.startsWith(sitePath);
    }
    return true;
  } catch {
    return false;
  }
}

export function isExtensionWebSupplier(supplier: {
  file_acquisition?: { source_mode?: string };
}): boolean {
  return (
    String(supplier.file_acquisition?.source_mode || "").toLowerCase() ===
    "extension_web"
  );
}

/** PHP/Webasyst often returns 1/0 or "1"/"0" instead of boolean. */
export function coerceBool(value: unknown): boolean {
  if (value === true || value === 1) {
    return true;
  }
  if (value === false || value === 0 || value === null || value === undefined) {
    return false;
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    return normalized === "1" || normalized === "true" || normalized === "yes";
  }
  return Boolean(value);
}

export function backendLoginUrl(siteUrl: string): string {
  const base = normalizeSiteUrl(siteUrl);
  return `${base}/webasyst/`;
}

export function extractSuppliersRight(
  user: Record<string, unknown> | undefined,
  payload?: Record<string, unknown>,
): boolean {
  if (user) {
    if ("has_suppliers_right" in user) {
      return coerceBool(user.has_suppliers_right);
    }
    if ("hasSuppliersRight" in user) {
      return coerceBool(user.hasSuppliersRight);
    }
    const rights = user.rights;
    if (rights && typeof rights === "object") {
      const r = rights as Record<string, unknown>;
      return coerceBool(r.suppliers ?? r.madmdfactory_suppliers);
    }
  }
  if (payload && "has_suppliers_right" in payload) {
    return coerceBool(payload.has_suppliers_right);
  }
  return false;
}

export function extractUserRecord(
  payload: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const user = payload.user;
  if (user && typeof user === "object") {
    return user as Record<string, unknown>;
  }
  if (payload.user_id !== undefined || payload.user_name !== undefined) {
    return {
      id: payload.user_id,
      name: payload.user_name,
      has_suppliers_right: payload.has_suppliers_right,
    };
  }
  return undefined;
}

export function unwrapWaPayload<T extends Record<string, unknown>>(
  parsed: Record<string, unknown>,
): T {
  const inner = parsed.data;
  if (inner && typeof inner === "object" && !Array.isArray(inner)) {
    const record = inner as Record<string, unknown>;
    if (
      "endpoints" in record ||
      "connected" in record ||
      "suppliers" in record ||
      "api_version" in record ||
      ("supplier_id" in record && "original_name" in record)
    ) {
      return record as T;
    }
  }
  return parsed as T;
}

export function isLoggedInUser(user: Record<string, unknown> | undefined): boolean {
  if (!user) {
    return false;
  }
  const id = user.id;
  if (typeof id === "number") {
    return id > 0;
  }
  if (typeof id === "string") {
    return Number(id) > 0;
  }
  return Boolean(user.name);
}

/** Turn HTML/JSON error bodies into a short user-facing message. */
export function formatHttpErrorBody(status: number, body: string): string {
  const trimmed = body.trim();

  try {
    const json = JSON.parse(trimmed) as Record<string, unknown>;
    const errors = Array.isArray(json.errors)
      ? json.errors.join("; ")
      : typeof json.error === "string"
        ? json.error
        : typeof json.message === "string"
          ? json.message
          : "";
    if (errors) {
      return `Ошибка сервера (${status}): ${errors}`;
    }
  } catch {
    // not JSON
  }

  const fatal =
    trimmed.match(/Fatal error:[^<\n]+/i)?.[0] ||
    trimmed.match(/Uncaught[^<\n]+/i)?.[0];
  if (fatal) {
    const short = fatal.replace(/\s+/g, " ").slice(0, 220);
    return `Ошибка PHP (${status}): ${short}`;
  }

  if (status >= 500) {
    return (
      `Ошибка сервера (${status}) при action=config. ` +
      "Проверьте wa-log/php.log на сервере и обновите плагин madmdfactory (≥0.1.26). " +
      "Откройте #/suppliers и нажмите «Обновить» — расширение попробует взять список из SPA."
    );
  }

  return `Некорректный ответ сервера (${status})`;
}
