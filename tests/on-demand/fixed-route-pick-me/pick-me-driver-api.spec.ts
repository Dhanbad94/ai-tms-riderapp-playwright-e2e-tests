import { test, expect } from '../../../fixtures/pick-me-api-fixtures';
import { RIDER_TAGS } from '../../../constants';

/**
 * Fixed Route Pick Me — Layer 3 (driver side, before the trip): what a driver
 * does with a rider's request, and what the rider then reads.
 *
 * Real staging APIs, org AUTOFR: the rider API creates the request, the two
 * automation drivers (pickMe.driverApi) answer it through the driver API, and
 * the rider API reads the result back. No trip is started here.
 *
 * Every request is closed after its test (cancelled, or already rejected by a
 * driver); the fixture fails the test if one is left open. Runs in the
 * serialized rider-creates-ride project.
 */

test.describe(`Pick Me — driver answers ${RIDER_TAGS.FR} ${RIDER_TAGS.PICK_ME} ${RIDER_TAGS.CREATES_RIDE} ${RIDER_TAGS.REGRESSION}`, () => {

  test('@smoke PM_DRV_001: Verify that a new request reaches the driver on its stop with the rider\'s details', async ({ rider, drivers: [driver], requestBody, pickMeConfig }) => {
    const body = requestBody({ requested_capacity: 2 });
    const created = await rider.create(body);
    const uid = String(created.response.uid);

    const row = await driver.findRequest(pickMeConfig.route.id, uid);
    expect(row, 'the request is in the driver\'s Pick Me list').toBeDefined();
    expect(row).toMatchObject({
      stop_id: pickMeConfig.onDemandStop.id,
      stop_name: pickMeConfig.onDemandStop.name,
      rider_name: body.rider_name,
      count: 2,
      note: body.note,
      status: 'pending',
      accepted_by_me: false,
    });
  });

  test('@smoke PM_DRV_002: Verify that a driver accepting the request shows the rider their driver and trip', async ({ rider, drivers: [driver], requestBody, pickMeConfig }) => {
    const created = await rider.create(requestBody());
    const uid = String(created.response.uid);

    const accepted = await driver.accept(uid);
    expect(accepted.code, accepted.message).toBe(200);
    expect(accepted.message).toBe('Request accepted');
    expect(accepted.response).toMatchObject({ request_id: uid, status: 'accepted', in_trip: false });
    const tripId = accepted.response.trip_id;

    await test.step('the rider reads the driver\'s answer', async () => {
      const read = await rider.read(uid);
      expect(read.response).toMatchObject({ status: 'accepted', pickup_state: 'waiting', trip_id: tripId });
      expect(String(read.response.driver_name ?? ''), 'the driver\'s name').not.toBe('');
      expect(Date.parse(String(read.response.responded_at)), 'responded_at is set').not.toBeNaN();
    });

    await test.step('the driver\'s list marks it as theirs', async () => {
      const row = await driver.findRequest(pickMeConfig.route.id, uid);
      expect(row).toMatchObject({ status: 'accepted', accepted_by_me: true });
    });
  });

  test('@negative PM_DRV_003: Verify that a second driver cannot accept a request another driver took', async ({ rider, drivers: [first, second], requestBody }) => {
    const uid = String((await rider.create(requestBody())).response.uid);
    expect((await first.accept(uid)).code).toBe(200);

    const late = await second.accept(uid);
    expect(late.code).toBe(400);
    expect(late.message).toBe('This request has already been accepted by another driver.');

    const read = await rider.read(uid);
    expect(read.response.status, 'still the first driver\'s').toBe('accepted');
  });

  test('PM_DRV_004: Verify that a driver can give an accepted request back to the queue, and another driver can take it', async ({ rider, drivers: [first, second], requestBody }) => {
    const uid = String((await rider.create(requestBody())).response.uid);
    expect((await first.accept(uid)).code).toBe(200);

    await test.step('a reason is required', async () => {
      const noReason = await first.moveToQueue(uid);
      expect(noReason.code).toBe(400);
      expect(noReason.message).toBe('Please select a reason.');
    });

    await test.step('back to the queue: the rider is waiting again', async () => {
      const queued = await first.moveToQueue(uid, 'Automation: vehicle issue');
      expect(queued.code, queued.message).toBe(200);
      expect(queued.message).toBe('Request moved to queue');
      const read = await rider.read(uid);
      expect(read.response.status).toBe('pending');
      expect(read.response.driver_name ?? null, 'no driver shown any more').toBeNull();
    });

    await test.step('another driver takes it', async () => {
      const taken = await second.accept(uid);
      expect(taken.code, taken.message).toBe(200);
      expect((await rider.read(uid)).response.status).toBe('accepted');
    });
  });

  test('PM_DRV_005: Verify that a driver rejecting the request closes it for the rider and every driver', async ({ rider, drivers: [first, second], requestBody }) => {
    const uid = String((await rider.create(requestBody())).response.uid);

    await test.step('a reason is required', async () => {
      const noReason = await first.reject(uid);
      expect(noReason.code).toBe(400);
      expect(noReason.message).toBe('Please select a reason.');
    });

    const rejected = await first.reject(uid, 'Automation: outside service area');
    expect(rejected.code, rejected.message).toBe(200);
    expect(rejected.message).toBe('Request rejected');

    await test.step('the rider reads it as rejected and can no longer cancel it', async () => {
      expect((await rider.read(uid)).response.status).toBe('rejected');
      const cancel = await rider.cancel(uid);
      expect(cancel.code).toBe(400);
      expect(cancel.message).toBe('This request is already closed');
    });

    await test.step('no other driver can take it', async () => {
      const late = await second.accept(uid);
      expect(late.code).not.toBe(200);
    });
  });

  test('PM_DRV_006: Verify that the rider can cancel after a driver accepted (trip not started), and the driver is told', async ({ rider, drivers: [driver], requestBody, pickMeConfig }) => {
    const uid = String((await rider.create(requestBody())).response.uid);
    expect((await driver.accept(uid)).code).toBe(200);

    const cancel = await rider.cancel(uid, { reason: 'Plans changed' });
    expect(cancel.code, cancel.message).toBe(200);
    expect(cancel.response.status).toBe('cancelled');

    const row = await driver.findRequest(pickMeConfig.route.id, uid);
    expect(row, 'the cancelled request leaves the driver\'s list').toBeUndefined();
  });

  test('@negative PM_DRV_008: Verify that the request link (owner key) still opens the request after a driver gives it back to the queue', async ({ rider, newRider, drivers: [driver], requestBody }) => {
    test.fail(true, 'After a move to the queue the owner key finds nothing (tracking_token set to NULL; card af792f1b); remove this line when it is fixed');
    const created = await rider.create(requestBody());
    const uid = String(created.response.uid);
    const ownerKey = String(created.response.owner_key);
    expect((await driver.accept(uid)).code).toBe(200);
    expect((await driver.moveToQueue(uid, 'Automation: vehicle issue')).code).toBe(200);

    const otherPhone = await newRider();
    const byKey = await otherPhone.read(null, ownerKey);
    expect(byKey.code, 'the link finds the request').toBe(200);
    expect(byKey.response).toMatchObject({ uid, status: 'pending' });
    const cancel = await otherPhone.cancel(uid, { ownerKey });
    expect(cancel.code, 'the link can cancel it').toBe(200);
  });

  test('PM_DRV_007: Verify that a request the rider cancelled while pending is no longer offered to drivers', async ({ rider, drivers: [driver], requestBody, pickMeConfig }) => {
    const uid = String((await rider.create(requestBody())).response.uid);
    expect(await driver.findRequest(pickMeConfig.route.id, uid)).toBeDefined();

    await rider.cancel(uid);

    expect(await driver.findRequest(pickMeConfig.route.id, uid)).toBeUndefined();
    const late = await driver.accept(uid);
    expect(late.code, 'a cancelled request cannot be accepted').not.toBe(200);
  });
});
