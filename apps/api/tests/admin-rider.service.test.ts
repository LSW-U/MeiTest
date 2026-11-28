/**
 * Admin Rider Service tests (W7-ext-D)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { mockDb, mockRedis } = vi.hoisted(() => ({
  mockDb: {
    riderProfile: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    // 批 E 审查 P1-2（2026-09-03）：adminListRiders 增补保证金/今日单量查询
    riderDepositTier: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    deliveryTask: {
      groupBy: vi.fn().mockResolvedValue([]),
    },
  },
  mockRedis: {
    exists: vi.fn(),
    del: vi.fn(),
    ttl: vi.fn(),
  },
}));

// 批2 D9：suspend/delete 双写事务化——withTransaction 让 tx 复用 mockDb（断言不变）
vi.mock('../src/shared/db', () => ({
  db: mockDb,
  withTransaction: vi.fn(async (fn: (tx: typeof mockDb) => Promise<unknown>) => fn(mockDb)),
}));
vi.mock('../src/shared/cache', () => ({ redis: mockRedis }));
vi.mock('../src/shared/logger/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { RiderService } from '../src/modules/rider/rider.service';

describe('RiderService.adminRiders (W7-ext-D)', () => {
  let service: RiderService;

  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    Object.values(mockDb).forEach((table) => Object.values(table).forEach((fn) => fn.mockReset()));
    Object.values(mockRedis).forEach((fn) => fn.mockReset());
    // P1-2 增强：reset 后补默认空结果（避免每个用例重复 mock）
    mockDb.riderDepositTier.findMany.mockResolvedValue([]);
    mockDb.deliveryTask.groupBy.mockResolvedValue([]);
    // @ts-expect-error - RiderService constructor signature doesn't matter for these tests
    service = new RiderService();
  });

  const sampleProfile = {
    id: 'rider-1',
    userId: 'user-1',
    riderName: 'John',
    phone: '12345678',
    vehicleType: 'MOTORCYCLE',
    vehiclePlate: 'B123ABC',
    status: 'OFFLINE',
    totalDeliveries: 0,
    rating: { toNumber: () => 5 },
    applicationStatus: 'APPROVED',
    idCardNumber: 'ID123456',
    reviewedById: null,
    reviewedAt: null,
    rejectReason: null,
    preferredWarehouseIds: ['wh-1'],
    createdAt: new Date('2026-06-25T00:00:00.000Z'),
    updatedAt: new Date('2026-06-25T00:00:00.000Z'),
  };

  describe('adminListRiders', () => {
    it('返回 APPROVED 骑手列表', async () => {
      mockDb.riderProfile.findMany.mockResolvedValue([sampleProfile]);

      const result = await service.adminListRiders({ keyword: 'john' });

      expect(mockDb.riderProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({
          applicationStatus: 'APPROVED',
          OR: expect.arrayContaining([
            { riderName: { contains: 'john' } },
            { phone: { contains: 'john' } },
          ]),
        }),
        take: 50,
      }));
      expect(result.items).toHaveLength(1);
      expect(result.items[0].id).toBe('rider-1');
    });

    it('P1-2 修复：在线骑手补查 maybeOffline（TTL≤30 → true）', async () => {
      mockDb.riderProfile.findMany.mockResolvedValue([
        { ...sampleProfile, status: 'ONLINE' },
      ]);
      mockRedis.exists.mockResolvedValue(1); // 在线
      mockRedis.ttl.mockResolvedValue(15); // 宽限期内

      const result = await service.adminListRiders({});

      expect(result.items[0].isOnline).toBe(true);
      expect(result.items[0].maybeOffline).toBe(true);
    });

    it('P1-2 修复：离线骑手不查 TTL，maybeOffline=false', async () => {
      mockDb.riderProfile.findMany.mockResolvedValue([sampleProfile]); // status: OFFLINE
      mockRedis.exists.mockResolvedValue(0); // 离线

      const result = await service.adminListRiders({});

      expect(result.items[0].isOnline).toBe(false);
      expect(result.items[0].maybeOffline).toBe(false);
      expect(mockRedis.ttl).not.toHaveBeenCalled();
    });

    it('warehouseId 过滤 -> preferredWarehouseIds.has', async () => {
      mockDb.riderProfile.findMany.mockResolvedValue([]);

      await service.adminListRiders({ warehouseId: 'wh-1' });

      expect(mockDb.riderProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({
          preferredWarehouseIds: { has: 'wh-1' },
        }),
      }));
    });

    it('limit 上限 100', async () => {
      mockDb.riderProfile.findMany.mockResolvedValue([]);

      await service.adminListRiders({ limit: 500 });

      expect(mockDb.riderProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({
        take: 100,
      }));
    });
  });

  describe('adminGetRiderDetail', () => {
    it('骑手不存在 -> 抛 E-RIDER-001', async () => {
      mockDb.riderProfile.findUnique.mockResolvedValue(null);

      await expect(service.adminGetRiderDetail('rider-x')).rejects.toMatchObject({
        response: { code: 'E-RIDER-001' },
        status: 404,
      });
    });

    it('返回详情含 userStatus + recentOrders', async () => {
      mockDb.riderProfile.findUnique.mockResolvedValue({
        ...sampleProfile,
        user: { id: 'user-1', status: 'ACTIVE', phone: '12345678' },
        orders: [
          {
            id: 'order-1',
            orderNo: 'MM20260625010001',
            status: 'PENDING_CONFIRM',
            payableAmount: 1000,
            createdAt: new Date('2026-06-25T10:00:00.000Z'),
          },
        ],
      });
      mockRedis.exists.mockResolvedValue(0);

      const result = await service.adminGetRiderDetail('rider-1');

      expect(result.id).toBe('rider-1');
      expect(result.userStatus).toBe('ACTIVE');
      expect(result.recentOrders).toHaveLength(1);
      expect(result.recentOrders[0].orderNo).toBe('MM20260625010001');
    });

    it('P1-2 修复：在线骑手详情补查 maybeOffline（TTL≤30 → true）', async () => {
      mockDb.riderProfile.findUnique.mockResolvedValue({
        ...sampleProfile,
        status: 'ONLINE',
        user: { id: 'user-1', status: 'ACTIVE', phone: '12345678' },
        orders: [],
      });
      mockRedis.exists.mockResolvedValue(1); // 在线
      mockRedis.ttl.mockResolvedValue(20); // 宽限期内

      const result = await service.adminGetRiderDetail('rider-1');

      expect(result.isOnline).toBe(true);
      expect(result.maybeOffline).toBe(true);
    });
  });

  describe('adminUpdateRider', () => {
    it('骑手不存在 -> 抛 E-RIDER-001', async () => {
      mockDb.riderProfile.findUnique.mockResolvedValue(null);

      await expect(
        service.adminUpdateRider('rider-x', { vehicleType: 'CAR' }),
      ).rejects.toMatchObject({ response: { code: 'E-RIDER-001' }, status: 404 });
    });

    it('空 input -> 不调 update，返回当前 profile', async () => {
      mockDb.riderProfile.findUnique.mockResolvedValue(sampleProfile);
      mockRedis.exists.mockResolvedValue(0);

      await service.adminUpdateRider('rider-1', {});

      expect(mockDb.riderProfile.update).not.toHaveBeenCalled();
    });

    it('Happy path -> 调 update + 返回', async () => {
      mockDb.riderProfile.findUnique.mockResolvedValue(sampleProfile);
      const updated = { ...sampleProfile, vehicleType: 'CAR' as const };
      mockDb.riderProfile.update.mockResolvedValue(updated);
      mockRedis.exists.mockResolvedValue(0);

      const result = await service.adminUpdateRider('rider-1', { vehicleType: 'CAR' });

      expect(mockDb.riderProfile.update).toHaveBeenCalledWith({
        where: { id: 'rider-1' },
        data: { vehicleType: 'CAR' },
      });
      expect(result.vehicleType).toBe('CAR');
    });

    it('vehiclePlate=null 清空', async () => {
      mockDb.riderProfile.findUnique.mockResolvedValue(sampleProfile);
      const updated = { ...sampleProfile, vehiclePlate: null };
      mockDb.riderProfile.update.mockResolvedValue(updated);
      mockRedis.exists.mockResolvedValue(0);

      await service.adminUpdateRider('rider-1', { vehiclePlate: null });

      expect(mockDb.riderProfile.update).toHaveBeenCalledWith({
        where: { id: 'rider-1' },
        data: { vehiclePlate: null },
      });
    });
    it('批2 时区：今日单量边界用 Dili 当日日期（getDaysAgoInTz 模式），随 Dili 日切而非 UTC/本地午夜', async () => {
      vi.useFakeTimers();
      // 2026-10-11T17:00:00Z = Dili 2026-10-12 02:00 → Dili 当日日期 = 2026-10-12，
      // 边界 = getDayStartInTz（20261129 时区边界修复）：Dili 当日真实零点 = UTC 前一日 15:00
      // （旧 `${diliDate}T00:00:00.000Z` 是 Dili 当地 09:00，当地 00:00–09:00 单量掉出今日窗口）
      vi.setSystemTime(new Date('2026-10-11T17:00:00Z'));
      mockDb.riderProfile.findMany.mockResolvedValue([sampleProfile]);
      mockDb.deliveryTask.groupBy.mockResolvedValue([]);

      await service.adminListRiders({});

      const call = mockDb.deliveryTask.groupBy.mock.calls[0]?.[0] as {
        where: { updatedAt: { gte: Date } };
      };
      expect(call.where.updatedAt.gte.toISOString()).toBe('2026-10-11T15:00:00.000Z');
    });
  });

  describe('adminSuspendRider', () => {
    it('骑手不存在 -> 抛 E-RIDER-001', async () => {
      mockDb.riderProfile.findUnique.mockResolvedValue(null);

      await expect(service.adminSuspendRider('rider-x')).rejects.toMatchObject({
        response: { code: 'E-RIDER-001' },
        status: 404,
      });
    });

    it('已 SUSPENDED -> 抛 E-RIDER-002', async () => {
      mockDb.riderProfile.findUnique.mockResolvedValue(sampleProfile);
      mockDb.user.findUnique.mockResolvedValue({ id: 'user-1', status: 'SUSPENDED' });

      await expect(service.adminSuspendRider('rider-1')).rejects.toMatchObject({
        response: { code: 'E-RIDER-002' },
        status: 409,
      });
    });

    it('Happy path -> user.update + riderProfile.update + redis.del', async () => {
      mockDb.riderProfile.findUnique.mockResolvedValue(sampleProfile);
      mockDb.user.findUnique.mockResolvedValue({ id: 'user-1', status: 'ACTIVE' });

      const result = await service.adminSuspendRider('rider-1');

      expect(mockDb.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: { status: 'SUSPENDED' },
      });
      expect(mockDb.riderProfile.update).toHaveBeenCalledWith({
        where: { id: 'rider-1' },
        data: { status: 'OFFLINE' },
      });
      expect(mockRedis.del).toHaveBeenCalled();
      expect(result.userStatus).toBe('SUSPENDED');
    });
  });

  describe('adminActivateRider', () => {
    it('已 ACTIVE -> 抛 E-RIDER-003', async () => {
      mockDb.riderProfile.findUnique.mockResolvedValue(sampleProfile);
      mockDb.user.findUnique.mockResolvedValue({ id: 'user-1', status: 'ACTIVE' });

      await expect(service.adminActivateRider('rider-1')).rejects.toMatchObject({
        response: { code: 'E-RIDER-003' },
        status: 409,
      });
    });

    it('DELETED -> 抛 E-RIDER-004', async () => {
      mockDb.riderProfile.findUnique.mockResolvedValue(sampleProfile);
      mockDb.user.findUnique.mockResolvedValue({ id: 'user-1', status: 'DELETED' });

      await expect(service.adminActivateRider('rider-1')).rejects.toMatchObject({
        response: { code: 'E-RIDER-004' },
        status: 409,
      });
    });

    it('Happy path', async () => {
      mockDb.riderProfile.findUnique.mockResolvedValue(sampleProfile);
      mockDb.user.findUnique.mockResolvedValue({ id: 'user-1', status: 'SUSPENDED' });

      const result = await service.adminActivateRider('rider-1');

      expect(mockDb.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: { status: 'ACTIVE' },
      });
      expect(result.userStatus).toBe('ACTIVE');
    });
  });

  describe('adminDeleteRider', () => {
    it('骑手不存在 -> 抛 E-RIDER-001', async () => {
      mockDb.riderProfile.findUnique.mockResolvedValue(null);

      await expect(service.adminDeleteRider('rider-x', 'admin-1')).rejects.toMatchObject({
        response: { code: 'E-RIDER-001' },
        status: 404,
      });
    });

    it('删自己 -> 抛 E-RIDER-005', async () => {
      mockDb.riderProfile.findUnique.mockResolvedValue({ ...sampleProfile, userId: 'admin-1' });

      await expect(service.adminDeleteRider('rider-1', 'admin-1')).rejects.toMatchObject({
        response: { code: 'E-RIDER-005' },
        status: 409,
      });
    });

    it('已 DELETED -> 抛 E-RIDER-006', async () => {
      mockDb.riderProfile.findUnique.mockResolvedValue(sampleProfile);
      mockDb.user.findUnique.mockResolvedValue({ id: 'user-1', status: 'DELETED' });

      await expect(service.adminDeleteRider('rider-1', 'admin-2')).rejects.toMatchObject({
        response: { code: 'E-RIDER-006' },
        status: 409,
      });
    });

    it('Happy path', async () => {
      mockDb.riderProfile.findUnique.mockResolvedValue(sampleProfile);
      mockDb.user.findUnique.mockResolvedValue({ id: 'user-1', status: 'ACTIVE' });

      const result = await service.adminDeleteRider('rider-1', 'admin-2');

      expect(mockDb.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: { status: 'DELETED' },
      });
      expect(mockDb.riderProfile.update).toHaveBeenCalledWith({
        where: { id: 'rider-1' },
        data: { status: 'OFFLINE' },
      });
      expect(result.userStatus).toBe('DELETED');
    });
  });
});
