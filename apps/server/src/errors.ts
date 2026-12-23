// Unified API error: { "error": { "code": "UPPER_SNAKE", "message": "..." } }.
import { z } from 'zod';

export const ErrorBody = z.strictObject({
  error: z.strictObject({
    code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
    message: z.string(),
    /** Machine-readable extras for some codes (e.g. the allowed price range). */
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Extra response headers (e.g. Retry-After). */
    readonly headers: Readonly<Record<string, string>> = {},
    readonly details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = 'AppError';
  }

  body(): ErrorBody {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details === undefined ? {} : { details: { ...this.details } }),
      },
    };
  }
}

export function validationError(issues: readonly z.core.$ZodIssue[]): AppError {
  const first = issues[0];
  const where = first === undefined ? '' : first.path.map(String).join('.');
  const msg = first === undefined ? 'invalid request' : `${where || '(root)'}: ${first.message}`;
  return new AppError(400, 'VALIDATION_ERROR', msg);
}

export const notFound = (what = 'resource'): AppError =>
  new AppError(404, 'NOT_FOUND', `${what} not found`);
