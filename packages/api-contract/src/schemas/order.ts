/**
 * 订单模块 schema
 *
 * 决策依据：
 * - 契约 v0.3 决策 A：orderNo 16 位 = MM + yyyyMMdd + warehouseId(2位) + 序号(4位)
 * - 契约 v0.3 决策 D：5 枚举 PaymentMethod（COD/BANK/WECHAT/PAYPAL/STRIPE）+ 批B 补位 3 占位渠道（WECHAT_GLOBAL/ALIPAY_CN/LOCAL_PSP）
 * - 契约 v0.3 冲突 6：Order 加 warehouseId
 * - 契约 v0.3 冲突 10：订单状态机扩展（PENDING_PAYMENT 预付起点 / DELIVERED_PAID / DELIVERED_UNPAID）
 * - 业务决策 2：多仓库，order 实体含 warehouseId
 * - CLAUDE.md §Token 策略 / §orderNo 格式
 */
import { z } from 'zod';
import { Id, IsoTimestamp, Money, I18nText } from './common';

/** 16 位订单号：MM + yyyyMMdd(8) + warehouseId(2) + 序号(4) */
export const OrderNo = z.string().regex(/^MM\d{14}$/, 'ORDER_NO_FORMAT: 16 位');

/**
 * 支付方式（v0.3 决策 D 5 枚举 + 批B 补位 3 占位渠道，方案V2 §3.2）
 *
 * WECHAT_GLOBAL/ALIPAY_CN/LOCAL_PSP 为占位渠道：列表可见"即将上线"（available=false），
 * createOrder 服务端拒绝（E-PAYMENT-011），切真前不下真实单。
 */
export const PaymentMethod = z.enum([
  'COD',
  'BANK_TRANSFER',
  'WECHAT',
  'PAYPAL',
  'STRIPE',
  'WECHAT_GLOBAL',
  'ALIPAY_CN',
  'LOCAL_PSP',
]);

/**
 * 订单状态机（v0.3 冲突 10 扩展）
 *
 * 流程：
 *   CART
 *     ↓ COD / BANK_TRANSFER
 *   PENDING_CONFIRM
 *     ↓ 预付（WECHAT / PAYPAL / STRIPE）
 *   PENDING_PAYMENT
 *     ↓ 支付成功
 *   CONFIRMED → PICKED → OUT_FOR_DELIVERY
 *     ↓ COD 收款                  ↓ 预付已付
 *   DELIVERED_PAID                DELIVERED
 *     ↓
 *   COMPLETED
 *
 * 异常：
 *   OUT_FOR_DELIVERY → DELIVERED_UNPAID（COD 拒付）
 *   任意 → CANCELLED
 */
export const OrderStatus = z.enum([
  'PENDING_PAYMENT',
  'PENDING_CONFIRM',
  'CONFIRMED',
  'PICKED',
  'OUT_FOR_DELIVERY',
  'DELIVERED_PAID',
  'DELIVERED',
  'DELIVERED_UNPAID',
  'COMPLETED',
  'CANCELLED',
]);

export const PaymentStatus = z.enum(['UNPAID', 'PAID', 'REFUNDED']);

/** 收货地址快照（下单时拷贝） */
export const AddressSnapshot = z.object({
  name: z.string(),
  phone: z.string(),
  detail: z.string(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
});

/** 订单项（含下单时价格快照）。productName/skuName 实际写多语 JSON（批1 P3 修正：契约类型从 string 改 I18nText 对齐运行时） */
export const OrderItem = z.object({
  id: Id,
  productId: Id,
  skuId: Id,
  productName: I18nText,
  productImage: z.string(),
  skuName: I18nText,
  unitPrice: Money,
  quantity: z.number().int().positive(),
  subtotal: Money,
  /** 当前库存（全仓库聚合，B12）。undefined=无库存信息 */
  stock: z.number().int().optional(),
  /**
   * 缺货履约闭环批1（2026-10-24）：实送一致性（A2）缺货标记，可空新增向后兼容。
   * outOfStockQty null=未登记缺货；部分缺订单照常 DELIVERED* 但项显缺货标记（D18 字段永久保留）；
   * 缺货项永不参与「已送达」口径。
   */
  outOfStockQty: z.number().int().nonnegative().nullable().optional(),
  outOfStockReason: z.string().nullable().optional(),
  outOfStockEvidenceUrls: z.array(z.string().url()).nullable().optional(),
  suggestionItemId: Id.nullable().optional(),
  /**
   * 替换品批1（2026-10-29 D4）：确认态，null=未触发确认；PENDING→ACCEPTED/DECLINED 终态。
   * suggestionDecidedAt 同步透出（前端确认卡已决策提示）。
   */
  suggestionStatus: z.enum(['PENDING', 'ACCEPTED', 'DECLINED']).nullable().optional(),
  suggestionDecidedAt: IsoTimestamp.nullable().optional(),
  /**
   * 替换品批1 P2-3 修复（2026-10-29）：建议目标摘要（原/替对比 + 差额明示数据源）。
   * 由 suggestionItemId join 同单目标行取快照（无新增列）；null/undefined = 无建议。
   * name 为目标行多语快照；unitPrice 为目标行当前单价（分）；image 可空。
   */
  suggestionItem: z
    .object({
      name: I18nText,
      image: z.string().nullable(),
      unitPrice: Money,
    })
    .nullable()
    .optional(),
});

/** 订单实体（含 warehouseId，按收货地址 PostGIS 匹配） */
export const Order = z.object({
  id: Id,
  orderNo: OrderNo,
  userId: Id,
  warehouseId: Id,
  status: OrderStatus,
  items: z.array(OrderItem),
  totalAmount: Money,
  deliveryFee: Money,
  discountAmount: Money.default(0),
  payableAmount: Money,
  deliveryAddress: AddressSnapshot,
  remark: z.string().nullable(),
  riderId: Id.nullable(),
  /**
   * 下单人账号信息（admin-web 订单详情联系卡，2026-11-14）。
   * 仅 GET /admin/orders/:id 返回；client 详情/列表恒 undefined（敏感信息不出 C 端）。
   */
  customer: z
    .object({
      id: Id,
      phone: z.string(),
      name: z.string().nullable(),
      avatarUrl: z.string().nullable(),
    })
    .nullable()
    .optional(),
  paymentMethod: PaymentMethod,
  paymentStatus: PaymentStatus,
  paidAt: IsoTimestamp.nullable(),
  /** 批A 汇率快照（万分位，7.2345 → 72345）：人民币通道（WECHAT/WECHAT_GLOBAL/ALIPAY_CN）下单锁定值；非人民币通道 null */
  exchangeRate: z.number().int().nullable(),
  /** 批A 人民币估算金额（分）= payableAmount × exchangeRate / 10000；非人民币通道 null */
  estimatedCnyAmount: z.number().int().nullable(),
  createdAt: IsoTimestamp,
  confirmedAt: IsoTimestamp.nullable(),
  pickedAt: IsoTimestamp.nullable(),
  deliveringAt: IsoTimestamp.nullable(),
  deliveredAt: IsoTimestamp.nullable(),
  cancelledAt: IsoTimestamp.nullable(),
  cancelReason: z.string().nullable(),
  /**
   * P27 批B1（2026-10-13）：软删标记。client list/detail 恒 null（后端过滤软删行）；
   * admin 详情非 null = 「用户已删除」展示依据。
   */
  deletedAt: IsoTimestamp.nullable(),
  /** 应用的促销（W7-ext-G-fix2）：null = 未用码 */
  promotion: z
    .object({
      promotionId: Id,
      code: z.string(),
      discountAmount: z.number().int(),
    })
    .nullable(),
  /** 预约单（保证金批A T5-c 2026-09-10）：打烊时段下单 = 该仓下一次开门时间；即时单 null */
  scheduledFor: IsoTimestamp.nullable(),
  /**
   * 替换品批1（2026-10-29 D9/D13）：订单级替换策略 + SPECIFY 白名单。
   * 默认 ALLOW（向后兼容存量单）；SPECIFY 时 allowedReplacementSkuIds 非空。
   * 缺货策略扩展 2026-11-29：加 CONTACT（同 ALLOW + 登记写 CONTACT_REQUIRED 事件）、
   * SHIP_PARTIAL（不走建议，缺货项自动单项退款，其余项照常配送）。
   */
  replacementPolicy: z.enum(['ALLOW', 'SPECIFY', 'NONE', 'CONTACT', 'SHIP_PARTIAL']).optional(),
  allowedReplacementSkuIds: z.array(Id).nullable().optional(),
  /**
   * 预约单标注（保证金批A P2-1 2026-09-10）：true = 本次下单走了预约（打烊时段）。
   * createOrder 响应携带（前端结算跳转页展示"明早开门可配送"）；scheduledFor 非空 ⇔ true。
   */
  acceptingReservation: z.boolean(),
});

/** Admin 编辑订单请求（W7-ext-C）：MVP 仅允许改 remark */
export const UpdateOrderRequest = z.object({
  remark: z.string().max(200).nullable().optional(),
});

/** 创建订单请求（同步事务 MVP） */
export const CreateOrderRequest = z.object({
  addressId: Id,
  items: z
    .array(
      z.object({
        skuId: Id,
        quantity: z.number().int().positive(),
      }),
    )
    .min(1),
  remark: z.string().max(200).optional(),
  paymentMethod: PaymentMethod,
  /**
   * 用户券实例 id（UserCoupon.id，P1 领券体系）。
   * 结算页从"我的卡包"选券传入；事务内 applyCoupon 校验 + 标 USED。
   * 不传 = 不用券。
   */
  couponId: Id.optional(),
  /**
   * 替换品批1（2026-10-29 D9/D13）：下单三选一替换策略，缺省 = ALLOW。
   * SPECIFY 必须带非空 allowedReplacementSkuIds；NONE 禁带白名单（refine 校验）。
   * 缺货策略扩展 2026-11-29：加 CONTACT / SHIP_PARTIAL（同枚举口径，refine 规则不变——
   * 仅 SPECIFY 可带白名单，CONTACT/SHIP_PARTIAL 带白名单自动 400）。
   */
  replacementPolicy: z.enum(['ALLOW', 'SPECIFY', 'NONE', 'CONTACT', 'SHIP_PARTIAL']).optional(),
  /** SPECIFY 白名单：允许的替代 SKU id 集合（仅 SPECIFY 传入） */
  allowedReplacementSkuIds: z.array(Id).optional(),
}).superRefine((v, ctx) => {
  if (v.replacementPolicy === 'SPECIFY' && (!v.allowedReplacementSkuIds || v.allowedReplacementSkuIds.length === 0)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['allowedReplacementSkuIds'], message: 'SPECIFY requires non-empty allowedReplacementSkuIds' });
  }
  if (v.replacementPolicy !== 'SPECIFY' && v.allowedReplacementSkuIds && v.allowedReplacementSkuIds.length > 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['allowedReplacementSkuIds'], message: 'allowedReplacementSkuIds only allowed with SPECIFY policy' });
  }
});

/** 替换建议决策请求（替换品批1 D5：POST /client/orders/:orderId/items/:itemId/suggestion/decision） */
export const SuggestionDecisionRequest = z.object({
  /** true=采纳替换（原地改快照+差额退款）；false=拒绝（走会话1 自动退款链） */
  accept: z.boolean(),
  /** 采纳时指定的替换项 id（可空 = 用登记时登记的 suggestionItemId） */
  replacementItemId: Id.optional(),
});

/** 取消订单请求 */
export const CancelOrderRequest = z.object({
  reason: z.string().min(1).max(200),
});

// ============================================================================
// 缺货履约闭环批1（2026-10-24）：项级缺货登记
// ============================================================================

/** 缺货原因（登记快照值） */
export const OutOfStockReason = z.enum(['DAMAGED', 'EXPIRED', 'MISSING', 'MISLABELED', 'OTHER']);

/** 仓库侧项级缺货登记请求（POST /admin/orders/:id/items/:itemId/out-of-stock，窗口 CONFIRMED/PICKED） */
export const AdminOutOfStockRequest = z.object({
  outOfStockQty: z.number().int().positive(),
  reason: OutOfStockReason,
  note: z.string().max(200).optional(),
  /** 取证照片 URL（先传平台 upload 端点获取；≤3 张，服务端 isOwnUrl 校验） */
  evidenceUrls: z.array(z.string().url()).max(3).optional(),
  /** 替代建议项（可空；必须属于本单，service 层校验，D18） */
  suggestionItemId: Id.optional(),
});

/** 骑手兜底部分缺登记请求（POST /rider/orders/:id/out-of-stock，窗口 OUT_FOR_DELIVERY，仅部分缺 D12） */
export const RiderOutOfStockRequest = AdminOutOfStockRequest;

/** 缺货登记响应 */
export const OutOfStockReportResponse = z.object({
  itemId: Id,
  orderId: Id,
  outOfStockQty: z.number().int().positive(),
  /** 本次登记是否触发整单全缺 → 订单已取消（D11） */
  orderCancelled: z.boolean(),
});

/** 缺货自动退款全局规则更新（批3 D15/D17，PUT /admin/orders/out-of-stock-rule，仅 SUPER_ADMIN） */
export const UpdateOutOfStockRuleRequest = z
  .object({
    /** 开关1：整单全缺自动直退 */
    autoRefundFullShortage: z.boolean().optional(),
    /** 开关2：部分缺金额占比阈值直退 */
    partialShortageThresholdEnabled: z.boolean().optional(),
    /** 部分缺占比阈值（万分位，3000=30%） */
    partialShortageThresholdBp: z.number().int().min(0).max(10_000).nullable().optional(),
    /** 免审上限（分，默认 5000=$50） */
    autoRefundMaxAmount: z.number().int().min(1).max(10_000_000).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one rule field required' });

/**
 * 订单状态计数（B3，个人中心 4 宫格 badge 数据源）
 *
 * 返回每个 OrderStatus 的原始计数（0 填充），前端按本地 ORDER_COUNT_MAP 聚合成 4 桶：
 *   to-pay: PENDING_PAYMENT | to-ship: PENDING_CONFIRM+CONFIRMED
 *   to-receive: PICKED+OUT_FOR_DELIVERY | review: DELIVERED_*+COMPLETED
 * 解决列表派生计数（单页 limit=20，订单超 20 偏低）问题。
 */
export const OrderCounts = z.object({
  counts: z.record(OrderStatus, z.number().int().nonnegative()),
});

// ============================================================================
// P27 批B1（2026-10-13）：客户端订单删除（软删）
// ============================================================================

/** 批量删除订单请求（与 P26 通知批量删除同形状：空 400 / 上限 100 / 后端限定本人） */
export const BatchDeleteOrdersRequest = z.object({
  ids: z.array(Id).min(1).max(100),
});

/** 订单删除响应（单条/批量同形；仅终态可删，进行中 409） */
export const DeleteOrderResponse = z.object({
  success: z.boolean(),
});
