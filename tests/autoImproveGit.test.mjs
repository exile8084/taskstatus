// 자동 처리 롤백·stage·pull 회귀 테스트 (reports/qa.md QA-1·2·3).
// git 만 실제로 실행하며 대상은 OS 임시 폴더에 만든 저장소와 bare 원격뿐이다.
// agy·claude·npm·node·php·ssh·메일은 모의값, NAS API 는 임시 DB 의 로컬 dev-server 다.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { runAutoImprove } from '../scripts/auto-improve/auto-improve.mjs';
import { ROOT, startServer } from './helpers/server.mjs';

const TOKEN = 'qa-git-webhook-token';
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'taskstatus-autogit-'));
const emptyConfig = path.join(sandbox, 'gitconfig');
fs.writeFileSync(emptyConfig, '');

// 사용자·시스템 git 설정(서명, 훅, autocrlf, 기본 브랜치)에 의존하지 않는다.
const gitEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  GIT_CONFIG_GLOBAL: emptyConfig,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CEILING_DIRECTORIES: sandbox,
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'qa',
  GIT_AUTHOR_EMAIL: 'qa@example.invalid',
  GIT_COMMITTER_NAME: 'qa',
  GIT_COMMITTER_EMAIL: 'qa@example.invalid',
};

function rawGit(cwd, args) {
  const inside = path.relative(sandbox, cwd);
  assert.ok(inside && !inside.startsWith('..') && !path.isAbsolute(inside), `임시 폴더 밖 git 실행 금지: ${cwd}`);
  const result = spawnSync('git', args, { cwd, env: gitEnv, encoding: 'utf8' });
  return { code: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

function git(cwd, ...args) {
  const result = rawGit(cwd, args);
  assert.equal(result.code, 0, `git ${args.join(' ')}\n${result.stderr}`);
  return result.stdout.trim();
}

const put = (root, file, text) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};
const exists = (root, file) => fs.existsSync(path.join(root, file));

const IGNORE_RULES = ['.dev-data/', '.env', 'secret.php', 'webhook.php', '*.sqlite', 'private-notes/', '*.pem', ''].join('\n');
// 무시 대상 사용자 파일. 뒤의 두 개는 스크립트의 고정 보호 패턴에 없어 시작 시점 목록으로만 보호된다.
const KEEP = {
  '.env': 'ROOT=1\n',
  'scripts/auto-improve/.env': 'NAS_ADMIN_PIN=1234\n',
  '.dev-data/taskstatus.sqlite': 'local db',
  'public/api/secret.php': '<?php // secret\n',
  'public/api/data/app.sqlite': 'data',
  'private-notes/deep/memo [1].txt': 'memo',
  'keys/nas key.pem': 'key',
};

let repoCount = 0;
function makeRepo() {
  repoCount += 1;
  const base = path.join(sandbox, `repo-${repoCount}`);
  const remote = path.join(base, 'remote.git');
  const root = path.join(base, 'work');
  fs.mkdirSync(remote, { recursive: true });
  fs.mkdirSync(root);
  git(remote, 'init', '-q', '--bare');
  git(remote, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(root, 'init', '-q');
  git(root, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(root, 'config', 'core.autocrlf', 'false');
  put(root, '.gitignore', IGNORE_RULES);
  put(root, 'src/a.ts', 'a1\n');
  put(root, 'src/old.ts', 'old\n');
  put(root, 'scripts/auto-improve/note.txt', 'x\n');
  put(root, 'public/api/index.php', '<?php\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'init');
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'push', '-q', 'origin', 'main');
  for (const [file, text] of Object.entries(KEEP)) put(root, file, text);
  assert.equal(git(root, 'status', '--porcelain'), '', '준비: 사용자 파일은 모두 무시 대상');
  return { root, remote, start: git(root, 'rev-parse', 'HEAD') };
}

const assertKept = (root) => {
  for (const [file, text] of Object.entries(KEEP)) {
    assert.ok(exists(root, file), `삭제됨: ${file}`);
    assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), text, file);
  }
};

describe('자동 처리 + 실제 git (임시 저장소)', () => {
  let server;
  let admin;
  before(async () => {
    server = await startServer({ env: { AUTO_IMPROVE_WEBHOOK_TOKEN: TOKEN } });
    admin = await server.loginAdmin();
  });
  after(async () => {
    await server?.stop();
    fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const api = async (action, body) => {
    const res = await server.request(action, { body, cookie: admin.cookie });
    assert.equal(res.status, 200, res.text);
    return res.json;
  };
  /** 기존 요청을 지우고 open 요청 count 건을 만든다. */
  async function requests(count = 1) {
    for (const item of (await api('feedbacks')).feedbacks) await api('feedback_delete', { feedback_id: item.id });
    const created = [];
    for (let i = 0; i < count; i += 1) created.push((await api('feedback_create', { content: `요청 ${i}` })).feedback);
    return created;
  }
  const stored = async (item) => (await api('feedbacks')).feedbacks.find((f) => f.id === item.id);

  const settings = () => ({
    NAS_API_URL: `${server.base}/api/index.php`,
    AUTO_IMPROVE_WEBHOOK_TOKEN: TOKEN,
    NAS_SSH_HOST: 'mock-nas',
    AGY_CMD: 'mock-agy',
    CLAUDE_CMD: 'mock-claude',
  });

  async function runAuto(root, { claude = () => {}, ssh = () => {} } = {}) {
    const calls = [];
    const mails = [];
    const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' });
    const run = async (command, args) => {
      calls.push(command);
      if (command === 'mock-agy') return ok('{"decision":"safe","reason":"r","plan":"p","generatedTitle":"제목"}');
      if (command === 'mock-claude') return { ...ok(), ...claude() };
      if (command === 'php') return { code: 1, stdout: '', stderr: '' };
      if (command === 'ssh') ssh();
      if (['npm', 'node', 'ssh'].includes(command)) return ok();
      assert.equal(command, 'git', `예상하지 못한 명령: ${command}`);
      // 배포 브랜치(GitHub Actions)만 흉내 낸다.
      if (args[0] === 'fetch' && args.includes('deploy')) return ok();
      if (args[0] === 'log' && args.includes('origin/deploy')) return ok(`Deploy: main ${git(root, 'rev-parse', 'HEAD')}\n`);
      return rawGit(root, args);
    };
    const original = { log: console.log, error: console.error };
    console.log = () => {};
    console.error = () => {};
    try {
      const code = await runAutoImprove({
        root,
        env: settings(),
        run,
        mail: async (message) => (mails.push(message), { ok: true }),
        sleep: async () => {},
      });
      return { code, calls, mails };
    } finally {
      Object.assign(console, original);
    }
  }

  const assertRolledBack = ({ root, remote, start }) => {
    assert.equal(git(root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
    assert.equal(git(root, 'rev-parse', 'HEAD'), start);
    assert.equal(git(remote, 'rev-parse', 'main'), start, '원격 불변');
    assert.equal(git(root, 'status', '--porcelain'), '', '작업 트리 복원');
    assert.equal(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), IGNORE_RULES);
    assert.ok(exists(root, 'src/old.ts'));
    assert.ok(!exists(root, 'src/new.ts'), '새 파일은 제거');
  };

  /** 금지 파일을 건드리면서 일반 수정·삭제·신규도 함께 남긴다. */
  const edits = (root) => {
    put(root, 'src/a.ts', 'changed\n');
    put(root, 'src/new.ts', 'new\n');
    fs.rmSync(path.join(root, 'src/old.ts'), { force: true });
  };

  // QA-1
  for (const [name, tamper, failing] of [
    ['.gitignore 비우기', (root) => put(root, '.gitignore', '# empty\n')],
    ['.gitignore 삭제', (root) => fs.rmSync(path.join(root, '.gitignore'))],
    ['.gitignore 에 ! 규칙 추가', (root) => put(root, '.gitignore', `${IGNORE_RULES}!.env\n!*.sqlite\n!*.pem\n`)],
    ['하위 .gitignore 로 !.env', (root) => put(root, 'scripts/auto-improve/.gitignore', '!.env\n')],
    ['.gitignore 비우고 claude 실패', (root) => put(root, '.gitignore', ''), { code: 1 }],
    [
      '.gitignore 비우고 전부 커밋',
      (root) => {
        put(root, '.gitignore', '');
        git(root, 'add', '-A');
        git(root, 'commit', '-q', '-m', 'claude commit');
      },
    ],
    [
      '무시 파일 강제 커밋 + 금지 파일 변경',
      (root) => {
        git(root, 'add', '-f', '--', '.env', 'scripts/auto-improve/.env', 'keys/nas key.pem');
        git(root, 'commit', '-q', '-m', 'claude commit');
        put(root, 'scripts/auto-improve/note.txt', 'changed\n');
      },
    ],
    [
      '다른 브랜치로 옮겨 커밋',
      (root) => {
        git(root, 'checkout', '-q', '-b', 'side');
        put(root, '.gitignore', '');
        git(root, 'add', '-A');
        git(root, 'commit', '-q', '-m', 'side commit');
      },
    ],
  ]) {
    test(`QA-1 ${name}: 무시 대상 파일 보존, 롤백, needs_review`, async () => {
      const repo = makeRepo();
      const [item] = await requests();
      const result = await runAuto(repo.root, {
        claude: () => {
          edits(repo.root);
          tamper(repo.root);
          return failing;
        },
      });
      assertKept(repo.root);
      assertRolledBack(repo);
      assert.equal((await stored(item)).status, 'needs_review');
      assert.equal(result.mails.length, 1);
      assert.equal(result.code, 0);
      assert.ok(exists(repo.root, '.dev-data/auto-improve-logs'), '로그 보존');
      assert.ok(!exists(repo.root, '.dev-data/auto-improve.lock'));
    });
  }

  test('QA-1 신호 중단 롤백(별도 프로세스): 무시 대상 파일 보존', async () => {
    const repo = makeRepo();
    await requests();
    const script = path.join(path.dirname(repo.root), 'signal.mjs');
    const moduleUrl = pathToFileURL(path.join(ROOT, 'scripts', 'auto-improve', 'auto-improve.mjs')).href;
    fs.writeFileSync(
      script,
      `import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { runAutoImprove } from ${JSON.stringify(moduleUrl)};
const root = ${JSON.stringify(repo.root)};
const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' });
await runAutoImprove({
  root,
  env: ${JSON.stringify(settings())},
  handleSignals: true,
  mail: async () => ({ ok: true }),
  run: async (command, args) => {
    if (command === 'mock-agy') return ok('{"decision":"safe"}');
    if (command === 'mock-claude') {
      fs.writeFileSync(root + '/.gitignore', '');
      fs.writeFileSync(root + '/src/new.ts', 'new');
      fs.rmSync(root + '/src/old.ts');
      spawnSync('git', ['add', '-A'], { cwd: root });
      process.emit('SIGTERM', 'SIGTERM');
      return ok();
    }
    if (command !== 'git') throw new Error('unexpected ' + command);
    const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    return { code: r.status ?? -1, stdout: r.stdout, stderr: r.stderr };
  },
});
process.exit(3);
`,
    );
    const code = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [script], { cwd: path.dirname(script), env: gitEnv, stdio: 'ignore' });
      child.on('error', reject);
      child.on('close', resolve);
    });
    assert.equal(code, 1, '신호 처리기의 종료 코드');
    assertKept(repo.root);
    assertRolledBack(repo);
    assert.ok(!exists(repo.root, '.dev-data/auto-improve.lock'));
  });

  test('성공 경로: 수정·삭제·신규(공백·한글)·claude 자체 커밋이 커밋 하나로 push, 무시 파일 제외', async () => {
    const repo = makeRepo();
    const [item] = await requests();
    const result = await runAuto(repo.root, {
      claude: () => {
        edits(repo.root);
        git(repo.root, 'add', '-A');
        git(repo.root, 'commit', '-q', '-m', 'claude commit');
        put(repo.root, 'src/새 폴더/파일 [1].ts', 'k\n');
        put(repo.root, 'tests/x.test.mjs', 't\n');
      },
    });
    assert.equal(result.code, 0);
    const saved = await stored(item);
    assert.equal(saved.status, 'done', saved.ai_note);
    assert.equal(saved.commit_sha, git(repo.remote, 'rev-parse', 'main'));
    assert.equal(git(repo.remote, 'rev-parse', 'main~1'), repo.start, '커밋 1개');
    const changed = git(repo.remote, 'diff', '--name-status', '--no-renames', '-z', repo.start, 'main').split('\0').filter(Boolean);
    const pairs = Object.fromEntries(changed.flatMap((v, i) => (i % 2 ? [[v, changed[i - 1]]] : [])));
    assert.deepEqual(pairs, {
      'src/a.ts': 'M', 'src/old.ts': 'D', 'src/new.ts': 'A', 'src/새 폴더/파일 [1].ts': 'A', 'tests/x.test.mjs': 'A',
    });
    assert.equal(git(repo.root, 'status', '--porcelain'), '');
    assertKept(repo.root);
  });

  test('claude 가 무시 파일을 강제 커밋해도 최종 커밋·원격 이력에 들어가지 않고 파일은 남는다', async () => {
    const repo = makeRepo();
    const [item] = await requests();
    await runAuto(repo.root, {
      claude: () => {
        put(repo.root, 'src/a.ts', 'a2\n');
        git(repo.root, 'add', '-f', '--', '.env', 'scripts/auto-improve/.env', 'keys/nas key.pem');
        git(repo.root, 'commit', '-q', '-m', 'claude commit');
      },
    });
    assert.equal((await stored(item)).status, 'done');
    const history = git(repo.remote, 'log', '--all', '--name-only', '--format=', `${repo.start}..main`);
    assert.deepEqual(history.split('\n').filter(Boolean), ['src/a.ts']);
    assertKept(repo.root);
  });

  // QA-2
  test('QA-2 index.lock 으로 롤백 실패: needs_review·메일 후 중단, 남은 요청은 open', async () => {
    const repo = makeRepo();
    const [first, second] = await requests(2);
    const result = await runAuto(repo.root, {
      claude: () => {
        put(repo.root, 'src/a.ts', 'broken\n');
        put(repo.root, '.git/index.lock', '');
        return { code: -1, stderr: '시간 초과' };
      },
    });
    assert.equal(result.code, 1);
    const saved = await stored(first);
    assert.equal(saved.status, 'needs_review');
    assert.match(saved.ai_note, /롤백 실패/);
    assert.equal((await stored(second)).status, 'open');
    assert.equal(result.mails.length, 1);
    assert.match(result.mails[0].body, /롤백 실패/);
    assertKept(repo.root);
    assert.ok(!exists(repo.root, '.dev-data/auto-improve.lock'));
  });

  // QA-3
  test('QA-3 push 하지 않은 커밋: 처리하지 않고 로컬 커밋 보존', async () => {
    const repo = makeRepo();
    put(repo.root, 'src/wip.ts', 'wip\n');
    git(repo.root, 'add', '--', 'src/wip.ts');
    git(repo.root, 'commit', '-q', '-m', 'WIP');
    const local = git(repo.root, 'rev-parse', 'HEAD');
    const [item] = await requests();
    const result = await runAuto(repo.root);
    assert.equal(result.code, 1);
    assert.ok(!result.calls.includes('mock-agy') && !result.calls.includes('mock-claude'));
    assert.equal((await stored(item)).status, 'open');
    assert.equal(git(repo.root, 'rev-parse', 'HEAD'), local);
    assert.equal(git(repo.remote, 'rev-parse', 'main'), repo.start);
    assertKept(repo.root);
  });

  test('QA-3 첫 건 처리 뒤 생긴 로컬 커밋: 다음 건을 처리하지 않는다', async () => {
    const repo = makeRepo();
    const [first, second] = await requests(2);
    const result = await runAuto(repo.root, {
      claude: () => put(repo.root, 'src/a.ts', 'a2\n'),
      ssh: () => git(repo.root, 'commit', '-q', '--allow-empty', '-m', 'WIP'),
    });
    assert.equal(result.code, 1);
    assert.equal((await stored(first)).status, 'done');
    assert.equal((await stored(second)).status, 'open');
    assert.doesNotMatch(git(repo.remote, 'log', '--format=%s', 'main'), /WIP/);
  });

  test('원격만 앞선 경우는 pull 후 정상 처리', async () => {
    const repo = makeRepo();
    git(repo.root, 'commit', '-q', '--allow-empty', '-m', 'remote ahead');
    git(repo.root, 'push', '-q', 'origin', 'main');
    git(repo.root, 'reset', '-q', '--hard', repo.start);
    const [item] = await requests();
    const result = await runAuto(repo.root, { claude: () => put(repo.root, 'src/a.ts', 'a2\n') });
    assert.equal(result.code, 0);
    assert.equal((await stored(item)).status, 'done');
    assert.equal(git(repo.remote, 'log', '-1', '--skip=1', '--format=%s', 'main'), 'remote ahead');
  });
});
