import React from 'react';
import { Sparkles, Megaphone, Gift, X, Check } from 'lucide-react';
import { AppAnnouncement } from '../types';

interface AnnouncementsModalProps {
  announcements: AppAnnouncement[];
  onDismiss: (announcementId: string) => void;
}

function renderFormattedLine(line: string, key: number) {
  if (!line.trim()) {
    return <div key={key} className="h-2" />;
  }

  // Safely render *bold* segments without dangerouslySetInnerHTML
  const parts = line.split(/(\*[^*]+\*)/g);
  return (
    <p key={key} className="text-xs sm:text-sm text-[#D8D0E5] leading-relaxed">
      {parts.map((part, idx) => {
        if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
          return (
            <strong key={idx} className="text-white font-semibold">
              {part.slice(1, -1)}
            </strong>
          );
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </p>
  );
}

export const AnnouncementsModal: React.FC<AnnouncementsModalProps> = ({
  announcements,
  onDismiss
}) => {
  if (!announcements || announcements.length === 0) return null;

  const current = announcements[0];
  const remaining = announcements.length;

  const badgeConfig =
    current.type === 'seasonal'
      ? {
          label: 'Especial',
          icon: Gift,
          accent: 'text-[#FFE04A] bg-[#FFE04A]/15 border-[#FFE04A]/35',
          border: 'border-[#FFE04A]/40'
        }
      : current.type === 'notice'
      ? {
          label: 'Aviso',
          icon: Megaphone,
          accent: 'text-sky-300 bg-sky-500/15 border-sky-500/35',
          border: 'border-sky-500/40'
        }
      : {
          label: 'Novedades',
          icon: Sparkles,
          accent: 'text-[#00FFCC] bg-[#00FFCC]/15 border-[#00FFCC]/35',
          border: 'border-[#00FFCC]/40'
        };

  const BadgeIcon = badgeConfig.icon;
  const lines = current.message.split(/\r?\n/);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-[#0A0A12]/80 backdrop-blur-md animate-in fade-in duration-150 font-sans"
      onClick={() => onDismiss(current.id)}
    >
      <div
        className={`bg-[#141422] text-[#E8E0F0] rounded-2xl shadow-2xl max-w-lg w-full border ${badgeConfig.border} overflow-hidden flex flex-col max-h-[85vh]`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-[#302840] bg-[#11111B] flex items-start justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded-full border ${badgeConfig.accent}`}
              >
                <BadgeIcon className="w-3 h-3" />
                <span>{badgeConfig.label}</span>
              </span>
              {remaining > 1 && (
                <span className="text-[10px] font-mono text-[#A098B0]">
                  1 de {remaining}
                </span>
              )}
            </div>
            <h3 className="font-headline font-black text-base sm:text-lg text-white leading-snug">
              {current.title}
            </h3>
          </div>

          <button
            type="button"
            onClick={() => onDismiss(current.id)}
            className="text-[#A098B0] hover:text-white p-1.5 rounded-xl hover:bg-[#1C1C2E] transition shrink-0"
            aria-label="Cerrar comunicado"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-1.5 scrollbar-thin scrollbar-thumb-slate-800">
          {lines.map((line, idx) => renderFormattedLine(line, idx))}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-[#302840] bg-[#0E0E18] flex items-center justify-end">
          <button
            type="button"
            onClick={() => onDismiss(current.id)}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#00FFCC] hover:bg-[#00e6b8] text-[#0A0A12] font-headline font-black text-xs sm:text-sm transition shadow-lg shadow-[#00FFCC]/20 active:scale-95"
          >
            <Check className="w-4 h-4 stroke-[3]" />
            <span>{remaining > 1 ? 'Entendido · Siguiente' : '¡Entendido!'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
