import { contextBridge } from 'electron';

export interface ScrennerDesktopBridge {
  readonly isDesktop: true;
  readonly platform: NodeJS.Platform;
}

const desktopBridge: ScrennerDesktopBridge = Object.freeze({
  isDesktop: true,
  platform: process.platform,
});

contextBridge.exposeInMainWorld('scrennerDesktop', desktopBridge);
