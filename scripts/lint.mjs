#!/usr/bin/env node
// Zero-dependency "lint": syntax-checks every JS file, validates JSON files and
// checks that generated rules/data copies are in sync with their sources.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const skipDirs = new Set(['node_modules', '.git', 'coverage', '__pycache__', '.pytest_cache', 'venv', '.venv']);
const nodeMajor = Number(process.versions.node.split('.')[0]);
const checkTs = nodeMajor >= 23;
let checked = 0;
let failed = 0;

function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (skipDirs.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) { walk(full); continue; }
    const rel = relative(root, full);
    if (extname(name) === '.js' || extname(name) === '.mjs' || (extname(name) === '.ts' && checkTs) || (name === 'cyber-labirinto' && dir === join(root, 'src'))) {
      try {
        execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' });
        checked++;
      } catch (err) {
        failed++;
        console.error(`syntax error: ${rel}\n${err.stderr}`);
      }
    } else if (extname(name) === '.json') {
      try {
        JSON.parse(readFileSync(full, 'utf8'));
        checked++;
      } catch (err) {
        failed++;
        console.error(`invalid json: ${rel}: ${err.message}`);
      }
    } else if (extname(name) === '.sh') {
      try {
        execFileSync('bash', ['-n', full], { stdio: 'pipe' });
        checked++;
      } catch (err) {
        if (err.code !== 'ENOENT') {
          failed++;
          console.error(`shell syntax error: ${rel}\n${err.stderr || err.message}`);
        }
      }
    } else if (extname(name) === '.py') {
      try {
        execFileSync('python3', ['-c', 'import ast,sys; ast.parse(open(sys.argv[1], encoding="utf-8").read())', full], { stdio: 'pipe' });
        checked++;
      } catch (err) {
        if (err.code !== 'ENOENT') {
          failed++;
          console.error(`python syntax error: ${rel}\n${err.stderr || err.message}`);
        }
      }
    }
  }
}
walk(root);

const srcRules = JSON.parse(readFileSync(join(root, 'rules/detection.json'), 'utf8'));
const pyRules = JSON.parse(readFileSync(join(root, 'python/cyberlabirinto/rules.json'), 'utf8'));
const srcData = JSON.parse(readFileSync(join(root, 'rules/fake_data.json'), 'utf8'));
const pyData = JSON.parse(readFileSync(join(root, 'python/cyberlabirinto/fake_data.json'), 'utf8'));
if (JSON.stringify(srcRules) !== JSON.stringify(pyRules)) {
  failed++;
  console.error('rules out of sync: run `npm run build:rules`');
}
if (JSON.stringify(srcData) !== JSON.stringify(pyData)) {
  failed++;
  console.error('fake data out of sync: run `npm run build:rules`');
}

console.log(`lint: ${checked} files checked, ${failed} problems`);
process.exit(failed ? 1 : 0);
