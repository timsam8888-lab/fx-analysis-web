import fs from 'node:fs'; import os from 'node:os';
import { pathToFileURL } from 'node:url';
import path from 'node:path'; import { fileURLToPath } from 'node:url';
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export function patchEngineSource(src, priceActionUrl) {
  const out = src.replace(/from '\.\/price-action-core\.mjs[^']*'/, `from '${priceActionUrl}'`);
  if (out === src) throw new Error('price-action import not found');
  return out + '\nexport { runTwSegment, calcSma as calcSmaExport };\n';
}
export async function loadEngine() {
  const src = fs.readFileSync(`${REPO}/tw-structure-core-test2.mjs`, 'utf8');
  const p = path.join(os.tmpdir(), 'tw-engine-patched.mjs');
  fs.writeFileSync(p, patchEngineSource(src, pathToFileURL(`${REPO}/price-action-core.mjs`).href));
  const eng = await import(pathToFileURL(p).href + '?t=' + Date.now());
  eng.applyBrokerSwapOverrides(JSON.parse(fs.readFileSync(`${REPO}/broker-swap-pro.json`, 'utf8')));
  return eng;
}
