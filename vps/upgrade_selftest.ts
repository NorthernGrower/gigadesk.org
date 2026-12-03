// Self-test for the upgrade bench. Run with
//   deno run --allow-read vps/upgrade_selftest.ts
//
// The bench is what survived the reviewed scripts; the ledger says what each one
// decided. This pins the primitives against the studies' own arithmetic, and it
// proves the one rule the owner gave for the switch: while it is off, no value of
// the bench reaches a desk — nothing under the app or the functions imports it.

import {
  UPGRADE,
  atrDistance,
  byDistanceShare,
  percentileOf,
  resolveWyckoffCase,
  rmsScale,
  structureStop,
} from "../base44/shared/upgrade.ts";

let checks = 0;
function assert(ok: boolean, label: string) {
  checks += 1;
  if (!ok) throw new Error(`FAILED: ${label}`);
  console.log(`ok ${label}`);
}

// ---- 1. a distance in ATR, never in percent of price
assert(atrDistance(100, 110, 2) === 5, "ten above on a 2 ATR is five ATRs away");
assert(atrDistance(100, 90, 2) === 5, "and ten below is the same distance");
assert(atrDistance(0, 110, 2) === 0 && atrDistance(100, 110, 0) === 0, "an unusable price or ATR is no distance");

// ---- 2. the by-distance baseline: with no edge the target wins in
// stop / (stop + target), the column every binary read is printed beside
assert(Math.abs(byDistanceShare(2, 8) - 0.2) < 1e-9, "2 against 8 is one in five");
assert(Math.abs(byDistanceShare(5, 5) - 0.5) < 1e-9, "equal distances are even");
assert(byDistanceShare(0, 0) === 0, "nothing to weigh is no share");

// ---- 3. the structure stop is the Wyckoff case's own barrier
const bars: any[] = [];
for (let i = 0; i < 55; i += 1) bars.push({ t: i * 3600000, o: 100, h: 100.5, l: 99.5, c: 100, v: 100 });
bars.push({ t: 55 * 3600000, o: 100, h: 101, l: 98, c: 99, v: 300 });
bars.push({ t: 56 * 3600000, o: 100, h: 100.5, l: 99.5, c: 100, v: 100 });
bars.push({ t: 57 * 3600000, o: 99, h: 99.5, l: 97, c: 99.2, v: 150 });
bars.push({ t: 58 * 3600000, o: 99.2, h: 101.2, l: 99, c: 100.8, v: 100 });
const range = { low: 98, high: 101, height: 3 };
const spring = { kind: "spring", idx: 57, range };
const upthrust = { kind: "upthrust", idx: 58, range };
const sos = { kind: "sos", idx: 58, range };
assert(structureStop(spring, bars) === resolveWyckoffCase(bars, spring).stop, "a spring stops under its own low, as the study says");
assert(structureStop(spring, bars) === 97, "and that low is 97 here");
assert(structureStop(upthrust, bars) === resolveWyckoffCase(bars, upthrust).stop, "an upthrust stops over its own high, as the study says");
assert(structureStop(upthrust, bars) === 101.2, "and that high is the upthrust's own");
assert(structureStop(sos, bars) === 99.5, "a sign of strength stops at the range's middle");
assert(structureStop({ kind: "spring", idx: 999 }, bars) === null, "a bar that is not there is no level");

// ---- 4. the by-distance baseline and the study's case are one arithmetic
const springCase = resolveWyckoffCase(bars, spring);
assert(
  Math.abs(byDistanceShare(springCase.stopDist, springCase.targetDist) - springCase.expected) < 1e-9,
  "the baseline's share and the study's case share are one arithmetic",
);

// ---- 5. the bench's own readers still work through the one module
assert(Math.abs((percentileOf([1, 2, 3], 2) as number) - 100 / 3) < 1e-9, "the bench still ranks a value against its history");
assert(Math.abs((rmsScale([1, 2, 3, 4], 3, 4) as number) - Math.sqrt(30 / 4)) < 1e-9, "and still scales an oscillator by its own swing");
assert(rmsScale([1, 2, 3, 4], 3) === null, "with no full window there is no scale, and the read says so");

// ---- 6. the switch: off by default, and nothing in production reads the bench
assert(UPGRADE.default_on === false, "the structure switch ships off");
assert(UPGRADE.switch === "structure_engine", "and it is the one switch the owner asked for, per book");
assert(Math.abs(UPGRADE.split[0] - 0.5) < 1e-9 && Math.abs(UPGRADE.split[1] - 0.25) < 1e-9, "a 50/25/25 split, never a second read of the last third");

const bench = ["upgrade.ts", "wyckoff.ts", "divergence.ts", "moneyflow.ts"];
const offenders: string[] = [];
const walk = (dir: URL) => {
  for (const entry of Deno.readDirSync(dir)) {
    const child = new URL(entry.name + (entry.isDirectory ? "/" : ""), dir);
    if (entry.isDirectory) {
      walk(child);
      continue;
    }
    if (!entry.name.endsWith(".ts") && !entry.name.endsWith(".tsx")) continue;
    const path = String(child.pathname);
    const fromBench = path.includes("/shared/") && bench.some((b) => path.endsWith("/" + b));
    if (fromBench) continue;
    const text = Deno.readTextFileSync(child);
    for (const name of bench) {
      if (new RegExp(`shared/${name}`).test(text)) offenders.push(`${path} imports ${name}`);
    }
  }
};
walk(new URL("../base44/functions/", import.meta.url));
walk(new URL("../src/", import.meta.url));
assert(offenders.length === 0, `no desk reads the bench while it is off: ${offenders.join(", ") || "none"}`);

// ---- 7. the ledger exists and names the rejected, the kept and the switch
const ledger = Deno.readTextFileSync(new URL("./UPGRADE_LEDGER.md", import.meta.url));
assert(/Rejected, with the evidence/.test(ledger), "the ledger records what was rejected, with its evidence");
assert(/by-distance baseline/.test(ledger) && /ATR-normalised distance/.test(ledger), "and the two primitives kept from the studies");
assert(/off by default/.test(ledger), "and the switch the owner asked for");
assert(/never opens a trade/.test(ledger), "and that the structure read only votes, never opens");

console.log(`\nupgrade selftest passed: ${checks} checks`);
