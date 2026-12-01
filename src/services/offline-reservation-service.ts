import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { auth } from '@/lib/firebase';
import { withTimeout } from '@/lib/online-guard';
import {
  createReservationOrOrder,
  syncCustomerContactInfo,
  type CreateReservationOrderParams,
} from './crm-operations-service';

export const OFFLINE_RESERVATIONS_KEY = 'ventify_offline_reservations_v1';
export const OFFLINE_RESERVATIONS_QUARANTINE_KEY = 'ventify_offline_reservations_quarantine_v1';
export const MAX_RESERVATION_RETRIES = 5;
export const RESERVATION_SYNC_ITEM_TIMEOUT_MS = 25_000;

export interface PendingOfflineReservation {
  id: string;
  offlineId: string;
  accountId: string;
  branchId: string;
  userId: string;
  payload: CreateReservationOrderParams;
  syncCustomerPhone?: {
    customerId?: string;
    name: string;
    documentNumber?: string;
    dni?: string;
    ruc?: string;
    phone: string;
  };
  timestamp: number;
  retryCount: number;
  nextRetryAt?: number;
  lastErrorReason?: string;
}

export type QuarantinedOfflineReservation = PendingOfflineReservation & {
  quarantinedAt: number;
  quarantineReason: string;
};

export interface ReservationSyncResult {
  total: number;
  processed: number;
  successful: number;
  quarantined: number;
  failed: number;
  errors: Array<{ offlineId: string; reason: string }>;
}

export interface OfflineReservationChangeEvent {
  type: 'enqueued' | 'item_synced' | 'synced' | 'updated';
  queueCount: number;
  items: PendingOfflineReservation[];
  successful?: number;
}

type ReservationQueueListener = (event: OfflineReservationChangeEvent) => void;

const isPermanentReservationError = (errOrReason: any): boolean => {
  const code = String(errOrReason?.code || '').toLowerCase();
  const lower = String(errOrReason?.message || errOrReason || '').toLowerCase();
  return (
    code === 'permission-denied' ||
    lower.includes('permission-denied') ||
    lower.includes('missing or insufficient permissions') ||
    lower.includes('permiso') ||
    lower.includes('no pertenece a esta cuenta') ||
    lower.includes('stock insuficiente') ||
    lower.includes('no se encontró el producto') ||
    lower.includes('adelanto no puede superar') ||
    lower.includes('parámetros de cuenta') ||
    lower.includes('caja cerrada') ||
    lower.includes('ya está cerrada') ||
    lower.includes('sesión de caja')
  );
};

class OfflineReservationService {
  private queueMutex: Promise<unknown> = Promise.resolve();
  private queueCache: PendingOfflineReservation[] | null = null;
  private listeners = new Set<ReservationQueueListener>();
  private activeSyncPromise: Promise<ReservationSyncResult> | null = null;
  private resyncRequested = false;

  private runWithMutex<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.queueMutex.then(fn, fn);
    this.queueMutex = task.then(
      () => undefined,
      () => undefined
    );
    return task;
  }

  private emit(event: OfflineReservationChangeEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (err) {
        console.warn('[OfflineReservations] Listener error:', err);
      }
    }
  }

  subscribe(listener: ReservationQueueListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  cancelPendingWork(): void {
    this.resyncRequested = false;
  }

  private async loadQueueLocked(): Promise<PendingOfflineReservation[]> {
    if (this.queueCache !== null) {
      return [...this.queueCache];
    }
    const raw = await AsyncStorage.getItem(OFFLINE_RESERVATIONS_KEY);
    if (!raw) {
      this.queueCache = [];
      return [];
    }
    try {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : [];
      this.queueCache = list;
      return [...list];
    } catch {
      this.queueCache = [];
      return [];
    }
  }

  private async saveQueueLocked(queue: PendingOfflineReservation[]): Promise<void> {
    this.queueCache = [...queue];
    await AsyncStorage.setItem(OFFLINE_RESERVATIONS_KEY, JSON.stringify(queue));
  }

  private async loadQuarantineLocked(): Promise<QuarantinedOfflineReservation[]> {
    const raw = await AsyncStorage.getItem(OFFLINE_RESERVATIONS_QUARANTINE_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private async saveQuarantineLocked(list: QuarantinedOfflineReservation[]): Promise<void> {
    await AsyncStorage.setItem(OFFLINE_RESERVATIONS_QUARANTINE_KEY, JSON.stringify(list));
  }

  async getQueue(): Promise<PendingOfflineReservation[]> {
    return this.runWithMutex(() => this.loadQueueLocked());
  }

  async getQueueForIdentity(
    userId: string,
    accountId: string
  ): Promise<PendingOfflineReservation[]> {
    if (!userId || !accountId) return [];
    const queue = await this.getQueue();
    return queue.filter((q) => q.userId === userId && q.accountId === accountId);
  }

  async getQuarantinedForIdentity(
    userId: string,
    accountId: string
  ): Promise<QuarantinedOfflineReservation[]> {
    if (!userId || !accountId) return [];
    return this.runWithMutex(async () => {
      const list = await this.loadQuarantineLocked();
      return list.filter((q) => q.userId === userId && q.accountId === accountId);
    });
  }

  async enqueueReservation(
    params: CreateReservationOrderParams,
    syncCustomerPhone?: PendingOfflineReservation['syncCustomerPhone']
  ): Promise<PendingOfflineReservation> {
    const now = Date.now();
    const offlineId =
      params.offlineId || `off_res_${now}_${Math.random().toString(36).slice(2, 8)}`;
    const userId =
      auth.currentUser?.uid ||
      (params.userProfile?.uid && params.userProfile.uid !== 'user_pos'
        ? params.userProfile.uid
        : '') ||
      '';

    const item: PendingOfflineReservation = {
      id: offlineId,
      offlineId,
      accountId: params.accountId,
      branchId: params.branchId,
      userId,
      payload: {
        ...params,
        offlineId,
      },
      ...(syncCustomerPhone ? { syncCustomerPhone } : {}),
      timestamp: now,
      retryCount: 0,
    };

    const nextQueue = await this.runWithMutex(async () => {
      const queue = await this.loadQueueLocked();
      const filtered = queue.filter((q) => q.offlineId !== offlineId);
      filtered.push(item);
      await this.saveQueueLocked(filtered);
      return filtered;
    });

    this.emit({
      type: 'enqueued',
      queueCount: nextQueue.length,
      items: nextQueue,
    });

    return item;
  }

  async cancelPendingReservation(offlineId: string): Promise<boolean> {
    let removed = false;
    const nextQueue = await this.runWithMutex(async () => {
      const queue = await this.loadQueueLocked();
      const filtered = queue.filter((q) => q.offlineId !== offlineId && q.id !== offlineId);
      removed = filtered.length !== queue.length;
      if (removed) {
        await this.saveQueueLocked(filtered);
      }
      return filtered;
    });

    if (removed) {
      this.emit({
        type: 'updated',
        queueCount: nextQueue.length,
        items: nextQueue,
      });
    }
    return removed;
  }

  async retryQuarantinedReservation(offlineId: string): Promise<boolean> {
    let moved = false;
    const nextQueue = await this.runWithMutex(async () => {
      const quarantine = await this.loadQuarantineLocked();
      const target = quarantine.find((q) => q.offlineId === offlineId || q.id === offlineId);
      if (!target) return await this.loadQueueLocked();

      const nextQuarantine = quarantine.filter(
        (q) => q.offlineId !== offlineId && q.id !== offlineId
      );
      await this.saveQuarantineLocked(nextQuarantine);

      const queue = await this.loadQueueLocked();
      const { quarantinedAt: _qa, quarantineReason: _qr, ...restored } = target;
      restored.retryCount = 0;
      restored.nextRetryAt = undefined;
      restored.lastErrorReason = undefined;
      queue.push(restored);
      await this.saveQueueLocked(queue);
      moved = true;
      return queue;
    });

    if (moved) {
      this.emit({
        type: 'updated',
        queueCount: nextQueue.length,
        items: nextQueue,
      });
    }
    return moved;
  }

  async removeQuarantinedReservation(offlineId: string): Promise<boolean> {
    return this.runWithMutex(async () => {
      const quarantine = await this.loadQuarantineLocked();
      const filtered = quarantine.filter(
        (q) => q.offlineId !== offlineId && q.id !== offlineId
      );
      if (filtered.length === quarantine.length) return false;
      await this.saveQuarantineLocked(filtered);
      return true;
    });
  }

  async processQueue(options?: {
    accountId?: string;
    force?: boolean;
  }): Promise<ReservationSyncResult> {
    if (this.activeSyncPromise) {
      if (options?.force) {
        this.resyncRequested = true;
      }
      return this.activeSyncPromise;
    }

    const execute = async (): Promise<ReservationSyncResult> => {
      const net = await NetInfo.fetch().catch(() => null);
      const isOnline = Boolean(net?.isConnected && net?.isInternetReachable !== false);
      if (!isOnline) {
        return { total: 0, processed: 0, successful: 0, quarantined: 0, failed: 0, errors: [] };
      }

      const currentUser = auth.currentUser;
      if (!currentUser) {
        return { total: 0, processed: 0, successful: 0, quarantined: 0, failed: 0, errors: [] };
      }

      const queue = await this.getQueue();
      const now = Date.now();
      const targetAccountId = options?.accountId;
      const force = Boolean(options?.force);

      const eligible = queue.filter((item) => {
        if (item.userId && item.userId !== currentUser.uid) return false;
        if (targetAccountId && item.accountId !== targetAccountId) return false;
        if (!force && item.nextRetryAt && item.nextRetryAt > now) return false;
        return true;
      });

      if (eligible.length === 0) {
        return { total: 0, processed: 0, successful: 0, quarantined: 0, failed: 0, errors: [] };
      }

      let successful = 0;
      let quarantined = 0;
      let failed = 0;
      const errors: Array<{ offlineId: string; reason: string }> = [];

      for (const item of eligible) {
        try {
          await withTimeout(
            createReservationOrOrder({
              ...item.payload,
              offlineId: item.offlineId,
            }),
            RESERVATION_SYNC_ITEM_TIMEOUT_MS,
            'Tiempo de espera agotado al sincronizar reserva.'
          );

          if (item.syncCustomerPhone?.name || item.payload.customer?.name) {
            const cust = item.syncCustomerPhone || item.payload.customer;
            const rawDoc = (cust as any)?.documentNumber || '';
            const digits = rawDoc.replace(/\D/g, '');
            void syncCustomerContactInfo({
              accountId: item.accountId,
              customerId: (cust as any)?.customerId || (cust as any)?.id,
              name: cust?.name,
              documentNumber: rawDoc || undefined,
              dni: (cust as any)?.dni || (digits.length === 8 ? digits : undefined),
              ruc: (cust as any)?.ruc || (digits.length === 11 ? digits : undefined),
              phone: cust?.phone,
            });
          }

          const remainingQueue = await this.runWithMutex(async () => {
            const cur = await this.loadQueueLocked();
            const next = cur.filter((q) => q.offlineId !== item.offlineId);
            await this.saveQueueLocked(next);
            return next;
          });

          successful += 1;
          this.emit({
            type: 'item_synced',
            queueCount: remainingQueue.length,
            items: remainingQueue,
          });
        } catch (err: any) {
          const reason = err?.message || 'Error desconocido al sincronizar reserva.';
          const nextRetries = (item.retryCount || 0) + 1;
          const shouldQuarantine =
            nextRetries >= MAX_RESERVATION_RETRIES || isPermanentReservationError(err);

          if (shouldQuarantine) {
            quarantined += 1;
            const remainingQueue = await this.runWithMutex(async () => {
              const cur = await this.loadQueueLocked();
              const next = cur.filter((q) => q.offlineId !== item.offlineId);
              await this.saveQueueLocked(next);

              const quar = await this.loadQuarantineLocked();
              const filteredQuar = quar.filter((q) => q.offlineId !== item.offlineId);
              filteredQuar.push({
                ...item,
                retryCount: nextRetries,
                lastErrorReason: reason,
                quarantinedAt: Date.now(),
                quarantineReason: reason,
              });
              await this.saveQuarantineLocked(filteredQuar);
              return next;
            });
            this.emit({
              type: 'updated',
              queueCount: remainingQueue.length,
              items: remainingQueue,
            });
          } else {
            failed += 1;
            const backoffMs = Math.min(30_000 * Math.pow(2, nextRetries - 1), 15 * 60_000);
            const remainingQueue = await this.runWithMutex(async () => {
              const cur = await this.loadQueueLocked();
              const next = cur.map((q) =>
                q.offlineId === item.offlineId
                  ? {
                      ...q,
                      retryCount: nextRetries,
                      nextRetryAt: Date.now() + backoffMs,
                      lastErrorReason: reason,
                    }
                  : q
              );
              await this.saveQueueLocked(next);
              return next;
            });
            this.emit({
              type: 'updated',
              queueCount: remainingQueue.length,
              items: remainingQueue,
            });
          }
          errors.push({ offlineId: item.offlineId, reason });
        }
      }

      const finalQueue = await this.getQueue();
      this.emit({
        type: 'synced',
        queueCount: finalQueue.length,
        items: finalQueue,
        successful,
      });

      return {
        total: eligible.length,
        processed: eligible.length,
        successful,
        quarantined,
        failed,
        errors,
      };
    };

    this.activeSyncPromise = execute().finally(() => {
      this.activeSyncPromise = null;
      if (this.resyncRequested) {
        this.resyncRequested = false;
        void this.processQueue(options);
      }
    });

    return this.activeSyncPromise;
  }
}

export const offlineReservationService = new OfflineReservationService();

export const enqueueOfflineReservation = (
  params: CreateReservationOrderParams,
  syncCustomerPhone?: PendingOfflineReservation['syncCustomerPhone']
) => offlineReservationService.enqueueReservation(params, syncCustomerPhone);

export const getOfflineReservationQueue = () => offlineReservationService.getQueue();

export const getOfflineReservationQueueForIdentity = (userId: string, accountId: string) =>
  offlineReservationService.getQueueForIdentity(userId, accountId);

export const getQuarantinedReservationsForIdentity = (userId: string, accountId: string) =>
  offlineReservationService.getQuarantinedForIdentity(userId, accountId);

export const retryQuarantinedReservation = (offlineId: string) =>
  offlineReservationService.retryQuarantinedReservation(offlineId);

export const removeQuarantinedReservation = (offlineId: string) =>
  offlineReservationService.removeQuarantinedReservation(offlineId);

export const cancelPendingOfflineReservation = (offlineId: string) =>
  offlineReservationService.cancelPendingReservation(offlineId);

export const processOfflineReservationQueue = (options?: {
  accountId?: string;
  force?: boolean;
}) => offlineReservationService.processQueue(options);

export const subscribeOfflineReservationChanges = (listener: ReservationQueueListener) =>
  offlineReservationService.subscribe(listener);
