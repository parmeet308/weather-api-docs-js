'use strict';
// Run: npm test. axios is mocked, so no network access or real API key is needed.
const { test, describe, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const axios = require('axios');
const SwaggerParser = require('@apidevtools/swagger-parser');
const { app, config, logError, WeatherApiError } = require('../app');

const UPSTREAM_OK = {
  data: {
    location: { name: 'London', country: 'United Kingdom' },
    current: { temp_c: 15, condition: { text: 'Partly cloudy' }, humidity: 72 },
  },
};

function upstreamError(status, code) {
  const error = new Error(`Request failed with status code ${status}`);
  error.response = { status, data: { error: { code, message: 'upstream message' } } };
  return error;
}

let server;
let baseUrl;
let errorLog;

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

beforeEach(() => {
  mock.restoreAll();
  config.weatherApiKey = 'test-key';
  errorLog = mock.method(console, 'error', () => {});
});

async function get(urlPath) {
  const res = await fetch(baseUrl + urlPath);
  return { status: res.status, body: await res.json() };
}

describe('GET /weather/:city', () => {
  test('200 returns the simplified weather data', async () => {
    const getMock = mock.method(axios, 'get', async () => UPSTREAM_OK);
    const { status, body } = await get('/weather/London');
    assert.equal(status, 200);
    assert.deepEqual(body, { city: 'London', temperature: 15, condition: 'Partly cloudy' });
    const [url, options] = getMock.mock.calls[0].arguments;
    assert.equal(url, 'https://api.weatherapi.com/v1/current.json');
    assert.deepEqual(options.params, { key: 'test-key', q: 'London' });
    assert.equal(options.timeout, 5000);
  });

  test('city with spaces and symbols is passed as a param, not glued into the URL', async () => {
    const getMock = mock.method(axios, 'get', async () => UPSTREAM_OK);
    assert.equal((await get('/weather/New%20York')).status, 200);
    assert.equal(getMock.mock.calls[0].arguments[1].params.q, 'New York');
    // "London&key=x" would inject a second key into a hand-built URL; here it is rejected.
    assert.equal((await get('/weather/London%26key%3Dx')).status, 400);
  });

  test('400 for an invalid city, without calling the upstream API', async () => {
    const getMock = mock.method(axios, 'get', async () => UPSTREAM_OK);
    for (const bad of ['%20%20', 'a'.repeat(101), 'Paris%3Cscript%3E']) {
      const { status, body } = await get(`/weather/${bad}`);
      assert.equal(status, 400, bad);
      assert.match(body.error, /Invalid city name/);
    }
    assert.equal(getMock.mock.callCount(), 0);
  });

  test('404 when WeatherAPI.com has no matching location (code 1006)', async () => {
    mock.method(axios, 'get', async () => { throw upstreamError(400, 1006); });
    const { status, body } = await get('/weather/Atlantis');
    assert.deepEqual([status, body], [404, { error: 'City not found: Atlantis' }]);
  });

  test('500 for an invalid upstream key, a timeout or an unexpected response', async () => {
    const failures = [
      async () => { throw upstreamError(401, 2006); },
      async () => { const e = new Error('timeout of 5000ms exceeded'); e.code = 'ECONNABORTED'; throw e; },
      async () => ({ data: { unexpected: true } }),
    ];
    for (const failure of failures) {
      mock.method(axios, 'get', failure);
      const { status, body } = await get('/weather/London');
      assert.deepEqual([status, body], [500, { error: 'Failed to fetch weather data' }]);
    }
  });

  test('500 with a clear message when WEATHER_API_KEY is missing', async () => {
    config.weatherApiKey = undefined;
    const getMock = mock.method(axios, 'get', async () => UPSTREAM_OK);
    const { status, body } = await get('/weather/London');
    assert.deepEqual([status, body], [500, { error: 'Weather service is not configured' }]);
    assert.equal(getMock.mock.callCount(), 0);
  });

  test('errors are logged with context, and the API key never appears in logs', async () => {
    mock.method(axios, 'get', async () => { throw upstreamError(401, 2006); });
    await get('/weather/London');
    assert.equal(errorLog.mock.callCount(), 1);
    const line = errorLog.mock.calls[0].arguments[0];
    assert.match(line, /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\] ERROR in GET \/weather\/London: /);
    assert.doesNotMatch(line, /test-key/);
  });

  test('does not advertise Express', async () => {
    mock.method(axios, 'get', async () => UPSTREAM_OK);
    const res = await fetch(`${baseUrl}/weather/London`);
    assert.equal(res.headers.get('x-powered-by'), null);
  });
});

describe('logError', () => {
  test('logs timestamp, context, message and cause, and returns undefined', () => {
    const error = new WeatherApiError(500, 'Failed to fetch weather data', new Error('socket hang up'));
    assert.equal(logError(error, 'unit test'), undefined);
    assert.match(errorLog.mock.calls[0].arguments[0],
      /^\[.+Z\] ERROR in unit test: Failed to fetch weather data \(cause: socket hang up\)$/);
  });

  test('copes with non-Error values', () => {
    logError('plain string', 'ctx');
    assert.match(errorLog.mock.calls[0].arguments[0], /ERROR in ctx: plain string$/);
  });
});

describe('openapi.yaml', () => {
  test('is a valid OpenAPI 3.0 document that matches the implemented route', async () => {
    const api = await SwaggerParser.validate(path.join(__dirname, '..', 'openapi.yaml'));
    assert.match(api.openapi, /^3\.0\./);
    const op = api.paths['/weather/{city}'].get;
    assert.deepEqual(Object.keys(op.responses).sort(), ['200', '400', '404', '500']);
    assert.ok(api.components.securitySchemes.ApiKeyAuth);
    assert.deepEqual(api.components.schemas.WeatherData.required, ['city', 'temperature', 'condition']);
  });
});
