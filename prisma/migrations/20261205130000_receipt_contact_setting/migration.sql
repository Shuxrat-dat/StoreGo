-- Телефон магазина на чеке («Murojat uchun: …»), решение владельца 29.11.2026 (D-запись в DECISIONS.md).
-- Хранится в device_settings новым видом RECEIPT_CONTACT: config = { "phone": "+998 90 101 56 44" }.
ALTER TABLE "device_settings" DROP CONSTRAINT "device_settings_kind_check";
ALTER TABLE "device_settings" ADD CONSTRAINT "device_settings_kind_check" CHECK ("kind" IN ('RECEIPT_PRINTER', 'SCALE_LABEL', 'RECEIPT_CONTACT'));
