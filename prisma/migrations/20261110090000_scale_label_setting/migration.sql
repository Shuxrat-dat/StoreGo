-- Профиль весовой этикетки магазина (T23, E3): ещё один вид настроек оборудования рядом с чековым принтером.
ALTER TABLE "device_settings" DROP CONSTRAINT "device_settings_kind_check";
ALTER TABLE "device_settings" ADD CONSTRAINT "device_settings_kind_check" CHECK ("kind" IN ('RECEIPT_PRINTER', 'SCALE_LABEL'));
