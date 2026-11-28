// Chart-pattern recognition for the signal engine: the classic swing patterns
// read off the alternating pivot sequence, plus a consolidation-flag detector on
// the raw candles.
//
// The pattern set, the identification rules, the breakout that activates a
// pattern and the measured-move targets follow Fidelity's "Identifying Chart
// Patterns" guide (with Charles D. Kirkpatrick II): a pattern is bounded by at
// least two trend lines, and "a pattern is not complete or activated until an
// actual breakout occurs". Each shape projects its own target:
//
//   pattern         the line it breaks        target
//   double top      the trough between peaks  peak-to-trough height, subtracted
//   double bottom   the peak between troughs  trough-to-peak height, added
//   triple top      the lowest trough         pattern height, subtracted from it
//   triple bottom   the highest peak          pattern height, added to it
//   H&S top         the neckline              head-to-neckline height, below
//   rectangle       the band's edge           band height, from the edge broken
//   triangles       the flat or broken edge   pattern height, from the breakout
//   wedges          the pattern's trend line  the trough (down break) or the
//                                            pattern height (up break)
//   cup and handle  the rim                  cup depth, added to the breakout
//   flags/pennants  the consolidation's edge  the pole, projected from the far side
//
// Every detector is conservative — an ambiguous or thin shape returns "none", so
// the pattern desk never blocks a clean setup — and a breakout counts as
// confirmed only once the price clears the level by BREAKOUT_FILTER_PCT, which is
// the guide's "percentage or point" confirmation filter.

/** How far past a line the price must trade before the breakout counts (%). */
export const BREAKOUT_FILTER_PCT = 1;

const broke = (price: number, level: number, up: boolean, filterPct = BREAKOUT_FILTER_PCT) =>
  level > 0 && (up ? price >= level * (1 + filterPct / 100) : price <= level * (1 - filterPct / 100));

// the answer when no shape is there: nothing to break, no target, no signal
const NO_PATTERN = {
  name: "none",
  bias: "neutral",
  quality: 0,
  recency: 0,
  breakout: null,
  direction: "either",
  confirmed: false,
  target: null,
};

/** Alternating swing sequence: consecutive same-kind pivots collapse to the extreme. */
function swingSeq(pivotList) {
  const seq = [];
  for (const p of pivotList) {
    const prev = seq[seq.length - 1];
    if (prev && prev.kind === p.kind) {
      if ((p.kind === "high" && p.price > prev.price) || (p.kind === "low" && p.price < prev.price)) {
        seq[seq.length - 1] = p;
      }
    } else {
      seq.push(p);
    }
  }
  return seq;
}

// double top / bottom: two swing extremes within tolerance, separated by an
// intervening opposite swing — the reversal point, which becomes the line the
// pattern breaks through. The guide: two peaks or troughs "usually at roughly the
// same price", and "price must break out of middle reversal point".
function doubleExtreme(seq, price) {
  const tol = price * 0.02;
  const lows = seq.filter((p) => p.kind === "low");
  const highs = seq.filter((p) => p.kind === "high");
  const build = (extremes, kind) => {
    if (extremes.length < 2) return null;
    const second = extremes[extremes.length - 1];
    const first = extremes[extremes.length - 2];
    if (Math.abs(first.price - second.price) > tol) return null;
    const between = seq.filter((p) => p.i > first.i && p.i < second.i && p.kind !== kind);
    if (!between.length) return null;
    const up = kind === "low";
    // the neckline: the peak between two troughs, the trough between two peaks.
    // It is the extreme of the intermittent swings that has to be cleared, so a
    // top breaks the lowest of its troughs and a bottom the highest of its peaks.
    const neck = up ? Math.max(...between.map((p) => p.price)) : Math.min(...between.map((p) => p.price));
    if (!(neck > 0)) return null;
    // the extremes must sit clear of the neckline or the shape is no reversal:
    // above it for a bottom, below it for a top
    const edge = up ? Math.max(first.price, second.price) : Math.min(first.price, second.price);
    if (up ? !(neck > edge * 1.015) : !(neck < edge * 0.985)) return null;
    const confirmed = broke(price, neck, up);
    const height = up ? neck - Math.min(first.price, second.price) : Math.max(first.price, second.price) - neck;
    return {
      name: up ? "double bottom" : "double top",
      bias: up ? "bullish" : "bearish",
      quality: confirmed ? 3 : 2,
      recency: second.i,
      breakout: neck,
      direction: up ? "up" : "down",
      confirmed,
      target: up ? neck + height : neck - height,
    };
  };
  return build(lows, "low") || build(highs, "high");
}

// triple top / bottom: three swing extremes within a tight band. The guide:
// "three distinct peaks at roughly the same price level separated by two
// intermittent troughs", broken at the extreme of those troughs.
function tripleExtreme(seq, price) {
  const tol = price * 0.018;
  const build = (extremes, kind) => {
    if (extremes.length < 3) return null;
    const [a, b, c] = extremes.slice(-3);
    const top = Math.max(a.price, b.price, c.price);
    const bottom = Math.min(a.price, b.price, c.price);
    if (top - bottom > tol) return null;
    const between = seq.filter((p) => p.i > a.i && p.i < c.i && p.kind !== kind);
    if (!between.length) return null;
    const up = kind === "low";
    const neck = up ? Math.max(...between.map((p) => p.price)) : Math.min(...between.map((p) => p.price));
    if (!(neck > 0)) return null;
    if (up ? !(neck > top * 1.015) : !(neck < bottom * 0.985)) return null;
    // the guide takes the height the whole pattern covers and projects it from
    // the line the pattern breaks
    const height = up ? neck - bottom : top - neck;
    const confirmed = broke(price, neck, up);
    return {
      name: up ? "triple bottom" : "triple top",
      bias: up ? "bullish" : "bearish",
      quality: confirmed ? 4 : 3,
      recency: c.i,
      breakout: neck,
      direction: up ? "up" : "down",
      confirmed,
      target: up ? neck + height : neck - height,
    };
  };
  return (
    build(seq.filter((p) => p.kind === "low"), "low") ||
    build(seq.filter((p) => p.kind === "high"), "high")
  );
}

// head & shoulders (three highs, middle highest) and its inverse. The guide:
// "pattern is only complete on breaking the neckline", and the target is "the
// distance from the head to the neckline projected from the neckline".
function headShoulders(seq, price) {
  const tol = price * 0.03;
  const build = (extremes, kind) => {
    if (extremes.length < 3) return null;
    const [s1, head, s2] = extremes.slice(-3);
    if (s2.i - s1.i < 6) return null;
    if (kind === "high") {
      if (!(head.price > s1.price && head.price > s2.price)) return null;
      if (Math.abs(s1.price - s2.price) > tol) return null;
      const lows = seq.filter((p) => p.i > s1.i && p.i < s2.i && p.kind === "low");
      const neck = lows.length ? Math.min(...lows.map((p) => p.price)) : null;
      if (!neck) return null;
      const height = head.price - neck;
      const confirmed = broke(price, neck, false);
      return {
        name: "head and shoulders",
        bias: "bearish",
        quality: confirmed ? 3 : 2,
        recency: s2.i,
        breakout: neck,
        direction: "down",
        confirmed,
        target: neck - height,
      };
    }
    if (!(head.price < s1.price && head.price < s2.price)) return null;
    if (Math.abs(s1.price - s2.price) > tol) return null;
    const highs = seq.filter((p) => p.i > s1.i && p.i < s2.i && p.kind === "high");
    const neck = highs.length ? Math.max(...highs.map((p) => p.price)) : null;
    if (!neck) return null;
    const height = neck - head.price;
    const confirmed = broke(price, neck, true);
    return {
      name: "inverse head and shoulders",
      bias: "bullish",
      quality: confirmed ? 3 : 2,
      recency: s2.i,
      breakout: neck,
      direction: "up",
      confirmed,
      target: neck + height,
    };
  };
  return (
    build(seq.filter((p) => p.kind === "high"), "high") ||
    build(seq.filter((p) => p.kind === "low"), "low")
  );
}

// rectangle: a trading range bounded by two roughly level lines, touched at least
// twice on each side. The guide warns it "often has many false breakouts", so a
// breakout is what turns the range into a direction, and the target is the height
// of the range projected from the edge that gave way.
function rectangle(seq, price) {
  const highs = seq.filter((p) => p.kind === "high").slice(-2);
  const lows = seq.filter((p) => p.kind === "low").slice(-2);
  if (highs.length < 2 || lows.length < 2) return null;
  const resistance = Math.max(...highs.map((p) => p.price));
  const support = Math.min(...lows.map((p) => p.price));
  if (!(support > 0) || !(resistance > support)) return null;
  // both lines have to be level: each pair of touches within 2% of the other
  if (Math.abs(highs[0].price - highs[1].price) > resistance * 0.02) return null;
  if (Math.abs(lows[0].price - lows[1].price) > support * 0.02) return null;
  const height = resistance - support;
  // an inside range is no rectangle, and a range a third of the price wide is a
  // trend rather than a consolidation
  if (height < price * 0.015 || height > price * 0.35) return null;
  const up = broke(price, resistance, true);
  const down = broke(price, support, false);
  return {
    name: "rectangle",
    // neutral until an edge is broken, exactly as the guide reads the pattern
    bias: up ? "bullish" : down ? "bearish" : "neutral",
    quality: up || down ? 3 : 2,
    recency: seq[seq.length - 1].i,
    breakout: down ? support : resistance,
    direction: up ? "up" : down ? "down" : "either",
    confirmed: up || down,
    // the guide measures the target from the edge broken, so an unconfirmed
    // range has nothing to project from yet
    target: up ? resistance + height : down ? support - height : null,
  };
}

// diamond top / bottom: swings expand for at least two steps, then contract for
// two — the widening-then-narrowing range. Which one is read from where the
// window's extreme sits: at a high near the middle it is a topping diamond,
// at a low near the middle a bottoming one. The guide carries no measured move
// for a diamond, so none is invented here.
function diamond(seq, price) {
  const swings = [];
  for (let i = 1; i < seq.length; i++) {
    swings.push({ amp: Math.abs(seq[i].price - seq[i - 1].price), dir: seq[i].price > seq[i - 1].price });
  }
  const w = swings.slice(-5);
  if (w.length < 5) return null;
  const grows = w[1].amp >= w[0].amp * 1.15 && w[2].amp >= w[1].amp * 1.15;
  const shrinks = w[3].amp <= w[2].amp * 0.85 && w[4].amp <= w[3].amp * 0.85;
  if (!grows || !shrinks) return null;
  const window = seq.slice(-6);
  const windowHigh = window.reduce((m, p) => (p.price > m ? p.price : m), 0);
  const windowLow = window.reduce((m, p) => (p.price < m ? p.price : m), Infinity);
  const midHigh = Math.max(...window.slice(1, 5).filter((p) => p.kind === "high").map((p) => p.price), 0);
  const midLow = Math.min(...window.slice(1, 5).filter((p) => p.kind === "low").map((p) => p.price), Infinity);
  if (midHigh >= windowHigh * 0.999 && midHigh > windowLow) {
    const confirmed = broke(price, windowLow, false);
    return {
      name: "diamond top",
      bias: "bearish",
      quality: confirmed ? 3 : 2,
      recency: seq[seq.length - 1].i,
      breakout: windowLow,
      direction: "down",
      confirmed,
      target: null,
    };
  }
  if (midLow <= windowLow * 1.001 && midLow < windowHigh) {
    const confirmed = broke(price, windowHigh, true);
    return {
      name: "diamond bottom",
      bias: "bullish",
      quality: confirmed ? 3 : 2,
      recency: seq[seq.length - 1].i,
      breakout: windowHigh,
      direction: "up",
      confirmed,
      target: null,
    };
  }
  return null;
}

// triangles and wedges: slopes of the last two highs and lows, per bar, in %.
// The guide: each bound is touched at least twice, the breakout is through the
// line that gives way, and the target is the pattern's own height projected from
// that breakout — except in a wedge breaking down, where "the lowest trough in
// the pattern is the price target".
function wedgeTriangle(seq, price) {
  const highs = seq.filter((p) => p.kind === "high");
  const lows = seq.filter((p) => p.kind === "low");
  if (highs.length < 3 || lows.length < 3) return null;
  const slope = (a, b) => ((b.price - a.price) / a.price) * 100 / Math.max(1, b.i - a.i);
  const sH = slope(highs[highs.length - 2], highs[highs.length - 1]);
  const sL = slope(lows[lows.length - 2], lows[lows.length - 1]);
  const flat = 0.02;
  const recency = seq[seq.length - 1].i;
  const high = Math.max(...highs.slice(-3).map((p) => p.price));
  const low = Math.min(...lows.slice(-3).map((p) => p.price));
  const height = high - low;
  if (!(height > 0)) return null;
  if (Math.abs(sH) < flat && sL > flat) {
    const confirmed = broke(price, high, true);
    return {
      name: "ascending triangle",
      bias: "bullish",
      quality: confirmed ? 4 : 3,
      recency,
      breakout: high,
      direction: "up",
      confirmed,
      target: high + height,
    };
  }
  if (sH < -flat && Math.abs(sL) < flat) {
    const confirmed = broke(price, low, false);
    return {
      name: "descending triangle",
      bias: "bearish",
      quality: confirmed ? 4 : 3,
      recency,
      breakout: low,
      direction: "down",
      confirmed,
      target: low - height,
    };
  }
  if (sH < -flat && sL > flat) {
    // a symmetrical triangle breaks either way: the nearer line gives way first,
    // and the target is the pattern's height measured from it
    const up = Math.abs(high - price) <= Math.abs(price - low);
    const level = up ? high : low;
    const confirmed = broke(price, level, up);
    return {
      name: "symmetrical triangle",
      bias: "neutral",
      quality: confirmed ? 3 : 2,
      recency,
      breakout: level,
      direction: up ? "up" : "down",
      confirmed,
      target: up ? level + height : level - height,
    };
  }
  if (sH > 0 && sL > sH) {
    const confirmed = broke(price, low, false);
    return {
      name: "rising wedge",
      bias: "bearish",
      quality: confirmed ? 3 : 2,
      recency,
      breakout: low,
      direction: "down",
      confirmed,
      // a wedge breaking down targets its own lowest trough
      target: low,
    };
  }
  if (sH < 0 && sL < sH) {
    const confirmed = broke(price, high, true);
    return {
      name: "falling wedge",
      bias: "bullish",
      quality: confirmed ? 3 : 2,
      recency,
      breakout: high,
      direction: "up",
      confirmed,
      target: high + height,
    };
  }
  return null;
}

// cup & handle: a U of lows with matching rims and price back near the rim. The
// guide: "pattern is complete with breakout above both lips", and the target is
// the right lip down to the bottom of the cup, added to the breakout price.
function cupHandle(seq, price) {
  const lows = seq.filter((p) => p.kind === "low");
  if (lows.length < 3) return null;
  const window = lows.slice(-4);
  const first = window[0];
  const last = window[window.length - 1];
  const middle = window.slice(1, -1);
  if (!middle.length) return null;
  const bottom = Math.min(...middle.map((p) => p.price), ...window.slice(1, -1).map((p) => p.price));
  const tol = price * 0.03;
  const depth = (first.price - bottom) / first.price;
  if (
    Math.abs(first.price - last.price) <= tol &&
    depth >= 0.04 &&
    price >= bottom * 1.06 &&
    price >= first.price * 0.97
  ) {
    const rim = Math.max(first.price, last.price);
    const height = Math.max(0, last.price - bottom);
    const confirmed = broke(price, rim, true);
    return {
      name: "cup and handle",
      bias: "bullish",
      quality: confirmed ? 3 : 2,
      recency: last.i,
      breakout: rim,
      direction: "up",
      confirmed,
      target: rim + height,
    };
  }
  return null;
}

// bull/bear flag (the guide's pennant is the same shape): a sharp pole followed
// by a tight consolidation. The target is the pole's height projected from the
// far side of the consolidation — "take the height from the start of the flag
// pole to the highest peak in the pennant, and add that amount to the bottom of
// the pennant".
function flagPattern(candles, price) {
  const n = candles.length;
  if (n < 30) return null;
  const poleStart = candles[n - 21].c;
  const pole = ((candles[n - 11].c - poleStart) / poleStart) * 100;
  if (Math.abs(pole) < 8) return null;
  const box = candles.slice(-10);
  const hi = Math.max(...box.map((c) => c.h));
  const lo = Math.min(...box.map((c) => c.l));
  if ((hi - lo) / price > 0.035) return null;
  const up = pole > 0;
  // the breakout clears the far side of the consolidation, against the flag's tilt
  const level = up ? hi : lo;
  const confirmed = broke(price, level, up);
  const height = up ? Math.max(0, hi - poleStart) : Math.max(0, poleStart - lo);
  return {
    name: up ? "bull flag" : "bear flag",
    bias: up ? "bullish" : "bearish",
    quality: confirmed ? 3 : 2,
    recency: n - 1,
    breakout: level,
    direction: up ? "up" : "down",
    confirmed,
    target: up ? lo + height : hi - height,
  };
}

/**
 * The most significant chart pattern on the current swing structure: the
 * highest-quality, most recent detection wins. Returns
 * {name, bias: bullish|bearish|neutral, quality: 0-4, recency, breakout,
 *  direction, confirmed, target} — `breakout` being the line the pattern has to
 * clear, `target` the measured move it projects.
 */
export function chartPattern(pivotList, candles, price) {
  const seq = swingSeq(pivotList);
  if (seq.length >= 4) {
    const found = [
      tripleExtreme(seq, price),
      headShoulders(seq, price),
      doubleExtreme(seq, price),
      rectangle(seq, price),
      diamond(seq, price),
      wedgeTriangle(seq, price),
      cupHandle(seq, price),
    ].filter(Boolean);
    if (found.length) {
      found.sort((a, b) => b.quality - a.quality || b.recency - a.recency);
      return found[0];
    }
  }
  return flagPattern(candles, price) || NO_PATTERN;
}
