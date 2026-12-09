/**
 * SSE routes the browser opens with EventSource, which cannot set headers: only these may take the access token
 * and tenant as query parameters. Keep the list short; a new live stream route must be added here on purpose.
 */
export const QUERY_AUTH_PATH = /\/(events|telephony)\/stream$|\/wallboards\/[^/]+\/stream$/;
