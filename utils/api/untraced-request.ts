/**
 * The slice of Playwright's APIRequestContext that the driver API clients use
 * (get / post with headers, data and timeout → status(), ok(), json(), text()),
 * sent over Node's fetch instead.
 *
 * Why: Playwright records every request's headers in the trace (kept for failed
 * tests and uploaded with playwright-report/) and in the "Call log" of a failed
 * request's error. For the Driver API that is the gateway's Basic credentials
 * (preprod and production included) and the drivers' tokens, which would end up
 * in CI artifacts of a public repo. fetch is not traced, and the errors thrown
 * here name the call but never its headers.
 */

export interface UntracedResponse {
  status(): number;
  ok(): boolean;
  /** `any`, like Playwright's APIResponse.json(), so callers keep their own typing. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  json(): Promise<any>;
  text(): Promise<string>;
}

export interface UntracedOptions {
  headers?: Record<string, string>;
  data?: unknown;
  /** Milliseconds; default 30 s (Playwright's default for API requests). */
  timeout?: number;
}

async function send(method: 'GET' | 'POST', url: string, options: UntracedOptions = {}): Promise<UntracedResponse> {
  const timeout = options.timeout ?? 30_000;
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: options.headers ?? {},
      ...(options.data !== undefined ? { body: JSON.stringify(options.data) } : {}),
      signal: AbortSignal.timeout(timeout),
    });
  } catch (error) {
    const e = error as Error;
    throw new Error(
      `${method} ${new URL(url).pathname} failed: ${e.name === 'TimeoutError' ? `no answer within ${timeout} ms` : `${e.name}: ${e.message}`}`,
    );
  }
  const text = await res.text();
  return {
    status: () => res.status,
    ok: () => res.ok,
    text: async () => text,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    json: async () => JSON.parse(text) as any,
  };
}

export const untracedRequest = {
  get: (url: string, options?: UntracedOptions) => send('GET', url, options),
  post: (url: string, options?: UntracedOptions) => send('POST', url, options),
};
