import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import { ProblemFilter } from '../../core/http/problem.filter';
import { badRequest, notFound, ProblemException } from '../../core/http/problem';

export class NotFoundError extends Error {}

const base = new ProblemFilter();

/**
 * Service errors are plain `Error`s (the services stay framework-free). On S6 controllers they become
 * RFC 7807 responses: 400 for validation-style failures, 404 for NotFoundError, 409 for slot conflicts.
 * HttpExceptions pass straight to the platform filter.
 */
@Catch(Error)
export class MailErrorFilter implements ExceptionFilter {
  catch(err: Error, host: ArgumentsHost): void {
    if (err instanceof HttpException) return base.catch(err, host);
    const mapped =
      err.constructor.name === 'SlotUnavailableError' ? new ProblemException(409, 'Conflict', err.message, undefined, 'conflict')
      : err instanceof NotFoundError ? notFound(err.message)
      : badRequest(err.message);
    base.catch(mapped, host);
  }
}
