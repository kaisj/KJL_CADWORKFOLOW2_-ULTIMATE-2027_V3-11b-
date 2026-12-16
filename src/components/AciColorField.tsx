import { useState } from 'react';
import { ACI_HEX, aciLabel, aciToHex, isAciInherited } from '../utils/cadColors';

interface Props {
  value: number;
  onChange: (n: number) => void;
}

const MAIN_ROWS = Array.from({ length: 24 }, (_, h) => Array.from({ length: 10 }, (_, o) => (h + 1) * 10 + o));

/** Sélecteur de couleur AutoCAD (ACI 1-255 + ByLayer/ByBlock) avec saisie directe. */
export function AciColorField({ value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const v = Number.isFinite(value) ? Math.round(value) : 256;
  const swatch = (n: number, size = 13) => (
    <button
      key={n}
      title={aciLabel(n)}
      onClick={() => { onChange(n); setOpen(false); }}
      style={{ background: ACI_HEX[n], width: size, height: size }}
      className={`rounded-[2px] border ${n === v ? 'border-white ring-1 ring-cyan-300' : 'border-black/40 hover:border-white/70'}`}
    />
  );
  return (
    <div className="relative">
      <div className="flex items-center gap-1.5">
        <button
          onClick={() => setOpen(o => !o)}
          className="flex items-center gap-1.5 flex-1 min-w-0 bg-[#08101e] border border-slate-700/70 rounded px-1.5 py-1 text-[11px] text-slate-200 hover:border-cyan-500/50"
        >
          <span className="w-4 h-4 rounded-sm border border-black/50 shrink-0" style={{ background: aciToHex(v) }} />
          <span className="font-mono truncate">{aciLabel(v)}</span>
        </button>
        <input
          type="number"
          min={0}
          max={256}
          value={v}
          onChange={e => onChange(Math.max(0, Math.min(256, Math.round(Number(e.target.value) || 0))))}
          className="w-14 bg-[#08101e] border border-slate-700/70 rounded px-1.5 py-1 text-[11px] font-mono text-slate-200 outline-none focus:border-cyan-500/60"
        />
      </div>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full mt-1 z-50 w-[188px] rounded-lg border border-slate-600 bg-[#0b1220] p-2 shadow-2xl shadow-black/60">
            <div className="flex gap-1 mb-1.5">
              <button onClick={() => { onChange(256); setOpen(false); }} className={`flex-1 text-[10px] font-bold py-1 rounded border ${v === 256 ? 'bg-cyan-500/25 border-cyan-400/60 text-cyan-100' : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'}`}>ByLayer</button>
              <button onClick={() => { onChange(0); setOpen(false); }} className={`flex-1 text-[10px] font-bold py-1 rounded border ${v === 0 ? 'bg-cyan-500/25 border-cyan-400/60 text-cyan-100' : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'}`}>ByBlock</button>
            </div>
            <div className="flex gap-[2px] mb-1.5">{[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => swatch(n, 17))}</div>
            <div className="space-y-[2px]">
              {MAIN_ROWS.map((row, i) => <div key={i} className="flex gap-[2px]">{row.map(n => swatch(n, 17))}</div>)}
            </div>
            <div className="flex gap-[2px] mt-1.5">{[250, 251, 252, 253, 254, 255].map(n => swatch(n, 17))}</div>
            <div className="mt-1.5 text-[9.5px] font-mono text-slate-400">
              {isAciInherited(v) ? (v === 256 ? 'Couleur du calque' : 'Couleur du bloc') : `${aciLabel(v)} · ${aciToHex(v)}`}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
