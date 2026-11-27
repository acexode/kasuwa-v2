import { HttpException } from '@nestjs/common';

/** Rendered as RFC 7807 problem+json by the API's exception filter (status + `code` in `type`). */
export class AppsError extends HttpException {
  constructor(readonly code: string, detail: string, status = 400) {
    super({ type: `urn:kasuwa:apps:${code}`, title: code.replace(/_/g, ' '), status, detail }, status);
  }
}
