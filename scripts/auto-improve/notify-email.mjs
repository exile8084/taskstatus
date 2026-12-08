// Gmail SMTP(smtps 465) 알림 메일. Node 내장 모듈만 사용한다.

import { randomUUID } from 'node:crypto';
import tls from 'node:tls';
import { loadEnv } from './env.mjs';

const DEFAULT_TO = 'exile8084@me.com';
const SMTP_HOST = 'smtp.gmail.com';
const SMTP_PORT = 465;

// 헤더 값의 줄바꿈 제거(헤더 삽입 방지)
const headerValue = (value) => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
const base64 = (value) => Buffer.from(String(value), 'utf8').toString('base64');

// RFC 2047: "Subject: " 를 포함한 줄이 76자를 넘지 않게 UTF-8 문자 경계에서 나눈다.
function encodeSubject(subject) {
  const chunks = [''];
  for (const char of headerValue(subject)) {
    if (Buffer.byteLength(chunks[chunks.length - 1] + char, 'utf8') > 39) chunks.push('');
    chunks[chunks.length - 1] += char;
  }
  return chunks.map((chunk) => `=?UTF-8?B?${base64(chunk)}?=`).join('\r\n ');
}

export function buildEmailMessage({ from, to, subject, body, date, messageId }) {
  const when = date ? new Date(date) : new Date();
  const domain = headerValue(from).split('@')[1]?.replace(/>$/, '') || 'taskstatus.local';
  const id = headerValue(messageId || `${randomUUID()}@${domain}`).replace(/^<|>$/g, '');
  const encodedBody = base64(String(body ?? '').replace(/\r?\n/g, '\r\n')).replace(/.{76}(?=.)/g, '$&\r\n');
  return [
    `Date: ${when.toUTCString().replace(/GMT$/, '+0000')}`,
    `Message-ID: <${id}>`,
    `From: ${headerValue(from)}`,
    `To: ${headerValue(to)}`,
    `Subject: ${encodeSubject(subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encodedBody,
    '',
  ].join('\r\n');
}

function createReplyReader(socket) {
  let buffer = '';
  let failure = null;
  let wake = () => {};
  const fail = (error) => {
    failure ??= error;
    wake();
  };
  socket.setEncoding('utf8');
  socket.on('data', (chunk) => {
    buffer += chunk;
    wake();
  });
  socket.on('error', fail);
  socket.on('close', () => fail(new Error('SMTP 연결이 닫혔습니다')));

  // 여러 줄 응답의 마지막 줄("250 ...")까지 읽는다.
  return async function readReply() {
    for (;;) {
      const match = /^(?:\d{3}-[^\n]*\n)*(\d{3})(?: [^\n]*)?\n/.exec(buffer);
      if (match) {
        buffer = buffer.slice(match[0].length);
        return { code: Number(match[1]), text: match[0].trim() };
      }
      if (failure) throw failure;
      await new Promise((resolve) => {
        wake = resolve;
      });
    }
  };
}

/**
 * 메일을 보낸다. 실패해도 예외를 던지지 않고 { ok: false, error } 를 돌려준다.
 * opts: { subject, body, to?, from?, user?, pass?, timeoutMs?, connect? }
 */
export async function sendEmail(opts = {}) {
  let socket;
  let timer;
  try {
    const env = opts.user && opts.pass ? {} : loadEnv();
    const user = opts.user || env.SMTP_USER;
    const pass = opts.pass || env.SMTP_PASS;
    if (!user || !pass) throw new Error('SMTP_USER / SMTP_PASS 미설정');
    const to = headerValue(opts.to || env.NOTIFY_TO || DEFAULT_TO);
    const from = headerValue(opts.from || user);
    const message = buildEmailMessage({ ...opts, from, to });

    const connect = opts.connect || (() => tls.connect({ host: SMTP_HOST, port: SMTP_PORT, servername: SMTP_HOST }));
    socket = connect();
    const readReply = createReplyReader(socket);
    timer = setTimeout(() => socket.destroy(new Error('SMTP 시간 초과')), opts.timeoutMs || 30000);

    const step = async (line, expected, label) => {
      if (line !== null) socket.write(`${line}\r\n`);
      const reply = await readReply();
      // 오류 메시지에는 보낸 줄(인증 정보)을 넣지 않는다.
      if (!expected.includes(reply.code)) throw new Error(`SMTP ${label} 실패: ${reply.text}`);
    };

    await step(null, [220], '접속');
    await step('EHLO taskstatus.local', [250], 'EHLO');
    await step('AUTH LOGIN', [334], 'AUTH');
    await step(base64(user), [334], 'AUTH 사용자');
    await step(base64(pass), [235], 'AUTH 비밀번호');
    await step(`MAIL FROM:<${from}>`, [250], 'MAIL FROM');
    await step(`RCPT TO:<${to}>`, [250, 251], 'RCPT TO');
    await step('DATA', [354], 'DATA');
    await step(`${message.replace(/^\./gm, '..').replace(/\r\n$/, '')}\r\n.`, [250], '본문 전송');
    await step('QUIT', [221], 'QUIT').catch(() => {}); // 전송은 이미 끝났다.
    return { ok: true };
  } catch (error) {
    console.error(`[notify-email] ${error.message}`);
    return { ok: false, error: error.message };
  } finally {
    clearTimeout(timer);
    socket?.destroy();
  }
}
