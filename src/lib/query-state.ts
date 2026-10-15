/**
 * True when a failed request never got an answer from the server (no
 * connection, server down) rather than being rejected by it.
 *
 * Directus HTTP errors arrive as `{ errors: [...] }`; anything else (a fetch
 * TypeError) is a network failure. This is the same test the auth context
 * uses for its offline-session state, applied to data requests so screens can
 * label an error "Offline" instead of a generic failure. Presentation only:
 * it decides wording, never retries or session handling.
 */
export function isNetworkError(error: unknown): boolean {
  return !(typeof error === 'object' && error !== null && 'errors' in error);
}
