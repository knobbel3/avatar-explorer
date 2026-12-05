import assert from "node:assert/strict";
import test from "node:test";
import { buildCompositeAvatarTextures, loadAssetImage } from "./clothing-compositor";

test("an image load failure is retried and simultaneous successful loads are shared", async () => {
  const originalFetch = globalThis.fetch;
  const imageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "Image");
  let requests = 0;
  class FakeImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      queueMicrotask(() => this.onload?.());
    }
  }

  globalThis.fetch = async () => {
    requests++;
    return requests === 1
      ? new Response(null, { status: 503 })
      : new Response(new Blob(["synthetic image"]));
  };
  Object.defineProperty(globalThis, "Image", { configurable: true, value: FakeImage });

  try {
    assert.equal(await loadAssetImage(830001), null);
    const [image, concurrentImage] = await Promise.all([
      loadAssetImage(830001),
      loadAssetImage(830001),
    ]);
    assert.ok(image);
    assert.equal(image, concurrentImage);
    assert.equal(requests, 2);
    const otherScopeImage = await loadAssetImage(830001, "other-session");
    assert.ok(otherScopeImage);
    assert.notEqual(otherScopeImage, image);
    assert.equal(requests, 3);
  } finally {
    globalThis.fetch = originalFetch;
    if (imageDescriptor) Object.defineProperty(globalThis, "Image", imageDescriptor);
    else Reflect.deleteProperty(globalThis, "Image");
  }
});

test("R15 clothing cuff padding extends the adjacent texture edge", async () => {
  const originalFetch = globalThis.fetch;
  const imageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "Image");
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");

  class FakeImage {
    naturalWidth = 585;
    naturalHeight = 559;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      queueMicrotask(() => this.onload?.());
    }
  }
  class FakeContext {
    draws: number[][] = [];
    fillRect() {}
    save() {}
    restore() {}
    translate() {}
    rotate() {}
    drawImage(_image: unknown, ...coords: number[]) {
      this.draws.push(coords);
    }
    sourceAt(x: number, y: number): string {
      for (const [sx, sy, sw, sh, dx, dy, dw, dh] of [...this.draws].reverse()) {
        if (x >= dx && x < dx + dw && y >= dy && y < dy + dh) {
          return `${Math.floor(sx + ((x + 0.5 - dx) * sw) / dw)},${Math.floor(
            sy + ((y + 0.5 - dy) * sh) / dh
          )}`;
        }
      }
      throw new Error(`No image drawn at ${x},${y}`);
    }
  }
  class FakeCanvas {
    width = 0;
    height = 0;
    context = new FakeContext();
    getContext() {
      return this.context;
    }
  }
  const canvases: FakeCanvas[] = [];
  globalThis.fetch = async () => new Response(new Blob(["synthetic image"]));
  Object.defineProperty(globalThis, "Image", { configurable: true, value: FakeImage });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { createElement: () => { const canvas = new FakeCanvas(); canvases.push(canvas); return canvas; } },
  });

  try {
    const textures = await buildCompositeAvatarTextures({
      bodyColors: {
        head: "#fff", torso: "#fff", leftArm: "#fff",
        rightArm: "#fff", leftLeg: "#fff", rightLeg: "#fff",
      },
      rigType: "R15",
      shirtTextureId: 830002,
      pantsTextureId: 830003,
      skipDefaultFace: true,
      includeClothingOverlays: true,
    });
    const limbTextures = [
      textures.leftArmTexture, textures.rightArmTexture,
      textures.leftLegTexture, textures.rightLegTexture,
      textures.clothingOverlays.leftArm, textures.clothingOverlays.rightArm,
      textures.clothingOverlays.leftLeg, textures.clothingOverlays.rightLeg,
    ];
    for (const texture of limbTextures) {
      assert.ok(texture);
      const image: unknown = texture.image;
      const canvas = canvases.find((entry) => entry === image);
      assert.ok(canvas);
      for (const [edgeX, paddingX, y] of [[192, 194, 224], [193, 195, 224], [64, 66, 244], [65, 67, 244]]) {
        assert.equal(canvas.context.sourceAt(paddingX, y), canvas.context.sourceAt(edgeX, y));
      }
    }
    textures.dispose();
  } finally {
    globalThis.fetch = originalFetch;
    if (imageDescriptor) Object.defineProperty(globalThis, "Image", imageDescriptor);
    else Reflect.deleteProperty(globalThis, "Image");
    if (documentDescriptor) Object.defineProperty(globalThis, "document", documentDescriptor);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
