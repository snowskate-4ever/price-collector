export type LogLevel = "info" | "ok" | "warn" | "error";

export interface LogEntry {
  id: string;
  at: string;
  level: LogLevel;
  message: string;
  detail?: string;
}

const LOG_KEY = "eventLog";
const MAX_ENTRIES = 50;

function newId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function appendLog(
  entry: Pick<LogEntry, "level" | "message"> & {
    detail?: string;
    at?: string;
  },
): Promise<void> {
  const data = await chrome.storage.local.get(LOG_KEY);
  const prev = (data[LOG_KEY] as LogEntry[]) || [];
  const next: LogEntry = {
    id: newId(),
    at: entry.at || new Date().toISOString(),
    level: entry.level,
    message: entry.message,
    ...(entry.detail ? { detail: entry.detail } : {}),
  };
  await chrome.storage.local.set({
    [LOG_KEY]: [next, ...prev].slice(0, MAX_ENTRIES),
  });
}

export async function getLog(): Promise<LogEntry[]> {
  const data = await chrome.storage.local.get(LOG_KEY);
  return (data[LOG_KEY] as LogEntry[]) || [];
}

export async function clearLog(): Promise<void> {
  await chrome.storage.local.remove(LOG_KEY);
}

export function formatLogTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}
