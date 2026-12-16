#!/usr/bin/env node
/**
 * Run a Python command inside the sibling backend checkout.
 *
 * Usage: node scripts/run-pipeline-python.mjs <python args...>
 *   e.g. node scripts/run-pipeline-python.mjs scripts/setup_test_db.py
 *
 * The backend folder is found the same way as in sync-api-contract.mjs: its current name first,
 * then its former name, so this works before and after a PC renames the folder. Works the same in
 * cmd.exe and sh, unlike a "cd a || cd b && python" chain.
 */

import { existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
// The backend checkout's current folder name first, then its former name.
// PIPELINE_REPO_DIR (also read by docker-compose.yml) overrides the lookup, e.g. from a worktree.
const candidates = [
    ...(process.env.PIPELINE_REPO_DIR ? [resolve(process.env.PIPELINE_REPO_DIR)] : []),
    ...['synth-photo-engine', 'image-scoring-pipeline'].map((name) => resolve(__dirname, '..', '..', name)),
];
const root = candidates.find((dir) => existsSync(dir));
if (!root) {
    console.error(`No backend checkout found; looked for: ${candidates.join(', ')}`);
    process.exit(1);
}

const python = process.env.PYTHON || 'python';
const result = spawnSync(python, process.argv.slice(2), { cwd: root, stdio: 'inherit' });
if (result.error) {
    console.error(`Could not start ${python}: ${result.error.message}`);
    process.exit(1);
}
process.exit(result.status ?? 1);
