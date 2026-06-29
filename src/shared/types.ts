export type SourceMode = "local" | "extension_web" | "disabled";

export interface FileAcquisition {
  enabled: number | boolean;
  source_mode: SourceMode | string;
  local_path: string;
  site_url: string;
  download_url: string;
  download_hint: string;
  login: string;
  filename_pattern: string;
}

export const EMPTY_FILE_ACQUISITION: FileAcquisition = {
  enabled: 0,
  source_mode: "disabled",
  local_path: "",
  site_url: "",
  download_url: "",
  download_hint: "",
  login: "",
  filename_pattern: "",
};

export interface SupplierConfig {
  id: number;
  name: string;
  filename: string;
  file_acquisition: FileAcquisition;
}

export interface ConnectResponse {
  status?: string;
  api_version: number;
  plugin_version: string;
  site: {
    name: string;
    root_url: string;
    backend_url: string;
  };
  user: {
    id: number;
    name: string;
    has_suppliers_right: boolean;
  };
  endpoints: {
    connect: string;
    status: string;
    config: string;
    upload: string;
  };
  upload: {
    file_field: string;
    max_size_hint?: string;
  };
  errors?: string[];
}

export interface StatusResponse {
  connected: boolean;
  user_id?: number;
  user_name?: string;
  has_suppliers_right?: boolean;
  status?: string;
  errors?: string[];
}

export interface ConfigResponse {
  generated_at: string;
  suppliers: SupplierConfig[];
  status?: string;
  errors?: string[];
}

export interface UploadResponse {
  id: number;
  supplier_id: number;
  status: string;
  updated_at: string;
  original_name: string;
  errors?: string[];
}

export interface StoredSession {
  siteUrl: string;
  endpoints: ConnectResponse["endpoints"];
  uploadField: string;
  backendUrl: string;
  rootUrl: string;
  siteName: string;
  userName: string;
  hasSuppliersRight: boolean;
  connectedAt: string;
}

export interface CollectedFile {
  blob: Blob;
  name: string;
  sourceUrl?: string;
}

export type SupplierCollectionStatus =
  | "pending"
  | "running"
  | "success"
  | "error"
  | "skipped";

export interface SupplierProgress {
  supplierId: number;
  supplierName: string;
  status: SupplierCollectionStatus;
  message?: string;
}

export interface CollectionState {
  running: boolean;
  startedAt?: string;
  finishedAt?: string;
  suppliers: SupplierProgress[];
}

export interface PendingUpload {
  supplierId: number;
  supplierName: string;
  fileName: string;
  fileBase64: string;
  sourceUrl?: string;
  savedAt: string;
}

export type BackgroundMessage =
  | { type: "CONNECT"; siteUrl: string }
  | { type: "STATUS" }
  | { type: "START_COLLECTION" }
  | { type: "GET_COLLECTION_STATE" }
  | { type: "GET_CONFIG"; allowFallback?: boolean }
  | {
      type: "UPLOAD_FILE";
      supplierId: number;
      fileName: string;
      fileBase64: string;
      sourceUrl?: string;
    }
  | { type: "OPEN_SUPPLIER_SITE"; supplierId: number; tabId?: number }
  | { type: "COLLECT_WEB_SUPPLIER"; supplierId: number; tabId?: number }
  | { type: "RETRY_PENDING_UPLOAD"; supplierId?: number }
  | { type: "GO_AND_UPLOAD_PRICELIST"; supplierId?: number }
  | { type: "GET_PENDING_UPLOAD" }
  | { type: "GET_ACTIVE_TAB_CONTEXT" }
  | { type: "OPEN_BACKEND_TAB" }
  | { type: "GET_EVENT_LOG" }
  | { type: "CLEAR_EVENT_LOG" }
  | { type: "LOG_EVENT"; level: "info" | "ok" | "warn" | "error"; message: string; detail?: string }
  | { type: "PICK_LOCAL_FILE"; supplierId: number; supplierName: string }
  | { type: "MC_BRIDGE_CONNECT"; siteUrl: string; requestId?: string }
  | { type: "MC_BRIDGE_STATUS"; requestId?: string }
  | { type: "MC_BRIDGE_PING"; requestId?: string };

export type BackgroundResponse =
  | { ok: true; data?: unknown }
  | { ok: false; error: string };

export interface SupplierCollectRequest {
  type: "MC_COLLECT_FILE";
  downloadUrl: string;
  downloadHint: string;
  filenamePattern: string;
  timeoutMs: number;
}

export interface SupplierCollectResult {
  type: "MC_COLLECT_RESULT";
  ok: boolean;
  error?: string;
  base64?: string;
  name?: string;
  sourceUrl?: string;
}

export const NATIVE_HOST_NAME = "com.motocomfort.pricelist";
export const BRIDGE_SOURCE = "motocomfort-pricelist";
export const PAGE_SOURCE = "motocomfort-admin";
export const DEFAULT_SITE_URL = "https://motocomfort.ru";
