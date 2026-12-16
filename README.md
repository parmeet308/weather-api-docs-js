# Weather API: Software Documentation with GenAI (JavaScript)

An Express service that returns the current weather for a city. The lab took this undocumented code and added inline comments, then JSDoc, then an OpenAPI 3.0 spec, and finally error logging and environment-variable configuration.

| File | Lab step |
|---|---|
| [`steps/01-original.js`](steps/01-original.js) | The undocumented starting code |
| [`steps/02-inline-comments.js`](steps/02-inline-comments.js) | **Task 1**: inline comments, behaviour unchanged. `NOTE:` comments flag the problems found |
| [`app.js`](app.js) | **Task 2**: JSDoc (`@module`, `@typedef`, `@param`, `@returns`, `@throws`, `@example`, `@see`), plus **Challenge 1** (`logError`) and **Challenge 2** (documented `config` from `process.env`) |
| [`openapi.yaml`](openapi.yaml) | **Task 3**: OpenAPI 3.0 spec with tags, server, 200/400/404/500, examples and the API-key security scheme |
| [`.env.example`](.env.example) | Challenge 2: environment variables template |
| [`test/app.test.js`](test/app.test.js) | 11 tests; axios is mocked and the spec is validated |

## Quick start

Requirements: Node.js 18 or later and a free [WeatherAPI.com](https://www.weatherapi.com/signup.aspx) key.

```bash
npm install
cp .env.example .env        # then put your key in .env: WEATHER_API_KEY=...
npm start                   # Server is running on http://127.0.0.1:3000
npm test                    # 11 tests, no key or network needed
```

### Environment variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `WEATHER_API_KEY` | yes | none | WeatherAPI.com key (dashboard: https://www.weatherapi.com/my/) |
| `PORT` | no | `3000` | HTTP port |
| `HOST` | no | `127.0.0.1` | Bind address. Use `0.0.0.0` to expose it on the network |
| `WEATHER_API_TIMEOUT_MS` | no | `5000` | Upstream request timeout |
| `WEATHER_API_URL` | no | `https://api.weatherapi.com/v1/current.json` | Upstream endpoint |

`dotenv` loads `.env` at start-up. Variables already set in the shell take precedence. `.env` is git-ignored. In production, set the key in your platform's secret settings instead of a file.

## Using the API

`GET /weather/{city}`: `city` is a name, postcode or `lat,lon` (1–100 letters, digits, spaces and `. , ' -`).

### curl

```bash
curl http://localhost:3000/weather/London
# 200 {"city":"London","temperature":15,"condition":"Partly cloudy"}

curl http://localhost:3000/weather/New%20York        # URL-encode spaces
curl -i http://localhost:3000/weather/Atlantis123xyz  # 404 {"error":"City not found: Atlantis123xyz"}
```

### JavaScript fetch

```js
async function getWeather(city) {
  const res = await fetch(`http://localhost:3000/weather/${encodeURIComponent(city)}`);
  const body = await res.json();
  if (!res.ok) {
    // 400 = fix the input, 404 = unknown city, 500 = try again later
    throw new Error(`${res.status}: ${body.error}`);
  }
  return body; // { city, temperature, condition }
}

getWeather('New York').then(console.log).catch((err) => console.error(err.message));
```

### Errors

Every error has the shape `{ "error": "<message>" }`:

| Status | When | Example message |
|---|---|---|
| 400 | City is empty, longer than 100 characters, or has disallowed characters | `Invalid city name: use 1-100 letters, ...` |
| 404 | WeatherAPI.com has no matching location (its error code 1006) | `City not found: Atlantis123xyz` |
| 500 | Key missing or invalid, upstream down or timed out, unexpected upstream response | `Failed to fetch weather data` / `Weather service is not configured` |

The server logs the details with `logError`, e.g. `[2025-10-09T10:15:23.000Z] ERROR in GET /weather/London: ...`. Clients only see the safe message.

To browse the spec interactively, paste `openapi.yaml` into https://editor.swagger.io, or import it into Postman.

## Prompts used

1. **Task 1:** "Analyze the following Express.js weather API code and add comprehensive inline comments … explain each section, function purpose, parameters, error handling and data transformations; keep comments concise; follow JavaScript commenting best practices."
2. **Task 2:** "Convert the documented weather API code to use JSDoc standards … @param, @returns, @throws, type information, @description, Express app configuration, @example blocks, @see references, JSDoc 3, a file-level @module comment."
3. **Task 3:** "Generate a complete OpenAPI 3.0 (Swagger) specification for the weather API … YAML, parameters, response schemas with examples, 400/500 errors, metadata, server configuration, API-key security scheme, tags."
4. **Bonus:** "Based on the Weather API OpenAPI specification, create a README.md with a quick start, installation, curl and fetch examples, error handling and environment setup."
5. **Challenges:** the `logError(error, context)` and environment-variable prompts from the lab.

## What changed from the original code, and why

Documenting the code surfaced real bugs, and a spec should describe behaviour that actually exists. So `app.js` fixes them instead of only documenting them:

- **Hardcoded API key** → `process.env.WEATHER_API_KEY` via `dotenv`, with no fake fallback. A missing key gives a clear 500 and a start-up warning.
- **City glued into the URL** (`?key=…&q=${city}`) → passed via axios `params`, so it is URL-encoded and input like `London&key=x` cannot change the query.
- **No input validation** → 400 before any upstream call.
- **Unknown city returned 500** → WeatherAPI.com error code 1006 is mapped to 404, as the spec documents.
- **No timeout** → 5 s upstream timeout, so a slow upstream cannot hang requests.
- **Errors swallowed** → `logError` records timestamp, context and cause. It never logs the request URL, which contains the key; a test checks this.
- **Server exposed by default** → binds to `127.0.0.1` unless `HOST` is set, and `x-powered-by` is disabled.
- **Testability** → `app` is exported without listening, so tests start it on a random port.
- **Security scheme** → `X-API-Key` is documented as planned and marked optional (`security: [{}, ApiKeyAuth]`), so the spec does not claim authentication that is not enforced.
