import { ProblemException } from '../../core/http/problem';

const TITLES: Record<number, string> = { 400: 'Bad Request', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict', 413: 'Payload Too Large', 422: 'Unprocessable Entity', 429: 'Too Many Requests', 501: 'Not Implemented', 502: 'Bad Gateway', 504: 'Gateway Timeout' };

/** Rendered as RFC 7807 problem+json by the core filter. `code` becomes the problem slug. */
export class AppsError extends ProblemException {
  constructor(readonly code: string, detail: string, status = 400) {
    super(status, TITLES[status] ?? 'Error', detail, undefined, `apps-${code.replace(/_/g, '-')}`);
  }
}
