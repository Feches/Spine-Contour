import { CERVICAL_LEVELS, validAnteriorSide } from './cervical.js';
/**
 * Study store logic: ids, shape validation, demo/real merge, and the
 * save-on-change coalescer (spec 13, 13.1; architecture contract
 * "renderer/data/persistence.js"). Pure — no fs, no Electron, no DOM —
 * safe to load in the browser via <script type="module"> and under
 * node --test alike. Disk I/O (atomic write, corrupt-store recovery)
 * lives in the root-level store-io.js, which only main.js imports.
 *
 * Accepted limitation: createStudySaver has no flush-at-quit. A change
 * committed and the window closed inside the same write cycle (two
 * sub-millisecond writes) loses the trailing write.
 */

import { DEMO_STUDIES } from './demo-studies.js';
import { FILM_DATE } from './timepoints.js';
import { cleanFlags } from './flags.js';
import { normalizeCalibration } from './calibration.js';
import { normalizeMarks } from './crop-marks.js';

export const STORE_VERSION = 1;

/**
 * @param {object[]} studies real + demo, merged or not
 * @returns {string} 'SP-1000' or higher, scanning real studies only
 */
export function nextId(studies) {
  let max = 999; // so the first id is SP-1000
  for (const study of studies || []) {
    if (!study || study.source !== 'real') continue;
    const match = /^SP-(\d+)$/.exec(study.id || '');
    if (!match) continue;
    const n = Number(match[1]);
    if (n > max) max = n;
  }
  const next = Math.max(max + 1, 1000);
  return `SP-${String(next).padStart(4, '0')}`;
}

/**
 * @param {object[]} realStudies
 * @returns {object[]} real studies first, then all nine demo studies
 */
export function merge(realStudies, { hideDemos = false } = {}) {
  return [...(realStudies || []), ...(hideDemos ? [] : DEMO_STUDIES)];
}

function finite(n) {
  return typeof n === 'number' && Number.isFinite(n);
}

// A non-empty string as given, else null: the rule for every optional text field on the record.
function optionalText(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function point(p) {
  return Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1]);
}

function points(list, n) {
  return Array.isArray(list) && list.length === n && list.every(point);
}

function isValidMeasurements(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return false;
  const nullable = value => value === null || finite(value);
  if (![m.T1S, m.T4PA].every(value => value == null || finite(value))) return false;
  if (m.region === 'cervical') return [m.C2C7_COBB, m.C2C7_SVA_PX, m.C2C7_SVA_MM].every(nullable);
  if (m.region === 'full_spine') {
    if (![m.GLOBAL_SVA_PX, m.GLOBAL_SVA_MM].every(nullable)) return false;
    // Legacy standing results have only SVA; every additional value remains optional.
    if (![m.C2C7_COBB, m.C2C7_SVA_PX, m.C2C7_SVA_MM, m.PI, m.PT, m.SS, m.L1PA]
      .every(value => value == null || finite(value))) return false;
    return m.LL == null || (typeof m.LL === 'object' && !Array.isArray(m.LL)
      && Object.values(m.LL).every(nullable));
  }
  if (![m.PI, m.PT, m.SS].every(nullable)) return false;
  if (!m.LL || typeof m.LL !== 'object' || Array.isArray(m.LL) || !nullable(m.LL['L1-S1'])) return false;
  if (m.L1PA != null && !finite(m.L1PA)) return false;
  for (const level of ['L2-S1', 'L3-S1', 'L4-S1', 'L5-S1']) {
    if (m.LL[level] != null && !finite(m.LL[level])) return false;
  }
  return true;
}

// (2026-10-21, partial endplates, spec §6) A lumbar body holds one endplate pair or both, never none; its
// quadrilateral exists exactly when both pairs do.
function partialBody(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const { superior, inferior, quadrilateral } = v;
  if ((superior !== null && !points(superior, 2)) || (inferior !== null && !points(inferior, 2))) return false;
  if (superior === null && inferior === null) return false;
  return superior !== null && inferior !== null ? points(quadrilateral, 4) : quadrilateral == null;
}

function isValidGeometry(g) {
  if (!g || typeof g !== 'object') return false;
  if (g.region === 'full_spine') {
    if (!validAnteriorSide(g.anterior_side) || (g.c7_centroid != null && !point(g.c7_centroid))
      || (g.c2_centroid != null && !point(g.c2_centroid))
      || (g.s1_superior != null && !points(g.s1_superior, 2))
      || !((g.t1_superior == null || points(g.t1_superior, 2)) && (g.t4_centroid == null || point(g.t4_centroid)))) return false;
    if (g.vertebrae != null && (typeof g.vertebrae !== 'object' || Array.isArray(g.vertebrae)
      || !Object.entries(g.vertebrae).every(([level, body]) => [...CERVICAL_LEVELS, 'L1', 'L2', 'L3', 'L4', 'L5'].includes(level)
        && body && typeof body === 'object' && !Array.isArray(body)
        && (CERVICAL_LEVELS.includes(level)
          ? (body.superior == null || points(body.superior, 2))
            && (body.inferior == null || points(body.inferior, 2))
            && (body.quadrilateral == null || points(body.quadrilateral, 4))
          : partialBody(body))))) return false;
    return (g.l1_center == null || point(g.l1_center)) && (g.hip_midpoint == null || point(g.hip_midpoint))
      && (g.femoral_circles == null || (Array.isArray(g.femoral_circles) && g.femoral_circles.length <= 2
        && g.femoral_circles.every(circle => Array.isArray(circle) && circle.length === 3 && circle.every(finite) && circle[2] > 0)));
  }
  if (!g.vertebrae || typeof g.vertebrae !== 'object' || Array.isArray(g.vertebrae)) return false;
  if (g.region === 'cervical') {
    if (!validAnteriorSide(g.anterior_side) || (g.c2_centroid !== null && !point(g.c2_centroid))) return false;
    if (!((g.t1_superior == null || points(g.t1_superior, 2)) && (g.t4_centroid == null || point(g.t4_centroid)))) return false;
    if (g.s1_superior !== null || g.hip_midpoint !== null || g.l1_center !== null
        || !Array.isArray(g.femoral_circles) || g.femoral_circles.length) return false;
    return Object.entries(g.vertebrae).every(([level, v]) => CERVICAL_LEVELS.includes(level) && v
      && (v.inferior === null || points(v.inferior, 2))
      && (v.superior === null || points(v.superior, 2))
      && (v.quadrilateral === null || points(v.quadrilateral, 4)));
  }
  for (const [level, v] of Object.entries(g.vertebrae)) {
    if (!['L1', 'L2', 'L3', 'L4', 'L5'].includes(level)) return false;
    if (!partialBody(v)) return false;
    if (v.anterior_confirmed != null && typeof v.anterior_confirmed !== 'boolean') return false;
  }
  if (g.s1_superior !== null && !points(g.s1_superior, 2)) return false;
  if (!((g.t1_superior == null || points(g.t1_superior, 2)) && (g.t4_centroid == null || point(g.t4_centroid)))) return false;
  if (g.vertebrae.L1?.quadrilateral ? !point(g.l1_center) : g.l1_center !== null) return false;
  if (!Array.isArray(g.femoral_circles) || ![0, 1, 2].includes(g.femoral_circles.length)) return false;
  if (g.femoral_circles.length === 2 ? !point(g.hip_midpoint) : g.hip_midpoint !== null) return false;
  for (const circle of g.femoral_circles) {
    if (!Array.isArray(circle) || circle.length !== 3) return false;
    const [cx, cy, r] = circle;
    if (!finite(cx) || !finite(cy) || !finite(r) || !(r > 0)) return false;
  }
  return Object.keys(g.vertebrae).length > 0 || g.s1_superior !== null || g.femoral_circles.length > 0 || g.manually_cleared === true
    || g.t1_superior != null || g.t4_centroid != null;
}

function measurementsHaveLandmarks(m, g) {
  if (!m || !g) return false;
  if (Number.isFinite(m.T1S) && !points(g.t1_superior, 2)) return false;
  if (Number.isFinite(m.T4PA) && !(point(g.t4_centroid) && point(g.hip_midpoint) && points(g.s1_superior, 2))) return false;
  if (m.region === 'full_spine' || g.region === 'full_spine') return m.region === g.region
    && ([m.GLOBAL_SVA_PX, m.GLOBAL_SVA_MM].every(v => v == null) || Boolean(g.c7_centroid && g.s1_superior))
    && (m.C2C7_COBB == null || Boolean(g.vertebrae?.C2?.inferior && g.vertebrae?.C7?.inferior))
    && ([m.C2C7_SVA_PX, m.C2C7_SVA_MM].every(v => v == null) || Boolean(g.c2_centroid && g.vertebrae?.C7?.superior))
    && (m.SS == null || Boolean(g.s1_superior))
    && ([m.PI, m.PT].every(v => v == null) || Boolean(g.s1_superior && g.hip_midpoint))
    && (m.L1PA == null || Boolean(g.l1_center && g.s1_superior && g.hip_midpoint))
    && ['L1', 'L2', 'L3', 'L4', 'L5'].every(level => m.LL?.[`${level}-S1`] == null
      || Boolean(g.vertebrae?.[level]?.superior && g.s1_superior));
  if (m.region === 'cervical' || g.region === 'cervical') return m.region === g.region
    && (m.C2C7_COBB === null || Boolean(g.vertebrae.C2?.inferior && g.vertebrae.C7?.inferior))
    && ([m.C2C7_SVA_PX, m.C2C7_SVA_MM].every(v => v === null) || Boolean(g.c2_centroid && g.vertebrae.C7?.superior));
  if (m.SS !== null && !g.s1_superior) return false;
  if ((m.PI !== null || m.PT !== null) && (!g.s1_superior || !g.hip_midpoint)) return false;
  if (m.L1PA != null && (!g.l1_center || !g.s1_superior || !g.hip_midpoint)) return false;
  return ['L1', 'L2', 'L3', 'L4', 'L5'].every(level => m.LL[`${level}-S1`] == null
    || Boolean(g.vertebrae[level]?.superior && g.s1_superior));
}

/**
 * @param {*} raw the parsed contents of studies.json ({version, studies})
 * @returns {object[]} normalized real Study[]
 * @throws {Error} when raw is not a well-formed store, or a record's
 *   identity fields are wrong
 */
export function validate(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Study store is not an object.');
  if (raw.version !== STORE_VERSION) {
    throw new Error(`Study store version ${raw.version ?? 'missing'} is not supported by this build (expected ${STORE_VERSION}).`);
  }
  if (!Array.isArray(raw.studies)) throw new Error('Study store is missing a "studies" array.');
  return raw.studies.map((entry, index) => validateStudy(entry, index));
}

function validateStudy(entry, index) {
  if (!entry || typeof entry !== 'object') {
    throw new Error(`Study at index ${index} is not an object.`);
  }
  if (typeof entry.id !== 'string' || entry.id.length === 0) {
    throw new Error(`Study at index ${index} is missing an id.`);
  }
  if (entry.source !== 'real') {
    throw new Error(`Study ${entry.id} has source "${entry.source}"; only "real" studies may be persisted.`);
  }
  if (typeof entry.fileName !== 'string') {
    throw new Error(`Study ${entry.id} is missing fileName.`);
  }
  if (typeof entry.addedAt !== 'string') {
    throw new Error(`Study ${entry.id} is missing addedAt.`);
  }

  const measurements = isValidMeasurements(entry.measurements) ? entry.measurements : null;
  const geometry = isValidGeometry(entry.geometry) ? entry.geometry : null;
  const regionAgrees = !entry.region || entry.region === 'auto' || entry.region === (geometry?.region ?? 'lumbar');
  const sideAgrees = !validAnteriorSide(entry.anteriorSide) || !['cervical', 'full_spine'].includes(geometry?.region)
    || entry.anteriorSide === geometry.anterior_side;
  const complete = regionAgrees && sideAgrees && measurementsHaveLandmarks(measurements, geometry);
  if (!complete && (entry.measurements != null || entry.geometry != null)) {
    console.warn(`persistence: ${entry.id} has a malformed measurements/geometry payload; it will need to be re-run.`);
  }
  // (2026-09-07, pre-op/post-op spec §7.1) three more optional, null-default text fields, on the
  // same terms as name and workspaceFolder below. A film date that is not YYYY-MM-DD is dropped
  // with a warning rather than failing the record (§7.4): a bad date is not fatal.
  const filmDateText = optionalText(entry.filmDate);
  const filmDate = filmDateText !== null && FILM_DATE.test(filmDateText) ? filmDateText : null;
  if (filmDateText !== null && filmDate === null) {
    console.warn(`persistence: ${entry.id} has a film date that is not YYYY-MM-DD ("${filmDateText}"); it is dropped.`);
  }
  // (2026-09-10, studies-table spec 8.1) the review mark, on the same optional-null terms as the
  // three fields above. A value that is not a date is dropped with a warning rather than failing
  // the record: a bad mark is not fatal, and a dropped one only asks for the review again.
  const reviewedText = optionalText(entry.reviewedAt);
  const reviewedAt = reviewedText !== null && !Number.isNaN(Date.parse(reviewedText)) ? reviewedText : null;
  if (reviewedText !== null && reviewedAt === null) {
    console.warn(`persistence: ${entry.id} has a review mark that is not a date ("${reviewedText}"); it is dropped.`);
  }
  // (2026-10-01, issue #39; port spec 4) when the last attempt failed, beside 1.0.13's
  // processingError, on the review mark's optional-null terms. It is kept only as a date and only
  // with the error it dates; any other value that is present is dropped with a warning rather than
  // failing the record. A record written before it existed has none and loads without a warning.
  const processingError = optionalText(entry.processingError);
  const errorAtValue = entry.processingErrorAt;
  const processingErrorAt = typeof errorAtValue === 'string' && !Number.isNaN(Date.parse(errorAtValue))
    && processingError !== null ? errorAtValue : null;
  if (errorAtValue !== undefined && errorAtValue !== null && processingErrorAt === null) {
    console.warn(`persistence: ${entry.id} has a malformed processing-error time; it is dropped.`);
  }
  // (2026-10-19) the view is Unknown (null) until a person or a name sets it, so a record may carry
  // none and a missing, empty or non-string one loads as null instead of failing the record (it
  // used to throw, which is why the drawer stored '' for an emptied view). A value that was present
  // but is not a usable label is dropped with a warning; an absent key or null is just Unknown and
  // warns nothing. A stored label is kept as it is: nothing rewrites a view already on disk.
  const view = optionalText(entry.view);
  if (entry.view !== undefined && entry.view !== null && view === null) {
    console.warn(`persistence: ${entry.id} has a view that is not a label; it is read as Unknown.`);
  }
  return {
    id: entry.id, source: 'real',
    filePath: typeof entry.filePath === 'string' ? entry.filePath : null,
    fileName: entry.fileName, addedAt: entry.addedAt, view,
    region: ['auto', 'lumbar', 'cervical', 'full_spine'].includes(entry.region) ? entry.region
      : ['cervical', 'full_spine'].includes(geometry?.region) ? geometry.region : 'lumbar',
    anteriorSide: validAnteriorSide(entry.anteriorSide) ? entry.anteriorSide
      : entry.anteriorSide === null ? null : geometry?.anterior_side ?? null,
    // (2026-11-12) the crop marks the film is run with (renderer/data/crop-marks.js); optional-null, no STORE_VERSION bump
    regionHints: normalizeMarks(entry.regionHints),
    predictionId: optionalText(entry.predictionId),
    processingError,
    processingErrorAt,
    // Both are optional and default to null, so no STORE_VERSION bump: a record written before
    // they existed loads fine and simply reads as its SP-nnnn id with no workspace. They must
    // be listed HERE or they are written to disk and then dropped on the next load, which looks
    // like the column working all session and going blank after a restart.
    name: typeof entry.name === 'string' && entry.name.trim() !== '' ? entry.name : null,
    workspaceFolder: typeof entry.workspaceFolder === 'string' ? entry.workspaceFolder : null,
    subjectId: optionalText(entry.subjectId),
    timepoint: optionalText(entry.timepoint),
    filmDate,
    // (2026-09-11) the note read from the filename or typed in the drawer; optional-null like the
    // three above, so no STORE_VERSION bump.
    note: optionalText(entry.note),
    // (2026-10-15, annotation round 2, spec §3.3) the display copy of the label record's comment; optional-null, no STORE_VERSION bump
    labelComment: optionalText(entry.labelComment),
    // (2026-11-16, study-flags spec) the film's flags, cleaned on every load; optional, no STORE_VERSION bump
    flags: cleanFlags(entry.flags),
    // (2026-10-10, level editor) the film's label record file name under userData/labels/; optional-null, no STORE_VERSION bump
    labelFile: optionalText(entry.labelFile),
    // (issue #81) saved from the level editor with nothing placed; optional, no STORE_VERSION bump
    handEmpty: entry.handEmpty === true && !complete,
    reviewedAt,
    thumbnail: typeof entry.thumbnail === 'string' && entry.thumbnail.startsWith('data:image/') ? entry.thumbnail : null,
    measurements: complete ? measurements : null,
    geometry: complete ? geometry : null,
    qc: entry.qc && typeof entry.qc === 'object' ? entry.qc : null,
    calibration: normalizeCalibration(entry.calibration),
    clinical: entry.clinical && typeof entry.clinical === 'object' && !Array.isArray(entry.clinical) ? entry.clinical : {},
  };
}

// Save-on-change with coalescing: one save in flight at a time; changes that arrive meanwhile
// collapse into one trailing save of the latest list. No timers, so the last change before quit
// is written as soon as the previous write finishes. Demo studies are filtered out here, so the
// main process never sees them.
export function createStudySaver({ save, onError, disabledReason = null, initial = null }) {
  let lastSeen = initial;
  let latest = null;      // the real studies waiting to be written, or null
  let inFlight = null;    // the promise of the write loop, or null
  let reported = false;

  async function drain() {
    while (latest !== null) {
      const batch = latest;
      latest = null;
      try { await save(batch); } catch (error) { onError(new Error(`Could not save studies: ${error.message}`)); }
    }
    inFlight = null;
  }

  function notify(state) {
    if (state.studies === lastSeen) return;
    lastSeen = state.studies;
    if (disabledReason) {
      if (!reported) { reported = true; onError(new Error(`Studies are not being saved: ${disabledReason}`)); }
      return;
    }
    latest = state.studies.filter((study) => study.source === 'real');
    if (!inFlight) inFlight = drain();
  }

  const flush = () => inFlight ?? Promise.resolve();
  return { notify, flush };
}
