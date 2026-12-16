// Task 1 result: the same code with inline comments only (behaviour unchanged).
// The "NOTE" comments flag problems the review found; ../app.js fixes them.

// --- Dependencies -----------------------------------------------------------
// Express provides the HTTP server and routing.
const express = require('express');
// Axios is a promise-based HTTP client, used to call the external weather API.
const axios = require('axios');

// Create the Express application instance.
const app = express();
// Port the server listens on. NOTE: hardcoded; better read from process.env.PORT.
const port = 3000;

// --- Routes -------------------------------------------------------------------
// GET /weather/:city returns the current weather for the city in the URL path,
// e.g. GET /weather/London -> { city, temperature, condition }.
// The handler is async because it awaits the external API call.
app.get('/weather/:city', async (req, res) => {
  try {
    // Read the city name from the route parameter (Express URL-decodes it).
    // NOTE: not validated, so an empty or very long value goes straight to the upstream API.
    const city = req.params.city;

    // Fetch and simplify the weather data (see getWeatherData below).
    const weatherData = await getWeatherData(city);

    // Success: send the simplified object as JSON with status 200.
    res.json(weatherData);
  } catch (error) {
    // Any failure (network error, invalid key, unknown city, unexpected response shape)
    // ends up here. The client gets a generic message so internal details are not leaked.
    // NOTE: the error is not logged, and an unknown city is reported as 500 instead of 404.
    res.status(500).json({ error: 'Failed to fetch weather data' });
  }
});

// --- Helpers ------------------------------------------------------------------
// Calls the WeatherAPI.com "current" endpoint for one city and returns only the
// fields our clients need. Throws if the request fails, so the route's catch block handles it.
async function getWeatherData(city) {
  // API key for weatherapi.com.
  // NOTE: hardcoded secret; it must come from an environment variable instead.
  const apiKey = 'YOUR_API_KEY';

  // Build the request URL with the key and the city as the `q` query parameter.
  // NOTE: `city` is not URL-encoded, so characters such as & or # would change the query.
  const apiUrl = `https://api.weatherapi.com/v1/current.json?key=${apiKey}&q=${city}`;

  // Make the GET request. NOTE: no timeout, so a slow upstream API can hang the request.
  const response = await axios.get(apiUrl);

  // Axios puts the parsed JSON body in response.data.
  const weatherData = response.data;

  // Transform the large upstream payload into a small, stable response shape:
  // location.name -> city, current.temp_c -> temperature (°C), current.condition.text -> condition.
  return {
    city: weatherData.location.name,
    temperature: weatherData.current.temp_c,
    condition: weatherData.current.condition.text,
  };
}

// --- Server start-up ----------------------------------------------------------
// Start listening for HTTP requests and log the URL once the server is ready.
app.listen(port, () => {
  console.log(`Server is running on http://localhost:${port}`);
});
