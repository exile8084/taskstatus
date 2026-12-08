// PWA·빌드 산출물·배포 워크플로우 정적 점검 (02_TASKS 6장, 7.4-6).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import vm from 'node:vm';
import { ROOT } from './helpers/server.mjs';

const resolve = (file) => path.join(ROOT, file);
const read = (file) => fs.readFileSync(resolve(file), 'utf8').replace(/\r\n/g, '\n');
const ICONS = ['icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon-180.png'];

function pngSize(file) {
  const data = fs.readFileSync(resolve(file));
  assert.ok(data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), `${file} PNG 시그니처`);
  assert.equal(data.subarray(12, 16).toString('ascii'), 'IHDR');
  assert.equal(data.subarray(-8, -4).toString('ascii'), 'IEND', `${file} 끝 청크`);
  return [data.readUInt32BE(16), data.readUInt32BE(20)];
}

describe('manifest·아이콘', () => {
  test('필수 필드 (6.1)', () => {
    const manifest = JSON.parse(read('public/manifest.webmanifest'));
    const expected = {
      name: 'taskstatus 작업 현황',
      short_name: 'taskstatus',
      lang: 'ko',
      start_url: './',
      scope: './',
      display: 'standalone',
      background_color: '#ffffff',
      theme_color: '#2563eb',
    };
    for (const [key, value] of Object.entries(expected)) assert.equal(manifest[key], value, key);
    const icons = Object.fromEntries(manifest.icons.map((icon) => [icon.src, icon]));
    assert.deepEqual(Object.keys(icons).sort(), ['icons/icon-192.png', 'icons/icon-512.png', 'icons/icon.svg']);
    assert.deepEqual([icons['icons/icon-192.png'].sizes, icons['icons/icon-192.png'].type, icons['icons/icon-192.png'].purpose], ['192x192', 'image/png', 'any']);
    assert.deepEqual([icons['icons/icon-512.png'].sizes, icons['icons/icon-512.png'].type, icons['icons/icon-512.png'].purpose], ['512x512', 'image/png', 'any']);
    assert.deepEqual([icons['icons/icon.svg'].sizes, icons['icons/icon.svg'].type], ['any', 'image/svg+xml']);
    for (const src of Object.keys(icons)) assert.ok(fs.existsSync(resolve(`public/${src}`)), src);
  });

  test('PNG 실제 크기', () => {
    assert.deepEqual(pngSize('public/icons/icon-192.png'), [192, 192]);
    assert.deepEqual(pngSize('public/icons/icon-512.png'), [512, 512]);
    assert.deepEqual(pngSize('public/icons/apple-touch-icon-180.png'), [180, 180]);
    assert.match(read('public/icons/icon.svg'), /<svg[\s\S]*<\/svg>/);
  });
});

/** sw.js 를 가짜 Service Worker 전역에서 실행한다. */
function loadServiceWorker({ online = true } = {}) {
  const listeners = {};
  const stores = new Map();
  const network = [];
  const state = { online };
  const keyOf = (key) => new URL(typeof key === 'string' ? key : key.url, 'https://nas.test/taskstatus/').href;
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        async addAll(requests) {
          for (const r of requests) store.set(keyOf(r), new Response('precache'));
        },
        async put(key, response) {
          store.set(keyOf(key), response);
        },
        async match(key) {
          return store.get(keyOf(key))?.clone();
        },
      };
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name) {
      return stores.delete(name);
    },
  };
  const self = {
    location: new URL('https://nas.test/taskstatus/sw.js'),
    registration: { scope: 'https://nas.test/taskstatus/' },
    addEventListener: (type, fn) => {
      listeners[type] = fn;
    },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  class FakeRequest {
    constructor(url) {
      this.url = keyOf(url);
    }
  }
  const fetch = async (request) => {
    network.push(request.url);
    if (!state.online) throw new TypeError('offline');
    return new Response('network');
  };
  vm.runInNewContext(read('public/sw.js'), { self, caches, fetch, URL, Request: FakeRequest, Response, Promise });

  const lifecycle = async (type) => {
    let pending;
    listeners[type]({ waitUntil: (p) => (pending = p) });
    await pending;
  };
  const dispatch = async (url, { method = 'GET', mode = 'cors' } = {}) => {
    let response = null;
    const waits = [];
    listeners.fetch({
      request: { url: new URL(url, 'https://nas.test/taskstatus/').href, method, mode },
      respondWith: (p) => (response = p),
      waitUntil: (p) => waits.push(p),
    });
    const result = response === null ? null : await response;
    await Promise.all(waits);
    return result;
  };
  return { stores, network, state, lifecycle, dispatch };
}

describe('Service Worker (6.2)', () => {
  test('API 제외 분기와 캐시 이름', () => {
    const sw = read('public/sw.js');
    assert.match(sw, /'taskstatus-static-v1'/);
    assert.ok(sw.includes("'/api/'") && sw.includes("'action='"), 'API 제외 분기 없음');
    assert.match(sw, /API 응답은 캐시하지 않는다/);
    assert.match(sw, /CACHE_NAME` 버전을 올린다/);
  });

  test('install 은 7건 precache, activate 는 이전 taskstatus- 캐시만 삭제', async () => {
    const w = loadServiceWorker();
    w.stores.set('taskstatus-static-v0', new Map());
    w.stores.set('다른앱-v1', new Map());
    await w.lifecycle('install');
    const keys = [...w.stores.get('taskstatus-static-v1').keys()].map((k) => k.replace('https://nas.test/taskstatus/', './'));
    assert.deepEqual(keys.sort(), ['./', './index.html', './manifest.webmanifest', ...ICONS.map((i) => `./${i}`)].sort());
    await w.lifecycle('activate');
    assert.deepEqual([...w.stores.keys()].sort(), ['taskstatus-static-v1', '다른앱-v1'].sort());
  });

  test('API·비 GET·다른 origin 은 개입하지 않고 캐시하지 않는다', async () => {
    const w = loadServiceWorker();
    await w.lifecycle('install');
    const size = w.stores.get('taskstatus-static-v1').size;
    for (const [url, options] of [
      ['api/index.php?action=me', {}],
      ['api/index.php?action=project_detail&project_id=1', {}],
      ['api/', {}],
      ['index.php?action=board', {}],
      ['api/index.php?action=me', { mode: 'navigate' }],
      ['assets/index.js', { method: 'POST' }],
      ['https://other.test/x.js', {}],
    ]) {
      assert.equal(await w.dispatch(url, options), null, url);
    }
    assert.equal(w.stores.get('taskstatus-static-v1').size, size);
    assert.equal(w.network.length, 0);
  });

  test('assets 는 캐시 우선, 그 밖은 네트워크 우선, 오프라인 이동은 index.html', async () => {
    const w = loadServiceWorker();
    await w.lifecycle('install');
    assert.equal(await (await w.dispatch('assets/a.js')).text(), 'network');
    assert.equal(await (await w.dispatch('assets/a.js')).text(), 'network');
    assert.equal(w.network.length, 1, 'assets 두 번째 요청은 캐시');
    assert.equal(await (await w.dispatch('icons/icon.svg')).text(), 'network');
    w.state.online = false;
    assert.equal(await (await w.dispatch('icons/icon.svg')).text(), 'network', '실패 시 마지막 캐시');
    assert.equal(await (await w.dispatch('./', { mode: 'navigate' })).text(), 'precache');
    assert.equal(await (await w.dispatch('deep/link', { mode: 'navigate' })).text(), 'precache');
  });
});

describe('HTML·SW 등록 (6.3)', () => {
  test('index.html head 태그', () => {
    const html = read('index.html');
    assert.match(html, /<meta name="theme-color" content="#2563eb">/);
    assert.match(html, /<link rel="manifest" href="[./]*manifest\.webmanifest">/);
    assert.match(html, /<link rel="icon" href="[./]*icons\/icon\.svg" type="image\/svg\+xml">/);
    assert.match(html, /<link rel="apple-touch-icon" href="[./]*icons\/apple-touch-icon-180\.png">/);
    assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes">/);
  });

  test('main.tsx 는 운영 빌드에서만 상대 경로 sw.js 등록', () => {
    const main = read('src/main.tsx');
    assert.match(main, /import\.meta\.env\.PROD && 'serviceWorker' in navigator/);
    assert.match(main, /navigator\.serviceWorker\.register\('\.\/sw\.js'\)\.catch/);
  });
});

const distSkip = fs.existsSync(resolve('dist/index.html')) ? false : 'dist/ 없음 (npm run build 후 확인)';

describe('빌드 산출물', () => {
  test('manifest·sw.js·아이콘·api 포함', { skip: distSkip }, () => {
    for (const file of ['manifest.webmanifest', 'sw.js', ...ICONS, 'api/index.php', 'api/data/.htaccess']) {
      assert.ok(fs.existsSync(resolve(`dist/${file}`)), `dist/${file}`);
    }
  });

  test('dist/index.html 의 링크는 상대 경로 (NAS 하위 경로)', { skip: distSkip }, () => {
    const urls = [...read('dist/index.html').matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(urls.length >= 4);
    for (const url of urls) assert.ok(!url.startsWith('/'), url);
  });
});

describe('deploy.yml (6.4)', () => {
  const yml = read('.github/workflows/deploy.yml');
  const code = yml.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');

  test('트리거·권한·동시성·액션', () => {
    assert.match(code, /\n {2}push:\n {4}branches: \[main\]\n/);
    assert.match(code, /\n {2}workflow_dispatch:/);
    assert.match(code, /\npermissions:\n {2}contents: write\n/);
    assert.match(code, /\nconcurrency:\n {2}group: deploy\n {2}cancel-in-progress: false\n/);
    assert.deepEqual([...code.matchAll(/uses: (\S+)/g)].map((m) => m[1]), ['actions/checkout@v4', 'actions/setup-node@v4']);
    assert.match(code, /node-version: 22\n\s+cache: npm\n/);
    assert.doesNotMatch(yml, /\t/);
  });

  test('npm ci → build → test → deploy 브랜치 push 순서', () => {
    const order = ['run: npm ci', 'run: npm run build', 'run: npm test', 'push origin deploy'].map((s) => code.indexOf(s));
    assert.ok(order.every((i) => i >= 0), String(order));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
    assert.match(code, /worktree add/);
    assert.match(code, /checkout --orphan deploy/);
    assert.match(code, /GITHUB_SHA/);
    assert.match(code, /diff --cached --quiet/);
    for (const pattern of ['sqlite', 'sqlite-journal', 'sqlite-wal', 'sqlite-shm']) {
      assert.ok(code.includes(`'api/data/*.${pattern}'`), pattern);
    }
    assert.ok(code.includes('api/data/.htaccess'));
  });

  test('git clean·강제 푸시 없음, NAS 주의 주석', () => {
    assert.doesNotMatch(code, /git\b[^\n]*\bclean\b/);
    assert.doesNotMatch(code, /--force|push\b[^\n]*\s-f\b|push\b[^\n]*\s\+\w/);
    assert.match(yml, /git pull origin deploy/);
    assert.match(yml, /# .*git clean -x.*금지/);
  });
});
