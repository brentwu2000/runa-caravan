// Server entry point; routes, ws, services, db, auth and jobs arrive in M6.
import { CORE_VERSION } from '@rune/core';

export function describeServer(): string {
  return `rune-caravan server (core ${CORE_VERSION})`;
}
