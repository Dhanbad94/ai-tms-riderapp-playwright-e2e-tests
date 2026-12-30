import { Page, Locator, Response, Request, expect } from '@playwright/test';
import { getRiderConfig } from '../../utils/rider-config';
import { RIDER_PATHS, RIDER_TIMEOUTS } from '../../constants';

/**
 * Page Object for Fixed Route Pick Me on the rider web app: the Request Pickup
 * button on an on-demand stop, the request form, the live status sheet and the
 * ride-ended screen a request finishes on.
 *
 * Source: Rider-Web staging-ecs src/components/web/FR/PickMe/PickMeModal.js
 * (form + status sheet), FR/FrRoute/FrRoute.js (button, availability, ?r=
 * restore, ended screen) and web/map/rideCompleted/rideCompleted.js.
 *
 * Locators use roles, labels and visible text where the app exposes them.
 * The status sheet and the error line have no role or test id, so they are
 * found by their CSS-module class prefix (e.g. "PickMeModal_statusTitle"),
 * which survives the build's hash suffix. A data-testid on those would be
 * sturdier (raised as a suggestion).
 */
export class PickMePage {
  readonly page: Page;

  // --- route page ---
  /** Every Request Pickup button on the page (aria-label "Request a pickup at <stop>"). */
  readonly requestButtons: Locator;
  /** The first-visit tour popup ("View or Change Route"). */
  readonly coachmark: Locator;

  // --- form ---
  readonly ridersSelect: Locator;
  readonly nameInput: Locator;
  readonly phoneInput: Locator;
  /** The phone field's country part ("+91 ⌄"). */
  readonly phoneDialCode: Locator;
  readonly notNowButton: Locator;
  readonly requestRideButton: Locator;
  readonly formError: Locator;

  // --- status sheet ---
  readonly sheet: Locator;
  readonly statusTitle: Locator;
  readonly statusMessage: Locator;
  readonly tripTitle: Locator;
  readonly tripDescription: Locator;
  readonly timeBox: Locator;
  readonly stopBand: Locator;
  readonly shuttleRow: Locator;
  readonly detailRows: Locator;
  readonly callOperatorLink: Locator;
  readonly cancelRideButton: Locator;
  readonly onboardedMark: Locator;
  /** "Did you get on the shuttle?": the shuttle left the rider's stop with them unmarked. */
  readonly askTitle: Locator;
  readonly askRequestAgain: Locator;
  readonly askYes: Locator;
  readonly viewRouteButton: Locator;
  readonly stopsInfoIcon: Locator;
  readonly stopsTooltip: Locator;

  // --- ride-ended screen ---
  readonly endScreen: Locator;
  readonly endTitle: Locator;
  readonly endRequestAgain: Locator;
  readonly endCloseButton: Locator;

  /** The map's PICK-UP label on the requested stop (drawn only on the request's own route). */
  readonly pickupLabel: Locator;

  /** The app's dark bottom toast (react-toastify). */
  readonly toast: Locator;

  constructor(page: Page) {
    this.page = page;

    this.requestButtons = page.getByRole('button', { name: /^request a pickup at /i });
    this.coachmark = page.getByRole('dialog').filter({ hasText: 'View or Change Route' });


    // MUI Select: its only accessible name is a zero-width space, so it is
    // found by the id PickMeModal gives it.
    this.ridersSelect = page.locator('#pickme-rider-select-value');
    this.nameInput = page.getByPlaceholder('Name *');
    this.phoneInput = page.getByPlaceholder('Phone number *');
    this.phoneDialCode = page.locator('[class*="countryDropdown_dropdown"]').first();
    this.notNowButton = page.getByRole('button', { name: 'NOT NOW', exact: true });
    this.requestRideButton = page.getByRole('button', { name: /^(REQUEST RIDE|REQUESTING\.\.\.)$/ });
    this.formError = page.locator('[class*="PickMeModal_errorMsg__"]');

    this.sheet = page.locator('[class*="PickMeModal_statusBox__"]');
    this.statusTitle = this.sheet.locator('[class*="PickMeModal_statusTitle__"]');
    this.statusMessage = this.sheet.locator('[class*="PickMeModal_statusMessage__"]');
    this.tripTitle = this.sheet.locator('[class*="PickMeModal_tripHeaderInfo__"] h3');
    this.tripDescription = this.sheet.locator('[class*="PickMeModal_tripDescription__"] > p').first();
    this.timeBox = this.sheet.locator('[class*="PickMeModal_totalTime__"]');
    this.stopBand = this.sheet.locator('[class*="PickMeModal_stopBand__"], [class*="PickMeModal_onboardStops__"]').first();
    this.shuttleRow = this.sheet.locator('[class*="PickMeModal_shuttleRow__"]').first();
    this.detailRows = this.sheet.locator('[class*="PickMeModal_detailsSection__"] p');
    this.callOperatorLink = this.sheet.getByRole('link', { name: 'Call Operator' });
    this.cancelRideButton = this.sheet.getByRole('button', { name: 'Cancel Ride' });
    this.onboardedMark = this.sheet.getByText('Onboarded', { exact: true });
    this.askTitle = this.statusTitle.filter({ hasText: 'Did you get on the shuttle?' });
    this.askRequestAgain = this.sheet.getByRole('button', { name: 'REQUEST AGAIN', exact: true });
    this.askYes = this.sheet.getByRole('button', { name: 'YES', exact: true });
    this.viewRouteButton = page.getByRole('button', { name: 'View Route' });
    this.stopsInfoIcon = this.sheet.getByRole('img', { name: 'info' });
    this.stopsTooltip = this.sheet.locator('[class*="PickMeModal_tooltipText__"]');

    this.endScreen = page.locator('[class*="_pickMeEndScreen__"]');
    this.endTitle = this.endScreen.locator('h3').first();
    this.endRequestAgain = this.endScreen.getByText('Request Again', { exact: true }).last();
    this.endCloseButton = this.endScreen.getByRole('button', { name: 'Close' });

    this.toast = page.locator('.Toastify__toast');
    this.pickupLabel = page.getByText('PICK-UP', { exact: true });
  }

  /**
   * Open one Fixed Route. Pass `stop` to select a stop, `r` for a request
   * link (?r=<owner key>), `legacyPickme` for the older ?pickme= link.
   */
  async goto(routeCode: string, opts: { stop?: number; r?: string; legacyPickme?: string } = {}) {
    const params = new URLSearchParams();
    if (opts.stop != null) params.set('stop', String(opts.stop));
    if (opts.r) params.set('r', opts.r);
    if (opts.legacyPickme) params.set('pickme', opts.legacyPickme);
    const query = params.toString();
    await this.gotoAndWaitForStops(`${getRiderConfig().urls.ride}${RIDER_PATHS.FR_ROUTE(routeCode)}${query ? `?${query}` : ''}`);
  }

  /** Open the org's All Routes view (/a/<org>). */
  async gotoAllRoutes(orgId: string) {
    await this.gotoAndWaitForStops(getRiderConfig().urls.ride + RIDER_PATHS.WELCOME(orgId));
  }

  /**
   * Navigate and wait until a stop card (or the Pick Me sheet) is on screen, retrying the whole
   * load. Same reason as SelectLocationPage.goto: under parallel load staging
   * sometimes stalls the first render, or answers 502 for a /_next/static
   * chunk, which leaves a page that never hydrates (seen here 2026-12-04 as a
   * blank map with an empty sheet).
   */
  private async gotoAndWaitForStops(url: string) {
    const isChunk = (u: string) => u.includes('/_next/static/');
    const MAX_NAV_ATTEMPTS = 3;
    let lastError: unknown;
    for (let attempt = 0; attempt < MAX_NAV_ATTEMPTS; attempt++) {
      const failedChunks: string[] = [];
      const onResponse = (res: Response) => { if (isChunk(res.url()) && res.status() >= 400) failedChunks.push(`${res.status()} ${res.url()}`); };
      const onFailed = (req: Request) => { if (isChunk(req.url())) failedChunks.push(`failed ${req.url()}`); };
      this.page.on('response', onResponse);
      this.page.on('requestfailed', onFailed);
      try {
        await this.page.goto(url, { waitUntil: 'domcontentloaded' });
        // A stop card, or (opened from a request link) the Pick Me sheet or
        // ended screen, which take the stop card's place.
        await this.page.getByRole('heading', { level: 2 }).or(this.sheet).or(this.endScreen).first()
          .waitFor({ state: 'visible', timeout: RIDER_TIMEOUTS.FR_ROUTE_LOAD });
        if (failedChunks.length) throw new Error(`App JS failed to load (page not hydrated): ${failedChunks.join(', ')}`);
        return;
      } catch (err) {
        lastError = err;
      } finally {
        this.page.off('response', onResponse);
        this.page.off('requestfailed', onFailed);
      }
    }
    throw lastError;
  }

  /**
   * The stop card's heading. In the phone view the route page shows one stop
   * card at a time (a swiper); ?stop=<id> opens a route on that stop.
   */
  stopHeading(stopName: string): Locator {
    return this.page.getByRole('heading', { level: 2, name: stopName, exact: true });
  }

  /**
   * Name of the stop card at rest in view ('' while the carousel is moving).
   * The swiper keeps only the current card in the DOM; mid-slide that card is
   * still travelling, so only a heading near the resting left edge counts.
   */
  async stopInView(): Promise<string> {
    for (const heading of await this.page.getByRole('heading', { level: 2 }).all()) {
      const box = await heading.boundingBox();
      if (box && box.x >= PickMePage.CARD_LEFT - 4 && box.x <= PickMePage.CARD_LEFT_MAX) return (await heading.innerText()).trim();
    }
    return '';
  }

  /**
   * Where a resting stop card's heading starts (px), measured on Pixel 7: 39
   * for a stop on one route. In All Routes a stop shared by several routes has
   * one route pin per route before its name (62 with two pins, seen 2026-12-23),
   * so accept up to CARD_LEFT_MAX. Cards the carousel has moved aside start
   * off-screen (beyond the viewport width or below 0).
   */
  private static CARD_LEFT = 39;
  private static CARD_LEFT_MAX = 120;

  /**
   * Bring `stopName`'s card into view through the carousel's "Go to slide N"
   * dots (for views that ignore ?stop=, such as All Routes and View Route).
   * The dots rather than a drag: a mouse swipe was dropped now and then.
   */
  async showStopCard(stopName: string) {
    await expect.poll(() => this.stopInView(), { timeout: RIDER_TIMEOUTS.FR_ROUTE_LOAD }).not.toBe('');
    // The carousel shows a moving window of dots (5 on a route, 3 in All
    // Routes) and reveals the next ones as it advances, so step through them
    // by number rather than counting them first.
    for (let i = 1; i <= 50 && (await this.stopInView()) !== stopName; i++) {
      if (await this.page.locator(`[aria-label="Go to slide ${i}"]`).count() === 0) break;
      const before = await this.stopInView();
      await this.page.getByRole('button', { name: `Go to slide ${i}`, exact: true }).click();
      // settled on another card (or, when dot i was the current slide, unchanged)
      await expect.poll(async () => {
        const now = await this.stopInView();
        return now !== '' && now !== before;
      }, { timeout: 3_000 }).toBe(true).catch(() => undefined);
      await expect.poll(() => this.stopInView()).not.toBe('');
    }
    await expect.poll(() => this.stopInView()).toBe(stopName);
  }

  /** The "This is an On-Demand stop" note on that stop's card (other cards stay in the DOM). */
  onDemandNoteFor(stopName: string): Locator {
    return this.page.getByRole('main').filter({ has: this.stopHeading(stopName) })
      .getByText('This is an On-Demand stop. Shuttle will arrive only on ride request.');
  }

  requestButtonFor(stopName: string): Locator {
    return this.page.getByRole('button', { name: `Request a pickup at ${stopName}`, exact: true });
  }

  /** Tap Request Pickup on a stop and wait for the form. */
  async openForm(stopName: string) {
    await expect(this.requestButtonFor(stopName)).toBeVisible({ timeout: RIDER_TIMEOUTS.FR_ROUTE_LOAD });
    await this.requestButtonFor(stopName).click();
    await expect(this.requestRideButton).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
  }

  async selectRiders(count: number) {
    await this.ridersSelect.click();
    await this.page.getByRole('option', { name: `${count} Rider${count > 1 ? 's' : ''}`, exact: true }).click();
  }

  /** Fill the form. Omitted fields are left as they are. */
  async fillForm(opts: { riders?: number; name?: string; phone?: string }) {
    if (opts.riders != null) await this.selectRiders(opts.riders);
    if (opts.name != null) await this.nameInput.fill(opts.name);
    if (opts.phone != null) await this.phoneInput.fill(opts.phone);
  }

  async submit() {
    await this.requestRideButton.click();
  }

  /** The text of each option in the Riders menu (closes the menu again). */
  async getRiderOptions(): Promise<string[]> {
    await this.ridersSelect.click();
    const options = this.page.getByRole('option');
    await expect(options.first()).toBeVisible();
    const texts = (await options.allInnerTexts()).map((t) => t.trim());
    await this.page.keyboard.press('Escape');
    return texts;
  }

  /**
   * The sheet's title while it looks for a driver: "Request Submitted" for the
   * first 30 s, then "Finding Driver". For checks that are not about timing
   * (a slow staging load can use up the first 30 s).
   */
  get searchingHeading(): Locator {
    return this.sheetHeading(/^(Request Submitted|Finding Driver)$/);
  }

  /** The visible title of the status sheet, whichever header layout is showing. */
  sheetHeading(name: string | RegExp): Locator {
    return this.sheet.getByRole('heading', { name });
  }
}
