const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function test(name, run) {
  run();
  console.log(`PASS ${name}`);
}

function game() {
  const elements = new Map();
  const viewport = { innerWidth: 1280, innerHeight: 720, addEventListener() {} };
  const document = {
    getElementById(id) {
      const classes = new Set();
      if (!elements.has(id)) elements.set(id, {
        disabled: false,
        innerText: '',
        style: {},
        classList: {
          add(name) { classes.add(name); },
          remove(name) { classes.delete(name); },
          contains(name) { return classes.has(name); },
          toggle(name, enabled = !classes.has(name)) {
            if (enabled) classes.add(name); else classes.delete(name);
          },
        },
        get offsetWidth() { return Math.min(288, viewport.innerWidth - 24); },
        get offsetHeight() { return Math.min(220, viewport.innerHeight - 24); },
        getBoundingClientRect() {
          return {left: 0, top: 0, width: viewport.innerWidth, height: viewport.innerHeight};
        },
        getContext() { return {}; },
        addEventListener() {},
        focus() { document.activeElement = this; },
      });
      return elements.get(id);
    },
    querySelectorAll() { return []; },
    querySelector() { return document.openPanel || null; },
  };
  const context = vm.createContext({
    document, window: viewport, Image: class {}, alert() {},
    TacticalMinimap: class {
      constructor() { this.body = {hidden: false}; }
      render(model) { this.lastModel = model; }
      bounds() { return null; }
      getSpotAnchor() { return {x: 300, y: 250}; }
    },
    setInterval() { return 1; }, clearInterval() {},
    requestAnimationFrame() { return 1; }, cancelAnimationFrame() {},
    performance: {now() { return 0; }},
  });
  vm.runInContext(fs.readFileSync('web/js/main.js', 'utf8'), context);
  // Three.js rendering is checked separately; these tests exercise game/UI state.
  vm.runInContext('threeScenePromise = Promise.resolve();', context);
  return (code) => vm.runInContext(code, context);
}

test('browser build, upgrade, sale, undo and redo restore tower and gold', () => {
  const run = game();
  run('gameState.selectedBuildSpot = { id: 1, x: 20, y: 20, tower: null }; buildTower("archer")');
  assert.equal(run('gameState.gold'), 100);
  assert.equal(run('towers.length'), 1);
  run('undoTowerEdit()');
  assert.equal(run('gameState.gold'), 150);
  assert.equal(run('towers.length'), 0);
  run('redoTowerEdit()');
  assert.equal(run('towers[0].id'), 1);
  run('gameState.selectedTower = towers[0]; upgradeSelectedTower()');
  assert.equal(run('towers[0].level'), 2);
  run('undoTowerEdit()');
  assert.equal(run('towers[0].level'), 1);
  run('redoTowerEdit()');
  assert.equal(run('towers[0].level'), 2);
  run('gameState.selectedTower = towers[0]; sellSelectedTower()');
  assert.equal(run('towers.length'), 0);
  run('undoTowerEdit()');
  assert.equal(run('towers[0].level'), 2);
  assert.equal(run('towers[0].id'), 1);
});

test('towers persist through consecutive waves and can still be upgraded and sold', () => {
  const run = game();
  run('selectDifficulty("Easy"); gameState.selectedBuildSpot = buildSpots[0]; buildTower("archer"); var firstTower = towers[0]; startNextWave()');
  assert.equal(run('towers[0] === firstTower && buildSpots[0].tower === firstTower'), true);
  run('gameState.selectedTower = firstTower; openUpgradeDrawer(firstTower); upgradeSelectedTower()');
  assert.equal(run('firstTower.level'), 2);
  assert.equal(run('gameState.gold'), 160);
  run('gameState.waveSpawning = false; updateGameObjects(); startNextWave()');
  assert.equal(run('gameState.wave'), 2);
  assert.equal(run('towers[0] === firstTower && buildSpots[0].tower === firstTower'), true);
  run('sellSelectedTower()');
  assert.equal(run('towers.length'), 0);
  assert.equal(run('buildSpots[0].tower'), null);
});

test('play again clears occupied pads and lets the player build a working tower', () => {
  const run = game();
  run('selectDifficulty("Normal"); gameState.selectedBuildSpot = buildSpots[0]; buildTower("archer"); var oldTower = towers[0]; triggerGameEnd(false); restartCurrentGame()');
  assert.equal(run('towers.length'), 0);
  assert.equal(run('buildSpots.every(spot => spot.tower === null)'), true);
  assert.equal(run('gameState.gold'), 150);
  assert.equal(run('gameState.isGameOver'), false);
  run('gameState.selectedBuildSpot = buildSpots[0]; buildTower("archer"); gameState.selectedTower = towers[0]; upgradeSelectedTower(); startNextWave()');
  assert.equal(run('towers.length'), 1);
  assert.equal(run('towers[0].level'), 2);
  assert.equal(run('towers[0] === buildSpots[0].tower && towers[0] !== oldTower'), true);
});

test('resize preserves tower selection and undo sale restores the current pad', () => {
  const run = game();
  run('selectDifficulty("Easy"); gameState.selectedBuildSpot = buildSpots[0]; var chosenPad = buildSpots[0]; window.innerWidth = 640; resizeCanvas(); buildTower("archer")');
  assert.equal(run('towers[0].spot === chosenPad && buildSpots[0].tower === towers[0]'), true);
  assert.equal(run('towers[0].x'), 585);
  run('gameState.selectedTower = towers[0]; sellSelectedTower(); window.innerWidth = 1000; resizeCanvas(); undoTowerEdit()');
  assert.equal(run('buildSpots[0].tower === towers[0] && towers[0].spot === buildSpots[0]'), true);
  assert.equal(run('towers[0].x'), 585);
});

test('build and upgrade panels follow the selected spot and fit inside the viewport', () => {
  const run = game();
  run('selectDifficulty("Easy"); gameState.selectedBuildSpot = buildSpots[1]; openBuildDrawer()');
  assert.equal(run('parseFloat(document.getElementById("build-drawer").style.left) > battlefieldTransform().x + buildSpots[1].x * battlefieldTransform().scale'), true);
  run('window.innerWidth = 1000; resizeCanvas(); gameState.selectedBuildSpot = buildSpots[11]; openBuildDrawer()');
  assert.equal(run('parseFloat(document.getElementById("build-drawer").style.left) < battlefieldTransform().x + buildSpots[11].x * battlefieldTransform().scale'), true);
  for (const [width, height] of [[1280, 720], [390, 844], [320, 480], [844, 390]]) {
    run(`window.innerWidth = ${width}; window.innerHeight = ${height}; resizeCanvas()`);
    for (const index of [0, 5, 6, 11]) {
      run(`gameState.selectedBuildSpot = buildSpots[${index}]; openBuildDrawer()`);
      assert.equal(run(`(() => { const panel = document.getElementById('build-drawer'); const x = parseFloat(panel.style.left); const y = parseFloat(panel.style.top); return x >= 12 && y >= 12 && x + panel.offsetWidth <= window.innerWidth - 12 && y + panel.offsetHeight <= window.innerHeight - 12; })()`), true);
    }
  }
});

test('3D panel placement uses the projected spot rather than 2D map coordinates', () => {
  const run = game();
  run('selectDifficulty("Easy"); threeScene = {projectSpot() { return {x: 300, y: 250}; }}; gameState.selectedBuildSpot = buildSpots[11]; openBuildDrawer()');
  assert.equal(run('document.getElementById("build-drawer").style.left'), '328px');
  assert.equal(run('document.getElementById("build-drawer").style.top'), '140px');
});

test('unaffordable upgrades explain the missing gold and become enabled when funded', () => {
  const run = game();
  run('selectDifficulty("Normal"); gameState.selectedBuildSpot = buildSpots[0]; buildTower("archer"); gameState.selectedTower = towers[0]; gameState.gold = 0; openUpgradeDrawer(towers[0]); upgradeSelectedTower()');
  assert.equal(run('towers[0].level'), 1);
  assert.equal(run('document.getElementById("btn-upgrade-tower").disabled'), true);
  assert.match(run('document.getElementById("upgrade-hint").textContent'), /40 more gold/);
  run('gameState.gold = 40; updateUI()');
  assert.equal(run('document.getElementById("btn-upgrade-tower").disabled'), false);
  run('upgradeSelectedTower()');
  assert.equal(run('towers[0].level'), 2);
  assert.equal(run('gameState.gold'), 0);
});

test('last-wave defeat stays defeat, stops at zero lives, and focuses Play again', () => {
  const run = game();
  run('selectDifficulty("Normal"); gameState.wave = 5; gameState.inWave = true; gameState.lives = 1; enemies = [{path: {length: 100}, distance: 85, speed: 1}, {path: {length: 100}, distance: 85, speed: 1}]; updateGameObjects()');
  assert.equal(run('gameState.lives'), 0);
  assert.equal(run('gameState.isGameOver'), true);
  assert.equal(run('document.getElementById("end-title").innerText'), 'DEFEAT');
  assert.equal(run('document.getElementById("end-stars").className'), 'end-rewards defeat-rewards');
  assert.equal(run('document.activeElement === document.getElementById("btn-play-again")'), true);
  run('triggerGameEnd(true); startNextWave()');
  assert.equal(run('document.getElementById("end-title").innerText'), 'DEFEAT');
  assert.equal(run('gameState.wave'), 5);
});

test('new edit clears redo and wave blocks history', () => {
  const run = game();
  run('gameState.selectedBuildSpot = { id: 1, x: 20, y: 20, tower: null }; buildTower("archer"); undoTowerEdit()');
  assert.equal(run('redoStack.length'), 1);
  run('gameState.selectedBuildSpot = { id: 2, x: 40, y: 20, tower: null }; buildTower("archer")');
  assert.equal(run('redoStack.length'), 0);
  run('gameState.inWave = true; undoTowerEdit()');
  assert.equal(run('towers.length'), 1);
});

test('grid selection matches linear selection and handles ties and boundaries', () => {
  const run = game();
  assert.equal(run('new SpatialHashGrid(100).cellKey(-1, 100)'), '-1,1');
  run('var sampleEnemies = [{id: 3, x: 100, y: 0}, {id: 2, x: 0, y: 100}, {id: 1, x: 900, y: 0}]; var grid = new SpatialHashGrid(100); sampleEnemies.forEach(e => grid.add(e)); var tower = {x: 0, y: 0, range: 150}');
  assert.equal(run('selectNearestEnemy(tower, sampleEnemies).id'),
    run('selectNearestEnemy(tower, grid.nearby(tower.x, tower.y, tower.range)).id'));
  assert.equal(run('selectNearestEnemy(tower, grid.nearby(tower.x, tower.y, tower.range)).id'), 2);
  assert.equal(run('grid.nearby(0, 0, 150).includes(sampleEnemies[2])'), false);
  run('for (let i = 4; i < 104; i++) { const e = { id: i, x: (i * 37) % 600 - 100, y: (i * 53) % 400 - 100 }; sampleEnemies.push(e); grid.add(e); }');
  for (let x = -100; x <= 500; x += 50) {
    assert.equal(run(`selectNearestEnemy({x:${x}, y:50, range:120}, sampleEnemies)?.id`),
      run(`selectNearestEnemy({x:${x}, y:50, range:120}, grid.nearby(${x}, 50, 120))?.id`));
  }
});

test('minimap selection builds and manages the same tower used by the battlefield', () => {
  const run = game();
  run('selectDifficulty("Easy"); selectTowerSpot(3, "minimap"); buildTower("cannon"); selectTowerSpot(3, "minimap")');
  assert.equal(run('gameState.selectedTower === towers[0]'), true);
  assert.equal(run('tacticalMinimap.lastModel.selectedTower === towers[0]'), true);
  assert.equal(run('tacticalMinimap.lastModel.spots === buildSpots'), true);
  assert.equal(run('tacticalMinimap.lastModel.enemies === enemies'), true);
  run('upgradeSelectedTower(); selectTowerSpot(3);');
  assert.equal(run('towers[0].level'), 2);
  assert.equal(run('selectionSource'), 'battlefield');
  run('sellSelectedTower()');
  assert.equal(run('tacticalMinimap.lastModel.spots[2].tower'), null);
});

test('viewport resize preserves enemy progress, paths, towers, and world dimensions', () => {
  const run = game();
  run('selectDifficulty("Easy"); selectTowerSpot(1); buildTower("archer"); var originalPath = paths[0]; enemies = [{path: originalPath, x: 640, y: 100, distance: 100}]; var towerX = towers[0].x; window.innerWidth = 390; window.innerHeight = 844; resizeCanvas()');
  assert.equal(run('enemies[0].path === paths[0]'), true);
  assert.equal(run('enemies[0].distance'), 100);
  assert.equal(run('towers[0].x === towerX'), true);
  assert.equal(run('tacticalMinimap.lastModel.width'), 1280);
  assert.equal(run('tacticalMinimap.lastModel.height'), 1280);
});

test('all four roads have equal travel distances and equally spaced defenses after resizing', () => {
  const run = game();
  run('selectDifficulty("Easy")');
  for (const [width, height] of [[1440, 900], [390, 844], [844, 390]]) {
    run(`window.innerWidth = ${width}; window.innerHeight = ${height}; resizeCanvas()`);
    assert.ok(run('Math.max(...paths.map(path => path.length)) - Math.min(...paths.map(path => path.length))') < 1e-8);
    assert.ok(run('paths.every(path => path.length >= 640)'));
    // Compare the three pad distances on each approach, independent of ordering.
    const distances = JSON.parse(run(`JSON.stringify([0, 3, 6, 9].map(start => buildSpots.slice(start, start + 3)
      .map(spot => Math.hypot(spot.x - dzongCenter.x, spot.y - dzongCenter.y)).sort((a, b) => a - b)))`));
    for (const lane of distances.slice(1)) assert.deepEqual(lane, distances[0]);
  }
});

test('pause freezes spawn progress and speed changes use the same simulation clock', () => {
  const run = game();
  run('selectDifficulty("Easy"); startNextWave(); for(let i=0;i<54;i++) updateGameObjects(); var distanceBeforePause = enemies[0].distance; var spawnBeforePause = waveSpawnState.ticksUntilSpawn; togglePause(); for(let i=0;i<100;i++) updateGameObjects()');
  assert.equal(run('enemies.length'), 1);
  assert.equal(run('enemies[0].distance === distanceBeforePause'), true);
  assert.equal(run('waveSpawnState.ticksUntilSpawn === spawnBeforePause'), true);
  run('togglePause(); toggleSpeed(); for(let i=0;i<27;i++) updateGameObjects()');
  assert.equal(run('enemies.length'), 2);
});

test('60 Hz and 30 Hz rendering advance the same game time', () => {
  function simulate(frames) {
    const run = game();
    run('selectDifficulty("Easy"); startNextWave(); renderGameCanvas = () => {}; renderMinimap = () => {}; lastTime = 0');
    run(`for(let i=1;i<=${frames};i++) gameEngineLoop(i*1000/${frames})`);
    return run('JSON.stringify(enemies.map(enemy => enemy.distance))');
  }
  assert.equal(simulate(60), simulate(30));
});

test('2x-speed projectiles land instead of overshooting indefinitely', () => {
  const run = game();
  run('selectDifficulty("Easy"); gameState.gameSpeed = 2; projectiles = [{x: 0, y: 0, targetX: 8, targetY: 0, speed: 8}]; updateGameObjects()');
  assert.equal(run('projectiles.length'), 0);
});

test('Space starts one wave at a time and respects menus, panels, and focused controls', () => {
  const run = game();
  run(`selectDifficulty('Easy'); var prevented = 0; var space = {key: ' ', code: 'Space', target: {tagName: 'CANVAS'}, preventDefault() { prevented++; }};
    handleCameraKeydown(space); handleCameraKeydown(space)`);
  assert.equal(run('gameState.wave'), 1);
  assert.equal(run('gameState.inWave'), true);
  run('clearWaveSpawning(); enemies = []; updateGameObjects()');
  assert.equal(run('gameState.inWave'), false);
  run('handleCameraKeydown({...space, repeat: true})');
  assert.equal(run('gameState.wave'), 1);
  for (const setup of [
    'document.openPanel = {}',
    'space.target = {tagName: "BUTTON", closest() { return this; }}',
    'space.target = {tagName: "INPUT"}',
    'space.target = {isContentEditable: true}',
    'space.ctrlKey = true',
    'space.altKey = true',
    'space.metaKey = true',
    'document.getElementById("screen-gameplay").classList.add("hidden")',
  ]) {
    run(setup);
    run('handleCameraKeydown(space)');
    assert.equal(run('gameState.wave'), 1);
    run('document.openPanel = null; space.target = {tagName: "CANVAS"}; space.ctrlKey = space.altKey = space.metaKey = false; document.getElementById("screen-gameplay").classList.remove("hidden")');
  }
  run('handleCameraKeydown(space)');
  assert.equal(run('gameState.wave'), 2);
  run('triggerGameEnd(false); handleCameraKeydown(space)');
  assert.equal(run('gameState.wave'), 2);
});
