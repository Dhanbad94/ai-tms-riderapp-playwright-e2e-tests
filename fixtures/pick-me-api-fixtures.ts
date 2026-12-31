import { test as base } from '@playwright/test';
import { getPickMeConfig, getRiderConfig, missingDriverApiSecrets } from '../utils/rider-config';
import { PickMeRiderClient, type PickMeCreateBody } from '../utils/api/pick-me-client';
import { PickMeDriverClient } from '../utils/api/pick-me-driver-client';
import { loadLocalEnv } from '../utils/local-env';
import type { PickMeConfig } from '../types';

/**
 * Fixtures for the Pick Me rider API contract specs (Layer 2). API only: no
 * page, no browser.
 *
 *  - pickMeConfig: the FR org/route/stops. Skipped where Pick Me is not
 *    deployed (getPickMeConfig() is null) or where the env may not create
 *    requests (canCreateRides false, e.g. production).
 *  - newRider(): a fresh guest rider (own device id, so own rider_id), the
 *    way a new phone opens the app. Every request a rider creates is
 *    cancelled after the test, and the test fails if one is left open.
 *  - rider: the test's first rider (newRider() once).
 *  - requestBody(overrides): a valid create body for the on-demand stop,
 *    with the team's test phone (pickMeConfig.riderPhone) and a note marking
 *    it as automation.
 *  - pickMeOpen: checks the route takes requests right now. "Any time" still
 *    closes once the route's trips for the day are over (reason day_over), so
 *    a test that needs an open route is SKIPPED then (with the API's reason),
 *    never passed.
 *
 *  - drivers: the two automation drivers, logged in through the driver API
 *    (Layer 3). Skipped where pickMeConfig.driverApi is absent or a passcode
 *    env var is not set. Logging in signs the driver app out on any phone
 *    using these accounts: they are automation-only.
 *
 * One active request per phone: every rider uses the same test phone, so a
 * test with two riders cancels the first request before the second creates.
 */
export interface PickMeApiFixtures {
  pickMeConfig: PickMeConfig;
  newRider: () => Promise<PickMeRiderClient>;
  rider: PickMeRiderClient;
  requestBody: (overrides?: Partial<PickMeCreateBody>) => PickMeCreateBody;
  pickMeOpen: void;
  drivers: [PickMeDriverClient, PickMeDriverClient];
  tripDriver: PickMeDriverClient;
}

export const test = base.extend<PickMeApiFixtures>({
  pickMeConfig: async ({}, use, testInfo) => {
    const cfg = getPickMeConfig();
    testInfo.skip(!cfg, 'Pick Me is not deployed on this environment (no pickMe config in rider-config.ts)');
    testInfo.skip(!getRiderConfig().canCreateRides, 'This environment may not create real requests');
    await use(cfg as PickMeConfig);
  },

  newRider: async ({ request, pickMeConfig }, use, testInfo) => {
    const riders: PickMeRiderClient[] = [];
    const { urls } = getRiderConfig();
    await use(async () => {
      const deviceId = `web-pw-pickme-${testInfo.testId}-${riders.length}-${Date.now().toString(36)}`;
      const client = await PickMeRiderClient.guest(request, urls, pickMeConfig.orgId, deviceId);
      riders.push(client);
      return client;
    });
    for (const client of riders) await client.cancelEverythingCreated();
  },

  rider: async ({ newRider, pickMeOpen: _open }, use) => {
    await use(await newRider());
  },

  pickMeOpen: async ({ request, pickMeConfig }, use, testInfo) => {
    const answer = await PickMeRiderClient.anonymous(request, getRiderConfig().urls, pickMeConfig.orgId).availability(pickMeConfig.route.id);
    // Only a real "closed" answer skips. Anything else (a 429 that outlasted the client's retries,
    // a 5xx) is an error: skipping on it would report a test that never ran as "closed".
    if (answer.code !== 200) {
      throw new Error(`Pick Me availability failed on ${pickMeConfig.route.name}: HTTP ${answer.httpStatus} code ${answer.code} "${answer.message}"`);
    }
    // Environment preflight: the suite is written for AUTOFR's resting setting "Any time". Another mode
    // (e.g. "schedule", seen after the 2026-12-10 staging Settings change) is drift, not a closed route.
    const mode = answer.response.availability;
    if (typeof mode === 'string' && mode !== 'any') {
      throw new Error(
        `ENVIRONMENT DRIFT on ${getRiderConfig().name}: ${pickMeConfig.orgId} Pick Me availability must be "Any time", ` +
        `but the API reports "${mode}" on ${pickMeConfig.route.name}. The org's settings were changed; the tests are not ` +
        'at fault. Ask an admin to set Pick Me availability back to "Any time", then re-run.',
      );
    }
    const open = answer.response.open === true;
    testInfo.skip(!open, `Pick Me is closed on ${pickMeConfig.route.name} right now: ${String(answer.response.reason ?? answer.message)} ${String(answer.response.message ?? '')}`.trim());
    await use();
  },

  drivers: async ({ request, pickMeConfig }, use, testInfo) => {
    loadLocalEnv();
    const api = pickMeConfig.driverApi;
    testInfo.skip(!api, 'No Pick Me driver accounts for this environment (pickMe.driverApi in rider-config.ts)');
    const missing = missingDriverApiSecrets(api!);
    testInfo.skip(missing.length > 0, `Driver API credentials not set: ${missing.join(', ')} (.env locally, secrets in CI)`);
    const [first, second] = api!.drivers;
    testInfo.skip(!first || !second, 'Pick Me driver tests need two driver accounts');
    await use([await PickMeDriverClient.login(request, api!, first!), await PickMeDriverClient.login(request, api!, second!)]);
  },

  // The first driver, for tests that start a trip: after the test any trip
  // still open on the route is ended (riders left unmarked end as unconfirmed or no-show),
  // accepted requests go back to the queue and the shuttle is given back.
  // The same runs before the test, so one interrupted test cannot fail the
  // ones after it.
  // Depends on `rider` so it is torn down first: the trip ends before the
  // rider's requests are checked.
  tripDriver: async ({ drivers: [driver], pickMeConfig, rider: _rider }, use) => {
    await driver.reset(pickMeConfig.route.id);
    await use(driver);
    await driver.reset(pickMeConfig.route.id);
  },

  requestBody: async ({ pickMeConfig }, use) => {
    await use((overrides = {}) => ({
      route_id: pickMeConfig.route.id,
      stop_id: pickMeConfig.onDemandStop.id,
      requested_capacity: 1,
      rider_name: 'Automation Rider',
      country_code: pickMeConfig.riderPhone.countryCode,
      rider_phone: pickMeConfig.riderPhone.number,
      note: 'Playwright automation - cancelled automatically',
      ...overrides,
    }));
  },
});

export { expect } from '@playwright/test';
