'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('fw.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('fw.' + k, JSON.stringify(v)); } catch {} },
};

let places = store.get('places', []);
let current = store.get('current', null);
let fahrenheit = store.get('f', /^en-(US|LR|BS|BZ|KY|PW)$/i.test(navigator.language));
let state = null;      // { place, wx, aqi, at, sample, stale }
let openDay = -1;
let loadId = 0;

/* ---------- units and time ---------- */
const conv = c => fahrenheit ? c * 9 / 5 + 32 : c;
const deg = c => c == null ? '–' : `${Math.round(conv(c))}°`;
const speed = k => Math.round(fahrenheit ? k * 0.621371 : k);
const speedUnit = () => fahrenheit ? 'mph' : 'km/h';
const rain = mm => fahrenheit ? `${(mm / 25.4).toFixed(2)} in` : `${mm < 10 ? +mm.toFixed(1) : Math.round(mm)} mm`;
// The API returns wall-clock times for the city. Treat them all as UTC so the
// viewer's own time zone never leaks in.
const T = s => Date.parse(s.length === 10 ? s + 'T00:00Z' : s + 'Z');
const fmt = (ms, o) => new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...o }).format(ms);
const clock = ms => fmt(ms, { hour: 'numeric', minute: '2-digit' });
const nowIn = wx => Date.now() + wx.utc_offset_seconds * 1000;

/* ---------- temperature colours: fixed to real temperature, so 20° is
   the same colour in every city and on every day ---------- */
const RAMP = [[-20, 126, 108, 240], [-6, 84, 136, 240], [4, 64, 180, 232], [11, 74, 208, 184], [17, 158, 214, 98],
  [23, 247, 208, 74], [29, 251, 150, 66], [35, 238, 86, 82], [43, 190, 52, 124]];
function heat(t) {
  t = clamp(t, RAMP[0][0], RAMP.at(-1)[0]);
  const i = Math.max(1, RAMP.findIndex(r => r[0] >= t)), a = RAMP[i - 1], b = RAMP[i], k = (t - a[0]) / (b[0] - a[0]);
  return `rgb(${[1, 2, 3].map(n => Math.round(a[n] + (b[n] - a[n]) * k)).join()})`;
}
const heatBar = (lo, hi) => `linear-gradient(90deg,${[0, .2, .4, .6, .8, 1].map(k => heat(lo + (hi - lo) * k)).join()})`;

/* ---------- conditions and icons ---------- */
function kind(c) {
  if (c <= 1) return 'clear';
  if (c === 2) return 'partly';
  if (c === 3) return 'cloud';
  if (c === 45 || c === 48) return 'fog';
  if (c >= 95) return 'storm';
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'snow';
  return 'rain';
}
const WORDS = { 0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Freezing fog', 51: 'Light drizzle', 53: 'Drizzle',
  55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Light showers', 81: 'Showers', 82: 'Heavy showers', 85: 'Snow showers',
  86: 'Heavy snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Thunderstorm with hail' };
const SUN = '<circle cx="16" cy="16" r="7.5" fill="#ffd65c"/><circle cx="16" cy="16" r="11.5" fill="none" stroke="#ffd65c" stroke-width="2.4" stroke-dasharray="3 6.03" stroke-linecap="round"/>';
const MOON = '<path d="M21.5 20.5A9.5 9.5 0 0 1 12.6 7a9.5 9.5 0 1 0 8.9 13.5Z" fill="#dfe6ff"/>';
const cloud = (y, f = '#f4f8fd') => `<path transform="translate(0 ${y})" d="M9 23a5 5 0 0 1-.4-10A7.5 7.5 0 0 1 23 14.2 4.5 4.5 0 0 1 23 23Z" fill="${f}"/>`;
const lines = (c, d) => `<path d="${d}" stroke="${c}" stroke-width="2.3" stroke-linecap="round" fill="none"/>`;
function icon(code, day = 1) {
  const k = kind(code), body = {
    clear: day ? SUN : MOON,
    partly: `<g transform="translate(9 -2) scale(.72)">${day ? SUN : MOON}</g>${cloud(3)}`,
    cloud: `<g transform="translate(9 1) scale(.75)">${cloud(-3, '#a9bed3')}</g>${cloud(3)}`,
    fog: cloud(-3) + lines('#c5d5e5', 'M7 24h18M10 28.5h12'),
    rain: cloud(-3) + lines('#79cdfb', 'M11 24l-1.5 4M17 24l-1.5 4M23 24l-1.5 4'),
    snow: cloud(-3) + lines('#fff', 'M10 25h.01M16 25h.01M22 25h.01M13 29h.01M19 29h.01'),
    storm: cloud(-3, '#cbd7e4') + '<path d="M17 18l-5 7h4l-2 6 7-8h-4l2-5Z" fill="#ffd65c"/>',
  }[k];
  return `<svg class="i" viewBox="0 0 32 32" role="img" aria-label="${WORDS[code] || 'Unknown'}">${body}</svg>`;
}

/* ---------- sky ---------- */
const SKIES = { // top, bottom, far hill, mid hill, near hill, orb
  day: ['#1d5a9e', '#5a97cf', '#4a83b5', '#2f6595', '#1c4a75', '#ffe08a'],
  dusk: ['#3b3a78', '#d9785f', '#9a5570', '#5f3d66', '#372c52', '#ffc27a'],
  night: ['#0a1330', '#2a3c70', '#24345f', '#182449', '#0e1733', '#e6ebff'],
  grey: ['#3a5067', '#6c8297', '#64798d', '#4b6074', '#34475a', '#e9eef2'],
  wet: ['#25384c', '#557087', '#48617a', '#34495e', '#223344', '#c9d5df'],
  snow: ['#3f5876', '#6f8aa7', '#8399b0', '#93a9bf', '#a6bacd', '#f3f6fa'],
  darkgrey: ['#121a2a', '#354358', '#2d3a4e', '#202b3c', '#141c2a', '#b9c4d4'],
};
function paintSky(wx) {
  const now = nowIn(wx), k = kind(wx.current.weather_code), day = wx.current.is_day;
  const d = todayIndex(wx), rise = T(wx.daily.sunrise[d]), set = T(wx.daily.sunset[d]), near = 45 * 60e3;
  const open = k === 'clear' || k === 'partly';
  const name = open ? (Math.min(Math.abs(now - rise), Math.abs(now - set)) < near ? 'dusk' : day ? 'day' : 'night')
    : !day ? 'darkgrey' : k === 'snow' ? 'snow' : k === 'rain' || k === 'storm' ? 'wet' : 'grey';
  setSky(name);
  const night = 864e5 - (set - rise);
  const p = day ? (now - rise) / (set - rise) : (now >= set ? now - set : now - set + 864e5) / night;
  const q = clamp(p || 0, 0, 1), orb = $('#orb').style;
  orb.display = open ? '' : 'none';
  orb.left = 6 + q * 88 + '%';
  orb.top = `calc(var(--top,0px) + ${44 + (1 - Math.sin(q * Math.PI)) ** 1.5 * 330}px)`;
  const c = wx.current.weather_code, a = wx.current.wind_direction_10m * Math.PI / 180;
  // Amounts follow the reported strength; wind is how hard it blows left to right.
  const RAIN = { 51: 60, 53: 90, 55: 130, 56: 70, 57: 120, 61: 110, 63: 190, 65: 320, 66: 110, 67: 260, 80: 120, 81: 210, 82: 340, 95: 260, 96: 320, 99: 360 };
  const SNOW = { 71: 70, 73: 130, 75: 230, 77: 90, 85: 100, 86: 220 };
  Scene.set({
    wind: Math.round(-Math.sin(a) * wx.current.wind_speed_10m),
    tint: !day ? '120,138,170' : name === 'dusk' ? '255,205,185' : open ? '255,255,255' : k === 'rain' || k === 'storm' ? '150,170,190' : '208,219,229',
    clouds: { clear: c === 1 ? 2 : 0, partly: 5, cloud: 10, fog: 4, rain: 9, snow: 8, storm: 12 }[k],
    soft: !day ? .85 : k === 'rain' || k === 'storm' ? .65 : .5,
    fog: k === 'fog' ? 9 : 0, rain: RAIN[c] || 0, snow: SNOW[c] || 0, storm: k === 'storm',
    stars: open && !day ? (k === 'clear' ? 110 : 60) : 0, rays: open && !!day,
  });
}
function setSky(name) {
  const s = SKIES[name];
  ['--a', '--b', '--h1', '--h2', '--h3', '--orb'].forEach((v, i) => document.documentElement.style.setProperty(v, s[i]));
  document.querySelector('meta[name=theme-color]').content = s[0];
}
/* ---------- data ---------- */
const API = 'https://api.open-meteo.com/v1/forecast';
async function getJSON(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
const same = (a, b) => a && b && a.lat === b.lat && a.lon === b.lon;
// Home screen widgets show the city that is open here. Absent when run in a plain browser.
const native = window.FairweatherApp;
const tellWidgets = wx => native?.updateWidgets(current ? JSON.stringify({ name: current.name, lat: current.lat, lon: current.lon, f: fahrenheit }) : '', wx ? JSON.stringify(wx) : '');
const cacheKey = p => `wx.${p.lat},${p.lon}`;
// The rain meter's 15-minute data is an extra: if the service rejects it, still show the forecast.
const forecast = url => getJSON(url + '&minutely_15=precipitation&past_minutely_15=1&forecast_minutely_15=12')
  .catch(e => { if (e.message === 'HTTP 400') return getJSON(url); throw e; });
async function load(place, quiet) {
  const id = ++loadId;
  current = place; store.set('current', place); tellWidgets();
  if (!quiet) {
    openDay = -1;
    const old = store.get(cacheKey(place), null);
    if (old && Date.now() - old.at < 864e5) { state = { ...old, place, stale: true }; render(); }
    else { state = null; $('#app').innerHTML = `<div class="start"><h1>${esc(place.name)}</h1><p>Loading the forecast…</p></div>`; }
  }
  const at = `latitude=${place.lat}&longitude=${place.lon}&timezone=auto`;
  try {
    const [wx, air] = await Promise.all([
      forecast(`${API}?${at}&forecast_days=10&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m`
        + '&hourly=temperature_2m,weather_code,precipitation_probability,precipitation,is_day,visibility,dew_point_2m,uv_index'
        + '&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_sum,precipitation_probability_max'),
      getJSON(`https://air-quality-api.open-meteo.com/v1/air-quality?${at}&current=us_aqi`).catch(() => null),
    ]);
    if (id !== loadId) return;
    state = { place, wx, aqi: air?.current?.us_aqi ?? null, at: Date.now() };
    tellWidgets(wx);
    store.set(cacheKey(place), { wx, aqi: state.aqi, at: state.at });
    render();
  } catch (e) {
    if (id !== loadId) return;
    if (state) { state.stale = 'failed'; render(); }
    else {
      $('#app').innerHTML = `<div class="start"><h1>Can’t get the forecast</h1><p>${e.message === 'HTTP 429' ? 'The free weather service has reached its request limit. Try again later.' : 'The weather service didn’t respond. Check your connection and try again.'}</p>
        <button class="wide" data-do="retry">Try again</button><button class="wide" data-do="sample">See it with sample data</button></div>`;
    }
  }
}

/* ---------- render ---------- */
const todayIndex = wx => Math.max(0, wx.daily.time.findLastIndex(d => T(d) <= nowIn(wx)));
const hourIndex = wx => Math.max(0, wx.hourly.time.findLastIndex(h => T(h) <= nowIn(wx)));

// Sample mode only: [label, weather code, daytime]
const LOOKS = [['Sunny', 0, 1], ['Partly cloudy', 2, 1], ['Overcast', 3, 1], ['Rain', 63, 1], ['Heavy rain', 65, 1], ['Storm', 95, 0], ['Snow', 73, 1], ['Fog', 45, 1], ['Clear night', 0, 0]];
let look = 1;
function setLook(i) { look = i; Object.assign(state.wx.current, { weather_code: LOOKS[i][1], is_day: LOOKS[i][2] }); sampleRain(LOOKS[i][1]); render(); }
// Gives the rain meter something believable for the previewed weather, in mm per 15 minutes.
function sampleRain(code) {
  const wx = state.wx, now = nowIn(wx), q = Math.floor(now / 9e5) * 9e5, k = kind(code);
  const peak = { 65: 2.6, 95: 4.5, 73: .4, 63: .9 }[code] || 0;
  const h = hourIndex(wx);
  wx.hourly.precipitation = wx.hourly.time.map((_, i) => i <= h ? 0 : i < h + 7 ? +(peak * 4 * (.7 + .3 * Math.sin(i))).toFixed(1) : i > h + 12 && i < h + 16 ? 1.2 : 0);
  wx.minutely_15 = { time: [], precipitation: [] };
  for (let i = -1; i < 12; i++) {
    wx.minutely_15.time.push(new Date(q + i * 9e5).toISOString().slice(0, 16));
    wx.minutely_15.precipitation.push(k === 'partly' ? [0, 0, 0, 0, .25, .5, .4, .2][i + 1] || 0 : peak * (.75 + .25 * Math.sin(i * 1.3)));
  }
}
function render() {
  if (!state) return;
  const { wx, place, aqi } = state, c = wx.current, D = wx.daily, H = wx.hourly, t = todayIndex(wx), h = hourIndex(wx);
  paintSky(wx);
  $('#unit').textContent = fahrenheit ? '°F' : '°C';
  const note = state.sample ? 'Sample data, not real weather'
    : state.stale === 'failed' ? `Couldn’t refresh. Last updated ${new Date(state.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : '';
  const scroll = $('.hours')?.scrollLeft || 0, lookScroll = $('.looks')?.scrollLeft || 0;

  const wet = H.precipitation_probability.slice(h, h + 25).some(p => p >= 10);
  let hours = '';
  for (let i = h; i < Math.min(h + 25, H.time.length); i++) {
    hours += `<div><small>${i === h ? 'Now' : fmt(T(H.time[i]), { hour: 'numeric' })}</small>${icon(i === h ? c.weather_code : H.weather_code[i], i === h ? c.is_day : H.is_day[i])}
      ${wet ? `<span class="pr">${H.precipitation_probability[i] >= 10 ? H.precipitation_probability[i] + '%' : ''}</span>` : ''}<span>${deg(i === h ? c.temperature_2m : H.temperature_2m[i])}</span></div>`;
  }

  const idx = D.time.map((_, i) => i).filter(i => i >= t && D.temperature_2m_max[i] != null);
  const lo = Math.min(...idx.map(i => D.temperature_2m_min[i])), hi = Math.max(...idx.map(i => D.temperature_2m_max[i]));
  const pos = v => clamp((v - lo) / (hi - lo || 1) * 100, 0, 100);
  const days = idx.map(i => {
    const a = D.temperature_2m_min[i], b = D.temperature_2m_max[i], p = D.precipitation_probability_max[i];
    return `<div class="day"><button class="row" data-day="${i}" aria-expanded="${openDay === i}">
      <span>${i === t ? 'Today' : fmt(T(D.time[i]), { weekday: 'short' })}</span>
      <span class="ic">${icon(D.weather_code[i])}${p >= 10 ? `<span class="pr">${p}%</span>` : ''}</span>
      <span class="lo">${deg(a)}</span>
      <span class="track"><span class="fill" style="left:${pos(a)}%;width:max(7px,${pos(b) - pos(a)}%);background:${heatBar(a, b)}"></span>${i === t ? `<span class="dot" style="left:${pos(c.temperature_2m)}%"></span>` : ''}</span>
      <span class="hi">${deg(b)}</span></button>${openDay === i ? dayDetail(wx, i) : ''}</div>`;
  }).join('');

  $('#app').innerHTML = `<section class="now"><h1>${esc(place.name)}</h1><div class="t">${deg(c.temperature_2m)}</div>
      <p class="c">${WORDS[c.weather_code] || ''}</p><p class="c">High ${deg(D.temperature_2m_max[t])}, low ${deg(D.temperature_2m_min[t])}</p>${note ? `<p class="note">${note}</p>` : ''}
      ${state.sample ? `<div class="looks" role="group" aria-label="Preview weather">${LOOKS.map((l, i) => `<button class="pill" data-look="${i}" aria-pressed="${i === look}">${l[0]}</button>`).join('')}</div>` : ''}</section>
    <div class="grid"><section class="card full"><h2>Next 24 hours</h2><div class="hours" tabindex="0" aria-label="Hourly forecast">${hours}</div></section>
    <section class="card full days"><h2>${idx.length}-day forecast</h2>${days}</section>${tiles(wx, t, h, aqi)}</div>
    <footer>Weather data by <a href="https://open-meteo.com/">Open-Meteo.com</a></footer>`;
  $('.hours').scrollLeft = scroll;
  if ($('#rain').open) $('#rainBody').innerHTML = rainSheet(wx);
  if ($('.looks')) $('.looks').scrollLeft = lookScroll;
}

function dayDetail(wx, i) {
  const H = wx.hourly, day = wx.daily.time[i], ix = H.time.map((s, n) => n).filter(n => H.time[n].startsWith(day) && H.temperature_2m[n] != null);
  if (ix.length < 2) return '';
  const v = ix.map(n => H.temperature_2m[n]), lo = Math.min(...v), hi = Math.max(...v);
  const x = n => 14 + n / (v.length - 1) * 292, y = a => 78 - (a - lo) / (hi - lo || 1) * 52;
  const line = v.map((a, n) => `${n ? 'L' : 'M'}${x(n).toFixed(1)} ${y(a).toFixed(1)}`).join('');
  const stops = v.map((a, n) => `<stop offset="${n / (v.length - 1)}" stop-color="${heat(a)}"/>`).join('');
  const mark = n => `<circle cx="${x(n)}" cy="${y(v[n])}" r="4" fill="#fff"/><text x="${clamp(x(n), 22, 298)}" y="${y(v[n]) - 9}" text-anchor="middle">${deg(v[n])}</text>`;
  const ticks = [0, 6, 12, 18].filter(n => n < v.length).map(n => `<text x="${x(n)}" y="104" text-anchor="${n ? 'middle' : 'start'}" opacity=".85">${fmt(T(H.time[ix[n]]), { hour: 'numeric' })}</text>`).join('');
  const D = wx.daily;
  return `<div class="more"><svg viewBox="0 0 320 110" fill="#fff" font-size="12" role="img" aria-label="Hourly temperature, ${deg(lo)} to ${deg(hi)}">
    <defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="14" x2="306" y1="0" y2="0">${stops}</linearGradient></defs>
    <path d="${line}" fill="none" stroke="url(#g)" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"/>${mark(v.indexOf(hi))}${mark(v.indexOf(lo))}${ticks}</svg>
    <p>${WORDS[D.weather_code[i]] || ''}. ${D.precipitation_sum[i] > 0 ? rain(D.precipitation_sum[i]) + ' of precipitation expected.' : 'No precipitation expected.'} Sunrise ${clock(T(D.sunrise[i]))}, sunset ${clock(T(D.sunset[i]))}.</p></div>`;
}

/* ---------- rain meter ---------- */
// Rates in mm per hour. Light, moderate and heavy each get a third of the height,
// so drizzle is still visible and a downpour still fits.
const BANDS = [0, 2.5, 7.6, 30];
const WET = 0.1;
function level(r) {
  if (r < WET) return 0;
  const i = r < BANDS[1] ? 0 : r < BANDS[2] ? 1 : 2;
  return Math.min(1, (i + (r - BANDS[i]) / (BANDS[i + 1] - BANDS[i])) / 3);
}
// 60 one-minute rates, or null when the forecast doesn't reach. Each 15-minute total
// covers the time before its stamp, so its rate belongs to the middle of that slot.
function nextHour(wx, now) {
  const m = wx.minutely_15;
  if (!m?.time) return null;
  const pts = m.time.map((s, i) => [T(s) - 7.5 * 60e3, m.precipitation[i]]).filter(p => p[1] != null).map(p => [p[0], p[1] * 4]);
  const out = [];
  for (let i = 0; i < 60; i++) {
    const at = now + i * 60e3, k = pts.findIndex(p => p[0] >= at);
    if (k < 1) return null;
    const [a, b] = [pts[k - 1], pts[k]];
    out.push(a[1] + (b[1] - a[1]) * (at - a[0]) / (b[0] - a[0]));
  }
  return out;
}
function rainWords(r, noun) {
  const wet = r.map(v => v >= WET), about = i => i < 3 ? 'in a few minutes' : `in about ${Math.max(5, Math.round(i / 5) * 5)} minutes`;
  if (!wet.includes(true)) return `No ${noun.toLowerCase()} expected in the next hour`;
  if (!wet.includes(false)) return `${noun} for the next hour`;
  if (wet[0]) { const stop = wet.indexOf(false); return `${noun} stopping ${about(stop)}${wet.indexOf(true, stop) > 0 ? ', then starting again' : ''}`; }
  const go = wet.indexOf(true), end = wet.indexOf(false, go);
  return `${noun} starting ${about(go)}${end > 0 ? `, lasting about ${Math.max(5, Math.round((end - go) / 5) * 5)} minutes` : ''}`;
}
function rainSheet(wx) {
  const H = wx.hourly, now = nowIn(wx), h = hourIndex(wx), r = nextHour(wx, now), snow = kind(wx.current.weather_code) === 'snow', noun = snow ? 'Snow' : 'Rain';
  const X = 2, W = 296, top = 8, base = 128, tall = base - top;
  const defs = '<defs><linearGradient id="wet" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="128" y2="8"><stop stop-color="#7fe3e0"/><stop offset=".45" stop-color="#4aa8f5"/><stop offset="1" stop-color="#a884ff"/></linearGradient></defs>';
  const grid = ['Light', 'Moderate', 'Heavy'].map((n, i) => { const y = base - tall * (i + 1) / 3; return `<path d="M${X} ${y}H${X + W}" stroke="#fff" stroke-opacity=".22"/><text x="${X + W + 6}" y="${y + tall / 6 + 4}" opacity=".8">${n}</text>`; }).join('');
  const floor = `<path d="M${X} ${base}H${X + W}" stroke="#fff" stroke-opacity=".5"/>`;
  let first;
  if (r) {
    const step = W / 60, bars = r.map((v, i) => { const y = Math.max(3, level(v) * tall); return v < WET ? '' : `<rect x="${X + i * step + 1}" y="${base - y}" width="${step - 2.2}" height="${y}" rx="1.8"/>`; }).join('');
    let ticks = `<text x="${X}" y="148" font-weight="700">Now</text>`;
    for (let i = 1; i < 60; i++) {
      const at = Math.floor(now / 60e3) * 60e3 + i * 60e3, x = X + i * step;
      if (at % (15 * 60e3) === 0) ticks += `<path d="M${x} ${base}v5" stroke="#fff"/>${i > 9 ? `<text x="${x}" y="148" text-anchor="middle" opacity=".85">${clock(at)}</text>` : ''}`;
    }
    first = `<p class="say">${rainWords(r, noun)}</p><svg class="meter" viewBox="0 0 360 154" fill="#fff" font-size="12" role="img" aria-label="${noun} intensity over the next hour, peak ${rain(Math.max(...r))} per hour">${defs}<g fill="url(#wet)">${bars}</g>${grid}${floor}${ticks}</svg>`;
  } else first = '<p class="say">The next-hour forecast isn’t available right now</p>';

  let later = '';
  if (H.precipitation) {
    const v = H.precipitation.slice(h + 1, h + 25).map(x => x ?? 0), step = W / 24, sum = v.reduce((a, b) => a + b, 0);
    // Hourly totals share the scale above: millimetres in an hour are millimetres per hour.
    const bars = v.map((x, i) => x < WET ? '' : `<rect x="${X + i * step + 2}" y="${base - Math.max(3, level(x) * tall)}" width="${step - 4}" height="${Math.max(3, level(x) * tall)}" rx="3"/>`).join('');
    const ticks = [0, 6, 12, 18].map(i => `<text x="${X + i * step}" y="148" opacity=".85">${fmt(T(H.time[h]) + i * 36e5, { hour: 'numeric' })}</text>`).join('');
    later = `<h3>Next 24 hours: ${sum < WET ? 'dry' : `${rain(sum)} in total`}</h3>${sum < WET ? '' : `<svg class="meter" viewBox="0 0 360 154" fill="#fff" font-size="12" role="img" aria-label="Hourly precipitation, ${rain(sum)} in total">${defs}<g fill="url(#wet)">${bars}</g>${grid}${floor}${ticks}</svg>`}`;
  }
  return `${first}${later}<p class="fine">${state.sample ? 'Sample data, not real weather. ' : ''}The next hour is estimated from 15-minute forecast steps, not live radar.</p>`;
}

function tiles(wx, t, h, aqi) {
  const c = wx.current, D = wx.daily, H = wx.hourly, tile = (n, b) => `<section class="card tile"><h2>${n}</h2>${b}</section>`;
  const band = (v, list) => list.find(b => v <= b[0])[1];
  const gauge = (p, g) => `<div class="scale" style="background:linear-gradient(90deg,${g})"><span class="dot" style="left:${clamp(p, 3, 97)}%"></span></div>`;
  const uv = Math.round(H.uv_index[h] ?? 0), uvMax = Math.round(D.uv_index_max[t] ?? 0);
  const feel = Math.round(conv(c.apparent_temperature)) - Math.round(conv(c.temperature_2m));
  const now = nowIn(wx), rise = T(D.sunrise[t]), set = T(D.sunset[t]), k = (now - rise) / (set - rise), up = k > 0 && k < 1;
  const a = Math.PI * (1 - clamp(k, 0, 1)), vis = H.visibility[h];
  const nextSun = now < rise ? ['Sunrise', rise, 'Sunset', set] : now < set ? ['Sunset', set, 'Sunrise', rise] : ['Sunrise', T(D.sunrise[t + 1] || D.sunrise[t]), 'Sunset', T(D.sunset[t + 1] || D.sunset[t])];
  const from = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(c.wind_direction_10m / 45) % 8];
  const out = [];
  if (aqi != null) out.push(tile('Air quality', `<div class="big">${Math.round(aqi)}</div>${gauge(aqi / 3, '#4fd08b,#f5d34f,#fb9642,#ec5552,#a24bb5')}<p>${band(aqi, [[50, 'Good'], [100, 'Moderate'], [150, 'Unhealthy for sensitive groups'], [200, 'Unhealthy'], [300, 'Very unhealthy'], [1e9, 'Hazardous']])} (US AQI)</p>`));
  out.push(tile('UV index', `<div class="big">${uv}</div>${gauge(uv / 11 * 100, '#4fd08b,#f5d34f,#fb9642,#ec5552,#a24bb5')}<p>${band(uv, [[2, 'Low'], [5, 'Moderate'], [7, 'High'], [10, 'Very high'], [1e9, 'Extreme']])} now, peaks at ${uvMax} today</p>`));
  out.push(tile('Wind', `<div class="big">${speed(c.wind_speed_10m)} <small>${speedUnit()}</small></div>
    <svg width="72" height="72" viewBox="-36 -36 72 72" role="img" aria-label="Wind from ${from}"><circle r="32" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="3" stroke-dasharray="1.5 6.88"/>
    <path transform="rotate(${c.wind_direction_10m + 180})" d="M0-24 8-9H2V22H-2V-9H-8Z" fill="#fff"/></svg><p>From ${from}, gusts ${speed(c.wind_gusts_10m)}</p>`));
  out.push(tile(nextSun[0], `<div class="big">${clock(nextSun[1])}</div><svg width="130" height="60" viewBox="0 0 130 60" aria-hidden="true"><path d="M13 52A52 46 0 0 1 117 52" fill="none" stroke="#ffd98a" stroke-opacity=".7" stroke-width="3"/>
    <path d="M2 52H128" stroke="#fff" stroke-opacity=".5" stroke-width="2"/>${up ? `<circle cx="${65 + 52 * Math.cos(a)}" cy="${52 - 46 * Math.sin(a)}" r="7" fill="#ffd65c"/>` : ''}</svg><p>${nextSun[2]} ${clock(nextSun[3])}</p>`));
  out.push(tile('Feels like', `<div class="big">${deg(c.apparent_temperature)}</div><p>${Math.abs(feel) < 2 ? 'Close to the actual temperature' : feel > 0 ? `${feel}° warmer than the actual temperature` : `${-feel}° colder than the actual temperature`}</p>`));
  out.push(`<button class="card tile tap" data-do="rain" aria-haspopup="dialog"><span class="h">Precipitation</span><span class="big">${rain(D.precipitation_sum[t] ?? 0)}</span><span class="p">Total for today. Tomorrow: ${rain(D.precipitation_sum[t + 1] ?? 0)}<b>See the next hour</b></span></button>`);
  out.push(tile('Humidity', `<div class="big">${Math.round(c.relative_humidity_2m)}%</div><p>The dew point is ${deg(H.dew_point_2m[h])}</p>`));
  out.push(vis != null ? tile('Visibility', `<div class="big">${fahrenheit ? Math.round(vis / 1609) + ' <small>mi</small>' : (vis < 10000 ? (vis / 1000).toFixed(1) : Math.round(vis / 1000)) + ' <small>km</small>'}</div><p>${vis >= 10000 ? 'Clear view' : vis >= 4000 ? 'Some haze' : 'Poor visibility'}</p>`)
    : '');
  if (aqi == null || vis == null) out.push(tile('Pressure', `<div class="big">${Math.round(c.pressure_msl)} <small>hPa</small></div><p>At sea level</p>`));
  return out.join('');
}

/* ---------- places ---------- */
let found = [], searchTimer, searchId = 0;
function listPlaces(items, saved) {
  found = items;
  $('#results').innerHTML = items.map((p, i) => `<li><button class="go" data-i="${i}"><b>${esc(p.name)}</b><small>${esc(p.sub || '')}</small></button>${saved ? `<button class="rm" data-rm="${i}" aria-label="Remove ${esc(p.name)}">Remove</button>` : ''}</li>`).join('');
}
function openPlaces() {
  $('#q').value = ''; $('#msg').textContent = places.length ? 'Saved' : 'Cities you open are saved here.';
  listPlaces(places, true);
  if (!$('#places').open) $('#places').showModal();
}
function choose(p) {
  if (!places.some(x => same(x, p))) { places = p.here ? [p, ...places.filter(x => !x.here)] : [...places, p]; store.set('places', places); }
  $('#places').close();
  load(p);
}
async function search(q) {
  const id = ++searchId;
  $('#msg').textContent = 'Searching…';
  try {
    const r = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?count=8&language=en&name=${encodeURIComponent(q)}`);
    if (id !== searchId) return;
    const items = (r.results || []).map(p => ({ name: p.name, sub: [p.admin1, p.country].filter(Boolean).join(', '), lat: p.latitude, lon: p.longitude }));
    $('#msg').textContent = items.length ? '' : `No places match “${q}”.`;
    listPlaces(items);
  } catch { if (id === searchId) $('#msg').textContent = 'Search isn’t available right now. Check your connection.'; }
}
function locate() {
  openPlaces();
  if (!navigator.geolocation) { $('#msg').textContent = 'This browser can’t share your location. Search for a city instead.'; return; }
  $('#msg').textContent = 'Finding you…';
  navigator.geolocation.getCurrentPosition(
    g => choose({ name: 'My location', sub: 'Current location', here: true, lat: +g.coords.latitude.toFixed(2), lon: +g.coords.longitude.toFixed(2) }),
    () => { $('#msg').textContent = 'Location is off or blocked. Search for a city instead.'; }, { timeout: 12000, maximumAge: 6e5 });
}
$('#q').addEventListener('input', e => {
  clearTimeout(searchTimer); searchId++;
  const q = e.target.value.trim();
  if (q.length < 2) { $('#msg').textContent = places.length ? 'Saved' : ''; listPlaces(places, true); return; }
  searchTimer = setTimeout(search, 300, q);
});
$('#results').addEventListener('click', e => {
  const go = e.target.closest('[data-i]'), rm = e.target.closest('[data-rm]');
  if (go) choose(found[go.dataset.i]);
  if (rm) {
    const p = places[rm.dataset.rm];
    places = places.filter(x => x !== p); store.set('places', places);
    try { localStorage.removeItem('fw.' + cacheKey(p)); } catch {}
    if (same(p, current)) { if (places[0]) load(places[0]); else { loadId++; current = null; state = null; store.set('current', null); tellWidgets(); welcome(); } }
    openPlaces();
  }
});
$('#openPlaces').onclick = openPlaces;
$('#closeRain').onclick = () => $('#rain').close();
$('#rain').onclick = e => { if (e.target === $('#rain')) $('#rain').close(); };
$('#closePlaces').onclick = () => $('#places').close();
$('#locate').onclick = locate;
$('#unit').onclick = () => { fahrenheit = !fahrenheit; store.set('f', fahrenheit); tellWidgets(); $('#unit').textContent = fahrenheit ? '°F' : '°C'; render(); };
$('#app').addEventListener('click', e => {
  const day = e.target.closest('[data-day]'), act = e.target.closest('[data-do]')?.dataset.do;
  if (day) { const i = +day.dataset.day; openDay = openDay === i ? -1 : i; render(); $(`[data-day="${i}"]`)?.focus({ preventScroll: true }); }
  const l = e.target.closest('[data-look]');
  if (l) { setLook(+l.dataset.look); $(`[data-look="${look}"]`).focus({ preventScroll: true }); }
  if (act === 'rain') { $('#rainBody').innerHTML = rainSheet(state.wx); $('#rain').showModal(); $('#rain').scrollTop = 0; }
  if (act === 'retry') load(current);
  if (act === 'search') { openPlaces(); $('#q').focus(); }
  if (act === 'locate') locate();
  if (act === 'sample') showSample();
});
function showSample() {
  loadId++; state = { place: { name: 'Sample City' }, wx: sample(), aqi: 42, at: Date.now(), sample: true }; openDay = -1; setLook(1);
}
$('#addWidget').hidden = !native?.canAddWidget();
$('#addWidget').onclick = () => native.addWidget();
$('#preview').onclick = () => { $('#places').close(); showSample(); scrollTo(0, 0); };
function welcome() {
  Scene.set({ clouds: 4, soft: .5, rays: true }); setSky('day');
  Object.assign($('#orb').style, { display: '', left: '80%', top: '14%' });
  $('#app').innerHTML = `<div class="start"><h1>Fairweather</h1><p>Pick a place to see its forecast.</p>
    <button class="wide" data-do="locate">Use my current location</button><button class="wide" data-do="search">Search for a city</button><button class="wide" data-do="sample">See it with sample data</button></div>`;
}

/* ---------- sample forecast, same shape as the API ---------- */
function sample() {
  const off = -new Date().getTimezoneOffset() * 60, now = Date.now() + off * 1000, d0 = Math.floor(now / 864e5) * 864e5;
  const iso = ms => new Date(ms).toISOString().slice(0, 16), los = [12, 13, 11, 9, 7, 8, 12, 15, 17, 16], his = [21, 24, 19, 14, 13, 17, 22, 27, 31, 28];
  const codes = [2, 0, 61, 63, 80, 3, 1, 0, 0, 95], prob = [5, 0, 65, 90, 55, 10, 0, 0, 0, 60], hr = Math.floor((now - d0) / 36e5);
  const temp = n => { const d = Math.floor(n / 24); return +(los[d] + (his[d] - los[d]) * (1 - Math.cos(((n % 24) - 4 + 24) % 24 / 24 * 2 * Math.PI)) / 2).toFixed(1); };
  const N = [...Array(240).keys()], day = n => +(n % 24 >= 6 && n % 24 < 20);
  return { utc_offset_seconds: off,
    current: { temperature_2m: temp(hr), relative_humidity_2m: 58, apparent_temperature: temp(hr) - 2, is_day: day(hr), weather_code: 2, pressure_msl: 1016, wind_speed_10m: 14, wind_direction_10m: 230, wind_gusts_10m: 27 },
    hourly: { time: N.map(n => iso(d0 + n * 36e5)), temperature_2m: N.map(temp), weather_code: N.map(n => codes[Math.floor(n / 24)]), precipitation_probability: N.map(n => prob[Math.floor(n / 24)]), precipitation: N.map(() => 0),
      is_day: N.map(day), visibility: N.map(() => 24000), dew_point_2m: N.map(() => 9), uv_index: N.map(n => day(n) * 6 * Math.sin((n % 24 - 6) / 14 * Math.PI)) },
    daily: { time: his.map((_, i) => iso(d0 + i * 864e5).slice(0, 10)), weather_code: codes, temperature_2m_max: his, temperature_2m_min: los, sunrise: his.map((_, i) => iso(d0 + i * 864e5 + 6 * 36e5)),
      sunset: his.map((_, i) => iso(d0 + i * 864e5 + 20 * 36e5)), uv_index_max: his.map(() => 6), precipitation_sum: [0, 0, 4.2, 12.6, 3.1, 0, 0, 0, 0, 7.4], precipitation_probability_max: prob } };
}

/* ---------- start ---------- */
$('#unit').textContent = fahrenheit ? '°F' : '°C';
if (current) load(current); else welcome();
const refresh = () => { if (!document.hidden && current && !state?.sample && (!state || Date.now() - state.at > 15 * 60e3)) load(current, true); };
document.addEventListener('visibilitychange', () => { if (!document.hidden) { refresh(); } });
setInterval(refresh, 5 * 60e3);
// The sun belongs to the top of the page, so it fades as the cards scroll over it.
addEventListener('scroll', () => { $('#orb').style.opacity = clamp(1 - scrollY / 160, 0, 1); }, { passive: true });
// Called by the Android back button. Returns true if there was something to close.
window.goBack = () => {
  if ($('#rain').open) { $('#rain').close(); return true; }
  if ($('#places').open) { $('#places').close(); return true; }
  if (openDay >= 0) { openDay = -1; render(); return true; }
  if (state?.sample && current) { load(current); return true; }
  return false;
};
