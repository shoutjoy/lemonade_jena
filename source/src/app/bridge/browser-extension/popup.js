document.querySelector('#enable').addEventListener('click', async () => {
  const status = document.querySelector('#status');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https?:/.test(tab.url || '')) throw new Error('일반 웹페이지에서 사용하세요. 브라우저 설정 페이지에는 연결할 수 없습니다.');
    await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['content.js'] });
    status.textContent = '도우미를 켰습니다. 팝업을 닫고 입력 칸을 클릭하세요.';
  } catch (error) { status.textContent = error.message; }
});
