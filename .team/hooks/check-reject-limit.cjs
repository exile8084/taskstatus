const fs = require('fs');
const path = require('path');

const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const reviewPath = path.join(projectDir, '.team', '03_REVIEW.md');

if (!fs.existsSync(reviewPath)) {
    process.exit(0);
}

const raw = fs.readFileSync(reviewPath, 'utf8');
const content = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

// 마지막 단독 줄 PASS 또는 USER_RESOLVED 이후 기록만 검사
const resetRegex =
    /^[ \t>*-]*\*{0,2}(?:\[CEO 최종 판정:\s*PASS\]\*{0,2}[ \t]*|\[USER_RESOLVED(?:\s*\|[^\]]*)?\]\*{0,2}(?:[ \t]+.*)?)$/gm;
let lastResetIndex = 0;
let match;
while ((match = resetRegex.exec(content)) !== null) {
    lastResetIndex = match.index + match[0].length;
}
const activeSection = content.slice(lastResetIndex);

// 단독 줄 [CEO 최종 판정: REJECT | 항목: 기능명] 카운트 (본문 내 인용 무시)
const rejectRegex =
    /^[ \t>*-]*\*{0,2}\[CEO 최종 판정:\s*REJECT(?:\s*\|\s*항목:\s*([^\]]+))?\]\*{0,2}[ \t]*$/gm;
const counts = {};
let totalRejects = 0;

const normalize = (str) => str.toLowerCase().replace(/[\s\-_]+/g, '');

while ((match = rejectRegex.exec(activeSection)) !== null) {
    const rawItem = (match[1] || '미지정 항목').trim();
    const key = normalize(rawItem);
    counts[key] = (counts[key] || 0) + 1;
    totalRejects += 1;

    if (counts[key] >= 2 || totalRejects >= 3) {
        const reason =
            counts[key] >= 2
                ? `동일 항목('${rawItem}')이 2회 이상 반려되어`
                : `누적 반려가 ${totalRejects}회에 도달하여`;
        console.error(
            `[HOOK BLOCKED] ${reason} 코드 수정·실행·서브 에이전트 호출이 잠겼습니다.\n` +
            `도구로 코드를 수정하지 말고, 반려 사유에 대한 기술적 반론과 대안만 텍스트로 보고하세요.\n` +
            `(잠금 해제: 사용자 결정 후 .team/03_REVIEW.md 맨 아래 단독 줄에 [USER_RESOLVED] 기록)`
        );
        process.exit(2);
    }
}

process.exit(0);