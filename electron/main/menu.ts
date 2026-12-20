import { Menu, type BrowserWindow } from 'electron';

export function installAppMenu(getWindow: () => BrowserWindow | null): void {
  const sendCmd = (commandId: string) => {
    getWindow()?.webContents.send('app:menu-command', { commandId });
  };

  const isMac = process.platform === 'darwin';
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: 'Folio',
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { label: 'Preferences…', accelerator: 'CmdOrCtrl+,', click: () => sendCmd('settings.open') },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Note', accelerator: 'CmdOrCtrl+N', click: () => sendCmd('note.new') },
        { label: 'Daily Note', accelerator: 'CmdOrCtrl+D', click: () => sendCmd('view.daily') },
        { type: 'separator' },
        { label: 'Open Vault…', click: () => sendCmd('vault.open') },
        { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: () => sendCmd('tab.close') },
        ...(isMac
          ? []
          : [
              { type: 'separator' as const },
              { label: 'Preferences…', accelerator: 'CmdOrCtrl+,', click: () => sendCmd('settings.open') },
              { role: 'quit' as const },
            ]),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Command Palette / Ask Vault', accelerator: 'CmdOrCtrl+K', click: () => sendCmd('palette.toggle') },
        { label: 'Knowledge Graph', accelerator: 'CmdOrCtrl+G', click: () => sendCmd('view.graph') },
        { type: 'separator' },
        { label: 'Back', accelerator: isMac ? 'Cmd+[' : 'Alt+Left', click: () => sendCmd('nav.back') },
        { label: 'Forward', accelerator: isMac ? 'Cmd+]' : 'Alt+Right', click: () => sendCmd('nav.fwd') },
        { type: 'separator' },
        { label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+\\', click: () => sendCmd('sidebar.toggle') },
        { label: 'Toggle Inspector', accelerator: 'CmdOrCtrl+Shift+\\', click: () => sendCmd('inspector.toggle') },
        { label: 'Toggle Focus Mode', accelerator: 'CmdOrCtrl+Shift+F', click: () => sendCmd('focus.toggle') },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { role: 'togglefullscreen' },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
