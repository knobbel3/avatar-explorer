import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { patchRobloxStandardMaterial } from "../shaders";
import { createSurfaceMaterial } from "./three-sync";

async function surface(alphaMode: "transparent" | "opaque", transparency = 0) {
  return createSurfaceMaterial({
    alphaMode,
    transparency,
    overrideTexture: new THREE.Texture(),
    loadTexture: async () => null,
    trackDisposable: () => {},
  });
}

function compileFragment(material: THREE.MeshStandardMaterial) {
  const shader = { uniforms: {}, fragmentShader: "#include <map_fragment>" };
  Reflect.apply(material.onBeforeCompile, material, [shader, null]);
  return shader.fragmentShader;
}

test("transparent SurfaceAppearance combines texture alpha with part opacity", async () => {
  const material = await surface("transparent", 0.25);
  assert.equal(material.transparent, true);
  assert.equal(material.opacity, 0.75);
  assert.match(compileFragment(material), /diffuseColor\.a\s*\*=\s*sampledDiffuseColor\.a/);
  material.dispose();
});

test("transparent SurfaceAppearance enables blending even on an opaque part", async () => {
  const material = await surface("transparent");
  assert.equal(material.transparent, true);
  assert.ok(material.alphaTest > 0 && material.alphaTest < 1 / 255);
  material.dispose();
});

test("small part transparency still enables blending", async () => {
  const material = await surface("opaque", 0.005);
  assert.equal(material.transparent, true);
  assert.equal(material.opacity, 0.995);
  material.dispose();
});

test("untinted overlay textures retain their alpha blend on translucent parts", async () => {
  const material = await createSurfaceMaterial({
    alphaMode: "overlay",
    transparency: 0.25,
    overrideTexture: new THREE.Texture(),
    loadTexture: async () => null,
    trackDisposable: () => {},
  });
  assert.match(compileFragment(material), /mix\( diffuseColor\.rgb, sampledDiffuseColor\.rgb, sampledDiffuseColor\.a \)/);
  material.dispose();
});

test("opaque SurfaceAppearance ignores the texture alpha for color blending", async () => {
  const material = await surface("opaque");
  assert.equal(material.transparent, false);
  assert.equal(material.userData.rbx_blend_mode, 0);
  assert.match(compileFragment(material), /diffuseColor\.rgb = tintAlbedo/);
  material.dispose();
});

test("official transparent material retains its existing alpha-test shader", () => {
  const material = patchRobloxStandardMaterial(new THREE.MeshStandardMaterial(), {
    isTransparentOrVertexAlpha: true,
  });
  const fragment = compileFragment(material);
  assert.match(fragment, /#ifdef USE_ALPHATEST/);
  assert.match(fragment, /diffuseColor\.a = sampledDiffuseColor\.a/);
  assert.doesNotMatch(fragment, /diffuseColor\.a\s*\*=\s*sampledDiffuseColor\.a/);
  material.dispose();
});
