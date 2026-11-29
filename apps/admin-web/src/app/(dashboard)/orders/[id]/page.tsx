/**
 * 订单详情页 - /orders/[id]
 *
 * 后端：GET /admin/orders/:id（W4 已实现）
 *   - 含 items + events（OrderEvent 时间线）
 *
 * W7-ext-C 升级：
 *   - Confirm 按钮（status=PENDING_CONFIRM -> POST /:id/confirm）
 *   - Pick 按钮（status=CONFIRMED -> POST /:id/pick）
 *   - Edit Dialog（改 remark，调 PATCH /:id）
 *   - Cancel Dialog（已有，保留）
 *   - 全部 i18n 化（移除硬编码 zh）
 */
'use client';

import { useState } from 'react';
import { useTranslations, useFormatter } from 'next-intl';
import { PageHeader } from '@/components/layout/page-header';
import { StatusBadge } from '@/components/common/status-badge';
import { ErrorState } from '@/components/common/error-state';
import { ApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import {
  useOrderDetail,
  useCancelOrder,
  useConfirmOrder,
  usePickOrder,
  useUpdateOrder,
} from '@/hooks/api/use-orders';
import { useWarehouses } from '@/hooks/api/use-warehouses';
import { OutOfStockDialog } from './out-of-stock-dialog';
import { formatCurrency } from '@/lib/utils';
import type { I18nText } from '@/hooks/api/use-products';

/** 多语言字段取值（fallback 链） */
function displayName(value: I18nText | unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const record = value as Record<string, string>;
    return record.zh ?? record.en ?? record.id ?? record.pt ?? Object.values(record)[0] ?? '';
  }
  return '';
}

/** 收货地址快照取值（下单时写入 {name, phone, detail, lat, lng}，容错历史脏数据） */
function addressText(value: unknown): { name: string; phone: string; detail: string } | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.detail !== 'string') return null;
  return {
    name: typeof v.name === 'string' ? v.name : '',
    phone: typeof v.phone === 'string' ? v.phone : '',
    detail: v.detail,
  };
}

// 时间线枚举 i18n（20261116 复核报告遗留 P3）：eventType/status 显示映射表，
// 未知值（后端新增枚举先行、前端 i18n 滞后）fallback 显示原始值，不比现状差
const EVENT_LABEL_KEYS: Record<string, string> = {
  CREATED: 'eventCreated',
  PAYMENT_SUCCESS: 'eventPaymentSuccess',
  PAYMENT_FAILED: 'eventPaymentFailed',
  PAYMENT_TIMEOUT: 'eventPaymentTimeout',
  CONFIRMED: 'eventConfirmed',
  PICKED: 'eventPicked',
  OUT_FOR_DELIVERY: 'eventOutForDelivery',
  DELIVERED: 'eventDelivered',
  CANCELLED: 'eventCancelled',
  REFUND_REQUESTED: 'eventRefundRequested',
  REFUNDED: 'eventRefunded',
  ISSUE_REPORTED: 'eventIssueReported',
  OUT_OF_STOCK_REPORTED: 'eventOosReported',
  REPLACED: 'eventReplaced',
};

const STATUS_LABEL_KEYS: Record<string, string> = {
  PENDING_PAYMENT: 'statusPendingPayment',
  PENDING_CONFIRM: 'statusPendingConfirm',
  CONFIRMED: 'statusConfirmed',
  PICKED: 'statusPicked',
  OUT_FOR_DELIVERY: 'statusOutForDelivery',
  DELIVERED_PAID: 'statusDeliveredPaid',
  DELIVERED: 'statusDelivered',
  DELIVERED_UNPAID: 'statusDeliveredUnpaid',
  COMPLETED: 'statusCompleted',
  CANCELLED: 'statusCancelled',
};

export default function OrderDetailPage({ params }: { params: { id: string } }) {
  const { id } = params;
  const t = useTranslations('common');
  const format = useFormatter();
  const { toast } = useToast();

  const { data: order, isLoading, error, refetch } = useOrderDetail(id);
  // 发货仓库映射（方案A：仓库数量少，一次列表前端映射 id → name）
  const { data: warehouseRes } = useWarehouses();
  const warehouse = warehouseRes?.data?.find((w) => w.id === order?.warehouseId);
  const cancelMutation = useCancelOrder();
  const confirmMutation = useConfirmOrder();
  const pickMutation = usePickOrder();
  const updateMutation = useUpdateOrder();

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [remarkInput, setRemarkInput] = useState('');
  const [oosOpen, setOosOpen] = useState(false);

  function formatDateTime(date: string): string {
    return format.dateTime(new Date(date), {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function handleCancel() {
    cancelMutation.mutate(
      { id, reason: cancelReason },
      {
        onSuccess: () => {
          setCancelOpen(false);
          setCancelReason('');
          toast({ title: t('admin.orders.toastCancelled') });
          refetch();
        },
        onError: (err) => {
          const message = err instanceof ApiError ? err.message : t('admin.orders.toastFailed');
          toast({ title: t('admin.orders.toastFailed'), description: message, variant: 'destructive' });
        },
      },
    );
  }

  function handleConfirm() {
    confirmMutation.mutate(
      { id },
      {
        onSuccess: () => {
          toast({ title: t('admin.orders.toastConfirmed') });
          refetch();
        },
        onError: (err) => {
          const message = err instanceof ApiError ? err.message : t('admin.orders.toastFailed');
          toast({ title: t('admin.orders.toastFailed'), description: message, variant: 'destructive' });
        },
      },
    );
  }

  function handlePick() {
    pickMutation.mutate(
      { id },
      {
        onSuccess: () => {
          toast({ title: t('admin.orders.toastPicked') });
          refetch();
        },
        onError: (err) => {
          const message = err instanceof ApiError ? err.message : t('admin.orders.toastFailed');
          toast({ title: t('admin.orders.toastFailed'), description: message, variant: 'destructive' });
        },
      },
    );
  }

  function openEdit() {
    setRemarkInput(order?.remark ?? '');
    setEditOpen(true);
  }

  async function handleSaveRemark() {
    try {
      await updateMutation.mutateAsync({ id, remark: remarkInput.trim() === '' ? null : remarkInput.trim() });
      toast({ title: t('admin.orders.toastUpdated') });
      setEditOpen(false);
      refetch();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : t('admin.orders.toastFailed');
      toast({ title: t('admin.orders.toastFailed'), description: message, variant: 'destructive' });
    }
  }

  if (isLoading) {
    return <div className="p-6 text-center text-muted-foreground">{t('loading')}</div>;
  }

  if (error || !order) {
    return (
      <div className="space-y-6 p-6">
        <PageHeader title={`${t('admin.orders.title')} #${id.slice(0, 8)}`} />
        <ErrorState onRetry={() => refetch()} />
      </div>
    );
  }

  const canCancel = order.status !== 'CANCELLED' && order.status !== 'COMPLETED';
  const canConfirm = order.status === 'PENDING_CONFIRM';
  const canPick = order.status === 'CONFIRMED';
  const canEdit = order.status !== 'CANCELLED' && order.status !== 'COMPLETED';
  // 缺货登记窗口（D7 拣货段）：CONFIRMED/PICKED
  const canReportOos = order.status === 'CONFIRMED' || order.status === 'PICKED';

  return (
    <div className="space-y-6 p-6">
      <PageHeader
        title={order.orderNo}
        description={`${t('admin.orders.createdAt')}: ${formatDateTime(order.createdAt)}`}
        action={
          canCancel || canConfirm || canPick || canEdit ? (
            <div className="flex flex-wrap gap-2">
              {canReportOos && (
                <Button variant="outline" onClick={() => setOosOpen(true)}>
                  {t('admin.orders.oosDialogTitle')}
                </Button>
              )}
              {canConfirm && (
                <Button onClick={handleConfirm} disabled={confirmMutation.isPending}>
                  {confirmMutation.isPending ? t('admin.orders.processing') : t('admin.orders.confirm')}
                </Button>
              )}
              {canPick && (
                <Button onClick={handlePick} disabled={pickMutation.isPending}>
                  {pickMutation.isPending ? t('admin.orders.processing') : t('admin.orders.pick')}
                </Button>
              )}
              {canEdit && (
                <Button variant="outline" onClick={openEdit}>
                  {t('admin.orders.editRemark')}
                </Button>
              )}
              {canCancel && (
                <Button variant="destructive" onClick={() => setCancelOpen(true)}>
                  {t('admin.orders.cancel')}
                </Button>
              )}
            </div>
          ) : undefined
        }
      />

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">{t('admin.orders.statusLabel')}</CardTitle>
          </CardHeader>
          <CardContent>
            <StatusBadge status={order.status} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">{t('admin.orders.paymentLabel')}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-1">
              <StatusBadge status={order.paymentStatus} />
              <p className="text-xs text-muted-foreground">{order.paymentMethod}</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">{t('admin.orders.payableAmount')}</CardTitle>
          </CardHeader>
          <CardContent>
            <span className="font-mono text-lg font-bold">{formatCurrency(order.payableAmount)}</span>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">{t('admin.orders.paidAt')}</CardTitle>
          </CardHeader>
          <CardContent>
            <span className="text-xs text-muted-foreground">
              {order.paidAt ? formatDateTime(order.paidAt) : '-'}
            </span>
          </CardContent>
        </Card>
        {/* 缺货策略扩展 2026-11-29：订单级替换策略展示（此前详情页零展示）——
            CONTACT/SHIP_PARTIAL 新策略对仓库/客服是操作依据（先联系 / 自动退款不弹建议） */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">
              {t('admin.orders.replacementPolicyLabel')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <span className="text-sm">
              {t(`admin.orders.replacementPolicyValue.${order.replacementPolicy ?? 'ALLOW'}`)}
            </span>
          </CardContent>
        </Card>
      </div>

      {/* 备注卡常显：顾客下单备注与 admin 编辑备注共用 remark 字段，空时显「无备注」避免误读为无此功能 */}
      <Card>
        <CardHeader>
          <CardTitle>{t('admin.orders.remarkLabel')}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm whitespace-pre-wrap">
            {order.remark || <span className="text-muted-foreground">{t('admin.orders.noRemark')}</span>}
          </p>
        </CardContent>
      </Card>

      {/* 下单人 / 收货地址 / 发货仓库 / 骑手 联系卡（2026-11-14：四列响应式） */}
      <div className="grid gap-4 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">{t('admin.orders.customerLabel')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {order.customer ? (
              <>
                <p className="text-sm font-medium">{order.customer.name || '-'}</p>
                <a
                  href={`tel:${order.customer.phone}`}
                  className="font-mono text-sm text-primary hover:underline"
                >
                  {order.customer.phone}
                </a>
                {order.deletedAt && (
                  <p className="text-xs text-destructive">{t('admin.orders.customerDeleted')}</p>
                )}
              </>
            ) : (
              <p className="font-mono text-xs text-muted-foreground">{order.userId}</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">{t('admin.orders.addressLabel')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {(() => {
              const addr = addressText(order.deliveryAddress);
              if (!addr) return <p className="text-sm text-muted-foreground">-</p>;
              return (
                <>
                  <p className="text-sm font-medium">
                    {addr.name}
                    {addr.phone && (
                      <a
                        href={`tel:${addr.phone}`}
                        className="ml-2 font-mono text-xs text-primary hover:underline"
                      >
                        {addr.phone}
                      </a>
                    )}
                  </p>
                  <p className="text-sm text-muted-foreground">{addr.detail}</p>
                </>
              );
            })()}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">{t('admin.orders.warehouseLabel')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {warehouse ? (
              <>
                <p className="text-sm font-medium">
                  <span className="mr-2 font-mono text-xs text-muted-foreground">{warehouse.code}</span>
                  {displayName(warehouse.name)}
                </p>
                <p className="text-sm text-muted-foreground">{warehouse.address}</p>
              </>
            ) : (
              <p className="font-mono text-xs text-muted-foreground">{order.warehouseId}</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">{t('admin.orders.riderLabel')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {order.rider ? (
              <>
                <p className="text-sm font-medium">{order.rider.riderName}</p>
                <a
                  href={`tel:${order.rider.phone}`}
                  className="font-mono text-sm text-primary hover:underline"
                >
                  {order.rider.phone}
                </a>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{t('admin.orders.noRider')}</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* 订单时间线（events 后端详情接口一直返回，2026-11-14 起渲染） */}
      {order.events && order.events.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">{t('admin.orders.timelineTitle')}</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="space-y-2">
              {order.events.map((ev) => (
                <li key={ev.id} className="flex items-baseline justify-between gap-4 border-b pb-2 last:border-0 last:pb-0">
                  <div className="space-y-0.5">
                    <p className="text-xs font-medium">
                      {EVENT_LABEL_KEYS[ev.eventType]
                        ? t(`admin.orders.${EVENT_LABEL_KEYS[ev.eventType]}` as never)
                        : ev.eventType}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {ev.fromStatus
                        ? `${STATUS_LABEL_KEYS[ev.fromStatus] ? t(`admin.orders.${STATUS_LABEL_KEYS[ev.fromStatus]}` as never) : ev.fromStatus} → `
                        : ''}
                      {STATUS_LABEL_KEYS[ev.toStatus]
                        ? t(`admin.orders.${STATUS_LABEL_KEYS[ev.toStatus]}` as never)
                        : ev.toStatus}
                    </p>
                  </div>
                  <span className="whitespace-nowrap text-xs text-muted-foreground">
                    {formatDateTime(ev.createdAt)}
                  </span>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>
              {t('admin.orders.itemsTitle', { count: order.items.length })}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {order.items.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between border-b pb-2 last:border-0 last:pb-0"
                >
                  <div className="space-y-1">
                    <p className="text-sm font-medium">
                      {displayName(item.productName)}
                      {item.outOfStockQty != null && (
                        <span className="ml-2 inline-flex items-center rounded bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive">
                          {t('admin.orders.oosReportedTag')} × {item.outOfStockQty}
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {displayName(item.skuName)} × {item.quantity}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-xs text-muted-foreground">
                      {formatCurrency(item.unitPrice)} × {item.quantity}
                    </p>
                    {/* P3-6（审查 20261024）：金额差展示——unitPrice × outOfStockQty，退款/取消时对账口径 */}
                    {item.outOfStockQty != null && (
                      <p className="font-mono text-xs font-medium text-destructive">
                        {t('admin.orders.oosAmountDelta')}{' '}
                        -{formatCurrency(item.unitPrice * item.outOfStockQty)}
                      </p>
                    )}
                    <p className="font-mono text-sm font-bold">{formatCurrency(item.subtotal)}</p>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('admin.orders.amountBreakdown')}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2 text-sm">
              {/* 后端口径：totalAmount = 商品小计 + 配送费（下单时已含），故小计前端推导 totalAmount - deliveryFee */}
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t('admin.orders.itemsSubtotal')}</span>
                <span className="font-mono">{formatCurrency(order.totalAmount - order.deliveryFee)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t('admin.orders.deliveryFee')}</span>
                <span className="font-mono">{formatCurrency(order.deliveryFee)}</span>
              </div>
              {order.discountAmount > 0 && (
                <div className="flex justify-between text-green-600">
                  <span>
                    {t('admin.orders.discount')}
                    {order.promotion && (
                      <span className="ml-2 font-mono text-xs text-muted-foreground">
                        ({order.promotion.code})
                      </span>
                    )}
                  </span>
                  <span className="font-mono">-{formatCurrency(order.discountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between border-t pt-2 font-bold">
                <span>{t('admin.orders.payableAmount')}</span>
                <span className="font-mono">{formatCurrency(order.payableAmount)}</span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {order.cancelReason && (
        <Card className="border-destructive">
          <CardHeader>
            <CardTitle className="text-destructive">{t('admin.orders.cancelReason')}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm">{order.cancelReason}</p>
            {order.cancelledAt && (
              <p className="mt-2 text-xs text-muted-foreground">
                {t('admin.orders.cancelledAt')}: {formatDateTime(order.cancelledAt)}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Cancel Dialog */}
      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('admin.orders.cancelTitle', { orderNo: order.orderNo })}
            </DialogTitle>
            <DialogDescription>{t('admin.orders.cancelDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="cancel-reason">{t('admin.orders.cancelReasonLabel')}</Label>
            <Textarea
              id="cancel-reason"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder={t('admin.orders.cancelReasonPlaceholder')}
              rows={3}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelOpen(false)}>
              {t('cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={handleCancel}
              disabled={!cancelReason.trim() || cancelMutation.isPending}
            >
              {cancelMutation.isPending ? t('admin.orders.processing') : t('admin.orders.cancelConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Remark Dialog */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('admin.orders.editRemarkTitle')}</DialogTitle>
            <DialogDescription>{t('admin.orders.editRemarkDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="remark-input">{t('admin.orders.remarkLabel')}</Label>
            <Textarea
              id="remark-input"
              value={remarkInput}
              onChange={(e) => setRemarkInput(e.target.value)}
              placeholder={t('admin.orders.remarkPlaceholder')}
              rows={4}
              maxLength={200}
            />
            <p className="text-xs text-muted-foreground">
              {remarkInput.length}/200
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditOpen(false)}>
              {t('cancel')}
            </Button>
            <Button onClick={handleSaveRemark} disabled={updateMutation.isPending}>
              {updateMutation.isPending ? t('admin.settings.saving') : t('save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Out of Stock Dialog（缺货履约闭环批1，窗口 CONFIRMED/PICKED） */}
      {canReportOos && (
        <OutOfStockDialog
          open={oosOpen}
          onOpenChange={setOosOpen}
          orderId={id}
          items={order.items}
          replacementPolicy={order.replacementPolicy}
          allowedReplacementSkuIds={order.allowedReplacementSkuIds}
          onReported={() => refetch()}
        />
      )}
    </div>
  );
}
