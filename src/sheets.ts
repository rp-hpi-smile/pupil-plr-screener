// Optional Google Sheets integration.
//
// Posts a single completed session to a Google Apps Script Web App, which
// appends it as one row in a Google Sheet. Entirely optional: if
// SHEETS_WEBAPP_URL is empty the results screen hides the button and the app
// stays fully offline.
//
// Why it works from a static GitHub Pages site:
//   - We POST with Content-Type "text/plain", a CORS "simple request", so the
//     browser sends no preflight OPTIONS call — Apps Script Web Apps do not
//     handle OPTIONS, so avoiding the preflight is what makes this work without
//     a proxy.
//   - The body is JSON text parsed by the Apps Script with JSON.parse.
//   - Nothing here changes the measurement or the on-device record; it only
//     transmits the finished session when the operator taps the button.
//
// SMILE-CombinedReport addition (PLR-1): kept identical in behaviour to
// app/sheets.js — the payload also carries `trace` (20 Hz per-eye diameter +
// protocol timing) for the separate "Traces" tab.

import type { SessionResult, EyeSide } from "./types";

export type SheetRow = Record<string, string | number | boolean>;

const round = (v: number | null | undefined): number | "" =>
  v === null || v === undefined || !isFinite(v)
    ? ""
    : Math.round(v * 1000) / 1000;

/**
 * Flatten a SessionResult into a single flat object — one key per column. This
 * is the exact shape the Apps Script writes as a row, matching the header order
 * documented in the README.
 */
export function buildSheetRow(result: SessionResult): SheetRow {
  const subj = result.subject;
  const l = result.eyes.left;
  const r = result.eyes.right;
  const a = result.asymmetry;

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

export interface TraceRow { eye: EyeSide; t_ms: number; diameter_mm: number | ""; }
export interface TracePayload {
  baselineMs: number | "";
  stimulusMs: number | "";
  redilationMs: number | "";
  eyeOrder: string;
  rows: TraceRow[];
}

const TRACE_BIN_MS = 50; // 20 Hz

/** Per-eye diameter trace for the "Traces" tab (PLR-1). */
export function buildTrace(result: SessionResult): TracePayload {
  const cfg = result.config;
  const rows: TraceRow[] = [];
  const sides: EyeSide[] = ["right", "left"];
  for (const side of sides) {
    const eye = result.eyes[side];
    if (!eye || !Array.isArray(eye.samples)) continue;
    const bins = new Map<number, number[]>();
    for (const s of eye.samples) {
      if (!s || !isFinite(s.tMs)) continue;
      const b = Math.floor(s.tMs / TRACE_BIN_MS) * TRACE_BIN_MS;
      if (!bins.has(b)) bins.set(b, []);
      if (!s.dropped && isFinite(s.diameterMm)) bins.get(b)!.push(s.diameterMm);
    }
    const keys = Array.from(bins.keys()).sort((x, y) => x - y);
    for (const b of keys) {
      const v = bins.get(b)!.sort((x, y) => x - y);
      let med: number | "" = "";
      if (v.length) {
        const m = v.length >> 1;
        const val = v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
        med = Math.round(val * 10) / 10;
      }
      rows.push({ eye: side, t_ms: b, diameter_mm: med });
    }
  }
  return {
    baselineMs: cfg?.baselineMs ?? "",
    stimulusMs: cfg?.stimulusMs ?? "",
    redilationMs: cfg?.redilationMs ?? "",
    eyeOrder: Array.isArray(cfg?.order) ? cfg.order.join(",") : "",
    rows,
  };
}

/**
 * POST one completed session to the configured Apps Script Web App.
 *
 * Because the request uses no-cors, the browser cannot read the response body
 * or status, so this resolves as long as the network request was sent. Confirm
 * success in the Google Sheet. Throws on an empty URL or a network failure.
 */
export async function sendToSheets(
  url: string,
  result: SessionResult
): Promise<boolean> {
  if (!url) throw new Error("No Google Sheets Web App URL configured.");
  const payload: Record<string, unknown> = { ...buildSheetRow(result) };
  try {
    payload.trace = buildTrace(result);
  } catch {
    payload.trace = null;
  }
  await fetch(url, {
    method: "POST",
    mode: "no-cors",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload),
  });
  return true;
}
