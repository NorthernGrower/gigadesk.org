# Does the measured direction read improve the scanner's hit rate?

Generated: 2026-12-21T05:49:12.462Z · 50 coins · Binance public klines
from the shared cache, no keys, no orders · score read with the measured direction
read on 1h/4h only against the same score without it, on the same bars · hit = the
close 12 bars later on the picked side of the signal close · return net of 68 bps

## 4h — 50 coins, 17571 picks

| Set | Scored | Split | n | Hit rate | Net / trade |
| --- | --- | --- | ---: | ---: | ---: |
| flagged | base | train | 8787 | 45.37% | -1.135% |
| flagged | base | val | 4392 | 47.65% | -0.820% |
| flagged | base | oos | 4392 | 49.27% | -0.453% |
| flagged | base | all | 17571 | 46.92% | -0.886% |
| flagged | read | train | 8787 | 45.37% | -1.135% |
| flagged | read | val | 4392 | 47.65% | -0.820% |
| flagged | read | oos | 4392 | 49.27% | -0.453% |
| flagged | read | all | 17571 | 46.92% | -0.886% |

| flag (score >= 62) | base | train | 6197 | 44.02% | -1.358% |
| flag (score >= 62) | base | val | 3068 | 46.54% | -0.829% |
| flag (score >= 62) | base | oos | 3118 | 48.81% | -0.478% |
| flag (score >= 62) | base | all | 12383 | 45.85% | -1.005% |
| flag (score >= 62) | read | train | 6039 | 44.15% | -1.348% |
| flag (score >= 62) | read | val | 3018 | 46.42% | -0.838% |
| flag (score >= 62) | read | oos | 3048 | 48.79% | -0.458% |
| flag (score >= 62) | read | all | 12105 | 45.88% | -0.997% |

| hot (score >= 70) | base | train | 3545 | 42.85% | -1.513% |
| hot (score >= 70) | base | val | 1661 | 42.44% | -1.115% |
| hot (score >= 70) | base | oos | 1701 | 48.15% | -0.355% |
| hot (score >= 70) | base | all | 6907 | 44.06% | -1.132% |
| hot (score >= 70) | read | train | 3192 | 42.89% | -1.533% |
| hot (score >= 70) | read | val | 1489 | 42.71% | -1.090% |
| hot (score >= 70) | read | oos | 1526 | 47.97% | -0.448% |
| hot (score >= 70) | read | all | 6207 | 44.10% | -1.160% |

### The measured read's direction on these picks

| Read | n | Hit rate | Net / trade |
| --- | ---: | ---: | ---: |
| supports the side | 646 | 51.86% | -0.024% |
| argues against the side | 9809 | 44.26% | -1.109% |

### The top tenth by score

| Scored | Split | n | Hit rate | Net / trade |
| --- | --- | ---: | ---: | ---: |
| base | train | 878 | 43.96% | -1.549% |
| base | val | 439 | 39.41% | -1.502% |
| base | oos | 439 | 46.24% | -0.355% |
| base | all | 1757 | 43.26% | -1.356% |
| read | train | 878 | 43.28% | -1.711% |
| read | val | 439 | 41.00% | -1.321% |
| read | oos | 439 | 46.01% | -0.545% |
| read | all | 1757 | 43.31% | -1.292% |

The scanned set (score >= 62): base n=12383 hit= 45.85%  net= -1.005% → read n=12105 hit= 45.88%  net= -0.997% (hit +0.03 pts).
The hot tier (score >= 70): base n= 6907 hit= 44.06%  net= -1.132% → read n= 6207 hit= 44.10%  net= -1.160% (hit +0.04 pts).

## 1h — 50 coins, 28321 picks

| Set | Scored | Split | n | Hit rate | Net / trade |
| --- | --- | --- | ---: | ---: | ---: |
| flagged | base | train | 14161 | 48.86% | -0.666% |
| flagged | base | val | 7081 | 48.64% | -0.515% |
| flagged | base | oos | 7079 | 47.90% | -0.599% |
| flagged | base | all | 28321 | 48.56% | -0.612% |
| flagged | read | train | 14161 | 48.86% | -0.666% |
| flagged | read | val | 7081 | 48.64% | -0.515% |
| flagged | read | oos | 7079 | 47.90% | -0.599% |
| flagged | read | all | 28321 | 48.56% | -0.612% |

| flag (score >= 62) | base | train | 9915 | 48.06% | -0.700% |
| flag (score >= 62) | base | val | 4806 | 48.04% | -0.489% |
| flag (score >= 62) | base | oos | 4585 | 47.48% | -0.506% |
| flag (score >= 62) | base | all | 19306 | 47.92% | -0.601% |
| flag (score >= 62) | read | train | 9489 | 47.82% | -0.698% |
| flag (score >= 62) | read | val | 4616 | 47.57% | -0.511% |
| flag (score >= 62) | read | oos | 4394 | 47.47% | -0.508% |
| flag (score >= 62) | read | all | 18499 | 47.68% | -0.606% |

| hot (score >= 70) | base | train | 5300 | 45.91% | -0.910% |
| hot (score >= 70) | base | val | 2320 | 48.02% | -0.339% |
| hot (score >= 70) | base | oos | 2230 | 49.06% | -0.390% |
| hot (score >= 70) | base | all | 9850 | 47.12% | -0.658% |
| hot (score >= 70) | read | train | 4440 | 45.97% | -0.931% |
| hot (score >= 70) | read | val | 1945 | 48.07% | -0.341% |
| hot (score >= 70) | read | oos | 1898 | 48.84% | -0.385% |
| hot (score >= 70) | read | all | 8283 | 47.12% | -0.667% |

### The measured read's direction on these picks

| Read | n | Hit rate | Net / trade |
| --- | ---: | ---: | ---: |
| supports the side | 2201 | 50.66% | -0.646% |
| argues against the side | 18003 | 49.33% | -0.570% |

### The top tenth by score

| Scored | Split | n | Hit rate | Net / trade |
| --- | --- | ---: | ---: | ---: |
| base | train | 1416 | 43.36% | -1.248% |
| base | val | 708 | 50.56% | -0.181% |
| base | oos | 707 | 49.50% | -0.339% |
| base | all | 2832 | 46.08% | -0.817% |
| read | train | 1416 | 43.15% | -1.258% |
| read | val | 708 | 48.31% | -0.346% |
| read | oos | 707 | 48.80% | -0.421% |
| read | all | 2832 | 45.37% | -0.855% |

The scanned set (score >= 62): base n=19306 hit= 47.92%  net= -0.601% → read n=18499 hit= 47.68%  net= -0.606% (hit -0.24 pts).
The hot tier (score >= 70): base n= 9850 hit= 47.12%  net= -0.658% → read n= 8283 hit= 47.12%  net= -0.667% (hit +0.00 pts).

## 1d — 49 coins, 16631 picks

| Set | Scored | Split | n | Hit rate | Net / trade |
| --- | --- | --- | ---: | ---: | ---: |
| flagged | base | train | 8338 | 52.88% | 0.265% |
| flagged | base | val | 4167 | 48.84% | -0.718% |
| flagged | base | oos | 4126 | 60.47% | 1.823% |
| flagged | base | all | 16631 | 53.75% | 0.405% |
| flagged | read | train | 8338 | 52.88% | 0.265% |
| flagged | read | val | 4167 | 48.84% | -0.718% |
| flagged | read | oos | 4126 | 60.47% | 1.823% |
| flagged | read | all | 16631 | 53.75% | 0.405% |

| flag (score >= 62) | base | train | 5111 | 51.65% | -0.026% |
| flag (score >= 62) | base | val | 2709 | 48.54% | -0.470% |
| flag (score >= 62) | base | oos | 2636 | 61.46% | 1.995% |
| flag (score >= 62) | base | all | 10456 | 53.32% | 0.368% |
| flag (score >= 62) | read | train | 5154 | 51.57% | -0.066% |
| flag (score >= 62) | read | val | 2748 | 48.36% | -0.522% |
| flag (score >= 62) | read | oos | 2658 | 61.40% | 2.019% |
| flag (score >= 62) | read | all | 10560 | 53.21% | 0.340% |

| hot (score >= 70) | base | train | 1936 | 48.14% | -0.749% |
| hot (score >= 70) | base | val | 998 | 52.91% | 1.619% |
| hot (score >= 70) | base | oos | 986 | 58.72% | 0.810% |
| hot (score >= 70) | base | all | 3920 | 52.02% | 0.246% |
| hot (score >= 70) | read | train | 2055 | 47.64% | -0.818% |
| hot (score >= 70) | read | val | 1084 | 52.40% | 1.365% |
| hot (score >= 70) | read | oos | 1055 | 58.77% | 0.748% |
| hot (score >= 70) | read | all | 4194 | 51.67% | 0.140% |

### The measured read's direction on these picks

| Read | n | Hit rate | Net / trade |
| --- | ---: | ---: | ---: |
| supports the side | 3011 | 49.85% | 0.115% |
| argues against the side | 67 | 44.78% | 2.552% |

### The top tenth by score

| Scored | Split | n | Hit rate | Net / trade |
| --- | --- | ---: | ---: | ---: |
| base | train | 833 | 48.14% | -1.203% |
| base | val | 416 | 58.89% | 3.556% |
| base | oos | 412 | 54.85% | 0.500% |
| base | all | 1663 | 52.13% | 0.322% |
| read | train | 833 | 46.94% | -1.264% |
| read | val | 416 | 58.41% | 3.215% |
| read | oos | 412 | 54.85% | 0.457% |
| read | all | 1663 | 51.65% | 0.260% |

The scanned set (score >= 62): base n=10456 hit= 53.32%  net=  0.368% → read n=10560 hit= 53.21%  net=  0.340% (hit -0.11 pts).
The hot tier (score >= 70): base n= 3920 hit= 52.02%  net=  0.246% → read n= 4194 hit= 51.67%  net=  0.140% (hit -0.35 pts).

## How to read this

- A pick's side is the scanner's, and the measured read never changes a side; it
  only moves the score by at most ±8 points. So only the sets the score flags or
  ranks can show a difference — the flagged set and the top tenth.
- Hit is whether the close 12 bars later was on the picked side of the signal
  close. Net is the side-adjusted return over those 12 bars, less the 68 bps
  round trip.
- The measured read supports the side when its points are positive on the pick
  (the read agrees with the scanner), and argues against it when they are
  negative. A scanner pick is never gated on it.

This is measurement, not a signal. It places no orders and holds no keys.
