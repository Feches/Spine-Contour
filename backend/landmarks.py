"""The mask and the response contract from named vertebral corners.

The corner names are anatomical -- SA, SP, IA, IP for the superior/inferior
anterior/posterior corners -- and not decided by which side of the image a
point sits on. A mirrored
lateral radiograph is a valid lateral radiograph of the same patient seen from
the other side; the anterior corner is still anterior.
"""

from __future__ import annotations

import cv2
import numpy as np

LUMBAR_LEVELS = ("L1", "L2", "L3", "L4", "L5")


def label_map_from_corners(corners: dict[str, dict[str, np.ndarray]],
                           level_values: dict[str, int], shape: tuple[int, int]) -> np.ndarray:
    """Rasterise named corners into a label map: each body is its convex hull."""
    label_map = np.zeros(shape, dtype=np.uint8)
    for level, value in level_values.items():
        quad = corners.get(level)
        if not quad:
            continue
        points = np.rint(np.stack([quad[k] for k in ("SA", "SP", "IP", "IA")])).astype(np.int32)
        cv2.fillConvexPoly(label_map, cv2.convexHull(points), int(value))
    return label_map


def to_contract(corners: dict[str, dict[str, np.ndarray]]) -> dict[str, dict[str, list]]:
    """The renderer's shape: superior [SA, SP], inferior [IA, IP], quad SA,SP,IP,IA."""
    return {
        level: {
            "superior": [quad["SA"].tolist(), quad["SP"].tolist()],
            "inferior": [quad["IA"].tolist(), quad["IP"].tolist()],
            "quadrilateral": [quad[k].tolist() for k in ("SA", "SP", "IP", "IA")],
        }
        for level, quad in corners.items()
    }
