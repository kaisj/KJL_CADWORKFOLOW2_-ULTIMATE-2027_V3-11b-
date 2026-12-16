import { useSyncExternalStore } from 'react';
import { themeEngine, type ThemeDefinition } from './ThemeRegistry';
import { workspacePrefs, type WorkspacePrefs } from './WorkspacePrefs';
import { dialogService, type ActiveDialog } from './DialogService';
import { toastService, type ToastItem } from './ToastService';

export function useTheme(): ThemeDefinition {
  return useSyncExternalStore(
    cb => themeEngine.subscribe(cb),
    () => themeEngine.getActive(),
    () => themeEngine.getActive(),
  );
}

export function useWorkspacePrefs(): WorkspacePrefs {
  return useSyncExternalStore(
    cb => workspacePrefs.subscribe(cb),
    () => workspacePrefs.get(),
    () => workspacePrefs.get(),
  );
}

export function useActiveDialog(): ActiveDialog | null {
  return useSyncExternalStore(
    cb => dialogService.subscribe(cb),
    () => dialogService.getCurrent(),
    () => null,
  );
}

export function useToasts(): readonly ToastItem[] {
  return useSyncExternalStore(
    cb => toastService.subscribe(cb),
    () => toastService.getItems(),
    () => [],
  );
}
