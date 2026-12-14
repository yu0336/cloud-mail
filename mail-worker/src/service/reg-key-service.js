import orm from '../entity/orm';
import regKey from '../entity/reg-key';
import { inArray, like, eq, desc, sql, or, and, gt, isNull } from 'drizzle-orm';
import roleService from './role-service';
import BizError from '../error/biz-error';
import { toUtc } from '../utils/date-uitil';
import userService from './user-service';
import { regKeyConst } from '../const/entity-const';
import { t } from '../i18n/i18n.js';

// 避开易混字符（0/O、1/I/L）的邀请码字母表
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// 自定义邀请码必须与生成码同格式，保证熵下限
const CODE_FORMAT = new RegExp(`^[${CODE_ALPHABET}]{4}-[${CODE_ALPHABET}]{4}-[${CODE_ALPHABET}]{4}$`);

// 统一大小写与首尾空白，使小写输入的邀请码也能匹配
function normalizeCode(code) {
	return typeof code === 'string' ? code.trim().toUpperCase() : code;
}

function randomCode() {
	const bytes = new Uint8Array(12);
	let code = '';
	while (code.length < 12) {
		crypto.getRandomValues(bytes);
		for (const byte of bytes) {
			// 拒绝采样避免取模偏差：31 * 8 = 248
			if (byte < 248 && code.length < 12) {
				code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
			}
		}
	}
	return `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8, 12)}`;
}

const regKeyService = {

	// 生成一个未被占用的随机邀请码（不落库，供管理员预览）
	async generate(c) {
		for (let i = 0; i < 10; i++) {
			const code = randomCode();
			const exist = await this.selectByCode(c, code);
			if (!exist) {
				return code;
			}
		}
		throw new BizError(t('regKeyGenerateFail'));
	},

	async add(c, params, userId) {

		let {code,roleId,count,expireTime} = params;

		count = Number(count) || 1;
		if (!Number.isInteger(count) || count < 1) {
			throw new BizError(t('emptyRegKey'));
		}

		const roleRow = await roleService.selectById(c, roleId);
		if (!roleRow) {
			throw new BizError(t('roleNotExist'));
		}

		// 有效期可选：留空表示永不过期
		if (expireTime) {
			const expireUtc = toUtc(expireTime)
			if (!expireUtc.isValid()) {
				throw new BizError(t('emptyRegKeyExpire'));
			}
			expireTime = expireUtc.format('YYYY-MM-DD HH:mm:ss')
		} else {
			expireTime = null
		}

		// 未填写邀请码时由服务器随机生成；自定义码必须与生成码同格式
		code = normalizeCode(code);
		if (!code) {
			code = await this.generate(c);
		} else {
			if (!CODE_FORMAT.test(code)) {
				throw new BizError(t('regKeyCodeFormat'));
			}
			const regKeyRow = await orm(c).select().from(regKey).where(eq(regKey.code, code)).get();
			if (regKeyRow) {
				throw new BizError(t('isExistRegKye'));
			}
		}

		await orm(c).insert(regKey).values({code,roleId,count,totalCount: count,status: regKeyConst.status.ACTIVE,userId,expireTime}).run();
		return code;
	},

	// 作废邀请码：保留记录但不可再用
	async revoke(c, params) {
		const regKeyId = Number(params.regKeyId);
		if (!regKeyId) {
			throw new BizError(t('notExistRegKey'));
		}
		await orm(c).update(regKey)
			.set({ status: regKeyConst.status.REVOKED })
			.where(eq(regKey.regKeyId, regKeyId))
			.run();
	},

	async delete(c, params) {
		let {regKeyIds} = params;
		regKeyIds = regKeyIds.split(',').map(id => Number(id));
		await orm(c).delete(regKey).where(inArray(regKey.regKeyId,regKeyIds)).run();
	},

	async clearNotUse(c) {
		const now = toUtc().format('YYYY-MM-DD HH:mm:ss')
		await orm(c).delete(regKey).where(or(eq(regKey.count, 0), sql`datetime(${regKey.expireTime}) <= datetime(${now})`)).run();
	},

	selectByCode(c, code) {
		return orm(c).select().from(regKey).where(eq(regKey.code, normalizeCode(code))).get();
	},

	async list(c, params) {

		const {code} = params
		let query = orm(c).select().from(regKey)

		if (code) {
			query = query.where(like(regKey.code, `${code}%`))
		}

		const regKeyList = await query.orderBy(desc(regKey.regKeyId)).all();
		const roleList = await roleService.roleSelectUse(c);

		const now = toUtc()

		regKeyList.forEach(regKeyRow => {

			const index = roleList.findIndex(roleRow => roleRow.roleId === regKeyRow.roleId)
			regKeyRow.roleName = index > -1 ? roleList[index].name : ''

			// expireTime 为空表示永不过期；expired 单独标记供前端区分展示
			regKeyRow.expired = !!regKeyRow.expireTime && !toUtc(regKeyRow.expireTime).isAfter(now)
			regKeyRow.usedCount = Math.max((regKeyRow.totalCount || regKeyRow.count) - regKeyRow.count, 0)
		})

		return regKeyList;
	},

	async consumeCount(c, code) {
		// 原子扣减时复检有效期，防止校验后、扣减前邀请码过期
		const now = toUtc().format('YYYY-MM-DD HH:mm:ss');
		const rows = await orm(c).update(regKey)
			.set({ count: sql`${regKey.count} - 1` })
			.where(and(
				eq(regKey.code, normalizeCode(code)),
				gt(regKey.count, 0),
				eq(regKey.status, regKeyConst.status.ACTIVE),
				or(isNull(regKey.expireTime), sql`datetime(${regKey.expireTime}) > datetime(${now})`)
			))
			.returning({ regKeyId: regKey.regKeyId });
		return rows.length > 0;
	},

	async restoreCount(c, code) {
		await orm(c).update(regKey)
			.set({ count: sql`${regKey.count} + 1` })
			.where(eq(regKey.code, normalizeCode(code)))
			.run();
	},

	async history(c, params) {
		const { regKeyId } = params;
		return userService.listByRegKeyId(c, regKeyId);
	}
}

export default regKeyService;
