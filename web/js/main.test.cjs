const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');

function renderer() {
  const elements = new Map();
  const commands = [];
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, {
        disabled: false, innerText: '', textContent: '', style: {},
        classList: { add() {}, remove() {}, toggle() {} },
      });
      return elements.get(id);
    },
    querySelectorAll() { return []; },
  };
  const context = vm.createContext({ document, Image: class {}, alert() {},
    window: { innerWidth: 600, innerHeight: 400 },
    DefenseApi: { onState() {}, command(action, values) { commands.push({ action, values }); return Promise.resolve(); } },
  });
  vm.runInContext(fs.readFileSync('web/js/main.js', 'utf8'), context);
  return { run: code => vm.runInContext(code, context), context, elements, commands };
}
function snapshot() {
  return {
    runId: 'run-a', revision: 2, speed: 1,
    game: {
      state: { gold: 75, lives: 4, wave: 0, paused: false, waveActive: false, pendingSpawns: 0, finished: false },
      difficulty: 'Hard', maxWave: 5, canUndo: true, canRedo: false, worldWidth: 1200, worldHeight: 800,
      paths: [{ name: 'Top', samples: [{ x: 600, y: 0 }, { x: 600, y: 400 }], cumulative: [0, 400] }],
      spots: [{ id: 1, x: 545, y: 100 }], nextWavePaths: ['Top'],
      towerTypes: [{ type: 'archer', cost: 50, maxLevel: 3 }],
      towers: [], enemies: [], projectiles: [], warriors: [], leaderboard: [],
    },
  };
}
test('renders Java state and button flags; inputs send IDs without local spending', async () => {
  const view = renderer();
  view.context.fixture = snapshot();
  view.run('applySnapshot(fixture); gameState.selectedBuildSpot = buildSpots[0]');
  assert.equal(view.elements.get('ui-gold').innerText, 75);
  assert.equal(view.elements.get('btn-undo').disabled, false);
  assert.equal(view.elements.get('btn-redo').disabled, true);
  await view.run('buildTower("archer")');
  assert.equal(view.run('gameState.gold'), 75);
  assert.equal(view.run('towers.length'), 0);
  assert.equal(view.commands[0].action, 'build');
  assert.equal(JSON.stringify(view.commands[0].values), '{"spotId":1,"type":"archer"}');
  await view.run('undoTowerEdit()');
  assert.equal(view.commands[1].action, 'undo');
});
test('resize and fallback picking use world coordinates without moving the battlefield', () => {
  const view = renderer();
  view.context.fixture = snapshot();
  view.run(`applySnapshot(fixture); canvas = {style: {}, getBoundingClientRect() {return {left:0, top:0, width:600, height:400}}}; resizeCanvas()`);
  assert.equal(view.run('canvas.width'), 1200);
  view.run('handleCanvasClick({clientX:272.5, clientY:50})');
  assert.equal(view.run('gameState.selectedBuildSpot.id'), 1);
  view.run('window.innerWidth = 300; resizeCanvas()');
  assert.equal(view.run('buildSpots[0].x'), 545);
  assert.equal(view.run('paths[0].samples[0].x'), 600);
});
test('stable server IDs retain meshes and a failed request cannot invent a local game', () => {
  const view = renderer();
  const fixture = snapshot();
  fixture.game.towers = [{ id: 5, spotId: 1, type: 'archer', x: 545, y: 100, level: 1 }];
  view.context.fixture = fixture;
  view.run('applySnapshot(fixture); var original = towers[0]; applySnapshot(fixture)');
  assert.equal(view.run('towers[0] === original'), true);
  view.run('showNetworkError(new Error("offline"))');
  assert.equal(view.elements.get('btn-undo').disabled, true);
  assert.equal(view.run('gameState.gold'), 75);
});

function transport(fetch) {
  const context = vm.createContext({ window: {}, fetch, AbortController, setTimeout, clearTimeout });
  vm.runInContext(fs.readFileSync('web/js/defense-api.js', 'utf8'), context);
  return context.window.DefenseApi;
}
test('transport serializes polling and commands and uses each latest server revision', async () => {
  const requests = [];
  let active = 0, maximum = 0, revision = 0;
  const api = transport(async (path, options) => {
    active++; maximum = Math.max(maximum, active);
    await new Promise(resolve => setTimeout(resolve, 2));
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ path, body });
    if (body) { assert.equal(body.revision, revision); revision++; }
    active--;
    return { ok: true, json: async () => ({ runId: 'a', revision }) };
  });
  await Promise.all([api.load(), api.command('build', { spotId: 1, type: 'archer' }), api.load(), api.command('wave')]);
  assert.equal(maximum, 1);
  assert.equal(requests[1].body.revision, 0);
  assert.equal(requests[3].body.revision, 1);
  assert.equal(requests[1].body.runId, 'a');
});
test('lost response refreshes before the next command and never retries the failed action', async () => {
  const requests = [];
  let fail = true;
  const api = transport(async (path, options) => {
    requests.push(options.method);
    if (options.method === 'POST' && fail) { fail = false; throw new Error('lost response'); }
    return { ok: true, json: async () => ({ runId: 'new', revision: 7 }) };
  });
  await api.load();
  await assert.rejects(api.command('build', { spotId: 1, type: 'archer' }), /lost response/);
  await api.command('wave');
  assert.deepEqual(requests, ['GET', 'POST', 'GET', 'POST']);
});
