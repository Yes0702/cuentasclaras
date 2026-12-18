import { useEffect, useState } from 'react';
import { Cpu, Download, MonitorPlay, Zap, Loader2, AlertCircle } from 'lucide-react';
import { useEngine, useStore, setActivePreset } from '../store';
import { engine } from '../core/ffmpegEngine';
import { isIOS, supportsSharedArrayBuffer } from '../core/device';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function Header() {
  const eng = useEngine();
  const presets = useStore((s) => s.presets);
  const activeId = useStore((s) => s.activePresetId);
  const [installEvt, setInstallEvt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosHint, setShowIosHint] = useState(false);
  const standalone = typeof window !== 'undefined' && (window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallEvt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const engineChip = eng.loading ? (
    <span className="chip text-cyan-300">
      <Loader2 className="h-3 w-3 animate-spin" /> Cargando motor…
    </span>
  ) : eng.error ? (
    <span className="chip border-bad/40 text-red-300" title={eng.error}>
      <AlertCircle className="h-3 w-3" /> Motor con error
    </span>
  ) : eng.loaded ? (
    <span className="chip text-emerald-300" title={eng.multiThread ? 'FFmpeg WASM multihilo (SharedArrayBuffer)' : 'FFmpeg WASM en un solo hilo'}>
      {eng.multiThread ? <Zap className="h-3 w-3" /> : <Cpu className="h-3 w-3" />}
      {eng.multiThread ? 'Multihilo' : 'Un hilo'}
      {eng.busy && <Loader2 className="h-3 w-3 animate-spin" />}
    </span>
  ) : (
    <button
      type="button"
      className="chip hover:border-accent/50"
      onClick={() => engine.load().catch(() => undefined)}
      title={`Descarga el motor de video (~32 MB, una sola vez). ${supportsSharedArrayBuffer() ? 'Multihilo disponible.' : 'Se usará un solo hilo.'}`}
    >
      <Cpu className="h-3 w-3" /> Precargar motor
    </button>
  );

  return (
    <header className="pt-safe sticky top-0 z-30 border-b border-white/[0.06] bg-ink-950/80 backdrop-blur-xl">
      <div className="mx-auto flex max-w-[1600px] items-center gap-3 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-accent/30 to-ok/20 ring-1 ring-accent/40">
            <MonitorPlay className="h-5 w-5 text-accent" />
          </div>
          <div className="leading-tight">
            <h1 className="text-[15px] font-bold tracking-tight text-white">
              BroadcastQC <span className="text-accent">Studio</span>
            </h1>
            <p className="hidden text-[10px] uppercase tracking-[0.2em] text-slate-500 sm:block">Control de calidad · 100% local</p>
          </div>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <label className="hidden items-center gap-2 md:flex">
            <span className="text-[11px] uppercase tracking-wider text-slate-500">Destino</span>
            <select className="input !w-56 !py-1.5" value={activeId} onChange={(e) => setActivePreset(e.target.value)}>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          {engineChip}
          {!standalone && installEvt && (
            <button
              type="button"
              className="btn-ghost !px-2.5 !py-1.5 text-xs"
              onClick={async () => {
                await installEvt.prompt();
                setInstallEvt(null);
              }}
            >
              <Download className="h-3.5 w-3.5" /> Instalar
            </button>
          )}
          {!standalone && !installEvt && isIOS() && (
            <button type="button" className="btn-ghost !px-2.5 !py-1.5 text-xs" onClick={() => setShowIosHint((v) => !v)}>
              <Download className="h-3.5 w-3.5" /> Instalar
            </button>
          )}
        </div>
      </div>
      <div className="px-4 pb-2 md:hidden">
        <select className="input !py-1.5" value={activeId} onChange={(e) => setActivePreset(e.target.value)} aria-label="Destino">
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              Destino: {p.name}
            </option>
          ))}
        </select>
      </div>
      {showIosHint && (
        <div className="border-t border-white/5 bg-ink-900/90 px-4 py-2 text-xs text-slate-300">
          En iPhone/iPad: toca <strong>Compartir</strong> en Safari y luego <strong>“Agregar a pantalla de inicio”</strong>.
        </div>
      )}
    </header>
  );
}
