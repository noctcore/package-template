import { describe } from 'vitest';

/**
 * The integration suites and the services they need. A suite is skipped when
 * its URL is not set, unless TPLPKG_REQUIRE_SERVICES=1 (CI sets it): a suite
 * that silently skipped there would be green while proving nothing.
 */
export function describeService(variable: string, suite: (url: string) => void): void {
  const url = process.env[variable] ?? '';

  if (url === '' && process.env['TPLPKG_REQUIRE_SERVICES'] === '1')
    throw new Error(`TPLPKG_REQUIRE_SERVICES=1 but ${variable} is not set.`);

  (url === '' ? describe.skip : describe)(variable, () => suite(url));
}
