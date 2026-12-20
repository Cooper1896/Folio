import { useEffect, useRef, useState } from 'react';
import { useFolioStore } from '@renderer/store';
import { useVaultEvents } from '@renderer/hooks/useVaultEvents';
import { isMac } from '@renderer/lib/platform';
import { isImeKeyEvent, isModPressed } from '@renderer/lib/shortcuts';
import { WelcomeScreen } from '@renderer/components/shell/WelcomeScreen';
import { AppShell } from '@renderer/components/shell/AppShell';

export function App() {
  const vault = useFolioStore((s) => s.vault);
  const bootstrap = useFolioStore((s) => s.bootstrap);
  const [ready, setReady] = useState(false);
  const lastCompositionEndAtRef = useRef(0);

  useVaultEvents();

  useEffect(() => {
    void bootstrap().finally(() => setReady(true));
  }, [bootstrap]);

  // Global keyboard shortcuts (§6.4)
  useEffect(() => {
    const onCompositionEnd = () => {
      lastCompositionEndAtRef.current = performance.now();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (isImeKeyEvent(e, lastCompositionEndAtRef.current)) return;
      const st = useFolioStore.getState();
      const mod = isModPressed(e, isMac);

      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (st.palette.isOpen) st.closePalette();
        else st.openPalette('ask_ai');
        return;
      }
      if (mod && e.key === '\\' && !e.shiftKey) {
        e.preventDefault();
        st.toggleLeftSidebar();
        return;
      }
      if (mod && e.key === '\\' && e.shiftKey) {
        e.preventDefault();
        st.toggleRightInspector();
        return;
      }
      if (mod && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        st.requestContextualAI();
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        st.setFocusMode(!st.focusMode);
        return;
      }
      if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        void st.createAndOpenNote();
        return;
      }
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        void st.openViewTab('daily');
        return;
      }
      if (mod && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        void st.openViewTab('graph');
        return;
      }
      if (mod && e.key === ',') {
        e.preventDefault();
        st.openSettings('ai-engine');
        return;
      }
      if (mod && e.key.toLowerCase() === 'w') {
        e.preventDefault();
        if (st.activeTabId) void st.closeTab(st.activeTabId);
        return;
      }
      if (mod && /^[1-9]$/.test(e.key)) {
        e.preventDefault();
        const idx = e.key === '9' ? st.tabs.length - 1 : Number(e.key) - 1;
        const target = st.tabs[idx];
        if (target) st.activateTab(target.id);
        return;
      }
      if (isMac && mod && !e.shiftKey && !e.altKey && e.key === '[') {
        e.preventDefault();
        st.navigateHistory('back');
        return;
      }
      if (isMac && mod && !e.shiftKey && !e.altKey && e.key === ']') {
        e.preventDefault();
        st.navigateHistory('forward');
        return;
      }
      if (!isMac && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        st.navigateHistory('back');
        return;
      }
      if (!isMac && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === 'ArrowRight') {
        e.preventDefault();
        st.navigateHistory('forward');
        return;
      }
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        if (document.querySelector('[data-folio-escape-layer="popup"]')) return;
        if (st.palette.isOpen) {
          st.closePalette();
        } else if (st.settingsModal.open) {
          st.closeSettings();
        } else if (st.inlineEdit.active) {
          st.clearInlineEdit();
        } else if (st.spotlight.anchor) {
          void st.dismissSpotlight('dismissed');
        } else if (st.focusMode) {
          st.setFocusMode(false);
        } else if (st.tabs.find((t) => t.id === st.activeTabId)?.kind === 'split') {
          // §6.4 escape stack layer (5): exit Split Focus Mode.
          if (st.activeTabId) void st.closeTab(st.activeTabId);
        }
      }
    };

    window.addEventListener('compositionend', onCompositionEnd, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('compositionend', onCompositionEnd, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  if (!ready) {
    return (
      <div className="h-screen w-screen bg-surface flex items-center justify-center font-mono text-mono-sm text-on-surface-variant">
        Loading Folio…
      </div>
    );
  }

  return vault ? <AppShell /> : <WelcomeScreen />;
}
