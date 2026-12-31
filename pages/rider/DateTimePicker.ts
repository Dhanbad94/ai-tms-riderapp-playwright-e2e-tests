import { Page, Locator, expect } from '@playwright/test';
import { RIDER_TIMEOUTS } from '../../constants';
import { getRiderConfig } from '../../utils/rider-config';

/**
 * Page Object for the "Pick-up Date & Time" section (GuestForm), shown on the
 * location/map screen only when the org has Future Booking enabled
 * (future_booking.status === true). Absent entirely in ASAP-only mode — see
 * SelectLocationPage.verifyDateTimePickerAbsent()/verifyDateTimePickerPresent().
 *
 * Wraps two distinct pieces of app UI:
 *  - an MUI <DatePicker> (date field + calendar popper), restricted to
 *    org-available dates only (shouldDisableDate)
 *  - a custom scroll-wheel time picker (hour/minute/period columns) opened
 *    from a "Pick-up Time" field inside a modal dialog
 *
 * NOTE: locators here are grounded directly in the app source
 * (src/components/web/guestForm/guestForm.js and its customTimePicker
 * subcomponent) rather than a live-verified staging org, since no Future
 * Booking org is configured yet (see rider-config.ts PLACEHOLDER_ORG /
 * isOrgEnabled()). Re-verify against the real app once a trackingId is set,
 * the same way the ASAP page objects were refined against ODASAP.
 */
export class DateTimePicker {
  readonly page: Page;

  // Section heading + inline error banners (rendered above the card, plain
  // "errorMsg" class — not CSS-module scoped, so this is a literal match).
  readonly heading: Locator;
  readonly inlineErrorBanner: Locator;

  // Date field — MUI TextField, placeholder "Pick-up Date", readOnly (opens
  // the calendar on click rather than accepting typed input).
  readonly dateInput: Locator;
  readonly calendarPopper: Locator;

  // Time field — opens the time-selection modal on click.
  readonly timeInput: Locator;

  // Time modal
  readonly timeModalHeading: Locator;
  readonly timeModalCloseButton: Locator;
  readonly timeExpiredError: Locator;
  readonly hourColumn: Locator;
  readonly minuteColumn: Locator;
  readonly periodColumn: Locator;
  readonly seatsAvailableText: Locator;
  readonly setPickupTimeButton: Locator;

  // List/Grid view toggle — two buttons in the modal header. Post Oct-2026 the
  // DEFAULT view flipped to GRID (a flat grid of full-time chips, e.g. "9:00 AM");
  // the scroll-wheel hour/minute/period List columns still exist in the DOM but
  // are hidden until toggled to. The ACTIVE toggle carries `viewToggleBtnActive`
  // and shows the current view's text label; the inactive one is icon-only.
  // Switching views = clicking whichever button is NOT currently active, so the
  // switch helpers below are driven by the active class + content visibility
  // rather than a fixed button position (which the overhaul also changed).
  readonly viewToggleWrapper: Locator;
  readonly gridSlotChips: Locator;

  // Shared "Next" CTA at the bottom of the card (same element SelectLocationPage
  // .confirmButton targets — future booking renders it as "Next").
  readonly nextButton: Locator;

  constructor(page: Page) {
    this.page = page;

    this.heading = page.getByText('Pick-up Date & Time');
    this.inlineErrorBanner = page.locator('.errorMsg');

    this.dateInput = page.getByPlaceholder('Pick-up Date');
    // MUI X DatePicker renders the open calendar in a popper; day cells use the
    // library's own MuiPickersDay class (stable across app releases, same
    // pattern this repo already uses for `.rider-drop` / `#demo-simple-select`).
    this.calendarPopper = page.locator('.MuiPickersPopper-root, .MuiPickersLayout-root');

    this.timeInput = page.getByPlaceholder('Pick-up Time');

    // NOTE: the app renders the entire time-modal content twice in the DOM
    // (confirmed live on staging/ODFB — two identical sets of "Select Time"
    // heading, hour/minute/period columns, and the "Set Pick-up Time" button;
    // likely a duplicate-for-responsive/print render, not something QA should
    // "fix" in the app). Every page-level (non-column-scoped) locator here
    // uses .first() so interactions consistently target the first copy.
    this.timeModalHeading = page.getByText('Select Time', { exact: true }).first();
    this.timeModalCloseButton = page.getByRole('button', { name: 'close' }).first();
    // "Bookings are only available from…" / "Please select a time at least…"
    this.timeExpiredError = this.timeModalHeading
      .locator('..')
      .locator('..')
      .getByText(/Bookings are only available from|Please select a time at least/i)
      .first();
    this.hourColumn = page.locator('[class*="picker_column"]').nth(0);
    this.minuteColumn = page.locator('[class*="picker_column"]').nth(1);
    this.periodColumn = page.locator('[class*="picker_column"]').nth(2);
    this.seatsAvailableText = page.getByText(/seats available/i).first();
    this.setPickupTimeButton = page.getByRole('button', { name: 'Set Pick-up Time' }).first();

    // Scope the toggle to the first (of possibly duplicated) modal copies. The
    // active button carries `viewToggleBtnActive`; switchTo*View() clicks the
    // non-active one. Targeting by active state (not position) is resilient to
    // the Oct-2026 reorder that made button[0] the active "Grid View".
    this.viewToggleWrapper = page.locator('[class*="viewToggleWrapper"]').first();
    this.gridSlotChips = page.locator('[class*="gridSlotChip"]');

    // Anchored regex — an unanchored 'Next' also matches the calendar's own
    // "Next month" arrow button whenever the date popper happens to still be
    // in the DOM (confirmed live: a plain /Next/i caused a 2-element strict
    // -mode violation once the calendar had been opened earlier in a test).
    this.nextButton = page.getByRole('button', { name: /^(Confirm Location|Next)$/i });
  }

  /** Click the date field to open the MUI calendar popper. */
  async openDatePicker() {
    // Idempotent: callers (ensureBookableSlot, selectRandomDateAndTime) open the
    // picker once to read available days, then loop calling openDatePicker again
    // per candidate date. A second click on the date field toggles an
    // already-open popper CLOSED, after which selectDateByDay waits forever for a
    // day cell that is no longer visible. Skip the click when it's already open.
    // A popper that is mid-close (just after a day was picked) still shows for
    // ~a few hundred ms, so a single "is it open?" read can be a false positive
    // and the follow-up click can land mid-animation. Let it settle, then click
    // only when it is really closed; retry a few times.
    const dayCell = this.page.locator('.MuiPickersDay-root').first();
    for (let attempt = 0; attempt < 3; attempt++) {
      await this.page.waitForTimeout(400);
      if (await dayCell.isVisible().catch(() => false)) break;
      await this.dateInput.click();
      if (await dayCell.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true, () => false)) break;
    }
    await this.calendarPopper.first().waitFor({ state: 'visible', timeout: RIDER_TIMEOUTS.DATE_PICKER });
    // The popper container mounts a beat before its day cells render (and
    // before shouldDisableDate has applied enabled/disabled state to them) —
    // wait for at least one day cell before any caller reads/acts on them.
    await this.page.locator('.MuiPickersDay-root').first().waitFor({ state: 'visible', timeout: RIDER_TIMEOUTS.DATE_PICKER });
  }

  /**
   * Locate a day cell by its EXACT day-of-month number. `hasText` does
   * substring matching by default, so a plain string ("4") would also match
   * "14"/"24"/"34" — an anchored regex avoids picking the wrong (possibly
   * disabled/invisible) day.
   */
  private dayCellLocator(day: number | string): Locator {
    return this.page.locator('.MuiPickersDay-root', { hasText: new RegExp(`^${day}$`) }).first();
  }

  /**
   * Select a day in the open calendar by its visible day-of-month number
   * (e.g. "15"). Only enabled (org-available) days are clickable; disabled
   * days ignore the click per MUI's own disabled-day handling.
   */
  async selectDateByDay(day: number | string) {
    // The calendar can still be mid-re-render right after its cells first
    // become visible/enabled-state-settled (observed live: a day cell
    // detaches from the DOM between locating it and the click landing,
    // "element was detached from the DOM, retrying" followed by a timeout).
    // Same class of re-render race SelectLocationPage.openStopListAndSelect()
    // already retries for the stop list — re-query the cell fresh each
    // attempt rather than reusing a single possibly-stale locator resolution.
    const MAX_ATTEMPTS = 3;
    let lastError: unknown;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      try {
        const dayCell = this.dayCellLocator(day);
        await dayCell.waitFor({ state: 'visible', timeout: RIDER_TIMEOUTS.DATE_PICKER });
        // MUI's day-row container (.MuiDayCalendar-weekContainer) intercepts the
        // pointer event before it reaches the day button (same class of MUI
        // overlay quirk already worked around for the riders <Select> and the
        // stop-list heading elsewhere in this repo — see SelectLocationPage).
        await dayCell.click({ force: true, timeout: RIDER_TIMEOUTS.DATE_PICKER });
        return;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }

  /**
   * Whether the given day-of-month is disabled (not an org-available date).
   * MUI marks disabled days with a real `disabled` attribute/property (+ a
   * `Mui-disabled` class) — NOT `aria-disabled` (confirmed live on staging:
   * every day cell, enabled or not, has `aria-disabled=null`; only `.disabled`
   * distinguishes them). Uses Playwright's isDisabled(), which reads the
   * actual disabled state rather than an ARIA attribute that isn't set here.
   */
  async isDateDisabled(day: number | string): Promise<boolean> {
    return await this.dayCellLocator(day).isDisabled();
  }

  /**
   * Day-of-month numbers for every currently selectable (org-available) date.
   * Blank filler cells (the empty spacers MUI renders before the 1st of the
   * month) are `.MuiPickersDay-root` without `.Mui-disabled` but have empty
   * text — filter them out so callers never receive a "" day number.
   */
  async getEnabledDayNumbers(): Promise<string[]> {
    const cells = this.page.locator('.MuiPickersDay-root:not(.Mui-disabled)');
    return (await cells.allTextContents()).map(t => t.trim()).filter(Boolean);
  }

  /**
   * Same as getEnabledDayNumbers(), but waits for the calendar to settle first.
   * MUI mounts the day cells before the org's /dates availability is applied
   * (shouldDisableDate): during that gap every real cell transiently looks
   * enabled and blank filler cells report "". The app auto-selects an available
   * date only once availability has been applied, so waiting for the selected
   * cell is a reliable "calendar settled" signal before trusting the enabled
   * set. Throws if none are enabled once the poll window elapses.
   */
  async waitForEnabledDayNumbers(): Promise<string[]> {
    await this.page.locator('.MuiPickersDay-root.Mui-selected').first()
      .waitFor({ state: 'visible', timeout: RIDER_TIMEOUTS.DATE_PICKER }).catch(() => {});
    await expect.poll(() => this.getEnabledDayNumbers(), { timeout: RIDER_TIMEOUTS.DATE_PICKER })
      .not.toHaveLength(0);
    return await this.getEnabledDayNumbers();
  }

  /**
   * Open the calendar and pick a random org-available date. Used both to
   * exercise date randomization directly, and as the fallback inside
   * ensureBookableSlot() when the currently-selected date has run out of
   * remaining seats. Returns the day-of-month picked, for assertions.
   */
  async selectRandomAvailableDate(): Promise<string> {
    await this.openDatePicker();
    const enabledDays = await this.waitForEnabledDayNumbers();
    const day = enabledDays[Math.floor(Math.random() * enabledDays.length)]!;
    await this.selectDateByDay(day);
    return day;
  }

  /** MUI calendar header label of the month in view, e.g. "December 2026". */
  private async visibleMonthLabel(): Promise<string> {
    return ((await this.page.locator('.MuiPickersCalendarHeader-label').first().textContent().catch(() => '')) ?? '').trim();
  }

  /** "<month label> <day>" of the calendar's currently-selected date ('' if none in view). Calendar must be open. */
  private async selectedDateKey(): Promise<string> {
    const day = ((await this.page.locator('.MuiPickersDay-root.Mui-selected').first().textContent({ timeout: 2_000 }).catch(() => '')) ?? '').trim();
    return day ? `${await this.visibleMonthLabel()} ${day}` : '';
  }

  /**
   * Move the open calendar to the next month. Returns false when the arrow is
   * missing/disabled (the org's availability window ends this month).
   */
  async goToNextMonth(): Promise<boolean> {
    const next = this.page.getByRole('button', { name: /^Next month$/i }).first();
    if (!(await next.isVisible().catch(() => false)) || (await next.isDisabled().catch(() => true))) return false;
    const before = await this.visibleMonthLabel();
    await next.click();
    await expect.poll(() => this.visibleMonthLabel(), { timeout: RIDER_TIMEOUTS.DATE_PICKER }).not.toBe(before);
    await this.page.locator('.MuiPickersDay-root').first().waitFor({ state: 'visible', timeout: RIDER_TIMEOUTS.DATE_PICKER });
    return true;
  }

  /**
   * Open the calendar and list org-available dates not in `tried` (keys are
   * "<month label> <day>"). When the visible month has none left, moves to the
   * NEXT month and looks there — the org's window (e.g. today + 10 days) often
   * spans a month boundary, and on the last day(s) of a month the opening view
   * holds only today. Without this hop every date search on e.g. Nov 30 saw
   * "1 candidate date" and failed once today's slots were over (prod run
   * 46502660193, 30 Future Booking failures).
   */
  private async availableDateCandidates(tried: Set<string>): Promise<{ key: string; day: string }[]> {
    await this.openDatePicker();
    for (let hop = 0; hop < 2; hop++) {
      const days = hop === 0
        ? await this.waitForEnabledDayNumbers().catch(() => [] as string[])
        : await expect.poll(() => this.getEnabledDayNumbers(), { timeout: RIDER_TIMEOUTS.DATE_PICKER })
            .not.toHaveLength(0).then(() => this.getEnabledDayNumbers(), () => [] as string[]);
      const month = await this.visibleMonthLabel();
      const left = days.map((day) => ({ key: `${month} ${day}`, day })).filter((c) => !tried.has(c.key));
      if (left.length) return left;
      if (!(await this.goToNextMonth())) break;
    }
    return [];
  }

  /**
   * Select an org-available date OTHER than the currently-selected one (next
   * month included). Returns the day-of-month picked, or null when the org has
   * no other available date at all.
   */
  async selectDifferentAvailableDate(): Promise<string | null> {
    await this.openDatePicker();
    const current = await this.selectedDateKey();
    const candidates = await this.availableDateCandidates(new Set(current ? [current] : []));
    const pick = candidates[0];
    if (!pick) return null;
    await this.selectDateByDay(pick.day);
    return pick.day;
  }

  /** Current value shown in the date field — literal "Today" when today is selected. */
  async getSelectedDateText(): Promise<string> {
    return (await this.dateInput.inputValue().catch(async () => (await this.dateInput.textContent()) ?? '')) ?? '';
  }

  /**
   * Whether the selected date is one staging refuses to book: on the last day
   * of a month its server answers "Booking capacity has changed" or "Invalid
   * time slot" for slots its own /slots lists as free (2026-11-30 and
   * 2026-12-31; other dates are accepted). Tests that only need some ride use
   * another day instead. Always false on the other environments.
   */
  private async isRefusedMonthEnd(): Promise<boolean> {
    if (getRiderConfig().name !== 'staging') return false;
    // "31 Dec, 2026", or the literal "Today" (the browser runs in the org's timezone).
    const text = await this.getSelectedDateText();
    return this.page.evaluate((shown) => {
      const date = /^today$/i.test(shown.trim()) ? new Date() : new Date(shown.replace(',', ''));
      return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getDate() === 1;
    }, text);
  }

  /** Pick a day in the open calendar and wait for that day's /slots answer (the previous day's slots stay enabled until then). */
  private async selectDateAndAwaitSlots(day: string) {
    const slots = this.page.waitForResponse((res) => /\/slots\//.test(res.url()), { timeout: RIDER_TIMEOUTS.SLOTS_LOAD }).catch(() => null);
    await this.selectDateByDay(day);
    await slots;
  }

  /** Click the Pick-up Time field to open the time-selection modal. */
  async openTimeModal() {
    await this.timeInput.click();
    await expect(this.timeModalHeading).toBeVisible({ timeout: RIDER_TIMEOUTS.FORM_LOAD });
  }

  async closeTimeModal() {
    await this.timeModalCloseButton.click();
  }

  /** Whether the Pick-up Time field is disabled (no slots for the selected date). */
  async isTimeInputDisabled(): Promise<boolean> {
    return await this.timeInput.isDisabled();
  }

  /** Click a specific hour/minute/period value inside the open time modal. */
  async selectHour(hour: string) {
    await this.hourColumn.locator('[class*="picker_item"]', { hasText: hour }).first().click();
  }

  async selectMinute(minute: string) {
    await this.minuteColumn.locator('[class*="picker_item"]', { hasText: minute }).first().click();
  }

  async selectPeriod(period: 'AM' | 'PM') {
    await this.periodColumn.locator('[class*="picker_item"]', { hasText: period }).first().click();
  }

  /** Pick an hour/minute/period triple in one call. */
  async selectTime({ hour, minute, period }: { hour: string; minute: string; period: 'AM' | 'PM' }) {
    await this.selectHour(hour);
    await this.selectMinute(minute);
    await this.selectPeriod(period);
  }

  /** Confirm the selected time — closes the modal and enables the "Next" CTA. */
  async clickSetPickupTime() {
    await this.setPickupTimeButton.click();
  }

  /** Click whichever view-toggle button is not currently active, flipping the view. */
  private async clickInactiveViewToggle() {
    await this.viewToggleWrapper
      .locator('button:not([class*="viewToggleBtnActive"])')
      .first()
      .click();
  }

  /**
   * Ensure the scroll-wheel "List View" (hour/minute/period columns) is showing.
   * Idempotent: a no-op when the columns are already visible. Post Oct-2026 List
   * is NO LONGER the default (Grid is), so reaching it requires a toggle.
   */
  async switchToListView() {
    const listItem = this.hourColumn.locator('[class*="picker_item"]').first();
    if (await listItem.isVisible().catch(() => false)) return;
    await this.clickInactiveViewToggle();
    await expect(listItem).toBeVisible({ timeout: RIDER_TIMEOUTS.MUI_DROPDOWN * 4 });
  }

  /**
   * Ensure "Grid View" — the flat grid of full-time chips (e.g. "9:00 AM"), the
   * Oct-2026 DEFAULT — is showing. Idempotent: a no-op when the chips are already
   * visible, so callers that open the modal (grid-default) don't toggle it away.
   */
  async switchToGridView() {
    if (await this.gridSlotChips.first().isVisible().catch(() => false)) return;
    await this.clickInactiveViewToggle();
    await expect(this.gridSlotChips.first()).toBeVisible({ timeout: RIDER_TIMEOUTS.MUI_DROPDOWN * 4 });
  }

  /** All time labels ("9:00 AM", …) offered in the currently-open Grid View. */
  async getGridSlotLabels(): Promise<string[]> {
    return await this.gridSlotChips.allTextContents();
  }

  /**
   * A Grid View slot that will still be accepted when confirmed. On TODAY the
   * slots API keeps listing the earliest slot right up to the 30-minute lead
   * time, so confirming it a few seconds later can be refused with "Please
   * select a time at least 30 minutes from now." and the modal stays open
   * (preprod 2026-12-09: 6:15 PM still listed at 5:45 PM). Slots are 15
   * minutes apart, so the second one has that much margin; the first is used
   * only when it is the only slot offered.
   */
  async getConfirmableGridSlotLabel(): Promise<string> {
    const labels = await this.getGridSlotLabels();
    const label = labels[1] ?? labels[0];
    if (!label) throw new Error('Grid View reported no time-slot chips.');
    return label;
  }

  /** Select a slot in Grid View by its exact visible time label (e.g. "9:00 AM"). */
  async selectGridSlot(label: string) {
    await this.gridSlotChips.filter({ hasText: new RegExp(`^${label}$`) }).first().click();
  }

  /** Whether the given Grid View chip is currently selected (visual "chip selected" state). */
  async isGridSlotSelected(label: string): Promise<boolean> {
    const chip = this.gridSlotChips.filter({ hasText: new RegExp(`^${label}$`) }).first();
    const classes = await chip.getAttribute('class').catch(() => '');
    return (classes ?? '').includes('Selected');
  }

  /**
   * Exercise both time-picker views end-to-end: open the modal (defaults to
   * List View), switch to Grid View and pick a random slot from it, confirm,
   * then reopen and switch back to List View to leave it in its default state.
   * Returns the grid label that was picked.
   */
  async pickRandomSlotViaGridView(maxAttempts = 4): Promise<string> {
    await this.openTimeModal();
    await this.switchToGridView();
    const labels = await this.getGridSlotLabels();
    if (labels.length === 0) throw new Error('Grid View reported no time-slot chips.');

    // A slot chip is a valid combination, but if the picked date is TODAY a
    // chip can still be rejected at confirm time if it's fallen inside the
    // minimum lead-time window between being listed and being confirmed
    // (slotsTimeExpired() in the app) — a genuine, if infrequent, real-time
    // race rather than a locator bug. Retry with a different chip if so.
    const remaining = [...labels].sort(() => Math.random() - 0.5).slice(0, maxAttempts);
    for (const label of remaining) {
      await this.selectGridSlot(label);
      await this.clickSetPickupTime();
      const confirmed = await this.timeInput.inputValue().catch(() => '');
      if (confirmed === label) return label;
      // Rejected — the modal stays open with a lead-time error; try the next chip.
      const stillOpen = await this.timeModalHeading.isVisible().catch(() => false);
      if (!stillOpen) await this.openTimeModal();
      await this.switchToGridView();
    }
    throw new Error(`Could not confirm any of ${remaining.length} randomly-tried Grid View slots (all rejected, likely lead-time expiry).`);
  }

  /** Full happy-path: open the modal, pick a time, confirm it. */
  async pickTime(time: { hour: string; minute: string; period: 'AM' | 'PM' }) {
    await this.openTimeModal();
    await this.selectTime(time);
    await this.clickSetPickupTime();
  }

  /**
   * Ensure the Pick-up Time field is fillable before proceeding. The date
   * guestForm.js auto-selects on load (today, if available) can run out of
   * remaining seats over the course of a test session — confirmed live: every
   * ride this suite creates consumes one seat from its slot, and once a
   * whole day is exhausted the Pick-up Time input is left `disabled` with no
   * slots to pick. Tries a handful of other available dates (shuffled) when
   * that happens, since under heavy test-session load more than one nearby
   * date can be sold out — not just today.
   */
  async ensureBookableSlot(maxAttempts = 5) {
    // RACE GUARD: the time input mounts disabled and only enables once the
    // auto-selected date's /slots response lands. Checking isTimeInputDisabled()
    // synchronously (as this used to) can read the still-loading input as sold
    // out — or, worse, as bookable before slots arrive. Wait for it to settle
    // into the enabled state first; only fall through to date-hopping when it
    // stays disabled for the whole slots-load window (genuinely sold out).
    try {
      await expect(this.timeInput).toBeEnabled({ timeout: RIDER_TIMEOUTS.SLOTS_LOAD });
      if (!(await this.isRefusedMonthEnd())) return;
    } catch {
      // Auto-selected date has no bookable slots — hop to another date below.
    }

    // The auto-selected date is sold out, past its last slot or refused by staging: never retry it.
    await this.openDatePicker();
    const current = await this.selectedDateKey();
    const tried = new Set<string>(current ? [current] : []);
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const candidates = await this.availableDateCandidates(tried);
      if (candidates.length === 0) break;
      const pick = candidates[Math.floor(Math.random() * candidates.length)]!;
      tried.add(pick.key);
      await this.selectDateAndAwaitSlots(pick.day);
      try {
        await expect(this.timeInput).toBeEnabled({ timeout: RIDER_TIMEOUTS.SLOTS_LOAD });
        if (await this.isRefusedMonthEnd()) continue;
        return;
      } catch {
        // This date is also sold out — loop tries the next candidate.
      }
    }
    throw new Error(`No bookable slot found after trying ${[...tried].join(', ') || 'no'} (all sold out or errored).`);
  }

  /**
   * Accept whichever slot is pre-selected when the modal opens. guestForm.js
   * seeds pickerValue from the first slot returned by /slots on fetch
   * (fetchTimeSlots: `setPickerValue({hour: firstSlot.hour, ...})`), so simply
   * confirming without changing the columns books the earliest available slot
   * for the currently-selected date. The building block every future-booking
   * spec that needs to reach the guest form uses to get past the date/time step.
   */
  async acceptDefaultSlot() {
    await this.ensureBookableSlot();
    await this.openTimeModal();
    await this.clickSetPickupTime();
    // RACE GUARD: the modal's default pickerValue is seeded asynchronously from
    // the /slots response; if the modal is confirmed before that lands (or the
    // seeded first slot has just crossed the minimum lead-time), no time
    // commits, the Pick-up Time field stays empty and the "Next" CTA never
    // enables — leaving the guest form unreachable. Confirm a time actually
    // took; if not, explicitly pick a valid grid slot (which self-verifies and
    // retries across chips) on the already-bookable date.
    if ((await this.timeInput.inputValue().catch(() => '')) === '') {
      if (await this.timeModalHeading.isVisible().catch(() => false)) {
        await this.closeTimeModal();
      }
      await this.pickRandomSlotViaGridView();
    }
  }

  /**
   * Pick a random org-available date, then a random VALID time slot on that
   * date (via Grid View, whose chips are one-per-slot, so no combination can
   * be invalid), and confirm it. Returns what was picked so callers can
   * assert against it downstream.
   *
   * Retries across a handful of shuffled candidate dates (same reasoning as
   * ensureBookableSlot()) since a randomly-picked date can turn out to be
   * fully booked under heavy test-session load.
   *
   * IMPORTANT: does NOT pick hour/minute/period independently from the
   * scroll-wheel List View columns — confirmed live that this can silently
   * fail. The minute column is filtered per selected hour (filteredMinutes()
   * in guestForm.js), so an hour and a minute chosen independently of each
   * other can land on a combination no real slot has; handleSetPickUpTime()
   * then just sets a validation error and leaves Pick-up Time empty, with no
   * thrown exception to catch. Grid View sidesteps this entirely since each
   * chip already IS a real, selectable slot.
   */
  async selectRandomDateAndTime(maxAttempts = 5): Promise<{ day: string; label: string }> {
    const tried = new Set<string>();
    let day: string | undefined;
    for (let attempt = 0; attempt < maxAttempts && !day; attempt++) {
      const candidates = await this.availableDateCandidates(tried);
      if (candidates.length === 0) break;
      const pick = candidates[Math.floor(Math.random() * candidates.length)]!;
      tried.add(pick.key);
      await this.selectDateAndAwaitSlots(pick.day);
      try {
        await expect(this.timeInput).toBeEnabled({ timeout: RIDER_TIMEOUTS.SLOTS_LOAD });
        if (!(await this.isRefusedMonthEnd())) day = pick.day;
      } catch {
        // Sold out — try the next candidate date.
      }
    }
    if (!day) throw new Error(`No bookable date found after trying ${[...tried].join(', ') || 'no'} (all sold out or errored).`);

    const label = await this.pickRandomSlotViaGridView();
    return { day, label };
  }

  /** Text of the in-modal lead-time/earliest-slot validation error, if shown. */
  async getTimeExpiredErrorText(): Promise<string | null> {
    if (!(await this.timeExpiredError.isVisible().catch(() => false))) return null;
    return (await this.timeExpiredError.textContent())?.trim() ?? null;
  }

  /** Text of the section-level inline error banner (no dates/slots available, etc.), if shown. */
  async getInlineErrorText(): Promise<string | null> {
    if (!(await this.inlineErrorBanner.first().isVisible().catch(() => false))) return null;
    return (await this.inlineErrorBanner.first().textContent())?.trim() ?? null;
  }
}
