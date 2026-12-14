"""Phase 29 Python twin: verify cashmemo_domain.round2 == cashmemo_rollforward.round2 on 300,000 values."""

import math
import os
import random
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

import cashmemo_domain as D  # noqa: E402
import cashmemo_rollforward as RF  # noqa: E402


def _same_num(a, b):
    return a == b and math.copysign(1.0, a) == math.copysign(1.0, b)


def test_round2_parity_300k_values():
    edges = [
        0.0, -0.0, float("nan"), float("inf"), float("-inf"),
        74.835, -74.835, -847.585, 847.585, 8655.505, -8655.505,
        1.005, -1.005, 2.675, -2.675, -0.001, 0.001, 0.0049, 0.005, -0.005,
        1e21, -1e21, 1e-8, -1e-8,
    ]
    for v in edges:
        got = D.round2(v)
        want = RF.round2(v)
        assert _same_num(got, want), f"Edge mismatch {v}: domain={got}, rf={want}"

    assert D.round2(74.835) == 74.84
    assert D.round2(-847.585) == -847.59
    assert D.round2(8655.505) == 8655.51

    rng = random.Random(20261214)
    for i in range(300_000):
        sign = -1 if (i % 3 == 0) else 1
        if i % 4 == 0:
            base = rng.randrange(1_000_000)
            val = sign * float(f"{base // 100}.{base % 100:02d}5")
        else:
            val = sign * (rng.random() * 1e6) / (1 + rng.randrange(1000))
        got = D.round2(val)
        want = RF.round2(val)
        assert _same_num(got, want), f"Mismatch #{i} val={val}: domain={got}, rf={want}"
