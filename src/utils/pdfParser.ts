import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { AccountType, AutoCategoryRule, CategoryMapping, Transaction } from '../types';
import { DEFAULT_CATEGORY_MAPPINGS } from './categorizer';
import { normalizePeriod, parseRawText } from './parser';

// Configure same-origin bundled PDF.js worker (CSP-compliant, 100% local in browser)
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export class PDFPasswordRequiredError extends Error {
  public readonly reason: 'need_password' | 'incorrect_password';

  constructor(reason: 'need_password' | 'incorrect_password') {
    super(
      reason === 'incorrect_password'
        ? 'Contraseña incorrecta. Intenta nuevamente (generalmente es tu RUT sin puntos ni guión, o los primeros dígitos).'
        : 'Este PDF está protegido con contraseña.'
    );
    this.name = 'PDFPasswordRequiredError';
    this.reason = reason;
  }
}

export class PDFEmptyTextError extends Error {
  constructor() {
    super(
      'No se detectó texto seleccionable en este PDF. Es posible que sea una imagen escaneada; intenta descargar la cartola digital o Excel desde tu banco.'
    );
    this.name = 'PDFEmptyTextError';
  }
}

interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
}

/**
 * Reconstructs visual table rows from PDF.js text items using (x, y) coordinates.
 * Groups fragments sharing the same vertical position (±3px) and sorts left-to-right.
 */
function reconstructPageLines(items: any[]): string[] {
  const positioned: PositionedTextItem[] = [];

  for (const item of items) {
    if (!item || typeof item.str !== 'string') continue;
    const text = item.str.trim();
    if (!text) continue;
    const transform = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
    positioned.push({
      str: text,
      x: Number(transform[4]) || 0,
      y: Number(transform[5]) || 0,
    });
  }

  if (positioned.length === 0) return [];

  // Sort top-to-bottom (higher y first in PDF coordinate space)
  positioned.sort((a, b) => b.y - a.y || a.x - b.x);

  const rowGroups: { y: number; items: PositionedTextItem[] }[] = [];
  const Y_TOLERANCE = 3.2;

  for (const item of positioned) {
    const existingRow = rowGroups.find((row) => Math.abs(row.y - item.y) <= Y_TOLERANCE);
    if (existingRow) {
      existingRow.items.push(item);
    } else {
      rowGroups.push({ y: item.y, items: [item] });
    }
  }

  return rowGroups
    .map((row) => {
      row.items.sort((a, b) => a.x - b.x);
      return row.items.map((i) => i.str).join(' ').replace(/\s+/g, ' ').trim();
    })
    .filter((line) => line.length > 0);
}

/**
 * Detects statement reference year and YYYY-MM period from PDF header lines.
 */
function detectStatementContext(lines: string[]): { year: number; month: number | null; period?: string } {
  const currentYear = new Date().getFullYear();

  for (const line of lines.slice(0, 60)) {
    // Explicit period label like "PERIODO 2026-11", "ESTADO DE CUENTA NOVIEMBRE 2026"
    const periodLabel = line.match(
      /(?:estado\s+de\s+cuenta|per[ií]odo|facturaci[oó]n|cartola|ciclo)[^\n]{0,30}((?:20\d{2}[\/-]\d{1,2})|(?:\d{1,2}[\/-]20\d{2})|(?:(?:ene|feb|mar|abr|may|jun|jul|ago|sep|sept|oct|nov|dic)[a-z]*\s+(?:de\s+)?20\d{2}))/i
    );
    if (periodLabel) {
      const norm = normalizePeriod(periodLabel[1]);
      if (norm) {
        const [y, m] = norm.split('-').map((n) => parseInt(n, 10));
        return { year: y, month: m, period: norm };
      }
    }

    // Explicit full date in header (e.g. "Fecha Facturación: 24/11/2026")
    const headerDate = line.match(
      /(?:facturaci[oó]n|emisi[oó]n|corte|vencimiento|hasta)[^\d]{0,20}(\d{1,2})[\/-](\d{1,2})[\/-](20\d{2})/i
    );
    if (headerDate) {
      const m = parseInt(headerDate[2], 10);
      const y = parseInt(headerDate[3], 10);
      return { year: y, month: m, period: `${y}-${String(m).padStart(2, '0')}` };
    }
  }

  // Fallback: first plausible 202x year mentioned in header
  for (const line of lines.slice(0, 40)) {
    const yearMatch = line.match(/\b(202\d)\b/);
    if (yearMatch) {
      return { year: parseInt(yearMatch[1], 10), month: null };
    }
  }

  return { year: currentYear, month: null };
}

const NOISE_LINE_PATTERNS = [
  /^\s*total\b/i,
  /\bsubtotal\b/i,
  /\bsaldo\s+(anterior|final|inicial|contable|disponible|insoluto)\b/i,
  /\bmonto\s+(m[ií]nimo|total|facturado|a\s+pagar)\b/i,
  /\bpago\s+m[ií]nimo\b/i,
  /\bcupo\s+(total|disponible|utilizado)\b/i,
  /\btasa\s+de\s+inter[eé]s\b/i,
  /\bcae\b/i,
  /\bfecha\s+de\s+(vencimiento|facturaci[oó]n|corte)\b/i,
  /\bp[aá]gina\s+\d+\s+de\s+\d+/i,
];

/**
 * Bank-aware normalization of reconstructed PDF lines so they parse cleanly through parseRawText.
 */
function normalizePdfLinesForBank(
  rawLines: string[],
  accountType: AccountType,
  bankName?: string
): string {
  const ctx = detectStatementContext(rawLines);
  const fullHeaderSample = rawLines.slice(0, 40).join(' ').toLowerCase();
  const normalizedBank = `${bankName || ''} ${fullHeaderSample}`.toLowerCase();

  const isCheckingLike = accountType !== 'credit_card';
  const isSantanderOrChileOrScotia =
    normalizedBank.includes('santander') ||
    normalizedBank.includes('chile') ||
    normalizedBank.includes('scotia') ||
    normalizedBank.includes('falabella') ||
    normalizedBank.includes('cmr') ||
    normalizedBank.includes('bci') ||
    normalizedBank.includes('estado') ||
    normalizedBank.includes('itau') ||
    normalizedBank.includes('itaú');

  const cleanedLines: string[] = [];

  if (ctx.period) {
    cleanedLines.push(`PERIODO ${ctx.period}`);
  }

  for (let line of rawLines) {
    if (line.length < 8) continue;
    if (NOISE_LINE_PATTERNS.some((re) => re.test(line))) continue;

    // Skip pure USD international section lines (e.g. "US$ 12,50" or "USD 19.99")
    if (/\b(?:us\$|usd)\s*[\d.,]+\s*$/i.test(line)) continue;

    // Some Chilean banks put a leading city/reference code before the date, or put date as DD/MM (without year)
    // Case A: Line starts with DD/MM or DD-MM followed by space (missing year)
    const shortDateMatch = line.match(/^(\d{1,2})[\/-](\d{1,2})(?=\s+)/);
    if (shortDateMatch && !/^\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}/.test(line)) {
      const dd = shortDateMatch[1].padStart(2, '0');
      const mmNum = parseInt(shortDateMatch[2], 10);
      if (mmNum >= 1 && mmNum <= 12) {
        // Handle December transactions appearing in a January statement
        let rowYear = ctx.year;
        if (ctx.month === 1 && mmNum === 12) {
          rowYear = ctx.year - 1;
        }
        line = `${dd}/${String(mmNum).padStart(2, '0')}/${rowYear}${line.slice(shortDateMatch[0].length)}`;
      }
    }

    // Case B: Leading location/reference token before a date (e.g. "SANTIAGO 15/11/2026 COMERCIO $10.000")
    if (!/^\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}/.test(line)) {
      const embeddedDate = line.match(/^([A-Za-zÁÉÍÓÚÑ\s]{3,20})\s+(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4})\s+(.+)$/);
      if (embeddedDate) {
        line = `${embeddedDate[2]} ${embeddedDate[3]}`;
      }
    }

    // Case C: Checking/sight statements often end with "<Cargo/Abono> <Saldo>" (two currency numbers at end).
    // Strip the trailing running balance so parseRawText extracts the transaction amount instead of the account balance!
    if (isCheckingLike || isSantanderOrChileOrScotia) {
      const trailingTwoAmounts = line.match(
        /^(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}\s+.+?)\s+([-+]?\$?\s*\d{1,3}(?:\.\d{3})+|\$?\s*[-+]?\d{4,})\s+([-+]?\$?\s*\d{1,3}(?:\.\d{3})+|\$?\s*[-+]?\d{4,})$/
      );
      if (trailingTwoAmounts && isCheckingLike) {
        line = `${trailingTwoAmounts[1]} ${trailingTwoAmounts[2]}`;
      }
    }

    cleanedLines.push(line);
  }

  return cleanedLines.join('\n');
}

/**
 * Parses a bank statement PDF entirely client-side in the browser.
 * Supports password-protected Chilean bank PDFs (e.g. RUT password) and multi-page statements.
 */
export async function parsePDFFile(
  file: File,
  accountId: string,
  accountType: AccountType,
  bankName?: string,
  categoryMappings: CategoryMapping[] = DEFAULT_CATEGORY_MAPPINGS,
  autoRules: AutoCategoryRule[] = [],
  password?: string
): Promise<Transaction[]> {
  const arrayBuffer = await file.arrayBuffer();

  let pdfDoc: any;
  try {
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(arrayBuffer),
      ...(password ? { password } : {}),
    });
    pdfDoc = await loadingTask.promise;
  } catch (err: any) {
    if (err?.name === 'PasswordException') {
      // pdfjsLib.PasswordResponses: NEED_PASSWORD = 1, INCORRECT_PASSWORD = 2
      if (err.code === 2) {
        throw new PDFPasswordRequiredError('incorrect_password');
      }
      throw new PDFPasswordRequiredError('need_password');
    }
    throw err;
  }

  const allLines: string[] = [];
  for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const textContent = await page.getTextContent();
    const pageLines = reconstructPageLines(textContent.items || []);
    allLines.push(...pageLines);
  }

  const totalChars = allLines.reduce((sum, l) => sum + l.length, 0);
  if (totalChars < 20) {
    throw new PDFEmptyTextError();
  }

  const normalizedText = normalizePdfLinesForBank(allLines, accountType, bankName);
  return parseRawText(normalizedText, accountId, accountType, categoryMappings, autoRules);
}
