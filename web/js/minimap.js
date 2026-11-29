// A view of the live battlefield. Selection is delegated to the main game;
// this component never owns towers, resources, or simulation state.
class TacticalMinimap {
  constructor(root, onSelect, onLayoutChange) {
    this.root = root;
    this.onSelect = onSelect;
    this.onLayoutChange = onLayoutChange;
    this.mount = root.querySelector('.minimap-map');
    this.summary = root.querySelector('.minimap-summary');
    this.body = root.querySelector('.minimap-body');
    this.spotNodes = new Map();
    this.enemyNodes = new Map();
    this.laneNodes = new Map();
    this.lastPaint = -Infinity;
    this.layoutKey = '';

    root.querySelector('.minimap-collapse').addEventListener('click', (event) => {
      const collapsed = root.classList.toggle('is-collapsed');
      this.body.hidden = collapsed;
      event.currentTarget.setAttribute('aria-expanded', String(!collapsed));
      event.currentTarget.setAttribute('aria-label', collapsed ? 'Show minimap' : 'Hide minimap');
      onLayoutChange();
    });
    root.querySelector('.minimap-expand').addEventListener('click', (event) => {
      const expanded = root.classList.toggle('is-expanded');
      event.currentTarget.setAttribute('aria-pressed', String(expanded));
      event.currentTarget.setAttribute('aria-label', expanded ? 'Reduce minimap' : 'Enlarge minimap');
      event.currentTarget.title = expanded ? 'Reduce minimap' : 'Enlarge minimap';
      onLayoutChange();
    });
  }

  svgNode(tag, attributes = {}) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
    return node;
  }

  rebuild(width, height, paths, spots) {
    const svg = this.svgNode('svg', {
      viewBox: `-70 -65 ${width + 140} ${height + 130}`,
      role: 'group', 'aria-label': 'Top-down battlefield. Select a numbered build pad.',
    });
    const defs = this.svgNode('defs');
    const grid = this.svgNode('pattern', {
      id: 'minimap-grid', width: 80, height: 80, patternUnits: 'userSpaceOnUse',
    });
    grid.append(this.svgNode('path', {d: 'M 80 0 H 0 V 80', class: 'minimap-grid-line'}));
    defs.append(grid);
    svg.append(defs, this.svgNode('rect', {
      x: -70, y: -65, width: width + 140, height: height + 130,
      fill: 'url(#minimap-grid)',
    }));
    this.laneNodes.clear();
    const labels = {Top: 'N', Bottom: 'S', Left: 'W', Right: 'E'};
    for (const path of paths) {
      const lane = this.svgNode('g', {'data-path': path.name, class: 'minimap-lane'});
      lane.append(this.svgNode('path', {d:
        `M ${path.start.x} ${path.start.y} C ${path.control1.x} ${path.control1.y} ` +
        `${path.control2.x} ${path.control2.y} ${path.end.x} ${path.end.y}`,
      }));
      const point = path.samples[8];
      const ahead = path.samples[11];
      const angle = Math.atan2(ahead.y - point.y, ahead.x - point.x) * 180 / Math.PI;
      lane.append(this.svgNode('path', {
        d: 'M -16 -16 L 4 0 L -16 16 M 6 -16 L 26 0 L 6 16',
        class: 'minimap-arrow', transform: `translate(${point.x} ${point.y}) rotate(${angle})`,
      }));
      const label = this.svgNode('text', {
        x: path.start.x + (path.name === 'Left' ? -36 : path.name === 'Right' ? 36 : 0),
        y: path.start.y + (path.name === 'Top' ? -33 : path.name === 'Bottom' ? 35 : 0),
        class: 'minimap-compass',
      });
      label.textContent = labels[path.name];
      lane.append(label);
      this.laneNodes.set(path.name, lane);
      svg.append(lane);
    }

    // The compact fortress footprint keeps every approach visible from above.
    const fortress = this.svgNode('g', {class: 'minimap-fortress', 'aria-hidden': 'true'});
    fortress.append(
      this.svgNode('rect', {x: width / 2 - 46, y: height / 2 - 36, width: 92, height: 72, rx: 7}),
      this.svgNode('rect', {x: width / 2 - 24, y: height / 2 - 21, width: 48, height: 42, rx: 3}),
    );
    svg.append(fortress);
    this.range = this.svgNode('circle', {class: 'minimap-range', r: 0, visibility: 'hidden'});
    svg.append(this.range);
    this.enemyLayer = this.svgNode('g', {class: 'minimap-enemies', 'aria-hidden': 'true'});
    svg.append(this.enemyLayer);
    this.enemyNodes.clear();
    this.spotNodes.clear();
    for (const spot of spots) {
      const node = this.svgNode('g', {
        class: 'minimap-pad', transform: `translate(${spot.x} ${spot.y})`,
        role: 'button', tabindex: 0, 'data-spot-id': spot.id,
      });
      node.append(
        this.svgNode('circle', {r: 52, class: 'minimap-pad-hit'}),
        this.svgNode('circle', {r: 45, class: 'minimap-pad-selection'}),
        this.svgNode('circle', {r: 34, class: 'minimap-pad-disc'}),
      );
      const label = this.svgNode('text', {class: 'minimap-pad-label', y: 1});
      node.append(label);
      const title = this.svgNode('title');
      node.append(title);
      const select = () => this.onSelect(spot.id);
      node.addEventListener('click', select);
      node.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          select();
        }
      });
      this.spotNodes.set(spot.id, {node, label, title});
      svg.append(node);
    }
    this.mount.replaceChildren(svg);
  }

  render(model, timestamp = 0, force = false) {
    this.model = model;
    if (!force && timestamp - this.lastPaint < 65) return;
    this.lastPaint = timestamp;
    const {width, height, paths, spots, enemies, state, selectedTower, selectedSpot, towerTypes} = model;
    const key = `${width}:${height}:${spots.map(spot => spot.id).join(',')}`;
    if (key !== this.layoutKey) {
      this.rebuild(width, height, paths, spots);
      this.layoutKey = key;
    }
    const directions = {Top: 'North', Bottom: 'South', Left: 'West', Right: 'East'};
    const approaches = state.nextWavePaths.map(name => directions[name]).join(' + ');
    const summary = state.isGameOver ? 'Battle ended' :
      `${state.inWave ? 'Attacking' : 'Next wave'}: ${approaches}`;
    if (this.summary.textContent !== summary) this.summary.textContent = summary;
    for (const [name, lane] of this.laneNodes) {
      lane.classList.toggle('is-active', !state.isGameOver && state.nextWavePaths.includes(name));
    }
    this.range.setAttribute('visibility', selectedTower ? 'visible' : 'hidden');
    if (selectedTower) {
      this.range.setAttribute('cx', selectedTower.x);
      this.range.setAttribute('cy', selectedTower.y);
      this.range.setAttribute('r', selectedTower.range);
    }
    for (const spot of spots) {
      const {node, label, title} = this.spotNodes.get(spot.id);
      const tower = spot.tower;
      const selected = spot === selectedSpot || (tower && tower === selectedTower);
      node.classList.toggle('is-occupied', !!tower);
      node.classList.toggle('is-selected', !!selected);
      node.setAttribute('aria-pressed', String(!!selected));
      node.setAttribute('aria-disabled', String(state.isGameOver));
      const description = tower ? `${towerTypes[tower.type].name}, level ${tower.level}, pad ${spot.id}` :
        `Build on pad ${spot.id}`;
      node.setAttribute('aria-label', description);
      title.textContent = description;
      label.textContent = tower ? {archer: 'A', cannon: 'C', mage: 'W', guard: 'G'}[tower.type] : spot.id;
      node.style.setProperty('--tower-color', tower ? towerTypes[tower.type].color : '#c8b594');
    }
    const active = new Set(enemies);
    for (const [enemy, node] of this.enemyNodes) {
      if (!active.has(enemy)) { node.remove(); this.enemyNodes.delete(enemy); }
    }
    for (const enemy of enemies) {
      let node = this.enemyNodes.get(enemy);
      if (!node) {
        node = this.svgNode('circle', {r: 13});
        this.enemyNodes.set(enemy, node);
        this.enemyLayer.append(node);
      }
      node.setAttribute('cx', enemy.x);
      node.setAttribute('cy', enemy.y);
    }
  }

  getSpotAnchor(id) {
    if (this.body.hidden) return null;
    const node = this.spotNodes.get(id)?.node;
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
  }

  bounds() { return this.root.getBoundingClientRect(); }

  compactForSelection() {
    if (!this.root.classList.contains('is-expanded')) return false;
    this.root.classList.remove('is-expanded');
    const button = this.root.querySelector('.minimap-expand');
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-label', 'Enlarge minimap');
    button.title = 'Enlarge minimap';
    return true;
  }
}
