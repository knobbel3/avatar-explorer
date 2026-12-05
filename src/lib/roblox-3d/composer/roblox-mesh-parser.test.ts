import assert from "node:assert/strict";
import test from "node:test";
import { parseRobloxMesh } from "./roblox-mesh-parser";

function chunk(name: string, version: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(16);
  header.write(name, 0, "ascii");
  header.writeUInt32LE(version, 8);
  header.writeUInt32LE(payload.length, 12);
  return Buffer.concat([header, payload]);
}

test("v6 uncompressed mesh selects the complete first LOD range", async () => {
  const core = Buffer.alloc(4 + 4 * 40 + 4 + 3 * 12);
  core.writeUInt32LE(4, 0);
  for (let i = 0; i < 4; i++) {
    const vertex = 4 + i * 40;
    core.writeFloatLE(i % 2, vertex);
    core.writeFloatLE(Math.floor(i / 2), vertex + 4);
    core.writeFloatLE(1, vertex + 20);
  }
  const faceCountOffset = 4 + 4 * 40;
  core.writeUInt32LE(3, faceCountOffset);
  [0, 1, 2, 1, 2, 3, 0, 2, 3].forEach((index, i) => {
    core.writeUInt32LE(index, faceCountOffset + 4 + i * 4);
  });

  const lods = Buffer.alloc(15);
  lods.writeUInt32LE(2, 3);
  lods.writeUInt32LE(1, 7);
  lods.writeUInt32LE(3, 11);

  const bytes = Buffer.concat([
    Buffer.from("version 6.00\n", "ascii"),
    chunk("COREMESH", 1, core),
    chunk("LODS", 1, lods),
  ]);
  const parsed = await parseRobloxMesh(bytes);
  assert.equal(parsed.faceCount, 2);
  assert.deepEqual(Array.from(parsed.geometry.index!.array), [1, 2, 3, 0, 2, 3]);
  parsed.geometry.dispose();
});
