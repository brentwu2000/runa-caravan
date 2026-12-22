import { describe, expect, it } from 'vitest';
import { Idempotency } from '../../src/middleware/idempotency.js';

describe('Idempotency.requestHash', () => {
  it('treats a missing body and {} as the same request', () => {
    expect(Idempotency.requestHash('r', undefined)).toBe(Idempotency.requestHash('r', {}));
    expect(Idempotency.requestHash('r', { a: 1 })).not.toBe(Idempotency.requestHash('r', {}));
  });
});
