// Capture a local page with headless Chrome, so a delegated `claude -p` run can look at
// what it built without extra permissions (Bash(node *) is already allowed).
//
//   node .team/screenshot.cjs <url> [--width 360] [--height 800] [--name main] [--eval file.js]
//
// - Only http://localhost or http://127.0.0.1 can be opened (start the dev server first).
// - Uses a throw-away profile, never the user's own browser or logins.
// - --eval: JavaScript run in the page before the capture (e.g. log in with a test
//   account, open a modal). It may await; the page is captured 1 second afterwards.
// - Saves .team/screenshots/<name>-<width>.png (git-ignored) and prints whether the page
//   overflows horizontally. Read the PNG to check the rendering.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const fail = (msg) => { throw new Error(msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const o = { url: '', width: 360, height: 800, name: 'page', eval: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--width' || a === '--height') o[a.slice(2)] = Number(argv[++i]);
    else if (a === '--name' || a === '--eval') o[a.slice(2)] = argv[++i] || '';
    else o.url = a;
  }
  let host = '';
  try {
    const u = new URL(o.url);
    if (u.protocol === 'http:' || u.protocol === 'https:') host = u.hostname;
  } catch { /* handled below */ }
  if (host !== 'localhost' && host !== '127.0.0.1') fail('localhost 또는 127.0.0.1 주소만 열 수 있습니다.');
  if (!(o.width > 0 && o.height > 0)) fail('--width, --height는 0보다 큰 숫자여야 합니다.');
  if (!/^[a-zA-Z0-9_-]+$/.test(o.name)) fail('--name은 영문·숫자·-·_만 쓸 수 있습니다.');
  return o;
}

function findChrome() {
  const list = [process.env.CHROME_PATH];
  if (process.platform === 'darwin') {
    list.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  } else if (process.platform === 'win32') {
    for (const base of [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]) {
      if (base) list.push(path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }
  } else {
    list.push('/usr/bin/google-chrome', '/usr/bin/chromium');
  }
  return list.find((p) => p && fs.existsSync(p)) || fail('Chrome을 찾지 못했습니다. CHROME_PATH를 지정하세요.');
}

async function connect(profile) {
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100; i++) {
    if (fs.existsSync(portFile)) {
      const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = targets.find((t) => t.type === 'page');
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
        return ws;
      }
    }
    await sleep(100);
  }
  return fail('Chrome에 연결하지 못했습니다.');
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const script = o.eval ? fs.readFileSync(o.eval, 'utf8') : '';
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shot-'));
  const chrome = spawn(findChrome(), [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', 'about:blank',
  ], { stdio: 'ignore' });
  // A hung page must not keep the delegated run waiting.
  const guard = setTimeout(() => { chrome.kill('SIGKILL'); console.error('캡처 시간 초과(60초)'); process.exit(1); }, 60000);

  try {
    const ws = await connect(profile);
    let id = 0;
    const waiting = new Map();
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    };
    const send = (method, params = {}) => new Promise((res, rej) => {
      waiting.set(++id, (m) => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) fail(`페이지 스크립트 오류: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
      return r.result.value;
    };
    const loaded = async () => {
      for (let i = 0; i < 100; i++) {
        if (await evaluate('document.readyState') === 'complete') break;
        await sleep(100);
      }
      await evaluate('document.fonts.ready.then(() => true)');
      await sleep(1000);
    };

    // Window size alone cannot go below about 500px, so emulate the device width.
    await send('Emulation.setDeviceMetricsOverride', { width: o.width, height: o.height, deviceScaleFactor: 1, mobile: o.width < 600 });
    const nav = await send('Page.navigate', { url: o.url });
    if (nav.errorText) fail(`페이지를 열지 못했습니다: ${nav.errorText}`);
    await loaded();
    if (script) {
      await evaluate(`(async () => {\n${script}\n})()`);
      await loaded();
    }

    const scrollWidth = await evaluate('document.documentElement.scrollWidth');
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const dir = path.join(__dirname, 'screenshots');
    fs.mkdirSync(dir, { recursive: true });
    const out = path.join(dir, `${o.name}-${o.width}.png`);
    fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
    console.log(`저장: ${path.relative(process.cwd(), out)}`);
    console.log(scrollWidth > o.width ? `가로 넘침: ${scrollWidth}px > ${o.width}px` : '가로 넘침 없음');
    ws.close();
  } finally {
    clearTimeout(guard);
    const exited = new Promise((r) => chrome.once('exit', r));
    chrome.kill();
    await Promise.race([exited, sleep(5000)]);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

main().catch((e) => { console.error(`캡처 실패: ${e.message}`); process.exit(1); });
