/* Validation page: run the sizing engine against reference systems. */
'use strict';

const S = window.AerostatSizing;
const REF = window.AerostatReference;

const pct = (a, b) => 100 * (a / b - 1);
const chip = e => {
    const a = Math.abs(e);
    const cls = a <= 8 ? 'good' : (a <= 16 ? 'ok' : 'bad');
    return `<span class="chip ${cls}">${e >= 0 ? '+' : ''}${e.toFixed(1)}%</span>`;
};
const f = (n, d = 0) => Number(n).toLocaleString('en-IN',
    { minimumFractionDigits: d, maximumFractionDigits: d });

// ── TCOM length validation ──
(function () {
    let html = '<tr><th>Model</th><th>Mission (payload @ alt, endurance)</th>' +
        '<th>V model (m³)</th><th>L model (m)</th><th>L actual (m)</th><th>Error</th></tr>';
    const errs = [];
    for (const t of REF.TCOM) {
        const airAlt = S.airState(t.alt_m), airGnd = S.airState(0);
        const sol = S.solve(airAlt, airGnd, {
            AGL: t.alt_m, payload_kg: t.payload_kg,
            endurance_days: t.endurance_d, power_kW: t.power_kW
        });
        if (!sol.ok) {
            html += `<tr><td>${t.name}</td><td colspan="5">unsolved: ${sol.reason}</td></tr>`;
            continue;
        }
        const L = sol.result.geo.L, e = pct(L, t.length_m);
        errs.push(e);
        html += `<tr><td>${t.name}${t.note ? ' *' : ''}</td>` +
            `<td>${f(t.payload_kg)} kg @ ${f(t.alt_m)} m, ${t.endurance_d} d</td>` +
            `<td>${f(sol.V)}</td><td>${f(L, 1)}</td><td>${f(t.length_m, 1)}</td>` +
            `<td>${chip(e)}</td></tr>`;
    }
    const rms = Math.sqrt(errs.reduce((s, x) => s + x * x, 0) / errs.length);
    html += `<tr class="total"><td colspan="5">RMS length error across the family</td>` +
        `<td>${chip(rms)}</td></tr>`;
    document.getElementById('tcomTable').innerHTML = html;
})();

// ── Known-volume payload validation ──
(function () {
    let html = '<tr><th>System</th><th>V (m³)</th><th>Altitude (m)</th>' +
        '<th>P actual (kg)</th><th>P model (kg)</th><th>Error</th></tr>';
    const errs = [];
    for (const a of REF.ANCHORS) {
        const airAlt = S.airState(a.alt_m), airGnd = S.airState(0);
        const r = S.evaluate(a.volume_m3, airAlt, airGnd, {
            AGL: a.alt_m, payload_kg: 0,
            endurance_days: a.endurance_d, power_kW: a.power_kW
        });
        const e = pct(r.payload, a.payload_kg);
        errs.push(e);
        html += `<tr><td>${a.name}${a.note ? ' *' : ''}</td><td>${f(a.volume_m3)}</td>` +
            `<td>${f(a.alt_m)}</td><td>${f(a.payload_kg)}</td>` +
            `<td>${f(r.payload)}</td><td>${chip(e)}</td></tr>`;
    }
    const rms = Math.sqrt(errs.reduce((s, x) => s + x * x, 0) / errs.length);
    html += `<tr class="total"><td colspan="5">RMS payload error</td><td>${chip(rms)}</td></tr>`;
    document.getElementById('anchorTable').innerHTML = html;
})();

// ── sources ──
document.getElementById('sourceList').innerHTML = REF.SOURCES
    .map(([label, url]) => `<li><a href="${url}" target="_blank" rel="noopener">${label}</a></li>`)
    .join('');
