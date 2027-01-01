#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const rules = JSON.parse(readFileSync(join(root, 'rules/detection.json'), 'utf8'));
const data = JSON.parse(readFileSync(join(root, 'rules/fake_data.json'), 'utf8'));

const rulesJs = `// AUTO-GENERATED from rules/detection.json by scripts/build-rules.mjs. Do not edit.\nexport default ${JSON.stringify(rules, null, 2)};\n`;
const dataJs = `// AUTO-GENERATED from rules/fake_data.json by scripts/build-rules.mjs. Do not edit.\nexport default ${JSON.stringify(data, null, 2)};\n`;

writeFileSync(join(root, 'src/core/rules.generated.js'), rulesJs);
writeFileSync(join(root, 'src/core/labyrinth/fake_data.generated.js'), dataJs);
writeFileSync(join(root, 'python/cyberlabirinto/rules.json'), JSON.stringify(rules, null, 2) + '\n');
writeFileSync(join(root, 'python/cyberlabirinto/fake_data.json'), JSON.stringify(data, null, 2) + '\n');
console.log('Generated rules + fake data (JS + Python copies).');
