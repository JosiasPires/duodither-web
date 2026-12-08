/* Renderiza os casos do teste de paridade usando assets/dither.js. */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const DuoDither = require(resolve(here, '..', 'assets', 'dither.js'));

const manifest = JSON.parse(readFileSync(resolve(here, '.tmp', 'cases.json'), 'utf8'));
const raw = readFileSync(manifest.source);
const src = new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.byteLength);
const width = manifest.width;
const height = manifest.height;

for (const item of manifest.cases) {
  const started = process.hrtime.bigint();
  const out = DuoDither.process({ data: src, width, height }, item.opts);
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  writeFileSync(resolve(here, '.tmp', `${item.name}.actual.rgba`), Buffer.from(out.data));
  writeFileSync(
    resolve(here, '.tmp', `${item.name}.json`),
    JSON.stringify({ width: out.width, height: out.height, ms: Math.round(ms * 100) / 100, colors: out.colors })
  );
  process.stdout.write(`${item.name}: ${out.width}x${out.height} em ${ms.toFixed(1)} ms\n`);
}
