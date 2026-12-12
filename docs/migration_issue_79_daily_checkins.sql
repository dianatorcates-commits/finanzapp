-- ============================================================
-- Migration Issue #79: Daily Check-ins & Supabase Keep-Alive
-- Tabla para registrar respuestas diarias del bot de Telegram
-- ('no_spend' = No gasté hoy, 'later' = Registraré luego)
-- ============================================================

CREATE TABLE IF NOT EXISTS public.daily_checkins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  checkin_date DATE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('no_spend', 'later')),
  source TEXT NOT NULL DEFAULT 'telegram' CHECK (source IN ('telegram', 'web')),
  responded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT daily_checkins_user_date_unique UNIQUE (user_id, checkin_date)
);

CREATE INDEX IF NOT EXISTS idx_daily_checkins_user_date
  ON public.daily_checkins (user_id, checkin_date DESC);

ALTER TABLE public.daily_checkins ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own daily_checkins" ON public.daily_checkins;
CREATE POLICY "Users can view own daily_checkins"
  ON public.daily_checkins
  FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own daily_checkins" ON public.daily_checkins;
CREATE POLICY "Users can insert own daily_checkins"
  ON public.daily_checkins
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own daily_checkins" ON public.daily_checkins;
CREATE POLICY "Users can update own daily_checkins"
  ON public.daily_checkins
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own daily_checkins" ON public.daily_checkins;
CREATE POLICY "Users can delete own daily_checkins"
  ON public.daily_checkins
  FOR DELETE
  USING (auth.uid() = user_id);
