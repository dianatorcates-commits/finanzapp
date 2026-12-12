import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

// ============================================================
// IMMEDIATE TELEGRAM ANNOUNCEMENT BROADCAST ENDPOINT (ISSUE #83)
// Protected via Authorization: Bearer <CRON_SECRET>
// Respects notify_enabled && notify_announcements per user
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

async function sendTelegramMessage(chatId: number | string, text: string): Promise<boolean> {
  if (!TELEGRAM_BOT_TOKEN) return false;
  const endpoint = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'Markdown',
      }),
    });
    if (!res.ok) {
      // Fallback plain text if Markdown fails
      const fallback = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text }),
      });
      return fallback.ok;
    }
    return true;
  } catch (err) {
    console.error(`[send-announcement] Error de red enviando a chat ${chatId}:`, err);
    return false;
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  if (!CRON_SECRET) {
    return res.status(503).json({ error: 'CRON_SECRET no está configurado en el servidor.' });
  }

  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token || !isValidSecret(token, CRON_SECRET)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const slug: string | undefined = body.slug || (req.query.slug as string | undefined);
    const announcementId: string | undefined = body.announcementId || (req.query.id as string | undefined);
    const forceResend = Boolean(body.forceResend);

    const supabaseAdmin = getSupabaseAdmin();

    // 1. Buscar comunicado(s) elegible(s)
    let query = supabaseAdmin
      .from('app_announcements')
      .select('*')
      .eq('is_active', true)
      .eq('send_telegram', true);

    if (announcementId) {
      query = query.eq('id', announcementId);
    } else if (slug) {
      query = query.eq('slug', slug);
    } else {
      query = query.lte('scheduled_for', new Date().toISOString());
    }

    if (!forceResend) {
      query = query.is('telegram_sent_at', null);
    }

    const { data: announcements, error: annErr } = await query.order('scheduled_for', { ascending: true });
    if (annErr) {
      return res.status(500).json({ ok: false, error: annErr.message });
    }

    if (!announcements || announcements.length === 0) {
      return res.status(200).json({
        ok: true,
        dispatched: 0,
        messagesSent: 0,
        message: 'No hay comunicados pendientes de envío por Telegram.',
      });
    }

    // 2. Obtener usuarios con Telegram vinculado que tengan notificaciones Y comunicados activos
    const { data: profiles, error: profErr } = await supabaseAdmin
      .from('telegram_profiles')
      .select('user_id, telegram_chat_id, notify_enabled, notify_announcements')
      .not('telegram_chat_id', 'is', null);

    if (profErr) {
      return res.status(500).json({ ok: false, error: profErr.message });
    }

    const eligibleUsers = (profiles || []).filter(
      (p) =>
        p.user_id &&
        p.telegram_chat_id &&
        p.notify_enabled !== false &&
        p.notify_announcements !== false
    );

    let messagesSent = 0;
    const summary: Array<{ id: string; title: string; sentTo: number }> = [];

    for (const ann of announcements) {
      const text = `${ann.title}\n━━━━━━━━━━━━━━━━━━\n\n${ann.message}`;
      let sentTo = 0;

      for (const user of eligibleUsers) {
        const ok = await sendTelegramMessage(user.telegram_chat_id, text);
        if (ok) {
          sentTo += 1;
          messagesSent += 1;
        }
      }

      await supabaseAdmin
        .from('app_announcements')
        .update({ telegram_sent_at: new Date().toISOString() })
        .eq('id', ann.id);

      summary.push({ id: ann.id, title: ann.title, sentTo });
    }

    return res.status(200).json({
      ok: true,
      eligibleUsers: eligibleUsers.length,
      dispatched: announcements.length,
      messagesSent,
      summary,
    });
  } catch (err: any) {
    console.error('[send-announcement] Error no controlado:', err);
    return res.status(500).json({ ok: false, error: err?.message || 'Error interno' });
  }
}
