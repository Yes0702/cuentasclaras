/** Detección de capacidades del dispositivo y del navegador. */

export const isIOS = (): boolean =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export const isAndroid = (): boolean => /Android/i.test(navigator.userAgent);

export const isMobile = (): boolean => isIOS() || isAndroid() || window.matchMedia('(pointer: coarse)').matches;

export const supportsSharedArrayBuffer = (): boolean =>
  typeof SharedArrayBuffer !== 'undefined' && window.crossOriginIsolated === true;

export const cpuCores = (): number => Math.max(1, navigator.hardwareConcurrency || 2);

/** Memoria aproximada (GB) si el navegador la expone (solo Chromium). */
export const deviceMemoryGB = (): number | undefined =>
  (navigator as Navigator & { deviceMemory?: number }).deviceMemory;

/**
 * Multihilo solo cuando es seguro: aislamiento activo, no iOS (Safari aborta por memoria
 * con el núcleo MT) y al menos 4 núcleos.
 */
export const shouldUseMultiThread = (): boolean =>
  supportsSharedArrayBuffer() && !isIOS() && cpuCores() >= 4 && (deviceMemoryGB() ?? 4) >= 4;

/** Tamaño de archivo a partir del cual se recomienda el modo ligero en móviles. */
export const MOBILE_SAFE_BYTES = 250 * 1024 * 1024;

export const isHeavyForDevice = (bytes: number): boolean => isMobile() && bytes > MOBILE_SAFE_BYTES;

export const supportsOffscreenCanvas = (): boolean =>
  typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined';

/** Concurrencia recomendada para el lote de imágenes. */
export const imageConcurrency = (): number => {
  if (isIOS()) return 2;
  if (isMobile()) return 3;
  return Math.min(6, Math.max(2, cpuCores() - 1));
};
