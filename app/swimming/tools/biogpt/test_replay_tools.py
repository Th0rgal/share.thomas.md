"""Offline export and synthetic camera regressions. Requires NumPy and SciPy."""
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import numpy as np

import pack_session_biogpt as pack
import synth_3d_refraction_renderer as renderer


class ReplayTests(unittest.TestCase):
    def test_public_replay_round_trip(self):
        public = pack.PUBLIC / "v5"
        card = json.loads((public / "leon_npu_v521_scorecard.json").read_text())
        source = public / "session_v5_leon_npu_v521.bin"
        header, arrays = pack.decode_session_v5_bin(source)
        self.assertEqual(header["totalParameters"], card["totalParameters"])
        self.assertEqual(hashlib.sha256(source.read_bytes()).hexdigest(), card["swm5Binary"]["sha256"])
        self.assertEqual(len(np.unique(arrays["segment_ids"])), 43)
        with TemporaryDirectory() as temp:
            path = Path(temp) / "copy.bin"
            pack.encode_session_v5_bin(path, **arrays, muscle_names=header["muscleNames"], meta_extra=header)
            self.assertEqual(path.read_bytes(), source.read_bytes())

    def test_projected_and_returned_crop_agree(self):
        n = 8
        crop = np.full((n, 3), 0.6, dtype=np.float32)
        state = np.zeros((n, 38))
        state[:, [3, 7, 15, 22]] = 1
        inputs = dict(t=np.arange(n) / 15, obs_vis=np.ones((n, 17)), cx_cy_conf=crop,
                      rgb_cues=np.zeros((n, 3)), oura_16=np.zeros((n, 16)), present_mask=np.ones(n))
        targets = dict(s38=state, muscles=np.full((n, 20), .3), power_w=np.full(n, 60.),
                       mid2=np.full((n, 2), .5), muscle_unc=np.zeros((n, 20)), wall_contact_t=.2)
        with patch.object(renderer, "render_3d_swimmer_refracted_rgb_batch",
                          wraps=renderer.render_3d_swimmer_refracted_rgb_batch) as render:
            result = renderer.synthesize_perturbed_dev_sequence(
                inputs, targets, np.random.default_rng(42), render_rgb=True, rgb_res=32)
        self.assertEqual(result["rgb_frames"].shape, (n, 32, 32, 3))
        np.testing.assert_array_equal(result["cx_cy_conf"][:, 0], render.call_args.args[2])
        np.testing.assert_array_equal(result["cx_cy_conf"][:, 1:], crop[:, 1:])
        self.assertFalse(np.array_equal(result["cx_cy_conf"], crop))
        np.testing.assert_array_equal(crop, np.full_like(crop, .6))


if __name__ == "__main__":
    unittest.main()
