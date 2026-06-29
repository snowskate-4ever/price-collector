import { config, status, upload, ensureConnected } from "./api-client";
import { collectLocalFile } from "../collectors/local-collector";
import { collectWebFile } from "../collectors/web-collector";
import type {
  CollectionState,
  SupplierConfig,
  SupplierProgress,
} from "../shared/types";
import { getCollectionState, setCollectionState, getSiteUrl } from "../shared/storage";

let collectionMutex = false;

async function updateSupplierProgress(
  supplierId: number,
  patch: Partial<SupplierProgress>,
): Promise<void> {
  const state = await getCollectionState();
  state.suppliers = state.suppliers.map((item) =>
    item.supplierId === supplierId ? { ...item, ...patch } : item,
  );
  await setCollectionState(state);
}

async function collectForSupplier(
  supplier: SupplierConfig,
): Promise<{ name: string; sourceUrl?: string; blob: Blob }> {
  const fa = supplier.file_acquisition;

  if (fa.source_mode === "local") {
    const file = await collectLocalFile(fa.local_path);
    return { blob: file.blob, name: file.name, sourceUrl: file.sourceUrl };
  }

  if (fa.source_mode === "extension_web") {
    const file = await collectWebFile(fa, supplier.filename);
    return {
      blob: file.blob,
      name: file.name,
      sourceUrl: file.sourceUrl,
    };
  }

  throw new Error(`Неподдерживаемый source_mode: ${fa.source_mode}`);
}

export async function runCollection(): Promise<CollectionState> {
  if (collectionMutex) {
    throw new Error("Сбор уже выполняется");
  }

  collectionMutex = true;
  const startedAt = new Date().toISOString();

  try {
    const siteUrl = await getSiteUrl();
    // connect → status → config → upload
    await ensureConnected();
    const sessionStatus = await status();
    if (!sessionStatus.connected) {
      throw new Error(
        "Сессия Webasyst не активна. Войдите в бэкенд и обновите вкладку Shop-Script (F5).",
      );
    }

    const cfg = await config();
    const targets = cfg.suppliers;

    if (!targets.length) {
      const empty: CollectionState = {
        running: false,
        startedAt,
        finishedAt: new Date().toISOString(),
        suppliers: [],
      };
      await setCollectionState(empty);
      throw new Error(
        "Нет поставщиков для сбора. Включите «Участвует в сборе расширением» в Поставщики → Настройки файла.",
      );
    }

    const initial: CollectionState = {
      running: true,
      startedAt,
      suppliers: targets.map((s) => ({
        supplierId: s.id,
        supplierName: s.name,
        status: "pending",
      })),
    };
    await setCollectionState(initial);

    for (const supplier of targets) {
      await updateSupplierProgress(supplier.id, {
        status: "running",
        message: "Сбор файла…",
      });

      try {
        const collected = await collectForSupplier(supplier);
        await upload(
          supplier.id,
          collected.blob,
          collected.name,
          collected.sourceUrl,
        );
        await updateSupplierProgress(supplier.id, {
          status: "success",
          message: `Загружено: ${collected.name}`,
        });
      } catch (error) {
        let message =
          error instanceof Error ? error.message : String(error);
        if (
          supplier.file_acquisition.source_mode === "local" &&
          /native|host/i.test(message)
        ) {
          message +=
            ". Установите Native Host (native/install.ps1) или загрузите файл вручную в popup.";
        }
        await updateSupplierProgress(supplier.id, {
          status: "error",
          message,
        });
      }
    }

    const finalState = await getCollectionState();
    finalState.running = false;
    finalState.finishedAt = new Date().toISOString();
    await setCollectionState(finalState);
    return finalState;
  } finally {
    collectionMutex = false;
  }
}

export async function uploadPickedFile(
  supplierId: number,
  file: File,
  sourceUrl?: string,
): Promise<void> {
  await upload(supplierId, file, file.name, sourceUrl);
  await updateSupplierProgress(supplierId, {
    status: "success",
    message: `Загружено вручную: ${file.name}`,
  });
}
