import assert from "node:assert/strict";
import test from "node:test";
import { bodyPoseKey, parseBodyAnimation, referenceBodyPose, sampleBodyAnimation } from "./body-animation";
import { cframeFromEulerYXZ, identityCFrame, type RbxCFrame, type RbxInstance } from "./types";

function pose(name: string, transform: RbxCFrame, children: RbxInstance[] = []): RbxInstance {
  return { id: 1, className: "Pose", name, properties: { CFrame: transform }, children };
}

function sequence(easingStyle = 0): RbxInstance {
  const frame = (time: number, x: number, rotation: number): RbxInstance => ({
    id: time + 10,
    className: "Keyframe",
    name: `Frame${time}`,
    properties: { Time: time },
    children: [
      pose("HumanoidRootPart", identityCFrame(), [
        pose("LowerTorso", identityCFrame(), [
          {
            ...pose("UpperTorso", cframeFromEulerYXZ(0, rotation, 0, { x, y: 0, z: 0 })),
            properties: { CFrame: cframeFromEulerYXZ(0, rotation, 0, { x, y: 0, z: 0 }), EasingStyle: easingStyle },
          },
        ]),
      ]),
    ],
  });
  return {
    id: 0,
    className: "KeyframeSequence",
    name: "Synthetic",
    properties: { Loop: true },
    children: [frame(0, 0, 0), frame(2, 2, Math.PI / 2)],
  };
}

test("body animation interpolates position and orientation and loops", () => {
  const animation = parseBodyAnimation(sequence(), "R15");
  const key = bodyPoseKey("LowerTorso", "UpperTorso");
  const halfway = sampleBodyAnimation(animation, 1).get(key);
  assert.ok(halfway);
  assert.equal(halfway.position.x, 1);
  assert.ok(Math.abs(halfway.rotation[0] - Math.SQRT1_2) < 1e-6);
  assert.ok(Math.abs(halfway.rotation[2] - Math.SQRT1_2) < 1e-6);
  assert.deepEqual(sampleBodyAnimation(animation, 3).get(key), halfway);
  assert.equal(referenceBodyPose(animation, 2).get(key)?.position.x, 2);
});

test("unsupported easing is reported rather than silently approximated", () => {
  const animation = parseBodyAnimation(sequence(3), "R15");
  assert.equal(animation.unsupportedInterpolation, true);
  assert.throws(() => sampleBodyAnimation(animation, 0.5), /unsupported easing/);
  assert.equal(referenceBodyPose(animation, 1).get(bodyPoseKey("LowerTorso", "UpperTorso"))?.position.x, 0);
});

test("container pose weights do not mark playable body tracks as unsupported", () => {
  const clip = sequence();
  for (const frame of clip.children) {
    frame.children[0].properties.Weight = 0;
  }
  const animation = parseBodyAnimation(clip, "R15");
  assert.equal(animation.unsupported.weights, false);
  assert.equal(animation.unsupportedInterpolation, false);
  assert.equal(sampleBodyAnimation(animation, 1).get(bodyPoseKey("LowerTorso", "UpperTorso"))?.position.x, 1);
});

test("partial playback retains linear body tracks and reports facial, easing, and weighted tracks", () => {
  const clip = sequence();
  for (const [index, frame] of clip.children.entries()) {
    const lowerTorso = frame.children[0].children[0];
    const easedLeg = pose("LeftUpperLeg", identityCFrame(index * 2));
    easedLeg.properties.EasingStyle = 3;
    const weightedLeg = pose("RightUpperLeg", identityCFrame(index));
    weightedLeg.properties.Weight = 0.5;
    lowerTorso.children.push(easedLeg, weightedLeg);
    lowerTorso.children[0].children.push({
      id: 100 + index,
      className: "NumberPose",
      name: "SyntheticFacialControl",
      properties: { Value: index },
      children: [],
    });
  }
  const animation = parseBodyAnimation(clip, "R15");
  assert.deepEqual(animation.unsupported, {
    easing: true,
    weights: true,
    facial: true,
    curves: false,
    poses: false,
  });
  assert.throws(() => sampleBodyAnimation(animation, 1), /unsupported easing/);
  const partial = sampleBodyAnimation(animation, 1, { allowPartial: true });
  assert.equal(partial.get(bodyPoseKey("LowerTorso", "UpperTorso"))?.position.x, 1);
  assert.equal(partial.has(bodyPoseKey("LowerTorso", "LeftUpperLeg")), false);
  assert.equal(partial.has(bodyPoseKey("LowerTorso", "RightUpperLeg")), false);
  assert.equal(referenceBodyPose(animation, 2).get(bodyPoseKey("LowerTorso", "LeftUpperLeg"))?.position.x, 2);
});
