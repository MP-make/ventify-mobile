import React, { useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { ChevronDown, ChevronUp, Minus, Plus, Tag, Trash2 } from 'lucide-react-native';
import { formatPEN, ui } from '@/lib/theme';
import { resolveCartItemMinPrice } from '@/lib/product-search';
import type { CartItem } from '@/types';

export interface CheckoutDiscountSectionProps {
  itemsCount: number;
  cartSubtotal: number;
  discountAmount: number;
  shippingAmount: number;
  displayTotal: number;
  canEditDiscount: boolean;
  onApplyDiscount: (clampedAmount: number, nextTotal: number) => void;
  items?: CartItem[];
  canEditItems?: boolean;
  canModifyPrice?: boolean;
  enableMinSalePrice?: boolean;
  onUpdateItemQuantity?: (cartItemId: string, newQty: number) => void;
  onUpdateItemPrice?: (cartItemId: string, newPrice: number) => boolean;
  onRemoveItem?: (cartItemId: string) => void;
}

/**
 * Total summary card & expandable manual global discount editor.
 * Typing the discount input stays local until Aplicar/Quitar is pressed.
 */
export const CheckoutDiscountSection = React.memo<CheckoutDiscountSectionProps>(({
  itemsCount,
  cartSubtotal,
  discountAmount,
  shippingAmount,
  displayTotal,
  canEditDiscount,
  onApplyDiscount,
  items = [],
  canEditItems = true,
  canModifyPrice = true,
  enableMinSalePrice = false,
  onUpdateItemQuantity,
  onUpdateItemPrice,
  onRemoveItem,
}) => {
  const [discountInputStr, setDiscountInputStr] = useState<string>(
    discountAmount > 0 ? String(discountAmount) : ''
  );
  const [showDiscountEditor, setShowDiscountEditor] = useState<boolean>(false);
  const [showItemsEditor, setShowItemsEditor] = useState<boolean>(false);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    setDiscountInputStr(discountAmount > 0 ? String(discountAmount) : '');
    setShowDiscountEditor(false);
  }, [discountAmount]);

  useEffect(() => {
    setPriceDrafts((prev) => {
      const next: Record<string, string> = {};
      for (const it of items) {
        next[it.id] = prev[it.id] !== undefined ? prev[it.id] : Number(it.price || 0).toFixed(2);
      }
      return next;
    });
  }, [items]);

  const commitItemPrice = (item: CartItem) => {
    if (!onUpdateItemPrice) return;
    const raw = (priceDrafts[item.id] ?? '').replace(',', '.').trim();
    const parsed = parseFloat(raw);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setPriceDrafts((prev) => ({ ...prev, [item.id]: Number(item.price || 0).toFixed(2) }));
      return;
    }
    const minPrice = enableMinSalePrice ? resolveCartItemMinPrice(item) : 0;
    if (enableMinSalePrice && minPrice > 0 && parsed < minPrice) {
      Alert.alert(
        'Precio mínimo',
        `El precio mínimo permitido para "${item.name}" es ${formatPEN(minPrice)}.`
      );
      setPriceDrafts((prev) => ({ ...prev, [item.id]: Number(item.price || 0).toFixed(2) }));
      return;
    }
    const ok = onUpdateItemPrice(item.id, Math.round(parsed * 100) / 100);
    if (!ok) {
      setPriceDrafts((prev) => ({ ...prev, [item.id]: Number(item.price || 0).toFixed(2) }));
    } else {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
  };

  return (
    <>
      <View style={styles.checkoutTotalCardCompact}>
        <View style={{ flex: 1 }}>
          <Text style={styles.checkoutTotalLabelCompact}>Total a cobrar</Text>
          <Text style={styles.checkoutTotalItemsCompact}>
            {itemsCount} {itemsCount === 1 ? 'producto' : 'productos'}
            {discountAmount > 0 ? ` · Desc: -${formatPEN(discountAmount)}` : ''}
          </Text>
          {shippingAmount > 0 && (
            <Text style={styles.checkoutTotalItemsCompact}>
              Envío: {formatPEN(shippingAmount)}
            </Text>
          )}
          {canEditDiscount ? (
            <TouchableOpacity
              style={styles.discountTogglePill}
              onPress={() => {
                setDiscountInputStr(discountAmount > 0 ? String(discountAmount) : '');
                setShowDiscountEditor((prev) => !prev);
              }}
              accessibilityRole="button"
              accessibilityLabel={
                discountAmount > 0 ? 'Editar descuento global' : 'Agregar descuento global'
              }
            >
              <Tag size={12} color={ui.primary} />
              <Text style={styles.discountToggleText}>
                {discountAmount > 0 ? 'Editar descuento' : '+ Descuento'}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
        <TouchableOpacity
          style={styles.totalExpandTrigger}
          onPress={() => {
            if (items.length === 0) return;
            setShowItemsEditor((prev) => !prev);
            Haptics.selectionAsync().catch(() => {});
          }}
          activeOpacity={0.75}
          disabled={items.length === 0}
          accessibilityRole="button"
          accessibilityLabel={
            showItemsEditor ? 'Ocultar productos seleccionados' : 'Ver o editar productos seleccionados'
          }
        >
          <Text style={styles.checkoutTotalValueCompact}>{formatPEN(displayTotal)}</Text>
          {items.length > 0 ? (
            <View style={styles.chevronPill}>
              {showItemsEditor ? (
                <ChevronUp size={16} color={ui.primary} />
              ) : (
                <ChevronDown size={16} color={ui.primary} />
              )}
            </View>
          ) : null}
        </TouchableOpacity>
      </View>

      {showItemsEditor && items.length > 0 ? (
        <View style={styles.itemsEditorCard}>
          <Text style={styles.itemsEditorHeader}>
            Productos en la venta ({items.length})
          </Text>
          {items.map((item, idx) => {
            const canEditThisPrice =
              canEditItems && canModifyPrice && Boolean(onUpdateItemPrice) && !item.isGift;
            const subtitleParts = [
              item.variantName || item.variant?.name,
              item.presentationName || item.presentation?.name,
            ].filter(Boolean);
            return (
              <View
                key={item.id}
                style={[styles.itemRow, idx > 0 && styles.itemRowDivider]}
              >
                <View style={styles.itemTopRow}>
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={styles.itemName} numberOfLines={2}>
                      {item.name}
                    </Text>
                    {subtitleParts.length > 0 ? (
                      <Text style={styles.itemSub} numberOfLines={1}>
                        {subtitleParts.join(' · ')}
                      </Text>
                    ) : null}
                  </View>
                  {canEditItems && onRemoveItem ? (
                    <TouchableOpacity
                      style={styles.removeItemBtn}
                      onPress={() => {
                        onRemoveItem(item.id);
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Eliminar ${item.name}`}
                    >
                      <Trash2 size={15} color={ui.danger} />
                    </TouchableOpacity>
                  ) : null}
                </View>

                <View style={styles.itemControlsRow}>
                  <View style={styles.qtyControlGroup}>
                    {canEditItems && onUpdateItemQuantity ? (
                      <>
                        <TouchableOpacity
                          style={styles.qtyBtn}
                          onPress={() => {
                            onUpdateItemQuantity(item.id, item.quantity - 1);
                            Haptics.selectionAsync().catch(() => {});
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`Disminuir cantidad de ${item.name}`}
                        >
                          <Minus size={13} color={ui.text} />
                        </TouchableOpacity>
                        <Text style={styles.qtyValue}>{item.quantity}</Text>
                        <TouchableOpacity
                          style={styles.qtyBtn}
                          onPress={() => {
                            onUpdateItemQuantity(item.id, item.quantity + 1);
                            Haptics.selectionAsync().catch(() => {});
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`Aumentar cantidad de ${item.name}`}
                        >
                          <Plus size={13} color={ui.text} />
                        </TouchableOpacity>
                      </>
                    ) : (
                      <Text style={styles.qtyValue}>Cant: {item.quantity}</Text>
                    )}
                  </View>

                  <View style={styles.priceInputWrap}>
                    <Text style={styles.pricePrefix}>S/</Text>
                    {canEditThisPrice ? (
                      <TextInput
                        style={styles.priceInput}
                        value={priceDrafts[item.id] ?? Number(item.price || 0).toFixed(2)}
                        onChangeText={(txt) =>
                          setPriceDrafts((prev) => ({ ...prev, [item.id]: txt }))
                        }
                        onEndEditing={() => commitItemPrice(item)}
                        onSubmitEditing={() => commitItemPrice(item)}
                        keyboardType="decimal-pad"
                        selectTextOnFocus
                        accessibilityLabel={`Precio unitario de ${item.name}`}
                      />
                    ) : (
                      <Text style={styles.priceReadonly}>
                        {Number(item.price || 0).toFixed(2)}
                      </Text>
                    )}
                  </View>

                  <Text style={styles.lineSubtotal}>
                    {formatPEN((Number(item.price) || 0) * (Number(item.quantity) || 0))}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      ) : null}

      {showDiscountEditor ? (
        <View style={styles.discountEditorCard}>
          <Text style={styles.inputLabelCompact}>
            Descuento Global (S/) — Máx. {formatPEN(cartSubtotal)}
          </Text>
          <View style={styles.discountEditorRow}>
            <TextInput
              style={[styles.inputCompact, { flex: 1 }]}
              value={discountInputStr}
              onChangeText={setDiscountInputStr}
              placeholder="0.00"
              keyboardType="decimal-pad"
              placeholderTextColor={ui.textMuted}
              accessibilityLabel="Monto de descuento global en soles"
            />
            <TouchableOpacity
              style={styles.discountApplyBtn}
              onPress={() => {
                const parsed = parseFloat(discountInputStr.replace(',', '.')) || 0;
                const clamped = Math.min(
                  cartSubtotal,
                  Math.max(0, Math.round(parsed * 100) / 100)
                );
                const nextTotal = Math.max(
                  0,
                  Math.round((cartSubtotal - clamped + shippingAmount) * 100) / 100
                );
                onApplyDiscount(clamped, nextTotal);
                setShowDiscountEditor(false);
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              }}
              accessibilityRole="button"
              accessibilityLabel="Aplicar descuento global"
            >
              <Text style={styles.discountApplyBtnText}>Aplicar</Text>
            </TouchableOpacity>
            {discountAmount > 0 ? (
              <TouchableOpacity
                style={[
                  styles.quickBillChip,
                  styles.quickBillChipClear,
                  { minHeight: 42, justifyContent: 'center' },
                ]}
                onPress={() => {
                  setDiscountInputStr('');
                  const nextTotal = Math.max(
                    0,
                    Math.round((cartSubtotal + shippingAmount) * 100) / 100
                  );
                  onApplyDiscount(0, nextTotal);
                  setShowDiscountEditor(false);
                }}
                accessibilityRole="button"
                accessibilityLabel="Quitar descuento global"
              >
                <Text style={[styles.quickBillText, styles.quickBillTextClear]}>Quitar</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      ) : null}
    </>
  );
});

const styles = StyleSheet.create({
  checkoutTotalCardCompact: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: ui.primarySoft,
    borderWidth: 1,
    borderColor: ui.primary,
    marginBottom: 10,
  },
  checkoutTotalLabelCompact: {
    fontSize: 12,
    fontWeight: '700',
    color: ui.primary,
  },
  checkoutTotalItemsCompact: {
    fontSize: 10,
    color: ui.textSecondary,
    fontWeight: '500',
  },
  checkoutTotalValueCompact: {
    fontSize: 22,
    fontWeight: '900',
    color: ui.primary,
  },
  discountTogglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: ui.surface,
    borderWidth: 1,
    borderColor: ui.border,
    marginTop: 6,
    alignSelf: 'flex-start',
  },
  discountToggleText: {
    fontSize: 11,
    fontWeight: '700',
    color: ui.primary,
  },
  discountEditorCard: {
    backgroundColor: ui.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: ui.border,
    padding: 10,
    marginBottom: 10,
  },
  discountEditorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  inputLabelCompact: {
    fontSize: 11,
    fontWeight: '600',
    color: ui.textSecondary,
    marginBottom: 3,
  },
  inputCompact: {
    backgroundColor: ui.surface,
    borderWidth: 1,
    borderColor: ui.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 13,
    color: ui.text,
  },
  discountApplyBtn: {
    paddingHorizontal: 14,
    minHeight: 42,
    borderRadius: 10,
    backgroundColor: ui.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  discountApplyBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: ui.onPrimary,
  },
  quickBillChip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: ui.surfaceMuted,
    borderWidth: 1,
    borderColor: ui.border,
  },
  quickBillChipClear: {
    backgroundColor: ui.dangerSoft,
    borderColor: ui.dangerSoft,
  },
  quickBillText: {
    fontSize: 12,
    fontWeight: '600',
    color: ui.textSecondary,
  },
  quickBillTextClear: {
    color: ui.danger,
  },
  totalExpandTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  chevronPill: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: ui.surface,
    borderWidth: 1,
    borderColor: ui.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemsEditorCard: {
    backgroundColor: ui.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: ui.border,
    padding: 12,
    marginBottom: 10,
  },
  itemsEditorHeader: {
    fontSize: 12,
    fontWeight: '700',
    color: ui.textSecondary,
    marginBottom: 8,
  },
  itemRow: {
    paddingVertical: 8,
  },
  itemRowDivider: {
    borderTopWidth: 1,
    borderTopColor: ui.border,
  },
  itemTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  itemName: {
    fontSize: 13,
    fontWeight: '600',
    color: ui.text,
  },
  itemSub: {
    fontSize: 11,
    color: ui.textSecondary,
    marginTop: 1,
  },
  removeItemBtn: {
    padding: 6,
    borderRadius: 8,
    backgroundColor: ui.dangerSoft,
  },
  itemControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  qtyControlGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  qtyBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: ui.surfaceMuted,
    borderWidth: 1,
    borderColor: ui.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyValue: {
    fontSize: 13,
    fontWeight: '700',
    color: ui.text,
    minWidth: 22,
    textAlign: 'center',
  },
  priceInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: ui.surfaceMuted,
    borderWidth: 1,
    borderColor: ui.border,
    borderRadius: 8,
    paddingHorizontal: 8,
    minHeight: 32,
  },
  pricePrefix: {
    fontSize: 12,
    fontWeight: '600',
    color: ui.textSecondary,
    marginRight: 3,
  },
  priceInput: {
    fontSize: 13,
    fontWeight: '600',
    color: ui.text,
    minWidth: 48,
    paddingVertical: 2,
    textAlign: 'right',
  },
  priceReadonly: {
    fontSize: 13,
    fontWeight: '600',
    color: ui.text,
  },
  lineSubtotal: {
    fontSize: 13,
    fontWeight: '700',
    color: ui.text,
    minWidth: 64,
    textAlign: 'right',
  },
});
