import { Client } from "pg";
import sharp from "sharp";
import { POST as registerRoute } from "@/app/api/v1/auth/register/route";
import { GET as imageGet } from "@/app/api/v1/product-images/[imageId]/route";
import { DELETE as imageDelete, PUT as imagePut } from "@/app/api/v1/products/[id]/image/route";
import { PATCH as productPatch } from "@/app/api/v1/products/[id]/route";
import { POST as productsPost } from "@/app/api/v1/products/route";
import { GET as unitsGet } from "@/app/api/v1/units/route";
import { prisma } from "@/lib/db";
import { hashToken } from "@/modules/auth/service";
import { getTestUrls } from "./test-env.cjs";

// T28: фото товара — загрузка, замена, удаление, показ; права и изоляция магазинов (D65).
const { ownerUrl, dbName } = getTestUrls();
let db: Client;

function jsonReq(method: string, path: string, cookie?: string, body?: unknown) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function upload(productId: string, cookie: string | undefined, bytes: Uint8Array, name = "photo.jpg") {
  const form = new FormData();
  form.append("file", new File([bytes.slice()], name));
  const request = new Request(`http://localhost/api/v1/products/${productId}/image`, {
    method: "PUT",
    headers: cookie ? { cookie } : {},
    body: form,
  });
  return imagePut(request, { params: Promise.resolve({ id: productId }) });
}
const removeImage = (productId: string, cookie: string) =>
  imageDelete(jsonReq("DELETE", `/api/v1/products/${productId}/image`, cookie), {
    params: Promise.resolve({ id: productId }),
  });
const fetchImage = (imageUrl: string, cookie?: string) => {
  const imageId = imageUrl.split("/").pop()!;
  return imageGet(jsonReq("GET", imageUrl, cookie), { params: Promise.resolve({ imageId }) });
};

async function registerOwner(login: string) {
  const res = await registerRoute(
    jsonReq("POST", "/api/v1/auth/register", undefined, {
      tenantName: `T ${login}`,
      storeName: "Store",
      fullName: "Owner",
      login,
      password: "correct-horse-battery",
    }),
  );
  expect(res.status).toBe(201);
  const { user } = await res.json();
  return { cookie: res.headers.get("set-cookie")!.split(";")[0], tenantId: user.tenantId as string };
}

async function staff(tenantId: string, role: "ADMIN" | "STOREKEEPER" | "CASHIER") {
  const { rows } = await db.query(
    `INSERT INTO users (tenant_id, login, password_hash, full_name, role, updated_at)
     VALUES ($1, $2, 'x', $3, $4::role, now()) RETURNING id`,
    [tenantId, `${role.toLowerCase()}-${tenantId.slice(0, 6)}@example.com`, role, role],
  );
  const token = `token-${role}-${tenantId}`;
  await db.query(
    "INSERT INTO sessions (user_id, tenant_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')",
    [rows[0].id, tenantId, hashToken(token)],
  );
  return `session=${token}`;
}

async function createProduct(cookie: string, name = "Яблоки") {
  const { items } = await (await unitsGet(jsonReq("GET", "/api/v1/units", cookie))).json();
  const unitId = items.find((u: { code: string }) => u.code === "pcs").id;
  const res = await productsPost(jsonReq("POST", "/api/v1/products", cookie, { name, unitId, salePrice: "1000" }));
  expect(res.status).toBe(201);
  return (await res.json()).id as string;
}

// Фото с телефона: большое, с EXIF (модель камеры и координаты GPS).
const phoneJpeg = (width = 2000, height = 1500) =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 40, b: 40 } } })
    .jpeg()
    .withExif({ IFD0: { Make: "TestPhone", Model: "X1" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "41/1 18/1 0/1" } })
    .toBuffer()
    .then((b) => new Uint8Array(b));

const imageRows = async (productId: string) =>
  (await db.query("SELECT id FROM product_images WHERE product_id = $1", [productId])).rowCount;

let owner: { cookie: string; tenantId: string };
let productId: string;

beforeAll(async () => {
  db = new Client({ connectionString: ownerUrl });
  await db.connect();
});

beforeEach(async () => {
  if (!dbName.endsWith("_test")) throw new Error("Очистка разрешена только в *_test");
  await db.query("TRUNCATE sessions, login_attempts, users, stores, tenants RESTART IDENTITY CASCADE");
  owner = await registerOwner("owner@example.com");
  productId = await createProduct(owner.cookie);
});

afterAll(async () => {
  await db.end();
  await prisma.$disconnect();
});

describe("загрузка фото", () => {
  it("JPG с телефона сохраняется как WebP до 800 px, без EXIF, и отдаётся по адресу товара", async () => {
    const res = await upload(productId, owner.cookie, await phoneJpeg());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.imageUrl).toMatch(/^\/api\/v1\/product-images\/[0-9a-f-]{36}$/);
    expect([body.width, body.height]).toEqual([800, 600]);

    const got = await fetchImage(body.imageUrl, owner.cookie);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/webp");
    const meta = await sharp(Buffer.from(await got.arrayBuffer())).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.width).toBe(800);
    expect(meta.exif).toBeUndefined();

    const { rows } = await db.query("SELECT image_url FROM products WHERE id = $1", [productId]);
    expect(rows[0].image_url).toBe(body.imageUrl);
  });

  it("маленькое PNG не увеличивается", async () => {
    const png = await sharp({ create: { width: 120, height: 80, channels: 4, background: "#00ff0080" } }).png().toBuffer();
    const body = await (await upload(productId, owner.cookie, new Uint8Array(png), "a.png")).json();
    expect([body.width, body.height]).toEqual([120, 80]);
  });

  it("замена удаляет старое фото, у нового другой адрес", async () => {
    const first = await (await upload(productId, owner.cookie, await phoneJpeg())).json();
    const second = await (await upload(productId, owner.cookie, await phoneJpeg(900, 900))).json();
    expect(second.imageUrl).not.toBe(first.imageUrl);
    expect(await imageRows(productId)).toBe(1);
    expect((await fetchImage(first.imageUrl, owner.cookie)).status).toBe(404);
    expect((await fetchImage(second.imageUrl, owner.cookie)).status).toBe(200);
  });

  it("удаление убирает фото и адрес у товара", async () => {
    const { imageUrl } = await (await upload(productId, owner.cookie, await phoneJpeg())).json();
    const res = await removeImage(productId, owner.cookie);
    expect(res.status).toBe(200);
    expect(await imageRows(productId)).toBe(0);
    expect((await fetchImage(imageUrl, owner.cookie)).status).toBe(404);
    const { rows } = await db.query("SELECT image_url FROM products WHERE id = $1", [productId]);
    expect(rows[0].image_url).toBeNull();
  });

  it("смена адреса на демо-файл через PATCH удаляет загруженное фото", async () => {
    await upload(productId, owner.cookie, await phoneJpeg());
    const res = await productPatch(jsonReq("PATCH", `/api/v1/products/${productId}`, owner.cookie, { imageUrl: "/products/apple.jpg" }), {
      params: Promise.resolve({ id: productId }),
    });
    expect(res.status).toBe(200);
    expect(await imageRows(productId)).toBe(0);
  });
});

describe("неподходящие файлы", () => {
  const reason = async (res: Response) => {
    expect(res.status).toBe(422);
    return (await res.json()).error.details?.reason;
  };

  it("больше 5 МБ — too_large", async () => {
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    big.set([0xff, 0xd8, 0xff]);
    expect(await reason(await upload(productId, owner.cookie, big))).toBe("too_large");
  });

  it("текст под именем .jpg — type", async () => {
    expect(await reason(await upload(productId, owner.cookie, new TextEncoder().encode("not an image at all")))).toBe("type");
  });

  it("HEIC с iPhone — heic", async () => {
    const heic = new Uint8Array(64);
    heic.set(new TextEncoder().encode("ftypheic"), 4);
    expect(await reason(await upload(productId, owner.cookie, heic, "IMG_0001.HEIC"))).toBe("heic");
  });

  it("повреждённый JPG — unreadable", async () => {
    const broken = new Uint8Array(2000).fill(7);
    broken.set([0xff, 0xd8, 0xff, 0xe0]);
    expect(await reason(await upload(productId, owner.cookie, broken))).toBe("unreadable");
  });

  it("в БД нельзя записать внешний адрес фото", async () => {
    await expect(
      db.query("UPDATE products SET image_url = 'https://evil.example/x.jpg' WHERE id = $1", [productId]),
    ).rejects.toThrow(/products_image_url_local/);
  });
});

describe("права и изоляция", () => {
  it("администратор загружает; кассир и кладовщик — 403, но видят фото", async () => {
    const admin = await staff(owner.tenantId, "ADMIN");
    const { imageUrl } = await (await upload(productId, admin, await phoneJpeg())).json();
    for (const role of ["CASHIER", "STOREKEEPER"] as const) {
      const cookie = await staff(owner.tenantId, role);
      expect((await upload(productId, cookie, await phoneJpeg())).status).toBe(403);
      expect((await removeImage(productId, cookie)).status).toBe(403);
      expect((await fetchImage(imageUrl, cookie)).status).toBe(200);
    }
  });

  it("без входа фото не отдаётся", async () => {
    const { imageUrl } = await (await upload(productId, owner.cookie, await phoneJpeg())).json();
    expect((await fetchImage(imageUrl)).status).toBe(401);
    expect((await upload(productId, undefined, await phoneJpeg())).status).toBe(401);
  });

  it("другой магазин не видит, не заменяет и не удаляет фото", async () => {
    const { imageUrl } = await (await upload(productId, owner.cookie, await phoneJpeg())).json();
    const other = await registerOwner("other@example.com");
    expect((await fetchImage(imageUrl, other.cookie)).status).toBe(404);
    expect((await upload(productId, other.cookie, await phoneJpeg())).status).toBe(404);
    expect((await removeImage(productId, other.cookie)).status).toBe(404);
    expect(await imageRows(productId)).toBe(1);
  });
});
