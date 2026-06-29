import type { TabUploadPayload } from "../background/tab-api";

export const UPLOAD_STAGING_KEY = "mcUploadStaging";

export async function stageUploadPayload(
  payload: TabUploadPayload,
): Promise<void> {
  await chrome.storage.local.set({ [UPLOAD_STAGING_KEY]: payload });
}

export async function clearUploadStaging(): Promise<void> {
  await chrome.storage.local.remove(UPLOAD_STAGING_KEY);
}
