// PHP 7.4 호환성·계약 동기화 점검 (02_TASKS 5.4-3). PHP 실행이 필요한 항목은 php 가 없으면 skip 한다.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { ACTIONS, ERRORS, FEEDBACK_STATUSES, VECTOR } from './helpers/contract.mjs';
import { SCHEMA_V1_SQL } from './helpers/schema-v1.mjs';
import { ROOT } from './helpers/server.mjs';

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const PHP_FILE = 'public/api/index.php';
const php = read(PHP_FILE);
const node = read('dev-server.mjs');

const phpProbe = spawnSync('php', ['-v'], { encoding: 'utf8' });
const phpSkip = phpProbe.status === 0 ? false : 'php 실행 파일을 찾을 수 없어 건너뜀 (NAS 또는 PHP 설치 환경에서 확인 필요)';

/** 주석·문자열·heredoc 을 제거해 코드 토큰만 남긴다. */
function stripPhp(source) {
  const re = /<<<'?(\w+)'?\n[\s\S]*?\n\s*\1\b|\/\*[\s\S]*?\*\/|\/\/[^\n]*|#(?!\[)[^\n]*|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"/g;
  return source.replace(re, (m) => (m.startsWith("'") || m.startsWith('"') || m.startsWith('<<<') ? "''" : ' '));
}

const FORBIDDEN = {
  'str_contains/str_starts_with/str_ends_with': /\bstr_(contains|starts_with|ends_with)\s*\(/i,
  'match 표현식': /(?<![\w$>:])match\s*\(/i,
  'nullsafe 연산자': /\?->/,
  '속성 #[': /#\[/,
  'enum 선언': /(?<![\w$>:])enum\s+[A-Za-z_]/i,
  readonly: /(?<![\w$>:])readonly\b/i,
  array_is_list: /\barray_is_list\s*\(/i,
  get_debug_type: /\bget_debug_type\s*\(/i,
  'PHP 8 함수(get_resource_id/fdiv/preg_last_error_msg)': /\b(get_resource_id|fdiv|preg_last_error_msg)\s*\(/i,
  'named arguments': /[(,]\s*[A-Za-z_]\w*\s*:(?!:)/,
  'mixed 타입': /(?<![\w$>])mixed\b/i,
  'union 타입(매개변수)': /\bfunction\b[^(]*\([^)]*[A-Za-z_\\]\w*\s*\|\s*[A-Za-z_\\]\w*\s+&?\$/,
  'union 타입(반환)': /\)\s*:\s*\??[A-Za-z_\\]\w*\s*\|/,
  '생성자 프로퍼티 승격': /__construct\s*\([^)]*\b(public|private|protected)\b/i,
  '변수 없는 catch': /\bcatch\s*\(\s*[\\\w|\s]*[\\\w]\s*\)/,
  'throw 표현식': /(\?\?|\?:|=>)\s*throw\b/,
  '매개변수·use 목록 후행 콤마': /\b(function\b[^(){};]*|use\s*)\([^(){};]*,\s*\)/,
};

describe('PIN 해시 호환', () => {
  test('3.1 테스트 벡터를 Node crypto 로 재현', () => {
    const salt = Buffer.from(VECTOR.salt, 'ascii');
    assert.equal(salt.length, 16);
    const dk = crypto.pbkdf2Sync(VECTOR.pin, salt, VECTOR.iterations, 32, 'sha256');
    assert.equal(`pbkdf2_sha256$${VECTOR.iterations}$${salt.toString('base64')}$${dk.toString('base64')}`, VECTOR.expected);
  });

  test('php -r 로 동일 벡터 재현', { skip: phpSkip }, () => {
    const code = `echo 'pbkdf2_sha256$60000$' . base64_encode('${VECTOR.salt}') . '$' . base64_encode(hash_pbkdf2('sha256', '${VECTOR.pin}', '${VECTOR.salt}', 60000, 32, true));`;
    const result = spawnSync('php', ['-r', code], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, VECTOR.expected);
  });

  test('index.php 해시 호출 인자(바이트 길이·raw)와 상수 시간 비교', () => {
    assert.match(php, /hash_pbkdf2\('sha256', \$pin, \$salt, TS_PBKDF2_ITERATIONS, 32, true\)/);
    assert.match(php, /define\('TS_PBKDF2_ITERATIONS', 60000\)/);
    assert.match(php, /random_bytes\(16\)/);
    assert.match(php, /bin2hex\(random_bytes\(32\)\)/);
    assert.match(php, /hash_equals\(/);
  });
});

describe('PHP 7.4 문법', () => {
  test('php -l', { skip: phpSkip }, () => {
    const result = spawnSync('php', ['-l', path.join(ROOT, PHP_FILE)], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });

  test('점검 정규식이 금지 문법을 실제로 잡는다', () => {
    const samples = [
      'str_contains($a, $b);',
      '$x = match ($a) {};',
      '$a?->b;',
      '#[Attr]\n',
      'enum A {}',
      'public readonly $a;',
      'array_is_list($a);',
      'get_debug_type($a);',
      'fdiv(1, 0);',
      'foo(name: 1);',
      'function f(mixed $a) {}',
      'function f(int|string $a) {}',
      'function f($a): int|false {}',
      'function __construct(private $a) {}',
      'try {} catch (Exception) {}',
      '$a ?? throw new E();',
      'function f($a,) {}',
    ];
    for (const sample of samples) {
      assert.ok(Object.values(FORBIDDEN).some((re) => re.test(stripPhp(sample))), `미검출: ${sample}`);
    }
  });

  const code = stripPhp(php);
  for (const [name, re] of Object.entries(FORBIDDEN)) {
    test(`index.php 에 없음: ${name}`, () => {
      assert.equal(code.match(re)?.[0], undefined);
    });
  }

  test('금지 문법 검사 대상에 개선 요청 코드가 남아 있다(주석·문자열 제거 후)', () => {
    for (const name of [
      'ts_load_config_file', 'ts_config_value', 'ts_http_post_json', 'ts_normalize_generated_title',
      'ts_generate_feedback_title', 'ts_send_feedback_webhook', 'ts_to_feedback', 'ts_action_feedbacks',
      'ts_webhook_token', 'ts_request_webhook_token', 'ts_webhook_token_matches',
      'ts_action_feedback_create', 'ts_action_feedback_delete', 'ts_action_feedback_update_status',
    ]) {
      assert.ok(code.includes(`function ${name}(`), name);
    }
  });

  test('파일 시작은 <?php (BOM·선행 출력 없음)', () => {
    assert.ok(fs.readFileSync(path.join(ROOT, PHP_FILE)).subarray(0, 5).equals(Buffer.from('<?php')));
  });
});

/** { name => [status, message] } */
function errorTable(source, re) {
  return Object.fromEntries([...source.matchAll(re)].map((m) => [m[1], [Number(m[2]), m[3]]]));
}

/** 소스의 action 정의를 [메서드, 권한] 표기로 정규화한다. */
function normalizeAction(method, auth, perm) {
  if (auth === 'public') return [method, 'public'];
  if (!perm) return [method, 'login'];
  return [method, perm === 'is_admin' ? 'admin' : perm];
}

describe('dev-server.mjs ↔ index.php ↔ 계약 동기화', () => {
  test('action 36개의 이름·메서드·권한', () => {
    assert.equal(Object.keys(ACTIONS).length, 36);
    const nodeActions = Object.fromEntries(
      [...node.matchAll(/'(\w+)': \{ method: '(\w+)', auth: '(\w+)'(?:, perm: '(\w+)')?, handler:/g)].map((m) => [
        m[1],
        normalizeAction(m[2], m[3], m[4]),
      ]),
    );
    const phpActions = Object.fromEntries(
      [...php.matchAll(/'(\w+)' => array\('method' => '(\w+)', 'auth' => '(\w+)', 'perm' => (?:'(\w+)'|null), 'handler' => '(\w+)'\)/g)].map(
        (m) => {
          assert.equal(m[5], `ts_action_${m[1]}`);
          assert.ok(php.includes(`function ${m[5]}($body, $ctx)`), `${m[5]} 함수 없음`);
          return [m[1], normalizeAction(m[2], m[3], m[4])];
        },
      ),
    );
    assert.deepEqual(nodeActions, ACTIONS);
    assert.deepEqual(phpActions, ACTIONS);
  });

  test('오류 code·HTTP 상태·message (18개)', () => {
    assert.equal(Object.keys(ERRORS).length, 18);
    assert.deepEqual(errorTable(node, /'(\w+)': \[(\d{3}), '([^']+)'\]/g), ERRORS);
    assert.deepEqual(errorTable(php, /'(\w+)' => array\((\d{3}), '([^']+)'\)/g), ERRORS);
  });

  test('오류를 던지는 위치의 code·field 조합이 같다', () => {
    const collect = (re) => [...new Set([...re].map((m) => `${m[1]}:${m[2] ?? ''}`))].sort();
    const nodeFails = collect(node.matchAll(/\bfail\('(\w+)'(?:, '(\w+)')?/g));
    const phpFails = collect(php.matchAll(/\bts_fail\('(\w+)'(?:, (?:'(\w+)'|null))?/g));
    assert.deepEqual(phpFails, nodeFails);
  });

  test('DDL 문자열 동일', () => {
    const nodeSql = node.match(/const SCHEMA_SQL = `\n([\s\S]*?)`;/)[1].trim();
    const phpSql = php.match(/<<<'SQL'\n([\s\S]*?)\nSQL\n/)[1].trim();
    assert.equal(phpSql, nodeSql);
    assert.equal((nodeSql.match(/CREATE TABLE IF NOT EXISTS/g) ?? []).length, 10);
    assert.ok(nodeSql.endsWith('CREATE INDEX IF NOT EXISTS idx_feedbacks_status ON feedbacks(status);'), '마지막 문장');
    assert.ok(nodeSql.startsWith(SCHEMA_V1_SQL.trim()), '1차 5개 테이블 DDL 은 그대로');
    assert.doesNotMatch(node + php, /ALTER TABLE/);
  });

  test('SQL 쿼리 문자열 집합 동일(트랜잭션·정리 구문 누락 점검)', () => {
    const queries = (source) => {
      const body = source.replace(/CREATE TABLE[\s\S]*?idx_feedbacks_status ON feedbacks\(status\);/, '');
      const found = [...body.matchAll(/(['"`])((?:SELECT|INSERT|UPDATE|DELETE|BEGIN|COMMIT|ROLLBACK|PRAGMA)\b(?:(?!\1)[\s\S])*)\1/g)];
      return [...new Set(found.map((m) => m[2].replace(/\s+/g, ' ').replace(/;$/, '').trim()))].sort();
    };
    assert.deepEqual(queries(php), queries(node));
    // 대조 대상이 2차 SQL 을 실제로 포함하는지 확인
    for (const table of ['projects', 'parts', 'part_edges', 'part_teams', 'feedbacks']) {
      assert.ok(queries(node).some((q) => q.includes(` ${table}`)), table);
    }
  });

  // 상수 + 문자열 연결로 만드는 조회문은 위 정규식만으로 부족하므로 상수·조각 단위로도 대조한다.
  test('2차 조회 상수·정렬·목록 필터 동일 (2차 2.4·5.1)', () => {
    const flat = (s) => s.replace(/\s+/g, ' ');
    for (const name of ['PROJECT_SELECT', 'PART_SELECT', 'EDGE_SELECT', 'PART_TEAM_SELECT']) {
      const nodeValue = node.match(new RegExp(`const ${name} = (['\`])([\\s\\S]*?)\\1;`))?.[2];
      const phpValue = php.match(new RegExp(`define\\('TS_${name}', '([\\s\\S]*?)'\\);`))?.[1];
      assert.ok(nodeValue && phpValue, name);
      assert.equal(flat(phpValue), flat(nodeValue), name);
    }
    for (const fragment of [
      'WHERE p.is_secret = 0 OR ? = 1 OR p.department_id = ?',
      'ORDER BY d.sort_order ASC, d.id ASC, p.sort_order ASC, p.id ASC',
      'ORDER BY d.sort_order ASC, d.id ASC, t.sort_order ASC, t.id ASC',
      'WHERE project_id = ? ORDER BY sort_order ASC, id ASC',
      'ORDER BY part_id ASC, created_at ASC, team_id ASC',
    ]) {
      assert.ok(flat(node).includes(fragment), `dev-server: ${fragment}`);
      assert.ok(flat(php).includes(fragment), `index.php: ${fragment}`);
    }
    // PDO: 목록 필터 인자는 int 로 바인딩해야 `? = 1` 비교가 성립한다.
    assert.ok(php.includes("array((int)$ctx['userRow']['is_admin'], (int)$ctx['userRow']['department_id'])"));
    assert.match(php, /PDO::PARAM_INT/);
  });

  const camelCase = (name) => name.replace(/(^|_)(\w)/g, (_, __, ch) => ch.toUpperCase());
  const phpFunction = (name) =>
    php.match(new RegExp(`function ts_action_${name}\\(\\$body, \\$ctx\\)\\n\\{([\\s\\S]*?)\\n\\}\\n`))[1];
  const nodeFunction = (name) =>
    node.match(new RegExp(`function action${camelCase(name)}\\([^)]*\\) \\{([\\s\\S]*?)\\n\\}\\n`))[1];

  test('part_team_status: login 권한 + 핸들러 내부 팀장 판정, 비밀모드 판정이 먼저', () => {
    assert.deepEqual(ACTIONS.part_team_status, ['POST', 'login']);
    for (const [body, visible] of [
      [phpFunction('part_team_status'), 'ts_load_visible_project('],
      [nodeFunction('part_team_status'), 'loadVisibleProject('],
    ]) {
      assert.ok(body.includes('leader_user_id'), 'leader_user_id 판정 없음');
      assert.ok(body.indexOf(visible) >= 0 && body.indexOf(visible) < body.indexOf('leader_user_id'));
    }
  });

  test('프로젝트 범위 action 은 모두 비밀모드 판정 헬퍼를 거친다', () => {
    const scoped = Object.keys(ACTIONS).filter((name) => /^(project_(detail|update|delete)|part_|edge_)/.test(name));
    assert.equal(scoped.length, 12);
    for (const name of scoped) {
      assert.match(phpFunction(name), /\bts_load_visible_project\(/, `index.php ${name}`);
      assert.match(nodeFunction(name), /\bloadVisibleProject\(/, `dev-server ${name}`);
    }
  });

  test('쓰기 action 은 트랜잭션 헬퍼 사용', () => {
    const writes = Object.entries(ACTIONS)
      .filter(([, [method]]) => method === 'POST')
      .map(([name]) => name);
    for (const name of writes) {
      const body = php.match(new RegExp(`function ts_action_${name}\\(\\$body, \\$ctx\\)\\n\\{([\\s\\S]*?)\\n\\}\\n`))[1];
      assert.match(body, /\bts_tx\(/, `index.php ${name}`);
      const camel = name.replace(/(^|_)(\w)/g, (_, __, ch) => ch.toUpperCase());
      const nodeBody = node.match(new RegExp(`function action${camel}\\([^)]*\\) \\{([\\s\\S]*?)\\n\\}\\n`))[1];
      assert.match(nodeBody, /\btx\(/, `dev-server ${name}`);
    }
    assert.match(php, /\$pdo->exec\('BEGIN IMMEDIATE'\)/);
    assert.doesNotMatch(stripPhp(php), /->beginTransaction\(/);
  });

  test('개선 요청 상수·조회문·웹훅 이벤트 동일 (02_TASKS 1.3·1.5)', () => {
    const nodeConst = (name) => node.match(new RegExp(`const ${name} = ([^\\n]+);`))?.[1];
    const phpConst = (name) => php.match(new RegExp(`define\\('TS_${name}', ([^\\n]+)\\);`))?.[1];
    for (const name of [
      'MAX_FEEDBACK_TITLE_LENGTH', 'MAX_FEEDBACK_CONTENT_LENGTH', 'MAX_FEEDBACK_NOTE_LENGTH', 'FEEDBACK_SELECT',
      'GEMINI_TITLE_URL', 'GEMINI_TITLE_TIMEOUT_MS', 'GEMINI_TITLE_PROMPT', 'WEBHOOK_TIMEOUT_MS',
    ]) {
      assert.ok(nodeConst(name), name);
      assert.equal(phpConst(name), nodeConst(name), name);
    }
    assert.equal(nodeConst('WEBHOOK_TIMEOUT_MS'), '1500');
    assert.equal(nodeConst('GEMINI_TITLE_TIMEOUT_MS'), '10000');
    assert.match(nodeConst('GEMINI_TITLE_URL'), /gemini-3\.5-flash:generateContent/);
    const list = (text) => [...text.matchAll(/'(\w+)'/g)].map((m) => m[1]);
    assert.deepEqual(list(nodeConst('FEEDBACK_STATUSES')), FEEDBACK_STATUSES);
    assert.deepEqual(list(php.match(/\$GLOBALS\['TS_FEEDBACK_STATUSES'\] = array\(([^)]*)\)/)[1]), FEEDBACK_STATUSES);
    for (const fragment of [' ORDER BY id DESC', "'feedback_created'", "'feedback_reopened'", 'X-Webhook-Token', 'x-goog-api-key']) {
      assert.ok(node.includes(fragment), `dev-server: ${fragment}`);
      assert.ok(php.includes(fragment), `index.php: ${fragment}`);
    }
  });

  test('개선 요청 외부 호출은 트랜잭션 밖: 제목 생성 → tx → 웹훅', () => {
    for (const [body, generate, tx, send] of [
      [phpFunction('feedback_create'), 'ts_generate_feedback_title(', 'ts_tx(', 'ts_send_feedback_webhook('],
      [nodeFunction('feedback_create'), 'generateFeedbackTitle(', 'tx(() =>', 'sendFeedbackWebhook('],
    ]) {
      const order = [generate, tx, send].map((s) => body.indexOf(s));
      assert.ok(order.every((i) => i >= 0), String(order));
      assert.deepEqual(order, [...order].sort((a, b) => a - b));
    }
  });

  test('토큰 인증 허용 목록은 두 백엔드에서 정확히 같은 2개', () => {
    const names = (text) => [...text.matchAll(/'([^']*)'/g)].map((m) => m[1]);
    const nodeList = node.match(/const WEBHOOK_TOKEN_ACTIONS = \[([^\]]*)\];/)[1];
    const phpList = php.match(/\$GLOBALS\['TS_WEBHOOK_TOKEN_ACTIONS'\] = array\(([^)]*)\);/)[1];
    assert.deepEqual(names(nodeList), ['feedbacks', 'feedback_update_status']);
    assert.deepEqual(names(phpList), names(nodeList));
    // 선언 1회 + 인증 분기 1회. 다른 곳에서 목록을 바꾸거나 쓰지 않는다.
    assert.equal(node.match(/\bWEBHOOK_TOKEN_ACTIONS\b/g).length, 2);
    assert.equal(php.match(/\bTS_WEBHOOK_TOKEN_ACTIONS\b/g).length, 2);
    assert.ok(node.includes('if (WEBHOOK_TOKEN_ACTIONS.includes(actionName) && webhookTokenMatches(req)) {'));
    assert.ok(
      php.includes("if (in_array($actionName, $GLOBALS['TS_WEBHOOK_TOKEN_ACTIONS'], true) && ts_webhook_token_matches()) {"),
    );
    // 정의 1회 + 호출 1회
    assert.equal(node.match(/\bwebhookTokenMatches\(/g).length, 2);
    assert.equal(php.match(/\bts_webhook_token_matches\(/g).length, 2);
  });

  test('토큰 비교: 빈 값 선검사 후 타이밍 안전 비교, 같은 토큰 출처', () => {
    const nodeMatch = node.match(/function webhookTokenMatches\(req\) \{([\s\S]*?)\n\}\n/)[1];
    for (const fragment of [
      "req.headers['x-webhook-token']", "given === ''", "envValue('AUTO_IMPROVE_WEBHOOK_TOKEN')", "expected === ''",
      "createHash('sha256')", 'crypto.timingSafeEqual(',
    ]) {
      assert.ok(nodeMatch.includes(fragment), fragment);
    }
    assert.ok(nodeMatch.indexOf("expected === ''") < nodeMatch.indexOf('timingSafeEqual'));
    assert.doesNotMatch(nodeMatch, /given\s*[!=]==?\s*expected/);

    const body = (name) => php.match(new RegExp(`function ${name}\\(\\)\\n\\{([\\s\\S]*?)\\n\\}\\n`))[1];
    const phpMatch = body('ts_webhook_token_matches');
    for (const fragment of ["$given === ''", "$expected === ''", 'return hash_equals($expected, $given);']) {
      assert.ok(phpMatch.includes(fragment), fragment);
    }
    assert.ok(phpMatch.indexOf("$expected === ''") < phpMatch.indexOf('hash_equals'));
    assert.doesNotMatch(phpMatch, /\$given\s*[!=]==?\s*\$expected/);

    const request = body('ts_request_webhook_token');
    for (const fragment of [
      "$_SERVER['HTTP_X_WEBHOOK_TOKEN']", 'is_string(', "function_exists('getallheaders')",
      "strcasecmp((string)$name, 'X-Webhook-Token') === 0",
    ]) {
      assert.ok(request.includes(fragment), fragment);
    }
    assert.ok(request.indexOf('HTTP_X_WEBHOOK_TOKEN') < request.indexOf('getallheaders'));

    assert.ok(
      body('ts_webhook_token').includes(
        "ts_config_value(ts_load_config_file('webhook.php'), 'token', 'AUTO_IMPROVE_WEBHOOK_TOKEN')",
      ),
    );
    assert.match(php, /function ts_send_feedback_webhook\([^)]*\)\n\{[^}]*?\$token = ts_webhook_token\(\);/);
  });

  test('토큰으로 열리는 핸들러는 사용자 정보(ctx)를 참조하지 않는다', () => {
    for (const name of ['feedbacks', 'feedback_update_status']) {
      assert.doesNotMatch(phpFunction(name), /\$ctx\b/, `index.php ${name}`);
      assert.doesNotMatch(nodeFunction(name), /\bctx\b/, `dev-server ${name}`);
    }
  });

  test('설정 샘플 파일은 빈 값', () => {
    assert.match(read('public/api/secret.example.php'), /return array\('gemini_api_key' => ''\);/);
    assert.match(read('public/api/webhook.example.php'), /return array\('url' => '', 'token' => ''\);/);
  });

  test('data/.htaccess 가 DB 웹 접근을 차단', () => {
    assert.match(read('public/api/data/.htaccess'), /^\s*Require all denied\s*$/m);
  });
});
