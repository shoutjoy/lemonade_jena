import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const research = '학술검색 질문\n\n[검색 참고자료]\n[1] 한국어 논문\n저자: 홍길동 | 연도: 2026\nDOI: 10.1234/example\nURL: https://example.org/paper\n초록: 검색된 논문의 초록입니다.\n[검색 참고자료 끝]';
const first = '첫 답변\n\n| 개념 | 설명 |\n|---|---|\n| 기억 | 분석 |';
const continued = '이어쓰기 답변 마지막 문장\n\n```python\nprint("한글 보존")\n```';

test('chat creates one complete Markdown file offline and restores its save button', async ({ page }) => {
  let modelCalls = 0;
  await page.route(/\/api\/v1\/chat\/completions$/, route => { modelCalls++; return route.abort(); });
  await page.addInitScript(({ research, first, continued }) => {
    if (localStorage.getItem('markdown-request-seeded')) return;
    localStorage.setItem('markdown-request-seeded', 'true');
    localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [{
      id: 'md-request', title: '학술검색 전체', updatedAt: 1000, model: null,
      messages: [
        { role: 'user', content: research }, { role: 'assistant', content: first },
        { role: 'user', content: '[이어쓰기 요청]', isContinuation: true },
        { role: 'assistant', content: continued, isContinuation: true },
      ],
    }] }));
    localStorage.setItem('lemonade:active_conversation', 'md-request');
  }, { research, first, continued });
  await page.goto('/');
  await expect(page.locator('.thread')).toContainText('이어쓰기 답변 마지막 문장');
  await page.locator('.composer__input').fill('학술검색내용과 응답이 된 것 (이어쓰기)까지 모두 한개의 "연구 결과.md" 파일로 만들어줘');
  await page.locator('.composer__send').click();
  const fileButton = page.getByRole('button', { name: '연구 결과.md 저장', exact: true });
  await expect(fileButton).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await fileButton.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('연구 결과.md');
  const content = await readFile((await download.path())!, 'utf8');
  for (const expected of [research, first, continued]) expect(content).toContain(expected);
  expect(content).not.toContain('파일로 준비했습니다');
  expect(content.indexOf(first)).toBeLessThan(content.indexOf(continued));
  expect(modelCalls).toBe(0);
  await page.reload();
  await expect(fileButton).toBeVisible();
  const again = page.waitForEvent('download');
  await fileButton.click();
  expect(await readFile((await (await again).path())!, 'utf8')).toBe(content);
});
