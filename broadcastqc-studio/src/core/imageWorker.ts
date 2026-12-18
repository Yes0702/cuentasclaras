/// <reference lib="webworker" />
import { processImage, type ImageSettings } from './imageProcess';

export interface ImageWorkerRequest {
  id: string;
  file: Blob;
  settings: ImageSettings;
}

export type ImageWorkerResponse =
  | ({ id: string; ok: true } & Awaited<ReturnType<typeof processImage>>)
  | { id: string; ok: false; error: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (e: MessageEvent<ImageWorkerRequest>) => {
  const { id, file, settings } = e.data;
  try {
    const res = await processImage(file, settings);
    const msg: ImageWorkerResponse = { id, ok: true, ...res };
    ctx.postMessage(msg);
  } catch (err) {
    const msg: ImageWorkerResponse = { id, ok: false, error: err instanceof Error ? err.message : String(err) };
    ctx.postMessage(msg);
  }
};
