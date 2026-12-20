import { BookOpen, FolderOpen, Sparkle } from 'lucide-react';
import { useFolioStore } from '@renderer/store';
import { Button } from '@renderer/components/primitives/Button';

export function WelcomeScreen() {
  const pickAndOpenVault = useFolioStore((s) => s.pickAndOpenVault);
  const openVault = useFolioStore((s) => s.openVault);
  const recentVaults = useFolioStore((s) => s.settings?.recentVaults ?? []);

  return (
    <div className="h-screen w-screen bg-surface-container flex items-center justify-center p-gutter-lg">
      <div className="w-full max-w-[540px] rounded-lg bg-surface border hairline shadow-modal p-gutter-xl flex flex-col gap-gutter-lg">
        <div className="flex items-center gap-gutter-sm">
          <span className="w-9 h-9 rounded-DEFAULT bg-primary text-on-primary flex items-center justify-center shadow-ambient">
            <BookOpen size={18} strokeWidth={1.75} />
          </span>
          <div>
            <h1 className="font-display text-headline-lg text-on-surface leading-tight">Folio</h1>
            <p className="font-label text-label-sm text-on-surface-variant">
              Local-first Markdown vault, graph, databases, and native AI
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
          <Button
            variant="primary"
            className="h-10 justify-center"
            onClick={() => void pickAndOpenVault(true)}
          >
            <Sparkle size={14} strokeWidth={1.5} />
            Create Sample Vault
          </Button>
          <Button
            variant="secondary"
            className="h-10 justify-center"
            onClick={() => void pickAndOpenVault(false)}
          >
            <FolderOpen size={14} strokeWidth={1.5} />
            Open Existing Folder
          </Button>
        </div>

        {recentVaults.length > 0 && (
          <div className="space-y-gutter-xs pt-gutter-sm border-t hairline">
            <div className="font-mono text-mono-sm text-on-surface-variant">Recent Vaults</div>
            <div className="flex flex-col gap-1">
              {recentVaults.map((v) => (
                <button
                  key={v.rootPath}
                  type="button"
                  onClick={() => void openVault(v.rootPath)}
                  className="w-full text-left px-gutter-sm py-2 rounded-DEFAULT hover:bg-surface-container state-transition focus-ring flex items-center justify-between gap-2"
                >
                  <span className="font-label text-label-lg text-on-surface truncate">{v.name}</span>
                  <span className="font-mono text-mono-sm text-on-surface-variant truncate max-w-[260px]">
                    {v.rootPath}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="pt-gutter-xs border-t hairline flex items-center justify-between font-mono text-mono-sm text-on-surface-variant">
          <span>Plain-text .md source of truth</span>
          <span>Offline-ready</span>
        </div>
      </div>
    </div>
  );
}
