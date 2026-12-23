/**
 * Scene objects for one gloved hand: the skinned glove (wash + ink hull, two draw calls
 * on shared geometry) and its bones.
 *
 *   rig.object            add to a camera-relative group (rig space)
 *   rig.setPose(sample)   joint rotations (right-hand data, mirrored here)
 *   rig.place(p)          wrist position, forearm and palm orientation
 */

import { Bone, type BufferGeometry, Group, Quaternion, Skeleton, SkinnedMesh } from "three";
import { HALF_JOINTS, type HandQuality, buildHandGeometry, halfWay, sculptRotations } from "./geometry";
import type { HandPlacement } from "./ik";
import type { PoseSample } from "./poses";
import { BONES, type BoneName, JOINTS, type JointRotations, type Side, mirrorQuaternion } from "./skeleton";
import { type HandMaterials, createHandMaterials, disposeHandMaterials } from "./style";

export interface HandRig {
  side: Side;
  object: Group;
  mesh: SkinnedMesh;
  bones: Record<BoneName, Bone>;
  materials: HandMaterials;
  setPose(pose: Pick<PoseSample, "rotations">): void;
  /** Wrist position, forearm and palm (hand-frame) orientations, rig space. */
  place(p: Pick<HandPlacement, "wrist" | "forearm" | "hand">): void;
  dispose(): void;
}

export function createHandRig(side: Side, quality: HandQuality = "full", materials?: HandMaterials): HandRig {
  const ownMaterials = !materials;
  const mats = materials ?? createHandMaterials(quality);
  const geometry: BufferGeometry = buildHandGeometry(side, quality);
  const count = geometry.index!.count;
  geometry.addGroup(0, count, 0);
  geometry.addGroup(0, count, 1);

  const left = side === "left";
  const bones = {} as Record<BoneName, Bone>;
  const rest = {} as Record<BoneName, Quaternion>;
  const list: Bone[] = [];
  for (const def of BONES) {
    const b = new Bone();
    b.name = def.name;
    const [x, y, z] = def.position;
    b.position.set(left ? -x : x, y, z);
    rest[def.name] = left ? mirrorQuaternion(def.rest) : def.rest.clone();
    b.quaternion.copy(rest[def.name]);
    if (def.parent) bones[def.parent].add(b);
    bones[def.name] = b;
    list.push(b);
  }
  // Half-way bones sit at each joint beside the real one, turned half as far.
  const half = HALF_JOINTS.map((j) => {
    const b = new Bone();
    b.name = `${j}Half`;
    b.position.copy(bones[j].position);
    bones[j].parent!.add(b);
    list.push(b);
    return b;
  });

  const tmp = new Quaternion();
  const inv = new Quaternion();
  const setRotations = (rot: JointRotations) => {
    for (const j of JOINTS) {
      if (j === "wrist") continue; // the wrist comes from place()
      if (left) mirrorQuaternion(rot[j], tmp);
      else tmp.copy(rot[j]);
      bones[j].quaternion.copy(rest[j]).multiply(tmp);
      const h = HALF_JOINTS.indexOf(j);
      half[h].quaternion.copy(rest[j]).multiply(halfWay(tmp, inv));
    }
  };

  const mesh = new SkinnedMesh(geometry, [mats.fill, mats.outline]);
  mesh.name = `${side}-glove`;
  // The bind-pose bounds do not follow the bones; two small meshes are
  // cheaper to draw than to cull correctly.
  mesh.frustumCulled = false;
  mesh.add(bones.forearm);
  // Half-way bones turn with the joint from its rest frame, so bind them at
  // the pose the glove was sculpted in.
  setRotations(sculptRotations());
  mesh.bind(new Skeleton(list));

  const object = new Group();
  object.name = `${side}-hand`;
  object.add(mesh);

  return {
    side,
    object,
    mesh,
    bones,
    materials: mats,
    setPose(pose) {
      setRotations(pose.rotations);
    },
    place({ wrist, forearm, hand }) {
      bones.forearm.position.copy(wrist);
      bones.forearm.quaternion.copy(forearm);
      bones.wrist.quaternion.copy(inv.copy(forearm).invert()).multiply(hand);
    },
    dispose() {
      geometry.dispose();
      mesh.skeleton.dispose();
      if (ownMaterials) disposeHandMaterials(mats);
    },
  };
}
