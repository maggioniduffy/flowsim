import { fail, GeometryImportError, maxFileBytes } from "./shared";

export type ZipMembers = Map<string, () => Promise<Uint8Array>>;

// APPNOTE §§4.3.7–4.3.16, 4.4, 4.5.3: https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT
function checkRange(start: number, size: number, end: number): void {
  if (start > end || size > end - start) fail("invalid-zip", "A ZIP record extends beyond its bounds");
}

function checkExtra(view: DataView, start: number, length: number): void {
  const end = start + length;
  while (start < end) {
    checkRange(start, 4, end);
    if (view.getUint16(start, true) === 1) fail("unsupported-zip", "ZIP64 archives are unsupported");
    const size = view.getUint16(start + 2, true);
    checkRange(start + 4, size, end);
    start += 4 + size;
  }
}

function pathName(bytes: Uint8Array, utf8: boolean): string {
  // APPNOTE §4.4.4 and Appendix D. Only the ASCII subset of legacy ZIP names
  // is used to identify files so legacy code-page differences are immaterial.
  const name = new TextDecoder(utf8 ? "utf-8" : "windows-1252").decode(bytes).replace(/\\/g, "/");
  if (!name || bytes.some((byte) => byte < 32) || /^(\/|[a-z]:)/i.test(name)
    || name.split("/").some((part) => part === ".." || part === "."))
    fail("invalid-zip", "Invalid path in ZIP archive");
  return name.toLowerCase();
}

// Reflected CRC-32, RFC 1952 §8 and APPNOTE §4.4.7.
const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  for (let bit = 0; bit < 8; bit++) byte = (byte >>> 1) ^ ((byte & 1) ? 0xedb88320 : 0);
  return byte;
});

async function unpack(payload: Uint8Array, method: number, size: number, checksum: number): Promise<Uint8Array> {
  let output = payload;
  if (method === 8) {
    // WHATWG Compression Standard §§3, 5: ZIP method 8 carries raw DEFLATE.
    let decoder: DecompressionStream;
    try {
      decoder = new DecompressionStream("deflate-raw");
    } catch {
      return fail("unsupported-zip", "Deflate decompression is unavailable");
    }
    output = new Uint8Array(size);
    const reader = new Blob([Uint8Array.from(payload)]).stream().pipeThrough(decoder).getReader();
    let written = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        if (chunk.value.byteLength > size - written) {
          await reader.cancel().catch(() => undefined);
          fail("invalid-zip", "A ZIP member expanded beyond its declared size");
        }
        output.set(chunk.value, written);
        written += chunk.value.byteLength;
      }
      if (written !== size) fail("invalid-zip", "Incorrect uncompressed ZIP member size");
    } catch (error) {
      if (error instanceof GeometryImportError) throw error;
      return fail("invalid-zip", "Invalid deflate stream in ZIP member");
    } finally {
      reader.releaseLock();
    }
  } else if (output.byteLength !== size) {
    fail("invalid-zip", "Incorrect stored ZIP member size");
  }
  let checksumState = 0xffffffff;
  for (const byte of output) checksumState = (checksumState >>> 8) ^ crcTable[(checksumState ^ byte) & 255];
  if ((~checksumState >>> 0) !== checksum) fail("invalid-zip", "Incorrect ZIP member checksum");
  return output;
}

export function readZip(bytes: Uint8Array): ZipMembers {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (n: number) => v.getUint16(n, true), u32 = (n: number) => v.getUint32(n, true);
  const endMin = Math.max(0, bytes.length - 22 - 0xffff);
  let end = bytes.length - 22;
  for (; end >= endMin; end--) {
    if (u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length) break;
  }
  if (end < endMin) fail("invalid-zip", "ZIP end-of-directory record is missing");
  const count = u16(end + 10), size = u32(end + 12), directory = u32(end + 16);
  if ((end >= 20 && u32(end - 20) === 0x07064b50) || count === 0xffff
    || size === 0xffffffff || directory === 0xffffffff)
    fail("unsupported-zip", "ZIP64 archives are unsupported");
  if (u16(end + 4) || u16(end + 6) || u16(end + 8) !== count)
    fail("unsupported-zip", "Multi-disk ZIP archives are unsupported");
  if (count > 1024) fail("size-limit", "Too many ZIP members");
  checkRange(directory, size, end);
  const directoryEnd = directory + size;
  const files: ZipMembers = new Map();
  const ranges: { start: number; end: number }[] = [];
  let totalSize = 0, entry = directory;
  for (let i = 0; i < count; i++) {
    checkRange(entry, 46, directoryEnd);
    if (u32(entry) !== 0x02014b50) fail("invalid-zip", "Invalid ZIP central directory entry");
    const flags = u16(entry + 8), method = u16(entry + 10), checksum = u32(entry + 16);
    const compressedSize = u32(entry + 20), unpackedSize = u32(entry + 24), local = u32(entry + 42);
    const nameLength = u16(entry + 28), extraLength = u16(entry + 30), commentLength = u16(entry + 32);
    const nameStart = entry + 46, extraStart = nameStart + nameLength, next = extraStart + extraLength + commentLength;
    checkRange(nameStart, next - nameStart, directoryEnd);
    checkExtra(v, extraStart, extraLength);
    if ([compressedSize, unpackedSize, local].includes(0xffffffff))
      fail("unsupported-zip", "ZIP64 archives are unsupported");
    if (flags & 0x2041 || u16(entry + 34) || (method !== 0 && method !== 8))
      fail("unsupported-zip", "Unsupported ZIP encryption, disk or compression method");
    totalSize += unpackedSize;
    if (unpackedSize > maxFileBytes || totalSize > 2 * maxFileBytes)
      fail("size-limit", "The declared uncompressed ZIP size exceeds the limit");
    checkRange(local, 30, directory);
    if (u32(local) !== 0x04034b50 || u16(local + 6) !== flags || u16(local + 8) !== method)
      fail("invalid-zip", "ZIP local header disagrees with the central directory");
    const localNameLength = u16(local + 26), localExtraLength = u16(local + 28);
    const localName = local + 30, localExtra = localName + localNameLength, dataStart = localExtra + localExtraLength;
    checkRange(localName, localNameLength + localExtraLength + compressedSize, directory);
    checkExtra(v, localExtra, localExtraLength);
    if (!(flags & 8) && (u32(local + 14) !== checksum || u32(local + 18) !== compressedSize
      || u32(local + 22) !== unpackedSize))
      fail("invalid-zip", "Inconsistent ZIP member checksum or sizes");
    const name = pathName(bytes.subarray(nameStart, extraStart), (flags & 0x800) !== 0);
    if (localNameLength !== nameLength || !bytes.subarray(localName, localExtra)
      .every((byte, index) => byte === bytes[nameStart + index]))
      fail("invalid-zip", "Inconsistent ZIP member names");
    if (files.has(name)) fail("invalid-zip", "Duplicate ZIP member name");
    const dataEnd = dataStart + compressedSize;
    ranges.push({ start: local, end: dataEnd });
    files.set(name, () => unpack(bytes.subarray(dataStart, dataEnd), method, unpackedSize, checksum));
    entry = next;
  }
  if (entry !== directoryEnd) fail("invalid-zip", "Incorrect ZIP central directory size");
  ranges.sort((a, b) => a.start - b.start);
  if (ranges.some((range, i) => i > 0 && ranges[i - 1].end > range.start))
    fail("invalid-zip", "ZIP member records overlap");
  return files;
}
