/**
 * Pick Me rider API client — Fixed Route Pick Me contract tests (Layer 2)
 *
 * Thin wrapper over Playwright's APIRequestContext for the rider Pick Me
 * endpoints, called the way the rider app calls them (Rider-Web staging-ecs,
 * lib/api.js + lib/auth.js):
 *
 *   POST <ride host>/api/auth/guest                 guest rider JWT (public mint)
 *   GET  /pick-me-availability?route_id=<id>
 *   POST /pick-me-request/                          create (or the rider's live one)
 *   GET  /pick-me-request            (x-pickme-key) find by owner key (the ?r= link)
 *   GET  /pick-me-request/<uid>      (x-pickme-key optional for the creator)
 *   POST /pick-me-request/<uid>/cancel
 *
 * Every call sends `Authorization: Bearer <guest JWT>` and `token-id: <org,
 * lower case>` (the backend scopes the JWT by that header and answers 401
 * "Access not allowed" on a mismatch).
 *
 * The API answers HTTP 200 for most outcomes and puts the result in the body's
 * `code` (200 ok, 204 not found / not allowed, 400 invalid, 401 no auth), so
 * callers assert on `code` and `message`, not on the HTTP status.
 *
 * Cleanup: every request this client creates is remembered, and
 * cancelEverythingCreated() cancels each one and checks it reads back as
 * cancelled. The fixture calls it after every test.
 */

import type { APIRequestContext, APIResponse } from '@playwright/test';

export const PICK_ME_API_PATH = '/rider/api/v3';

/** Waits between tries while staging's rate limiter answers 429 (see PickMeRiderClient.send). */
const RATE_LIMIT_WAITS_MS = [10_000, 20_000, 30_000];

/** Statuses after which a request needs no cleanup. */
export const PICK_ME_CLOSED = ['cancelled', 'rejected', 'expired'];

/** Pickup states that end an accepted request (the driver served it, or the trip is over). */
export const PICK_ME_SERVED = ['picked_up', 'no_show', 'skipped', 'trip_ended'];

/** True when a request (as GET /pick-me-request returns it) needs no cleanup. */
export function isPickMeClosed(response: Record<string, unknown>): boolean {
  return PICK_ME_CLOSED.includes(String(response.status)) || PICK_ME_SERVED.includes(String(response.pickup_state)) || response.run_ended === true;
}

/** Body of POST /pick-me-request/ (what the app sends from the form). */
export interface PickMeCreateBody {
  route_id: number;
  stop_id: number;
  requested_capacity: number;
  rider_name: string;
  country_code: string;
  rider_phone: string;
  note: string;
}

/** The API envelope: HTTP status plus the body's own code/message/response. */
export interface PickMeAnswer<T = Record<string, unknown>> {
  httpStatus: number;
  code: number;
  message: string;
  response: T;
}

export interface CreatedRequest {
  uid: string;
  ownerKey: string;
}

export class PickMeRiderClient {
  /** Requests this client created (cleanup list). */
  readonly created: CreatedRequest[] = [];

  private constructor(
    private readonly request: APIRequestContext,
    private readonly apiBase: string,
    private readonly orgId: string,
    private readonly token: string | null,
  ) {}

  /**
   * A fresh guest rider (its own device id, so its own rider_id) for `orgId`.
   * The mint is the rider host's public Next.js route the app itself uses.
   */
  static async guest(
    request: APIRequestContext,
    urls: { ride: string; api: string },
    orgId: string,
    deviceId: string,
  ): Promise<PickMeRiderClient> {
    const org = orgId.toLowerCase();
    const res = await request.post(`${urls.ride}/api/auth/guest`, {
      data: { device_id: deviceId, orgId: org, forceRemint: false, device_name: 'Playwright', device_model: '' },
    });
    const body: { code?: number; message?: string; response?: { token?: unknown } } = await res.json().catch(() => ({}));
    const token = body.response?.token;
    if (!res.ok() || typeof token !== 'string') {
      throw new Error(`Guest token mint failed: HTTP ${res.status()} code ${body.code} "${body.message}"`);
    }
    return new PickMeRiderClient(request, `${urls.api}${PICK_ME_API_PATH}`, org, token);
  }

  /** The same org, with no rider token at all (for the 401 check). */
  static anonymous(request: APIRequestContext, urls: { api: string }, orgId: string): PickMeRiderClient {
    return new PickMeRiderClient(request, `${urls.api}${PICK_ME_API_PATH}`, orgId.toLowerCase(), null);
  }

  private headers(ownerKey?: string): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      'token-id': this.orgId,
      ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
      ...(ownerKey ? { 'x-pickme-key': ownerKey } : {}),
    };
  }

  private async answer(res: APIResponse): Promise<PickMeAnswer> {
    const body: { code?: unknown; message?: unknown; response?: Record<string, unknown> } = await res.json().catch(() => ({}));
    return { httpStatus: res.status(), code: Number(body.code), message: String(body.message ?? ''), response: body.response ?? {} };
  }

  /**
   * Send a call, waiting and trying again while staging's rate limiter answers 429
   * ("Too many requests from this IP"). A full regression creates many requests from
   * one CI runner, and a 429 is not the answer the test is about. Waits 10, 20 and
   * 30 s (or the server's Retry-After, at most 30 s); the last answer is returned
   * as it is, so a limiter that never lets go still fails the test with its 429.
   */
  private async send(call: () => Promise<APIResponse>): Promise<PickMeAnswer> {
    for (let attempt = 0; ; attempt++) {
      const res = await call();
      const answer = await this.answer(res);
      const limited = answer.httpStatus === 429 || answer.code === 429;
      if (!limited || attempt >= RATE_LIMIT_WAITS_MS.length) return answer;
      const retryAfter = Number(res.headers()['retry-after']);
      const wait = retryAfter > 0 ? Math.min(retryAfter * 1000, RATE_LIMIT_WAITS_MS[attempt]!) : RATE_LIMIT_WAITS_MS[attempt]!;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }

  async availability(routeId: number): Promise<PickMeAnswer> {
    return this.send(() => this.request.get(`${this.apiBase}/pick-me-availability`, {
      params: { route_id: routeId },
      headers: this.headers(),
    }));
  }

  /** POST /pick-me-request/. Any request the answer names joins the cleanup list. */
  async create(body: PickMeCreateBody): Promise<PickMeAnswer> {
    const answer = await this.send(() => this.request.post(`${this.apiBase}/pick-me-request/`, { data: body, headers: this.headers() }));
    const uid = answer.response.uid;
    const ownerKey = answer.response.owner_key;
    if (typeof uid === 'string' && typeof ownerKey === 'string' && !this.created.some((c) => c.uid === uid)) {
      this.created.push({ uid, ownerKey });
    }
    return answer;
  }

  /** GET /pick-me-request/<uid>, or GET /pick-me-request by owner key when uid is null. */
  async read(uid: string | null, ownerKey?: string): Promise<PickMeAnswer> {
    const path = uid ? `/pick-me-request/${encodeURIComponent(uid)}` : '/pick-me-request';
    return this.send(() => this.request.get(`${this.apiBase}${path}`, { headers: this.headers(ownerKey) }));
  }

  async cancel(uid: string, opts: { ownerKey?: string; reason?: string } = {}): Promise<PickMeAnswer> {
    return this.send(() => this.request.post(`${this.apiBase}/pick-me-request/${encodeURIComponent(uid)}/cancel`, {
      data: opts.reason ? { reason: opts.reason } : {},
      headers: this.headers(opts.ownerKey),
    }));
  }

  /** Stop tracking a request another way already closed and checked (e.g. cancelled in the app). */
  untrack(uid: string): void {
    const i = this.created.findIndex((c) => c.uid === uid);
    if (i >= 0) this.created.splice(i, 1);
  }

  /** Remember a request created elsewhere (e.g. by the rider page) so cleanup closes it too. */
  track(request: CreatedRequest): void {
    if (!this.created.some((c) => c.uid === request.uid)) this.created.push(request);
  }

  /**
   * Close every request this client created or tracked: cancel each one that
   * is still open and check it reads back closed (cancelled, or already
   * rejected / expired by the driver side). Throws (listing the uids) if any
   * is left open, so a leak fails the test loudly instead of piling up
   * requests on the org.
   */
  async cancelEverythingCreated(): Promise<void> {
    const leftOpen: string[] = [];
    for (const { uid, ownerKey } of this.created) {
      // the creating session first, then the owner key (the session alone
      // still finds a request whose key was lost on a move to the queue)
      const readEither = async () => {
        const own = await this.read(uid);
        return own.code === 200 ? own : this.read(uid, ownerKey);
      };
      const before = await readEither();
      if (!isPickMeClosed(before.response)) {
        const own = await this.cancel(uid, { reason: 'Automation cleanup' });
        if (own.code !== 200) await this.cancel(uid, { ownerKey, reason: 'Automation cleanup' });
      }
      const after = await readEither();
      if (!isPickMeClosed(after.response)) leftOpen.push(`${uid} (${String(after.response.status ?? after.message)})`);
    }
    if (leftOpen.length) throw new Error(`Pick Me requests left open after cleanup: ${leftOpen.join(', ')}`);
  }
}
