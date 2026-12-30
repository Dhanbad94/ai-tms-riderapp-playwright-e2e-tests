import type { Locator, Page, Request, Response } from '@playwright/test';

/**
 * Open a rider page and wait until `ready` is on screen, repeating the load
 * (up to 3 times) when an app script did not arrive.
 *
 * Staging sometimes answers 502 for a /_next/static file. The page then shows
 * its server-rendered text but React never starts, so it stays blank or
 * ignores every click (2026-12-30: HB_010 had no heading, and BK_003 could not
 * open the Cancel Ride dialog in 3 clicks). Loading again fixes it.
 * SelectLocationPage.goto and PickMePage do the same for their screens.
 */
export async function gotoHydrated(page: Page, url: string, ready: Locator, timeout: number): Promise<void> {
  const isChunk = (u: string) => u.includes('/_next/static/');
  const MAX_NAV_ATTEMPTS = 3;
  let lastError: unknown;
  for (let attempt = 0; attempt < MAX_NAV_ATTEMPTS; attempt++) {
    const failedChunks: string[] = [];
    const onResponse = (res: Response) => { if (isChunk(res.url()) && res.status() >= 400) failedChunks.push(`${res.status()} ${res.url()}`); };
    const onFailed = (req: Request) => { if (isChunk(req.url())) failedChunks.push(`failed ${req.url()}`); };
    page.on('response', onResponse);
    page.on('requestfailed', onFailed);
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      if (!failedChunks.length) await ready.waitFor({ state: 'visible', timeout });
      if (failedChunks.length) throw new Error(`App JS failed to load (page not hydrated): ${failedChunks.join(', ')}`);
      return;
    } catch (err) {
      lastError = err;
    } finally {
      page.off('response', onResponse);
      page.off('requestfailed', onFailed);
    }
  }
  throw lastError;
}
