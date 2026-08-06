/* ============================================================
 * UI + live-data glue — app.js
 * (all sizing physics lives in sizing.js)
 * ============================================================ */
'use strict';

const S = window.AerostatSizing;
const REF = window.AerostatReference;

const API = {
    GEOCODE: 'https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=en&q=',
    // One call returns model elevation + ground weather + pressure-level weather
    FORECAST: (lat, lon, level) =>
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
        `&hourly=temperature_2m,relative_humidity_2m,temperature_${level}hPa,relative_humidity_${level}hPa` +
        `&forecast_days=1&timezone=auto`
};

// ── DOM ──────────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const cityInput = $('cityInput'), altitudeInput = $('altitudeInput'),
    payloadInput = $('payloadInput'), enduranceInput = $('enduranceInput'),
    powerInput = $('powerInput'), heliumPriceInput = $('heliumPriceInput'),
    atmosphereMode = $('atmosphereMode'),
    calculateBtn = $('calculateBtn'), resetBtn = $('resetBtn'),
    resultsCard = $('resultsCard'), errorMessage = $('errorMessage'),
    warnMessage = $('warnMessage');

calculateBtn.addEventListener('click', run);
resetBtn.addEventListener('click', resetForm);

function showError(msg) {
    errorMessage.textContent = msg;
    errorMessage.style.display = 'block';
    resultsCard.classList.add('hidden');
}
function showWarn(msg) {
    warnMessage.textContent = msg;
    warnMessage.style.display = 'block';
}
function clearMessages() {
    errorMessage.style.display = 'none';
    warnMessage.style.display = 'none';
}
const fmt = (n, dec = 2) => Number(n).toLocaleString('en-IN',
    { minimumFractionDigits: dec, maximumFractionDigits: dec });
const fmtCost = n => '₹ ' + Number(n).toLocaleString('en-IN',
    { maximumFractionDigits: 0 });

// ── Location + weather ───────────────────────────────────────
async function geocode(city) {
    const res = await fetch(API.GEOCODE + encodeURIComponent(city),
        { headers: { 'Accept': 'application/json' } });
    if (!res.ok) throw new Error('Geocoding service unavailable — try again.');
    const data = await res.json();
    if (!data || data.length === 0) throw new Error(`City "${city}" not found.`);
    const { lat, lon, display_name } = data[0];
    const parts = display_name.split(', ');
    return {
        lat: +lat, lon: +lon,
        name: parts[0], country: parts[parts.length - 1]
    };
}

function nearestPressureLevel(hPa) {
    const levels = [1000, 975, 950, 925, 900, 850, 800, 700, 600, 500, 400, 300];
    return levels.reduce((p, c) => Math.abs(c - hPa) < Math.abs(p - hPa) ? c : p);
}

/** Fetch elevation + (optionally used) live weather in one call. */
async function fetchSiteData(lat, lon, totalAltGuess_m) {
    const level = nearestPressureLevel(S.isaPressure(totalAltGuess_m) / 100);
    const res = await fetch(API.FORECAST(lat, lon, level));
    if (!res.ok) throw new Error('Weather/elevation service unavailable — try again.');
    const data = await res.json();
    const elevation = (typeof data.elevation === 'number') ? data.elevation : 0;

    let live = null;
    try {
        const h = data.hourly;
        // robust "current hour" index in the site's local time
        const nowLocal = new Date(Date.now() + (data.utc_offset_seconds || 0) * 1000)
            .toISOString().slice(0, 13) + ':00';
        let idx = h.time.findIndex(t => t === nowLocal);
        if (idx < 0) idx = 0;                       // fix: findIndex(-1) bug
        const tAlt = h[`temperature_${level}hPa`]?.[idx];
        const rhAlt = h[`relative_humidity_${level}hPa`]?.[idx];
        const tGnd = h.temperature_2m?.[idx];
        const rhGnd = h.relative_humidity_2m?.[idx];
        if ([tAlt, rhAlt, tGnd, rhGnd].every(v => typeof v === 'number')) {
            live = {
                alt: { T_K: tAlt + 273.15, RH: rhAlt },
                gnd: { T_K: tGnd + 273.15, RH: rhGnd },
                level
            };
        }
    } catch { /* fall back to ISA */ }
    return { elevation, live };
}

// ── Helpers ──────────────────────────────────────────────────
function crewEstimate(V) {
    if (V <= 600) return '2–4';
    if (V <= 3000) return '4–6';
    return '8–15';
}

function closestTCOM(V) {
    // compare in the volume domain: re-solve each TCOM model at ISA
    let best = null;
    for (const t of REF.TCOM) {
        const airAlt = S.airState(t.alt_m), airGnd = S.airState(0);
        const sol = S.solve(airAlt, airGnd, {
            AGL: t.alt_m, payload_kg: t.payload_kg,
            endurance_days: t.endurance_d, power_kW: t.power_kW
        });
        if (!sol.ok) continue;
        const d = Math.abs(Math.log(sol.V / V));
        if (!best || d < best.d) best = { t, d, V_model: sol.V };
    }
    return best;
}

// ── Main ─────────────────────────────────────────────────────
async function run() {
    clearMessages();
    const origText = calculateBtn.textContent;
    calculateBtn.textContent = 'Fetching & Calculating…';
    calculateBtn.disabled = true;
    resultsCard.classList.add('hidden');

    try {
        const cityName = cityInput.value.trim();
        const AGL = parseFloat(altitudeInput.value);
        const payload_kg = parseFloat(payloadInput.value);
        const endurance_days = parseFloat(enduranceInput.value);
        const power_kW = parseFloat(powerInput.value) || 0;
        const heliumPrice = parseFloat(heliumPriceInput.value);
        const mode = atmosphereMode.value;

        if (!cityName) throw new Error('Please enter a city / location.');
        if (isNaN(AGL) || AGL < 50 || AGL > 7000)
            throw new Error('Enter an altitude above ground between 50 and 7,000 m.');
        if (isNaN(payload_kg) || payload_kg <= 0)
            throw new Error('Enter a valid payload weight (kg).');
        if (isNaN(endurance_days) || endurance_days < 1 || endurance_days > 90)
            throw new Error('Enter an endurance between 1 and 90 days.');
        if (isNaN(heliumPrice) || heliumPrice < 0)
            throw new Error('Enter a valid helium price (₹/m³).');

        const loc = await geocode(cityName);
        let site = await fetchSiteData(loc.lat, loc.lon, AGL + 200);
        const elevation = site.elevation;
        const totalAlt = elevation + AGL;
        // high-elevation sites (e.g. Leh): redo weather at the right pressure level
        if (mode === 'live' && site.live &&
            nearestPressureLevel(S.isaPressure(totalAlt) / 100) !== site.live.level) {
            site = await fetchSiteData(loc.lat, loc.lon, totalAlt);
        }
        $('resultHeader').textContent = `Results — ${loc.name}, ${loc.country}`;

        // ── atmosphere by mode ──
        let airGnd, airAlt, sourceNote;
        if (mode === 'live' && site.live) {
            airGnd = S.airState(elevation, site.live.gnd);
            airAlt = S.airState(totalAlt, site.live.alt);
            sourceNote = `Atmosphere: live Open-Meteo data (${site.live.level} hPa level) — ` +
                `${loc.name}. Results vary with today's weather.`;
        } else if (mode === 'hot') {
            airGnd = S.airState(elevation, { dT: 15, RH: 60 });
            airAlt = S.airState(totalAlt, { dT: 15, RH: 60 });
            sourceNote = 'Atmosphere: hot-day design conditions (ISA +15°C, 60% RH).';
        } else {
            airGnd = S.airState(elevation);
            airAlt = S.airState(totalAlt);
            sourceNote = 'Atmosphere: ISA standard (TCOM datasheet conditions).' +
                (mode === 'live' ? ' Live weather unavailable — fell back to ISA.' : '');
        }

        if (totalAlt > 5500)
            showWarn('Design altitude above ~5,500 m MSL is outside the calibration ' +
                'range (TCOM tops out at ~4,900 m); treat results as extrapolation.');

        // ── solve ──
        const mission = { AGL, payload_kg, endurance_days, power_kW };
        const sol = S.solve(airAlt, airGnd, mission);
        if (!sol.ok) throw new Error(sol.reason);
        const r = sol.result, geo = r.geo;

        // ── site & atmosphere ──
        $('resElevation').textContent = fmt(elevation, 0);
        $('resDesignAlt').textContent = fmt(totalAlt, 0);
        $('resAtmos').textContent =
            `${(airAlt.T - 273.15).toFixed(1)}°C / ${(airAlt.P / 100).toFixed(0)} hPa`;
        $('resUnitLift').textContent = fmt(r.u, 3);

        // ── envelope ──
        $('resVolume').textContent = fmt(geo.V, 0);
        $('resLength').textContent = fmt(geo.L, 1);
        $('resFineness').textContent = `m — fineness L/D ${geo.LD.toFixed(2)}`;
        $('resDiameter').textContent = fmt(geo.D, 1);
        $('resSurface').textContent = fmt(geo.S, 0);
        $('resGsm').textContent = fmt(r.gsm, 0);
        $('resBallonetVol').textContent = fmt(r.Vb, 0);
        $('resBallonetPct').textContent =
            `m³ (${(100 * r.Vb / geo.V).toFixed(0)}% of hull at ground)`;

        // ── mass budget table ──
        const rows = [
            ['Gross static lift (ballonet empty)', r.GL, ''],
            ['− Envelope (fabric, seams, doublers)', -r.m_env, ''],
            ['− Fins & empennage', -r.m_fin, ''],
            ['− Ballonet', -r.m_ball, ''],
            ['− Suspension, nose & rigging', -r.m_susp, ''],
            ['− Airborne systems (blower, valves, lights)', -r.m_sys, ''],
            ['− Tether (airborne weight)', -r.m_teth, `${fmt(r.L_teth, 0)} m`],
            ['− Free lift margin (min + He make-up)', -r.FL,
                `${fmt(r.FL_min, 0)} + ${fmt(r.FL_makeup, 0)} kg`],
            ['= Payload capacity', r.payload, 'target met']
        ];
        $('massTable').innerHTML =
            '<tr><th>Item</th><th>kg</th><th>note</th></tr>' +
            rows.map(([label, kg, note], i) =>
                `<tr${i === rows.length - 1 ? ' class="total"' : ''}>` +
                `<td>${label}</td><td>${fmt(Math.abs(kg), 1)}</td><td>${note}</td></tr>`
            ).join('');

        // ── tether ──
        $('resTetherLen').textContent = fmt(r.L_teth, 0);
        $('resTetherGpm').textContent = fmt(r.gpm, 0);
        $('resTension').textContent = fmt(r.T_design_kN, 1);
        $('resMBL').textContent = fmt(r.MBL_kN, 1);

        // ── helium & cost ──
        const he = S.helium(geo.V, r.sigma, r.leak_m3day, endurance_days, heliumPrice);
        $('resInitialVol').textContent = fmt(he.fill_m3, 0);
        $('resFillPct').textContent =
            `m³ at ground (${(100 * r.sigma).toFixed(0)}% of hull)`;
        $('resInitialCost').textContent = fmtCost(he.fill_cost);
        $('resLeakRate').textContent = fmt(r.leak_m3day, 1);
        $('resTopupVol').textContent = fmt(he.topup_m3, 1);
        $('resTopupCost').textContent = fmtCost(he.topup_cost);

        // ── ops guidance ──
        const wind = S.windClass(geo.V);
        $('resWindOp').textContent = wind.op_kt;
        $('resWindSurv').textContent = wind.surv_kt;
        $('resCrew').textContent = crewEstimate(geo.V);

        // ── TCOM comparison ──
        const best = closestTCOM(geo.V);
        if (best) {
            const t = best.t;
            $('cmpTcomTitle').textContent = t.name;
            $('cmpYours').innerHTML =
                `<div><span>Hull volume:</span> ${fmt(geo.V, 0)} m³</div>` +
                `<div><span>Length:</span> ${fmt(geo.L, 1)} m</div>` +
                `<div><span>Payload:</span> ${fmt(payload_kg, 0)} kg @ ${fmt(AGL, 0)} m AGL</div>` +
                `<div><span>Endurance:</span> ${endurance_days} days</div>`;
            $('cmpTcom').innerHTML =
                `<div><span>Model volume (est.):</span> ${fmt(best.V_model, 0)} m³</div>` +
                `<div><span>Length:</span> ${fmt(t.length_m, 1)} m</div>` +
                `<div><span>Payload:</span> ${fmt(t.payload_kg, 0)} kg @ ${fmt(t.alt_m, 0)} m</div>` +
                `<div><span>Endurance:</span> ${t.endurance_d} days · wind ${t.wind}</div>`;
        }

        $('resDataSource').textContent = sourceNote;
        resultsCard.classList.remove('hidden');

    } catch (err) {
        showError(err.message);
        console.error(err);
    } finally {
        calculateBtn.textContent = origText;
        calculateBtn.disabled = false;
    }
}

function resetForm() {
    cityInput.value = 'Mumbai';
    altitudeInput.value = '';
    payloadInput.value = '';
    enduranceInput.value = '';
    powerInput.value = '1';
    heliumPriceInput.value = '2400';
    atmosphereMode.value = 'isa';
    resultsCard.classList.add('hidden');
    clearMessages();
    $('resultHeader').textContent = 'Results';
}
