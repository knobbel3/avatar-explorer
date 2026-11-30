import * as THREE from "three";
import type { Roblox3DLightingMode } from "./types";

/**
 * Creates a THREE.Color whose raw RGB channels match the hex literal without
 * sRGB->Linear conversion, replicating Three.js r137's gamma-space lighting
 * used by Roblox's Thumbnails3d.js inside Three.js r187+.
 */
export function rawHexColor(hex: number): THREE.Color {
  return new THREE.Color().setHex(hex, THREE.LinearSRGBColorSpace);
}

/**
 * Legacy r137 WebGLLights multiplied both AmbientLight and DirectionalLight
 * intensities by Math.PI when physicallyCorrectLights === false, cancelling
 * out RECIPROCAL_PI in BRDF_Lambert. Three.js r155+ removed that factor.
 */
const LEGACY_LIGHT_INTENSITY = Math.PI;

export interface RobloxLightingRig {
  readonly mode: Roblox3DLightingMode;
  dispose(): void;
}

/**
 * Exact port of Roblox's Thumbnails3d.js lighting function (sF).
 *
 * - "static" (default on Roblox profile & /my/avatar, useDynamicLighting=false):
 *     AmbientLight(0x878780)
 *     Key DirectionalLight(0xacacac) from (-0.671597898, 0.671597898, 0.312909544)
 *     Fill DirectionalLight(0x444444) from the opposite direction
 *
 * - "dynamic" (useDynamicLighting=true, camera-attached studio rig):
 *     AmbientLight(0x444444)
 *     3 camera-local DirectionalLights (0xd4d4d4, 0xacacac, 0xacacac) targeting camera
 */
export function attachRobloxLighting(
  scene: THREE.Scene,
  camera: THREE.Camera,
  mode: Roblox3DLightingMode
): RobloxLightingRig {
  const attached: Array<{ parent: THREE.Object3D; light: THREE.Light }> = [];

  const add = (parent: THREE.Object3D, light: THREE.Light) => {
    parent.add(light);
    attached.push({ parent, light });
  };

  if (mode === "dynamic") {
    const ambient = new THREE.AmbientLight(rawHexColor(0x444444), LEGACY_LIGHT_INTENSITY);
    add(camera, ambient);

    const key = new THREE.DirectionalLight(rawHexColor(0xd4d4d4), LEGACY_LIGHT_INTENSITY);
    key.target = camera;
    key.position.set(-7.5, 0.5, -6).normalize();
    add(camera, key);

    const rim = new THREE.DirectionalLight(rawHexColor(0xacacac), LEGACY_LIGHT_INTENSITY);
    rim.target = camera;
    rim.position.set(20, 4, 0).normalize();
    add(camera, rim);

    const front = new THREE.DirectionalLight(rawHexColor(0xacacac), LEGACY_LIGHT_INTENSITY);
    front.target = camera;
    front.position.set(0, 1, 1).normalize();
    add(camera, front);
  } else {
    const ambient = new THREE.AmbientLight(rawHexColor(0x878780), LEGACY_LIGHT_INTENSITY);
    add(scene, ambient);

    const key = new THREE.DirectionalLight(rawHexColor(0xacacac), LEGACY_LIGHT_INTENSITY);
    key.position.set(-0.671597898, 0.671597898, 0.312909544).normalize();
    add(scene, key);

    const fill = new THREE.DirectionalLight(rawHexColor(0x444444), LEGACY_LIGHT_INTENSITY);
    fill.position.copy(key.position).negate().normalize();
    add(scene, fill);
  }

  return {
    mode,
    dispose() {
      for (const { parent, light } of attached) {
        parent.remove(light);
        light.dispose();
      }
      attached.length = 0;
    },
  };
}
