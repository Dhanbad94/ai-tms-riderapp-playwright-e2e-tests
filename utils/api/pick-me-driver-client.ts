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
 *   GET  /shuttle-list               the org's shuttles (id, vin, tracker serial)
 *   POST /pick-shuttle               {shuttle_update: vin, previous_driver: 0} ("" releases)
 *   POST /new-start-trip             {route_id, shuttle_id, serial_number, trip_id, service_date}
 *   POST /run-stop-progress          {operation_id, stop_id, occurrence, event: arrived|departed}
 *   POST /pickup-status              {request_id, pickup_status: 1 picked up | 0 no show}
 *   POST /end-trip                   {route_id} (staging no longer refuses it while a Pick Me rider is unmarked)
 *
 * The driver app picks a shuttle BEFORE starting a trip; skipping that makes
 * end-trip answer 500 and the rider sees no shuttle, so startTrip() does both.
 * Like the rider API, results are in the body `code` (HTTP 200 for most).
 *
 * Logging a driver in through the API signs the driver app out on any phone
 * using that account, so the Pick Me test drivers are automation-only.
 */

import type { APIRequestContext } from '@playwright/test';
import { untracedRequest } from './untraced-request';
import type { PickMeDriverAccount } from '../../types';

export const PICK_ME_ACTION = { ACCEPT: 1, REJECT: 2, TO_QUEUE: 3 } as const;
export const PICKUP_STATUS = { NO_SHOW: 0, PICKED_UP: 1 } as const;

/** A stop of the started run (new-start-trip stop_list). */
export interface RunStop {
  stop_id: number;
  name: string;
  occurrence?: number;
  is_origin?: boolean;
  is_on_demand?: boolean;
}

/** A started run: what the trip tests drive stop by stop. */
export interface StartedRun {
  operationId: string;
  tripId: number | null;
  serviceDate: string;
  shuttleName: string;
  stops: RunStop[];
}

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
    const res = await untracedRequest.post(`${api.baseUrl}/login`, {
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
    const res = await untracedRequest[method](`${this.baseUrl}/${path}`, {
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

  // ---- the trip -----------------------------------------------------------

  /**
   * Pick the org's first free shuttle and start the trip a request was booked
   * on (the trip_id / service_date the accept answered; null trip = a run of
   * its own). Throws with the API's message if either step is refused.
   *
   * A new request can be booked on a trip that ended seconds ago; the server
   * then answers "This trip has just been completed. Please try again in a few
   * seconds.", so that one answer is retried for up to a minute.
   */
  async startTrip(routeId: number, tripId: number | null, serviceDate: string | null): Promise<StartedRun> {
    const shuttles = (await this.call('get', 'shuttle-list')).response.shuttles as { id: number; name: string; vin: string; serial: string; assigned: boolean }[] | undefined;
    const shuttle = (shuttles ?? []).find((s) => !s.assigned);
    if (!shuttle) throw new Error(`No free shuttle for ${this.account.label}`);
    const picked = await this.call('post', 'pick-shuttle', { shuttle_update: shuttle.vin, previous_driver: 0 });
    if (picked.code !== 200) throw new Error(`pick-shuttle refused: ${picked.message}`);
    const start = () => this.call('post', 'new-start-trip', {
      route_id: routeId, shuttle_id: shuttle.id, serial_number: shuttle.serial, trip_id: tripId ?? '', service_date: serviceDate ?? '',
    });
    const deadline = Date.now() + 60_000;
    let started = await start();
    while (started.code !== 200 && /just been completed/i.test(started.message) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      started = await start();
    }
    if (started.code !== 200) throw new Error(`new-start-trip refused: ${started.message}`);
    const operation = (started.response.operation ?? {}) as { operation_id?: string; fr_trip_id?: number; service_date?: string };
    return {
      operationId: String(operation.operation_id),
      tripId: operation.fr_trip_id ?? tripId,
      serviceDate: String(operation.service_date ?? serviceDate ?? ''),
      shuttleName: shuttle.name,
      stops: (started.response.stop_list ?? []) as RunStop[],
    };
  }

  stopProgress(run: StartedRun, stop: RunStop, event: 'arrived' | 'departed') {
    return this.call('post', 'run-stop-progress', { operation_id: run.operationId, stop_id: stop.stop_id, occurrence: stop.occurrence ?? 0, event });
  }

  /** Arrive at and leave every stop before `stopId`, then arrive at it. Returns that stop. */
  async driveTo(run: StartedRun, stopId: number): Promise<RunStop> {
    for (const stop of run.stops) {
      const arrived = await this.stopProgress(run, stop, 'arrived');
      if (arrived.code !== 200) throw new Error(`arrived at ${stop.name} refused: ${arrived.message}`);
      if (stop.stop_id === stopId) return stop;
      const departed = await this.stopProgress(run, stop, 'departed');
      if (departed.code !== 200) throw new Error(`departed ${stop.name} refused: ${departed.message}`);
    }
    throw new Error(`Stop ${stopId} is not on the run`);
  }

  markPickup(uid: string, status: (typeof PICKUP_STATUS)[keyof typeof PICKUP_STATUS]) {
    return this.call('post', 'pickup-status', { request_id: uid, pickup_status: status });
  }

  endTrip(routeId: number) { return this.call('post', 'end-trip', { route_id: routeId }); }

  /** The shuttle this driver holds right now (0 = none), from trip-details. */
  async heldShuttle(): Promise<number> {
    return Number((await this.call('get', 'trip-details')).response.shuttle_id ?? 0);
  }

  /**
   * Cleanup: give back the shuttle this driver holds, if any. The release
   * (pick-shuttle with shuttle_update "") takes effect but its answer can
   * hang for a minute on staging, so the call is not awaited past 15 s and
   * the release is confirmed through trip-details instead.
   */
  async releaseShuttle(): Promise<void> {
    if (await this.heldShuttle() === 0) return;
    await untracedRequest.post(`${this.baseUrl}/pick-shuttle`, {
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      data: { shuttle_update: '', previous_driver: 0 },
      timeout: 15_000,
    }).catch(() => undefined);
    const deadline = Date.now() + 30_000;
    while (await this.heldShuttle() !== 0) {
      if (Date.now() > deadline) throw new Error(`${this.account.label} still holds a shuttle after release`);
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
  }

  /**
   * Cleanup: end this driver's open trip on `routeId`, if any. Riders still
   * unmarked are marked no-show first where end-trip refuses because of them. Safe to
   * call when no trip is running.
   */
  async finishOpenTrip(routeId: number): Promise<void> {
    let ended = await this.endTrip(routeId);
    const pending = (ended.response.pending_pick_me ?? []) as { request_id: string }[];
    if (ended.code !== 200 && pending.length > 0) {
      for (const p of pending) await this.markPickup(p.request_id, PICKUP_STATUS.NO_SHOW);
      ended = await this.endTrip(routeId);
    }
    if (ended.code !== 200 && pending.length > 0) throw new Error(`Could not end the trip on route ${routeId}: ${ended.message}`);
  }

  /**
   * Cleanup: leave this driver with no trip on `routeId`, no accepted request
   * and no shuttle. The order matters: the server refuses to take the shuttle
   * back while the driver still has an accepted request (a test that failed
   * between accept and start leaves one), and a shuttle left behind makes
   * pick-shuttle fail in every later trip test.
   */
  async reset(routeId: number): Promise<void> {
    await this.finishOpenTrip(routeId);
    const stops = ((await this.pickMeList(routeId)).response.stops ?? []) as { requests?: DriverPickMeRow[] }[];
    for (const row of stops.flatMap((s) => s.requests ?? []).filter((r) => r.accepted_by_me)) {
      // A refusal here is not final: releaseShuttle() fails the test if the shuttle is still held.
      await this.moveToQueue(row.request_id, 'Automation: test cleanup');
    }
    await this.releaseShuttle();
  }
}
