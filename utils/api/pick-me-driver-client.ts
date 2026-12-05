/**
 * Pick Me driver API client — Fixed Route Pick Me end-to-end tests (Layer 3)
 *
 * The driver side of a Pick Me request, called the way the driver app calls
 * it (TrackMyShuttle/tms-driver, branch route_pick_me, routes/fix.router.js):
 *
 *   POST /login                      Basic gateway + phone, isd, passcode, device
 *   GET  /route-list                 the driver's FR routes (next trip, counts)
 *   GET  /pick-me-list/<routeId>     pending requests + the ones this driver accepted
 *   POST /pick-me-action             {request_id, action, reason}
 *        action 1 accept   (first driver wins; the trip it serves comes back)
 *        action 2 reject   (needs a reason; closed for every driver, rider told)
 *        action 3 to queue (gives back an accepted request; needs a reason)
 *
 * Like the rider API, results are in the body `code` (HTTP 200 for most).
 *
 * Logging a driver in through the API signs the driver app out on any phone
 * using that account, so the Pick Me test drivers are automation-only.
 */

import type { APIRequestContext } from '@playwright/test';
import type { PickMeDriverAccount } from '../../types';

export const PICK_ME_ACTION = { ACCEPT: 1, REJECT: 2, TO_QUEUE: 3 } as const;

export interface DriverAnswer {
  code: number;
  message: string;
  response: Record<string, unknown>;
}

/** One request row of GET /pick-me-list (fields the tests read). */
export interface DriverPickMeRow {
  request_id: string;
  stop_id: number;
  stop_name: string;
  rider_name: string;
  count: number;
  note: string;
  status: string;
  accepted_by_me: boolean;
  target_type: string;
  trip_id: number | null;
  service_date: string;
  pickup_status: number;
}

export class PickMeDriverClient {
  private constructor(
    private readonly request: APIRequestContext,
    private readonly baseUrl: string,
    private readonly token: string,
    readonly account: PickMeDriverAccount,
  ) {}

  /** Log `account` in. Throws with the API's message if login is refused. */
  static async login(
    request: APIRequestContext,
    api: { baseUrl: string; basicAuth: { username: string; password: string } },
    account: PickMeDriverAccount,
  ): Promise<PickMeDriverClient> {
    const passcode = process.env[account.passcodeEnv];
    if (!passcode) throw new Error(`${account.passcodeEnv} is not set (driver ${account.label})`);
    const res = await request.post(`${api.baseUrl}/login`, {
      headers: {
        Authorization: `Basic ${Buffer.from(`${api.basicAuth.username}:${api.basicAuth.password}`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      data: {
        phone_no: account.phone,
        isd_code: account.isdCode,
        passcode,
        device_id: `pw-e2e-pickme-${account.label}`,
        device_type: '1',
        platform: '1',
        model: 'Playwright-Automation',
        version: '1.0',
        device_token: 'pw-e2e-token',
        device_mac: '00:00:00:00:00:00',
        device_ip_address: '127.0.0.1',
      },
    });
    const body: { code?: number; message?: string; token?: string } = await res.json().catch(() => ({}));
    if (!body.token) throw new Error(`Driver login failed for ${account.label}: code ${body.code} "${body.message}"`);
    return new PickMeDriverClient(request, api.baseUrl, body.token, account);
  }

  private async call(method: 'get' | 'post', path: string, data?: unknown): Promise<DriverAnswer> {
    const res = await this.request[method](`${this.baseUrl}/${path}`, {
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      ...(data !== undefined ? { data } : {}),
    });
    const body: { code?: unknown; message?: unknown; response?: unknown } = await res.json().catch(() => ({}));
    return {
      code: Number(body.code),
      message: String(body.message ?? ''),
      response: (body.response && typeof body.response === 'object' ? body.response : {}) as Record<string, unknown>,
    };
  }

  routeList() { return this.call('get', 'route-list'); }

  pickMeList(routeId: number) { return this.call('get', `pick-me-list/${routeId}`); }

  /** The rows of pick-me-list for one request (empty when the driver is not offered it). */
  async findRequest(routeId: number, uid: string): Promise<DriverPickMeRow | undefined> {
    const list = await this.pickMeList(routeId);
    const stops = (list.response.stops ?? []) as { requests?: DriverPickMeRow[] }[];
    return stops.flatMap((s) => s.requests ?? []).find((r) => r.request_id === uid);
  }

  accept(uid: string) { return this.call('post', 'pick-me-action', { request_id: uid, action: PICK_ME_ACTION.ACCEPT }); }

  reject(uid: string, reason?: string) {
    return this.call('post', 'pick-me-action', { request_id: uid, action: PICK_ME_ACTION.REJECT, ...(reason !== undefined ? { reason } : {}) });
  }

  moveToQueue(uid: string, reason?: string) {
    return this.call('post', 'pick-me-action', { request_id: uid, action: PICK_ME_ACTION.TO_QUEUE, ...(reason !== undefined ? { reason } : {}) });
  }
}
