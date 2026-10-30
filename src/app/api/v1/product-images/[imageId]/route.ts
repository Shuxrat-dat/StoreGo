import { requireUser } from "@/lib/auth-request";
import { handle } from "@/lib/errors";
import { getProductImage } from "@/modules/catalog/image-service";

// Фото товара после входа. При замене у фото новый id, поэтому кэш браузера можно держать долго.
export function GET(request: Request, { params }: { params: Promise<{ imageId: string }> }) {
  return handle(async () => {
    const user = await requireUser(request);
    const image = await getProductImage(user, (await params).imageId);
    return new Response(image.data, {
      headers: {
        "content-type": image.contentType,
        "cache-control": "private, max-age=31536000, immutable",
        etag: `"${image.sha256}"`,
        "x-content-type-options": "nosniff",
      },
    });
  });
}
