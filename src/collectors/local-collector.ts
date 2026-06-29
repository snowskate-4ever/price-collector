import { NATIVE_HOST_NAME } from "../shared/types";
import { blobFromBase64, filenameFromPath } from "../shared/utils";
import type { CollectedFile } from "../shared/types";

interface NativeReadRequest {
  action: "read_file";
  path: string;
}

interface NativeReadResponse {
  ok: boolean;
  name?: string;
  base64?: string;
  mtime?: string;
  error?: string;
}

function sendNativeMessage<T>(message: object): Promise<T> {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, message, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(response as T);
      });
    } catch (error) {
      reject(error);
    }
  });
}

export async function isNativeHostAvailable(): Promise<boolean> {
  try {
    const response = await sendNativeMessage<{ ok: boolean }>({
      action: "ping",
    });
    return Boolean(response?.ok);
  } catch {
    return false;
  }
}

export async function collectLocalFile(localPath: string): Promise<CollectedFile> {
  if (!localPath.trim()) {
    throw new Error("Не указан local_path в настройках поставщика");
  }

  const response = await sendNativeMessage<NativeReadResponse>({
    action: "read_file",
    path: localPath.trim(),
  } satisfies NativeReadRequest);

  if (!response?.ok || !response.base64) {
    throw new Error(response?.error || "Native host не смог прочитать файл");
  }

  const name = response.name || filenameFromPath(localPath);
  return {
    blob: blobFromBase64(response.base64),
    name,
  };
}

export function collectedFromPicker(file: File): CollectedFile {
  return {
    blob: file,
    name: file.name,
  };
}
