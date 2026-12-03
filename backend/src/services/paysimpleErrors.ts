/* PaySimple error types, split out of paysimpleService.ts (2026-12-03) to keep that
 * file under the 500-line ceiling. paysimpleService re-exports them, so importers are unchanged. */

export type PaySimpleErrorClass =
  | 'TimeoutError' | 'RateLimitError' | 'AuthError'
  | 'UpstreamUnavailable' | 'ValidationError' | 'UpstreamError'
  // A 2xx whose body is not the JSON we were promised. Distinct from
  // UpstreamError (which is the gateway reporting its own failure): here the
  // call succeeded and the contract did not hold, so retrying will not help.
  | 'ContractViolation';

/** A stable error_class beats a bare Error: "PaySimple API error" in a log tells
 *  you nothing about whether to retry, re-auth, or fix the payload. */
export class PaySimpleError extends Error {
  readonly errorClass: PaySimpleErrorClass;
  readonly status?: number;
  constructor(message: string, errorClass: PaySimpleErrorClass, status?: number) {
    super(message);
    this.name = 'PaySimpleError';
    this.errorClass = errorClass;
    this.status = status;
  }
}

export function classifyStatus(status: number): PaySimpleErrorClass {
  if (status === 401 || status === 403) return 'AuthError';
  if (status === 429) return 'RateLimitError';
  if (status >= 500) return 'UpstreamUnavailable';
  if (status >= 400) return 'ValidationError';
  return 'UpstreamError';
}
