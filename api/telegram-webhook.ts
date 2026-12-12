import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

// ============================================================
// CONFIGURATION & SUPABASE ADMIN CLIENT (SERVICE ROLE)
// ============================================================
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET;
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

// In-memory sliding window rate limiter per IP (Issue #73)
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

function getClientIp(req: VercelRequest): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded.length > 0) {
    return forwarded[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  // Periodic cleanup to keep memory bounded
  if (rateLimitMap.size > 1000) {
    for (const [k, entry] of rateLimitMap.entries()) {
      if (now > entry.resetAt) rateLimitMap.delete(k);
    }
  }
  const current = rateLimitMap.get(key);
  if (!current || now > current.resetAt) {
    rateLimitMap.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (current.count >= maxRequests) {
    return false;
  }
  current.count += 1;
  return true;
}

function isValidSecretToken(provided: string, expected: string): boolean {
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

function getSupabaseAdmin() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Variables SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY faltantes en el entorno.');
  }
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

// ============================================================
// TELEGRAM MESSAGING UTILS
// ============================================================
interface InlineKeyboardButton {
  text: string;
  callback_data: string;
}

interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

async function sendTelegramMessage(
  chatId: number | string,
  text: string,
  parseMode: 'Markdown' | 'HTML' = 'Markdown',
  replyMarkup?: InlineKeyboardMarkup
) {
  if (!TELEGRAM_BOT_TOKEN) {
    console.error('TELEGRAM_BOT_TOKEN no configurado en variables de entorno.');
    return;
  }

  const endpoint = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
  const payload: Record<string, any> = {
    chat_id: chatId,
    text,
    parse_mode: parseMode,
  };
  if (replyMarkup) {
    payload.reply_markup = replyMarkup;
  }

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errBody = await res.text();
      console.warn('Fallo envío Telegram con Markdown, reintentando como texto plano:', errBody);
      const fallbackPayload: Record<string, any> = {
        chat_id: chatId,
        text,
      };
      if (replyMarkup) {
        fallbackPayload.reply_markup = replyMarkup;
      }
      await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fallbackPayload),
      });
    }
  } catch (err) {
    console.error('Error de red al enviar mensaje a Telegram:', err);
  }
}

async function editTelegramMessage(
  chatId: number | string,
  messageId: number,
  text: string,
  replyMarkup?: InlineKeyboardMarkup,
  parseMode: 'Markdown' | 'HTML' = 'Markdown'
) {
  if (!TELEGRAM_BOT_TOKEN) return;

  const endpoint = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/editMessageText`;
  const payload: Record<string, any> = {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: parseMode,
    reply_markup: replyMarkup || { inline_keyboard: [] },
  };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errBody = await res.text();
      console.warn('Fallo editMessageText con Markdown, reintentando texto plano:', errBody);
      await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          message_id: messageId,
          text,
          reply_markup: replyMarkup || { inline_keyboard: [] },
        }),
      });
    }
  } catch (err) {
    console.error('Error de red al editar mensaje en Telegram:', err);
  }
}

async function answerCallbackQuery(callbackQueryId: string, text?: string) {
  if (!TELEGRAM_BOT_TOKEN) return;
  const endpoint = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/answerCallbackQuery`;
  try {
    await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        callback_query_id: callbackQueryId,
        ...(text ? { text } : {}),
      }),
    });
  } catch (err) {
    console.error('Error respondiendo callback_query:', err);
  }
}

// ============================================================
// DETERMINISTIC HELPERS (NO IA, NO FUZZY NLP)
// ============================================================

// Chile Current Date YYYY-MM-DD
function getChileCurrentDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

// Normalize strings for comparison (removes accents, lowercase, trimmed)
function normalizeText(str: string): string {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

// Amount parser supporting Chilean formats ($14.000, 14000, 14.500.000, 1500,50)
function parseAmount(val?: string): number {
  if (!val) return NaN;
  let cleaned = val.replace(/[$€£\s]/g, '');

  if (cleaned.includes('.') && cleaned.includes(',')) {
    // Ej: 14.500,50
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (cleaned.includes('.')) {
    // Si contiene puntos y segmentos de 3 digitos, tratar como separador de miles
    const parts = cleaned.split('.');
    if (parts.length > 1 && parts.slice(1).every((p) => p.length === 3)) {
      cleaned = cleaned.replace(/\./g, '');
    }
  } else if (cleaned.includes(',')) {
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length === 3) {
      cleaned = cleaned.replace(/,/g, '');
    } else {
      cleaned = cleaned.replace(/,/g, '.');
    }
  }

  const num = parseFloat(cleaned);
  return isNaN(num) ? NaN : num;
}

// Date parser supporting 'Hoy', YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY
function parseUserDate(val?: string): string | null {
  if (!val || normalizeText(val) === 'hoy') {
    return getChileCurrentDate();
  }
  const str = val.trim();

  // Formato YYYY-MM-DD o YYYY/MM/DD
  const ymd = str.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})$/);
  if (ymd) {
    const y = parseInt(ymd[1], 10);
    const m = parseInt(ymd[2], 10);
    const d = parseInt(ymd[3], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  // Formato DD/MM/YYYY o DD-MM-YYYY
  const dmy = str.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})$/);
  if (dmy) {
    const d = parseInt(dmy[1], 10);
    const m = parseInt(dmy[2], 10);
    const y = parseInt(dmy[3], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  return null;
}

// Calculate accounting period based on account's closing day
function calculateTransactionPeriod(dateStr: string, closingDay?: number | null): string {
  if (!dateStr || typeof dateStr !== 'string') return '';
  const parts = dateStr.trim().split('-');
  if (parts.length < 3) return dateStr.substring(0, 7);
  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const day = parseInt(parts[2], 10);
  if (isNaN(year) || isNaN(month) || isNaN(day)) return dateStr.substring(0, 7);

  if (!closingDay || closingDay <= 1) {
    return `${year}-${String(month).padStart(2, '0')}`;
  }

  const lastDayOfMonth = new Date(year, month, 0).getDate();
  const effectiveClosingDay = Math.min(closingDay, lastDayOfMonth);

  if (day <= effectiveClosingDay) {
    return `${year}-${String(month).padStart(2, '0')}`;
  } else {
    let nextYear = year;
    let nextMonth = month + 1;
    if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }
    return `${nextYear}-${String(nextMonth).padStart(2, '0')}`;
  }
}

// Transaction Type mapping
function mapTransactionType(tipo?: string): string {
  if (!tipo) return 'compra';
  const clean = normalizeText(tipo);

  if (clean.includes('pago') || clean.includes('tc') || clean.includes('tarjeta')) {
    return 'pago_tc';
  }
  if (clean.includes('transferencia recibida') || clean.includes('transferencia_recibida')) {
    return 'transferencia_recibida';
  }
  if (clean.includes('transferencia') || clean.includes('transferencia enviada')) {
    return 'transferencia_enviada';
  }
  if (clean.includes('ingreso') || clean.includes('sueldo') || clean.includes('salario') || clean.includes('venta') || clean.includes('abono')) {
    return 'ingreso_venta';
  }
  if (clean.includes('comision') || clean.includes('interes')) {
    return 'comision_interes';
  }
  if (clean.includes('otro')) {
    return 'otro';
  }
  return 'compra';
}

// Parse structured line-by-line key: value message
interface ParsedTemplate {
  tipo?: string;
  cuenta?: string;
  monto?: string;
  categoria?: string;
  subcategoria?: string;
  descripcion?: string;
  fecha?: string;
}

function parseTemplateLines(text: string): ParsedTemplate {
  const result: ParsedTemplate = {};
  const lines = text.split(/\r?\n/);

  for (const line of lines) {
    const match = line.match(/^\s*([^:=]+?)\s*[:=]\s*(.*)$/);
    if (!match) continue;

    const key = normalizeText(match[1]);
    const val = match[2].trim();
    if (!val) continue;

    if (key === 'tipo') {
      result.tipo = val;
    } else if (key === 'cuenta') {
      result.cuenta = val;
    } else if (key === 'monto' || key === 'valor' || key === 'importe' || key === 'precio') {
      result.monto = val;
    } else if (key === 'categoria' || key === 'categoria general') {
      result.categoria = val;
    } else if (key === 'subcategoria' || key === 'sub-categoria' || key === 'sub categoria') {
      result.subcategoria = val;
    } else if (key === 'descripcion' || key === 'detalle' || key === 'glosa' || key === 'comercio') {
      result.descripcion = val;
    } else if (key === 'fecha') {
      result.fecha = val;
    }
  }

  return result;
}

// Match account from user active accounts deterministically
function findUserAccount(accounts: any[], inputName: string) {
  if (!inputName || !accounts || accounts.length === 0) return null;
  const targetNorm = normalizeText(inputName);

  // 1. Coincidencia exacta insensible a mayúsculas y acentos
  const exact = accounts.find((a) => normalizeText(a.name) === targetNorm);
  if (exact) return exact;

  // 2. Coincidencia por inclusión de subcadena (ej. "Scotiabank" con "Corriente Scotiabank")
  const partial = accounts.find((a) => {
    const aNorm = normalizeText(a.name);
    return aNorm.includes(targetNorm) || targetNorm.includes(aNorm);
  });
  if (partial) return partial;

  return null;
}

// Resolve category & subcategory against user category mappings
function resolveCategories(
  categoryMappings: any[],
  inputCat?: string,
  inputSub?: string
): { category: string; subcategory: string } {
  const normCat = normalizeText(inputCat || '');
  const normSub = normalizeText(inputSub || '');

  // 1. Si el usuario ingresó ambas
  if (normCat && normSub) {
    const matchedCategory = categoryMappings.find((c) => normalizeText(c.name).includes(normCat));
    if (matchedCategory) {
      const matchedSub = (matchedCategory.subcategories || []).find((s: string) =>
        normalizeText(s).includes(normSub)
      );
      return {
        category: matchedCategory.name,
        subcategory: matchedSub || inputSub!.trim(),
      };
    }
  }

  // 2. Si sólo ingresó subcategoría, buscar a qué categoría general pertenece
  if (normSub) {
    for (const c of categoryMappings) {
      const matchedSub = (c.subcategories || []).find((s: string) =>
        normalizeText(s).includes(normSub)
      );
      if (matchedSub) {
        return {
          category: c.name,
          subcategory: matchedSub,
        };
      }
    }
  }

  // 3. Si sólo ingresó categoría general
  if (normCat) {
    const matchedCategory = categoryMappings.find((c) => normalizeText(c.name).includes(normCat));
    if (matchedCategory) {
      const firstSub = (matchedCategory.subcategories && matchedCategory.subcategories[0]) || 'General';
      return {
        category: matchedCategory.name,
        subcategory: firstSub,
      };
    }
  }

  // 4. Si ingresó valores directos pero no estaban en el catálogo
  if (inputCat && inputSub) {
    return { category: inputCat.trim(), subcategory: inputSub.trim() };
  }
  if (inputCat) {
    return { category: inputCat.trim(), subcategory: 'General' };
  }
  if (inputSub) {
    return { category: 'Otros Gastos', subcategory: inputSub.trim() };
  }

  // 5. Fallback por defecto
  return { category: 'Otros Gastos', subcategory: 'Varios' };
}

// ============================================================
// INTERACTIVE NATURAL LANGUAGE PARSER & DRAFT ENGINE (ISSUE #78)
// ============================================================

interface InteractiveDraft {
  txType: string;
  amount: number;
  description: string;
  category: string;
  subcategory: string;
  categoryConfident: boolean;
  date: string; // YYYY-MM-DD
  accountName?: string;
  accountId?: string;
}

const TX_TYPE_DISPLAY: Record<string, string> = {
  compra: 'Compra',
  pago_tc: 'Pago TC',
  ingreso_venta: 'Ingreso',
  transferencia: 'Transferencia',
  comision_interes: 'Comisión / Interés',
  otro: 'Otro',
};

function getChileDateWithOffset(daysOffset: number): string {
  const now = new Date();
  now.setDate(now.getDate() + daysOffset);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function formatCLP(amount: number): string {
  return '$' + new Intl.NumberFormat('es-CL').format(Math.round(amount));
}

function formatDateDMY(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function parseDateDMYToISO(dmy: string): string {
  const m = dmy.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return parseUserDate(dmy) || getChileCurrentDate();
}

function capitalizeFirst(str: string): string {
  const clean = str.trim();
  if (!clean) return '';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

// Built-in keyword hints mapped to common category/subcategory terms (Chile)
const BUILTIN_KEYWORD_HINTS: Array<{ keywords: string[]; categoryHints: string[]; subHints: string[] }> = [
  {
    keywords: ['estacionamiento', 'parking', 'parquimetro', 'tag', 'peaje', 'autopista'],
    categoryHints: ['transporte', 'movilidad', 'auto', 'vehiculo'],
    subHints: ['estacionamiento', 'peaje', 'tag', 'transporte'],
  },
  {
    keywords: ['uber', 'cabify', 'didi', 'taxi', 'metro', 'bip', 'micro', 'bus', 'bencina', 'combustible', 'copec', 'shell', 'petrobras', 'aramco'],
    categoryHints: ['transporte', 'movilidad', 'auto'],
    subHints: ['bencina', 'combustible', 'uber', 'transporte', 'metro'],
  },
  {
    keywords: ['jumbo', 'lider', 'unimarc', 'santa isabel', 'tottus', 'acuenta', 'supermercado', 'feria', 'verdura', 'almacen'],
    categoryHints: ['alimentacion', 'supermercado', 'hogar', 'gastronomia'],
    subHints: ['supermercado', 'almacen', 'feria'],
  },
  {
    keywords: ['almuerzo', 'cena', 'desayuno', 'cafe', 'starbucks', 'restaurante', 'restaurant', 'sushi', 'pizza', 'hamburguesa', 'mcdonalds', 'pedidosya', 'rappi', 'ubereats', 'delivery', 'comida', 'colacion'],
    categoryHints: ['alimentacion', 'gastronomia', 'salidas', 'restaurantes'],
    subHints: ['restaurante', 'delivery', 'cafe', 'salidas', 'comida'],
  },
  {
    keywords: ['farmacia', 'cruz verde', 'salcobrand', 'ahumada', 'dr simi', 'medico', 'doctor', 'clinica', 'dentista', 'salud', 'remedio', 'medicamento'],
    categoryHints: ['salud', 'bienestar', 'farmacia'],
    subHints: ['farmacia', 'medico', 'salud', 'consulta'],
  },
  {
    keywords: ['netflix', 'spotify', 'disney', 'hbo', 'amazon prime', 'youtube', 'icloud', 'chatgpt', 'suscripcion'],
    categoryHints: ['entretenimiento', 'suscripciones', 'servicios', 'tecnologia'],
    subHints: ['streaming', 'suscripcion', 'entretenimiento'],
  },
  {
    keywords: ['luz', 'agua', 'gas', 'internet', 'entel', 'movistar', 'wom', 'vtr', 'claro', 'gasto comun', 'arriendo', 'dividendo'],
    categoryHints: ['hogar', 'servicios', 'vivienda', 'cuentas'],
    subHints: ['servicios', 'internet', 'arriendo', 'luz', 'agua', 'gasto comun'],
  },
  {
    keywords: ['ropa', 'zapatillas', 'zapatos', 'falabella', 'paris', 'ripley', 'h&m', 'zara', 'mall', 'regalo'],
    categoryHints: ['compras', 'vestuario', 'ropa', 'shopping', 'personal'],
    subHints: ['ropa', 'vestuario', 'regalo', 'compras'],
  },
];

function inferCategoryFromNaturalText(
  description: string,
  fullText: string,
  categoryMappings: any[],
  autoRules: any[]
): { category: string; subcategory: string; confident: boolean } {
  const normDesc = normalizeText(description);
  const normFull = normalizeText(fullText);

  // 1. User's custom auto_rules (highest priority)
  for (const rule of autoRules || []) {
    const pattern = normalizeText(rule.pattern || '');
    if (pattern && (normDesc.includes(pattern) || normFull.includes(pattern))) {
      return {
        category: rule.category || 'Otros Gastos',
        subcategory: rule.subcategory || 'General',
        confident: true,
      };
    }
  }

  // 2. Direct match against user's category_mappings subcategories or categories
  for (const mapping of categoryMappings || []) {
    const subs: string[] = Array.isArray(mapping.subcategories) ? mapping.subcategories : [];
    for (const sub of subs) {
      const normSub = normalizeText(sub);
      if (normSub.length >= 3 && (normDesc.includes(normSub) || normFull.includes(normSub))) {
        return {
          category: mapping.name,
          subcategory: sub,
          confident: true,
        };
      }
    }
  }

  for (const mapping of categoryMappings || []) {
    const normCat = normalizeText(mapping.name || '');
    if (normCat.length >= 4 && (normDesc.includes(normCat) || normFull.includes(normCat))) {
      const firstSub = (Array.isArray(mapping.subcategories) && mapping.subcategories[0]) || 'General';
      return {
        category: mapping.name,
        subcategory: firstSub,
        confident: true,
      };
    }
  }

  // 3. Built-in Chilean merchant/topic hints mapped onto user's actual categories
  for (const hint of BUILTIN_KEYWORD_HINTS) {
    const matchedKw = hint.keywords.find((kw) => normDesc.includes(kw) || normFull.includes(kw));
    if (!matchedKw) continue;

    // Try finding matching subcategory in user's catalog first
    for (const mapping of categoryMappings || []) {
      const subs: string[] = Array.isArray(mapping.subcategories) ? mapping.subcategories : [];
      const matchedSub = subs.find((s) => {
        const ns = normalizeText(s);
        return hint.subHints.some((sh) => ns.includes(sh) || sh.includes(ns));
      });
      if (matchedSub) {
        return { category: mapping.name, subcategory: matchedSub, confident: true };
      }
    }

    // Try finding matching parent category in user's catalog
    for (const mapping of categoryMappings || []) {
      const nc = normalizeText(mapping.name || '');
      if (hint.categoryHints.some((ch) => nc.includes(ch))) {
        const subs: string[] = Array.isArray(mapping.subcategories) ? mapping.subcategories : [];
        const matchedSub = subs.find((s) => normalizeText(s).includes(matchedKw)) || subs[0] || capitalizeFirst(matchedKw);
        return { category: mapping.name, subcategory: matchedSub, confident: true };
      }
    }
  }

  return { category: 'Otros Gastos', subcategory: 'Varios', confident: false };
}

interface ParsedNaturalResult {
  amount: number | null;
  txType: string;
  description: string;
  date: string;
  matchedAccount: any | null;
  accountTypeFilter: 'credit_card' | 'debit' | null;
}

function parseNaturalLanguageMessage(text: string, userAccounts: any[]): ParsedNaturalResult {
  const norm = normalizeText(text);

  // 1. Extract Date
  let date = getChileCurrentDate();
  const isoDateMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  const dmyDateMatch = text.match(/\b(\d{1,2}[\/-]\d{1,2}[\/-]\d{4})\b/);
  let textWithoutDate = text;

  if (isoDateMatch) {
    date = parseUserDate(isoDateMatch[1]) || date;
    textWithoutDate = textWithoutDate.replace(isoDateMatch[0], ' ');
  } else if (dmyDateMatch) {
    date = parseUserDate(dmyDateMatch[1]) || date;
    textWithoutDate = textWithoutDate.replace(dmyDateMatch[0], ' ');
  } else if (/\banteayer\b/.test(norm)) {
    date = getChileDateWithOffset(-2);
  } else if (/\bayer\b/.test(norm)) {
    date = getChileDateWithOffset(-1);
  }

  // 2. Extract Amount (supports "$10.000", "10.000 pesos", "10000", "10 lucas", "15k")
  let amount: number | null = null;
  let matchedAmountRaw = '';

  const lucasMatch = textWithoutDate.match(/(?:\$\s*)?(\d+(?:[.,]\d+)?)\s*(?:lucas?|lks?|k)\b/i);
  if (lucasMatch) {
    const base = parseFloat(lucasMatch[1].replace(',', '.'));
    if (!isNaN(base) && base > 0) {
      amount = Math.round(base * 1000);
      matchedAmountRaw = lucasMatch[0];
    }
  }

  if (amount === null) {
    // Match explicit currency or formatted/plain numbers (avoiding 1-2 digit small numbers like "2 cuotas" if a larger amount exists)
    const amountRegex = /(?:por\s+|de\s+|monto\s*)?(?:\$\s*)?(\d{1,3}(?:\.\d{3})+|\d{3,})(?:,\d{1,2})?(?:\s*(?:pesos|clp|\$))?/gi;
    const candidates: Array<{ val: number; raw: string; score: number }> = [];
    let m: RegExpExecArray | null;
    while ((m = amountRegex.exec(textWithoutDate)) !== null) {
      const parsed = parseAmount(m[1]);
      if (!isNaN(parsed) && parsed > 0) {
        const hasCurrency = /\$|pesos|clp|por\s+/i.test(m[0]);
        candidates.push({ val: parsed, raw: m[0], score: (hasCurrency ? 10 : 0) + (parsed >= 100 ? 5 : 0) });
      }
    }
    if (candidates.length > 0) {
      candidates.sort((a, b) => b.score - a.score || b.val - a.val);
      amount = candidates[0].val;
      matchedAmountRaw = candidates[0].raw;
    }
  }

  // 3. Detect Transaction Type
  let txType = 'compra';
  if (/\b(pago\s*(de\s*)?(la\s*)?(tc|tarjeta)|pague\s*(la\s*)?(tc|tarjeta)|abono\s*(a\s*)?(la\s*)?(tc|tarjeta))\b/.test(norm)) {
    txType = 'pago_tc';
  } else if (/\b(ingreso|reintegro|devolucion|me\s+transfirieron|me\s+pagaron|venta|sueldo)\b/.test(norm)) {
    txType = 'ingreso_venta';
  } else if (/\b(transferencia|traspaso|transferi)\b/.test(norm)) {
    txType = 'transferencia';
  } else if (/\b(comision|interes|mantencion)\b/.test(norm)) {
    txType = 'comision_interes';
  }

  // 4. Match Account by name or type hint
  let matchedAccount: any | null = null;
  let accountTypeFilter: 'credit_card' | 'debit' | null = null;

  // Sort accounts by name length descending so specific names match first
  const sortedAccounts = [...(userAccounts || [])].sort((a, b) => (b.name || '').length - (a.name || '').length);
  for (const acc of sortedAccounts) {
    const accNorm = normalizeText(acc.name || '');
    if (accNorm.length >= 3 && norm.includes(accNorm)) {
      matchedAccount = acc;
      break;
    }
  }

  if (!matchedAccount) {
    if (/\b(tc|tarjeta\s+de\s+credito|tarjeta\s+credito|credito|tarjeta)\b/.test(norm)) {
      accountTypeFilter = 'credit_card';
    } else if (/\b(debito|cuenta\s+corriente|corriente|cuenta\s+vista|vista|cuenta\s+rut|rut|ahorro)\b/.test(norm)) {
      accountTypeFilter = 'debit';
    }
  }

  // 5. Extract Description / Motivo
  let description = '';
  const explicitMotivo = textWithoutDate.match(
    /\b(?:motivo|concepto|detalle|descripcion|glosa|comercio)\s*[:=-]?\s*([^,;\n.]+)/i
  );
  if (explicitMotivo && explicitMotivo[1].trim()) {
    description = explicitMotivo[1]
      .replace(/(?:por|de)\s+\$?\s*[\d.,]+\s*(?:pesos|clp|lucas?|k)?$/i, '')
      .replace(/\b(?:con|en|a)\s+la\s+(?:tc|tarjeta|cuenta).*$/i, '')
      .trim();
  }

  if (!description) {
    let cleaned = textWithoutDate;
    if (matchedAmountRaw) {
      cleaned = cleaned.replace(matchedAmountRaw, ' ');
    }
    if (matchedAccount?.name) {
      const escapedAcc = matchedAccount.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      cleaned = cleaned.replace(new RegExp(escapedAcc, 'ig'), ' ');
    }
    cleaned = cleaned
      .replace(/\b(quiero|necesito|puedes|por\s+favor|registrar|agregar|anotar|cargar|ingresar|guardar|hacer)\b/gi, ' ')
      .replace(/\b(una?|el|la|los|las|mi|mis|con|para|del?|al?)\b/gi, ' ')
      .replace(/\b(compra|gasto|gaste|pague|pago|abono|ingreso|transferencia|movimiento)\b/gi, ' ')
      .replace(/\b(tc|tarjeta|cr[eé]dito|d[eé]bito|cuenta|corriente|vista|ahorro)\b/gi, ' ')
      .replace(/\b(pesos|clp|hoy|ayer|anteayer|por|en)\b/gi, ' ')
      .replace(/[,;:.!?$]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    description = cleaned;
  }

  description = capitalizeFirst(description) || 'Movimiento Telegram';

  return {
    amount,
    txType,
    description,
    date,
    matchedAccount,
    accountTypeFilter,
  };
}

function formatDraftMessage(draft: InteractiveDraft, promptLine: string): string {
  const typeLabel = TX_TYPE_DISPLAY[draft.txType] || 'Compra';
  const catLine = draft.categoryConfident
    ? `${draft.category} ➔ ${draft.subcategory}`
    : `${draft.category} ➔ ${draft.subcategory} _(sugerida)_`;
  const accLine = draft.accountName ? draft.accountName : 'Por seleccionar';

  return (
    `📝 *Borrador de Movimiento*\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `🏷️ *Tipo:* ${typeLabel}\n` +
    `💵 *Monto:* ${formatCLP(draft.amount)}\n` +
    `📝 *Detalle:* ${draft.description}\n` +
    `📁 *Categoría:* ${catLine}\n` +
    `📅 *Fecha:* ${formatDateDMY(draft.date)}\n` +
    `💳 *Cuenta:* ${accLine}\n\n` +
    `${promptLine}`
  );
}

function parseDraftFromBotMessage(text: string): InteractiveDraft | null {
  if (!text || !text.includes('Borrador de Movimiento')) return null;

  const extract = (labelRegex: RegExp): string => {
    const match = text.match(labelRegex);
    return match ? match[1].trim() : '';
  };

  const tipoRaw = extract(/Tipo:\s*(.+)/i);
  const montoRaw = extract(/Monto:\s*(.+)/i);
  const detalleRaw = extract(/Detalle:\s*(.+)/i);
  const categoriaRaw = extract(/Categor[ií]a:\s*(.+)/i);
  const fechaRaw = extract(/Fecha:\s*(.+)/i);
  const cuentaRaw = extract(/Cuenta:\s*(.+)/i);

  const amount = parseAmount(montoRaw);
  if (isNaN(amount) || amount <= 0) return null;

  const isSuggested = /\(sugerida\)/i.test(categoriaRaw);
  const cleanCat = categoriaRaw.replace(/\(sugerida\)/gi, '').replace(/_/g, '').trim();
  const catParts = cleanCat.split('➔').map((p) => p.trim());
  const category = catParts[0] || 'Otros Gastos';
  const subcategory = catParts[1] || 'Varios';

  const accountName =
    cuentaRaw && !/por seleccionar/i.test(cuentaRaw) ? cuentaRaw.replace(/_/g, '').trim() : undefined;

  return {
    txType: mapTransactionType(tipoRaw),
    amount,
    description: detalleRaw || 'Movimiento Telegram',
    category,
    subcategory,
    categoryConfident: !isSuggested,
    date: parseDateDMYToISO(fechaRaw),
    accountName,
  };
}

function buildAccountKeyboard(
  accounts: any[],
  filterType: 'credit_card' | 'debit' | null
): { keyboard: InlineKeyboardMarkup; prompt: string } {
  let candidates = accounts;
  let prompt = '👇 *¿A qué cuenta o tarjeta quieres asociar el movimiento?*';

  if (filterType === 'credit_card') {
    const tcs = accounts.filter((a) => a.type === 'credit_card');
    if (tcs.length > 0) {
      candidates = tcs;
      prompt = '👇 *¿A cuál TC quieres asociar el movimiento?*';
    }
  } else if (filterType === 'debit') {
    const debits = accounts.filter((a) => a.type !== 'credit_card');
    if (debits.length > 0) {
      candidates = debits;
      prompt = '👇 *¿A qué cuenta bancaria quieres asociar el movimiento?*';
    }
  }

  const rows: InlineKeyboardButton[][] = [];
  for (let i = 0; i < candidates.length; i += 2) {
    const row: InlineKeyboardButton[] = candidates.slice(i, i + 2).map((acc) => ({
      text: `${acc.type === 'credit_card' ? '💳' : '🏦'} ${acc.name}`,
      callback_data: `d:a:${acc.id}`,
    }));
    rows.push(row);
  }

  if (filterType !== null && candidates.length < accounts.length) {
    rows.push([{ text: '📋 Ver todas las cuentas', callback_data: 'd:pa:all' }]);
  }

  rows.push([
    { text: '📁 Cambiar categoría', callback_data: 'd:pc' },
    { text: '❌ Cancelar', callback_data: 'd:no' },
  ]);

  return { keyboard: { inline_keyboard: rows }, prompt };
}

function buildCategoryKeyboard(categoryMappings: any[], canSaveDirect: boolean): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = [];
  const limited = (categoryMappings || []).slice(0, 12);

  for (let i = 0; i < limited.length; i += 2) {
    const row: InlineKeyboardButton[] = limited.slice(i, i + 2).map((cat, offset) => ({
      text: `📁 ${cat.name}`,
      callback_data: `d:c:${i + offset}`,
    }));
    rows.push(row);
  }

  const footer: InlineKeyboardButton[] = [];
  if (canSaveDirect) {
    footer.push({ text: '✅ Guardar así', callback_data: 'd:ok' });
  }
  footer.push({ text: '❌ Cancelar', callback_data: 'd:no' });
  rows.push(footer);

  return { inline_keyboard: rows };
}

function buildSubcategoryKeyboard(catIdx: number, subcategories: string[]): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = [];
  const limited = subcategories.slice(0, 12);

  for (let i = 0; i < limited.length; i += 2) {
    const row: InlineKeyboardButton[] = limited.slice(i, i + 2).map((sub, offset) => ({
      text: sub,
      callback_data: `d:s:${catIdx}:${i + offset}`,
    }));
    rows.push(row);
  }

  rows.push([
    { text: '⬅️ Volver a categorías', callback_data: 'd:pc' },
    { text: '❌ Cancelar', callback_data: 'd:no' },
  ]);

  return { inline_keyboard: rows };
}

function buildConfirmKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: '✅ Confirmar y Guardar', callback_data: 'd:ok' }],
      [
        { text: '💳 Cambiar cuenta', callback_data: 'd:pa:all' },
        { text: '📁 Cambiar categoría', callback_data: 'd:pc' },
      ],
      [{ text: '❌ Cancelar', callback_data: 'd:no' }],
    ],
  };
}

async function saveTelegramTransaction(
  supabaseAdmin: any,
  userId: string,
  matchedAccount: any,
  params: {
    date: string;
    description: string;
    amount: number;
    txType: string;
    category: string;
    subcategory: string;
  }
): Promise<{ transactionId?: string; successMessage?: string; error?: string }> {
  const newTransactionId = crypto.randomUUID();
  const period = calculateTransactionPeriod(params.date, matchedAccount.closing_day);

  const insertPayload = {
    id: newTransactionId,
    user_id: userId,
    account_id: matchedAccount.id,
    date: params.date,
    period,
    description: params.description,
    raw_description: params.description,
    amount: params.amount,
    transaction_type: params.txType,
    category: params.category,
    subcategory: params.subcategory,
    allocations: [],
  };

  const { error: insertErr } = await supabaseAdmin.from('transactions').insert(insertPayload);
  if (insertErr) {
    console.error('Error insertando transacción en Supabase:', insertErr);
    return { error: '❌ Ocurrió un error al guardar el movimiento en la base de datos. Por favor intenta nuevamente.' };
  }

  const successMessage =
    `✅ *Movimiento Registrado Exitosamente*\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `💵 *Monto:* ${formatCLP(params.amount)}\n` +
    `💳 *Cuenta:* ${matchedAccount.name}\n` +
    `📁 *Categoría:* ${params.category} ➔ ${params.subcategory}\n` +
    `📝 *Detalle:* ${params.description}\n` +
    `📅 *Fecha:* ${formatDateDMY(params.date)}`;

  return { transactionId: newTransactionId, successMessage };
}

// ============================================================
// MAIN VERCEL SERVERLESS HANDLER
// ============================================================
export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Respuesta rápida de verificación para peticiones GET o health check
  if (req.method === 'GET') {
    return res.status(200).json({
      status: 'ok',
      service: 'FinanzApp Telegram Webhook Handler',
      timestamp: new Date().toISOString(),
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  // Rate limiting & suspicious activity logging (Issue #73)
  const clientIp = getClientIp(req);
  if (!checkRateLimit(`tg:${clientIp}`, 60, 60_000)) {
    console.warn(`[SECURITY][telegram-webhook] Rate limit exceeded from IP ${clientIp}`);
    return res.status(429).json({ error: 'Too Many Requests' });
  }

  // Verify Telegram webhook secret token header if TELEGRAM_WEBHOOK_SECRET is configured
  if (TELEGRAM_WEBHOOK_SECRET) {
    const rawHeader = req.headers['x-telegram-bot-api-secret-token'];
    const providedSecret = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader || '';
    if (!providedSecret || !isValidSecretToken(providedSecret, TELEGRAM_WEBHOOK_SECRET)) {
      console.warn(`[SECURITY][telegram-webhook] Rejected POST with invalid or missing secret token from IP ${clientIp}`);
      return res.status(401).json({ error: 'Unauthorized' });
    }
  } else {
    console.warn('[SECURITY][telegram-webhook] TELEGRAM_WEBHOOK_SECRET is not set; consider configuring it in Vercel + Telegram setWebhook.');
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;

    // ------------------------------------------------------------
    // 0. MANEJO DE BOTONES INTERACTIVOS (CALLBACK_QUERY - ISSUE #78)
    // ------------------------------------------------------------
    if (body?.callback_query) {
      const cq = body.callback_query;
      const cqId: string = cq.id;
      const cqData: string = cq.data || '';
      const cqMsg = cq.message;
      const cqChatId = cqMsg?.chat?.id;
      const cqMessageId: number | undefined = cqMsg?.message_id;
      const cqText: string = cqMsg?.text || '';

      if (!cqChatId || !cqMessageId || (!cqData.startsWith('d:') && !cqData.startsWith('ci:'))) {
        await answerCallbackQuery(cqId);
        return res.status(200).json({ ok: true });
      }

      const supabaseAdmin = getSupabaseAdmin();
      const { data: profile, error: profErr } = await supabaseAdmin
        .from('telegram_profiles')
        .select('*')
        .eq('telegram_chat_id', cqChatId)
        .maybeSingle();

      if (profErr || !profile?.user_id) {
        await answerCallbackQuery(cqId, 'Tu chat no está vinculado a FinanzApp.');
        return res.status(200).json({ ok: true });
      }

      const userId = profile.user_id;

      // ------------------------------------------------------------
      // 0.1. CHECK-IN DIARIO (ci:no_spend:<YYYY-MM-DD> | ci:later:<YYYY-MM-DD> - ISSUE #79)
      // ------------------------------------------------------------
      if (cqData.startsWith('ci:')) {
        const parts = cqData.split(':');
        const status = parts[1] === 'no_spend' ? 'no_spend' : parts[1] === 'later' ? 'later' : null;
        const checkinDate = parts[2] && /^\d{4}-\d{2}-\d{2}$/.test(parts[2]) ? parts[2] : getChileCurrentDate();

        if (!status) {
          await answerCallbackQuery(cqId);
          return res.status(200).json({ ok: true });
        }

        const { error: upsertErr } = await supabaseAdmin.from('daily_checkins').upsert(
          {
            user_id: userId,
            checkin_date: checkinDate,
            status,
            source: 'telegram',
            responded_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,checkin_date' }
        );

        if (upsertErr) {
          console.error('[daily-checkin] Error guardando check-in en daily_checkins:', upsertErr);
        }

        const formattedDate = formatDateDMY(checkinDate);
        if (status === 'no_spend') {
          await answerCallbackQuery(cqId, 'Día sin gastos registrado 🙌');
          await editTelegramMessage(
            cqChatId,
            cqMessageId,
            `✅ *¡Excelente! Día Sin Gasto registrado* (${formattedDate})\n` +
            `━━━━━━━━━━━━━━━━━━\n` +
            `Quedó anotado que hoy no realizaste gastos. ¡Sigue así! 💪`
          );
        } else {
          await answerCallbackQuery(cqId, '¡Anotado para luego! 👍');
          await editTelegramMessage(
            cqChatId,
            cqMessageId,
            `🕒 *¡Entendido! Quedó anotado* (${formattedDate})\n` +
            `━━━━━━━━━━━━━━━━━━\n` +
            `Cuando tengas un momento, puedes escribirme tus gastos aquí mismo o subir tu cartola en FinanzApp Web.`
          );
        }

        return res.status(200).json({ ok: true, checkinDate, status });
      }

      // Cancelar borrador
      if (cqData === 'd:no') {
        await answerCallbackQuery(cqId, 'Registro cancelado');
        await editTelegramMessage(cqChatId, cqMessageId, '❌ *Registro cancelado.*');
        return res.status(200).json({ ok: true });
      }

      const draft = parseDraftFromBotMessage(cqText);
      if (!draft) {
        await answerCallbackQuery(cqId, 'Este borrador ya expiró o fue procesado.');
        return res.status(200).json({ ok: true });
      }

      const [{ data: userAccounts }, { data: userCategories }] = await Promise.all([
        supabaseAdmin.from('accounts').select('*').eq('user_id', userId).order('name'),
        supabaseAdmin.from('category_mappings').select('*').eq('user_id', userId).order('name'),
      ]);

      const accountsList = userAccounts || [];
      const categoriesList = userCategories || [];

      // Mostrar todas las cuentas
      if (cqData === 'd:pa:all') {
        await answerCallbackQuery(cqId);
        const { keyboard, prompt } = buildAccountKeyboard(accountsList, null);
        await editTelegramMessage(cqChatId, cqMessageId, formatDraftMessage(draft, prompt), keyboard);
        return res.status(200).json({ ok: true });
      }

      // Mostrar selector de categoría
      if (cqData === 'd:pc') {
        await answerCallbackQuery(cqId);
        const keyboard = buildCategoryKeyboard(categoriesList, Boolean(draft.accountName));
        await editTelegramMessage(
          cqChatId,
          cqMessageId,
          formatDraftMessage(draft, '👇 *Selecciona la categoría:*'),
          keyboard
        );
        return res.status(200).json({ ok: true });
      }

      // Selección de cuenta: d:a:<accountId>
      if (cqData.startsWith('d:a:')) {
        const selectedAccId = cqData.slice(4);
        const matchedAccount = accountsList.find((a) => a.id === selectedAccId);
        if (!matchedAccount) {
          await answerCallbackQuery(cqId, 'Cuenta no encontrada.');
          return res.status(200).json({ ok: true });
        }

        draft.accountId = matchedAccount.id;
        draft.accountName = matchedAccount.name;

        // Si la categoría aún es sugerida/incierta y el usuario tiene categorías, preguntarla
        if (!draft.categoryConfident && categoriesList.length > 0) {
          await answerCallbackQuery(cqId, `Cuenta: ${matchedAccount.name}`);
          const keyboard = buildCategoryKeyboard(categoriesList, true);
          await editTelegramMessage(
            cqChatId,
            cqMessageId,
            formatDraftMessage(draft, '👇 *¿Qué categoría corresponde?*'),
            keyboard
          );
          return res.status(200).json({ ok: true });
        }

        // Todo listo: guardar inmediatamente
        await answerCallbackQuery(cqId, 'Guardando movimiento...');
        const saved = await saveTelegramTransaction(supabaseAdmin, userId, matchedAccount, {
          date: draft.date,
          description: draft.description,
          amount: draft.amount,
          txType: draft.txType,
          category: draft.category,
          subcategory: draft.subcategory,
        });

        await editTelegramMessage(
          cqChatId,
          cqMessageId,
          saved.error || saved.successMessage || '✅ Movimiento guardado.'
        );
        return res.status(200).json({ ok: true, transactionId: saved.transactionId });
      }

      // Selección de categoría: d:c:<catIdx>
      if (cqData.startsWith('d:c:')) {
        const catIdx = parseInt(cqData.slice(4), 10);
        const chosenCat = categoriesList[catIdx];
        if (!chosenCat) {
          await answerCallbackQuery(cqId, 'Categoría no encontrada.');
          return res.status(200).json({ ok: true });
        }

        const subs: string[] = Array.isArray(chosenCat.subcategories) ? chosenCat.subcategories : [];
        draft.category = chosenCat.name;
        draft.subcategory = subs[0] || 'General';
        draft.categoryConfident = true;

        if (subs.length > 1) {
          await answerCallbackQuery(cqId, `Categoría: ${chosenCat.name}`);
          const keyboard = buildSubcategoryKeyboard(catIdx, subs);
          await editTelegramMessage(
            cqChatId,
            cqMessageId,
            formatDraftMessage(draft, `👇 *Elige la subcategoría de ${chosenCat.name}:*`),
            keyboard
          );
          return res.status(200).json({ ok: true });
        }

        // Si ya tiene cuenta, guardar inmediatamente; si no, pedir cuenta
        if (draft.accountName) {
          const matchedAccount = findUserAccount(accountsList, draft.accountName);
          if (matchedAccount) {
            await answerCallbackQuery(cqId, 'Guardando movimiento...');
            const saved = await saveTelegramTransaction(supabaseAdmin, userId, matchedAccount, {
              date: draft.date,
              description: draft.description,
              amount: draft.amount,
              txType: draft.txType,
              category: draft.category,
              subcategory: draft.subcategory,
            });
            await editTelegramMessage(
              cqChatId,
              cqMessageId,
              saved.error || saved.successMessage || '✅ Movimiento guardado.'
            );
            return res.status(200).json({ ok: true, transactionId: saved.transactionId });
          }
        }

        await answerCallbackQuery(cqId, `Categoría: ${chosenCat.name}`);
        const { keyboard, prompt } = buildAccountKeyboard(accountsList, null);
        await editTelegramMessage(cqChatId, cqMessageId, formatDraftMessage(draft, prompt), keyboard);
        return res.status(200).json({ ok: true });
      }

      // Selección de subcategoría: d:s:<catIdx>:<subIdx>
      if (cqData.startsWith('d:s:')) {
        const parts = cqData.split(':');
        const catIdx = parseInt(parts[2], 10);
        const subIdx = parseInt(parts[3], 10);
        const chosenCat = categoriesList[catIdx];
        const subs: string[] = Array.isArray(chosenCat?.subcategories) ? chosenCat.subcategories : [];
        const chosenSub = subs[subIdx];

        if (!chosenCat || !chosenSub) {
          await answerCallbackQuery(cqId, 'Subcategoría no encontrada.');
          return res.status(200).json({ ok: true });
        }

        draft.category = chosenCat.name;
        draft.subcategory = chosenSub;
        draft.categoryConfident = true;

        if (draft.accountName) {
          const matchedAccount = findUserAccount(accountsList, draft.accountName);
          if (matchedAccount) {
            await answerCallbackQuery(cqId, 'Guardando movimiento...');
            const saved = await saveTelegramTransaction(supabaseAdmin, userId, matchedAccount, {
              date: draft.date,
              description: draft.description,
              amount: draft.amount,
              txType: draft.txType,
              category: draft.category,
              subcategory: draft.subcategory,
            });
            await editTelegramMessage(
              cqChatId,
              cqMessageId,
              saved.error || saved.successMessage || '✅ Movimiento guardado.'
            );
            return res.status(200).json({ ok: true, transactionId: saved.transactionId });
          }
        }

        await answerCallbackQuery(cqId, `${chosenCat.name} ➔ ${chosenSub}`);
        const { keyboard, prompt } = buildAccountKeyboard(accountsList, null);
        await editTelegramMessage(cqChatId, cqMessageId, formatDraftMessage(draft, prompt), keyboard);
        return res.status(200).json({ ok: true });
      }

      // Confirmación directa: d:ok
      if (cqData === 'd:ok') {
        const matchedAccount = draft.accountName ? findUserAccount(accountsList, draft.accountName) : null;
        if (!matchedAccount) {
          await answerCallbackQuery(cqId, 'Primero selecciona una cuenta.');
          const { keyboard, prompt } = buildAccountKeyboard(accountsList, null);
          await editTelegramMessage(cqChatId, cqMessageId, formatDraftMessage(draft, prompt), keyboard);
          return res.status(200).json({ ok: true });
        }

        await answerCallbackQuery(cqId, 'Guardando movimiento...');
        const saved = await saveTelegramTransaction(supabaseAdmin, userId, matchedAccount, {
          date: draft.date,
          description: draft.description,
          amount: draft.amount,
          txType: draft.txType,
          category: draft.category,
          subcategory: draft.subcategory,
        });
        await editTelegramMessage(
          cqChatId,
          cqMessageId,
          saved.error || saved.successMessage || '✅ Movimiento guardado.'
        );
        return res.status(200).json({ ok: true, transactionId: saved.transactionId });
      }

      await answerCallbackQuery(cqId);
      return res.status(200).json({ ok: true });
    }

    const message = body?.message;

    // Si no es un mensaje con texto (ej. stickers, fotos, eventos del sistema), responder OK inmediatamente
    if (!message || !message.text) {
      return res.status(200).json({ ok: true, ignored: true });
    }

    const chatId = message.chat.id;
    const fromUser = message.from;
    const rawText = message.text.trim();

    // Extraer comando básico (insensible a mayúsculas y permitiendo @NombreDelBot)
    const firstWord = rawText.split(/\s+/)[0].toLowerCase();
    const command = firstWord.split('@')[0];

    const supabaseAdmin = getSupabaseAdmin();

    // ------------------------------------------------------------
    // A. MANEJO DEL HANDSHAKE (/start o /start <token>)
    // ------------------------------------------------------------
    if (command === '/start') {
      const parts = rawText.split(/\s+/);
      const token = parts.length > 1 ? parts[1].trim() : null;

      if (token) {
        // Buscar el token en telegram_profiles
        const { data: profile, error: fetchErr } = await supabaseAdmin
          .from('telegram_profiles')
          .select('*')
          .eq('link_token', token)
          .maybeSingle();

        if (fetchErr || !profile) {
          await sendTelegramMessage(
            chatId,
            `❌ *Código de vinculación inválido o no encontrado*\n\n` +
            `El enlace utilizado no existe o ya fue usado.\n\n` +
            `Por favor, ve a *FinanzApp Web* y genera un nuevo enlace desde la sección *'Integración con Telegram'*.`
          );
          return res.status(200).json({ ok: true });
        }

        // Verificar expiración (15 minutos)
        if (profile.token_expires_at && new Date(profile.token_expires_at).getTime() < Date.now()) {
          await sendTelegramMessage(
            chatId,
            `⏳ *Código de vinculación expirado*\n\n` +
            `El enlace superó los 15 minutos de vigencia.\n\n` +
            `Por favor genera un nuevo enlace desde *FinanzApp Web*.`
          );
          return res.status(200).json({ ok: true });
        }

        // Actualizar registro: guardar chat_id, first_name, username y limpiar link_token
        const { error: updateErr } = await supabaseAdmin
          .from('telegram_profiles')
          .update({
            telegram_chat_id: chatId,
            first_name: fromUser?.first_name || null,
            username: fromUser?.username || null,
            link_token: null,
            token_expires_at: null,
          })
          .eq('id', profile.id);

        if (updateErr) {
          console.error('Error actualizando telegram_profiles en handshake:', updateErr);
          await sendTelegramMessage(chatId, '❌ Ocurrió un error al vincular tu cuenta. Intenta de nuevo desde FinanzApp Web.');
          return res.status(200).json({ ok: true });
        }

        // Mensaje de éxito de vinculación
        const userName = fromUser?.first_name || 'Usuario';
        await sendTelegramMessage(
          chatId,
          `🎉 *¡Cuenta Vinculada Exitosamente!*\n` +
          `━━━━━━━━━━━━━━━━━━\n` +
          `Hola *${userName}*, tu cuenta de FinanzApp ha sido conectada a este chat.\n\n` +
          `Ahora puedes registrar tus movimientos enviando la siguiente plantilla:\n\n` +
          `\`Tipo: Compra\n` +
          `Cuenta: Corriente Scotiabank\n` +
          `Monto: 14000\n` +
          `Categoria: Alimentación & Gastronomía\n` +
          `Subcategoria: Supermercado\n` +
          `Descripcion: Compras en el Jumbo\n` +
          `Fecha: Hoy\`\n\n` +
          `📋 *Comandos Rápidos:*\n` +
          `• /plantilla - Copiar plantilla en blanco\n` +
          `• /cuentas - Ver tus cuentas activas\n` +
          `• /categorias - Ver tus categorías disponibles\n` +
          `• /ayuda - Ver instrucciones completas`
        );
        return res.status(200).json({ ok: true });
      }

      // Si sólo envió /start sin token, verificar si ya está vinculado
      const { data: existingProfile } = await supabaseAdmin
        .from('telegram_profiles')
        .select('*')
        .eq('telegram_chat_id', chatId)
        .maybeSingle();

      if (existingProfile) {
        await sendTelegramMessage(
          chatId,
          `👋 *¡Hola de nuevo!*\n\n` +
          `Tu cuenta ya está vinculada a FinanzApp.\n\n` +
          `Puedes registrar un gasto enviando la plantilla o usar los comandos:\n` +
          `• /plantilla - Copiar plantilla para rellenar\n` +
          `• /cuentas - Ver tus cuentas activas\n` +
          `• /categorias - Ver tus categorías\n` +
          `• /ayuda - Ver ejemplos de uso`
        );
      } else {
        await sendTelegramMessage(
          chatId,
          `👋 *¡Bienvenido al Bot de FinanzApp!*\n\n` +
          `Para registrar tus gastos por Telegram, primero debes vincular este chat con tu cuenta:\n\n` +
          `1️⃣ Inicia sesión en *FinanzApp Web*.\n` +
          `2️⃣ Abre la sección *'Integración con Telegram'* en la barra superior.\n` +
          `3️⃣ Presiona *'Vincular Telegram'* para abrir este bot con tu enlace de acceso seguro.`
        );
      }
      return res.status(200).json({ ok: true });
    }

    // ------------------------------------------------------------
    // B. VERIFICAR QUE EL REMITENTE ESTÉ VINCULADO
    // ------------------------------------------------------------
    const { data: profile, error: profErr } = await supabaseAdmin
      .from('telegram_profiles')
      .select('*')
      .eq('telegram_chat_id', chatId)
      .maybeSingle();

    if (profErr || !profile || !profile.user_id) {
      await sendTelegramMessage(
        chatId,
        `⚠️ *Telegram No Vinculado*\n\n` +
        `Tu usuario de Telegram no está vinculado a ninguna cuenta en FinanzApp.\n\n` +
        `Para comenzar, ingresa a la aplicación web de FinanzApp y presiona *'Vincular Telegram'*.`
      );
      return res.status(200).json({ ok: true });
    }

    const userId = profile.user_id;

    // ------------------------------------------------------------
    // C. MANEJO DE COMANDOS RÁPIDOS
    // ------------------------------------------------------------

    // 1. /plantilla
    if (command === '/plantilla') {
      await sendTelegramMessage(
        chatId,
        `📋 *Plantilla de Registro de Movimiento*\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `Copia el siguiente mensaje, rellénalo y envíalo:\n\n` +
        `\`Tipo: Compra\n` +
        `Cuenta: \n` +
        `Monto: \n` +
        `Categoria: \n` +
        `Subcategoria: \n` +
        `Descripcion: \n` +
        `Fecha: Hoy\`\n\n` +
        `💡 _Usa /cuentas para ver los nombres exactos de tus cuentas y /categorias para tus categorías._`
      );
      return res.status(200).json({ ok: true });
    }

    // 2. /cuentas
    if (command === '/cuentas') {
      const { data: accounts, error: accErr } = await supabaseAdmin
        .from('accounts')
        .select('name, bank, type, closing_day, due_day')
        .eq('user_id', userId)
        .order('name');

      if (accErr || !accounts || accounts.length === 0) {
        await sendTelegramMessage(
          chatId,
          `💳 *No tienes cuentas activas registradas.*\n\n` +
          `Ingresa a FinanzApp Web y crea tus cuentas bancarias o tarjetas de crédito para poder utilizarlas aquí.`
        );
        return res.status(200).json({ ok: true });
      }

      const typeLabels: Record<string, string> = {
        credit_card: 'Tarjeta de Crédito',
        checking: 'Cuenta Corriente',
        sight: 'Cuenta Vista / RUT',
        savings: 'Cuenta de Ahorro',
      };

      const accountListText = accounts
        .map((a) => {
          const tLabel = typeLabels[a.type] || a.type;
          const cycleLabel = a.closing_day
            ? ` [Corte: día ${a.closing_day}${a.due_day ? `, Vence: día ${a.due_day}` : ''}]`
            : '';
          return `• *${a.name}* (${a.bank || 'Banco'}) - _${tLabel}_${cycleLabel}`;
        })
        .join('\n');

      await sendTelegramMessage(
        chatId,
        `💳 *Tus Cuentas Activas en FinanzApp:*\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `${accountListText}\n\n` +
        `💡 _Copia el nombre exacto de la cuenta en el campo 'Cuenta:' de la plantilla._`
      );
      return res.status(200).json({ ok: true });
    }

    // 3. /categorias
    if (command === '/categorias') {
      const { data: mappings, error: mapErr } = await supabaseAdmin
        .from('category_mappings')
        .select('name, subcategories')
        .eq('user_id', userId)
        .order('name');

      if (mapErr || !mappings || mappings.length === 0) {
        await sendTelegramMessage(
          chatId,
          `📁 *No se encontraron categorías configuradas.*\n\n` +
          `Puedes agregar categorías personalizadas desde el gestor de categorías en FinanzApp Web.`
        );
        return res.status(200).json({ ok: true });
      }

      const catListText = mappings
        .map((m) => {
          const subs = Array.isArray(m.subcategories) && m.subcategories.length > 0
            ? m.subcategories.join(', ')
            : 'General';
          return `• *${m.name}*:\n  ↳ ${subs}`;
        })
        .join('\n\n');

      await sendTelegramMessage(
        chatId,
        `📁 *Tus Categorías y Subcategorías:*\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `${catListText}\n\n` +
        `💡 _Usa estos nombres en 'Categoria:' y 'Subcategoria:' de tu plantilla._`
      );
      return res.status(200).json({ ok: true });
    }

    // 4. /ayuda
    if (command === '/ayuda') {
      await sendTelegramMessage(
        chatId,
        `ℹ️ *Guía de Uso del Bot de FinanzApp*\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `Puedes registrar movimientos de *2 formas*:\n\n` +
        `✨ *1. Modo Libre / Interactivo (Recomendado):*\n` +
        `Escríbeme con tus palabras y si falta algún dato (como la tarjeta o categoría) te lo preguntaré con botones:\n` +
        `• _"Quiero registrar una compra a la tc, motivo estacionamiento, por 10.000 pesos"_\n` +
        `• _"Gasté 15.000 en almuerzo con la Platinium"_\n` +
        `• _"Uber 8 lucas ayer"_\n\n` +
        `📋 *2. Plantilla Estructurada:*\n` +
        `Usa /plantilla para copiar el formato clásico (\`Tipo / Cuenta / Monto / Categoria / Subcategoria / Descripcion / Fecha\`).\n\n` +
        `🤖 *Comandos Útiles:*\n` +
        `/plantilla - Copiar plantilla en blanco\n` +
        `/cuentas - Listar tus cuentas activas\n` +
        `/categorias - Listar categorías y subcategorías\n` +
        `/ayuda - Ver esta explicación`
      );
      return res.status(200).json({ ok: true });
    }

    // ------------------------------------------------------------
    // D. PARSEO DETERMINÍSTICO DE LA PLANTILLA ESTRUCTURADA + MODO LIBRE INTERACTIVO
    // ------------------------------------------------------------
    const parsed = parseTemplateLines(rawText);

    // Si NO es plantilla estructurada (Clave: Valor), intentar interpretación interactiva en lenguaje natural (Issue #78)
    if (!parsed.cuenta && !parsed.monto) {
      const [{ data: userAccounts }, { data: userCategories }, { data: userRules }] = await Promise.all([
        supabaseAdmin.from('accounts').select('*').eq('user_id', userId).order('name'),
        supabaseAdmin.from('category_mappings').select('*').eq('user_id', userId).order('name'),
        supabaseAdmin.from('auto_rules').select('*').eq('user_id', userId),
      ]);

      const accountsList = userAccounts || [];
      if (accountsList.length === 0) {
        await sendTelegramMessage(
          chatId,
          `❌ *No tienes cuentas activas registradas en FinanzApp.*\n\n` +
          `Ingresa a FinanzApp Web y crea una cuenta o tarjeta antes de registrar movimientos.`
        );
        return res.status(200).json({ ok: true });
      }

      const nl = parseNaturalLanguageMessage(rawText, accountsList);

      // Si tampoco encontramos un monto válido, orientar al usuario con ejemplos
      if (!nl.amount || nl.amount <= 0) {
        await sendTelegramMessage(
          chatId,
          `❓ *No pude detectar el monto del movimiento*\n\n` +
          `Puedes escribirme de forma natural incluyendo el monto, por ejemplo:\n` +
          `• _"Quiero registrar una compra a la tc, motivo estacionamiento, por 10.000 pesos"_\n` +
          `• _"Almuerzo 12.500 con la Platinium"_\n\n` +
          `O usa /plantilla para el formato clásico y /ayuda para más ejemplos.`
        );
        return res.status(200).json({ ok: true });
      }

      const inferredCat = inferCategoryFromNaturalText(
        nl.description,
        rawText,
        userCategories || [],
        userRules || []
      );

      // Si el usuario indicó un tipo (ej. "tc") y solo tiene 1 cuenta de ese tipo, seleccionarla automáticamente
      let resolvedAccount = nl.matchedAccount;
      if (!resolvedAccount && nl.accountTypeFilter === 'credit_card') {
        const tcs = accountsList.filter((a) => a.type === 'credit_card');
        if (tcs.length === 1) resolvedAccount = tcs[0];
      } else if (!resolvedAccount && nl.accountTypeFilter === 'debit') {
        const debits = accountsList.filter((a) => a.type !== 'credit_card');
        if (debits.length === 1) resolvedAccount = debits[0];
      }

      const draft: InteractiveDraft = {
        txType: nl.txType,
        amount: nl.amount,
        description: nl.description,
        category: inferredCat.category,
        subcategory: inferredCat.subcategory,
        categoryConfident: inferredCat.confident,
        date: nl.date,
        accountId: resolvedAccount?.id,
        accountName: resolvedAccount?.name,
      };

      // Paso 1: Si falta la cuenta/tarjeta, preguntar con botones filtrados (ej. Infinit / Platinium / Tenpo)
      if (!resolvedAccount) {
        const { keyboard, prompt } = buildAccountKeyboard(accountsList, nl.accountTypeFilter);
        await sendTelegramMessage(chatId, formatDraftMessage(draft, prompt), 'Markdown', keyboard);
        return res.status(200).json({ ok: true, interactive: true, step: 'select_account' });
      }

      // Paso 2: Si ya hay cuenta pero la categoría no se pudo inferir con certeza, preguntar con botones
      if (!draft.categoryConfident && (userCategories || []).length > 0) {
        const keyboard = buildCategoryKeyboard(userCategories || [], true);
        await sendTelegramMessage(
          chatId,
          formatDraftMessage(draft, '👇 *¿Qué categoría corresponde?*'),
          'Markdown',
          keyboard
        );
        return res.status(200).json({ ok: true, interactive: true, step: 'select_category' });
      }

      // Paso 3: Cuenta y categoría detectadas → confirmación en 1 toque (con opción de cambiar)
      await sendTelegramMessage(
        chatId,
        formatDraftMessage(draft, '👇 *¿Confirmas guardar este movimiento?*'),
        'Markdown',
        buildConfirmKeyboard()
      );
      return res.status(200).json({ ok: true, interactive: true, step: 'confirm' });
    }

    // VALIDACIÓN 1: Cuenta
    if (!parsed.cuenta) {
      await sendTelegramMessage(
        chatId,
        `❌ *Falta el campo 'Cuenta'* en la plantilla.\n\n` +
        `Por favor especifica en qué cuenta o tarjeta se realizó el movimiento. Usa /cuentas para ver tus cuentas activas.`
      );
      return res.status(200).json({ ok: true });
    }

    // Consultar cuentas activas del usuario
    const { data: userAccounts } = await supabaseAdmin
      .from('accounts')
      .select('*')
      .eq('user_id', userId);

    if (!userAccounts || userAccounts.length === 0) {
      await sendTelegramMessage(
        chatId,
        `❌ *No tienes cuentas activas registradas en FinanzApp.*\n\n` +
        `Por favor ingresa a la aplicación web y crea una cuenta antes de registrar movimientos.`
      );
      return res.status(200).json({ ok: true });
    }

    const matchedAccount = findUserAccount(userAccounts, parsed.cuenta);
    if (!matchedAccount) {
      await sendTelegramMessage(
        chatId,
        `❌ La cuenta '${parsed.cuenta}' no fue encontrada en tus cuentas activas. Usa /cuentas para verlas.`
      );
      return res.status(200).json({ ok: true });
    }

    // VALIDACIÓN 2: Monto
    if (!parsed.monto) {
      await sendTelegramMessage(
        chatId,
        `❌ *Falta el campo 'Monto'* en la plantilla.\n\n` +
        `El monto debe ser un número válido mayor a 0 (ej: 14000 o 14.000).`
      );
      return res.status(200).json({ ok: true });
    }

    const parsedAmount = parseAmount(parsed.monto);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      await sendTelegramMessage(
        chatId,
        `❌ El monto debe ser un número válido mayor a 0 (ej: 14000 o 14.000).`
      );
      return res.status(200).json({ ok: true });
    }

    // VALIDACIÓN 3: Fecha
    const parsedDate = parseUserDate(parsed.fecha);
    if (!parsedDate) {
      await sendTelegramMessage(
        chatId,
        `❌ La fecha ingresada no es válida. Usa formato YYYY-MM-DD o 'Hoy'.`
      );
      return res.status(200).json({ ok: true });
    }

    // Categoría & Subcategoría
    const { data: userCategories } = await supabaseAdmin
      .from('category_mappings')
      .select('*')
      .eq('user_id', userId);

    const { category, subcategory } = resolveCategories(
      userCategories || [],
      parsed.categoria,
      parsed.subcategoria
    );

    // Tipo de transacción
    const txType = mapTransactionType(parsed.tipo);

    // Descripción / Detalle
    const description = parsed.descripcion?.trim() || subcategory || 'Movimiento Telegram';

    // ------------------------------------------------------------
    // E. INSERCIÓN EN LA BASE DE DATOS (TABLA TRANSACTIONS)
    // ------------------------------------------------------------
    const newTransactionId = crypto.randomUUID();
    const period = calculateTransactionPeriod(parsedDate, matchedAccount.closing_day);

    const insertPayload = {
      id: newTransactionId,
      user_id: userId,
      account_id: matchedAccount.id,
      date: parsedDate,
      period: period,
      description: description,
      raw_description: description,
      amount: parsedAmount,
      transaction_type: txType,
      category: category,
      subcategory: subcategory,
      allocations: [],
    };

    const { error: insertErr } = await supabaseAdmin
      .from('transactions')
      .insert(insertPayload);

    if (insertErr) {
      console.error('Error insertando transacción en Supabase:', insertErr);
      await sendTelegramMessage(
        chatId,
        `❌ Ocurrió un error al guardar el movimiento en la base de datos. Por favor intenta nuevamente.`
      );
      return res.status(200).json({ ok: true });
    }

    // ------------------------------------------------------------
    // F. RESPUESTA DE ÉXITO AL USUARIO EN TELEGRAM
    // ------------------------------------------------------------
    const [y, m, d] = parsedDate.split('-');
    const formattedDate = `${d}/${m}/${y}`;
    const formattedAmount = '$' + new Intl.NumberFormat('es-CL').format(parsedAmount);

    const successMessage =
      `✅ *Movimiento Registrado Exitosamente*\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `💵 *Monto:* ${formattedAmount}\n` +
      `💳 *Cuenta:* ${matchedAccount.name}\n` +
      `📁 *Categoría:* ${category} ➔ ${subcategory}\n` +
      `📝 *Detalle:* ${description}\n` +
      `📅 *Fecha:* ${formattedDate}`;

    await sendTelegramMessage(chatId, successMessage);
    return res.status(200).json({ ok: true, transactionId: newTransactionId });

  } catch (err: any) {
    console.error('Error no controlado en telegram-webhook:', err);
    // Siempre responder 200 a Telegram para evitar bucles de reintentos
    return res.status(200).json({ ok: false, error: err?.message || 'Error interno' });
  }
}
