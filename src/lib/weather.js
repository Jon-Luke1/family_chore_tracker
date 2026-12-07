// Weather for the kitchen display. Open-Meteo (open-meteo.com) is free for personal use and
// needs no account or key. Radar is the National Weather Service loop for the nearest radar.
export const PLACE = { name: 'North Canton, OH', lat: 40.8759, lon: -81.4023, timezone: 'America/New_York' }
export const RADAR_URL = 'https://radar.weather.gov/ridge/standard/KCLE_loop.gif' // Cleveland radar
export const RADAR_NAME = 'Cleveland'

// WMO weather codes -> an emoji and a few words
const CODES = [
  [[0], '☀️', 'Clear', '🌙'],
  [[1], '🌤️', 'Mostly clear', '🌙'],
  [[2], '⛅', 'Partly cloudy', '☁️'],
  [[3], '☁️', 'Cloudy'],
  [[45, 48], '🌫️', 'Foggy'],
  [[51, 53, 55, 56, 57], '🌦️', 'Drizzle'],
  [[61, 63, 65, 66, 67], '🌧️', 'Rain'],
  [[80, 81, 82], '🌦️', 'Showers'],
  [[71, 73, 75, 77, 85, 86], '❄️', 'Snow'],
  [[95, 96, 99], '⛈️', 'Thunderstorms'],
]

export function describeWeather(code, isDay = true) {
  const hit = CODES.find(([codes]) => codes.includes(code))
  if (!hit) return { icon: '🌡️', text: 'Weather' }
  return { icon: !isDay && hit[3] ? hit[3] : hit[1], text: hit[2] }
}

// Resolves to { temp, feels, wind, high, low, rain, icon, text } (degrees F, mph, rain chance %)
export async function fetchWeather() {
  const url = 'https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({
    latitude: PLACE.lat,
    longitude: PLACE.lon,
    current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,is_day',
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
    timezone: PLACE.timezone,
    forecast_days: '1',
  })
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Weather service said ${res.status}`)
  const d = await res.json()
  const { icon, text } = describeWeather(d.current.weather_code, d.current.is_day === 1)
  return {
    temp: Math.round(d.current.temperature_2m),
    feels: Math.round(d.current.apparent_temperature),
    wind: Math.round(d.current.wind_speed_10m),
    high: Math.round(d.daily.temperature_2m_max[0]),
    low: Math.round(d.daily.temperature_2m_min[0]),
    rain: d.daily.precipitation_probability_max[0],
    icon,
    text,
  }
}

// Resolves to an array of 7 days: { date: 'YYYY-MM-DD', icon, text, high, low, rain } (degrees F, rain chance %)
export async function fetchForecast() {
  const url = 'https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({
    latitude: PLACE.lat,
    longitude: PLACE.lon,
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    temperature_unit: 'fahrenheit',
    timezone: PLACE.timezone,
    forecast_days: '7',
  })
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Weather service said ${res.status}`)
  const d = await res.json()
  return d.daily.time.map((date, i) => ({
    date,
    ...describeWeather(d.daily.weather_code[i]),
    high: Math.round(d.daily.temperature_2m_max[i]),
    low: Math.round(d.daily.temperature_2m_min[i]),
    rain: d.daily.precipitation_probability_max[i],
  }))
}
