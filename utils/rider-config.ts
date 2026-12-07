/**
 * Rider Web App — Environment Configuration
 *
 * Provides per-environment URLs, org codes, stop names, phone numbers,
 * and safety flags for the rider web app E2E tests.
 *
 * Usage:
 *   import { getRiderConfig } from '../utils/rider-config';
 *   const config = getRiderConfig();
 *   const { trackingId, stops, phone } = config.orgs.asapOnly;
 */

import type {
  RiderEnvironmentConfig,
  OrgModeConfig,
  OnDemandMode,
  DriverApiConfig,
  PickMeConfig,
} from '../types';
import { loadLocalEnv } from './local-env';

// ============================================================================
// Driver API (dispatch-lifecycle suite) — preprod & production share the same
// gateway Basic credentials and the same two test drivers. driverId is the
// numeric id the login JWT returns (result.driver_id).
//
// Credentials are never stored here (this repo is public). They come from the
// environment: `.env` locally (see .env.example), repo secrets in CI.
//   PREPROD_DRIVER_BASIC_USER / PREPROD_DRIVER_BASIC_PASS   gateway Basic auth
//   DISPATCH_DRIVER1_PASSCODE / DISPATCH_DRIVER2_PASSCODE   drivers 5086 / 5087
// When one is missing the driver-API tests skip and name it (see
// dispatchLifecycleSkipReason / the Pick Me `drivers` fixture).
// ============================================================================

/** Read lazily so a local .env is loaded first and nothing is cached at import. */
const PREPROD_PROD_BASIC_AUTH = {
  get username(): string {
    loadLocalEnv();
    return process.env.PREPROD_DRIVER_BASIC_USER ?? '';
  },
  get password(): string {
    loadLocalEnv();
    return process.env.PREPROD_DRIVER_BASIC_PASS ?? '';
  },
};

/** The env vars holding the gateway Basic auth. */
export const DRIVER_API_BASIC_AUTH_ENV = ['PREPROD_DRIVER_BASIC_USER', 'PREPROD_DRIVER_BASIC_PASS'] as const;

/** The two shared test drivers, present on both preproduction and production. */
const DISPATCH_TEST_DRIVERS = [
  { label: 'assigner', phone: '8676913836', isdCode: '91', passcodeEnv: 'DISPATCH_DRIVER1_PASSCODE', driverId: 5086 },
  { label: 'assignee', phone: '8676913837', isdCode: '91', passcodeEnv: 'DISPATCH_DRIVER2_PASSCODE', driverId: 5087 },
];

/** A driver's passcode, from the env var its account names ('' when unset). */
export function driverPasscode(driver: { passcodeEnv: string }): string {
  loadLocalEnv();
  return process.env[driver.passcodeEnv] ?? '';
}

/** Names of the credential env vars a driver API config needs that are not set. */
export function missingDriverApiSecrets(cfg: { drivers: { passcodeEnv: string }[] }): string[] {
  loadLocalEnv();
  const names = [...DRIVER_API_BASIC_AUTH_ENV, ...cfg.drivers.map((d) => d.passcodeEnv)];
  return names.filter((n) => !process.env[n]);
}

// Preprod hosts were renamed to mirror staging (rider- / riderapi- / driverapi-).
// The old ride-preprod / riderapp-preprod / driverapp-preprod names now resolve
// to addresses that refuse connections — the cause of the Oct 2026 preprod
// failures. Verified 2026-11-29 from preprod's own __NEXT_DATA__.runtimeConfig.
const PREPROD_DRIVER_API: DriverApiConfig = {
  baseUrl: 'https://driverapi-preprod.trackmyshuttle.com/driver/api/v1',
  basicAuth: PREPROD_PROD_BASIC_AUTH,
  drivers: DISPATCH_TEST_DRIVERS,
};

const PROD_DRIVER_API: DriverApiConfig = {
  baseUrl: 'https://driverapp.trackmyshuttle.com/driver/api/v1',
  basicAuth: PREPROD_PROD_BASIC_AUTH,
  drivers: DISPATCH_TEST_DRIVERS,
};

// ============================================================================
// Default org mode placeholder — used for modes not yet configured
// ============================================================================

const PLACEHOLDER_ORG: OrgModeConfig = {
  trackingId: 'CHANGE_ME',
  enabled: false,
  stops: {
    pickup: '',
    dropoff: '',
    searchKeyword: '',
    altPickup: '',
    altDropoff: '',
  },
  phone: {
    countryCode: 'India',
    number: '8676913831',
  },
  maxRiders: 10,
};

// ============================================================================
// Shared ASAP-only org (ODASAP) — identical across staging, preprod, and prod.
// Keeping one source of truth so the three environments never drift apart.
// ============================================================================

const ODASAP_ORG: OrgModeConfig = {
  trackingId: 'ODASAP',
  enabled: true,
  stops: {
    pickup: 'Automated OD ASAP',
    dropoff: 'Terminal 5E',
    searchKeyword: 'Terminal',
    altPickup: 'Mannheim Rd',
    altDropoff: 'Terminal 3 10000',
  },
  phone: {
    countryCode: 'India',
    number: '8676913831',
  },
  maxRiders: 10,
};

// ============================================================================
// Shared Future Booking org (ODFB) — identical across staging, preprod, and
// prod (same convention as ODASAP_ORG above). Stop names verified live against
// staging (rider-staging.trackmyshuttle.com/a/odfb/location) on 2026-08-20:
// pickup="Automated OD Future Booking", dropoff="Terminal 5E" (also shared
// with ODASAP), plus "10000 W O'Hare Ave", "Airport (ORD)", "Door 2/3/4 -
// Bus/Shuttle Ctr", "Duplicate Stop" available as alternates. Preprod/prod are
// NOT independently verified this session — confirm the org exists there
// before relying on @creates-ride runs against those two.
// ============================================================================

const ODFB_ORG: OrgModeConfig = {
  trackingId: 'ODFB',
  enabled: true,
  stops: {
    pickup: 'Automated OD Future Booking',
    dropoff: 'Terminal 5E',
    searchKeyword: 'Terminal',
    altPickup: 'Door 2 - Bus/Shuttle Ctr',
    altDropoff: 'Airport (ORD)',
  },
  phone: {
    countryCode: 'India',
    number: '8676913831',
  },
  maxRiders: 10,
};

// ============================================================================
// Fixed Route Pick Me org (AUTOFR) — staging only. Ids and names verified live
// on 2026-12-04 (all-route-details?org_id=AUTOFR); Pick Me is on with
// availability "any". Preprod answers "Cannot GET" for the Pick Me endpoints
// (not deployed there yet), so preprod/prod leave `pickMe` unset.
// ============================================================================

const AUTOFR_PICK_ME: PickMeConfig = {
  orgId: 'AUTOFR',
  timezone: 'Asia/Kolkata',
  route: { code: 'wonHxn', id: 2499, name: 'E Block Sector 55 Market' },
  onDemandStop: { id: 18607, name: 'Sector 57/58 Chowk' },
  secondOnDemandStop: { id: 18610, name: 'Block C' },
  regularStop: { id: 18606, name: 'C Block, Sector 56' },
  otherRoute: { code: 'Eh3P1Q', id: 2500 },
  // The team's test rider number (the same one the ODASAP/ODFB orgs use).
  riderPhone: { countryCode: '+91', number: '8676913831' },
  // Two automation-only drivers on AUTOFR (given by the user 2026-12-05).
  // Same gateway credential as the dispatch-lifecycle suite; passcodes come
  // from STAGING_PICKME_DRIVER1/2_PASSCODE (.env locally, secrets in CI).
  driverApi: {
    baseUrl: 'https://driverapi-staging.trackmyshuttle.com/driver/api/v1',
    basicAuth: PREPROD_PROD_BASIC_AUTH,
    drivers: [
      { label: 'pickme-driver-1', phone: '9205313836', isdCode: '91', passcodeEnv: 'STAGING_PICKME_DRIVER1_PASSCODE', driverId: 3656 },
      { label: 'pickme-driver-2', phone: '9205313837', isdCode: '91', passcodeEnv: 'STAGING_PICKME_DRIVER2_PASSCODE', driverId: 3657 },
    ],
  },
};

// ============================================================================
// Staging Configuration — FULLY CONFIGURED
// ============================================================================

const STAGING: RiderEnvironmentConfig = {
  name: 'staging',
  urls: {
    base: 'https://php-staging.trackmyshuttle.com',
    ride: 'https://rider-staging.trackmyshuttle.com',
    api: 'https://riderapi-staging.trackmyshuttle.com',
  },
  canCreateRides: true,
  allowCancelSmoke: true,
  orgs: {
    // Staging's ODASAP pickup was "Automated OD ASAP QA" from the Oct-2026 data
    // change until 2026-11-27/29, when it was renamed back to "Automated OD ASAP"
    // (verified live 2026-11-29) — the stale override made every ASAP test on
    // staging time out waiting for the old name. Back to the shared default.
    asapOnly: { ...ODASAP_ORG },
    futureBookingOnly: { ...ODFB_ORG },
    asapAndFuture: { ...PLACEHOLDER_ORG },
    fixedRoute: { ...PLACEHOLDER_ORG },
  },
  pickMe: AUTOFR_PICK_ME,
};

// ============================================================================
// Pre-production Configuration — URLs set, orgs as placeholders
// ============================================================================

const PREPRODUCTION: RiderEnvironmentConfig = {
  name: 'preproduction',
  urls: {
    base: 'https://php-preprod.trackmyshuttle.com',
    ride: 'https://rider-preprod.trackmyshuttle.com',
    api: 'https://riderapi-preprod.trackmyshuttle.com',
  },
  // Preproduction has had its OWN database since 2026-11 (separated from
  // production), so ride creation is allowed here, as on staging, and the full
  // suite runs. (It was blocked while preprod shared production's database.)
  canCreateRides: true,
  allowCancelSmoke: true,
  // Dispatch-lifecycle suite runs here: UI-create → assign driver → complete/
  // cancel via the driver API. Each scenario self-cleans to a terminal state.
  allowDispatchLifecycle: true,
  driverApi: PREPROD_DRIVER_API,
  orgs: {
    // Preprod's ODASAP stop set differs from staging's: "Mannheim Rd" and
    // "Terminal 3 10000" don't exist there (verified live 2026-11-30), so the
    // alternate stops use ones that do.
    asapOnly: { ...ODASAP_ORG, stops: { ...ODASAP_ORG.stops, altPickup: 'Door 2 - Bus/Shuttle Ctr', altDropoff: 'Chicago 1' } },
    // ODFB was created on preproduction on 2026-11-29 (it was missing before,
    // which made every Future Booking spec fail). Its preprod stop set differs
    // from staging's: "Airport (ORD)" doesn't exist there, so altDropoff uses
    // "Chicago 1". Verified live: pickup, dropoff, searchKeyword and altPickup
    // all exist on preprod.
    futureBookingOnly: { ...ODFB_ORG, stops: { ...ODFB_ORG.stops, altDropoff: 'Chicago 1' } },
    asapAndFuture: { ...PLACEHOLDER_ORG },
    fixedRoute: { ...PLACEHOLDER_ORG },
  },
};

// ============================================================================
// Production Configuration — RIDE CREATION BLOCKED
// ============================================================================

const PRODUCTION: RiderEnvironmentConfig = {
  name: 'production',
  urls: {
    base: 'https://trackmyshuttle.com',
    ride: 'https://ride.trackmyshuttle.com',
    api: 'https://api.trackmyshuttle.com',
  },
  // Ride creation stays BLOCKED on production — @creates-ride tests skip via
  // canCreateRides(). Only the single create-and-cancel smoke may run here,
  // gated explicitly by allowCancelSmoke (it cancels the ride it creates).
  canCreateRides: false,
  allowCancelSmoke: true,
  // Dispatch-lifecycle suite runs on production too (few other tests execute
  // here; preproduction has had its own database since 2026-11). Each
  // scenario self-cleans to a terminal state — nothing is left active. Uses the
  // same two dedicated test drivers, so no real customer/driver is affected.
  allowDispatchLifecycle: true,
  driverApi: PROD_DRIVER_API,
  orgs: {
    asapOnly: { ...ODASAP_ORG },
    futureBookingOnly: { ...ODFB_ORG },
    asapAndFuture: { ...PLACEHOLDER_ORG },
    fixedRoute: { ...PLACEHOLDER_ORG },
  },
};

// ============================================================================
// Config Map & Accessor
// ============================================================================

const RIDER_CONFIGS: Record<string, RiderEnvironmentConfig> = {
  staging: STAGING,
  preproduction: PREPRODUCTION,
  production: PRODUCTION,
};

/**
 * Get the rider web app configuration for the current environment.
 * Reads from ENV variable, defaults to 'staging'.
 */
export function getRiderConfig(): RiderEnvironmentConfig {
  const env = (process.env.ENV || 'staging').toLowerCase();

  const config = RIDER_CONFIGS[env];
  if (!config) {
    console.warn(`Unknown environment '${env}', defaulting to staging`);
    return STAGING;
  }
  return config;
}

/**
 * Get the org mode configuration for the active environment.
 * Throws if the mode is not enabled.
 */
export function getOrgConfig(mode: OnDemandMode): OrgModeConfig {
  const config = getRiderConfig();
  const org = config.orgs[mode];

  if (!org.enabled) {
    throw new Error(
      `Mode '${mode}' is not enabled for environment '${config.name}'. ` +
      `Set enabled=true and configure trackingId/stops in rider-config.ts`
    );
  }

  return org;
}

/**
 * Check if ride creation is allowed in the current environment.
 * Used as a safety guard before tests that submit real rides.
 */
export function canCreateRides(): boolean {
  return getRiderConfig().canCreateRides;
}

/**
 * Whether the single create-and-cancel smoke test may run in this environment.
 * True on staging/preproduction (canCreateRides anyway) and explicitly on
 * production, so exactly one transient ride is created and immediately cancelled.
 */
export function canRunCancelSmoke(): boolean {
  return getRiderConfig().allowCancelSmoke === true;
}

/**
 * Why the driver dispatch-lifecycle suite can't run here, or null when it can.
 * Needs the explicit opt-in flag, a configured driver API and its credentials
 * (gateway Basic auth + driver passcodes) in the environment.
 */
export function dispatchLifecycleSkipReason(): string | null {
  const config = getRiderConfig();
  if (config.allowDispatchLifecycle !== true || config.driverApi === undefined) {
    return `Dispatch lifecycle not enabled for this environment (${config.name})`;
  }
  const missing = missingDriverApiSecrets(config.driverApi);
  if (missing.length > 0) {
    return `Driver API credentials not set: ${missing.join(', ')} (.env locally, secrets in CI)`;
  }
  return null;
}

/** Whether the driver dispatch-lifecycle suite may run in this environment. */
export function canRunDispatchLifecycle(): boolean {
  return dispatchLifecycleSkipReason() === null;
}

/**
 * Whether an org/mode is configured and enabled for the active environment.
 * Non-throwing counterpart to getOrgConfig() — use in test.skip() guards so a
 * not-yet-configured mode (e.g. futureBookingOnly is a PLACEHOLDER until its
 * trackingId/stops are filled in) skips gracefully instead of throwing at
 * module-load/collection time and failing the whole spec file.
 */
export function isOrgEnabled(mode: OnDemandMode): boolean {
  return getRiderConfig().orgs[mode].enabled === true;
}

/**
 * Get the driver API config for the active environment.
 * Throws if the environment has no driver API configured.
 */
export function getDriverApiConfig(): DriverApiConfig {
  const config = getRiderConfig();
  if (!config.driverApi) {
    throw new Error(`No driver API configured for environment '${config.name}'`);
  }
  return config.driverApi;
}

export { STAGING, PREPRODUCTION, PRODUCTION, RIDER_CONFIGS };

/** Fixed Route Pick Me test data for this environment, or null where Pick Me is not deployed. */
export function getPickMeConfig(): PickMeConfig | null {
  return getRiderConfig().pickMe ?? null;
}
