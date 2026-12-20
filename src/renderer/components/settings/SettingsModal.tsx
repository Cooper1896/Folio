import { useEffect, useState } from 'react';
import { FolderSync, Keyboard, Palette, Plus, Sparkle, X } from 'lucide-react';
import type { AIProviderId } from '@shared/types/ai';
import type { AppSettings } from '@shared/types/settings';
import { useFolioStore } from '@renderer/store';
import { getApi } from '@renderer/lib/api';
import { isMac } from '@renderer/lib/platform';
import { SHORTCUT_DEFS } from '@renderer/lib/shortcuts';
import { cn } from '@renderer/lib/cn';
import { Modal } from '@renderer/components/primitives/Modal';
import { Button } from '@renderer/components/primitives/Button';
import { StatusPill } from '@renderer/components/primitives/Chips';
import { Checkbox, Toggle } from '@renderer/components/primitives/Controls';

const PROVIDER_LABELS: Record<AIProviderId, string> = {
  ollama: 'Ollama (Local)',
  'openai-compatible': 'OpenAI-Compatible',
  gemini: 'Google Gemini',
  anthropic: 'Anthropic Claude',
};

const EMBED_PROVIDERS: Array<Exclude<AIProviderId, 'anthropic'>> = [
  'ollama',
  'openai-compatible',
  'gemini',
];

export function SettingsModal() {
  const modal = useFolioStore((s) => s.settingsModal);
  const settings = useFolioStore((s) => s.settings);
  const vault = useFolioStore((s) => s.vault);
  const aiStatus = useFolioStore((s) => s.aiStatus);
  const indexProgress = useFolioStore((s) => s.indexProgress);
  const appInfo = useFolioStore((s) => s.appInfo);
  const closeSettings = useFolioStore((s) => s.closeSettings);
  const openSettings = useFolioStore((s) => s.openSettings);
  const updateSettings = useFolioStore((s) => s.updateSettings);
  const updateProvider = useFolioStore((s) => s.updateProvider);
  const pickAndOpenVault = useFolioStore((s) => s.pickAndOpenVault);

  const [selectedProvider, setSelectedProvider] = useState<AIProviderId>('ollama');
  const [baseUrlDraft, setBaseUrlDraft] = useState('');
  const [chatModelDraft, setChatModelDraft] = useState('');
  const [embedModelDraft, setEmbedModelDraft] = useState('');
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [privateFolderInput, setPrivateFolderInput] = useState('');
  const [modelsByProvider, setModelsByProvider] = useState<Partial<Record<AIProviderId, string[]>>>({});
  const [testMsg, setTestMsg] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [reEmbed, setReEmbed] = useState(false);

  const provCfg = settings?.providers[selectedProvider];

  useEffect(() => {
    if (!provCfg) return;
    setBaseUrlDraft(provCfg.baseUrl);
    setChatModelDraft(provCfg.chatModel);
    setEmbedModelDraft(provCfg.embedModel ?? '');
  }, [selectedProvider, modal.open, provCfg]);

  if (!settings || !provCfg) return null;

  const commitProviderDrafts = async () => {
    const nextBaseUrl = baseUrlDraft.trim();
    const nextChatModel = chatModelDraft.trim();
    const nextEmbedModel = selectedProvider === 'anthropic' ? null : embedModelDraft.trim() || null;

    const changed =
      nextBaseUrl !== provCfg.baseUrl ||
      nextChatModel !== provCfg.chatModel ||
      (selectedProvider !== 'anthropic' && nextEmbedModel !== provCfg.embedModel);

    if (!changed) return;

    await updateProvider(selectedProvider, {
      baseUrl: nextBaseUrl,
      chatModel: nextChatModel,
      ...(selectedProvider !== 'anthropic' ? { embedModel: nextEmbedModel } : {}),
    });
  };

  const handleSaveProvider = async () => {
    const nextKey = apiKeyDraft.trim();
    await updateProvider(
      selectedProvider,
      {
        enabled: true,
        baseUrl: baseUrlDraft.trim(),
        chatModel: chatModelDraft.trim(),
        ...(selectedProvider !== 'anthropic' ? { embedModel: embedModelDraft.trim() || null } : {}),
      },
      nextKey ? nextKey : undefined,
    );
    if (nextKey) setApiKeyDraft('');
  };

  const handleTest = async () => {
    setTesting(true);
    setTestMsg(null);
    await commitProviderDrafts();
    const res = await getApi().settings.testProvider({ id: selectedProvider });
    setTesting(false);
    if (res.ok && res.data.reachable) {
      setModelsByProvider((prev) => ({
        ...prev,
        [selectedProvider]: res.data.availableModels,
      }));
      setTestMsg(`Connected in ${res.data.latencyMs}ms · ${res.data.availableModels.length} models found`);
    } else if (res.ok) {
      setTestMsg(`Unreachable: ${res.data.error ?? 'Check URL or API key'}`);
    } else {
      setTestMsg(res.error.message);
    }
  };

  const handleAddPrivateFolder = () => {
    const clean = privateFolderInput.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!clean) return;
    if (settings.privacy.privateFolders.some((f) => f.toLowerCase() === clean.toLowerCase())) {
      setPrivateFolderInput('');
      return;
    }
    void updateSettings({
      privacy: {
        ...settings.privacy,
        privateFolders: [...settings.privacy.privateFolders, clean],
      },
    });
    setPrivateFolderInput('');
  };

  const handleRemovePrivateFolder = (folder: string) => {
    void updateSettings({
      privacy: {
        ...settings.privacy,
        privateFolders: settings.privacy.privateFolders.filter((f) => f !== folder),
      },
    });
  };

  const availableModels = modelsByProvider[selectedProvider] ?? [];
  const isIndexing = indexProgress.phase !== 'idle';
  const indexPct =
    indexProgress.total > 0
      ? Math.min(100, Math.round((indexProgress.completed / indexProgress.total) * 100))
      : 0;

  const navItems: Array<{ id: typeof modal.section; label: string; icon: React.ReactNode }> = [
    { id: 'ai-engine', label: 'AI Engine & Privacy', icon: <Sparkle size={14} strokeWidth={1.5} className="text-primary" /> },
    { id: 'appearance', label: 'Appearance', icon: <Palette size={15} strokeWidth={1.5} /> },
    { id: 'sync', label: 'Local Vault & Sync', icon: <FolderSync size={15} strokeWidth={1.5} /> },
    { id: 'shortcuts', label: 'Shortcuts & Features', icon: <Keyboard size={15} strokeWidth={1.5} /> },
  ];

  return (
    <Modal
      open={modal.open}
      onClose={closeSettings}
      maxWidthClass="max-w-[900px]"
      ariaLabel="Preferences"
    >
      <div className="w-full rounded-lg bg-surface border hairline shadow-modal overflow-hidden grid grid-cols-1 md:grid-cols-[224px_1fr] max-h-[82vh]">
        {/* Settings Sidebar */}
        <aside className="bg-surface-container-low border-r hairline p-gutter-md flex flex-col justify-between gap-gutter-lg">
          <div className="flex flex-col gap-gutter-md">
            <div className="flex items-center justify-between px-1">
              <span className="font-title text-title-md text-on-surface">Preferences</span>
              <button
                type="button"
                aria-label="Close preferences"
                onClick={closeSettings}
                className="w-6 h-6 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container-high"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>
            <nav className="flex flex-col gap-0.5">
              {navItems.map((item) => {
                const active = modal.section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openSettings(item.id)}
                    className={cn(
                      'flex items-center gap-2 px-2 py-1.5 rounded-DEFAULT font-label text-label-lg state-transition text-left',
                      active
                        ? 'bg-sky-tint text-on-sky-tint'
                        : 'text-on-surface-variant hover:bg-surface-container',
                    )}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
          <span className="px-1 font-mono text-mono-sm text-on-surface-variant">
            Folio v{appInfo?.version ?? '0.1.0'}
          </span>
        </aside>

        {/* Content Pane */}
        <main className="p-gutter-xl overflow-y-auto thin-scrollbar flex flex-col gap-gutter-lg">
          {modal.section === 'ai-engine' && (
            <section className="flex flex-col gap-gutter-md">
              <div className="flex items-center gap-2">
                <Sparkle size={16} strokeWidth={1.5} className="text-primary" />
                <h1 className="font-display text-headline-lg text-on-surface">AI Engine &amp; Privacy</h1>
              </div>

              {(!settings.secrets?.encryptionAvailable || settings.secrets?.plaintextStoreDetected) && (
                <div
                  role="alert"
                  className="rounded-md bg-error-container text-on-error-container px-gutter-md py-gutter-sm font-body text-body-sm"
                >
                  {!settings.secrets?.encryptionAvailable
                    ? 'This operating system has no available keychain, so API keys cannot be stored securely. Saving a key is refused.'
                    : 'The existing secrets file is stored in plaintext. Re-enter the API key so it can be encrypted.'}
                </div>
              )}

              <div className="rounded-md bg-surface border hairline divide-y hairline">
                <div className="p-gutter-md flex items-center justify-between gap-4">
                  <div>
                    <div className="font-title text-title-md text-on-surface">Active Chat Provider</div>
                    <div className="font-mono text-mono-sm text-on-surface-variant">
                      {aiStatus.chatConfigured
                        ? `${aiStatus.activeChatProvider} · ${aiStatus.activeChatModel}`
                        : 'Not configured (offline / BM25 mode active)'}
                    </div>
                  </div>
                  <select
                    aria-label="Active Chat Provider"
                    value={settings.activeChatProvider ?? ''}
                    onChange={(e) =>
                      void updateSettings({
                        activeChatProvider: (e.target.value || null) as AIProviderId | null,
                      })
                    }
                    className="h-8 px-2 rounded-sm bg-surface-container border hairline font-label text-label-sm text-on-surface"
                  >
                    <option value="">Disabled (Offline)</option>
                    {(['ollama', 'openai-compatible', 'gemini', 'anthropic'] as AIProviderId[]).map((id) => (
                      <option key={id} value={id}>
                        {PROVIDER_LABELS[id]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="p-gutter-md flex items-center justify-between gap-4">
                  <div>
                    <div className="font-title text-title-md text-on-surface">Active Embedding Provider</div>
                    <div className="font-mono text-mono-sm text-on-surface-variant">
                      {settings.activeEmbedProvider
                        ? `${PROVIDER_LABELS[settings.activeEmbedProvider]} · ${settings.providers[settings.activeEmbedProvider].embedModel ?? 'no model'}`
                        : 'None (BM25 lexical search only)'}
                    </div>
                  </div>
                  <select
                    aria-label="Active Embedding Provider"
                    value={settings.activeEmbedProvider ?? ''}
                    onChange={(e) =>
                      void updateSettings({
                        activeEmbedProvider: (e.target.value || null) as AppSettings['activeEmbedProvider'],
                      })
                    }
                    className="h-8 px-2 rounded-sm bg-surface-container border hairline font-label text-label-sm text-on-surface"
                  >
                    <option value="">None (BM25 only)</option>
                    {EMBED_PROVIDERS.map((id) => (
                      <option key={id} value={id}>
                        {PROVIDER_LABELS[id]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="p-gutter-md flex items-center justify-between gap-4">
                  <div>
                    <div className="font-title text-title-md text-on-surface">Semantic Vault Index</div>
                    <div className="font-mono text-mono-sm text-on-surface-variant tabular">
                      {aiStatus.embeddedNotes} / {aiStatus.totalNotes} notes embedded ·{' '}
                      {aiStatus.embeddingMode === 'vector' ? aiStatus.activeEmbedModel : 'BM25 fallback'}
                    </div>
                  </div>
                  <StatusPill
                    label={aiStatus.embeddingMode === 'vector' ? 'Vector Ready' : 'BM25 Active'}
                    tone={aiStatus.embeddingMode === 'vector' ? 'success' : 'neutral'}
                  />
                </div>

                <div className="p-gutter-md flex items-center justify-between gap-4">
                  <div>
                    <div className="font-title text-title-md text-on-surface">Restrict AI to Local Vault Scope</div>
                    <div className="font-body text-body-md text-on-surface-variant">
                      Never send private folders ({settings.privacy.privateFolders.join(', ') || 'none'}) to cloud APIs
                    </div>
                  </div>
                  <Toggle
                    checked={settings.privacy.restrictToLocalScope}
                    onChange={(v) =>
                      void updateSettings({
                        privacy: { ...settings.privacy, restrictToLocalScope: v },
                      })
                    }
                    label="Restrict AI to local vault scope"
                  />
                </div>

                <div className="p-gutter-md flex flex-col gap-2">
                  <div>
                    <div className="font-title text-title-md text-on-surface">Private Folders</div>
                    <div className="font-body text-body-md text-on-surface-variant">
                      Notes inside these vault-relative folders are excluded from cloud AI requests.
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {settings.privacy.privateFolders.length === 0 ? (
                      <span className="font-mono text-mono-sm text-on-surface-variant">No private folders configured.</span>
                    ) : (
                      settings.privacy.privateFolders.map((folder) => (
                        <span
                          key={folder}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface-container border hairline font-mono text-mono-sm text-on-surface"
                        >
                          <span>{folder}</span>
                          <button
                            type="button"
                            aria-label={`Remove private folder ${folder}`}
                            onClick={() => handleRemovePrivateFolder(folder)}
                            className="text-on-surface-variant hover:text-error"
                          >
                            <X size={12} strokeWidth={1.5} />
                          </button>
                        </span>
                      ))
                    )}
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="text"
                      aria-label="Add private folder"
                      value={privateFolderInput}
                      onChange={(e) => setPrivateFolderInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddPrivateFolder();
                        }
                      }}
                      placeholder="Folder path (e.g. Private or Journal/Private)…"
                      className="flex-1 h-8 px-2.5 rounded-sm bg-surface border hairline font-mono text-mono-sm text-on-surface"
                    />
                    <Button variant="secondary" size="sm" onClick={handleAddPrivateFolder}>
                      <Plus size={13} strokeWidth={1.5} />
                      <span>Add</span>
                    </Button>
                  </div>
                </div>
              </div>

              {/* Provider Credentials Form */}
              <div className="rounded-md bg-surface-container-low border hairline p-gutter-md space-y-gutter-sm">
                <div className="flex flex-wrap gap-1.5">
                  {(['ollama', 'openai-compatible', 'gemini', 'anthropic'] as AIProviderId[]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        void commitProviderDrafts();
                        setSelectedProvider(id);
                        setApiKeyDraft('');
                        setTestMsg(null);
                      }}
                      className={cn(
                        'px-2.5 py-1 rounded-full font-label text-label-sm state-transition',
                        selectedProvider === id
                          ? 'bg-sky-tint text-on-sky-tint'
                          : 'bg-surface border hairline text-on-surface-variant',
                      )}
                    >
                      {PROVIDER_LABELS[id]}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                  <label className="flex flex-col gap-1 sm:col-span-2">
                    <span className="font-mono text-mono-sm text-on-surface-variant">Base URL</span>
                    <input
                      type="text"
                      value={baseUrlDraft}
                      onChange={(e) => setBaseUrlDraft(e.target.value)}
                      onBlur={() => void commitProviderDrafts()}
                      className="h-8 px-2.5 rounded-sm bg-surface border hairline font-mono text-mono-sm text-on-surface"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-mono text-mono-sm text-on-surface-variant">Chat Model</span>
                    <input
                      type="text"
                      list={`chat-models-${selectedProvider}`}
                      value={chatModelDraft}
                      onChange={(e) => setChatModelDraft(e.target.value)}
                      onBlur={() => void commitProviderDrafts()}
                      className="h-8 px-2.5 rounded-sm bg-surface border hairline font-mono text-mono-sm text-on-surface"
                    />
                    <datalist id={`chat-models-${selectedProvider}`}>
                      {availableModels.map((m) => (
                        <option key={m} value={m} />
                      ))}
                    </datalist>
                  </label>
                  {selectedProvider !== 'anthropic' && (
                    <label className="flex flex-col gap-1">
                      <span className="font-mono text-mono-sm text-on-surface-variant">Embed Model</span>
                      <input
                        type="text"
                        list={`embed-models-${selectedProvider}`}
                        value={embedModelDraft}
                        onChange={(e) => setEmbedModelDraft(e.target.value)}
                        onBlur={() => void commitProviderDrafts()}
                        placeholder="e.g. nomic-embed-text"
                        className="h-8 px-2.5 rounded-sm bg-surface border hairline font-mono text-mono-sm text-on-surface"
                      />
                      <datalist id={`embed-models-${selectedProvider}`}>
                        {availableModels.map((m) => (
                          <option key={m} value={m} />
                        ))}
                      </datalist>
                    </label>
                  )}
                </div>

                {availableModels.length > 0 && (
                  <div className="flex flex-col gap-1 pt-0.5">
                    <span className="font-mono text-mono-sm text-on-surface-variant">
                      Available Models (click to set Chat Model)
                    </span>
                    <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto thin-scrollbar">
                      {availableModels.slice(0, 16).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            setChatModelDraft(m);
                            void updateProvider(selectedProvider, { chatModel: m });
                          }}
                          className={cn(
                            'px-2 py-0.5 rounded-sm font-mono text-mono-sm border state-transition',
                            chatModelDraft === m
                              ? 'bg-sky-tint border-primary/30 text-on-sky-tint'
                              : 'bg-surface hairline text-on-surface-variant hover:text-on-surface',
                          )}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {selectedProvider !== 'ollama' && (
                  <div className="flex items-end gap-2">
                    <label className="flex-1 flex flex-col gap-1">
                      <span className="font-mono text-mono-sm text-on-surface-variant">
                        API Key (encrypted via OS keychain · {provCfg.hasApiKey ? 'saved' : 'not set'})
                      </span>
                      <input
                        type="password"
                        value={apiKeyDraft}
                        onChange={(e) => setApiKeyDraft(e.target.value)}
                        placeholder={provCfg.hasApiKey ? '•••••••••••• (enter to replace)' : 'Paste API key…'}
                        className="h-8 px-2.5 rounded-sm bg-surface border hairline font-mono text-mono-sm text-on-surface"
                      />
                    </label>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        if (!apiKeyDraft.trim()) return;
                        void handleSaveProvider();
                      }}
                    >
                      Save Key
                    </Button>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2">
                    <Button variant="secondary" size="sm" loading={testing} loadingLabel="Testing" onClick={() => void handleTest()}>
                      Test Connection
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => void handleSaveProvider()}>
                      Save
                    </Button>
                    <Button
                      variant="tint"
                      size="sm"
                      onClick={() => {
                        void commitProviderDrafts();
                        void updateSettings({ activeChatProvider: selectedProvider });
                      }}
                    >
                      Set as Active
                    </Button>
                  </div>
                  {testMsg && <span className="font-mono text-mono-sm text-on-surface-variant truncate">{testMsg}</span>}
                </div>
              </div>
            </section>
          )}

          {modal.section === 'appearance' && (
            <section className="flex flex-col gap-gutter-md">
              <h1 className="font-display text-headline-lg text-on-surface">Appearance</h1>
              <div className="rounded-md bg-surface border hairline divide-y hairline">
                <div className="p-gutter-md flex items-center justify-between">
                  <div>
                    <div className="font-title text-title-md text-on-surface">Canvas Theme</div>
                    <div className="font-body text-body-md text-on-surface-variant">
                      Pure white (#FFFFFF) canvas with cool mist sidebars
                    </div>
                  </div>
                  <StatusPill label="Crisp Light" tone="primary" />
                </div>
                <div className="p-gutter-md flex items-center justify-between">
                  <div className="font-title text-title-md text-on-surface">Editor Font Size</div>
                  <div className="flex gap-1">
                    {([14, 15, 16] as const).map((sz) => (
                      <Button
                        key={sz}
                        variant={settings.appearance.fontSizePx === sz ? 'tint' : 'secondary'}
                        size="sm"
                        onClick={() => void updateSettings({ appearance: { ...settings.appearance, fontSizePx: sz } })}
                      >
                        {sz}px
                      </Button>
                    ))}
                  </div>
                </div>
                <div className="p-gutter-md flex items-center justify-between">
                  <div className="font-title text-title-md text-on-surface">Reading Column Width</div>
                  <div className="flex gap-1">
                    {([680, 720, 780] as const).map((w) => (
                      <Button
                        key={w}
                        variant={settings.appearance.readingWidthPx === w ? 'tint' : 'secondary'}
                        size="sm"
                        onClick={() => void updateSettings({ appearance: { ...settings.appearance, readingWidthPx: w } })}
                      >
                        {w}px
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
            </section>
          )}

          {modal.section === 'sync' && (
            <section className="flex flex-col gap-gutter-md">
              <h1 className="font-display text-headline-lg text-on-surface">Local Vault &amp; Sync</h1>
              <div className="rounded-md bg-surface border hairline divide-y hairline">
                <div className="p-gutter-md flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="font-title text-title-md text-on-surface">Vault Directory</div>
                    <div className="font-mono text-mono-sm text-on-surface-variant truncate">
                      {vault?.rootPath ?? 'No vault open'}
                    </div>
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => void pickAndOpenVault(false)}>
                    Switch Vault
                  </Button>
                </div>
                <div className="p-gutter-md flex items-center justify-between gap-4">
                  <div>
                    <div className="font-title text-title-md text-on-surface">SQLite Index Location</div>
                    <div className="font-mono text-mono-sm text-on-surface-variant">
                      {vault?.indexLocation === 'appdata'
                        ? `Local AppData (cloud folder detected: ${vault.cloudProvider})`
                        : '.folio/index.db inside vault'}
                    </div>
                  </div>
                  <StatusPill label={`Synced · ${vault?.noteCount ?? 0} files`} tone="success" />
                </div>
                <div className="p-gutter-md flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="font-title text-title-md text-on-surface">Rebuild Local Index</div>
                      <div className="font-body text-body-md text-on-surface-variant">
                        Re-parses all Markdown notes, backlinks, and FTS5 tables from disk.
                      </div>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={isIndexing}
                      loadingLabel="Rebuilding"
                      onClick={() => void getApi().index.rebuild({ reEmbed })}
                    >
                      Rebuild Index
                    </Button>
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <Checkbox
                        checked={reEmbed}
                        onToggle={() => setReEmbed((v) => !v)}
                        label="Re-embed all chunks"
                      />
                      <span className="font-label text-label-sm text-on-surface-variant">
                        Re-embed all note chunks (clears cached vector embeddings)
                      </span>
                    </label>
                    {isIndexing && (
                      <span className="font-mono text-mono-sm text-primary tabular">
                        {indexProgress.phase} · {indexProgress.completed}/{indexProgress.total}
                      </span>
                    )}
                  </div>

                  {isIndexing && (
                    <div className="h-1.5 rounded-full bg-surface-container-high overflow-hidden">
                      <div
                        className="h-full bg-primary transition-all duration-150"
                        style={{ width: `${indexPct}%` }}
                      />
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {modal.section === 'shortcuts' && (
            <section className="flex flex-col gap-gutter-md">
              <h1 className="font-display text-headline-lg text-on-surface">Shortcuts &amp; Features</h1>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
                <div className="rounded-md bg-surface border hairline p-gutter-md space-y-2.5">
                  <h2 className="font-title text-title-md text-on-surface">Keyboard Shortcuts</h2>
                  {SHORTCUT_DEFS.map((sc) => (
                    <div key={sc.id} className="flex items-center justify-between gap-2">
                      <span className="font-body text-body-md text-on-surface-variant">{sc.label}</span>
                      <kbd className="px-2 py-0.5 rounded-sm bg-surface-container font-mono text-mono-sm shrink-0">
                        {isMac ? sc.mac : sc.win}
                      </kbd>
                    </div>
                  ))}
                </div>
                <div className="rounded-md bg-surface border hairline p-gutter-md space-y-3 self-start">
                  <h2 className="font-title text-title-md text-on-surface">Workspace Features</h2>
                  <div className="flex items-center justify-between">
                    <span className="font-body text-body-md text-on-surface-variant">Graph Semantic Links</span>
                    <Toggle
                      checked={settings.features.graphSemanticLinks}
                      onChange={(v) => void updateSettings({ features: { ...settings.features, graphSemanticLinks: v } })}
                      label="Toggle Graph Semantic Links"
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-body text-body-md text-on-surface-variant">Auto Daily Briefing</span>
                    <Toggle
                      checked={settings.features.dailyAutoBriefing}
                      onChange={(v) => void updateSettings({ features: { ...settings.features, dailyAutoBriefing: v } })}
                      label="Toggle Auto Daily Briefing"
                    />
                  </div>
                </div>
              </div>
            </section>
          )}
        </main>
      </div>
    </Modal>
  );
}
