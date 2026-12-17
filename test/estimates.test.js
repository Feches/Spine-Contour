// Issue #93: a stand-in landmark gives an estimate, shown and exported apart from measured values.
import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateNote, estimates, withEstimates, pelvicAngles } from '../renderer/data/estimates.js';
import { toCsv } from '../renderer/data/csv.js';
import { sagittalRows } from '../renderer/data/measurements.js';
import { cervicalRows } from '../renderer/data/cervical.js';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);
const lumbar = (circles, measured = {}) => ({
  id: 'SP-1', name: 'film', source: 'real', region: 'lumbar',
  geometry: { vertebrae: {}, s1_superior: [[0, 0], [100, 100]], l1_center: [50, -250], t4_centroid: null,
    femoral_circles: circles, hip_midpoint: null },
  measurements: { SS: 45, PI: null, PT: null, L1PA: null, LL: { 'L1-S1': 50 }, ...measured },
});
const plate = (x, y) => [[x, y], [x + 40, y]];
const neck = (vertebrae, extra = {}) => ({
  id: 'SP-2', name: 'neck', source: 'real', region: 'cervical',
  geometry: { region: 'cervical', anterior_side: 'left', c2_centroid: [80, 50], image_width: 500, image_height: 900,
    s1_superior: null, femoral_circles: [], vertebrae: { C2: { superior: null, inferior: plate(60, 100) }, ...vertebrae }, ...extra },
  measurements: { region: 'cervical', C2C7_COBB: null, C2C7_SVA_PX: null, C2C7_SVA_MM: null },
});
const C6 = { superior: plate(100, 300), inferior: [[100, 340], [140, 380]] };

test('one femoral head estimates the pelvic angles about its centre', () => {
  const found = estimates(lumbar([[50, 150, 20]]));
  near(found.PT.value, 0);
  near(found.PI.value, 45);
  near(found.PILL.value, -5);
  near(found.L1PA.value, 0);
  assert.equal(found.PI.basis, 'one femoral head');
  assert.equal(found.T4PA, undefined);
  assert.deepEqual(pelvicAngles({ s1_superior: null }, [1, 2]), { PI: null, PT: null, L1PA: null, T4PA: null });
});

test('nothing is estimated with two heads, no head, no sacrum, or over a measured value', () => {
  assert.deepEqual(estimates(lumbar([[50, 150, 20], [60, 150, 20]])), {});
  assert.deepEqual(estimates(lumbar([])), {});
  const bare = lumbar([[50, 150, 20]]);
  bare.geometry.s1_superior = null;
  assert.deepEqual(estimates(bare), {});
  assert.equal(estimates(lumbar([[50, 150, 20]], { PI: 60 })).PI, undefined);
  assert.deepEqual(estimates({ ...lumbar([[50, 150, 20]]), measurements: null }), {});
});

test('C6 stands in only when C7 is wholly absent', () => {
  const found = estimates(neck({ C6 }));
  near(found.C2C7_COBB.value, 45);
  assert.deepEqual(found.C2C7_SVA, { value: 60, unit: 'px', basis: 'C6 in place of C7' });
  assert.deepEqual(estimates(neck({ C6, C7: { superior: plate(100, 400), inferior: null } })), {});
  assert.deepEqual(estimates(neck({})), {});
});

test('a full-spine film estimates the C7-S1 SVA from the C6 centre', () => {
  const film = neck({ C6 }, { region: 'full_spine', s1_superior: [[150, 800], [200, 800]] });
  film.region = 'full_spine';
  film.measurements = { region: 'full_spine', GLOBAL_SVA_PX: null, GLOBAL_SVA_MM: null };
  assert.deepEqual(estimates(film).GLOBAL_SVA, { value: 80, unit: 'px', basis: 'C6 in place of C7' });
  film.geometry.c7_centroid = [100, 400];
  assert.equal(estimates(film).GLOBAL_SVA, undefined);
});

test('rows are marked and explained, and the stored study is untouched', () => {
  const film = lumbar([[50, 150, 20]]);
  const before = structuredClone(film);
  const rows = withEstimates(sagittalRows(film.measurements), film);
  const row = (key) => rows.find((item) => item.key === key);
  assert.equal(row('PI').estimated, 'one femoral head');
  assert.equal(row('PI').absent, false);
  assert.equal(row('SS').estimated, undefined);
  assert.equal(row('T4PA').absent, true);
  assert.match(estimateNote(rows), /not measured: uses one femoral head/);
  assert.equal(estimateNote(sagittalRows(film.measurements)), null);
  assert.deepEqual(film, before);
  const cervical = withEstimates(cervicalRows(neck({ C6 })), neck({ C6 }));
  assert.match(estimateNote(cervical), /C6 because C7 is not placed/);
});

test('the export keeps estimates out of the measured columns', () => {
  const table = (studies) => {
    const [header, ...rows] = toCsv(studies).split('\r\n').filter((line) => line && !line.startsWith('#')).map((line) => line.split(','));
    return rows.map((cells) => Object.fromEntries(header.map((name, index) => [name, cells[index]])));
  };
  const [estimated, measured] = table([lumbar([[50, 150, 20]]), lumbar([[50, 150, 20], [60, 150, 20]], { PI: 60, PT: 15 })]);
  assert.deepEqual([estimated.PI, estimated['PI estimated'], estimated['Estimated from']], ['', '45', 'one femoral head']);
  assert.deepEqual([measured.PI, measured['PI estimated'], measured['Estimated from']], ['60', '', '']);
  const [plain] = table([lumbar([[50, 150, 20], [60, 150, 20]], { PI: 60 })]);
  assert.equal(Object.keys(plain).some((name) => /estimated/i.test(name)), false);
});
