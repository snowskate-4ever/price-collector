import { originFromUrl } from "./utils";

/** Must run from popup click handler before other async work. */
export async function requestHostPermission(siteUrl: string): Promise<void> {
  const origin = originFromUrl(siteUrl);
  if (!origin) {
    throw new Error(`Некорректный URL: ${siteUrl}`);
  }

  const pattern = `${origin}/*`;
  const has = await chrome.permissions.contains({ origins: [pattern] });
  if (has) {
    return;
  }

  const granted = await chrome.permissions.request({ origins: [pattern] });
  if (!granted) {
    throw new Error(
      `Нужно разрешить доступ к ${origin} для сбора прайса с сайта поставщика.`,
    );
  }
}

export async function hasHostPermission(siteUrl: string): Promise<boolean> {
  const origin = originFromUrl(siteUrl);
  if (!origin) {
    return false;
  }
  return chrome.permissions.contains({ origins: [`${origin}/*`] });
}
