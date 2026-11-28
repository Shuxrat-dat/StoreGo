import { z } from "zod";
import { quantitySchema } from "@/modules/catalog/schema";

// Ревизия (H2): весь магазин (categoryId пусто) или одна категория.
export const createStocktakeSchema = z.object({ categoryId: z.uuid().nullish() });

// Подсчёт товара: фактическое количество в базовой единице (0 — товара нет). Повторный подсчёт заменяет прежний.
export const countItemSchema = z.object({ productId: z.uuid(), countedQty: quantitySchema });

export const stocktakeIdSchema = z.uuid();
export const productIdSchema = z.uuid();
