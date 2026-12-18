import numpy as np

from backend.landmarks import (
    label_map_from_corners,
    to_contract,
)


def test_label_map_fills_each_body_from_its_corners():
    values = {"L1": 1, "L2": 2}
    corners = {
        "L1": {"SA": np.asarray([120.0, 40.0]), "SP": np.asarray([40.0, 42.0]),
               "IA": np.asarray([118.0, 90.0]), "IP": np.asarray([42.0, 88.0])},
        "L2": {"SA": np.asarray([122.0, 110.0]), "SP": np.asarray([44.0, 112.0]),
               "IA": np.asarray([120.0, 160.0]), "IP": np.asarray([46.0, 158.0])},
    }
    label_map = label_map_from_corners(corners, values, (220, 220))
    assert set(np.unique(label_map)) == {0, 1, 2}
    for level, value in values.items():
        x, y = np.mean(list(corners[level].values()), axis=0).astype(int)
        assert label_map[y, x] == value
    assert label_map[100, 80] == 0                                     # the disc space between them


def test_to_contract_orders_anterior_first_and_closes_the_quad():
    quad = {"SA": np.asarray([9.0, 1.0]), "SP": np.asarray([1.0, 1.0]),
            "IA": np.asarray([9.0, 5.0]), "IP": np.asarray([1.0, 5.0])}
    out = to_contract({"L3": quad})
    assert out["L3"]["superior"] == [[9.0, 1.0], [1.0, 1.0]]
    assert out["L3"]["inferior"] == [[9.0, 5.0], [1.0, 5.0]]
    assert out["L3"]["quadrilateral"] == [[9.0, 1.0], [1.0, 1.0], [1.0, 5.0], [9.0, 5.0]]
