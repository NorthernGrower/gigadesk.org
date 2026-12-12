// Fetches Kraken hourly bars for a handful of pairs, for the scanner study.
//   deno run --allow-net --allow-write --allow-read vps/fetch_1h.ts [pages]
// Pages back from now, 720 hours a page (Kraken's own cap per request), and
// writes <PAIR>_60.csv (time in seconds, o,h,l,c,v) into the research box.
// Kraken's public OHLC is rate limited: one request at a time, 1.5s apart.

const PAIRS = [
  "ADAUSD", "AVAXUSD", "DOTUSD", "LINKUSD", "SOLUSD",
  "XRPUSD", "ETHUSD", "LTCUSD", "BCHUSD", "GRTUSD",
];
const HOST = "https://api.kraken.com/0/public/OHLC";
const OUT = "/root/candlestick-research/data/raw/kraken_1h";
const PAGES = Math.max(1, Math.min(8, Number(Deno.args[0]) || 4));
const HOURS = 720;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Row = [number, string, string, string, string, string, string, number];

async function page(pair: string, since?: number): Promise<{ rows: Row[]; first: number }> {
  const url = `${HOST}?pair=${pair}&interval=60${since ? `&since=${since}` : ""}`;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const res = await fetch(url, { headers: { "user-agent": "gigadesk-research/1.0" } });
      if (res.status !== 200) throw new Error(`status ${res.status}`);
      const body = await res.json();
      const failed = Array.isArray(body.error) ? body.error : [];
      if (failed.length) throw new Error(failed.join(", "));
      const rows = Object.values(body.result || {}).find((v) => Array.isArray(v)) as Row[] | undefined;
      if (!rows || !rows.length) return { rows: [], first: 0 };
      return { rows, first: Number(rows[0][0]) };
    } catch (err) {
      console.log(`  ${pair}: ${String((err && err.message) || err)} (try ${attempt + 1})`);
      await sleep(4000);
    }
  }
  return { rows: [], first: 0 };
}

Deno.mkdirSync(OUT, { recursive: true });
for (const pair of PAIRS) {
  const seen = new Map<number, Row>();
  let since: number | undefined;
  for (let p = 0; p < PAGES; p += 1) {
    const got = await page(pair, since);
    if (!got.rows.length) break;
    for (const row of got.rows) seen.set(Number(row[0]), row);
    // page further back: the bar before this page's first one
    since = got.first - HOURS * 3600;
    await sleep(1500);
    if (got.rows.length < HOURS) break;
  }
  const rows = [...seen.values()].sort((a, b) => Number(a[0]) - Number(b[0]));
  if (!rows.length) {
    console.log(`${pair}: nothing`);
    continue;
  }
  const text = rows
    .map((r) => [r[0], r[1], r[2], r[3], r[4], r[6]].join(","))
    .join("\n");
  Deno.writeTextFileSync(`${OUT}/${pair}_60.csv`, `${text}\n`);
  const from = new Date(rows[0][0] * 1000).toISOString().slice(0, 10);
  const to = new Date(rows[rows.length - 1][0] * 1000).toISOString().slice(0, 10);
  console.log(`${pair}: ${rows.length} bars ${from} to ${to}`);
}
console.log("done");
