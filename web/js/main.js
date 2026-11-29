// ==========================================
// DZONG KEEPER - GAME ENGINE
// ==========================================

// Screen Management
const modalReturnFocus = new Map();

function uiIcon(name, extraClass = '') {
  return `<svg class="icon ${extraClass}" aria-hidden="true"><use href="#icon-${name}"/></svg>`;
}

function showScreen(screenId) {
  document.getElementById('screen-main-menu').classList.add('hidden');
  document.getElementById('screen-mode-select').classList.add('hidden');
  document.getElementById('screen-gameplay').classList.add('hidden');

  document.getElementById(screenId).classList.remove('hidden');

  if (screenId === 'screen-gameplay') {
    initCanvas();
  } else {
    clearWaveSpawning();
    if (gameLoopId) {
      cancelAnimationFrame(gameLoopId);
      gameLoopId = null;
    }
  }
  syncCameraInteraction();
}

function openModal(modalId) {
  const modal = document.getElementById(modalId);
  modalReturnFocus.set(modalId, document.activeElement);
  modal.classList.remove('hidden');
  modal.querySelector?.('button, input')?.focus();
  syncCameraInteraction();
}

function closeModal(modalId) {
  document.getElementById(modalId).classList.add('hidden');
  modalReturnFocus.get(modalId)?.focus();
  modalReturnFocus.delete(modalId);
  syncCameraInteraction();
}

function exitGame() {
  alert('Thank you for playing The Last Dzong Keeper!');
}

// Keep keyboard navigation within an open dialog, including from the main menu.
document.addEventListener?.('keydown', event => {
  const modal = document.querySelector('.modal-overlay:not(.hidden)');
  if (!modal) return;
  if (event.key === 'Escape' && modal.id !== 'modal-game-end') {
    event.preventDefault();
    closeModal(modal.id);
  } else if (event.key === 'Tab') {
    const controls = [...modal.querySelectorAll('button:not(:disabled), input:not(:disabled), a[href]')];
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
});

// GAME STATE & ENGINE CONSTANTS
let canvas, ctx;
let gameLoopId = null;
let waveSpawnState = null;
let threeScene = null;
let threeScenePromise = null;
let canvasListenersAdded = false;
const FIELD_WIDTH = 1280;
// Keep all four approaches equally long in world space, in every renderer.
const FIELD_HEIGHT = FIELD_WIDTH;
let tacticalMinimap = null;
let selectionSource = 'battlefield';

function battlefieldTransform() {
  const scale = Math.min(canvas.width / FIELD_WIDTH, canvas.height / FIELD_HEIGHT);
  return {scale, x: (canvas.width - FIELD_WIDTH * scale) / 2, y: (canvas.height - FIELD_HEIGHT * scale) / 2};
}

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
  waveSpawning: false,
  isGameOver: false,
  nextWavePaths: [],
};

// Build Spots along 4 paths targeting central base
let buildSpots = [];
let towers = [];
let enemies = [];
let projectiles = [];
let warriorUnits = [];
let undoStack = [];
let redoStack = [];
let nextTowerId = 1;

// A cell is near the attack range of one tower, limiting distance checks.
class SpatialHashGrid {
  constructor(cellSize) {
    this.cellSize = cellSize;
    this.cells = new Map();
  }

  cellKey(x, y) {
    return `${Math.floor(x / this.cellSize)},${Math.floor(y / this.cellSize)}`;
  }

  add(enemy) {
    const key = this.cellKey(enemy.x, enemy.y);
    if (!this.cells.has(key)) this.cells.set(key, []);
    this.cells.get(key).push(enemy);
  }

  nearby(x, y, range) {
    const candidates = [];
    for (let cellX = Math.floor((x - range) / this.cellSize); cellX <= Math.floor((x + range) / this.cellSize); cellX++) {
      for (let cellY = Math.floor((y - range) / this.cellSize); cellY <= Math.floor((y + range) / this.cellSize); cellY++) {
        const cell = this.cells.get(`${cellX},${cellY}`);
        if (cell) candidates.push(...cell);
      }
    }
    return candidates;
  }
}

function selectNearestEnemy(tower, candidates) {
  let target = null;
  let nearestDistance = tower.range;
  for (const enemy of candidates) {
    const distance = Math.hypot(enemy.x - tower.x, enemy.y - tower.y);
    if (distance < nearestDistance ||
        (distance === nearestDistance && target && enemy.id < target.id)) {
      nearestDistance = distance;
      target = enemy;
    }
  }
  return target;
}

function updateHistoryButtons() {
  document.getElementById('btn-undo').disabled = gameState.inWave || gameState.isGameOver || undoStack.length === 0;
  document.getElementById('btn-redo').disabled = gameState.inWave || gameState.isGameOver || redoStack.length === 0;
}

function recordTowerEdit(edit) {
  if (!gameState.inWave) {
    undoStack.push(edit);
    redoStack = [];
    updateHistoryButtons();
  }
}

// Path setup: 4 paths coming from Top, Bottom, Left, Right into central Dzong (CenterX, CenterY)
let dzongCenter = { x: 0, y: 0 };
let paths = []; // 4 path array definitions

const DIFFICULTY_SETTINGS = {
  Easy: { startingGold: 250, enemyMultiplier: 1.15 },
  Normal: { startingGold: 150, enemyMultiplier: 1.5 },
  Hard: { startingGold: 100, enemyMultiplier: 2.0 },
};

const TOWER_TYPES = {
  archer: { name: 'Archer tower', cost: 50, range: 130, fireRate: 45, damage: 20, color: '#10B981' },
  cannon: { name: 'Cannon tower', cost: 100, range: 110, fireRate: 90, damage: 45, color: '#EF4444' },
  mage: { name: 'Wizard tower', cost: 150, range: 140, fireRate: 60, damage: 30, color: '#A855F7' },
  guard: { name: 'Guard tower', cost: 75, range: 120, fireRate: 120, damage: 15, color: '#3B82F6' },
};

const ASSET_SOURCES = {
  main: 'assets/Main.png',
  archer: 'assets/Archer.png',
  cannon: 'assets/Cannon.png',
  wizard: 'assets/Wizard.png',
  guard: 'assets/Guard.png',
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

function selectDifficulty(diff) {
  gameState.difficulty = diff;
  showScreen('screen-gameplay');
}

function initCanvas() {
  canvas = document.getElementById('gameCanvas');
  ctx = canvas.getContext('2d');
  if (!tacticalMinimap) {
    tacticalMinimap = new TacticalMinimap(document.getElementById('battle-minimap'),
      (id) => selectTowerSpot(id, 'minimap'), () => {
        if (tacticalMinimap.body.hidden && selectionSource === 'minimap') {
          closeBuildDrawer();
          closeUpgradeDrawer();
        }
        positionOpenTowerPanel();
      });
  }

  resizeCanvas();
  if (!canvasListenersAdded) {
    window.addEventListener('resize', resizeCanvas);
    canvas.addEventListener('click', handleCanvasClick);
    window.addEventListener('keydown', handleCameraKeydown);
    canvasListenersAdded = true;
  }

  resetGame();
  if (!threeScenePromise) {
    threeScenePromise = import('./three-scene.mjs').then(({ DzongScene }) => {
      const scene = new DzongScene(canvas, () => {
        positionOpenTowerPanel();
        updateCameraDirection();
      });
      scene.resize(FIELD_WIDTH, FIELD_HEIGHT, paths, buildSpots, canvas.width, canvas.height);
      threeScene = scene;
      canvas.style.opacity = '0';
      document.getElementById('camera-controls').classList.remove('hidden');
      syncCameraInteraction();
      updateCameraDirection();
      positionOpenTowerPanel();
      document.getElementById('scene-status').textContent =
        'Drag to rotate · Scroll or pinch to zoom · N: North road';
    }).catch(() => {
      document.getElementById('scene-status').textContent =
        '3D view unavailable. The 2D battlefield is still playable.';
    });
  }
  if (!gameLoopId) {
    lastTime = performance.now();
    gameLoopId = requestAnimationFrame(gameEngineLoop);
  }
}

function resizeCanvas() {
  if (!canvas) return;
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;

  dzongCenter = { x: FIELD_WIDTH / 2, y: FIELD_HEIGHT / 2 };

  // The simulation uses a fixed playfield; resizing only changes its presentation.
  const oldPaths = paths;
  paths = [
    { name: 'Top', start: { x: dzongCenter.x, y: 0 }, end: dzongCenter },
    { name: 'Bottom', start: { x: dzongCenter.x, y: FIELD_HEIGHT }, end: dzongCenter },
    { name: 'Left', start: { x: 0, y: dzongCenter.y }, end: dzongCenter },
    { name: 'Right', start: { x: FIELD_WIDTH, y: dzongCenter.y }, end: dzongCenter },
  ];
  paths = paths.map(layout => Object.assign(oldPaths.find(path => path.name === layout.name) || {}, layout));
  paths.forEach(prepareCurvedPath);

  // Setup 12 Build spots (3 on each of the 4 paths), kept 20px away from the main gate
  const oldSpots = buildSpots;
  buildSpots = [];
  const offset = 55;
  const gateOffset = 20;

  // Top Path spots
  buildSpots.push({ id: 1, x: dzongCenter.x - offset, y: dzongCenter.y * 0.3 - gateOffset, tower: null });
  buildSpots.push({ id: 2, x: dzongCenter.x + offset, y: dzongCenter.y * 0.5 - gateOffset, tower: null });
  buildSpots.push({ id: 3, x: dzongCenter.x - offset, y: dzongCenter.y * 0.7 - gateOffset, tower: null });

  // Bottom Path spots
  buildSpots.push({ id: 4, x: dzongCenter.x + offset, y: dzongCenter.y + (FIELD_HEIGHT - dzongCenter.y) * 0.3 + gateOffset, tower: null });
  buildSpots.push({ id: 5, x: dzongCenter.x - offset, y: dzongCenter.y + (FIELD_HEIGHT - dzongCenter.y) * 0.5 + gateOffset, tower: null });
  buildSpots.push({ id: 6, x: dzongCenter.x + offset, y: dzongCenter.y + (FIELD_HEIGHT - dzongCenter.y) * 0.7 + gateOffset, tower: null });

  // Left Path spots
  buildSpots.push({ id: 7, x: dzongCenter.x * 0.3 - gateOffset, y: dzongCenter.y - offset, tower: null });
  buildSpots.push({ id: 8, x: dzongCenter.x * 0.5 - gateOffset, y: dzongCenter.y + offset, tower: null });
  buildSpots.push({ id: 9, x: dzongCenter.x * 0.7 - gateOffset, y: dzongCenter.y - offset, tower: null });

  // Right Path spots
  buildSpots.push({ id: 10, x: dzongCenter.x + (FIELD_WIDTH - dzongCenter.x) * 0.3 + gateOffset, y: dzongCenter.y + offset, tower: null });
  buildSpots.push({ id: 11, x: dzongCenter.x + (FIELD_WIDTH - dzongCenter.x) * 0.5 + gateOffset, y: dzongCenter.y - offset, tower: null });
  buildSpots.push({ id: 12, x: dzongCenter.x + (FIELD_WIDTH - dzongCenter.x) * 0.7 + gateOffset, y: dzongCenter.y + offset, tower: null });
  buildSpots = buildSpots.map((layout) => {
    // Keep pad identity stable for selection and undo history. The active tower
    // list owns occupancy, so a previous game cannot leave invisible towers.
    const spot = oldSpots.find((old) => old.id === layout.id) || layout;
    spot.x = layout.x;
    spot.y = layout.y;
    spot.tower = towers.find((tower) => tower.spot.id === spot.id) || null;
    if (spot.tower) {
      spot.tower.spot = spot;
      spot.tower.x = spot.x;
      spot.tower.y = spot.y;
    }
    return spot;
  });
  if (threeScene) threeScene.resize(FIELD_WIDTH, FIELD_HEIGHT, paths, buildSpots, canvas.width, canvas.height);
  positionOpenTowerPanel();
  refreshMinimap();
}

// Give each straight path a gentle S-curve and sample it for enemy movement.
function prepareCurvedPath(path) {
  const dx = path.end.x - path.start.x;
  const dy = path.end.y - path.start.y;
  const length = Math.hypot(dx, dy) || 1;
  const nx = -dy / length;
  const ny = dx / length;
  const bend = Math.min(80, Math.max(50, Math.min(FIELD_WIDTH, FIELD_HEIGHT) * 0.07));

  path.control1 = {
    x: path.start.x + dx * 0.33 + nx * bend,
    y: path.start.y + dy * 0.33 + ny * bend,
  };
  path.control2 = {
    x: path.start.x + dx * 0.67 - nx * bend,
    y: path.start.y + dy * 0.67 - ny * bend,
  };

  const sampleCount = 80;
  path.samples = [];
  path.cumulative = [0];

  for (let i = 0; i <= sampleCount; i++) {
    const t = i / sampleCount;
    const mt = 1 - t;
    const x =
      mt * mt * mt * path.start.x +
      3 * mt * mt * t * path.control1.x +
      3 * mt * t * t * path.control2.x +
      t * t * t * path.end.x;
    const y =
      mt * mt * mt * path.start.y +
      3 * mt * mt * t * path.control1.y +
      3 * mt * t * t * path.control2.y +
      t * t * t * path.end.y;

    path.samples.push({ x, y });
    if (i > 0) {
      const prev = path.samples[i - 1];
      path.cumulative.push(path.cumulative[i - 1] + Math.hypot(x - prev.x, y - prev.y));
    }
  }

  path.length = path.cumulative[path.cumulative.length - 1];
}

function traceCurvedPath(path) {
  ctx.beginPath();
  ctx.moveTo(path.start.x, path.start.y);
  ctx.bezierCurveTo(
    path.control1.x,
    path.control1.y,
    path.control2.x,
    path.control2.y,
    path.end.x,
    path.end.y
  );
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

function resetGame() {
  clearWaveSpawning();
  simulationAccumulator = 0;
  gameState.lives = 5;
  gameState.gold = (DIFFICULTY_SETTINGS[gameState.difficulty] || DIFFICULTY_SETTINGS.Normal).startingGold;
  gameState.wave = 0;
  gameState.isPaused = false;
  gameState.isGameOver = false;
  gameState.inWave = false;
  gameState.waveSpawning = false;
  towers = [];
  for (const spot of buildSpots) spot.tower = null;
  enemies = [];
  projectiles = [];
  warriorUnits = [];
  undoStack = [];
  redoStack = [];
  nextTowerId = 1;
  updateBattleControls();
  pickNextWavePaths();

  updateUI();
  updateHistoryButtons();
  closeBuildDrawer();
  closeUpgradeDrawer();
  refreshMinimap();
  syncCameraInteraction();
}

function pickNextWavePaths() {
  gameState.nextWavePaths = [...paths]
    .sort(() => Math.random() - 0.5)
    .slice(0, 2)
    .map((path) => path.name);
}

function restartCurrentGame() {
  closeModal('modal-game-end');
  selectDifficulty(gameState.difficulty);
}

function returnToLevelSelect() {
  closeModal('modal-game-end');
  gameState.isPaused = false;
  showScreen('screen-mode-select');
}

function updateUI() {
  document.getElementById('ui-lives').innerText = gameState.lives;
  document.getElementById('ui-gold').innerText = gameState.gold;
  document.getElementById('ui-wave-current').innerText = gameState.wave;
  document.getElementById('ui-wave-max').innerText = gameState.maxWave;
  document.getElementById('ui-wave-progress').style.width = `${gameState.wave / gameState.maxWave * 100}%`;
  updateBuildAffordability();
  updateUpgradeAffordability();
  updateStartBattleButton();
  refreshMinimap();
}

function renderMinimap(timestamp, force = false) {
  tacticalMinimap?.render({
    width: FIELD_WIDTH, height: FIELD_HEIGHT, paths, spots: buildSpots, enemies,
    state: gameState, selectedSpot: gameState.selectedBuildSpot,
    selectedTower: gameState.selectedTower, towerTypes: TOWER_TYPES,
  }, timestamp, force);
}

function refreshMinimap() { renderMinimap(performance.now(), true); }

function updateStartBattleButton() {
  const btn = document.getElementById('btn-start-battle');
  if (!btn) return;
  const shouldHide = gameState.inWave || gameState.wave >= gameState.maxWave;
  btn.style.display = shouldHide ? 'none' : 'flex';
}

function updateBuildAffordability() {
  document.querySelectorAll('#build-drawer .build-option').forEach((btn) => {
    const cost = Number(btn.dataset.cost);
    const affordable = gameState.gold >= cost;
    btn.disabled = !affordable;
  });
}

// CANVAS CLICK HANDLER
function handleCanvasClick(e) {
  if (threeScene?.cameraController?.consumeClick()) return;
  const rect = canvas.getBoundingClientRect();
  const view = battlefieldTransform();
  const clickX = ((e.clientX - rect.left) * canvas.width / rect.width - view.x) / view.scale;
  const clickY = ((e.clientY - rect.top) * canvas.height / rect.height - view.y) / view.scale;
  const selectedSpotId = threeScene?.pickSpot(e.clientX, e.clientY);
  const spot = buildSpots.find(spot => threeScene ? spot.id === selectedSpotId :
    Math.hypot(spot.x - clickX, spot.y - clickY) <= 25);
  if (spot) selectTowerSpot(spot.id);
  else {
    closeBuildDrawer();
    closeUpgradeDrawer();
  }
}

function cameraAction(action) {
  threeScene?.cameraController?.perform(action);
}

function updateCameraDirection() {
  if (threeScene?.cameraController) {
    const label = document.getElementById('camera-direction');
    const direction = threeScene.cameraController.direction;
    if (label.textContent !== direction) label.textContent = direction;
  }
}

function syncCameraInteraction() {
  if (!threeScene?.cameraController) return;
  const modal = document.querySelector('#modal-options:not(.hidden), #modal-how-to-play:not(.hidden), #modal-game-end:not(.hidden)');
  const enabled = !gameState.isGameOver && !modal &&
    !document.getElementById('screen-gameplay').classList.contains('hidden');
  threeScene.cameraController.setEnabled(enabled);
  document.querySelectorAll('#camera-controls button').forEach(button => { button.disabled = !enabled; });
}

function handleCameraKeydown(event) {
  if (event.ctrlKey || event.metaKey || event.altKey ||
      /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || '') || event.target?.isContentEditable) return;
  if (event.code === 'Space' || event.key === ' ') {
    if (document.getElementById('screen-gameplay').classList.contains('hidden') ||
        document.querySelector('.modal-overlay:not(.hidden), .tower-popover:not(.hidden)') ||
        event.target?.closest?.('button, a, [role="button"], [role="dialog"]')) return;
    event.preventDefault();
    if (!event.repeat) startNextWave();
    return;
  }
  const actions = {q: 'left', e: 'right', n: 'north', r: 'reset', '+': 'in', '=': 'in', '-': 'out'};
  const action = actions[event.key.toLowerCase()];
  if (action && threeScene?.cameraController?.controls.enabled) {
    event.preventDefault();
    cameraAction(action);
  }
}

function selectTowerSpot(id, source = 'battlefield') {
  if (gameState.isGameOver) return;
  const spot = buildSpots.find(spot => spot.id === id);
  if (!spot) return;
  closeBuildDrawer();
  closeUpgradeDrawer();
  selectionSource = source;
  if (spot.tower) {
    gameState.selectedTower = spot.tower;
    openUpgradeDrawer(spot.tower);
  } else {
    gameState.selectedBuildSpot = spot;
    openBuildDrawer();
  }
  refreshMinimap();
}

// TOWER BUILD & UPGRADE HANDLERS
function positionTowerPanel(panel, spot) {
  if (!canvas || !spot) return;
  const rect = canvas.getBoundingClientRect();
  const view = battlefieldTransform();
  const anchor = (selectionSource === 'minimap' && tacticalMinimap?.getSpotAnchor(spot.id)) ||
    (threeScene ? threeScene.projectSpot(spot) : {
    x: rect.left + (view.x + spot.x * view.scale) * rect.width / canvas.width,
    y: rect.top + (view.y + spot.y * view.scale) * rect.height / canvas.height,
  });
  const margin = 12;
  const gap = 28;
  const width = panel.offsetWidth;
  const height = panel.offsetHeight;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const clamp = (value, maximum) => Math.max(margin, Math.min(value, maximum));
  let left = anchor.x + gap;
  let top = anchor.y - height / 2;
  if (left + width > viewportWidth - margin) {
    left = anchor.x - gap - width;
    if (left < margin) {
      left = anchor.x - width / 2;
      top = anchor.y + gap;
      if (top + height > viewportHeight - margin) top = anchor.y - gap - height;
    }
  }
  const map = tacticalMinimap?.bounds();
  // On a short phone screen an enlarged map and a context panel cannot both
  // fit. Keep the selection, but restore the compact map before positioning.
  if (map && map.left - gap - width < margin && map.top - gap - height < margin &&
      tacticalMinimap.compactForSelection()) {
    positionTowerPanel(panel, spot);
    return;
  }
  const overlapsMap = map && clamp(left, viewportWidth - width - margin) < map.right &&
    clamp(left, viewportWidth - width - margin) + width > map.left &&
    clamp(top, viewportHeight - height - margin) < map.bottom &&
    clamp(top, viewportHeight - height - margin) + height > map.top;
  if (overlapsMap) {
    left = map.left - gap - width;
    if (left < margin) { left = anchor.x - width / 2; top = map.top - gap - height; }
  }
  panel.style.left = `${clamp(left, viewportWidth - width - margin)}px`;
  panel.style.top = `${clamp(top, viewportHeight - height - margin)}px`;
}

function positionOpenTowerPanel() {
  if (gameState.selectedBuildSpot) {
    positionTowerPanel(document.getElementById('build-drawer'), gameState.selectedBuildSpot);
  } else if (gameState.selectedTower) {
    positionTowerPanel(document.getElementById('tower-upgrade-drawer'), gameState.selectedTower.spot);
  }
}

function openBuildDrawer() {
  const drawer = document.getElementById('build-drawer');
  drawer.classList.remove('hidden');
  updateBuildAffordability();
  positionTowerPanel(drawer, gameState.selectedBuildSpot);
}

function closeBuildDrawer() {
  document.getElementById('build-drawer').classList.add('hidden');
  gameState.selectedBuildSpot = null;
  refreshMinimap();
}

function buildTower(type) {
  const config = TOWER_TYPES[type];
  if (!config || gameState.isGameOver || !gameState.selectedBuildSpot || gameState.selectedBuildSpot.tower) return;
  if (gameState.gold < config.cost) return;

  gameState.gold -= config.cost;
  updateUI();

  const newTower = {
    id: nextTowerId++,
    type: type,
    x: gameState.selectedBuildSpot.x,
    y: gameState.selectedBuildSpot.y,
    level: 1,
    range: config.range,
    fireRate: config.fireRate,
    damage: config.damage,
    cooldown: 0,
    spot: gameState.selectedBuildSpot,
  };

  gameState.selectedBuildSpot.tower = newTower;
  towers.push(newTower);

  // If Guard Tower, spawn a warrior nearby on the road
  if (type === 'guard') {
    spawnWarriorUnit(newTower);
  }

  recordTowerEdit({ type: 'build', tower: newTower, index: towers.length - 1, amount: config.cost });

  closeBuildDrawer();
}

function openUpgradeDrawer(tower) {
  const drawer = document.getElementById('tower-upgrade-drawer');
  drawer.classList.remove('hidden');

  document.getElementById('upgrade-tower-name').innerText = TOWER_TYPES[tower.type].name;
  document.getElementById('upgrade-tower-level').innerText = `Level ${tower.level}`;
  document.getElementById('upgrade-cost').innerText = Math.floor(TOWER_TYPES[tower.type].cost * 0.8 * tower.level);
  document.getElementById('sell-value').innerText = Math.floor(TOWER_TYPES[tower.type].cost * 0.5 * tower.level);
  updateUpgradeAffordability();
  positionTowerPanel(drawer, tower.spot);
}

function updateUpgradeAffordability() {
  const tower = gameState.selectedTower;
  if (!tower) return;
  const cost = Math.floor(TOWER_TYPES[tower.type].cost * 0.8 * tower.level);
  document.getElementById('btn-upgrade-tower').disabled = gameState.isGameOver || gameState.gold < cost;
  document.getElementById('upgrade-hint').textContent = gameState.gold < cost
    ? `You need ${cost - gameState.gold} more gold to upgrade.`
    : `Damage ${tower.damage} · Range ${tower.range}`;
}

function closeUpgradeDrawer() {
  document.getElementById('tower-upgrade-drawer').classList.add('hidden');
  gameState.selectedTower = null;
  refreshMinimap();
}

function upgradeSelectedTower() {
  if (!gameState.selectedTower) return;
  const tower = gameState.selectedTower;
  if (gameState.isGameOver || !towers.includes(tower)) return;
  const upgradeCost = Math.floor(TOWER_TYPES[tower.type].cost * 0.8 * tower.level);

  if (gameState.gold < upgradeCost) {
    updateUpgradeAffordability();
    return;
  }

  gameState.gold -= upgradeCost;
  const previous = { level: tower.level, damage: tower.damage, range: tower.range };
  tower.level += 1;
  tower.damage = Math.floor(tower.damage * 1.2);
  tower.range += 5;
  recordTowerEdit({ type: 'upgrade', tower, amount: upgradeCost, previous });
  updateUI();

  openUpgradeDrawer(tower);
}

function sellSelectedTower() {
  if (!gameState.selectedTower) return;
  const tower = gameState.selectedTower;
  if (gameState.isGameOver || !towers.includes(tower)) return;
  const sellVal = Math.floor(TOWER_TYPES[tower.type].cost * 0.5 * tower.level);
  const index = towers.indexOf(tower);
  const warriors = warriorUnits.filter((unit) => unit.towerId === tower.id);

  gameState.gold += sellVal;
  updateUI();

  // Clear from spot & list
  tower.spot.tower = null;
  towers = towers.filter((t) => t.id !== tower.id);
  warriorUnits = warriorUnits.filter((w) => w.towerId !== tower.id);
  recordTowerEdit({ type: 'sell', tower, index, amount: sellVal, warriors });

  closeUpgradeDrawer();
}

function restoreTower(edit) {
  const tower = edit.tower;
  tower.x = tower.spot.x;
  tower.y = tower.spot.y;
  towers.splice(edit.index, 0, tower);
  tower.spot.tower = tower;
}

function undoTowerEdit() {
  if (gameState.inWave || gameState.isGameOver || undoStack.length === 0) return;
  const edit = undoStack.pop();
  if (edit.type === 'build') {
    towers.splice(towers.indexOf(edit.tower), 1);
    edit.tower.spot.tower = null;
    warriorUnits = warriorUnits.filter((unit) => unit.towerId !== edit.tower.id);
    gameState.gold += edit.amount;
    nextTowerId--;
  } else if (edit.type === 'upgrade') {
    edit.tower.level = edit.previous.level;
    edit.tower.damage = edit.previous.damage;
    edit.tower.range = edit.previous.range;
    gameState.gold += edit.amount;
  } else {
    restoreTower(edit);
    warriorUnits.push(...edit.warriors);
    gameState.gold -= edit.amount;
  }
  redoStack.push(edit);
  closeBuildDrawer();
  closeUpgradeDrawer();
  updateUI();
  updateHistoryButtons();
}

function redoTowerEdit() {
  if (gameState.inWave || gameState.isGameOver || redoStack.length === 0) return;
  const edit = redoStack.pop();
  if (edit.type === 'build') {
    restoreTower(edit);
    if (edit.tower.type === 'guard') spawnWarriorUnit(edit.tower);
    gameState.gold -= edit.amount;
    nextTowerId++;
  } else if (edit.type === 'upgrade') {
    edit.tower.level++;
    edit.tower.damage = Math.floor(edit.tower.damage * 1.2);
    edit.tower.range += 5;
    gameState.gold -= edit.amount;
  } else {
    towers.splice(towers.indexOf(edit.tower), 1);
    edit.tower.spot.tower = null;
    warriorUnits = warriorUnits.filter((unit) => unit.towerId !== edit.tower.id);
    gameState.gold += edit.amount;
  }
  undoStack.push(edit);
  closeBuildDrawer();
  closeUpgradeDrawer();
  updateUI();
  updateHistoryButtons();
}

// WARRIOR UNIT SPAWNING (GUARD TOWER)
function spawnWarriorUnit(tower) {
  warriorUnits.push({
    id: Date.now(),
    towerId: tower.id,
    x: tower.x + 15,
    y: tower.y + 15,
    targetX: tower.x + 15,
    targetY: tower.y + 15,
    hp: 100,
    maxHp: 100,
    inCombat: false,
  });
}

// WAVE SPAWNING
function clearWaveSpawning() {
  waveSpawnState = null;
  gameState.waveSpawning = false;
}

function spawnDueEnemies() {
  if (!waveSpawnState || !gameState.inWave || !gameState.waveSpawning) return;
  const schedule = waveSpawnState;
  schedule.ticksUntilSpawn -= gameState.gameSpeed;
  if (schedule.ticksUntilSpawn > 0) return;
  schedule.ticksUntilSpawn += 54; // 900 ms at the fixed 60 Hz simulation rate.
  const path = schedule.paths[Math.floor(Math.random() * schedule.paths.length)];
  enemies.push({
    id: schedule.nextId++, path, x: path.start.x, y: path.start.y,
    distance: 0, sampleIndex: 0, speed: 0.5 + gameState.wave * 0.1,
    hp: 40 + gameState.wave * 15, maxHp: 40 + gameState.wave * 15, reward: 15,
  });
  if (--schedule.remaining === 0) clearWaveSpawning();
}

function startNextWave() {
  if (gameState.inWave || gameState.isGameOver) return;
  if (gameState.wave >= gameState.maxWave) return;

  gameState.wave++;
  gameState.inWave = true;
  undoStack = [];
  redoStack = [];
  updateHistoryButtons();
  gameState.waveSpawning = true;
  updateUI();

  const enemyMultiplier = (DIFFICULTY_SETTINGS[gameState.difficulty] || DIFFICULTY_SETTINGS.Normal).enemyMultiplier;
  const enemyCount = Math.round((6 + gameState.wave * 4) * enemyMultiplier);
  const activePaths = paths.filter((path) => gameState.nextWavePaths.includes(path.name));
  const wavePaths = activePaths.length === 2 ? activePaths : [...paths].sort(() => Math.random() - 0.5).slice(0, 2);
  waveSpawnState = {
    remaining: enemyCount, paths: wavePaths, ticksUntilSpawn: 54,
    nextId: gameState.wave * 1000,
  };
}

function togglePause() {
  if (gameState.isGameOver) return;
  gameState.isPaused = !gameState.isPaused;
  updateBattleControls();
}

function toggleSpeed() {
  gameState.gameSpeed = gameState.gameSpeed === 1 ? 2 : 1;
  updateBattleControls();
}

function updateBattleControls() {
  const pause = document.getElementById('btn-pause');
  pause.innerHTML = uiIcon(gameState.isPaused ? 'play' : 'pause');
  pause.ariaLabel = gameState.isPaused ? 'Resume battle' : 'Pause battle';
  pause.title = pause.ariaLabel;
  pause.classList.toggle('is-active', gameState.isPaused);
  const speed = document.getElementById('btn-speed');
  speed.classList.toggle('is-active', gameState.gameSpeed === 2);
  speed.ariaPressed = String(gameState.gameSpeed === 2);
  speed.ariaLabel = `Game speed ${gameState.gameSpeed}×. Click to change.`;
  document.getElementById('ui-speed').textContent = `${gameState.gameSpeed}×`;
}

// ==========================================
// MAIN GAME LOOP & RENDERING
// ==========================================
let lastTime = 0;
let simulationAccumulator = 0;
const SIMULATION_STEP = 1000 / 60;

function gameEngineLoop(timestamp) {
  const elapsed = Math.max(0, Math.min(250, timestamp - lastTime));
  lastTime = timestamp;
  if (!gameState.isPaused) {
    simulationAccumulator += elapsed;
    while (simulationAccumulator + 0.0001 >= SIMULATION_STEP && !gameState.isPaused) {
      updateGameObjects();
      simulationAccumulator -= SIMULATION_STEP;
    }
  } else simulationAccumulator = 0;
  renderGameCanvas();
  renderMinimap(timestamp);
  gameLoopId = requestAnimationFrame(gameEngineLoop);
}

function updateGameObjects() {
  if (gameState.isPaused || gameState.isGameOver) return;
  spawnDueEnemies();
  // 1. Move Enemies along their curved path toward central Dzong
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    const path = e.path;

    e.distance += e.speed * gameState.gameSpeed;

    if (e.distance >= path.length - 15) {
      // Reached Dzong Fortress -> lose health
      gameState.lives -= 1;
      updateUI();
      enemies.splice(i, 1);

      if (gameState.lives <= 0) {
        triggerGameEnd(false);
        return;
      }
      continue;
    }

    // Find the current segment of the sampled curve
    while (e.sampleIndex < path.samples.length - 2 && e.distance > path.cumulative[e.sampleIndex + 1]) {
      e.sampleIndex++;
    }

    const a = path.samples[e.sampleIndex];
    const b = path.samples[e.sampleIndex + 1];
    const segStart = path.cumulative[e.sampleIndex];
    const segLength = path.cumulative[e.sampleIndex + 1] - segStart;
    const t = segLength > 0 ? (e.distance - segStart) / segLength : 0;

    e.x = a.x + (b.x - a.x) * t;
    e.y = a.y + (b.y - a.y) * t;
  }

  const grid = new SpatialHashGrid(100);
  for (const enemy of enemies) grid.add(enemy);

  // 2. Tower Attacks
  for (let t of towers) {
    t.cooldown -= 1 * gameState.gameSpeed;
    if (t.cooldown <= 0) {
      // Find target enemy within range
      const target = selectNearestEnemy(t, grid.nearby(t.x, t.y, t.range));

      if (target) {
        t.cooldown = t.fireRate;
        projectiles.push({
          x: t.x,
          y: t.y,
          targetX: target.x,
          targetY: target.y,
          targetEnemy: target,
          damage: t.damage,
          type: t.type,
          speed: 8,
        });
      }
    }
  }

  // 3. Move Projectiles
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i];
    const dx = p.targetX - p.x;
    const dy = p.targetY - p.y;
    const dist = Math.hypot(dx, dy);

    const step = p.speed * gameState.gameSpeed;
    if (dist <= step) {
      // Hit Target
      if (enemies.includes(p.targetEnemy)) {
        p.targetEnemy.hp -= p.damage;
        if (p.targetEnemy.hp <= 0) {
          gameState.gold += p.targetEnemy.reward;
          updateUI();
          enemies = enemies.filter((e) => e !== p.targetEnemy);
        }
      }
      projectiles.splice(i, 1);
      continue;
    }

    p.x += (dx / dist) * step;
    p.y += (dy / dist) * step;
  }

  // 4. Check Wave Completion
  if (gameState.inWave && !gameState.waveSpawning && enemies.length === 0) {
    gameState.inWave = false;
    if (gameState.wave >= gameState.maxWave) {
      triggerGameEnd(true);
    } else {
      pickNextWavePaths();
    }
    updateStartBattleButton();
  }
}

function triggerGameEnd(isVictory) {
  if (gameState.isGameOver) return;
  clearWaveSpawning();
  gameState.isPaused = true;
  gameState.isGameOver = true;
  gameState.inWave = false;
  gameState.waveSpawning = false;
  closeBuildDrawer();
  closeUpgradeDrawer();
  updateHistoryButtons();
  openModal('modal-game-end');

  const title = document.getElementById('end-title');
  const subtitle = document.getElementById('end-subtitle');
  const starsDiv = document.getElementById('end-stars');
  document.getElementById('end-summary').textContent =
    `${gameState.difficulty} difficulty · Wave ${gameState.wave} of ${gameState.maxWave}`;

  if (isVictory) {
    title.innerText = 'VICTORY!';
    title.className = 'end-title end-title--victory';
    subtitle.innerText = 'You successfully defended the Dzong fortress!';

    let starsCount = gameState.lives >= 5 ? 3 : gameState.lives >= 3 ? 2 : 1;
    starsDiv.className = 'end-rewards victory-rewards';
    starsDiv.innerHTML = Array(3)
      .fill(0)
      .map((_, i) => uiIcon('star', i < starsCount ? 'earned' : ''))
      .join('');
  } else {
    title.innerText = 'DEFEAT';
    title.className = 'end-title end-title--defeat';
    subtitle.innerText = 'The raiders breached the Dzong. Rebuild your defenses and try again.';

    const defeatAssets = [
      ['drum', 'Drum'], ['thangka', 'Thangka'], ['lamb', 'Lamp'],
      ['wheel', 'Wheel'], ['cymbal', 'Cymbals'],
    ];
    starsDiv.className = 'end-rewards defeat-rewards';
    starsDiv.innerHTML = defeatAssets.map(([key, label]) => `
      <figure class="lost-item">
        <div class="lost-item-art">
          <img src="${ASSET_SOURCES[key]}" alt="${label}">
          <span class="lost-item-mark" aria-hidden="true">×</span>
        </div>
        <figcaption>${label}</figcaption>
      </figure>
    `).join('');
  }
  document.getElementById('btn-play-again').focus();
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
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Background Field
  ctx.fillStyle = '#1A291A';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const view = battlefieldTransform();
  ctx.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);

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

  // Draw armored raiders.
  for (let e of enemies) {
    drawRaiderEnemy(e);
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
function drawRaiderEnemy(e) {
  const stride = Math.sin((e.distance || 0) * 0.18) * 3;
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(0, 15, 13, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  // Separate boots and a red tunic keep the silhouette readable at game scale.
  ctx.fillStyle = '#292522';
  ctx.fillRect(-8, 6 + stride, 6, 10);
  ctx.fillRect(2, 6 - stride, 6, 10);
  ctx.fillStyle = '#9B3F32';
  ctx.beginPath();
  ctx.moveTo(-7, -8);
  ctx.lineTo(7, -8);
  ctx.lineTo(11, 9);
  ctx.lineTo(-11, 9);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#454C50';
  ctx.fillRect(-7, -9, 14, 12);
  ctx.fillStyle = '#392C23';
  ctx.fillRect(-8, 2, 16, 3);
  ctx.fillStyle = '#B8995A';
  ctx.fillRect(-2, 2, 4, 3);

  ctx.fillStyle = '#B98560';
  ctx.fillRect(-5, -18, 10, 9);
  ctx.fillStyle = '#454C50';
  ctx.beginPath();
  ctx.moveTo(-8, -17);
  ctx.lineTo(-5, -23);
  ctx.lineTo(5, -23);
  ctx.lineTo(8, -17);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#B9B7A7';
  ctx.fillRect(-9, -17, 18, 3);
  ctx.fillStyle = '#221D19';
  ctx.fillRect(-4, -13, 8, 2);

  ctx.fillStyle = '#9B3F32';
  ctx.strokeStyle = '#B9B7A7';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-15, -5);
  ctx.lineTo(-7, -5);
  ctx.lineTo(-7, 4);
  ctx.lineTo(-11, 9);
  ctx.lineTo(-15, 4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(12, 4);
  ctx.lineTo(17, -14);
  ctx.stroke();
  ctx.strokeStyle = '#B8995A';
  ctx.beginPath();
  ctx.moveTo(9, -1);
  ctx.lineTo(16, 1);
  ctx.stroke();
  ctx.restore();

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
