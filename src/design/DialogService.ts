/**
 * Service OOP de confirmation asynchrone (Promise-based).
 * Remplace les fenêtres natives bloquantes window.confirm par une modale animée cohérente.
 */

export type DialogTone = 'info' | 'warning' | 'danger';

export interface ConfirmOptions {
  title: string;
  message: string;
  detail?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: DialogTone;
}

export interface ActiveDialog extends ConfirmOptions {
  readonly id: string;
  readonly tone: DialogTone;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
}

interface PendingEntry {
  dialog: ActiveDialog;
  resolve: (accepted: boolean) => void;
}

export class DialogService {
  private queue: PendingEntry[] = [];
  private current: ActiveDialog | null = null;
  private readonly listeners = new Set<() => void>();

  public getCurrent(): ActiveDialog | null {
    return this.current;
  }

  public confirm(options: ConfirmOptions): Promise<boolean> {
    if (this.listeners.size === 0 && typeof window !== 'undefined' && typeof window.confirm === 'function') {
      return Promise.resolve(window.confirm(`${options.title}\n\n${options.message}`));
    }
    const dialog: ActiveDialog = {
      id: 'dlg_' + Math.random().toString(36).slice(2, 9),
      title: options.title,
      message: options.message,
      detail: options.detail,
      tone: options.tone ?? 'warning',
      confirmLabel: options.confirmLabel ?? 'Confirmer',
      cancelLabel: options.cancelLabel ?? 'Annuler',
    };
    return new Promise<boolean>(resolve => {
      this.queue.push({ dialog, resolve });
      this.sync();
    });
  }

  public settle(accepted: boolean): void {
    const head = this.queue.shift();
    this.sync();
    head?.resolve(accepted);
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private sync(): void {
    this.current = this.queue.length ? this.queue[0].dialog : null;
    for (const l of this.listeners) l();
  }
}

export const dialogService = new DialogService();
