import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { createDefaultOutfitRecipe } from "@/lib/outfit-utils";
import { composeOutfitAvatar, loadBodyAnimation } from "./rig-builder";
import { bodyPoseKey, sampleBodyAnimation, type BodyMotion } from "./body-animation";

const mesh = [
  "version 1.01",
  "1",
  "[0,0,0][0,0,1][0,0,0]",
  "[1,0,0][0,0,1][1,0,0]",
  "[0,1,0][0,0,1][0,1,0]",
].join("\n");

function animationModel(rigType: "R6" | "R15") {
  const rootName = rigType === "R6" ? "Torso" : "LowerTorso";
  const childName = rigType === "R6" ? "Right Arm" : "UpperTorso";
  const frame = (time: number, x: number) => `
    <Item class="Keyframe"><Properties><float name="Time">${time}</float></Properties>
      <Item class="Pose"><Properties><string name="Name">HumanoidRootPart</string></Properties>
        <Item class="Pose"><Properties><string name="Name">${rootName}</string></Properties>
          <Item class="Pose"><Properties>
            <string name="Name">${childName}</string>
            <CoordinateFrame name="CFrame"><X>${x}</X></CoordinateFrame>
          </Properties></Item>
        </Item>
      </Item>
    </Item>`;
  return `<roblox><Item class="KeyframeSequence"><Properties>
    <bool name="Loop">true</bool>
  </Properties>${frame(0, 0)}${frame(2, 2)}</Item></roblox>`;
}

function defaultAnimationResponse(url: string): Response | null {
  if (url.endsWith("/180435571")) return new Response(animationModel("R6"));
  if (url.endsWith("/10921261056") || url.endsWith("/507766388")) {
    return new Response(animationModel("R15"));
  }
  return null;
}

function animationWrapper(assetId: number): string {
  return `<Item class="Animation"><Properties>
    <Content name="AnimationId"><url>rbxassetid://${assetId}</url></Content>
  </Properties></Item>`;
}

function animationFolder(name: string, children: string, className = "Folder"): string {
  return `<Item class="${className}"><Properties><string name="Name">${name}</string></Properties>
    ${children}</Item>`;
}

function r6MotionClip(options: {
  right?: boolean;
  left?: boolean;
  head?: boolean;
  facial?: boolean;
  rightEasing?: number;
  leftWeight?: number;
  rootMotion?: boolean;
  loop?: boolean;
} = {}): string {
  const pose = (name: string, x: number, children = "", extra = "") => `
    <Item class="Pose"><Properties><string name="Name">${name}</string>
      <CoordinateFrame name="CFrame"><X>${x}</X></CoordinateFrame>${extra}
    </Properties>${children}</Item>`;
  const frame = (time: number) => {
    const facial = options.facial
      ? `<Item class="NumberPose"><Properties><string name="Name">SyntheticFace</string>
        <float name="Value">${time}</float></Properties></Item>`
      : "";
    const right = options.right
      ? pose("Right Arm", time * 2, facial,
        options.rightEasing === undefined ? "" : `<token name="EasingStyle">${options.rightEasing}</token>`)
      : "";
    const left = options.left
      ? pose("Left Arm", time * 3, "",
        options.leftWeight === undefined ? "" : `<float name="Weight">${options.leftWeight}</float>`)
      : "";
    const head = options.head ? pose("Head", time * 0.5) : "";
    const torso = pose("Torso", options.rootMotion ? time * 4 : 0, right + left + head);
    return `<Item class="Keyframe"><Properties><float name="Time">${time}</float></Properties>
      ${pose("HumanoidRootPart", 0, torso)}</Item>`;
  };
  return `<roblox><Item class="KeyframeSequence"><Properties><bool name="Loop">${Boolean(options.loop)}</bool></Properties>
    ${frame(0)}${frame(1)}</Item></roblox>`;
}

function formattedHead(meshId: number) {
  return `<roblox>
    <Item class="MeshPart">
      <Properties>
        <string name="Name">Head</string>
        <Content name="MeshId"><url>rbxassetid://${meshId}</url></Content>
        <Vector3 name="InitialSize"><X>2</X><Y>2</Y><Z>2</Z></Vector3>
        <Vector3 name="Size"><X>2</X><Y>1</Y><Z>1</Z></Vector3>
      </Properties>
      <Item class="SurfaceAppearance">
        <Properties><token name="AlphaMode">3</token></Properties>
      </Item>
    </Item>
  </roblox>`;
}

function legacyHead(meshId: number) {
  return `<roblox><Item class="SpecialMesh"><Properties>
    <Content name="MeshId"><url>rbxassetid://${meshId}</url></Content>
  </Properties></Item></roblox>`;
}

class FakeCanvasContext {
  fillCount = 0;
  drawCount = 0;
  fillRect() { this.fillCount++; }
  drawImage() { this.drawCount++; }
  beginPath() {}
  ellipse() {}
  fill() {}
  arc() {}
  stroke() {}
  save() {}
  restore() {}
  translate() {}
  rotate() {}
}

class FakeCanvas {
  width = 0;
  height = 0;
  context = new FakeCanvasContext();
  getContext() { return this.context; }
}

function installCanvasStub() {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      createElement: () => new FakeCanvas(),
    },
  });
  return () => {
    if (descriptor) Object.defineProperty(globalThis, "document", descriptor);
    else Reflect.deleteProperty(globalThis, "document");
  };
}

test("formatted dynamic heads retain their mesh, initial size, and opaque alpha mode", async () => {
  const restoreCanvas = installCanvasStub();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    const defaultAnimation = defaultAnimationResponse(url);
    if (defaultAnimation) return defaultAnimation;
    if (url.includes("/830010?")) return new Response(formattedHead(830011));
    if (url.endsWith("/830010")) return new Response(legacyHead(830012));
    if (url.endsWith("/830011") || url.endsWith("/830012")) return new Response(mesh);
    return new Response(null, { status: 404 });
  };

  const recipe = createDefaultOutfitRecipe("R6");
  recipe.items = [
    { assetId: 830010, assetType: "DynamicHead" },
    { assetId: 830013, assetType: "MoodAnimation", assetTypeId: 78 },
    { assetId: 830014, assetType: "FaceMakeup", assetTypeId: 88 },
  ];
  try {
    const result = await composeOutfitAvatar(recipe);
    const head = result.character.parts.get("Head");
    assert.equal(head?.meshId, 830011);
    assert.deepEqual(head?.initialSize, { x: 2, y: 2, z: 2 });
    assert.equal(head?.surfaceAppearance?.alphaMode, "opaque");
    assert.ok(result.warnings.some((warning) => warning.includes("facial expressions")));
    assert.ok(result.warnings.some((warning) => warning.includes("moods and non-idle")));
    assert.ok(result.warnings.some((warning) => warning.includes("Makeup")));
    result.dispose();
  } finally {
    globalThis.fetch = originalFetch;
    restoreCanvas();
  }
});

test("aborting composition disposes every geometry loaded before scene construction", async () => {
  const restoreCanvas = installCanvasStub();
  const originalFetch = globalThis.fetch;
  const originalClone = THREE.BufferGeometry.prototype.clone;
  const controller = new AbortController();
  let clones = 0;
  let disposals = 0;
  THREE.BufferGeometry.prototype.clone = function () {
    const clone = originalClone.call(this);
    clones++;
    clone.addEventListener("dispose", () => { disposals++; });
    controller.abort();
    return clone;
  };
  globalThis.fetch = async (input) => {
    const url = String(input);
    return defaultAnimationResponse(url) ??
      (url.endsWith("/144080495") ? new Response(null, { status: 404 }) : new Response(mesh));
  };

  try {
    await assert.rejects(
      composeOutfitAvatar(createDefaultOutfitRecipe("R15"), {
        signal: controller.signal,
        cacheScope: "aborted-geometry-test",
      }),
      { name: "AbortError" }
    );
    assert.ok(clones > 0);
    assert.equal(disposals, clones);
  } finally {
    THREE.BufferGeometry.prototype.clone = originalClone;
    globalThis.fetch = originalFetch;
    restoreCanvas();
  }
});

test("R15 classic clothing layers over a custom texture and recovers after an image failure", async () => {
  const restoreCanvas = installCanvasStub();
  const originalFetch = globalThis.fetch;
  const imageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "Image");
  let shirtRequests = 0;
  class FakeImage {
    naturalWidth = 585;
    naturalHeight = 559;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) { queueMicrotask(() => this.onload?.()); }
  }
  Object.defineProperty(globalThis, "Image", { configurable: true, value: FakeImage });

  globalThis.fetch = async (input) => {
    const url = String(input);
    const defaultAnimation = defaultAnimationResponse(url);
    if (defaultAnimation) return defaultAnimation;
    if (url.endsWith("/830040")) {
      return new Response(`<roblox><Item class="MeshPart"><Properties>
        <string name="Name">UpperTorso</string>
        <Content name="MeshId"><url>rbxassetid://830044</url></Content>
        <Content name="TextureID"><url>rbxassetid://830043</url></Content>
      </Properties></Item></roblox>`);
    }
    if (url.endsWith("/830041")) {
      return new Response(`<roblox><Item class="Shirt"><Properties>
        <Content name="ShirtTemplate"><url>rbxassetid://830042</url></Content>
      </Properties></Item></roblox>`);
    }
    if (url.endsWith("/830042")) {
      shirtRequests++;
      return shirtRequests === 1
        ? new Response(null, { status: 503 })
        : new Response("synthetic shirt image");
    }
    if (url.endsWith("/830043") || url.endsWith("/144080495")) {
      return new Response("synthetic image");
    }
    return new Response(mesh);
  };

  const recipe = createDefaultOutfitRecipe("R15");
  recipe.items = [
    { assetId: 830040, assetType: "Torso" },
    { assetId: 830041, assetType: "Shirt" },
  ];
  try {
    const first = await composeOutfitAvatar(recipe);
    const firstTorso = first.bodyGroup.getObjectByName("UpperTorso");
    assert.ok(firstTorso instanceof THREE.Mesh);
    assert.ok(firstTorso.material instanceof THREE.MeshStandardMaterial);
    assert.ok(firstTorso.material.map?.image instanceof FakeImage);
    assert.ok(first.warnings.some((warning) => warning.includes("830042")));
    first.dispose();

    const second = await composeOutfitAvatar(recipe);
    const torso = second.bodyGroup.getObjectByName("UpperTorso");
    assert.ok(torso instanceof THREE.Mesh);
    assert.ok(torso.material instanceof THREE.MeshStandardMaterial);
    assert.ok(torso.material.map?.image instanceof FakeImage);
    const shader: { uniforms: Record<string, { value: unknown }>; fragmentShader: string } = {
      uniforms: {},
      fragmentShader: "#include <map_fragment>",
    };
    Reflect.apply(torso.material.onBeforeCompile, torso.material, [shader, null]);
    const overlay = shader.uniforms.rbxClothingMap?.value;
    assert.ok(overlay instanceof THREE.CanvasTexture);
    assert.equal(overlay.wrapS, THREE.ClampToEdgeWrapping);
    assert.equal(overlay.wrapT, THREE.ClampToEdgeWrapping);
    assert.ok(overlay.image instanceof FakeCanvas);
    assert.equal(overlay.image.context.fillCount, 0);
    assert.ok(overlay.image.context.drawCount > 0);
    assert.match(shader.fragmentShader, /clothingColor\.a/);
    assert.ok(second.warnings.some((warning) => warning.includes("Classic clothing projection is approximate")));
    assert.equal(shirtRequests, 2);
    second.dispose();
  } finally {
    globalThis.fetch = originalFetch;
    if (imageDescriptor) Object.defineProperty(globalThis, "Image", imageDescriptor);
    else Reflect.deleteProperty(globalThis, "Image");
    restoreCanvas();
  }
});

test("a failed formatted head load is retried rather than caching the legacy fallback", async () => {
  const restoreCanvas = installCanvasStub();
  const originalFetch = globalThis.fetch;
  let formattedRequests = 0;
  globalThis.fetch = async (input) => {
    const url = String(input);
    const defaultAnimation = defaultAnimationResponse(url);
    if (defaultAnimation) return defaultAnimation;
    if (url.includes("/830020?")) {
      formattedRequests++;
      return formattedRequests === 1
        ? new Response(null, { status: 503 })
        : new Response(formattedHead(830021));
    }
    if (url.endsWith("/830020")) return new Response(legacyHead(830022));
    if (url.endsWith("/830021") || url.endsWith("/830022")) return new Response(mesh);
    return new Response(null, { status: 404 });
  };

  const recipe = createDefaultOutfitRecipe("R6");
  recipe.items = [{ assetId: 830020, assetType: "DynamicHead" }];
  try {
    const first = await composeOutfitAvatar(recipe);
    assert.equal(first.character.parts.get("Head")?.meshId, 830022);
    assert.ok(first.warnings.some((warning) => warning.includes("source model")));
    first.dispose();

    const second = await composeOutfitAvatar(recipe);
    assert.equal(second.character.parts.get("Head")?.meshId, 830021);
    assert.equal(formattedRequests, 2);
    second.dispose();
  } finally {
    globalThis.fetch = originalFetch;
    restoreCanvas();
  }
});

test("a bad mesh is reported and retried on the next composition", async () => {
  const restoreCanvas = installCanvasStub();
  const originalFetch = globalThis.fetch;
  let meshRequests = 0;
  globalThis.fetch = async (input) => {
    const url = String(input);
    const defaultAnimation = defaultAnimationResponse(url);
    if (defaultAnimation) return defaultAnimation;
    if (url.includes("/830030?")) return new Response(formattedHead(830031));
    if (url.endsWith("/830031")) {
      meshRequests++;
      return new Response(meshRequests === 1 ? "invalid mesh" : mesh);
    }
    return new Response(null, { status: 404 });
  };

  const recipe = createDefaultOutfitRecipe("R6");
  recipe.items = [{ assetId: 830030, assetType: "DynamicHead" }];
  try {
    const first = await composeOutfitAvatar(recipe);
    assert.ok(first.warnings.some((warning) => warning.includes("830031")));
    assert.equal(first.loadedItems, 0);
    first.dispose();

    const second = await composeOutfitAvatar(recipe);
    assert.equal(second.loadedItems, 1);
    assert.ok(second.warnings.every((warning) => !warning.includes("830031")));
    assert.equal(meshRequests, 2);
    second.dispose();
  } finally {
    globalThis.fetch = originalFetch;
    restoreCanvas();
  }
});

test("idle playback updates a body part and its accessory without refetching", async () => {
  const restoreCanvas = installCanvasStub();
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async (input) => {
    requests++;
    const url = String(input);
    const defaultAnimation = defaultAnimationResponse(url);
    if (defaultAnimation) return defaultAnimation;
    if (url.includes("/830050?")) {
      return new Response(`<roblox><Item class="Accessory"><Properties>
        <string name="Name">Synthetic accessory</string>
      </Properties><Item class="Part"><Properties><string name="Name">Handle</string></Properties>
        <Item class="Attachment"><Properties><string name="Name">RightGripAttachment</string></Properties></Item>
        <Item class="SpecialMesh"><Properties>
          <Content name="MeshId"><url>rbxassetid://830051</url></Content>
        </Properties></Item>
      </Item></Item></roblox>`);
    }
    if (url.endsWith("/830051")) return new Response(mesh);
    return new Response(null, { status: 404 });
  };
  const recipe = createDefaultOutfitRecipe("R6");
  recipe.items = [{ assetId: 830050, assetType: "Hat" }];
  try {
    const result = await composeOutfitAvatar(recipe);
    const arm = result.bodyGroup.getObjectByName("Right Arm");
    const accessory = result.accessoriesGroup.children[0];
    assert.ok(arm);
    assert.ok(accessory);
    assert.ok(result.animation);
    const armX = arm.position.x;
    const accessoryX = accessory.position.x;
    const requestsBeforePlayback = requests;
    result.animation.advance(1);
    assert.ok(Math.abs(arm.position.x - armX - 1) < 1e-6);
    assert.ok(Math.abs(accessory.position.x - accessoryX - 1) < 1e-6);
    assert.equal(requests, requestsBeforePlayback);
    const animation = result.animation;
    result.dispose();
    assert.throws(() => animation.advance(0.1), /disposed/);
  } finally {
    globalThis.fetch = originalFetch;
    restoreCanvas();
  }
});

test("asset caches do not reuse a model across authentication scopes", async () => {
  const restoreCanvas = installCanvasStub();
  const originalFetch = globalThis.fetch;
  let version = 1;
  let headRequests = 0;
  globalThis.fetch = async (input) => {
    const url = String(input);
    const defaultAnimation = defaultAnimationResponse(url);
    if (defaultAnimation) return defaultAnimation;
    if (url.includes("/830060?")) {
      headRequests++;
      return new Response(formattedHead(version === 1 ? 830061 : 830062));
    }
    if (url.endsWith("/830061") || url.endsWith("/830062")) return new Response(mesh);
    return new Response(null, { status: 404 });
  };
  const recipe = createDefaultOutfitRecipe("R6");
  recipe.items = [{ assetId: 830060, assetType: "DynamicHead" }];
  try {
    const first = await composeOutfitAvatar(recipe, { cacheScope: "session-a" });
    assert.equal(first.character.parts.get("Head")?.meshId, 830061);
    first.dispose();
    version = 2;
    const second = await composeOutfitAvatar(recipe, { cacheScope: "session-b" });
    assert.equal(second.character.parts.get("Head")?.meshId, 830062);
    assert.equal(headRequests, 2);
    second.dispose();
  } finally {
    globalThis.fetch = originalFetch;
    restoreCanvas();
  }
});

test("an older in-flight asset load cannot populate a newer authentication scope", async () => {
  const restoreCanvas = installCanvasStub();
  const originalFetch = globalThis.fetch;
  let releaseOld!: (response: Response) => void;
  let oldStarted!: () => void;
  const oldRequestStarted = new Promise<void>((resolve) => { oldStarted = resolve; });
  let headRequests = 0;
  globalThis.fetch = async (input) => {
    const url = String(input);
    const defaultAnimation = defaultAnimationResponse(url);
    if (defaultAnimation) return defaultAnimation;
    if (url.includes("/830080?")) {
      headRequests++;
      if (headRequests === 1) {
        oldStarted();
        return new Promise<Response>((resolve) => { releaseOld = resolve; });
      }
      return new Response(formattedHead(830082));
    }
    if (url.endsWith("/830081") || url.endsWith("/830082")) return new Response(mesh);
    return new Response(null, { status: 404 });
  };
  const recipe = createDefaultOutfitRecipe("R6");
  recipe.items = [{ assetId: 830080, assetType: "DynamicHead" }];
  try {
    const oldComposition = composeOutfitAvatar(recipe, { cacheScope: "old-session" });
    await oldRequestStarted;
    const current = await composeOutfitAvatar(recipe, { cacheScope: "new-session" });
    assert.equal(current.character.parts.get("Head")?.meshId, 830082);
    releaseOld(new Response(formattedHead(830081)));
    const old = await oldComposition;
    assert.equal(old.character.parts.get("Head")?.meshId, 830081);
    const again = await composeOutfitAvatar(recipe, { cacheScope: "new-session" });
    assert.equal(again.character.parts.get("Head")?.meshId, 830082);
    assert.equal(headRequests, 2);
    current.dispose();
    old.dispose();
    again.dispose();
  } finally {
    globalThis.fetch = originalFetch;
    restoreCanvas();
  }
});

test("equipped idle uses its thumbnail pose and highest-weight playback clip", async () => {
  const restoreCanvas = installCanvasStub();
  const originalFetch = globalThis.fetch;
  const requested: string[] = [];
  let includeThumbnailKeyframe = true;
  globalThis.fetch = async (input) => {
    const url = String(input);
    requested.push(url);
    const defaultAnimation = defaultAnimationResponse(url);
    if (defaultAnimation) return defaultAnimation;
    if (url.endsWith("/830070")) {
      return new Response(`<roblox>
        <Item class="Folder"><Properties><string name="Name">R15Anim</string></Properties>
          <Item class="StringValue"><Properties><string name="Name">idle</string></Properties>
            <Item class="Animation"><Properties><Content name="AnimationId"><url>rbxassetid://830079</url></Content></Properties></Item>
          </Item>
        </Item>
        <Item class="Folder"><Properties><string name="Name">R6Anim</string></Properties>
        <Item class="StringValue"><Properties><string name="Name">idle</string></Properties>
          <Item class="Animation"><Properties>
            <string name="Name">Animation2</string><Content name="AnimationId"><url>rbxassetid://830072</url></Content>
          </Properties><Item class="NumberValue"><Properties><string name="Name">Weight</string><float name="Value">1</float></Properties></Item></Item>
          <Item class="Animation"><Properties>
            <string name="Name">Animation1</string><Content name="AnimationId"><url>rbxassetid://830071</url></Content>
          </Properties><Item class="NumberValue"><Properties><string name="Name">Weight</string><float name="Value">9</float></Properties></Item></Item>
        </Item>
        <Item class="StringValue"><Properties><string name="Name">pose</string></Properties>
          <Item class="Animation"><Properties><Content name="AnimationId"><url>rbxassetid://830073</url></Content></Properties>
            ${includeThumbnailKeyframe ? '<Item class="NumberValue"><Properties><string name="Name">ThumbnailKeyframe</string><float name="Value">2</float></Properties></Item>' : ""}
          </Item>
        </Item>
      </Item></roblox>`);
    }
    if (url.endsWith("/830071") || url.endsWith("/830073")) {
      return new Response(animationModel("R6"));
    }
    return new Response(null, { status: 404 });
  };
  const recipe = createDefaultOutfitRecipe("R6");
  recipe.items = [{ assetId: 830070, assetType: "IdleAnimation", assetTypeId: 51 }];
  try {
    const result = await composeOutfitAvatar(recipe, { cacheScope: "idle-test" });
    const arm = result.bodyGroup.getObjectByName("Right Arm");
    assert.ok(arm);
    assert.ok(result.animation);
    const referenceX = arm.position.x;
    result.animation.advance(0);
    assert.ok(Math.abs(referenceX - arm.position.x - 2) < 1e-6);
    assert.ok(requested.some((url) => url.endsWith("/830071")));
    assert.ok(requested.some((url) => url.endsWith("/830073")));
    assert.ok(requested.every((url) => !url.endsWith("/830072")));
    assert.ok(requested.every((url) => !url.endsWith("/830079")));
    const firstFrameX = arm.position.x;
    result.dispose();
    includeThumbnailKeyframe = false;
    const defaultPose = await composeOutfitAvatar(recipe, { cacheScope: "idle-test-no-thumbnail" });
    const defaultArm = defaultPose.bodyGroup.getObjectByName("Right Arm");
    assert.ok(defaultArm);
    assert.ok(Math.abs(defaultArm.position.x - firstFrameX) < 1e-6);
    defaultPose.dispose();
  } finally {
    globalThis.fetch = originalFetch;
    restoreCanvas();
  }
});

test("selecting each motion resolves only the requested rig and package folder", async () => {
  const originalFetch = globalThis.fetch;
  const motions: BodyMotion[] = ["idle", "walk", "run", "jump", "fall", "climb", "swim"];
  const models = new Map<number, string>();
  const rigFolder = (rig: "R6" | "R15", base: number) => animationFolder(
    `${rig}Anim`,
    motions.map((motion, index) =>
      animationFolder(motion, animationWrapper(base + index), "StringValue")
    ).join("")
  );
  models.set(840001, `<roblox>${rigFolder("R6", 840100)}${rigFolder("R15", 840200)}</roblox>`);
  models.set(840002, `<roblox>${rigFolder("R15", 840200)}</roblox>`);
  for (const [index] of motions.entries()) {
    models.set(840100 + index, animationModel("R6"));
    models.set(840200 + index, animationModel("R15"));
  }
  const requested: number[] = [];
  globalThis.fetch = async (input) => {
    const id = Number(String(input).match(/\/(\d+)$/)?.[1]);
    requested.push(id);
    const model = models.get(id);
    return model ? new Response(model) : new Response(null, { status: 404 });
  };
  try {
    for (const rig of ["R6", "R15"] as const) {
      for (const [index, motion] of motions.entries()) {
        const result = await loadBodyAnimation(840001, rig, { motion, cacheScope: "motion-package" });
        if (result.status === "error") assert.fail(result.message);
        assert.equal(result.resolvedAssetId, (rig === "R6" ? 840100 : 840200) + index);
        assert.equal(result.animation.rigType, rig);
        assert.equal(result.animation.loop, true);
      }
    }
    const wrongRig = await loadBodyAnimation(840002, "R6", { motion: "walk", cacheScope: "motion-package" });
    assert.equal(wrongRig.status, "error");
    if (wrongRig.status === "error") assert.equal(wrongRig.reason, "incompatible");
    const before = requested.length;
    const wrongMotion = await loadBodyAnimation(840001, "R6", { motion: "emote", cacheScope: "motion-package" });
    assert.equal(wrongMotion.status, "error");
    if (wrongMotion.status === "error") assert.match(wrongMotion.message, /selected emote/i);
    assert.equal(requested.length, before);
    const ambiguous = await loadBodyAnimation(840001, "R6", { cacheScope: "motion-package" });
    assert.equal(ambiguous.status, "error");
    if (ambiguous.status === "error") assert.match(ambiguous.message, /select a specific motion/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("root emote wrappers follow AnimationIds and report facial and unsupported body tracks", async () => {
  const originalFetch = globalThis.fetch;
  const models = new Map<number, string>([
    [840301, `<roblox>${animationWrapper(840302)}</roblox>`],
    [840302, `<roblox><Item class="Animation">${animationFolder(
      "AnimationId",
      "",
      "StringValue"
    ).replace("</Properties>", '<string name="Value">rbxassetid://840303</string></Properties>')}</Item></roblox>`],
    [840303, r6MotionClip({ right: true, left: true, head: true, facial: true, rightEasing: 3, leftWeight: 0.5 })],
    [840304, r6MotionClip({ right: true }).replace(
      "</roblox>",
      '<Item class="CurveAnimation"><Properties /></Item></roblox>'
    )],
  ]);
  globalThis.fetch = async (input) => {
    const id = Number(String(input).match(/\/(\d+)$/)?.[1]);
    const model = models.get(id);
    return model ? new Response(model) : new Response(null, { status: 404 });
  };
  try {
    const result = await loadBodyAnimation(840301, "R6", { motion: "emote", cacheScope: "root-emote" });
    assert.equal(result.status, "partial");
    assert.equal(result.resolvedAssetId, 840303);
    assert.match(result.warnings.join(" "), /facial NumberPose/i);
    assert.match(result.warnings.join(" "), /non-linear easing/i);
    assert.match(result.warnings.join(" "), /pose weights/i);
    const body = sampleBodyAnimation(result.animation, 0.5, { allowPartial: true });
    assert.equal(body.has(bodyPoseKey("Torso", "Right Arm")), false);
    assert.equal(body.has(bodyPoseKey("Torso", "Left Arm")), false);
    assert.equal(body.get(bodyPoseKey("Torso", "Head"))?.position.x, 0.25);

    const curve = await loadBodyAnimation(840304, "R6", { motion: "emote", cacheScope: "curve-partial" });
    assert.equal(curve.status, "partial");
    assert.match(curve.warnings.join(" "), /curve tracks/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("selected clip failures are explicit, retryable, and never replaced with an idle", async () => {
  const originalFetch = globalThis.fetch;
  let deniedRequests = 0;
  let malformedRequests = 0;
  const requests: number[] = [];
  globalThis.fetch = async (input) => {
    const id = Number(String(input).match(/\/(\d+)$/)?.[1]);
    requests.push(id);
    if (id === 840401) {
      deniedRequests++;
      return deniedRequests === 1 ? new Response(null, { status: 403 }) : new Response(animationModel("R6"));
    }
    if (id === 840402) return new Response(null, { status: 404 });
    if (id === 840403) return new Response(null, { status: 503 });
    if (id === 840404) return new Response("unsupported synthetic data");
    if (id === 840405) return new Response("<roblox></roblox>");
    if (id === 840406) return new Response('<roblox><Item class="CurveAnimation"></Item></roblox>');
    if (id === 840407) return new Response(animationModel("R15"));
    if (id === 840408) {
      malformedRequests++;
      return new Response(malformedRequests === 1
        ? '<roblox><Item class="Animation"></Item></roblox>'
        : animationModel("R6"));
    }
    if (id === 840409) return new Response(`<roblox>${animationWrapper(840402)}</roblox>`);
    if (id === 840410) return new Response(
      r6MotionClip({ right: true, rightEasing: 3 }).replaceAll(
        '<string name="Name">Torso</string>',
        '<string name="Name">Torso</string><float name="Weight">0.5</float>'
      )
    );
    return new Response(null, { status: 404 });
  };
  try {
    const failures = [
      [840401, "denied"],
      [840402, "missing"],
      [840403, "unavailable"],
      [840404, "unsupported"],
      [840405, "malformed"],
      [840406, "unsupported"],
      [840407, "incompatible"],
      [840408, "malformed"],
      [840409, "missing"],
      [840410, "unsupported"],
    ] as const;
    for (const [id, reason] of failures) {
      const result = await loadBodyAnimation(id, "R6", { motion: "emote", cacheScope: "clip-failures" });
      assert.equal(result.status, "error");
      if (result.status === "error") {
        assert.equal(result.reason, reason);
        assert.ok(result.message.includes(String(id)));
        if (id === 840409) assert.equal(result.failedAssetId, 840402);
      }
    }
    const retry = await loadBodyAnimation(840401, "R6", { motion: "emote", cacheScope: "clip-failures" });
    assert.notEqual(retry.status, "error");
    assert.equal(deniedRequests, 2);
    const malformedRetry = await loadBodyAnimation(840408, "R6", { motion: "emote", cacheScope: "clip-failures" });
    assert.notEqual(malformedRetry.status, "error");
    assert.equal(malformedRequests, 2);
    assert.equal(requests.includes(180435571), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("AnimationId cycles and oversized reference chains are bounded", async () => {
  const originalFetch = globalThis.fetch;
  const requested: number[] = [];
  globalThis.fetch = async (input) => {
    const id = Number(String(input).match(/\/(\d+)$/)?.[1]);
    requested.push(id);
    if (id === 840501) return new Response(`<roblox>${animationWrapper(840502)}</roblox>`);
    if (id === 840502) return new Response(`<roblox>${animationWrapper(840501)}</roblox>`);
    if (id >= 840520 && id <= 840540) {
      return new Response(`<roblox>${animationWrapper(id + 1)}</roblox>`);
    }
    return new Response(null, { status: 404 });
  };
  try {
    const cycle = await loadBodyAnimation(840501, "R6", { cacheScope: "cycle" });
    assert.equal(cycle.status, "error");
    if (cycle.status === "error") assert.equal(cycle.reason, "cycle");
    assert.deepEqual(requested, [840501, 840502]);
    requested.length = 0;
    const limit = await loadBodyAnimation(840520, "R6", { cacheScope: "depth-limit" });
    assert.equal(limit.status, "error");
    if (limit.status === "error") assert.equal(limit.reason, "limit");
    assert.equal(requested.length, 16);
    assert.equal(requested.includes(840536), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("per-avatar players preserve the reference, play in place, reset joints, and replay", async () => {
  const restoreCanvas = installCanvasStub();
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async (input) => {
    requests++;
    const url = String(input);
    const defaultAnimation = defaultAnimationResponse(url);
    if (defaultAnimation) return defaultAnimation;
    if (url.includes("/840601?")) {
      return new Response(`<roblox><Item class="Accessory"><Item class="Part"><Properties>
        <string name="Name">Handle</string></Properties>
        <Item class="Attachment"><Properties><string name="Name">RightGripAttachment</string></Properties></Item>
        <Item class="SpecialMesh"><Properties><Content name="MeshId"><url>rbxassetid://840602</url></Content></Properties></Item>
      </Item></Item></roblox>`);
    }
    if (url.endsWith("/840602")) return new Response(mesh);
    if (url.endsWith("/840603")) return new Response(r6MotionClip({ right: true, rootMotion: true }));
    if (url.endsWith("/840604")) return new Response(r6MotionClip({ left: true, loop: true }));
    if (url.endsWith("/840605")) return new Response(null, { status: 403 });
    return new Response(null, { status: 404 });
  };
  const recipe = createDefaultOutfitRecipe("R6");
  recipe.items = [{ assetId: 840601, assetType: "Hat" }];
  try {
    const result = await composeOutfitAvatar(recipe, { cacheScope: "selectable-player" });
    const right = result.bodyGroup.getObjectByName("Right Arm");
    const left = result.bodyGroup.getObjectByName("Left Arm");
    const torso = result.bodyGroup.getObjectByName("Torso");
    const accessory = result.accessoriesGroup.children[0];
    assert.ok(right && left && torso && accessory && result.animation);
    const initial = { right: right.position.x, left: left.position.x, torso: torso.position.x, accessory: accessory.position.x };
    const idle = result.animation;
    const first = await result.loadAnimation(840603, { motion: "walk" });
    assert.equal(first.status, "partial");
    assert.match(first.warnings.join(" "), /held in place/i);
    assert.equal(result.animation, idle);
    assert.equal(right.position.x, initial.right);
    assert.equal(first.player.loop, false);
    const requestsBeforePlaying = requests;
    assert.equal(first.player.advance(0.5), true);
    assert.ok(Math.abs(right.position.x - initial.right - 1) < 1e-6);
    assert.ok(Math.abs(accessory.position.x - initial.accessory - 1) < 1e-6);
    assert.equal(torso.position.x, initial.torso);
    assert.equal(first.player.advance(0.5), false);
    assert.equal(first.player.advance(0), true);
    assert.ok(Math.abs(right.position.x - initial.right) < 1e-6);
    first.player.advance(0.5);
    assert.equal(requests, requestsBeforePlaying);

    const second = await result.loadAnimation(840604, { motion: "run" });
    if (second.status === "error") assert.fail(second.message);
    assert.equal(second.player.loop, true);
    assert.ok(Math.abs(right.position.x - initial.right - 1) < 1e-6);
    second.player.advance(0.5);
    assert.ok(Math.abs(right.position.x - initial.right) < 1e-6);
    assert.ok(Math.abs(accessory.position.x - initial.accessory) < 1e-6);
    assert.ok(Math.abs(left.position.x - initial.left - 1.5) < 1e-6);
    const again = await result.loadAnimation(840604, { motion: "run" });
    if (again.status === "error") assert.fail(again.message);
    assert.notEqual(again.player, second.player);
    assert.ok(Math.abs(left.position.x - initial.left - 1.5) < 1e-6);
    const denied = await result.loadAnimation(840605, { motion: "emote" });
    assert.equal(denied.status, "error");
    assert.ok(Math.abs(left.position.x - initial.left - 1.5) < 1e-6);
    result.dispose();
    assert.throws(() => first.player.advance(0), /disposed/);
    assert.throws(() => idle.advance(0), /disposed/);
  } finally {
    globalThis.fetch = originalFetch;
    restoreCanvas();
  }
});

test("gear-held shoulders are explicitly reported as a partial animation preview", async () => {
  const restoreCanvas = installCanvasStub();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    const defaultAnimation = defaultAnimationResponse(url);
    if (defaultAnimation) return defaultAnimation;
    if (url.endsWith("/840651")) {
      return new Response(`<roblox><Item class="Tool"><Item class="Part"><Properties>
        <string name="Name">Handle</string></Properties>
        <Item class="SpecialMesh"><Properties><Content name="MeshId"><url>rbxassetid://840652</url></Content></Properties></Item>
      </Item></Item></roblox>`);
    }
    if (url.endsWith("/840652")) return new Response(mesh);
    if (url.endsWith("/840653")) return new Response(r6MotionClip({ right: true, left: true }));
    return new Response(null, { status: 404 });
  };
  const recipe = createDefaultOutfitRecipe("R6");
  recipe.items = [{ assetId: 840651, assetType: "Gear", assetTypeId: 19 }];
  try {
    const result = await composeOutfitAvatar(recipe, { cacheScope: "gear-animation" });
    const loaded = await result.loadAnimation(840653, { motion: "walk" });
    assert.equal(loaded.status, "partial");
    assert.match(loaded.warnings.join(" "), /gear-holding pose/i);
    const right = result.bodyGroup.getObjectByName("Right Arm");
    const left = result.bodyGroup.getObjectByName("Left Arm");
    assert.ok(right && left);
    const rightX = right.position.x;
    const leftX = left.position.x;
    loaded.player.advance(0.5);
    assert.equal(right.position.x, rightX);
    assert.ok(Math.abs(left.position.x - leftX - 1.5) < 1e-6);
    result.dispose();
  } finally {
    globalThis.fetch = originalFetch;
    restoreCanvas();
  }
});

test("selected animation wrappers stay isolated by authentication scope", async () => {
  const originalFetch = globalThis.fetch;
  let version = 1;
  let requests = 0;
  globalThis.fetch = async (input) => {
    const id = Number(String(input).match(/\/(\d+)$/)?.[1]);
    if (id === 840681) {
      requests++;
      return new Response(`<roblox>${animationWrapper(version === 1 ? 840682 : 840683)}</roblox>`);
    }
    if (id === 840682 || id === 840683) return new Response(animationModel("R6"));
    return new Response(null, { status: 404 });
  };
  try {
    const first = await loadBodyAnimation(840681, "R6", { motion: "emote", cacheScope: "auth-a" });
    if (first.status === "error") assert.fail(first.message);
    assert.equal(first.resolvedAssetId, 840682);
    version = 2;
    const second = await loadBodyAnimation(840681, "R6", { motion: "emote", cacheScope: "auth-b" });
    if (second.status === "error") assert.fail(second.message);
    assert.equal(second.resolvedAssetId, 840683);
    const again = await loadBodyAnimation(840681, "R6", { motion: "emote", cacheScope: "auth-a" });
    if (again.status === "error") assert.fail(again.message);
    assert.equal(again.resolvedAssetId, 840682);
    assert.equal(requests, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("aborting one shared load does not poison another and failed loads retry", async () => {
  const originalFetch = globalThis.fetch;
  let release!: (response: Response) => void;
  let started!: () => void;
  const requestStarted = new Promise<void>((resolve) => { started = resolve; });
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    if (requests === 1) {
      started();
      return new Promise<Response>((resolve) => { release = resolve; });
    }
    return new Response(animationModel("R6"));
  };
  try {
    const controller = new AbortController();
    const aborted = loadBodyAnimation(840701, "R6", { signal: controller.signal, cacheScope: "shared-abort" });
    const other = loadBodyAnimation(840701, "R6", { cacheScope: "shared-abort" });
    await requestStarted;
    controller.abort();
    await assert.rejects(aborted, { name: "AbortError" });
    release(new Response(null, { status: 503 }));
    const failed = await other;
    assert.equal(failed.status, "error");
    if (failed.status === "error") assert.equal(failed.reason, "unavailable");
    const retried = await loadBodyAnimation(840701, "R6", { cacheScope: "shared-abort" });
    assert.notEqual(retried.status, "error");
    assert.equal(requests, 2);

    const cached = await loadBodyAnimation(840701, "R6", { cacheScope: "shared-abort" });
    assert.notEqual(cached.status, "error");
    assert.equal(requests, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("disposing a model cancels its pending selection without cancelling a shared load", async () => {
  const restoreCanvas = installCanvasStub();
  const originalFetch = globalThis.fetch;
  let release!: (response: Response) => void;
  let started!: () => void;
  const requestStarted = new Promise<void>((resolve) => { started = resolve; });
  let clipRequests = 0;
  globalThis.fetch = async (input) => {
    const url = String(input);
    const defaultAnimation = defaultAnimationResponse(url);
    if (defaultAnimation) return defaultAnimation;
    if (url.endsWith("/840801")) {
      clipRequests++;
      started();
      return new Promise<Response>((resolve) => { release = resolve; });
    }
    return new Response(null, { status: 404 });
  };
  try {
    const result = await composeOutfitAvatar(createDefaultOutfitRecipe("R6"), { cacheScope: "dispose-load" });
    const pending = result.loadAnimation(840801, { motion: "emote" });
    const shared = loadBodyAnimation(840801, "R6", { motion: "emote", cacheScope: "dispose-load" });
    await requestStarted;
    result.dispose();
    await assert.rejects(pending, { name: "AbortError" });
    release(new Response(r6MotionClip({ right: true })));
    assert.notEqual((await shared).status, "error");
    assert.equal(clipRequests, 1);
  } finally {
    globalThis.fetch = originalFetch;
    restoreCanvas();
  }
});
