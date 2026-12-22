// Estimated measurements (issue #93): a stand-in for a value whose landmark is missing from the film.
//   One femoral head placed -> its centre stands in for the midpoint of the two (PI, PT, PI-LL, L1PA, T4PA).
//   No usable C7 -> C6 stands in for it (C2-C7 Cobb, C2-C7 SVA, C7-S1 SVA).
// An estimate exists only while the measured value is absent, and is never stored: it is worked out from the saved
// geometry where it is shown or exported, so `study.measurements` holds measured values only. Pure.
import { boundCalibration, cervicalMeasurements, studyRegion } from './cervical.js';
import { globalSvaMeasurements } from './global-sva.js';

export const ONE_HEAD = 'one femoral head';
export const C6_FOR_C7 = 'C6 in place of C7';

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const isPoint = (p) => Array.isArray(p) && p.length === 2 && p.every(finite);
const isPlate = (pair) => Array.isArray(pair) && pair.length === 2 && pair.every(isPoint)
  && Math.hypot(pair[1][0] - pair[0][0], pair[1][1] - pair[0][1]) > 0;
const middle = (points) => [0, 1].map((axis) => points.reduce((sum, p) => sum + p[axis], 0) / points.length);
const degrees = (radians) => radians * 180 / Math.PI;

// The unsigned angle at `hip` between the lines to `a` and to `b` (backend: L1PA, T4PA).
function angleAt(hip, a, b) {
  const [ax, ay, bx, by] = [a[0] - hip[0], a[1] - hip[1], b[0] - hip[0], b[1] - hip[1]];
  if (!Math.hypot(ax, ay) || !Math.hypot(bx, by)) return null;
  return degrees(Math.atan2(Math.abs(ax * by - ay * bx), ax * bx + ay * by));
}

/** PI, PT, L1PA and T4PA about `hip`, by the formulas of backend/utils.py and thoracic_measurements.py. */
export function pelvicAngles(geometry, hip) {
  const none = { PI: null, PT: null, L1PA: null, T4PA: null };
  const s1 = geometry?.s1_superior;
  if (!isPlate(s1) || !isPoint(hip)) return none;
  const sacrum = middle(s1);
  const [x, y] = [hip[0] - sacrum[0], hip[1] - sacrum[1]];
  if (!Math.hypot(x, y)) return none;
  const turn = Math.atan2(y, x) - (Math.atan2(s1[1][1] - s1[0][1], s1[1][0] - s1[0][0]) - Math.PI / 2);
  const incidence = Math.abs(degrees(Math.atan2(Math.sin(turn), Math.cos(turn))));
  return {
    PI: Math.min(incidence, 180 - incidence),
    PT: Math.abs(degrees(Math.atan2(-x, y))),
    L1PA: isPoint(geometry.l1_center) ? angleAt(hip, geometry.l1_center, sacrum) : null,
    T4PA: isPoint(geometry.t4_centroid) ? angleAt(hip, geometry.t4_centroid, sacrum) : null,
  };
}

// The study with its C6 read as C7, or null when C7 has anything of its own placed or C6 has nothing.
function withC6AsC7(study) {
  const g = study.geometry;
  const { C6, C7, ...others } = g.vertebrae ?? {};
  if (!C6 || C7 || g.c7_centroid) return null;
  const centroid = isPlate(C6.superior) && isPlate(C6.inferior) ? middle([...C6.superior, ...C6.inferior]) : null;
  return { ...study, geometry: { ...g, vertebrae: { ...others, C7: C6 }, c7_centroid: centroid, measurement_sources: null } };
}

/** `{ key: { value, unit, basis } }` for every measurement that is absent but can be estimated. */
export function estimates(study) {
  const found = {};
  const measured = study?.measurements;
  const g = study?.geometry;
  if (!measured || !g) return found;
  const region = studyRegion(study);
  const put = (key, value, basis, unit = '°') => { if (finite(value)) found[key] = { value, unit, basis }; };

  if (region !== 'cervical' && g.femoral_circles?.length === 1) {
    const angles = pelvicAngles(g, g.femoral_circles[0].slice(0, 2));
    for (const key of ['PI', 'PT', 'L1PA', 'T4PA']) if (!finite(measured[key])) put(key, angles[key], ONE_HEAD);
    const lordosis = measured.LL?.['L1-S1'];
    if (found.PI && finite(lordosis)) put('PILL', found.PI.value - lordosis, ONE_HEAD);
  }
  if (region !== 'lumbar') {
    const shifted = withC6AsC7(study);
    if (shifted) {
      const neck = cervicalMeasurements(shifted);
      put('C2C7_COBB', neck.C2C7_COBB, C6_FOR_C7);
      const scaled = Boolean(boundCalibration(g, study.calibration)?.spacing);
      const sva = (key, values, name) => (scaled && finite(values[`${name}_MM`])
        ? put(key, values[`${name}_MM`], C6_FOR_C7, 'mm') : put(key, values[`${name}_PX`], C6_FOR_C7, 'px'));
      sva('C2C7_SVA', neck, 'C2C7_SVA');
      sva('GLOBAL_SVA', globalSvaMeasurements(shifted), 'GLOBAL_SVA');
    }
  }
  return found;
}

/** Panel rows with each absent value that has an estimate filled in and marked `estimated` (its basis). */
export function withEstimates(rows, study) {
  const found = estimates(study);
  return rows.map((row) => (row.absent && found[row.key]
    ? { ...row, value: found[row.key].value, unit: found[row.key].unit, absent: false, estimated: found[row.key].basis,
      // An absent SVA row is labelled uncalibrated; an estimate in millimetres is not.
      label: found[row.key].unit === 'mm' ? row.label.replace(' · UNCALIBRATED', '') : row.label } : row));
}

/** The line under a section that holds estimated rows, or null. */
export function estimateNote(rows) {
  const bases = [...new Set(rows.map((row) => row.estimated).filter(Boolean))];
  if (!bases.length) return null;
  const text = { [ONE_HEAD]: 'one femoral head instead of the midpoint of two', [C6_FOR_C7]: 'C6 because C7 is not placed' };
  return `≈ Estimated, not measured: uses ${bases.map((basis) => text[basis]).join(', and ')}.`;
}

// ---------- export ----------

const EXPORTED = [['PI', 'PI'], ['PT', 'PT'], ['PILL', 'PI-LL Mismatch'], ['L1PA', 'L1PA'], ['T4PA', 'T4PA'],
  ['C2C7_COBB', 'C2-C7 Cobb (deg)'], ['C2C7_SVA', 'C2-C7 SVA (mm)', 'mm'], ['C2C7_SVA', 'C2-C7 SVA (px)', 'px'],
  ['GLOBAL_SVA', 'C7-S1 SVA (mm)', 'mm'], ['GLOBAL_SVA', 'C7-S1 SVA (px)', 'px']];

/**
 * The estimate columns a set of exported studies needs: `[]` when none has an estimate, else one `<column>
 * estimated` per value some film estimates and an `Estimated from` column. `cells(study)` gives a film's values.
 */
export function estimateColumns(studies, round) {
  const all = new Map(studies.map((study) => [study, estimates(study)]));
  const read = (study, [key, , unit]) => {
    const entry = all.get(study)?.[key];
    return entry && (!unit || entry.unit === unit) ? entry : null;
  };
  const used = EXPORTED.filter((column) => studies.some((study) => read(study, column)));
  return {
    header: used.length ? [...used.map(([, label]) => `${label} estimated`), 'Estimated from'] : [],
    cells: (study) => (used.length ? [...used.map((column) => round(read(study, column)?.value)),
      [...new Set(Object.values(all.get(study)).map((entry) => entry.basis))].join('; ')] : []),
  };
}
