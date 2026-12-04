import { Page, Locator, expect } from '@playwright/test';
import { RIDER_TIMEOUTS } from '../../constants';

/**
 * Page Object for the bookings list (/bookings) as reached through the
 * "Have a booking?" Flight lookup (Rider-Web src/components/web/myTrip/myTrip.js,
 * the `flightAuthBypass` branch).
 *
 * What the flight lookup gives the rider (live-verified on staging 2026-12-04):
 *  - no login: localStorage 'auth' stays empty; the found booking is kept in
 *    localStorage 'flight_booking_data', so a reload keeps the list, while a
 *    fresh browser opening /bookings is sent to /sign-in;
 *  - a header "Flight: <number>" with a Back button (router.back() + reload)
 *    and a search button that opens a "Search bookings" box filtering the
 *    cards by guest name, with a "Cancel" button (aria-label "clear");
 *  - one card per booking: guest name, date/time, org name and "CODE: <org>",
 *    pickup and dropoff stops, and a "View Details" link (or "View Tracking"
 *    while the ride is in progress) to /j/<rideCode>/s;
 *  - "Can't find your booking" when the search matches nothing.
 */
export class MyBookingsPage {
  readonly page: Page;

  readonly flightHeading: Locator;
  readonly backButton: Locator;
  readonly searchButton: Locator;
  readonly searchInput: Locator;
  readonly searchCancelButton: Locator;
  /** One per booking card. */
  readonly viewBookingLinks: Locator;
  readonly notFoundHeading: Locator;

  constructor(page: Page) {
    this.page = page;
    this.flightHeading = page.getByRole('heading', { name: /^flight:/i });
    this.backButton = page.getByRole('button', { name: 'Back', exact: true });
    this.searchButton = page.getByRole('button', { name: 'search', exact: true });
    this.searchInput = page.getByPlaceholder('Search bookings');
    this.searchCancelButton = page.getByRole('button', { name: 'clear', exact: true });
    this.viewBookingLinks = page.getByRole('link', { name: /^view (details|tracking)$/i });
    this.notFoundHeading = page.getByRole('heading', { name: /can.t find your booking/i });
  }

  /** Wait until the list has finished loading (header and at least one card). */
  async waitForList() {
    await expect(this.page).toHaveURL(/\/bookings$/, { timeout: RIDER_TIMEOUTS.CONFIRMATION });
    await expect(this.flightHeading).toBeVisible({ timeout: RIDER_TIMEOUTS.CONFIRMATION });
    await expect(this.viewBookingLinks.first()).toBeVisible();
  }

  /** The View Details / View Tracking link of the card for this ride. */
  linkForRide(rideCode: string): Locator {
    return this.page.locator(`a[href="/j/${rideCode}/s"]`);
  }

  /** Open the search box and type a guest-name query. */
  async search(query: string) {
    await this.searchButton.click();
    await expect(this.searchInput).toBeFocused();
    await this.searchInput.fill(query);
  }

  /** Close the search box, which also clears the query. */
  async cancelSearch() {
    await this.searchCancelButton.click();
  }
}
