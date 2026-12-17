// Which model reads which structure. Mirrors the backend's MODEL_CHOICES; the backend is
// the authority and rejects anything it does not offer, so a stale entry here fails loudly
// at /predict rather than silently measuring with the wrong thing.
//
// Each structure has one model; the Settings panel shows them so the user can see what runs.
export const VERTEBRA_MODELS = Object.freeze([Object.freeze({ id: 'hrnet', label: 'HRNet' })]);
export const FEMORAL_MODELS = Object.freeze([Object.freeze({ id: 'unet', label: 'U-Net' })]);
export const S1_MODELS = Object.freeze([Object.freeze({ id: 'keypointrcnn', label: 'Keypoint R-CNN' })]);

export const DEFAULT_MODELS = Object.freeze({ vertebrae: 'hrnet', femoral: 'unet', s1: 'keypointrcnn' });

const BY_STRUCTURE = { vertebrae: VERTEBRA_MODELS, femoral: FEMORAL_MODELS, s1: S1_MODELS };

// The display label for a model id, or null when it is not one this build knows.
export function modelLabel(structure, id) {
  if (structure === 'vertebrae' && ['cervical_hrnet', 'cervical_anatomical_hrnet', 'dual_hrnet'].includes(id)) return 'HRNET';
  // Stored provenance of 1.5.0 and 1.5.1 results (the fixed seven-measurement pipeline); no run produces these now.
  if (structure === 'vertebrae' && ['seven-measurements-20261023', 'cervical_slope_hrnet'].includes(id)) return 'HRNET';
  // Results from 1.10.0 and earlier may have been read by the vertebral U-Net, which is no longer shipped.
  if (structure === 'vertebrae' && id === 'unet') return 'U-Net';
  const options = BY_STRUCTURE[structure];
  if (!options) return null;
  const found = options.find((model) => model.id === id);
  return found ? found.label : null;
}

// What produced a stored result, read from the response's opaque `qc.models`. Returns the
// vertebral model's label, or null when the record predates model provenance -- an absent
// value is absent, never "U-Net" by assumption.
export function describeModels(qc) {
  const id = qc && qc.models && typeof qc.models.vertebrae === 'string' ? qc.models.vertebrae : null;
  return id === null ? null : modelLabel('vertebrae', id) ?? id;
}
