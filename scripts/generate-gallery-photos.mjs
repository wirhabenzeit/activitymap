// Draws the gallery's synthetic photos: flat-colour landscapes made from a few
// shapes, so no photograph, person or place is involved. Web and iOS serve the
// same committed files as image bytes for the photo scenes.
//
//   node scripts/generate-gallery-photos.mjs          rewrite the files
//   node scripts/generate-gallery-photos.mjs --check  fail if they differ
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';

const repo = resolve(import.meta.dirname, '..');
export const galleryPhotoDirectory = join(repo, 'shared/gallery-photos');

const hex = (value) => [(value >> 16) & 255, (value >> 8) & 255, value & 255];

/** A ridge line: linear interpolation through `points` ([x, y] in 0…1). */
function ridge(points) {
  return (x) => {
    for (let i = 1; i < points.length; i++) {
      const [x0, y0] = points[i - 1];
      const [x1, y1] = points[i];
      if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
    }
    return points.at(-1)[1];
  };
}

/** Layers are tested front to back; the first that covers the pixel wins. */
const scenes = {
  'lake.png': {
    width: 1024,
    height: 768,
    sky: [0x8fc1e8, 0xa9d0ee, 0xc6e0f3, 0xe2eff8],
    horizon: 0.58,
    layers: [
      { below: () => 0.78, color: 0x2f6f9f },
      { below: () => 0.66, color: 0x3f86b8 },
      { below: () => 0.58, color: 0x5aa0cc },
      {
        below: ridge([
          [0, 0.5],
          [0.2, 0.4],
          [0.42, 0.52],
          [0.65, 0.36],
          [0.85, 0.47],
          [1, 0.42],
        ]),
        color: 0x4f7f63,
      },
      {
        below: ridge([
          [0, 0.38],
          [0.3, 0.3],
          [0.55, 0.44],
          [0.8, 0.26],
          [1, 0.36],
        ]),
        color: 0x86a996,
      },
    ],
  },
  'ridge.png': {
    width: 1024,
    height: 768,
    sky: [0xf3b27a, 0xf6c58f, 0xf9d8a8, 0xfbe8c6],
    horizon: 0.7,
    sun: { x: 0.74, y: 0.3, radius: 0.07, color: 0xfff3d6 },
    layers: [
      {
        below: ridge([
          [0, 0.86],
          [0.25, 0.72],
          [0.5, 0.84],
          [0.75, 0.7],
          [1, 0.8],
        ]),
        color: 0x2e3b4e,
      },
      {
        below: ridge([
          [0, 0.62],
          [0.18, 0.5],
          [0.36, 0.64],
          [0.56, 0.34],
          [0.76, 0.6],
          [1, 0.48],
        ]),
        color: 0x4b5d78,
      },
      {
        below: ridge([
          [0, 0.5],
          [0.3, 0.4],
          [0.6, 0.52],
          [0.85, 0.38],
          [1, 0.46],
        ]),
        color: 0x8696b0,
      },
    ],
  },
  'trail.png': {
    width: 768,
    height: 1024,
    sky: [0x9ad0c2, 0xb4dccf, 0xcfe8dd, 0xe7f3ec],
    horizon: 0.5,
    layers: [
      // The trail narrows towards the saddle.
      {
        below: () => 0.55,
        inside: (x, y) => Math.abs(x - 0.5) < 0.02 + (y - 0.55) * 0.32,
        color: 0xd9c8a3,
      },
      { below: () => 0.55, color: 0x5f8f4e },
      {
        below: ridge([
          [0, 0.44],
          [0.3, 0.3],
          [0.5, 0.5],
          [0.72, 0.24],
          [1, 0.4],
        ]),
        color: 0x3f6b52,
      },
      {
        below: ridge([
          [0, 0.3],
          [0.4, 0.38],
          [0.7, 0.18],
          [1, 0.3],
        ]),
        color: 0x8fb39f,
      },
    ],
  },
};

/** RGB rows, top to bottom. */
export function galleryPhotoPixels(name) {
  const scene = scenes[name];
  assert(scene, `Unknown gallery photo: ${name}`);
  const { width, height } = scene;
  const pixels = Buffer.alloc(width * height * 3);
  const layers = scene.layers.map((layer) => ({
    ...layer,
    rgb: hex(layer.color),
  }));
  const sky = scene.sky.map(hex);
  for (let row = 0; row < height; row++) {
    const y = (row + 0.5) / height;
    for (let column = 0; column < width; column++) {
      const x = (column + 0.5) / width;
      let rgb =
        sky[
          Math.min(sky.length - 1, Math.floor((y / scene.horizon) * sky.length))
        ];
      if (scene.sun) {
        const dx = (x - scene.sun.x) * (width / height);
        const dy = y - scene.sun.y;
        if (dx * dx + dy * dy < scene.sun.radius ** 2)
          rgb = hex(scene.sun.color);
      }
      for (const layer of layers) {
        if (y >= layer.below(x) && (!layer.inside || layer.inside(x, y))) {
          rgb = layer.rgb;
          break;
        }
      }
      pixels.set(rgb, (row * width + column) * 3);
    }
  }
  return { width, height, pixels };
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function encodePNG({ width, height, pixels }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB, no interlace
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height); // filter byte 0 per row
  for (let row = 0; row < height; row++)
    pixels.copy(raw, row * (stride + 1) + 1, row * stride, (row + 1) * stride);
  return Buffer.concat([
    signature,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Reads back only what `encodePNG` writes. */
export function decodePNG(file) {
  assert(file.subarray(0, 8).equals(signature), 'Not a PNG file');
  let offset = 8;
  let width = 0;
  let height = 0;
  const data = [];
  while (offset < file.length) {
    const length = file.readUInt32BE(offset);
    const type = file.toString('ascii', offset + 4, offset + 8);
    const body = file.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      assert.deepEqual([...body.subarray(8)], [8, 2, 0, 0, 0]);
    } else if (type === 'IDAT') data.push(body);
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * 3;
  const pixels = Buffer.alloc(stride * height);
  for (let row = 0; row < height; row++) {
    assert.equal(raw[row * (stride + 1)], 0, 'Unexpected PNG row filter');
    raw.copy(
      pixels,
      row * stride,
      row * (stride + 1) + 1,
      (row + 1) * (stride + 1),
    );
  }
  return { width, height, pixels };
}

export const galleryPhotoNames = Object.keys(scenes);

/** The committed file must hold exactly the pixels this script draws. */
export function checkGalleryPhoto(name) {
  const expected = galleryPhotoPixels(name);
  const actual = decodePNG(readFileSync(join(galleryPhotoDirectory, name)));
  assert.equal(actual.width, expected.width, `${name}: width`);
  assert.equal(actual.height, expected.height, `${name}: height`);
  assert(
    actual.pixels.equals(expected.pixels),
    `${name} differs from scripts/generate-gallery-photos.mjs; rerun it`,
  );
  return expected;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  if (process.argv.includes('--check')) {
    for (const name of galleryPhotoNames) checkGalleryPhoto(name);
    console.log(`${galleryPhotoNames.length} gallery photos match.`);
  } else {
    mkdirSync(galleryPhotoDirectory, { recursive: true });
    for (const name of galleryPhotoNames) {
      const file = encodePNG(galleryPhotoPixels(name));
      writeFileSync(join(galleryPhotoDirectory, name), file);
      console.log(`${name}: ${file.length} bytes`);
    }
  }
}
