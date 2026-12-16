/**
 * Service OOP de notifications empilées (Toast stack) avec déduplication et durée bornée.
 */

export type ToastTone = 'success' | 'error' | 'warn' | 'info';

export interface ToastItem {
  readonly id: string;
  readonly message: string;
  readonly tone: ToastTone;
  readonly durationMs: number;
  readonly createdAt: number;
  readonly count: number;
}

const MAX_TOASTS = 4;

export class ToastService {
  private items: ToastItem[] = [];
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly listeners = new Set<() => void>();

  public getItems(): readonly ToastItem[] {
    return this.items;
  }

  public push(message: string, tone: ToastTone = 'info', durationMs?: number): string {
    const ttl = durationMs ?? (tone === 'error' ? 5200 : tone === 'warn' ? 4200 : 3200);
    const existing = this.items.find(t => t.message === message && t.tone === tone);
    if (existing) {
      const updated: ToastItem = { ...existing, count: existing.count + 1, createdAt: Date.now(), durationMs: ttl };
      this.items = [...this.items.filter(t => t.id !== existing.id), updated];
      this.schedule(updated.id, ttl);
      this.emit();
      return updated.id;
    }

    const id = 'tst_' + Math.random().toString(36).slice(2, 9);
    const item: ToastItem = { id, message, tone, durationMs: ttl, createdAt: Date.now(), count: 1 };
    this.items = [...this.items, item];
    while (this.items.length > MAX_TOASTS) {
      const dropped = this.items.shift();
      if (dropped) this.clearTimer(dropped.id);
    }
    this.schedule(id, ttl);
    this.emit();
    return id;
  }

  public dismiss(id: string): void {
    this.clearTimer(id);
    const before = this.items.length;
    this.items = this.items.filter(t => t.id !== id);
    if (this.items.length !== before) this.emit();
  }

  public clear(): void {
    for (const id of this.timers.keys()) this.clearTimer(id);
    if (this.items.length) {
      this.items = [];
      this.emit();
    }
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private schedule(id: string, ttl: number): void {
    this.clearTimer(id);
    this.timers.set(id, setTimeout(() => this.dismiss(id), ttl));
  }

  private clearTimer(id: string): void {
    const t = this.timers.get(id);
    if (t !== undefined) {
      clearTimeout(t);
      this.timers.delete(id);
    }
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}

export const toastService = new ToastService();
