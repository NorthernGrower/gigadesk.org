import React from 'react';

// What opened a trade, named beside its symbol. The bot writes the rule onto the
// trade itself (entry_source), so the desk reads that rather than guessing from
// the plan; a buy placed by hand and a holding the wallet sync imported are
// their own sources and outrank the bot's rules.
const SOURCES = {
  v3: {
    label: 'V3',
    tone: 'bg-amber-400/15 text-amber-400',
    hint: 'Opened by the V3 algorithm: its daily gates, a 2×ATR stop and a 30-bar horizon.',
  },
  top_pick: {
    label: 'Top pick',
    tone: 'bg-sky-400/15 text-sky-300',
    hint: 'Opened by the always-take top picks option: the best of the board, whether or not it clears the score bar. Its exit is the top pick exit: the scan\'s stop capped from the entry, a hold timer, the profit lock on the way up and the per-trade loss cap on the way down.',
  },
  harmonic: {
    label: 'Harmonic',
    tone: 'bg-violet-400/15 text-violet-300',
    hint: 'Opened by the harmonic pattern tool: a pattern completing at the price, with its own reversal-zone stop and projection target.',
  },
  gated: {
    label: 'Gated',
    tone: 'bg-secondary text-muted-foreground',
    hint: 'Opened by the scored entry gates: the score bar, the engine stack and the combo stack all agreed.',
  },
  manual: {
    label: 'Manual',
    tone: 'bg-accent/15 text-accent',
    hint: 'Bought by hand from the scanner. The bot manages its stop, target and trailing, and never sentiment-sells it.',
  },
  imported: {
    label: 'Imported',
    tone: 'bg-secondary text-muted-foreground',
    hint: 'A holding the wallet sync found on the exchange rather than one the bot bought. The bot manages it exactly as its own.',
  },
};

/**
 * The rule a trade came from, as one of the keys above. A row is read in the
 * order it was opened: a manual buy, an imported holding, then the entry source
 * the bot recorded — and only an older row with neither falls back to its own
 * flags, so a trade is never labelled with a rule it did not come from.
 */
export function tradeSource(trade) {
  const t = trade || {};
  if (t.manual === true) return 'manual';
  if (t.imported === true) return 'imported';
  const src = String(t.entry_source || '');
  if (src === 'v3' || src === 'top_pick' || src === 'harmonic') return src;
  if (t.v3 === true || t.v3_algo === true) return 'v3';
  if (t.harmonic) return 'harmonic';
  if (t.top_pick === true) return 'top_pick';
  return 'gated';
}

export default function SourceBadge({ trade, source }) {
  const key = source || tradeSource(trade);
  const meta = SOURCES[key] || SOURCES.gated;
  return (
    <span
      className={`whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] uppercase ${meta.tone}`}
      title={`${meta.label}: ${meta.hint}`}
    >
      {meta.label}
    </span>
  );
}

/** The same source as a word, for a list that prints its fields in a line. */
export function sourceLabel(trade) {
  return (SOURCES[tradeSource(trade)] || SOURCES.gated).label;
}