import type { CollectionState, PendingUpload, StoredSession, SupplierConfig } from "./types";

const SESSION_KEY = "session";
const COLLECTION_KEY = "collectionState";
const SITE_URL_KEY = "siteUrl";
const SUPPLIERS_CACHE_KEY = "suppliersCache";
const PENDING_UPLOAD_KEY = "pendingUpload";

export async function getSiteUrl(): Promise<string> {
  const data = await chrome.storage.local.get(SITE_URL_KEY);
  return (data[SITE_URL_KEY] as string) || "https://motocomfort.ru";
}

export async function setSiteUrl(siteUrl: string): Promise<void> {
  await chrome.storage.local.set({ [SITE_URL_KEY]: siteUrl });
}

export async function getSession(): Promise<StoredSession | null> {
  const data = await chrome.storage.local.get(SESSION_KEY);
  return (data[SESSION_KEY] as StoredSession) || null;
}

export async function setSession(session: StoredSession | null): Promise<void> {
  if (session) {
    await chrome.storage.local.set({ [SESSION_KEY]: session });
  } else {
    await chrome.storage.local.remove(SESSION_KEY);
  }
}

export async function getCollectionState(): Promise<CollectionState> {
  const data = await chrome.storage.local.get(COLLECTION_KEY);
  return (
    (data[COLLECTION_KEY] as CollectionState) || {
      running: false,
      suppliers: [],
    }
  );
}

export async function setCollectionState(state: CollectionState): Promise<void> {
  await chrome.storage.local.set({ [COLLECTION_KEY]: state });
}

export async function getSuppliersCache(): Promise<SupplierConfig[]> {
  const data = await chrome.storage.local.get(SUPPLIERS_CACHE_KEY);
  return (data[SUPPLIERS_CACHE_KEY] as SupplierConfig[]) || [];
}

export async function setSuppliersCache(
  suppliers: SupplierConfig[],
): Promise<void> {
  await chrome.storage.local.set({ [SUPPLIERS_CACHE_KEY]: suppliers });
}

export async function getPendingUpload(): Promise<PendingUpload | null> {
  const data = await chrome.storage.local.get(PENDING_UPLOAD_KEY);
  return (data[PENDING_UPLOAD_KEY] as PendingUpload) || null;
}

export async function setPendingUpload(pending: PendingUpload): Promise<void> {
  await chrome.storage.local.set({ [PENDING_UPLOAD_KEY]: pending });
}

export async function clearPendingUpload(): Promise<void> {
  await chrome.storage.local.remove(PENDING_UPLOAD_KEY);
}
