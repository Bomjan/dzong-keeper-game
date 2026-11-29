// ==========================================
// DZONG KEEPER - RENDERER & INPUT
// ==========================================

// Screen Management
function showScreen(screenId) {
  document.getElementById('screen-main-menu').classList.add('hidden');
  document.getElementById('screen-mode-select').classList.add('hidden');
  document.getElementById('screen-gameplay').classList.add('hidden');

  document.getElementById(screenId).classList.remove('hidden');

  if (screenId === 'screen-gameplay') {
    initCanvas();
  } else {
    stopPolling();
    if (networkReady && !currentSnapshot?.game.state.finished) sendCommand('pause', { paused: true });
    if (gameLoopId) {
      cancelAnimationFrame(gameLoopId);
      gameLoopId = null;
    }
  }
}

function openModal(modalId) {
  document.getElementById(modalId).classList.remove('hidden');
}

function closeModal(modalId) {
  document.getElementById(modalId).classList.add('hidden');
}

function exitGame() {
  alert('Thank you for playing The Last Dzong Keeper!');
}

// Last server snapshot and local view selections
let canvas, ctx;
let gameLoopId = null;
let pollTimer = null;
let pollBusy = false;
let networkReady = false;
let starting = false;
let currentSnapshot = null;
let endedRun = null;
let towerCatalog = [];
let fieldSignature = null;
let noticeUntil = 0;
let threeScene = null;
let threeScenePromise = null;
let canvasListenersAdded = false;

let gameState = {
  difficulty: 'Normal',
  lives: 5,
  gold: 150,
  wave: 0,
  maxWave: 5,
  isPaused: false,
  gameSpeed: 1,
  selectedBuildSpot: null,
  selectedTower: null,
  inWave: false,
  nextWavePaths: [],
};

// Build Spots along 4 paths targeting central base
let buildSpots = [];
let towers = [];
let enemies = [];
let projectiles = [];
let warriorUnits = [];
function updateHistoryButtons() {
  document.getElementById('btn-undo').disabled = !networkReady || !currentSnapshot?.game.canUndo;
  document.getElementById('btn-redo').disabled = !networkReady || !currentSnapshot?.game.canRedo;
}

function showNetworkError(error) {
  networkReady = false;
  noticeUntil = Date.now() + 4000;
  document.getElementById('scene-status').textContent = `${error.message}. Refreshing game state…`;
  updateUI();
  updateHistoryButtons();
}

async function sendCommand(action, values = {}) {
  if (!networkReady || starting) return;
  try { return await DefenseApi.command(action, values); }
  catch (error) { showNetworkError(error); }
}

// Reuse visual objects by stable server IDs so Three.js meshes survive snapshot updates.
function syncVisuals(previous, items, interpolate = false) {
  const byId = new Map(previous.map(item => [item.id, item]));
  return items.map(item => {
    const visual = byId.get(item.id);
    const from = visual ? { x: visual.x, y: visual.y } : item;
    const next = Object.assign(visual || {}, item);
    if (interpolate) Object.assign(next, {
      fromX: from.x, fromY: from.y, toX: item.x, toY: item.y, receivedAt: Date.now(),
      x: from.x, y: from.y,
    });
    return next;
  });
}

function applySnapshot(snapshot) {
  const view = snapshot.game;
  const state = view.state;
  if (currentSnapshot?.runId !== snapshot.runId) {
    towers = []; enemies = []; projectiles = []; warriorUnits = [];
    closeBuildDrawer(); closeUpgradeDrawer(); closeModal('modal-game-end'); endedRun = null;
  }
  currentSnapshot = snapshot;
  networkReady = true;
  Object.assign(gameState, {
    difficulty: view.difficulty, gold: state.gold, lives: state.lives, wave: state.wave,
    maxWave: view.maxWave, isPaused: state.paused, gameSpeed: snapshot.speed,
    inWave: state.waveActive, nextWavePaths: view.nextWavePaths,
  });
  towerCatalog = view.towerTypes;
  const signature = JSON.stringify([view.worldWidth, view.worldHeight, view.paths, view.spots]);
  if (signature !== fieldSignature) {
    paths = view.paths.map(path => ({ ...path, start: path.samples[0], end: path.samples.at(-1) }));
    buildSpots = view.spots.map(spot => ({ ...spot, tower: null }));
    fieldSignature = signature;
    dzongCenter = { x: view.worldWidth / 2, y: view.worldHeight / 2 };
    resizeCanvas();
  }
  towers = syncVisuals(towers, view.towers);
  enemies = syncVisuals(enemies, view.enemies, true);
  projectiles = syncVisuals(projectiles, view.projectiles, true);
  warriorUnits = syncVisuals(warriorUnits, view.warriors);
  for (const spot of buildSpots) spot.tower = towers.find(tower => tower.spotId === spot.id) || null;
  if (gameState.selectedTower) {
    gameState.selectedTower = towers.find(tower => tower.id === gameState.selectedTower.id) || null;
    if (gameState.selectedTower) openUpgradeDrawer(gameState.selectedTower);
    else closeUpgradeDrawer();
  }
  if (state.waveActive || state.finished) { closeBuildDrawer(); closeUpgradeDrawer(); }
  if (Date.now() >= noticeUntil) document.getElementById('scene-status').textContent = state.finished ? 'Battle complete.' : state.paused
    ? 'Paused. Select Resume to continue.' : 'Select a stone build pad to place a tower. Defend the Dzong at the center.';
  document.getElementById('btn-pause').innerHTML = state.paused
    ? '<i class="fa-solid fa-play"></i>' : '<i class="fa-solid fa-pause"></i>';
  document.getElementById('btn-speed').classList.toggle('text-yellow-400', snapshot.speed === 2);
  updateUI(); updateHistoryButtons();
  document.getElementById('leaderboard').textContent = view.leaderboard.length
    ? view.leaderboard.map((result, i) => `${i + 1}. ${result.score} points · ${result.victory ? 'Victory' : 'Defeat'}`).join(' | ')
    : 'Complete a battle to record a score.';
  if (state.finished && endedRun !== snapshot.runId) {
    endedRun = snapshot.runId;
    triggerGameEnd(state.result.victory);
  }
}

DefenseApi.onState(applySnapshot);

function startPolling() {
  stopPolling();
  pollTimer = setInterval(async () => {
    if (pollBusy || starting) return;
    pollBusy = true;
    try { await DefenseApi.load(); } catch (error) { showNetworkError(error); }
    finally { pollBusy = false; }
  }, 100);
}

// Path setup: 4 paths coming from Top, Bottom, Left, Right into central Dzong (CenterX, CenterY)
let dzongCenter = { x: 0, y: 0 };
let paths = []; // 4 path array definitions

const TOWER_TYPES = {
  archer: { name: 'ARCHER TOWER' }, cannon: { name: 'CANNON TOWER' },
  mage: { name: 'WIZARD TOWER' }, guard: { name: 'GUARD TOWER' },
};

const ASSET_SOURCES = {
  main: 'assets/Main.png',
  archer: 'assets/Archer.png',
  cannon: 'assets/Cannon.png',
  wizard: 'assets/Wizard.png',
  guard: 'assets/Guard.png',
  enemy: 'assets/Enemy.png',
  warrior: 'assets/Warrior.png',
  drum: 'assets/Drum.jpg',
  thangka: 'assets/Thangka.jpg',
  lamb: 'assets/Lamb.jpg',
  wheel: 'assets/Wheel.jpg',
  cymbal: 'assets/Cymbal.jpg',
};

const assetImages = {};

function loadAssets() {
  for (const [key, src] of Object.entries(ASSET_SOURCES)) {
    const img = new Image();
    img.src = src;
    assetImages[key] = img;
  }
}

function getAsset(key) {
  const img = assetImages[key];
  return img && img.complete && img.naturalWidth > 0 ? img : null;
}

function drawImageCentered(img, x, y, maxWidth, maxHeight) {
  const scale = Math.min(maxWidth / img.naturalWidth, maxHeight / img.naturalHeight);
  const width = img.naturalWidth * scale;
  const height = img.naturalHeight * scale;
  ctx.drawImage(img, x - width / 2, y - height / 2, width, height);
}

function drawImageBottom(img, x, bottomY, maxWidth, maxHeight) {
  const scale = Math.min(maxWidth / img.naturalWidth, maxHeight / img.naturalHeight);
  const width = img.naturalWidth * scale;
  const height = img.naturalHeight * scale;
  ctx.drawImage(img, x - width / 2, bottomY - height, width, height);
}

function drawLevelBadge(x, y, level) {
  ctx.fillStyle = '#D8982D';
  ctx.beginPath();
  ctx.arc(x, y, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#000000';
  ctx.font = 'bold 9px Inter';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(level, x, y);
}

loadAssets();

async function selectDifficulty(diff) {
  if (starting) return;
  starting = true;
  networkReady = false;
  showScreen('screen-gameplay');
  document.getElementById('scene-status').textContent = 'Connecting to the game…';
  try {
    if (location.hostname.endsWith('github.io')) throw new Error('Open the Spring Boot app to play');
    await DefenseApi.load();
    await DefenseApi.command('reset', { difficulty: diff });
  } catch (error) { showNetworkError(error); }
  finally { starting = false; if (!location.hostname.endsWith('github.io')) startPolling(); }
}

function initCanvas() {
  canvas = document.getElementById('gameCanvas');
  ctx = canvas.getContext('2d');

  resizeCanvas();
  if (!canvasListenersAdded) {
    window.addEventListener('resize', resizeCanvas);
    canvas.addEventListener('click', handleCanvasClick);
    canvasListenersAdded = true;
  }

  if (!threeScenePromise) {
    threeScenePromise = import('./three-scene.mjs').then(({ DzongScene }) => {
      const scene = new DzongScene(canvas);
      scene.resize(window.innerWidth, window.innerHeight, paths, buildSpots, canvas.width, canvas.height);
      threeScene = scene;
      canvas.style.opacity = '0';
      document.getElementById('scene-status').textContent =
        'Select a stone build pad to place a tower. Defend the Dzong at the center.';
    }).catch(() => {
      document.getElementById('scene-status').textContent =
        '3D view unavailable. The 2D battlefield is still playable.';
    });
  }
  if (!gameLoopId) {
    gameLoopId = requestAnimationFrame(gameEngineLoop);
  }
}

function resizeCanvas() {
  if (!canvas) return;
  const view = currentSnapshot?.game;
  canvas.width = view?.worldWidth || 1200;
  canvas.height = view?.worldHeight || 800;
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  if (threeScene) threeScene.resize(window.innerWidth, window.innerHeight, paths, buildSpots, canvas.width, canvas.height);
}

// Give each straight path a gentle S-curve and sample it for enemy movement.

function traceCurvedPath(path) {
  ctx.beginPath();
  path.samples.forEach((point, i) => i === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y));
}

function drawWavePathIndicators() {
  if (gameState.inWave || gameState.wave >= gameState.maxWave) return;

  const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 250);

  for (const pathName of gameState.nextWavePaths) {
    const path = paths.find((p) => p.name === pathName);
    if (!path || !path.samples) continue;

    const index = Math.min(10, path.samples.length - 1);
    const point = path.samples[index];
    const ahead = path.samples[Math.min(index + 3, path.samples.length - 1)];
    const angle = Math.atan2(ahead.y - point.y, ahead.x - point.x);

    ctx.save();
    ctx.translate(point.x, point.y);
    ctx.rotate(angle);
    ctx.globalAlpha = 0.35 + 0.65 * pulse;
    ctx.strokeStyle = '#FB923C';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = '#F97316';
    ctx.shadowBlur = 18;

    for (let i = 0; i < 2; i++) {
      const offset = i * 16;
      ctx.beginPath();
      ctx.moveTo(offset - 10, -12);
      ctx.lineTo(offset + 6, 0);
      ctx.lineTo(offset - 10, 12);
      ctx.stroke();
    }
    ctx.restore();

    const nx = -Math.sin(angle);
    const ny = Math.cos(angle);
    ctx.save();
    ctx.globalAlpha = 0.45 + 0.55 * pulse;
    ctx.fillStyle = '#FDBA74';
    ctx.font = 'bold 12px Inter';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = '#000000';
    ctx.shadowBlur = 4;
    ctx.fillText('INCOMING', point.x + nx * 36, point.y + ny * 36);
    ctx.restore();
  }
}

function restartCurrentGame() {
  closeModal('modal-game-end');
  selectDifficulty(gameState.difficulty);
}

function returnToLevelSelect() {
  closeModal('modal-game-end');
  showScreen('screen-mode-select');
}

function updateUI() {
  document.getElementById('ui-lives').innerText = gameState.lives;
  document.getElementById('ui-gold').innerText = gameState.gold;
  document.getElementById('ui-wave-current').innerText = gameState.wave;
  document.getElementById('ui-wave-max').innerText = gameState.maxWave;
  updateBuildAffordability();
  updateStartBattleButton();
}

function updateStartBattleButton() {
  const btn = document.getElementById('btn-start-battle');
  if (!btn) return;
  btn.disabled = !networkReady || starting || gameState.isPaused;
  const shouldHide = gameState.inWave || gameState.wave >= gameState.maxWave || currentSnapshot?.game.state.finished;
  btn.style.display = shouldHide ? 'none' : 'flex';
}

function updateBuildAffordability() {
  document.querySelectorAll('#build-drawer .build-option').forEach((btn) => {
    const config = towerCatalog.find(item => item.type === btn.dataset.type);
    const affordable = networkReady && !gameState.inWave && !currentSnapshot?.game.state.finished && config && gameState.gold >= config.cost;
    btn.classList.toggle('opacity-40', !affordable);
    btn.disabled = !affordable;
    const price = btn.querySelector('[data-price]');
    if (price && config) price.textContent = config.cost;
  });
}

// CANVAS CLICK HANDLER
function handleCanvasClick(e) {
  if (!networkReady || starting || gameState.inWave || currentSnapshot?.game.state.finished) return;
  const rect = canvas.getBoundingClientRect();
  const clickX = (e.clientX - rect.left) * canvas.width / rect.width;
  const clickY = (e.clientY - rect.top) * canvas.height / rect.height;
  const selectedSpotId = threeScene?.pickSpot(e.clientX, e.clientY);

  // Check if clicked on build spots
  let foundSpot = false;
  for (let spot of buildSpots) {
    const dist = Math.hypot(spot.x - clickX, spot.y - clickY);
    if (threeScene ? spot.id === selectedSpotId : dist <= 25) {
      foundSpot = true;
      if (!spot.tower) {
        // Empty spot -> open Build Drawer
        gameState.selectedBuildSpot = spot;
        gameState.selectedTower = null;
        openBuildDrawer();
        closeUpgradeDrawer();
      } else {
        // Built tower spot -> open Upgrade Drawer
        gameState.selectedTower = spot.tower;
        gameState.selectedBuildSpot = null;
        openUpgradeDrawer(spot.tower);
        closeBuildDrawer();
      }
      break;
    }
  }

  if (!foundSpot) {
    closeBuildDrawer();
    closeUpgradeDrawer();
  }
}

// TOWER BUILD & UPGRADE HANDLERS
function openBuildDrawer() {
  document.getElementById('build-drawer').classList.remove('hidden');
  updateBuildAffordability();
}

function closeBuildDrawer() {
  document.getElementById('build-drawer').classList.add('hidden');
  gameState.selectedBuildSpot = null;
}

async function buildTower(type) {
  const spot = gameState.selectedBuildSpot;
  if (!spot) return;
  await sendCommand('build', { spotId: spot.id, type });
  closeBuildDrawer();
}

function openUpgradeDrawer(tower) {
  document.getElementById('tower-upgrade-drawer').classList.remove('hidden');
  document.getElementById('upgrade-tower-name').innerText = TOWER_TYPES[tower.type].name;
  document.getElementById('upgrade-tower-level').innerText = `Level ${tower.level}`;
  document.getElementById('upgrade-cost').innerText = tower.canUpgrade ? tower.upgradeCost : 'Unavailable';
  document.getElementById('sell-value').innerText = tower.refund;
  document.getElementById('btn-upgrade').disabled = !networkReady || !tower.canUpgrade;
}

function closeUpgradeDrawer() {
  document.getElementById('tower-upgrade-drawer').classList.add('hidden');
  gameState.selectedTower = null;
}

async function upgradeSelectedTower() {
  if (gameState.selectedTower) await sendCommand('upgrade', { towerId: gameState.selectedTower.id });
}

async function sellSelectedTower() {
  if (gameState.selectedTower) await sendCommand('sell', { towerId: gameState.selectedTower.id });
  closeUpgradeDrawer();
}

function undoTowerEdit() { return sendCommand('undo'); }

function redoTowerEdit() { return sendCommand('redo'); }

// Polling lifecycle
function stopPolling() {
  if (pollTimer !== null) { clearInterval(pollTimer); pollTimer = null; }
}

function startNextWave() { return sendCommand('wave'); }

function togglePause() { return sendCommand('pause', { paused: !gameState.isPaused }); }

function toggleSpeed() { return sendCommand('speed', { speed: gameState.gameSpeed === 1 ? 2 : 1 }); }

// ==========================================
// MAIN GAME LOOP & RENDERING
// ==========================================

function gameEngineLoop(timestamp) {
  // Interpolate only received visual positions; never predict movement, hits or rewards.
  for (const visual of [...enemies, ...projectiles]) {
    const fraction = Math.min(1, Math.max(0, (Date.now() - visual.receivedAt) / 100));
    visual.x = visual.fromX + (visual.toX - visual.fromX) * fraction;
    visual.y = visual.fromY + (visual.toY - visual.fromY) * fraction;
  }
  renderGameCanvas();
  gameLoopId = requestAnimationFrame(gameEngineLoop);
}

function triggerGameEnd(isVictory) {
  openModal('modal-game-end');

  const title = document.getElementById('end-title');
  const subtitle = document.getElementById('end-subtitle');
  const starsDiv = document.getElementById('end-stars');
  document.getElementById('end-score').textContent = `Score: ${currentSnapshot.game.state.result.score}`;

  if (isVictory) {
    title.innerText = 'VICTORY!';
    title.className = 'font-cinzel text-4xl font-black text-gold-gradient mb-2';
    subtitle.innerText = 'You successfully defended the Dzong fortress!';

    let starsCount = gameState.lives >= 5 ? 3 : gameState.lives >= 3 ? 2 : 1;
    starsDiv.innerHTML = Array(3)
      .fill(0)
      .map((_, i) => `<i class="fa-solid fa-star ${i < starsCount ? 'text-[#E5B150]' : 'text-gray-600'}"></i>`)
      .join('');
  } else {
    title.innerText = 'DEFEAT';
    title.className = 'font-cinzel text-4xl font-black text-red-500 mb-2';
    subtitle.innerText = 'The Dzong fortress has fallen to the slimes!';

    const defeatAssets = ['drum', 'thangka', 'lamb', 'wheel', 'cymbal'];
    starsDiv.innerHTML = `
      <div class="flex flex-col items-center gap-6 text-5xl mb-12">
        ${defeatAssets.map((key) => {
          const img = getAsset(key);
          return `
            <div class="relative w-32 h-32">
              ${img ? `<img src="${img.src}" class="w-full h-full object-cover rounded-xl opacity-60" alt="${key}">` : `<i class="fa-regular fa-image text-gray-600 text-5xl"></i>`}
              <i class="fa-solid fa-xmark absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-red-500 text-6xl drop-shadow-[0_4px_8px_rgba(0,0,0,0.9)]"></i>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }
}

// ==========================================
// CANVAS RENDERING METHODS
// ==========================================
function renderGameCanvas() {
  if (threeScene) {
    threeScene.render(buildSpots, towers, enemies, projectiles, warriorUnits,
      gameState.selectedBuildSpot, gameState.selectedTower);
    return;
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Background Field
  ctx.fillStyle = '#1A291A';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Render 4 Dirt Paths leading to Dzong
  ctx.strokeStyle = '#4A3B32';
  ctx.lineWidth = 45;
  ctx.lineCap = 'round';

  for (let p of paths) {
    traceCurvedPath(p);
    ctx.stroke();
  }

  // Render Path Borders/Highlights
  ctx.strokeStyle = '#2E221B';
  ctx.lineWidth = 49;
  for (let p of paths) {
    traceCurvedPath(p);
    ctx.stroke();
  }
  ctx.strokeStyle = '#4A3B32';
  ctx.lineWidth = 41;
  for (let p of paths) {
    traceCurvedPath(p);
    ctx.stroke();
  }

  // Show which 2 paths the next wave will use before battle starts
  drawWavePathIndicators();

  // Draw Central Base (THE DZONG FORTRESS)
  drawDzongFortress(dzongCenter.x, dzongCenter.y);

  // Draw 12 Build Spots
  for (let spot of buildSpots) {
    if (!spot.tower) {
      ctx.beginPath();
      ctx.arc(spot.x, spot.y, 20, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Center '+' Icon
      ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
      ctx.font = '16px Inter';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('+', spot.x, spot.y);
    } else {
      // Draw Placed Tower
      drawTowerAsset(spot.tower);
    }
  }

  // Draw Warrior Units (Deployed from Guard Towers)
  for (let w of warriorUnits) {
    drawMaroonWarrior(w.x, w.y);
  }

  // Draw Enemies (Molten Red Slimes)
  for (let e of enemies) {
    drawRedSlimeEnemy(e);
  }

  // Draw Projectiles
  for (let p of projectiles) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.type === 'cannon' ? 6 : 4, 0, Math.PI * 2);
    ctx.fillStyle = p.type === 'mage' ? '#C084FC' : p.type === 'cannon' ? '#111827' : '#F59E0B';
    ctx.fill();
  }

  // Highlight selected tower range
  if (gameState.selectedTower) {
    ctx.beginPath();
    ctx.arc(gameState.selectedTower.x, gameState.selectedTower.y, gameState.selectedTower.range, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(216, 152, 45, 0.15)';
    ctx.fill();
    ctx.strokeStyle = '#D8982D';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

// DRAWING DETAILED BHUTANESE ARCHITECTURE ASSETS

// 1. Central Dzong Fortress Base Asset
function drawDzongFortress(x, y) {
  const img = getAsset('main');
  if (img) {
    ctx.beginPath();
    ctx.ellipse(x, y + 46, 74, 18, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fill();
    drawImageBottom(img, x, y + 62, 172, 128);
    return;
  }

  ctx.save();
  ctx.translate(x, y);

  // Main Base Shadow
  ctx.beginPath();
  ctx.arc(0, 0, 55, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.fill();

  // Outer Walls (White/Gold Dzong Wall Layer)
  ctx.fillStyle = '#E5E0D8';
  ctx.fillRect(-45, -45, 90, 90);

  // Maroon Top Trim
  ctx.fillStyle = '#5B1412';
  ctx.fillRect(-45, -45, 90, 14);
  ctx.fillRect(-45, 31, 90, 14);

  // Golden Roof Tier 1
  ctx.fillStyle = '#D8982D';
  ctx.beginPath();
  ctx.moveTo(-50, -45);
  ctx.lineTo(50, -45);
  ctx.lineTo(35, -58);
  ctx.lineTo(-35, -58);
  ctx.closePath();
  ctx.fill();

  // Golden Roof Tier 2
  ctx.beginPath();
  ctx.moveTo(-30, -58);
  ctx.lineTo(30, -58);
  ctx.lineTo(20, -70);
  ctx.lineTo(-20, -70);
  ctx.closePath();
  ctx.fill();

  // Top Spire
  ctx.beginPath();
  ctx.arc(0, -73, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#FFF2A1';
  ctx.fill();

  // Center Banner Label
  ctx.fillStyle = '#3D1F0D';
  ctx.fillRect(-28, -10, 56, 20);
  ctx.strokeStyle = '#D8982D';
  ctx.lineWidth = 1;
  ctx.strokeRect(-28, -10, 56, 20);

  ctx.fillStyle = '#FFF2A1';
  ctx.font = 'bold 9px Cinzel';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('DZONG', 0, 0);

  ctx.restore();
}

// 2. Tower Assets Rendering
function drawTowerAsset(tower) {
  const img = getAsset(tower.type === 'mage' ? 'wizard' : tower.type);
  if (img) {
    ctx.beginPath();
    ctx.ellipse(tower.x, tower.y + 18, 20, 7, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.fill();
    drawImageBottom(img, tower.x, tower.y + 20, 66, 82);
    drawLevelBadge(tower.x + 22, tower.y - 22, tower.level);
    return;
  }

  ctx.save();
  ctx.translate(tower.x, tower.y);

  // Base Shadow
  ctx.beginPath();
  ctx.arc(0, 8, 18, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fill();

  if (tower.type === 'archer') {
    // Archer Watchtower with Prayer Flags
    ctx.fillStyle = '#D1C7BD';
    ctx.fillRect(-12, -15, 24, 30);
    ctx.fillStyle = '#6B1D1A';
    ctx.fillRect(-12, -15, 24, 6);

    // Roof
    ctx.fillStyle = '#B47B2B';
    ctx.beginPath();
    ctx.moveTo(-16, -15);
    ctx.lineTo(16, -15);
    ctx.lineTo(0, -28);
    ctx.closePath();
    ctx.fill();

    // Icon
    ctx.fillStyle = '#10B981';
    ctx.beginPath();
    ctx.arc(0, 0, 8, 0, Math.PI * 2);
    ctx.fill();
  } else if (tower.type === 'cannon') {
    // Cannon Tower
    ctx.fillStyle = '#78350F';
    ctx.fillRect(-14, -14, 28, 28);
    ctx.fillStyle = '#451A03';
    ctx.fillRect(-14, -14, 28, 6);

    // Barrel
    ctx.fillStyle = '#1F2937';
    ctx.fillRect(-3, -22, 6, 14);

    // Icon
    ctx.fillStyle = '#EF4444';
    ctx.beginPath();
    ctx.arc(0, 2, 7, 0, Math.PI * 2);
    ctx.fill();
  } else if (tower.type === 'mage') {
    // Wizard Pagoda
    ctx.fillStyle = '#E5E7EB';
    ctx.fillRect(-10, -18, 20, 32);
    ctx.fillStyle = '#4C1D95';
    ctx.fillRect(-10, -18, 20, 6);

    // Purple Fireball
    ctx.beginPath();
    ctx.arc(0, -24, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#A855F7';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-2, -26, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#E9D5FF';
    ctx.fill();
  } else if (tower.type === 'guard') {
    // Guard Tower Fortress
    ctx.fillStyle = '#9CA3AF';
    ctx.fillRect(-14, -14, 28, 28);
    ctx.fillStyle = '#7F1D1D';
    ctx.fillRect(-14, -14, 28, 6);

    // Shield Icon
    ctx.fillStyle = '#3B82F6';
    ctx.beginPath();
    ctx.arc(0, 0, 8, 0, Math.PI * 2);
    ctx.fill();
  }

  // Tower Level Badge
  ctx.fillStyle = '#D8982D';
  ctx.beginPath();
  ctx.arc(10, -12, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#000000';
  ctx.font = 'bold 9px Inter';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(tower.level, 10, -12);

  ctx.restore();
}

// 3. Enemy Asset
function drawRedSlimeEnemy(e) {
  const img = getAsset('enemy');
  if (img) {
    drawImageCentered(img, e.x, e.y, 46, 46);
  } else {
    ctx.save();
    ctx.translate(e.x, e.y);

    // Slime Body Glow
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.fillStyle = '#DC2626';
    ctx.fill();

    // Slime Core
    ctx.beginPath();
    ctx.arc(-2, -2, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#F87171';
    ctx.fill();

    // Glowing Eyes
    ctx.fillStyle = '#FEF08A';
    ctx.fillRect(-5, -3, 3, 3);
    ctx.fillRect(2, -3, 3, 3);

    ctx.restore();
  }

  // Health Bar
  const hpPercent = Math.max(0, e.hp / e.maxHp);
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(e.x - 12, e.y - 28, 24, 4);
  ctx.fillStyle = hpPercent > 0.4 ? '#22C55E' : '#EF4444';
  ctx.fillRect(e.x - 12, e.y - 28, 24 * hpPercent, 4);
}

// 4. Maroon Warrior Asset (Guard Tower Unit)
function drawMaroonWarrior(x, y) {
  const img = getAsset('warrior');
  if (img) {
    drawImageCentered(img, x, y, 42, 48);
    return;
  }

  ctx.save();
  ctx.translate(x, y);

  // Warrior Body
  ctx.fillStyle = '#5B1412'; // Maroon Robes
  ctx.beginPath();
  ctx.arc(0, 0, 8, 0, Math.PI * 2);
  ctx.fill();

  // Head
  ctx.fillStyle = '#FDE047';
  ctx.beginPath();
  ctx.arc(0, -6, 4, 0, Math.PI * 2);
  ctx.fill();

  // Sword Arc
  ctx.strokeStyle = '#E5E7EB';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(4, -2, 7, -Math.PI / 4, Math.PI / 4);
  ctx.stroke();

  ctx.restore();
}
