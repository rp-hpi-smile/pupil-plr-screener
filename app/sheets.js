// Optional Google Sheets integration (build-free variant).
//
// This posts a single completed session to a Google Apps Script Web App, which
// appends it as one row in a Google Sheet. It is entirely optional: if
// SHEETS_WEBAPP_URL is empty the results screen hides the button and the app
// stays fully offline.
//
// Design notes / why it works from a static GitHub Pages site:
//   - We POST with Content-Type "text/plain". This is a CORS "simple request",
//     so the browser does NOT send a preflight OPTIONS call — Apps Script Web
//     Apps do not handle OPTIONS, so avoiding the preflight is what makes this
//     work without a proxy or extra server.
//   - The body is JSON text; the Apps Script parses it with JSON.parse.
//   - Nothing here changes the measurement or the on-device record; it only
//     transmits the finished session when the operator taps the button.
//
// SMILE-CombinedReport addition (PLR-1): the payload also carries `trace`, the
// per-eye pupil diameter samples resampled to 20 Hz (50 ms bins, median of the
// non-dropped frames, blank when a bin had only dropped frames) plus the
// protocol timing. The Apps Script writes it to a SEPARATE "Traces" tab. The
// main row (buildSheetRow) and all metrics are unchanged.

/**
 * Flatten a SessionResult into a single flat object — one key per column. This
 * is the exact shape the Apps Script writes as a row, and it matches the header
 * order documented in the README.
 */
export function buildSheetRow(result) {
  const subj = result.subject ?? {};
  const l = result.eyes?.left ?? null;
  const r = result.eyes?.right ?? null;
  const a = result.asymmetry ?? {};

  const round = (v) =>
    v === null || v === undefined || !isFinite(v)
      ? ""
      : Math.round(v * 1000) / 1000;

  return {
    // Subject / demographics
    name: subj.name ?? "",
    age: subj.age === null || subj.age === undefined ? "" : subj.age,
    gender: subj.gender ?? "",
    testTakenAt: subj.testTakenAt ?? "",
    // Session meta
    createdAt: result.createdAt ?? "",
    appVersion: result.appVersion ?? "",
    stimulusDelivered: !!result.stimulusDelivered,
    indicator: a.indicator ?? "",
    asymmetryScore: round(a.score),
    asymmetryThreshold: a.threshold ?? "",
    unreliable: !!result.quality?.unreliable,
    // Right eye
    right_baselineMm: round(r?.baselineMm),
    right_minMm: round(r?.minMm),
    right_percentConstriction: round(r?.percentConstriction),
    right_latencyMs: round(r?.latencyMs),
    right_meanVelocity: round(r?.meanVelocity),
    right_maxVelocity: round(r?.maxVelocity),
    right_reliable: r ? !!r.reliable : "",
    // Left eye
    left_baselineMm: round(l?.baselineMm),
    left_minMm: round(l?.minMm),
    left_percentConstriction: round(l?.percentConstriction),
    left_latencyMs: round(l?.latencyMs),
    left_meanVelocity: round(l?.meanVelocity),
    left_maxVelocity: round(l?.maxVelocity),
    left_reliable: l ? !!l.reliable : "",
  };
}

const TRACE_BIN_MS = 50; // 20 Hz

/**
 * Per-eye diameter trace for the "Traces" tab (PLR-1). Pure; uses the samples
 * the results screen already plots. tMs is relative to each eye's LED onset.
 */
export function buildTrace(result) {
  const cfg = result.config ?? {};
  const rows = [];
  for (const side of ["right", "left"]) {
    const eye = result.eyes?.[side];
    if (!eye || !Array.isArray(eye.samples)) continue;
    const bins = new Map();
    for (const s of eye.samples) {
      if (!s || !isFinite(s.tMs)) continue;
      const b = Math.floor(s.tMs / TRACE_BIN_MS) * TRACE_BIN_MS;
      if (!bins.has(b)) bins.set(b, []);
      if (!s.dropped && isFinite(s.diameterMm)) bins.get(b).push(s.diameterMm);
    }
    const keys = Array.from(bins.keys()).sort((x, y) => x - y);
    for (const b of keys) {
      const v = bins.get(b).sort((x, y) => x - y);
      let med = "";
      if (v.length) {
        const m = v.length >> 1;
        const val = v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
        med = Math.round(val * 10) / 10;
      }
      rows.push({ eye: side, t_ms: b, diameter_mm: med });
    }
  }
  return {
    baselineMs: cfg.baselineMs ?? "",
    stimulusMs: cfg.stimulusMs ?? "",
    redilationMs: cfg.redilationMs ?? "",
    eyeOrder: Array.isArray(cfg.order) ? cfg.order.join(",") : "",
    rows,
  };
}

/**
 * POST one completed session to the configured Apps Script Web App.
 *
 * Because the request uses no-cors, the browser cannot read the response body
 * or status, so this resolves as long as the network request itself was sent.
 * Success is confirmed by checking the Google Sheet. Throws on an empty URL or
 * a network-level failure.
 */
export async function sendToSheets(url, result) {
  if (!url) throw new Error("No Google Sheets Web App URL configured.");
  const row = buildSheetRow(result);
  // PLR-1: detail for the separate "Traces" tab (ignored by the main tab).
  try {
    row.trace = buildTrace(result);
  } catch {
    row.trace = null;
  }
  await fetch(url, {
    method: "POST",
    mode: "no-cors",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(row),
  });
  // no-cors gives an opaque response we cannot inspect; assume sent.
  return true;
}
