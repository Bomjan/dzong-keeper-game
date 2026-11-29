// Requires Playwright; the game server must already be running.
const {chromium} = require(process.env.DZONG_PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const output = path.resolve('target/browser-check/camera');
fs.mkdirSync(output, {recursive: true});
const results = [];
const errors = [];
async function check(name, action) { await action(); results.push(name); console.log('PASS ' + name); }
async function start(page) {
  await page.goto(process.env.DZONG_GAME_URL || 'http://localhost:8080/', {waitUntil: 'domcontentloaded'});
  await page.locator('#screen-main-menu button').first().click();
  await page.getByRole('button', {name: 'START EASY', exact: true}).click();
  await page.waitForFunction(() => threeScene || document.getElementById('scene-status').textContent.includes('unavailable'));
  assert.equal(await page.evaluate(() => !!threeScene), true, 'The 3D renderer must load for camera tests');
}
async function clickWorldPad(page, id) {
  const point = await page.evaluate(id => threeScene.projectSpot(buildSpots.find(spot => spot.id === id)), id);
  const viewport = page.viewportSize();
  assert.ok(point.x > 0 && point.x < viewport.width && point.y > 0 && point.y < viewport.height,
    `Pad ${id} must be on-screen: ${JSON.stringify(point)}`);
  await page.mouse.click(point.x, point.y);
}

(async () => {
  const browser = await chromium.launch({headless: true});
  let context = await browser.newContext({viewport: {width: 1440, height: 900}});
  await context.route(/cdn\.tailwindcss\.com/, route => route.abort());
  let page = await context.newPage();
  const observe = page => page.on('pageerror', error => errors.push(error.message));
  observe(page);
  try {
    await start(page);
    await check('all four approaches are equally long and remain visible from above', async () => {
      const lengths = await page.evaluate(() => paths.map(path => path.length));
      assert.ok(Math.max(...lengths) - Math.min(...lengths) < 1e-8);
      assert.ok(lengths.every(length => length >= 640));
      // Real vertical dragging raises the camera to its overhead limit.
      await page.mouse.move(1000, 280); await page.mouse.down();
      await page.mouse.move(1000, 820, {steps: 16}); await page.mouse.up();
      assert.ok(await page.evaluate(() => threeScene.cameraController.controls.getPolarAngle()) < 0.32);
      const entrances = await page.evaluate(() => paths.map(path => threeScene.projectSpot(path.start)));
      for (const point of entrances) assert.ok(point.x > 0 && point.x < 1440 && point.y > 0 && point.y < 900,
        `Road entrance must remain visible from above: ${JSON.stringify(point)}`);
      await page.screenshot({path: path.join(output, 'equal-roads-overhead.png')});
      await page.getByRole('button', {name: 'Reset camera', exact: true}).click();
    });
    await check('North view exposes all three North pads for direct 3D cannon placement', async () => {
      for (let i = 0; i < 6; i++) await page.getByRole('button', {name: 'Zoom in', exact: true}).click();
      await page.getByRole('button', {name: 'View North road', exact: true}).click();
      assert.equal(await page.evaluate(() => threeScene.camera.position.z < 0), true);
      for (const id of [1, 2, 3]) {
        await clickWorldPad(page, id);
        assert.equal(await page.evaluate(() => gameState.selectedBuildSpot?.id), id);
        assert.equal(await page.evaluate(() => selectionSource), 'battlefield');
        await page.locator('#build-drawer [data-tower="cannon"]').click();
        await page.waitForFunction(() => threeScene.towerMeshes.size === 1);
        await clickWorldPad(page, id);
        assert.equal(await page.evaluate(() => gameState.selectedTower?.type), 'cannon');
        if (id === 1) {
          await page.locator('#btn-upgrade-tower').click();
          assert.equal(await page.evaluate(() => towers[0].level), 2);
          await page.screenshot({path: path.join(output, 'north-cannon.png')});
        }
        if (id < 3) {
          await page.locator('#tower-upgrade-drawer .tower-action--sell').click();
          await page.waitForFunction(() => threeScene.towerMeshes.size === 0);
        }
      }
    });
    await check('mouse drag orbits without dismissing or changing the selected tower', async () => {
      const before = await page.evaluate(() => threeScene.cameraController.controls.getAzimuthalAngle());
      await page.mouse.move(1000, 300); await page.mouse.down();
      await page.mouse.move(1200, 350, {steps: 12}); await page.mouse.up();
      const state = await page.evaluate(() => ({angle: threeScene.cameraController.controls.getAzimuthalAngle(),
        moved: threeScene.cameraController.gestureMoved, selected: gameState.selectedTower?.spot.id}));
      assert.ok(Math.abs(state.angle - before) > 0.1);
      assert.equal(state.moved, true);
      assert.equal(state.selected, 3);
      assert.equal(await page.locator('#tower-upgrade-drawer').isVisible(), true);
      await page.getByRole('button', {name: 'View North road', exact: true}).click();
      await clickWorldPad(page, 2);
      assert.equal(await page.evaluate(() => gameState.selectedBuildSpot?.id), 2);
      await page.locator('#build-drawer .popover-close').click();
    });
    await check('wheel zoom, camera buttons, keyboard shortcuts, and reset change the real camera', async () => {
      const distance = () => page.evaluate(() => threeScene.camera.position.distanceTo(threeScene.cameraController.controls.target));
      const before = await distance();
      await page.mouse.move(1000, 300); await page.mouse.wheel(0, -320);
      await page.waitForFunction(before => threeScene.camera.position.distanceTo(threeScene.cameraController.controls.target) < before, before);
      const close = await distance();
      await page.getByRole('button', {name: 'Zoom out', exact: true}).click();
      assert.ok(await distance() > close);
      await page.getByRole('button', {name: 'Reset camera', exact: true}).click();
      assert.equal(await page.locator('#camera-direction').innerText(), 'S');
      await page.keyboard.press('n');
      assert.equal(await page.locator('#camera-direction').innerText(), 'N');
      await page.keyboard.press('q');
      assert.ok(Math.abs(Math.abs(await page.evaluate(() => threeScene.cameraController.controls.getAzimuthalAngle())) - Math.PI) > 0.1);
      await page.keyboard.press('r');
      assert.equal(await page.locator('#camera-direction').innerText(), 'S');
      await page.evaluate(() => { for (let i=0;i<30;i++) cameraAction('out'); });
      const maxDistance = await page.evaluate(() => threeScene.cameraController.controls.maxDistance);
      assert.ok(Math.abs(await distance() - maxDistance) < 0.001);
      await page.getByRole('button', {name: 'View North road', exact: true}).click();
      for (const id of [1,2,3]) {
        const point=await page.evaluate(id => threeScene.projectSpot(buildSpots.find(spot=>spot.id===id)), id);
        assert.ok(point.x>0&&point.x<1440&&point.y>0&&point.y<900);
      }
    });
    await check('camera angle survives resizing, and projected North pads remain clickable on a phone', async () => {
      await page.getByRole('button', {name: 'View North road', exact: true}).click();
      await page.setViewportSize({width: 390, height: 844});
      await page.waitForFunction(() => canvas.width === 390);
      assert.equal(await page.evaluate(() => threeScene.camera.position.z < 0), true);
      await clickWorldPad(page, 3);
      assert.equal(await page.evaluate(() => gameState.selectedTower?.spot.id), 3);
      await page.screenshot({path: path.join(output, 'phone-north.png')});
      await page.locator('#tower-upgrade-drawer .popover-close').click();
    });
    await check('modal dialogs block camera shortcuts and restore controls after closing', async () => {
      await page.locator('#screen-gameplay button[onclick*="modal-options"]').click();
      const before = await page.evaluate(() => threeScene.camera.position.toArray());
      await page.keyboard.press('q');
      assert.deepEqual(await page.evaluate(() => threeScene.camera.position.toArray()), before);
      await page.locator('#modal-options button').first().click();
      await page.keyboard.press('r');
      assert.equal(await page.locator('#camera-direction').innerText(), 'S');
    });
    await context.close();
    context = await browser.newContext({viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true});
    await context.route(/cdn\.tailwindcss\.com/, route => route.abort());
    page = await context.newPage(); observe(page);
    await start(page);
    await check('one-finger touch rotates and two-finger pinch zooms without placing a tower', async () => {
      const client = await context.newCDPSession(page);
      const angle = await page.evaluate(() => threeScene.cameraController.controls.getAzimuthalAngle());
      await client.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{id: 1, x: 290, y: 350}]});
      await client.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{id: 1, x: 140, y: 350}]});
      await client.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
      assert.ok(Math.abs(await page.evaluate(() => threeScene.cameraController.controls.getAzimuthalAngle()) - angle) > 0.1);
      const radius = await page.evaluate(() => threeScene.camera.position.distanceTo(threeScene.cameraController.controls.target));
      await client.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{id: 1, x: 160, y: 350}, {id: 2, x: 240, y: 350}]});
      await client.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{id: 1, x: 120, y: 350}, {id: 2, x: 280, y: 350}]});
      await client.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
      assert.ok(await page.evaluate(() => threeScene.camera.position.distanceTo(threeScene.cameraController.controls.target)) < radius);
      assert.equal(await page.evaluate(() => gameState.selectedBuildSpot === null && towers.length === 0), true);
      await page.getByRole('button', {name: 'View North road', exact: true}).tap();
      await page.screenshot({path: path.join(output, 'touch-north.png')});
    });
    await check('North-road touch placement and upgrades work while a live wave is paused', async () => {
      await page.getByRole('button', {name: 'Reset camera', exact: true}).tap();
      await page.getByRole('button', {name: 'View North road', exact: true}).tap();
      await page.locator('#btn-start-battle').tap();
      await page.waitForFunction(() => enemies.length > 0);
      await page.locator('#btn-pause').tap();
      const frozen = await page.evaluate(() => JSON.stringify(enemies.map(enemy => enemy.distance)));
      const point = await page.evaluate(() => threeScene.projectSpot(buildSpots.find(spot => spot.id === 2)));
      await page.touchscreen.tap(point.x, point.y);
      assert.equal(await page.evaluate(() => gameState.selectedBuildSpot?.id), 2);
      await page.locator('#build-drawer [data-tower="cannon"]').tap();
      await page.touchscreen.tap(point.x, point.y);
      await page.locator('#btn-upgrade-tower').tap();
      assert.equal(await page.evaluate(() => towers[0].level), 2);
      await page.getByRole('button', {name: 'Rotate camera left', exact: true}).tap();
      await page.getByRole('button', {name: 'Rotate camera right', exact: true}).tap();
      assert.equal(await page.evaluate(() => JSON.stringify(enemies.map(enemy => enemy.distance))), frozen);
      assert.equal(await page.evaluate(() => gameState.selectedTower?.spot.id), 2);
      await page.screenshot({path: path.join(output, 'phone-live-wave-cannon.png')});
      await page.locator('#btn-pause').tap();
      await page.waitForFunction(frozen => JSON.stringify(enemies.map(enemy => enemy.distance)) !== frozen, frozen);
    });
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({results, errors}, null, 2));
    console.log(`PASS ${results.length} camera scenarios; no uncaught JavaScript errors.`);
  } catch (error) {
    console.error(error);
    console.error('PAGE ERRORS ' + JSON.stringify(errors));
    try { await page.screenshot({path: path.join(output, 'failure.png')}); } catch {}
    process.exitCode = 1;
  } finally { await browser.close(); }
})();
