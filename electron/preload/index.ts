import { contextBridge, ipcRenderer } from 'electron';
import { createFolioAPI } from './createApi';

contextBridge.exposeInMainWorld('folioAPI', createFolioAPI(ipcRenderer));
