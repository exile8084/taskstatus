// scripts/auto-improve/.env 를 읽는 최소 파서. process.env 가 .env 보다 우선한다.
// 읽은 값은 process.env 에 넣지 않는다(자식 프로세스로 시크릿이 상속되지 않게).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..');

export function parseEnv(text) {
  const result = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(raw);
    if (!match) continue;
    let value = match[2].trim();
    const quoted = /^(["'])(.*)\1(?:\s+#.*)?$/.exec(value);
    value = quoted ? quoted[2] : value.replace(/(^|\s+)#.*$/, '').trim();
    result[match[1]] = value;
  }
  return result;
}

export function loadEnv(file = path.join(SCRIPT_DIR, '.env'), base = process.env) {
  let fromFile = {};
  try {
    fromFile = parseEnv(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return { ...fromFile, ...base };
}
