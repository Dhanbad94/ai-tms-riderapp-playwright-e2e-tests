import type { Page, Request, Route } from '@playwright/test';
import type { PickMeConfig } from '../types';

/**
 * Fixed Route Pick Me — a stand-in for the rider Pick Me API, so every rider
 * screen can be reached on demand without creating a real request.
 *
 * The rider app (Rider-Web staging-ecs, src/lib/api.js) calls:
 *   GET  /pick-me-availability?route_id=<id>          before the form opens
 *   POST /pick-me-request/                            REQUEST RIDE
 *   GET  /pick-me-request            (x-pickme-key)   restore from ?r=<owner key>
 *   GET  /pick-me-request/<uid>      (x-pickme-key)   every refresh after that
 *   POST /pick-me-request/<uid>/cancel                Cancel Ride
 *   POST /pick-me-request/<uid>/confirm               YES / REQUEST AGAIN on "Did you get on the shuttle?"
 *
 * Every one of those calls is answered here and NEVER passed on to the
 * server (no route.continue()), so a test cannot create, read or cancel a
 * real request even if a mock is misconfigured. The rest of the page (org,
 * routes, stops, map, sockets) is the real staging data.
 *
 * Live updates: the app also listens on a socket room of the request
 * (pickme_<uid>), which a fake uid never receives. It falls back to a safety
 * poll (GET every 60 s before a trip, 30 s on one), so a test changes
 * `request` and fast-forwards page.clock to make the app read the new state.
 */

export const FAKE_UID = '01JPMTESTPMTESTPMTESTPMTES';

/** A request as GET /pick-me-request returns it (fields the rider app reads). */
export type PickMeRequestRecord = Record<string, unknown> & {
  uid: string;
  owner_key: string;
  status: 'pending' | 'reassigning' | 'accepted' | 'rejected' | 'expired' | 'cancelled';
  pickup_state?: 'waiting' | 'on_trip' | 'left' | 'picked_up' | 'no_show' | 'unconfirmed' | 'skipped' | 'trip_ended' | null;
};

export interface RecordedCall {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
  pickMeKey: string | undefined;
}

interface JsonAnswer {
  status?: number;
  json: Record<string, unknown>;
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** ISO time `minutes` before now (negative = in the future). */
export const isoMinutesAgo = minutesAgo;

/**
 * A clock time as the app shows it (pickMeTrip.js formatClock: en-US
 * "h:mm AM", in the org's zone), as a RegExp source: ICU puts a narrow
 * no-break space before AM/PM, so any whitespace is accepted there.
 */
export function orgClock(iso: string, timezone: string): string {
  const text = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: timezone }).format(new Date(iso));
  return text.replace(/\s/g, '\\s');
}

/** Fresh, unique owner key for one test (the ?r= link value). */
export const newOwnerKey = () => `pmtestkey${Math.random().toString(36).slice(2, 12)}`;

/**
 * A pending request on the configured on-demand stop, with `overrides` on top.
 * Rider details are fake (no real person) and the uid is a dummy ULID.
 */
export function buildPickMeRequest(cfg: PickMeConfig, overrides: Partial<PickMeRequestRecord> = {}): PickMeRequestRecord {
  return {
    uid: FAKE_UID,
    owner_key: newOwnerKey(),
    org_id: cfg.orgId,
    route_id: cfg.route.id,
    route_name: cfg.route.name,
    own_request: true,
    status: 'pending',
    pickup_state: null,
    requested_at: minutesAgo(0),
    requested_capacity: 2,
    rider_name: 'Mock Rider',
    rider_phone: '+91-9876543210',
    stop: { id: cfg.onDemandStop.id, name: cfg.onDemandStop.name },
    ...overrides,
  };
}

/**
 * The trip as the status call describes it once a driver has started it
 * (`stops`, read by pickMeTrip.js pickMeRunView): the origin, the stops still
 * ahead of the rider's, the rider's stop, then one stop after it.
 */
export function buildRunStops(
  cfg: PickMeConfig,
  opts: { stopsBefore?: number; arrived?: boolean; departed?: boolean } = {},
) {
  const before = [cfg.regularStop, { id: 18608, name: 'Sector 58 Water Tank' }, { id: 18609, name: '26-27, near Hanuman Mandir' }]
    .slice(0, opts.stopsBefore ?? 1)
    .map((s) => ({ stop_id: s.id, name: s.name }));
  return [
    { stop_id: 8032, name: 'Automated FR Org', is_origin: true, departed_at: minutesAgo(5) },
    ...before,
    {
      stop_id: cfg.onDemandStop.id,
      name: cfg.onDemandStop.name,
      is_my_stop: true,
      arrive_at: minutesAgo(-4),
      ...(opts.arrived || opts.departed ? { arrived_at: minutesAgo(1) } : {}),
      ...(opts.departed ? { departed_at: minutesAgo(0) } : {}),
    },
    { stop_id: cfg.secondOnDemandStop.id, name: cfg.secondOnDemandStop.name },
  ];
}

export class PickMeApiMock {
  /** GET /pick-me-availability answer (`response` part). */
  availability: Record<string, unknown> = {
    enabled: true, availability: 'any', open: true, reason: null, opens_at: null, message: null,
  };

  /** What GET /pick-me-request answers. null = "No Data Found" (gone / unknown key). */
  request: PickMeRequestRecord | null = null;

  /**
   * Answer for POST /pick-me-request/. Default: success, and the new request
   * becomes `request` (pending, with the submitted details).
   */
  createAnswer: ((body: Record<string, unknown>) => JsonAnswer) | null = null;

  /** Hold the create answer this long (to see REQUESTING... and the double-tap guard). */
  createDelayMs = 0;

  /**
   * Answer for POST /pick-me-request/<uid>/cancel. Default: success, and
   * `request` becomes cancelled (which the app's re-read then shows).
   */
  cancelAnswer: JsonAnswer | null = null;

  /**
   * Answer for POST /pick-me-request/<uid>/confirm. Default: success. YES
   * (boarded true) marks the rider picked up; REQUEST AGAIN puts the request
   * back in the queue, still open.
   */
  confirmAnswer: JsonAnswer | null = null;

  /** Set false to make organization-details say Pick Me is off for the org. */
  orgPickMeEnabled = true;

  readonly calls: RecordedCall[] = [];

  constructor(private readonly cfg: PickMeConfig) {}

  async install(page: Page): Promise<void> {
    await page.route(/\/pick-me-(request|availability)(\/|\?|$)/, (route) => this.handle(route));
    await page.route(/\/organization-details(\?|$)/, async (route) => {
      if (this.orgPickMeEnabled) return route.fallback();
      try {
        const response = await route.fetch();
        const json = await response.json();
        if (json?.response?.settings) json.response.settings.pickme_enabled = false;
        await route.fulfill({ response, json });
      } catch {
        // the page closed (test over) while the org call was out: nothing to answer
      }
    });
  }

  creates() { return this.calls.filter((c) => c.method === 'POST' && !/\/(cancel|confirm)$/.test(c.path)); }
  confirms() { return this.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/confirm')); }
  cancels() { return this.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/cancel')); }
  reads() { return this.calls.filter((c) => c.method === 'GET' && c.path.includes('/pick-me-request')); }
  availabilityChecks() { return this.calls.filter((c) => c.path.includes('/pick-me-availability')); }

  private record(request: Request): RecordedCall {
    const url = new URL(request.url());
    let body: Record<string, unknown> | null = null;
    try { body = request.postDataJSON(); } catch { body = null; }
    const call = { method: request.method(), path: url.pathname, body, pickMeKey: request.headers()['x-pickme-key'] };
    this.calls.push(call);
    return call;
  }

  private async handle(route: Route): Promise<void> {
    const call = this.record(route.request());

    if (call.method === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    }

    if (call.path.includes('/pick-me-availability')) {
      return this.json(route, { json: { code: 200, message: 'Success', response: this.availability } });
    }

    if (call.method === 'POST' && call.path.endsWith('/cancel')) {
      const answer = this.cancelAnswer ?? { json: { code: 200, message: 'Success', response: { status: 'cancelled' } } };
      if (answer.json.code === 200 && this.request) this.request = { ...this.request, status: 'cancelled' };
      return this.json(route, answer);
    }

    if (call.method === 'POST' && call.path.endsWith('/confirm')) {
      const answer = this.confirmAnswer ?? { json: { code: 200, message: 'Success', response: {} } };
      if (answer.json.code === 200 && this.request) {
        this.request = call.body?.boarded === true
          ? { ...this.request, pickup_state: 'picked_up' }
          : { ...this.request, status: 'pending', pickup_state: null, operation_id: null, driver_cancel: { at: minutesAgo(0), reason: 'Rider asked again' } };
      }
      return this.json(route, answer);
    }

    if (call.method === 'POST') {
      if (this.createDelayMs) await new Promise((resolve) => setTimeout(resolve, this.createDelayMs));
      const body = call.body ?? {};
      const answer = this.createAnswer?.(body) ?? this.defaultCreate(body);
      return this.json(route, answer);
    }

    // GET /pick-me-request[/<uid>]
    if (!this.request) {
      return this.json(route, { json: { code: 204, message: 'No Data Found', response: {} } });
    }
    return this.json(route, { json: { code: 200, message: 'Success', response: this.request } });
  }

  private defaultCreate(body: Record<string, unknown>): JsonAnswer {
    this.request = buildPickMeRequest(this.cfg, {
      stop: { id: Number(body.stop_id), name: this.cfg.onDemandStop.id === Number(body.stop_id) ? this.cfg.onDemandStop.name : this.cfg.secondOnDemandStop.name },
      requested_capacity: Number(body.requested_capacity),
      rider_name: String(body.rider_name ?? ''),
      rider_phone: `${body.country_code ?? ''}-${body.rider_phone ?? ''}`,
    });
    return { json: { code: 200, message: 'Success', response: this.request } };
  }

  private json(route: Route, answer: JsonAnswer) {
    return route.fulfill({
      status: answer.status ?? 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(answer.json),
    });
  }
}
