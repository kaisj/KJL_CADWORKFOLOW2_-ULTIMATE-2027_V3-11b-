import { useEffect, useRef } from 'react';
import { AlertTriangle, Info, ShieldAlert, X } from 'lucide-react';
import { dialogService } from '../DialogService';
import { useActiveDialog } from '../useDesignSystem';

export function ConfirmModal() {
  const dialog = useActiveDialog();
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!dialog) return;
    const t = window.setTimeout(() => confirmRef.current?.focus(), 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); dialogService.settle(false); }
      else if (e.key === 'Enter') { e.preventDefault(); dialogService.settle(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.clearTimeout(t); window.removeEventListener('keydown', onKey); };
  }, [dialog]);

  if (!dialog) return null;

  const isDanger = dialog.tone === 'danger';
  const isInfo = dialog.tone === 'info';
  const Icon = isDanger ? ShieldAlert : isInfo ? Info : AlertTriangle;
  const iconCls = isDanger
    ? 'bg-rose-500/18 border-rose-500/40 text-rose-300'
    : isInfo
      ? 'bg-cyan-500/18 border-cyan-500/40 text-cyan-300'
      : 'bg-amber-500/18 border-amber-500/40 text-amber-300';
  const btnCls = isDanger ? 'kjl-btn-danger' : isInfo ? 'kjl-btn-primary' : 'kjl-btn-warn';

  return (
    <div
      className="kjl-backdrop fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm select-none"
      onClick={() => dialogService.settle(false)}
      role="dialog"
      aria-modal="true"
      aria-labelledby="kjl-dlg-title"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="kjl-modal-panel kjl-glass-strong w-full max-w-[440px] rounded-2xl border border-slate-700/80 overflow-hidden"
      >
        <div className="p-5 flex items-start gap-3.5">
          <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${iconCls}`}>
            <Icon size={20} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <h2 id="kjl-dlg-title" className="text-[14px] font-extrabold text-slate-50 leading-snug">
                {dialog.title}
              </h2>
              <button onClick={() => dialogService.settle(false)} className="kjl-btn-icon -mt-1 -mr-1" aria-label="Fermer">
                <X size={15} />
              </button>
            </div>
            <p className="mt-1.5 text-[12px] text-slate-300 leading-relaxed whitespace-pre-line">
              {dialog.message}
            </p>
            {dialog.detail && (
              <div className="mt-2.5 rounded-lg bg-[#08101e] border border-slate-800 px-2.5 py-2 font-mono text-[10.5px] text-slate-400 break-words">
                {dialog.detail}
              </div>
            )}
          </div>
        </div>
        <div className="px-5 py-3 bg-[#08101e]/70 border-t border-slate-800 flex items-center justify-end gap-2">
          <button onClick={() => dialogService.settle(false)} className="kjl-btn kjl-btn-ghost">
            {dialog.cancelLabel}
          </button>
          <button ref={confirmRef} onClick={() => dialogService.settle(true)} className={`kjl-btn ${btnCls}`}>
            {dialog.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
