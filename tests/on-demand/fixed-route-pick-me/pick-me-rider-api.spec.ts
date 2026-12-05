import { test, expect } from '../../../fixtures/pick-me-api-fixtures';
import { PickMeRiderClient } from '../../../utils/api/pick-me-client';
import { getRiderConfig } from '../../../utils/rider-config';
import { RIDER_TAGS } from '../../../constants';

/**
 * Fixed Route Pick Me — Layer 2: the rider Pick Me API contract, against the
 * real staging API (org AUTOFR, Pick Me "Any time").
 *
 * These tests create REAL requests on the AUTOFR test org. Each one is
 * cancelled by the fixture after the test (and the test fails if one is left
 * open), and the file runs in the serialized rider-creates-ride project.
 * Requests are never accepted or started here: what a driver does to a
 * request (accept, start the trip, refuse a late cancel) is Layer 3.
 *
 * The API answers HTTP 200 for most outcomes and carries the result in the
 * body's `code`, so the checks are on `code` and `message`.
 *
 * The API allows one active request per phone number and texts that number,
 * so every rider here uses the team's test phone (pickMeConfig.riderPhone) and
 * a test with several riders or requests cancels one before the next creates.
 * Tests that need the route open are skipped (not passed) once its trips for
 * the day are over.
 */

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** Today's date (YYYY-MM-DD) in the org's time zone: the request's service_date. */
const orgToday = (timezone: string) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());

test.describe(`Pick Me — rider API ${RIDER_TAGS.FR} ${RIDER_TAGS.PICK_ME} ${RIDER_TAGS.CREATES_RIDE} ${RIDER_TAGS.REGRESSION}`, () => {

  test.describe('Availability', () => {
    test('@smoke PM_API_AVAIL_001: Verify that availability says Pick Me is open any time on the route', async ({ rider, pickMeConfig }) => {
      const answer = await rider.availability(pickMeConfig.route.id);
      expect(answer.code).toBe(200);
      expect(answer.response).toMatchObject({ enabled: true, availability: 'any', open: true, reason: null, opens_at: null });
    });

    test('PM_API_AVAIL_002: Verify that availability answers per route, with a reason whenever a route is closed', async ({ newRider, pickMeConfig }) => {
      const rider = await newRider();
      const answer = await rider.availability(pickMeConfig.otherRoute.id);
      expect(answer.code).toBe(200);
      expect(answer.response).toMatchObject({ enabled: true, availability: 'any' });
      expect(typeof answer.response.open).toBe('boolean');
      if (answer.response.open === false) {
        // "Any time" still closes once the route has no trips left today
        await test.step(`closed: ${String(answer.response.reason)}`, async () => {
          expect(String(answer.response.reason ?? '')).not.toBe('');
          expect(String(answer.response.message ?? '')).not.toBe('');
        });
      } else {
        expect(answer.response.reason).toBeNull();
      }
    });
  });

  test.describe('Create', () => {
    test('@smoke PM_API_CREATE_001: Verify that a request on an on-demand stop is created pending for today', async ({ rider, requestBody, pickMeConfig }) => {
      const answer = await rider.create(requestBody({ requested_capacity: 2 }));

      expect(answer.code, answer.message).toBe(200);
      expect(answer.message).toBe('Request has been added');
      expect(answer.response).toMatchObject({
        existing: false,
        status: 'pending',
        service_date: orgToday(pickMeConfig.timezone),
        requested_capacity: 2,
        stop: { id: pickMeConfig.onDemandStop.id, name: pickMeConfig.onDemandStop.name },
      });
      expect(String(answer.response.uid)).toMatch(ULID);
      expect(String(answer.response.owner_key).length, 'owner key (the ?r= link value)').toBeGreaterThanOrEqual(16);
    });

    test('PM_API_CREATE_002: Verify that submitting the same request twice returns the rider\'s live request, not a second one', async ({ rider, requestBody }) => {
      const first = await rider.create(requestBody());
      const again = await rider.create(requestBody());

      expect(again.code, again.message).toBe(200);
      expect(again.response).toMatchObject({ existing: true, uid: first.response.uid, owner_key: first.response.owner_key, status: 'pending' });
      expect(rider.created).toHaveLength(1);
    });

    test('PM_API_CREATE_003: Verify that the rider can request again once the earlier request is cancelled', async ({ rider, requestBody }) => {
      const first = await rider.create(requestBody());
      const cancelled = await rider.cancel(String(first.response.uid));
      expect(cancelled.response.status).toBe('cancelled');

      const next = await rider.create(requestBody());
      expect(next.code, next.message).toBe(200);
      expect(next.response.existing).toBe(false);
      expect(next.response.uid).not.toBe(first.response.uid);
      expect(next.response.status).toBe('pending');
    });

    test('PM_API_CREATE_004: Verify that both on-demand stops of the route take requests', async ({ rider, requestBody, pickMeConfig }) => {
      for (const stop of [pickMeConfig.onDemandStop, pickMeConfig.secondOnDemandStop]) {
        await test.step(stop.name, async () => {
          const answer = await rider.create(requestBody({ stop_id: stop.id }));
          expect(answer.code, answer.message).toBe(200);
          expect(answer.response).toMatchObject({ existing: false, status: 'pending', stop: { id: stop.id, name: stop.name } });
          await rider.cancel(String(answer.response.uid));
        });
      }
    });

    test('PM_API_CREATE_005: Verify that 1 and 4 riders (the form\'s range) are accepted', async ({ rider, requestBody }) => {
      for (const riders of [1, 4]) {
        await test.step(`${riders} rider(s)`, async () => {
          const answer = await rider.create(requestBody({ requested_capacity: riders }));
          expect(answer.code, answer.message).toBe(200);
          expect(answer.response.requested_capacity).toBe(riders);
          await rider.cancel(String(answer.response.uid));
        });
      }
    });

    test('@negative PM_API_CREATE_006: Verify that a second rider cannot request with a phone that already has a live request', async ({ rider, newRider, requestBody }) => {
      const first = await rider.create(requestBody());
      expect(first.code, first.message).toBe(200);

      const otherPhone = await newRider();
      const answer = await otherPhone.create(requestBody());
      expect(answer.code).toBe(400);
      expect(answer.message).toBe('An active Pick Me request already exists for this phone number. Please check your text messages for the tracking link.');
      expect(answer.response.uid, 'no second request is created').toBeUndefined();
    });
  });

  test.describe('Read', () => {
    test('PM_API_READ_001: Verify that the rider reads their request back with the details they sent', async ({ rider, requestBody, pickMeConfig }) => {
      const body = requestBody({ requested_capacity: 3 });
      const created = await rider.create(body);
      const answer = await rider.read(String(created.response.uid));

      expect(answer.code, answer.message).toBe(200);
      expect(answer.response).toMatchObject({
        uid: created.response.uid,
        status: 'pending',
        own_request: true,
        requested_capacity: 3,
        rider_name: body.rider_name,
        note: body.note,
        route_id: pickMeConfig.route.id,
        route_name: pickMeConfig.route.name,
        responded_at: null,
        trip_id: null,
        driver_name: null,
        shuttle_name: null,
        stop: { id: pickMeConfig.onDemandStop.id, name: pickMeConfig.onDemandStop.name },
      });
      expect(String(answer.response.rider_phone)).toContain(body.rider_phone);
      expect(Date.parse(String(answer.response.requested_at)), 'requested_at is a time').not.toBeNaN();
    });

    test('PM_API_READ_002: Verify that the request link (owner key) opens the request on another device', async ({ rider, newRider, requestBody }) => {
      const created = await rider.create(requestBody());
      const otherPhone = await newRider();

      const byKey = await otherPhone.read(null, String(created.response.owner_key));
      expect(byKey.code, byKey.message).toBe(200);
      expect(byKey.response).toMatchObject({ uid: created.response.uid, status: 'pending' });

      const byUidAndKey = await otherPhone.read(String(created.response.uid), String(created.response.owner_key));
      expect(byUidAndKey.code, byUidAndKey.message).toBe(200);
      expect(byUidAndKey.response.uid).toBe(created.response.uid);
    });

    test('@negative PM_API_READ_003: Verify that another rider cannot read the request without its key', async ({ rider, newRider, requestBody }) => {
      const created = await rider.create(requestBody());
      const stranger = await newRider();

      for (const [label, key] of [['no key', undefined], ['wrong key', 'notTheOwnerKey0000000']] as const) {
        await test.step(label, async () => {
          const answer = await stranger.read(String(created.response.uid), key);
          expect(answer.code).toBe(204);
          expect(answer.message).toBe('This request could not be found');
          expect(answer.response, 'nothing about the request leaks').toEqual({});
        });
      }
    });

    test('@negative PM_API_READ_004: Verify that an unknown owner key finds no request', async ({ rider }) => {
      const answer = await rider.read(null, 'pmUnknownKey000000000000');
      expect(answer.code).toBe(204);
      expect(answer.response).toEqual({});
    });
  });

  test.describe('Cancel', () => {
    test('@smoke PM_API_CANCEL_001: Verify that the rider can cancel a pending request', async ({ rider, requestBody }) => {
      const created = await rider.create(requestBody());
      const uid = String(created.response.uid);

      const answer = await rider.cancel(uid, { reason: 'Plans changed' });
      expect(answer.code, answer.message).toBe(200);
      expect(answer.message).toBe('Your request has been cancelled');
      expect(answer.response).toMatchObject({ uid, status: 'cancelled' });

      const after = await rider.read(uid);
      expect(after.response.status).toBe('cancelled');
    });

    test('PM_API_CANCEL_002: Verify that the request link (owner key) can cancel from another device', async ({ rider, newRider, requestBody }) => {
      const created = await rider.create(requestBody());
      const otherPhone = await newRider();

      const answer = await otherPhone.cancel(String(created.response.uid), { ownerKey: String(created.response.owner_key) });
      expect(answer.code, answer.message).toBe(200);
      expect(answer.response.status).toBe('cancelled');

      const after = await rider.read(String(created.response.uid));
      expect(after.response.status).toBe('cancelled');
    });

    test('@negative PM_API_CANCEL_003: Verify that another rider cannot cancel the request without its key', async ({ rider, newRider, requestBody }) => {
      const created = await rider.create(requestBody());
      const stranger = await newRider();

      const answer = await stranger.cancel(String(created.response.uid), { reason: 'Not mine' });
      expect(answer.code).toBe(204);
      expect(answer.message).toBe('This request could not be found');

      const after = await rider.read(String(created.response.uid));
      expect(after.response.status, 'the request is untouched').toBe('pending');
    });

    test('PM_API_CANCEL_004: Verify that cancelling an already cancelled request is answered as cancelled', async ({ rider, requestBody }) => {
      const created = await rider.create(requestBody());
      const uid = String(created.response.uid);
      await rider.cancel(uid);

      const again = await rider.cancel(uid);
      expect(again.code, again.message).toBe(200);
      expect(again.response.status).toBe('cancelled');
    });
  });

  test.describe('Refused requests', () => {
    test('@negative PM_API_NEG_001: Verify that stops which are not on-demand stops of the route are refused', async ({ rider, requestBody, pickMeConfig }) => {
      const cases = [
        ['a regular stop of the route', { stop_id: pickMeConfig.regularStop.id }],
        ['the on-demand stop under another route', { route_id: pickMeConfig.otherRoute.id }],
        ['a route that does not exist', { route_id: 999_999 }],
      ] as const;
      for (const [label, patch] of cases) {
        await test.step(label, async () => {
          const answer = await rider.create(requestBody(patch));
          expect(answer.code).toBe(204);
          expect(answer.message).toBe('This stop is not available for pick up requests');
          expect(answer.response.uid, 'no request is created').toBeUndefined();
        });
      }
    });

    test('@negative PM_API_NEG_002: Verify that invalid rider details are refused as an invalid request', async ({ rider, requestBody }) => {
      const cases = [
        ['0 riders', { requested_capacity: 0 }],
        ['99 riders', { requested_capacity: 99 }],
        ['no name', { rider_name: '' }],
        ['no phone number', { rider_phone: '' }],
      ] as const;
      for (const [label, patch] of cases) {
        await test.step(label, async () => {
          const answer = await rider.create(requestBody(patch));
          expect(answer.code).toBe(400);
          expect(answer.message).toBe('Invalid Request');
          expect(answer.response.uid, 'no request is created').toBeUndefined();
        });
      }
    });

    test('@negative PM_API_NEG_003: Verify that a create without a rider token is refused', async ({ request, requestBody, pickMeConfig }) => {
      const anonymous = PickMeRiderClient.anonymous(request, getRiderConfig().urls, pickMeConfig.orgId);
      const answer = await anonymous.create(requestBody());
      expect(answer.code).toBe(401);
      expect(answer.message).toBe('Access not allowed');
      expect(answer.response.uid, 'no request is created').toBeUndefined();
    });
  });
});
