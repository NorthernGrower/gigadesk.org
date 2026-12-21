# Does the measured direction read, as its own vote, improve the scanner?

Generated: 2026-12-21T06:04:46.664Z · 50 coins · Binance public klines
from the shared cache, no keys, no orders · score with the read as its own vote
(a sixth category on 1h/4h/1d, weight 0.2) against the same score without it, on
the same bars, each set's hit measured on its own picked side · hit = the close 12 bars
later on the picked side of the signal close · return net of 68 bps

## 4h — 50 coins, 17571 picks

| Set | Scored | Split | n | Hit rate | Net / trade |
| --- | --- | --- | ---: | ---: | ---: |
| flagged | base | train | 8787 | 45.37% | -1.135% |
| flagged | base | val | 4392 | 47.65% | -0.820% |
| flagged | base | oos | 4392 | 49.27% | -0.453% |
| flagged | base | all | 17571 | 46.92% | -0.886% |
| flagged | read | train | 8787 | 45.60% | -1.129% |
| flagged | read | val | 4392 | 47.24% | -0.824% |
| flagged | read | oos | 4392 | 49.57% | -0.453% |
| flagged | read | all | 17571 | 47.00% | -0.884% |

| flag (score >= 62) | base | train | 6197 | 44.02% | -1.358% |
| flag (score >= 62) | base | val | 3068 | 46.54% | -0.829% |
| flag (score >= 62) | base | oos | 3118 | 48.81% | -0.478% |
| flag (score >= 62) | base | all | 12383 | 45.85% | -1.005% |
| flag (score >= 62) | read | train | 4973 | 44.04% | -1.431% |
| flag (score >= 62) | read | val | 2458 | 45.12% | -0.983% |
| flag (score >= 62) | read | oos | 2509 | 48.59% | -0.533% |
| flag (score >= 62) | read | all | 9940 | 45.45% | -1.093% |

| hot (score >= 70) | base | train | 3545 | 42.85% | -1.513% |
| hot (score >= 70) | base | val | 1661 | 42.44% | -1.115% |
| hot (score >= 70) | base | oos | 1701 | 48.15% | -0.355% |
| hot (score >= 70) | base | all | 6907 | 44.06% | -1.132% |
| hot (score >= 70) | read | train | 1462 | 43.64% | -1.554% |
| hot (score >= 70) | read | val | 603 | 41.29% | -1.427% |
| hot (score >= 70) | read | oos | 628 | 46.97% | -0.643% |
| hot (score >= 70) | read | all | 2693 | 43.89% | -1.313% |

### The read's own vote (|score| >= 20)

| Scored | n | Hit rate | Net / trade |
| --- | ---: | ---: | ---: |
| the read's side | train | 1742 | 57.52% | 0.447% |
| the read's side | val | 787 | 59.34% | 0.371% |
| the read's side | oos | 744 | 47.18% | -1.746% |
| the read's side | all | 3273 | 55.61% | -0.070% |
| the scanner, read in | train | 1742 | 42.59% | -1.781% |
| the scanner, read in | val | 787 | 40.15% | -1.716% |
| the scanner, read in | oos | 744 | 53.09% | 0.423% |
| the scanner, read in | all | 3273 | 44.39% | -1.264% |

### The top tenth by score

| Scored | Split | n | Hit rate | Net / trade |
| --- | --- | ---: | ---: | ---: |
| base | train | 878 | 43.96% | -1.549% |
| base | val | 439 | 39.41% | -1.502% |
| base | oos | 439 | 46.24% | -0.355% |
| base | all | 1757 | 43.26% | -1.356% |
| read | train | 878 | 43.28% | -1.674% |
| read | val | 439 | 39.86% | -1.361% |
| read | oos | 439 | 47.61% | -0.702% |
| read | all | 1757 | 43.08% | -1.436% |

The scanned set (score >= 62): base n=12383 hit= 45.85%  net= -1.005% → read n= 9940 hit= 45.45%  net= -1.093% (hit -0.40 pts).
The hot tier (score >= 70): base n= 6907 hit= 44.06%  net= -1.132% → read n= 2693 hit= 43.89%  net= -1.313% (hit -0.17 pts).

## 1h — 50 coins, 28321 picks

| Set | Scored | Split | n | Hit rate | Net / trade |
| --- | --- | --- | ---: | ---: | ---: |
| flagged | base | train | 14161 | 48.86% | -0.666% |
| flagged | base | val | 7081 | 48.64% | -0.515% |
| flagged | base | oos | 7079 | 47.90% | -0.599% |
| flagged | base | all | 28321 | 48.56% | -0.612% |
| flagged | read | train | 14161 | 48.73% | -0.664% |
| flagged | read | val | 7081 | 48.61% | -0.520% |
| flagged | read | oos | 7079 | 48.20% | -0.592% |
| flagged | read | all | 28321 | 48.57% | -0.610% |

| flag (score >= 62) | base | train | 9915 | 48.06% | -0.700% |
| flag (score >= 62) | base | val | 4806 | 48.04% | -0.489% |
| flag (score >= 62) | base | oos | 4585 | 47.48% | -0.506% |
| flag (score >= 62) | base | all | 19306 | 47.92% | -0.601% |
| flag (score >= 62) | read | train | 7395 | 46.56% | -0.817% |
| flag (score >= 62) | read | val | 3543 | 47.47% | -0.469% |
| flag (score >= 62) | read | oos | 3372 | 48.01% | -0.496% |
| flag (score >= 62) | read | all | 14310 | 47.13% | -0.655% |

| hot (score >= 70) | base | train | 5300 | 45.91% | -0.910% |
| hot (score >= 70) | base | val | 2320 | 48.02% | -0.339% |
| hot (score >= 70) | base | oos | 2230 | 49.06% | -0.390% |
| hot (score >= 70) | base | all | 9850 | 47.12% | -0.658% |
| hot (score >= 70) | read | train | 1705 | 43.99% | -1.208% |
| hot (score >= 70) | read | val | 658 | 48.18% | -0.365% |
| hot (score >= 70) | read | oos | 676 | 49.11% | -0.437% |
| hot (score >= 70) | read | all | 3039 | 46.03% | -0.854% |

### The read's own vote (|score| >= 20)

| Scored | n | Hit rate | Net / trade |
| --- | ---: | ---: | ---: |
| the read's side | train | 5324 | 51.65% | -0.487% |
| the read's side | val | 2237 | 47.34% | -1.064% |
| the read's side | oos | 2298 | 49.65% | -0.964% |
| the read's side | all | 9859 | 50.21% | -0.729% |
| the scanner, read in | train | 5324 | 48.50% | -0.837% |
| the scanner, read in | val | 2237 | 52.21% | -0.262% |
| the scanner, read in | oos | 2298 | 49.56% | -0.384% |
| the scanner, read in | all | 9859 | 49.59% | -0.601% |

### The top tenth by score

| Scored | Split | n | Hit rate | Net / trade |
| --- | --- | ---: | ---: | ---: |
| base | train | 1416 | 43.36% | -1.248% |
| base | val | 708 | 50.56% | -0.181% |
| base | oos | 707 | 49.50% | -0.339% |
| base | all | 2832 | 46.08% | -0.817% |
| read | train | 1416 | 43.22% | -1.279% |
| read | val | 708 | 48.45% | -0.343% |
| read | oos | 707 | 49.22% | -0.422% |
| read | all | 2832 | 45.37% | -0.902% |

The scanned set (score >= 62): base n=19306 hit= 47.92%  net= -0.601% → read n=14310 hit= 47.13%  net= -0.655% (hit -0.79 pts).
The hot tier (score >= 70): base n= 9850 hit= 47.12%  net= -0.658% → read n= 3039 hit= 46.03%  net= -0.854% (hit -1.08 pts).

## 1d — 49 coins, 16631 picks

| Set | Scored | Split | n | Hit rate | Net / trade |
| --- | --- | --- | ---: | ---: | ---: |
| flagged | base | train | 8338 | 52.88% | 0.265% |
| flagged | base | val | 4167 | 48.84% | -0.718% |
| flagged | base | oos | 4126 | 60.47% | 1.823% |
| flagged | base | all | 16631 | 53.75% | 0.405% |
| flagged | read | train | 8338 | 52.69% | 0.232% |
| flagged | read | val | 4167 | 48.74% | -0.752% |
| flagged | read | oos | 4126 | 60.28% | 1.757% |
| flagged | read | all | 16631 | 53.58% | 0.364% |

| flag (score >= 62) | base | train | 5111 | 51.65% | -0.026% |
| flag (score >= 62) | base | val | 2709 | 48.54% | -0.470% |
| flag (score >= 62) | base | oos | 2636 | 61.46% | 1.995% |
| flag (score >= 62) | base | all | 10456 | 53.32% | 0.368% |
| flag (score >= 62) | read | train | 4214 | 50.55% | -0.189% |
| flag (score >= 62) | read | val | 2262 | 48.10% | -0.325% |
| flag (score >= 62) | read | oos | 2205 | 60.77% | 1.747% |
| flag (score >= 62) | read | all | 8681 | 52.51% | 0.268% |

| hot (score >= 70) | base | train | 1936 | 48.14% | -0.749% |
| hot (score >= 70) | base | val | 998 | 52.91% | 1.619% |
| hot (score >= 70) | base | oos | 986 | 58.72% | 0.810% |
| hot (score >= 70) | base | all | 3920 | 52.02% | 0.246% |
| hot (score >= 70) | read | train | 984 | 46.65% | -1.270% |
| hot (score >= 70) | read | val | 503 | 57.06% | 2.816% |
| hot (score >= 70) | read | oos | 504 | 55.75% | 0.390% |
| hot (score >= 70) | read | all | 1991 | 51.58% | 0.182% |

### The read's own vote (|score| >= 20)

| Scored | n | Hit rate | Net / trade |
| --- | ---: | ---: | ---: |
| the read's side | train | 565 | 44.25% | 0.039% |
| the read's side | val | 373 | 51.21% | 0.292% |
| the read's side | oos | 261 | 52.49% | 0.544% |
| the read's side | all | 1199 | 48.21% | 0.228% |
| the scanner, read in | train | 565 | 43.89% | 0.045% |
| the scanner, read in | val | 373 | 51.21% | 0.344% |
| the scanner, read in | oos | 261 | 52.11% | 0.487% |
| the scanner, read in | all | 1199 | 47.96% | 0.234% |

### The top tenth by score

| Scored | Split | n | Hit rate | Net / trade |
| --- | --- | ---: | ---: | ---: |
| base | train | 833 | 48.14% | -1.203% |
| base | val | 416 | 58.89% | 3.556% |
| base | oos | 412 | 54.85% | 0.500% |
| base | all | 1663 | 52.13% | 0.322% |
| read | train | 833 | 46.22% | -1.309% |
| read | val | 416 | 58.89% | 3.378% |
| read | oos | 412 | 54.13% | 0.170% |
| read | all | 1663 | 51.23% | 0.125% |

The scanned set (score >= 62): base n=10456 hit= 53.32%  net=  0.368% → read n= 8681 hit= 52.51%  net=  0.268% (hit -0.81 pts).
The hot tier (score >= 70): base n= 3920 hit= 52.02%  net=  0.246% → read n= 1991 hit= 51.58%  net=  0.182% (hit -0.43 pts).

## How to read this

- On 1h, 4h and 1d the measured read is its own vote: the five desks scaled
  to 0.8, the read's category at 0.2 — so it moves a side's score by up to 20
  points and can change the side the scanner picks. On every other timeframe
  the desks stand alone, exactly as before.
- A set scored `base` is the scanner's desks alone; `read` is the scanner
  with the read's vote in. Each set's hit is measured on its own picked side.
- The read's own vote is the side the direction read alone picks when its
  score is at or over ±20 — the same thresholds the direction tables use.

This is measurement, not a signal. It places no orders and holds no keys.
