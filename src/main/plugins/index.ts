/**
 * 主进程插件系统统一入口与极简 IPC 注册器（尽量减少 main.ts 改动面）。
 */
import type { BrowserWindow, Dialog, IpcMain, Shell } from 'electron';
import { AppEventTracker } from './app-events';
import { PluginManager } from './manager';
import { installPluginProtocolHandler, registerPluginProtocolScheme } from './protocol';
import type { PluginAudioSettings, PluginImportResult, PluginRuntimeSnapshot } from './types';

export * from './types';
export * from './security';
export * from './css-sanitizer';
export * from './validator';
export * from './app-events';
export * from './importer';
export * from './protocol';
export * from './manager';

export interface RegisterPluginIpcOptions {
  ipcMain: IpcMain;
  manager: PluginManager;
  shell: Shell;
  dialog: Dialog;
  getParentWindow: () => BrowserWindow | null;
  onVoicePackChanged?: (activeVoiceId: string | null) => void;
}

export function registerPluginIpc(opts: RegisterPluginIpcOptions): void {
  const { ipcMain, manager, shell, dialog, getParentWindow, onVoicePackChanged } = opts;

  ipcMain.handle('plugins:state', () => manager.getSnapshot());
  ipcMain.handle('plugins:theme:get', () => manager.getActiveTheme());
  ipcMain.handle('plugins:reload', () => {
    const snap = manager.reload();
    onVoicePackChanged?.(snap.activeVoiceId);
    return snap;
  });
  ipcMain.handle('plugins:theme:set', (_e, pluginId: unknown) => {
    const id = typeof pluginId === 'string' && pluginId.trim() ? pluginId.trim() : null;
    return manager.setActiveTheme(id);
  });
  ipcMain.handle('plugins:voice:set', (_e, pluginId: unknown) => {
    const id = typeof pluginId === 'string' && pluginId.trim() ? pluginId.trim() : null;
    const res = manager.setActiveVoice(id);
    onVoicePackChanged?.(res.snapshot.activeVoiceId);
    return res;
  });
  ipcMain.handle('plugins:audio:set', (_e, patch: unknown, opts?: { deferSave?: boolean }) => {
    const safePatch: Partial<PluginAudioSettings> = {};
    if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
      const obj = patch as Record<string, unknown>;
      if (typeof obj.muted === 'boolean') safePatch.muted = obj.muted;
      if (typeof obj.volume === 'number') safePatch.volume = obj.volume;
    }
    return manager.setAudioSettings(safePatch, opts?.deferSave ? { deferSave: true } : undefined);
  });
  ipcMain.handle('plugins:open-dir', async () => {
    const dir = manager.ensurePluginsDir();
    if (shell && typeof shell.openPath === 'function') {
      await shell.openPath(dir);
    }
    return dir;
  });

  const handleImport = async (mode: 'folder' | 'zip'): Promise<PluginImportResult> => {
    if (!dialog || typeof dialog.showOpenDialog !== 'function') {
      return { ok: false, error: '当前环境不支持打开文件选择框' };
    }
    const parent = getParentWindow();
    const dialogOpts: Electron.OpenDialogOptions =
      mode === 'folder'
        ? { title: '选择插件文件夹（包含 plugin.json）', properties: ['openDirectory'] }
        : {
            title: '选择插件压缩包 (.zip)',
            properties: ['openFile'],
            filters: [{ name: '插件压缩包', extensions: ['zip'] }],
          };
    const pick = parent ? await dialog.showOpenDialog(parent, dialogOpts) : await dialog.showOpenDialog(dialogOpts);
    if (pick.canceled || !pick.filePaths?.length) {
      return { ok: false, canceled: true };
    }
    const selected = pick.filePaths[0];
    const run = (overwrite: boolean): PluginImportResult =>
      mode === 'folder' ? manager.importFromFolder(selected, { overwrite }) : manager.importFromZip(selected, { overwrite });

    let result = run(false);
    if (!result.ok && result.conflict && typeof dialog.showMessageBox === 'function') {
      const { pluginId, name, existingVersion, incomingVersion } = result.conflict;
      const boxOpts: Electron.MessageBoxOptions = {
        type: 'question',
        buttons: ['覆盖安装', '取消'],
        defaultId: 1,
        cancelId: 1,
        title: '覆盖已有插件',
        message: `插件「${name}」(${pluginId}) 已存在`,
        detail: `已安装版本：${existingVersion || '未知'}\n待导入版本：${incomingVersion || '未知'}\n\n是否覆盖现有插件目录？`,
      };
      const confirm = parent ? await dialog.showMessageBox(parent, boxOpts) : await dialog.showMessageBox(boxOpts);
      if (confirm.response === 0) {
        result = run(true);
      } else {
        return { ok: false, canceled: true, snapshot: manager.getSnapshot() };
      }
    }
    if (result.ok && result.snapshot) {
      // 仅在语音包身份/版本发生变化时由外层按需刷新事件追踪基线，导入主题不重置语音状态
      const importedRec = result.snapshot.plugins.find((p) => p.id === result.pluginId);
      if (importedRec?.manifest?.kind === 'voice' || !result.snapshot.activeVoiceId) {
        onVoicePackChanged?.(result.snapshot.activeVoiceId);
      }
    }
    return result;
  };

  ipcMain.handle('plugins:import-folder', () => handleImport('folder'));
  ipcMain.handle('plugins:import-zip', () => handleImport('zip'));
}

export { AppEventTracker, PluginManager, installPluginProtocolHandler, registerPluginProtocolScheme };
export type { PluginRuntimeSnapshot };
