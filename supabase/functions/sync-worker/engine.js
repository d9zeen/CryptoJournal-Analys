// СГЕНЕРИРОВАНО `npm run build:functions` из src/lib/sync/server.ts — не править руками.
// src/lib/calc/trade.ts
/** рынки, где цена выхода может быть 0 (проигравший исход, опцион истёк «вне денег») */
const exitZeroOk = (m) => m === "prediction" || m === "option";
const dir = (side) => side === "long" ? 1 : -1;
const valid = (n) => typeof n === "number" && Number.isFinite(n) && n > 0;
/** PnL инверсного контракта в монете (например, в BTC для BTCUSD). */
function inversePnlCoin(t) {
	if (!valid(t.entryPrice) || !valid(t.exitPrice) || !valid(t.sizeUsd)) return null;
	return dir(t.side) * t.sizeUsd * (1 / t.entryPrice - 1 / t.exitPrice);
}
/** Валовый PnL до комиссий и фандинга, USD. null — если сделка не закрыта или не хватает данных. */
function grossPnl(t) {
	const exit = t.exitPrice;
	const exitOk = typeof exit === "number" && Number.isFinite(exit) && (exit > 0 || exitZeroOk(t.marketType) && exit === 0);
	if (!valid(t.entryPrice) || !exitOk || !valid(t.sizeUsd)) return null;
	if (t.marketType === "inverse") return inversePnlCoin(t) * exit;
	const qty = t.sizeUsd / t.entryPrice;
	return dir(t.side) * (exit - t.entryPrice) * qty;
}
/** Риск в USD до стопа: размер × |стоп − вход| / вход. */
function riskUsd(t) {
	if (!valid(t.entryPrice) || !valid(t.sizeUsd) || !valid(t.stopLoss)) return null;
	const risk = t.sizeUsd * Math.abs(t.stopLoss - t.entryPrice) / t.entryPrice;
	return risk > 0 ? risk : null;
}
/** R-multiple = PnL / риск. null, если нет стопа или PnL. */
function rMultiple(pnl, risk) {
	if (pnl === null || pnl === void 0 || !Number.isFinite(pnl) || !valid(risk)) return null;
	return pnl / risk;
}
/** Округление для сохранения в базу. */
function round(n, digits = 8) {
	const f = 10 ** digits;
	return Math.round(n * f) / f;
}

// src/lib/import/csv.ts
const CANDIDATES = [
	",",
	";",
	"	"
];
/** Разделитель — тот, что чаще всего встречается в первой строке вне кавычек. */
function detectDelimiter(text) {
	const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
	let best = ",";
	let bestCount = 0;
	for (const d of CANDIDATES) {
		let count = 0;
		let quoted = false;
		for (const ch of firstLine) if (ch === "\"") quoted = !quoted;
		else if (!quoted && ch === d) count++;
		if (count > bestCount) {
			best = d;
			bestCount = count;
		}
	}
	return best;
}
function parseCsv(input) {
	const text = input.replace(/^﻿/, "");
	const delimiter = detectDelimiter(text);
	const records = [];
	let row = [];
	let field = "";
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (quoted) {
			if (ch === "\"") {
				if (text[i + 1] === "\"") {
					field += "\"";
					i++;
				} else quoted = false;
			} else field += ch;
			continue;
		}
		if (ch === "\"" && field === "") quoted = true;
		else if (ch === delimiter) {
			row.push(field);
			field = "";
		} else if (ch === "\n" || ch === "\r") {
			if (ch === "\r" && text[i + 1] === "\n") i++;
			row.push(field);
			records.push(row);
			row = [];
			field = "";
		} else field += ch;
	}
	if (field !== "" || row.length) {
		row.push(field);
		records.push(row);
	}
	const [headerRow = [], ...rows] = records.filter((r) => r.some((c) => c.trim() !== ""));
	return {
		headers: headerRow.map((h) => h.trim()),
		rows: rows.map((r) => r.map((c) => c.trim())),
		delimiter
	};
}

// src/lib/import/mapping.ts
/** Сопоставление колонок файла с полями импорта по названиям (синонимам). */
/** Заголовок → ключ для сравнения: без регистра, скобок «(UTC+0)», пробелов и знаков. */
function normalizeHeader(h) {
	return h.toLowerCase().replace(/ё/g, "е").replace(/\([^)]*\)/g, "").replace(/[^\p{L}\p{N}]/gu, "");
}
/**
* Автосопоставление: для каждого поля — первая колонка, чьё название совпадает с одним из синонимов.
* Одна колонка не может достаться двум полям (приоритет — у поля, объявленного раньше).
*/
function autoMap(headers, aliases, fuzzy = {}) {
	const norm = headers.map(normalizeHeader);
	const used = /* @__PURE__ */ new Set();
	const out = {};
	for (const field of Object.keys(aliases)) {
		const keys = aliases[field].map(normalizeHeader);
		let idx = -1;
		for (const k of keys) {
			idx = norm.findIndex((h, i) => h === k && !used.has(i));
			if (idx !== -1) break;
		}
		if (idx !== -1) used.add(idx);
		out[field] = idx;
	}
	for (const field of Object.keys(fuzzy)) {
		const rule = fuzzy[field];
		if (!rule || out[field] !== -1) continue;
		let best = -1;
		let bestScore = -Infinity;
		norm.forEach((h, i) => {
			if (used.has(i) || !rule.words.some((w) => h.includes(w))) return;
			const score = (rule.prefer.some((w) => h.includes(w)) ? 1 : 0) - (rule.avoid.some((w) => h.includes(w)) ? 2 : 0);
			if (score > bestScore) {
				best = i;
				bestScore = score;
			}
		});
		if (best !== -1) {
			used.add(best);
			out[field] = best;
		}
	}
	return out;
}

// src/lib/import/fields.ts
const FIELDS = {
	orderId: [
		"Order ID",
		"Order No",
		"Order Number",
		"OrderId",
		"Trade ID",
		"Exec ID",
		"Transaction ID",
		"ID ордера",
		"Номер ордера",
		"ID"
	],
	symbol: [
		"Contracts",
		"Contract",
		"Symbol",
		"Futures",
		"Instrument",
		"Market",
		"Trading Pair",
		"Pair",
		"Ticker",
		"Контракты",
		"Контракт",
		"Символ",
		"Торговая пара",
		"Пара",
		"Инструмент"
	],
	side: [
		"Closing Direction",
		"Close Direction",
		"Position Side",
		"Position Direction",
		"Pos. Side",
		"Direction",
		"Side",
		"Order Direction",
		"Trade Side",
		"Action",
		"Направление закрытия",
		"Направление",
		"Сторона"
	],
	qty: [
		"Closed Qty",
		"Closed Size",
		"Closed Amount",
		"Closed Quantity",
		"Close Amount",
		"Filled Qty",
		"Filled Quantity",
		"Filled Size",
		"Exec Qty",
		"Exec Quantity",
		"Executed Qty",
		"Executed Quantity",
		"Trade Qty",
		"Trade Quantity",
		"Deal Qty",
		"Qty",
		"Quantity",
		"Size",
		"Position Size",
		"Executed",
		"Filled",
		"No. of shares",
		"Shares",
		"Units",
		"Кол-во",
		"Количество",
		"Закрытое количество",
		"Исполненное количество",
		"Объем",
		"Объём"
	],
	entryValue: [
		"Entry Value",
		"Cum Entry Value",
		"Position Value",
		"Open Value",
		"Стоимость входа",
		"Стоимость позиции"
	],
	entryPrice: [
		"Entry Price",
		"Avg Entry Price",
		"Average Entry Price",
		"Avg. Open Price",
		"Avg Open Price",
		"Average Open Price",
		"Average Opening Price",
		"Opening Price",
		"Open Price",
		"Цена входа",
		"Средняя цена входа",
		"Цена открытия"
	],
	exitPrice: [
		"Exit Price",
		"Avg Exit Price",
		"Average Exit Price",
		"Avg. Close Price",
		"Avg Close Price",
		"Average Close Price",
		"Average Closing Price",
		"Closing Price",
		"Close Price",
		"Цена выхода",
		"Средняя цена выхода",
		"Цена закрытия"
	],
	price: [
		"Price",
		"Filled Price",
		"Fill Price",
		"Exec Price",
		"Trade Price",
		"Avg. Price",
		"Avg Price",
		"Average Price",
		"Deal Price",
		"Price / share",
		"Цена",
		"Цена исполнения"
	],
	fxRate: ["Exchange rate", "Курс обмена"],
	value: [
		"Exec Value",
		"Filled Value",
		"Executed Value",
		"Trade Value",
		"Deal Value",
		"Amount",
		"Value",
		"Total",
		"Turnover",
		"Сумма",
		"Сумма исполнения"
	],
	pnl: [
		"Total result",
		"Closed P&L",
		"Closed PnL",
		"Realized Profit",
		"Realized P&L",
		"Realized PnL",
		"Realised P&L",
		"Realised PnL",
		"Net PnL",
		"P&L",
		"PnL",
		"Profit",
		"Result",
		"Закрытый P&L",
		"Закрытые P&L",
		"Закрытый PnL",
		"Реализованный P&L",
		"Реализованный PnL",
		"Прибыль/убыток"
	],
	openFee: [
		"Opening Fee",
		"Open Fee",
		"Opening Fees",
		"Комиссия за открытие"
	],
	closeFee: [
		"Closing Fee",
		"Close Fee",
		"Closing Fees",
		"Комиссия за закрытие"
	],
	fee: [
		"Trading Fee",
		"Trading Fees",
		"Exec Fee",
		"Fee",
		"Fees",
		"Total Fee",
		"Commission",
		"Currency conversion fee",
		"Комиссия",
		"Комиссии",
		"Торговая комиссия"
	],
	feeCoin: [
		"Fee Coin",
		"Fee Currency",
		"Fee Asset",
		"Fee Unit",
		"Commission Asset",
		"Валюта комиссии"
	],
	funding: [
		"Funding Fee",
		"Funding",
		"Funding Fees",
		"Overnight interest",
		"Фандинг",
		"Комиссия за финансирование",
		"Ставка финансирования"
	],
	rowType: [
		"Record Type",
		"Filled Type",
		"Fill Type",
		"Exec Type",
		"Execution Type",
		"Transaction Type",
		"Тип исполнения"
	],
	orderPrice: ["Order Price", "Цена ордера"],
	sideHint: [
		"Open/Close",
		"Open Close",
		"Trade Type",
		"Position Effect",
		"Effect",
		"Action Type",
		"Type",
		"Тип сделки",
		"Открытие/Закрытие"
	],
	leverage: [
		"Leverage",
		"Плечо",
		"Кредитное плечо"
	],
	openTime: [
		"Date opened",
		"Open Time",
		"Opening Time",
		"Opened Time",
		"Time Opened",
		"Opened",
		"Entry Time",
		"Время открытия",
		"Время входа"
	],
	closeTime: [
		"Date closed",
		"Trade Time",
		"Close Time",
		"Closing Time",
		"Closed Time",
		"Time Closed",
		"Closed",
		"Exit Time",
		"Exec Time",
		"Date(UTC)",
		"Time",
		"Updated Time",
		"Created Time",
		"Transaction Time",
		"Date",
		"Время сделки",
		"Время закрытия",
		"Время исполнения",
		"Время",
		"Дата"
	]
};
/**
* Запасной поиск, если точного названия нет: колонка, в названии которой есть такое слово
* (биржи часто меняют заголовки: «Filled Quantity», «Qty(BTC)», «Exec. Qty / Contracts»).
* prefer — слова, которые делают колонку предпочтительнее (исполненный объём, а не объём ордера), avoid — наоборот.
*/
const FUZZY = {
	qty: {
		words: [
			"qty",
			"quantity",
			"size",
			"volume",
			"количество",
			"колво",
			"объем"
		],
		prefer: [
			"fill",
			"exec",
			"trade",
			"deal",
			"closed",
			"исполн"
		],
		avoid: [
			"order",
			"leaves",
			"remain",
			"cancel",
			"ордер"
		]
	},
	value: {
		words: [
			"value",
			"turnover",
			"notional",
			"стоимость",
			"сумма"
		],
		prefer: [
			"fill",
			"exec",
			"trade",
			"deal",
			"исполн"
		],
		avoid: [
			"order",
			"entry",
			"position",
			"ордер"
		]
	}
};
/** Валюты, комиссия в которых уже в долларах */
const USD_COINS = /* @__PURE__ */ new Set([
	"USDT",
	"USDC",
	"USD",
	"BUSD",
	"FDUSD",
	"TUSD",
	"USDE",
	"DAI"
]);
/** Убираем хвосты бессрочных контрактов: BTC-USDT-SWAP → BTC-USDT, BTCPERP → BTC */
function core(symbol) {
	return symbol.replace(/[-_]?(SWAP|PERPETUAL|PERP)$/, "");
}
/** BTCUSD, BTC-USD-SWAP, BTCUSDZ26 — инверсные (coin-M); остальное — USDT/USDC (linear). */
function marketOf(symbol) {
	const s = core(symbol);
	return /USD$/.test(s) || /USD[FGHJKMNQUVXZ]\d{2}$/.test(s) || /-USD-\d{6}$/.test(s) ? "inverse" : "linear";
}
/** «BTCUSDT Perpetual», «btc-usdt» → BTCUSDT / BTC-USDT; null — если не похоже на пару. */
function normalizeSymbol(raw) {
	const s = (raw ?? "").trim().split(/\s+/)[0]?.toUpperCase() ?? "";
	return /^[A-Z0-9._/-]{2,30}$/.test(s) ? s : null;
}
/**
* Направление ПОЗИЦИИ из колонки направления.
* «Long/Short/Лонг/Шорт» — понятно и так. Buy/Sell: при meaning='closing' это закрывающий ордер
* (Sell закрывает лонг — Bybit Closed P&L), при 'opening' — открывающий (Buy = long).
*/
function positionSide(raw, meaning = "closing") {
	const s = (raw ?? "").trim().toLowerCase();
	if (/long|лонг/.test(s)) return "long";
	if (/short|шорт/.test(s)) return "short";
	const buy = /buy|покупк|купить|^b$/.test(s);
	const sell = /sell|продаж|продать|^s$/.test(s);
	if (!buy && !sell) return null;
	if (meaning === "closing") return sell ? "long" : "short";
	return buy ? "long" : "short";
}
/** Если заголовок колонки говорит сам за себя — он важнее настройки биржи */
function sideMeaningFromHeader(header, fallback) {
	const h = (header ?? "").toLowerCase();
	if (/clos|закр/.test(h)) return "closing";
	if (/position|позиц|open|откр/.test(h)) return "opening";
	return fallback;
}
/** Просто «Long» / «Short» (без открытия / закрытия) → +1 / −1, иначе null */
function bareSide(raw) {
	const s = (raw ?? "").trim().toLowerCase();
	if (/^(long|лонг|多)$/.test(s)) return 1;
	if (/^(short|шорт|空)$/.test(s)) return -1;
	return null;
}
/** Знак исполнения в истории сделок: +1 — покупка (растит лонг / закрывает шорт), −1 — продажа. */
function fillSign(raw) {
	const s = (raw ?? "").trim().toLowerCase().replace(/[_\-/\s]+/g, " ");
	if (!s) return null;
	if (/开多|平空/.test(s)) return 1;
	if (/开空|平多/.test(s)) return -1;
	const long = /long|лонг|^l$/.test(s);
	const short = /short|шорт/.test(s);
	const open = /open|откр|^o\b|\bo$/.test(s);
	const close = /clos|закр|^c\b|\bc$/.test(s);
	if (long && open) return 1;
	if (long && close) return -1;
	if (short && open) return -1;
	if (short && close) return 1;
	if (/buy|bid|покупк|купить|куплено|^b$|^bo$|^bc$|买/.test(s)) return 1;
	if (/sell|ask|продаж|продать|продано|^s$|^so$|^sc$|卖/.test(s)) return -1;
	return null;
}
/**
* Строка выгрузки — не сделка: пополнение, вывод, дивиденд, проценты, обмен валюты, карта (Trading 212 и брокеры).
* Такие строки пропускаем молча — это не ошибка файла.
*/
function isNonTradeRow(action) {
	return /deposit|withdraw|dividend|interest|currency conversion|card (debit|credit)|cashback|spending|lending|transfer|stock split|пополнен|вывод|дивиденд|процент/i.test((action ?? "").trim());
}
/** Валюта комиссии: из отдельной колонки или из хвоста значения («0.0001BNB») */
function feeCoinOf(feeCell, coinCell) {
	const c = (coinCell ?? "").trim().toUpperCase();
	if (c) return c;
	const m = /([A-Za-z]{2,10})\s*$/.exec(feeCell ?? "");
	return m ? m[1].toUpperCase() : null;
}
/** Комиссия — самой монетой пары (BTC у BTCUSDT)? */
const isBaseCoin = (coin, symbol) => Boolean(coin) && !USD_COINS.has(coin) && symbol.startsWith(coin);
/**
* Комиссия → USD. Валюта-доллар — как есть; базовая монета пары (BTC у BTCUSDT, BTC у BTCUSD) — × цену;
* посторонняя монета (BNB и т.п.) — перевести нельзя: null.
*/
function feeToUsd(amount, coin, symbol, price, market) {
	const a = Math.abs(amount);
	if (!coin) return market === "inverse" ? a * price : a;
	if (USD_COINS.has(coin)) return a;
	if (isBaseCoin(coin, symbol)) return a * price;
	return null;
}

// src/lib/import/values.ts
/** Разбор значений из ячеек CSV: числа в разных форматах, даты, смещение часового пояса. */
/**
* Число из ячейки: «1234.5», «1,234.50», «1 234,5», «-0.012 USDT», «+12%».
* Пусто, «--», «N/A» → null.
*/
function parseNumberCell(raw) {
	if (raw === void 0) return null;
	let s = raw.trim().replace(/[\s  ]/g, "");
	if (s === "" || /^(-+|n\/?a|null|none|—)$/i.test(s)) return null;
	s = s.replace(/\u2212/g, "-");
	s = s.replace(/^[^\d+\-.,]+|[^\d.,]+$/g, "");
	s = s.replace(/^\+/, "");
	const lastDot = s.lastIndexOf(".");
	const lastComma = s.lastIndexOf(",");
	if (lastDot !== -1 && lastComma !== -1) s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
	else if (lastComma !== -1) s = /^-?\d{1,3}(,\d{3})+$/.test(s) && !/^-?0,/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
	if (!/^-?\d*\.?\d+(e[-+]?\d+)?$/i.test(s)) return null;
	const n = Number(s);
	return Number.isFinite(n) ? n : null;
}
/** Смещение из заголовка вида «Trade Time(UTC+3)» / «UTC-05:30», в минутах. null — не указано. */
function offsetFromHeader(header) {
	const m = /UTC\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?/i.exec(header);
	if (!m) return /\bUTC\b/i.test(header) ? 0 : null;
	const minutes = Number(m[2]) * 60 + Number(m[3] ?? 0);
	return m[1] === "-" ? -minutes : minutes;
}
/**
* Дата/время из ячейки → ISO (UTC).
* Понимает: 2026-11-03 14:05[:06], 2026/11/03 14:05, 03.11.2026 14:05, 11/03/2026 14:05 (м/д/г или д/м/г),
* ISO с «Z» или смещением, unix-время в секундах и миллисекундах.
* offsetMinutes — пояс, в котором записано время без явного смещения (UTC+3 → 180).
* dayFirst — порядок в датах через косую черту: один на весь файл (slashDateOrder); не передали — по самой дате.
*/
function parseDateCell(raw, offsetMinutes = 0, dayFirst) {
	if (!raw) return null;
	const s = raw.trim();
	if (s === "") return null;
	if (/^\d{10}(\d{3})?$/.test(s)) {
		const ms = s.length === 13 ? Number(s) : Number(s) * 1e3;
		return new Date(ms).toISOString();
	}
	const spaced = /^(\d{4}-\d{2}-\d{2}) (\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)\s*(Z|[+-]\d{2}):?(\d{2})?$/i.exec(s);
	if (spaced) {
		const tz = spaced[3].toUpperCase() === "Z" ? "Z" : `${spaced[3]}:${spaced[4] ?? "00"}`;
		const d = /* @__PURE__ */ new Date(`${spaced[1]}T${spaced[2].padStart(spaced[2].indexOf(":") === 1 ? spaced[2].length + 1 : 0, "0")}${tz}`);
		return Number.isNaN(d.getTime()) ? null : d.toISOString();
	}
	if (/T.*(Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
		const d = new Date(s);
		return Number.isNaN(d.getTime()) ? null : d.toISOString();
	}
	let y, mo, d;
	let rest;
	let m;
	const timeFirst = /^(\d{1,2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:\s*[AP]M)?)\s+(\S+)$/i.exec(s);
	if (timeFirst) return parseDateCell(`${timeFirst[2]} ${timeFirst[1]}`, offsetMinutes, dayFirst);
	if (m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(.*)$/.exec(s)) [y, mo, d, rest] = [
		Number(m[1]),
		Number(m[2]),
		Number(m[3]),
		m[4]
	];
	else if (m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(.*)$/.exec(s)) [d, mo, y, rest] = [
		Number(m[1]),
		Number(m[2]),
		Number(m[3]),
		m[4]
	];
	else if (m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(.*)$/.exec(s)) {
		const a = Number(m[1]);
		const b = Number(m[2]);
		[d, mo] = a > 12 || dayFirst && b <= 12 ? [a, b] : [b, a];
		y = Number(m[3]);
		rest = m[4];
	} else return null;
	const t = /^[T\s,]*(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?\s*(AM|PM)?\s*$/i.exec(rest);
	if (rest.trim() !== "" && !t) return null;
	let hh = t ? Number(t[1]) : 0;
	const mm = t ? Number(t[2]) : 0;
	const ss = t?.[3] ? Number(t[3]) : 0;
	const msec = t?.[4] ? Number(t[4].padEnd(3, "0")) : 0;
	const ampm = t?.[5]?.toUpperCase();
	if (ampm === "PM" && hh < 12) hh += 12;
	if (ampm === "AM" && hh === 12) hh = 0;
	if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59 || ss > 59) return null;
	const utc = Date.UTC(y, mo - 1, d, hh, mm, ss, msec) - offsetMinutes * 6e4;
	if (new Date(Date.UTC(y, mo - 1, d)).getUTCDate() !== d) return null;
	return new Date(utc).toISOString();
}
/**
* 03/11/2026 — 3 ноября или 11 марта? По одной дате не понять, поэтому решаем один раз на весь файл (иначе месяцы перемешиваются):
*  1) где-то число больше 12 — это день;
*  2) при одном из порядков дата оказывается в будущем — значит, другой;
*  3) при одном порядке строки идут по времени, при другом — вразнобой (или заметно ровнее);
*  4) дни в файле меняются чаще, чем месяцы;
*  5) не помогло — месяц / день, как раньше.
* null — таких дат в файле нет.
*/
function slashDateOrder(cells, now = /* @__PURE__ */ new Date()) {
	const dates = [];
	for (const c of cells) {
		const m = /(?:^|\s)(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/.exec(c ?? "");
		if (m) dates.push([
			Number(m[1]),
			Number(m[2]),
			Number(m[3])
		]);
	}
	if (!dates.length) return null;
	const over = (i) => dates.filter((d) => d[i] > 12).length;
	const [a0, b0, y0] = dates.find(([a, b]) => a !== b) ?? dates[0];
	const sample = `${String(a0).padStart(2, "0")}/${String(b0).padStart(2, "0")}/${y0}`;
	if (over(0) || over(1)) return {
		dayFirst: over(0) >= over(1),
		sure: true,
		sample
	};
	const byDay = dates.map(([a, b, y]) => Date.UTC(y, b - 1, a));
	const byMonth = dates.map(([a, b, y]) => Date.UTC(y, a - 1, b));
	const limit = now.getTime() + 864e5;
	const future = (list) => list.some((t) => t > limit);
	if (future(byDay) !== future(byMonth)) return {
		dayFirst: future(byMonth),
		sure: true,
		sample
	};
	const disorder = (list) => {
		let up = 0;
		let down = 0;
		for (let i = 1; i < list.length; i++) {
			if (list[i] < list[i - 1]) up++;
			if (list[i] > list[i - 1]) down++;
		}
		return Math.min(up, down);
	};
	const [dd, dm] = [disorder(byDay), disorder(byMonth)];
	if (dd !== dm && Math.min(dd, dm) * 4 <= Math.max(dd, dm)) return {
		dayFirst: dd < dm,
		sure: Math.min(dd, dm) === 0,
		sample
	};
	const kinds = (i) => new Set(dates.map((d) => d[i])).size;
	return {
		dayFirst: kinds(0) > kinds(1),
		sure: dates.every(([a, b]) => a === b),
		sample
	};
}
/** Короткий стабильный хэш строки (FNV-1a 32 бита ×2) — для id строк без Order ID. */
function stableHash(s) {
	let h1 = 2166136261;
	let h2 = 16777619;
	for (let i = 0; i < s.length; i++) {
		const c = s.charCodeAt(i);
		h1 = Math.imul(h1 ^ c, 16777619);
		h2 = Math.imul(h2 ^ c, 1540483477);
	}
	return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

// src/lib/import/plan.ts
/** Подготовка импорта: файл → строки → что вставляем, что пропускаем и почему. */
/** Разобрать текст файла. mapping / offset — ручные поправки пользователя (иначе автоопределение). */
function prepareImport(source, parser, overrides = {}) {
	const table = typeof source === "string" ? parseCsv(source) : source;
	const auto = !overrides.mapping;
	let mapping = overrides.mapping ?? autoMap(table.headers, parser.fields, FUZZY);
	if (auto && parser.mode(mapping) === "fills") mapping = repairSide(table, mapping);
	if (auto && parser.mode(mapping) === "positions" && mapping.side < 0 && (mapping.sideHint ?? -1) >= 0) mapping = {
		...mapping,
		side: mapping.sideHint,
		sideHint: -1
	};
	const timeCol = mapping[parser.timeField];
	const fromHeader = timeCol >= 0 ? offsetFromHeader(table.headers[timeCol]) : null;
	const utcOffsetMinutes = overrides.utcOffsetMinutes ?? fromHeader ?? 0;
	const missing = parser.missing(mapping);
	const mode = parser.mode(mapping);
	const timeCells = (i) => i >= 0 ? table.rows.map((r) => r[i]) : [];
	const slashDates = slashDateOrder(timeCells(timeCol)) ?? slashDateOrder(timeCells(mapping.openTime ?? -1));
	const base = {
		utcOffsetMinutes,
		dayFirst: overrides.dayFirst ?? slashDates?.dayFirst,
		market: overrides.market ?? "auto"
	};
	let rows = missing.length ? [] : parser.parse(table, mapping, base);
	let sideFallback = null;
	if (mode === "fills" && rows.length) {
		if (rows.filter((r) => r.error === "side").length > rows.length / 2) {
			let best = {
				trades: 0,
				open: Infinity
			};
			let fallbackRows = null;
			const vote = longIsBuyVote(table, mapping);
			const order = vote !== null && vote >= .95 ? ["longIsBuy"] : mapping.pnl >= 0 ? [
				"positionSide",
				"qtySign",
				"longIsBuy"
			] : [
				"qtySign",
				"longIsBuy",
				"positionSide"
			];
			for (const fb of order) {
				const tryRows = parser.parse(table, mapping, {
					...base,
					sideFallback: fb
				});
				if (tryRows.filter((r) => r.error === "side").length > tryRows.length * .1) continue;
				const trades = tryRows.filter((r) => r.trade).length;
				const open = tryRows.filter((r) => r.error === "stillOpen").length;
				if (trades > 0 && (trades >= open * 2 || order.length === 1) && trades > best.trades) {
					best = {
						trades,
						open
					};
					rows = tryRows;
					sideFallback = fb;
					if (fb === "positionSide") break;
				}
				if (fb === "positionSide") fallbackRows = tryRows;
			}
			if (!sideFallback && fallbackRows) {
				rows = fallbackRows;
				sideFallback = "positionSide";
			}
		}
	}
	return {
		table,
		mapping,
		utcOffsetMinutes,
		offsetDetected: fromHeader !== null,
		slashDates,
		missing,
		mode,
		rows,
		sideFallback
	};
}
/**
* Доля исполнений, где «Long» / «Short» совпадает с покупкой / продажей по цене ордера
* (покупка: цена ордера выше цены исполнения — защита рыночного ордера или лимит, исполненный не хуже).
* null — сравнить не по чему.
*/
function longIsBuyVote(table, mapping) {
	if (mapping.orderPrice < 0 || mapping.price < 0 || mapping.side < 0) return null;
	let agree = 0;
	let total = 0;
	for (const row of table.rows) {
		const dir = bareSide(row[mapping.side]);
		const order = parseNumberCell(row[mapping.orderPrice]);
		const fill = parseNumberCell(row[mapping.price]);
		if (!dir || !order || !fill || order <= 0 || order === fill) continue;
		total++;
		if ((order > fill ? 1 : -1) === dir) agree++;
	}
	return total >= 5 ? agree / total : null;
}
/**
* Направление в истории исполнений: если в найденной колонке значения непонятны,
* ищем другую колонку, где они читаются (Buy / Sell), или колонку-подсказку
* «открытие / закрытие», которая вместе с ней даёт направление («Long» + «Open»).
*/
function repairSide(table, mapping) {
	const sample = table.rows.slice(0, 300).filter((r) => r.some((c) => c.trim() !== ""));
	if (!sample.length) return mapping;
	const rate = (text) => sample.filter((r) => fillSign(text(r)) !== null).length / sample.length;
	const at = (row, i) => i >= 0 ? row[i] ?? "" : "";
	const s = mapping.side;
	const h = mapping.sideHint ?? -1;
	const current = (row) => fillSign(at(row, s)) !== null ? at(row, s) : `${at(row, s)} ${at(row, h)}`;
	if (s >= 0 && rate(current) >= .9) return mapping;
	const taken = new Set(Object.entries(mapping).filter(([f, i]) => i >= 0 && f !== "side" && f !== "sideHint").map(([, i]) => i));
	const cols = table.headers.map((_, i) => i).filter((i) => !taken.has(i) && i !== s);
	for (const c of cols) if (rate((r) => at(r, c)) >= .9) return {
		...mapping,
		side: c,
		sideHint: -1
	};
	if (s >= 0) {
		for (const c of cols) if (rate((r) => `${at(r, s)} ${at(r, c)}`) >= .9) return {
			...mapping,
			sideHint: c
		};
	}
	return mapping;
}
/**
* existingIds — external_id сделок этой биржи, которые уже есть у пользователя.
* remaining — сколько ещё сделок можно создать в этом месяце (null — без лимита).
* Если всё не влезает в лимит, берём самые старые: так история заполняется без дыр.
*/
function planImport(rows, existingIds, remaining) {
	const status = /* @__PURE__ */ new Map();
	const fresh = [];
	rows.forEach((r, i) => {
		if (!r.trade) status.set(i, "error");
		else if (existingIds.has(r.trade.external_id)) status.set(i, "duplicate");
		else fresh.push({
			r,
			i
		});
	});
	fresh.sort((a, b) => a.r.trade.exit_at.localeCompare(b.r.trade.exit_at) || a.r.line - b.r.line);
	const cap = remaining === null ? fresh.length : Math.max(0, remaining);
	fresh.forEach(({ i }, k) => status.set(i, k < cap ? "new" : "overLimit"));
	const counts = {
		new: 0,
		duplicate: 0,
		error: 0,
		overLimit: 0
	};
	for (const s of status.values()) counts[s]++;
	return {
		toInsert: fresh.slice(0, cap).map(({ r }) => r.trade),
		status,
		counts
	};
}

// src/lib/sync/cex.ts
var ExchangeError = class extends Error {
	kind;
	detail;
	constructor(kind, detail) {
		super(detail);
		this.kind = kind;
		this.detail = detail;
	}
};
const DAY$1 = 864e5;
/** Номер аккаунта биржи → строка (0 / пусто / мусор — null) */
const uidOf = (v) => {
	const s = typeof v === "number" || typeof v === "string" ? String(v).trim() : "";
	return s && s !== "0" && s.length <= 64 ? s : null;
};
/** Число из строки биржи; пусто / мусор — null */
const num$4 = (v) => {
	if (v === void 0 || v === null || v === "") return null;
	const n = Number(v);
	return Number.isFinite(n) ? n : null;
};
/** Отрезок [from, to] → окна не длиннее size */
function windows(from, to, size) {
	const out = [];
	for (let s = from; s < to; s += size) out.push([s, Math.min(s + size - 1, to)]);
	return out;
}
/** Задачи по `parallel` одновременно (биржи ограничивают число запросов в секунду) */
async function inBatches(items, parallel, fn) {
	for (let i = 0; i < items.length; i += parallel) await Promise.all(items.slice(i, i + parallel).map(fn));
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Не больше `perSecond` запросов за любую секунду — для бирж, которые за превышение блокируют (BingX — на 5 минут) */
function paced(call, perSecond, wait = sleep, now = Date.now) {
	const starts = [];
	let queue = Promise.resolve();
	return (path, params) => {
		const turn = queue.then(async () => {
			if (starts.length >= perSecond) {
				const left = starts[starts.length - perSecond] + 1e3 - now();
				if (left > 0) await wait(left);
			}
			starts.push(now());
		});
		queue = turn;
		return turn.then(() => call(path, params));
	};
}
/** Не больше `perMinute` «веса» за любую минуту (Binance): лёгкая синхронизация идёт без пауз, тяжёлая — ждёт, пока освободится место */
function weighted(call, perMinute, weightOf, wait = sleep, now = Date.now) {
	const spent = [];
	let queue = Promise.resolve();
	return (path, params) => {
		const w = weightOf(path);
		const turn = queue.then(async () => {
			for (;;) {
				const t = now();
				while (spent.length && spent[0].at <= t - 6e4) spent.shift();
				if (!spent.length || spent.reduce((s, x) => s + x.w, 0) + w <= perMinute) break;
				await wait(spent[0].at + 6e4 - t);
			}
			spent.push({
				at: now(),
				w
			});
		});
		queue = turn;
		return turn.then(() => call(path, params));
	};
}
/** BTC-USDT, BTC-USDT-SWAP, BTC_USDT → BTCUSDT (как у Bybit) */
const plainSymbol = (s) => s.toUpperCase().replace(/-SWAP$/, "").replace(/[-_/]/g, "");
const clampLeverage = (v) => Math.min(1e3, Math.max(1, v && v > 0 ? v : 1));

// src/lib/coin.ts
/**
* Опцион: Bybit — BTC-27DEC24-100000-C, ETH-3JAN25-3500-P-USDT (без котировки — расчёт в USDC);
* Binance — BTC-241227-100000-C (дата ГГММДД, расчёт в USDT)
*/
const OPTION_SYMBOL = /^([A-Z0-9]+)-(\d{1,2}[A-Z]{3}\d{2}|\d{6})-([\d.]+)-([CP])(?:-(USDT|USDC))?$/;
const MONTHS = [
	"JAN",
	"FEB",
	"MAR",
	"APR",
	"MAY",
	"JUN",
	"JUL",
	"AUG",
	"SEP",
	"OCT",
	"NOV",
	"DEC"
];
/** Дата опциона из тикера: 27DEC24 / 241227 → { y, m (0…11), d }; null — не дата */
function optionDate(code) {
	const a = /^(\d{1,2})([A-Z]{3})(\d{2})$/.exec(code);
	if (a) {
		const m = MONTHS.indexOf(a[2]);
		return m >= 0 ? {
			y: 2e3 + Number(a[3]),
			m,
			d: Number(a[1])
		} : null;
	}
	const b = /^(\d{2})(\d{2})(\d{2})$/.exec(code);
	if (b && Number(b[2]) >= 1 && Number(b[2]) <= 12) return {
		y: 2e3 + Number(b[1]),
		m: Number(b[2]) - 1,
		d: Number(b[3])
	};
	return null;
}
/**
* Тикер биржи → тикер монеты в нашей базе (coins.symbol, CoinGecko), когда они расходятся (проверка 28.11.2026 по всем сделкам и портфелям):
* TON — CoinGecko переименовал Toncoin в GRAM, а биржи торгуют TONUSDT; PUMPFUN — у Bybit, у CoinGecko PUMP.
* Этот же список — в SQL (public.trade_coin_symbol, 0027): сервер цен ищет монеты из сделок по тем же правилам.
*/
const COIN_ALIAS = {
	TON: "GRAM",
	PUMPFUN: "PUMP"
};
/** Монета с биржи → наша: обёртки Hyperliquid (UBTC → BTC) и расхождения тикеров. Один список для балансов и для истории покупок */
const ASSET_ALIAS = {
	UBTC: "BTC",
	UETH: "ETH",
	USOL: "SOL",
	USDT0: "USDT",
	...COIN_ALIAS
};
/** Под какими тикерами монету торгуют на биржах: GRAM → GRAM и TON (историю сделок спрашиваем по паре — нужен тикер биржи) */
const exchangeTickers = (coin) => [coin, ...Object.keys(COIN_ALIAS).filter((k) => COIN_ALIAS[k] === coin)];

// src/lib/sync/bybitOptions.ts
/**
* Опционы Bybit → сделки (владелец 09.12.2026: «купил опцион — его нет в статистике»).
* Готовой истории закрытых позиций по опционам у Bybit нет (closed-pnl — только linear / inverse), поэтому, как у Binance,
* собираем позиции из исполнений:
*  1. исполнения /v5/execution/list?category=option — окнами по 7 дней;
*  2. экспирации /v5/asset/delivery-record?category=option — опцион, доживший до даты, закрывается по стоимости на экспирации:
*     колл — max(0, цена монеты − страйк), пут — max(0, страйк − цена монеты); «вне денег» — 0;
*  3. исполнения → позиции от нуля до нуля по каждому опциону (купил — long, продал первым — short).
* Цена в сделке — премия за 1 монету (в USDC / USDT), size_usd — премия входа (цена × количество), плечо 1.
* PnL = ±(премия выхода − премия входа) × количество − комиссии.
* Ещё открытая позиция держит курсор синхронизации на своём первом исполнении (как Binance / Hyperliquid).
* С чего начинается список исполнений (позиция ноль или уже открыта раньше), говорит сама биржа: нынешняя позиция минус всё,
* что было в списке. Раньше это угадывали, и доливка к давно открытой позиции записывалась новой сделкой (поддельные биржи, 23.12.2026).
* Тот же разбор — для опционов Binance (binance.ts приводит их исполнения и экспирации к этому виду, exchange = 'binance').
*/
const num$3 = (s) => {
	if (s === void 0 || s === null || s === "") return null;
	const n = Number(s);
	return Number.isFinite(n) ? n : null;
};
/** Опцион по тикеру: страйк, колл / пут, время экспирации (Bybit и Binance — 08:00 UTC). null — не опцион */
function parseOption(symbol) {
	const m = OPTION_SYMBOL.exec(symbol.trim().toUpperCase());
	if (!m) return null;
	const strike = Number(m[3]);
	if (!Number.isFinite(strike) || strike <= 0) return null;
	const d = optionDate(m[2]);
	const expiry = d ? Date.UTC(d.y, d.m, d.d, 8) : null;
	return {
		coin: m[1],
		strike,
		type: m[4],
		expiry
	};
}
/** Стоимость опциона на экспирации за 1 монету */
function intrinsic(symbol, underlying) {
	const o = parseOption(symbol);
	if (!o || !(underlying > 0)) return null;
	return Math.max(0, o.type === "C" ? underlying - o.strike : o.strike - underlying);
}
/**
* Цена исполнения типа Delivery / Settle: Bybit может отдать в ней цену монеты, а может — премию.
* Цена близко к страйку (от 30 % страйка) — это цена монеты, считаем стоимость; иначе — уже премия.
*/
function deliveryPremium(symbol, price) {
	const o = parseOption(symbol);
	if (!o) return null;
	return price >= o.strike * .3 ? intrinsic(symbol, price) : Math.max(0, price);
}
const EPS$3 = 1e-9;
const DELIVERY_TYPES = /* @__PURE__ */ new Set(["DELIVERY", "SETTLE"]);
/** через столько после экспирации запись о расчёте уже точно есть */
const SETTLED = 2592e5;
/**
* Исполнения и экспирации → закрытые позиции и время начала ещё открытых.
* positions — что открыто сейчас: по ним позиция на начало списка известна точно. Нет ответа или опцион уже истёк — считаем, что с нуля,
* пока биржа не покажет обратное (закрыто больше, чем набрали на наших глазах): тогда всё, что собрали по этому опциону, выбрасываем.
* tails — опционы, где закрылась позиция, начала которой в списке нет: тикер → время закрытия (collectOptions дочитает историю назад).
* now — чтобы опцион, истёкший давно, но без записи об экспирации, не держал курсор вечно.
*/
function bybitOptionsToTrades(execs, deliveries = [], now = Date.now(), exchange = "bybit", positions = null) {
	const delivered = /* @__PURE__ */ new Map();
	for (const d of deliveries ?? []) if (d?.symbol && parseOption(d.symbol)) delivered.set(d.symbol.toUpperCase(), d);
	const bySymbol = new Map([...delivered.keys()].map((k) => [k, []]));
	for (const e of execs) {
		if (!parseOption(e.symbol)) continue;
		const k = e.symbol.toUpperCase();
		const list = bySymbol.get(k);
		if (list) list.push(e);
		else bySymbol.set(k, [e]);
	}
	const trades = [];
	const openStarts = [];
	const tails = /* @__PURE__ */ new Map();
	const cut = /* @__PURE__ */ new Set();
	for (const [symbol, all] of bySymbol) {
		all.sort((a, b) => (num$3(a.execTime) ?? 0) - (num$3(b.execTime) ?? 0) || a.execId.localeCompare(b.execId));
		let byExec = null;
		const list = [];
		for (const e of all) {
			const qty = num$3(e.execQty) ?? 0;
			const price = num$3(e.execPrice);
			const time = num$3(e.execTime) ?? 0;
			if (qty <= 0 || price === null || price < 0 || !time) continue;
			const fee = Math.abs(num$3(e.execFee) ?? 0);
			if (DELIVERY_TYPES.has((e.execType ?? "").toUpperCase())) {
				const prem = deliveryPremium(symbol, price);
				const prevFee = byExec ? byExec.fee : 0;
				if (prem !== null) byExec = {
					price: prem,
					time,
					fee: prevFee + fee
				};
				continue;
			}
			if (e.side === "Buy" || e.side === "Sell") list.push({
				e,
				sign: e.side === "Buy" ? 1 : -1,
				qty,
				price,
				time,
				fee
			});
		}
		const found = [];
		const finish = (p) => {
			if (p.openQty <= EPS$3 || p.closeQty <= EPS$3) return;
			const entry = p.openVal / p.openQty;
			const exit = p.closeVal / p.closeQty;
			if (!(entry > 0) || exit < 0) return;
			const gross = (p.side === "long" ? 1 : -1) * (exit - entry) * p.closeQty;
			found.push({
				exchange,
				market_type: "option",
				symbol: p.symbol,
				side: p.side,
				entry_at: new Date(p.start).toISOString(),
				exit_at: new Date(p.end).toISOString(),
				entry_price: round(entry, 10),
				exit_price: round(exit, 10),
				size_usd: round(p.openVal, 8),
				leverage: 1,
				fee: round(p.fee, 8),
				funding: 0,
				pnl: round(gross - p.fee, 8),
				pnl_manual: false,
				external_id: `opt:${p.symbol}:${p.firstId}`
			});
		};
		const d = delivered.get(symbol);
		const expiry = parseOption(symbol)?.expiry;
		const total = list.reduce((s, x) => s + x.sign * x.qty, 0);
		const flat = (x, scale) => Math.abs(x) <= EPS$3 * Math.max(1, scale);
		const over = expiry && expiry <= now;
		if (over && positions && deliveries && !d && !byExec && !flat(total, 1) && expiry + SETTLED > now) {
			openStarts.push(list[0].time);
			continue;
		}
		const held = d ? d.held : byExec || !positions || over && !deliveries ? void 0 : over ? 0 : positions.get(symbol) ?? 0;
		const exact = held !== void 0;
		let before = exact ? held - total : 0;
		if (flat(before, 1)) before = 0;
		if (before) cut.add(symbol);
		let cur = null;
		const open = (x, qty) => ({
			symbol,
			side: x.sign > 0 ? "long" : "short",
			firstId: x.e.execId,
			start: x.time,
			end: x.time,
			openQty: qty,
			openVal: qty * x.price,
			closeQty: 0,
			closeVal: 0,
			fee: x.fee * qty / x.qty,
			pos: x.sign * qty
		});
		for (const x of list) {
			const { sign, qty, price, time, fee } = x;
			if (before) {
				const closing = before * sign < 0 ? Math.min(qty, Math.abs(before)) : 0;
				before += sign * (closing || qty);
				if (!flat(before, qty)) continue;
				before = 0;
				tails.set(symbol, time);
				if (qty - closing > EPS$3 * qty) cur = open(x, qty - closing);
				continue;
			}
			const closing = cur && cur.pos * sign < 0 ? Math.min(qty, Math.abs(cur.pos)) : 0;
			const closed = num$3(x.e.closedSize);
			if (!exact && (closed !== null && closed > closing + EPS$3 * Math.max(1, qty) || x.e.closing && !closing)) {
				found.length = 0;
				tails.set(symbol, time);
				const rest = closed !== null ? qty - closed : 0;
				cur = rest > EPS$3 * qty ? open(x, rest) : null;
				continue;
			}
			if (!cur) {
				cur = open(x, qty);
				continue;
			}
			cur.end = time;
			if (!closing) {
				cur.openQty += qty;
				cur.openVal += qty * price;
				cur.fee += fee;
				cur.pos += sign * qty;
				continue;
			}
			cur.closeQty += closing;
			cur.closeVal += closing * price;
			cur.fee += fee * closing / qty;
			cur.pos += sign * closing;
			if (flat(cur.pos, cur.openQty)) {
				finish(cur);
				cur = qty - closing > EPS$3 * qty ? open(x, qty - closing) : null;
			}
		}
		const dPrice = d ? intrinsic(symbol, num$3(d.deliveryPrice) ?? 0) : null;
		const dTime = d ? num$3(d.deliveryTime) : null;
		const close = d && dPrice !== null && dTime ? {
			price: dPrice,
			time: Math.max(dTime, cur?.end ?? 0),
			fee: Math.abs(num$3(d.fee) ?? 0)
		} : byExec;
		const size = d ? num$3(d.position) : null;
		if (close && size && !flat(Math.abs(cur?.pos ?? 0) - size, size)) {
			found.length = 0;
			tails.set(symbol, close.time);
			continue;
		}
		trades.push(...found);
		if (!cur) continue;
		if (close) {
			const q = Math.abs(cur.pos);
			cur.closeQty += q;
			cur.closeVal += q * close.price;
			cur.fee += close.fee;
			cur.end = Math.max(close.time, cur.end);
			cur.pos = 0;
			found.length = 0;
			finish(cur);
			trades.push(...found);
			continue;
		}
		if (!expiry || expiry + SETTLED > now) openStarts.push(cur.start);
	}
	return {
		trades,
		openStarts,
		tails,
		cut
	};
}
const STEP = 24192e5;
/**
* Опционы, закрытые с from по to. Закрылся опцион, начала которого в этом окне нет, — читаем его историю назад, пока не найдём.
* Сделки, закрытые раньше from, уже записаны прошлыми синхронизациями.
*/
async function collectOptions(src, from, to, now = to) {
	const positions = await src.positions().catch(() => null);
	const execs = /* @__PURE__ */ new Map();
	const add = (list) => list.forEach((e) => execs.set(`${e.symbol}|${e.execId}`, e));
	add(await src.fills(from, to));
	const deliveries = await src.deliveries(from, to).catch(() => null);
	if (!execs.size && !deliveries?.length) return {
		trades: [],
		openStarts: []
	};
	const late = /* @__PURE__ */ new Set();
	let seen = null;
	let start = from;
	const parse = () => bybitOptionsToTrades([...execs.values()].filter((e) => !late.has(e.symbol.toUpperCase())), deliveries && deliveries.filter((d) => !late.has(d.symbol.toUpperCase())), now, src.exchange, positions);
	let res = parse();
	if (res.cut.size) {
		seen = new Set((await src.fills(to + 1, to + 36e5)).map((e) => e.symbol.toUpperCase()));
		for (const s of res.cut) if (seen.has(s)) late.add(s);
		if (late.size) res = parse();
	}
	const old = () => [...res.tails].filter(([, at]) => at >= from).map(([symbol]) => symbol);
	for (let pairs = old(); pairs.length && start > src.floor; pairs = old()) {
		const s = Math.max(src.floor, start - STEP);
		for (const symbol of pairs) add(await src.fills(s, start - 1, symbol));
		start = s;
		res = parse();
	}
	const lost = new Set(old());
	const guess = (deliveries ?? []).filter((d) => d.held === void 0 && d.position && lost.has(d.symbol.toUpperCase()));
	if (guess.length) {
		for (const d of guess) d.position = void 0;
		res = parse();
	}
	return {
		trades: res.trades.filter((t) => Date.parse(t.exit_at) >= from),
		openStarts: [...res.openStarts, ...late.size ? [from] : []]
	};
}

// src/lib/sync/bybit.ts
/**
* Bybit API v5 → сделки. Источник — /v5/position/closed-pnl (закрытые позиции, как отчёт «Закрытый P&L»):
* одна запись = одна закрытая позиция с ценами входа / выхода и PnL от биржи (уже за вычетом комиссий и фандинга).
* Запросы подписывает серверная функция exchange-proxy (секрет в браузер не попадает).
*/
const num$2 = (s) => s === void 0 || s === "" ? null : Number(s);
/** Одна закрытая позиция Bybit → сделка для дневника (null — если данные неполные) */
function bybitClosedToTrade(item, category) {
	const symbol = normalizeSymbol(item.symbol);
	const entry = num$2(item.avgEntryPrice);
	const exit = num$2(item.avgExitPrice);
	const pnlRaw = num$2(item.closedPnl);
	const time = num$2(item.updatedTime) ?? num$2(item.createdTime);
	if (!symbol || !entry || !exit || entry <= 0 || exit <= 0 || pnlRaw === null || !time) return null;
	const side = item.side === "Sell" ? "long" : "short";
	const market = category;
	const size = market === "inverse" ? num$2(item.closedSize) : num$2(item.cumEntryValue);
	if (!size || size <= 0) return null;
	const toUsd = (v) => market === "inverse" ? v * exit : v;
	const pnl = round(toUsd(pnlRaw), 8);
	const gross = grossPnl({
		marketType: market,
		side,
		entryPrice: entry,
		exitPrice: exit,
		sizeUsd: size
	}) ?? 0;
	let fee;
	let funding;
	const openFee = num$2(item.openFee);
	const closeFee = num$2(item.closeFee);
	if (openFee !== null && closeFee !== null) {
		fee = round(toUsd(Math.abs(openFee) + Math.abs(closeFee)), 8);
		funding = round(pnl - (gross - fee), 8);
	} else {
		const diff = round(gross - pnl, 8);
		fee = diff > 0 ? diff : 0;
		funding = diff > 0 ? 0 : -diff;
	}
	const at = new Date(time).toISOString();
	const lev = num$2(item.leverage) ?? 1;
	return {
		exchange: "bybit",
		market_type: market,
		symbol,
		side,
		entry_at: at,
		exit_at: at,
		entry_price: entry,
		exit_price: exit,
		size_usd: round(size, 8),
		leverage: Math.min(1e3, Math.max(1, lev)),
		fee,
		funding,
		pnl,
		pnl_manual: false,
		external_id: `o:${item.orderId}`
	};
}
const DAY = 864e5;
const WINDOW$1 = 7 * DAY;
var BybitError = class extends Error {
	code;
	constructor(code, message) {
		super(message);
		this.code = code;
	}
};
/** Все закрытые позиции с from по to (мс): окна по 7 дней, страницы по 100, linear и inverse */
async function fetchBybitTrades(call, from, to, onProgress) {
	const windows = [];
	for (let s = from; s < to; s += WINDOW$1) windows.push([s, Math.min(s + WINDOW$1 - 1, to)]);
	const jobs = ["linear", "inverse"].flatMap((category) => windows.map((w) => ({
		category,
		w
	})));
	const out = [];
	let done = 0;
	const PARALLEL = 4;
	for (let i = 0; i < jobs.length; i += PARALLEL) await Promise.all(jobs.slice(i, i + PARALLEL).map(async ({ category, w }) => {
		let cursor = "";
		for (let page = 0; page < 50; page++) {
			const res = await call("/v5/position/closed-pnl", {
				category,
				startTime: w[0],
				endTime: w[1],
				limit: 100,
				...cursor ? { cursor } : {}
			});
			if (res.retCode !== 0) throw new BybitError(res.retCode, res.retMsg);
			const r = res.result;
			for (const item of r.list ?? []) {
				const t = bybitClosedToTrade(item, category);
				if (t) out.push(t);
			}
			cursor = r.nextPageCursor ?? "";
			if (!cursor || !(r.list ?? []).length) break;
		}
		onProgress?.(++done, jobs.length);
	}));
	return out;
}
function bybitEntries(execs) {
	const out = /* @__PURE__ */ new Map();
	const bySymbol = /* @__PURE__ */ new Map();
	for (const e of execs) {
		if (e.execType && !/Trade$/.test(e.execType)) continue;
		const list = bySymbol.get(e.symbol) ?? [];
		list.push(e);
		bySymbol.set(e.symbol, list);
	}
	for (const list of bySymbol.values()) {
		list.sort((a, b) => Number(a.execTime) - Number(b.execTime) || a.execId.localeCompare(b.execId));
		const side = () => ({
			size: 0,
			val: 0,
			inv: 0,
			start: null,
			orders: []
		});
		const pos = {
			long: side(),
			short: side()
		};
		for (const e of list) {
			const qty = num$2(e.execQty) ?? 0;
			const t = Number(e.execTime);
			if (!(qty > 0) || !Number.isFinite(t)) continue;
			const closed = e.execType === "BustTrade" || e.execType === "AdlTrade" ? qty : Math.min(qty, Math.max(0, num$2(e.closedSize) ?? 0));
			const [closing, opening] = e.side === "Buy" ? [pos.short, pos.long] : [pos.long, pos.short];
			const eps = Math.max(qty, closing.size) * 1e-9;
			if (closed > eps) {
				if (e.orderId && closing.start !== null && !out.has(e.orderId)) {
					out.set(e.orderId, {
						start: closing.start,
						avg: closing.val / closing.size,
						harmonic: closing.size / closing.inv
					});
					closing.orders.push(e.orderId);
				}
				const left = closing.size > 0 ? Math.max(0, 1 - closed / closing.size) : 0;
				closing.val *= left;
				closing.inv *= left;
				closing.size -= closed;
				if (closing.size < -eps) for (const id of closing.orders) out.delete(id);
				if (closing.size <= eps) {
					closing.size = closing.val = closing.inv = 0;
					closing.start = null;
					closing.orders = [];
				}
			}
			const open = qty - closed;
			if (open > qty * 1e-9) {
				if (opening.start === null) opening.start = t;
				const price = num$2(e.execPrice) ?? 0;
				opening.size += open;
				opening.val += open * price;
				opening.inv += price > 0 ? open / price : 0;
			}
		}
	}
	return out;
}
/** Средняя по исполнениям — та же, что назвал Bybit: значит, видим позицию с самого начала. Цена неизвестна — верим */
const sameEntry = (e, price) => !price || [e.avg, e.harmonic].some((x) => Math.abs(x - price) <= price * 1e-4);
/**
* Сделки closed-pnl (linear / inverse): вход = начало позиции по исполнениям с from − 7 дней по to; без ответа биржи — как было.
* strict — средняя цена не сошлась: не пишем (вход останется = выход), findBybitEntryTimes поищет дальше назад.
*/
async function fillBybitEntryTimes(call, trades, from, to, strict = false) {
	const cats = [...new Set(trades.filter((t) => t.external_id.startsWith("o:") && t.entry_at === t.exit_at).map((t) => t.market_type))].filter((c) => c === "linear" || c === "inverse");
	if (!cats.length) return 0;
	const windows = [];
	for (let s = Math.max(from - WINDOW$1, to - 729 * DAY); s < to; s += WINDOW$1) windows.push([s, Math.min(s + WINDOW$1 - 1, to)]);
	const execs = [];
	const jobs = cats.flatMap((category) => windows.map((w) => ({
		category,
		w
	})));
	const PARALLEL = 4;
	for (let i = 0; i < jobs.length; i += PARALLEL) {
		const parts = await Promise.all(jobs.slice(i, i + PARALLEL).map(({ category, w }) => pagedList(call, "/v5/execution/list", {
			category,
			startTime: w[0],
			endTime: w[1],
			limit: 100
		})));
		for (const p of parts) execs.push(...p);
	}
	const entries = bybitEntries([...new Map(execs.map((e) => [e.execId, e])).values()]);
	let filled = 0;
	for (const t of trades) {
		if (!t.external_id.startsWith("o:") || t.entry_at !== t.exit_at) continue;
		const e = entries.get(t.external_id.slice(2));
		if (e && e.start < Date.parse(t.exit_at) && (!strict || sameEntry(e, t.entry_price))) {
			t.entry_at = new Date(e.start).toISOString();
			filled++;
		}
	}
	return filled;
}
/** Долгие позиции: на сколько дней назад от закрытия искать вход (владелец 21.12.2026: «искать до полугода») */
const ENTRY_SEARCH_DAYS = 180;
/** не больше стольких пар за один раз — чтобы синхронизация не затянулась */
const ENTRY_SEARCH_SYMBOLS = 10;
/**
* Вход долгих позиций: по каждой паре листаем исполнения назад от закрытия окнами по 7 дней, пока не найдём открытие
* (или не дойдём до ENTRY_SEARCH_DAYS). Средняя цена не сошлась — видим только докупку, ищем дальше; так и не сошлась
* (биржа пересчитывала цену входа) — берём самое раннее, что нашли. Ответ: external_id → время входа (мс); не нашли — в ответе нет.
*/
async function findBybitEntryTimes(call, items, now) {
	const found = /* @__PURE__ */ new Map();
	const groups = /* @__PURE__ */ new Map();
	for (const it of items) {
		if (!it.external_id.startsWith("o:") || it.market_type !== "linear" && it.market_type !== "inverse") continue;
		const key = `${it.market_type} ${it.symbol}`;
		groups.set(key, [...groups.get(key) ?? [], it]);
	}
	const last = (g) => Math.max(...g.map((x) => Date.parse(x.exit_at)));
	const PARALLEL = 4;
	for (const group of [...groups.values()].sort((a, b) => last(b) - last(a)).slice(0, 10)) {
		const { symbol, market_type: category } = group[0];
		const floor = Math.max(now - 729 * DAY, Math.min(...group.map((x) => Date.parse(x.exit_at))) - 180 * DAY);
		const execs = /* @__PURE__ */ new Map();
		const maybe = /* @__PURE__ */ new Map();
		let end = Math.min(now, last(group) + 6e4);
		try {
			while (end > floor && group.some((x) => !found.has(x.external_id))) {
				const windows = [];
				for (; end > floor && windows.length < PARALLEL; end -= WINDOW$1) windows.push([Math.max(floor, end - WINDOW$1 + 1), end]);
				const parts = await Promise.all(windows.map(([s, e]) => pagedList(call, "/v5/execution/list", {
					category,
					symbol,
					startTime: s,
					endTime: e,
					limit: 100
				})));
				for (const e of parts.flat()) execs.set(e.execId, e);
				const entries = bybitEntries([...execs.values()]);
				for (const x of group) {
					const e = entries.get(x.external_id.slice(2));
					maybe.delete(x.external_id);
					if (e && e.start < Date.parse(x.exit_at)) (sameEntry(e, x.entry_price) ? found : maybe).set(x.external_id, e.start);
				}
			}
			for (const [id, start] of maybe) if (!found.has(id)) found.set(id, start);
		} catch {}
	}
	return found;
}
/** Записи страницами по курсору (окно from…to), не больше 50 страниц */
async function pagedList(call, path, params) {
	const out = [];
	let cursor = "";
	for (let page = 0; page < 50; page++) {
		const res = await call(path, {
			...params,
			...cursor ? { cursor } : {}
		});
		if (res.retCode !== 0) throw new BybitError(res.retCode, res.retMsg);
		const r = res.result;
		out.push(...r.list ?? []);
		cursor = r.nextPageCursor ?? "";
		if (!cursor || !(r.list ?? []).length) break;
	}
	return out;
}
/** Опционы с from по to: исполнения окнами по 7 дней, экспирации — по 30, открытые позиции — чтобы знать, с чего начинается список */
async function fetchBybitOptions(call, from, to, now = to) {
	return collectOptions({
		exchange: "bybit",
		floor: to - 729 * DAY,
		positions: async () => {
			const list = await pagedList(call, "/v5/position/list", {
				category: "option",
				limit: 200
			});
			return new Map(list.filter((p) => num$2(p.size)).map((p) => [p.symbol.toUpperCase(), num$2(p.size) * (p.side === "Sell" ? -1 : 1)]));
		},
		fills: async (s, e, symbol) => {
			const spans = [];
			for (let x = s; x < e; x += WINDOW$1) spans.push([x, Math.min(x + WINDOW$1 - 1, e)]);
			const out = [];
			for (let i = 0; i < spans.length; i += 4) {
				const parts = await Promise.all(spans.slice(i, i + 4).map(([startTime, endTime]) => pagedList(call, "/v5/execution/list", {
					category: "option",
					...symbol ? { symbol } : {},
					startTime,
					endTime,
					limit: 100
				})));
				out.push(...parts.flat());
			}
			return out;
		},
		deliveries: async (s, e) => {
			const out = [];
			for (let x = s; x < e; x += 30 * DAY) out.push(...await pagedList(call, "/v5/asset/delivery-record", {
				category: "option",
				startTime: x,
				endTime: Math.min(x + 30 * DAY - 1, e),
				limit: 50
			}));
			return out;
		}
	}, from, to, now);
}
/** Проверка ключа: только чтение. Возвращает дату окончания ключа (Bybit: без привязки к IP — 90 дней) */
async function checkBybitKey(call) {
	const res = await call("/v5/user/query-api", {});
	if (res.retCode !== 0) throw new BybitError(res.retCode, res.retMsg);
	const r = res.result;
	return {
		readOnly: r.readOnly === 1,
		expiresAt: r.expiredAt || null,
		uid: uidOf(r.userID)
	};
}

// src/lib/sync/lighter.ts
/** Lighter Core. Вызовы идут через exchange-proxy или sync-worker. Оба используют одну очередь. */
/** Строка или ответ биржи не сходятся сами с собой */
var BadData = class extends ExchangeError {
	constructor() {
		super("EXCHANGE", "LIGHTER_DATA");
	}
};
function fail() {
	throw new BadData();
}
const number = (v) => (typeof v === "number" || typeof v === "string" && v.trim()) && Number.isFinite(Number(v)) ? Number(v) : fail();
const text = (v) => typeof v === "string" && v.length ? v : fail();
const timeMs = (v) => {
	const n = number(v);
	return n > 0 ? n < 0xe8d4a51000 ? n * 1e3 : n : fail();
};
const iso = (ms) => new Date(ms).toISOString();
function lighterSymbol(raw) {
	const base = raw.trim().toUpperCase().replace(/[-_/]?(?:PERP|USDC)$/, "").replace(/:/g, "-");
	return base ? base + "USDC" : "";
}
var LargeWindow = class extends Error {};
async function pages(call, path, params, from, maxPages = Infinity) {
	const rows = [];
	const seen = /* @__PURE__ */ new Set();
	let cursor = "";
	for (;;) {
		const res = await call(path, {
			...params,
			...cursor ? { cursor } : {}
		});
		if (res?.code === 429) throw new ExchangeError("RATE_LIMIT", "LIGHTER");
		if (res?.code === 401 || res?.code === 403) throw new ExchangeError(res.token === true ? "KEY_INVALID" : "EXCHANGE_DOWN", "LIGHTER " + res.code);
		if (res?.code !== 200) throw new ExchangeError("EXCHANGE", "LIGHTER");
		const part = res[path === "positionFunding" ? "position_fundings" : "trades"];
		if (!Array.isArray(part)) fail();
		for (const row of part) if (path === "aggregatedTrades" || timeMs(row.timestamp) >= from) rows.push(row);
		if (!res.next_cursor || path !== "aggregatedTrades" && part.length && timeMs(part[part.length - 1].timestamp) < from) break;
		cursor = text(res.next_cursor);
		if (seen.has(cursor) || seen.size >= 2e3) fail();
		seen.add(cursor);
		if (seen.size >= maxPages) throw new LargeWindow();
	}
	return rows;
}
function fill$1(row, account, raw) {
	if (row.market_kind && row.market_kind !== "perps") fail();
	if (raw ? ![row.ask_account_id, row.bid_account_id].includes(account) : row.account_index !== account) fail();
	const sell = raw ? row.ask_account_id === account : row.is_ask;
	if (typeof sell !== "boolean") fail();
	const role = row.is_maker_ask === sell ? "maker" : "taker";
	const first = timeMs(raw ? row.timestamp : row.first_timestamp);
	const at = raw ? first : timeMs(row.last_timestamp);
	const price = number(raw ? row.price : row.average_price);
	const qty = number(row.size);
	const pnl = raw ? row[sell ? "ask_account_pnl" : "bid_account_pnl"] : row.pnl;
	const before = raw ? row[role + "_position_size_before"] : row.position_size_before;
	if (qty <= 0 || price <= 0 || first > at) fail();
	const fee = raw ? number(row.usd_amount) * (number(row[role + "_fee"] ?? 0) + number(row["integrator_" + role + "_fee"] ?? 0)) / 1e6 : number(row.fee ?? 0) + number(row.integrator_fee ?? 0);
	return {
		id: text(raw ? row.trade_id_str : row.first_trade_id),
		market: number(row.market_id),
		symbol: lighterSymbol(text(row.market_symbol)),
		first,
		at,
		price,
		qty: sell ? -qty : qty,
		fee,
		pnl: pnl == null ? null : number(pnl),
		before: number(before)
	};
}
const compare = (a, b) => a.first - b.first || a.id.length - b.id.length || a.id.localeCompare(b.id);
const unique = (list) => [...new Map(list.map((f) => [f.id, f])).values()].sort(compare);
const epsilon = 1e-10;
/**
* Расхождение размера (исполнение потерялось или пришло позже) портит одну позицию, а не весь счёт: её пропускаем,
* продолжаем с размера, который назвала биржа. broken — начала пропущенных позиций.
*/
function positions(account, fills, payments) {
	const trades = [];
	const broken = [];
	let position = 0, entry = 0, exit = 0, volume = 0, fees = 0, pnl = 0, funding = 0;
	let missingPnl = false;
	let start;
	let fi = 0;
	const funds = payments.sort((a, b) => timeMs(a.timestamp) - timeMs(b.timestamp));
	for (const f of fills) {
		if (start && Math.abs(position - f.before) > Math.max(epsilon, Math.abs(position) * 1e-8)) {
			broken.push(start.first);
			entry = exit = volume = fees = pnl = funding = 0;
			start = void 0;
			missingPnl = false;
		}
		if (!start) position = f.before;
		while (fi < funds.length && timeMs(funds[fi].timestamp) <= f.at) {
			const payment = funds[fi++];
			if (start && timeMs(payment.timestamp) >= start.first && payment.position_side === (position > 0 ? "long" : "short")) funding += number(payment.change);
		}
		const closing = position * f.qty < 0 ? Math.min(Math.abs(position), Math.abs(f.qty)) : 0;
		const opening = Math.abs(f.qty) - closing;
		const closeFee = f.fee * closing / Math.abs(f.qty);
		if (closing > 0) {
			exit += closing * f.price;
			fees += closeFee;
			missingPnl ||= f.pnl === null;
			pnl += f.pnl ?? 0;
			if (Math.abs(position) - closing < epsilon) {
				if (start) {
					const side = position > 0 ? "long" : "short";
					if (missingPnl) pnl = (exit - entry) * Math.sign(position);
					trades.push({
						exchange: "lighter",
						symbol: start.symbol,
						market_type: "linear",
						side,
						entry_at: iso(start.first),
						exit_at: iso(f.at),
						entry_price: round(entry / volume, 12),
						exit_price: round(exit / volume, 12),
						size_usd: round(entry, 8),
						leverage: 1,
						fee: round(Math.max(0, fees), 8),
						funding: round(funding, 8),
						pnl: round(pnl - fees + funding, 8),
						pnl_manual: fees < 0,
						external_id: `lt:${account}:${start.market}:${start.id}:${side}`
					});
				}
				position = entry = exit = volume = fees = pnl = funding = 0;
				start = void 0;
				missingPnl = false;
			} else position -= Math.sign(position) * closing;
		}
		if (opening > epsilon) {
			if (!position) start = f;
			position += Math.sign(f.qty) * opening;
			volume += opening;
			entry += opening * f.price;
			fees += f.fee - closeFee;
		}
	}
	return {
		trades,
		open: start?.first,
		broken
	};
}
async function ordered(call, account, market, group, since, end) {
	const list = unique(group);
	const out = [];
	for (let i = 0; i < list.length;) {
		const first = list[i++];
		const startIndex = i - 1;
		let last = first.at;
		let overlap = false;
		while (i < list.length && list[i].first <= last) {
			const current = list[i++];
			if (last > first.first || current.at > last) overlap = true;
			last = Math.max(last, current.at);
		}
		if (!overlap && first.first >= since) {
			out.push(...list.slice(startIndex, i));
			continue;
		}
		if (last < since) continue;
		try {
			const part = (await pages(call, "trades", {
				market_id: market,
				market_type: "perp",
				sort_by: "timestamp",
				limit: 100,
				from: last + 1
			}, Math.max(first.first, since))).map((r) => fill$1(r, account, true));
			if (!part.length || part.some((f) => f.market !== market || f.at > last)) fail();
			out.push(...part);
		} catch (e) {
			if (!(e instanceof BadData) && !(e instanceof ExchangeError && e.kind === "EXCHANGE_DOWN")) throw e;
			out.push(...list.slice(startIndex, i));
		}
	}
	return unique(out).filter((f) => f.at >= since && f.at < end);
}
/** Больше стольких страниц в отрезке — берём отрезок вдвое короче */
const MAX_PAGES = 6;
const MAX_FUNDING_PAGES = 12;
/** Расхождение свежее — позиция могла просто не дойти целиком: столько ждём её, потом пропускаем и идём дальше */
const WAIT_MS = 864e5;
async function fetchLighterTrades(call, key, from, now, hint = Infinity) {
	return loadWindow(call, key, from, now, true, hint);
}
async function loadWindow(call, key, from, now, canSplit, hint) {
	const account = number(key.split(":")[1]);
	let since = Math.max(Date.UTC(2025, 0, 17), from);
	let upper = now;
	let end = Math.min(now, since + Math.max(hint, 36e5));
	let list, funds;
	const used = {
		aggregatedTrades: 0,
		positionFunding: 0
	};
	const counted = (path, params) => {
		used[path]++;
		return call(path, params);
	};
	for (;;) {
		const split = canSplit && end - since > 36e5;
		try {
			const range = {
				start_timestamp: since,
				end_timestamp: end
			};
			used.aggregatedTrades = used.positionFunding = 0;
			list = await pages(counted, "aggregatedTrades", {
				market_type: "perp",
				limit: 1e3,
				...range
			}, since, split ? MAX_PAGES : Infinity);
			if (!list.length && end < upper) {
				since = end;
				end = upper;
				continue;
			}
			funds = list.length ? await pages(counted, "positionFunding", {
				limit: 100,
				...range
			}, since, split ? MAX_FUNDING_PAGES : Infinity) : [];
			break;
		} catch (e) {
			if (!(e instanceof LargeWindow)) throw e;
			upper = end;
			end = since + Math.floor((end - since) / 2);
		}
	}
	const markets = /* @__PURE__ */ new Map();
	const skipped = /* @__PURE__ */ new Set();
	let valid = 0;
	for (const row of list) {
		let f;
		try {
			f = fill$1(row, account, false);
		} catch (e) {
			if (!(e instanceof BadData) || row.account_index !== account) throw e;
			skipped.add(typeof row.market_symbol === "string" ? lighterSymbol(row.market_symbol) : "?");
			continue;
		}
		valid++;
		const group = markets.get(f.market) ?? [];
		group.push(f);
		markets.set(f.market, group);
	}
	if (list.length && !valid) fail();
	const trades = [];
	let cursor = end;
	const payments = /* @__PURE__ */ new Map();
	for (const p of funds) payments.set(`${number(p.market_id)}:${number(p.funding_id)}`, p);
	for (const [market, group] of markets) {
		const result = positions(account, await ordered(call, account, market, group, since, end), [...payments.values()].filter((p) => p.market_id === market));
		trades.push(...result.trades);
		if (result.open != null) cursor = Math.min(cursor, result.open);
		if (result.broken.length) skipped.add(group[0].symbol);
		for (const at of result.broken) if (now - at < WAIT_MS) cursor = Math.min(cursor, at);
	}
	if (end < now && cursor <= from + 6e4) return loadWindow(call, key, from, now, false, (end - since) * 2);
	const half = used.aggregatedTrades <= MAX_PAGES / 2 && used.positionFunding <= MAX_FUNDING_PAGES / 2;
	return {
		trades,
		cursor,
		next: (end - since) * (half ? 2 : 1),
		done: end >= now,
		skipped: [...skipped]
	};
}

// src/lib/import/pnl.ts
/**
* Итоговый PnL при импорте. Биржи пишут PnL по-разному: одни уже за вычетом комиссий
* (Bybit Closed P&L), другие — до комиссий (Binance «Realized Profit»). Определяем по тому,
* к чему ближе число из файла: к валовому PnL или к PnL после комиссий.
*/
function finalPnl(a) {
	const computed = a.gross - a.fee + a.funding;
	if (a.filePnl === null) return {
		pnl: computed,
		pnlManual: false
	};
	const pnl = a.fee > 0 && Math.abs(a.filePnl - a.gross) < Math.abs(a.filePnl - (a.gross - a.fee)) ? a.filePnl - a.fee + a.funding : a.filePnl;
	return {
		pnl,
		pnlManual: Math.abs(pnl - computed) > Math.max(.01, a.sizeUsd * 5e-4)
	};
}

// src/lib/import/positions.ts
/**
* Закрытые позиции: одна строка = одна закрытая позиция
* (Bybit Closed P&L, OKX / BingX / Bitget Position History и похожие).
*/
/**
* Направления в файле нет: какая версия — лонг или шорт — даёт PnL, ближе всего к PnL из файла.
* grossLong — валовый PnL, если бы это был лонг (у шорта — тот же с минусом).
*/
function sideFromPnl(grossLong, pnl, fees) {
	if (pnl === null || grossLong === 0) return null;
	return Math.abs(grossLong - fees - pnl) <= Math.abs(-grossLong - fees - pnl) ? "long" : "short";
}
function parsePositions(table, mapping, { utcOffsetMinutes, dayFirst, market: marketChoice }, exchange, sideMeaning) {
	const seen = /* @__PURE__ */ new Map();
	const has = (f) => mapping[f] >= 0;
	const byRecord = has("rowType") && normalizeHeader(table.headers[mapping.rowType]) === "recordtype";
	return table.rows.flatMap((row, i) => {
		if (byRecord && !/closed position/i.test(row[mapping.rowType] ?? "")) return [];
		return [parseRow(row, i)];
	});
	function parseRow(row, i) {
		const line = i + 2;
		const cell = (f) => has(f) ? row[mapping[f]] : void 0;
		const n = (f) => parseNumberCell(cell(f));
		const fail = (error, detail) => ({
			line,
			trade: null,
			error,
			detail,
			warnings: []
		});
		const warnings = [];
		const symbol = normalizeSymbol(cell("symbol"));
		if (!symbol) return fail("symbol");
		const entryPrice = n("entryPrice");
		if (entryPrice === null || entryPrice <= 0) return fail("entryPrice");
		const exitPrice = n("exitPrice");
		if (exitPrice === null || exitPrice <= 0) return fail("exitPrice");
		const market = marketChoice === "auto" ? marketOf(symbol) : marketChoice;
		const coinToUsd = market === "inverse" ? exitPrice : 1;
		const qty = n("qty");
		const entryValue = n("entryValue");
		const sizeUsd = market === "inverse" ? Math.abs(qty ?? entryValue ?? 0) : entryValue !== null && entryValue !== 0 ? Math.abs(entryValue) : Math.abs(qty ?? 0) * entryPrice;
		if (!(sizeUsd > 0)) return fail("size");
		const feesRaw = Math.abs(n("openFee") ?? 0) + Math.abs(n("closeFee") ?? 0) + (has("openFee") || has("closeFee") ? 0 : Math.abs(n("fee") ?? 0));
		const pnlForSide = n("pnl");
		const side = positionSide(cell("side"), sideMeaning) ?? sideFromPnl(grossPnl({
			marketType: market,
			side: "long",
			entryPrice,
			exitPrice,
			sizeUsd
		}), pnlForSide === null ? null : pnlForSide * coinToUsd, feesRaw * coinToUsd);
		if (!side) return fail("side", cell("side"));
		if (market === "spot" && side === "short") return fail("side");
		const exitAt = parseDateCell(cell("closeTime"), utcOffsetMinutes, dayFirst);
		if (!exitAt) return fail("time");
		let entryAt = exitAt;
		if (has("openTime")) {
			const parsed = parseDateCell(cell("openTime"), utcOffsetMinutes, dayFirst);
			if (!parsed) return fail("time");
			entryAt = parsed;
		} else warnings.push("noEntryTime");
		if (entryAt > exitAt) return fail("time");
		const gross = grossPnl({
			marketType: market,
			side,
			entryPrice,
			exitPrice,
			sizeUsd
		});
		const rate = n("fxRate");
		let toInstr = (x) => x;
		if (rate !== null && rate > 0 && Math.abs(rate - 1) > 1e-9) {
			const filePnl = n("pnl") !== null ? n("pnl") - (n("funding") ?? 0) : gross * rate;
			toInstr = Math.abs(gross * rate - filePnl) <= Math.abs(gross / rate - filePnl) ? (x) => x / rate : (x) => x * rate;
		}
		const funding = toInstr(n("funding") ?? 0) * coinToUsd;
		const pnlRaw = n("pnl");
		const pnlFile = pnlRaw === null ? null : toInstr(pnlRaw);
		const hasFeeCols = has("openFee") || has("closeFee") || has("fee");
		let fee = 0;
		if (hasFeeCols) {
			const raw = has("openFee") || has("closeFee") ? Math.abs(n("openFee") ?? 0) + Math.abs(n("closeFee") ?? 0) : Math.abs(n("fee") ?? 0);
			const coin = feeCoinOf(cell("fee") ?? cell("openFee"), cell("feeCoin"));
			const usd = feeToUsd(raw, coin, symbol, exitPrice, market);
			if (usd === null) warnings.push("feeNotUsd");
			else fee = usd;
		} else if (pnlFile !== null) {
			const derived = gross + funding - pnlFile * coinToUsd;
			if (derived > 0) {
				fee = derived;
				warnings.push("feeDerived");
			}
		}
		const { pnl, pnlManual } = finalPnl({
			gross,
			fee,
			funding,
			filePnl: pnlFile !== null ? pnlFile * coinToUsd : null,
			sizeUsd
		});
		if (pnlManual) warnings.push("pnlFromFile");
		const leverageRaw = n("leverage");
		const leverage = market === "spot" ? 1 : leverageRaw !== null && leverageRaw >= 1 ? Math.min(leverageRaw, 1e3) : 1;
		const orderId = (cell("orderId") ?? "").trim();
		const baseId = orderId ? `o:${orderId}` : `h:${stableHash([
			symbol,
			side,
			exitAt,
			entryAt,
			entryPrice,
			exitPrice,
			sizeUsd,
			pnl
		].join("|"))}`;
		const dup = (seen.get(baseId) ?? 0) + 1;
		seen.set(baseId, dup);
		return {
			line,
			trade: {
				exchange,
				market_type: market,
				symbol,
				side,
				entry_at: entryAt,
				exit_at: exitAt,
				entry_price: entryPrice,
				exit_price: exitPrice,
				size_usd: round(sizeUsd, 8),
				leverage: round(leverage, 2),
				fee: round(fee, 8),
				funding: round(funding, 8),
				pnl: round(pnl, 8),
				pnl_manual: pnlManual,
				external_id: (dup > 1 ? `${baseId}#${dup}` : baseId).slice(0, 200)
			},
			error: null,
			warnings
		};
	}
}

// src/lib/import/fills.ts
/**
* История исполнений (fills): одна строка = одно исполнение ордера
* (Binance Futures / Spot Trade History, Bybit / OKX Trade History и похожие).
*
* Собираем сделки сами: по каждой паре идём по времени и считаем позицию.
* Позиция открывается с нуля, доливки усредняют вход, встречные исполнения закрывают;
* когда позиция вернулась в ноль — это одна закрытая сделка. Если встречное исполнение
* больше позиции (разворот), лишняя часть открывает новую позицию в другую сторону.
*/
const EPS$2 = 1e-9;
/**
* Спот: хвост, который не продать, — комиссия монетой и округление до шага биржи (0,001 BTC − 0,1 % = 0,000999, продаётся 0,00099).
* Такая покупка — уже закрытая сделка: не больше 0,2 % купленного или дешевле 5 $ (минимальный ордер бирж) и не больше 5 %.
*/
const isDust = (left, total, price) => left <= total * .002 || left * price < 5 && left <= total * .05;
/**
* Long / Short без PnL и без «открытие / закрытие»: какие исполнения закрывают позицию?
* Перебираем варианты (лучевой поиск) и берём тот, где позиция чаще всего возвращается ровно в ноль:
* случайно объёмы в ноль не сходятся, поэтому это надёжный признак настоящих закрытий.
*/
function guessCloses(fills, keyOf) {
	const byKey = /* @__PURE__ */ new Map();
	for (const f of fills) {
		const k = keyOf(f);
		const list = byKey.get(k);
		if (list) list.push(f);
		else byKey.set(k, [f]);
	}
	const closes = /* @__PURE__ */ new Set();
	const BEAM = 96;
	for (const list of byKey.values()) {
		const steps = [];
		let cur = [{
			pos: 0,
			zeros: 0,
			parent: -1,
			close: false
		}];
		for (const f of list) {
			const next = /* @__PURE__ */ new Map();
			const add = (st) => {
				const k = st.pos.toPrecision(10);
				const old = next.get(k);
				if (!old || st.zeros > old.zeros) next.set(k, st);
			};
			cur.forEach((st, i) => {
				add({
					pos: st.pos + f.qty,
					zeros: st.zeros,
					parent: i,
					close: false
				});
				if (st.pos > EPS$2 && f.qty <= st.pos * (1 + 1e-6)) {
					const left = st.pos - f.qty;
					const flat = left <= st.pos * 1e-6;
					add({
						pos: flat ? 0 : left,
						zeros: st.zeros + (flat ? 1 : 0),
						parent: i,
						close: true
					});
				}
			});
			cur = [...next.values()].sort((a, b) => b.zeros - a.zeros || b.pos - a.pos).slice(0, BEAM);
			steps.push(cur);
		}
		let idx = 0;
		cur.forEach((st, i) => {
			const best = cur[idx];
			if (st.zeros > best.zeros || st.zeros === best.zeros && st.pos === 0 && best.pos !== 0) idx = i;
		});
		for (let s = steps.length - 1; s >= 0 && idx >= 0; s--) {
			const st = steps[s][idx];
			if (st.close) closes.add(list[s]);
			idx = st.parent;
		}
	}
	return closes;
}
function parseFills(table, mapping, { utcOffsetMinutes, dayFirst, market: marketChoice, sideFallback }, exchange) {
	const has = (f) => mapping[f] >= 0;
	const out = [];
	const fills = [];
	const fundings = [];
	table.rows.forEach((row, i) => {
		const line = i + 2;
		const cell = (f) => has(f) ? row[mapping[f]] : void 0;
		const n = (f) => parseNumberCell(cell(f));
		const fail = (error, detail) => out.push({
			line,
			trade: null,
			error,
			detail,
			warnings: []
		});
		if (isNonTradeRow(cell("side"))) return;
		const symbol = normalizeSymbol(cell("symbol"));
		if (!symbol) return fail("symbol");
		if (/fund|фандинг|资金/i.test(cell("rowType") ?? "")) {
			const at = parseDateCell(cell("closeTime"), utcOffsetMinutes, dayFirst);
			const amount = n("fee") ?? n("funding");
			if (at && amount !== null) fundings.push({
				line,
				symbol,
				at,
				amount: -amount
			});
			return;
		}
		const qtyRaw = n("qty");
		const posDir = sideFallback === "positionSide" ? bareSide(cell("side")) : null;
		const fallback = sideFallback === "qtySign" ? qtyRaw ? Math.sign(qtyRaw) : null : sideFallback === "longIsBuy" ? bareSide(cell("side")) : posDir;
		const sign = posDir ?? fillSign(cell("side")) ?? (has("sideHint") ? fillSign(`${cell("side") ?? ""} ${cell("sideHint") ?? ""}`) : null) ?? fallback;
		if (!sign) return fail("side", [cell("side"), has("sideHint") ? cell("sideHint") : void 0].filter(Boolean).join(" / "));
		const market = marketChoice === "auto" ? marketOf(symbol) : marketChoice;
		const value = n("value");
		let price = n("price");
		if ((price === null || price <= 0) && value && qtyRaw) price = market === "inverse" ? Math.abs(qtyRaw / value) : Math.abs(value / qtyRaw);
		if (price === null || !(price > 0)) return fail("price", cell("price"));
		const rate = n("fxRate");
		if (rate !== null && rate > 0 && Math.abs(rate - 1) > 1e-9 && (n("price") ?? 0) > 0) {
			const perUnit = value && qtyRaw ? Math.abs(value / qtyRaw) : null;
			price = perUnit !== null && Math.abs(price * rate - perUnit) < Math.abs(price / rate - perUnit) ? price * rate : price / rate;
		}
		const qty = Math.abs(qtyRaw ?? (value !== null ? market === "inverse" ? value : value / price : 0));
		if (!(qty > 0)) return fail("size");
		const at = parseDateCell(cell("closeTime"), utcOffsetMinutes, dayFirst);
		if (!at) return fail("time");
		let fee = 0;
		let feeUnknown = false;
		let feeCoins = 0;
		if (has("fee")) {
			const amount = Math.abs(n("fee") ?? 0);
			const coin = feeCoinOf(cell("fee"), cell("feeCoin"));
			const usd = feeToUsd(amount, coin, symbol, price, market);
			if (usd === null) feeUnknown = true;
			else fee = usd;
			if (market === "spot" && sign === 1 && isBaseCoin(coin, symbol) && amount < qty * .05) feeCoins = amount;
		}
		const pnlRaw = n("pnl");
		const pnl = pnlRaw === null ? null : market === "inverse" ? pnlRaw * price : pnlRaw;
		const key = (cell("orderId") ?? "").trim() || `${price}|${qty}`;
		const closing = /clos|закр|平/i.test(`${cell("side") ?? ""} ${cell("sideHint") ?? ""}`);
		fills.push({
			line,
			symbol,
			market,
			sign,
			qty,
			price,
			at,
			fee,
			feeUnknown,
			feeCoins,
			pnl,
			closing,
			posDir,
			key
		});
	});
	const byLine = [...fills].sort((a, b) => a.line - b.line);
	const newestFirst = byLine.length > 1 && byLine[0].at > byLine[byLine.length - 1].at;
	const tie = (a, b) => newestFirst ? b.line - a.line : a.line - b.line;
	fills.sort((a, b) => a.at.localeCompare(b.at) || tie(a, b));
	fundings.sort((a, b) => a.at.localeCompare(b.at) || tie(a, b));
	let fi = 0;
	const open = /* @__PURE__ */ new Map();
	const seen = /* @__PURE__ */ new Map();
	const start = (f, qty, fee) => ({
		symbol: f.symbol,
		market: f.market,
		sign: f.sign,
		open: qty - f.feeCoins,
		openCost: (qty - f.feeCoins) * f.price,
		entryQty: qty,
		entryNotional: qty * f.price,
		entryCoins: qty / f.price,
		exitQty: 0,
		exitNotional: 0,
		exitCoins: 0,
		fee,
		feeUnknown: f.feeUnknown,
		pnl: 0,
		pnlSeen: false,
		funding: 0,
		entryAt: f.at,
		exitAt: f.at,
		firstLine: f.line,
		lastLine: f.line,
		key: f.key,
		guessed: false
	});
	const emit = (p) => {
		const side = p.sign === 1 ? "long" : "short";
		const inverse = p.market === "inverse";
		const entryPrice = inverse ? p.entryQty / p.entryCoins : p.entryNotional / p.entryQty;
		const exitPrice = inverse ? p.exitQty / p.exitCoins : p.exitNotional / p.exitQty;
		const sizeUsd = inverse ? p.entryQty : p.entryNotional;
		const gross = grossPnl({
			marketType: p.market,
			side,
			entryPrice,
			exitPrice,
			sizeUsd
		});
		const { pnl, pnlManual } = finalPnl({
			gross,
			fee: p.fee,
			funding: p.funding,
			filePnl: p.pnlSeen ? p.pnl : null,
			sizeUsd
		});
		const warnings = [];
		if (p.feeUnknown) warnings.push("feeNotUsd");
		if (p.guessed) warnings.push("sideGuessed");
		if (pnlManual) warnings.push("pnlFromFile");
		const baseId = `f:${stableHash([
			p.symbol,
			side,
			p.entryAt,
			p.key
		].join("|"))}`;
		const dup = (seen.get(baseId) ?? 0) + 1;
		seen.set(baseId, dup);
		const trade = {
			exchange,
			market_type: p.market,
			symbol: p.symbol,
			side,
			entry_at: p.entryAt,
			exit_at: p.exitAt,
			entry_price: round(entryPrice, 12),
			exit_price: round(exitPrice, 12),
			size_usd: round(sizeUsd, 8),
			leverage: 1,
			fee: round(p.fee, 8),
			funding: round(p.funding, 8),
			pnl: round(pnl, 8),
			pnl_manual: pnlManual,
			external_id: (dup > 1 ? `${baseId}#${dup}` : baseId).slice(0, 200)
		};
		out.push({
			line: p.firstLine,
			lineTo: p.lastLine,
			trade,
			error: null,
			warnings
		});
	};
	const byPnl = sideFallback === "positionSide" && has("pnl");
	const posKey = (f) => f.posDir ? `${f.symbol}|${f.posDir}` : f.symbol;
	const realized = (f) => f.pnl !== null && Math.abs(f.pnl) > 1e-9 && Math.abs(Math.abs(f.pnl) - f.fee) > 1e-6 * Math.max(1, f.fee);
	const guessed = sideFallback === "positionSide" && !byPnl ? guessCloses(fills.filter((f) => f.posDir), posKey) : null;
	const isClose = (f, p) => {
		if (!p) return false;
		if (byPnl) return realized(f);
		return guessed?.has(f) ?? false;
	};
	const applyFunding = (until) => {
		while (fi < fundings.length && (until === null || fundings[fi].at <= until)) {
			const fu = fundings[fi++];
			for (const [key, pos] of open) if (key === fu.symbol || key.startsWith(`${fu.symbol}|`)) {
				pos.funding += fu.amount;
				break;
			}
		}
	};
	const closesOlder = (f, p) => {
		if (f.closing) return true;
		if (!realized(f) || f.market !== "linear") return false;
		const expected = p.sign * (f.price * p.open - p.openCost);
		return Math.abs(f.pnl - expected) > p.fee + f.fee + .005 * f.price * p.open;
	};
	for (const f of fills) {
		applyFunding(f.at);
		const k = posKey(f);
		let p = open.get(k);
		if (p && p.market === "spot" && p.exitQty > 0 && f.sign === p.sign && isDust(p.open, p.entryQty, f.price)) {
			emit(p);
			open.delete(k);
			p = void 0;
		}
		if (f.posDir) {
			const closing = isClose(f, p);
			if (!p && byPnl && realized(f)) {
				out.push({
					line: f.line,
					trade: null,
					error: "closeNoOpen",
					warnings: []
				});
				continue;
			}
			f.sign = closing ? -f.posDir : f.posDir;
			if (p && !byPnl) p.guessed = true;
			if (closing && p && f.qty > p.open) f.qty = p.open;
		}
		if (!p) {
			if (!f.posDir && f.market !== "spot" && (f.closing || realized(f))) {
				out.push({
					line: f.line,
					trade: null,
					error: "closeNoOpen",
					warnings: []
				});
				continue;
			}
			if (f.market === "spot" && f.sign === -1) {
				out.push({
					line: f.line,
					trade: null,
					error: "spotNoBuy",
					warnings: []
				});
				continue;
			}
			open.set(k, start(f, f.qty, f.fee));
			continue;
		}
		p.firstLine = Math.min(p.firstLine, f.line);
		p.lastLine = Math.max(p.lastLine, f.line);
		p.feeUnknown ||= f.feeUnknown;
		if (f.sign === p.sign) {
			p.open += f.qty - f.feeCoins;
			p.openCost += (f.qty - f.feeCoins) * f.price;
			p.entryQty += f.qty;
			p.entryNotional += f.qty * f.price;
			p.entryCoins += f.qty / f.price;
			p.fee += f.fee;
			continue;
		}
		const close = Math.min(f.qty, p.open);
		const part = f.market === "spot" && isDust(f.qty - close, f.qty, f.price) ? 1 : close / f.qty;
		const older = !f.posDir && f.market !== "spot" && f.qty - close > EPS$2 * f.qty && closesOlder(f, p);
		p.openCost *= 1 - close / p.open;
		p.open -= close;
		p.exitQty += close;
		p.exitNotional += close * f.price;
		p.exitCoins += close / f.price;
		p.fee += f.fee * part;
		if (f.pnl !== null) {
			p.pnl += older ? f.pnl * part : f.pnl;
			p.pnlSeen = true;
		}
		p.exitAt = f.at;
		if (p.open <= EPS$2 * p.entryQty) {
			emit(p);
			open.delete(k);
			const rest = f.qty - close;
			if (rest > EPS$2 * f.qty) {
				if (f.market === "spot") {
					if (part < 1) out.push({
						line: f.line,
						trade: null,
						error: "spotNoBuy",
						warnings: []
					});
				} else if (older) out.push({
					line: f.line,
					trade: null,
					error: "closeNoOpen",
					warnings: []
				});
				else open.set(k, start(f, rest, f.fee * (1 - part)));
			}
		}
	}
	applyFunding(null);
	for (const p of open.values()) if (p.market === "spot" && p.exitQty > 0 && isDust(p.open, p.entryQty, p.exitNotional / p.exitQty)) emit(p);
	else out.push({
		line: p.firstLine,
		lineTo: p.lastLine,
		trade: null,
		error: "stillOpen",
		warnings: []
	});
	return out.sort((a, b) => a.line - b.line);
}

// src/lib/import/universal.ts
/** Общий движок импорта для всех бирж: сам понимает, что в файле — закрытые позиции или история исполнений. */
const REQUIRED = {
	positions: [
		"symbol",
		"side",
		["qty", "entryValue"],
		"entryPrice",
		"exitPrice",
		"closeTime"
	],
	fills: [
		"symbol",
		"side",
		["qty", "value"],
		"price",
		"closeTime"
	]
};
function detectMode(mapping) {
	if (mapping.entryPrice >= 0 || mapping.exitPrice >= 0) return "positions";
	if (mapping.price >= 0) return "fills";
	return null;
}
/**
* extra.market — рынок для каждого вида выгрузки, если пользователь оставил «Определить по паре»
* (Trading 212: история акций — спот, закрытые позиции CFD — linear: Units × цена, XAUUSD не инверсный).
* extra.fields — свои синонимы колонок биржи (иначе общие FIELDS).
*/
function makeParser(exchange, sideMeaning, extra = {}) {
	const required = (mode) => REQUIRED[mode ?? "positions"].map((r) => Array.isArray(r) ? r[0] : r);
	return {
		exchange,
		fields: extra.fields ?? FIELDS,
		timeField: "closeTime",
		mode: detectMode,
		required,
		missing(mapping) {
			const mode = detectMode(mapping) ?? "positions";
			return REQUIRED[mode].filter((r) => !(mode === "positions" && r === "side" && mapping.pnl >= 0)).filter((r) => Array.isArray(r) ? r.every((f) => mapping[f] < 0) : mapping[r] < 0).map((r) => Array.isArray(r) ? r[0] : r);
		},
		parse(table, mapping, opts) {
			const mode = detectMode(mapping) ?? "positions";
			const forced = extra.market?.[mode];
			const options = forced && opts.market === "auto" ? {
				...opts,
				market: forced
			} : opts;
			if (mode === "fills") return parseFills(table, mapping, options, exchange);
			const meaning = sideMeaningFromHeader(mapping.side >= 0 ? table.headers[mapping.side] : void 0, sideMeaning);
			return parsePositions(table, mapping, options, exchange, meaning);
		}
	};
}

// src/lib/sync/hyperliquid.ts
const HL_API = "https://api.hyperliquid.xyz/info";
/** Слишком часто (429) — ждём и пробуем ещё: иначе длинная история упиралась бы в лимит каждый раз заново */
const RETRY_MS = [1e4, 3e4];
async function ask(query, fetchFn, wait = sleep) {
	let res;
	for (let i = 0;; i++) {
		res = await fetchFn(HL_API, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(query)
		});
		if (res.status !== 429 || i >= RETRY_MS.length) break;
		await wait(RETRY_MS[i]);
	}
	if (!res.ok) throw new Error(`HL_HTTP_${res.status}`);
	const list = await res.json();
	return Array.isArray(list) ? list : [];
}
/**
* Все исполнения с startTime (Hyperliquid хранит последние 10 000), страницы — до 2000.
* Неполная страница — ещё не конец: исполнения одного ордера биржа склеивает уже после отбора, и их выходит меньше.
* Конец — когда ничего нового.
*/
async function fetchHlFills(address, startTime, fetchFn = fetch) {
	const all = /* @__PURE__ */ new Map();
	let from = startTime;
	for (let page = 0; page < 200; page++) {
		const part = await ask({
			type: "userFillsByTime",
			user: address,
			startTime: from,
			aggregateByTime: true
		}, fetchFn);
		const before = all.size;
		for (const f of part) all.set([
			f.coin,
			f.oid,
			f.tid,
			f.time,
			f.sz,
			f.px
		].join("|"), f);
		if (all.size === before) break;
		from = Math.max(...part.map((f) => f.time));
	}
	return [...all.values()];
}
/** Биржа считает «вес» запросов: 1200 в минуту на адрес, страница фандинга — до 45. Берём с запасом */
const FUNDING_PER_MINUTE = 900;
const FUNDING_WEIGHT = 45;
/** Не больше страниц по 500 записей за одну загрузку: у старых сделок огромной истории фандинг останется нулём, как раньше */
const FUNDING_PAGES = 60;
const FUNDING_SPAN = 2592e6;
/**
* Дописать сделкам фандинг: сумма начислений по монете, пока позиция была открыта (у Hyperliquid по монете — одна позиция).
* Идём от новых к старым кусками по 30 дней; сделке ставим сумму, только если её время прочитано целиком.
*/
async function addHlFunding(address, trades, fetchFn = fetch, wait) {
	if (!trades.length) return;
	const call = weighted((_path, p) => ask({
		type: "userFunding",
		user: address,
		startTime: Number(p.startTime),
		endTime: Number(p.endTime)
	}, fetchFn, wait), FUNDING_PER_MINUTE, () => FUNDING_WEIGHT, wait);
	const spans = trades.map((t) => ({
		t,
		from: Date.parse(t.entry_at),
		to: Date.parse(t.exit_at)
	}));
	const first = Math.min(...spans.map((x) => x.from));
	const rows = /* @__PURE__ */ new Map();
	let covered = Math.max(...spans.map((x) => x.to)) + 1;
	let pages = 0;
	while (covered > first && pages < FUNDING_PAGES) {
		const end = Math.min(covered - 1, Math.max(...spans.filter((x) => x.from < covered).map((x) => x.to)));
		const start = Math.max(first, end - FUNDING_SPAN);
		let from = start;
		let done = false;
		while (!done && pages < FUNDING_PAGES) {
			pages++;
			const part = await call("userFunding", {
				startTime: from,
				endTime: end
			});
			const before = rows.size;
			for (const x of part) rows.set(`${x.time}|${x.delta?.coin}|${x.hash ?? ""}|${x.delta?.usdc}`, x);
			done = rows.size === before;
			if (!done) from = Math.max(...part.map((x) => x.time));
		}
		if (!done) break;
		covered = start;
	}
	const bySymbol = /* @__PURE__ */ new Map();
	for (const x of rows.values()) {
		const usdc = Number(x.delta?.usdc);
		if (!x.delta?.coin || !Number.isFinite(usdc)) continue;
		const k = hlSymbol(x.delta.coin);
		bySymbol.set(k, [...bySymbol.get(k) ?? [], {
			time: x.time,
			usdc
		}]);
	}
	for (const { t, from, to } of spans) {
		if (from < covered) continue;
		const sum = round((bySymbol.get(t.symbol) ?? []).reduce((s, x) => x.time > from && x.time <= to ? s + x.usdc : s, 0), 8);
		if (!sum) continue;
		t.funding = sum;
		t.pnl = round(t.pnl + sum, 8);
	}
}
/**
* Только бессрочные контракты — по монете, а не по направлению: спот — «@107» и «PURR/USDC», исходы событий — «#250».
* По слову Long / Short нельзя: принудительное закрытие (ADL) приходит как «Auto-Deleveraging», и позиция оставалась «открытой»
*/
const isPerp = (f) => !/^[@#+]|\//.test(f.coin);
/** Пара для дневника: BTC → BTCUSDC, kPEPE → KPEPEUSDC, xyz:TSLA → XYZ-TSLAUSDC */
const hlSymbol = (coin) => `${coin.toUpperCase().replace(/:/g, "-")}USDC`;
const flat = (x) => Math.abs(x) < 1e-9;
const startOf = (f) => f.startPosition === void 0 ? null : Number(f.startPosition);
const endOf = (f) => (startOf(f) ?? 0) + (f.side === "B" ? 1 : -1) * Number(f.sz);
/**
* Исполнения одной миллисекунды — цепочкой позиций: конец одного = начало следующего, и так через все.
* Размер может повторяться (0 → −2 → −5 → −2 → −1): первое подходящее брать нельзя, часть исполнений не сошлась бы.
* Поэтому обход всех «рёбер» графа (алгоритм Хирхольцера).
*/
function chain(fills, from) {
	const key = (x) => Math.round(x * 1e8) || 0;
	const out = /* @__PURE__ */ new Map();
	const balance = /* @__PURE__ */ new Map();
	for (const f of fills) {
		const [a, b] = [key(startOf(f) ?? 0), key(endOf(f))];
		out.set(a, [...out.get(a) ?? [], f]);
		balance.set(a, (balance.get(a) ?? 0) + 1);
		balance.set(b, (balance.get(b) ?? 0) - 1);
	}
	const done = [];
	let known = from;
	while (done.length < fills.length) {
		const left = fills.filter((f) => !done.includes(f)).map((f) => key(startOf(f) ?? 0));
		const first = known !== void 0 && left.includes(key(known)) ? key(known) : left.find((k) => (balance.get(k) ?? 0) > 0) ?? left.find((k) => k === 0) ?? left[0];
		known = void 0;
		const stack = [{ at: first }];
		const trail = [];
		while (stack.length) {
			const top = stack[stack.length - 1];
			const next = out.get(top.at)?.shift();
			if (next) stack.push({
				at: key(endOf(next)),
				via: next
			});
			else if (stack.pop().via) trail.push(top.via);
		}
		done.push(...trail.reverse());
	}
	return done;
}
/** По времени; в одной миллисекунде — по цепочке позиций (tid у Hyperliquid — хеш, порядка не даёт) */
function inOrder(fills) {
	const groups = /* @__PURE__ */ new Map();
	for (const f of [...fills].sort((a, b) => a.time - b.time || a.tid - b.tid)) {
		const k = `${f.time}|${f.coin}`;
		const group = groups.get(k);
		if (group) group.push(f);
		else groups.set(k, [f]);
	}
	const last = /* @__PURE__ */ new Map();
	const out = [];
	for (const group of groups.values()) {
		const coin = group[0].coin;
		const list = group.length > 1 && group.every((f) => startOf(f) !== null) ? chain(group, last.get(coin)) : group;
		out.push(...list);
		const end = list[list.length - 1];
		if (startOf(end) !== null) last.set(coin, endOf(end));
	}
	return out;
}
/**
* Исполнения → таблица в формате «истории исполнений».
* По каждой монете пропускаем исполнения до первого открытия «с нуля» (startPosition = 0):
* иначе закрытие позиции, открытой до начала периода, выглядело бы как новая позиция. Переворот — тоже открытие (на остаток):
* курсор встаёт на него, и следующая загрузка начинается прямо с него.
* Биржа говорит, что позиции уже нет (startPosition = 0) или она в другую сторону, а по исполнениям она ещё открыта —
* какое-то закрытие до нас не дошло: такую позицию выбрасываем, чтобы она не склеилась со следующими сделками.
*/
function hlFillsToTable(fills) {
	const done = [];
	const open = /* @__PURE__ */ new Map();
	let n = 0;
	for (const f of inOrder(fills.filter(isPerp))) {
		const sign = f.side === "B" ? 1 : -1;
		let qty = Number(f.sz);
		let fee = Number(f.fee);
		const at = startOf(f);
		let cur = open.get(f.coin);
		if (cur && at !== null && (flat(at) || at * cur.pos < 0)) {
			open.delete(f.coin);
			cur = void 0;
		}
		if (!cur) {
			if (at !== null && !flat(at)) {
				const rest = endOf(f);
				if (flat(rest) || rest * at > 0) continue;
				fee *= Math.abs(rest) / qty;
				qty = Number(Math.abs(rest).toFixed(10));
			}
			open.set(f.coin, {
				pos: sign * qty,
				rows: [{
					f,
					qty,
					fee,
					n: n++
				}]
			});
			continue;
		}
		const left = Math.abs(cur.pos);
		if (sign * cur.pos < 0 && qty > left && !flat(qty - left)) {
			const part = left / qty;
			cur.rows.push({
				f,
				qty: left,
				fee: fee * part,
				n: n++
			});
			done.push(...cur.rows);
			fee *= 1 - part;
			qty = Number((qty - left).toFixed(10));
			open.set(f.coin, {
				pos: sign * qty,
				rows: [{
					f,
					qty,
					fee,
					n: n++
				}]
			});
			continue;
		}
		cur.rows.push({
			f,
			qty,
			fee,
			n: n++
		});
		cur.pos += sign * qty;
		if (flat(cur.pos)) {
			done.push(...cur.rows);
			open.delete(f.coin);
		}
	}
	return {
		headers: [
			"Symbol",
			"Side",
			"Qty",
			"Price",
			"Fee",
			"Fee Coin",
			"Time",
			"Order ID"
		],
		rows: [...done, ...[...open.values()].flatMap((x) => x.rows)].sort((a, b) => a.n - b.n).map(({ f, qty, fee }) => [
			hlSymbol(f.coin),
			f.side === "B" ? "Buy" : "Sell",
			String(qty),
			f.px,
			String(fee),
			f.feeToken ?? "USDC",
			new Date(f.time).toISOString(),
			String(f.oid)
		]),
		delimiter: ","
	};
}
const parser = makeParser("hyperliquid", "opening");
/**
* Исполнения → закрытые сделки + курсор для следующей синхронизации:
* если какая-то позиция ещё открыта — следующий раз грузим с её первого исполнения (чтобы собрать её целиком).
*/
function hlFillsToTrades(fills) {
	const table = hlFillsToTable(fills);
	if (!table.rows.length) return {
		trades: [],
		cursor: null
	};
	const prep = prepareImport(table, parser);
	const trades = prep.rows.flatMap((r) => r.trade ? [r.trade] : []);
	const openStarts = prep.rows.filter((r) => r.error === "stillOpen").map((r) => Date.parse(table.rows[r.line - 2][6]));
	const lastTime = Date.parse(table.rows[table.rows.length - 1][6]);
	return {
		trades,
		cursor: openStarts.length ? Math.min(...openStarts) : lastTime + 1
	};
}

// src/lib/sync/polymarket.ts
/**
* Polymarket → сделки. Нужен только адрес кошелька аккаунта Polymarket (proxy / deposit wallet из профиля, не адрес подписи).
* Источник — Data API v2: GET /v2/positions?user=…&status=CLOSED — закрытые позиции с итоговым PnL.
* Сделка = закрытая позиция по исходу (Yes / No…): вход — средняя цена покупки, выход — средняя цена продажи / погашения
* (из PnL: выход = вход + PnL / число долей; проигравший исход — 0).
* Настоящий ответ v2 (сверено 05.11.2026): snake_case — condition_id, avg_price, total_size (доли), realized_pnl, title, outcome,
* first_entry_at / last_event_at (секунды); { data: [...], pagination: { next_cursor, has_more } }. Старые camelCase-поля тоже понимаем.
*/
const PM_API = "https://data-api.polymarket.com";
const pick = (o, ...keys) => {
	for (const k of keys) if (o[k] !== void 0 && o[k] !== null && o[k] !== "") return o[k];
};
const num$1 = (o, ...keys) => {
	const v = pick(o, ...keys);
	const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
	return Number.isFinite(n) ? n : null;
};
const str = (o, ...keys) => {
	const v = pick(o, ...keys);
	return typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : null;
};
const toIso = (ts) => ts !== null && ts > 0 ? new Date(ts < 0xe8d4a51000 ? ts * 1e3 : ts).toISOString() : null;
/** Время закрытия: последнее событие позиции (секунды или мс), иначе дата окончания рынка */
function closeTime(p) {
	const iso = toIso(num$1(p, "last_event_at", "lastEventAt", "timestamp", "closedAt", "closed_at", "updatedAt", "updated_at"));
	if (iso) return iso;
	const d = str(p, "endDate", "end_date", "closedAt", "closed_at");
	if (d && !Number.isNaN(Date.parse(d))) return new Date(Date.parse(d)).toISOString();
	return null;
}
/** Одна закрытая позиция → сделка (null — данных не хватает) */
function pmPositionToTrade(p) {
	const cond = str(p, "conditionId", "condition_id", "market");
	const avg = num$1(p, "avgPrice", "avg_price");
	const shares = num$1(p, "total_size", "totalSize", "totalBought", "total_bought", "size");
	const pnl = num$1(p, "realizedPnl", "realized_pnl", "cashPnl", "cash_pnl");
	const at = closeTime(p);
	if (!cond || avg === null || avg <= 0 || !shares || shares <= 0 || pnl === null || !at) return null;
	const outcome = str(p, "outcome") ?? `#${num$1(p, "outcomeIndex", "outcome_index") ?? 0}`;
	const title = str(p, "title", "question", "market_title") ?? cond;
	const exit = Math.min(1, Math.max(0, avg + pnl / shares));
	const opened = toIso(num$1(p, "first_entry_at", "firstEntryAt"));
	const entryAt = opened && opened <= at ? opened : at;
	const code = outcome.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12) || "O";
	return {
		exchange: "polymarket",
		market_type: "prediction",
		symbol: `PM-${cond.replace(/^0x/i, "").slice(0, 8).toUpperCase()}-${code}`,
		title: `${title} — ${outcome}`.slice(0, 300),
		side: "long",
		entry_at: entryAt,
		exit_at: at,
		entry_price: round(avg, 8),
		exit_price: round(exit, 8),
		size_usd: round(shares * avg, 8),
		leverage: 1,
		fee: 0,
		funding: 0,
		pnl: round(pnl, 8),
		pnl_manual: false,
		external_id: `pm:${cond}:${outcome}`.slice(0, 200)
	};
}
const withCloseTime = (t) => ({
	...t,
	external_id: `${t.external_id.slice(0, 188)}:${Math.floor(Date.parse(t.exit_at) / 1e3)}`
});
/**
* Тот же исход открыли и закрыли ещё раз — номер у позиции прежний, раньше второй результат отсеивался как дубль.
* Биржа может отдать его двояко (в документации не сказано), различаем по первой покупке:
*  - первая покупка прежняя — это общий итог по исходу: обновляем записанную сделку (changes);
*  - первая покупка позже записанного выхода — отдельная позиция: пишем новой сделкой, время закрытия — в номер (trades).
* Сделку, где PnL поправлен руками, не меняем. Время входа остаётся: это первая покупка.
*/
function pmReentries(trades, stored) {
	const byId = new Map(stored.map((s) => [s.external_id, s]));
	const differs = (a, b) => Math.abs(Number(a) - b) > .005;
	const changes = [];
	return {
		trades: trades.map((t) => {
			const s = byId.get(t.external_id);
			if (!s?.exit_at || Date.parse(t.exit_at) <= Date.parse(s.exit_at) + 1e3) return t;
			if (!differs(s.pnl, t.pnl) && !differs(s.size_usd, t.size_usd)) return t;
			if (t.entry_at === t.exit_at ? t.size_usd < Number(s.size_usd) - .005 : Date.parse(t.entry_at) > Date.parse(s.exit_at)) return withCloseTime(t);
			if (s.pnl_manual) return t;
			const r = rMultiple(t.pnl, riskUsd({
				entryPrice: t.entry_price,
				sizeUsd: t.size_usd,
				stopLoss: s.stop_loss === null ? null : Number(s.stop_loss)
			}));
			changes.push({
				external_id: t.external_id,
				was: s.exit_at,
				set: {
					exit_at: t.exit_at,
					entry_price: t.entry_price,
					exit_price: t.exit_price,
					size_usd: t.size_usd,
					pnl: t.pnl,
					r_multiple: r === null ? null : round(r, 4)
				}
			});
			return t;
		}),
		changes
	};
}
/** Несколько отдельных закрытых позиций по одному исходу в одном ответе: первая — с обычным номером, остальные — со временем закрытия */
function pmDistinct(trades) {
	const first = /* @__PURE__ */ new Map();
	for (const t of trades) if (!first.has(t.external_id) || t.exit_at < first.get(t.external_id)) first.set(t.external_id, t.exit_at);
	return trades.map((t) => t.exit_at === first.get(t.external_id) ? t : withCloseTime(t));
}
/** Все закрытые позиции кошелька: страницы по 50, курсор pagination.next_cursor (в v2 нет offset) */
async function fetchPmClosed(get, user) {
	const out = [];
	let cursor = "";
	for (let page = 0; page < 200; page++) {
		const res = await get("/v2/positions", {
			user,
			status: "CLOSED",
			limit: 50,
			...cursor ? { cursor } : {}
		});
		const r = res ?? {};
		const items = Array.isArray(res) ? res : pick(r, "data", "positions", "results") ?? [];
		out.push(...items);
		const pag = r.pagination ?? {};
		const next = Array.isArray(res) ? "" : str(pag, "next_cursor", "nextCursor") ?? str(r, "next_cursor", "nextCursor") ?? "";
		if (!next || !items.length) break;
		cursor = next;
	}
	return out;
}
/** Прямой запрос к Data API (сервер; из браузера — через exchange-proxy) */
function pmDirectGet(fetchFn = fetch) {
	return async (path, params) => {
		const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
		const res = await fetchFn(`${PM_API}${path}?${q}`);
		if (!res.ok) throw new Error(`PM_HTTP_${res.status} network`);
		return res.json();
	};
}

// src/lib/sync/bingx.ts
/**
* BingX (бессрочные USDT / USDC) → сделки. Источник — /openApi/swap/v1/trade/positionHistory (закрытые позиции).
* Пара, startTs и endTs обязательны, за раз — не больше 90 дней. До 23.12.2026 спрашивали v2 со startTime / endTime:
* так в чужих рабочих программах и в CCXT не делают — на своём счёте не проверено (BingX никто ещё не подключал).
* BingX отдаёт историю только по одной паре — список пар берём из движения средств (/openApi/swap/v2/user/income,
* записи REALIZED_PNL: пара, в которой что-то закрывалось). Глубина — 90 дней.
*/
function bingxError(r) {
	const code = Number(r?.code ?? -1);
	const detail = `${code}: ${r?.msg ?? ""}`;
	if (code === 100421) return new ExchangeError("EXCHANGE_DOWN", detail);
	if ([
		100001,
		100412,
		100413
	].includes(code)) return new ExchangeError("KEY_INVALID", detail);
	if (code === 100419) return new ExchangeError("KEY_IP", detail);
	if (code === 100004) return new ExchangeError("KEY_NO_PERMISSION", detail);
	if (code === 100410 || code === 109429) return new ExchangeError("RATE_LIMIT", detail);
	return new ExchangeError("EXCHANGE", detail);
}
async function bingxGet(call, path, params) {
	const r = await call(path, params);
	if (!r || r.code !== void 0 && r.code !== 0) throw bingxError(r);
	return r.data ?? r;
}
/**
* Одна закрытая позиция → сделка. Количество монет считаем из валового PnL и цен:
* поле positionAmt у BingX бывает в контрактах, а realisedProfit = (выход − вход) × количество — точно.
*/
function bingxPositionToTrade(p) {
	if (p.closeAllPositions === false) return null;
	const entry = num$4(p.avgPrice);
	const exit = num$4(p.avgClosePrice);
	const gross = num$4(p.realisedProfit ?? p.realizedProfit);
	const net = num$4(p.netProfit);
	const opened = num$4(p.openTime);
	const closed = num$4(p.updateTime) || num$4(p.closeTime);
	if (!entry || !exit || entry <= 0 || exit <= 0 || gross === null || net === null || !closed) return null;
	const side = String(p.positionSide).toUpperCase() === "SHORT" ? "short" : "long";
	const move = side === "long" ? exit - entry : entry - exit;
	const qty = Math.abs(move) / entry > 1e-7 && gross !== 0 ? gross / move : num$4(p.closePositionAmt ?? p.positionAmt);
	if (!qty || qty <= 0) return null;
	return {
		exchange: "bingx",
		market_type: "linear",
		symbol: plainSymbol(p.symbol),
		side,
		entry_at: new Date(opened ?? closed).toISOString(),
		exit_at: new Date(closed).toISOString(),
		entry_price: entry,
		exit_price: exit,
		size_usd: round(qty * entry, 8),
		leverage: clampLeverage(num$4(p.leverage)),
		fee: round(Math.abs(num$4(p.positionCommission) ?? 0), 8),
		funding: round(num$4(p.totalFunding) ?? 0, 8),
		pnl: round(net, 8),
		pnl_manual: false,
		external_id: `bx:${p.positionId}`
	};
}
/** Ключ: только право «Чтение» (2). 1 — спот, 3 — фьючерсы, 4 — переводы, 5 — вывод, 7 — переводы субаккаунтов */
async function checkBingxKey(call) {
	const perms = ((await bingxGet(call, "/openApi/v1/account/apiPermissions", {}))?.permissions ?? []).map(Number);
	return { readOnly: perms.length > 0 && perms.every((p) => p === 2) };
}
const INCOME_WINDOW$1 = 7 * DAY$1;
const HISTORY_WINDOW = 89 * DAY$1;
const PAGE$2 = 100;
/** Пары, в которых с from по to что-то закрывалось (USDT- и USDC-контракты) */
async function bingxSymbols(call, from, to) {
	const found = /* @__PURE__ */ new Set();
	const jobs = ["USDT", "USDC"].flatMap((currency) => windows(from, to, INCOME_WINDOW$1).map((w) => ({
		currency,
		w
	})));
	const load = async (currency, start, end) => {
		const rows = await bingxGet(call, "/openApi/swap/v2/user/income", {
			currency,
			incomeType: "REALIZED_PNL",
			startTime: start,
			endTime: end,
			limit: 1e3
		});
		const list = Array.isArray(rows) ? rows : [];
		for (const r of list) if (r.symbol) found.add(r.symbol);
		if (list.length >= 1e3 && end - start > 6e4) {
			const mid = start + Math.floor((end - start) / 2);
			await load(currency, start, mid);
			await load(currency, mid + 1, end);
		}
	};
	await inBatches(jobs, 3, ({ currency, w }) => load(currency, w[0], w[1]));
	return [...found].sort();
}
/** BingX: 5 запросов в секунду на аккаунт, за превышение — отказ на 5 минут. Берём с запасом: рядом может идти «Портфель» */
const PER_SECOND = 4;
/**
* Закрытые позиции с from по to. Упёрлись в лимит посередине — отдаём, что успели, вместе с ошибкой:
* runSync их запишет и покажет ошибку, а курсор останется на месте — следующая попытка дозагрузит остальное.
*/
async function fetchBingxTrades(raw, from, to) {
	const call = paced(raw, PER_SECOND);
	const symbols = await bingxSymbols(call, from, to);
	const out = /* @__PURE__ */ new Map();
	const seen = /* @__PURE__ */ new Set();
	const jobs = symbols.flatMap((symbol) => windows(from, to, HISTORY_WINDOW).map((w) => ({
		symbol,
		w
	})));
	const loadPair = async ({ symbol, w }) => {
		for (let pageIndex = 0; pageIndex < 50; pageIndex++) {
			const d = await bingxGet(call, "/openApi/swap/v1/trade/positionHistory", {
				symbol,
				currency: symbol.endsWith("-USDC") ? "USDC" : "USDT",
				startTs: w[0],
				endTs: w[1],
				pageIndex,
				pageSize: PAGE$2
			}).catch((e) => {
				if (pageIndex === 0 && e instanceof ExchangeError && /page/i.test(e.detail)) return [];
				throw e;
			});
			const list = Array.isArray(d) ? d : d?.positionHistory ?? [];
			let fresh = 0;
			for (const p of list) {
				if (seen.has(p.positionId)) continue;
				seen.add(p.positionId);
				fresh++;
				const t = bingxPositionToTrade(p);
				if (t) out.set(t.external_id, t);
			}
			if (pageIndex === 0 ? list.length > 0 && list.length < PAGE$2 : list.length < PAGE$2 || fresh === 0 && pageIndex > 1) break;
		}
	};
	try {
		await inBatches(jobs, 3, loadPair);
	} catch (e) {
		if (e instanceof ExchangeError && (e.kind === "RATE_LIMIT" || e.kind === "EXCHANGE_DOWN")) return {
			trades: [...out.values()],
			cursor: null,
			error: e
		};
		throw e;
	}
	return {
		trades: [...out.values()],
		cursor: to
	};
}
const bingxModule = {
	historyDays: 90,
	overlapMs: 2 * DAY$1,
	check: checkBingxKey,
	fetch: fetchBingxTrades
};

// src/lib/sync/okx.ts
/**
* OKX API v5 → сделки. Источник — /api/v5/account/positions-history (закрытые позиции за 3 месяца):
* одна запись = одна позиция с ценами входа / выхода, PnL, комиссиями и фандингом от биржи.
* Размер — в контрактах: стоимость контракта (ctVal) берём из списка инструментов (/api/v5/public/instruments).
* Бессрочные (SWAP) и срочные (FUTURES, BTC-USDT-261225) контракты. У истёкшего срочного контракта в списке инструментов уже нет —
* стоимость контракта берём у бессрочного той же пары (BTC-USDT-SWAP: у OKX они одинаковые).
* Контракт сняли с торгов — в списках его нет вовсе: тогда количество считаем по PnL и ценам (23.12.2026, раньше такая сделка терялась).
* X-Perps (Европа, BTC-USD_UM_XPERP-310404) биржа числит срочными, но это обычный бессрочный за доллары — BTCUSD без даты.
* Опционы OKX — расчёт в монете (BTC-USD), без цены монеты в долларах их не перевести — пока не берём.
* Регион ключа (общий, Европа, США) подбирает подпись (callExchange).
*/
/** Тикер сделки: BTC-USDT-SWAP → BTCUSDT, срочный BTC-USDT-261225 → BTCUSDT-261225 (дата остаётся — иначе не отличить от бессрочного) */
function okxSymbol(instId) {
	const id = instId.toUpperCase().replace(/_UM_XPERP-\d{6}$/, "").replace(/_UM(?=-|$)/, "");
	const m = /^(.+)-(\d{6})$/.exec(id);
	return m ? `${plainSymbol(m[1])}-${m[2]}` : plainSymbol(id);
}
/** Инструмент позиции: свой; срочный истёкший — бессрочный той же пары (BTC-USDT-261225 → BTC-USDT-SWAP) или соседний срок */
function okxInstrumentFor(instId, instruments) {
	const own = instruments.get(instId);
	if (own) return own;
	const m = /^([A-Z0-9]+-[A-Z0-9_]+)-\d{6}$/.exec(instId);
	if (!m) return void 0;
	const family = `${m[1]}-`;
	return instruments.get(`${family}SWAP`) ?? [...instruments.values()].find((i) => i.instId.startsWith(family) && /^\d{6}$/.test(i.instId.slice(family.length)));
}
function okxError(r) {
	const code = String(r?.code ?? "");
	const detail = `${code}: ${r?.msg ?? ""}`;
	if ([
		"50100",
		"50101",
		"50105",
		"50111",
		"50113",
		"50119"
	].includes(code)) return new ExchangeError("KEY_INVALID", detail);
	if (code === "50110") return new ExchangeError("KEY_IP", detail);
	if (code === "50120" || code === "50030") return new ExchangeError("KEY_NO_PERMISSION", detail);
	if (code === "50011" || code === "50061") return new ExchangeError("RATE_LIMIT", detail);
	return new ExchangeError("EXCHANGE", detail);
}
async function okxGet(call, path, params) {
	const r = await call(path, params);
	if (!r || r.code !== "0") throw okxError(r);
	return r.data ?? [];
}
/**
* Полностью закрытые: 2 — закрыта целиком, 3 — ликвидация, 6 — ADL целиком. Частичные (1, 4 — часть ликвидирована, 5 — ADL не до конца)
* придут позже целой позицией с тем же posId — записать их раньше нельзя: итог отсеялся бы как дубль (проверка 21.12.2026)
*/
const FULL = /* @__PURE__ */ new Set([
	"2",
	"3",
	"6"
]);
/** Одна закрытая позиция OKX → сделка (null — неполная запись или размер никак не узнать) */
function okxPositionToTrade(p, inst) {
	if (!FULL.has(p.type)) return null;
	const entry = num$4(p.nonSettleAvgPx) || num$4(p.openAvgPx);
	const exit = num$4(p.closeAvgPx);
	const contracts = num$4(p.closeTotalPos);
	const ctVal = num$4(inst?.ctVal);
	const pnlRaw = num$4(p.realizedPnl);
	const opened = num$4(p.cTime);
	const closed = num$4(p.uTime);
	if (!entry || !exit || entry <= 0 || exit <= 0 || !contracts || contracts <= 0 || pnlRaw === null || !closed) return null;
	const market = (inst ? inst.ctType === "inverse" : /-USD-(SWAP|\d{6})$/.test(p.instId)) ? "inverse" : "linear";
	const side = p.direction === "short" ? "short" : "long";
	let size = market === "inverse" ? contracts * (ctVal ?? 0) : contracts * (ctVal ?? 0) * entry;
	if (!ctVal) {
		const move = (side === "long" ? 1 : -1) * (market === "inverse" ? 1 / entry - 1 / exit : exit / entry - 1);
		size = ((num$4(p.pnl) ?? 0) + (num$4(p.settledPnl) ?? 0)) / move;
		if (!(size > 0) || !Number.isFinite(size)) return null;
	}
	const toUsd = (v) => market === "inverse" ? v * exit : v;
	return {
		exchange: "okx",
		market_type: market,
		symbol: okxSymbol(p.instId),
		side,
		entry_at: new Date(opened ?? closed).toISOString(),
		exit_at: new Date(closed).toISOString(),
		entry_price: entry,
		exit_price: exit,
		size_usd: round(size, 8),
		leverage: clampLeverage(num$4(p.lever)),
		fee: round(toUsd(Math.abs(num$4(p.fee) ?? 0) + Math.abs(num$4(p.liqPenalty) ?? 0)), 8),
		funding: round(toUsd(num$4(p.fundingFee) ?? 0), 8),
		pnl: round(toUsd(pnlRaw), 8),
		pnl_manual: false,
		external_id: `okx:${p.posId}:${p.cTime}`
	};
}
/** Ключ: права только «Чтение» (perm = read_only; trade / withdraw — отказ) */
async function checkOkxKey(call) {
	const [cfg] = await okxGet(call, "/api/v5/account/config", {});
	const perms = (cfg?.perm ?? "").split(",").map((s) => s.trim()).filter(Boolean);
	return {
		readOnly: perms.length > 0 && perms.every((p) => p === "read_only"),
		uid: uidOf(cfg?.uid)
	};
}
const PAGE$1 = 100;
/** Закрытые позиции с from по to: страницы по 100 от новых к старым (after = uTime последней) */
async function fetchOkxTrades(call, from, to) {
	const swaps = await okxGet(call, "/api/v5/public/instruments", { instType: "SWAP" });
	const futures = await okxGet(call, "/api/v5/public/instruments", { instType: "FUTURES" }).catch(() => []);
	const instruments = new Map([...swaps, ...futures].map((i) => [i.instId, i]));
	const out = [];
	for (const instType of ["SWAP", "FUTURES"]) {
		let after = String(to);
		for (let page = 0; page < 200; page++) {
			let list;
			try {
				list = await okxGet(call, "/api/v5/account/positions-history", {
					instType,
					limit: PAGE$1,
					after
				});
			} catch (e) {
				if (instType === "FUTURES") break;
				throw e;
			}
			for (const p of list) {
				const t = (num$4(p.uTime) ?? 0) >= from ? okxPositionToTrade(p, okxInstrumentFor(p.instId, instruments)) : null;
				if (t) out.push(t);
			}
			const oldest = Math.min(...list.map((p) => num$4(p.uTime) ?? Infinity));
			if (list.length < PAGE$1 || !Number.isFinite(oldest) || oldest < from || String(oldest) === after) break;
			after = String(oldest);
		}
	}
	return out;
}
const okxModule = {
	historyDays: 90,
	overlapMs: 2 * DAY$1,
	check: checkOkxKey,
	fetch: async (call, from, to) => ({
		trades: await fetchOkxTrades(call, from, to),
		cursor: to
	})
};

// src/lib/sync/bitget.ts
/**
* Bitget → сделки. Источник — история закрытых позиций (последние 90 дней):
*  - единый торговый аккаунт (UTA): /api/v3/position/history-position (окна до 30 дней, страницы по cursor);
*  - классический аккаунт: /api/v2/mix/position/history-position (страницы по idLessThan).
* Какой аккаунт — узнаём по /api/v3/account/settings (у классического он отвечает ошибкой).
* Одна запись = одна закрытая позиция: цены входа / выхода, размер в монете, чистый результат, комиссии и фандинг.
*/
function bitgetError(r) {
	const code = String(r?.code ?? "");
	const detail = `${code}: ${r?.msg ?? ""}`;
	if ([
		"40006",
		"40009",
		"40011",
		"40012",
		"40037"
	].includes(code)) return new ExchangeError("KEY_INVALID", detail);
	if (code === "40018") return new ExchangeError("KEY_IP", detail);
	if (code === "40014" || code === "40022") return new ExchangeError("KEY_NO_PERMISSION", detail);
	if (code === "429" || code === "43001") return new ExchangeError("RATE_LIMIT", detail);
	return new ExchangeError("EXCHANGE", detail);
}
async function bitgetGet(call, path, params) {
	const r = await call(path, params);
	if (!r || r.code !== "00000") throw bitgetError(r);
	return r.data;
}
/** Фьючерсы: USDT, USDC и монетные (COIN-M — инверсные) */
const PRODUCTS = [
	"USDT-FUTURES",
	"USDC-FUTURES",
	"COIN-FUTURES"
];
/** Одна закрытая позиция Bitget → сделка (null — неполная запись) */
function bitgetPositionToTrade(p, product) {
	const entry = num$4(p.openPriceAvg ?? p.openAvgPrice);
	const exit = num$4(p.closePriceAvg ?? p.closeAvgPrice);
	const qty = num$4(p.closeTotalPos);
	const net = num$4(p.netProfit);
	const opened = num$4(p.createdTime ?? p.ctime);
	const closed = num$4(p.updatedTime ?? p.utime);
	if (!entry || !exit || entry <= 0 || exit <= 0 || !qty || qty <= 0 || net === null || !closed) return null;
	const market = product === "COIN-FUTURES" ? "inverse" : "linear";
	const side = (p.posSide ?? p.holdSide) === "short" ? "short" : "long";
	const toUsd = (v) => market === "inverse" ? v * exit : v;
	const fee = Math.abs(num$4(p.openFeeTotal ?? p.openFee) ?? 0) + Math.abs(num$4(p.closeFeeTotal ?? p.closeFee) ?? 0);
	const at = opened ?? closed;
	return {
		exchange: "bitget",
		market_type: market,
		symbol: plainSymbol(p.symbol),
		side,
		entry_at: new Date(at).toISOString(),
		exit_at: new Date(closed).toISOString(),
		entry_price: entry,
		exit_price: exit,
		size_usd: round(qty * entry, 8),
		leverage: clampLeverage(num$4(p.leverage)),
		fee: round(toUsd(fee), 8),
		funding: round(toUsd(num$4(p.totalFunding) ?? 0), 8),
		pnl: round(toUsd(net), 8),
		pnl_manual: false,
		external_id: `bg:${p.symbol}:${side}:${at}`
	};
}
/**
* Ключ: «только чтение».
*  - единый аккаунт (UTA): /api/v3/account/info → permType = read-only;
*  - классический: /api/v2/spot/account/info → authorities (права ключа, например ["readonly"] или ["trade", "readonly"]):
*    любое право на торговлю / перевод / вывод — отказ, как у остальных бирж (дыра №1 из плана портфеля, 16.11.2026).
*    Если Bitget не прислал список прав вовсе — ключ принимаем, проверив, что он рабочий: сайт всё равно ходит к Bitget
*    только по адресам для чтения (список в exchange-proxy).
*/
const WRITE_RIGHT = /trade|transfer|withdraw|write|order/i;
async function checkBitgetKey(call) {
	const r = await call("/api/v3/account/info", {});
	if (r?.code === "00000") return {
		readOnly: r.data?.permType === "read-only",
		uid: uidOf(r.data?.userId ?? r.data?.uid)
	};
	const err = bitgetError(r);
	if (err.kind !== "EXCHANGE") throw err;
	const info = await call("/api/v2/spot/account/info", {});
	if (info?.code === "00000" && Array.isArray(info.data?.authorities)) {
		const rights = info.data.authorities.map(String);
		return {
			readOnly: rights.length > 0 && !rights.some((a) => WRITE_RIGHT.test(a)),
			uid: uidOf(info.data.userId)
		};
	}
	await bitgetGet(call, "/api/v2/mix/position/history-position", {
		productType: "USDT-FUTURES",
		limit: 1
	});
	return { readOnly: true };
}
const PAGE = 100;
const WINDOW = 30 * DAY$1;
async function isUta(call) {
	const r = await call("/api/v3/account/settings", {});
	if (r?.code === "00000") return true;
	const err = bitgetError(r);
	if (err.kind !== "EXCHANGE") throw err;
	return false;
}
async function fetchBitgetTrades(call, from, to) {
	const uta = await isUta(call);
	const out = [];
	for (const product of PRODUCTS) for (const [s, e] of windows(from, to, WINDOW)) {
		let cursor = "";
		for (let page = 0; page < 100; page++) {
			const base = {
				startTime: s,
				endTime: e,
				limit: PAGE
			};
			const data = uta ? await bitgetGet(call, "/api/v3/position/history-position", {
				...base,
				category: product,
				...cursor ? { cursor } : {}
			}) : await bitgetGet(call, "/api/v2/mix/position/history-position", {
				...base,
				productType: product,
				...cursor ? { idLessThan: cursor } : {}
			});
			const list = data?.list ?? [];
			for (const p of list) {
				const t = bitgetPositionToTrade(p, product);
				if (t) out.push(t);
			}
			const next = (uta ? data.cursor : data.endId) ?? "";
			if (list.length < PAGE || !next || next === cursor) break;
			cursor = next;
		}
	}
	return out;
}
const bitgetModule = {
	historyDays: 90,
	overlapMs: 2 * DAY$1,
	check: checkBitgetKey,
	fetch: async (call, from, to) => ({
		trades: await fetchBitgetTrades(call, from, to),
		cursor: to
	})
};

// src/lib/portfolio/wallets.ts
const EVM_CHAINS = [
	{
		id: "ethereum",
		rpc: "https://ethereum-rpc.publicnode.com",
		native: "ETH"
	},
	{
		id: "arbitrum-one",
		rpc: "https://arbitrum-one-rpc.publicnode.com",
		native: "ETH"
	},
	{
		id: "base",
		rpc: "https://base-rpc.publicnode.com",
		native: "ETH"
	},
	{
		id: "optimistic-ethereum",
		rpc: "https://optimism-rpc.publicnode.com",
		native: "ETH"
	},
	{
		id: "binance-smart-chain",
		rpc: "https://bsc-rpc.publicnode.com",
		native: "BNB"
	},
	{
		id: "polygon-pos",
		rpc: "https://polygon-bor-rpc.publicnode.com",
		native: "POL"
	}
];
const SOLANA_RPC = "https://solana-rpc.publicnode.com";
const TOKEN_PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
/** Запросов в одной пачке JSON-RPC (публичные узлы режут большие пачки) */
const BATCH = 40;
const isEvmAddress = (a) => /^0x[0-9a-f]{40}$/.test(a);
const isSolanaAddress = (a) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a);
/**
* Пачка JSON-RPC → ответы по порядку. Ошибка сети / узла — исключение; ошибка одного запроса — тоже,
* а с soft = true — null на его месте (контракт монеты отказал — не повод терять весь кошелёк).
*/
async function rpcBatch(url, reqs, fetchFn = fetch, soft = false) {
	const out = [];
	for (let i = 0; i < reqs.length; i += BATCH) {
		const part = reqs.slice(i, i + BATCH);
		const res = await fetchFn(url, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(part.map((r, k) => ({
				jsonrpc: "2.0",
				id: k,
				method: r.method,
				params: r.params
			})))
		});
		if (!res.ok) throw new Error(`RPC_HTTP_${res.status} network`);
		const body = await res.json();
		const byId = new Map((Array.isArray(body) ? body : [body]).map((x) => [x.id, x]));
		for (let k = 0; k < part.length; k++) {
			const r = byId.get(k);
			if (r && !r.error) out.push(r.result);
			else if (soft && r && /revert/i.test(String(r.error?.message ?? ""))) out.push(null);
			else throw new Error(`RPC_ERROR ${r?.error?.message ?? "no answer"} network`);
		}
	}
	return out;
}
const hexToBig = (v) => typeof v === "string" && /^0x[0-9a-f]*$/i.test(v) && v.length > 2 ? BigInt(v.slice(0, 66)) : 0n;
/** Целое число в мельчайших единицах → обычное (10^decimals) */
function units(raw, decimals) {
	if (raw <= 0n) return 0;
	const d = BigInt(10) ** BigInt(Math.min(Math.max(decimals, 0), 36));
	return Number(raw / d) + Number(raw % d) / Number(d);
}
const pad = (addr) => addr.slice(2).padStart(64, "0");
/** Монеты одной сети: адрес контракта → символ (у одного контракта — монета с большей капитализацией, она в списке раньше) */
function tokensOn(chain, coins) {
	const out = /* @__PURE__ */ new Map();
	for (const c of coins) {
		const addr = c.platforms?.[chain];
		if (addr && !out.has(addr)) out.set(addr, c.symbol);
	}
	return out;
}
/** Одна сеть EVM: родная монета + токены из нашего списка */
async function evmChainBalances(chain, address, coins, fetchFn = fetch) {
	const tokens = [...tokensOn(chain.id, coins)];
	const first = await rpcBatch(chain.rpc, [{
		method: "eth_getBalance",
		params: [address, "latest"]
	}, ...tokens.map(([contract]) => ({
		method: "eth_call",
		params: [{
			to: contract,
			data: `0x70a08231${pad(address)}`
		}, "latest"]
	}))], fetchFn, true);
	if (first[0] === null) throw new Error(`RPC_ERROR ${chain.id} balance network`);
	const out = [];
	const native = units(hexToBig(first[0]), 18);
	if (native > 0) out.push({
		account: "wallet",
		symbol: chain.native,
		amount: native
	});
	const held = tokens.map(([contract, symbol], i) => ({
		contract,
		symbol,
		raw: hexToBig(first[i + 1])
	})).filter((x) => x.raw > 0n);
	if (!held.length) return out;
	const decs = await rpcBatch(chain.rpc, held.map((x) => ({
		method: "eth_call",
		params: [{
			to: x.contract,
			data: "0x313ce567"
		}, "latest"]
	})), fetchFn, true);
	held.forEach((x, i) => {
		if (decs[i] === null) return;
		const d = Number(hexToBig(decs[i]));
		const amount = units(x.raw, d <= 36 ? d : 18);
		if (amount > 0) out.push({
			account: "wallet",
			symbol: x.symbol,
			amount
		});
	});
	return out;
}
/** Все сети EVM одним адресом (сети спрашиваем одновременно) */
async function evmBalances(address, coins, fetchFn = fetch) {
	const addr = address.toLowerCase();
	if (!isEvmAddress(addr)) throw new Error("BAD_WALLET");
	return (await Promise.all(EVM_CHAINS.map((c) => evmChainBalances(c, addr, coins, fetchFn)))).flat();
}
/** Solana: SOL + токены из нашего списка (по адресу mint) */
async function solanaBalances(address, coins, fetchFn = fetch) {
	if (!isSolanaAddress(address)) throw new Error("BAD_WALLET");
	const [bal, ...programs] = await rpcBatch(SOLANA_RPC, [{
		method: "getBalance",
		params: [address]
	}, ...TOKEN_PROGRAMS.map((programId) => ({
		method: "getTokenAccountsByOwner",
		params: [
			address,
			{ programId },
			{ encoding: "jsonParsed" }
		]
	}))], fetchFn);
	const out = [];
	const lamports = Number(bal?.value ?? 0);
	if (Number.isFinite(lamports) && lamports > 0) out.push({
		account: "wallet",
		symbol: "SOL",
		amount: lamports / 1e9
	});
	const mints = tokensOn("solana", coins);
	for (const p of programs) for (const a of p?.value ?? []) {
		const info = a.account?.data?.parsed?.info;
		const symbol = typeof info?.mint === "string" ? mints.get(info.mint) : void 0;
		const amount = units(typeof info?.tokenAmount?.amount === "string" && /^\d{1,40}$/.test(info.tokenAmount.amount) ? BigInt(info.tokenAmount.amount) : 0n, Number(info?.tokenAmount?.decimals ?? 0));
		if (symbol && amount > 0) out.push({
			account: "wallet",
			symbol,
			amount
		});
	}
	return out;
}

// src/lib/calc/portfolio.ts
/**
* Портфель (0019): балансы × цены → строки таблицы, итоги, доли, лучший / худший за 24 ч, ряды графика.
* Цена монеты — по символу; при совпадении символов берём монету с большей капитализацией (меньший rank):
* мусорные токены с тем же тикером не «раздувают» портфель (дыра №7 из плана).
* Монеты без цены показываются, но в сумму не входят. Стейблкоины без указанной цены входа считаются по 1 $.
*/
/** Стейблкоины: цена входа по умолчанию — 1 $ */
/** Стейблкоины (тот же список — STABLE_SYMBOLS в prices-worker/platforms.ts: держат привязку ±0,5 % — цена ровно 1 $) */
const STABLES = /* @__PURE__ */ new Set([
	"USDT",
	"USDC",
	"DAI",
	"FDUSD",
	"TUSD",
	"USDE",
	"PYUSD",
	"USDD",
	"BUSD",
	"USD1",
	"RLUSD"
]);
/** Тикер биржи → монета портфеля (TON → GRAM): балансы записаны под нашим именем, а история — под тикером биржи */
const coinOf = (asset) => ASSET_ALIAS[asset] ?? asset;
/** Комиссия, взятая самой монетой */
const feeIn = (f, asset) => f.fee_asset !== null && coinOf(f.fee_asset) === asset ? f.fee : 0;
/** Сколько монет пришло с покупкой / ушло с продажей — с учётом комиссии, взятой самой монетой */
const coinsMoved = (f, asset) => f.side === "buy" ? Math.max(0, f.qty - feeIn(f, asset)) : f.qty + feeIn(f, asset);
/**
* Монеты, ушедшие без продажи за доллары (вывод, обмен на монету, стейкинг): сколько их снять после каждой сделки списка (по времени).
* Узнаём по остатку: по истории больше, чем есть (held). Снимаем как можно раньше, но только те, что потом не продавались.
*/
function goneAfter(fills, asset, held) {
	let q = 0;
	const free = fills.map((f) => q = f.side === "buy" ? q + coinsMoved(f, asset) : Math.max(0, q - coinsMoved(f, asset)));
	for (let i = free.length - 2; i >= 0; i--) free[i] = Math.min(free[i], free[i + 1]);
	const gone = held === null ? 0 : Math.max(0, q - held);
	let left = 0;
	return free.map((x) => {
		const out = Math.max(0, Math.min(gone, x) - left);
		left += out;
		return out;
	});
}

// src/lib/portfolio/balances.ts
/**
* Портфель: балансы подключённой биржи / кошелька → строки holdings (0019).
* Общий код для браузера (через exchange-proxy) и сервера (sync-worker, Pro Plus): запросы приходят снаружи (deps).
*
* Правила:
*  - ТОЛЬКО СПОТ (владелец 18.11.2026, как у Bybit «Обзор активов», Delta, CoinStats: портфель — монеты, фьючерсы отдельно):
*    спот, фандинг и Earn складываем; фьючерсные счета (Binance USDⓈ-M, Bitget mix, BingX swap) и перпы Hyperliquid не берём;
*    на ЕДИНОМ торговом счёте (Bybit UTA, OKX trading, Bitget UTA) спот и фьючерсы в одном кошельке — стейблкоины там
*    это маржа фьючерсов, их не считаем (spotOnlyUnified), монеты — по балансу без нереализованного PnL фьючерсов;
*  - не задваиваем: у Binance активы «LD…» в споте — это Simple Earn, их берём из Earn;
*  - основной счёт не ответил — ошибка (старые балансы остаются, график не «падает»); дополнительный (фандинг, Earn) не ответил —
*    просто без него;
*  - символы — заглавными, только буквы / цифры; нули и отрицательные (заём) отбрасываем.
*/
const n$1 = (v) => {
	const x = typeof v === "number" ? v : typeof v === "string" && v !== "" ? Number(v) : NaN;
	return Number.isFinite(x) ? x : 0;
};
const arr = (v) => Array.isArray(v) ? v : [];
/**
* Символ биржи → наш (BTC); мусор — null. Обёртки Hyperliquid (UBTC, UETH…) — это те же монеты; плюс тикеры бирж, которые у CoinGecko
* другие (TON → GRAM, PUMPFUN → PUMP — ASSET_ALIAS в lib/coin.ts): иначе у монеты на балансе нет цены и она выпадает из суммы портфеля
*/
function cleanSymbol(raw) {
	if (typeof raw !== "string") return null;
	const s = raw.trim().toUpperCase();
	const out = ASSET_ALIAS[s] ?? s;
	return /^[A-Z0-9._-]{1,24}$/.test(out) ? out : null;
}
/** Одинаковые (счёт, монета) — в одну строку; нули и заём — прочь */
function mergeBalances(list) {
	const map = /* @__PURE__ */ new Map();
	for (const b of list) {
		const symbol = cleanSymbol(b.symbol);
		if (!symbol) continue;
		const key = `${b.account}|${symbol}`;
		const prev = map.get(key);
		if (prev) {
			prev.amount += b.amount;
			if (b.value_usd != null) prev.value_usd = (prev.value_usd ?? 0) + b.value_usd;
		} else map.set(key, {
			...b,
			symbol
		});
	}
	return [...map.values()].filter((b) => b.amount > 1e-12 || (b.value_usd ?? 0) > 0);
}
/**
* Единый торговый счёт (спот + фьючерсы в одном кошельке): стейблкоины на нём — маржа фьючерсов, в спотовый портфель не идут.
* Монеты (купленные на споте) остаются. Стейблкоины на фандинге и в Earn считаются — это отдельные счета
*/
function spotOnlyUnified(list) {
	return list.filter((b) => !STABLES.has(cleanSymbol(b.symbol) ?? ""));
}
/**
* Ошибка временная (сеть, биржа «лежит», частота запросов, неизвестная) — тогда НЕ притворяемся, что счёт пустой:
* иначе на час из портфеля выпадут деньги фандинга / Earn и на графике будет ложный провал (аудит 19.11.2026).
* Постоянная — биржа ответила отказом по этому счёту (нет прав ключа, продукт недоступен): счёта просто нет.
*/
function isTransient(e) {
	if (e instanceof BybitError) return e.code === 10006 || e.code === 10018 || e.code === 10016 || e.code === 1e4;
	if (e instanceof ExchangeError) return e.kind === "RATE_LIMIT" || e.kind === "EXCHANGE_DOWN";
	return true;
}
/**
* Дополнительный счёт (фандинг, Earn): отказ биржи — пусто; временная ошибка — ошибка всего обновления,
* старые балансы остаются (как при сбое основного счёта)
*/
async function optional(fn) {
	try {
		return await fn();
	} catch (e) {
		if (isTransient(e)) throw e;
		return [];
	}
}
async function bybitResult(call, path, params) {
	const r = await call(path, params);
	if (!r || r.retCode !== 0) throw new BybitError(r?.retCode ?? -1, r?.retMsg ?? "no response");
	return r.result;
}
async function bybitBalances(call) {
	const c = call;
	const unified = await bybitResult(c, "/v5/account/wallet-balance", { accountType: "UNIFIED" });
	const out = spotOnlyUnified(arr(unified.list?.[0]?.coin).map((x) => ({
		account: "spot",
		symbol: String(x.coin),
		amount: n$1(x.walletBalance ?? x.equity)
	})));
	out.push(...await optional(async () => {
		const fund = await bybitResult(c, "/v5/asset/transfer/query-account-coins-balance", { accountType: "FUND" });
		return arr(fund.balance).map((x) => ({
			account: "fund",
			symbol: String(x.coin),
			amount: n$1(x.walletBalance)
		}));
	}));
	for (const category of ["FlexibleSaving", "OnChain"]) out.push(...await optional(async () => {
		const earn = await bybitResult(c, "/v5/earn/position", { category });
		return arr(earn.list).map((x) => ({
			account: "earn",
			symbol: String(x.coin),
			amount: n$1(x.amount)
		}));
	}));
	return mergeBalances(out);
}
async function binanceBalances(call) {
	const spot = await binanceGet(call, "/api/v3/account", { omitZeroBalances: "true" });
	const out = arr(spot.balances).filter((x) => !/^LD[A-Z0-9]{2,}$/.test(String(x.asset))).map((x) => ({
		account: "spot",
		symbol: String(x.asset),
		amount: n$1(x.free) + n$1(x.locked)
	}));
	out.push(...await optional(async () => arr(await binanceGet(call, "/sapi/v1/asset/get-funding-asset", {})).map((x) => ({
		account: "fund",
		symbol: String(x.asset),
		amount: n$1(x.free) + n$1(x.locked) + n$1(x.freeze) + n$1(x.withdrawing)
	}))), ...await optional(async () => arr((await binanceGet(call, "/sapi/v1/simple-earn/flexible/position", { size: 100 })).rows).map((x) => ({
		account: "earn",
		symbol: String(x.asset),
		amount: n$1(x.totalAmount)
	}))), ...await optional(async () => arr((await binanceGet(call, "/sapi/v1/simple-earn/locked/position", { size: 100 })).rows).map((x) => ({
		account: "earn",
		symbol: String(x.asset),
		amount: n$1(x.amount)
	}))));
	return mergeBalances(out);
}
async function okxBalances(call) {
	const trading = await okxGet(call, "/api/v5/account/balance", {});
	let spotMode = false;
	try {
		spotMode = String((await okxGet(call, "/api/v5/account/config", {}))[0]?.acctLv) === "1";
	} catch (e) {
		if (isTransient(e)) throw e;
	}
	const coins = arr(trading[0]?.details).map((x) => ({
		account: "spot",
		symbol: String(x.ccy),
		amount: n$1(x.cashBal ?? x.eq)
	}));
	const out = spotMode ? coins : spotOnlyUnified(coins);
	out.push(...await optional(async () => (await okxGet(call, "/api/v5/asset/balances", {})).map((x) => ({
		account: "fund",
		symbol: String(x.ccy),
		amount: n$1(x.bal)
	}))), ...await optional(async () => (await okxGet(call, "/api/v5/finance/savings/balance", {})).map((x) => ({
		account: "earn",
		symbol: String(x.ccy),
		amount: n$1(x.amt)
	}))));
	return mergeBalances(out);
}
async function bitgetBalances(call) {
	const uta = await call("/api/v3/account/assets", {});
	if (uta?.code === "00000") return mergeBalances(spotOnlyUnified(arr(uta.data?.assets).map((x) => ({
		account: "spot",
		symbol: String(x.coin),
		amount: n$1(x.balance ?? x.equity)
	}))));
	const spot = await bitgetGet(call, "/api/v2/spot/account/assets", {});
	return mergeBalances(arr(spot).map((x) => ({
		account: "spot",
		symbol: String(x.coin),
		amount: n$1(x.available) + n$1(x.frozen) + n$1(x.locked)
	})));
}
async function bingxBalances(call) {
	const spot = await bingxGet(call, "/openApi/spot/v1/account/balance", {});
	return mergeBalances(arr(spot.balances).map((x) => ({
		account: "spot",
		symbol: String(x.asset),
		amount: n$1(x.free) + n$1(x.locked)
	})));
}
async function hyperliquidBalances(address, fetchFn = fetch) {
	const post = async (type) => {
		const res = await fetchFn(HL_API, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				type,
				user: address
			})
		});
		if (!res.ok) throw new Error(`HL_HTTP_${res.status} network`);
		return await res.json();
	};
	const spot = await post("spotClearinghouseState");
	return mergeBalances(arr(spot.balances).map((x) => ({
		account: "spot",
		symbol: String(x.coin),
		amount: n$1(x.total)
	})));
}
/** Открытые позиции по текущей цене исхода — одной строкой «POLYMARKET» со стоимостью в $ */
async function polymarketBalances(get, address) {
	let total = 0;
	let cursor = "";
	for (let page = 0; page < 20; page++) {
		const res = await get("/v2/positions", {
			user: address,
			status: "OPEN",
			limit: 100,
			...cursor ? { cursor } : {}
		});
		const r = res ?? {};
		const items = Array.isArray(res) ? res : arr(r.data ?? r.positions);
		for (const p of items) {
			const value = n$1(p.current_value ?? p.currentValue);
			total += value > 0 ? value : n$1(p.total_size ?? p.size) * n$1(p.cur_price ?? p.curPrice);
		}
		const pag = r.pagination ?? {};
		const next = typeof pag.next_cursor === "string" ? pag.next_cursor : "";
		if (!next || !items.length) break;
		cursor = next;
	}
	return total > 0 ? [{
		account: "prediction",
		symbol: "POLYMARKET",
		amount: total,
		value_usd: Math.round(total * 100) / 100
	}] : [];
}
/** Балансы одного подключения */
async function fetchBalances(conn, deps) {
	switch (conn.exchange) {
		case "bybit": return bybitBalances(deps.cexCall);
		case "binance": return binanceBalances(deps.cexCall);
		case "okx": return okxBalances(deps.cexCall);
		case "bitget": return bitgetBalances(deps.cexCall);
		case "bingx": return bingxBalances(deps.cexCall);
		case "hyperliquid": return hyperliquidBalances(conn.api_key, deps.fetchFn);
		case "polymarket": return polymarketBalances(deps.polymarketGet ?? pmDirectGet(deps.fetchFn), conn.api_key);
		case "evm": return mergeBalances(await evmBalances(conn.api_key, deps.coins ?? [], deps.fetchFn));
		case "solana": return mergeBalances(await solanaBalances(conn.api_key, deps.coins ?? [], deps.fetchFn));
		default: return [];
	}
}

// src/lib/portfolio/fills.ts
/**
* Портфель, этап 2 (0020): история спотовых покупок / продаж с бирж → исполнения spot_fills.
* Из них считается средняя цена входа и зафиксированная прибыль (lib/calc/portfolio.ts → costBasis).
* Общий код для браузера (через exchange-proxy) и сервера (sync-worker): запросы приходят снаружи (CexCall), только чтение.
*
*  - Bybit: /v5/execution/list?category=spot — окна по 7 дней, первый раз за 2 года; плюс «Конвертация» (владелец 19.11.2026: тоже спот) —
*    /v5/asset/exchange/query-convert-history (новая, с 10.09.2025 и с сайта) и /v5/asset/exchange/order-record (старый «Обмен монет»):
*    USDT → монета = покупка по курсу обмена, монета → USDT = продажа; монета ↔ монета и стейбл ↔ стейбл — без долларовой цены, мимо;
*  - Binance: /api/v3/myTrades — по парам монет (к USDT / USDC / FDUSD), с первой сделки по номерам. Монеты — те, что на балансе, и те,
*    что по нашей истории ещё не проданы (opts.known): иначе монету продали целиком — на балансе её нет, и последняя продажа не загружалась
*    (аудит 22.12.2026: средняя цена и «зафиксировано» врали). Монеты, купленной и проданной целиком до подключения, не увидим — списка у Binance нет;
*  - OKX: /api/v5/trade/fills-history?instType=SPOT — последние 3 месяца (больше OKX не хранит);
*  - Bitget: единый аккаунт — /api/v3/trade/fills?category=SPOT (окна по 30 дней), классический — /api/v2/spot/trade/fills; 90 дней;
*  - BingX: /openApi/spot/v1/trade/myTrades — по парам тех же монет, только последние 7 дней (дальше копится с каждой загрузкой);
*  - Hyperliquid: userFillsByTime по адресу (спот — монеты «@N» и «PURR/USDC», названия из spotMeta), последние 10 000 исполнений.
* Повторы безопасны: в базе unique (подключение, external_id), поэтому следующая загрузка берёт с запасом в сутки.
*/
/** Валюты котировки, по которым узнаём пару BTCUSDT → BTC / USDT (длинные — первыми) */
const QUOTES = [
	"FDUSD",
	"USDT",
	"USDC",
	"USDE",
	"TUSD",
	"BUSD",
	"USD1",
	"DAI",
	"EUR",
	"TRY",
	"BTC",
	"ETH",
	"BNB",
	"USD"
];
/** Котировки, которые считаем равными доллару — только по ним считается цена входа */
const USD_QUOTES = /* @__PURE__ */ new Set([
	"USDT",
	"USDC",
	"FDUSD",
	"USDE",
	"TUSD",
	"BUSD",
	"USD1",
	"DAI",
	"USD"
]);
const n = (v) => {
	const x = typeof v === "number" ? v : typeof v === "string" && v !== "" ? Number(v) : NaN;
	return Number.isFinite(x) ? x : 0;
};
const clean = (s) => typeof s === "string" ? s.trim().toUpperCase() : "";
const okSym = (s) => /^[A-Z0-9._-]{1,24}$/.test(s);
/** BTCUSDT / BTC-USDT / BTC_USDT → { asset: BTC, quote: USDT } */
function splitPair(symbol) {
	const s = clean(symbol);
	const parts = s.split(/[-_/]/);
	if (parts.length === 2 && okSym(parts[0]) && okSym(parts[1])) return {
		asset: parts[0],
		quote: parts[1]
	};
	for (const q of QUOTES) if (s.endsWith(q) && s.length > q.length && okSym(s.slice(0, -q.length))) return {
		asset: s.slice(0, -q.length),
		quote: q
	};
	return null;
}
function fill(id, pair, side, qty, price, fee, feeAsset, ts) {
	const q = n(qty);
	const p = n(price);
	const t = n(ts);
	const sd = String(side).toLowerCase();
	if (!pair || q <= 0 || p <= 0 || t <= 0 || sd !== "buy" && sd !== "sell") return null;
	const fa = clean(feeAsset);
	return {
		external_id: id.slice(0, 120),
		asset: pair.asset,
		quote: pair.quote,
		side: sd,
		qty: q,
		price: p,
		fee: Math.abs(n(fee)),
		fee_asset: okSym(fa) ? fa : null,
		at: new Date(t < 0xe8d4a51000 ? t * 1e3 : t).toISOString()
	};
}
const only = (xs) => xs.filter((x) => x !== null);
const BYBIT_SPOT_DAYS = 730;
async function bybitSpotFills(call, from, to) {
	const c = call;
	const out = [];
	await inBatches(windows(from, to, 7 * DAY$1), 4, async ([start, end]) => {
		let cursor = "";
		for (let page = 0; page < 50; page++) {
			const r = await c("/v5/execution/list", {
				category: "spot",
				startTime: start,
				endTime: end,
				limit: 100,
				...cursor ? { cursor } : {}
			});
			if (!r || r.retCode !== 0) throw new BybitError(r?.retCode ?? -1, r?.retMsg ?? "no response");
			const res = r.result;
			for (const x of res.list ?? []) {
				const pair = splitPair(String(x.symbol));
				const buy = String(x.side) === "Buy";
				out.push(...only([fill(`bb:${x.execId}`, pair, buy ? "buy" : "sell", x.execQty, x.execPrice, x.execFee, x.feeCurrency || (buy ? pair?.asset : pair?.quote), x.execTime)]));
			}
			cursor = res.nextPageCursor ?? "";
			if (!cursor || !(res.list ?? []).length) break;
		}
	});
	return out;
}
/**
* Обмен «из → в» как исполнение: из доллара в монету — покупка (цена = сколько отдал / сколько получил),
* из монеты в доллар — продажа; иначе — null (нет долларовой цены). Комиссия у конвертации уже внутри курса
*/
function convertFill(id, fromCoin, fromAmount, toCoin, toAmount, ts) {
	const from = cleanSymbol(fromCoin);
	const to = cleanSymbol(toCoin);
	const fa = n(fromAmount);
	const ta = n(toAmount);
	if (!from || !to || fa <= 0 || ta <= 0) return null;
	if (USD_QUOTES.has(from) && !USD_QUOTES.has(to)) return fill(id, {
		asset: to,
		quote: from
	}, "buy", ta, fa / ta, 0, null, ts);
	if (USD_QUOTES.has(to) && !USD_QUOTES.has(from)) return fill(id, {
		asset: from,
		quote: to
	}, "sell", fa, ta / fa, 0, null, ts);
	return null;
}
/** Конвертации Bybit (обе истории). Нет прав / не поддерживается — пусто; временный сбой — наверх (повторим в следующий раз) */
async function bybitConvertFills(call) {
	const c = call;
	const out = [];
	const safe = async (fn) => {
		try {
			await fn();
		} catch (e) {
			if (isTransient(e)) throw e;
		}
	};
	const get = async (path, params) => {
		const r = await c(path, params);
		if (!r || r.retCode !== 0) throw new BybitError(r?.retCode ?? -1, r?.retMsg ?? "no response");
		return r.result;
	};
	await safe(async () => {
		for (let index = 1; index <= 50; index++) {
			const list = (await get("/v5/asset/exchange/query-convert-history", {
				index,
				limit: 100
			})).list ?? [];
			for (const x of list) {
				if (x.exchangeStatus !== void 0 && String(x.exchangeStatus).toLowerCase() !== "success") continue;
				out.push(...only([convertFill(`bb:cv:${x.exchangeTxId}`, x.fromCoin, x.fromAmount, x.toCoin, x.toAmount, x.createdAt)]));
			}
			if (list.length < 100) break;
		}
	});
	await safe(async () => {
		let cursor = "";
		for (let page = 0; page < 50; page++) {
			const res = await get("/v5/asset/exchange/order-record", {
				limit: 50,
				...cursor ? { cursor } : {}
			});
			const list = res.orderBody ?? [];
			for (const x of list) out.push(...only([convertFill(`bb:cv:${x.exchangeTxId}`, x.fromCoin, x.fromAmount, x.toCoin, x.toAmount, x.createdTime)]));
			cursor = String(res.nextPageCursor ?? "");
			if (!cursor || !list.length) break;
		}
	});
	const seen = /* @__PURE__ */ new Set();
	return out.filter((f) => {
		const keys = [f.external_id, `${f.asset}|${f.side}|${f.qty.toPrecision(10)}|${f.at.slice(0, 16)}`];
		if (keys.some((k) => seen.has(k))) return false;
		keys.forEach((k) => seen.add(k));
		return true;
	});
}
const BINANCE_QUOTES = [
	"USDT",
	"USDC",
	"FDUSD"
];
/**
* assets — тикеры монет (у Binance история сделок — только по конкретной паре, поэтому собираем пары к USDT / USDC / FDUSD).
* from = null — вся история (по номерам сделок с нуля); иначе — последние 1000 сделок пары, а если и они все новее from —
* всё равно вся история (у Binance «с такого-то времени» ограничено сутками).
* isNew — монета, истории которой ещё нет: берём всю, даже если остальные — с прошлого раза.
*/
async function binanceSpotFills(call, assets, from, isNew = () => false) {
	const out = [];
	const symbols = [...new Set(assets.map(clean))].filter((a) => okSym(a) && !USD_QUOTES.has(a)).flatMap((a) => BINANCE_QUOTES.map((q) => ({
		symbol: a + q,
		pair: {
			asset: a,
			quote: q
		}
	})));
	const get = async (symbol, extra) => {
		try {
			const rows = await binanceGet(call, "/api/v3/myTrades", {
				symbol,
				limit: 1e3,
				...extra
			});
			return Array.isArray(rows) ? rows : [];
		} catch (e) {
			if (e instanceof ExchangeError && e.kind === "EXCHANGE") return null;
			throw e;
		}
	};
	const add = (symbol, pair, rows) => {
		for (const x of rows) out.push(...only([fill(`bn:${symbol}:${x.id}`, pair, x.isBuyer ? "buy" : "sell", x.qty, x.price, x.commission, x.commissionAsset, x.time)]));
	};
	await inBatches(symbols, 3, async ({ symbol, pair }) => {
		if (from !== null && !isNew(pair.asset)) {
			const latest = await get(symbol, {});
			if (latest === null) return;
			if (latest.length < 1e3 || Math.min(...latest.map((x) => n(x.time))) <= from) {
				add(symbol, pair, latest.filter((x) => n(x.time) >= from));
				return;
			}
		}
		let fromId = 0;
		for (let page = 0; page < 100; page++) {
			const rows = await get(symbol, { fromId });
			if (!rows || !rows.length) return;
			add(symbol, pair, rows);
			if (rows.length < 1e3) return;
			fromId = Math.max(...rows.map((x) => n(x.id))) + 1;
		}
	});
	return out;
}
async function okxSpotFills(call, from) {
	const out = [];
	let after = "";
	for (let page = 0; page < 200; page++) {
		const rows = await okxGet(call, "/api/v5/trade/fills-history", {
			instType: "SPOT",
			limit: 100,
			...after ? { after } : {}
		});
		if (!rows.length) break;
		for (const x of rows) out.push(...only([fill(`ok:${x.tradeId}:${x.billId}`, splitPair(String(x.instId)), x.side, x.fillSz, x.fillPx, x.fee, x.feeCcy, x.ts)]));
		const oldest = Math.min(...rows.map((x) => n(x.ts)));
		after = String(rows[rows.length - 1].billId ?? "");
		if (rows.length < 100 || oldest < from || !after) break;
	}
	return out.filter((f) => Date.parse(f.at) >= from);
}
const BITGET_DAYS = 90;
/** Комиссия Bitget: у классического — объект {feeCoin, totalFee}, у единого — массив [{feeCoin, fee}] (знак — минус) */
function bitgetFee(d) {
	if (Array.isArray(d)) {
		const x = d.find((f) => n(f.fee) !== 0) ?? d[0];
		return {
			fee: n(x?.fee),
			coin: x?.feeCoin
		};
	}
	const o = d ?? {};
	return {
		fee: n(o.totalFee),
		coin: o.feeCoin
	};
}
async function bitgetSpotFills(call, from, to) {
	const out = [];
	const add = (x, id, price, qty, ts) => {
		const f = bitgetFee(x.feeDetail);
		out.push(...only([fill(`bg:${id}`, splitPair(String(x.symbol)), x.side, qty, price, f.fee, f.coin, ts)]));
	};
	if ((await call("/api/v3/trade/fills", {
		category: "SPOT",
		startTime: Math.max(from, to - 30 * 864e5),
		endTime: to,
		limit: 100
	}))?.code === "00000") {
		for (const [start, end] of windows(from, to, 30 * DAY$1)) {
			let cursor = "";
			for (let page = 0; page < 100; page++) {
				const d = await bitgetGet(call, "/api/v3/trade/fills", {
					category: "SPOT",
					startTime: start,
					endTime: end,
					limit: 100,
					...cursor ? { cursor } : {}
				});
				const list = d?.list ?? [];
				for (const x of list) add(x, x.execId, x.execPrice, x.execQty, x.createdTime);
				if (list.length < 100 || !d.cursor || d.cursor === cursor) break;
				cursor = String(d.cursor);
			}
		}
		return out;
	}
	let idLessThan = "";
	for (let page = 0; page < 200; page++) {
		const rows = await bitgetGet(call, "/api/v2/spot/trade/fills", {
			startTime: from,
			endTime: to,
			limit: 100,
			...idLessThan ? { idLessThan } : {}
		});
		const list = Array.isArray(rows) ? rows : [];
		for (const x of list) add(x, x.tradeId, x.priceAvg, x.size, x.cTime);
		if (list.length < 100) break;
		const last = String(list[list.length - 1].tradeId ?? "");
		if (!last || last === idLessThan) break;
		idLessThan = last;
	}
	return out;
}
const BINGX_DAYS = 7;
const BINGX_QUOTES = ["USDT", "USDC"];
/** История BingX — только по паре (BTC-USDT) и только за 7 дней; isNew — истории монеты ещё нет: берём все 7 дней */
async function bingxSpotFills(call, assets, from, to, isNew = () => false) {
	const out = [];
	const symbols = [...new Set(assets.map(clean))].filter((a) => okSym(a) && !USD_QUOTES.has(a)).flatMap((a) => BINGX_QUOTES.map((q) => ({
		asset: a,
		quote: q
	})));
	await inBatches(symbols, 3, async (pair) => {
		const symbol = `${pair.asset}-${pair.quote}`;
		let start = isNew(pair.asset) ? Math.min(from, to - BINGX_DAYS * DAY$1) : from;
		for (let page = 0; page < 20; page++) {
			let rows;
			try {
				const d = await bingxGet(call, "/openApi/spot/v1/trade/myTrades", {
					symbol,
					startTime: start,
					endTime: to,
					limit: 1e3
				});
				rows = Array.isArray(d?.fills) ? d.fills : [];
			} catch (e) {
				if (e instanceof ExchangeError && e.kind === "EXCHANGE") return;
				throw e;
			}
			for (const x of rows) out.push(...only([fill(`bx:${symbol}:${x.id}`, pair, x.isBuyer ? "buy" : "sell", x.qty, x.price, x.commission, x.commissionAsset, x.time)]));
			if (rows.length < 1e3) return;
			const next = Math.max(...rows.map((x) => n(x.time)));
			if (next <= start) return;
			start = next;
		}
	});
	return out;
}
/** «@107» / «PURR/USDC» → монета и котировка по spotMeta (обёртки UBTC, UETH → BTC, ETH — как в балансах) */
function hlSpotPairs(meta) {
	const tokens = new Map((meta.tokens ?? []).map((t) => [t.index, t.name ?? ""]));
	const out = /* @__PURE__ */ new Map();
	for (const u of meta.universe ?? []) {
		const [b, q] = u.tokens ?? [];
		const asset = cleanSymbol(tokens.get(b));
		const quote = cleanSymbol(tokens.get(q));
		if (!asset || !quote) continue;
		const pair = {
			asset,
			quote
		};
		if (u.name) out.set(u.name, pair);
		if (u.index !== void 0) out.set(`@${u.index}`, pair);
	}
	return out;
}
async function hyperliquidSpotFills(address, from, fetchFn = fetch) {
	const res = await fetchFn(HL_API, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ type: "spotMeta" })
	});
	if (!res.ok) throw new Error(`HL_HTTP_${res.status} network`);
	const pairs = hlSpotPairs(await res.json());
	const fills = await fetchHlFills(address, from, fetchFn);
	return only(fills.filter((f) => f.coin.startsWith("@") || f.coin.includes("/")).map((f) => fill(`hl:${f.tid}`, pairs.get(f.coin) ?? null, f.side === "B" ? "buy" : "sell", f.sz, f.px, f.fee, cleanSymbol(f.feeToken ?? "USDC"), f.time)));
}
/** История — только по конкретной паре: нужно знать, какие монеты спрашивать (KnownAsset) */
const HISTORY_BY_PAIR = /* @__PURE__ */ new Set(["binance", "bingx"]);
/**
* Новые исполнения подключения с прошлого раза (cursor — ISO или null: первый раз — вся доступная история).
* Возвращает исполнения и новый курсор (сейчас) или null, если биржа историю спота не отдаёт.
* call — запросы к бирже с ключом (exchange-proxy / sync-worker); Hyperliquid — по адресу (api_key), напрямую через fetchFn.
* assets — монеты на балансе, known — тикеры, по которым история уже записана (spot_assets, 0046; только для HISTORY_BY_PAIR,
* функции в базе нет — undefined, как раньше).
*/
async function fetchSpotFills(conn, call, opts) {
	const now = opts.now ?? Date.now();
	const since = opts.cursor ? Date.parse(opts.cursor) - DAY$1 : null;
	const back = (days) => Math.max(since ?? 0, now - days * DAY$1);
	const tickers = () => [.../* @__PURE__ */ new Set([...opts.assets.flatMap(exchangeTickers), ...(opts.known ?? []).filter((k) => k.still_open).map((k) => k.asset)])];
	const isNew = (asset) => opts.known !== void 0 && !opts.known.some((k) => k.asset === asset);
	let fills;
	switch (conn.exchange) {
		case "bybit":
			fills = [...await bybitSpotFills(call, back(730), now), ...await bybitConvertFills(call)];
			break;
		case "binance":
			fills = await binanceSpotFills(call, tickers(), since, isNew);
			break;
		case "okx":
			fills = await okxSpotFills(call, back(90));
			break;
		case "bitget":
			fills = await bitgetSpotFills(call, back(BITGET_DAYS), now);
			break;
		case "bingx":
			fills = await bingxSpotFills(call, tickers(), back(BINGX_DAYS), now, isNew);
			break;
		case "hyperliquid":
			if (!conn.api_key) return null;
			fills = await hyperliquidSpotFills(conn.api_key, since ?? 0, opts.fetchFn);
			break;
		default: return null;
	}
	return {
		fills: [...new Map(fills.map((f) => [f.external_id, f])).values()],
		cursor: new Date(now).toISOString()
	};
}

// src/lib/candles.ts
/**
* Свечи для графика сделки (17.11.2026, «Повтор сделки на графике», план — п. 6).
*
* Откуда: публичные API бирж, без ключа, прямо из браузера (CORS у них открыт; адреса — в CSP vite.config.ts):
*  - сделка Bybit / Binance / OKX / Hyperliquid — свечи той же биржи;
*  - Bitget, BingX, MEXC, файл и ручные — сначала Binance, потом Bybit, потом OKX (цены крупных бирж почти совпадают;
*    под графиком честно написано, чьи свечи). BingX из Европы отвечает 403 — поэтому не берём.
*  - Polymarket (рынок prediction) и опционы (option) — графика нет.
* Нет свечей у первой (монеты нет на бирже, старше хранимой истории) — пробуем следующую.
*/
const MIN = 6e4;
const INTERVAL_MS = {
	"1m": MIN,
	"5m": 5 * MIN,
	"15m": 15 * MIN,
	"1h": 60 * MIN,
	"4h": 240 * MIN,
	"1d": 1440 * MIN,
	"1w": 10080 * MIN
};
const INTERVALS = Object.keys(INTERVAL_MS);
const num = (v) => typeof v === "number" ? v : typeof v === "string" && v !== "" ? Number(v) : NaN;
function candle(t, o, h, l, c) {
	const x = {
		t: num(t),
		o: num(o),
		h: num(h),
		l: num(l),
		c: num(c)
	};
	return Object.values(x).every((v) => Number.isFinite(v)) && x.h >= x.l && x.l > 0 ? x : null;
}
const sorted = (list, from, to) => {
	const seen = /* @__PURE__ */ new Set();
	return list.filter((x) => x !== null && x.t >= from && x.t < to && !seen.has(x.t) && (seen.add(x.t), true)).sort((a, b) => a.t - b.t);
};
async function getJson(url, fetchFn, init) {
	const res = await fetchFn(url, init);
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return res.json();
}
const BYBIT_IV = {
	"1m": "1",
	"5m": "5",
	"15m": "15",
	"1h": "60",
	"4h": "240",
	"1d": "D",
	"1w": "W"
};
const OKX_IV = {
	"1m": "1m",
	"5m": "5m",
	"15m": "15m",
	"1h": "1H",
	"4h": "4H",
	"1d": "1Dutc",
	"1w": "1Wutc"
};
/** BTCUSDT → BTC-USDT-SWAP (фьючерс) / BTC-USDT (спот) / BTC-USD-SWAP (инверсный) */
function okxInstId(symbol, market) {
	const p = splitPair(symbol);
	if (!p) return null;
	return market === "spot" ? `${p.asset}-${p.quote}` : `${p.asset}-${p.quote}-SWAP`;
}
async function fetchCandles(source, symbol, market, iv, from, to, fetchFn = fetch) {
	const limit = Math.min(1e3, Math.ceil((to - from) / INTERVAL_MS[iv]) + 1);
	if (source === "bybit") {
		const r = await getJson(`https://api.bybit.com/v5/market/kline?${new URLSearchParams({
			category: market === "spot" ? "spot" : market === "inverse" ? "inverse" : "linear",
			symbol,
			interval: BYBIT_IV[iv],
			start: String(from),
			end: String(to),
			limit: String(limit)
		})}`, fetchFn);
		if (r.retCode !== 0) throw new Error(`bybit ${r.retCode}`);
		return sorted((r.result?.list ?? []).map((k) => candle(k[0], k[1], k[2], k[3], k[4])), from, to);
	}
	if (source === "binance") {
		const r = await getJson(`${market === "spot" ? "https://api.binance.com/api/v3/klines" : "https://fapi.binance.com/fapi/v1/klines"}?${new URLSearchParams({
			symbol,
			interval: iv,
			startTime: String(from),
			endTime: String(to - 1),
			limit: String(limit)
		})}`, fetchFn);
		if (!Array.isArray(r)) throw new Error("binance");
		return sorted(r.map((k) => candle(k[0], k[1], k[2], k[3], k[4])), from, to);
	}
	if (source === "okx") {
		const inst = okxInstId(symbol, market);
		if (!inst) return [];
		const out = [];
		let after = to;
		for (let page = 0; page < 4 && after > from; page++) {
			const r = await getJson(`https://www.okx.com/api/v5/market/history-candles?${new URLSearchParams({
				instId: inst,
				bar: OKX_IV[iv],
				after: String(after),
				limit: "100"
			})}`, fetchFn);
			if (r.code !== "0") throw new Error(`okx ${r.code}`);
			const rows = r.data ?? [];
			if (!rows.length) break;
			out.push(...rows.map((k) => candle(k[0], k[1], k[2], k[3], k[4])));
			const oldest = Math.min(...rows.map((k) => num(k[0])));
			if (!Number.isFinite(oldest) || oldest >= after) break;
			after = oldest;
		}
		return sorted(out, from, to);
	}
	const r = await getJson("https://api.hyperliquid.xyz/info", fetchFn, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			type: "candleSnapshot",
			req: {
				coin: symbol,
				interval: iv,
				startTime: from,
				endTime: to
			}
		})
	});
	if (!Array.isArray(r)) throw new Error("hyperliquid");
	return sorted(r.map((k) => candle(k.t, k.o, k.h, k.l, k.c)), from, to);
}

// src/lib/sync/hourPrices.ts
/** Цена монеты в час исполнения — чтобы перевести в доллары комиссию, взятую третьей монетой (BNB, MNT, BGB) */
const HOUR = 36e5;
/** Открытые свечи: Binance, не ответила — Bybit, OKX. Времён нет — никого не спрашиваем */
async function hourPrices(symbol, market, times, fetchFn = fetch) {
	const hours = [...new Set(times.map((t) => Math.floor(t / HOUR) * HOUR))].sort((a, b) => a - b);
	const price = /* @__PURE__ */ new Map();
	const load = async (source, size) => {
		let left = hours.filter((h) => !price.has(h));
		while (left.length) {
			const [from] = left;
			for (const c of await fetchCandles(source, symbol, market, "1h", from, from + size * HOUR, fetchFn)) price.set(c.t, c.o);
			left = left.filter((h) => h >= from + size * HOUR);
		}
	};
	for (const [source, size] of [
		["binance", 900],
		["bybit", 900],
		["okx", 300]
	]) {
		if (hours.every((h) => price.has(h))) break;
		await load(source, size).catch(() => void 0);
	}
	return (time) => price.get(Math.floor(time / HOUR) * HOUR) ?? null;
}

// src/lib/sync/binance.ts
/**
* Binance USDⓈ-M фьючерсы → сделки. Готовой истории закрытых позиций у Binance нет — собираем позиции из исполнений:
*  1. движение средств /fapi/v1/income (90 дней): пары, где были комиссии / PnL, и фандинг по парам;
*  2. исполнения /fapi/v1/userTrades по каждой паре — окнами по 7 дней (так требует Binance);
*  3. исполнения → позиции: от нуля до нуля (в режиме хеджирования LONG и SHORT — отдельно, переворот в одном исполнении делится).
* PnL = сумма realizedPnl биржи − комиссии + фандинг за время позиции. Комиссия в BNB — по цене BNB в час сделки (candles.ts).
* Курсор — как у Hyperliquid: если позиция ещё открыта, в следующий раз грузим с её первого исполнения.
*
* С какой позиции начинается период (проверка 23.12.2026): курсор общий на все пары, поэтому другую пару он режет посередине позиции,
* и доливка выглядела новым входом — в дневнике появлялась лишняя сделка, а следующие по паре портились. Теперь начало известно точно:
* позиция сейчас (/fapi/v3/positionRisk) минус все исполнения периода. Не ноль — ждём, пока она закроется, а начало дочитываем назад.
*/
function binanceError(r) {
	const code = Number(r.code);
	const detail = `${code}: ${r.msg ?? ""}`;
	if ([
		-2008,
		-2014,
		-2015,
		-1022
	].includes(code)) return new ExchangeError("KEY_INVALID", detail);
	if (code === -1003 || code === -1015) return new ExchangeError("RATE_LIMIT", detail);
	if (code === -2011 || code === -1002) return new ExchangeError("KEY_NO_PERMISSION", detail);
	return new ExchangeError("EXCHANGE", detail);
}
async function binanceGet(call, path, params) {
	const r = await call(path, params);
	if (r && typeof r === "object" && !Array.isArray(r) && typeof r.code === "number" && r.code < 0) throw binanceError(r);
	return r;
}
/** Ключ: включено только «Чтение» (торговля, вывод, переводы, маржа, опционы — выключены) */
async function checkBinanceKey(call) {
	const r = await binanceGet(call, "/sapi/v1/account/apiRestrictions", {});
	if (!r || r.enableReading !== true) return { readOnly: false };
	const rights = Object.entries(r).filter(([k]) => /^(enable|permits)/.test(k) && k !== "enableReading");
	let uid = null;
	try {
		uid = uidOf((await binanceGet(call, "/api/v3/account", { omitZeroBalances: "true" }))?.uid);
	} catch {}
	return {
		readOnly: rights.every(([, v]) => v === false),
		uid
	};
}
const EPS$1 = 1e-9;
/** Доллары Binance: стейблкоины и расчётные «кредиты» фьючерсов в Европе (BNFCR), залоговые BFUSD / LDUSDT */
const isUsd = (asset) => USD_COINS.has(asset?.toUpperCase() ?? "") || /^(BNFCR|BFUSD|LDUSDT|USD1)$/i.test(asset ?? "");
const isBnb = (f) => f.commissionAsset?.toUpperCase() === "BNB" && (num$4(f.commission) ?? 0) !== 0;
/**
* Комиссия в долларах: USDT / USDC — как есть; BNB — по цене BNB, а цены нет — по обычной ставке со скидкой за BNB
* (мейкер 0,018 %, тейкер 0,045 %): чуть неточно, но не ноль. Прочие монеты — 0 (курса нет).
*/
function feeUsd$1(f, bnbAt = () => null) {
	const fee = Math.abs(num$4(f.commission) ?? 0);
	if (isUsd(f.commissionAsset)) return fee;
	if (!isBnb(f)) return 0;
	const price = bnbAt(f.time);
	return price ? fee * price : (num$4(f.qty) ?? 0) * (num$4(f.price) ?? 0) * (f.maker ? 18e-5 : 45e-5);
}
/** Цена BNB в час исполнения. Комиссий в BNB нет — никого не спрашиваем */
const bnbPrices = (fills, fetchFn = fetch) => hourPrices("BNBUSDT", "linear", fills.filter(isBnb).map((f) => f.time), fetchFn);
const signOf = (f) => f.side === "BUY" ? 1 : -1;
const qtyOf = (f) => num$4(f.qty) ?? 0;
/** Сколько исполнений спорят с биржей, если период начался с позиции start: закрытие без PnL или открытие с PnL */
function clashes(list, start, tol) {
	let pos = start;
	let n = 0;
	for (const f of list) {
		if (pos * signOf(f) < 0 !== ((num$4(f.realizedPnl) ?? 0) !== 0)) n++;
		pos += signOf(f) * qtyOf(f);
		if (Math.abs(pos) <= tol) pos = 0;
	}
	return n;
}
/**
* Хедж: фандинг приходит по паре без стороны, и раньше обе позиции получали обе суммы — двойной счёт (проверка 23.12.2026).
* Одна сторона открыта — всё ей. Обе: сумм две — большая у большей позиции; сумма одна (уже за вычетом) — делим по размеру.
* Размеры равны — суммы гасят друг друга, чья где — не узнать: обеим 0.
*/
function hedgeFunding(groups, funding, positions) {
	const out = /* @__PURE__ */ new Map();
	const symbols = new Set([...groups.keys()].filter((k) => !k.endsWith("|BOTH")).map((k) => k.split("|")[0]));
	for (const symbol of symbols) {
		const keys = [`${symbol}|LONG`, `${symbol}|SHORT`];
		const at = keys.map((key) => {
			const list = groups.get(key) ?? [];
			const total = list.reduce((s, f) => s + signOf(f) * qtyOf(f), 0);
			const now = positions ? positions.get(key) ?? 0 : total;
			return (time) => Math.abs(now - list.reduce((s, f) => f.time >= time ? s + signOf(f) * qtyOf(f) : s, 0));
		});
		const byTime = /* @__PURE__ */ new Map();
		for (const x of funding) if (x.symbol === symbol && x.incomeType === "FUNDING_FEE") byTime.set(x.time, [...byTime.get(x.time) ?? [], x]);
		const mine = [[], []];
		for (const [time, rows] of byTime) {
			const size = at.map((f) => f(time));
			const [big, small] = size[0] >= size[1] ? [0, 1] : [1, 0];
			if (size[small] <= EPS$1) mine[big].push(...rows);
			else if (size[big] - size[small] <= size[big] * 1e-6) continue;
			else if (rows.length > 1) {
				const sorted = [...rows].sort((a, b) => Math.abs(num$4(b.income) ?? 0) - Math.abs(num$4(a.income) ?? 0));
				mine[big].push(sorted[0]);
				mine[small].push(...sorted.slice(1));
			} else {
				const net = (num$4(rows[0].income) ?? 0) / (size[big] - size[small]);
				mine[big].push({
					...rows[0],
					income: String(net * size[big])
				});
				mine[small].push({
					...rows[0],
					income: String(-net * size[small])
				});
			}
		}
		keys.forEach((key, i) => out.set(key, mine[i]));
	}
	return out;
}
/**
* Исполнения → закрытые позиции и время начала ещё открытых.
* positions — что открыто сейчас: по ним точно известно, с какой позиции начался период. Биржа их не отдала (null) — по старинке:
* исполнение с PnL «с нуля» — хвост прошлой позиции.
* tails — пары, где закрылась позиция, открытая до начала периода, и когда; unsure — пары, у которых период начался не с нуля.
*/
function binanceFillsToTrades(fills, funding = [], positions = null, bnbAt) {
	const groups = /* @__PURE__ */ new Map();
	for (const f of fills) {
		if (qtyOf(f) <= 0 || (num$4(f.price) ?? 0) <= 0) continue;
		const key = `${f.symbol}|${f.positionSide ?? "BOTH"}`;
		const group = groups.get(key);
		if (group) group.push(f);
		else groups.set(key, [f]);
	}
	const trades = [];
	const openStarts = [];
	const tails = /* @__PURE__ */ new Map();
	const unsure = /* @__PURE__ */ new Set();
	const shares = hedgeFunding(groups, funding, positions);
	const finish = (o) => {
		if (o.openQty <= EPS$1 || o.closeQty <= EPS$1) return;
		const entry = o.openVal / o.openQty;
		const exit = o.closeVal / o.closeQty;
		const sum = (type, till, list = funding) => list.filter((x) => x.symbol === o.symbol && x.incomeType === type && x.time >= o.start && x.time <= till).reduce((s, x) => s + (num$4(x.income) ?? 0), 0);
		const fund = sum("FUNDING_FEE", o.end, shares.get(o.key) ?? funding);
		const fee = o.fee - Math.min(0, sum("INSURANCE_CLEAR", o.end + 6e4));
		trades.push({
			exchange: "binance",
			market_type: "linear",
			symbol: o.symbol,
			side: o.side,
			entry_at: new Date(o.start).toISOString(),
			exit_at: new Date(o.end).toISOString(),
			entry_price: round(entry, 10),
			exit_price: round(exit, 10),
			size_usd: round(o.openVal, 8),
			leverage: 1,
			fee: round(fee, 8),
			funding: round(fund, 8),
			pnl: round(o.realized - fee + fund, 8),
			pnl_manual: false,
			external_id: `bn:${o.key}:${o.firstId}`
		});
	};
	for (const [key, list] of groups) {
		list.sort((a, b) => a.time - b.time || a.id - b.id);
		const symbol = list[0].symbol;
		const oneWay = key.endsWith("|BOTH");
		const forced = key.endsWith("|LONG") ? 1 : key.endsWith("|SHORT") ? -1 : 0;
		let before = 0;
		let settled = false;
		if (positions) {
			const tol = Math.max(1e-7, list.reduce((s, f) => s + qtyOf(f), 0) * 1e-10);
			const now = positions.get(key) ?? 0;
			const start = now - list.reduce((s, f) => s + signOf(f) * qtyOf(f), 0);
			if (Math.abs(start) > tol) {
				unsure.add(symbol);
				if (clashes(list, start, tol) > clashes(list, 0, tol)) settled = now === 0;
				else before = start;
			}
		}
		let cur = null;
		let started = false;
		const open = (f, sign, qty, share, from) => ({
			key,
			symbol,
			side: sign > 0 ? "long" : "short",
			firstId: f.id,
			start: f.time,
			end: f.time,
			openQty: qty,
			openVal: qty * num$4(f.price),
			closeQty: 0,
			closeVal: 0,
			fee: feeUsd$1(f, bnbAt) * share,
			realized: 0,
			pos: sign * qty,
			from
		});
		for (const f of list) {
			const qty = qtyOf(f);
			const price = num$4(f.price);
			const sign = signOf(f);
			const pnl = num$4(f.realizedPnl) ?? 0;
			if (before) {
				const next = before + sign * qty;
				const gone = Math.abs(next) <= EPS$1 * Math.max(1, Math.abs(before));
				if (gone || next * before < 0) {
					before = 0;
					started = true;
					tails.set(symbol, f.time);
					if (!gone && oneWay) cur = open(f, sign, Math.abs(next), Math.abs(next) / qty, f.time);
				} else before = next;
				continue;
			}
			if (!cur) {
				if (!positions && !started && pnl !== 0) {
					tails.set(symbol, f.time);
					continue;
				}
				if (forced && sign !== forced) continue;
				started = true;
				cur = open(f, sign, qty, 1, f.time);
				continue;
			}
			cur.end = f.time;
			const dirSign = cur.side === "long" ? 1 : -1;
			const fee = feeUsd$1(f, bnbAt);
			if (sign === dirSign) {
				cur.openQty += qty;
				cur.openVal += qty * price;
				cur.fee += fee;
				cur.pos += sign * qty;
				continue;
			}
			const closing = Math.min(qty, Math.abs(cur.pos));
			const share = closing / qty;
			cur.closeQty += closing;
			cur.closeVal += closing * price;
			cur.fee += fee * share;
			cur.realized += pnl;
			cur.pos += sign * closing;
			if (Math.abs(cur.pos) <= EPS$1 * Math.max(1, cur.openQty)) {
				finish(cur);
				const rest = qty - closing;
				const from = cur.from;
				cur = rest > EPS$1 * qty && oneWay ? open(f, sign, rest, 1 - share, from) : null;
			}
		}
		if (cur && !settled) openStarts.push(cur.from);
	}
	return {
		trades,
		openStarts,
		tails,
		unsure: [...unsure]
	};
}
const TRADES_WINDOW = 7 * DAY$1;
const INCOME_WINDOW = 7 * DAY$1;
/** Движение средств с from по to: окна по 7 дней, по 1000 записей (полная страница — продолжаем с её последнего времени) */
async function fetchBinanceIncome(call, from, to) {
	const out = /* @__PURE__ */ new Map();
	await inBatches(windows(from, to, INCOME_WINDOW), 3, async ([s, e]) => {
		let start = s;
		for (let page = 0; page < 20; page++) {
			const rows = await binanceGet(call, "/fapi/v1/income", {
				startTime: start,
				endTime: e,
				limit: 1e3
			});
			const list = Array.isArray(rows) ? rows : [];
			for (const r of list) out.set(`${r.incomeType}:${r.tranId ?? ""}:${r.symbol ?? ""}:${r.time}:${r.income}`, r);
			if (list.length < 1e3) break;
			const last = Math.max(...list.map((r) => r.time));
			if (last <= start) break;
			start = last;
		}
	});
	return [...out.values()];
}
/** Исполнения пары за эти окна (не длиннее 7 дней); полная страница — дальше по fromId */
async function fetchBinanceFills(call, symbol, spans) {
	const out = /* @__PURE__ */ new Map();
	for (const [s, e] of spans) {
		let list = await binanceGet(call, "/fapi/v1/userTrades", {
			symbol,
			startTime: s,
			endTime: e,
			limit: 1e3
		});
		for (let page = 0; page < 20 && Array.isArray(list); page++) {
			for (const f of list) if (f.time <= e) out.set(f.id, f);
			if (list.length < 1e3 || list.some((f) => f.time > e)) break;
			list = await binanceGet(call, "/fapi/v1/userTrades", {
				symbol,
				fromId: Math.max(...list.map((f) => f.id)) + 1,
				limit: 1e3
			});
		}
	}
	return [...out.values()];
}
/** Опционы Binance → вид исполнений Bybit, дальше общий разбор (позиции от нуля до нуля, экспирация по цене монеты) */
const optionExec = (f) => ({
	symbol: f.symbol,
	side: f.side === "BUY" ? "Buy" : f.side === "SELL" ? "Sell" : "",
	execPrice: f.price,
	execQty: String(Math.abs(num$4(f.quantity) ?? 0)),
	execFee: f.fee ?? "0",
	execType: "Trade",
	execTime: String(f.time),
	execId: String(f.tradeId),
	closing: (num$4(f.realizedProfit) ?? 0) !== 0
});
const optionDelivery = (x) => {
	const q = Math.abs(num$4(x.quantity) ?? 0);
	const held = q && x.positionSide ? x.positionSide === "SHORT" ? -q : q : void 0;
	return {
		symbol: x.symbol,
		deliveryTime: x.createDate,
		deliveryPrice: x.markPrice,
		fee: x.fee,
		position: x.quantity,
		held
	};
};
/** Сколько дней назад смотрим опционы при каждой синхронизации: открытая позиция могла начаться до курсора */
const BINANCE_OPTION_LOOKBACK_DAYS = 30;
/**
* Опционы с from по to: исполнения окнами по 7 дней (по 1000; полная страница — дальше с её последнего времени), экспирации — за то же время.
* Нет опционного счёта / права — пусто: опционы не должны ронять фьючерсы.
*/
async function fetchBinanceOptions(call, from, to, now = to) {
	try {
		return await collectOptions({
			exchange: "binance",
			floor: to - binanceModule.historyDays * DAY$1,
			positions: async () => {
				const rows = await binanceGet(call, "/eapi/v1/position", {});
				return new Map(rows.filter((p) => num$4(p.quantity)).map((p) => [p.symbol.toUpperCase(), Math.abs(num$4(p.quantity)) * (p.side === "SHORT" ? -1 : 1)]));
			},
			fills: async (a, b, symbol) => {
				const out = [];
				await inBatches(windows(a, b, TRADES_WINDOW), 3, async ([s, e]) => {
					let start = s;
					for (let page = 0; page < 20; page++) {
						const rows = await binanceGet(call, "/eapi/v1/userTrades", {
							...symbol ? { symbol } : {},
							startTime: start,
							endTime: e,
							limit: 1e3
						});
						const list = Array.isArray(rows) ? rows : [];
						out.push(...list);
						if (list.length < 1e3) break;
						const last = Math.max(...list.map((f) => f.time));
						if (last <= start) break;
						start = last;
					}
				});
				return out.map(optionExec);
			},
			deliveries: async (a, b) => {
				const out = [];
				for (const [s, e] of windows(a, b, TRADES_WINDOW)) {
					const rows = await binanceGet(call, "/eapi/v1/exerciseRecord", {
						startTime: s,
						endTime: e,
						limit: 1e3
					});
					if (Array.isArray(rows)) out.push(...rows);
				}
				return out.map(optionDelivery);
			}
		}, from, to, now);
	} catch {
		return {
			trades: [],
			openStarts: []
		};
	}
}
/** Позиции прямо сейчас (null — биржа не ответила: начало периода определим по PnL исполнений) */
async function openPositions(call) {
	try {
		const rows = await binanceGet(call, "/fapi/v3/positionRisk", {});
		if (!Array.isArray(rows)) return null;
		return new Map(rows.filter((r) => r.symbol && num$4(r.positionAmt)).map((r) => [`${r.symbol}|${r.positionSide ?? "BOTH"}`, num$4(r.positionAmt)]));
	} catch {
		return null;
	}
}
/**
* Binance считает не запросы, а их вес: 2400 в минуту на адрес, за превышение — отказ. Движение средств — 30, исполнения и позиции — 5.
* Держимся ниже: первая загрузка с десятками пар подождёт несколько секунд, а не упадёт на середине (и так каждый раз).
*/
const WEIGHT_PER_MINUTE = 1800;
const weightOf = (path) => path === "/fapi/v1/income" ? 30 : 5;
async function fetchBinanceTrades(raw, from, to, fetchFn) {
	const call = weighted(raw, WEIGHT_PER_MINUTE, weightOf);
	const positions = await openPositions(call);
	const income = await fetchBinanceIncome(call, from, to);
	const active = /* @__PURE__ */ new Map();
	for (const r of income) {
		if (!r.symbol || ![
			"COMMISSION",
			"REALIZED_PNL",
			"FUNDING_FEE"
		].includes(r.incomeType)) continue;
		const times = active.get(r.symbol) ?? [];
		if (r.incomeType !== "FUNDING_FEE") times.push(r.time);
		active.set(r.symbol, times);
	}
	for (const key of positions?.keys() ?? []) {
		const symbol = key.split("|")[0];
		if (!active.has(symbol)) active.set(symbol, []);
	}
	const all = windows(from, to, TRADES_WINDOW);
	const fills = [];
	const load = (symbols, spans) => inBatches(symbols, 3, async (symbol) => {
		fills.push(...await fetchBinanceFills(call, symbol, spans(symbol)));
	});
	const busy = ([s, e], symbol) => active.get(symbol).some((t) => t >= s && t <= e);
	const seen = (w, symbol) => !positions || busy(w, symbol);
	await load([...active.keys()].sort(), (symbol) => all.filter((w) => seen(w, symbol)));
	const late = /* @__PURE__ */ new Set();
	const doubtful = positions ? /* @__PURE__ */ new Set([...binanceFillsToTrades(fills, [], positions).unsure, ...[...positions.keys()].map((k) => k.split("|")[0]).filter((s) => !active.get(s).length)]) : /* @__PURE__ */ new Set();
	if (doubtful.size) {
		await load([...doubtful], (symbol) => all.filter((w) => !seen(w, symbol)));
		await inBatches([...doubtful], 3, async (symbol) => {
			const rows = await binanceGet(call, "/fapi/v1/userTrades", {
				symbol,
				startTime: to + 1,
				limit: 1e3
			});
			if (Array.isArray(rows) && rows.length) late.add(symbol);
		});
	}
	const known = () => fills.filter((f) => !late.has(f.symbol));
	const floor = to - binanceModule.historyDays * DAY$1;
	const cut = () => [...binanceFillsToTrades(known(), [], positions).tails].filter(([, at]) => at >= from).map(([symbol]) => symbol);
	let start = from;
	for (let pairs = cut(); pairs.length && start > floor; pairs = cut()) {
		const s = positions ? Math.max(floor, start - TRADES_WINDOW) : floor;
		const spans = windows(s, start - 1, TRADES_WINDOW);
		await load(pairs, () => spans);
		start = s;
	}
	const older = start < from ? await fetchBinanceIncome(call, start, from - 1) : [];
	const { trades, openStarts } = binanceFillsToTrades(known(), [...older, ...income], positions, await bnbPrices(fills, fetchFn));
	const lastFill = fills.length ? Math.max(...fills.map((f) => f.time)) + 1 : to;
	const cursor = Math.min(lastFill, to, ...openStarts, ...late.size ? [from] : []);
	const opt = await fetchBinanceOptions(call, Math.max(0, to - binanceModule.historyDays * DAY$1, Math.min(from, to - 30 * DAY$1)), to, to);
	return {
		trades: [...trades.filter((t) => Date.parse(t.exit_at) >= from), ...opt.trades],
		cursor: Math.min(cursor, ...opt.openStarts)
	};
}
const binanceModule = {
	historyDays: 90,
	overlapMs: 0,
	check: checkBinanceKey,
	fetch: fetchBinanceTrades
};

// src/lib/sync/spot.ts
/**
* Спот в дневнике (24.12.2026, владелец: «спот — везде»): покупки и продажи с биржи (spot_fills, их копит «Портфель») → обычные сделки.
*
* Сделка — от первой покупки монеты до момента, когда она продана целиком; докупки усредняют вход, продажи частями — одна сделка.
* Границы сделок — как у файла «История спота» (lib/import/fills.ts), а сумма PnL — ровно «Зафиксировано» в «Портфеле» (costBasis):
* комиссия, взятая монетой, стоит столько, за сколько эту монету продали бы (spot.test.ts).
*  - продали монету, покупки которой не видели (пополнение, стейкинг, раньше истории биржи), — не сделка: цены входа нет;
*  - продали больше, чем купили, — считаем только купленное;
*  - остались непродаваемые крохи (isDust) — сделка закрыта, в ней — только проданное;
*  - часть монет ушла без продажи (вывод на кошелёк, обмен на другую монету) — held, как в «Портфеле» (goneAfter): в сделке только проданное;
*  - котировки не в долларах (ETH/BTC) пропускаем: цены в долларах нет. Сами стейблкоины — не сделки.
* Номер сделки — первая покупка: продали остаток позже — это продолжение той же сделки (spotChanges), а не новая.
*/
/** Номер сделки — её первая покупка */
const dealId = (first) => `s:${first.external_id}`.slice(0, 200);
const EPS = 1e-9;
/** Котировки, которые понимают плашка монеты и график; остальные доллары (DAI, TUSD, USD1) — просто USD */
const PAIR_QUOTES = /* @__PURE__ */ new Set([
	"USDT",
	"USDC",
	"FDUSD",
	"BUSD",
	"USDE"
]);
const thirdCoin = (f) => f.fee > 0 && f.fee_asset !== null && !USD_QUOTES.has(f.fee_asset) && coinOf(f.fee_asset) !== coinOf(f.asset);
/** Комиссия в самой монете: уменьшает купленное, в доллары переводим по цене продажи */
const coinFee = (f) => f.fee_asset !== null && coinOf(f.fee_asset) === coinOf(f.asset) ? f.fee : 0;
/** Остальная комиссия в долларах: третьей монетой — по её цене в тот час; BNB без цены — обычная ставка со скидкой 0,075 % */
function feeUsd(f, priceOf) {
	if (!f.fee || coinFee(f)) return 0;
	if (!thirdCoin(f)) return f.fee;
	const p = priceOf(f.fee_asset, Date.parse(f.at));
	return p !== null ? f.fee * p : f.fee_asset === "BNB" ? f.qty * f.price * 75e-5 : 0;
}
/** Почасовые цены монет, которыми взяты комиссии в этих сделках (таких нет — никого не спрашиваем) */
async function feePrices(fills, fetchFn) {
	const times = /* @__PURE__ */ new Map();
	for (const f of fills) if (thirdCoin(f)) times.set(f.fee_asset, [...times.get(f.fee_asset) ?? [], Date.parse(f.at)]);
	const by = /* @__PURE__ */ new Map();
	for (const [coin, list] of times) by.set(coin, await hourPrices(`${coin}USDT`, "spot", list, fetchFn));
	return (coin, time) => by.get(coin)?.(time) ?? null;
}
/** С каких покупок могла начаться сделка: номер, монета, время */
const spotStarts = ({ fills }) => fills.flatMap((f) => f.side === "buy" ? [{
	id: dealId(f),
	coin: coinOf(f.asset),
	at: Date.parse(f.at)
}] : []);
/** Покупки и продажи этих сделок */
function fillsOf({ fills }, deals) {
	const spans = /* @__PURE__ */ new Map();
	for (const d of deals) spans.set(d.coin, [...spans.get(d.coin) ?? [], [Date.parse(d.trade.entry_at), Date.parse(d.trade.exit_at)]]);
	return fills.filter((f) => spans.get(coinOf(f.asset))?.some(([from, to]) => Date.parse(f.at) >= from && Date.parse(f.at) <= to));
}
const lot = () => ({
	gross: 0,
	kept: 0,
	cost: 0,
	fee: 0
});
/** Сколько монет в этой части можно продать */
const net = (l) => l.gross - l.kept;
/** Перенести долю k из одной части в другую (to нет — монеты ушли без продажи) */
function move(from, k, to = lot()) {
	for (const key of [
		"gross",
		"kept",
		"cost",
		"fee"
	]) {
		to[key] += from[key] * k;
		from[key] *= 1 - k;
	}
}
function spotDeals({ fills, held }, exchange, priceOf = () => null) {
	const byCoin = /* @__PURE__ */ new Map();
	for (const f of fills) {
		if (!USD_QUOTES.has(f.quote) || !(f.qty > 0) || !(f.price > 0)) continue;
		const coin = coinOf(f.asset);
		if (USD_QUOTES.has(coin)) continue;
		const list = byCoin.get(coin);
		if (list) list.push(f);
		else byCoin.set(coin, [f]);
	}
	const out = [];
	for (const [coin, list] of byCoin) {
		list.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.side.localeCompare(b.side) || a.external_id.localeCompare(b.external_id));
		out.push(...coinDeals(coin, list, held ? held[coin] ?? 0 : null, exchange, priceOf));
	}
	return out.sort((a, b) => a.trade.exit_at.localeCompare(b.trade.exit_at));
}
function coinDeals(coin, fills, held, exchange, priceOf) {
	const out = [];
	const gone = goneAfter(fills, coin, held);
	let p = null;
	const emit = (x) => {
		const { gross, kept, cost } = x.closed;
		const entry = cost / gross;
		const exit = x.exitCost / x.exitQty;
		const fee = x.closed.fee + kept * exit;
		const pnl = grossPnl({
			marketType: "spot",
			side: "long",
			entryPrice: entry,
			exitPrice: exit,
			sizeUsd: cost
		}) - fee;
		out.push({
			coin,
			sells: x.sells,
			trade: {
				exchange,
				market_type: "spot",
				symbol: `${x.first.asset}${PAIR_QUOTES.has(x.first.quote) ? x.first.quote : "USD"}`,
				side: "long",
				entry_at: new Date(x.first.at).toISOString(),
				exit_at: x.sells[x.sells.length - 1],
				entry_price: round(entry, 12),
				exit_price: round(exit, 12),
				size_usd: round(cost, 8),
				leverage: 1,
				fee: round(fee, 8),
				funding: 0,
				pnl: round(pnl, 8),
				pnl_manual: false,
				external_id: dealId(x.first)
			}
		});
	};
	fills.forEach((f, i) => {
		const fee = feeUsd(f, priceOf);
		if (f.side === "buy") {
			if (p && p.exitQty > 0 && isDust(net(p.open), p.closed.gross + p.open.gross, f.price)) {
				emit(p);
				p = null;
			}
			p ??= {
				first: f,
				open: lot(),
				closed: lot(),
				exitQty: 0,
				exitCost: 0,
				sells: []
			};
			p.open.gross += f.qty;
			p.open.kept += Math.min(f.qty, coinFee(f));
			p.open.cost += f.qty * f.price;
			p.open.fee += fee;
		} else if (p) {
			const out = coinsMoved(f, coin);
			const sold = Math.min(out, net(p.open));
			move(p.open, sold / net(p.open), p.closed);
			p.closed.fee += fee * (sold / out) + coinFee(f) * sold / out * f.price;
			p.exitQty += sold;
			p.exitCost += sold * f.price;
			p.sells.push(new Date(f.at).toISOString());
		}
		if (p && gone[i] > 0 && net(p.open) > 0) move(p.open, Math.min(1, gone[i] / net(p.open)));
		if (p && net(p.open) <= EPS * (p.closed.gross + p.open.gross || 1)) {
			if (p.exitQty > 0) emit(p);
			p = null;
		}
	});
	const last = p;
	if (last && last.exitQty > 0 && isDust(net(last.open), last.closed.gross + last.open.gross, last.exitCost / last.exitQty)) emit(last);
	return out;
}
/**
* Записанная сделка продолжилась: после неё продали остаток этой же покупки (раньше он лежал на кошельке или был крохами).
* Обновляем, только если записано ровно то, что записали мы: выход — одна из продаж этой сделки. PnL поправлен руками — не трогаем.
*/
function spotChanges(deals, stored) {
	const byId = new Map(stored.map((s) => [s.external_id, s]));
	return deals.flatMap(({ trade: t, sells }) => {
		const s = byId.get(t.external_id);
		if (!s?.exit_at || s.pnl_manual) return [];
		const was = Date.parse(s.exit_at);
		if (Date.parse(t.exit_at) <= was + 1e3 || !sells.some((x) => Date.parse(x) === was)) return [];
		const r = rMultiple(t.pnl, riskUsd({
			entryPrice: t.entry_price,
			sizeUsd: t.size_usd,
			stopLoss: s.stop_loss === null ? null : Number(s.stop_loss)
		}));
		return [{
			external_id: t.external_id,
			was: s.exit_at,
			set: {
				exit_at: t.exit_at,
				entry_price: t.entry_price,
				exit_price: t.exit_price,
				size_usd: t.size_usd,
				fee: t.fee,
				pnl: t.pnl,
				r_multiple: r === null ? null : round(r, 4)
			}
		}];
	});
}

// src/lib/sync/run.ts
/** Биржи с ключом API, кроме Bybit (у него свой путь — с датой окончания ключа) */
const CEX_MODULES = {
	bingx: bingxModule,
	okx: okxModule,
	bitget: bitgetModule,
	binance: binanceModule
};
/** Закрытым не раньше скольких дней назад сделкам Bybit дописывать время входа */
const ENTRY_FIX_DAYS = 365;
/** Lighter: сколько подряд грузим длинную историю за одну синхронизацию (у серверной функции время ограничено) */
const HISTORY_BUDGET_MS = 6e4;
/** Ошибка подключения / синхронизации — код для текста в i18n (connections.errors) */
var SyncError = class extends Error {
	code;
	detail;
	constructor(code, detail = "") {
		super(code);
		this.code = code;
		this.detail = detail;
	}
};
/** Ошибки Bybit, понятные человеку */
function bybitErrorCode(e) {
	if ([
		10003,
		10004,
		33004
	].includes(e.code)) return "KEY_INVALID";
	if (e.code === 10005) return "KEY_NO_PERMISSION";
	if (e.code === 10010) return "KEY_IP";
	if (e.code === 10006 || e.code === 10018) return "RATE_LIMIT";
	return "EXCHANGE";
}
function toSyncError(e) {
	if (e instanceof SyncError) return e;
	if (e instanceof BybitError) return new SyncError(bybitErrorCode(e), `${e.code}: ${e.message}`);
	if (e instanceof ExchangeError) return new SyncError(e.kind, e.detail);
	const msg = e && typeof e === "object" && "message" in e ? String(e.message) : String(e);
	if (msg.includes("FREE_LIMIT_REACHED")) return new SyncError("FREE_LIMIT");
	if (/HL_HTTP|PM_HTTP|fetch|network/i.test(msg)) return new SyncError("EXCHANGE_DOWN", msg);
	return new SyncError("UNKNOWN", msg);
}
/** 0x1234…abcd / ключ: первые и последние символы */
const shortKey = (key) => key.length > 12 ? `${key.slice(0, 6)}…${key.slice(-4)}` : key;
/** Bybit: уже записанные сделки без времени входа — ищем вход раз в сутки (не нашли — не гоняем биржу при каждом обновлении). Сбой не страшен */
async function fixOldEntries(conn, deps, now) {
	const day = (ms) => Math.floor(ms / DAY);
	if (!deps.sameTimeTrades || !deps.fixEntryTimes || !conn.last_sync_at || day(Date.parse(conn.last_sync_at)) === day(now)) return;
	try {
		const old = await deps.sameTimeTrades(conn.exchange, (/* @__PURE__ */ new Date(now - 365 * DAY)).toISOString());
		const starts = await findBybitEntryTimes(deps.cexCall, old, now);
		const fixes = old.flatMap((x) => starts.has(x.external_id) ? [{
			external_id: x.external_id,
			entry_at: new Date(starts.get(x.external_id)).toISOString(),
			was: x.exit_at
		}] : []);
		if (fixes.length) await deps.fixEntryTimes(conn.exchange, fixes);
	} catch {}
}
/** Записать новые из этих сделок: дубли, двойники и лимит тарифа — как при импорте файла */
async function save(conn, deps, found, now) {
	const byId = new Map(found.map((t) => [t.external_id, t]));
	const trades = [...byId.values()];
	const existing = await deps.existingIds(conn.exchange, trades.map((t) => t.external_id));
	if (deps.deletedIds) {
		for (const [id, at] of await deps.deletedIds(conn.exchange, trades.map((t) => t.external_id))) if (Date.parse(byId.get(id)?.exit_at ?? "") <= Date.parse(at)) existing.add(id);
	}
	if (deps.twins) for (const id of await deps.twins(conn.exchange, trades.filter((t) => !existing.has(t.external_id)))) existing.add(id);
	const rows = trades.map((trade, i) => ({
		line: i + 2,
		trade,
		error: null,
		warnings: []
	}));
	const plan = planImport(rows, existing, await deps.remaining());
	if (conn.exchange === "bybit" && conn.cursor_at) {
		const long = plan.toInsert.filter((t) => t.entry_at === t.exit_at);
		const starts = await findBybitEntryTimes(deps.cexCall, long, now);
		for (const t of long) if (starts.has(t.external_id)) t.entry_at = new Date(starts.get(t.external_id)).toISOString();
	}
	let inserted = 0;
	if (plan.toInsert.length) {
		const res = await deps.insert({
			exchange: conn.exchange,
			filename: `API · ${conn.label ?? shortKey(conn.api_key)}`,
			trades: plan.toInsert
		});
		inserted = res.inserted;
		if (res.error) throw res.error;
	}
	return {
		found: trades.length,
		inserted,
		overLimit: plan.counts.overLimit
	};
}
/** Polymarket: исходы, которые открыли и закрыли ещё раз (pmReentries). Смотрим закрытые после прошлой синхронизации, при новом подключении — все */
async function findReentries(conn, deps, trades) {
	if (!deps.storedTrades || !deps.updateTrades) return {
		trades,
		changes: []
	};
	const since = conn.cursor_at ? Date.parse(conn.cursor_at) - 2 * DAY : 0;
	const ids = trades.filter((t) => Date.parse(t.exit_at) >= since).map((t) => t.external_id);
	return ids.length ? pmReentries(trades, await deps.storedTrades(conn.exchange, ids)) : {
		trades,
		changes: []
	};
}
/**
* Binance: сделки, записанные до 23.12.2026, — комиссия, списанная в BNB, считалась нулём, и PnL был завышен.
* Перечитали историю заново (курсора нет — его один раз сбрасывает миграция 0047) — дописываем недостающую комиссию.
* Только если сделка та же самая и отличается ровно комиссией: правку руками не трогаем.
*/
async function findFeeFixes(conn, deps, trades) {
	if (conn.exchange !== "binance" || conn.cursor_at || !deps.storedTrades || !deps.updateTrades || !trades.length) return [];
	const byId = new Map(trades.map((t) => [t.external_id, t]));
	const near = (a, b, tol) => a !== null && Math.abs(Number(a) - b) <= tol;
	return (await deps.storedTrades(conn.exchange, [...byId.keys()])).flatMap((s) => {
		const t = byId.get(s.external_id);
		if (!t || !s.exit_at || s.pnl_manual || s.pnl === null || s.fee === void 0) return [];
		const missing = t.fee - Number(s.fee);
		if (!(Date.parse(s.exit_at) === Date.parse(t.exit_at) && near(s.entry_price, t.entry_price, t.entry_price * 1e-8) && near(s.exit_price, t.exit_price, t.exit_price * 1e-8) && near(s.size_usd, t.size_usd, .01)) || missing < 1e-6 || !near(s.pnl, t.pnl + missing, 1e-6)) return [];
		const r = rMultiple(t.pnl, riskUsd({
			entryPrice: t.entry_price,
			sizeUsd: t.size_usd,
			stopLoss: s.stop_loss === null ? null : Number(s.stop_loss)
		}));
		return [{
			external_id: t.external_id,
			was: s.exit_at,
			set: {
				fee: t.fee,
				pnl: t.pnl,
				r_multiple: r === null ? null : round(r, 4)
			}
		}];
	});
}
/**
* Lighter: длинная история — отрезками от старых сделок к новым. Каждый отрезок сразу записан и двигает курсор,
* поэтому закрытый сайт или отказ биржи посередине ничего не теряют. Не успели за HISTORY_BUDGET_MS — until: до какого времени загружено.
*/
async function syncLighter(conn, deps, now, noted) {
	const started = Date.now();
	const total = {
		found: 0,
		inserted: 0,
		overLimit: 0
	};
	const skipped = /* @__PURE__ */ new Set();
	let cursor = conn.cursor_at ? Date.parse(conn.cursor_at) : null;
	let hint;
	for (;;) {
		const part = await fetchLighterTrades(deps.cexCall, conn.api_key, cursor === null ? 0 : cursor - 6e4, now, hint);
		const res = await save(conn, deps, part.trades, now);
		total.found += res.found;
		total.inserted += res.inserted;
		total.overLimit += res.overLimit;
		for (const s of part.skipped) {
			skipped.add(s);
			noted.add(s);
		}
		const full = res.overLimit > 0;
		await deps.touch(full ? null : new Date(part.cursor).toISOString(), partialNote(noted));
		if (skipped.size) total.skipped = [...skipped];
		if (full || part.done) return total;
		cursor = part.cursor;
		hint = part.next;
		if (Date.now() - started >= (deps.budgetMs ?? 6e4)) return {
			...total,
			until: cursor
		};
	}
}
const PARTIAL = "PARTIAL | ";
const partialNote = (pairs) => pairs.size ? `${PARTIAL}${[...pairs].join(", ")}`.slice(0, 500) : null;
/** Скачать новые сделки подключения и записать их (дубли и лимит — как при импорте файла) */
async function runSync(conn, deps) {
	const now = (deps.now ?? Date.now)();
	const noted = new Set(conn.last_error?.startsWith(PARTIAL) ? conn.last_error.slice(10).split(", ") : []);
	try {
		if (conn.exchange === "lighter") return await syncLighter(conn, deps, now, noted);
		let trades;
		let nextCursor;
		let stopped;
		let changes = [];
		if (conn.exchange === "bybit") {
			const call = deps.cexCall;
			const info = await checkBybitKey(call);
			if (!info.readOnly) throw new SyncError("KEY_NOT_READONLY");
			await deps.setKeyExpiry?.(info.expiresAt);
			if (info.uid) await deps.setAccountUid?.(info.uid).catch(() => void 0);
			const cursorFrom = conn.cursor_at ? Date.parse(conn.cursor_at) - 2 * DAY : now - 730 * DAY;
			const from = Math.max(now - 730 * DAY, cursorFrom);
			trades = await fetchBybitTrades(call, from, now);
			nextCursor = now;
			try {
				await fillBybitEntryTimes(call, trades, from, now, Boolean(conn.cursor_at));
			} catch {}
			try {
				const optFrom = Math.max(now - 730 * DAY, Math.min(from, now - 30 * DAY));
				const opt = await fetchBybitOptions(call, optFrom, now, now);
				trades = [...trades, ...opt.trades];
				if (opt.openStarts.length) nextCursor = Math.min(now, ...opt.openStarts);
			} catch {}
		} else if (CEX_MODULES[conn.exchange]) {
			const m = CEX_MODULES[conn.exchange];
			const info = await m.check(deps.cexCall);
			if (!info.readOnly) throw new SyncError("KEY_NOT_READONLY");
			if (info.expiresAt !== void 0) await deps.setKeyExpiry?.(info.expiresAt);
			if (info.uid) await deps.setAccountUid?.(info.uid).catch(() => void 0);
			const from = conn.cursor_at ? Date.parse(conn.cursor_at) - m.overlapMs : now - m.historyDays * DAY;
			const res = await m.fetch(deps.cexCall, Math.max(from, now - m.historyDays * DAY), now, deps.fetchFn);
			trades = res.trades;
			nextCursor = res.cursor;
			stopped = res.error;
			changes = await findFeeFixes(conn, deps, trades);
		} else if (conn.exchange === "hyperliquid") {
			const from = conn.cursor_at ? Date.parse(conn.cursor_at) : 0;
			const res = hlFillsToTrades(await fetchHlFills(conn.api_key, from, deps.fetchFn));
			trades = res.trades;
			const known = await deps.existingIds(conn.exchange, trades.map((t) => t.external_id));
			await addHlFunding(conn.api_key, trades.filter((t) => !known.has(t.external_id)), deps.fetchFn);
			nextCursor = res.cursor;
		} else if (conn.exchange === "evm" || conn.exchange === "solana") {
			trades = [];
			nextCursor = now;
		} else if (conn.exchange === "polymarket") {
			trades = (await fetchPmClosed(deps.polymarketGet ?? pmDirectGet(deps.fetchFn), conn.api_key)).flatMap((p) => {
				const t = pmPositionToTrade(p);
				return t ? [t] : [];
			});
			({trades, changes} = await findReentries(conn, deps, pmDistinct(trades)));
			nextCursor = now;
		} else throw new SyncError("UNSUPPORTED");
		const res = await save(conn, deps, trades, now);
		if (conn.exchange === "bybit") await fixOldEntries(conn, deps, now);
		if (changes.length) await deps.updateTrades?.(conn.exchange, changes);
		if (stopped) throw stopped;
		await deps.touch(res.overLimit > 0 || nextCursor === null ? null : new Date(nextCursor).toISOString(), null);
		return changes.length ? {
			...res,
			updated: changes.length
		} : res;
	} catch (e) {
		const err = toSyncError(e);
		const note = err.code === "RATE_LIMIT" || err.code === "EXCHANGE_DOWN" ? partialNote(noted) : null;
		await deps.touch(null, note ?? `${err.code}${err.detail ? ` | ${err.detail}` : ""}`.slice(0, 500));
		throw err;
	}
}
/**
* Монеты уходили на кошелёк и возвращались — границы сделок по одной монете могли сдвинуться. Сделка, которая пересекается по времени
* с другой записанной по той же монете, считала бы те же продажи второй раз: такую не пишем. Отдаёт номера остальных.
*/
async function withoutOverlap(conn, deps, history, deals) {
	const all = new Set(deals.map((d) => d.trade.external_id));
	if (!deals.length || !deps.storedTrades) return all;
	const lastExit = /* @__PURE__ */ new Map();
	for (const d of deals) lastExit.set(d.coin, Math.max(lastExit.get(d.coin) ?? 0, Date.parse(d.trade.exit_at)));
	const starts = new Map(spotStarts(history).filter((b) => b.at < (lastExit.get(b.coin) ?? 0)).map((b) => [b.id, b]));
	const found = await deps.existingIds(conn.exchange, [...starts.keys()]);
	const spans = (found.size ? await deps.storedTrades(conn.exchange, [...found]) : []).flatMap((s) => {
		const b = starts.get(s.external_id);
		return b && s.exit_at ? [{
			...b,
			to: Date.parse(s.exit_at)
		}] : [];
	});
	return new Set(deals.filter((d) => !spans.some((x) => x.coin === d.coin && x.id !== d.trade.external_id && x.at < Date.parse(d.trade.exit_at) && x.to > Date.parse(d.trade.entry_at))).map((d) => d.trade.external_id));
}
/**
* Спот (24.12.2026): покупки и продажи с биржи → сделки дневника (lib/sync/spot.ts). Отдельно от runSync и после него:
* сбой здесь фьючерсы не роняет, в следующий раз история прочитается заново — вся, поэтому курсора нет.
*/
async function syncSpotTrades(conn, deps) {
	const none = {
		found: 0,
		inserted: 0,
		overLimit: 0
	};
	const history = await deps.spotHistory?.();
	if (!history?.fills.length) return none;
	const now = (deps.now ?? Date.now)();
	const all = spotDeals(history, conn.exchange);
	if (!all.length) return none;
	const ids = (list) => list.map((d) => d.trade.external_id);
	const known = await deps.existingIds(conn.exchange, ids(all));
	const since = conn.last_sync_at ? Date.parse(conn.last_sync_at) - 30 * DAY : 0;
	const recent = all.filter((d) => known.has(d.trade.external_id) && Date.parse(d.trade.exit_at) >= since);
	const stored = recent.length && deps.storedTrades && deps.updateTrades ? await deps.storedTrades(conn.exchange, ids(recent)) : [];
	const grown = new Set(spotChanges(recent, stored).map((c) => c.external_id));
	const wanted = await withoutOverlap(conn, deps, history, all.filter((d) => grown.has(d.trade.external_id) || !known.has(d.trade.external_id)));
	if (!wanted.size) return {
		...none,
		found: all.length
	};
	const picked = (list) => list.filter((d) => wanted.has(d.trade.external_id));
	const priced = picked(spotDeals(history, conn.exchange, await feePrices(fillsOf(history, picked(all)), deps.fetchFn)));
	const res = await save(conn, deps, priced.filter((d) => !grown.has(d.trade.external_id)).map((d) => d.trade), now);
	const changes = spotChanges(priced.filter((d) => grown.has(d.trade.external_id)), stored);
	if (changes.length) await deps.updateTrades?.(conn.exchange, changes);
	return {
		...res,
		found: all.length,
		...changes.length ? { updated: changes.length } : {}
	};
}
/** Итог синхронизации вместе со спотом */
const withSpot = (r, spot) => {
	const updated = (r.updated ?? 0) + (spot.updated ?? 0);
	return {
		...r,
		found: r.found + spot.found,
		inserted: r.inserted + spot.inserted,
		overLimit: r.overLimit + spot.overLimit,
		...updated ? { updated } : {}
	};
};

// supabase/functions/exchange-proxy/sign.ts
const CEX_IDS = [
	"bybit",
	"bingx",
	"okx",
	"bitget",
	"binance"
];
const isCex = (exchange) => CEX_IDS.includes(exchange);
/** Адреса, к которым пускаем: история сделок и права ключа. Ни торговли, ни вывода, ни переводов */
const READ_PATHS = {
	bybit: /* @__PURE__ */ new Set([
		"/v5/position/closed-pnl",
		"/v5/user/query-api",
		"/v5/execution/list",
		"/v5/account/wallet-balance",
		"/v5/asset/transfer/query-account-coins-balance",
		"/v5/earn/position",
		"/v5/asset/exchange/query-convert-history",
		"/v5/asset/exchange/order-record",
		"/v5/asset/delivery-record",
		"/v5/position/list"
	]),
	bingx: /* @__PURE__ */ new Set([
		"/openApi/swap/v1/trade/positionHistory",
		"/openApi/swap/v2/trade/positionHistory",
		"/openApi/swap/v2/user/income",
		"/openApi/v1/account/apiPermissions",
		"/openApi/spot/v1/account/balance",
		"/openApi/swap/v2/user/balance",
		"/openApi/spot/v1/trade/myTrades"
	]),
	okx: /* @__PURE__ */ new Set([
		"/api/v5/account/positions-history",
		"/api/v5/account/config",
		"/api/v5/public/instruments",
		"/api/v5/account/balance",
		"/api/v5/asset/balances",
		"/api/v5/finance/savings/balance",
		"/api/v5/trade/fills-history"
	]),
	bitget: /* @__PURE__ */ new Set([
		"/api/v2/mix/position/history-position",
		"/api/v3/position/history-position",
		"/api/v3/account/settings",
		"/api/v3/account/info",
		"/api/v2/spot/account/info",
		"/api/v3/account/assets",
		"/api/v2/spot/account/assets",
		"/api/v2/mix/account/accounts",
		"/api/v3/trade/fills",
		"/api/v2/spot/trade/fills"
	]),
	binance: /* @__PURE__ */ new Set([
		"/fapi/v1/income",
		"/fapi/v1/userTrades",
		"/sapi/v1/account/apiRestrictions",
		"/fapi/v3/positionRisk",
		"/api/v3/account",
		"/sapi/v1/asset/get-funding-asset",
		"/fapi/v2/balance",
		"/sapi/v1/simple-earn/flexible/position",
		"/sapi/v1/simple-earn/locked/position",
		"/api/v3/myTrades",
		"/eapi/v1/userTrades",
		"/eapi/v1/exerciseRecord",
		"/eapi/v1/position"
	])
};
/**
* Единственное исключение из «только GET»: баланс фандинга Binance отдаётся только на POST (это чтение, USER_DATA).
* Подпись и параметры — в адресе, тело пустое, как у GET.
*/
const POST_PATHS = /* @__PURE__ */ new Set(["/sapi/v1/asset/get-funding-asset"]);
/** Какие параметры можно передать бирже (всё остальное отбрасываем) */
const PARAMS = {
	bybit: /* @__PURE__ */ new Set([
		"category",
		"symbol",
		"startTime",
		"endTime",
		"limit",
		"cursor",
		"accountType",
		"coin",
		"index"
	]),
	bingx: /* @__PURE__ */ new Set([
		"symbol",
		"currency",
		"incomeType",
		"startTime",
		"endTime",
		"startTs",
		"endTs",
		"limit",
		"pageIndex",
		"pageSize"
	]),
	okx: /* @__PURE__ */ new Set([
		"instType",
		"instId",
		"after",
		"before",
		"limit"
	]),
	bitget: /* @__PURE__ */ new Set([
		"productType",
		"category",
		"symbol",
		"startTime",
		"endTime",
		"limit",
		"idLessThan",
		"cursor"
	]),
	binance: /* @__PURE__ */ new Set([
		"symbol",
		"incomeType",
		"startTime",
		"endTime",
		"limit",
		"fromId",
		"omitZeroBalances",
		"size",
		"current"
	])
};
/** Значения параметров (кроме курсора Bybit) — только безопасные символы: подпись совпадает с адресом без кодирования */
const SAFE_VALUE = /^[A-Za-z0-9_.-]{1,64}$/;
/** Где биржа: у Binance фьючерсы и права ключа — на разных адресах; OKX — три региона (общий, Европа, США) */
function hostsFor(exchange, path) {
	switch (exchange) {
		case "bybit": return ["https://api.bybit.com"];
		case "bingx": return ["https://open-api.bingx.com"];
		case "okx": return [
			"https://www.okx.com",
			"https://eea.okx.com",
			"https://us.okx.com"
		];
		case "bitget": return ["https://api.bitget.com"];
		case "binance":
			if (path.startsWith("/eapi/")) return ["https://eapi.binance.com"];
			return [path.startsWith("/sapi/") || path.startsWith("/api/") ? "https://api.binance.com" : "https://fapi.binance.com"];
	}
}
/** Параметры → строка запроса Bybit (в том же порядке, в котором её подписываем) */
function buildQuery(params) {
	return Object.entries(params).filter(([k, v]) => PARAMS.bybit.has(k) && (typeof v === "string" || typeof v === "number") && String(v) !== "").map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&");
}
/** Разрешённые параметры биржи → пары [ключ, значение] (по алфавиту, если бирже нужен порядок) */
function pickParams(exchange, params, sorted = false) {
	const out = Object.entries(params ?? {}).filter(([k, v]) => PARAMS[exchange].has(k) && (typeof v === "string" || typeof v === "number") && SAFE_VALUE.test(String(v))).map(([k, v]) => [k, String(v)]);
	return sorted ? out.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0) : out;
}
const joinParams = (pairs) => pairs.map(([k, v]) => `${k}=${v}`).join("&");
async function hmac(secret, payload) {
	const enc = new TextEncoder();
	const key = await crypto.subtle.importKey("raw", enc.encode(secret), {
		name: "HMAC",
		hash: "SHA-256"
	}, false, ["sign"]);
	return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(payload)));
}
const hmacHex = async (secret, payload) => Array.from(await hmac(secret, payload), (b) => b.toString(16).padStart(2, "0")).join("");
const hmacBase64 = async (secret, payload) => btoa(String.fromCharCode(...await hmac(secret, payload)));
/** Подпись Bybit: HMAC-SHA256(секрет, timestamp + apiKey + recvWindow + queryString) в hex */
const bybitSignature = hmacHex;
/** Адреса Bybit, к которым функция пускает (оставлено для совместимости) */
const BYBIT_READ_PATHS = READ_PATHS.bybit;
/**
* Секрет из Vault → секрет и кодовая фраза.
* Ключи с кодовой фразой (OKX, Bitget) хранятся одной строкой JSON {"s": секрет, "p": фраза} (0018), остальные — как есть.
*/
function parseSecret(stored) {
	if (stored.startsWith("{")) try {
		const o = JSON.parse(stored);
		if (typeof o.s === "string") return {
			secret: o.s,
			passphrase: typeof o.p === "string" ? o.p : null
		};
	} catch {}
	return {
		secret: stored,
		passphrase: null
	};
}
const RECV_WINDOW = "10000";
/** Подписанный GET-запрос к бирже: адрес и заголовки. host — один из hostsFor() */
async function signRequest(exchange, cred, path, params, host = hostsFor(exchange, path)[0], now = Date.now()) {
	if (!READ_PATHS[exchange].has(path)) throw new Error("NOT_ALLOWED");
	const ts = String(now);
	switch (exchange) {
		case "bybit": {
			const query = buildQuery(params);
			const sign = await hmacHex(cred.secret, ts + cred.apiKey + RECV_WINDOW + query);
			return {
				url: `${host}${path}${query ? `?${query}` : ""}`,
				headers: {
					"X-BAPI-API-KEY": cred.apiKey,
					"X-BAPI-TIMESTAMP": ts,
					"X-BAPI-RECV-WINDOW": RECV_WINDOW,
					"X-BAPI-SIGN": sign
				}
			};
		}
		case "bingx": {
			const query = joinParams([...pickParams("bingx", params, true), ["timestamp", ts]]);
			return {
				url: `${host}${path}?${query}&signature=${await hmacHex(cred.secret, query)}`,
				headers: { "X-BX-APIKEY": cred.apiKey }
			};
		}
		case "binance": {
			const query = joinParams([
				...pickParams("binance", params),
				["recvWindow", RECV_WINDOW],
				["timestamp", ts]
			]);
			return {
				url: `${host}${path}?${query}&signature=${await hmacHex(cred.secret, query)}`,
				headers: { "X-MBX-APIKEY": cred.apiKey }
			};
		}
		case "okx": {
			const query = joinParams(pickParams("okx", params));
			const requestPath = `${path}${query ? `?${query}` : ""}`;
			const iso = new Date(now).toISOString();
			const sign = await hmacBase64(cred.secret, iso + "GET" + requestPath);
			return {
				url: `${host}${requestPath}`,
				headers: {
					"OK-ACCESS-KEY": cred.apiKey,
					"OK-ACCESS-SIGN": sign,
					"OK-ACCESS-TIMESTAMP": iso,
					"OK-ACCESS-PASSPHRASE": cred.passphrase ?? ""
				}
			};
		}
		case "bitget": {
			const query = joinParams(pickParams("bitget", params, true));
			const requestPath = `${path}${query ? `?${query}` : ""}`;
			const sign = await hmacBase64(cred.secret, ts + "GET" + requestPath);
			return {
				url: `${host}${requestPath}`,
				headers: {
					"ACCESS-KEY": cred.apiKey,
					"ACCESS-SIGN": sign,
					"ACCESS-TIMESTAMP": ts,
					"ACCESS-PASSPHRASE": cred.passphrase ?? "",
					locale: "en-US",
					"Content-Type": "application/json"
				}
			};
		}
	}
}
/** OKX: «такого ключа нет» — ключ создан в другом регионе (my.okx.com → eea.okx.com, app.okx.com → us.okx.com) */
const okxWrongRegion = (r) => r.json?.code === "50119";
/** На каком адресе OKX нашёлся ключ (на время жизни функции — чтобы не перебирать регионы на каждой странице) */
const okxHost = /* @__PURE__ */ new Map();
/**
* Запрос к бирже с подписью. Для OKX — сам находит регион ключа.
* Ошибки сети пробрасываются; ответ с ошибкой биржи (4xx с JSON) возвращается как есть — его разбирает модуль биржи.
*/
async function callExchange(exchange, cred, path, params, fetchFn = fetch) {
	const all = hostsFor(exchange, path);
	const known = exchange === "okx" ? okxHost.get(cred.apiKey) : void 0;
	const hosts = known ? [known, ...all.filter((h) => h !== known)] : all;
	let reply = null;
	for (const host of hosts) {
		const { url, headers } = await signRequest(exchange, cred, path, params, host);
		const res = await fetchFn(url, {
			method: POST_PATHS.has(path) ? "POST" : "GET",
			headers
		});
		const text = await res.text();
		let json = null;
		try {
			json = JSON.parse(text);
		} catch {}
		reply = {
			status: res.status,
			json,
			text
		};
		if (exchange !== "okx" || !okxWrongRegion(reply)) {
			if (exchange === "okx") okxHost.set(cred.apiKey, host);
			return reply;
		}
	}
	return reply;
}

// src/lib/import/twins.ts
const TWIN_WINDOW_MS = 18e4;
/** Позиция дольше этого — кусками не сравниваем (окно поиска было бы слишком большим) */
const MAX_POSITION_MS = 7776e6;
const close = (a, b, rel = .001) => a !== null && b !== null && Math.abs(a - b) <= Math.max(.02, Math.abs(a) * rel);
const toItem = (r) => {
	const t = Date.parse(r.exit_at);
	if (!Number.isFinite(t)) return null;
	const o = r.entry_at ? Date.parse(r.entry_at) : NaN;
	return {
		id: r.external_id,
		t,
		open: Number.isFinite(o) && o < t && t - o <= MAX_POSITION_MS ? o : null,
		sym: r.symbol.toUpperCase(),
		side: r.side,
		pnl: r.pnl,
		used: false,
		src: r
	};
};
/** Откуда сделка — по виду номера: «o:…» → o, «bn:…» → bn; записана руками — null */
const sourceOf = (id) => id ? id.split(":")[0] : null;
/** Номер — отпечаток строки файла, а не номер биржи */
const FILE_IDS = /* @__PURE__ */ new Set(["f", "h"]);
const SPOT = "s";
/** Совпали вход и выход по времени, цены и размер — та же сделка, даже если PnL чуть другой */
function sameDeal(a, b) {
	const near = (p, q, abs = 0) => p !== void 0 && q !== void 0 && Math.abs(Number(p) - Number(q)) <= Math.max(abs, Math.abs(Number(p)) * .003);
	const [p, q] = [a.src, b.src];
	return Math.abs(Date.parse(p.entry_at ?? "") - Date.parse(q.entry_at ?? "")) <= 18e4 && near(p.entry_price, q.entry_price) && near(p.exit_price, q.exit_price) && near(p.size_usd, q.size_usd, 10);
}
/** Спот по ключу и сделка другой природы (фьючерс по ключу) двойниками не бывают */
const spotApart = (x, y) => (x === SPOT || y === SPOT) && ![x, y].some((s) => s === null || FILE_IDS.has(s));
/** Могут ли эти две сделки быть одной и той же, пришедшей разными путями */
function canBeTwins(a, b) {
	const [x, y] = [sourceOf(a.id), sourceOf(b.id)];
	if (spotApart(x, y)) return false;
	if (x === null || x !== y) return true;
	if (!FILE_IDS.has(x)) return false;
	const same = (p, q) => p === void 0 || q === void 0 || Math.abs(Number(p) - Number(q)) <= Math.abs(Number(p)) * .001;
	const [p, q] = [a.src, b.src];
	const [inA, inB] = [Date.parse(p.entry_at ?? ""), Date.parse(q.entry_at ?? "")];
	return !(Math.abs(inA - inB) > 18e4) && same(p.entry_price, q.entry_price) && same(p.exit_price, q.exit_price) && same(p.size_usd, q.size_usd);
}
/**
* Куски внутри целой сделки, последний — в момент её закрытия, сумма PnL = PnL целой.
* Берём последние k кусков (частичные закрытия идут подряд перед полным): k = 2, 3, … пока сумма не сойдётся.
*/
function piecesOf(whole, pool) {
	if (whole.open === null || whole.pnl === null) return null;
	const inside = pool.filter((p) => !p.used && !spotApart(sourceOf(p.id), sourceOf(whole.id)) && (sourceOf(p.id) !== sourceOf(whole.id) || FILE_IDS.has(sourceOf(p.id) ?? "")) && p.sym === whole.sym && p.side === whole.side && p.pnl !== null && p.t >= whole.open - 18e4 && p.t <= whole.t + 18e4).sort((a, b) => a.t - b.t);
	if (inside.length < 2 || Math.abs(inside[inside.length - 1].t - whole.t) > 18e4) return null;
	let sum = 0;
	for (let k = 1; k <= inside.length; k++) {
		sum += inside[inside.length - k].pnl;
		if (k >= 2 && close(whole.pnl, sum, .002)) return inside.slice(inside.length - k);
	}
	return null;
}
/** external_id новых сделок, у которых уже есть записанный двойник (с другим номером или кусками) */
function findTwins(trades, existing) {
	const out = /* @__PURE__ */ new Set();
	if (trades.length && trades.every((t) => /^lt(f)?:/.test(t.external_id))) {
		const used = /* @__PURE__ */ new Set();
		for (const t of trades) {
			const prefix = t.external_id.startsWith("lt:") ? "ltf:" : "lt:";
			const hit = existing.find((r) => !used.has(r) && r.external_id?.startsWith(prefix) && r.symbol === t.symbol && r.side === t.side && Math.abs(Date.parse(r.exit_at) - Date.parse(t.exit_at)) < 1e3 && Math.abs(Date.parse(r.entry_at ?? "") - Date.parse(t.entry_at ?? "")) < 1e3 && [
				"entry_price",
				"exit_price",
				"size_usd"
			].every((k) => Math.abs(Number(t[k]) - Number(r[k])) <= Math.max(1e-10, Math.abs(Number(t[k])) * 1e-6)));
			if (hit) {
				used.add(hit);
				out.add(t.external_id);
			}
		}
		return out;
	}
	const ids = new Set(trades.map((t) => t.external_id));
	const pool = existing.filter((r) => !r.external_id || !ids.has(r.external_id)).map(toItem).filter((x) => x !== null);
	const fresh = trades.map(toItem).filter((x) => x !== null);
	for (const n of fresh) {
		const hit = pool.find((r) => !r.used && r.sym === n.sym && r.side === n.side && Math.abs(r.t - n.t) <= 18e4 && canBeTwins(n, r) && (close(r.pnl, n.pnl) || [n, r].some((x) => sourceOf(x.id) === SPOT) && sameDeal(n, r)));
		if (hit) {
			hit.used = true;
			n.used = true;
			out.add(n.id);
		}
	}
	for (const whole of pool) {
		if (whole.used) continue;
		const pieces = piecesOf(whole, fresh);
		if (!pieces) continue;
		whole.used = true;
		for (const p of pieces) {
			p.used = true;
			out.add(p.id);
		}
	}
	for (const whole of fresh) {
		if (whole.used) continue;
		const pieces = piecesOf(whole, pool);
		if (!pieces) continue;
		for (const p of pieces) p.used = true;
		whole.used = true;
		out.add(whole.id);
	}
	return out;
}
/** Окно времени, в котором искать двойников у этих сделок (от самого раннего открытия; null — сделок нет) */
function twinRange(trades) {
	const ts = trades.map((t) => Date.parse(t.exit_at)).filter(Number.isFinite);
	if (!ts.length) return null;
	const opens = trades.map((t) => t.entry_at ? Date.parse(t.entry_at) : NaN).filter((x) => Number.isFinite(x));
	const from = Math.min(...ts, ...opens.filter((o) => Math.min(...ts) - o <= MAX_POSITION_MS)) - TWIN_WINDOW_MS;
	return {
		from: new Date(from).toISOString(),
		to: new Date(Math.max(...ts) + MAX_POSITION_MS + TWIN_WINDOW_MS).toISOString()
	};
}

export { HISTORY_BY_PAIR, READ_PATHS, SyncError, buildQuery, bybitSignature, callExchange, fetchBalances, fetchSpotFills, findTwins, isCex, parseSecret, runSync, syncSpotTrades, toSyncError, twinRange, withSpot };