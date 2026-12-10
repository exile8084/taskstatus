// Delegate work to Claude Code (`claude -p`) with ONE fixed command line.
//
//   node .team/delegate.cjs
//
// Why: Antigravity asks for permission whenever a terminal command line is new. A
// `claude -p "<prompt>"` line changes with every prompt, so it is asked every time.
// Write the prompt to .team/prompt.md instead and always run the same command above
// (allow it once as "always allow").
//
// .team/prompt.md
//   ---                      optional header
//   model: opus              sonnet (default) | opus | haiku
//   effort: high             low | medium | high | xhigh | max, optional
//   allowedTools: Read Edit Write Bash(npm run build)   optional, space separated
//   ---
//   <prompt text>
//
// While it runs, every tool call is printed with its time (and logged), so progress is
// visible; the verification checklist is in .team/progress.md (see CLAUDE.md).
//
// After a successful run the prompt is moved to .team/prompts/<time>.md; after a failed
// one it stays, so the same command can be run again. The output is saved to
// .team/logs/delegate-<time>.log (both git-ignored). Exit code = claude's, or 3 when
// the run was INTERRUPTED: background work still running 30 minutes after the last
// turn, or no output at all for 10 minutes. Work may then be half done, so the
// prompt is archived (do not re-run it as is).
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const ROOT = path.resolve(__dirname, '..');
const PROMPT = path.join(__dirname, 'prompt.md');
const MODELS = new Set(['sonnet', 'opus', 'haiku']);
const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
const BG_WAIT_MS = 30 * 60 * 1000;   // claude -p default is 10 minutes
const IDLE_MS = 10 * 60 * 1000;

if (!fs.existsSync(PROMPT)) {
  console.error('.team/prompt.md가 없습니다. 위임할 내용을 먼저 이 파일에 쓰세요.');
  process.exit(1);
}
let text = fs.readFileSync(PROMPT, 'utf8').replace(/^﻿/, '');
const opts = { model: 'sonnet', effort: '', allowedTools: '' };
const header = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
if (header) {
  for (const line of header[1].split(/\r?\n/)) {
    const m = line.match(/^\s*(model|effort|allowedTools)\s*:\s*(.*?)\s*$/);
    if (m) opts[m[1]] = m[2];
  }
  text = text.slice(header[0].length);
}
if (!MODELS.has(opts.model)) {
  console.error(`model 값이 올바르지 않습니다: ${opts.model} (허용: sonnet, opus, haiku)`);
  process.exit(1);
}
if (opts.effort && !EFFORTS.has(opts.effort)) {
  console.error(`effort 값이 올바르지 않습니다: ${opts.effort} (허용: ${[...EFFORTS].join(', ')})`);
  process.exit(1);
}
if (!text.trim()) {
  console.error('.team/prompt.md에 프롬프트 내용이 없습니다.');
  process.exit(1);
}

const n = new Date();
const p2 = (x) => String(x).padStart(2, '0');
const stamp = `${n.getFullYear()}${p2(n.getMonth() + 1)}${p2(n.getDate())}-${p2(n.getHours())}${p2(n.getMinutes())}${p2(n.getSeconds())}`;
fs.mkdirSync(path.join(__dirname, 'logs'), { recursive: true });
fs.mkdirSync(path.join(__dirname, 'prompts'), { recursive: true });
const log = fs.createWriteStream(path.join(__dirname, 'logs', `delegate-${stamp}.log`));

// A stale checklist from an earlier run must not look like this run's progress.
fs.rmSync(path.join(__dirname, 'progress.md'), { force: true });

const args = ['--model', opts.model, '-p', '--output-format', 'stream-json', '--verbose'];
if (opts.effort) args.push('--effort', opts.effort);
if (opts.allowedTools) args.push('--allowedTools', ...opts.allowedTools.split(/\s+/).filter(Boolean));

const clock = () => new Date().toTimeString().slice(0, 8);
function emit(line) {
  process.stdout.write(`${line}\n`);
  log.write(`${line}\n`);
}
// One stream-json line from claude -> short progress line, or the final answer.
function show(raw) {
  if (!raw.trim()) return;
  let ev;
  try { ev = JSON.parse(raw); } catch { return emit(raw); }
  if (ev.type === 'assistant') {
    const indent = ev.parent_tool_use_id ? '  └ ' : '';
    for (const c of (ev.message && ev.message.content) || []) {
      if (c.type !== 'tool_use') continue;
      const i = c.input || {};
      const what = i.description || i.command || i.file_path || i.pattern || '';
      emit(`${clock()}  ${indent}${c.name}: ${String(what).replace(/\s+/g, ' ').slice(0, 100)}`);
    }
  } else if (ev.type === 'result') {
    emit(`${clock()}  === 결과${ev.is_error ? ' (오류)' : ''} ===`);
    emit(ev.result || ev.subtype || '');
  }
}

let interrupted = '';
function killTree(child) {
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
  // Leftover grandchildren must not keep this script waiting on the pipes.
  setTimeout(() => {
    child.kill('SIGKILL');
    child.stdout.destroy();
    child.stderr.destroy();
  }, 10000).unref();
}

function run(cmd) {
  const env = { ...process.env, CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: String(BG_WAIT_MS) };
  const child = spawn(cmd, args, { cwd: ROOT, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let lastOutput = Date.now();
  const watchdog = setInterval(() => {
    if (interrupted || Date.now() - lastOutput < IDLE_MS) return;
    interrupted = `${IDLE_MS / 60000}분 동안 출력이 없어 멈춘 것으로 판단`;
    killTree(child);
  }, Math.min(30000, IDLE_MS));
  const limits = `\n\n[실행 한도] 시작 시각 ${clock().slice(0, 5)}. ${IDLE_MS / 60000}분 동안 출력이 없으면 중단된다. ` +
    `마지막 응답 뒤 백그라운드 작업은 ${BG_WAIT_MS / 60000}분까지만 기다린다.\n`;
  child.stdin.end(text + limits);   // prompt via stdin: no quoting or length problems
  emit(`${clock()}  위임 시작 (model: ${opts.model}${opts.effort ? `, effort: ${opts.effort}` : ''})`);
  const ceiling = (s) => {
    if (/^Background tasks still running .* stopping them/m.test(s)) {
      interrupted = `백그라운드 작업이 대기 한도 ${BG_WAIT_MS / 60000}분을 넘어 종료됨`;
    }
  };
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    lastOutput = Date.now();
    ceiling(line);
    show(line);
  });
  child.stderr.on('data', (d) => {
    lastOutput = Date.now();
    ceiling(String(d));
    process.stderr.write(d);
    log.write(d);
  });
  child.on('error', (e) => {
    clearInterval(watchdog);
    const home = process.env.USERPROFILE || process.env.HOME || '';
    const alt = path.join(home, '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
    if (e.code === 'ENOENT' && cmd === 'claude' && fs.existsSync(alt)) return run(alt);
    console.error(`claude 실행 실패: ${e.message}`);
    log.end();
    process.exit(1);
  });
  child.on('close', (code) => {
    clearInterval(watchdog);
    if (interrupted) {
      emit(`${clock()}  === 중단됨: ${interrupted} ===`);
      emit('작업이 끝나지 않았습니다. 사용자에게 알리고, 같은 프롬프트를 그대로 다시 실행하지 말고 변경 파일과 보고서를 확인한 뒤 남은 일을 새로 위임하세요.');
      fs.renameSync(PROMPT, path.join(__dirname, 'prompts', `${stamp}.md`));
      log.end(() => process.exit(3));
      return;
    }
    log.end();
    if (code === 0) fs.renameSync(PROMPT, path.join(__dirname, 'prompts', `${stamp}.md`));
    else console.error('위임 실패: .team/prompt.md를 남겨 두었습니다. 원인을 해결한 뒤 같은 명령을 다시 실행하세요.');
    process.exit(code === null ? 1 : code);
  });
}
run('claude');
