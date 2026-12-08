// 개선 요청 웹훅 서버. GET /health, POST /trigger (X-Webhook-Token).

import { spawn } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadEnv, REPO_ROOT, SCRIPT_DIR } from './env.mjs';

const BODY_LIMIT = 64 * 1024;
const DEFAULT_PORT = 8789;

const digest = (value) => createHash('sha256').update(String(value)).digest();

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

export function createWebhookServer({ token, runJob }) {
  let running = false;
  let pending = false;

  async function drain() {
    do {
      pending = false;
      try {
        await runJob();
      } catch (error) {
        console.error(`[webhook] 자동 처리 실패: ${error?.message || error}`);
      }
    } while (pending);
    running = false;
  }

  function trigger() {
    if (running) {
      pending = true;
      return;
    }
    running = true;
    setImmediate(drain);
  }

  return http.createServer((req, res) => {
    const pathname = String(req.url).split('?')[0];
    const method = pathname === '/health' ? 'GET' : pathname === '/trigger' ? 'POST' : null;
    if (!method) return send(res, 404, { ok: false });
    if (req.method !== method) return send(res, 405, { ok: false });
    if (pathname === '/health') return send(res, 200, { ok: true, running, pending });

    const given = req.headers['x-webhook-token'];
    if (!token || typeof given !== 'string' || !timingSafeEqual(digest(given), digest(token))) {
      return send(res, 401, { ok: false });
    }

    // 본문은 사용하지 않고 크기만 제한한다.
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT && !res.headersSent) send(res, 413, { ok: false });
    });
    req.on('end', () => {
      if (res.headersSent) return;
      trigger();
      send(res, 202, { ok: true, running, pending });
    });
    req.on('error', () => {});
  });
}

function runAutoImprove() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(SCRIPT_DIR, 'auto-improve.mjs')], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`auto-improve 종료 코드 ${code}`))));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = loadEnv();
  const port = Number(env.AUTO_IMPROVE_PORT) || DEFAULT_PORT;
  const token = env.AUTO_IMPROVE_WEBHOOK_TOKEN || '';
  if (!token) console.error('[webhook] AUTO_IMPROVE_WEBHOOK_TOKEN 이 비어 있어 모든 /trigger 요청을 거부합니다.');
  createWebhookServer({ token, runJob: runAutoImprove }).listen(port, '0.0.0.0', () => {
    console.log(`[webhook] 0.0.0.0:${port} 대기 중`);
  });
}
