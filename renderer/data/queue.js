// A film is "waiting in the batch" (batch segmentation spec 9) from the one whose turn is starting -- index `done`;
// state.running is what says it is in flight -- to the last. A film whose turn has ended sits below `done` and is not
// waiting. Its own module (2026-12-18) so that data/status.js, which reads it, and data/batch.js, which reads
// data/status.js, import each other in one direction only; data/batch.js re-exports it.
export function isQueued(batch, studyId) {
  if (!batch) return false;
  return batch.ids.indexOf(studyId) >= batch.done;
}
