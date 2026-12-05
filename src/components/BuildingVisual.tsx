import { useState } from 'react';
import { Building2 } from 'lucide-react';

interface BuildingVisualProps {
  src?: string;
  name: string;
  city?: string;
  className?: string;
}

export function BuildingVisual({ src, name, city, className = 'h-44 w-full' }: BuildingVisualProps) {
  const [failed, setFailed] = useState(false);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={`${name} exterior`}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${className} object-cover bg-slate-100 dark:bg-slate-800`}
      />
    );
  }

  return (
    <div
      className={`${className} relative overflow-hidden bg-gradient-to-br from-slate-100 via-slate-50 to-slate-200 dark:from-slate-800 dark:via-slate-900 dark:to-slate-950 flex flex-col items-center justify-center p-4 text-center border-b border-slate-200 dark:border-slate-800`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 120 72"
        className="w-24 h-14 text-slate-300 dark:text-slate-700 mb-2"
        fill="none"
      >
        <rect x="14" y="20" width="32" height="48" stroke="currentColor" strokeWidth="1.5" />
        <rect x="46" y="8" width="40" height="60" stroke="currentColor" strokeWidth="1.5" />
        <rect x="86" y="28" width="20" height="40" stroke="currentColor" strokeWidth="1.5" />
        <line x1="54" y1="18" x2="78" y2="18" stroke="currentColor" strokeWidth="1.2" />
        <line x1="54" y1="28" x2="78" y2="28" stroke="currentColor" strokeWidth="1.2" />
        <line x1="54" y1="38" x2="78" y2="38" stroke="currentColor" strokeWidth="1.2" />
        <line x1="54" y1="48" x2="78" y2="48" stroke="currentColor" strokeWidth="1.2" />
      </svg>
      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
        <Building2 className="w-3.5 h-3.5" />
        <span className="truncate max-w-[180px]">{city || name}</span>
      </div>
    </div>
  );
}
