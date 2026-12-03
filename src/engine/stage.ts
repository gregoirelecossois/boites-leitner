// Rendu Three.js : renderer, caméra (cadrage auto, panoramique, zoom), lumières.
import * as THREE from 'three';

export class Stage {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  sun: THREE.DirectionalLight;
  /** Ce que la caméra doit cadrer (mis à jour par la boîte). */
  frame = { width: 8, depth: 2, centerZ: 0.3 };
  panX = 0;
  zoom = 1;
  private panTarget = 0;
  private zoomTarget = 1;
  private parallax = new THREE.Vector2();
  private parallaxTarget = new THREE.Vector2();
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private first = true;
  visibleHalfW = 4;
  maxPan = 0;
  elevation = THREE.MathUtils.degToRad(42);

  constructor(public canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);

    this.camera = new THREE.PerspectiveCamera(34, 1, 0.05, 80);
    this.scene.add(this.camera);
    this.scene.fog = new THREE.Fog(0xf9dfe3, 16, 34);

    const hemi = new THREE.HemisphereLight(0xfff0f4, 0xe9d3c0, 1.5);
    this.scene.add(hemi);
    this.sun = new THREE.DirectionalLight(0xfff0dd, 2.1);
    this.sun.position.set(-5, 11, 7);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.sun.shadow.radius = 5;
    const sc = this.sun.shadow.camera;
    sc.left = -9;
    sc.right = 9;
    sc.top = 9;
    sc.bottom = -9;
    sc.near = 1;
    sc.far = 30;
    this.scene.add(this.sun, this.sun.target);
    const fill = new THREE.DirectionalLight(0xffe2ec, 0.55);
    fill.position.set(6, 4, 6);
    this.scene.add(fill);

    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setPointerParallax(nx: number, ny: number) {
    this.parallaxTarget.set(nx, ny);
  }
  panBy(dx: number) {
    this.panTarget = THREE.MathUtils.clamp(this.panTarget + dx, -this.maxPan, this.maxPan);
  }
  panTo(x: number) {
    this.panTarget = THREE.MathUtils.clamp(x, -this.maxPan, this.maxPan);
  }
  zoomBy(f: number) {
    this.zoomTarget = THREE.MathUtils.clamp(this.zoomTarget * f, 0.55, 1.35);
  }

  /** Calcule la pose idéale de la caméra. */
  update(dt: number) {
    const cam = this.camera;
    const aspect = cam.aspect;
    const vHalf = THREE.MathUtils.degToRad(cam.fov / 2);
    const hHalf = Math.atan(Math.tan(vHalf) * aspect);
    // en portrait on ne cadre que ~3 compartiments : on peut faire glisser la vue
    const portrait = aspect < 0.85;
    this.elevation = THREE.MathUtils.degToRad(portrait ? 58 : 42);
    const wantW = portrait ? Math.min(this.frame.width + 1.4, 3.5) : this.frame.width + 1.2;
    const distW = wantW / 2 / Math.tan(hHalf);
    const wantH = this.frame.depth * Math.sin(this.elevation) + (portrait ? 1.6 : 2.6);
    const distH = wantH / 2 / Math.tan(vHalf);
    const dist = Math.max(distW, distH, 6) * this.zoom;

    this.zoom += (this.zoomTarget - this.zoom) * Math.min(1, dt * 8);
    this.visibleHalfW = dist * Math.tan(hHalf);
    this.maxPan = Math.max(0, this.frame.width / 2 + 0.9 - this.visibleHalfW);
    this.panTarget = THREE.MathUtils.clamp(this.panTarget, -this.maxPan, this.maxPan);
    this.panX += (this.panTarget - this.panX) * Math.min(1, dt * 12);
    this.parallax.lerp(this.parallaxTarget, Math.min(1, dt * 2));

    const look = new THREE.Vector3(this.panX, 0.25, this.frame.centerZ + (portrait ? 0.15 : 0.35));
    const pos = new THREE.Vector3(
      look.x + this.parallax.x * 0.25,
      look.y + Math.sin(this.elevation) * dist + this.parallax.y * 0.12,
      look.z + Math.cos(this.elevation) * dist,
    );
    const k = this.first ? 1 : Math.min(1, dt * 4);
    this.first = false;
    this.camPos.lerp(pos, k);
    this.camLook.lerp(look, k);
    cam.position.copy(this.camPos);
    cam.lookAt(this.camLook);
    this.sun.target.position.set(this.panX, 0, this.frame.centerZ);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  /** Rayon depuis des coordonnées écran. */
  ray(clientX: number, clientY: number): THREE.Raycaster {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, this.camera);
    return rc;
  }

  /** Pose « devant les yeux » : carte bien visible face à la caméra. */
  /** fill : part de la hauteur d'écran ; wFill : part maximale de la largeur. */
  frontPose(cardW: number, cardH: number, fill = 0.62, yShift = 0.05, wFill = Math.min(0.92, fill * 1.4)) {
    const cam = this.camera;
    cam.updateMatrixWorld();
    const vHalf = THREE.MathUtils.degToRad(cam.fov / 2);
    const tanV = Math.tan(vHalf);
    const tanH = tanV * cam.aspect;
    const dH = cardH / 2 / (tanV * fill);
    const dW = cardW / 2 / (tanH * wFill);
    const d = Math.max(dH, dW);
    const pos = new THREE.Vector3(0, yShift * d * tanV * 2, -d).applyMatrix4(cam.matrixWorld);
    return { pos, quat: cam.quaternion.clone(), dist: d };
  }
}
