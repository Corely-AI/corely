/**
 * Test-only shim for jsdom environments.
 *
 * jsdom replaces the global AbortController, but `Request` remains Node's undici
 * implementation, which rejects signals from another implementation. React Router
 * data routers create a `Request` with such a signal on every navigation, so
 * `router.navigate()` fails with "Expected signal to be an instance of AbortSignal".
 *
 * The shim builds the native request without the foreign signal and exposes that
 * signal on the request instead. Router code only reads `request.signal`
 * (`aborted`, abort events), which the jsdom signal supports.
 */
const NativeRequest = globalThis.Request;

function acceptsSignal(signal: AbortSignal) {
  // undici builds its own signals with the (replaced) global AbortController, so an
  // instanceof check is unreliable; ask undici directly instead.
  try {
    new NativeRequest("http://localhost/", { signal });
    return true;
  } catch {
    return false;
  }
}

if (typeof NativeRequest === "function") {
  class JsdomCompatibleRequest extends NativeRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      const signal = init?.signal;
      const foreign = signal ? !acceptsSignal(signal) : false;
      super(input, foreign ? { ...init, signal: undefined } : init);
      if (foreign) {
        Object.defineProperty(this, "signal", { value: signal, enumerable: true });
      }
    }
  }

  globalThis.Request = JsdomCompatibleRequest;
}

export {};
