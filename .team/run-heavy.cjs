const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

// 사용 예:
//   node .team/run-heavy.cjs            (.team/heavy-teams.txt의 목록, 권장)
//   node .team/run-heavy.cjs frontend backend
//   node .team/run-heavy.cjs backend:opus frontend:sonnet
//   node .team/run-heavy.cjs --timeout 30 backend:opus frontend
const ALLOWED_MODELS = new Set(['sonnet', 'opus', 'haiku']);
const TEAM_NAME_RE = /^[a-zA-Z0-9_-]+$/;

// 인자 없이 실행하면 .team/heavy-teams.txt를 읽는다 (한 줄에 하나, 예: backend:opus).
// 명령줄이 매번 같아야 Antigravity가 실행 허용을 다시 묻지 않는다 (delegate.cjs 참고).
//   node .team/run-heavy.cjs
let args = process.argv.slice(2);
if (args.length === 0) {
  const listPath = path.join(__dirname, 'heavy-teams.txt');
  if (fs.existsSync(listPath)) {
    args = fs.readFileSync(listPath, 'utf8').replace(/^\uFEFF/, '')
      .split(/[\r\n\s]+/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
  }
}
let defaultModel = 'sonnet';
let timeoutMinutes = 30;
const teamSpecs = [];
const seenTeams = new Set();

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--model') {
    const val = args[++i];
    if (!val || !ALLOWED_MODELS.has(val)) {
      console.error(`--model 값이 올바르지 않습니다: ${val || '(비어 있음)'} (허용: sonnet, opus, haiku)`);
      process.exit(1);
    }
    defaultModel = val;
  } else if (args[i] === '--timeout') {
    const val = Number(args[++i]);
    if (!Number.isFinite(val) || val <= 0) {
      console.error('--timeout 값은 0보다 큰 숫자(분)여야 합니다.');
      process.exit(1);
    }
    timeoutMinutes = val;
  } else {
    const [name, customModel] = args[i].split(':');
    const model = customModel || defaultModel;

    if (!name || !TEAM_NAME_RE.test(name)) {
      console.error(`올바르지 않은 팀 이름입니다: ${args[i]}`);
      process.exit(1);
    }
    if (name.toLowerCase() === 'qa') {
      console.error('qa 팀은 구현 팀과 병렬 실행할 수 없습니다. 모든 구현 팀 완료 후 부장에게 순차 검증을 지시하세요.');
      process.exit(1);
    }
    if (!ALLOWED_MODELS.has(model)) {
      console.error(`지원하지 않는 모델입니다: ${model} (허용: sonnet, opus, haiku)`);
      process.exit(1);
    }
    if (seenTeams.has(name)) {
      console.error(`중복된 팀이 지정되었습니다: ${name}`);
      process.exit(1);
    }

    seenTeams.add(name);
    teamSpecs.push({ name, model });
  }
}

if (teamSpecs.length === 0) {
  console.error('실행할 팀을 지정하세요. .team/heavy-teams.txt에 한 줄에 하나씩(예: backend:opus) 쓰고 node .team/run-heavy.cjs');
  process.exit(1);
}

const projectDir = process.cwd();
const tasksPath = path.join(projectDir, '.team', '02_TASKS.md');
if (!fs.existsSync(tasksPath)) {
  console.error('.team/02_TASKS.md 파일이 없습니다. 먼저 부장에게 태스크 명세 작성을 지시하세요.');
  process.exit(1);
}

for (const { name } of teamSpecs) {
  const agentPath = path.join(projectDir, '.claude', 'agents', `${name}.md`);
  if (!fs.existsSync(agentPath)) {
    console.error(`팀 정의 파일이 없습니다: .claude/agents/${name}.md`);
    process.exit(1);
  }
}

const logDir = path.join(projectDir, '.team', 'logs');
const reportDir = path.join(projectDir, '.team', 'reports');
fs.mkdirSync(logDir, { recursive: true });
fs.mkdirSync(reportDir, { recursive: true });

const activeChildren = new Set();

function killTree(child) {
  if (!child || !child.pid) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(-child.pid, 'SIGTERM');
    }
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // 이미 종료됨
    }
  }
}

function shutdownAll(signal) {
  console.error(`\n[HEAVY ABORTED] ${signal} 수신 — 실행 중인 팀 프로세스를 종료합니다.`);
  for (const child of activeChildren) {
    killTree(child);
  }
  process.exit(130);
}

process.on('SIGINT', () => shutdownAll('SIGINT'));
process.on('SIGTERM', () => shutdownAll('SIGTERM'));

function readLogTail(logPath, lines = 15) {
  try {
    const text = fs.readFileSync(logPath, 'utf8').trim();
    if (!text) return '(로그 없음)';
    return text.split(/\r?\n/).slice(-lines).join('\n');
  } catch {
    return '(로그 읽기 실패)';
  }
}

function runTeam({ name, model }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;

    const hhmm = (ms) => new Date(ms).toTimeString().slice(0, 5);
    const prompt =
      `당신은 ${name} 팀장이다. CLAUDE.md와 .claude/agents/${name}.md, ` +
      `.team/02_TASKS.md를 읽고 할당된 작업과 수정 허용 경로만 엄격히 수행하라. ` +
      `작업량이 많으면 서브 에이전트(팀원)에게 세부 파트를 분배해 병렬 처리하고, ` +
      `완료 후 검증 결과, [TODO 후보], [환경 문제], [커밋 초안]을 포함해 .team/reports/${name}.md에 보고서를 작성하라. ` +
      `시작 시각은 ${hhmm(Date.now())}이고 ${hhmm(Date.now() + timeoutMinutes * 60 * 1000)}(${timeoutMinutes}분 뒤)에 강제 종료되니, ` +
      `그 전에 검증과 보고서 작성을 마치고 다 못 하면 남은 일을 보고서에 적어라.`;

    const logPath = path.join(logDir, `${name}.log`);
    const logStream = fs.createWriteStream(logPath);
    const env = { ...process.env };
    delete env.CLAUDECODE;
    // claude -p would stop background subagents after 10 minutes; --timeout bounds the run instead.
    env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = '0';

    const child = spawn(`claude --model ${model} -p`, {
      shell: true,
      detached: process.platform !== 'win32',
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    activeChildren.add(child);

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeChildren.delete(child);
      if (err) reject(err);
      else resolve(value);
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMinutes * 60 * 1000);

    child.stdout.pipe(logStream);
    child.stderr.pipe(logStream);
    child.stdin.end(prompt, 'utf8');

    child.on('error', (err) => {
      logStream.end(() => finish(new Error(`${name}(${model}) 실행 실패: ${err.message}`)));
    });

    child.on('close', (code) => {
      logStream.end(() => {
        if (timedOut) {
          const tail = readLogTail(logPath);
          finish(new Error(`${name}(${model}) 타임아웃 (${timeoutMinutes}분 초과)\n--- ${logPath} ---\n${tail}`));
        } else if (code === 0) {
          finish(null, `${name}(${model})`);
        } else {
          const tail = readLogTail(logPath);
          finish(new Error(`${name}(${model}) 비정상 종료 (exit code: ${code})\n--- ${logPath} ---\n${tail}`));
        }
      });
    });
  });
}

Promise.allSettled(teamSpecs.map(runTeam)).then((results) => {
  const succeeded = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  const failed = results.filter((r) => r.status === 'rejected').map((r) => r.reason.message);

  if (succeeded.length > 0) {
    console.log(`[HEAVY DONE] 완료된 팀: ${succeeded.join(', ')}`);
  }
  if (failed.length > 0) {
    console.error(`[HEAVY FAILED]\n${failed.join('\n\n')}`);
    process.exit(1);
  }
});