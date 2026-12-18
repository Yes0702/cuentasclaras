/** SHA-256 del archivo para trazabilidad: el archivo aprobado es el mismo que se programa. */
export const HASH_MAX_BYTES = 400 * 1024 * 1024;

export async function sha256File(file: Blob): Promise<string | undefined> {
  if (!crypto?.subtle || file.size > HASH_MAX_BYTES) return undefined;
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
