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
//   allowedTools: Read Edit Write Bash(npm run build)   optional, space separated
//   ---
//   <prompt text>
//
// After the run the prompt is moved to .team/prompts/<time>.md and the output is
// saved to .team/logs/delegate-<time>.log (both git-ignored). Exit code = claude's.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PROMPT = path.join(__dirname, 'prompt.md');
const MODELS = new Set(['sonnet', 'opus', 'haiku']);

if (!fs.existsSync(PROMPT)) {
  console.error('.team/prompt.md가 없습니다. 위임할 내용을 먼저 이 파일에 쓰세요.');
  process.exit(1);
}
let text = fs.readFileSync(PROMPT, 'utf8').replace(/^﻿/, '');
const opts = { model: 'sonnet', allowedTools: '' };
const header = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
if (header) {
  for (const line of header[1].split(/\r?\n/)) {
    const m = line.match(/^\s*(model|allowedTools)\s*:\s*(.*?)\s*$/);
    if (m) opts[m[1]] = m[2];
  }
  text = text.slice(header[0].length);
}
if (!MODELS.has(opts.model)) {
  console.error(`model 값이 올바르지 않습니다: ${opts.model} (허용: sonnet, opus, haiku)`);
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

const args = ['--model', opts.model, '-p'];
if (opts.allowedTools) args.push('--allowedTools', ...opts.allowedTools.split(/\s+/).filter(Boolean));

function run(cmd) {
  const child = spawn(cmd, args, { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.end(text);   // prompt via stdin: no quoting or length problems
  child.stdout.on('data', (d) => { process.stdout.write(d); log.write(d); });
  child.stderr.on('data', (d) => { process.stderr.write(d); log.write(d); });
  child.on('error', (e) => {
    const home = process.env.USERPROFILE || process.env.HOME || '';
    const alt = path.join(home, '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
    if (e.code === 'ENOENT' && cmd === 'claude' && fs.existsSync(alt)) return run(alt);
    console.error(`claude 실행 실패: ${e.message}`);
    log.end();
    process.exit(1);
  });
  child.on('close', (code) => {
    log.end();
    fs.renameSync(PROMPT, path.join(__dirname, 'prompts', `${stamp}.md`));
    process.exit(code === null ? 1 : code);
  });
}
run('claude');
