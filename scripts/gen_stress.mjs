// Generates test/fixtures/stress_20k.svg: 8 layers x 2,500 rects = 20,000
// elements, structured like a ggplot export (translate-wrapped layers).
// Run: node scripts/gen_stress.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const LAYERS = 8;
const PER_LAYER = 2500;
const W = 960;
const H = 640;

// Deterministic LCG so the fixture is reproducible.
let seed = 42;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

const palette = ['#F8766D', '#B79F00', '#00BA38', '#00C19F', '#00B9E3', '#619CFF', '#8E7BFF', '#F564E3'];

const layers = [];
for (let l = 0; l < LAYERS; l++) {
  const rects = [];
  for (let i = 0; i < PER_LAYER; i++) {
    const x = (rand() * (W - 40)).toFixed(1);
    const y = (rand() * (H - 40)).toFixed(1);
    const w = (4 + rand() * 10).toFixed(1);
    const h = (4 + rand() * 10).toFixed(1);
    rects.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${palette[l]}" fill-opacity="0.6"/>`);
  }
  layers.push(`<g class="layer" id="layer-${l}" transform="translate(20,20)">\n${rects.join('\n')}\n</g>`);
}

const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<rect width="${W}" height="${H}" fill="#ffffff"/>
${layers.join('\n')}
</svg>
`;

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures', 'stress_20k.svg');
writeFileSync(out, svg);
console.log(`wrote ${out} (${LAYERS * PER_LAYER} rects, ${(svg.length / 1e6).toFixed(1)} MB)`);
