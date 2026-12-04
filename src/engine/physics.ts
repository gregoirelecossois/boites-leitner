import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PHYS } from '../config';

export { RAPIER };

export class Physics {
  world!: RAPIER.World;
  readonly dt = 1 / 60;
  private acc = 0;

  static async create(): Promise<Physics> {
    await RAPIER.init();
    const p = new Physics();
    p.world = new RAPIER.World({ x: 0, y: PHYS.gravity, z: 0 });
    p.world.timestep = p.dt;
    return p;
  }

  /** Avance la simulation à pas fixe. */
  step(delta: number, before: (dt: number) => void, after: (dt: number) => void) {
    this.acc += Math.min(delta, 0.1);
    let n = 0;
    while (this.acc >= this.dt && n < 6) {
      before(this.dt);
      this.world.step();
      after(this.dt);
      this.acc -= this.dt;
      n++;
    }
  }

  fixedBox(hx: number, hy: number, hz: number, pos: THREE.Vector3Like, quat?: THREE.Quaternion, friction = 0.7) {
    const d = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(pos.x, pos.y, pos.z).setFriction(friction).setRestitution(0.1);
    if (quat) d.setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w });
    return this.world.createCollider(d);
  }

  removeCollider(c: RAPIER.Collider) {
    this.world.removeCollider(c, false);
  }
}

const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();

/** Pilote un corps dynamique vers une pose cible (ressort amorti) : saisie « physique ». */
export function driveBody(
  body: RAPIER.RigidBody,
  target: THREE.Vector3,
  targetQuat: THREE.Quaternion,
  stiffness = 14,
  maxSpeed = 22,
  rotStiffness = 12,
) {
  const p = body.translation();
  let vx = (target.x - p.x) * stiffness;
  let vy = (target.y - p.y) * stiffness;
  let vz = (target.z - p.z) * stiffness;
  const s = Math.hypot(vx, vy, vz);
  if (s > maxSpeed) {
    vx *= maxSpeed / s;
    vy *= maxSpeed / s;
    vz *= maxSpeed / s;
  }
  body.setLinvel({ x: vx, y: vy, z: vz }, true);
  const r = body.rotation();
  _q.set(r.x, r.y, r.z, r.w);
  _q2.copy(targetQuat).multiply(_q.invert());
  if (_q2.w < 0) _q2.set(-_q2.x, -_q2.y, -_q2.z, -_q2.w);
  const w = Math.min(1, _q2.w);
  const angle = 2 * Math.acos(w);
  // w peut dépasser 1 d'un cheveu (arrondis) : sans ce garde-fou, NaN figeait l'objet
  const sinHalf = Math.sqrt(Math.max(0, 1 - w * w));
  if (sinHalf < 1e-4) body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  else {
    const k = Math.min(angle * rotStiffness, 18) / sinHalf;
    body.setAngvel({ x: _q2.x * k, y: _q2.y * k, z: _q2.z * k }, true);
  }
}

export function syncObject(obj: THREE.Object3D, body: RAPIER.RigidBody) {
  const p = body.translation();
  const r = body.rotation();
  obj.position.set(p.x, p.y, p.z);
  obj.quaternion.set(r.x, r.y, r.z, r.w);
}
