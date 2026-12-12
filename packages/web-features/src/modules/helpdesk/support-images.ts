import {
  SUPPORT_TICKET_MAX_ATTACHMENT_BYTES,
  SupportAttachmentMediaTypeSchema,
  type AddSupportAttachment,
} from "@corely/contracts";

export const SUPPORT_IMAGE_ACCEPT = SupportAttachmentMediaTypeSchema.options.join(",");
export const SUPPORT_IMAGE_MAX_MB = SUPPORT_TICKET_MAX_ATTACHMENT_BYTES / (1024 * 1024);

/** A chosen image with the retry key that makes uploading it again safe. */
export type SelectedImage = { key: string; file: File };

/** Keeps the files the API accepts, up to `room`. */
export function selectImages(files: File[], room: number): SelectedImage[] {
  return files
    .filter(
      (file) =>
        SupportAttachmentMediaTypeSchema.safeParse(file.type).success &&
        file.size > 0 &&
        file.size <= SUPPORT_TICKET_MAX_ATTACHMENT_BYTES
    )
    .slice(0, Math.max(room, 0))
    .map((file) => ({ key: crypto.randomUUID(), file }));
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error ?? new Error("The image could not be read"));
    reader.readAsDataURL(file);
  });
}

export async function toAttachment({ key, file }: SelectedImage): Promise<AddSupportAttachment> {
  return {
    name: file.name.slice(-120),
    mediaType: SupportAttachmentMediaTypeSchema.parse(file.type),
    base64: await readBase64(file),
    idempotencyKey: key,
  };
}
