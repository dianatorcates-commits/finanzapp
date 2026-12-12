import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

// ============================================================
// DAILY CHECK-IN & SUPABASE KEEP-ALIVE CRON — 8:00 PM CHILE (0 23 * * * UTC)
// Issues #79 & #84 — Strictly handles Daily Check-in & DB Keep-Alive only.
// (TC alerts & Weekly Summary run at 4:00 PM via /api/daily-digest;
//  Announcements are triggered manually via POST /api/send-announcement.)
// ============================================================

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CRON_SECRET = process.env.CRON_SECRET;
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

function isValidSecret(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function getSupabaseAdmin() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Variables SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY faltantes.');
  }
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

function getChileCurrentDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function formatDateDMY(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

async function sendTelegram(
  chatId: number | string,
  text: string,
  replyMarkup?: Record<string, any>
): Promise<boolean> {
  if (!TELEGRAM_BOT_TOKEN) {
    console.error('[daily-checkin] TELEGRAM_BOT_TOKEN no configurado.');
    return false;
  }

  const payload: Record<string, any> = {
    chat_id: chatId,
    text,
    parse_mode: 'Markdown',
  };
  if (replyMarkup) payload.reply_markup = replyMarkup;

  try {
    const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const errBody = await res.text();
      console.warn(`[daily-checkin] Error enviando mensaje a chat ${chatId}:`, errBody);
      return false;
    }
    return true;
  } catch (err) {
    console.error(`[daily-checkin] Error de red enviando a chat ${chatId}:`, err);
    return false;
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  if (CRON_SECRET) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token || !isValidSecret(token, CRON_SECRET)) {
      console.warn('[SECURITY][daily-checkin] Unauthorized cron invocation blocked.');
      return res.status(401).json({ error: 'Unauthorized' });
    }
  } else {
    console.warn('[SECURITY][daily-checkin] CRON_SECRET no está configurado.');
  }

  try {
    const supabaseAdmin = getSupabaseAdmin();
    const todayChile = getChileCurrentDate();

    // 1. Consultar usuarios con Telegram vinculado (mantiene activa la BD Supabase diariamente)
    const { data: profiles, error: profErr } = await supabaseAdmin
      .from('telegram_profiles')
      .select('user_id, telegram_chat_id, first_name, notify_enabled, notify_daily_checkin')
      .not('telegram_chat_id', 'is', null);

    if (profErr) {
      console.error('[daily-checkin] Error consultando telegram_profiles:', profErr);
      return res.status(500).json({ ok: false, error: profErr.message });
    }

    const linkedProfiles = (profiles || []).filter((p) => p.user_id && p.telegram_chat_id);
    if (linkedProfiles.length === 0) {
      return res.status(200).json({
        ok: true,
        date: todayChile,
        keepAlive: true,
        checkedUsers: 0,
        checkinSent: 0,
        skippedTxCount: 0,
        skippedCheckinCount: 0,
      });
    }

    const userIds = Array.from(new Set(linkedProfiles.map((p) => p.user_id)));

    const [txRes, checkinRes] = await Promise.all([
      supabaseAdmin
        .from('transactions')
        .select('user_id')
        .in('user_id', userIds)
        .eq('date', todayChile),
      supabaseAdmin
        .from('daily_checkins')
        .select('user_id')
        .in('user_id', userIds)
        .eq('checkin_date', todayChile),
    ]);

    const usersWithTxToday = new Set<string>((txRes.data || []).map((t) => t.user_id));
    const usersWithCheckinToday = new Set<string>(
      checkinRes.error ? [] : (checkinRes.data || []).map((c) => c.user_id)
    );

    let checkinSent = 0;
    let skippedTxCount = 0;
    let skippedCheckinCount = 0;

    for (const profile of linkedProfiles) {
      if (profile.notify_enabled === false || profile.notify_daily_checkin === false) {
        continue;
      }

      if (usersWithTxToday.has(profile.user_id)) {
        skippedTxCount += 1;
        continue;
      }

      if (usersWithCheckinToday.has(profile.user_id)) {
        skippedCheckinCount += 1;
        continue;
      }

      const greeting = profile.first_name ? `Hola *${profile.first_name}*` : 'Hola';
      const text =
        `🌙 *Check-in Diario de FinanzApp* (${formatDateDMY(todayChile)})\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `${greeting}, noté que aún no has registrado movimientos el día de hoy.\n\n` +
        `¿Cómo estuvo tu día? Si tienes un gasto puedes escribírmelo aquí mismo, o selecciona una opción:`;

      const sent = await sendTelegram(profile.telegram_chat_id, text, {
        inline_keyboard: [
          [{ text: '✅ No gasté el día de hoy', callback_data: `ci:no_spend:${todayChile}` }],
          [{ text: '🕒 Registraré los gastos luego', callback_data: `ci:later:${todayChile}` }],
        ],
      });
      if (sent) checkinSent += 1;
    }

    return res.status(200).json({
      ok: true,
      date: todayChile,
      keepAlive: true,
      checkedUsers: linkedProfiles.length,
      checkinSent,
      skippedTxCount,
      skippedCheckinCount,
    });
  } catch (err: any) {
    console.error('[daily-checkin] Error no controlado:', err);
    return res.status(500).json({ ok: false, error: err?.message || 'Error interno' });
  }
}
