// 통합 테스트용 dev-server 기동 헬퍼.
// 임시 폴더의 DB(TASKSTATUS_DB)와 임의 포트(PORT=0)로 띄우고, 종료 시 프로세스와 임시 폴더를 정리한다.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const COOKIE_NAME = 'taskstatus_session';

const START_TIMEOUT_MS = 10000;
const LISTEN_RE = /listening on http:\/\/127\.0\.0\.1:(\d+)/;

// 개발자 PC 의 환경 변수로 실제 Gemini·웹훅이 호출되지 않게 비운다. 필요한 테스트만 options.env 로 주입한다.
const ISOLATED_ENV = { GEMINI_API_KEY: '', AUTO_IMPROVE_WEBHOOK_URL: '', AUTO_IMPROVE_WEBHOOK_TOKEN: '' };

function spawnServer(dbPath, env = {}) {
  const child = spawn(process.execPath, [path.join(ROOT, 'dev-server.mjs')], {
    cwd: ROOT,
    env: { ...process.env, ...ISOLATED_ENV, TASKSTATUS_DB: dbPath, PORT: '0', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stderr.on('data', (d) => {
    stderr += d;
  });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`dev-server 기동 타임아웃\n${stdout}\n${stderr}`));
    }, START_TIMEOUT_MS);
    child.stdout.on('data', (d) => {
      stdout += d;
      const m = stdout.match(LISTEN_RE);
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`dev-server 조기 종료(code ${code})\n${stderr}`));
    });
  });
  return { child, ready, stderr: () => stderr };
}

function killAndWait(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('exit', () => resolve());
    child.kill();
  });
}

/** set-cookie 헤더에서 세션 쿠키 한 줄을 찾는다. */
export function sessionSetCookie(headers) {
  return headers.getSetCookie().find((c) => c.startsWith(`${COOKIE_NAME}=`)) ?? null;
}

/**
 * @param {{ prepareDb?: (dbPath: string) => void, env?: Record<string, string> }} [options]
 *   prepareDb: 기동 전에 기존 DB 파일을 만들 때 사용, env: 서버 프로세스에 추가할 환경 변수
 */
export async function startServer(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskstatus-test-'));
  const dbPath = path.join(dir, 'nested', 'test.sqlite');
  if (options.prepareDb) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    options.prepareDb(dbPath);
  }
  let proc = spawnServer(dbPath, options.env);
  let base;
  try {
    base = `http://127.0.0.1:${await proc.ready}`;
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }

  /**
   * @param {string|null} action
   * @param {{method?: string, body?: unknown, raw?: string|Uint8Array, cookie?: string, headers?: object, path?: string}} [o]
   *   body 가 있으면 JSON POST, raw 는 본문을 그대로 전송한다.
   */
  async function request(action, o = {}) {
    const hasBody = o.body !== undefined || o.raw !== undefined;
    const method = o.method ?? (hasBody ? 'POST' : 'GET');
    const headers = {};
    if (method === 'POST') headers['Content-Type'] = 'application/json';
    if (o.cookie) headers.Cookie = o.cookie;
    Object.assign(headers, o.headers);
    const url = base + (o.path ?? '/api/index.php') + (action === null ? '' : `?action=${action}`);
    const body = o.raw !== undefined ? o.raw : o.body !== undefined ? JSON.stringify(o.body) : undefined;
    const res = await fetch(url, { method, headers, body });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: res.status, headers: res.headers, text, json };
  }

  async function login(userId, pin) {
    const res = await request('login', { body: { user_id: userId, pin } });
    if (res.status !== 200) throw new Error(`로그인 실패: ${res.status} ${res.text}`);
    const setCookie = sessionSetCookie(res.headers);
    return { cookie: setCookie.split(';')[0], setCookie, user: res.json.user };
  }

  async function userIdByName(name) {
    const res = await request('login_users');
    return res.json.users.find((u) => u.name === name)?.id;
  }

  async function loginAdmin() {
    return login(await userIdByName('관리자'), '0000');
  }

  async function restart() {
    await killAndWait(proc.child);
    proc = spawnServer(dbPath, options.env);
    base =`http://127.0.0.1:${await proc.ready}`;
  }

  async function stop() {
    await killAndWait(proc.child);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }

  return {
    request,
    login,
    loginAdmin,
    userIdByName,
    restart,
    stop,
    dbPath,
    stderr: () => proc.stderr(),
    get base() {
      return base;
    },
  };
}
