import * as THREE from "three";

export type RobloxAlphaMode = "overlay" | "tintmask" | "transparent" | "opaque";

export interface RobloxMaterialUserData {
  rbx_alphamode?: RobloxAlphaMode | string;
  rbx_color?: THREE.Color;
  rbx_doublesided?: boolean;
  rbx_has_tint_or_transparent?: boolean;
  rbx_blend_mode?: 0 | 1 | 2;
}

/**
 * Default Roblox map_fragment override (from Thumbnails3d.js sh):
 * Composites RGBA textures over the base Kd color using alpha blending instead of
 * stock Three.js's multiplicative `diffuseColor *= sampledDiffuseColor`, which turns
 * avatars with dark or zero Kd (e.g. Really Black skin or SurfaceAppearance parts) black.
 */
const ROBLOX_DEFAULT_MAP_FRAGMENT = /* glsl */ `
#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  diffuseColor.rgb = mix( diffuseColor.rgb, sampledDiffuseColor.rgb, sampledDiffuseColor.a );
#endif
`;

/**
 * SurfaceAppearance / transparent / rbx_color map_fragment override (from Thumbnails3d.js sL):
 * - rbxBlendMode == 0: transparent or untinted surface (diffuseColor.rgb = sampled * rbxColor)
 * - rbxBlendMode == 1: tintmask (mix(sampled, sampled * rbxColor, sampled.a))
 * - rbxBlendMode == 2: overlay  (mix(diffuseColor, sampled * rbxColor, sampled.a))
 */
const ROBLOX_SURFACE_MAP_FRAGMENT = /* glsl */ `
#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  vec3 tintAlbedo = sampledDiffuseColor.rgb * rbxColor;
  if ( rbxBlendMode == 0 ) {
    diffuseColor.rgb = tintAlbedo;
  } else if ( rbxBlendMode == 1 ) {
    diffuseColor.rgb = mix( sampledDiffuseColor.rgb, tintAlbedo, sampledDiffuseColor.a );
  } else {
    diffuseColor.rgb = mix( diffuseColor.rgb, tintAlbedo, sampledDiffuseColor.a );
  }
  #ifdef USE_ALPHATEST
    diffuseColor.a = sampledDiffuseColor.a;
  #endif
#endif
`;

const ROBLOX_CLOTHING_MAP_FRAGMENT = /* glsl */ `
#ifdef USE_MAP
  vec4 clothingColor = texture2D( rbxClothingMap, vMapUv );
  float clothingAlpha = clothingColor.a * rbxBaseOpacity;
  float combinedAlpha = clothingAlpha + diffuseColor.a * ( 1.0 - clothingColor.a );
  diffuseColor.rgb = ( clothingColor.rgb * clothingAlpha
    + diffuseColor.rgb * diffuseColor.a * ( 1.0 - clothingColor.a ) ) / max( combinedAlpha, 0.00001 );
  diffuseColor.a = combinedAlpha;
#endif
`;

/**
 * Roblox roughnessMap override (from Thumbnails3d.js sh):
 * Uses green channel directly with 0.045 lower clamp.
 */
const ROBLOX_ROUGHNESSMAP_FRAGMENT = /* glsl */ `
float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );
  roughnessFactor = max( 0.045, texelRoughness.g );
#endif
`;

/**
 * Roblox metalnessMap override (from Thumbnails3d.js sh):
 * Explicitly forces metalnessFactor = 0.0 because the 3D thumbnail viewer has no
 * environment cubemap; metallic materials would otherwise render pitch black.
 */
const ROBLOX_METALNESSMAP_FRAGMENT = /* glsl */ `
float metalnessFactor = metalness;
#ifdef USE_METALNESSMAP
  metalnessFactor = 0.0;
#endif
`;

export function hasRobloxEmission(material: THREE.Material): boolean {
  const std = material as THREE.MeshStandardMaterial;
  return Boolean(
    std.emissiveMap &&
      std.emissive &&
      Math.max(std.emissive.r, std.emissive.g, std.emissive.b) > 0
  );
}

/**
 * Patches a MeshStandardMaterial in-place with Roblox's exact Thumbnails3d.js
 * shader chunks (adapted to Three.js r187 per-map UV varyings).
 */
export function patchRobloxStandardMaterial(
  material: THREE.MeshStandardMaterial,
  options?: {
    isTransparentOrVertexAlpha?: boolean;
    applyTextureAlpha?: boolean;
    clothingTexture?: THREE.Texture | null;
  }
): THREE.MeshStandardMaterial {
  const userData = (material.userData ?? {}) as RobloxMaterialUserData;
  const rbxColor = userData.rbx_color;
  const isTransparent = Boolean(options?.isTransparentOrVertexAlpha);
  const applyTextureAlpha = Boolean(options?.applyTextureAlpha);
  const clothingTexture = options?.clothingTexture;
  const useSurfaceMode = isTransparent || Boolean(rbxColor);

  let blendMode: 0 | 1 | 2 = 0;
  if (useSurfaceMode) {
    const alphaMode = (userData.rbx_alphamode || "overlay").toLowerCase();
    if (rbxColor && alphaMode !== "transparent" && alphaMode !== "opaque") {
      blendMode = alphaMode === "tintmask" ? 1 : 2;
    } else {
      blendMode = 0;
    }
  }

  userData.rbx_has_tint_or_transparent = useSurfaceMode;
  userData.rbx_blend_mode = blendMode;
  material.userData = userData;

  const uniformColor = rbxColor
    ? new THREE.Color().setRGB(rbxColor.r, rbxColor.g, rbxColor.b)
    : new THREE.Color().setRGB(1, 1, 1);

  material.onBeforeCompile = (shader) => {
    let mapFragment = ROBLOX_DEFAULT_MAP_FRAGMENT;
    if (useSurfaceMode) {
      shader.uniforms.rbxColor = { value: uniformColor };
      shader.uniforms.rbxBlendMode = { value: blendMode };
      shader.fragmentShader =
        "uniform vec3 rbxColor;\nuniform int rbxBlendMode;\n" + shader.fragmentShader;
      mapFragment = applyTextureAlpha
        ? ROBLOX_SURFACE_MAP_FRAGMENT.replace(
            "  #ifdef USE_ALPHATEST\n    diffuseColor.a = sampledDiffuseColor.a;\n  #endif",
            "  diffuseColor.a *= sampledDiffuseColor.a;"
          )
        : ROBLOX_SURFACE_MAP_FRAGMENT;
    }
    if (clothingTexture) {
      shader.uniforms.rbxClothingMap = { value: clothingTexture };
      shader.fragmentShader = "uniform sampler2D rbxClothingMap;\n" + shader.fragmentShader;
      mapFragment = `float rbxBaseOpacity = diffuseColor.a;\n${mapFragment}\n${ROBLOX_CLOTHING_MAP_FRAGMENT}`;
    }
    shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", mapFragment);

    shader.fragmentShader = shader.fragmentShader
      .replace("#include <roughnessmap_fragment>", ROBLOX_ROUGHNESSMAP_FRAGMENT)
      .replace("#include <metalnessmap_fragment>", ROBLOX_METALNESSMAP_FRAGMENT);
  };

  material.customProgramCacheKey = () => {
    const base = useSurfaceMode
      ? applyTextureAlpha ? "roblox-std-surface-alpha" : "roblox-std-surface"
      : "roblox-std-default";
    return clothingTexture ? `${base}-clothing` : base;
  };

  material.needsUpdate = true;
  return material;
}

// ---------------------------------------------------------------------------
// Roblox Emission + Retro Tonemapper + Bloom Post-Processing Pipeline
// Faithful Three.js r187 port of sA / sR / sI / sM / sL emission pass
// ---------------------------------------------------------------------------

const MDR_RANGE = "4.0";

const TONEMAP_COMMON_GLSL = /* glsl */ `
  // Retro tonemapper (PostFX.h), used for Roblox thumbnails' Compatibility lighting.
  const vec4 TONEMAP_ABCD = vec4(0.88, 0.16, 1.34, 0.028);
  const float TONEMAP_E = 2.18;
  const float MDR_RANGE = ${MDR_RANGE};

  uniform sampler2D tFrame;
  uniform sampler2D tEmission;

  vec3 tonemap(vec3 x) {
    return x * (TONEMAP_ABCD.x * x + TONEMAP_ABCD.y)
      / (x * (TONEMAP_ABCD.x * x + TONEMAP_ABCD.z) + TONEMAP_ABCD.w)
      * TONEMAP_E;
  }

  // Positive root of tonemap(x) = y.
  vec3 inverseTonemap(vec3 y) {
    vec3 a = TONEMAP_ABCD.x * (y - TONEMAP_E);
    vec3 b = TONEMAP_ABCD.z * y - TONEMAP_E * TONEMAP_ABCD.y;
    vec3 c = TONEMAP_ABCD.w * y;
    return (-b - sqrt(max(b * b - 4.0 * a * c, 0.0))) / (2.0 * a);
  }

  // Emission is stored sqrt-encoded over [0, MDR_RANGE] in RGBA8, like Roblox's MDR buffer.
  vec3 sceneColor(vec2 uv) {
    vec3 emission = texture2D(tEmission, uv).rgb;
    return min(inverseTonemap(texture2D(tFrame, uv).rgb) + emission * emission * MDR_RANGE, MDR_RANGE);
  }
`;

const FULLSCREEN_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BRIGHT_PASS_FRAGMENT_SHADER = /* glsl */ `
  ${TONEMAP_COMMON_GLSL}
  uniform vec2 frameTexel;
  varying vec2 vUv;

  vec3 brightPass(vec3 color) {
    float maxColor = max(max(color.r, color.g), color.b);
    return color * (max(maxColor - 2.0, 0.0) / (maxColor + 0.001));
  }

  vec3 brightAt(int x, int y) {
    return brightPass(sceneColor(vUv + vec2(float(x) * 2.0 - 5.0, float(y) * 2.0 - 5.0) * frameTexel));
  }

  void main() {
    vec3 bright[36];
    for (int y = 0; y < 6; y++) {
      for (int x = 0; x < 6; x++) {
        bright[y * 6 + x] = brightAt(x, y);
      }
    }
    vec3 sum = vec3(0.0);
    for (int y = 0; y < 4; y++) {
      for (int x = 0; x < 4; x++) {
        vec3 eroded = min(bright[y * 6 + x], bright[(y + 2) * 6 + x + 2]);
        sum += mix(bright[(y + 1) * 6 + x + 1], eroded, 0.8117);
      }
    }
    gl_FragColor = vec4(sum / 16.0, 1.0);
  }
`;

const BLUR_PASS_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D tInput;
  uniform vec2 step;
  varying vec2 vUv;

  void main() {
    float w0 = exp(-0.5);
    float w1 = exp(-2.0);
    float offset = 1.0 + w1 / (w0 + w1);
    vec4 sum = texture2D(tInput, vUv)
      + (texture2D(tInput, vUv + step * offset) + texture2D(tInput, vUv - step * offset)) * (w0 + w1);
    gl_FragColor = sum / (1.0 + 2.0 * (w0 + w1));
  }
`;

const COMPOSITE_PASS_FRAGMENT_SHADER = /* glsl */ `
  ${TONEMAP_COMMON_GLSL}
  uniform sampler2D tBloom;
  varying vec2 vUv;

  void main() {
    vec3 color = clamp(tonemap(sceneColor(vUv) + texture2D(tBloom, vUv).rgb), 0.0, 1.0);
    // Raise alpha to cover additive glow past the avatar silhouette (premultiplied over black).
    float alpha = max(texture2D(tFrame, vUv).a, max(max(color.r, color.g), color.b));
    gl_FragColor = vec4(color, alpha);
  }
`;

const EMISSION_MAP_OVERRIDE_GLSL = /* glsl */ `
#ifdef USE_EMISSIVEMAP
  vec3 emissiveMapColor = texture2D( emissiveMap, vEmissiveMapUv ).rgb;
  #ifdef USE_MAP
    vec3 colorMap = max( texture2D( map, vMapUv ).rgb, vec3( 1.0 / 255.0 ) );
    #ifdef RBX_TINTED_ALBEDO
      vec3 albedo = diffuseColor.rgb;
    #else
      vec3 albedo = colorMap;
    #endif
    totalEmissiveRadiance *= min( emissiveMapColor / colorMap, 1.0 ) * albedo * albedo;
  #else
    totalEmissiveRadiance *= emissiveMapColor;
  #endif
#endif
`;

const EMISSION_OPAQUE_OVERRIDE_GLSL = /* glsl */ `
gl_FragColor = vec4( sqrt( clamp( totalEmissiveRadiance / ${MDR_RANGE}, 0.0, 1.0 ) ), diffuseColor.a );
`;

interface EmissionTargets {
  width: number;
  height: number;
  frame: THREE.FramebufferTexture;
  emission: THREE.WebGLRenderTarget;
  bright: THREE.WebGLRenderTarget;
  blurred: THREE.WebGLRenderTarget;
  dispose(): void;
}

/**
 * Self-contained composer replicating Roblox's emissive + retro-tonemapper + bloom
 * post-pass for avatars/accessories that contain `emissiveMap` with `Ke > 0`.
 */
export class RobloxEmissionComposer {
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quadGeometry: THREE.BufferGeometry;
  private readonly quadMesh: THREE.Mesh;
  private readonly brightMat: THREE.ShaderMaterial;
  private readonly blurMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;
  private readonly emissionMaterialCache = new Map<
    THREE.Material,
    { material: THREE.Material; version: number }
  >();
  private readonly drawingSize = new THREE.Vector2();
  private readonly origin = new THREE.Vector2(0, 0);
  private readonly savedClearColor = new THREE.Color();
  private targets: EmissionTargets | null = null;

  constructor() {
    this.quadGeometry = new THREE.BufferGeometry();
    this.quadGeometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3)
    );
    this.quadGeometry.setAttribute(
      "uv",
      new THREE.Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2)
    );

    const makePassMat = (
      uniforms: Record<string, THREE.IUniform>,
      fragmentShader: string
    ) =>
      new THREE.ShaderMaterial({
        uniforms,
        vertexShader: FULLSCREEN_VERTEX_SHADER,
        fragmentShader,
        blending: THREE.NoBlending,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });

    this.brightMat = makePassMat(
      {
        tFrame: { value: null },
        tEmission: { value: null },
        frameTexel: { value: new THREE.Vector2() },
      },
      BRIGHT_PASS_FRAGMENT_SHADER
    );
    this.blurMat = makePassMat(
      {
        tInput: { value: null },
        step: { value: new THREE.Vector2() },
      },
      BLUR_PASS_FRAGMENT_SHADER
    );
    this.compositeMat = makePassMat(
      {
        tFrame: { value: null },
        tEmission: { value: null },
        tBloom: { value: null },
      },
      COMPOSITE_PASS_FRAGMENT_SHADER
    );

    this.quadMesh = new THREE.Mesh(this.quadGeometry, this.brightMat);
    this.quadMesh.frustumCulled = false;
  }

  private ensureTargets(width: number, height: number): EmissionTargets {
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));

    if (this.targets && this.targets.width === safeW && this.targets.height === safeH) {
      return this.targets;
    }

    this.targets?.dispose();

    const bloomW = Math.max(1, Math.floor(safeW / 8));
    const bloomH = Math.max(1, Math.floor(safeH / 8));

    const frame = new THREE.FramebufferTexture(safeW, safeH);
    frame.minFilter = THREE.LinearFilter;
    frame.magFilter = THREE.LinearFilter;
    frame.colorSpace = THREE.NoColorSpace;

    const emission = new THREE.WebGLRenderTarget(safeW, safeH, {
      colorSpace: THREE.NoColorSpace,
    });
    const bright = new THREE.WebGLRenderTarget(bloomW, bloomH, {
      depthBuffer: false,
      colorSpace: THREE.NoColorSpace,
    });
    const blurred = new THREE.WebGLRenderTarget(bloomW, bloomH, {
      depthBuffer: false,
      colorSpace: THREE.NoColorSpace,
    });

    this.targets = {
      width: safeW,
      height: safeH,
      frame,
      emission,
      bright,
      blurred,
      dispose() {
        frame.dispose();
        emission.dispose();
        bright.dispose();
        blurred.dispose();
      },
    };
    return this.targets;
  }

  private getEmissionMaterial(source: THREE.Material): THREE.Material {
    let entry = this.emissionMaterialCache.get(source);
    if (!entry) {
      entry = { material: source.clone(), version: -1 };
      this.emissionMaterialCache.set(source, entry);
    }

    const mat = entry.material;
    if (entry.version !== source.version) {
      mat.copy(source);
      entry.version = source.version;
      mat.needsUpdate = true;

      if ("fog" in mat) {
        (mat as THREE.MeshStandardMaterial).fog = false;
      }

      if ("emissive" in mat && (mat as THREE.MeshStandardMaterial).emissive) {
        const stdMat = mat as THREE.MeshStandardMaterial;
        const srcStd = source as THREE.MeshStandardMaterial;
        if (!hasRobloxEmission(source)) {
          stdMat.emissive.setScalar(0);
        }

        const srcUserData = (source.userData ?? {}) as RobloxMaterialUserData;
        const hasTintedAlbedo = Boolean(srcUserData.rbx_has_tint_or_transparent);

        stdMat.onBeforeCompile = (shader, renderer) => {
          srcStd.onBeforeCompile.call(stdMat, shader, renderer);
          const prefix = shader.uniforms.rbxColor ? "#define RBX_TINTED_ALBEDO\n" : "";
          shader.fragmentShader =
            prefix +
            shader.fragmentShader
              .replace("#include <emissivemap_fragment>", EMISSION_MAP_OVERRIDE_GLSL)
              .replace("#include <opaque_fragment>", EMISSION_OPAQUE_OVERRIDE_GLSL);
        };
        stdMat.customProgramCacheKey = () =>
          `${source.customProgramCacheKey()}-roblox-emission-${hasTintedAlbedo ? "tint" : "raw"}`;
      } else if ("color" in mat && (mat as THREE.MeshBasicMaterial).color) {
        (mat as THREE.MeshBasicMaterial).color.setScalar(0);
      }
    }

    return mat;
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    // 1. Suppress direct emissive during the base lit pass
    const savedEmissives = new Map<THREE.MeshStandardMaterial, THREE.Color>();
    const suppressEmissive = (mat: THREE.Material) => {
      if (hasRobloxEmission(mat) && !savedEmissives.has(mat as THREE.MeshStandardMaterial)) {
        const std = mat as THREE.MeshStandardMaterial;
        savedEmissives.set(std, std.emissive.clone());
        std.emissive.setScalar(0);
      }
    };

    scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.material) return;
      if (Array.isArray(mesh.material)) mesh.material.forEach(suppressEmissive);
      else suppressEmissive(mesh.material);
    });

    try {
      renderer.render(scene, camera);
    } finally {
      savedEmissives.forEach((origColor, mat) => mat.emissive.copy(origColor));
      savedEmissives.clear();
    }

    // 2. Capture base framebuffer
    const prevTarget = renderer.getRenderTarget();
    if (prevTarget) {
      this.drawingSize.set(prevTarget.width, prevTarget.height);
    } else {
      renderer.getDrawingBufferSize(this.drawingSize);
    }

    if (this.drawingSize.x <= 0 || this.drawingSize.y <= 0) return;

    const targets = this.ensureTargets(this.drawingSize.x, this.drawingSize.y);
    renderer.copyFramebufferToTexture(targets.frame, this.origin);

    // 3. Render MDR sqrt-encoded emission buffer with full scene depth occlusion
    const prevBackground = scene.background;
    const prevAutoClear = renderer.autoClear;
    renderer.getClearColor(this.savedClearColor);
    const prevClearAlpha = renderer.getClearAlpha();
    const swappedMeshes = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();

    try {
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.material) return;
        swappedMeshes.set(mesh, mesh.material);
        mesh.material = Array.isArray(mesh.material)
          ? mesh.material.map((m) => this.getEmissionMaterial(m))
          : this.getEmissionMaterial(mesh.material);
      });

      scene.background = null;
      renderer.setClearColor(0x000000, 0);
      renderer.autoClear = true;
      renderer.setRenderTarget(targets.emission);
      renderer.render(scene, camera);

      swappedMeshes.forEach((origMat, mesh) => {
        mesh.material = origMat;
      });
      swappedMeshes.clear();

      // 4. 6x6 bright pass at 1/8 resolution
      this.brightMat.uniforms.tFrame.value = targets.frame;
      this.brightMat.uniforms.tEmission.value = targets.emission.texture;
      (this.brightMat.uniforms.frameTexel.value as THREE.Vector2).set(
        1 / targets.width,
        1 / targets.height
      );
      this.quadMesh.material = this.brightMat;
      renderer.setRenderTarget(targets.bright);
      renderer.render(this.quadMesh, this.quadCamera);

      // 5. Separable Gaussian blur (H then V)
      this.quadMesh.material = this.blurMat;
      this.blurMat.uniforms.tInput.value = targets.bright.texture;
      (this.blurMat.uniforms.step.value as THREE.Vector2).set(1 / targets.bright.width, 0);
      renderer.setRenderTarget(targets.blurred);
      renderer.render(this.quadMesh, this.quadCamera);

      this.blurMat.uniforms.tInput.value = targets.blurred.texture;
      (this.blurMat.uniforms.step.value as THREE.Vector2).set(0, 1 / targets.bright.height);
      renderer.setRenderTarget(targets.bright);
      renderer.render(this.quadMesh, this.quadCamera);

      // 6. Retro-tonemapped composite back to screen
      this.compositeMat.uniforms.tFrame.value = targets.frame;
      this.compositeMat.uniforms.tEmission.value = targets.emission.texture;
      this.compositeMat.uniforms.tBloom.value = targets.bright.texture;
      this.quadMesh.material = this.compositeMat;
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = false;
      renderer.render(this.quadMesh, this.quadCamera);
    } finally {
      swappedMeshes.forEach((origMat, mesh) => {
        mesh.material = origMat;
      });
      scene.background = prevBackground;
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
      renderer.setClearColor(this.savedClearColor, prevClearAlpha);
    }
  }

  dispose(): void {
    this.targets?.dispose();
    this.targets = null;
    this.emissionMaterialCache.forEach((entry) => entry.material.dispose());
    this.emissionMaterialCache.clear();
    this.brightMat.dispose();
    this.blurMat.dispose();
    this.compositeMat.dispose();
    this.quadGeometry.dispose();
  }
}
