/**
 * @module weather-api
 * @description Small Express service that returns the current weather for a city.
 * It calls WeatherAPI.com and returns a simplified JSON object
 * (`city`, `temperature` in °C, `condition`).
 *
 * Endpoints:
 * - `GET /weather/{city}`: current weather for one city (see openapi.yaml)
 *
 * Status codes: 200 success, 400 invalid city, 404 city not found,
 * 500 server or upstream failure.
 *
 * @example
 * // Start the server (needs WEATHER_API_KEY, see the configuration section)
 * // $ node app.js
 * // Then:
 * // $ curl http://localhost:3000/weather/London
 * // {"city":"London","temperature":15,"condition":"Partly cloudy"}
 *
 * @see {@link https://www.weatherapi.com/docs/} WeatherAPI.com documentation
 */

'use strict';

// Load variables from a local .env file into process.env (quiet: no banner in the logs).
// Variables that are already set in the environment take precedence over .env.
require('dotenv').config({ quiet: true });

const express = require('express');
const axios = require('axios');

// ---------------------------------------------------------------------------
// Configuration (Challenge 2)
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} AppConfig
 * @property {string|undefined} weatherApiKey - WeatherAPI.com key from `WEATHER_API_KEY`.
 *   Required for real requests. There is deliberately no fallback value: a missing key
 *   is reported as a clear 500 error instead of failing upstream with a fake key.
 * @property {string} weatherApiUrl - Base URL of the "current weather" endpoint
 *   (`WEATHER_API_URL`, default `https://api.weatherapi.com/v1/current.json`).
 * @property {number} port - HTTP port (`PORT`, default `3000`).
 * @property {number} requestTimeoutMs - Upstream timeout in ms (`WEATHER_API_TIMEOUT_MS`, default `5000`).
 */

/**
 * Application configuration, read from environment variables.
 *
 * @description Secrets never live in the source code. To get a key:
 * 1. Sign up for a free account at https://www.weatherapi.com/signup.aspx
 * 2. Copy the key from your dashboard at https://www.weatherapi.com/my/
 * 3. Put it in a `.env` file next to this file (see `.env.example`), which is git-ignored:
 *    `WEATHER_API_KEY=your_key_here`
 *
 * The `dotenv` package loads `.env` into `process.env` at start-up, and the key is read
 * with `process.env.WEATHER_API_KEY`. In production, set the variable in your
 * hosting platform's secret settings instead of using a `.env` file.
 *
 * @type {AppConfig}
 */
const config = {
  weatherApiKey: process.env.WEATHER_API_KEY,
  weatherApiUrl: process.env.WEATHER_API_URL || 'https://api.weatherapi.com/v1/current.json',
  port: Number(process.env.PORT) || 3000,
  requestTimeoutMs: Number(process.env.WEATHER_API_TIMEOUT_MS) || 5000,
};

/**
 * WeatherAPI.com error code for "No matching location found".
 * WeatherAPI.com returns it with HTTP 400; this service maps it to 404.
 * @see {@link https://www.weatherapi.com/docs/#intro-error-codes}
 * @type {number}
 */
const LOCATION_NOT_FOUND_CODE = 1006;

/**
 * Allowed city values: 1–100 letters (any language), digits, spaces and `. , ' -`.
 * Digits and commas allow postcodes and "lat,lon" queries, which WeatherAPI.com also accepts.
 * @type {RegExp}
 */
const CITY_PATTERN = /^[\p{L}\p{N} .,'-]{1,100}$/u;

// ---------------------------------------------------------------------------
// Errors and logging (Challenge 1)
// ---------------------------------------------------------------------------

/**
 * Error with an HTTP status code and a message that is safe to show to API clients.
 *
 * @extends Error
 * @example
 * throw new WeatherApiError(404, 'City not found');
 */
class WeatherApiError extends Error {
  /**
   * @param {number} status - HTTP status code to send to the client.
   * @param {string} message - Client-safe error message.
   * @param {Error} [cause] - Original error, kept for logging only.
   */
  constructor(status, message, cause) {
    super(message, { cause });
    this.name = 'WeatherApiError';
    /** @type {number} */
    this.status = status;
  }
}

/**
 * Log an error to the console with a timestamp and context.
 *
 * @description Writes one line to stderr in the form
 * `[2025-10-09T10:15:23.000Z] ERROR in <context>: <message>`.
 * Only the message is logged, never the request URL, because the URL contains the API key.
 *
 * @param {Error} error - The error that was caught.
 * @param {string} context - Where the error happened, e.g. `"GET /weather/London"`.
 * @returns {void}
 *
 * @example
 * try {
 *   await getWeatherData('London');
 * } catch (error) {
 *   logError(error, 'GET /weather/London');
 * }
 */
function logError(error, context) {
  const timestamp = new Date().toISOString();
  const message = error && error.message ? error.message : String(error);
  // The root cause (e.g. a network error) is logged too, so failures can be diagnosed.
  const cause = error && error.cause && error.cause.message ? ` (cause: ${error.cause.message})` : '';
  console.error(`[${timestamp}] ERROR in ${context}: ${message}${cause}`);
}

// ---------------------------------------------------------------------------
// Weather service
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} WeatherData
 * @property {string} city - City name as WeatherAPI.com resolved it, e.g. `"London"`.
 * @property {number} temperature - Current temperature in degrees Celsius.
 * @property {string} condition - Short description, e.g. `"Partly cloudy"`.
 */

/**
 * Fetch the current weather for a city from WeatherAPI.com.
 *
 * @description Sends `GET {weatherApiUrl}?key=…&q={city}` and reduces the large
 * upstream response to a {@link WeatherData} object. Axios URL-encodes the query
 * parameters, so city names with spaces or symbols are safe.
 *
 * @async
 * @param {string} city - City name, postcode or "lat,lon".
 * @returns {Promise<WeatherData>} The simplified weather data.
 * @throws {WeatherApiError} 404 if WeatherAPI.com cannot find the city.
 * @throws {WeatherApiError} 500 if the key is missing, the upstream call fails or times out,
 *   or the response does not have the expected shape.
 *
 * @example
 * const weather = await getWeatherData('London');
 * // => { city: 'London', temperature: 15, condition: 'Partly cloudy' }
 *
 * @see {@link https://www.weatherapi.com/docs/#apis-realtime} Realtime API
 */
async function getWeatherData(city) {
  if (!config.weatherApiKey) {
    throw new WeatherApiError(500, 'Weather service is not configured', new Error('WEATHER_API_KEY is not set'));
  }

  let response;
  try {
    response = await axios.get(config.weatherApiUrl, {
      params: { key: config.weatherApiKey, q: city },
      timeout: config.requestTimeoutMs,
    });
  } catch (error) {
    const upstreamCode = error.response && error.response.data && error.response.data.error
      ? error.response.data.error.code
      : undefined;
    if (upstreamCode === LOCATION_NOT_FOUND_CODE) {
      throw new WeatherApiError(404, `City not found: ${city}`, error);
    }
    // Invalid key (401/403), quota exceeded, network error or timeout: not the client's fault.
    throw new WeatherApiError(500, 'Failed to fetch weather data', error);
  }

  const data = response.data;
  if (!data || !data.location || !data.current || !data.current.condition) {
    throw new WeatherApiError(500, 'Failed to fetch weather data', new Error('Unexpected response shape from WeatherAPI.com'));
  }

  return {
    city: data.location.name,
    temperature: data.current.temp_c,
    condition: data.current.condition.text,
  };
}

// ---------------------------------------------------------------------------
// Express app
// ---------------------------------------------------------------------------

/**
 * The Express application.
 *
 * @description Has one route, `GET /weather/:city`. It is exported without listening,
 * so tests can start it on a random port. `x-powered-by` is disabled so the
 * framework is not advertised to clients.
 *
 * @type {import('express').Express}
 */
const app = express();
app.disable('x-powered-by');

/**
 * GET /weather/:city: current weather for a city.
 *
 * @description Validates the city, fetches the weather and returns it as JSON.
 * Errors are logged with {@link logError} and returned as `{ "error": "<message>" }`.
 *
 * @name GetWeather
 * @route {GET} /weather/:city
 * @param {import('express').Request} req - `req.params.city` is the city name.
 * @param {import('express').Response} res - Responds with 200 {@link WeatherData},
 *   or 400/404/500 `{ error }`.
 * @returns {Promise<void>}
 *
 * @example
 * // curl http://localhost:3000/weather/New%20York
 * // 200 {"city":"New York","temperature":22.2,"condition":"Sunny"}
 * // curl http://localhost:3000/weather/Atlantis123xyz
 * // 404 {"error":"City not found: Atlantis123xyz"}
 */
app.get('/weather/:city', async (req, res) => {
  const city = req.params.city.trim();

  if (!CITY_PATTERN.test(city)) {
    res.status(400).json({
      error: 'Invalid city name: use 1-100 letters, digits, spaces or . , \' -',
    });
    return;
  }

  try {
    const weatherData = await getWeatherData(city);
    res.json(weatherData);
  } catch (error) {
    logError(error, `GET /weather/${city}`);
    const status = error instanceof WeatherApiError ? error.status : 500;
    const message = error instanceof WeatherApiError ? error.message : 'Failed to fetch weather data';
    res.status(status).json({ error: message });
  }
});

/**
 * Start the HTTP server when this file is run directly (`node app.js`).
 * Binds to 127.0.0.1 by default (local only); set `HOST=0.0.0.0` to expose it.
 */
if (require.main === module) {
  const host = process.env.HOST || '127.0.0.1';
  app.listen(config.port, host, () => {
    console.log(`Server is running on http://${host}:${config.port}`);
    if (!config.weatherApiKey) {
      console.warn('WEATHER_API_KEY is not set: requests will return 500. See .env.example.');
    }
  });
}

module.exports = { app, config, getWeatherData, logError, WeatherApiError };
