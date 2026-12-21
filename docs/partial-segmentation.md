# Partial segmentation

The result no longer requires all five lumbar bodies, S1 and the femoral heads.
Model class identities are retained: an isolated L3 stays L3. No missing level is
filled by interpolation or renumbering.

| Output | Required anatomy |
| --- | --- |
| Vertebral overlay and editable landmarks | The detected body |
| Sacral slope | S1 superior endplate |
| LL L1–S1 … L5–S1 | That level's superior endplate and S1 |
| Pelvic incidence / tilt | S1 and a usable hip axis |
| L1 pelvic angle | L1 center, S1 and a usable hip axis |
| Disc midpoint height | Adjacent facing endplates and per-image calibration |
| Anterior/posterior disc height | The above plus known A/P ordering |

`geometry.vertebrae` contains only available bodies. Absent S1, L1 center and hip
midpoint are `null`; an unavailable femoral fit is `[]`. Angular keys remain present
with JSON `null` when their dependencies are absent. `/measure` accepts this same
partial shape, validates every supplied structure and recalculates coverage. Malformed
edits are rejected rather than silently deleting anatomy. No usable anatomy at all
remains an error.

## Estimated values

Since 1.11.0 the Measurements panel fills two of these gaps with an estimate
(`renderer/data/estimates.js`):

- **exactly one femoral head** and S1, on a lumbar or full-spine film: PI, PT, L1PA (with
  L1), T4PA (with T4) and PI–LL (the estimated PI minus the measured lordosis) use that
  head's center in place of the hip midpoint;
- **C6 placed and nothing for C7**, on a cervical or full-spine film: C2–C7 Cobb, C2–C7
  SVA and C7–S1 SVA use C6 in place of C7.

An estimate reads `≈48.6°` in grey italics, with a line saying what it was estimated
from. It is computed when shown and never stored: the measurement stays `null`, and the
Find list, the Parameters tab, the review status and the paired export treat it as absent.
Export CSV writes estimates only in their own `… estimated` columns, with `Estimated
from`. Sacral slope, lordosis, T1 slope and disc heights are never estimated.

## Femoral fit, crops and visible levels

The existing femoral fitter still rejects implausible fits; its failure becomes
`qc.femoral.reason` with `qc_pass: false`. `qc.coverage` records available and missing
structures and makes the study **Needs review**. The batch regards a saved partial
result as completed and proceeds. To retry it, open the study and rerun segmentation.

S1-based crop location is optional. If it fails, or the selected crop loses S1,
the image extent is used. Broad near-black screenshot margins are trimmed only when
the discarded strips are at least 95% near-black; small margins and sparse/empty
content retain the full image. Crop transforms restore masks and landmarks to the
original image, and calibration continues to use its original bytes.
HRNet always regresses all landmark slots, so its levels
now require a mean corner heatmap peak of at least 0.25 (`HRNET_VISIBLE_PEAK`) and a
finite, convex, nondegenerate quadrilateral inside the film. The peak is a conservative
presence check, not a calibrated confidence estimate; it can withhold a real level.
A crop that shows one level or none is read again on the visible film, which is used
when it shows more levels. Known limit in 1.11.0: it is used even when the crop had S1
and the whole film does not, and the measurements that need S1 are then absent; place S1
by hand.

The check replaces the body mask of a vertebral U-Net, removed with it. The two were
compared on annotated lumbar and full-spine films, whole and framed on S1, and on
lumbar films cut between two levels. A shown level counts as correct when its corners lie
within half an endplate length of the annotation on average, and as wrong when they do
not or the level is not on the film:

| Shown levels | U-Net mask | Peak ≥ 0.25 |
| --- | --- | --- |
| Uncut films, correct | 1,778 | 1,795 |
| Uncut films, wrong | 259 | 251 |
| Cut films, correct | 702 | 719 |
| Cut films, wrong | 623 | 516 |

Some of these films may have been used to train the models, and the cut-off was chosen on
them, so the counts compare the two checks and do not estimate accuracy on new films.

HRNet provides anatomically named corners. A saved result from the vertebral U-Net without
S1 carries `anterior_confirmed: false`: its edit handles use neutral upper/lower endpoint
labels, midpoint distances remain valid, and anterior and posterior disc heights are
withheld. That flag survives correction and persistence.

Tests: `python -m pytest backend/tests -q`, `node --test test/*.test.js`, and
`node tools/smoke/smoke-partial-segmentation.mjs` against a scratch-profile app started
with `tools/smoke/launch.mjs`. Optional local image paths on the smoke command run
the production batch and record results under ignored `tools/smoke/out/`.
The deterministic geometry cases validate software behavior, not anatomy. No images
or screenshots are added to the PR.
