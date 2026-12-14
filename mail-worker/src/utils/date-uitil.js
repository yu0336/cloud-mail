import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import timezone from 'dayjs/plugin/timezone'
dayjs.extend(utc)
dayjs.extend(timezone)

export function formatDetailDate(time) {
	return dayjs(time).format('YYYY-MM-DD HH:mm:ss')
}

export function toUtc(time) {
	return dayjs.utc(time || dayjs())
}

// Asia/Shanghai 当日 0 点对应的 UTC 时间字符串（上海无夏令时，固定 UTC+8）
export function shanghaiDayStartUtc() {
	return dayjs.utc().add(8, 'hour').startOf('day').subtract(8, 'hour').format('YYYY-MM-DD HH:mm:ss')
}

// Asia/Shanghai 当日日期字符串，作为每日配额的计数键
export function shanghaiDayString() {
	return dayjs.utc().add(8, 'hour').format('YYYY-MM-DD')
}
