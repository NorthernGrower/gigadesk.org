import { base44 } from '@/api/base44Client';

// The words a connection's own message carries when its last read was refused
// at the exchange's edge (Cloudflare's 526 and its neighbours), including a
// row flagged before that state existed: the refusal never reached the
// exchange, so nothing was sent and the key was never tried. A rejected key's
// message never carries them, even with the probe's ray recorded beside it.
const EDGE_REFUSAL_TEXT = /refused the request before it reached|could not be reached from this app/i;

/** Whether a connection's last read was refused at the exchange's edge. */
export function edgeRefused(conn) {
  if (!conn) return false;
  if (conn.status === 'unreachable') return true;
  return conn.status === 'error' && EDGE_REFUSAL_TEXT.test(String(conn.status_message || ''));
}

/**
 * The desk's words for a read the exchange's edge refused, whichever state
 * the row is in: nothing was sent, the key was never tried, and the desk
 * retries on its own. A row flagged before this state existed holds the edge's
 * raw code in its message instead, which reads as a failure it never was.
 */
export const edgeRefusalWords = (conn, label) =>
  `The edge in front of ${label || conn?.label || 'the exchange'} could not be reached from this app — nothing was sent and your key was not tried. The desk retries on its own.`;

/**
 * Runs `onChange` (debounced) whenever any Trade record is created, updated or
 * deleted, so stats and lists refresh live without waiting for a bot cycle.
 * Returns an unsubscribe function for the effect cleanup.
 */
export function onTradesChange(onChange, debounceMs = 2000) {
  let timer = null;
  const fire = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      onChange();
    }, debounceMs);
  };
  const unsubscribe = base44.entities.Trade.subscribe(fire);
  return () => {
    if (timer) clearTimeout(timer);
    unsubscribe();
  };
}