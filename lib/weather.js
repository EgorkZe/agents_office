// Погода за окном офиса: по названию города через open-meteo.com (без ключей).
// Наружу уходит только название города, и только если владелец сам вписал его в «Оформлении».
const cache = new Map(); // город -> { at, data }
const TTL = 30 * 60 * 1000;

// коды WMO -> вид погоды для окон
function kindOf(code) {
  if (code >= 95) return 'storm';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 2) return 'cloud';
  return 'clear';
}

async function get(city) {
  city = String(city || '').trim().slice(0, 40);
  if (!city) return null;
  const hit = cache.get(city);
  if (hit && Date.now() - hit.at < TTL) return hit.data;
  const geo = await (await fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&language=ru&name=' + encodeURIComponent(city), { signal: AbortSignal.timeout(8000) })).json();
  const p = geo && geo.results && geo.results[0];
  if (!p) throw new Error('город не найден');
  const w = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}&current=weather_code,temperature_2m`, { signal: AbortSignal.timeout(8000) })).json();
  const cur = (w && w.current) || {};
  const data = { kind: kindOf(Number(cur.weather_code) || 0), temp: Math.round(cur.temperature_2m), place: p.name };
  cache.set(city, { at: Date.now(), data });
  return data;
}

module.exports = { get };
