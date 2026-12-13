import * as THREE from '../../vendor/three/three.module.js';
import { OrbitControls } from '../../vendor/three/OrbitControls.js';
import { animationCalibration as calibration } from './twin-dimensions.js';
import { createTwinModel } from './twin-model.js';

export function mountTwin(host) {
  const { root, turret, boom, stick, bucket, setLights: updateLights } = createTwinModel();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, .002, 2);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.setAttribute('aria-label', 'Excavadora 970 TOP. Arrastra para rotar y desplaza o pellizca para acercar.');
  renderer.domElement.setAttribute('role', 'img');
  host.append(renderer.domElement);

  const key = new THREE.DirectionalLight(0xffead6, 3.5);
  const fill = new THREE.DirectionalLight(0xc8f4ff, 1.3);
  const rim = new THREE.DirectionalLight(0xcf8cf9, 1.8);
  const keyOffset = new THREE.Vector3(.14, .24, -.15);
  fill.position.set(-.19, .11, -.2);
  rim.position.set(-.08, .17, .24);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -.14, right: .14, top: .14, bottom: -.14, near: .02, far: .65 });
  key.shadow.normalBias = .0003;
  key.shadow.bias = -.00015;
  scene.add(key, key.target, fill, rim, new THREE.HemisphereLight(0xf1f5ff, 0x9b84ad, 1.3), root);

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(.7, .7), new THREE.ShadowMaterial({ opacity: .35 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  const grid = new THREE.GridHelper(.148, 12, 0xb799d7, 0x8e72b4);
  grid.position.y = .00015;
  grid.material.transparent = true;
  grid.material.opacity = .17;
  grid.material.depthWrite = false;
  scene.add(ground, grid);

  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enableDamping = true;
  orbit.enablePan = false;
  orbit.maxPolarAngle = Math.PI * .49;
  orbit.minDistance = .075;
  orbit.maxDistance = .65;
  const offset = new THREE.Vector3(.39, .36, -.85).normalize();
  const bounds = new THREE.Box3();
  const meshBounds = [];
  root.traverse(mesh => {
    if (!mesh.isMesh) return;
    mesh.geometry.computeBoundingBox();
    const { min, max } = mesh.geometry.boundingBox;
    const points = [];
    for (const x of [min.x, max.x]) {
      for (const y of [min.y, max.y]) {
        for (const z of [min.z, max.z]) points.push(new THREE.Vector3(x, y, z));
      }
    }
    meshBounds.push({ mesh, points });
  });
  const target = new THREE.Vector3();
  const view = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const corner = new THREE.Vector3();
  let automaticFrame = true;
  let renderRequested = true;
  orbit.addEventListener('change', () => { renderRequested = true; });
  orbit.addEventListener('start', () => { automaticFrame = false; });
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    renderer.shadowMap.needsUpdate = true;
    renderRequested = true;
  });

  function updateBounds() {
    root.updateMatrixWorld(true);
    bounds.setFromObject(root).getCenter(target);
    key.target.position.copy(root.position);
    key.position.copy(root.position).add(keyOffset);
    renderer.shadowMap.needsUpdate = true;
    renderRequested = true;
  }

  function frameDistance(direction) {
    right.crossVectors(camera.up, direction).normalize();
    up.crossVectors(direction, right);
    const vertical = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const fillRatio = .82;
    let distance = orbit.minDistance;
    for (const { mesh, points } of meshBounds) {
      for (const point of points) {
        corner.copy(point).applyMatrix4(mesh.matrixWorld).sub(target);
        const depth = corner.dot(direction);
        const height = Math.abs(corner.dot(up)) / vertical;
        const width = Math.abs(corner.dot(right)) / (vertical * camera.aspect);
        distance = Math.max(distance, depth + Math.max(height, width) / fillRatio);
      }
    }
    return distance;
  }

  function resetView() {
    automaticFrame = true;
    updateBounds();
    orbit.target.copy(target);
    camera.position.copy(target).addScaledVector(offset, frameDistance(offset));
    orbit.update();
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = host;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    renderRequested = true;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (automaticFrame) {
      view.subVectors(camera.position, orbit.target).normalize();
      camera.position.copy(target).addScaledVector(view, frameDistance(view));
      orbit.update();
    }
  }

  const base = { boom: boom.rotation.z, stick: stick.rotation.z, bucket: bucket.rotation.z };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resetView();
  resize();

  let last = performance.now();
  let frame;
  let movement = null;
  const deltaTarget = new THREE.Vector3();
  const clamp = THREE.MathUtils.clamp;

  function tick(time) {
    const end = movement ? Math.min(time, movement.until) : last;
    const dt = Math.max(0, end - last) / 1000;
    last = Math.max(last, time);
    if (movement && dt) {
      const { code, speed, duration } = movement;
      if (code === 1 || code === 2) {
        const travel = (code === 1 ? 1 : -1) * dt * calibration.travelPerSecond * speed;
        root.position.x = clamp(root.position.x + Math.cos(root.rotation.y) * travel, ...calibration.travelBounds);
        root.position.z = clamp(root.position.z - Math.sin(root.rotation.y) * travel, ...calibration.travelBounds);
      }
      if (code === 3 || code === 4) root.rotation.y += (code === 3 ? 1 : -1) * dt * calibration.yawPerSecond * speed;
      if (code === 5 || code === 6) boom.rotation.z = clamp(boom.rotation.z + (code === 5 ? 1 : -1) * dt * calibration.boomPerSecond, ...calibration.boomBounds);
      if (code === 7 || code === 8) bucket.rotation.z = clamp(bucket.rotation.z + (code === 7 ? 1 : -1) * dt * calibration.bucketPerSecond, ...calibration.bucketBounds);
      if (code === 10 || code === 11) turret.rotation.y += (code === 10 ? 1 : -1) * dt * calibration.turretPerSecond;
      if (code >= 12 && code <= 14) {
        const angle = code === 14 ? Math.PI * 2 : code === 12 ? Math.PI / 2 : -Math.PI / 2;
        root.rotation.y += angle * dt * 1000 / duration;
      }
      if (code === 15 || code === 16) {
        const direction = code === 15 ? -1 : 1;
        stick.rotation.z = clamp(stick.rotation.z + direction * dt * calibration.stickPerSecond, ...calibration.stickBounds);
        bucket.rotation.z = clamp(bucket.rotation.z + direction * dt * calibration.bucketPerSecond, ...calibration.bucketBounds);
      }

      updateBounds();
      deltaTarget.subVectors(target, orbit.target);
      camera.position.add(deltaTarget);
      orbit.target.copy(target);
      if (automaticFrame) {
        const distance = view.subVectors(camera.position, target).length();
        view.normalize();
        const fittedDistance = frameDistance(view);
        const adjustedDistance = Math.max(fittedDistance, THREE.MathUtils.lerp(distance, fittedDistance, Math.min(dt * 6, 1)));
        camera.position.copy(target).addScaledVector(view, adjustedDistance);
      }
    }
    if (movement && time >= movement.until) movement = null;
    orbit.update();
    if (renderRequested) {
      const distance = view.subVectors(camera.position, orbit.target).length();
      const fitted = frameDistance(view.normalize());
      if (distance < fitted) camera.position.copy(orbit.target).addScaledVector(view, fitted);
      renderer.render(scene, camera);
      renderRequested = false;
    }
    frame = requestAnimationFrame(tick);
  }
  frame = requestAnimationFrame(tick);

  return {
    move(code, duration = 400, speed = 1) {
      const now = performance.now();
      movement = code === 9 ? null : { code, speed, duration, until: now + duration };
      last = now;
    },
    continueMotion(code) {
      const now = performance.now();
      if (movement?.code === code && movement.until === Infinity) return;
      movement = { code, speed: 1, duration: 1, until: Infinity };
      last = now;
    },
    stop() { movement = null; },
    resetView,
    setLights(enabled) {
      updateLights(enabled);
      renderRequested = true;
    },
    resetPose() {
      movement = null;
      updateLights(false);
      root.position.set(0, 0, 0);
      root.rotation.set(0, 0, 0);
      turret.rotation.y = 0;
      boom.rotation.z = base.boom;
      stick.rotation.z = base.stick;
      bucket.rotation.z = base.bucket;
      resetView();
    },
    dispose() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      orbit.dispose();
      key.shadow.dispose();
      const materials = new Set();
      scene.traverse(object => {
        object.geometry?.dispose();
        if (object.material) materials.add(object.material);
      });
      for (const material of materials) {
        material.map?.dispose();
        material.dispose();
      }
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
