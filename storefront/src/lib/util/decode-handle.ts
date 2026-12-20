/**
 * Next hands route params over still percent-encoded ("pt%C3%A1%C4%8Dci").
 * Encoding them again would give "%25C3…", which matches no category, so the
 * handle is decoded first. A malformed sequence is returned as it came.
 */
export function decodeHandle(handle: string): string {
  try {
    return decodeURIComponent(handle)
  } catch {
    return handle
  }
}
