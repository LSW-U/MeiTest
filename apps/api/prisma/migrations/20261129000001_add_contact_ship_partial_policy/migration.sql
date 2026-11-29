-- 订单缺货策略枚举扩展（2026-11-29，方案v2 D3）：ReplacementPolicy 加 CONTACT/SHIP_PARTIAL
-- + OrderEventType 加 CONTACT_REQUIRED（CONTACT 策略缺货登记审计事件）
-- 只增不改：纯 ADD VALUE，既有行与查询不受影响（对齐 20261029000000 先例——
-- PG12+ 允许事务内 ADD VALUE，仅禁止同事务使用新值，本迁移不使用新值）
ALTER TYPE "ReplacementPolicy" ADD VALUE IF NOT EXISTS 'CONTACT';
ALTER TYPE "ReplacementPolicy" ADD VALUE IF NOT EXISTS 'SHIP_PARTIAL';
ALTER TYPE "OrderEventType" ADD VALUE IF NOT EXISTS 'CONTACT_REQUIRED';
