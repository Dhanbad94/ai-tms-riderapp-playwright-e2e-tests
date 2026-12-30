import type { Page, Response } from '@playwright/test';
import { getRiderConfig } from './rider-config';

/**
 * Environment preflight: the test orgs must be in the booking mode the suite
 * was written for. Staging settings have been changed without notice (ODASAP
 * switched to the future-booking screen on 2026-12-23; AUTOFR Pick Me
 * availability on 2026-12-10), and each time dozens of tests failed on
 * unrelated-looking timeouts before anyone found the cause. This turns that
 * into one clear message on the first page load.
 *
 * Reads `settings.future_booking.status` from the organization-details reply
 * the rider app fetches on load. Checks only the two booking-mode orgs, and
 * only when the reply carries the field (older builds may not): no reply or no
 * field means no check, never a failure.
 */
function expectedFutureBooking(trackingId: string): boolean | undefined {
  const { orgs } = getRiderConfig();
  const id = trackingId.toUpperCase();
  if (id === orgs.asapOnly.trackingId.toUpperCase()) return false;
  if (id === orgs.futureBookingOnly.trackingId.toUpperCase()) return true;
  return undefined;
}

/** How long to wait, after the form renders, for the org-details reply. */
const ORG_DETAILS_WAIT_MS = 10_000;
/** Set once a wait times out: this build never sends the call, so stop waiting (per worker). */
let orgDetailsUnavailable = false;

/**
 * Forget an earlier timeout, so the next goto() waits for the reply again. For
 * the preflight's own tests: with the check switched off by one slow page
 * earlier in the same worker, they would see no drift and fail.
 */
export function resetOrgDetailsCheck(): void {
  orgDetailsUnavailable = false;
}

/**
 * Start listening for the organization-details reply before navigating. The
 * returned read() resolves to the parsed reply, or undefined when the org
 * needs no check, the reply never came within ORG_DETAILS_WAIT_MS after it is
 * called, or it was not JSON.
 */
export function waitForOrgDetails(page: Page, trackingId: string): { read: () => Promise<unknown>; cancel: () => void } {
  if (expectedFutureBooking(trackingId) === undefined || orgDetailsUnavailable) return { read: async () => undefined, cancel: () => {} };
  let reply: Promise<unknown> | undefined;
  let arrived: () => void = () => {};
  const seen = new Promise<void>((r) => { arrived = r; });
  const onResponse = (res: Response) => {
    if (!reply && res.url().includes('/organization-details') && res.ok()) {
      reply = res.json().catch(() => undefined);
      arrived();
    }
  };
  page.on('response', onResponse);
  const cancel = () => { page.off('response', onResponse); };
  const read = async () => {
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<'timeout'>((r) => { timer = setTimeout(() => r('timeout'), ORG_DETAILS_WAIT_MS); });
    const outcome = await Promise.race([seen, timedOut]);
    clearTimeout(timer);
    page.off('response', onResponse);
    if (outcome === 'timeout') { orgDetailsUnavailable = true; return undefined; }
    return reply;
  };
  return { read, cancel };
}

export function assertOrgBookingMode(trackingId: string, orgDetails: unknown): void {
  const config = getRiderConfig();
  const id = trackingId.toUpperCase();
  const expectFuture = expectedFutureBooking(id);
  if (expectFuture === undefined) return;

  const status = (orgDetails as { response?: { settings?: { future_booking?: { status?: unknown } } } } | undefined)
    ?.response?.settings?.future_booking?.status;
  if (typeof status !== 'boolean' || status === expectFuture) return;

  const want = expectFuture ? 'Future Booking ON (future-booking org)' : 'Future Booking OFF (ASAP-only org)';
  throw new Error(
    `ENVIRONMENT DRIFT on ${config.name}: org ${id} must have ${want}, but the rider API reports ` +
    `future_booking.status=${status}. The org's settings were changed; the tests are not at fault. ` +
    `Ask an admin to restore ${id}'s booking mode in the operator Settings, then re-run.`,
  );
}
