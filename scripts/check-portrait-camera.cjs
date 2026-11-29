// Run with a Spring Boot server for this branch. Playwright is an optional test dependency.
const {chromium} = require(process.env.DZONG_PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const output = path.resolve('target/browser-check/portrait-camera');
fs.mkdirSync(output, {recursive:true});
async function markerPoint(page, id) {
  return page.evaluate(id => {
    const marker = threeScene.markers.find(marker => marker.userData.spotId === id);
    const point = marker.position.clone().project(threeScene.camera);
    return {x:(point.x + 1) * innerWidth / 2, y:(1 - point.y) * innerHeight / 2};
  }, id);
}
(async () => {
  const browser = await chromium.launch({headless:true});
  const context = await browser.newContext({viewport:{width:375,height:812}});
  const page = await context.newPage();
  const errors = [], results = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(process.env.DZONG_GAME_URL || 'http://localhost:8081/', {waitUntil:'domcontentloaded'});
    await page.locator('#screen-main-menu button').first().click();
    await page.getByRole('button', {name:'START EASY',exact:true}).click();
    await page.waitForFunction(() => networkReady && threeScene && buildSpots.length === 12, null, {timeout:60000});
    const originalWorld = await page.evaluate(() => JSON.stringify(buildSpots.map(({id,x,y}) => ({id,x,y}))));
    for (const [width,height] of [[375,812],[320,480],[390,844],[844,390],[1440,900]]) {
      await page.setViewportSize({width,height});
      await page.waitForFunction(width => threeScene.renderer.domElement.clientWidth === width, width);
      for (let id=1; id<=12; id++) {
        const point = await markerPoint(page,id);
        assert.ok(point.x >= 24 && point.x <= width-24 && point.y >= 84 && point.y <= height-84,
          `Pad ${id} clipped at ${width}×${height}: ${JSON.stringify(point)}`);
        assert.equal(await page.evaluate(point => threeScene.pickSpot(point.x,point.y),point),id);
        await page.mouse.click(point.x,point.y);
        assert.equal(await page.evaluate(() => gameState.selectedBuildSpot?.id),id);
        await page.locator('#build-drawer button[onclick="closeBuildDrawer()"]').click();
      }
      assert.equal(await page.evaluate(() => JSON.stringify(buildSpots.map(({id,x,y}) => ({id,x,y})))),originalWorld);
      await page.screenshot({path:path.join(output,`${width}x${height}.png`)});
      results.push(`${width}×${height}: all 12 pads visible and directly selectable`);
      console.log('PASS '+results[results.length-1]);
    }
    await page.setViewportSize({width:375,height:812});
    for (const id of [7,12]) {
      let point = await markerPoint(page,id);
      await page.mouse.click(point.x,point.y);
      await page.locator('#build-drawer [data-type="archer"]').click();
      await page.waitForFunction(id => towers.some(tower => tower.spotId === id),id);
      point = await markerPoint(page,id);
      await page.mouse.click(point.x,point.y);
      await page.locator('#btn-upgrade').click();
      await page.waitForFunction(() => towers[0]?.level === 2);
      await page.locator('button[onclick="sellSelectedTower()"]').click();
      await page.waitForFunction(() => towers.length === 0);
    }
    assert.deepEqual(errors,[]);
    results.push('375×812: build, upgrade, and sell on previously clipped pads 7 and 12');
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({results,errors},null,2));
    console.log('PASS '+results[results.length-1]);
  } catch(error) {
    console.error(error);
    try { await page.screenshot({path:path.join(output,'failure.png')}); } catch {}
    process.exitCode=1;
  } finally { await browser.close(); }
})();
