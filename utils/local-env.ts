import fs from 'node:fs';
import path from 'node:path';

/**
 * Read a git-ignored `.env` at the repo root into process.env, for local runs
 * (CI passes secrets as real environment variables, which always win).
 *
 * Plain KEY=value lines; blank lines and `#` comments are skipped, and an
 * inline ` # comment` after a value is dropped. Values are never logged.
 */
let loaded = false;

export function loadLocalEnv(): void {
  if (loaded) return;
  loaded = true;
  const file = path.resolve(__dirname, '..', '.env');
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = raw.match(/^\s*([A-Z0-9_]+)\s*=(.*)$/);
    if (!match) continue;
    const key = match[1] as string;
    const rest = match[2] ?? '';
    const value = rest.replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[key] === undefined && value !== '') process.env[key] = value;
  }
}
