import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { FlashList, type ContentStyle } from '@shopify/flash-list';
import {
  Coins,
  FileText,
  PlusCircle,
  Receipt,
  Search,
  Users,
  X,
} from 'lucide-react-native';
import { SectionHeading } from '@/components/ui';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { formatPEN, ui } from '@/lib/theme';
import type { CustomerData, ReservationOrder } from '@/services/crm-operations-service';
import { operationsStyles as styles } from './operationsStyles';

const ListGap16 = () => <View style={styles.listSeparator16} />;

interface CustomerCardItemProps {
  cust: CustomerData;
  pendingReservationBalance?: number;
  onCollectDebt: (cust: CustomerData) => void;
  onOpenDetail: (cust: CustomerData) => void;
}

const CustomerCardItem = React.memo<CustomerCardItemProps>(
  ({ cust, pendingReservationBalance = 0, onCollectDebt, onOpenDetail }) => {
    const debt = Number(cust.currentDebt) || 0;
    const credits = Number(cust.credits) || 0;
    const creditLim = Number(cust.maxCreditLimit ?? cust.creditLimit) || 0;
    const debtRatio = creditLim > 0 ? Math.min(1, debt / creditLim) : 0;

    return (
      <TouchableOpacity
        activeOpacity={0.85}
        style={styles.customerCard}
        onPress={() => onOpenDetail(cust)}
        accessibilityRole="button"
        accessibilityLabel={`Ver detalle de ${cust.name}`}
      >
        <View style={styles.customerTop}>
          <View style={{ flex: 1 }}>
            <Text style={styles.customerName}>{cust.name}</Text>
            <Text style={styles.customerDoc}>
              {cust.documentType || 'DOC'}: {cust.documentNumber || 'Sin número'}
              {cust.phone ? ` • Tel: ${cust.phone}` : ''}
            </Text>
          </View>

          {debt > 0 ? (
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={styles.debtLabel}>DEUDA ACTIVA</Text>
              <Text style={styles.debtValue}>{formatPEN(debt)}</Text>
            </View>
          ) : pendingReservationBalance > 0 ? (
            <View style={{ alignItems: 'flex-end' }}>
              <View style={[styles.cleanDebtBadge, { backgroundColor: '#FEF3C7' }]}>
                <Text style={[styles.cleanDebtText, { color: '#92400E' }]}>RESERVA PEND.</Text>
              </View>
              <Text style={{ fontSize: 12, fontWeight: '700', color: '#92400E', marginTop: 2 }}>
                Saldo: {formatPEN(pendingReservationBalance)}
              </Text>
            </View>
          ) : (
            <View style={styles.cleanDebtBadge}>
              <Text style={styles.cleanDebtText}>AL DÍA</Text>
            </View>
          )}
        </View>

        {credits > 0 && (
          <View style={styles.creditWalletRow}>
            <Coins size={13} color={ui.primary} />
            <Text style={styles.creditWalletText}>
              Créditos a favor: {formatPEN(credits)}
            </Text>
          </View>
        )}

        <View style={styles.creditLineBox}>
          <View style={styles.creditLineLabels}>
            <Text style={styles.creditLineText}>
              Línea: {creditLim > 0 ? formatPEN(creditLim) : 'Sin límite'}
            </Text>
            {creditLim > 0 && (
              <Text style={styles.creditLineText}>
                Uso: {Math.round(debtRatio * 100)}%
              </Text>
            )}
          </View>
          {creditLim > 0 && (
            <View style={styles.progressBarBg}>
              <View
                style={[
                  styles.progressBarFill,
                  {
                    width: `${debtRatio * 100}%`,
                    backgroundColor:
                      debtRatio > 0.8
                        ? ui.danger
                        : debtRatio > 0.5
                        ? ui.warning
                        : ui.primary,
                  },
                ]}
              />
            </View>
          )}
        </View>

        <View style={styles.customerActionsRow}>
          <TouchableOpacity
            style={styles.detailButton}
            onPress={() => onOpenDetail(cust)}
          >
            <FileText size={15} color={ui.primary} />
            <Text style={styles.detailButtonText}>Detalle y Fiados</Text>
          </TouchableOpacity>
          {debt > 0 && (
            <TouchableOpacity
              style={styles.abonoButton}
              onPress={() => onCollectDebt(cust)}
            >
              <Receipt size={15} color={ui.onPrimary} />
              <Text style={styles.abonoButtonText}>Cobrar Abono</Text>
            </TouchableOpacity>
          )}
        </View>
      </TouchableOpacity>
    );
  }
);

interface CrmListHeaderProps {
  totalDebt: number;
  debtorsCount: number;
  totalCustomers: number;
  customerSearch: string;
  onChangeSearch: (text: string) => void;
  onClearSearch: () => void;
  customerFilter: 'all' | 'with_debt' | 'no_debt';
  onChangeFilter: (next: 'all' | 'with_debt' | 'no_debt') => void;
  onOpenNewCustomer: () => void;
}

const CrmListHeader = React.memo<CrmListHeaderProps>(({
  totalDebt,
  debtorsCount,
  totalCustomers,
  customerSearch,
  onChangeSearch,
  onClearSearch,
  customerFilter,
  onChangeFilter,
  onOpenNewCustomer,
}) => (
  <View style={styles.crmHeaderWrapper}>
    <SectionHeading title="Cartera de clientes" subtitle="Saldos pendientes y directorio" />
    <View style={styles.kpiRow}>
      <View style={[styles.kpiCard, { borderColor: ui.warning }]}>
        <Text style={styles.kpiLabel}>TOTAL POR COBRAR</Text>
        <Text style={[styles.kpiValue, { color: ui.warning }]}>
          {formatPEN(totalDebt)}
        </Text>
        <Text style={styles.kpiSub}>{debtorsCount} clientes con deuda</Text>
      </View>

      <View style={[styles.kpiCard, { borderColor: ui.primary }]}>
        <Text style={styles.kpiLabel}>DIRECTORIO</Text>
        <Text style={[styles.kpiValue, { color: ui.primary }]}>
          {totalCustomers}
        </Text>
        <Text style={styles.kpiSub}>Clientes registrados</Text>
      </View>
    </View>

    <View style={styles.searchRow}>
      <View style={styles.searchBox}>
        <Search size={18} color={ui.textMuted} />
        <TextInput
          style={styles.searchInput}
          placeholder="Nombre, DNI o RUC"
          placeholderTextColor={ui.textMuted}
          value={customerSearch}
          accessibilityLabel="Buscar cliente por nombre, DNI o RUC"
          onChangeText={onChangeSearch}
        />
        {customerSearch.length > 0 && (
          <TouchableOpacity
            onPress={onClearSearch}
            style={styles.iconButton}
            accessibilityRole="button"
            accessibilityLabel="Borrar búsqueda de clientes"
          >
            <X size={16} color={ui.textMuted} />
          </TouchableOpacity>
        )}
      </View>

      <TouchableOpacity
        style={styles.iconAddButton}
        onPress={onOpenNewCustomer}
        accessibilityRole="button"
        accessibilityLabel="Agregar cliente"
      >
        <PlusCircle size={22} color={ui.onPrimary} />
      </TouchableOpacity>
    </View>

    <View style={styles.chipRow}>
      <TouchableOpacity
        style={[styles.filterChip, customerFilter === 'all' && styles.filterChipActive]}
        onPress={() => onChangeFilter('all')}
        accessibilityRole="button"
        accessibilityState={{ selected: customerFilter === 'all' }}
        accessibilityLabel="Ver todos los clientes"
      >
        <Text style={[styles.filterChipText, customerFilter === 'all' && styles.filterChipTextActive]}>
          Todos ({totalCustomers})
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={[styles.filterChip, customerFilter === 'with_debt' && styles.filterChipActive]}
        onPress={() => onChangeFilter('with_debt')}
        accessibilityRole="button"
        accessibilityState={{ selected: customerFilter === 'with_debt' }}
        accessibilityLabel="Ver clientes con deuda"
      >
        <Text
          style={[
            styles.filterChipText,
            customerFilter === 'with_debt' && styles.filterChipTextActive,
          ]}
        >
          Con Deuda ({debtorsCount})
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={[styles.filterChip, customerFilter === 'no_debt' && styles.filterChipActive]}
        onPress={() => onChangeFilter('no_debt')}
        accessibilityRole="button"
        accessibilityState={{ selected: customerFilter === 'no_debt' }}
        accessibilityLabel="Ver clientes sin deuda"
      >
        <Text
          style={[
            styles.filterChipText,
            customerFilter === 'no_debt' && styles.filterChipTextActive,
          ]}
        >
          Sin Deuda
        </Text>
      </TouchableOpacity>
    </View>
  </View>
));

export interface CrmTabViewProps {
  customers: CustomerData[];
  reservations?: ReservationOrder[];
  loadingCustomers: boolean;
  listContentContainerStyle: ContentStyle;
  onOpenNewCustomer: () => void;
  onCollectDebt: (cust: CustomerData) => void;
  onOpenDetail: (cust: CustomerData) => void;
}

export const CrmTabView = React.memo<CrmTabViewProps>(({
  customers,
  reservations = [],
  loadingCustomers,
  listContentContainerStyle,
  onOpenNewCustomer,
  onCollectDebt,
  onOpenDetail,
}) => {
  const [customerSearch, setCustomerSearch] = useState<string>('');
  const debouncedCustomerSearch = useDebouncedValue(customerSearch, 150);
  const [customerFilter, setCustomerFilter] = useState<'all' | 'with_debt' | 'no_debt'>('all');

  const pendingReservationByKey = useMemo(() => {
    const byId = new Map<string, number>();
    const byDoc = new Map<string, number>();
    const byName = new Map<string, number>();
    for (const r of reservations) {
      if (!r || r.status === 'cancelled' || r.status === 'completed') continue;
      const totalVal = Number(r.total) || 0;
      const depVal = Number(r.depositAmount) || 0;
      const rem =
        r.remainingAmount !== undefined
          ? Math.max(0, Number(r.remainingAmount) || 0)
          : Math.max(0, totalVal - depVal);
      if (rem <= 0) continue;

      const cId = r.customerId || r.customer?.id;
      if (cId && !String(cId).startsWith('derived_')) {
        byId.set(cId, (byId.get(cId) || 0) + rem);
      }
      const doc = String(r.customerDocument || r.customer?.documentNumber || '')
        .trim()
        .toLowerCase();
      if (doc) {
        byDoc.set(doc, (byDoc.get(doc) || 0) + rem);
      }
      const name = String(r.customerName || r.customer?.name || '')
        .trim()
        .toLowerCase();
      if (name) {
        byName.set(name, (byName.get(name) || 0) + rem);
      }
    }
    return { byId, byDoc, byName };
  }, [reservations]);

  const getPendingResBalance = useCallback(
    (c: CustomerData): number => {
      if (c.id && pendingReservationByKey.byId.has(c.id)) {
        return pendingReservationByKey.byId.get(c.id) || 0;
      }
      const doc = String(c.documentNumber || (c as any).dni || (c as any).ruc || '')
        .trim()
        .toLowerCase();
      if (doc && pendingReservationByKey.byDoc.has(doc)) {
        return pendingReservationByKey.byDoc.get(doc) || 0;
      }
      const name = String(c.name || '').trim().toLowerCase();
      if (name && pendingReservationByKey.byName.has(name)) {
        return pendingReservationByKey.byName.get(name) || 0;
      }
      return 0;
    },
    [pendingReservationByKey]
  );

  const handleClearSearch = useCallback(() => {
    setCustomerSearch('');
  }, []);

  const filteredCustomers = useMemo(() => {
    const term = debouncedCustomerSearch.trim().toLowerCase();
    return customers.filter((c) => {
      const debt = Number(c.currentDebt) || 0;
      const resBalance = getPendingResBalance(c);
      const hasPending = debt > 0 || resBalance > 0;
      if (customerFilter === 'with_debt' && !hasPending) return false;
      if (customerFilter === 'no_debt' && hasPending) return false;
      if (!term) return true;
      const name = (c.name || '').toLowerCase();
      const docNum = (c.documentNumber || '').toLowerCase();
      const phone = (c.phone || '').toLowerCase();
      return name.includes(term) || docNum.includes(term) || phone.includes(term);
    });
  }, [customers, customerFilter, debouncedCustomerSearch, getPendingResBalance]);

  const kpisCartera = useMemo(() => {
    let totalDebt = 0;
    let debtorsCount = 0;
    customers.forEach((c) => {
      const debt = Number(c.currentDebt) || 0;
      const resBalance = getPendingResBalance(c);
      if (debt > 0 || resBalance > 0) {
        totalDebt += debt + resBalance;
        debtorsCount += 1;
      }
    });
    return {
      totalDebt: Math.round(totalDebt * 100) / 100,
      debtorsCount,
      totalCustomers: customers.length,
    };
  }, [customers, getPendingResBalance]);

  const customerKeyExtractor = useCallback(
    (item: CustomerData, index: number) => item.id || `cust_${index}`,
    []
  );
  const getCustomerItemType = useCallback(
    (item: CustomerData) => ((Number(item.currentDebt) || 0) > 0 ? 'debtor' : 'clear'),
    []
  );
  const renderCustomerItem = useCallback(
    ({ item }: { item: CustomerData }) => (
      <CustomerCardItem
        cust={item}
        pendingReservationBalance={getPendingResBalance(item)}
        onCollectDebt={onCollectDebt}
        onOpenDetail={onOpenDetail}
      />
    ),
    [getPendingResBalance, onCollectDebt, onOpenDetail]
  );

  const listHeaderElement = (
    <CrmListHeader
      totalDebt={kpisCartera.totalDebt}
      debtorsCount={kpisCartera.debtorsCount}
      totalCustomers={kpisCartera.totalCustomers}
      customerSearch={customerSearch}
      onChangeSearch={setCustomerSearch}
      onClearSearch={handleClearSearch}
      customerFilter={customerFilter}
      onChangeFilter={setCustomerFilter}
      onOpenNewCustomer={onOpenNewCustomer}
    />
  );

  const listEmptyElement = useMemo(() => {
    if (loadingCustomers) {
      return <ActivityIndicator color={ui.primary} style={{ marginVertical: 30 }} />;
    }
    return (
      <View style={styles.emptyContainer}>
        <Users size={40} color={ui.textMuted} />
        <Text style={styles.emptyText}>No se encontraron clientes en esta vista.</Text>
      </View>
    );
  }, [loadingCustomers]);

  return (
    <View style={{ flex: 1 }}>
      <FlashList
        data={filteredCustomers}
        renderItem={renderCustomerItem}
        keyExtractor={customerKeyExtractor}
        getItemType={getCustomerItemType}
        estimatedItemSize={155}
        contentContainerStyle={listContentContainerStyle}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        ItemSeparatorComponent={ListGap16}
        ListHeaderComponent={listHeaderElement}
        ListEmptyComponent={listEmptyElement}
      />
    </View>
  );
});
