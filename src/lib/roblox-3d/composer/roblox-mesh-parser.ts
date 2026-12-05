import * as THREE from "three";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";

export interface ParsedRobloxMesh {
  geometry: THREE.BufferGeometry;
  version: string;
  vertexCount: number;
  faceCount: number;
}

const asciiDecoder = new TextDecoder("utf-8");

let dracoLoaderSingleton: DRACOLoader | null = null;

function getDracoLoader(): DRACOLoader {
  if (!dracoLoaderSingleton) {
    dracoLoaderSingleton = new DRACOLoader();
    dracoLoaderSingleton.setDecoderPath("/draco/");
  }
  return dracoLoaderSingleton;
}

function finalizeGeometry(
  positions: Float32Array,
  normals: Float32Array | null,
  uvs: Float32Array,
  indices: Uint32Array | Uint16Array | null
): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  if (uvs.length > 0) {
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  }
  if (indices) {
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  }
  if (normals && normals.length === positions.length) {
    geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  } else {
    geometry.computeVertexNormals();
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

function parseAsciiMeshV1(text: string, isV100: boolean): ParsedRobloxMesh {
  const lines = text.split(/\r?\n/);
  const declaredFaces = Number.parseInt((lines[1] || "0").trim(), 10) || 0;
  const body = lines.slice(2).join(" ");

  const scale = isV100 ? 0.5 : 1.0;
  const posList: number[] = [];
  const normList: number[] = [];
  const uvList: number[] = [];

  const vecRe = /\[\s*([-+0-9.eE]+)\s*,\s*([-+0-9.eE]+)\s*,\s*([-+0-9.eE]+)\s*\]/g;
  const vectors: Array<[number, number, number]> = [];
  let m: RegExpExecArray | null;
  while ((m = vecRe.exec(body)) !== null) {
    vectors.push([Number(m[1]) || 0, Number(m[2]) || 0, Number(m[3]) || 0]);
  }

  // Every vertex is 3 vectors: [pos][norm][uvw]; every face is 3 vertices (9 vectors)
  const vertexCount = Math.floor(vectors.length / 3);
  const faceCount = Math.min(
    declaredFaces > 0 ? declaredFaces : Math.floor(vertexCount / 3),
    Math.floor(vertexCount / 3)
  );
  const usedVertices = faceCount * 3;

  for (let vi = 0; vi < usedVertices; vi++) {
    const p = vectors[vi * 3];
    const n = vectors[vi * 3 + 1];
    const uv = vectors[vi * 3 + 2];
    posList.push(p[0] * scale, p[1] * scale, p[2] * scale);
    normList.push(n[0], n[1], n[2]);
    // FileMesh v1.00 / v1.01 ASCII meshes store bottom-up V (already matching Three.js flipY = true)
    uvList.push(uv[0], uv[1]);
  }

  const geometry = finalizeGeometry(
    new Float32Array(posList),
    new Float32Array(normList),
    new Float32Array(uvList),
    null
  );

  return {
    geometry,
    version: isV100 ? "1.00" : "1.01",
    vertexCount: usedVertices,
    faceCount,
  };
}

function readBinaryVerticesAndFaces(
  view: DataView,
  vertOffset: number,
  numVerts: number,
  stride: number,
  faceOffset: number,
  lodStartFace: number,
  lodEndFace: number
): {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
} {
  const positions = new Float32Array(numVerts * 3);
  const normals = new Float32Array(numVerts * 3);
  const uvs = new Float32Array(numVerts * 2);

  for (let i = 0; i < numVerts; i++) {
    const o = vertOffset + i * stride;
    positions[i * 3] = view.getFloat32(o, true);
    positions[i * 3 + 1] = view.getFloat32(o + 4, true);
    positions[i * 3 + 2] = view.getFloat32(o + 8, true);

    normals[i * 3] = view.getFloat32(o + 12, true);
    normals[i * 3 + 1] = view.getFloat32(o + 16, true);
    normals[i * 3 + 2] = view.getFloat32(o + 20, true);

    uvs[i * 2] = view.getFloat32(o + 24, true);
    uvs[i * 2 + 1] = 1.0 - view.getFloat32(o + 28, true);
  }

  const triCount = Math.max(0, lodEndFace - lodStartFace);
  const indices = new Uint32Array(triCount * 3);
  for (let f = 0; f < triCount; f++) {
    const fo = faceOffset + (lodStartFace + f) * 12;
    indices[f * 3] = view.getUint32(fo, true);
    indices[f * 3 + 1] = view.getUint32(fo + 4, true);
    indices[f * 3 + 2] = view.getUint32(fo + 8, true);
  }

  return { positions, normals, uvs, indices };
}

function firstLodRange(offsets: number[], numFaces: number): [number, number] {
  const [start, end] = offsets;
  return offsets.length >= 2 && end > start && end <= numFaces
    ? [start, end]
    : [0, numFaces];
}

function parseChunkedV6V7(bytes: Uint8Array, view: DataView, version: string, startOffset: number) {
  let off = startOffset;
  let coreMeshVer = 0;
  let corePayload: Uint8Array | null = null;
  let lodOffsets: number[] = [];

  while (off + 16 <= bytes.length) {
    const chunkName = asciiDecoder.decode(bytes.subarray(off, off + 8)).replace(/\0+$/, "");
    const chunkVer = view.getUint32(off + 8, true);
    const chunkSize = view.getUint32(off + 12, true);
    off += 16;
    if (off + chunkSize > bytes.length) break;

    const payload = bytes.subarray(off, off + chunkSize);
    off += chunkSize;

    if (chunkName === "COREMESH" && !corePayload) {
      coreMeshVer = chunkVer;
      corePayload = payload;
    } else if (chunkName === "LODS" && payload.length >= 10) {
      // LODS v1: u16 lodType, u32 numLods, followed by numLods * u32 offsets (or numHighQualityLods + numLods)
      const pv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
      // Inspect count: in v6/v7 LODS chunk, first u16 = lodType, u8 numHQ, u32 numLodOffsets
      const countCandidate = pv.getUint32(3, true);
      if (countCandidate > 0 && 7 + countCandidate * 4 <= payload.length) {
        for (let i = 0; i < countCandidate; i++) {
          lodOffsets.push(pv.getUint32(7 + i * 4, true));
        }
      }
    }
  }

  return { version, coreMeshVer, corePayload, lodOffsets };
}

export async function parseRobloxMesh(bytes: Uint8Array): Promise<ParsedRobloxMesh> {
  if (bytes.length < 13) {
    throw new Error("Roblox mesh file is too small");
  }

  const headerLine = asciiDecoder.decode(bytes.subarray(0, 12));
  const versionMatch = headerLine.match(/^version (\d+\.\d+)/);
  if (!versionMatch) {
    throw new Error(`Invalid Roblox mesh header: ${headerLine}`);
  }
  const version = versionMatch[1];

  if (version === "1.00" || version === "1.01") {
    return parseAsciiMeshV1(asciiDecoder.decode(bytes), version === "1.00");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let cursor = 12;
  if (bytes[cursor] === 0x0d) cursor += 1;
  if (bytes[cursor] === 0x0a) cursor += 1;

  if (version === "2.00") {
    const headerSize = view.getUint16(cursor, true);
    const vertexSize = bytes[cursor + 2];
    const faceSize = bytes[cursor + 3];
    const numVerts = view.getUint32(cursor + 4, true);
    const numFaces = view.getUint32(cursor + 8, true);
    void faceSize;

    const vertOffset = cursor + headerSize;
    const faceOffset = vertOffset + numVerts * vertexSize;
    const { positions, normals, uvs, indices } = readBinaryVerticesAndFaces(
      view,
      vertOffset,
      numVerts,
      vertexSize,
      faceOffset,
      0,
      numFaces
    );
    return {
      geometry: finalizeGeometry(positions, normals, uvs, indices),
      version,
      vertexCount: numVerts,
      faceCount: numFaces,
    };
  }

  if (version === "3.00" || version === "3.01") {
    const headerSize = view.getUint16(cursor, true);
    const vertexSize = bytes[cursor + 2];
    const faceSize = bytes[cursor + 3];
    const lodSize = view.getUint16(cursor + 4, true);
    const numLods = view.getUint16(cursor + 6, true);
    const numVerts = view.getUint32(cursor + 8, true);
    const numFaces = view.getUint32(cursor + 12, true);
    void faceSize;

    const vertOffset = cursor + headerSize;
    const faceOffset = vertOffset + numVerts * vertexSize;
    const lodOffset = faceOffset + numFaces * 12;

    let lodRange: [number, number] = [0, numFaces];
    if (numLods >= 2 && lodOffset + lodSize * 2 <= bytes.length) {
      const start = view.getUint32(lodOffset, true);
      const end = view.getUint32(lodOffset + lodSize, true);
      lodRange = firstLodRange([start, end], numFaces);
    }

    const { positions, normals, uvs, indices } = readBinaryVerticesAndFaces(
      view,
      vertOffset,
      numVerts,
      vertexSize,
      faceOffset,
      lodRange[0],
      lodRange[1]
    );
    return {
      geometry: finalizeGeometry(positions, normals, uvs, indices),
      version,
      vertexCount: numVerts,
      faceCount: lodRange[1] - lodRange[0],
    };
  }

  const majorVersion = Number.parseInt(version.split(".")[0] || "0", 10);

  if (majorVersion === 4 || majorVersion === 5) {
    const headerSize = view.getUint16(cursor, true);
    // cursor + 2: u16 lodType
    const numVerts = view.getUint32(cursor + 4, true);
    const numFaces = view.getUint32(cursor + 8, true);
    const numLods = view.getUint16(cursor + 12, true);
    const numBones = view.getUint16(cursor + 14, true);

    const vertexSize = 40;
    const vertOffset = cursor + headerSize;
    const envelopesSize = numBones > 0 ? numVerts * 8 : 0;
    const faceOffset = vertOffset + numVerts * vertexSize + envelopesSize;
    const lodOffset = faceOffset + numFaces * 12;

    let lodRange: [number, number] = [0, numFaces];
    if (numLods >= 2 && lodOffset + 8 <= bytes.length) {
      const start = view.getUint32(lodOffset, true);
      const end = view.getUint32(lodOffset + 4, true);
      lodRange = firstLodRange([start, end], numFaces);
    }

    const { positions, normals, uvs, indices } = readBinaryVerticesAndFaces(
      view,
      vertOffset,
      numVerts,
      vertexSize,
      faceOffset,
      lodRange[0],
      lodRange[1]
    );
    return {
      geometry: finalizeGeometry(positions, normals, uvs, indices),
      version,
      vertexCount: numVerts,
      faceCount: lodRange[1] - lodRange[0],
    };
  }

  if (majorVersion >= 6) {
    const { coreMeshVer, corePayload, lodOffsets } = parseChunkedV6V7(bytes, view, version, cursor);
    if (!corePayload) {
      throw new Error(`Missing COREMESH chunk in FileMesh ${version}`);
    }

    if (coreMeshVer === 1) {
      const cv = new DataView(corePayload.buffer, corePayload.byteOffset, corePayload.byteLength);
      const numVerts = cv.getUint32(0, true);
      const vertOffset = 4;
      const numFacesOffset = vertOffset + numVerts * 40;
      const numFaces = cv.getUint32(numFacesOffset, true);
      const faceOffset = numFacesOffset + 4;
      const lodRange = firstLodRange(lodOffsets, numFaces);

      const { positions, normals, uvs, indices } = readBinaryVerticesAndFaces(
        cv,
        vertOffset,
        numVerts,
        40,
        faceOffset,
        lodRange[0],
        lodRange[1]
      );
      return {
        geometry: finalizeGeometry(positions, normals, uvs, indices),
        version,
        vertexCount: numVerts,
        faceCount: lodRange[1] - lodRange[0],
      };
    }

    if (coreMeshVer === 2) {
      const cv = new DataView(corePayload.buffer, corePayload.byteOffset, corePayload.byteLength);
      const bitstreamSize = cv.getUint32(0, true);
      const bitstream = corePayload.slice(4, 4 + bitstreamSize);
      const loader = getDracoLoader();
      const geometry = await new Promise<THREE.BufferGeometry>((resolve, reject) => {
        loader.parse(bitstream.buffer, resolve, (err) => {
          reject(err instanceof Error ? err : new Error("Draco decode failed"));
        });
      });

      const posAttr = geometry.getAttribute("position");
      const uvAttr = geometry.getAttribute("uv");
      if (uvAttr) {
        // Flip V to align top-down Roblox UVs with Canvas/ImageTexture orientation
        for (let i = 0; i < uvAttr.count; i++) {
          uvAttr.setY(i, 1.0 - uvAttr.getY(i));
        }
        uvAttr.needsUpdate = true;
      }

      const idxAttr = geometry.getIndex();
      if (idxAttr) {
        const totalFaces = Math.floor(idxAttr.count / 3);
        const lodRange = firstLodRange(lodOffsets, totalFaces);
        if (lodRange[0] !== 0 || lodRange[1] !== totalFaces) {
          const slice = idxAttr.array.slice(lodRange[0] * 3, lodRange[1] * 3);
          geometry.setIndex(new THREE.BufferAttribute(slice, 1));
        }
      }

      if (!geometry.getAttribute("normal")) {
        geometry.computeVertexNormals();
      }
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();

      const indexCount = geometry.getIndex()?.count ?? 0;
      return {
        geometry,
        version,
        vertexCount: posAttr?.count ?? 0,
        faceCount: Math.floor(indexCount / 3),
      };
    }

    throw new Error(`Unsupported COREMESH v${coreMeshVer} in FileMesh ${version}`);
  }

  throw new Error(`Unsupported Roblox mesh version: ${version}`);
}
