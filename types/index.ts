/**
 * Centralized TypeScript type definitions for TMS E2E tests
 */

// ============================================================================
// Environment Types
// ============================================================================

export type Environment = 'staging' | 'preproduction' | 'production';

// ============================================================================
// Rider Web App Types
// ============================================================================

/** On Demand operation mode */
export type OnDemandMode = 'asapOnly' | 'futureBookingOnly' | 'asapAndFuture' | 'fixedRoute';

/** Stop configuration for an org */
export interface StopConfig {
  pickup: string;
  dropoff: string;
  searchKeyword: string;
  altPickup: string;
  altDropoff: string;
}

/** Phone configuration for an org */
export interface PhoneConfig {
  countryCode: string;
  number: string;
}

/** Complete configuration for a single org/mode combination */
export interface OrgModeConfig {
  trackingId: string;
  enabled: boolean;
  stops: StopConfig;
  phone: PhoneConfig;
  maxRiders: number;
}

/** URL set for rider web app per environment */
export interface RiderUrls {
  base: string;
  ride: string;
  api: string;
}

/**
 * A driver login used by the dispatch-lifecycle suite. `driverId` is the numeric
 * id the API returns inside the login JWT (`result.driver_id`) and the value
 * `/assign-request` expects — cached here so we don't have to decode the token.
 */
export interface DriverAccount {
  label: string;
  phone: string;
  isdCode: string;
  /** Env var holding the passcode (.env locally, a secret in CI). */
  passcodeEnv: string;
  driverId: number;
}

/**
 * Driver API configuration for the dispatch-lifecycle suite. The driver API is a
 * separate surface from the rider API (different host + Basic-auth gateway).
 * `basicAuth` gates the pre-login endpoints; the per-driver JWT gates the rest.
 */
export interface DriverApiConfig {
  baseUrl: string;
  basicAuth: { username: string; password: string };
  /** [0] = the driver we log in as (the assigner), [1] = the driver we assign to. */
  drivers: DriverAccount[];
}

/** A stop on a Fixed Route, by id (as the route API returns it) and display name. */
export interface FrStop {
  id: number;
  name: string;
}

/**
 * Fixed Route Pick Me test data: an FR org with Pick Me switched on, one of its
 * routes, and stops on that route. Only set on environments where the rider
 * Pick Me API is deployed.
 */
export interface PickMeConfig {
  orgId: string;
  /** Org timezone (IANA): the app formats Pick Me clock times in it. */
  timezone: string;
  route: { code: string; id: number; name: string };
  /** Two on-demand stops (rs_type 2) on `route`. */
  onDemandStop: FrStop;
  secondOnDemandStop: FrStop;
  /** A regular (scheduled) stop on `route`: never offers Request Pickup. */
  regularStop: FrStop;
  /** Another route of the same org (for the cross-route ?r= restore). */
  otherRoute: { code: string; id: number };
  /**
   * Phone the API contract tests (Layer 2) send real requests with. The API
   * texts this number and allows one active request per phone, so it must be
   * a team-owned test number, never a made-up one.
   */
  riderPhone: { countryCode: string; number: string };
  /**
   * Driver API for the end-to-end tests (Layer 3): two automation drivers on
   * the org who can serve `route`. Absent = the driver-side tests are skipped.
   */
  driverApi?: { baseUrl: string; basicAuth: { username: string; password: string }; drivers: PickMeDriverAccount[] };
}

/** A Pick Me test driver. The passcode is read from `passcodeEnv` (.env locally, a secret in CI). */
export interface PickMeDriverAccount {
  label: string;
  phone: string;
  isdCode: string;
  passcodeEnv: string;
  driverId: number;
}

/** Full rider environment configuration */
export interface RiderEnvironmentConfig {
  name: Environment;
  urls: RiderUrls;
  canCreateRides: boolean;
  /**
   * Explicit opt-in for the single create-and-cancel smoke test. Lets that one
   * test create (then immediately cancel) a ride even where canCreateRides is
   * false (production) — without unblocking the rest of the @creates-ride suite.
   */
  allowCancelSmoke?: boolean;
  /**
   * Explicit opt-in for the driver dispatch-lifecycle suite (UI-create → assign
   * driver → complete/cancel via the driver API). Like allowCancelSmoke, this
   * lets that suite create a transient ride even where canCreateRides is false;
   * each scenario self-cleans to a terminal state. Requires `driverApi` to be set.
   */
  allowDispatchLifecycle?: boolean;
  /** Driver API config — only present on envs where the dispatch suite can run. */
  driverApi?: DriverApiConfig;
  orgs: Record<OnDemandMode, OrgModeConfig>;
  /** Fixed Route Pick Me test data — only where the Pick Me API is deployed. */
  pickMe?: PickMeConfig;
}
