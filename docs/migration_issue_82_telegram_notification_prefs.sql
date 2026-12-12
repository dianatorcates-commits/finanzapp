-- ============================================================
-- Migration Issue #82: Telegram Notification Preferences
-- Permite a cada usuario configurar si desea recibir alertas
-- proactivas en Telegram y elegir cuáles activar.
-- ============================================================

ALTER TABLE public.telegram_profiles
  ADD COLUMN IF NOT EXISTS notify_enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS notify_daily_checkin BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS notify_tc_closing BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS notify_weekly_summary BOOLEAN NOT NULL DEFAULT true;
