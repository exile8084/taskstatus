// dev-server 프로세스에 `--import` 로 넣어 Gemini 호출만 가로챈다. 실제 외부 호출은 하지 않는다.
// 동작은 요청 본문(content)에 넣은 표식으로 고른다. 호출 기록은 stderr 로 남긴다.

const realFetch = globalThis.fetch;
const reply = (text) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });

globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url ?? input);
  if (!url.includes('generativelanguage.googleapis.com')) return realFetch(input, init);
  const prompt = JSON.parse(init.body).contents[0].parts[0].text;
  process.stderr.write(`[mock-gemini] ${JSON.stringify({ url, key: init.headers['x-goog-api-key'], hasSignal: !!init.signal })}\n`);
  if (prompt.includes('MODE_HTTP_ERROR')) return new Response('{}', { status: 500 });
  if (prompt.includes('MODE_THROW')) throw new TypeError('mock network error');
  if (prompt.includes('MODE_BAD_JSON')) return new Response('not json', { status: 200 });
  if (prompt.includes('MODE_NO_TEXT')) return new Response('{"candidates":[]}', { status: 200 });
  if (prompt.includes('MODE_LONG')) return reply('가'.repeat(150));
  if (prompt.includes('MODE_SLOW')) await new Promise((resolve) => setTimeout(resolve, 800));
  return reply('\n “로그인 오류 수정” \n둘째 줄');
};
