import API, { refreshClient, setSessionExpiredHandler } from './api';

// Reach the interceptor's rejection handler directly: it decides whether a 401
// means "your session ended" or "those credentials are wrong", and getting that
// wrong used to reload the page out from under the sign-in screen.
const rejectionHandler = API.interceptors.response.handlers[0].rejected;

const respond = (status, url) =>
  rejectionHandler({ config: { url }, response: { status } }).catch(e => e);

// The cold-start path retries by re-issuing the request (API(config)). Stub the
// transport so that retry resolves instantly instead of making a real network
// call to the (possibly sleeping) backend — that real call is what made this
// suite flaky in CI, hanging past Jest's timeout when the server was cold.
const originalAdapter = API.defaults.adapter;

beforeEach(() => {
  localStorage.setItem('token', 'a-token');
  setSessionExpiredHandler(() => {});
  // Reject as the real adapter would — carrying the SAME config object through,
  // so the retry-once guard (_retriedAfterColdStart) is seen on the second pass
  // and the request is not retried forever.
  API.defaults.adapter = (config) => Promise.reject({ code: 'ECONNABORTED', config });
});

afterEach(() => {
  localStorage.clear();
  API.defaults.adapter = originalAdapter;
});

test('a 401 while signed in ends the session', async () => {
  const onExpired = jest.fn();
  setSessionExpiredHandler(onExpired);

  await respond(401, '/profiles/p1/records');

  expect(onExpired).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem('token')).toBeNull();
});

test('a 401 from signing in is a wrong password, not an expired session', async () => {
  const onExpired = jest.fn();
  setSessionExpiredHandler(onExpired);

  await respond(401, '/auth/login');

  expect(onExpired).not.toHaveBeenCalled();
  expect(localStorage.getItem('token')).toBe('a-token');
});

test('a 401 from registering is treated the same way', async () => {
  const onExpired = jest.fn();
  setSessionExpiredHandler(onExpired);

  await respond(401, '/auth/register');

  expect(onExpired).not.toHaveBeenCalled();
});

test('other failures leave the session alone', async () => {
  const onExpired = jest.fn();
  setSessionExpiredHandler(onExpired);

  await respond(500, '/profiles');
  await respond(404, '/profiles/p1/records');

  expect(onExpired).not.toHaveBeenCalled();
  expect(localStorage.getItem('token')).toBe('a-token');
});

test('the original error still reaches the caller', async () => {
  const error = await respond(401, '/profiles');
  expect(error.response.status).toBe(401);
});

// --- a sleeping free-tier backend -------------------------------------------

import { setServerWakingHandler, setServerAwakeHandler } from './api';

const timeoutError = (url, method = 'get') => ({
  config: { url, method },
  code: 'ECONNABORTED',
  message: 'timeout of 30000ms exceeded',
});

test('a read that times out is retried patiently instead of failing', async () => {
  const onWaking = jest.fn();
  setServerWakingHandler(onWaking);
  const error = timeoutError('/profiles');

  // The retry re-issues the request; with no adapter it will reject again,
  // but the config must have been marked and given a longer timeout first.
  await rejectionHandler(error).catch(() => {});

  expect(onWaking).toHaveBeenCalledTimes(1);
  expect(error.config._retriedAfterColdStart).toBe(true);
  expect(error.config.timeout).toBeGreaterThan(30000);
});

test('a read is only retried once, so a dead server still reports failure', async () => {
  const onWaking = jest.fn();
  setServerWakingHandler(onWaking);
  const error = timeoutError('/profiles');
  error.config._retriedAfterColdStart = true;

  const result = await rejectionHandler(error).catch((e) => e);

  expect(onWaking).not.toHaveBeenCalled();
  expect(result).toBe(error);
});

test('a write is never retried, so an upload cannot be sent twice', async () => {
  const onWaking = jest.fn();
  setServerWakingHandler(onWaking);
  const error = timeoutError('/upload/p1', 'post');

  const result = await rejectionHandler(error).catch((e) => e);

  expect(onWaking).not.toHaveBeenCalled();
  expect(result).toBe(error);
});

test('a real server error is not mistaken for a cold start', async () => {
  const onWaking = jest.fn();
  setServerWakingHandler(onWaking);

  await respond(500, '/profiles');

  expect(onWaking).not.toHaveBeenCalled();
});

// The banner used to stay up for good once any slow read (the AI summary) had
// tripped it, because only reloading the record list cleared it.
test('the waking banner clears once the wake-up retry is over, whatever its result', async () => {
  const onWaking = jest.fn();
  const onAwake = jest.fn();
  setServerWakingHandler(onWaking);
  setServerAwakeHandler(onAwake);

  await rejectionHandler(timeoutError('/profiles/p1/health-journey')).catch(() => {});

  expect(onWaking).toHaveBeenCalledTimes(1);
  expect(onAwake).toHaveBeenCalled();
});

test('any answer from the server, even an error, clears the waking banner', async () => {
  const onAwake = jest.fn();
  setServerAwakeHandler(onAwake);
  await respond(500, '/profiles');
  expect(onAwake).toHaveBeenCalled();
});

describe('renewing the session', () => {
  const renewAdapter = refreshClient.defaults.adapter;
  afterEach(() => { refreshClient.defaults.adapter = renewAdapter; });
  const fail = (status, before = () => {}) => {
    refreshClient.defaults.adapter = (config) => { before(); return Promise.reject({ config, response: { status } }); };
  };

  test.each([429, 500, 503])('a %i is not a "no": the session is kept', async (status) => {
    const onExpired = jest.fn();
    setSessionExpiredHandler(onExpired);
    localStorage.setItem('mv_refresh', 'r1');
    fail(status);
    await respond(401, '/profiles');
    expect(onExpired).not.toHaveBeenCalled();
    expect(localStorage.getItem('mv_refresh')).toBe('r1');
  });

  test('another tab renewed first: its session is used instead of signing out', async () => {
    const onExpired = jest.fn();
    setSessionExpiredHandler(onExpired);
    localStorage.setItem('mv_refresh', 'r1');
    fail(401, () => { localStorage.setItem('mv_refresh', 'r2'); localStorage.setItem('token', 'newer'); });
    let sent = null;
    API.defaults.adapter = (config) => { sent = config.headers.Authorization; return Promise.resolve({ data: [], status: 200, config, headers: {} }); };
    await respond(401, '/profiles');
    expect(onExpired).not.toHaveBeenCalled();
    expect(sent).toBe('Bearer newer');
  });
});
