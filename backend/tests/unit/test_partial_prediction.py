"""Exercise the real crop/landmark pipeline with controlled model outputs."""
import numpy as np
import pytest

from backend import framing
from backend.models import models
from backend.models.hrnet import LANDMARKS


def frame(levels, s1=None):
    # HRNet places every level; only the heatmap peaks say which are on the film.
    points, peaks = np.zeros((len(LANDMARKS), 2)), np.full(len(LANDMARKS), .05)
    for i in range(1, 6):
        top = 60 + i * 90
        quad = {'SA': [200, top], 'SP': [400, top], 'IA': [200, top + 50], 'IP': [400, top + 50]}
        for slot, (level, corner) in enumerate(LANDMARKS):
            if level == f'L{i}': points[slot] = quad[corner]
            if level in levels: peaks[slot] = .9
    return {'hrnet_points': points, 'hrnet_peaks': peaks, 's1': s1,
            's1_confidence': .95 if s1 is not None else 0., 'femoral': np.zeros((768, 768), np.uint8)}


@pytest.mark.parametrize('levels', [['L1'], ['L3'], ['L2', 'L4'], ['L1', 'L2', 'L3', 'L4', 'L5']])
def test_no_s1_search_anchor_still_runs_whole_film_without_inventing_or_renumbering_levels(monkeypatch, levels):
    monkeypatch.setattr(framing, 'locate', lambda *args: None)
    monkeypatch.setattr(models, '_read_frame', lambda *args: frame(levels))
    prediction = models.spinopelvic_prediction(np.zeros((768, 768), np.uint8))
    assert set(prediction['landmarks']['vertebrae']) == set(levels)
    assert set(np.unique(prediction['mask'])) == {0, *(19 + int(level[1]) for level in levels)}
    assert prediction['landmarks']['S1']['superior'] is None
    assert prediction['framing']['window'] == [0, 0, 768, 768]
    assert prediction['framing']['fallback_whole_film'] is True


def test_failed_s1_redetection_restores_whole_film_instead_of_discarding_l1(monkeypatch):
    located = {'window': (100, 100, 600, 600), 'searched': True, 'whole_film_won': False,
               'whole_film_cost': 1., 'confidence': .95, 'cost': 1., 'candidates': 8}
    monkeypatch.setattr(framing, 'locate', lambda *args: located)
    calls = []
    def read(canvas, femoral_image):
        calls.append(canvas.shape)
        return frame(['L1'])
    monkeypatch.setattr(models, '_read_frame', read)
    prediction = models.spinopelvic_prediction(np.zeros((768, 768), np.uint8))
    assert len(calls) == 2
    assert prediction['landmarks']['vertebrae']['L1']['superior'] == [[200., 150.], [400., 150.]]
    assert prediction['framing']['window'] == [0, 0, 768, 768]


def test_hrnet_rejects_degenerate_or_off_film_regressions_even_when_confident(monkeypatch):
    monkeypatch.setattr(framing, 'locate', lambda *args: None)
    output = frame(['L1', 'L2', 'L3'])
    for slot, (level, _) in enumerate(LANDMARKS):
        if level == 'L2': output['hrnet_points'][slot] = [200, 200]
        if level == 'L3': output['hrnet_points'][slot] = [-100, -100]
    monkeypatch.setattr(models, '_read_frame', lambda *args: output)
    result = models.spinopelvic_prediction(np.zeros((768, 768), np.uint8), models={'vertebrae': 'hrnet'})
    assert set(result['landmarks']['vertebrae']) == {'L1'}


@pytest.mark.parametrize('s1', [[[10., 10.], [10., 10.]], [[float('nan'), 5.], [20., 5.]],
                               [[-10., 20.], [10., 20.]]])
def test_invalid_s1_does_not_discard_a_valid_body(monkeypatch, s1):
    monkeypatch.setattr(framing, 'locate', lambda *args: None)
    monkeypatch.setattr(models, '_read_frame', lambda *args: frame(['L1'], np.array(s1)))
    result = models.spinopelvic_prediction(np.zeros((768, 768), np.uint8))
    assert set(result['landmarks']['vertebrae']) == {'L1'}
    assert result['landmarks']['S1']['superior'] is None


def test_a_level_needs_the_mean_of_its_corner_peaks_to_reach_the_cutoff(monkeypatch):
    monkeypatch.setattr(framing, 'locate', lambda *args: None)
    output = frame([])
    peaks = {'L1': [.1, .1, .4, .4], 'L2': [.2, .2, .2, .2], 'L3': [.9, .9, .9, .9], 'L4': [0., 0., 0., .9]}
    for slot, (level, corner) in enumerate(LANDMARKS):
        if level in peaks: output['hrnet_peaks'][slot] = peaks[level][('SA', 'SP', 'IA', 'IP').index(corner)]
    monkeypatch.setattr(models, '_read_frame', lambda *args: output)
    result = models.spinopelvic_prediction(np.zeros((768, 768), np.uint8))
    assert set(result['landmarks']['vertebrae']) == {'L1', 'L3'}


def test_letterbox_padding_cannot_supply_a_phantom_level(monkeypatch):
    monkeypatch.setattr(framing, 'locate', lambda *args: None)
    output = frame(['L1', 'L2'])
    # A tall film occupies only the middle third of the model canvas.
    for slot, (level, corner) in enumerate(LANDMARKS):
        if level == 'L2':
            output['hrnet_points'][slot] = {'SA': [10, 10], 'SP': [100, 10], 'IA': [10, 60], 'IP': [100, 60]}[corner]
        if level == 'L1': output['hrnet_points'][slot][0] += 80
    monkeypatch.setattr(models, '_read_frame', lambda *args: output)
    result = models.spinopelvic_prediction(np.zeros((1200, 400), np.uint8))
    assert set(result['landmarks']['vertebrae']) == {'L1'}


@pytest.mark.parametrize('crop, whole, kept, window', [
    (['L5'], ['L1', 'L2', 'L3', 'L4'], ['L1', 'L2', 'L3', 'L4'], [0, 0, 768, 768]),
    (['L5'], ['L4'], ['L5'], [100, 100, 600, 600]),
    (['L4', 'L5'], ['L1', 'L2', 'L3', 'L4'], ['L4', 'L5'], [100, 100, 600, 600]),
])
def test_a_crop_showing_one_level_gives_way_only_to_a_whole_film_showing_more(monkeypatch, crop, whole, kept, window):
    located = {'window': (100, 100, 600, 600), 'searched': True, 'whole_film_won': False,
               'whole_film_cost': 1., 'confidence': .95, 'cost': 1., 'candidates': 8}
    monkeypatch.setattr(framing, 'locate', lambda *args: located)
    monkeypatch.setattr(framing, 'reframe', lambda *args: None)
    s1 = np.array([[300., 700.], [400., 700.]])
    monkeypatch.setattr(models, '_read_frame',
                        lambda canvas, film: frame(crop if film.shape == (500, 500) else whole, s1))
    prediction = models.spinopelvic_prediction(np.zeros((768, 768), np.uint8))
    assert set(prediction['landmarks']['vertebrae']) == set(kept)
    assert prediction['framing']['window'] == window
    assert prediction['framing']['empty_crop_recovered'] is (window == [0, 0, 768, 768])

