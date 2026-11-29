/**
 * ReplacementPolicy 契约枚举扩展 safeParse 单测（缺货策略扩展 2026-11-29，方案v2）
 *
 * controller 单测 mock 不经过 ZodValidationPipe（meimart-controller-zod-test-blindspot），
 * 拒绝/接受路径直接 safeParse contract schema（phone-e164.schema.test.ts 先例）。
 *
 * 覆盖：新枚举 CONTACT/SHIP_PARTIAL 接受；非枚举值拒绝；白名单 refine 规则不变——
 *       仅 SPECIFY 可带 allowedReplacementSkuIds，CONTACT/SHIP_PARTIAL 带白名单自动 400。
 */
import { describe, it, expect } from 'vitest';
import { CreateOrderRequest, Order } from '@meimart/api-contract';

describe('CreateOrderRequest replacementPolicy（缺货策略扩展 20261129）', () => {
  it.each(['CONTACT', 'SHIP_PARTIAL'])('新枚举 %s 接受（不带白名单）', (policy) => {
    const r = CreateOrderRequest.safeParse({
      addressId: '00000000-0000-4000-8000-000000000001',
      items: [{ skuId: '00000000-0000-4000-8000-000000000002', quantity: 1 }],
      paymentMethod: 'COD',
      replacementPolicy: policy,
    });
    expect(r.success).toBe(true);
  });

  it('非枚举值拒绝（如 REFUSE）', () => {
    const r = CreateOrderRequest.safeParse({
      addressId: '00000000-0000-4000-8000-000000000001',
      items: [{ skuId: '00000000-0000-4000-8000-000000000002', quantity: 1 }],
      paymentMethod: 'COD',
      replacementPolicy: 'REFUSE',
    });
    expect(r.success).toBe(false);
  });

  it('SHIP_PARTIAL 带白名单 → 400（refine：仅 SPECIFY 可带）', () => {
    const r = CreateOrderRequest.safeParse({
      addressId: '00000000-0000-4000-8000-000000000001',
      items: [{ skuId: '00000000-0000-4000-8000-000000000002', quantity: 1 }],
      paymentMethod: 'COD',
      replacementPolicy: 'SHIP_PARTIAL',
      allowedReplacementSkuIds: ['00000000-0000-4000-8000-000000000003'],
    });
    expect(r.success).toBe(false);
  });

  it('CONTACT 带白名单 → 400（refine：仅 SPECIFY 可带）', () => {
    const r = CreateOrderRequest.safeParse({
      addressId: '00000000-0000-4000-8000-000000000001',
      items: [{ skuId: '00000000-0000-4000-8000-000000000002', quantity: 1 }],
      paymentMethod: 'COD',
      replacementPolicy: 'CONTACT',
      allowedReplacementSkuIds: ['00000000-0000-4000-8000-000000000003'],
    });
    expect(r.success).toBe(false);
  });

  it('SPECIFY 带白名单仍合法（存量规则不回归）', () => {
    const r = CreateOrderRequest.safeParse({
      addressId: '00000000-0000-4000-8000-000000000001',
      items: [{ skuId: '00000000-0000-4000-8000-000000000002', quantity: 1 }],
      paymentMethod: 'COD',
      replacementPolicy: 'SPECIFY',
      allowedReplacementSkuIds: ['00000000-0000-4000-8000-000000000003'],
    });
    expect(r.success).toBe(true);
  });
});

describe('Order schema replacementPolicy（响应侧同枚举）', () => {
  it('响应枚举含 CONTACT / SHIP_PARTIAL', () => {
    // 只验枚举段：最小合法负载不易构造（全字段 required），直接解析 replacementPolicy 子段
    // ——通过 OrderSchema 全量 safeParse 成本高，此处仅断言 schema 定义可 parse 单字段值集
    // z.enum 包在 .optional() 内：取 innerType.values（zod enum 值集）
    const rp = (Order as unknown as { _def: { shape: () => { replacementPolicy: { _def: { innerType: { _def: { values: string[] } } } } } } })
      ._def.shape().replacementPolicy;
    expect(rp._def.innerType._def.values).toEqual(
      expect.arrayContaining(['CONTACT', 'SHIP_PARTIAL', 'ALLOW', 'SPECIFY', 'NONE']),
    );
  });
});
