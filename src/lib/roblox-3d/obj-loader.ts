import * as THREE from "three";
import type { RobloxMaterialLibrary } from "./mtl-loader";
import {
  hasRobloxEmission,
  patchRobloxStandardMaterial,
  type RobloxMaterialUserData,
} from "./shaders";

const OBJECT_PATTERN = /^[og]\s*(.+)?/;
const MTLLIB_PATTERN = /^mtllib /;
const USEMTL_PATTERN = /^usemtl /;
const USEMAP_PATTERN = /^usemap /;

interface MaterialSlice {
  index: number;
  name: string;
  mtllib: string;
  smooth: boolean;
  groupStart: number;
  groupEnd: number;
  groupCount: number;
  inherited: boolean;
}

interface ParsedGeometryData {
  type?: "Line" | "Points";
  vertices: number[];
  normals: number[];
  colors: number[];
  uvs: number[];
  hasUVIndices: boolean;
}

interface ParsedObject {
  name: string;
  fromDeclaration: boolean;
  geometry: ParsedGeometryData;
  materials: MaterialSlice[];
  smooth: boolean;
}

export interface ParsedRobloxModel {
  object: THREE.Group;
  hasEmissive: boolean;
  dispose(): void;
}

/**
 * Sanitizes Windows C++ indeterminate/NaN floats sometimes emitted by Roblox's OBJ exporter.
 */
export function cleanRobloxObjText(rawObj: string): string {
  return rawObj
    .replace(/-?1\.#(?:IND|QNAN|INF)/gi, "0")
    .replace(/\r\n/g, "\n")
    .replace(/\\\n/g, "");
}

function cloneMaterialSlice(src: MaterialSlice, index: number): MaterialSlice {
  return {
    index,
    name: src.name,
    mtllib: src.mtllib,
    smooth: src.smooth,
    groupStart: 0,
    groupEnd: -1,
    groupCount: -1,
    inherited: false,
  };
}

class ObjParserState {
  readonly objects: ParsedObject[] = [];
  object!: ParsedObject;
  readonly vertices: number[] = [];
  readonly normals: number[] = [];
  readonly colors: Array<number | undefined> = [];
  readonly uvs: number[] = [];
  readonly materialLibraries: string[] = [];

  private readonly vA = new THREE.Vector3();
  private readonly vB = new THREE.Vector3();
  private readonly vC = new THREE.Vector3();
  private readonly cb = new THREE.Vector3();
  private readonly ab = new THREE.Vector3();

  constructor() {
    this.startObject("", false);
  }

  currentMaterial(obj: ParsedObject = this.object): MaterialSlice | undefined {
    return obj.materials.length > 0 ? obj.materials[obj.materials.length - 1] : undefined;
  }

  finalizeObject(end: boolean, obj: ParsedObject = this.object): MaterialSlice | undefined {
    const last = this.currentMaterial(obj);
    if (last && last.groupEnd === -1) {
      last.groupEnd = obj.geometry.vertices.length / 3;
      last.groupCount = last.groupEnd - last.groupStart;
      last.inherited = false;
    }

    if (end && obj.materials.length > 1) {
      for (let i = obj.materials.length - 1; i >= 0; i--) {
        if (obj.materials[i].groupCount <= 0) {
          obj.materials.splice(i, 1);
        }
      }
    }

    if (end && obj.materials.length === 0) {
      obj.materials.push({
        index: 0,
        name: "",
        mtllib: "",
        smooth: obj.smooth,
        groupStart: 0,
        groupEnd: obj.geometry.vertices.length / 3,
        groupCount: obj.geometry.vertices.length / 3,
        inherited: false,
      });
    }

    return last;
  }

  startMaterial(name: string, libraries: string[]): MaterialSlice {
    const prev = this.finalizeObject(false);
    if (prev && (prev.inherited || prev.groupCount <= 0)) {
      this.object.materials.splice(prev.index, 1);
    }

    const slice: MaterialSlice = {
      index: this.object.materials.length,
      name: name || "",
      mtllib: libraries.length > 0 ? libraries[libraries.length - 1] : "",
      smooth: prev !== undefined ? prev.smooth : this.object.smooth,
      groupStart: prev !== undefined ? prev.groupEnd : 0,
      groupEnd: -1,
      groupCount: -1,
      inherited: false,
    };
    this.object.materials.push(slice);
    return slice;
  }

  startObject(name: string, fromDeclaration = true): void {
    if (this.object && !this.object.fromDeclaration) {
      this.object.name = name;
      this.object.fromDeclaration = fromDeclaration;
      return;
    }

    const previousMaterial = this.object ? this.finalizeObject(false) : undefined;
    if (this.object) {
      this.finalizeObject(true);
    }

    this.object = {
      name: name || "",
      fromDeclaration,
      geometry: {
        vertices: [],
        normals: [],
        colors: [],
        uvs: [],
        hasUVIndices: false,
      },
      materials: [],
      smooth: true,
    };

    if (previousMaterial && previousMaterial.name) {
      const inherited = cloneMaterialSlice(previousMaterial, 0);
      inherited.inherited = true;
      this.object.materials.push(inherited);
    }

    this.objects.push(this.object);
  }

  finalize(): void {
    if (this.object) {
      this.finalizeObject(true);
    }
  }

  private parseVertexIndex(value: string, len: number): number {
    const idx = parseInt(value, 10);
    return (idx >= 0 ? idx - 1 : idx + len / 3) * 3;
  }

  private parseNormalIndex(value: string, len: number): number {
    const idx = parseInt(value, 10);
    return (idx >= 0 ? idx - 1 : idx + len / 3) * 3;
  }

  private parseUVIndex(value: string, len: number): number {
    const idx = parseInt(value, 10);
    return (idx >= 0 ? idx - 1 : idx + len / 2) * 2;
  }

  private addVertex(a: number, b: number, c: number): void {
    const src = this.vertices;
    const dst = this.object.geometry.vertices;
    dst.push(src[a], src[a + 1], src[a + 2]);
    dst.push(src[b], src[b + 1], src[b + 2]);
    dst.push(src[c], src[c + 1], src[c + 2]);
  }

  private addNormal(a: number, b: number, c: number): void {
    const src = this.normals;
    const dst = this.object.geometry.normals;
    dst.push(src[a], src[a + 1], src[a + 2]);
    dst.push(src[b], src[b + 1], src[b + 2]);
    dst.push(src[c], src[c + 1], src[c + 2]);
  }

  private addFaceNormal(a: number, b: number, c: number): void {
    const src = this.vertices;
    const dst = this.object.geometry.normals;
    this.vA.fromArray(src, a);
    this.vB.fromArray(src, b);
    this.vC.fromArray(src, c);
    this.cb.subVectors(this.vC, this.vB);
    this.ab.subVectors(this.vA, this.vB);
    this.cb.cross(this.ab);
    if (this.cb.lengthSq() > 0) {
      this.cb.normalize();
    } else {
      this.cb.set(0, 1, 0);
    }
    dst.push(this.cb.x, this.cb.y, this.cb.z);
    dst.push(this.cb.x, this.cb.y, this.cb.z);
    dst.push(this.cb.x, this.cb.y, this.cb.z);
  }

  private addColor(a: number, b?: number, c?: number): void {
    const src = this.colors;
    const dst = this.object.geometry.colors;
    const ia = (a / 3) * 4;
    if (src[ia] !== undefined) {
      dst.push(src[ia]!, src[ia + 1]!, src[ia + 2]!, src[ia + 3]!);
    }
    if (b !== undefined) {
      const ib = (b / 3) * 4;
      if (src[ib] !== undefined) {
        dst.push(src[ib]!, src[ib + 1]!, src[ib + 2]!, src[ib + 3]!);
      }
    }
    if (c !== undefined) {
      const ic = (c / 3) * 4;
      if (src[ic] !== undefined) {
        dst.push(src[ic]!, src[ic + 1]!, src[ic + 2]!, src[ic + 3]!);
      }
    }
  }

  private addUV(a: number, b: number, c: number): void {
    const src = this.uvs;
    const dst = this.object.geometry.uvs;
    dst.push(src[a], src[a + 1]);
    dst.push(src[b], src[b + 1]);
    dst.push(src[c], src[c + 1]);
  }

  private addDefaultUV(): void {
    this.object.geometry.uvs.push(0, 0, 0, 0, 0, 0);
  }

  addFace(
    a: string,
    b: string,
    c: string,
    ua?: string,
    ub?: string,
    uc?: string,
    na?: string,
    nb?: string,
    nc?: string
  ): void {
    const vLen = this.vertices.length;
    const ia = this.parseVertexIndex(a, vLen);
    const ib = this.parseVertexIndex(b, vLen);
    const ic = this.parseVertexIndex(c, vLen);

    this.addVertex(ia, ib, ic);
    this.addColor(ia, ib, ic);

    if (na !== undefined && na !== "" && nb !== undefined && nc !== undefined) {
      const nLen = this.normals.length;
      this.addNormal(
        this.parseNormalIndex(na, nLen),
        this.parseNormalIndex(nb, nLen),
        this.parseNormalIndex(nc, nLen)
      );
    } else {
      this.addFaceNormal(ia, ib, ic);
    }

    if (ua !== undefined && ua !== "" && ub !== undefined && uc !== undefined) {
      const uvLen = this.uvs.length;
      this.addUV(
        this.parseUVIndex(ua, uvLen),
        this.parseUVIndex(ub, uvLen),
        this.parseUVIndex(uc, uvLen)
      );
      this.object.geometry.hasUVIndices = true;
    } else {
      this.addDefaultUV();
    }
  }

  addPointGeometry(vertices: string[]): void {
    this.object.geometry.type = "Points";
    const vLen = this.vertices.length;
    for (const v of vertices) {
      const idx = this.parseVertexIndex(v, vLen);
      this.object.geometry.vertices.push(
        this.vertices[idx],
        this.vertices[idx + 1],
        this.vertices[idx + 2]
      );
      this.addColor(idx);
    }
  }

  addLineGeometry(vertices: string[], uvs: string[]): void {
    this.object.geometry.type = "Line";
    const vLen = this.vertices.length;
    const uvLen = this.uvs.length;
    for (const v of vertices) {
      const idx = this.parseVertexIndex(v, vLen);
      this.object.geometry.vertices.push(
        this.vertices[idx],
        this.vertices[idx + 1],
        this.vertices[idx + 2]
      );
    }
    for (const uv of uvs) {
      const idx = this.parseUVIndex(uv, uvLen);
      this.object.geometry.uvs.push(this.uvs[idx], this.uvs[idx + 1]);
    }
  }
}

/**
 * Faithful TypeScript port of Roblox's Thumbnails3d.js OBJLoader (sL):
 * - Preserves 4-component RGBA vertex colors (`v x y z r g b a`) without sRGB->linear mutation
 * - Detects per-vertex alpha (`a < 1`) and `rbx_alphamode` ("transparent" / "tintmask" / "overlay")
 * - Applies Roblox `rbx_color` & `rbxBlendMode` shader patches and `alphaTest = 0.05`
 * - Tracks emissive materials so the caller can engage Roblox's bloom/tonemap pass
 */
export function parseRobloxObj(
  rawObjText: string,
  materialLibrary: RobloxMaterialLibrary | null
): ParsedRobloxModel {
  const cleaned = cleanRobloxObjText(rawObjText);
  const state = new ObjParserState();
  const lines = cleaned.split("\n");

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.length === 0) continue;

    const firstChar = line.charAt(0);
    if (firstChar === "#" || firstChar === "\0") continue;

    if (firstChar === "v") {
      const data = line.split(/\s+/);
      switch (data[0]) {
        case "v": {
          state.vertices.push(
            parseFloat(data[1]) || 0,
            parseFloat(data[2]) || 0,
            parseFloat(data[3]) || 0
          );
          if (data.length >= 7) {
            state.colors.push(
              parseFloat(data[4]),
              parseFloat(data[5]),
              parseFloat(data[6]),
              data[7] !== undefined ? parseFloat(data[7]) : 1
            );
          } else {
            state.colors.push(undefined, undefined, undefined, undefined);
          }
          break;
        }
        case "vn":
          state.normals.push(
            parseFloat(data[1]) || 0,
            parseFloat(data[2]) || 0,
            parseFloat(data[3]) || 0
          );
          break;
        case "vt":
          state.uvs.push(parseFloat(data[1]) || 0, parseFloat(data[2]) || 0);
          break;
        default:
          break;
      }
    } else if (firstChar === "f") {
      const tokens = line.slice(1).trim().split(/\s+/);
      const faceVerts: string[][] = [];
      for (const tok of tokens) {
        if (tok.length > 0) faceVerts.push(tok.split("/"));
      }
      if (faceVerts.length >= 3) {
        const v0 = faceVerts[0];
        for (let j = 1; j < faceVerts.length - 1; j++) {
          const v1 = faceVerts[j];
          const v2 = faceVerts[j + 1];
          state.addFace(v0[0], v1[0], v2[0], v0[1], v1[1], v2[1], v0[2], v1[2], v2[2]);
        }
      }
    } else if (firstChar === "l") {
      const parts = line.slice(1).trim().split(/\s+/);
      const lineVerts: string[] = [];
      const lineUVs: string[] = [];
      if (line.indexOf("/") === -1) {
        lineVerts.push(...parts);
      } else {
        for (const part of parts) {
          const split = part.split("/");
          if (split[0]) lineVerts.push(split[0]);
          if (split[1]) lineUVs.push(split[1]);
        }
      }
      state.addLineGeometry(lineVerts, lineUVs);
    } else if (firstChar === "p") {
      state.addPointGeometry(line.slice(1).trim().split(/\s+/));
    } else if (OBJECT_PATTERN.test(line)) {
      const name = line.slice(1).trim();
      state.startObject(name);
    } else if (USEMTL_PATTERN.test(line)) {
      state.startMaterial(line.slice(7).trim(), state.materialLibraries);
    } else if (MTLLIB_PATTERN.test(line)) {
      state.materialLibraries.push(line.slice(7).trim());
    } else if (USEMAP_PATTERN.test(line)) {
      // Legacy Wavefront directive; textures are defined in MTL
    } else if (firstChar === "s") {
      const parts = line.split(/\s+/);
      if (parts.length > 1) {
        const val = parts[1].trim().toLowerCase();
        state.object.smooth = val !== "0" && val !== "off";
      } else {
        state.object.smooth = true;
      }
      const curMat = state.currentMaterial();
      if (curMat) curMat.smooth = state.object.smooth;
    }
  }

  state.finalize();

  const container = new THREE.Group();
  const createdMaterials = new Map<string, THREE.Material>();
  const usedBaseMaterials = new Set<THREE.Material>();
  const ownedGeometries = new Set<THREE.BufferGeometry>();
  const ownedMaterials = new Set<THREE.Material>();
  const ownedTextures = new Set<THREE.Texture>();
  let hasEmissive = false;

  const hasObjects = !(
    state.objects.length === 1 && state.objects[0].geometry.vertices.length === 0
  );

  if (hasObjects) {
    for (const obj of state.objects) {
      const geoData = obj.geometry;
      if (geoData.vertices.length === 0) continue;

      const isLine = geoData.type === "Line";
      const isPoints = geoData.type === "Points";
      const vertexCount = geoData.vertices.length / 3;
      const hasVertexColors = geoData.colors.length === vertexCount * 4;
      let hasVertexAlpha = false;

      const geometry = new THREE.BufferGeometry();
      ownedGeometries.add(geometry);
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(geoData.vertices, 3));

      if (geoData.normals.length === geoData.vertices.length) {
        geometry.setAttribute("normal", new THREE.Float32BufferAttribute(geoData.normals, 3));
      } else if (!isLine && !isPoints) {
        geometry.computeVertexNormals();
      }

      if (hasVertexColors) {
        for (let ci = 3; ci < geoData.colors.length; ci += 4) {
          if (geoData.colors[ci] < 1) {
            hasVertexAlpha = true;
            break;
          }
        }
        geometry.setAttribute("color", new THREE.Float32BufferAttribute(geoData.colors, 4));
      }

      if (geoData.hasUVIndices && geoData.uvs.length === vertexCount * 2) {
        geometry.setAttribute("uv", new THREE.Float32BufferAttribute(geoData.uvs, 2));
      }

      const meshMaterials: THREE.Material[] = [];

      for (const slice of obj.materials) {
        const cacheKey = `${slice.name}_${slice.smooth}_${hasVertexColors}_${hasVertexAlpha}`;
        let material = createdMaterials.get(cacheKey);

        if (!material) {
          let wasCloned = false;
          if (materialLibrary) {
            const base = materialLibrary.create(slice.name);
            if (isLine) {
              const lineMat = new THREE.LineBasicMaterial();
              lineMat.color.copy(base.color);
              material = lineMat;
            } else if (isPoints) {
              const ptsMat = new THREE.PointsMaterial({ size: 10, sizeAttenuation: false });
              ptsMat.color.copy(base.color);
              ptsMat.map = base.map;
              material = ptsMat;
            } else if (usedBaseMaterials.has(base)) {
              material = base.clone();
              wasCloned = true;
            } else {
              usedBaseMaterials.add(base);
              material = base;
            }
          }

          if (!material) {
            if (isLine) {
              material = new THREE.LineBasicMaterial();
            } else if (isPoints) {
              material = new THREE.PointsMaterial({ size: 1, sizeAttenuation: false });
            } else {
              material = patchRobloxStandardMaterial(
                new THREE.MeshStandardMaterial({ metalness: 0, roughness: 1 })
              );
            }
          }

          material.name = slice.name;
          if ("vertexColors" in material) {
            material.vertexColors = hasVertexColors;
          }

          if (material instanceof THREE.MeshStandardMaterial) {
            material.flatShading = !slice.smooth;
            const userData = (material.userData ?? {}) as RobloxMaterialUserData;
            const isTransparent =
              hasVertexAlpha || userData.rbx_alphamode === "transparent";

            if (isTransparent) {
              material.alphaTest = 0.05;
              material.transparent = true;
              if (hasVertexAlpha && material.map) {
                // Clone texture handle so ClampToEdge does not mutate sibling materials
                const clampedMap = material.map.clone();
                clampedMap.wrapS = THREE.ClampToEdgeWrapping;
                clampedMap.wrapT = THREE.ClampToEdgeWrapping;
                clampedMap.needsUpdate = true;
                material.map = clampedMap;
                ownedTextures.add(clampedMap);
              }
            }

            // Re-apply shader patch whenever cloned or using SurfaceAppearance/transparent mode
            if (wasCloned || isTransparent || userData.rbx_color) {
              patchRobloxStandardMaterial(material, {
                isTransparentOrVertexAlpha: isTransparent,
              });
            }

            if (hasRobloxEmission(material)) {
              hasEmissive = true;
            }
          }

          ownedMaterials.add(material);
          createdMaterials.set(cacheKey, material);
        }

        meshMaterials.push(material);
      }

      let mesh: THREE.Object3D;
      if (meshMaterials.length > 1) {
        for (let mi = 0; mi < obj.materials.length; mi++) {
          const slice = obj.materials[mi];
          geometry.addGroup(slice.groupStart, slice.groupCount, mi);
        }
        mesh = isLine
          ? new THREE.LineSegments(geometry, meshMaterials)
          : isPoints
            ? new THREE.Points(geometry, meshMaterials)
            : new THREE.Mesh(geometry, meshMaterials);
      } else {
        const single = meshMaterials[0];
        mesh = isLine
          ? new THREE.LineSegments(geometry, single)
          : isPoints
            ? new THREE.Points(geometry, single)
            : new THREE.Mesh(geometry, single);
      }

      mesh.name = obj.name;
      container.add(mesh);
    }
  } else if (state.vertices.length > 0) {
    const ptsMat = new THREE.PointsMaterial({ size: 1, sizeAttenuation: false });
    const geometry = new THREE.BufferGeometry();
    ownedGeometries.add(geometry);
    ownedMaterials.add(ptsMat);
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(state.vertices, 3));
    if (state.colors.length > 0 && state.colors[0] !== undefined) {
      geometry.setAttribute(
        "color",
        new THREE.Float32BufferAttribute(state.colors as number[], 4)
      );
      ptsMat.vertexColors = true;
    }
    container.add(new THREE.Points(geometry, ptsMat));
  }

  return {
    object: container,
    hasEmissive,
    dispose() {
      ownedGeometries.forEach((g) => g.dispose());
      ownedGeometries.clear();
      ownedMaterials.forEach((m) => m.dispose());
      ownedMaterials.clear();
      ownedTextures.forEach((t) => t.dispose());
      ownedTextures.clear();
      materialLibrary?.dispose();
    },
  };
}
