import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { toastService, type ToastTone } from '../ToastService';
import { useToasts } from '../useDesignSystem';

const META: Record<ToastTone, { Icon: typeof Info; accent: string; border: string; text: string }> = {
  success: { Icon: CheckCircle2, accent: '#34d399', border: 'border-emerald-500/40', text: 'text-emerald-300' },
  error: { Icon: XCircle, accent: '#f87171', border: 'border-rose-500/45', text: 'text-rose-300' },
  warn: { Icon: AlertTriangle, accent: '#fbbf24', border: 'border-amber-500/40', text: 'text-amber-300' },
  info: { Icon: Info, accent: '#22d3ee', border: 'border-cyan-500/35', text: 'text-cyan-300' },
};

export function ToastStack() {
  const items = useToasts();
  if (!items.length) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-9 right-4 z-[70] flex flex-col gap-2 w-[360px] max-w-[calc(100vw-32px)] pointer-events-none"
    >
      {items.map(t => {
        const m = META[t.tone];
        const Icon = m.Icon;
        return (
          <div
            key={`${t.id}-${t.count}`}
            className={`kjl-toast kjl-glass-strong pointer-events-auto relative overflow-hidden rounded-xl border ${m.border} px-3.5 py-2.5 flex items-start gap-2.5`}
          >
            <Icon size={15} className={`${m.text} shrink-0 mt-0.5`} />
            <div className="flex-1 min-w-0 text-[11.5px] font-medium text-slate-100 leading-snug break-words">
              {t.message}
              {t.count > 1 && (
                <span className="ml-1.5 inline-block text-[9.5px] font-mono font-black px-1.5 py-0.5 rounded-full bg-slate-800 text-slate-300">
                  ×{t.count}
                </span>
              )}
            </div>
            <button
              onClick={() => toastService.dismiss(t.id)}
              className="p-0.5 rounded text-slate-500 hover:text-slate-100 hover:bg-slate-800/60 shrink-0 cursor-pointer"
              aria-label="Fermer la notification"
            >
              <X size={13} />
            </button>
            <span
              className="kjl-toast-bar absolute left-0 bottom-0 h-[2px] w-full origin-left"
              style={{ background: m.accent, animationDuration: `${t.durationMs}ms` }}
            />
          </div>
        );
      })}
    </div>
  );
}
