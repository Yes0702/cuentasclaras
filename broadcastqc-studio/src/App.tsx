import type { ReactNode } from 'react';
import { Images, ScanSearch, SlidersHorizontal, Wand2 } from 'lucide-react';
import { setTab, useStore, type Tab } from './store';
import { Header } from './components/Header';
import { QCView } from './components/QCView';
import { ConvertView } from './components/ConvertView';
import { ImageBatchView } from './components/ImageBatchView';
import { PresetsView } from './components/PresetsView';
import { Toasts } from './components/Toasts';

const TABS: { id: Tab; label: string; short: string; icon: ReactNode }[] = [
  { id: 'qc', label: 'Control de calidad', short: 'QC', icon: <ScanSearch className="h-5 w-5" /> },
  { id: 'convert', label: 'Convertir video', short: 'Convertir', icon: <Wand2 className="h-5 w-5" /> },
  { id: 'images', label: 'Imágenes en lote', short: 'Imágenes', icon: <Images className="h-5 w-5" /> },
  { id: 'presets', label: 'Presets y criterios', short: 'Presets', icon: <SlidersHorizontal className="h-5 w-5" /> },
];

export default function App() {
  const tab = useStore((s) => s.tab);
  const pendingVideos = useStore((s) => s.items.length);

  return (
    <div className="flex min-h-full flex-col">
      <Header />

      <nav className="sticky top-[61px] z-20 hidden border-b border-white/[0.06] bg-ink-950/70 backdrop-blur-xl lg:block">
        <div className="mx-auto flex max-w-[1600px] gap-1 px-4">
          {TABS.map((t) => (
            <button
              type="button"
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`relative flex items-center gap-2 px-4 py-3 text-sm font-medium transition ${tab === t.id ? 'text-cyan-200' : 'text-slate-400 hover:text-slate-200'}`}
            >
              {t.icon}
              {t.label}
              {t.id === 'qc' && pendingVideos > 0 && <span className="chip !py-0 !text-[10px]">{pendingVideos}</span>}
              {tab === t.id && <span className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-accent shadow-[0_0_10px_#06B6D4]" />}
            </button>
          ))}
        </div>
      </nav>

      <main className="mx-auto w-full max-w-[1600px] flex-1 px-3 pb-28 pt-4 sm:px-4 lg:pb-10">
        {/* Las vistas se mantienen montadas para no perder estado (lote de imágenes, reproductor). */}
        <div hidden={tab !== 'qc'}>
          <QCView />
        </div>
        <div hidden={tab !== 'convert'}>
          <ConvertView />
        </div>
        <div hidden={tab !== 'images'}>
          <ImageBatchView />
        </div>
        <div hidden={tab !== 'presets'}>
          <PresetsView />
        </div>
      </main>

      <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.08] bg-ink-950/90 backdrop-blur-xl lg:hidden">
        <div className="grid grid-cols-4">
          {TABS.map((t) => (
            <button
              type="button"
              key={t.id}
              onClick={() => {
                setTab(t.id);
                window.scrollTo({ top: 0 });
              }}
              className={`flex flex-col items-center gap-0.5 py-2.5 text-[10px] font-medium transition ${tab === t.id ? 'text-cyan-300' : 'text-slate-500'}`}
            >
              <span className={`rounded-full px-3 py-0.5 transition ${tab === t.id ? 'bg-accent/15' : ''}`}>{t.icon}</span>
              {t.short}
            </button>
          ))}
        </div>
      </nav>

      <Toasts />
    </div>
  );
}
