import { test, expect } from '../../fixtures/pick-me-api-fixtures';
import { PICKUP_STATUS } from '../../utils/api/pick-me-driver-client';
import { RIDER_TAGS } from '../../constants';

/**
 * Fixed Route Pick Me — Layer 3, the trip: a driver accepts a request, starts
 * the trip it was booked on, drives to the rider's stop, marks the rider
 * picked up or no-show, and ends the trip; the rider API reads each step.
 *
 * Real staging APIs, org AUTOFR, route 2499: each test REALLY starts and ends
 * a trip with an automation driver and one of the org's shuttles. The
 * tripDriver fixture ends any trip still open after the test (riders left
 * unmarked become no-show), and every request is checked closed. Runs in the
 * serialized rider-creates-ride project.
 */

test.describe(`Pick Me — the trip ${RIDER_TAGS.FR} ${RIDER_TAGS.PICK_ME} ${RIDER_TAGS.CREATES_RIDE} ${RIDER_TAGS.REGRESSION}`, () => {

  test('@smoke PM_TRIP_API_001: Verify the picked-up journey: the rider follows the trip from start to their stop, boards, and the trip ends', async ({ rider, tripDriver: driver, requestBody, pickMeConfig }) => {
    const uid = String((await rider.create(requestBody())).response.uid);
    const accepted = await driver.accept(uid);
    expect(accepted.code, accepted.message).toBe(200);

    const run = await test.step('the driver starts the trip the request was booked on', async () => {
      const started = await driver.startTrip(pickMeConfig.route.id, accepted.response.trip_id as number | null, accepted.response.service_date as string | null);
      expect(started.stops.some((s) => s.stop_id === pickMeConfig.onDemandStop.id), 'the rider\'s stop is on the run').toBe(true);
      return started;
    });

    await test.step('the rider reads the trip: on trip, the shuttle, and their stop marked', async () => {
      const read = await rider.read(uid);
      expect(read.response).toMatchObject({ status: 'accepted', pickup_state: 'on_trip', shuttle_name: run.shuttleName });
      const mine = (read.response.stops as { stop_id: number; is_my_stop?: boolean }[]).filter((s) => s.is_my_stop);
      expect(mine.map((s) => s.stop_id)).toEqual([pickMeConfig.onDemandStop.id]);
    });

    await test.step('the driver arrives at the rider\'s stop: the rider sees the arrival', async () => {
      await driver.driveTo(run, pickMeConfig.onDemandStop.id);
      const read = await rider.read(uid);
      const mine = (read.response.stops as { is_my_stop?: boolean; arrived_at?: string | null }[]).find((s) => s.is_my_stop);
      expect(Date.parse(String(mine?.arrived_at)), 'arrived_at on the rider\'s stop').not.toBeNaN();
    });

    await test.step('the driver marks the rider picked up', async () => {
      const marked = await driver.markPickup(uid, PICKUP_STATUS.PICKED_UP);
      expect(marked.code, marked.message).toBe(200);
      expect(marked.message).toBe('Picked up');
      expect((await rider.read(uid)).response).toMatchObject({ pickup_state: 'picked_up', run_ended: false });
    });

    await test.step('the trip ends: the rider reads it as over', async () => {
      const ended = await driver.endTrip(pickMeConfig.route.id);
      expect(ended.code, ended.message).toBe(200);
      expect((await rider.read(uid)).response).toMatchObject({ pickup_state: 'picked_up', run_ended: true });
    });
  });

  test('@negative PM_TRIP_API_002: Verify that the rider cannot cancel once the trip has started', async ({ rider, tripDriver: driver, requestBody, pickMeConfig }) => {
    const uid = String((await rider.create(requestBody())).response.uid);
    const accepted = await driver.accept(uid);
    await driver.startTrip(pickMeConfig.route.id, accepted.response.trip_id as number | null, accepted.response.service_date as string | null);

    const cancel = await rider.cancel(uid, { reason: 'Plans changed' });
    expect(cancel.code).toBe(400);
    expect(cancel.message).toBe('Your shuttle is already on its way. Please call the operator to cancel.');
    expect((await rider.read(uid)).response.pickup_state, 'still on the trip').toBe('on_trip');
  });

  // tms-driver c159bec6: a request on the running trip may go back to the queue
  // until the shuttle reaches its stop or the driver marks the rider.
  test('PM_TRIP_API_003: Verify that the driver can give a request on the running trip back to the queue before reaching its stop', async ({ rider, tripDriver: driver, requestBody, pickMeConfig }) => {
    const uid = String((await rider.create(requestBody())).response.uid);
    const accepted = await driver.accept(uid);
    expect(accepted.code, accepted.message).toBe(200);
    await driver.startTrip(pickMeConfig.route.id, accepted.response.trip_id as number | null, accepted.response.service_date as string | null);

    const queued = await driver.moveToQueue(uid, 'Automation: vehicle issue');
    expect(queued.code, queued.message).toBe(200);
    const read = await rider.read(uid);
    expect(read.response.status, 'the request waits for a driver again').toBe('pending');
  });

  test('@negative PM_TRIP_API_007: Verify that the driver cannot give a request back to the queue once the shuttle has reached its stop', async ({ rider, tripDriver: driver, requestBody, pickMeConfig }) => {
    const uid = String((await rider.create(requestBody())).response.uid);
    const accepted = await driver.accept(uid);
    expect(accepted.code, accepted.message).toBe(200);
    const run = await driver.startTrip(pickMeConfig.route.id, accepted.response.trip_id as number | null, accepted.response.service_date as string | null);
    await driver.driveTo(run, pickMeConfig.onDemandStop.id);

    const queued = await driver.moveToQueue(uid, 'Automation: vehicle issue');
    expect(queued.code).toBe(400);
    expect(queued.message).toBe('Your shuttle has already reached this stop. It cannot be moved to the queue.');
  });

  test('@negative PM_TRIP_API_008: Verify that the driver cannot give a request back to the queue once the rider is marked', async ({ rider, tripDriver: driver, requestBody, pickMeConfig }) => {
    const uid = String((await rider.create(requestBody())).response.uid);
    const accepted = await driver.accept(uid);
    expect(accepted.code, accepted.message).toBe(200);
    const run = await driver.startTrip(pickMeConfig.route.id, accepted.response.trip_id as number | null, accepted.response.service_date as string | null);
    await driver.driveTo(run, pickMeConfig.onDemandStop.id);
    const marked = await driver.markPickup(uid, PICKUP_STATUS.PICKED_UP);
    expect(marked.code, marked.message).toBe(200);

    // The mark is checked before the stop: this answers "marked", not "reached".
    const queued = await driver.moveToQueue(uid, 'Automation: vehicle issue');
    expect(queued.code).toBe(400);
    expect(queued.message).toBe("You have already marked this rider as Complete. It can't be moved to queue.");
  });

  test('@negative PM_TRIP_API_004: Verify that the trip cannot end while a Pick Me rider is not marked picked up or no show', async ({ rider, tripDriver: driver, requestBody, pickMeConfig }) => {
    const uid = String((await rider.create(requestBody())).response.uid);
    const accepted = await driver.accept(uid);
    await driver.startTrip(pickMeConfig.route.id, accepted.response.trip_id as number | null, accepted.response.service_date as string | null);

    const refused = await driver.endTrip(pickMeConfig.route.id);
    expect(refused.code).toBe(400);
    expect(refused.message).toBe('1 Pick Me request is pending. Mark every rider picked up or no show before ending the trip.');
    expect(refused.response).toMatchObject({ pending_count: 1 });
    const pending = refused.response.pending_pick_me as { request_id: string; stop_id: number }[];
    expect(pending.map((p) => [p.request_id, p.stop_id]), 'names the rider and their stop').toEqual([[uid, pickMeConfig.onDemandStop.id]]);
  });

  test('PM_TRIP_API_005: Verify the no-show: the driver marks the rider not found at the stop and the trip can end', async ({ rider, tripDriver: driver, requestBody, pickMeConfig }) => {
    const uid = String((await rider.create(requestBody())).response.uid);
    const accepted = await driver.accept(uid);
    const run = await driver.startTrip(pickMeConfig.route.id, accepted.response.trip_id as number | null, accepted.response.service_date as string | null);
    await driver.driveTo(run, pickMeConfig.onDemandStop.id);

    const marked = await driver.markPickup(uid, PICKUP_STATUS.NO_SHOW);
    expect(marked.code, marked.message).toBe(200);
    expect((await rider.read(uid)).response.pickup_state).toBe('no_show');

    const ended = await driver.endTrip(pickMeConfig.route.id);
    expect(ended.code, ended.message).toBe(200);
  });

  test('@negative PM_TRIP_API_006: Verify that a new request is not booked on a trip that already ran today', async ({ rider, tripDriver: driver, requestBody, pickMeConfig }) => {
    test.fail(true, 'Pick Me books new requests on a trip the driver already ran (pick-me-list next trip ignores driven trips; card 09d06416); remove this line when it is fixed');
    const first = String((await rider.create(requestBody())).response.uid);
    const accepted = await driver.accept(first);
    const run = await driver.startTrip(pickMeConfig.route.id, accepted.response.trip_id as number | null, accepted.response.service_date as string | null);
    await driver.driveTo(run, pickMeConfig.onDemandStop.id);
    await driver.markPickup(first, PICKUP_STATUS.PICKED_UP);
    expect((await driver.endTrip(pickMeConfig.route.id)).code).toBe(200);

    const next = String((await rider.create(requestBody())).response.uid);
    const row = await driver.findRequest(pickMeConfig.route.id, next);
    expect(row?.trip_id, `booked on trip ${String(row?.trip_id)}, which just ran (trip ${String(run.tripId)})`).not.toBe(run.tripId);
  });
});
