import pytest
import torch
from backend.models.training import build_unet, build_s1_model, build_hrnet_model

from backend.models import (
    FEMORAL_WEIGHTS_PATH,
    HRNET_WEIGHTS_PATH,
    S1_WEIGHTS_PATH,
    VERTEBRA_WEIGHTS_PATH,
)


def test_authoritative_vertebra_checkpoint_loads_and_runs():
    checkpoint = torch.load(VERTEBRA_WEIGHTS_PATH, map_location="cpu", weights_only=True)
    model = build_unet(checkpoint, 6)
    model.load_state_dict(checkpoint["model"], strict=True)
    model.eval()

    with torch.inference_mode():
        output = model(torch.zeros((1, 1, 64, 64), dtype=torch.float32))
    assert output.shape == (1, 6, 64, 64)
    assert checkpoint["epoch"] == 53
    assert checkpoint["val_dice"] == pytest.approx(0.9353553)


def test_authoritative_femoral_checkpoint_loads_and_runs():
    checkpoint = torch.load(FEMORAL_WEIGHTS_PATH, map_location="cpu", weights_only=True)
    model = build_unet(checkpoint, 1)
    model.load_state_dict(checkpoint["model"], strict=True)
    model.eval()

    with torch.inference_mode():
        output = model(torch.zeros((1, 1, 64, 64), dtype=torch.float32))
    assert output.shape == (1, 1, 64, 64)
    assert checkpoint["epoch"] == 48
    assert checkpoint["val_dice"] == pytest.approx(0.8968485326880422)


def test_authoritative_s1_checkpoint_loads_with_two_keypoints():
    checkpoint = torch.load(S1_WEIGHTS_PATH, map_location="cpu", weights_only=True)
    model = build_s1_model(int(checkpoint["size"]))
    model.load_state_dict(checkpoint["model"], strict=True)

    assert model.roi_heads.keypoint_predictor.kps_score_lowres.out_channels == 2
    assert checkpoint["size"] == 768
    assert checkpoint["epoch"] == 1
    assert checkpoint["validation"]["original/full"]["misses"] == 0


def test_hrnet_landmark_checkpoint_loads_and_emits_twenty_two_heatmaps():
    checkpoint = torch.load(HRNET_WEIGHTS_PATH, map_location="cpu", weights_only=True)
    model = build_hrnet_model(checkpoint).eval()

    with torch.inference_mode():
        output = model(torch.zeros((1, 1, 64, 64), dtype=torch.float32))
    assert output.shape == (1, 22, 16, 16)
    assert checkpoint["backbone"] == "hrnet_w32"
    assert checkpoint["stride"] == 4
    assert checkpoint["epoch"] == 12
    assert checkpoint["validation"]["original/full"]["misses"] == 0
