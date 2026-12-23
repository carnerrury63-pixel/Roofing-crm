// Measures one address with the roof engine and lists it beside numbers you already trust.
// Run after `npx tsc -b`:
//   node tools/roof-compare/compare.mjs "1 Main St, Nashville, TN 37201" area=2400 ridge=60 valley=0 eave=118 rake=80 pitch=6
// Nothing is saved. Tape measurements are best; check a paid report's license before comparing with it.
import process from "node:process";
import { scanProperty } from "../../packages/roof/dist/index.js";

const [address, ...rest] = process.argv.slice(2);
if (!address) {
  process.stdout.write("Give an address in quotes, then area=, ridge=, hip=, valley=, eave=, rake=, pitch=\n");
  process.exit(1);
}
const known = Object.fromEntries(rest.map((r) => r.split("=")).map(([k, v]) => [k, Number(v)]));
const { report } = await scanProperty(address);
const out = [
  `${report.matchedAddress} | ${report.survey} | flown ${report.flownOn ?? report.surveyYear ?? "unknown"} | ${report.seconds}s`,
];
for (const { number, distanceM, roof } of report.buildings) {
  out.push(
    `\nRoof ${number}, ${distanceM.toFixed(0)} m from the address point, ${roof.facets.length} surfaces, ${roof.grade}`,
  );
  const ours = { area: roof.areaSqFt, pitch: roof.mainPitch, ...roof.lengthsFt };
  for (const [k, v] of Object.entries(ours)) {
    const ref = known[k];
    const gap = ref > 0 ? `   known ${ref}   ${(((v - ref) / ref) * 100).toFixed(1)}%` : "";
    out.push(`  ${k.padEnd(11)} ${v.toFixed(1)}${gap}`);
  }
  for (const f of roof.flags) out.push(`  - ${f}`);
}
process.stdout.write(out.join("\n") + "\n");
