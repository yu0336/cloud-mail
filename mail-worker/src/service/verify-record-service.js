import orm from '../entity/orm';
import verifyRecord from '../entity/verify-record';
import { eq, sql, and } from 'drizzle-orm';
import dayjs from 'dayjs';
import reqUtils from '../utils/req-utils';
import { verifyRecordType } from '../const/entity-const';

// 同一 IP 邀请码校验失败达到该次数后，注册须先通过人机验证（记录每日 UTC 0 点由 clearRecord 清理）
export const REG_KEY_FAIL_LIMIT = 5;

const verifyRecordService = {

	async selectListByIP(c) {
		const ip = reqUtils.getIp(c)
		return orm(c).select().from(verifyRecord).where(eq(verifyRecord.ip, ip)).all();
	},

	async clearRecord(c) {
		// 仅 UTC 0 点执行，便于配合每小时 cron
		if (new Date().getUTCHours() !== 0) {
			return;
		}
		await orm(c).delete(verifyRecord).run();
	},

	async consumeLoginAttempt(c, limit) {
		const ip = reqUtils.getIp(c);
		const type = verifyRecordType.LOGIN;
		const db = c.env.db;

		// Reserve a free attempt atomically so concurrent requests share the same limit.
		const [, updated] = await db.batch([
			db.prepare(`INSERT INTO verify_record (ip, type, count)
				SELECT ?, ?, 0 WHERE NOT EXISTS (SELECT 1 FROM verify_record WHERE ip = ? AND type = ?)`)
				.bind(ip, type, ip, type),
			db.prepare(`UPDATE verify_record SET count = count + 1, update_time = CURRENT_TIMESTAMP
				WHERE ip = ? AND type = ? AND count < ? RETURNING vr_id`)
				.bind(ip, type, limit)
		]);
		return updated.results.length > 0;
	},

	// 原子记录一次邀请码校验失败，返回累计失败次数（与登录尝试共用 verify_record 存储）
	async recordRegKeyFail(c) {
		const ip = reqUtils.getIp(c);
		const type = verifyRecordType.REG_KEY;
		const db = c.env.db;

		const [, updated] = await db.batch([
			db.prepare(`INSERT INTO verify_record (ip, type, count)
				SELECT ?, ?, 0 WHERE NOT EXISTS (SELECT 1 FROM verify_record WHERE ip = ? AND type = ?)`)
				.bind(ip, type, ip, type),
			db.prepare(`UPDATE verify_record SET count = count + 1, update_time = CURRENT_TIMESTAMP
				WHERE ip = ? AND type = ? RETURNING count`)
				.bind(ip, type)
		]);
		return updated.results[0]?.count || 0;
	},

	async isRegKeyThrottled(c) {
		const ip = reqUtils.getIp(c);
		const row = await orm(c).select().from(verifyRecord).where(and(eq(verifyRecord.ip, ip), eq(verifyRecord.type, verifyRecordType.REG_KEY))).get();
		return !!row && row.count >= REG_KEY_FAIL_LIMIT;
	},

	async isOpenRegVerify(c, regVerifyCount) {

		const ip = reqUtils.getIp(c)

		const row = await orm(c).select().from(verifyRecord).where(and(eq(verifyRecord.ip, ip),eq(verifyRecord.type,verifyRecordType.REG))).get();

		if (row) {
			if (row.count >= regVerifyCount){
				return true
			}

		}

		return false

	},

	async isOpenAddVerify(c, addVerifyCount) {

		const ip = reqUtils.getIp(c)

		const row = await orm(c).select().from(verifyRecord).where(and(eq(verifyRecord.ip, ip),eq(verifyRecord.type,verifyRecordType.ADD))).get();

		if (row) {

			if (row.count >= addVerifyCount){
				return true
			}

		}

		return false

	},

	async increaseRegCount(c) {

		const ip = reqUtils.getIp(c)

		const row = await orm(c).select().from(verifyRecord).where(and(eq(verifyRecord.ip, ip),eq(verifyRecord.type,verifyRecordType.REG))).get();
		const now = dayjs().format('YYYY-MM-DD HH:mm:ss');

		if (row) {
			return  orm(c).update(verifyRecord).set({
				count: sql`${verifyRecord.count}
		+ 1`, updateTime: now
			}).where(and(eq(verifyRecord.ip, ip),eq(verifyRecord.type,verifyRecordType.REG))).returning().get();
		} else {
			return  orm(c).insert(verifyRecord).values({ip, type: verifyRecordType.REG}).returning().run();
		}
	},

	async increaseAddCount(c) {

		const ip = reqUtils.getIp(c)

		const row = await orm(c).select().from(verifyRecord).where(and(eq(verifyRecord.ip, ip),eq(verifyRecord.type,verifyRecordType.ADD))).get();
		const now = dayjs().format('YYYY-MM-DD HH:mm:ss');

		if (row) {
			return orm(c).update(verifyRecord).set({
				count: sql`${verifyRecord.count}
		+ 1`, updateTime: now
			}).where(and(eq(verifyRecord.ip, ip),eq(verifyRecord.type,verifyRecordType.ADD))).returning().get();
		} else {
			return orm(c).insert(verifyRecord).values({ip, type: verifyRecordType.ADD}).returning().get();
		}
	}

};

export default verifyRecordService;
