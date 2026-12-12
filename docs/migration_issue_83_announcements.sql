-- ============================================================
-- Migration Issue #83: Sistema de Comunicados y Novedades
-- ============================================================

ALTER TABLE public.telegram_profiles
  ADD COLUMN IF NOT EXISTS notify_announcements BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS public.app_announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'release' CHECK (type IN ('release', 'seasonal', 'notice')),
  send_telegram BOOLEAN NOT NULL DEFAULT false,
  show_in_app BOOLEAN NOT NULL DEFAULT true,
  is_active BOOLEAN NOT NULL DEFAULT true,
  scheduled_for TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  telegram_sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_announcements_active_schedule
  ON public.app_announcements (is_active, scheduled_for DESC);

ALTER TABLE public.app_announcements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can read active announcements" ON public.app_announcements;
CREATE POLICY "Authenticated users can read active announcements"
  ON public.app_announcements
  FOR SELECT
  TO authenticated
  USING (is_active = true AND scheduled_for <= NOW());

CREATE TABLE IF NOT EXISTS public.announcement_reads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  announcement_id UUID NOT NULL REFERENCES public.app_announcements(id) ON DELETE CASCADE,
  seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT announcement_reads_user_announcement_unique UNIQUE (user_id, announcement_id)
);

CREATE INDEX IF NOT EXISTS idx_announcement_reads_user
  ON public.announcement_reads (user_id, seen_at DESC);

ALTER TABLE public.announcement_reads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own announcement_reads" ON public.announcement_reads;
CREATE POLICY "Users can view own announcement_reads"
  ON public.announcement_reads
  FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own announcement_reads" ON public.announcement_reads;
CREATE POLICY "Users can insert own announcement_reads"
  ON public.announcement_reads
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own announcement_reads" ON public.announcement_reads;
CREATE POLICY "Users can delete own announcement_reads"
  ON public.announcement_reads
  FOR DELETE
  USING (auth.uid() = user_id);
