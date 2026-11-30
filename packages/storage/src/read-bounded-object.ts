import { ObjectReadLimitError } from "@corely/kernel";

export async function readBoundedObject(chunks: AsyncIterable<Uint8Array>, maxBytes: number) {
  const buffers: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of chunks) {
    size += chunk.byteLength;
    if (size > maxBytes) {
      throw new ObjectReadLimitError();
    }
    buffers.push(chunk);
  }
  return Buffer.concat(buffers, size);
}
