// Run against the local server. DZONG_PLAYWRIGHT_MODULE may point to an existing installation.
const {chromium} = require(process.env.DZONG_PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const output = path.resolve('target/browser-check/ui');
fs.mkdirSync(output, {recursive: true});
const errors = [], results = [];
const url = process.env.DZONG_GAME_URL || 'http://localhost:8080/';
const overlaps = (a,b) => a.x < b.x+b.width && a.x+a.width > b.x && a.y < b.y+b.height && a.y+a.height > b.y;
async function check(name, fn) { await fn(); results.push(name); console.log('PASS ' + name); }
async function shot(page, name) { await page.screenshot({path:path.join(output,name+'.png')}); }
async function onScreen(page, locator) {
  const b = await locator.boundingBox(), v = page.viewportSize();
  assert.ok(b && b.x >= 0 && b.y >= 0 && b.x+b.width <= v.width+1 && b.y+b.height <= v.height+1,
    `Control outside ${JSON.stringify(v)}: ${JSON.stringify(b)}`);
}
(async () => {
  const browser = await chromium.launch({headless:true});
  const context = await browser.newContext({viewport:{width:1440,height:900}, reducedMotion:'reduce'});
  let page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(url, {waitUntil:'domcontentloaded'});
    await page.evaluate(() => document.fonts.ready);
    await check('local fonts and icons load without external UI dependencies', async () => {
      assert.equal(await page.evaluate(() => document.fonts.check('20px Marcellus') && document.fonts.check('14px Inter')), true);
      assert.equal(await page.locator('link[href^="https:"]').count(),0);
      assert.equal(await page.locator('.icon-library symbol').count() > 15,true);
      const broken = await page.locator('img').evaluateAll(images => images.filter(img => !img.complete || !img.naturalWidth).map(img => img.src));
      assert.deepEqual(broken,[]);
    });
    for (const [width,height] of [[1440,900],[390,844],[320,480],[844,390]]) {
      await check(`menus and difficulty selection fit ${width}×${height}`, async () => {
        await page.setViewportSize({width,height});
        await page.evaluate(() => showScreen('screen-main-menu'));
        const play=page.locator('.menu-play');
        await play.scrollIntoViewIfNeeded(); await onScreen(page,play);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
        await shot(page,`menu-${width}x${height}`);
        await play.click();
        assert.equal(await page.locator('.difficulty-card').count(),3);
        for (const difficulty of ['EASY','NORMAL','HARD']) {
          const start=page.getByRole('button',{name:'START '+difficulty,exact:true});
          await start.scrollIntoViewIfNeeded(); await onScreen(page,start);
        }
        assert.equal(await page.locator('.difficulty-hard dd').first().innerText(),'100');
        await page.locator('#difficulty-heading').scrollIntoViewIfNeeded();
        await shot(page,`difficulty-${width}x${height}`);
      });
    }
    await check('settings work at 320px, trap focus, and restore focus on Escape', async () => {
      await page.setViewportSize({width:320,height:480});
      await page.evaluate(() => showScreen('screen-main-menu'));
      const settings=page.getByRole('button',{name:'Settings',exact:true});
      await settings.click();
      const dialog=page.locator('#modal-options');
      assert.equal(await page.evaluate(() => document.activeElement.ariaLabel),'Close settings');
      const cameraHints=dialog.getByRole('checkbox',{name:'Camera hints',exact:false});
      await cameraHints.uncheck();
      assert.equal(await page.locator('#scene-status').evaluate(node => node.hidden),true);
      await cameraHints.check();
      await dialog.getByRole('checkbox',{name:'Reduce motion',exact:false}).check();
      assert.equal(await page.locator('html').evaluate(node=>node.classList.contains('reduce-motion')),true);
      const last=dialog.getByRole('button',{name:'Change difficulty',exact:true});
      await last.focus(); await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.ariaLabel),'Close settings');
      await page.keyboard.press('Shift+Tab');
      assert.equal(await page.evaluate(() => document.activeElement.textContent),'Change difficulty');
      await shot(page,'settings-320x480');
      await page.keyboard.press('Escape');
      assert.equal(await dialog.isVisible(),false);
      assert.equal(await page.evaluate(() => document.activeElement.textContent),'Settings');
    });
    await check('guide remains readable and dismissible on a small screen', async () => {
      await page.getByRole('button',{name:'How to play',exact:true}).click();
      const close=page.getByRole('button',{name:'Understood',exact:true});
      await close.scrollIntoViewIfNeeded(); await onScreen(page,close);
      await shot(page,'guide-320x480'); await close.click();
    });
    await page.setViewportSize({width:1440,height:900});
    await page.locator('.menu-play').click();
    await page.getByRole('button',{name:'START EASY',exact:true}).click();
    await page.waitForFunction(()=>!!threeScene, null, {timeout:60000});
    await check('3D HUD, pause state, speed indicator, and wave progress remain functional', async () => {
      await shot(page,'battlefield-desktop');
      await page.getByRole('button',{name:'Pause battle',exact:true}).click();
      assert.equal(await page.evaluate(()=>gameState.isPaused),true);
      await page.getByRole('button',{name:'Resume battle',exact:true}).click();
      await page.locator('#btn-speed').click();
      assert.equal(await page.locator('#ui-speed').innerText(),'2×');
      assert.equal(await page.locator('#btn-speed').getAttribute('aria-pressed'),'true');
      await page.locator('#btn-speed').click();
      await page.locator('#gameCanvas').focus();
      await page.keyboard.press('Space');
      assert.equal(await page.locator('#ui-wave-progress').evaluate(node=>node.style.width),'20%');
      await page.locator('#btn-pause').click();
    });
    await check('construction and management panels avoid the minimap at every viewport', async () => {
      for (const [width,height] of [[1440,900],[390,844],[320,480],[844,390]]) {
        await page.setViewportSize({width,height});
        await page.waitForFunction(width=>canvas.width===width,width);
        await page.locator('.minimap-pad[data-spot-id="2"]').click();
        const panel=page.locator('#build-drawer');
        await onScreen(page,panel);
        assert.equal(overlaps(await panel.boundingBox(),await page.locator('#battle-minimap').boundingBox()),false,
          `Build panel overlaps map at ${width}×${height}`);
        await shot(page,`construction-${width}x${height}`);
        await panel.locator('.popover-close').click();
        for(const selector of ['.resource-panel','.action-panel','.wave-panel','#camera-controls','#battle-minimap','#scene-status']) await onScreen(page,page.locator(selector));
      }
      await page.setViewportSize({width:1440,height:900});
      await page.locator('.minimap-pad[data-spot-id="2"]').click();
      await page.locator('#build-drawer [data-tower="cannon"]').click();
      await page.locator('.minimap-pad[data-spot-id="2"]').click();
      await page.locator('#btn-upgrade-tower').click();
      assert.equal(await page.evaluate(()=>towers[0].level),2);
      await shot(page,'tower-upgrade-desktop');
    });
    await check('defeat and victory dialogs fit desktop and mobile, and restart restores pads', async () => {
      await page.evaluate(()=>triggerGameEnd(false));
      for(const [width,height] of [[1440,900],[390,844],[320,480]]) {
        await page.setViewportSize({width,height});
        await onScreen(page,page.locator('#btn-play-again'));
        await onScreen(page,page.locator('.end-dialog'));
        assert.equal(await page.locator('.lost-item').count(),5);
        await shot(page,`defeat-${width}x${height}`);
      }
      await page.locator('#btn-play-again').click();
      assert.equal(await page.evaluate(()=>towers.length),0);
      await page.evaluate(()=>triggerGameEnd(true));
      assert.equal(await page.locator('.victory-rewards .earned').count(),3);
      await shot(page,'victory-320x480');
      await page.locator('#btn-play-again').click();
      assert.equal(await page.locator('.minimap-pad.is-occupied').count(),0);
    });
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({results,errors},null,2));
    console.log(`PASS ${results.length} UI scenarios; no uncaught JavaScript errors.`);
  } catch(error) {
    console.error(error);
    try { await shot(page,'failure'); } catch {}
    process.exitCode=1;
  } finally { await browser.close(); }
})();
