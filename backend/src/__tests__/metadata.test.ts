import { describe, expect, it } from 'vitest';
import { stripMetadata } from '../media/metadata';

function jpegWithExif(): Buffer {
  const exif = Buffer.from('Exif\u0000\u0000stocky-private-gps', 'utf8');
  const length = Buffer.alloc(2);
  length.writeUInt16BE(exif.length + 2);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), length, exif]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 0, 0, 0xff, 0xd9]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, sos]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  return Buffer.concat([length, Buffer.from(type, 'ascii'), data, crc]);
}

function pngWithText(): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('tEXt', Buffer.from('Comment\u0000stocky-private', 'utf8')),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('stripMetadata', () => {
  it('removes JPEG APP1 (EXIF/XMP) and keeps the image stream', () => {
    const original = jpegWithExif();
    expect(original.includes('stocky-private-gps')).toBe(true);
    const clean = stripMetadata(original);
    expect(clean.includes('stocky-private-gps')).toBe(false);
    expect(clean.indexOf(Buffer.from([0xff, 0xe1]))).toBe(-1);
    expect(clean.indexOf(Buffer.from([0xff, 0xda]))).toBeGreaterThan(-1);
  });

  it('removes PNG tEXt chunks and keeps IHDR/IEND', () => {
    const original = pngWithText();
    const clean = stripMetadata(original);
    expect(clean.indexOf(Buffer.from('tEXt', 'ascii'))).toBe(-1);
    expect(clean.indexOf(Buffer.from('IHDR', 'ascii'))).toBeGreaterThan(-1);
    expect(clean.indexOf(Buffer.from('IEND', 'ascii'))).toBeGreaterThan(-1);
  });

  it('leaves a buffer that is neither JPEG nor PNG untouched', () => {
    const bytes = Buffer.from('stocky-test-photo');
    expect(stripMetadata(bytes)).toEqual(bytes);
  });
});
