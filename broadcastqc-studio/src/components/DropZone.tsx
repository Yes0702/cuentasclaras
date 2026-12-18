import { useRef, useState } from 'react';
import { UploadCloud } from 'lucide-react';

interface Props {
  onFiles: (files: File[]) => void;
  accept: string;
  title: string;
  subtitle: string;
  compact?: boolean;
}

export function DropZone({ onFiles, accept, title, subtitle, compact = false }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => input.current?.click()}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (e.dataTransfer.files.length) onFiles(Array.from(e.dataTransfer.files));
      }}
      className={`group relative flex cursor-pointer flex-col items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed text-center transition ${
        over ? 'border-accent bg-accent/10' : 'border-white/10 bg-ink-900/40 hover:border-accent/50 hover:bg-ink-900/70'
      } ${compact ? 'gap-1 px-4 py-4' : 'gap-2 px-6 py-10'}`}
    >
      <div className="scanline pointer-events-none absolute inset-0 opacity-60" />
      <UploadCloud className={`${compact ? 'h-6 w-6' : 'h-10 w-10'} text-accent transition group-hover:scale-110`} />
      <p className={`${compact ? 'text-sm' : 'text-base'} font-semibold text-slate-100`}>{title}</p>
      <p className="text-xs text-slate-400">{subtitle}</p>
      <input
        ref={input}
        type="file"
        multiple
        accept={accept}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onFiles(Array.from(e.target.files));
          e.target.value = '';
        }}
      />
    </div>
  );
}
