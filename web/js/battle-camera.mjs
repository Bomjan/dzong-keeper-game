import * as THREE from 'three';
import { OrbitControls } from 'https://cdn.jsdelivr.net/npm/three@0.181.2/examples/jsm/controls/OrbitControls.js';

/** Camera-only input: orbiting never changes the simulation or minimap axes. */
export class BattleCamera {
  constructor(camera, input, onChange) {
    this.camera = camera;
    this.input = input;
    this.controls = new OrbitControls(camera, input);
    this.controls.target.set(0, 1.5, 0);
    this.controls.enablePan = false;
    this.controls.enableDamping = false;
    this.controls.rotateSpeed = 0.65;
    this.controls.minDistance = 20;
    this.controls.maxDistance = 95;
    this.controls.minPolarAngle = Math.PI * 0.1;
    this.controls.maxPolarAngle = Math.PI * 0.43;
    this.controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
    this.pointers = new Map();
    this.suppressClickUntil = 0;
    this.gestureMoved = false;

    // The transparent interaction canvas sits over the WebGL canvas. A drag
    // must never turn into a tower-placement click when the pointer is released.
    input.addEventListener('pointerdown', event => {
      if (!this.controls.enabled) return;
      if (this.pointers.size === 0) {
        this.gestureMoved = false;
        this.suppressClickUntil = 0;
      }
      this.pointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
      if (this.pointers.size > 1) this.gestureMoved = true;
    }, true);
    input.addEventListener('pointermove', event => {
      const start = this.pointers.get(event.pointerId);
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) this.gestureMoved = true;
    }, true);
    const finish = event => {
      this.pointers.delete(event.pointerId);
      if (this.gestureMoved && this.pointers.size === 0) this.suppressClickUntil = performance.now() + 350;
    };
    input.addEventListener('pointerup', finish, true);
    input.addEventListener('pointercancel', finish, true);
    this.controls.addEventListener('start', () => input.classList.add('is-orbiting'));
    this.controls.addEventListener('end', () => input.classList.remove('is-orbiting'));
    this.controls.addEventListener('change', onChange);
    this.controls.update();
  }

  resize(width, height, fieldWidth, fieldDepth) {
    const previous = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target));
    const zoomRatio = this.defaultDistance ? previous.radius / this.defaultDistance : 1;
    this.camera.aspect = width / height;
    this.camera.fov = width < 700 ? 64 : 52;
    // Fit the road entrances as well as the Dzong. A fixed camera offset clips
    // longer approaches, especially after changing between portrait and landscape.
    const phi = Math.PI * 0.28;
    const verticalSlope = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const horizontalSlope = verticalSlope * this.camera.aspect;
    const halfWidth = fieldWidth / 2 + 3;
    const halfDepth = fieldDepth / 2 + 3;
    const targetHeight = this.controls.target.y;
    const distance = Math.max(
      halfWidth / horizontalSlope - targetHeight * Math.cos(phi),
      halfDepth * Math.sin(phi) +
        (halfDepth * Math.cos(phi) + targetHeight * Math.sin(phi)) / verticalSlope - targetHeight * Math.cos(phi)
    );
    this.controls.maxDistance = Math.max(95, distance * 1.6);
    this.camera.position.copy(this.controls.target).add(
      new THREE.Vector3().setFromSpherical(new THREE.Spherical(distance, phi, 0)));
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.controls.saveState();
    this.defaultPolarAngle = new THREE.Spherical().setFromVector3(
      this.camera.position.clone().sub(this.controls.target)).phi;
    if (this.defaultDistance) {
      previous.radius = THREE.MathUtils.clamp(distance * zoomRatio, this.controls.minDistance, this.controls.maxDistance);
      this.camera.position.copy(this.controls.target).add(new THREE.Vector3().setFromSpherical(previous));
      this.controls.update();
    }
    this.defaultDistance = distance;
  }

  perform(action) {
    if (!this.controls.enabled) return;
    if (action === 'reset') { this.controls.reset(); return; }
    const view = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target));
    if (action === 'left') view.theta -= Math.PI / 8;
    else if (action === 'right') view.theta += Math.PI / 8;
    else if (action === 'north') {
      view.theta = Math.PI;
      view.radius = this.defaultDistance;
      view.phi = this.defaultPolarAngle;
    }
    else if (action === 'in') view.radius *= 0.82;
    else if (action === 'out') view.radius /= 0.82;
    else return;
    view.radius = THREE.MathUtils.clamp(view.radius, this.controls.minDistance, this.controls.maxDistance);
    this.camera.position.copy(this.controls.target).add(new THREE.Vector3().setFromSpherical(view));
    this.controls.update();
  }

  consumeClick() { return performance.now() < this.suppressClickUntil; }

  setEnabled(enabled) {
    this.controls.enabled = enabled;
    this.input.classList.toggle('has-camera-controls', enabled);
    if (!enabled) this.input.classList.remove('is-orbiting');
  }

  get direction() {
    return ['S', 'E', 'N', 'W'][((Math.round(this.controls.getAzimuthalAngle() / (Math.PI / 2)) % 4) + 4) % 4];
  }
}
