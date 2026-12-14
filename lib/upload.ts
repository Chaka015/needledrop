// Shared checks for fan image uploads (setup photos, mix covers).
// Only real images, and small enough to fit Vercel's 4.5 MB request limit.

const ALLOWED: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

/** Returns the file and its extension, or an error message for the fan. */
export function checkImageUpload(
  value: FormDataEntryValue | null
): { file: File; ext: string } | { error: string } {
  if (!value || typeof value === "string") return { error: "No file provided" };
  const ext = ALLOWED[value.type];
  if (!ext) return { error: "Images only: JPEG, PNG, WebP or GIF." };
  if (value.size > MAX_UPLOAD_BYTES) return { error: "Images must be 4 MB or smaller." };
  return { file: value, ext };
}
