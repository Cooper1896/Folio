import { Sparkle } from 'lucide-react';
import { useFolioStore } from '@renderer/store';
import { Button } from '@renderer/components/primitives/Button';

export function AISetupCard({ compact = false }: { compact?: boolean }) {
  const openSettings = useFolioStore((s) => s.openSettings);
  const ollamaDetected = useFolioStore((s) => s.aiStatus.ollamaDetected);

  return (
    <div className="rounded-md bg-surface border hairline p-gutter-md flex flex-col gap-gutter-sm shadow-ambient">
      <div className="flex items-center gap-1.5 text-primary font-label text-label-sm">
        <Sparkle size={14} strokeWidth={1.5} />
        <span>AI Engine Offline</span>
      </div>
      <p className="font-body text-body-md text-on-surface-variant">
        {ollamaDetected
          ? 'Local Ollama is running. Select it in Preferences to enable private Vault AI.'
          : 'Connect local Ollama or an API key to enable Copilot, Ask Vault, and Sentence Spotlight.'}
      </p>
      <div className={compact ? 'flex' : 'flex items-center gap-2'}>
        <Button variant="primary" size="sm" onClick={() => openSettings('ai-engine')}>
          Configure AI Engine
        </Button>
      </div>
    </div>
  );
}
