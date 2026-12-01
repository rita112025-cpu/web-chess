#!/usr/bin/env node
// 「猜下一步」與一般對局的瀏覽器操作測試（Playwright + Chromium）。
// 用法：
//   node tests/ui-test.js                                         # 測本機 index.html
//   node tests/ui-test.js https://rita112025-cpu.github.io/web-chess/   # 測線上網站
// 需求：可 require('playwright')，且已安裝 Chromium（npx playwright install chromium）。
// 設定環境變數 SCREENSHOT_DIR 會把截圖存到該資料夾；未設定則不截圖。
// 涵蓋桌機 1440×900、模擬 iPhone 13（點選）、360px 寬三種版面，結束時印出檢查項目數。
'use strict';
const { chromium, devices } = require('playwright');
const path = require('path');
const { pathToFileURL } = require('url');
const URL = process.argv[2] || pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
// 同源請求（本機 file:、data: 或與受測網址同一個 origin）不算外部請求。
const PAGE_ORIGIN = new globalThis.URL(URL).protocol === 'file:' ? null : new globalThis.URL(URL).origin;
function isExternal(u) {
  const x = new globalThis.URL(u);
  if (x.protocol === 'file:' || x.protocol === 'data:' || x.protocol === 'blob:') return false;
  return x.origin !== PAGE_ORIGIN;
}
const OUT = process.env.SCREENSHOT_DIR || '';
const shot = async (page, name, opts) => { if (OUT) await page.screenshot({ path: path.join(OUT, name + '.png'), ...opts }); };
let fails = 0, total = 0;
const check = (cond, msg) => { total++; console.log((cond ? '  PASS ' : '  FAIL ') + msg); if (!cond) fails++; };

async function run(label, ctxOpts, touch) {
  console.log('\n=== ' + label + ' ===');
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext(ctxOpts);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const requests = [], sameOrigin = [];
    page.on('request', (r) => { (isExternal(r.url()) ? requests : sameOrigin).push(r.url()); });
    await page.goto(URL);
    const sq = (n) => page.locator('#board .sq[aria-label^="' + n + '"]');
    const press = async (loc) => (touch ? loc.tap() : loc.click());
    const mv = async (a, b) => { await press(sq(a)); await press(sq(b)); };
    const label_ = async (n) => sq(n).getAttribute('aria-label');
    const txt = async (id) => (await page.locator('#' + id).textContent()).trim();

    await press(page.locator('#modeSeg button[data-v="puzzle"]'));
    check(await page.locator('#puzzleCard').isVisible(), '猜下一步卡片顯示');
    check((await txt('pzCount')) === '第 1 / 6 題', '從第 1 題開始：' + await txt('pzCount'));
    check((await txt('pzGoal')) === '輪到白方：一步將死', '顯示輪走方與目標：' + await txt('pzGoal'));
    check(await page.locator('#capsFold').isHidden(), '題目模式隱藏吃子資訊');

    // Illegal move: queen d4 -> e6 is not a queen move; original behaviour = just deselect, nothing played.
    await mv('d4', 'e6');
    check((await label_('d4')).includes('白方皇后') && (await txt('pzMsg')) === '', '非法走法：沒有走棋、沒有訊息（沿用原本處理）');
    // Legal but wrong: Qd5
    await mv('d4', 'd5');
    check((await label_('d4')).includes('白方皇后') && (await label_('d5')) === 'd5', '答錯：局面維持原題');
    check((await txt('pzMsg')).includes('不是將軍') && (await txt('pzMsg')).includes('已嘗試 1 次'), '答錯訊息：' + await txt('pzMsg'));
    // Another legal wrong move (Qxa7) -> second try
    await mv('d4', 'a7');
    check((await txt('pzMsg')).includes('已嘗試 2 次'), '可重試，計數增加');
    // Hints
    await press(page.locator('#pzHintBtn'));
    check((await page.locator('#pzHints li').count()) === 1 && (await txt('pzHintBtn')) === '第二個提示', '第一階段提示');
    check((await page.locator('#board .sq.hint').count()) === 0, '第一階段提示不標棋子');
    await press(page.locator('#pzHintBtn'));
    check((await page.locator('#pzHints li').count()) === 2, '第二階段提示：' + (await page.locator('#pzHints li').nth(1).textContent()));
    check((await page.locator('#board .sq.hint').getAttribute('aria-label')).startsWith('d4'), '第二階段提示標出 d4');
    check(await page.locator('#pzHintBtn').isDisabled(), '提示用完後停用');
    check(await page.locator('#pzSol').isHidden(), '答對前不顯示解答');
    if (!touch) await shot(page, label + '-hints');
    // Correct via alternative solution Qh8#
    await mv('d4', 'h8');
    check((await txt('pzMsg')).startsWith('答對了！Qh8#'), '另一正解被接受：' + await txt('pzMsg'));
    check(await page.locator('#pzSol').isVisible(), '答對後顯示解答');
    check((await txt('pzAlt')).includes('Qh8#') || (await txt('pzLine')).includes('Qh8#'), '解答列出所有正解：' + await txt('pzLine') + ' / ' + await txt('pzAlt'));
    check((await txt('status')).startsWith('答對了'), '狀態列：' + await txt('status'));
    await mv('g8', 'f7'); // board is locked after solving
    check((await label_('h8')).includes('白方皇后'), '答對後棋盤鎖定');
    await press(page.locator('#pzFirst'));
    check((await label_('d4')).includes('白方皇后'), '重播：回到起始');
    await press(page.locator('#pzNext'));
    check((await label_('g7')).includes('白方皇后') && await page.locator('#pzNext').isDisabled(), '重播主變化 Qg7#');
    if (!touch) await shot(page, label + '-solved');
    // 同一題的另一個正解：重做後直接走 Qg7#
    await press(page.locator('#pzRetry'));
    check(await page.locator('#pzSol').isHidden() && (await txt('pzMsg')) === '' && (await page.locator('#pzHints li').count()) === 0, '重做本題：訊息、提示、解答都清空');
    await mv('d4', 'g7');
    check((await txt('pzMsg')).startsWith('答對了！Qg7#') && (await txt('pzAlt')).includes('Qh8#'), '主解 Qg7# 也被接受，並列出 Qh8#');
    // 題目模式下翻轉棋盤
    const firstBefore = await page.locator('#board .sq').first().getAttribute('aria-label');
    await press(page.locator('#flipBtn'));
    const firstAfter = await page.locator('#board .sq').first().getAttribute('aria-label');
    check(firstBefore.startsWith('a8') && firstAfter.startsWith('h1'), '題目模式可翻轉棋盤');
    await press(page.locator('#flipBtn'));

    // Puzzle 2: reveal answer
    await press(page.locator('#pzNextQ'));
    check((await txt('pzCount')) === '第 2 / 6 題' && (await txt('pzGoal')) === '輪到黑方：一步將死', '下一題（黑方先走）');
    check((await page.locator('#board .sq').first().getAttribute('aria-label')).startsWith('h1'), '黑方先走時棋盤翻轉');
    check(await page.locator('#pzSol').isHidden() && (await page.locator('#pzHints li').count()) === 0, '切題後提示與解答重置');
    await press(page.locator('#pzShowBtn'));
    check(await page.locator('#pzSol').isVisible() && (await txt('pzLine')).includes('Nf2#'), '查看解答：' + await txt('pzLine'));
    check((await label_('g4')).includes('黑方騎士'), '查看解答後棋盤停在題目局面');
    await press(page.locator('#pzNext'));
    check((await label_('f2')).includes('黑方騎士') && (await txt('status')).includes('將死'), '重播解答：' + await txt('status'));
    await press(page.locator('#pzRetry'));
    check(await page.locator('#pzSol').isHidden() && (await label_('g4')).includes('黑方騎士'), '重做本題：回到未解狀態');
    await mv('g4', 'f2');
    check((await txt('pzMsg')).startsWith('答對了！Nf2#'), '重做後自己解出');

    // Puzzles 3-6: wrong try, solve, replay full line
    const sols = [['g5', 'e6', ['Ne6+', 'Kf6', 'Nxd8', 'Rxd8']], ['e5', 'e4', ['e4', 'Bxe4', 'dxe4', 'Nd2']],
      ['a1', 'e1', ['Re1+', 'Kd6', 'Rxe8', 'Rxe8']], ['d6', 'b4', ['Bb4', 'Qxb4', 'axb4']]];
    const wrong = [['c2', 'c6'], ['c6', 'd4'], ['c3', 'b5'], ['d6', 'h2']];
    for (let i = 0; i < 4; i++) {
      await press(page.locator('#pzNextQ'));
      check((await txt('pzCount')) === '第 ' + (i + 3) + ' / 6 題', '切到 ' + await txt('pzCount') + '：' + await txt('pzGoal'));
      // 兩階段提示：第一階段不標棋子，第二階段標出要移動的棋子
      await press(page.locator('#pzHintBtn'));
      const noMark = (await page.locator('#board .sq.hint').count()) === 0;
      await press(page.locator('#pzHintBtn'));
      const hintSq = await page.locator('#board .sq.hint').getAttribute('aria-label');
      check(noMark && hintSq.startsWith(sols[i][0]) && (await page.locator('#pzHints li').nth(1).textContent()).includes(sols[i][0]), '兩階段提示，第二階段標出 ' + hintSq);
      const before = await page.locator('#board').innerHTML();
      await mv(wrong[i][0], wrong[i][1]);
      check((await page.locator('#board').innerHTML()) === before && (await txt('pzMsg')).includes('沒有達成'), '答錯維持原局面：' + await txt('pzMsg'));
      // 答錯後在原局面重試：再答錯一次，計數變 2
      await mv(wrong[i][0], wrong[i][1]);
      check((await txt('pzMsg')).includes('已嘗試 2 次') && (await page.locator('#board .sq.hint').count()) === 1, '原局面可重試，提示仍保留');
      await mv(sols[i][0], sols[i][1]);
      check((await txt('pzMsg')).startsWith('答對了！' + sols[i][2][0]), '答對：' + await txt('pzMsg'));
      const line = await txt('pzLine');
      check(sols[i][2].every((s) => line.includes(s)), '主變化：' + line);
      const steps = [];
      while (!(await page.locator('#pzNext').isDisabled())) { await press(page.locator('#pzNext')); steps.push(await txt('pzStep')); }
      check(steps.length === sols[i][2].length - 1 && steps[0].includes('對手的關鍵應手'), '重播對手應手與接續：' + steps.join(' | '));
      if (i === 0 && !touch) await shot(page, label + '-fork-replay');
      if (i === 3 && touch) await shot(page, label + '-pin-replay', { fullPage: true });
    }
    await press(page.locator('#pzPrevQ'));
    check((await txt('pzCount')) === '第 5 / 6 題' && (await page.locator('#pzSol').isHidden()), '上一題');

    // Back to normal play
    await press(page.locator('#modeSeg button[data-v="pvp"]'));
    check(await page.locator('#puzzleCard').isHidden() && await page.locator('#newBtn').isVisible() && await page.locator('#capsFold').isVisible(), '回到雙人同機：介面還原');
    await mv('e2', 'e4'); await mv('e7', 'e5'); await mv('g1', 'f3');
    check((await label_('f3')).includes('白方騎士') && (await page.locator('#moves li').count()) === 6, '雙人同機可正常走棋：' + await txt('movesBadge'));
    await press(page.locator('#undoBtn'));
    check((await label_('g1')).includes('白方騎士'), '悔棋正常');
    await press(page.locator('#modeSeg button[data-v="ai"]'));
    await mv('e2', 'e4');
    await page.waitForFunction(() => document.getElementById('movesBadge').textContent.startsWith('2 步'), null, { timeout: 8000 }).catch(() => {});
    check((await txt('movesBadge')).startsWith('2 步') && (await txt('status')) === '輪到你了', '對戰電腦：電腦已回應 ' + await txt('movesBadge') + '，' + await txt('status'));
    // Return to puzzle mode keeps index
    await press(page.locator('#modeSeg button[data-v="puzzle"]'));
    check((await txt('pzCount')) === '第 5 / 6 題', '再回題目模式保留題號');
    if (touch) await shot(page, label + '-puzzle5', { fullPage: true });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    check(!overflow, '沒有水平捲動');
    check(errors.length === 0, 'console 無錯誤 ' + errors.join(';'));
    check(requests.length === 0, '沒有跨網域請求（同源 ' + sameOrigin.length + ' 筆不計） ' + requests.join(','));
  } finally {
    await browser.close();
  }
}

(async () => {
  try {
    await run('desktop', { viewport: { width: 1440, height: 900 } }, false);
    await run('mobile', { ...devices['iPhone 13'] }, true);
    await run('mobile-small', { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true }, true);
  } catch (e) {
    // 找不到元素、逾時等中途錯誤：印出原因並以非 0 結束，不當成通過。
    console.log('\n測試中斷：' + e.message + '\n（中斷前已完成 ' + total + ' 項，失敗 ' + fails + ' 項）');
    process.exit(2);
  }
  console.log('\n受測網址：' + URL + '\n檢查項目：' + total + ' 項');
  console.log(fails ? 'FAILURES: ' + fails : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();
