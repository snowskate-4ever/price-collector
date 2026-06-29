import type {
  ConfigResponse,
  ConnectResponse,
  StatusResponse,
  UploadResponse,
} from "../shared/types";
import { getSession, setSession, setSiteUrl, getSiteUrl } from "../shared/storage";
import {
  buildConnectUrl,
  extractSuppliersRight,
  extractUserRecord,
  isLoggedInUser,
  normalizeSiteUrl,
  base64FromArrayBuffer,
  unwrapWaPayload,
  formatHttpErrorBody,
  coerceBool,
  sleep,
  buildUploadUrl,
  isHtmlLoginPage,
} from "../shared/utils";
import {
  fetchViaBackendTab,
  uploadViaBackendTab,
  hasBackendTabHint,
  getSpaConfigFromTab,
  resolveBackendTabForUpload,
  type TabFetchResult,
} from "./tab-api";

class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function parseJson<T>(result: {
  ok: boolean;
  status: number;
  body: string;
}): Promise<T> {
  const { ok: httpOk, status, body: text } = result;
  const trimmed = text.trim();
  if (trimmed.startsWith("<") || trimmed.startsWith("<!")) {
    const siteUrl = await getSiteUrl();
    const hasTab = await hasBackendTabHint(siteUrl);
    const isLogin = isHtmlLoginPage(trimmed);
    const isSizeLimit =
      /post_max_size|upload_max_filesize|entity too large|413/i.test(trimmed);
    if (isSizeLimit) {
      throw new ApiError(
        "Файл слишком большой для сервера (лимит PHP upload_max_filesize / post_max_size).",
        413,
      );
    }
    throw new ApiError(
      hasTab
        ? isLogin
          ? "Сессия motocomfort истекла. Откройте вкладку Shop-Script с plugin=madmdfactory, нажмите F5 и войдите в аккаунт."
          : `Сервер motocomfort вернул HTML вместо JSON (HTTP ${status}). Откройте #/files в Shop-Script, нажмите F5 и повторите.`
        : "Вкладка motocomfort не найдена. Откройте shop/?plugin=madmdfactory в Chrome и нажмите «Подключить».",
      401,
    );
  }

  let root: Record<string, unknown>;
  try {
    root = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new ApiError(formatHttpErrorBody(status, text), status);
  }

  if (!httpOk) {
    const msg =
      (Array.isArray(root.errors) ? root.errors.join("; ") : "") ||
      (typeof root.error === "string" ? root.error : "") ||
      `HTTP ${status}`;
    throw new ApiError(msg, status);
  }

  if (root.status === "fail") {
    const errors = Array.isArray(root.errors) ? root.errors.join("; ") : "Ошибка API";
    throw new ApiError(errors);
  }

  return unwrapWaPayload(root) as T;
}

async function sessionHint(): Promise<string> {
  const siteUrl = await getSiteUrl();
  const hasTab = await hasBackendTabHint(siteUrl);
  if (hasTab) {
    return "";
  }
  return " Оставьте вкладку бэкенда Webasyst открытой в Chrome.";
}

async function getEndpoint(
  key: keyof ConnectResponse["endpoints"],
): Promise<string> {
  const session = await getSession();
  if (!session?.endpoints?.[key]) {
    throw new ApiError("Сначала подключитесь к сайту (connect)");
  }
  return session.endpoints[key];
}

async function resolveConnectUrl(siteUrl: string): Promise<string> {
  const session = await getSession();
  if (
    session?.siteUrl === siteUrl &&
    session.endpoints?.connect
  ) {
    return session.endpoints.connect;
  }
  return buildConnectUrl(siteUrl);
}

async function fetchWithRetry(
  siteUrl: string,
  url: string,
  attempts = 3,
): Promise<TabFetchResult> {
  let last: TabFetchResult = { ok: false, status: 0, body: "" };

  for (let attempt = 0; attempt < attempts; attempt++) {
    last = await fetchViaBackendTab(siteUrl, url, { method: "GET" });
    if (last.ok) {
      return last;
    }
    if (last.status > 0 && last.status < 500) {
      return last;
    }
    if (attempt < attempts - 1) {
      await sleep(600);
    }
  }

  return last;
}

async function diagnoseConfigFailure(): Promise<string> {
  try {
    const st = await status();
    if (!st.connected) {
      return (
        "Ошибка config. Сессия Webasyst не активна — войдите в бэкенд " +
        "и обновите вкладку Shop-Script (F5). Проверьте files/status."
      );
    }
    if (!coerceBool(st.has_suppliers_right)) {
      return (
        "Ошибка config. Нет права plugin.madmdfactory.suppliers — " +
        "выдайте доступ к разделу «Поставщики»."
      );
    }
    return (
      "Ошибка config (500). Сессия и права в порядке — проверьте wa-log/php.log " +
      "и обновите плагин madmdfactory."
    );
  } catch (error) {
    const message = error instanceof ApiError ? error.message : String(error);
    return `Ошибка config. Не удалось проверить status: ${message}`;
  }
}

export async function ensureConnected(): Promise<void> {
  const session = await getSession();
  const siteUrl = await getSiteUrl();

  if (!session) {
    await connect(siteUrl);
    return;
  }

  try {
    const data = await status();
    if (data.connected && coerceBool(data.has_suppliers_right)) {
      return;
    }
  } catch {
    // reconnect below
  }

  await connect(siteUrl);
}

export async function connect(
  siteUrlInput: string,
  tabId?: number,
): Promise<ConnectResponse> {
  const siteUrl = normalizeSiteUrl(siteUrlInput);
  const connectUrl = await resolveConnectUrl(siteUrl);
  const raw = await fetchViaBackendTab(siteUrl, connectUrl, {
    method: "GET",
  }, tabId);
  const data = await parseJson<ConnectResponse>(raw);
  const payload = data as unknown as Record<string, unknown>;
  const userRecord = extractUserRecord(payload);

  if (!isLoggedInUser(userRecord) && !data.endpoints?.connect) {
    await setSession(null);
    throw new ApiError(
      `Сессия Webasyst не найдена. Откройте бэкенд и Shop-Script, войдите в аккаунт и нажмите «Подключить» снова.${await sessionHint()}`,
      401,
    );
  }

  const hasRight = extractSuppliersRight(userRecord, payload);
  if (!hasRight) {
    throw new ApiError(
      "Нет прав plugin.madmdfactory.suppliers. Попросите администратора выдать доступ к разделу «Поставщики» / «Импорт прайс-листов».",
      403,
    );
  }

  const site = data.site ?? ({} as ConnectResponse["site"]);
  await setSiteUrl(siteUrl);
  await setSession({
    siteUrl,
    endpoints: data.endpoints,
    uploadField: data.upload?.file_field ?? "supplier-price",
    backendUrl: site.backend_url ?? `${siteUrl}/webasyst/`,
    rootUrl: site.root_url ?? `${siteUrl}/`,
    siteName: site.name ?? "Motocomfort",
    userName: String(userRecord?.name ?? data.user?.name ?? "Пользователь"),
    hasSuppliersRight: hasRight,
    connectedAt: new Date().toISOString(),
  });

  return data;
}

export async function status(): Promise<StatusResponse> {
  const siteUrl = await getSiteUrl();
  const url = await getEndpoint("status");
  const raw = await fetchViaBackendTab(siteUrl, url, { method: "GET" });
  return parseJson<StatusResponse>(raw);
}

export async function config(): Promise<ConfigResponse> {
  const siteUrl = await getSiteUrl();
  const url = await getEndpoint("config");
  const raw = await fetchWithRetry(siteUrl, url);

  if (raw.ok) {
    const data = await parseJson<ConfigResponse>(raw);
    return { ...data, suppliers: data.suppliers ?? [] };
  }

  if (raw.status >= 500) {
    const diagnosis = await diagnoseConfigFailure();
    const spaFallback = await getSpaConfigFromTab(siteUrl);
    if (spaFallback?.suppliers?.length) {
      return spaFallback;
    }
    throw new ApiError(diagnosis, raw.status);
  }

  throw new ApiError(formatHttpErrorBody(raw.status, raw.body), raw.status);
}

export async function upload(
  supplierId: number,
  file: Blob,
  fileName: string,
  sourceUrl?: string,
  tabId?: number,
): Promise<UploadResponse> {
  const siteUrl = await getSiteUrl();
  let lastError: ApiError | null = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const activeTabId =
        tabId ??
        (await resolveBackendTabForUpload(siteUrl, {
          focus: false,
          preferActive: true,
        }));
      await connect(siteUrl, activeTabId);

      const session = await getSession();
      if (!session) {
        throw new ApiError("Нет активной сессии после подключения");
      }

      const fileBase64 = base64FromArrayBuffer(await file.arrayBuffer());
      const uploadUrl = session.endpoints.upload || buildUploadUrl(siteUrl);
      const raw = await uploadViaBackendTab(
        session.siteUrl,
        {
          url: uploadUrl,
          supplierId,
          fileField: session.uploadField,
          fileName,
          fileBase64,
          sourceUrl,
        },
        activeTabId,
      );
      return parseJson<UploadResponse>(raw);
    } catch (error) {
      lastError =
        error instanceof ApiError
          ? error
          : new ApiError(error instanceof Error ? error.message : String(error));
      const retryable =
        lastError.status === 401 ||
        lastError.status === 403 ||
        /сессия|истекла|html|подключ|таймаут|вкладк/i.test(lastError.message);
      if (!retryable || attempt === 2) {
        throw lastError;
      }
      tabId = undefined;
      await sleep(1000);
    }
  }

  throw lastError ?? new ApiError("Не удалось загрузить файл");
}

export { ApiError };
