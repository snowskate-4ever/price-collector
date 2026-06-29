import type { ConfigResponse, FileAcquisition, SupplierConfig } from "./types";
import { EMPTY_FILE_ACQUISITION } from "./types";
import { unwrapWaPayload } from "./utils";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function normalizeSourceMode(raw: unknown): string {
  const mode = String(raw || "").toLowerCase();
  if (mode === "web" || mode === "site" || mode === "extension") {
    return "extension_web";
  }
  if (mode === "local" || mode === "extension_web" || mode === "disabled") {
    return mode;
  }
  return mode || "disabled";
}

export function normalizeFileAcquisition(raw: unknown): FileAcquisition {
  const record = asRecord(raw);
  if (!record) {
    return { ...EMPTY_FILE_ACQUISITION };
  }

  return {
    enabled: (record.enabled ?? record.file_enabled ?? 0) as number | boolean,
    source_mode: normalizeSourceMode(
      record.source_mode ?? record.sourceMode ?? record.import_source,
    ),
    local_path: String(record.local_path ?? record.localPath ?? ""),
    site_url: String(record.site_url ?? record.siteUrl ?? record.url ?? ""),
    download_url: String(record.download_url ?? record.downloadUrl ?? ""),
    download_hint: String(record.download_hint ?? record.downloadHint ?? ""),
    login: String(record.login ?? ""),
    filename_pattern: String(
      record.filename_pattern ?? record.filenamePattern ?? "",
    ),
  };
}

export function normalizeSupplierRecord(raw: unknown): SupplierConfig | null {
  const record = asRecord(raw);
  if (!record) {
    return null;
  }

  const id = Number(record.id ?? record.supplier_id);
  if (!Number.isFinite(id) || id <= 0) {
    return null;
  }

  const nested =
    record.file_acquisition ??
    record.fileAcquisition ??
    record.file_settings ??
    record.fileSettings;

  let fileAcquisition: FileAcquisition;
  if (nested) {
    fileAcquisition = normalizeFileAcquisition(nested);
  } else if (
    "source_mode" in record ||
    "enabled" in record ||
    "import_source" in record
  ) {
    fileAcquisition = normalizeFileAcquisition(record);
  } else {
    fileAcquisition = { ...EMPTY_FILE_ACQUISITION };
  }

  return {
    id,
    name: String(record.name ?? record.supplier_name ?? `Поставщик ${id}`),
    filename: String(record.filename ?? record.price_filename ?? ""),
    file_acquisition: fileAcquisition,
  };
}

export function extractSuppliersList(
  payload: Record<string, unknown>,
): SupplierConfig[] {
  const unwrapped = unwrapWaPayload<Record<string, unknown>>(payload);
  const candidates = [
    unwrapped.suppliers,
    (unwrapped.data as Record<string, unknown> | undefined)?.suppliers,
    unwrapped.items,
    unwrapped.list,
  ];

  for (const candidate of candidates) {
    if (!Array.isArray(candidate)) {
      continue;
    }
    const suppliers = candidate
      .map(normalizeSupplierRecord)
      .filter((item): item is SupplierConfig => item !== null);
    if (suppliers.length) {
      return suppliers;
    }
  }

  return [];
}

export function buildConfigResponse(
  suppliers: SupplierConfig[],
  source: "api" | "spa_cache" | "fallback_api" = "api",
): ConfigResponse {
  return {
    generated_at: new Date().toISOString(),
    suppliers,
    ...(source !== "api" ? { status: `ok_${source}` } : {}),
  };
}
