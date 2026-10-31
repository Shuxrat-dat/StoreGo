import { assertSameOrigin, readAdminToken } from "@/lib/admin-session-cookie";
import { handle, readJson } from "@/lib/errors";
import { deleteCatalogItem, updateCatalogItem } from "@/modules/platform/catalog";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    assertSameOrigin(request);
    return Response.json(await updateCatalogItem(readAdminToken(request), (await params).id, await readJson(request)));
  });
}

export function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    assertSameOrigin(request);
    return Response.json(await deleteCatalogItem(readAdminToken(request), (await params).id));
  });
}
