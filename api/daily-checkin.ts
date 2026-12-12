import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

// ============================================================
// DAILY CHECK-IN, TC ALERTS, WEEKLY SUMMARY & SUPABASE KEEP-ALIVE
// Issues #79 & #82 — Runs daily via Vercel Cron (0 0 * * * UTC = 21:00 Chile)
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

function getChileDateWithOffset(isoToday: string, daysOffset: number): string {
  const [y, m, d] = isoToday.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + daysOffset));
  return dt.toISOString().slice(0, 10);
}

function getChileDayOfWeek(isoToday: string): number {
  const [y, m, d] = isoToday.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
}

function formatDateDMY(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatCLP(amount: number): string {
  return '$' + new Intl.NumberFormat('es-CL').format(Math.round(amount));
}

/**
 * Days from isoToday until the next occurrence of targetDayOfMonth (1..31).
 */
function daysUntilDayOfMonth(isoToday: string, targetDayOfMonth: number): number {
  const [y, m, d] = isoToday.split('-').map(Number);
  const todayUtc = Date.UTC(y, m - 1, d);

  const daysInThisMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const clampedThisMonth = Math.min(targetDayOfMonth, daysInThisMonth);

  let targetUtc = Date.UTC(y, m - 1, clampedThisMonth);
  if (targetUtc < todayUtc) {
    const daysInNextMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const clampedNextMonth = Math.min(targetDayOfMonth, daysInNextMonth);
    targetUtc = Date.UTC(y, m, clampedNextMonth);
  }

  return Math.round((targetUtc - todayUtc) / (1000 * 60 * 60 * 24));
}

function isNonExpenseTransaction(tx: any): boolean {
  const type = String(tx.transaction_type || '').toLowerCase();
  return type === 'pago_tc' || type === 'ingreso_venta' || type === 'transferencia' || Number(tx.amount) < 0;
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

  // Autenticación del cron via CRON_SECRET (Authorization: Bearer <CRON_SECRET>)
  if (CRON_SECRET) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token || !isValidSecret(token, CRON_SECRET)) {
      console.warn('[SECURITY][daily-checkin] Unauthorized cron invocation blocked.');
      return res.status(401).json({ error: 'Unauthorized' });
    }
  } else {
    console.warn('[SECURITY][daily-checkin] CRON_SECRET no está configurado; configúralo en Vercel Environment Variables.');
  }

  try {
    const supabaseAdmin = getSupabaseAdmin();
    const todayChile = getChileCurrentDate();
    const currentMonth = todayChile.slice(0, 7); // YYYY-MM
    const weekStartChile = getChileDateWithOffset(todayChile, -6);
    const isSunday = getChileDayOfWeek(todayChile) === 0;

    // 1. Consultar usuarios con Telegram vinculado (garantiza keep-alive diario en Supabase)
    const { data: profiles, error: profErr } = await supabaseAdmin
      .from('telegram_profiles')
      .select('*')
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
        tcAlertsSent: 0,
        weeklySummariesSent: 0,
      });
    }

    const userIds = Array.from(new Set(linkedProfiles.map((p) => p.user_id)));

    // 2. Consultas en lote necesarias para evaluar reglas de #79 y #82
    const [txRes, checkinRes, accRes, budgetRes] = await Promise.all([
      supabaseAdmin
        .from('transactions')
        .select('user_id, account_id, date, period, amount, transaction_type, category, subcategory')
        .in('user_id', userIds)
        .gte('date', getChileDateWithOffset(todayChile, -35)),
      supabaseAdmin
        .from('daily_checkins')
        .select('user_id, checkin_date, status')
        .in('user_id', userIds)
        .gte('checkin_date', weekStartChile),
      supabaseAdmin
        .from('accounts')
        .select('id, user_id, name, bank, type, closing_day, due_day')
        .in('user_id', userIds)
        .eq('type', 'credit_card'),
      supabaseAdmin
        .from('category_budgets')
        .select('user_id, category_name, monthly_limit, categories, subcategories')
        .in('user_id', userIds),
    ]);

    const recentTxs = txRes.data || [];
    const recentCheckins = checkinRes.error ? [] : checkinRes.data || [];
    const creditCards = accRes.data || [];
    const userBudgets = budgetRes.data || [];

    let checkinSent = 0;
    let skippedTxCount = 0;
    let skippedCheckinCount = 0;
    let tcAlertsSent = 0;
    let weeklySummariesSent = 0;

    for (const profile of linkedProfiles) {
      const uid: string = profile.user_id;
      const chatId = profile.telegram_chat_id;

      // Respetar toggle maestro de notificaciones (Issue #82)
      if (profile.notify_enabled === false) {
        continue;
      }

      const userTxs = recentTxs.filter((t) => t.user_id === uid);
      const userCheckins = recentCheckins.filter((c) => c.user_id === uid);

      // ------------------------------------------------------------
      // A. CHECK-IN DIARIO (Issue #79)
      // ------------------------------------------------------------
      if (profile.notify_daily_checkin !== false) {
        const hasTxToday = userTxs.some((t) => t.date === todayChile);
        const hasCheckinToday = userCheckins.some((c) => c.checkin_date === todayChile);

        if (hasTxToday) {
          skippedTxCount += 1;
        } else if (hasCheckinToday) {
          skippedCheckinCount += 1;
        } else {
          const greeting = profile.first_name ? `Hola *${profile.first_name}*` : 'Hola';
          const text =
            `🌙 *Check-in Diario de FinanzApp* (${formatDateDMY(todayChile)})\n` +
            `━━━━━━━━━━━━━━━━━━\n` +
            `${greeting}, noté que aún no has registrado movimientos el día de hoy.\n\n` +
            `¿Cómo estuvo tu día? Si tienes un gasto puedes escribírmelo aquí mismo, o selecciona una opción:`;

          const sent = await sendTelegram(chatId, text, {
            inline_keyboard: [
              [{ text: '✅ No gasté el día de hoy', callback_data: `ci:no_spend:${todayChile}` }],
              [{ text: '🕒 Registraré los gastos luego', callback_data: `ci:later:${todayChile}` }],
            ],
          });
          if (sent) checkinSent += 1;
        }
      }

      // ------------------------------------------------------------
      // B. RECORDATORIO DE CORTE Y VENCIMIENTO DE TC (Issue #82)
      // Avisa exactamente 2 días antes del corte o vencimiento
      // ------------------------------------------------------------
      if (profile.notify_tc_closing !== false) {
        const myCards = creditCards.filter((c) => c.user_id === uid);
        const upcomingAlerts: string[] = [];

        for (const card of myCards) {
          const cardPeriodSpent = userTxs
            .filter(
              (t) =>
                t.account_id === card.id &&
                (t.period === currentMonth || (!t.period && String(t.date || '').startsWith(currentMonth))) &&
                !isNonExpenseTransaction(t)
            )
            .reduce((sum, t) => sum + Math.abs(Number(t.amount) || 0), 0);

          if (card.closing_day) {
            const daysToClose = daysUntilDayOfMonth(todayChile, Number(card.closing_day));
            if (daysToClose === 2) {
              upcomingAlerts.push(
                `• 💳 *${card.name}* — Corte en *2 días* (día ${card.closing_day})\n` +
                `  ↳ Facturado estimado del ciclo: *${formatCLP(cardPeriodSpent)}*`
              );
            }
          }

          if (card.due_day) {
            const daysToDue = daysUntilDayOfMonth(todayChile, Number(card.due_day));
            if (daysToDue === 2) {
              upcomingAlerts.push(
                `• ⏰ *${card.name}* — Vencimiento de pago en *2 días* (día ${card.due_day})\n` +
                `  ↳ Ciclo actual: *${formatCLP(cardPeriodSpent)}*`
              );
            }
          }
        }

        if (upcomingAlerts.length > 0) {
          const tcMsg =
            `📅 *Recordatorio de Tarjetas de Crédito*\n` +
            `━━━━━━━━━━━━━━━━━━\n` +
            `${upcomingAlerts.join('\n\n')}\n\n` +
            `💡 _Revisa el detalle completo en FinanzApp Web._`;

          const sent = await sendTelegram(chatId, tcMsg);
          if (sent) tcAlertsSent += 1;
        }
      }

      // ------------------------------------------------------------
      // C. RESUMEN SEMANAL DOMINICAL (Issue #82)
      // ------------------------------------------------------------
      if (isSunday && profile.notify_weekly_summary !== false) {
        const weekExpenses = userTxs.filter(
          (t) => t.date >= weekStartChile && t.date <= todayChile && !isNonExpenseTransaction(t)
        );
        const weekTotal = weekExpenses.reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0);

        // Días "Cero Gasto" de la semana (desde daily_checkins)
        const noSpendDays = userCheckins.filter((c) => c.status === 'no_spend').length;

        // Categorías del mes actual con >= 80% del presupuesto usado
        const monthExpenses = userTxs.filter(
          (t) =>
            (t.period === currentMonth || (!t.period && String(t.date || '').startsWith(currentMonth))) &&
            !isNonExpenseTransaction(t)
        );
        const myBudgets = userBudgets.filter((b) => b.user_id === uid && Number(b.monthly_limit) > 0);
        const budgetAlerts: string[] = [];

        for (const b of myBudgets) {
          const cats: string[] = Array.isArray(b.categories) ? b.categories : [];
          const subs: string[] = Array.isArray(b.subcategories) ? b.subcategories : [];
          const bName = String(b.category_name || '').toLowerCase();

          const spentInBudget = monthExpenses
            .filter((t) => {
              const tCat = String(t.category || '');
              const tSub = String(t.subcategory || '');
              if (cats.length > 0 || subs.length > 0) {
                return cats.includes(tCat) || subs.includes(tSub);
              }
              return tCat.toLowerCase() === bName || tSub.toLowerCase() === bName;
            })
            .reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0);

          const pct = Math.round((spentInBudget / Number(b.monthly_limit)) * 100);
          if (pct >= 80) {
            const icon = pct >= 100 ? '🔴' : '🟡';
            budgetAlerts.push(
              `${icon} *${b.category_name}:* ${pct}% (${formatCLP(spentInBudget)} / ${formatCLP(Number(b.monthly_limit))})`
            );
          }
        }

        const budgetSection =
          budgetAlerts.length > 0
            ? `\n⚠️ *Categorías cerca o sobre el tope:*\n${budgetAlerts.join('\n')}`
            : `\n✅ *Presupuestos:* Todas tus categorías van bajo el 80%.`;

        const weeklyMsg =
          `📊 *Resumen Semanal de FinanzApp*\n` +
          `_(${formatDateDMY(weekStartChile)} al ${formatDateDMY(todayChile)})_\n` +
          `━━━━━━━━━━━━━━━━━━\n` +
          `💸 *Gasto de la semana:* ${formatCLP(weekTotal)} (${weekExpenses.length} mov.)\n` +
          `🌿 *Días "Cero Gasto":* ${noSpendDays} día(s)\n` +
          `${budgetSection}`;

        const sent = await sendTelegram(chatId, weeklyMsg);
        if (sent) weeklySummariesSent += 1;
      }
    }

    // ------------------------------------------------------------
    // D. COMUNICADOS Y NOVEDADES PROGRAMADOS EN TELEGRAM (Issue #83)
    // Respeta estrictamente notify_enabled !== false && notify_announcements !== false
    // ------------------------------------------------------------
    let announcementsDispatched = 0;
    let announcementMessagesSent = 0;
    const nowIso = new Date().toISOString();

    const { data: dueAnnouncements, error: annErr } = await supabaseAdmin
      .from('app_announcements')
      .select('*')
      .eq('is_active', true)
      .eq('send_telegram', true)
      .is('telegram_sent_at', null)
      .lte('scheduled_for', nowIso)
      .order('scheduled_for', { ascending: true });

    if (annErr) {
      console.warn('[daily-checkin] Aviso consultando app_announcements:', annErr.message);
    } else if (dueAnnouncements && dueAnnouncements.length > 0) {
      const eligibleRecipients = linkedProfiles.filter(
        (p) => p.notify_enabled !== false && p.notify_announcements !== false
      );

      for (const ann of dueAnnouncements) {
        const formattedMsg = `${ann.title}\n━━━━━━━━━━━━━━━━━━\n\n${ann.message}`;
        let sentForAnn = 0;
        for (const recipient of eligibleRecipients) {
          const ok = await sendTelegram(recipient.telegram_chat_id, formattedMsg);
          if (ok) {
            sentForAnn += 1;
            announcementMessagesSent += 1;
          }
        }

        // Marcar como enviado para evitar duplicación en ejecuciones futuras
        await supabaseAdmin
          .from('app_announcements')
          .update({ telegram_sent_at: new Date().toISOString() })
          .eq('id', ann.id);
        announcementsDispatched += 1;
        console.info(`[daily-checkin] Comunicado "${ann.title}" enviado a ${sentForAnn} usuario(s).`);
      }
    }

    return res.status(200).json({
      ok: true,
      date: todayChile,
      isSunday,
      keepAlive: true,
      checkedUsers: linkedProfiles.length,
      checkinSent,
      skippedTxCount,
      skippedCheckinCount,
      tcAlertsSent,
      weeklySummariesSent,
      announcementsDispatched,
      announcementMessagesSent,
    });
  } catch (err: any) {
    console.error('[daily-checkin] Error no controlado:', err);
    return res.status(500).json({ ok: false, error: err?.message || 'Error interno' });
  }
}
