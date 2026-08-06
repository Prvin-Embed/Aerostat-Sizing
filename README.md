# Aerostat Sizing Calculator — TCOM-calibrated

A static web tool (plain HTML/JS, GitHub-Pages ready) that sizes a helium tethered
aerostat from **city, altitude above ground, payload weight, endurance and payload
power** — and reproduces the published TCOM aerostat family to within a few percent.

**Pages**

- `index.html` — the calculator
- `validation.html` — the same engine run live against TCOM 12M–117M, TARS, JLENS
  and ADASI published specs, with error chips

**Accuracy** (ISA, sea-level site; run `node test/validate.mjs` to reproduce):

| TCOM model | published mission | predicted hull length | actual | error |
|---|---|---|---|---|
| 12M | 27 kg @ 305 m, 7 d | 11.2 m | 12 m | −6.3% |
| 17M | 145 kg @ 610 m, 7 d | 18.0 m | 17 m | +5.7% |
| 22M | 202 kg @ 900 m, 14 d | 22.1 m | 22 m | +0.6% |
| 28M | 385 kg @ 1 525 m, 14 d | 28.5 m | 28 m | +1.6% |
| 34M | 689 kg @ 1 525 m, 30 d | 33.2 m | 34 m | −2.3% |
| 55M | 907 kg @ 2 133 m, 30 d | 46.1 m | 55 m | −16.2% * |
| 71M | 2 155 kg @ 4 570 m, 30 d | 78.0 m | 71 m | +9.8% |
| 74M | 3 855 kg @ 3 000 m, 30 d | 73.9 m | 74 m | −0.2% |
| 117M | 8 164 kg @ 4 877 m, 60 d | 115.5 m | 117 m | −1.3% |

RMS 7.0% (the 55M* is optimised for 70/90 kt wind — heavier than the family trend).
Payload predictions at **known** hull volumes: ADASI 200/400, TARS 275K, LM 420K,
JLENS 74K — RMS 5.8%.

---

## What was wrong in the previous version

The original `sizing_site` had a sound overall idea (atmosphere → lift → weights →
endurance-driven solve) but several physics and data errors compounded to make the
outputs drift far from real aerostats:

1. **Lift was computed from the *ground-fill* helium volume at *altitude* densities.**
   `grossLift = liftCapacity(alt) × inflationFraction × V`. At the design altitude the
   helium has expanded to fill the hull (that is what the ballonet is for), so gross
   lift is `(ρ_air − ρ_gas) × V_hull` with the ballonet empty. The old formula
   under-predicted lift by the inflation fraction — ~3% at 300 m, ~14% at 1 500 m,
   ~37% at 4 600 m — so envelopes came out increasingly oversized with altitude,
   exactly where TCOM comparisons matter.
2. **100% helium purity assumed.** Operational helium is ~97% (leakage in-mixing,
   top-ups); that alone is a ~2–3% lift error.
3. **No fin/empennage mass.** Fins are 15–50% of envelope fabric mass (relatively
   larger on small hulls) — one of the biggest single omissions.
4. **Ballonet area formula lost its shape coefficient** (`V^⅔` with no ~6× surface
   coefficient), making ballonet mass negligible when it is not.
5. **Tether mass was a guess from altitude tiers**, not sized by tension. Real
   tethers are sized from maximum tension (≈ gross lift with a gust factor, SF ≈ 3)
   plus power-conductor mass per kW delivered. The old 100–700 g/m tiers were far
   too heavy for small systems and too light for strategic ones.
6. **"System" mass was 20% of (fabric + tether + ballonet)** — including tether in
   that base double-counts structure; blowers/valves/lighting scale with lift and
   have a fixed floor instead.
7. **Endurance was the *only* driver of size** through a 14%-of-gross free-lift
   floor plus leakage. Real sizing is dominated by payload + altitude; endurance
   adds a (small) helium make-up margin. With the old model, changing payload
   barely changed the answer in some regimes, and the 14% + leak combination baked
   in a systematic oversize.
8. **Geometry constants were GNVR-paper values with the wrong length ratio**
   (`L = 3D` with V = 1.379 D³, S = 7.058 D²; GNVR is L ≈ 3.34 D). Real TCOM hulls
   are also stubbier than GNVR at tactical size (L/D ≈ 2.3) and slimmer at
   strategic size (L/D ≈ 3.1).
9. **API bugs**: `findIndex(...) || 0` returns −1 (truthy) when the hour is not
   found → `undefined` temperatures → NaNs; open-elevation is CORS-flaky; the
   Open-Meteo request used no `timezone` parameter so the "current hour" lookup
   compared UTC strings against local stamps.
10. **Sizing to *today's* weather.** Live weather is now an optional mode; the
    default is ISA (what TCOM datasheets assume), with a hot-day (ISA+15 °C)
    conservative mode for Indian summer deployments.

## The corrected model

```
atmosphere (ISA / hot-day / live Open-Meteo)
  → air & gas densities at design altitude (97% He purity, humidity-corrected air)
  → unit lift u = ρ_air − ρ_gas          [kg per m³ of gas]
  → gross lift GL = u × V                 (ballonet empty at design altitude)
  → mass budget:
      envelope  = gsm(V) × S × 1.50       (gsm grows ~164 g/m² per volume decade)
      fins      = (0.354 − 0.092·log₁₀(V/100)) × envelope
      ballonet  = 120 g/m² × 6.3 × Vb^⅔ ;  Vb = (1 − σ)·V,  σ = P_alt·T_gnd / (P_gnd·T_alt)
      suspension= 7% × (envelope + fins)
      systems   = 8 kg + 3.7% × GL
      tether    = 1.22·AGL × [ (3.0 × 1.15 × GL·g) / 0.61 kN·(g/m)⁻¹ + 12 + 2.2·kW ]
      free lift = 8.6% × GL + endurance × 2.5 L/m²/day × S × u   (He make-up)
  → payload(V) = GL − Σ masses − free lift
  → bisection on V until payload(V) = requested payload
```

Geometry: streamlined GNVR/TCOM body of revolution, prismatic coefficient 0.52,
wetted area 0.67·πDL, fineness L/D = 2.31 / 2.54 / 3.12 for tactical (≤600 m³) /
operational (≤3 000 m³) / strategic hulls — checked against TARS 275K
(56.7 m × 19.05 m, 7 787 m³) and LM 420K (63.6 m × 21.2 m, 11 893 m³).

The seven starred coefficients (gsm curve, construction factor, fin curve, systems
fraction, free-lift floor, tether strength-to-weight, three L/D classes) were
**fitted** so that solving TCOM's published missions reproduces TCOM hull lengths,
subject to staying within ±10% payload on the known-volume anchors. Everything
else is physics or published engineering values (ISA, gas constants, Magnus
saturation pressure, 2.5 L/m²/day permeation from ADRDE/IIT-B envelope papers,
15%→8.6% free-lift conventions, SF 3 tethers).

### APIs used (all keyless, CORS-friendly)

- **Nominatim** (OpenStreetMap) — geocode the city
- **Open-Meteo forecast** — one call returns site model elevation *and* ground +
  pressure-level temperature/humidity (used only in Live mode; `timezone=auto`,
  robust hour indexing). The separate open-elevation dependency is gone.

## Repo layout

```
index.html          calculator UI
app.js              UI glue + API calls (no physics)
sizing.js           the sizing engine (browser + Node, zero deps)
validation.html/.js live validation page
data/reference.js   published reference systems + sources
test/validate.mjs   accuracy harness (CI-friendly, exits 1 on regression)
styles.css
```

## Run / develop

Open `index.html` in a browser (or any static server). Tests:

```bash
node test/validate.mjs
```

To put this on your GitHub (new repo, e.g. `aerostat-sizing`):

```bash
cd aerostat-sizing
git remote add origin https://github.com/<your-username>/aerostat-sizing.git
git push -u origin main
```

Then publish on GitHub Pages: repo → Settings → Pages → deploy from branch →
`main` / root. The validation page will be at `/validation.html`.

## Limitations (honest ones)

- Wind loads are reported as class-typical TCOM ratings, not computed; blow-by and
  tether catenary under wind are approximated by the 1.22 length factor.
- Calibration data are manufacturer datasheet values — themselves conservative
  and rounded; ±10% is the realistic floor of what public data supports.
- Above ~5 500 m design altitude (or below ~50 m³) you are extrapolating.
- Costs cover helium only (fill + top-up), not envelope/tether/ground equipment.
