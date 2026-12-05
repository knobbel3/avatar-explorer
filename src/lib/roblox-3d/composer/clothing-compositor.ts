import * as THREE from "three";
import type { OutfitBodyColors } from "@/lib/types";
import { cacheSuccessfulLoad } from "./cached-load";
import { DEFAULT_CLASSIC_FACE_ID, type FallbackBoxLayout } from "./canonical-rigs";
import type { CompositeSlot } from "./types";

export interface CompositeAvatarTextures {
  torsoTexture: THREE.CanvasTexture;
  leftArmTexture: THREE.CanvasTexture;
  rightArmTexture: THREE.CanvasTexture;
  leftLegTexture: THREE.CanvasTexture;
  rightLegTexture: THREE.CanvasTexture;
  headTexture: THREE.CanvasTexture;
  r6FullAtlasTexture: THREE.CanvasTexture | null;
  clothingOverlays: Partial<Record<Exclude<CompositeSlot, "head">, THREE.CanvasTexture>>;
  dispose(): void;
}

const imageCache = new Map<string, Promise<HTMLImageElement | null>>();

export function loadAssetImage(
  assetId: number,
  cacheScope = "default"
): Promise<HTMLImageElement | null> {
  return cacheSuccessfulLoad(imageCache, `${cacheScope}:${assetId}`, async () => {
    try {
      const res = await fetch(`/api/roblox-asset/${assetId}`);
      if (!res.ok) {
        console.warn(`[Local 3D] Unable to load image ${assetId} (HTTP ${res.status})`);
        return null;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      return await new Promise<HTMLImageElement | null>((resolve) => {
        const img = new Image();
        img.onload = () => {
          URL.revokeObjectURL(url);
          resolve(img);
        };
        img.onerror = () => {
          URL.revokeObjectURL(url);
          console.warn(`[Local 3D] Unable to decode image ${assetId}`);
          resolve(null);
        };
        img.src = url;
      });
    } catch (error) {
      console.warn(`[Local 3D] Unable to load image ${assetId}`, error);
      return null;
    }
  });
}

function drawRegion(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void {
  if (!img || img.naturalWidth === 0 || img.naturalHeight === 0 || sw <= 0 || sh <= 0) return;
  const rx = img.naturalWidth / 585;
  const ry = img.naturalHeight / 559;
  ctx.drawImage(
    img,
    sx * rx,
    sy * ry,
    sw * rx,
    sh * ry,
    dx,
    dy,
    dw,
    dh
  );
}

/**
 * Draws a 585x559 template region rotated +90 deg CW into dst (dx, dy, dw, dh).
 * Exact match for R6 CompositShirtTemplate / CompositPantsTemplate / CompositTShirt meshes.
 */
function drawRegionRot90CW(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void {
  if (!img || img.naturalWidth === 0 || img.naturalHeight === 0) return;
  ctx.save();
  ctx.translate(dx + dw, dy);
  ctx.rotate(Math.PI / 2);
  drawRegion(ctx, img, sx, sy, sw, sh, 0, 0, dh, dw);
  ctx.restore();
}

/**
 * Draws a 585x559 template region rotated -90 deg CCW into dst (dx, dy, dw, dh).
 * Exact match for R15 limb top shoulder/hip caps.
 */
function drawRegionRot90CCW(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void {
  if (!img || img.naturalWidth === 0 || img.naturalHeight === 0) return;
  ctx.save();
  ctx.translate(dx, dy + dh);
  ctx.rotate(-Math.PI / 2);
  drawRegion(ctx, img, sx, sy, sw, sh, 0, 0, dh, dw);
  ctx.restore();
}

function makeCanvasTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.flipY = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Approximate 1024x512 6-layer R6 Full Atlas compositor:
 *   1. Limb BodyColors (Torso / RightArm / LeftArm / RightLeg / LeftLeg)
 *   2. CharacterMesh.BaseTextureId
 *   3. Pants (Torso + RightLeg + LeftLeg)
 *   4. Shirt (Torso + RightArm + LeftArm)
 *   5. T-Shirt (ShirtGraphic at (32, 64, 128, 128) rotated +90 deg CW)
 *   6. CharacterMesh.OverlayTextureId
 */
function buildR6FullAtlasCanvas(params: {
  bodyColors: OutfitBodyColors;
  shirtImg: HTMLImageElement | null;
  pantsImg: HTMLImageElement | null;
  tshirtImg: HTMLImageElement | null;
  baseTexImgs: HTMLImageElement[];
  overlayTexImgs: HTMLImageElement[];
}): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 512;
  const ctx = c.getContext("2d")!;

  // Layer 1: Body Colors across all 5 R6 limb UV islands & caps
  ctx.fillStyle = params.bodyColors.torso || "#A3A2A5";
  ctx.fillRect(0, 0, 1024, 512);

  ctx.fillStyle = params.bodyColors.rightArm || "#A3A2A5";
  ctx.fillRect(198, 0, 200, 324);
  ctx.fillRect(758, 324, 68, 72);
  ctx.fillRect(902, 324, 68, 72);
  ctx.fillRect(420, 396, 148, 116);

  ctx.fillStyle = params.bodyColors.leftArm || "#A3A2A5";
  ctx.fillRect(398, 0, 200, 324);
  ctx.fillRect(198, 396, 72, 116);
  ctx.fillRect(830, 324, 68, 72);
  ctx.fillRect(568, 396, 148, 116);

  ctx.fillStyle = params.bodyColors.rightLeg || "#A3A2A5";
  ctx.fillRect(598, 0, 200, 324);
  ctx.fillRect(470, 324, 68, 72);
  ctx.fillRect(614, 324, 68, 72);
  ctx.fillRect(716, 396, 148, 116);

  ctx.fillStyle = params.bodyColors.leftLeg || "#A3A2A5";
  ctx.fillRect(798, 0, 226, 324);
  ctx.fillRect(542, 324, 68, 72);
  ctx.fillRect(686, 324, 68, 72);
  ctx.fillRect(864, 396, 160, 116);

  // Layer 2: CharacterMesh BaseTextureId
  for (const img of params.baseTexImgs) {
    if (img.naturalWidth > 0) {
      ctx.drawImage(img, 0, 0, 1024, 512);
    }
  }

  const paintR6Torso = (img: HTMLImageElement | null) => {
    if (!img) return;
    drawRegionRot90CW(ctx, img, 165, 74, 64, 128, 32, 0, 128, 64);
    drawRegionRot90CW(ctx, img, 231, 74, 128, 128, 32, 64, 128, 128);
    drawRegionRot90CW(ctx, img, 361, 74, 64, 128, 32, 192, 128, 64);
    drawRegionRot90CW(ctx, img, 427, 74, 128, 128, 32, 256, 128, 128);
    drawRegionRot90CW(ctx, img, 165, 74, 64, 128, 32, 384, 128, 64);
    // Top & bottom cap strips (classic beveled torso.mesh + bundle caps)
    drawRegion(ctx, img, 231, 8, 128, 64, 200, 328, 128, 64);
    drawRegion(ctx, img, 231, 204, 128, 64, 336, 328, 128, 64);
    drawRegion(ctx, img, 231, 204, 128, 64, 272, 401, 148, 104);
    drawRegionRot90CW(ctx, img, 231, 8, 128, 64, 160, 64, 32, 128);
    drawRegionRot90CW(ctx, img, 231, 8, 128, 64, 160, 256, 32, 128);
    drawRegionRot90CW(ctx, img, 231, 40, 64, 32, 160, 0, 32, 64);
    drawRegionRot90CW(ctx, img, 231, 40, 64, 32, 160, 192, 32, 64);
    drawRegionRot90CW(ctx, img, 231, 40, 64, 32, 160, 384, 32, 64);
    drawRegionRot90CW(ctx, img, 231, 204, 128, 64, 0, 64, 32, 128);
    drawRegionRot90CW(ctx, img, 231, 204, 128, 64, 0, 256, 32, 128);
    drawRegionRot90CW(ctx, img, 231, 204, 64, 32, 0, 0, 32, 64);
    drawRegionRot90CW(ctx, img, 231, 204, 64, 32, 0, 192, 32, 64);
    drawRegionRot90CW(ctx, img, 231, 204, 64, 32, 0, 384, 32, 64);
  };

  const paintR6LimbRightSide = (
    img: HTMLImageElement | null,
    baseX: number,
    capTop: [number, number],
    capBot: [number, number],
    capExtra: [number, number]
  ) => {
    if (!img) return;
    // RightArm / RightLeg order from CompositShirtTemplate & CompositPantsTemplate
    drawRegionRot90CW(ctx, img, 19, 355, 64, 128, baseX + 32, 0, 128, 64);
    drawRegionRot90CW(ctx, img, 85, 355, 64, 128, baseX + 32, 64, 128, 64);
    drawRegionRot90CW(ctx, img, 151, 355, 64, 128, baseX + 32, 128, 128, 64);
    drawRegionRot90CW(ctx, img, 217, 355, 64, 128, baseX + 32, 192, 128, 64);
    drawRegionRot90CW(ctx, img, 19, 355, 64, 128, baseX + 32, 256, 128, 64);
    // Top & bottom cap strips (both beveled limb.mesh and CharacterMesh islands)
    drawRegion(ctx, img, 217, 289, 64, 64, capTop[0], capTop[1], 64, 64);
    drawRegion(ctx, img, 217, 485, 64, 64, capBot[0], capBot[1], 64, 64);
    drawRegion(ctx, img, 217, 289, 64, 64, capExtra[0], capExtra[1], 148, 104);
    for (let yOff = 0; yOff < 320; yOff += 64) {
      drawRegion(ctx, img, 217, 289, 64, 64, baseX + 160, yOff, 32, 64);
      drawRegion(ctx, img, 217, 485, 64, 64, baseX, yOff, 32, 64);
    }
  };

  const paintR6LimbLeftSide = (
    img: HTMLImageElement | null,
    baseX: number,
    capTop: [number, number],
    capBot: [number, number],
    capExtra: [number, number]
  ) => {
    if (!img) return;
    // LeftArm / LeftLeg order from CompositShirtTemplate & CompositPantsTemplate
    drawRegionRot90CW(ctx, img, 506, 355, 64, 128, baseX + 32, 0, 128, 64);
    drawRegionRot90CW(ctx, img, 308, 355, 64, 128, baseX + 32, 64, 128, 64);
    drawRegionRot90CW(ctx, img, 374, 355, 64, 128, baseX + 32, 128, 128, 64);
    drawRegionRot90CW(ctx, img, 440, 355, 64, 128, baseX + 32, 192, 128, 64);
    drawRegionRot90CW(ctx, img, 506, 355, 64, 128, baseX + 32, 256, 128, 64);
    drawRegion(ctx, img, 308, 289, 64, 64, capTop[0], capTop[1], 64, 64);
    drawRegion(ctx, img, 308, 485, 64, 64, capBot[0], capBot[1], 64, 64);
    drawRegion(ctx, img, 308, 485, 64, 64, capExtra[0], capExtra[1], 148, 104);
    for (let yOff = 0; yOff < 320; yOff += 64) {
      drawRegion(ctx, img, 308, 289, 64, 64, baseX + 160, yOff, 32, 64);
      drawRegion(ctx, img, 308, 485, 64, 64, baseX, yOff, 32, 64);
    }
  };

  // Layer 3: Pants (Torso + RightLeg + LeftLeg)
  if (params.pantsImg) {
    paintR6Torso(params.pantsImg);
    paintR6LimbRightSide(params.pantsImg, 600, [472, 328], [616, 328], [716, 400]);
    paintR6LimbLeftSide(params.pantsImg, 800, [544, 328], [688, 328], [864, 400]);
  }

  // Layer 4: Shirt (Torso + RightArm + LeftArm)
  if (params.shirtImg) {
    paintR6Torso(params.shirtImg);
    paintR6LimbRightSide(params.shirtImg, 200, [904, 328], [760, 328], [420, 400]);
    paintR6LimbLeftSide(params.shirtImg, 400, [200, 400], [832, 328], [568, 400]);
  }

  // Layer 5: T-Shirt (ShirtGraphic) rotated +90 deg CW over chest (32, 64, 128, 128)
  if (params.tshirtImg && params.tshirtImg.naturalWidth > 0) {
    ctx.save();
    ctx.translate(32 + 128, 64);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(
      params.tshirtImg,
      0,
      0,
      params.tshirtImg.naturalWidth,
      params.tshirtImg.naturalHeight,
      0,
      0,
      128,
      128
    );
    ctx.restore();
  }

  // Layer 6: CharacterMesh OverlayTextureId
  for (const img of params.overlayTexImgs) {
    if (img.naturalWidth > 0) {
      ctx.drawImage(img, 0, 0, 1024, 512);
    }
  }

  return c;
}

/**
 * Composites Roblox classic clothing (Shirt, Pants, TShirt) and Face decal
 * onto R6 (1024x512 Full Atlas) and R15 (388x272 Torso +
 * 264x284 Limb + 256x256 Head) CanvasTextures. Projection onto custom meshes
 * and joint caps remains approximate.
 */
export async function buildCompositeAvatarTextures(params: {
  bodyColors: OutfitBodyColors;
  rigType?: "R6" | "R15";
  shirtTextureId?: number | null;
  pantsTextureId?: number | null;
  tshirtTextureId?: number | null;
  faceTextureId?: number | null;
  skipDefaultFace?: boolean;
  characterMeshBaseTextureIds?: number[];
  characterMeshOverlayTextureIds?: number[];
  includeClothingOverlays?: boolean;
  cacheScope?: string;
  onImageLoadFailure?: (assetId: number) => void;
}): Promise<CompositeAvatarTextures> {
  const uniqueBaseIds = Array.from(new Set(params.characterMeshBaseTextureIds ?? []));
  const uniqueOverlayIds = Array.from(new Set(params.characterMeshOverlayTextureIds ?? []));
  const effectiveFaceId =
    params.faceTextureId ?? (!params.skipDefaultFace ? DEFAULT_CLASSIC_FACE_ID : null);
  const loadImage = async (id: number) => {
    const image = await loadAssetImage(id, params.cacheScope);
    if (!image) params.onImageLoadFailure?.(id);
    return image;
  };

  const [shirtImg, pantsImg, tshirtImg, faceImg, baseTexImgs, overlayTexImgs] = await Promise.all([
    params.shirtTextureId ? loadImage(params.shirtTextureId) : Promise.resolve(null),
    params.pantsTextureId ? loadImage(params.pantsTextureId) : Promise.resolve(null),
    params.tshirtTextureId ? loadImage(params.tshirtTextureId) : Promise.resolve(null),
    effectiveFaceId ? loadImage(effectiveFaceId) : Promise.resolve(null),
    Promise.all(uniqueBaseIds.map(loadImage)),
    Promise.all(uniqueOverlayIds.map(loadImage)),
  ]);

  // 1. R15 Torso Composite (388x272) matching R15CompositTorsoBase.mesh exact islands
  const layerR15Torso = (tctx: CanvasRenderingContext2D, img: HTMLImageElement | null) => {
    if (!img) return;
    // Top cap (2, 10, 128, 64), Front (2, 74, 128, 128), Bottom cap (2, 202, 128, 64)
    drawRegion(tctx, img, 231, 8, 128, 64, 2, 10, 128, 64);
    drawRegion(tctx, img, 231, 74, 128, 128, 2, 74, 128, 128);
    drawRegion(tctx, img, 231, 204, 128, 64, 2, 202, 128, 64);
    // Left (-X) at x=130..194 comes from template (361, 74)
    drawRegion(tctx, img, 361, 74, 64, 128, 130, 74, 64, 128);
    // Back (+Z) at x=194..322 comes from template (427, 74)
    drawRegion(tctx, img, 427, 74, 128, 128, 194, 74, 128, 128);
    // Right (+X) at x=322..386 comes from template (165, 74)
    drawRegion(tctx, img, 165, 74, 64, 128, 322, 74, 64, 128);
    // 2px horizontal & vertical bleed strips to prevent bilinear skin bleeding at bevel seams
    drawRegion(tctx, img, 227, 74, 2, 128, 0, 74, 2, 128);
    drawRegion(tctx, img, 231, 74, 2, 128, 386, 74, 2, 128);
    drawRegion(tctx, img, 361, 74, 64, 2, 130, 72, 64, 2);
    drawRegion(tctx, img, 427, 74, 128, 2, 194, 72, 128, 2);
    drawRegion(tctx, img, 165, 74, 64, 2, 322, 72, 64, 2);
    drawRegion(tctx, img, 361, 200, 64, 2, 130, 202, 64, 2);
    drawRegion(tctx, img, 427, 200, 128, 2, 194, 202, 128, 2);
    drawRegion(tctx, img, 165, 200, 64, 2, 322, 202, 64, 2);
    // Interior waist bevel caps for UpperTorso Bottom (y=38..70) & LowerTorso Top (y=206..238) + 2px pad
    drawRegion(tctx, img, 231, 168, 128, 4, 132, 36, 68, 36);
    drawRegion(tctx, img, 231, 168, 128, 4, 132, 204, 68, 36);
  };

  const buildR15TorsoCanvas = (baseHex: string | null): HTMLCanvasElement => {
    const canvas = document.createElement("canvas");
    canvas.width = 388;
    canvas.height = 272;
    const ctx = canvas.getContext("2d")!;
    if (baseHex !== null) {
      ctx.fillStyle = baseHex || "#A3A2A5";
      ctx.fillRect(0, 0, 388, 272);
    }
    layerR15Torso(ctx, pantsImg);
    layerR15Torso(ctx, shirtImg);
    if (tshirtImg && tshirtImg.naturalWidth > 0) {
      ctx.drawImage(tshirtImg, 0, 0, tshirtImg.naturalWidth, tshirtImg.naturalHeight, 2, 74, 128, 128);
    }
    return canvas;
  };

  // 2. R15 Limb Composite (264x284) matching R15CompositLeftArmBase / R15CompositRightArmBase
  const buildR15LimbCanvas = (
    baseHex: string | null,
    img: HTMLImageElement | null,
    side: "right" | "left"
  ): HTMLCanvasElement => {
    const c = document.createElement("canvas");
    c.width = 264;
    c.height = 284;
    const ctx = c.getContext("2d")!;
    if (baseHex !== null) {
      ctx.fillStyle = baseHex || "#A3A2A5";
      ctx.fillRect(0, 0, 264, 284);
    }

    if (img) {
      const capX = side === "left" ? 308 : 217;
      // Side strips from [+X, -Z(Front), -X, +Z(Back)]
      const sides: [number, number, number, number] =
        side === "left" ? [506, 308, 374, 440] : [151, 217, 19, 85];

      // Top shoulder/hip cap (2, 2, 64, 64) rotated -90 deg CCW + 2px perimeter bleed
      drawRegionRot90CCW(ctx, img, capX, 289, 64, 64, 2, 2, 64, 64);
      drawRegion(ctx, img, capX, 289, 2, 64, 2, 0, 64, 2);
      drawRegion(ctx, img, capX, 289, 64, 2, 0, 2, 2, 64);
      drawRegion(ctx, img, capX, 351, 64, 2, 66, 2, 2, 64);

      // Upper + Lower limb sides (y=66..178, height=112) + 2px top/bottom/left/right bleed
      for (let i = 0; i < 4; i++) {
        drawRegion(ctx, img, sides[i], 355, 64, 2, 2 + i * 64, 64, 64, 2);
        drawRegion(ctx, img, sides[i], 355, 64, 112, 2 + i * 64, 66, 64, 112);
        drawRegion(ctx, img, sides[i], 465, 64, 2, 2 + i * 64, 178, 64, 2);
      }
      drawRegion(ctx, img, sides[0], 355, 2, 112, 0, 66, 2, 112);
      drawRegion(ctx, img, sides[3], 355, 4, 112, 258, 66, 6, 112);

      // Interior joint caps (Upper bottom seam, Lower top/bottom seam, Hand/Foot top seam) + 2px pad
      drawRegion(ctx, img, sides[1], 416, 64, 4, 68, 28, 36, 36);
      drawRegion(ctx, img, sides[1], 414, 64, 4, 0, 180, 36, 36);
      drawRegion(ctx, img, sides[1], 465, 64, 4, 36, 180, 36, 36);
      drawRegion(ctx, img, sides[1], 465, 64, 4, 160, 236, 36, 36);

      // Hand / Foot cuff strip (y=218..234 & y=238..254) + 2px bleed
      for (let i = 0; i < 3; i++) {
        drawRegion(ctx, img, sides[i], 467, 64, 2, 2 + i * 64, 216, 64, 2);
        drawRegion(ctx, img, sides[i], 467, 64, 16, 2 + i * 64, 218, 64, 16);
        drawRegion(ctx, img, sides[i], 481, 64, 2, 2 + i * 64, 234, 64, 2);
      }
      drawRegion(ctx, img, sides[0], 467, 2, 16, 0, 218, 2, 16);
      drawRegion(ctx, img, sides[2] + 62, 467, 2, 16, 194, 218, 2, 16);

      drawRegion(ctx, img, sides[3], 467, 64, 2, 2, 236, 64, 2);
      drawRegion(ctx, img, sides[3], 467, 64, 16, 2, 238, 64, 16);
      drawRegion(ctx, img, sides[3], 481, 64, 2, 2, 254, 64, 2);
      drawRegion(ctx, img, sides[3], 467, 2, 16, 0, 238, 2, 16);
      drawRegion(ctx, img, sides[3] + 62, 467, 2, 16, 66, 238, 2, 16);

      // Bottom Hand / Foot sole (198, 218, 64, 64) + 2px pad
      drawRegion(ctx, img, capX, 485, 64, 64, 196, 216, 68, 68);
    }

    return c;
  };

  // 3. Head Composite (256x256): skin tone + official PNG face decal (or fallback smile)
  const headCanvas = document.createElement("canvas");
  headCanvas.width = 256;
  headCanvas.height = 256;
  const hctx = headCanvas.getContext("2d")!;
  hctx.fillStyle = params.bodyColors.head || "#A3A2A5";
  hctx.fillRect(0, 0, 256, 256);

  if (faceImg && faceImg.naturalWidth > 0) {
    // 8px safe skin margin around 240x240 so non-front UVs sampling (0.015, 0.985) hit clean skin
    hctx.drawImage(faceImg, 0, 0, faceImg.naturalWidth, faceImg.naturalHeight, 8, 8, 240, 240);
  } else if (!params.skipDefaultFace) {
    hctx.fillStyle = "#181818";
    hctx.beginPath();
    hctx.ellipse(98, 102, 10, 17, 0, 0, Math.PI * 2);
    hctx.ellipse(158, 102, 10, 17, 0, 0, Math.PI * 2);
    hctx.fill();

    hctx.strokeStyle = "#181818";
    hctx.lineWidth = 10;
    hctx.lineCap = "round";
    hctx.beginPath();
    hctx.arc(128, 128, 44, 0.22 * Math.PI, 0.78 * Math.PI);
    hctx.stroke();
  }

  // 4. R6 1024x512 Full Atlas (built whenever R6 or custom CharacterMeshes are present)
  const needsR6Atlas =
    params.rigType === "R6" || uniqueBaseIds.length > 0 || uniqueOverlayIds.length > 0;
  const r6FullAtlasTexture = needsR6Atlas
    ? makeCanvasTexture(
        buildR6FullAtlasCanvas({
          bodyColors: params.bodyColors,
          shirtImg,
          pantsImg,
          tshirtImg,
          baseTexImgs: baseTexImgs.filter((i): i is HTMLImageElement => Boolean(i)),
          overlayTexImgs: overlayTexImgs.filter((i): i is HTMLImageElement => Boolean(i)),
        })
      )
    : null;

  const torsoTexture = makeCanvasTexture(buildR15TorsoCanvas(params.bodyColors.torso));
  const leftArmTexture = makeCanvasTexture(
    buildR15LimbCanvas(params.bodyColors.leftArm, shirtImg, "left")
  );
  const rightArmTexture = makeCanvasTexture(
    buildR15LimbCanvas(params.bodyColors.rightArm, shirtImg, "right")
  );
  const leftLegTexture = makeCanvasTexture(
    buildR15LimbCanvas(params.bodyColors.leftLeg, pantsImg, "left")
  );
  const rightLegTexture = makeCanvasTexture(
    buildR15LimbCanvas(params.bodyColors.rightLeg, pantsImg, "right")
  );
  const headTexture = makeCanvasTexture(headCanvas);
  const clothingOverlays: CompositeAvatarTextures["clothingOverlays"] = {};
  if (params.includeClothingOverlays) {
    if (shirtImg || pantsImg || tshirtImg) {
      clothingOverlays.torso = makeCanvasTexture(buildR15TorsoCanvas(null));
    }
    if (shirtImg) {
      clothingOverlays.leftArm = makeCanvasTexture(buildR15LimbCanvas(null, shirtImg, "left"));
      clothingOverlays.rightArm = makeCanvasTexture(buildR15LimbCanvas(null, shirtImg, "right"));
    }
    if (pantsImg) {
      clothingOverlays.leftLeg = makeCanvasTexture(buildR15LimbCanvas(null, pantsImg, "left"));
      clothingOverlays.rightLeg = makeCanvasTexture(buildR15LimbCanvas(null, pantsImg, "right"));
    }
  }

  return {
    torsoTexture,
    leftArmTexture,
    rightArmTexture,
    leftLegTexture,
    rightLegTexture,
    headTexture,
    r6FullAtlasTexture,
    clothingOverlays,
    dispose() {
      torsoTexture.dispose();
      leftArmTexture.dispose();
      rightArmTexture.dispose();
      leftLegTexture.dispose();
      rightLegTexture.dispose();
      headTexture.dispose();
      r6FullAtlasTexture?.dispose();
      Object.values(clothingOverlays).forEach((texture) => texture.dispose());
    },
  };
}

function setBoxFaceUv(
  uvArr: Float32Array,
  faceIndex: number,
  px: number,
  py: number,
  pw: number,
  ph: number,
  texW: number,
  texH: number
): void {
  const u0 = px / texW;
  const u1 = (px + pw) / texW;
  const vTop = 1 - py / texH;
  const vBot = 1 - (py + ph) / texH;
  const base = faceIndex * 8;
  uvArr[base + 0] = u0;
  uvArr[base + 1] = vTop;
  uvArr[base + 2] = u1;
  uvArr[base + 3] = vTop;
  uvArr[base + 4] = u0;
  uvArr[base + 5] = vBot;
  uvArr[base + 6] = u1;
  uvArr[base + 7] = vBot;
}

/**
 * Clean-room fallback box geometry with corrected R15 388x272 / 264x284 UVs
 * (used only if network fetch of an official R15 v2 mesh fails).
 */
export function createMappedBoxGeometry(
  width: number,
  height: number,
  depth: number,
  layout: FallbackBoxLayout
): THREE.BufferGeometry {
  const geom = new THREE.BoxGeometry(width, height, depth);
  const uv = geom.getAttribute("uv") as THREE.BufferAttribute;
  const arr = uv.array as Float32Array;

  if (layout === "torso" || layout === "torso-upper") {
    const h = layout === "torso" ? 128 : 102;
    setBoxFaceUv(arr, 5, 2, 74, 128, h, 388, 272);
    setBoxFaceUv(arr, 2, 2, 10, 128, 64, 388, 272);
    setBoxFaceUv(arr, 1, 130, 74, 64, h, 388, 272);
    setBoxFaceUv(arr, 4, 194, 74, 128, h, 388, 272);
    setBoxFaceUv(arr, 0, 322, 74, 64, h, 388, 272);
    setBoxFaceUv(arr, 3, 2, 202, 128, 64, 388, 272);
  } else if (layout === "torso-lower") {
    setBoxFaceUv(arr, 5, 2, 176, 128, 26, 388, 272);
    setBoxFaceUv(arr, 2, 134, 206, 64, 32, 388, 272);
    setBoxFaceUv(arr, 1, 130, 176, 64, 26, 388, 272);
    setBoxFaceUv(arr, 4, 194, 176, 128, 26, 388, 272);
    setBoxFaceUv(arr, 0, 322, 176, 64, 26, 388, 272);
    setBoxFaceUv(arr, 3, 2, 202, 128, 64, 388, 272);
  } else if (layout === "head") {
    setBoxFaceUv(arr, 5, 0, 0, 256, 256, 256, 256);
    for (const fi of [0, 1, 2, 3, 4]) {
      setBoxFaceUv(arr, fi, 2, 2, 4, 4, 256, 256);
    }
  } else if (layout === "limb-upper" || layout === "limb") {
    setBoxFaceUv(arr, 0, 2, 66, 64, 64, 264, 284);
    setBoxFaceUv(arr, 5, 66, 66, 64, 64, 264, 284);
    setBoxFaceUv(arr, 1, 130, 66, 64, 64, 264, 284);
    setBoxFaceUv(arr, 4, 194, 66, 64, 64, 264, 284);
    setBoxFaceUv(arr, 2, 2, 2, 64, 64, 264, 284);
    setBoxFaceUv(arr, 3, 70, 30, 32, 32, 264, 284);
  } else if (layout === "limb-lower") {
    setBoxFaceUv(arr, 0, 2, 130, 64, 48, 264, 284);
    setBoxFaceUv(arr, 5, 66, 130, 64, 48, 264, 284);
    setBoxFaceUv(arr, 1, 130, 130, 64, 48, 264, 284);
    setBoxFaceUv(arr, 4, 194, 130, 64, 48, 264, 284);
    setBoxFaceUv(arr, 2, 2, 182, 32, 32, 264, 284);
    setBoxFaceUv(arr, 3, 38, 182, 32, 32, 264, 284);
  } else {
    setBoxFaceUv(arr, 0, 2, 218, 64, 16, 264, 284);
    setBoxFaceUv(arr, 5, 66, 218, 64, 16, 264, 284);
    setBoxFaceUv(arr, 1, 130, 218, 64, 16, 264, 284);
    setBoxFaceUv(arr, 4, 2, 238, 64, 16, 264, 284);
    setBoxFaceUv(arr, 2, 162, 238, 32, 32, 264, 284);
    setBoxFaceUv(arr, 3, 198, 218, 64, 64, 264, 284);
  }

  uv.needsUpdate = true;
  return geom;
}

/**
 * Clean-room parametric R6 beveled brick (0.065 stud chamfer) whose UVs map directly
 * into Roblox's 1024x512 R6 Full Atlas (identical to Studio meshes/*.mesh).
 */
export function createBeveledR6PartGeometry(
  slot: Exclude<CompositeSlot, "head">
): THREE.BufferGeometry {
  const halfX = slot === "torso" ? 1.0 : 0.5;
  const halfY = 1.0;
  const halfZ = 0.5;
  const bevel = 0.065;
  const ix = halfX - bevel;
  const iy = halfY - bevel;
  const iz = halfZ - bevel;

  const baseX =
    slot === "torso"
      ? 0
      : slot === "rightArm"
        ? 200
        : slot === "leftArm"
          ? 400
          : slot === "rightLeg"
            ? 600
            : 800;

  // Map a point (px, py, pz) + face direction onto R6 1024x512 atlas coords
  const uFromY = (py: number) => (baseX + 34 + ((py + iy) / (2 * iy)) * 124) / 1024;
  const vFromCanvasY = (cy: number) => 1 - cy / 512;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const pushTri = (
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    uv1: [number, number],
    uv2: [number, number],
    uv3: [number, number],
    norm?: [number, number, number]
  ) => {
    positions.push(...p1, ...p2, ...p3);
    uvs.push(...uv1, ...uv2, ...uv3);
    if (norm) {
      normals.push(...norm, ...norm, ...norm);
    } else {
      const ux = p2[0] - p1[0];
      const uy = p2[1] - p1[1];
      const uz = p2[2] - p1[2];
      const vx = p3[0] - p1[0];
      const vy = p3[1] - p1[1];
      const vz = p3[2] - p1[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    }
  };

  // Counter-clockwise winding viewed from outside
  const pushQuad = (
    bl: [number, number, number],
    br: [number, number, number],
    tr: [number, number, number],
    tl: [number, number, number],
    uvBL: [number, number],
    uvBR: [number, number],
    uvTR: [number, number],
    uvTL: [number, number],
    norm?: [number, number, number]
  ) => {
    pushTri(bl, br, tr, uvBL, uvBR, uvTR, norm);
    pushTri(bl, tr, tl, uvBL, uvTR, uvTL, norm);
  };

  const uvMain = (py: number, cy: number): [number, number] => [uFromY(py), vFromCanvasY(cy)];

  // Perimeter strips depend on Right-handed vs Left/Torso atlas unwrap order
  const isRightSide = slot === "rightArm" || slot === "rightLeg";
  const fY0 = isRightSide ? 254 : 126;
  const fY1 = isRightSide ? 194 : 66;
  const bY0 = isRightSide ? 66 : 194;
  const bY1 = isRightSide ? 126 : 254;
  const lY0 = isRightSide ? 318 : 190;
  const lY1 = isRightSide ? 258 : 130;
  const rY0 = isRightSide ? 130 : 2;
  const rY1 = isRightSide ? 190 : 62;

  const torsoF0 = slot === "torso" ? 190 : fY0;
  const torsoF1 = slot === "torso" ? 66 : fY1;
  const torsoB0 = slot === "torso" ? 258 : bY0;
  const torsoB1 = slot === "torso" ? 382 : bY1;
  const torsoL0 = slot === "torso" ? 254 : lY0;
  const torsoL1 = slot === "torso" ? 194 : lY1;
  const torsoR0 = slot === "torso" ? 386 : rY0;
  const torsoR1 = slot === "torso" ? 446 : rY1;

  // 1. Main 6 flat faces (bevel inset)
  // Front -Z: from viewer at -Z looking at +Z, +X is viewer left, -X is viewer right
  pushQuad(
    [ix, -iy, -halfZ],
    [-ix, -iy, -halfZ],
    [-ix, iy, -halfZ],
    [ix, iy, -halfZ],
    uvMain(-iy, torsoF1),
    uvMain(-iy, torsoF0),
    uvMain(iy, torsoF0),
    uvMain(iy, torsoF1),
    [0, 0, -1]
  );
  // Back +Z
  pushQuad(
    [-ix, -iy, halfZ],
    [ix, -iy, halfZ],
    [ix, iy, halfZ],
    [-ix, iy, halfZ],
    uvMain(-iy, torsoB0),
    uvMain(-iy, torsoB1),
    uvMain(iy, torsoB1),
    uvMain(iy, torsoB0),
    [0, 0, 1]
  );
  // Left -X
  pushQuad(
    [-halfX, -iy, -iz],
    [-halfX, -iy, iz],
    [-halfX, iy, iz],
    [-halfX, iy, -iz],
    uvMain(-iy, torsoL1),
    uvMain(-iy, torsoL0),
    uvMain(iy, torsoL0),
    uvMain(iy, torsoL1),
    [-1, 0, 0]
  );
  // Right +X
  pushQuad(
    [halfX, -iy, iz],
    [halfX, -iy, -iz],
    [halfX, iy, -iz],
    [halfX, iy, iz],
    uvMain(-iy, torsoR0),
    uvMain(-iy, torsoR1),
    uvMain(iy, torsoR1),
    uvMain(iy, torsoR0),
    [1, 0, 0]
  );

  // Top +Y & Bottom -Y caps map cleanly to the top/bottom edge strips [baseX+162] / [baseX+30]
  const uTop = (baseX + 166) / 1024;
  const uTopRight = (baseX + 188) / 1024;
  const uBot = (baseX + 6) / 1024;
  const uBotRight = (baseX + 28) / 1024;

  pushQuad(
    [-ix, halfY, iz],
    [ix, halfY, iz],
    [ix, halfY, -iz],
    [-ix, halfY, -iz],
    [uTop, vFromCanvasY(torsoB0)],
    [uTop, vFromCanvasY(torsoB1)],
    [uTopRight, vFromCanvasY(torsoF1)],
    [uTopRight, vFromCanvasY(torsoF0)],
    [0, 1, 0]
  );
  pushQuad(
    [-ix, -halfY, -iz],
    [ix, -halfY, -iz],
    [ix, -halfY, iz],
    [-ix, -halfY, iz],
    [uBotRight, vFromCanvasY(torsoF0)],
    [uBotRight, vFromCanvasY(torsoF1)],
    [uBot, vFromCanvasY(torsoB1)],
    [uBot, vFromCanvasY(torsoB0)],
    [0, -1, 0]
  );

  // 2. 12 Chamfered Edge Bevels & 8 Corner Chamfer Triangles
  // Vertical edge bevels
  pushQuad(
    [-ix, -iy, -halfZ],
    [-halfX, -iy, -iz],
    [-halfX, iy, -iz],
    [-ix, iy, -halfZ],
    uvMain(-iy, torsoF0),
    uvMain(-iy, torsoL1),
    uvMain(iy, torsoL1),
    uvMain(iy, torsoF0)
  );
  pushQuad(
    [-halfX, -iy, iz],
    [-ix, -iy, halfZ],
    [-ix, iy, halfZ],
    [-halfX, iy, iz],
    uvMain(-iy, torsoL0),
    uvMain(-iy, torsoB0),
    uvMain(iy, torsoB0),
    uvMain(iy, torsoL0)
  );
  pushQuad(
    [ix, -iy, halfZ],
    [halfX, -iy, iz],
    [halfX, iy, iz],
    [ix, iy, halfZ],
    uvMain(-iy, torsoB1),
    uvMain(-iy, torsoR0),
    uvMain(iy, torsoR0),
    uvMain(iy, torsoB1)
  );
  pushQuad(
    [halfX, -iy, -iz],
    [ix, -iy, -halfZ],
    [ix, iy, -halfZ],
    [halfX, iy, -iz],
    uvMain(-iy, torsoR1),
    uvMain(-iy, torsoF1),
    uvMain(iy, torsoF1),
    uvMain(iy, torsoR1)
  );

  // Top edge bevels
  pushQuad(
    [ix, iy, -halfZ],
    [-ix, iy, -halfZ],
    [-ix, halfY, -iz],
    [ix, halfY, -iz],
    uvMain(iy, torsoF1),
    uvMain(iy, torsoF0),
    [uTop, vFromCanvasY(torsoF0)],
    [uTop, vFromCanvasY(torsoF1)]
  );
  pushQuad(
    [-ix, iy, halfZ],
    [ix, iy, halfZ],
    [ix, halfY, iz],
    [-ix, halfY, iz],
    uvMain(iy, torsoB0),
    uvMain(iy, torsoB1),
    [uTop, vFromCanvasY(torsoB1)],
    [uTop, vFromCanvasY(torsoB0)]
  );
  pushQuad(
    [-halfX, iy, -iz],
    [-halfX, iy, iz],
    [-ix, halfY, iz],
    [-ix, halfY, -iz],
    uvMain(iy, torsoL1),
    uvMain(iy, torsoL0),
    [uTop, vFromCanvasY(torsoL0)],
    [uTop, vFromCanvasY(torsoL1)]
  );
  pushQuad(
    [halfX, iy, iz],
    [halfX, iy, -iz],
    [ix, halfY, -iz],
    [ix, halfY, iz],
    uvMain(iy, torsoR0),
    uvMain(iy, torsoR1),
    [uTop, vFromCanvasY(torsoR1)],
    [uTop, vFromCanvasY(torsoR0)]
  );

  // Bottom edge bevels
  pushQuad(
    [-ix, -halfY, -iz],
    [-ix, -iy, -halfZ],
    [ix, -iy, -halfZ],
    [ix, -halfY, -iz],
    [uBot, vFromCanvasY(torsoF0)],
    uvMain(-iy, torsoF0),
    uvMain(-iy, torsoF1),
    [uBot, vFromCanvasY(torsoF1)]
  );
  pushQuad(
    [ix, -halfY, iz],
    [ix, -iy, halfZ],
    [-ix, -iy, halfZ],
    [-ix, -halfY, iz],
    [uBot, vFromCanvasY(torsoB1)],
    uvMain(-iy, torsoB1),
    uvMain(-iy, torsoB0),
    [uBot, vFromCanvasY(torsoB0)]
  );
  pushQuad(
    [-ix, -halfY, iz],
    [-halfX, -iy, iz],
    [-halfX, -iy, -iz],
    [-ix, -halfY, -iz],
    [uBot, vFromCanvasY(torsoL0)],
    uvMain(-iy, torsoL0),
    uvMain(-iy, torsoL1),
    [uBot, vFromCanvasY(torsoL1)]
  );
  pushQuad(
    [ix, -halfY, -iz],
    [halfX, -iy, -iz],
    [halfX, -iy, iz],
    [ix, -halfY, iz],
    [uBot, vFromCanvasY(torsoR1)],
    uvMain(-iy, torsoR1),
    uvMain(-iy, torsoR0),
    [uBot, vFromCanvasY(torsoR0)]
  );

  // 8 corner bevel triangles
  pushTri([-ix, iy, -halfZ], [-halfX, iy, -iz], [-ix, halfY, -iz], uvMain(iy, torsoF0), uvMain(iy, torsoL1), [uTop, vFromCanvasY(torsoF0)]);
  pushTri([-halfX, iy, iz], [-ix, iy, halfZ], [-ix, halfY, iz], uvMain(iy, torsoL0), uvMain(iy, torsoB0), [uTop, vFromCanvasY(torsoB0)]);
  pushTri([ix, iy, halfZ], [halfX, iy, iz], [ix, halfY, iz], uvMain(iy, torsoB1), uvMain(iy, torsoR0), [uTop, vFromCanvasY(torsoB1)]);
  pushTri([halfX, iy, -iz], [ix, iy, -halfZ], [ix, halfY, -iz], uvMain(iy, torsoR1), uvMain(iy, torsoF1), [uTop, vFromCanvasY(torsoF1)]);

  pushTri([-halfX, -iy, -iz], [-ix, -iy, -halfZ], [-ix, -halfY, -iz], uvMain(-iy, torsoL1), uvMain(-iy, torsoF0), [uBot, vFromCanvasY(torsoF0)]);
  pushTri([-ix, -iy, halfZ], [-halfX, -iy, iz], [-ix, -halfY, iz], uvMain(-iy, torsoB0), uvMain(-iy, torsoL0), [uBot, vFromCanvasY(torsoB0)]);
  pushTri([halfX, -iy, iz], [ix, -iy, halfZ], [ix, -halfY, iz], uvMain(-iy, torsoR0), uvMain(-iy, torsoB1), [uBot, vFromCanvasY(torsoB1)]);
  pushTri([ix, -iy, -halfZ], [halfX, -iy, -iz], [ix, -halfY, -iz], uvMain(-iy, torsoF1), uvMain(-iy, torsoR1), [uBot, vFromCanvasY(torsoF1)]);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Clean-room parametric Roblox Classic Head (exact rounded-cylinder profile
 * observed in Studio heads/head.mesh) whose front -Z arc projects the Face
 * decal un-mirrored and upright.
 */
export function createClassicHeadGeometry(
  width = 1.2,
  height = 1.2,
  depth = 1.2
): THREE.BufferGeometry {
  const rx = width * 0.5;
  const ry = height * 0.5;
  const rz = depth * 0.5;

  // Build stacked lathe rings matching Roblox head.mesh profile:
  // bottom pole -> 5 bottom quarter-circle fillet rings -> 2 vertical wall rings -> 5 top fillet rings -> top pole
  const profile: Array<{ yNorm: number; rNorm: number }> = [];
  const capSteps = 5;
  for (let s = capSteps; s >= 0; s--) {
    const theta = (s / capSteps) * (Math.PI / 2);
    profile.push({
      rNorm: 0.5 + 0.5 * Math.cos(theta),
      yNorm: -(0.5 + 0.5 * Math.sin(theta)),
    });
  }
  profile.push({ rNorm: 1.0, yNorm: -0.25 });
  profile.push({ rNorm: 1.0, yNorm: 0.25 });
  for (let s = 0; s <= capSteps; s++) {
    const theta = (s / capSteps) * (Math.PI / 2);
    profile.push({
      rNorm: 0.5 + 0.5 * Math.cos(theta),
      yNorm: 0.5 + 0.5 * Math.sin(theta),
    });
  }

  const radialSegs = 32;
  const ringCount = profile.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < ringCount; r++) {
    const { yNorm, rNorm } = profile[r];
    const py = yNorm * ry;
    for (let c = 0; c <= radialSegs; c++) {
      const phi = (c / radialSegs) * Math.PI * 2;
      const px = Math.sin(phi) * rNorm * rx;
      const pz = Math.cos(phi) * rNorm * rz;
      positions.push(px, py, pz);

      // Front -Z arc maps cleanly to 256x256 face canvas without horizontal mirror:
      // Viewed from -Z looking toward +Z: +X is viewer left (u < 0.5), -X is viewer right (u > 0.5)
      if (pz < -0.15 * rz && Math.abs(yNorm) < 0.9) {
        const horizAngle = Math.atan2(-px / Math.max(0.01, rx), -pz / Math.max(0.01, rz));
        if (Math.abs(horizAngle) <= 0.92) {
          const u = THREE.MathUtils.clamp(horizAngle / 1.55 + 0.5, 0.04, 0.96);
          const v = THREE.MathUtils.clamp(py / (height * 0.86) + 0.5, 0.04, 0.96);
          uvs.push(u, v);
          continue;
        }
      }
      uvs.push(0.015, 0.985);
    }
  }

  const stride = radialSegs + 1;
  for (let r = 0; r < ringCount - 1; r++) {
    for (let c = 0; c < radialSegs; c++) {
      const a = r * stride + c;
      const b = a + 1;
      const d = (r + 1) * stride + c;
      const e = d + 1;
      indices.push(a, b, d);
      indices.push(b, e, d);
    }
  }

  // Close top & bottom flat disc poles
  const bottomCenterIdx = positions.length / 3;
  positions.push(0, -ry, 0);
  uvs.push(0.015, 0.985);
  for (let c = 0; c < radialSegs; c++) {
    indices.push(bottomCenterIdx, c + 1, c);
  }

  const topCenterIdx = positions.length / 3;
  positions.push(0, ry, 0);
  uvs.push(0.015, 0.985);
  const topRingStart = (ringCount - 1) * stride;
  for (let c = 0; c < radialSegs; c++) {
    indices.push(topCenterIdx, topRingStart + c, topRingStart + c + 1);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}
