import { beforeEach, describe, expect, it, vi } from 'vitest';
import { computeOfflineProductProjections } from '@/lib/offline-stock-helpers';
import type { Product } from '@/types';
import type { PendingOfflineReservation } from '../offline-reservation-service';

const memoryAsyncStore = new Map<string, string>();
const memoryMetaStore = new Map<string, string>();

const netInfoMock = vi.hoisted(() => ({
  isConnected: true,
  isInternetReachable: true,
}));

const firestoreMocks = vi.hoisted(() => ({
  getDocs: vi.fn(),
  runTransaction: vi.fn(),
  createReservationOrOrder: vi.fn(),
  syncCustomerContactInfo: vi.fn(),
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (k: string) => memoryAsyncStore.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      memoryAsyncStore.set(k, v);
    }),
    removeItem: vi.fn(async (k: string) => {
      memoryAsyncStore.delete(k);
    }),
  },
}));

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    fetch: vi.fn(async () => ({
      isConnected: netInfoMock.isConnected,
      isInternetReachable: netInfoMock.isInternetReachable,
    })),
  },
}));

vi.mock('@/lib/firebase', () => ({
  auth: {
    currentUser: { uid: 'user-1', email: 'cajero@test.com' },
  },
  db: {},
}));

vi.mock('@/lib/native-kv-storage', () => ({
  metaKVStorage: {
    isSyncCapable: true,
    getItem: vi.fn(async (k: string) => memoryMetaStore.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      memoryMetaStore.set(k, v);
    }),
    removeItem: vi.fn(async (k: string) => {
      memoryMetaStore.delete(k);
    }),
    getItemSync: vi.fn((k: string) => memoryMetaStore.get(k) ?? null),
    setItemSync: vi.fn((k: string, v: string) => {
      memoryMetaStore.set(k, v);
    }),
    removeItemSync: vi.fn((k: string) => {
      memoryMetaStore.delete(k);
    }),
  },
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: any, name: string) => ({ __col: name })),
  doc: vi.fn((_colOrDb: any, id?: string) => ({ id: id || 'auto-id' })),
  query: vi.fn((...args: any[]) => ({ args })),
  where: vi.fn((...args: any[]) => ({ where: args })),
  orderBy: vi.fn((...args: any[]) => ({ orderBy: args })),
  limit: vi.fn((n: number) => ({ limit: n })),
  startAfter: vi.fn((d: any) => ({ startAfter: d })),
  getDocs: firestoreMocks.getDocs,
  runTransaction: firestoreMocks.runTransaction,
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
}));

describe('Offline Reservations & Customer Catalog Offline Sync', () => {
  beforeEach(() => {
    memoryAsyncStore.clear();
    memoryMetaStore.clear();
    netInfoMock.isConnected = true;
    netInfoMock.isInternetReachable = true;
    vi.clearAllMocks();
  });

  it('projects pending offline reservations onto reservedStock without affecting orders', () => {
    const p1: Product = {
      id: 'prod-1',
      name: 'Camisa',
      category: 'Ropa',
      sku: 'CAM-1',
      price: 50,
      suggestedPrice: 50,
      minSalePrice: 30,
      costPrice: 25,
      stock: { 'b-1': 10 },
      reservedStock: { 'b-1': 1 },
      accountId: 'acc-1',
      active: true,
    };

    const base = new Map<string, Product>([['prod-1', p1]]);

    const pendingReservations: PendingOfflineReservation[] = [
      {
        id: 'off_res_1',
        offlineId: 'off_res_1',
        accountId: 'acc-1',
        branchId: 'b-1',
        userId: 'user-1',
        timestamp: 1000,
        retryCount: 0,
        payload: {
          accountId: 'acc-1',
          branchId: 'b-1',
          type: 'reservation',
          items: [{ productId: 'prod-1', productName: 'Camisa', quantity: 3, price: 50 }],
          total: 150,
          depositAmount: 50,
          paymentMethod: 'efectivo',
          customer: { name: 'Ana' },
          userProfile: { uid: 'user-1', displayName: 'Cajero', email: 'c@test.com' },
        },
      },
      {
        id: 'off_ord_1',
        offlineId: 'off_ord_1',
        accountId: 'acc-1',
        branchId: 'b-1',
        userId: 'user-1',
        timestamp: 2000,
        retryCount: 0,
        payload: {
          accountId: 'acc-1',
          branchId: 'b-1',
          type: 'order',
          items: [{ productId: 'prod-1', productName: 'Camisa', quantity: 2, price: 50 }],
          total: 100,
          depositAmount: 0,
          paymentMethod: 'efectivo',
          customer: { name: 'Luis' },
          userProfile: { uid: 'user-1', displayName: 'Cajero', email: 'c@test.com' },
        },
      },
    ];

    const res = computeOfflineProductProjections(base, [], [], 'b-1', 'acc-1', pendingReservations);
    const projected = res.overlayProducts.get('prod-1');
    expect(projected?.reservedStock?.['b-1']).toBe(4);
    expect(projected?.stock).toEqual({ 'b-1': 10 });
  });

  it('enqueues, retrieves by identity, and cancels offline reservations', async () => {
    const {
      enqueueOfflineReservation,
      getOfflineReservationQueueForIdentity,
      cancelPendingOfflineReservation,
    } = await import('../offline-reservation-service');

    const queued = await enqueueOfflineReservation({
      accountId: 'acc-1',
      branchId: 'b-1',
      type: 'reservation',
      items: [{ productId: 'prod-1', productName: 'Camisa', quantity: 2, price: 50 }],
      total: 100,
      depositAmount: 20,
      paymentMethod: 'efectivo',
      customer: { name: 'Carlos Perez' },
      userProfile: { uid: 'user-1', displayName: 'Cajero', email: 'c@test.com' },
    });

    const list = await getOfflineReservationQueueForIdentity('user-1', 'acc-1');
    expect(list).toHaveLength(1);
    expect(list[0].offlineId).toBe(queued.offlineId);

    const otherList = await getOfflineReservationQueueForIdentity('user-2', 'acc-1');
    expect(otherList).toHaveLength(0);

    const removed = await cancelPendingOfflineReservation(queued.offlineId);
    expect(removed).toBe(true);
    expect(await getOfflineReservationQueueForIdentity('user-1', 'acc-1')).toHaveLength(0);
  });

  it('syncCustomersCatalog caches registered customers plus historical sales/reservations clients and serves them offline', async () => {
    firestoreMocks.getDocs
      .mockResolvedValueOnce({
        empty: false,
        docs: [
          {
            id: 'cust-1',
            data: () => ({
              name: 'María López',
              documentNumber: '12345678',
              phone: '999888777',
              accountId: 'acc-1',
            }),
          },
          {
            id: 'cust-2',
            data: () => ({
              name: 'Carlos Ruiz',
              documentNumber: '87654321',
              phone: '988777666',
              accountId: 'acc-1',
            }),
          },
        ],
      })
      .mockResolvedValueOnce({
        empty: false,
        docs: [
          {
            id: 'sale-1',
            data: () => ({
              customerName: 'Público General',
            }),
          },
          {
            id: 'sale-2',
            data: () => ({
              customerName: 'Jorge Mendoza',
              customerDocNumber: '44556677',
              customer: { name: 'Jorge Mendoza', documentNumber: '44556677', phone: '911222333' },
            }),
          },
        ],
      })
      .mockResolvedValueOnce({
        empty: false,
        docs: [
          {
            id: 'res-1',
            data: () => ({
              customerName: 'Lucía Paredes',
              customerPhone: '955444333',
            }),
          },
        ],
      })
      .mockResolvedValueOnce({
        empty: true,
        docs: [],
      });

    const { syncCustomersCatalog, getCustomers } = await import('../crm-operations-service');

    const synced = await syncCustomersCatalog('acc-1');
    expect(synced.map((c) => c.name)).toEqual([
      'Carlos Ruiz',
      'Jorge Mendoza',
      'Lucía Paredes',
      'María López',
    ]);

    // Go offline and verify getCustomers returns cached customers + supports search
    netInfoMock.isConnected = false;
    netInfoMock.isInternetReachable = false;

    const allOffline = await getCustomers('acc-1');
    expect(allOffline).toHaveLength(4);

    const filteredOffline = await getCustomers('acc-1', '12345678');
    expect(filteredOffline).toHaveLength(1);
    expect(filteredOffline[0].name).toBe('María López');

    const historicalOffline = await getCustomers('acc-1', 'Jorge');
    expect(historicalOffline).toHaveLength(1);
    expect(historicalOffline[0].phone).toBe('911222333');
  });
});
