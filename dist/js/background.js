/******/ (() => { // webpackBootstrap
/******/ 	var __webpack_modules__ = ({

/***/ "./src/ts/Config.ts"
/*!**************************!*\
  !*** ./src/ts/Config.ts ***!
  \**************************/
(__unused_webpack_module, __webpack_exports__, __webpack_require__) {

"use strict";
__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   Config: () => (/* binding */ Config)
/* harmony export */ });
/* harmony import */ var webextension_polyfill__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(/*! webextension-polyfill */ "../../PixivBatchDownloader/node_modules/webextension-polyfill/dist/browser-polyfill.js");
/* harmony import */ var webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default = /*#__PURE__*/__webpack_require__.n(webextension_polyfill__WEBPACK_IMPORTED_MODULE_0__);

// 定义一些预设配置和运行时的常量
// 用户无法通过设置面板修改这里的配置
class Config {
    /**程序名 */
    static appName = 'Powerful Pixiv Downloader';
    /**下载器储存设置时使用的 key name */
    static settingStoreName = 'xzSetting';
    /**使用输出面板显示内容时，如果文件数量大于这个值，就不再显示内容，而是保存到 txt 文件 */
    static outputMax = 5000;
    /**同时下载的文件数量的最大值 */
    static downloadThreadMax = 6;
    /**下载某个文件出错时，最大重试次数 */
    static retryMax = 10;
    /**作品类型所对应的字符串名称 */
    static worksTypeName = ['Illustration', 'Manga', 'Ugoira', 'Novel'];
    /**下载器可以把动图保存为的所有格式，也是扩展名 */
    static allUgoiraFormats = [
        'webm',
        'webp',
        'gif',
        'apng',
        'zip',
        'ugoira',
    ];
    /**下载器可以把小说保存为的所有格式，也是扩展名 */
    static allNovelFormats = ['txt', 'epub'];
    /**按收藏数量过滤作品时，预设的最大收藏数量 */
    static BookmarkCountLimit = 9999999;
    /**Pixiv 作品总数量上限 */
    static worksNumberLimit = 9999999999;
    /**当抓取被 pixiv 限制，返回了空数据时，等待这个时间之后再继续抓取 */
    static retryTime = 200000;
    static isMac = /Mac|iPod|iPhone|iPad/.test(navigator.platform);
    static isWin = /Win/.test(navigator.platform);
    /**浏览器是否处于移动端模式 */
    static mobile = navigator.userAgent.includes('Mobile');
    /**检测 Firefox 浏览器 */
    static isFirefox = navigator.userAgent.includes('Firefox');
    /** Firefox Android 上不支持 downloads API（调用 downloads.download 等方法会抛出 "Not implemented" 错误），此时需要使用 a 标签来下载文件 */
    static downloadsAPIDisabled = this.isFirefox && this.mobile;
    static sendBlob = this.isFirefox;
    /** 在 Chrome 的隐私窗口里下载时，需要把 blob 对象转换为 dataURL 发送给后台。
     * 不能直接传递 blob，因为这样后台 service worker 里接收时变成了空对象，无法使用。
     * 我试了转换为 ArrayBuffer 同样不能传递，估计是因为不能被 JSON 序列化导致的。
     * 所以需要转换为 dataURL 再发送
     */
    static sendDataURL = !this.isFirefox && (webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().extension).inIncognitoContext;
    /**ImageViewer 生成的 li 元素的 className */
    static ImageViewerLI = 'xz-thumb-li';
    /** 图像作品的默认命名规则 */
    static defaultNameRuleForArtwork = 'pixiv/{user}-{user_id}/{id}-{title}';
    /** 小说的默认命名规则 */
    static defaultNameRuleForNovel = '{follow_artwork}';
    static whatIsNewFlagDefault = 'xuejian&saber';
    /** 如果作品含有这些标签，就认为它是原创作品 */
    static originalTags = [
        '原创',
        '原創',
        '創作',
        'オリジナル',
        'Original',
        'original',
        'Creation',
        'creation',
        '창작',
        '오리지널',
        'Asli',
        'ออริจินัล',
        'Оригинал',
    ];
    /** 如果作品含有这些标签，就认为它是 AI 生成的作品 */
    static AITags = [
        'AI生成',
        'AI-generated',
        'AIイラスト',
        'AI生成作品',
        'AI 画作',
        'AI生成イラスト',
        'AI 생성',
        'сгенерированный ИИ',
        'สร้างโดย AI',
        'Janaan AI',
    ];
    static AITagsLower = Config.AITags.map((tag) => tag.toLowerCase());
}



/***/ },

/***/ "./src/ts/crawl/CrawlRatePolicy.ts"
/*!*****************************************!*\
  !*** ./src/ts/crawl/CrawlRatePolicy.ts ***!
  \*****************************************/
(__unused_webpack_module, __webpack_exports__, __webpack_require__) {

"use strict";
__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   CRAWL_RATE_PORT: () => (/* binding */ CRAWL_RATE_PORT),
/* harmony export */   FAST_ALLOWANCE_WORKS: () => (/* binding */ FAST_ALLOWANCE_WORKS),
/* harmony export */   FAST_TO_PACED_THRESHOLD: () => (/* binding */ FAST_TO_PACED_THRESHOLD),
/* harmony export */   PACED_INTERVAL_MS: () => (/* binding */ PACED_INTERVAL_MS),
/* harmony export */   SESSION_TTL_MS: () => (/* binding */ SESSION_TTL_MS),
/* harmony export */   UNKNOWN_ACCOUNT: () => (/* binding */ UNKNOWN_ACCOUNT),
/* harmony export */   expireCrawls: () => (/* binding */ expireCrawls),
/* harmony export */   finishCrawl: () => (/* binding */ finishCrawl),
/* harmony export */   permitCrawl: () => (/* binding */ permitCrawl),
/* harmony export */   readCrawlRateState: () => (/* binding */ readCrawlRateState),
/* harmony export */   registerCrawl: () => (/* binding */ registerCrawl),
/* harmony export */   snapshotCrawl: () => (/* binding */ snapshotCrawl)
/* harmony export */ });
/** 快速抓取预算；与 v1 的模式切换阈值保持独立。 */
const FAST_ALLOWANCE_WORKS = 100;
/** v1 单次抓取超过此数量时立即采用限速模式。 */
const FAST_TO_PACED_THRESHOLD = 50;
/** 同一账号的限速作品请求启动间隔。 */
const PACED_INTERVAL_MS = 1800;
/** 长时间未注册或申请许可的会话失效；保留账号屏障。 */
const SESSION_TTL_MS = 5 * 60 * 1000;
/** PPBD 元数据限速专用端口。 */
const CRAWL_RATE_PORT = 'ppbd-crawl-rate';
/** 无法识别登录账号时仍共用稳定作用域。 */
const UNKNOWN_ACCOUNT = 'unknown-account';
/** 在持有 worker 串行锁时注册；重连不能重置预算或模式。 */
function registerCrawl(state, id, account, tabId, workCount, now = Date.now()) {
    expireCrawls(state, now);
    if (state.sessions[id]) {
        const existing = state.sessions[id];
        if (existing.account !== account || existing.tabId !== tabId)
            throw new Error('Crawl session ownership mismatch');
        existing.workCount = Math.max(existing.workCount, workCount);
        if (workCount > FAST_TO_PACED_THRESHOLD)
            promoteCrawl(existing, 'work-count-threshold');
        existing.expiresAt = now + SESSION_TTL_MS;
    }
    else {
        state.sessions[id] = {
            account,
            tabId,
            paced: workCount > FAST_TO_PACED_THRESHOLD ||
                (state.nextAt[account] || 0) > now ||
                Object.values(state.sessions).some((s) => s.account === account),
            workCount,
            reason: workCount > FAST_TO_PACED_THRESHOLD
                ? 'work-count-threshold'
                : Object.values(state.sessions).some((s) => s.account === account)
                    ? 'concurrent-crawl'
                    : (state.nextAt[account] || 0) > now
                        ? 'recent-account-activity'
                        : 'sole-fast-crawl',
            started: 0,
            expiresAt: now + SESSION_TTL_MS,
        };
    }
    // 并发或重连注册时，同账号所有存活会话立即进入限速模式。
    const sessions = Object.values(state.sessions).filter((session) => session.account === account);
    if (sessions.length > 1) {
        for (const session of sessions)
            promoteCrawl(session, 'concurrent-crawl');
    }
}
/** 不预订未来许可；实际授予时持久化下一次最早启动时间。 */
function permitCrawl(state, id, now) {
    expireCrawls(state, now);
    const session = state.sessions[id];
    if (!session)
        throw new Error('Crawl session no longer active');
    session.expiresAt = now + SESSION_TTL_MS;
    if (session.started >= FAST_ALLOWANCE_WORKS)
        promoteCrawl(session, 'fast-allowance-exhausted');
    const next = Math.max(state.nextAt[session.account] || 0, (state.lastAt[session.account] ?? -PACED_INTERVAL_MS) + PACED_INTERVAL_MS);
    if (session.paced) {
        const waiting = (state.waiting[session.account] ||= []);
        if (!waiting.includes(id))
            waiting.push(id);
        if (next > now || waiting[0] !== id)
            return { granted: false, retryAfterMs: Math.max(0, next - now) };
        waiting.shift();
        if (!waiting.length)
            delete state.waiting[session.account];
    }
    session.started++;
    state.lastAt[session.account] = now;
    state.nextAt[session.account] = now + PACED_INTERVAL_MS;
    return { granted: true, retryAfterMs: 0 };
}
/** 完成或关闭标签页时撤销会话和等待位置，保留账号屏障。 */
function finishCrawl(state, id) {
    delete state.sessions[id];
    pruneWaiting(state);
}
/** 清除已撤销、跨账号或非限速会话，保持存活会话的顺序。 */
function pruneWaiting(state) {
    for (const [account, ids] of Object.entries(state.waiting)) {
        const live = ids.filter((id) => state.sessions[id]?.account === account && state.sessions[id].paced);
        if (live.length)
            state.waiting[account] = live;
        else
            delete state.waiting[account];
    }
}
/** 过期仅撤销会话，不能删除最近许可留下的账号屏障。 */
function expireCrawls(state, now) {
    for (const [id, session] of Object.entries(state.sessions)) {
        if (session.expiresAt <= now)
            delete state.sessions[id];
    }
    pruneWaiting(state);
}
/** 检查持久化对象，拒绝损坏状态以免绕过账号屏障。 */
function readCrawlRateState(value, now) {
    if (value === undefined)
        return { sessions: {}, nextAt: {}, lastAt: {}, waiting: {} };
    if (!isRecord(value) || !isRecord(value.sessions))
        throw new Error('Invalid crawl rate state');
    const nextAt = readTimes(value.nextAt);
    // 旧版本没有 lastAt 时从已持久化的 nextAt 恢复。
    const lastAt = value.lastAt === undefined ? {} : readTimes(value.lastAt);
    const sessions = Object.create(null);
    for (const [id, entry] of Object.entries(value.sessions)) {
        if (!isRecord(entry) ||
            typeof entry.account !== 'string' ||
            !Number.isInteger(entry.tabId) ||
            typeof entry.tabId !== 'number' ||
            typeof entry.paced !== 'boolean' ||
            typeof entry.started !== 'number' ||
            !Number.isSafeInteger(entry.started) ||
            entry.started < 0 ||
            (entry.workCount !== undefined &&
                (typeof entry.workCount !== 'number' ||
                    !Number.isFinite(entry.workCount) ||
                    entry.workCount < 0)) ||
            (entry.reason !== undefined && typeof entry.reason !== 'string') ||
            (entry.expiresAt !== undefined &&
                (typeof entry.expiresAt !== 'number' ||
                    !Number.isFinite(entry.expiresAt))))
            throw new Error('Invalid crawl rate session');
        sessions[id] = {
            account: entry.account,
            tabId: entry.tabId,
            // 旧记录缺少遥测字段时无法证明快速资格，保守恢复为限速。
            paced: entry.paced || entry.workCount === undefined || !entry.reason,
            workCount: typeof entry.workCount === 'number' ? entry.workCount : entry.started,
            reason: entry.workCount !== undefined &&
                typeof entry.reason === 'string' &&
                entry.reason
                ? entry.reason
                : 'legacy-state-unknown',
            started: entry.started,
            expiresAt: typeof entry.expiresAt === 'number'
                ? entry.expiresAt
                : now + SESSION_TTL_MS,
        };
    }
    // 旧状态尚无队列；损坏的队列必须拒绝，不能跳过等待者。
    const waiting = Object.create(null);
    if (value.waiting !== undefined) {
        if (!isRecord(value.waiting))
            throw new Error('Invalid crawl rate queue');
        for (const [account, ids] of Object.entries(value.waiting)) {
            if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string'))
                throw new Error('Invalid crawl rate queue');
            waiting[account] = [...new Set(ids)];
        }
    }
    const state = { sessions, nextAt, lastAt, waiting };
    expireCrawls(state, now);
    return state;
}
/** unknown 对象缩窄后才能读取字段。 */
function isRecord(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}
/** 复制时间屏障并验证所有值。 */
function readTimes(value) {
    if (!isRecord(value))
        throw new Error('Invalid crawl rate timestamps');
    const result = Object.create(null);
    for (const [account, time] of Object.entries(value)) {
        if (typeof time !== 'number' || !Number.isFinite(time) || time < 0)
            throw new Error('Invalid crawl rate timestamp');
        result[account] = time;
    }
    return result;
}
/** 保持限速模式；显式数量/额度原因优先于并发和近期活动。 */
function promoteCrawl(session, reason) {
    const explicit = (value) => value === 'work-count-threshold' || value === 'fast-allowance-exhausted';
    if (!session.paced ||
        (!explicit(session.reason) &&
            (explicit(reason) || reason === 'concurrent-crawl')))
        session.reason = reason;
    session.paced = true;
}
/** 只读会话和账号聚合；清理过期记录但不续期或预订许可。 */
function snapshotCrawl(state, id, tabId, now) {
    expireCrawls(state, now);
    const session = state.sessions[id];
    if (!session || session.tabId !== tabId)
        throw new Error('Crawl session ownership lost');
    const sessions = Object.values(state.sessions).filter((s) => s.account === session.account);
    return {
        policy: {
            accountId: session.account,
            workCount: session.workCount,
            fastAllowanceWorks: FAST_ALLOWANCE_WORKS,
            switchThresholdWorks: FAST_TO_PACED_THRESHOLD,
            pacedIntervalMs: PACED_INTERVAL_MS,
            mode: session.paced ? 'paced' : 'fast',
            reason: session.reason,
        },
        activeCrawls: sessions.length,
        pacedCrawls: sessions.filter((s) => s.paced).length,
        waitingCrawls: state.waiting[session.account]?.length || 0,
    };
}


/***/ },

/***/ "./src/ts/download/DiagnosticSerialization.ts"
/*!****************************************************!*\
  !*** ./src/ts/download/DiagnosticSerialization.ts ***!
  \****************************************************/
(__unused_webpack_module, __webpack_exports__, __webpack_require__) {

"use strict";
__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   diagnosticBytes: () => (/* binding */ diagnosticBytes),
/* harmony export */   diagnosticLimits: () => (/* binding */ diagnosticLimits),
/* harmony export */   diagnosticRecord: () => (/* binding */ diagnosticRecord),
/* harmony export */   diagnosticSample: () => (/* binding */ diagnosticSample),
/* harmony export */   diagnosticText: () => (/* binding */ diagnosticText),
/* harmony export */   trimDiagnosticEvents: () => (/* binding */ trimDiagnosticEvents)
/* harmony export */ });
/** 诊断专用的 UTF-8 JSON 字节预算，不影响下载数据和自动化轮询。 */
const diagnosticLimits = {
    detail: 2048,
    entry: 4096,
    collection: 24 * 1024,
    page: 96 * 1024,
    worker: 96 * 1024,
    report: 200 * 1024,
    retention: 512 * 1024,
    string: 1024,
    entries: 240,
};
/** 计算已经过安全复制的数据的 UTF-8 JSON 字节数。 */
function diagnosticBytes(value) {
    try {
        return new TextEncoder().encode(JSON.stringify(value)).byteLength;
    }
    catch {
        return Infinity;
    }
}
/** 按 JSON 编码后的 UTF-8 字节截断文本，且不拆开代理对。 */
function diagnosticText(text, byteLimit = diagnosticLimits.string) {
    if (text.length <= byteLimit && diagnosticBytes(text) <= byteLimit)
        return text;
    let low = 0;
    let high = Math.min(text.length, byteLimit);
    while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (diagnosticBytes(text.slice(0, middle)) + 3 <= byteLimit)
            low = middle;
        else
            high = middle - 1;
    }
    if (low > 0 && /[\uD800-\uDBFF]/.test(text[low - 1]))
        low--;
    return text.slice(0, low) + '…';
}
/** 深复制诊断对象并限制深度、节点、文本和总字节；不执行自定义 toJSON。 */
function diagnosticRecord(source, byteLimit = diagnosticLimits.detail) {
    // 留出固定空间记录截断与序列化失败信息。
    let remaining = byteLimit - 256;
    let truncatedValues = 0;
    let serializationErrors = 0;
    let nodes = 0;
    const ancestors = new WeakSet();
    const copy = (value, depth) => {
        if (remaining < 8 || ++nodes > 32768 || depth > 8) {
            truncatedValues++;
            remaining -= 4;
            return null;
        }
        if (typeof value === 'string') {
            const text = diagnosticText(value, Math.min(remaining, diagnosticLimits.string));
            if (text !== value)
                truncatedValues++;
            remaining -= diagnosticBytes(text);
            return text;
        }
        if (value === undefined) {
            remaining -= 4;
            return null;
        }
        if (value === null ||
            typeof value === 'boolean' ||
            typeof value === 'number') {
            remaining -= diagnosticBytes(value);
            return value;
        }
        if (typeof value !== 'object' || ancestors.has(value)) {
            serializationErrors++;
            remaining -= 4;
            return null;
        }
        ancestors.add(value);
        remaining -= 2;
        const result = Object.create(null);
        const array = [];
        try {
            if (Array.isArray(value)) {
                for (let i = 0; i < value.length; i++) {
                    if (remaining < 16 || i >= diagnosticLimits.entries) {
                        truncatedValues += value.length - i;
                        break;
                    }
                    remaining--;
                    try {
                        array.push(copy(value[i], depth + 1));
                    }
                    catch {
                        serializationErrors++;
                        remaining -= 4;
                        array.push(null);
                    }
                }
            }
            else {
                let count = 0;
                for (const key in value) {
                    if (!Object.prototype.hasOwnProperty.call(value, key))
                        continue;
                    const keyBytes = key.length > remaining ? Infinity : diagnosticBytes(key);
                    if (remaining < keyBytes + 16 || ++count > diagnosticLimits.entries) {
                        truncatedValues++;
                        break;
                    }
                    remaining -= keyBytes + 2;
                    try {
                        result[key] = copy(value[key], depth + 1);
                    }
                    catch {
                        serializationErrors++;
                        remaining -= 4;
                        result[key] = null;
                    }
                }
            }
        }
        catch {
            serializationErrors++;
        }
        ancestors.delete(value);
        return Array.isArray(value) ? array : result;
    };
    const value = copy(source, 0);
    const result = value && typeof value === 'object' && !Array.isArray(value)
        ? value
        : {};
    result.diagnosticSerialization = {
        byteLimit,
        truncatedValues,
        serializationErrors,
    };
    return result;
}
/** 从迭代器提取有字节上限的详情，并保留准确的总数和省略数量。 */
function diagnosticSample(values, total, byteLimit = diagnosticLimits.collection) {
    const items = [];
    let bytes = 2;
    for (const value of values) {
        const item = diagnosticRecord(value, diagnosticLimits.entry);
        const size = diagnosticBytes(item) + 1;
        if (bytes + size > byteLimit || items.length >= diagnosticLimits.entries)
            break;
        items.push(item);
        bytes += size;
    }
    return { items, total, omitted: total - items.length };
}
/** 两端只追加独立快照。仅记住快照的编码长度，移除事件即可回收。 */
const eventBytes = new WeakMap();
/** 原地收缩最近事件环，同时约束条数与序列化字节。 */
function trimDiagnosticEvents(events) {
    let bytes = 2;
    let start = events.length;
    while (start > 0 && events.length - start < diagnosticLimits.entries) {
        const event = events[start - 1];
        let size = eventBytes.get(event);
        if (size === undefined) {
            size = diagnosticBytes(event) + 1;
            eventBytes.set(event, size);
        }
        if (bytes + size > diagnosticLimits.collection)
            break;
        bytes += size;
        start--;
    }
    if (start)
        events.splice(0, start);
    return start;
}


/***/ },

/***/ "./src/ts/download/MissingAssets.ts"
/*!******************************************!*\
  !*** ./src/ts/download/MissingAssets.ts ***!
  \******************************************/
(__unused_webpack_module, __webpack_exports__, __webpack_require__) {

"use strict";
__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   assetKey: () => (/* binding */ assetKey),
/* harmony export */   assetScope: () => (/* binding */ assetScope),
/* harmony export */   missingAssetRequest: () => (/* binding */ missingAssetRequest),
/* harmony export */   missingLifetime: () => (/* binding */ missingLifetime)
/* harmony export */ });
/** 只有页面明确声明未登录时才允许独立的访客记录，不能把未知账号当作访客。 */
function assetScope(account) {
    if (typeof account !== 'string')
        return '';
    if (/^[1-9]\d*$/.test(account))
        return account;
    if (account !== '' ||
        typeof document === 'undefined' ||
        document.location?.hostname !== 'www.pixiv.net')
        return '';
    const script = document.head?.querySelector('script#gtag-script')?.textContent;
    if (!script || script.length > 32768)
        return '';
    const login = [...script.matchAll(/"login"\s*:\s*"([^"]*)"/g)];
    const id = [...script.matchAll(/"user_id"\s*:\s*"([^"]*)"/g)];
    return login.length === 1 &&
        login[0][1] === 'no' &&
        id.length === 1 &&
        id[0][1] === ''
        ? 'signed-out'
        : '';
}
/** 只接受精确的 CDN 版本。不能把查询凭据或任意外部 URL 写入数据库。 */
function assetKey(asset) {
    if (!asset ||
        typeof asset.account !== 'string' ||
        (asset.account !== 'signed-out' && !/^[1-9]\d*$/.test(asset.account)) ||
        typeof asset.id !== 'string' ||
        !/^\d+_(?:p\d+|ugoira)$/.test(asset.id) ||
        typeof asset.url !== 'string' ||
        asset.url.length > 512 ||
        !/^https:\/\/i\.pximg\.net\/[\w/-]+\/\d{4}(?:\/\d\d){5}\/[\w-]+\.\w+$/.test(asset.url))
        return null;
    const basename = asset.url.slice(asset.url.lastIndexOf('/') + 1);
    if (!basename.startsWith(asset.id + '.') &&
        !basename.startsWith(asset.id + '_') &&
        !(asset.id.endsWith('_ugoira') &&
            basename.startsWith(asset.id) &&
            /^\d+x\d+\.zip$/.test(basename.slice(asset.id.length))))
        return null;
    return [asset.account, asset.id, asset.url];
}
/** 过期后重新探测；查询命中不延期。 */
const missingLifetime = 30 * 24 * 60 * 60 * 1000;
/** 扩展后台独享，避免网页写入假失败记录。 */
let database;
/** 独立建库，不升级或删除已有下载、断点续传数据。 */
function openFailures() {
    if (!database) {
        database = new Promise((resolve, reject) => {
            const req = indexedDB.open('PPBDMissingAssets', 1);
            req.onupgradeneeded = () => req.result.createObjectStore('missing').createIndex('expiry', 'expires');
            req.onsuccess = () => {
                const db = req.result;
                db.onversionchange = () => {
                    db.close();
                    database = undefined;
                };
                db.onclose = () => {
                    database = undefined;
                };
                resolve(db);
            };
            req.onerror = () => reject(req.error);
            req.onblocked = () => reject(new Error('Missing asset cache blocked'));
        }).catch((err) => {
            database = undefined;
            throw err;
        });
    }
    return database;
}
/** 写入等到事务提交。每次写入仅增量淘汰少量过期记录。 */
async function missingAssetRequest(asset, write) {
    const key = assetKey(asset);
    if (!key)
        return false;
    const db = await openFailures();
    const now = Date.now();
    return new Promise((resolve, reject) => {
        const tx = db.transaction('missing', write ? 'readwrite' : 'readonly');
        const store = tx.objectStore('missing');
        let found = false;
        tx.onabort = () => reject(tx.error);
        tx.oncomplete = () => resolve(found);
        if (!write) {
            const req = store.get(key);
            req.onsuccess = () => {
                const row = req.result;
                found =
                    row?.status === 404 &&
                        row.seen <= now &&
                        row.expires === row.seen + missingLifetime &&
                        row.expires > now;
            };
            return;
        }
        store.put({ status: 404, seen: now, expires: now + missingLifetime }, key);
        const expired = store
            .index('expiry')
            .getAllKeys(IDBKeyRange.upperBound(now), 16);
        expired.onsuccess = () => {
            for (const k of expired.result)
                store.delete(k);
        };
        found = true;
    });
}


/***/ },

/***/ "./src/ts/serviceWorker/CheckDownloadCount.ts"
/*!****************************************************!*\
  !*** ./src/ts/serviceWorker/CheckDownloadCount.ts ***!
  \****************************************************/
(__unused_webpack_module, __webpack_exports__, __webpack_require__) {

"use strict";
__webpack_require__.r(__webpack_exports__);
/* harmony import */ var webextension_polyfill__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(/*! webextension-polyfill */ "../../PixivBatchDownloader/node_modules/webextension-polyfill/dist/browser-polyfill.js");
/* harmony import */ var webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default = /*#__PURE__*/__webpack_require__.n(webextension_polyfill__WEBPACK_IMPORTED_MODULE_0__);

// 这是一个 SW 脚本
// 每隔 24 小时查询一次下载记录数量，如果超过指定数量则向 Content Script 发送提示消息
// 不过 SW 被回收时不会检查，所以检查间隔经常会超过 24 小时
// 已知问题：查询下载记录时，Chrome 可以查询所有下载记录，但 Firefox 只会从活跃的下载记录里查询。
// 如果一些下载记录的时间较久，且文件已经不存在，那么 Firefox 通常不会返回它们，所以下载器查询不到这些记录
// 这意味着在 Firefox 上，查询结果的数量比实际数量少
// Firefox Android 不支持 downloads.search 方法（MDN 兼容性表中已标记为不支持，调用时会抛出 "Not implemented" 错误）
// 所以在 Firefox Android 上会跳过此检查，该提醒功能不可用，但不影响下载
const lastCheckKey = 'lastDownloadCountCheck';
const limit = 2000;
const interval = 24 * 60 * 60 * 1000;
// SW 每次启动时读取上一次检查到时间戳，如果超过 24 小时未检查则进行检查
setTimeout(async () => {
    const lastCheck = await loadLastCheckTime();
    const now = Date.now();
    if (!lastCheck || now - lastCheck.time > interval) {
        await queryDownloadCount();
    }
}, 5000);
// 检查下载记录数量是否超过指定值
async function queryDownloadCount() {
    try {
        const items = await webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().downloads.search({
            limit,
        });
        if (items.length >= limit) {
            await sendWarningToAllTabs();
        }
        // 无论是否触发警告，都保存本次检查时间戳
        await saveLastCheckTime();
    }
    catch (error) {
        // Firefox Android 不支持 downloads.search，调用时会抛出 "Not implemented" 错误
        // 此时跳过此检查，并保存检查时间戳，避免每次后台启动都重复报错
        if (error instanceof Error && error.message.includes('Not implemented')) {
            await saveLastCheckTime();
            return;
        }
        console.error('检查下载记录数量时出错', error);
    }
}
// 保存本次检查时间戳到 storage.local
async function saveLastCheckTime() {
    await webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().storage.local.set({
        [lastCheckKey]: {
            time: Date.now(),
        },
    });
}
// 从 storage.local 读取上次检查时间戳
async function loadLastCheckTime() {
    const result = (await webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().storage.local.get(lastCheckKey));
    return result[lastCheckKey] || null;
}
// 向前台标签页发送消息
async function sendWarningToAllTabs() {
    const message = {
        message: 'highDownloadCountWarning',
        data: { count: limit },
    };
    const tabs = await webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().tabs.query({
        url: 'https://*.pixiv.net/*',
    });
    for (const tab of tabs) {
        if (tab.id !== undefined) {
            try {
                webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().tabs.sendMessage(tab.id, message);
            }
            catch (_) {
                // 该标签页没有监听器（未注入 content script），忽略
            }
        }
    }
}


/***/ },

/***/ "./src/ts/serviceWorker/CrawlRateCoordinator.ts"
/*!******************************************************!*\
  !*** ./src/ts/serviceWorker/CrawlRateCoordinator.ts ***!
  \******************************************************/
(__unused_webpack_module, __webpack_exports__, __webpack_require__) {

"use strict";
__webpack_require__.r(__webpack_exports__);
/* harmony import */ var webextension_polyfill__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(/*! webextension-polyfill */ "../../PixivBatchDownloader/node_modules/webextension-polyfill/dist/browser-polyfill.js");
/* harmony import */ var webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default = /*#__PURE__*/__webpack_require__.n(webextension_polyfill__WEBPACK_IMPORTED_MODULE_0__);
/* harmony import */ var _crawl_CrawlRatePolicy__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(/*! ../crawl/CrawlRatePolicy */ "./src/ts/crawl/CrawlRatePolicy.ts");


/** 仅 PPBD 使用的持久化键。 */
const storageKey = 'ppbdCrawlRateV1';
/** 全部读改写操作共用串行锁，许可返回前必须持久化成功。 */
let queue = Promise.resolve();
/** session 不可用时退回 local；每次操作重新读取，避免失败污染缓存。 */
let storage = (webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().storage).session || (webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().storage).local;
/** 执行可恢复的存储操作。 */
async function useStorage(op) {
    try {
        return await op(storage);
    }
    catch (error) {
        if (storage === (webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().storage).local)
            throw error;
        storage = (webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().storage).local;
        return op(storage);
    }
}
/** 读取状态并串行持久化；存储失败绝不授予许可。 */
function mutate(op) {
    const result = queue.then(async () => {
        // local 镜像作为恢复基准，防止重启后 session 再次可用而遗漏旧 fallback 屏障。
        const localData = await webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().storage.local.get(storageKey);
        const sessionData = await useStorage((area) => area.get(storageKey));
        const data = localData[storageKey] !== undefined ? localData : sessionData;
        const state = (0,_crawl_CrawlRatePolicy__WEBPACK_IMPORTED_MODULE_1__.readCrawlRateState)(data[storageKey], Date.now());
        const reply = op(state);
        await webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().storage.local.set({ [storageKey]: state });
        await useStorage((area) => area.set({ [storageKey]: state }));
        return reply;
    });
    queue = result.catch(() => undefined);
    return result;
}
/** 导航/关闭撤销旧标签页全部会话；保留账号时间屏障。 */
function removeTab(tabId) {
    void mutate((state) => {
        for (const [id, session] of Object.entries(state.sessions)) {
            if (session.tabId === tabId)
                (0,_crawl_CrawlRatePolicy__WEBPACK_IMPORTED_MODULE_1__.finishCrawl)(state, id);
        }
    }).catch(console.warn);
}
webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().tabs.onRemoved.addListener(removeTab);
webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().tabs.onUpdated.addListener((tabId, change) => {
    if (change.status === 'loading' || change.discarded)
        removeTab(tabId);
});
webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().runtime.onConnect.addListener((port) => {
    if (port.name !== _crawl_CrawlRatePolicy__WEBPACK_IMPORTED_MODULE_1__.CRAWL_RATE_PORT)
        return;
    const tabId = port.sender?.tab?.id;
    if (tabId === undefined)
        return port.disconnect();
    let connected = true;
    port.onDisconnect.addListener(() => {
        connected = false;
    });
    port.onMessage.addListener((message) => {
        if (!message || typeof message !== 'object')
            return;
        const msg = message;
        if (typeof msg.id !== 'string' ||
            !msg.id ||
            typeof msg.request !== 'string')
            return;
        const id = msg.id;
        const result = mutate((state) => {
            if (!connected)
                throw new Error('Crawl document disconnected');
            if (msg.action === 'register') {
                if (typeof msg.workCount !== 'number' ||
                    !Number.isFinite(msg.workCount) ||
                    msg.workCount < 1)
                    throw new Error('Invalid work count');
                const account = typeof msg.account === 'string' && /^\d+$/.test(msg.account)
                    ? msg.account
                    : _crawl_CrawlRatePolicy__WEBPACK_IMPORTED_MODULE_1__.UNKNOWN_ACCOUNT;
                (0,_crawl_CrawlRatePolicy__WEBPACK_IMPORTED_MODULE_1__.registerCrawl)(state, id, account, tabId, msg.workCount, Date.now());
                return { granted: true };
            }
            if (state.sessions[id]?.tabId !== tabId)
                throw new Error('Crawl session ownership lost');
            if (msg.action === 'status')
                return { snapshot: (0,_crawl_CrawlRatePolicy__WEBPACK_IMPORTED_MODULE_1__.snapshotCrawl)(state, id, tabId, Date.now()) };
            if (msg.action === 'finish') {
                (0,_crawl_CrawlRatePolicy__WEBPACK_IMPORTED_MODULE_1__.finishCrawl)(state, id);
                return { granted: true };
            }
            if (msg.action !== 'permit')
                throw new Error('Unknown crawl action');
            return (0,_crawl_CrawlRatePolicy__WEBPACK_IMPORTED_MODULE_1__.permitCrawl)(state, id, Date.now());
        });
        void result.then((reply) => {
            if (connected)
                port.postMessage({ ...reply, request: msg.request });
        }, () => {
            if (connected)
                port.postMessage({
                    error: 'Crawl coordinator unavailable',
                    request: msg.request,
                });
        });
    });
});


/***/ },

/***/ "./src/ts/serviceWorker/DownloadWorkerDiagnostics.ts"
/*!***********************************************************!*\
  !*** ./src/ts/serviceWorker/DownloadWorkerDiagnostics.ts ***!
  \***********************************************************/
(__unused_webpack_module, __webpack_exports__, __webpack_require__) {

"use strict";
__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   downloadWorkerDiagnostics: () => (/* binding */ downloadWorkerDiagnostics)
/* harmony export */ });
/* harmony import */ var webextension_polyfill__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(/*! webextension-polyfill */ "../../PixivBatchDownloader/node_modules/webextension-polyfill/dist/browser-polyfill.js");
/* harmony import */ var webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default = /*#__PURE__*/__webpack_require__.n(webextension_polyfill__WEBPACK_IMPORTED_MODULE_0__);
/* harmony import */ var _download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(/*! ../download/DiagnosticSerialization */ "./src/ts/download/DiagnosticSerialization.ts");


/** worker 诊断只保留有限活动任务和最近有事件的标签页。 */
const ACTIVE_LIMIT = 256;
/** worker 历史事件最多保留的标签页数。 */
const TAB_LIMIT = 32;
/** 待持久化报告最多排队数量，避免存储阻塞时积压。 */
const PENDING_LIMIT = 8;
/** 持久化保留的疑似卡住报告数量。 */
const REPORT_LIMIT = 20;
/** 疑似卡住报告的 storage.local 键名。 */
const REPORT_STORAGE_KEY = 'downloadHangDiagnostics';
/** 跟踪 service worker 下载阶段并持久化异常诊断报告。 */
class DownloadWorkerDiagnostics {
    /** 当前仍在 worker 中活动的诊断任务。 */
    active = new Map();
    /** 按标签页保存的有界 worker 诊断事件。 */
    events = new Map();
    /** 串行化持久化报告的队列，防止并发读改写丢失数据。 */
    persistQueue = Promise.resolve();
    /** 当前等待持久化的报告数量。 */
    pendingReports = 0;
    /** 容量限制移除的活动诊断任务总数。 */
    evictedTasks = 0;
    /** 各标签页已被事件环省略的记录数量。 */
    omittedEvents = new Map();
    /** 记录 worker 侧任务进入新的诊断阶段。 */
    enter(tabId, diagnosticId, stage, details = {}) {
        if (!diagnosticId)
            return;
        const key = `${tabId}:${diagnosticId}`;
        const previous = this.active.get(key);
        if (!previous && this.active.size >= ACTIVE_LIMIT) {
            this.active.delete(this.active.keys().next().value);
            this.evictedTasks++;
        }
        const task = {
            diagnosticId,
            tabId,
            workId: typeof details.workId === 'string'
                ? (0,_download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticText)(details.workId)
                : previous?.workId || '',
            fileName: typeof details.fileName === 'string'
                ? (0,_download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticText)(details.fileName)
                : previous?.fileName || '',
            stage: (0,_download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticText)(stage),
            stageAt: new Date().toISOString(),
            browserDownloadId: typeof details.browserDownloadId === 'number'
                ? details.browserDownloadId
                : previous?.browserDownloadId,
        };
        this.active.set(key, task);
        const events = this.events.get(tabId) || [];
        events.push({
            at: task.stageAt,
            diagnosticId,
            tabId,
            stage: (0,_download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticText)(stage),
            details: (0,_download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticRecord)(details),
        });
        this.omittedEvents.set(tabId, (this.omittedEvents.get(tabId) || 0) + (0,_download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.trimDiagnosticEvents)(events));
        this.events.delete(tabId);
        this.events.set(tabId, events);
        if (this.events.size > TAB_LIMIT) {
            const oldest = this.events.keys().next().value;
            this.events.delete(oldest);
            this.omittedEvents.delete(oldest);
        }
    }
    /** 记录最终 worker 阶段并移除活动任务。 */
    finish(tabId, diagnosticId, stage, details = {}) {
        if (!diagnosticId)
            return;
        this.enter(tabId, diagnosticId, stage, details);
        this.active.delete(`${tabId}:${diagnosticId}`);
    }
    /** 捕获指定标签页的 worker 状态及已知 Chrome 下载状态。 */
    async snapshot(tabId, bookkeeping = {}) {
        const tasks = [...this.active.values()].filter((task) => task.tabId === tabId);
        const active = (0,_download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticSample)(tasks.map((task) => ({ ...task })), tasks.length);
        const recent = (0,_download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticSample)((this.events.get(tabId) || []).slice().reverse(), (this.events.get(tabId) || []).length);
        // 在第一次异步查询前复制事件和账目，避免混入查询期间的新状态。
        const capturedBookkeeping = (0,_download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticRecord)(bookkeeping, _download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticLimits.collection);
        const downloads = [];
        for (const task of active.items) {
            if (typeof task.browserDownloadId !== 'number')
                continue;
            try {
                const [item] = await webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().downloads.search({
                    id: task.browserDownloadId,
                });
                downloads.push(item
                    ? {
                        diagnosticId: task.diagnosticId,
                        id: item.id,
                        filename: item.filename,
                        state: item.state,
                        paused: item.paused,
                        error: item.error,
                        bytesReceived: item.bytesReceived,
                        totalBytes: item.totalBytes,
                        startTime: item.startTime,
                        endTime: item.endTime,
                        exists: item.exists,
                    }
                    : {
                        diagnosticId: task.diagnosticId,
                        id: task.browserDownloadId,
                        missing: true,
                    });
            }
            catch (error) {
                downloads.push({
                    diagnosticId: task.diagnosticId,
                    id: task.browserDownloadId,
                    lookupError: String(error),
                });
            }
        }
        return (0,_download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticRecord)({
            capturedAt: new Date().toISOString(),
            active: active.items,
            activeTotal: active.total,
            activeOmitted: active.omitted,
            evictedTasks: this.evictedTasks,
            recentEvents: recent.items.reverse(),
            recentEventsOmitted: (this.omittedEvents.get(tabId) || 0) + recent.omitted,
            bookkeeping: capturedBookkeeping,
            downloads,
        }, _download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticLimits.worker);
    }
    /** 串行化读改写并按 UTF-8 JSON 字节淘汰旧报告；存储失败不影响下载。 */
    persist(tabId, report) {
        if (this.pendingReports >= PENDING_LIMIT) {
            return Promise.resolve({ stored: false, reason: 'diagnostic-queue-full' });
        }
        const entry = (0,_download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticRecord)({ tabId, storedAt: new Date().toISOString(), report }, _download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticLimits.report);
        this.pendingReports++;
        const write = async () => {
            try {
                const stored = await webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().storage.local.get(REPORT_STORAGE_KEY);
                const previous = Array.isArray(stored[REPORT_STORAGE_KEY])
                    ? stored[REPORT_STORAGE_KEY]
                    : [];
                const reports = [entry];
                // 计算完整 storage 对象的大小，包含键名、数组和封装信息。
                let bytes = (0,_download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticBytes)({ [REPORT_STORAGE_KEY]: reports });
                for (let i = previous.length - 1; i >= 0 && reports.length < REPORT_LIMIT; i--) {
                    const old = previous[i];
                    const bounded = (0,_download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticRecord)(old && typeof old === 'object' && !Array.isArray(old)
                        ? old
                        : { report: old }, _download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticLimits.report);
                    const size = (0,_download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticBytes)(bounded) + 1;
                    if (bytes + size > _download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_1__.diagnosticLimits.retention)
                        break;
                    reports.unshift(bounded);
                    bytes += size;
                }
                await webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().storage.local.set({ [REPORT_STORAGE_KEY]: reports });
                return { stored: true };
            }
            catch {
                // 不重试同一份大报告，也不让遥测异常拒绝原始下载消息。
                return { stored: false, reason: 'diagnostic-storage-unavailable' };
            }
            finally {
                this.pendingReports--;
            }
        };
        const result = this.persistQueue.then(write, write);
        this.persistQueue = result.then(() => undefined, () => undefined);
        return result;
    }
}
/** Service worker 侧下载诊断单例。 */
const downloadWorkerDiagnostics = new DownloadWorkerDiagnostics();



/***/ },

/***/ "./src/ts/serviceWorker/ManageFollowing.ts"
/*!*************************************************!*\
  !*** ./src/ts/serviceWorker/ManageFollowing.ts ***!
  \*************************************************/
(__unused_webpack_module, __webpack_exports__, __webpack_require__) {

"use strict";
__webpack_require__.r(__webpack_exports__);
/* harmony import */ var webextension_polyfill__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(/*! webextension-polyfill */ "../../PixivBatchDownloader/node_modules/webextension-polyfill/dist/browser-polyfill.js");
/* harmony import */ var webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default = /*#__PURE__*/__webpack_require__.n(webextension_polyfill__WEBPACK_IMPORTED_MODULE_0__);
/* harmony import */ var _backgroundAPI__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(/*! ./backgroundAPI */ "./src/ts/serviceWorker/backgroundAPI.ts");


// 这是一个 SW 脚本，用于保存、维护、派发用户的关注列表
class ManageFollowing {
    constructor() {
        this.restore();
        webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().runtime.onInstalled.addListener(async () => {
            // 每次更新或刷新扩展时尝试读取数据，如果数据不存在则储存初始数据
            const data = await webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().storage.local.get(this.store);
            if (data[this.store] === undefined ||
                Array.isArray(data[this.store]) === false) {
                this.storage();
            }
        });
        webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().runtime.onMessage.addListener((msg, sender) => {
            // 不处理的消息必须同步返回，否则 polyfill 会抢先用空 Promise 回应其他监听器。
            if (!this.isMsg(msg))
                return undefined;
            return this.handleMessage(msg, sender);
        });
        this.bindFollowingRequests();
    }
    /** 仅为关注列表消息保留异步处理与更新锁行为。 */
    async handleMessage(msg, sender) {
        if (msg.msg === 'requestFollowingData') {
            this.dispatchFollowingList(sender?.tab);
        }
        if (msg.msg === 'resetFollowingData') {
            this.clearData();
        }
        if (msg.msg === 'needUpdateFollowingData') {
            if (this.uploadStatus === 'locked') {
                // 查询上次执行更新任务的标签页还是否存在，如果不存在，
                // 则改为让这次发起请求的标签页执行更新任务
                const tabs = await this.findAllPixivTab();
                const find = tabs.find((tab) => tab.id === this.updateTaskTabID);
                if (!find) {
                    this.updateTaskTabID = sender.tab.id;
                }
                else {
                    // 如果上次执行更新任务的标签页依然存在，且状态锁定，则拒绝这次请求
                    return;
                }
            }
            else {
                this.updateTaskTabID = sender.tab.id;
            }
            this.uploadStatus = 'locked';
            webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().tabs.sendMessage(this.updateTaskTabID, {
                msg: 'updateFollowingData',
            });
        }
        if (msg.msg === 'setFollowingData') {
            // 当前台获取新的关注列表完成之后，会发送此消息。
            // 如果发送消息的页面和发起请求的页面是同一个，则解除锁定状态
            if (sender.tab.id === this.updateTaskTabID) {
                this.uploadStatus = 'idle';
            }
            // 不管数据是否来自于发起请求的页面都更新数据。因为有些操作可能会直接更新数据，没有事先请求批准的环节
            // set 操作不会被放入等待队列中，而且总是会被立即执行
            // 这是因为在请求数据的过程中可能产生了其他操作，set 操作的数据可能已经是旧的了
            // 所以需要先应用 set 里的数据，然后再执行其他操作，在旧数据的基础上进行修改
            await this.setData(msg.data);
            // 如果队列中没有等待的操作，则立即派发数据并储存数据
            // 如果有等待的操作，则不派发和储存数据，因为稍后队列执行完毕后也会派发和储存数据
            // 这是为了避免重复派发和储存数据，避免影响性能
            if (this.queue.length === 0) {
                this.dispatchFollowingList();
                this.storage();
            }
        }
    }
    /** 监听关注请求，并启动原有的队列与维护计时器。 */
    bindFollowingRequests() {
        // 监听用户新增或取消一个关注的请求
        // 由于某些逻辑相似，就添加到一个监听器里了
        webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().webRequest.onBeforeRequest.addListener((details) => {
            if (details.method === 'POST') {
                if (details?.requestBody?.formData) {
                    let operate = {
                        action: '',
                        loggedUserID: '',
                        userID: '',
                    };
                    // 检查数据格式是否是自己需要的，以防这个 URL 有其他用途
                    const formData = details.requestBody.formData;
                    if (details.url.endsWith('bookmark_add.php')) {
                        const check = formData.mode &&
                            formData.mode[0] === 'add' &&
                            formData.user_id &&
                            formData.user_id[0];
                        if (check) {
                            operate.action = 'add';
                            operate.userID = formData.user_id[0];
                        }
                        else {
                            return;
                        }
                    }
                    if (details.url.endsWith('rpc_group_setting.php')) {
                        const check = formData.mode &&
                            formData.mode[0] === 'del' &&
                            formData.type &&
                            formData.type[0] === 'bookuser' &&
                            formData.id &&
                            formData.id[0];
                        if (check) {
                            operate.action = 'remove';
                            operate.userID = formData.id[0];
                        }
                        else {
                            return;
                        }
                    }
                    // 获取发起请求的标签页里的登录的用户 ID
                    webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().tabs
                        .sendMessage(details.tabId, {
                        msg: 'getLoggedUserID',
                    })
                        .then((response) => {
                        if (response?.loggedUserID) {
                            operate.loggedUserID = response.loggedUserID;
                            this.queue.push(operate);
                            this.executionQueue();
                        }
                    });
                }
            }
        }, {
            urls: [
                'https://*.pixiv.net/bookmark_add.php',
                'https://*.pixiv.net/rpc_group_setting.php',
            ],
            types: ['xmlhttprequest'],
        }, ['requestBody']);
        setInterval(() => {
            this.executionQueue();
        }, 1000);
        this.checkDeadlock();
        this.clearUnusedData();
    }
    store = 'following';
    data = [];
    uploadStatus = 'idle';
    updateTaskTabID = 0;
    /**当 uploadStatus 为 locked 时，如果需要增加或删除某个关注的用户，则将其放入等待队列 */
    queue = [];
    /** 是否已完成 restore */
    restored = false;
    async restore() {
        if (this.uploadStatus !== 'idle') {
            return;
        }
        this.uploadStatus = 'loading';
        const obj = await webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().storage.local.get(this.store);
        if (obj[this.store] && Array.isArray(obj[this.store])) {
            this.data = obj[this.store];
            this.data.forEach((item) => {
                // followedUsersInfo 属性是在 18.4.0 版本添加的，在之前的版本里没有，所以需要添加它
                if (item.followedUsersInfo === undefined) {
                    item.followedUsersInfo = [];
                }
                // 18.3.1 版本添加了 deletedUsers 属性，但之后不再使用，所以需要移除它
                if (item.deletedUsers) {
                    delete item.deletedUsers;
                }
            });
            this.uploadStatus = 'idle';
            this.restored = true;
        }
    }
    /** 等待数据恢复完毕，然后再操作数据 */
    // SW 会在空闲 30 秒左右时被浏览器回收，当 SW 再次接到前台的消息时会被再次激活。
    // 此时需要等待数据恢复完毕再操作数据，否则会造成 BUG
    async waitRestored() {
        while (!this.restored) {
            await _backgroundAPI__WEBPACK_IMPORTED_MODULE_1__.backgroundAPI.sleep(100);
        }
    }
    /** 只接受本模块实际处理的消息；忽略空值、畸形数据和其他模块的协议。 */
    isMsg(msg) {
        if (!msg || typeof msg !== 'object' || !('msg' in msg))
            return false;
        if (msg.msg === 'requestFollowingData' ||
            msg.msg === 'resetFollowingData' ||
            msg.msg === 'needUpdateFollowingData')
            return true;
        if (msg.msg !== 'setFollowingData' || !('data' in msg))
            return false;
        const data = msg.data;
        return (!!data &&
            typeof data === 'object' &&
            'user' in data &&
            typeof data.user === 'string' &&
            'following' in data &&
            Array.isArray(data.following) &&
            'followedUsersInfo' in data &&
            Array.isArray(data.followedUsersInfo) &&
            'total' in data &&
            typeof data.total === 'number');
    }
    /**向前台脚本派发数据
     * 可以指定向哪个 tab 派发
     * 如果未指定 tab，则向所有的 pixiv 标签页派发
     */
    async dispatchFollowingList(tab) {
        await this.waitRestored();
        if (tab?.id) {
            webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().tabs.sendMessage(tab.id, {
                msg: 'dispatchFollowingData',
                data: this.data,
            });
        }
        else {
            const tabs = await this.findAllPixivTab();
            for (const tab of tabs) {
                webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().tabs.sendMessage(tab.id, {
                    msg: 'dispatchFollowingData',
                    data: this.data,
                });
            }
        }
    }
    storage() {
        return webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().storage.local.set({ following: this.data });
    }
    /**执行队列中的所有操作 */
    async executionQueue() {
        if (this.uploadStatus !== 'idle' || this.queue.length === 0) {
            return;
        }
        while (this.queue.length > 0) {
            // set 操作不会在此处执行
            const queue = this.queue.shift();
            await this.addOrRemoveOne(queue);
        }
        // 队列中的所有操作完成后，派发和储存数据
        this.dispatchFollowingList();
        this.storage();
    }
    async setData(data) {
        await this.waitRestored();
        const index = this.data.findIndex((following) => following.user === data.user);
        if (index > -1) {
            // 更新当前登录的用户的关注数据
            this.data[index].following = data.following;
            this.data[index].total = data.total;
            this.data[index].time = Date.now();
            // 历史关注数据采用追加模式，而非直接覆盖
            data.followedUsersInfo.forEach((newUserInfo) => {
                const oldUserInfo = this.data[index].followedUsersInfo.find((userInfo) => userInfo.id === newUserInfo.id);
                if (oldUserInfo) {
                    oldUserInfo.name = newUserInfo.name;
                    oldUserInfo.avatar = newUserInfo.avatar;
                    oldUserInfo.deleteByUser = false;
                    oldUserInfo.exist = true;
                }
                else {
                    this.data[index].followedUsersInfo.push(newUserInfo);
                }
            });
        }
        else {
            // 如果之前没有保存过当前登录的用户的关注数据，就新增一份数据
            this.data.push({
                user: data.user,
                following: data.following,
                followedUsersInfo: data.followedUsersInfo,
                total: data.total,
                time: Date.now(),
            });
        }
    }
    async addOrRemoveOne(operate) {
        const i = this.data.findIndex((following) => following.user === operate.loggedUserID);
        if (i === -1) {
            return;
        }
        if (operate.action === 'add') {
            this.data[i].following.push(operate.userID);
            this.data[i].total = this.data[i].total + 1;
            // 当用户手动关注一个用户时，需要把这个用户的信息添加到 followedUsersInfo 里
            const userInfo = this.data[i].followedUsersInfo.find((user) => user.id === operate.userID);
            if (!userInfo) {
                try {
                    const userData = await _backgroundAPI__WEBPACK_IMPORTED_MODULE_1__.backgroundAPI.getUserProfile(operate.userID, '0');
                    this.data[i].followedUsersInfo.push({
                        id: operate.userID,
                        name: userData.body.name || '',
                        avatar: userData.body.imageBig || userData.body.image || '',
                        deleteByUser: false,
                        exist: true,
                    });
                }
                catch (error) {
                    console.log(`addOrRemoveOne: 获取用户 ${operate.userID} 的信息时出错了`, error);
                }
            }
            else {
                userInfo.deleteByUser = false;
                userInfo.exist = true;
            }
        }
        else if (operate.action === 'remove') {
            // 更新关注列表和总数
            const index = this.data[i].following.findIndex((id) => id === operate.userID);
            if (index > -1) {
                this.data[i].following.splice(index, 1);
                this.data[i].total = this.data[i].total - 1;
            }
            // 更新 followedUsersInfo 里的状态
            const userInfo = this.data[i].followedUsersInfo.find((user) => user.id === operate.userID);
            if (userInfo) {
                userInfo.deleteByUser = true;
                userInfo.exist = true;
            }
        }
        else {
            return;
        }
        this.data[i].time = Date.now();
    }
    async findAllPixivTab() {
        const tabs = await webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().tabs.query({
            url: 'https://*.pixiv.net/*',
        });
        return tabs;
    }
    /**解除死锁
     * 一个标签页在执行更新任务时可能会被用户关闭，这会导致锁死
     * 定时检查执行更新任务的标签页是否还存在，如果不存在则解除死锁
     */
    checkDeadlock() {
        setInterval(async () => {
            if (this.uploadStatus === 'locked') {
                const tabs = await this.findAllPixivTab();
                const find = tabs.find((tab) => tab.id === this.updateTaskTabID);
                if (!find) {
                    this.uploadStatus = 'idle';
                }
            }
        }, 30000);
    }
    /**如果某个用户的关注数据 30 天没有修改过，则清除对应的数据 */
    clearUnusedData() {
        setInterval(() => {
            const day30ms = 2592000000;
            const beforeLen = this.data.length;
            this.data = this.data.filter((item) => Date.now() - item.time <= day30ms);
            if (this.data.length !== beforeLen) {
                this.dispatchFollowingList();
                this.storage();
            }
        }, 3600000);
    }
    clearData() {
        this.data = [];
        this.dispatchFollowingList();
        this.storage();
    }
}
new ManageFollowing();


/***/ },

/***/ "./src/ts/serviceWorker/SettingPersistence.ts"
/*!****************************************************!*\
  !*** ./src/ts/serviceWorker/SettingPersistence.ts ***!
  \****************************************************/
(__unused_webpack_module, __webpack_exports__, __webpack_require__) {

"use strict";
__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   handleSettingPatch: () => (/* binding */ handleSettingPatch)
/* harmony export */ });
/* harmony import */ var webextension_polyfill__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(/*! webextension-polyfill */ "../../PixivBatchDownloader/node_modules/webextension-polyfill/dist/browser-polyfill.js");
/* harmony import */ var webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default = /*#__PURE__*/__webpack_require__.n(webextension_polyfill__WEBPACK_IMPORTED_MODULE_0__);
/* harmony import */ var _Config__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(/*! ../Config */ "./src/ts/Config.ts");
/* harmony import */ var _setting_SettingPersistence__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(/*! ../setting/SettingPersistence */ "./src/ts/setting/SettingPersistence.ts");



/** 跨标签页串行合并设置，避免整个旧副本覆盖其他设置。 */
let queue = Promise.resolve();
/** 由唯一的 runtime 消息分发器调用，避免多个异步监听器争抢响应。 */
function handleSettingPatch(message) {
    if (!message || typeof message !== 'object')
        return;
    const msg = message;
    if (msg.msg !== _setting_SettingPersistence__WEBPACK_IMPORTED_MODULE_2__.SETTING_PATCH_MESSAGE)
        return;
    const result = queue.then(async () => {
        if (!msg.patch ||
            typeof msg.patch !== 'object' ||
            Array.isArray(msg.patch)) {
            throw new Error('Invalid settings patch');
        }
        const patch = msg.patch;
        const crawlPage = msg.crawlPage;
        if (crawlPage !== undefined &&
            (!Number.isInteger(crawlPage) || typeof crawlPage !== 'number')) {
            throw new Error('Invalid crawl page');
        }
        const data = await webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().storage.local.get(_Config__WEBPACK_IMPORTED_MODULE_1__.Config.settingStoreName);
        const next = (0,_setting_SettingPersistence__WEBPACK_IMPORTED_MODULE_2__.mergeSettingPatch)((data[_Config__WEBPACK_IMPORTED_MODULE_1__.Config.settingStoreName] || {}), patch, crawlPage);
        await webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().storage.local.set({ [_Config__WEBPACK_IMPORTED_MODULE_1__.Config.settingStoreName]: next });
        const verified = await webextension_polyfill__WEBPACK_IMPORTED_MODULE_0___default().storage.local.get(_Config__WEBPACK_IMPORTED_MODULE_1__.Config.settingStoreName);
        if ((0,_setting_SettingPersistence__WEBPACK_IMPORTED_MODULE_2__.canonicalSettingValue)(verified[_Config__WEBPACK_IMPORTED_MODULE_1__.Config.settingStoreName]) !==
            (0,_setting_SettingPersistence__WEBPACK_IMPORTED_MODULE_2__.canonicalSettingValue)(next)) {
            throw new Error('Settings persistence verification failed');
        }
        return { persisted: true };
    });
    queue = result.catch(() => undefined);
    return result;
}


/***/ },

/***/ "./src/ts/serviceWorker/backgroundAPI.ts"
/*!***********************************************!*\
  !*** ./src/ts/serviceWorker/backgroundAPI.ts ***!
  \***********************************************/
(__unused_webpack_module, __webpack_exports__, __webpack_require__) {

"use strict";
__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   backgroundAPI: () => (/* binding */ backgroundAPI)
/* harmony export */ });
// 这是一个 SW 脚本
class backgroundAPI {
    /** 获取用户信息。full=0 获取简略信息，full=1 获取完整信息 */
    // 如果这个用户不存在了，获取他的数据时会返回 403 状态码，例如：
    // https://www.pixiv.net/ajax/user/16689973?full=0
    static async getUserProfile(id, full = '1') {
        const url = `https://www.pixiv.net/ajax/user/${id}?full=${full}`;
        return this.fetch(url);
    }
    static async fetch(url) {
        const response = await fetch(url);
        if (response.ok) {
            // 请求成功，直接返回数据
            const data = await response.json();
            return data;
        }
        else {
            // 请求成功,但状态码异常
            console.error(`Status Code: ${response.status}`);
            throw {
                status: response.status,
                statusText: response.statusText,
            };
        }
    }
    static async sleep(time) {
        return new Promise((resolve) => setTimeout(resolve, time));
    }
}



/***/ },

/***/ "./src/ts/setting/SettingPersistence.ts"
/*!**********************************************!*\
  !*** ./src/ts/setting/SettingPersistence.ts ***!
  \**********************************************/
(__unused_webpack_module, __webpack_exports__, __webpack_require__) {

"use strict";
__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   SETTING_PATCH_MESSAGE: () => (/* binding */ SETTING_PATCH_MESSAGE),
/* harmony export */   canonicalSettingValue: () => (/* binding */ canonicalSettingValue),
/* harmony export */   mergeSettingPatch: () => (/* binding */ mergeSettingPatch)
/* harmony export */ });
/** 设置存储协议；所有内容脚本的写入由后台串行处理。 */
const SETTING_PATCH_MESSAGE = 'ppbd_setting_patch';
/** 合并设置补丁，保留未修改的设置与其他页面的抓取限制。 */
function mergeSettingPatch(stored, patch, crawlPage) {
    const next = { ...stored, ...patch };
    if (patch.crawlNumber !== undefined) {
        next.crawlNumber = {
            ...stored.crawlNumber,
            ...(crawlPage === undefined
                ? patch.crawlNumber
                : { [crawlPage]: patch.crawlNumber }),
        };
    }
    return next;
}
/** storage 对象键顺序不属于值语义；验证时使用稳定的序列化顺序。 */
function canonicalSettingValue(value) {
    return JSON.stringify(value, (_key, item) => {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
            const object = item;
            return Object.fromEntries(Object.keys(object)
                .sort()
                .map((key) => [key, object[key]]));
        }
        return item;
    });
}


/***/ },

/***/ "../../PixivBatchDownloader/node_modules/webextension-polyfill/dist/browser-polyfill.js"
/*!**********************************************************************************************!*\
  !*** ../../PixivBatchDownloader/node_modules/webextension-polyfill/dist/browser-polyfill.js ***!
  \**********************************************************************************************/
(module, exports) {

var __WEBPACK_AMD_DEFINE_FACTORY__, __WEBPACK_AMD_DEFINE_ARRAY__, __WEBPACK_AMD_DEFINE_RESULT__;(function (global, factory) {
  if (true) {
    !(__WEBPACK_AMD_DEFINE_ARRAY__ = [module], __WEBPACK_AMD_DEFINE_FACTORY__ = (factory),
		__WEBPACK_AMD_DEFINE_RESULT__ = (typeof __WEBPACK_AMD_DEFINE_FACTORY__ === 'function' ?
		(__WEBPACK_AMD_DEFINE_FACTORY__.apply(exports, __WEBPACK_AMD_DEFINE_ARRAY__)) : __WEBPACK_AMD_DEFINE_FACTORY__),
		__WEBPACK_AMD_DEFINE_RESULT__ !== undefined && (module.exports = __WEBPACK_AMD_DEFINE_RESULT__));
  } else // removed by dead control flow
{ var mod; }
})(typeof globalThis !== "undefined" ? globalThis : typeof self !== "undefined" ? self : this, function (module) {
  /* webextension-polyfill - v0.12.0 - Tue May 14 2024 18:01:29 */
  /* -*- Mode: indent-tabs-mode: nil; js-indent-level: 2 -*- */
  /* vim: set sts=2 sw=2 et tw=80: */
  /* This Source Code Form is subject to the terms of the Mozilla Public
   * License, v. 2.0. If a copy of the MPL was not distributed with this
   * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
  "use strict";

  if (!(globalThis.chrome && globalThis.chrome.runtime && globalThis.chrome.runtime.id)) {
    throw new Error("This script should only be loaded in a browser extension.");
  }
  if (!(globalThis.browser && globalThis.browser.runtime && globalThis.browser.runtime.id)) {
    const CHROME_SEND_MESSAGE_CALLBACK_NO_RESPONSE_MESSAGE = "The message port closed before a response was received.";

    // Wrapping the bulk of this polyfill in a one-time-use function is a minor
    // optimization for Firefox. Since Spidermonkey does not fully parse the
    // contents of a function until the first time it's called, and since it will
    // never actually need to be called, this allows the polyfill to be included
    // in Firefox nearly for free.
    const wrapAPIs = extensionAPIs => {
      // NOTE: apiMetadata is associated to the content of the api-metadata.json file
      // at build time by replacing the following "include" with the content of the
      // JSON file.
      const apiMetadata = {
        "alarms": {
          "clear": {
            "minArgs": 0,
            "maxArgs": 1
          },
          "clearAll": {
            "minArgs": 0,
            "maxArgs": 0
          },
          "get": {
            "minArgs": 0,
            "maxArgs": 1
          },
          "getAll": {
            "minArgs": 0,
            "maxArgs": 0
          }
        },
        "bookmarks": {
          "create": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "get": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "getChildren": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "getRecent": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "getSubTree": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "getTree": {
            "minArgs": 0,
            "maxArgs": 0
          },
          "move": {
            "minArgs": 2,
            "maxArgs": 2
          },
          "remove": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "removeTree": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "search": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "update": {
            "minArgs": 2,
            "maxArgs": 2
          }
        },
        "browserAction": {
          "disable": {
            "minArgs": 0,
            "maxArgs": 1,
            "fallbackToNoCallback": true
          },
          "enable": {
            "minArgs": 0,
            "maxArgs": 1,
            "fallbackToNoCallback": true
          },
          "getBadgeBackgroundColor": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "getBadgeText": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "getPopup": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "getTitle": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "openPopup": {
            "minArgs": 0,
            "maxArgs": 0
          },
          "setBadgeBackgroundColor": {
            "minArgs": 1,
            "maxArgs": 1,
            "fallbackToNoCallback": true
          },
          "setBadgeText": {
            "minArgs": 1,
            "maxArgs": 1,
            "fallbackToNoCallback": true
          },
          "setIcon": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "setPopup": {
            "minArgs": 1,
            "maxArgs": 1,
            "fallbackToNoCallback": true
          },
          "setTitle": {
            "minArgs": 1,
            "maxArgs": 1,
            "fallbackToNoCallback": true
          }
        },
        "browsingData": {
          "remove": {
            "minArgs": 2,
            "maxArgs": 2
          },
          "removeCache": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "removeCookies": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "removeDownloads": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "removeFormData": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "removeHistory": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "removeLocalStorage": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "removePasswords": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "removePluginData": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "settings": {
            "minArgs": 0,
            "maxArgs": 0
          }
        },
        "commands": {
          "getAll": {
            "minArgs": 0,
            "maxArgs": 0
          }
        },
        "contextMenus": {
          "remove": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "removeAll": {
            "minArgs": 0,
            "maxArgs": 0
          },
          "update": {
            "minArgs": 2,
            "maxArgs": 2
          }
        },
        "cookies": {
          "get": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "getAll": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "getAllCookieStores": {
            "minArgs": 0,
            "maxArgs": 0
          },
          "remove": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "set": {
            "minArgs": 1,
            "maxArgs": 1
          }
        },
        "devtools": {
          "inspectedWindow": {
            "eval": {
              "minArgs": 1,
              "maxArgs": 2,
              "singleCallbackArg": false
            }
          },
          "panels": {
            "create": {
              "minArgs": 3,
              "maxArgs": 3,
              "singleCallbackArg": true
            },
            "elements": {
              "createSidebarPane": {
                "minArgs": 1,
                "maxArgs": 1
              }
            }
          }
        },
        "downloads": {
          "cancel": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "download": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "erase": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "getFileIcon": {
            "minArgs": 1,
            "maxArgs": 2
          },
          "open": {
            "minArgs": 1,
            "maxArgs": 1,
            "fallbackToNoCallback": true
          },
          "pause": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "removeFile": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "resume": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "search": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "show": {
            "minArgs": 1,
            "maxArgs": 1,
            "fallbackToNoCallback": true
          }
        },
        "extension": {
          "isAllowedFileSchemeAccess": {
            "minArgs": 0,
            "maxArgs": 0
          },
          "isAllowedIncognitoAccess": {
            "minArgs": 0,
            "maxArgs": 0
          }
        },
        "history": {
          "addUrl": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "deleteAll": {
            "minArgs": 0,
            "maxArgs": 0
          },
          "deleteRange": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "deleteUrl": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "getVisits": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "search": {
            "minArgs": 1,
            "maxArgs": 1
          }
        },
        "i18n": {
          "detectLanguage": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "getAcceptLanguages": {
            "minArgs": 0,
            "maxArgs": 0
          }
        },
        "identity": {
          "launchWebAuthFlow": {
            "minArgs": 1,
            "maxArgs": 1
          }
        },
        "idle": {
          "queryState": {
            "minArgs": 1,
            "maxArgs": 1
          }
        },
        "management": {
          "get": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "getAll": {
            "minArgs": 0,
            "maxArgs": 0
          },
          "getSelf": {
            "minArgs": 0,
            "maxArgs": 0
          },
          "setEnabled": {
            "minArgs": 2,
            "maxArgs": 2
          },
          "uninstallSelf": {
            "minArgs": 0,
            "maxArgs": 1
          }
        },
        "notifications": {
          "clear": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "create": {
            "minArgs": 1,
            "maxArgs": 2
          },
          "getAll": {
            "minArgs": 0,
            "maxArgs": 0
          },
          "getPermissionLevel": {
            "minArgs": 0,
            "maxArgs": 0
          },
          "update": {
            "minArgs": 2,
            "maxArgs": 2
          }
        },
        "pageAction": {
          "getPopup": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "getTitle": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "hide": {
            "minArgs": 1,
            "maxArgs": 1,
            "fallbackToNoCallback": true
          },
          "setIcon": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "setPopup": {
            "minArgs": 1,
            "maxArgs": 1,
            "fallbackToNoCallback": true
          },
          "setTitle": {
            "minArgs": 1,
            "maxArgs": 1,
            "fallbackToNoCallback": true
          },
          "show": {
            "minArgs": 1,
            "maxArgs": 1,
            "fallbackToNoCallback": true
          }
        },
        "permissions": {
          "contains": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "getAll": {
            "minArgs": 0,
            "maxArgs": 0
          },
          "remove": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "request": {
            "minArgs": 1,
            "maxArgs": 1
          }
        },
        "runtime": {
          "getBackgroundPage": {
            "minArgs": 0,
            "maxArgs": 0
          },
          "getPlatformInfo": {
            "minArgs": 0,
            "maxArgs": 0
          },
          "openOptionsPage": {
            "minArgs": 0,
            "maxArgs": 0
          },
          "requestUpdateCheck": {
            "minArgs": 0,
            "maxArgs": 0
          },
          "sendMessage": {
            "minArgs": 1,
            "maxArgs": 3
          },
          "sendNativeMessage": {
            "minArgs": 2,
            "maxArgs": 2
          },
          "setUninstallURL": {
            "minArgs": 1,
            "maxArgs": 1
          }
        },
        "sessions": {
          "getDevices": {
            "minArgs": 0,
            "maxArgs": 1
          },
          "getRecentlyClosed": {
            "minArgs": 0,
            "maxArgs": 1
          },
          "restore": {
            "minArgs": 0,
            "maxArgs": 1
          }
        },
        "storage": {
          "local": {
            "clear": {
              "minArgs": 0,
              "maxArgs": 0
            },
            "get": {
              "minArgs": 0,
              "maxArgs": 1
            },
            "getBytesInUse": {
              "minArgs": 0,
              "maxArgs": 1
            },
            "remove": {
              "minArgs": 1,
              "maxArgs": 1
            },
            "set": {
              "minArgs": 1,
              "maxArgs": 1
            }
          },
          "managed": {
            "get": {
              "minArgs": 0,
              "maxArgs": 1
            },
            "getBytesInUse": {
              "minArgs": 0,
              "maxArgs": 1
            }
          },
          "sync": {
            "clear": {
              "minArgs": 0,
              "maxArgs": 0
            },
            "get": {
              "minArgs": 0,
              "maxArgs": 1
            },
            "getBytesInUse": {
              "minArgs": 0,
              "maxArgs": 1
            },
            "remove": {
              "minArgs": 1,
              "maxArgs": 1
            },
            "set": {
              "minArgs": 1,
              "maxArgs": 1
            }
          }
        },
        "tabs": {
          "captureVisibleTab": {
            "minArgs": 0,
            "maxArgs": 2
          },
          "create": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "detectLanguage": {
            "minArgs": 0,
            "maxArgs": 1
          },
          "discard": {
            "minArgs": 0,
            "maxArgs": 1
          },
          "duplicate": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "executeScript": {
            "minArgs": 1,
            "maxArgs": 2
          },
          "get": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "getCurrent": {
            "minArgs": 0,
            "maxArgs": 0
          },
          "getZoom": {
            "minArgs": 0,
            "maxArgs": 1
          },
          "getZoomSettings": {
            "minArgs": 0,
            "maxArgs": 1
          },
          "goBack": {
            "minArgs": 0,
            "maxArgs": 1
          },
          "goForward": {
            "minArgs": 0,
            "maxArgs": 1
          },
          "highlight": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "insertCSS": {
            "minArgs": 1,
            "maxArgs": 2
          },
          "move": {
            "minArgs": 2,
            "maxArgs": 2
          },
          "query": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "reload": {
            "minArgs": 0,
            "maxArgs": 2
          },
          "remove": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "removeCSS": {
            "minArgs": 1,
            "maxArgs": 2
          },
          "sendMessage": {
            "minArgs": 2,
            "maxArgs": 3
          },
          "setZoom": {
            "minArgs": 1,
            "maxArgs": 2
          },
          "setZoomSettings": {
            "minArgs": 1,
            "maxArgs": 2
          },
          "update": {
            "minArgs": 1,
            "maxArgs": 2
          }
        },
        "topSites": {
          "get": {
            "minArgs": 0,
            "maxArgs": 0
          }
        },
        "webNavigation": {
          "getAllFrames": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "getFrame": {
            "minArgs": 1,
            "maxArgs": 1
          }
        },
        "webRequest": {
          "handlerBehaviorChanged": {
            "minArgs": 0,
            "maxArgs": 0
          }
        },
        "windows": {
          "create": {
            "minArgs": 0,
            "maxArgs": 1
          },
          "get": {
            "minArgs": 1,
            "maxArgs": 2
          },
          "getAll": {
            "minArgs": 0,
            "maxArgs": 1
          },
          "getCurrent": {
            "minArgs": 0,
            "maxArgs": 1
          },
          "getLastFocused": {
            "minArgs": 0,
            "maxArgs": 1
          },
          "remove": {
            "minArgs": 1,
            "maxArgs": 1
          },
          "update": {
            "minArgs": 2,
            "maxArgs": 2
          }
        }
      };
      if (Object.keys(apiMetadata).length === 0) {
        throw new Error("api-metadata.json has not been included in browser-polyfill");
      }

      /**
       * A WeakMap subclass which creates and stores a value for any key which does
       * not exist when accessed, but behaves exactly as an ordinary WeakMap
       * otherwise.
       *
       * @param {function} createItem
       *        A function which will be called in order to create the value for any
       *        key which does not exist, the first time it is accessed. The
       *        function receives, as its only argument, the key being created.
       */
      class DefaultWeakMap extends WeakMap {
        constructor(createItem, items = undefined) {
          super(items);
          this.createItem = createItem;
        }
        get(key) {
          if (!this.has(key)) {
            this.set(key, this.createItem(key));
          }
          return super.get(key);
        }
      }

      /**
       * Returns true if the given object is an object with a `then` method, and can
       * therefore be assumed to behave as a Promise.
       *
       * @param {*} value The value to test.
       * @returns {boolean} True if the value is thenable.
       */
      const isThenable = value => {
        return value && typeof value === "object" && typeof value.then === "function";
      };

      /**
       * Creates and returns a function which, when called, will resolve or reject
       * the given promise based on how it is called:
       *
       * - If, when called, `chrome.runtime.lastError` contains a non-null object,
       *   the promise is rejected with that value.
       * - If the function is called with exactly one argument, the promise is
       *   resolved to that value.
       * - Otherwise, the promise is resolved to an array containing all of the
       *   function's arguments.
       *
       * @param {object} promise
       *        An object containing the resolution and rejection functions of a
       *        promise.
       * @param {function} promise.resolve
       *        The promise's resolution function.
       * @param {function} promise.reject
       *        The promise's rejection function.
       * @param {object} metadata
       *        Metadata about the wrapped method which has created the callback.
       * @param {boolean} metadata.singleCallbackArg
       *        Whether or not the promise is resolved with only the first
       *        argument of the callback, alternatively an array of all the
       *        callback arguments is resolved. By default, if the callback
       *        function is invoked with only a single argument, that will be
       *        resolved to the promise, while all arguments will be resolved as
       *        an array if multiple are given.
       *
       * @returns {function}
       *        The generated callback function.
       */
      const makeCallback = (promise, metadata) => {
        return (...callbackArgs) => {
          if (extensionAPIs.runtime.lastError) {
            promise.reject(new Error(extensionAPIs.runtime.lastError.message));
          } else if (metadata.singleCallbackArg || callbackArgs.length <= 1 && metadata.singleCallbackArg !== false) {
            promise.resolve(callbackArgs[0]);
          } else {
            promise.resolve(callbackArgs);
          }
        };
      };
      const pluralizeArguments = numArgs => numArgs == 1 ? "argument" : "arguments";

      /**
       * Creates a wrapper function for a method with the given name and metadata.
       *
       * @param {string} name
       *        The name of the method which is being wrapped.
       * @param {object} metadata
       *        Metadata about the method being wrapped.
       * @param {integer} metadata.minArgs
       *        The minimum number of arguments which must be passed to the
       *        function. If called with fewer than this number of arguments, the
       *        wrapper will raise an exception.
       * @param {integer} metadata.maxArgs
       *        The maximum number of arguments which may be passed to the
       *        function. If called with more than this number of arguments, the
       *        wrapper will raise an exception.
       * @param {boolean} metadata.singleCallbackArg
       *        Whether or not the promise is resolved with only the first
       *        argument of the callback, alternatively an array of all the
       *        callback arguments is resolved. By default, if the callback
       *        function is invoked with only a single argument, that will be
       *        resolved to the promise, while all arguments will be resolved as
       *        an array if multiple are given.
       *
       * @returns {function(object, ...*)}
       *       The generated wrapper function.
       */
      const wrapAsyncFunction = (name, metadata) => {
        return function asyncFunctionWrapper(target, ...args) {
          if (args.length < metadata.minArgs) {
            throw new Error(`Expected at least ${metadata.minArgs} ${pluralizeArguments(metadata.minArgs)} for ${name}(), got ${args.length}`);
          }
          if (args.length > metadata.maxArgs) {
            throw new Error(`Expected at most ${metadata.maxArgs} ${pluralizeArguments(metadata.maxArgs)} for ${name}(), got ${args.length}`);
          }
          return new Promise((resolve, reject) => {
            if (metadata.fallbackToNoCallback) {
              // This API method has currently no callback on Chrome, but it return a promise on Firefox,
              // and so the polyfill will try to call it with a callback first, and it will fallback
              // to not passing the callback if the first call fails.
              try {
                target[name](...args, makeCallback({
                  resolve,
                  reject
                }, metadata));
              } catch (cbError) {
                console.warn(`${name} API method doesn't seem to support the callback parameter, ` + "falling back to call it without a callback: ", cbError);
                target[name](...args);

                // Update the API method metadata, so that the next API calls will not try to
                // use the unsupported callback anymore.
                metadata.fallbackToNoCallback = false;
                metadata.noCallback = true;
                resolve();
              }
            } else if (metadata.noCallback) {
              target[name](...args);
              resolve();
            } else {
              target[name](...args, makeCallback({
                resolve,
                reject
              }, metadata));
            }
          });
        };
      };

      /**
       * Wraps an existing method of the target object, so that calls to it are
       * intercepted by the given wrapper function. The wrapper function receives,
       * as its first argument, the original `target` object, followed by each of
       * the arguments passed to the original method.
       *
       * @param {object} target
       *        The original target object that the wrapped method belongs to.
       * @param {function} method
       *        The method being wrapped. This is used as the target of the Proxy
       *        object which is created to wrap the method.
       * @param {function} wrapper
       *        The wrapper function which is called in place of a direct invocation
       *        of the wrapped method.
       *
       * @returns {Proxy<function>}
       *        A Proxy object for the given method, which invokes the given wrapper
       *        method in its place.
       */
      const wrapMethod = (target, method, wrapper) => {
        return new Proxy(method, {
          apply(targetMethod, thisObj, args) {
            return wrapper.call(thisObj, target, ...args);
          }
        });
      };
      let hasOwnProperty = Function.call.bind(Object.prototype.hasOwnProperty);

      /**
       * Wraps an object in a Proxy which intercepts and wraps certain methods
       * based on the given `wrappers` and `metadata` objects.
       *
       * @param {object} target
       *        The target object to wrap.
       *
       * @param {object} [wrappers = {}]
       *        An object tree containing wrapper functions for special cases. Any
       *        function present in this object tree is called in place of the
       *        method in the same location in the `target` object tree. These
       *        wrapper methods are invoked as described in {@see wrapMethod}.
       *
       * @param {object} [metadata = {}]
       *        An object tree containing metadata used to automatically generate
       *        Promise-based wrapper functions for asynchronous. Any function in
       *        the `target` object tree which has a corresponding metadata object
       *        in the same location in the `metadata` tree is replaced with an
       *        automatically-generated wrapper function, as described in
       *        {@see wrapAsyncFunction}
       *
       * @returns {Proxy<object>}
       */
      const wrapObject = (target, wrappers = {}, metadata = {}) => {
        let cache = Object.create(null);
        let handlers = {
          has(proxyTarget, prop) {
            return prop in target || prop in cache;
          },
          get(proxyTarget, prop, receiver) {
            if (prop in cache) {
              return cache[prop];
            }
            if (!(prop in target)) {
              return undefined;
            }
            let value = target[prop];
            if (typeof value === "function") {
              // This is a method on the underlying object. Check if we need to do
              // any wrapping.

              if (typeof wrappers[prop] === "function") {
                // We have a special-case wrapper for this method.
                value = wrapMethod(target, target[prop], wrappers[prop]);
              } else if (hasOwnProperty(metadata, prop)) {
                // This is an async method that we have metadata for. Create a
                // Promise wrapper for it.
                let wrapper = wrapAsyncFunction(prop, metadata[prop]);
                value = wrapMethod(target, target[prop], wrapper);
              } else {
                // This is a method that we don't know or care about. Return the
                // original method, bound to the underlying object.
                value = value.bind(target);
              }
            } else if (typeof value === "object" && value !== null && (hasOwnProperty(wrappers, prop) || hasOwnProperty(metadata, prop))) {
              // This is an object that we need to do some wrapping for the children
              // of. Create a sub-object wrapper for it with the appropriate child
              // metadata.
              value = wrapObject(value, wrappers[prop], metadata[prop]);
            } else if (hasOwnProperty(metadata, "*")) {
              // Wrap all properties in * namespace.
              value = wrapObject(value, wrappers[prop], metadata["*"]);
            } else {
              // We don't need to do any wrapping for this property,
              // so just forward all access to the underlying object.
              Object.defineProperty(cache, prop, {
                configurable: true,
                enumerable: true,
                get() {
                  return target[prop];
                },
                set(value) {
                  target[prop] = value;
                }
              });
              return value;
            }
            cache[prop] = value;
            return value;
          },
          set(proxyTarget, prop, value, receiver) {
            if (prop in cache) {
              cache[prop] = value;
            } else {
              target[prop] = value;
            }
            return true;
          },
          defineProperty(proxyTarget, prop, desc) {
            return Reflect.defineProperty(cache, prop, desc);
          },
          deleteProperty(proxyTarget, prop) {
            return Reflect.deleteProperty(cache, prop);
          }
        };

        // Per contract of the Proxy API, the "get" proxy handler must return the
        // original value of the target if that value is declared read-only and
        // non-configurable. For this reason, we create an object with the
        // prototype set to `target` instead of using `target` directly.
        // Otherwise we cannot return a custom object for APIs that
        // are declared read-only and non-configurable, such as `chrome.devtools`.
        //
        // The proxy handlers themselves will still use the original `target`
        // instead of the `proxyTarget`, so that the methods and properties are
        // dereferenced via the original targets.
        let proxyTarget = Object.create(target);
        return new Proxy(proxyTarget, handlers);
      };

      /**
       * Creates a set of wrapper functions for an event object, which handles
       * wrapping of listener functions that those messages are passed.
       *
       * A single wrapper is created for each listener function, and stored in a
       * map. Subsequent calls to `addListener`, `hasListener`, or `removeListener`
       * retrieve the original wrapper, so that  attempts to remove a
       * previously-added listener work as expected.
       *
       * @param {DefaultWeakMap<function, function>} wrapperMap
       *        A DefaultWeakMap object which will create the appropriate wrapper
       *        for a given listener function when one does not exist, and retrieve
       *        an existing one when it does.
       *
       * @returns {object}
       */
      const wrapEvent = wrapperMap => ({
        addListener(target, listener, ...args) {
          target.addListener(wrapperMap.get(listener), ...args);
        },
        hasListener(target, listener) {
          return target.hasListener(wrapperMap.get(listener));
        },
        removeListener(target, listener) {
          target.removeListener(wrapperMap.get(listener));
        }
      });
      const onRequestFinishedWrappers = new DefaultWeakMap(listener => {
        if (typeof listener !== "function") {
          return listener;
        }

        /**
         * Wraps an onRequestFinished listener function so that it will return a
         * `getContent()` property which returns a `Promise` rather than using a
         * callback API.
         *
         * @param {object} req
         *        The HAR entry object representing the network request.
         */
        return function onRequestFinished(req) {
          const wrappedReq = wrapObject(req, {} /* wrappers */, {
            getContent: {
              minArgs: 0,
              maxArgs: 0
            }
          });
          listener(wrappedReq);
        };
      });
      const onMessageWrappers = new DefaultWeakMap(listener => {
        if (typeof listener !== "function") {
          return listener;
        }

        /**
         * Wraps a message listener function so that it may send responses based on
         * its return value, rather than by returning a sentinel value and calling a
         * callback. If the listener function returns a Promise, the response is
         * sent when the promise either resolves or rejects.
         *
         * @param {*} message
         *        The message sent by the other end of the channel.
         * @param {object} sender
         *        Details about the sender of the message.
         * @param {function(*)} sendResponse
         *        A callback which, when called with an arbitrary argument, sends
         *        that value as a response.
         * @returns {boolean}
         *        True if the wrapped listener returned a Promise, which will later
         *        yield a response. False otherwise.
         */
        return function onMessage(message, sender, sendResponse) {
          let didCallSendResponse = false;
          let wrappedSendResponse;
          let sendResponsePromise = new Promise(resolve => {
            wrappedSendResponse = function (response) {
              didCallSendResponse = true;
              resolve(response);
            };
          });
          let result;
          try {
            result = listener(message, sender, wrappedSendResponse);
          } catch (err) {
            result = Promise.reject(err);
          }
          const isResultThenable = result !== true && isThenable(result);

          // If the listener didn't returned true or a Promise, or called
          // wrappedSendResponse synchronously, we can exit earlier
          // because there will be no response sent from this listener.
          if (result !== true && !isResultThenable && !didCallSendResponse) {
            return false;
          }

          // A small helper to send the message if the promise resolves
          // and an error if the promise rejects (a wrapped sendMessage has
          // to translate the message into a resolved promise or a rejected
          // promise).
          const sendPromisedResult = promise => {
            promise.then(msg => {
              // send the message value.
              sendResponse(msg);
            }, error => {
              // Send a JSON representation of the error if the rejected value
              // is an instance of error, or the object itself otherwise.
              let message;
              if (error && (error instanceof Error || typeof error.message === "string")) {
                message = error.message;
              } else {
                message = "An unexpected error occurred";
              }
              sendResponse({
                __mozWebExtensionPolyfillReject__: true,
                message
              });
            }).catch(err => {
              // Print an error on the console if unable to send the response.
              console.error("Failed to send onMessage rejected reply", err);
            });
          };

          // If the listener returned a Promise, send the resolved value as a
          // result, otherwise wait the promise related to the wrappedSendResponse
          // callback to resolve and send it as a response.
          if (isResultThenable) {
            sendPromisedResult(result);
          } else {
            sendPromisedResult(sendResponsePromise);
          }

          // Let Chrome know that the listener is replying.
          return true;
        };
      });
      const wrappedSendMessageCallback = ({
        reject,
        resolve
      }, reply) => {
        if (extensionAPIs.runtime.lastError) {
          // Detect when none of the listeners replied to the sendMessage call and resolve
          // the promise to undefined as in Firefox.
          // See https://github.com/mozilla/webextension-polyfill/issues/130
          if (extensionAPIs.runtime.lastError.message === CHROME_SEND_MESSAGE_CALLBACK_NO_RESPONSE_MESSAGE) {
            resolve();
          } else {
            reject(new Error(extensionAPIs.runtime.lastError.message));
          }
        } else if (reply && reply.__mozWebExtensionPolyfillReject__) {
          // Convert back the JSON representation of the error into
          // an Error instance.
          reject(new Error(reply.message));
        } else {
          resolve(reply);
        }
      };
      const wrappedSendMessage = (name, metadata, apiNamespaceObj, ...args) => {
        if (args.length < metadata.minArgs) {
          throw new Error(`Expected at least ${metadata.minArgs} ${pluralizeArguments(metadata.minArgs)} for ${name}(), got ${args.length}`);
        }
        if (args.length > metadata.maxArgs) {
          throw new Error(`Expected at most ${metadata.maxArgs} ${pluralizeArguments(metadata.maxArgs)} for ${name}(), got ${args.length}`);
        }
        return new Promise((resolve, reject) => {
          const wrappedCb = wrappedSendMessageCallback.bind(null, {
            resolve,
            reject
          });
          args.push(wrappedCb);
          apiNamespaceObj.sendMessage(...args);
        });
      };
      const staticWrappers = {
        devtools: {
          network: {
            onRequestFinished: wrapEvent(onRequestFinishedWrappers)
          }
        },
        runtime: {
          onMessage: wrapEvent(onMessageWrappers),
          onMessageExternal: wrapEvent(onMessageWrappers),
          sendMessage: wrappedSendMessage.bind(null, "sendMessage", {
            minArgs: 1,
            maxArgs: 3
          })
        },
        tabs: {
          sendMessage: wrappedSendMessage.bind(null, "sendMessage", {
            minArgs: 2,
            maxArgs: 3
          })
        }
      };
      const settingMetadata = {
        clear: {
          minArgs: 1,
          maxArgs: 1
        },
        get: {
          minArgs: 1,
          maxArgs: 1
        },
        set: {
          minArgs: 1,
          maxArgs: 1
        }
      };
      apiMetadata.privacy = {
        network: {
          "*": settingMetadata
        },
        services: {
          "*": settingMetadata
        },
        websites: {
          "*": settingMetadata
        }
      };
      return wrapObject(extensionAPIs, staticWrappers, apiMetadata);
    };

    // The build process adds a UMD wrapper around this file, which makes the
    // `module` variable available.
    module.exports = wrapAPIs(chrome);
  } else {
    module.exports = globalThis.browser;
  }
});
//# sourceMappingURL=browser-polyfill.js.map


/***/ }

/******/ 	});
/************************************************************************/
/******/ 	// The module cache
/******/ 	const __webpack_module_cache__ = {};
/******/ 	
/******/ 	// The require function
/******/ 	function __webpack_require__(moduleId) {
/******/ 		// Check if module is in cache
/******/ 		const cachedModule = __webpack_module_cache__[moduleId];
/******/ 		if (cachedModule !== undefined) {
/******/ 			return cachedModule.exports;
/******/ 		}
/******/ 		// Create a new module (and put it into the cache)
/******/ 		const module = __webpack_module_cache__[moduleId] = {
/******/ 			// no module.id needed
/******/ 			// no module.loaded needed
/******/ 			exports: {}
/******/ 		};
/******/ 	
/******/ 		// Execute the module function
/******/ 		if (!(moduleId in __webpack_modules__)) {
/******/ 			delete __webpack_module_cache__[moduleId];
/******/ 			const e = new Error("Cannot find module '" + moduleId + "'");
/******/ 			e.code = 'MODULE_NOT_FOUND';
/******/ 			throw e;
/******/ 		}
/******/ 		__webpack_modules__[moduleId].call(module.exports, module, module.exports, __webpack_require__);
/******/ 	
/******/ 		// Return the exports of the module
/******/ 		return module.exports;
/******/ 	}
/******/ 	
/************************************************************************/
/******/ 	/* webpack/runtime/compat get default export */
/******/ 	// getDefaultExport function for compatibility with non-harmony modules
/******/ 	__webpack_require__.n = (module) => {
/******/ 		const getter = module && module.__esModule ?
/******/ 			() => (module['default']) :
/******/ 			() => (module);
/******/ 		__webpack_require__.d(getter, { a: getter });
/******/ 		return getter;
/******/ 	};
/******/ 	
/******/ 	/* webpack/runtime/define property getters */
/******/ 	// define getter/value functions for harmony exports
/******/ 	__webpack_require__.d = (exports, definition) => {
/******/ 		for(var key in definition) {
/******/ 			if(__webpack_require__.o(definition, key) && !__webpack_require__.o(exports, key)) {
/******/ 				Object.defineProperty(exports, key, { enumerable: true, get: definition[key] });
/******/ 			}
/******/ 		}
/******/ 	};
/******/ 	
/******/ 	/* webpack/runtime/hasOwnProperty shorthand */
/******/ 	__webpack_require__.o = (obj, prop) => (Object.prototype.hasOwnProperty.call(obj, prop));
/******/ 	
/******/ 	/* webpack/runtime/make namespace object */
/******/ 	// define __esModule on exports
/******/ 	__webpack_require__.r = (exports) => {
/******/ 		Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
/******/ 		Object.defineProperty(exports, '__esModule', { value: true });
/******/ 	};
/******/ 	
/************************************************************************/
let __webpack_exports__ = {};
// This entry needs to be wrapped in an IIFE because it needs to be in strict mode.
(() => {
"use strict";
/*!********************************************!*\
  !*** ./src/ts/serviceWorker/background.ts ***!
  \********************************************/
__webpack_require__.r(__webpack_exports__);
/* harmony import */ var _download_MissingAssets__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(/*! ../download/MissingAssets */ "./src/ts/download/MissingAssets.ts");
/* harmony import */ var _SettingPersistence__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(/*! ./SettingPersistence */ "./src/ts/serviceWorker/SettingPersistence.ts");
/* harmony import */ var _CrawlRateCoordinator__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(/*! ./CrawlRateCoordinator */ "./src/ts/serviceWorker/CrawlRateCoordinator.ts");
/* harmony import */ var _ManageFollowing__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(/*! ./ManageFollowing */ "./src/ts/serviceWorker/ManageFollowing.ts");
/* harmony import */ var _CheckDownloadCount__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(/*! ./CheckDownloadCount */ "./src/ts/serviceWorker/CheckDownloadCount.ts");
/* harmony import */ var webextension_polyfill__WEBPACK_IMPORTED_MODULE_5__ = __webpack_require__(/*! webextension-polyfill */ "../../PixivBatchDownloader/node_modules/webextension-polyfill/dist/browser-polyfill.js");
/* harmony import */ var webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default = /*#__PURE__*/__webpack_require__.n(webextension_polyfill__WEBPACK_IMPORTED_MODULE_5__);
/* harmony import */ var _Config__WEBPACK_IMPORTED_MODULE_6__ = __webpack_require__(/*! ../Config */ "./src/ts/Config.ts");
/* harmony import */ var _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__ = __webpack_require__(/*! ./DownloadWorkerDiagnostics */ "./src/ts/serviceWorker/DownloadWorkerDiagnostics.ts");
/* harmony import */ var _download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_8__ = __webpack_require__(/*! ../download/DiagnosticSerialization */ "./src/ts/download/DiagnosticSerialization.ts");









// 当点击扩展图标时，显示/隐藏下载面板
webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().action.onClicked.addListener(function (tab) {
    // 如果在本程序没有权限的页面上点击扩展图标，url 始终是 undefined，此时不发送消息
    if (!tab.url) {
        return;
    }
    webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().tabs.sendMessage(tab.id, {
        msg: 'click_icon',
    });
});
// 当扩展被安装、被更新、或者浏览器升级时，初始化数据
webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().runtime.onInstalled.addListener(() => {
    webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().storage.local.set({ batchNo: {}, idList: {} });
});
// 存储每个下载任务的数据，这是因为下载完成的顺序和前台发送的顺序可能不一致，所以需要把数据保存起来以供使用
const dlData = {};
/** 使用每个标签页的 tabId 作为索引，储存此标签页里当前下载任务的编号。用来判断不同批次的下载 */
let batchNo = {};
/** 使用每个标签页的 tabId 作为索引，储存此标签页发送到 SW 的每个下载请求的作品 id，用来判断重复的任务 */
let idList = {};
// batchNo 和 idList 需要持久化存储（但是当浏览器关闭并重新启动时可以清空，因为此时前台的下载任务必然和浏览器关闭之前的不是同一批了，所以旧的数据已经没用了）
// 如果不进行持久化存储，如果前台任务处于下载途中，后台 SW 被回收了，那么变量也会被清除。之后前台传递过来的可能还是同一批下载里的任务，但是后台却丢失了记录。这可能会导致下载出现重复文件等异常。
// 实际上，下载时后台 SW 会持续存在很长时间，不会轻易被回收的。持久化存储只是为了以防万一
async function setData(data) {
    return webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().storage.local.set(data);
}
/** 立即持久化 worker 侧异常，避免 MV3 worker 休眠后丢失证据。 */
async function persistDownloadWorkerIncident(tabId, reason, details = {}) {
    try {
        const capturedDetails = (0,_download_DiagnosticSerialization__WEBPACK_IMPORTED_MODULE_8__.diagnosticRecord)(details);
        const worker = await _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__.downloadWorkerDiagnostics.snapshot(tabId, {
            memoryBatchNo: batchNo[tabId],
            memoryIdListTotal: idList[tabId]?.length || 0,
            memoryIdList: idList[tabId] || [],
        });
        await _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__.downloadWorkerDiagnostics.persist(tabId, {
            schemaVersion: 2,
            diagnosticsVersion: 'download-hang-v2-bounded',
            source: 'service-worker',
            capturedAt: new Date().toISOString(),
            reason,
            details: capturedDetails,
            worker,
        });
    }
    catch {
        console.warn('Unable to capture worker download diagnostics');
    }
}
/** 跟踪结果消息的实际交付；不等待交付或诊断存储来清理原生下载账目。 */
function deliverDownloadResult(tabId, result, details = {}) {
    const evidence = {
        ...details,
        workId: result.data.id,
        diagnosticId: result.data.diagnosticId,
        browserDownloadId: result.data.browserDownloadId,
        resultMessage: result.msg,
        nativeError: result.err,
    };
    _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__.downloadWorkerDiagnostics.enter(tabId, result.data.diagnosticId, 'result-message-pending', evidence);
    webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().tabs.sendMessage(tabId, result).then(() => {
        _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__.downloadWorkerDiagnostics.finish(tabId, result.data.diagnosticId, 'result-message-resolved', evidence);
    }, (error) => {
        console.error('回发 downloaded 消息失败', error);
        const rejected = { ...evidence, error: String(error) };
        _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__.downloadWorkerDiagnostics.enter(tabId, result.data.diagnosticId, 'result-message-rejected', rejected);
        // 快照在第一次 await 之前复制活动任务和事件，保留失败交付的证据。
        void persistDownloadWorkerIncident(tabId, 'result-message-rejected', rejected);
        _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__.downloadWorkerDiagnostics.finish(tabId, result.data.diagnosticId, 'result-delivery-failed', rejected);
    });
}
/** 全局下载租约协议使用的消息名称。 */
const globalDownloadLeaseMsg = {
    acquire: 'global_download_lease_acquire',
    renew: 'global_download_lease_renew',
    release: 'global_download_lease_release',
};
/** 全局下载租约专用的 runtime port 名称。 */
const globalDownloadLeasePortName = 'global-download-lease';
/** 在 session storage 中保存全局下载租约的键名。 */
const globalDownloadLeaseStorageKey = 'globalDownloadLease';
/** 没有进度续租时，一个下载租约最多保留 45 秒。 */
const globalDownloadLeaseTtlMs = 45000;
/** 当前 Service Worker 实例缓存的租约；undefined 表示尚未从存储加载。 */
let activeGlobalDownloadLease;
/** 串行化租约读写，避免两个标签页同时修改 session storage。 */
let globalDownloadLeaseOperationQueue = Promise.resolve();
/** 当前用于持久化租约的存储区域；旧浏览器没有 session 时退回 local。 */
let globalDownloadLeaseStorageArea = (webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().storage).session || (webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().storage).local;
/** 标记租约是否已经退回 local storage，避免失败后重复尝试 session。 */
let globalDownloadLeaseUsesLocalStorage = !(webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().storage).session;
/**
 * 执行一次租约存储操作。session 不可用或运行时拒绝时改用 local；
 * local 中残留的租约仍受 45 秒 TTL 限制，不会永久阻塞下一次浏览器会话。
 */
async function useGlobalDownloadLeaseStorage(operation) {
    try {
        return await operation(globalDownloadLeaseStorageArea);
    }
    catch (error) {
        if (globalDownloadLeaseUsesLocalStorage)
            throw error;
        globalDownloadLeaseUsesLocalStorage = true;
        globalDownloadLeaseStorageArea = (webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().storage).local;
        console.warn('storage.session unavailable; using storage.local for lease', error);
        return operation(globalDownloadLeaseStorageArea);
    }
}
/** 把一个租约操作排到前一个租约操作之后执行。 */
function serializeGlobalDownloadLease(operation) {
    const result = globalDownloadLeaseOperationQueue.then(operation, operation);
    globalDownloadLeaseOperationQueue = result.then(() => undefined, () => undefined);
    return result;
}
/** 判断 unknown 值是否是可安全读取属性的对象。 */
function isRecord(value) {
    return typeof value === 'object' && value !== null;
}
/** 校验来自 runtime port 的租约消息结构。 */
function isGlobalDownloadLeaseMessage(value) {
    if (!isRecord(value) || typeof value.requestId !== 'string')
        return false;
    if (value.fileId !== undefined && typeof value.fileId !== 'string')
        return false;
    if (value.leaseId !== undefined && typeof value.leaseId !== 'string')
        return false;
    return (value.msg === globalDownloadLeaseMsg.acquire ||
        value.msg === globalDownloadLeaseMsg.renew ||
        value.msg === globalDownloadLeaseMsg.release);
}
/** 校验从 session storage 读取出的租约结构。 */
function isStoredGlobalDownloadLease(value) {
    if (!isRecord(value))
        return false;
    return (typeof value.leaseId === 'string' &&
        typeof value.requestId === 'string' &&
        typeof value.tabId === 'number' &&
        typeof value.fileId === 'string' &&
        typeof value.expiresAt === 'number');
}
/** 从内存缓存或 session storage 读取当前租约。 */
async function loadGlobalDownloadLease() {
    if (activeGlobalDownloadLease !== undefined) {
        return activeGlobalDownloadLease;
    }
    const data = await useGlobalDownloadLeaseStorage((storage) => storage.get(globalDownloadLeaseStorageKey));
    const stored = data[globalDownloadLeaseStorageKey];
    activeGlobalDownloadLease = isStoredGlobalDownloadLease(stored)
        ? stored
        : null;
    return activeGlobalDownloadLease;
}
/** 同时更新 session storage 和当前 Service Worker 的租约缓存。 */
async function storeGlobalDownloadLease(lease) {
    await useGlobalDownloadLeaseStorage((storage) => storage.set({ [globalDownloadLeaseStorageKey]: lease }));
    activeGlobalDownloadLease = lease;
}
/** 清除当前全局下载租约。 */
async function clearGlobalDownloadLease() {
    await useGlobalDownloadLeaseStorage((storage) => storage.remove(globalDownloadLeaseStorageKey));
    activeGlobalDownloadLease = null;
}
/** 检查租约是否仍然属于指定标签页、请求和 fencing token。 */
function globalDownloadLeaseMatches(lease, tabId, requestId, leaseId) {
    return (lease.tabId === tabId &&
        lease.requestId === requestId &&
        (!leaseId || lease.leaseId === leaseId));
}
/** 在已经取得串行化锁的情况下执行 acquire、renew 或 release。 */
async function handleGlobalDownloadLeaseMessageLocked(msg, tabId) {
    const now = Date.now();
    const current = await loadGlobalDownloadLease();
    if (msg.msg === globalDownloadLeaseMsg.acquire) {
        if (current && current.expiresAt > now) {
            if (globalDownloadLeaseMatches(current, tabId, msg.requestId)) {
                return { granted: true, leaseId: current.leaseId };
            }
            return {
                granted: false,
                retryAfterMs: Math.min(1000, Math.max(100, current.expiresAt - now)),
            };
        }
        if (!msg.fileId) {
            return { granted: false, retryAfterMs: 1000 };
        }
        const lease = {
            leaseId: crypto.randomUUID(),
            requestId: msg.requestId,
            tabId,
            fileId: msg.fileId,
            expiresAt: now + globalDownloadLeaseTtlMs,
        };
        await storeGlobalDownloadLease(lease);
        return { granted: true, leaseId: lease.leaseId };
    }
    if (current &&
        msg.leaseId &&
        globalDownloadLeaseMatches(current, tabId, msg.requestId, msg.leaseId)) {
        if (msg.msg === globalDownloadLeaseMsg.renew) {
            // An expired owner may revive only if nobody has replaced its fencing token.
            const renewed = {
                ...current,
                expiresAt: now + globalDownloadLeaseTtlMs,
            };
            await storeGlobalDownloadLease(renewed);
            return { granted: true, leaseId: renewed.leaseId };
        }
        await clearGlobalDownloadLease();
        return { granted: true };
    }
    return { granted: false };
}
/** 串行执行一个来自指定标签页的租约操作。 */
async function handleGlobalDownloadLeaseMessage(msg, tabId) {
    if (!msg.requestId) {
        return { granted: false, retryAfterMs: 1000 };
    }
    return serializeGlobalDownloadLease(() => handleGlobalDownloadLeaseMessageLocked(msg, tabId));
}
/** 如果当前租约属于指定标签页，则立即清除它。 */
async function clearGlobalDownloadLeaseForTab(tabId) {
    await serializeGlobalDownloadLease(async () => {
        const current = await loadGlobalDownloadLease();
        if (current?.tabId === tabId) {
            await clearGlobalDownloadLease();
        }
    });
}
webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().tabs.onRemoved.addListener((tabId) => {
    clearGlobalDownloadLeaseForTab(tabId).catch((error) => {
        console.warn('Failed to clear global download lease for closed tab', error);
    });
});
webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().tabs.onUpdated.addListener((tabId, changeInfo) => {
    // 完整导航/刷新和 discarded 都会卸载旧文档，旧 content script 无法保证 finally 能执行。
    if (changeInfo.discarded === true || changeInfo.status === 'loading') {
        clearGlobalDownloadLeaseForTab(tabId).catch((error) => {
            console.warn('Failed to clear global download lease for unloaded tab', error);
        });
    }
});
webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().runtime.onConnect.addListener((port) => {
    if (port.name !== globalDownloadLeasePortName)
        return;
    const tabId = port.sender?.tab?.id;
    if (tabId === undefined) {
        port.disconnect();
        return;
    }
    port.onMessage.addListener((msg) => {
        if (!isGlobalDownloadLeaseMessage(msg))
            return;
        handleGlobalDownloadLeaseMessage(msg, tabId)
            .then((reply) => port.postMessage(reply))
            .catch((error) => {
            console.error('Global download lease port message failed', error);
            port.postMessage({
                granted: false,
                error: 'Global download lease storage unavailable',
            });
        });
    });
});
/** 判断未知 runtime 消息是否属于只读/持久化下载诊断协议。 */
function isDownloadDiagnosticMessage(msg) {
    if (!msg || typeof msg !== 'object')
        return false;
    const value = msg;
    if (value.msg === 'get_download_worker_diagnostics')
        return true;
    return value.msg === 'record_download_hang_diagnostic' && 'report' in value;
}
// 类型守卫，这是为了通过类型检查，所以只要求有 msg 属性
// 如果检查了其他属性，那么对于只有 msg 属性的简单消息就会不通过。所以不检查其他属性
function isMsg(msg) {
    return !!msg.msg;
}
webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().runtime.onMessage.addListener(async function (msg, sender) {
    const tabId = sender.tab?.id;
    const settingPatch = (0,_SettingPersistence__WEBPACK_IMPORTED_MODULE_1__.handleSettingPatch)(msg);
    if (settingPatch)
        return settingPatch;
    if (tabId !== undefined &&
        msg &&
        typeof msg === 'object' &&
        'msg' in msg &&
        (msg.msg === 'ppbd_check_404' || msg.msg === 'ppbd_record_404') &&
        'asset' in msg) {
        return (0,_download_MissingAssets__WEBPACK_IMPORTED_MODULE_0__.missingAssetRequest)(msg.asset, msg.msg === 'ppbd_record_404').catch((error) => {
            console.warn('404 cache unavailable', error);
            return false;
        });
    }
    if (isDownloadDiagnosticMessage(msg)) {
        if (msg.msg === 'get_download_worker_diagnostics') {
            if (tabId === undefined)
                return { unavailable: true, reason: 'no-tab-id' };
            let stored = {};
            let storedReadFailed = false;
            try {
                stored = await webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().storage.local.get(['batchNo', 'idList']);
            }
            catch {
                storedReadFailed = true;
            }
            const storedBatchNo = stored.batchNo;
            const storedIdList = stored.idList;
            return _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__.downloadWorkerDiagnostics.snapshot(tabId, {
                memoryBatchNo: batchNo[tabId],
                storedReadFailed,
                memoryIdListTotal: idList[tabId]?.length || 0,
                storedIdListTotal: storedIdList?.[tabId]?.length || 0,
                memoryIdList: idList[tabId] || [],
                storedBatchNo: storedBatchNo?.[tabId],
                storedIdList: storedIdList?.[tabId] || [],
            });
        }
        if (tabId === undefined)
            return { stored: false, reason: 'no-tab-id' };
        return _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__.downloadWorkerDiagnostics.persist(tabId, msg.report);
    }
    // msg 是 SendToBackEndData 类型，但是 webextension-polyfill 的 msg 是 unknown，
    // 不能直接在上面设置类型为 msg: SendToBackEndData，否则会报错。因此需要使用类型守卫，真麻烦
    if (!isMsg(msg)) {
        console.warn('收到了无效的消息:', msg);
        return false;
    }
    if (tabId === undefined)
        return false;
    // 当存在同名文件时，默认覆写，但前台也可以指定处理方式
    const conflictAction = msg.conflictAction || 'overwrite';
    // 下载作品的文件
    if (msg.msg === 'save_work_file') {
        _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__.downloadWorkerDiagnostics.enter(tabId, msg.diagnosticId, 'save-request-received', {
            workId: msg.id,
            fileName: msg.fileName,
        });
        // 当处于初始状态时，或者变量被回收了，就从存储中读取数据储存在变量中
        // 之后每当要使用这两个数据时，从变量读取，而不是从存储中获得。这样就解决了数据不同步的问题，而且性能更高
        if (Object.keys(batchNo).length === 0) {
            const data = await webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().storage.local.get(['batchNo', 'idList']);
            batchNo = data.batchNo;
            idList = data.idList;
        }
        // 如果开始了新一批的下载，重设批次编号，并清空下载索引
        if (batchNo[tabId] !== msg.taskBatch) {
            batchNo[tabId] = msg.taskBatch;
            idList[tabId] = [];
            setData({ batchNo, idList });
            // 这里存储数据时不需要使用 await，因为后面使用的是全局变量，所以不需要关心存储数据的同步问题
        }
        // 检查任务是否重复，不重复则下载
        if (!idList[tabId].includes(msg.id)) {
            // 储存该任务的索引
            idList[tabId].push(msg.id);
            setData({ idList });
            // 开始下载
            const _url = await getFileURL(msg);
            _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__.downloadWorkerDiagnostics.enter(tabId, msg.diagnosticId, 'browser-download-create-pending', { workId: msg.id, fileName: msg.fileName });
            webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().downloads
                .download({
                url: _url,
                filename: msg.fileName,
                conflictAction,
                saveAs: false,
            })
                .then((id) => {
                _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__.downloadWorkerDiagnostics.enter(tabId, msg.diagnosticId, 'browser-download-created', {
                    workId: msg.id,
                    fileName: msg.fileName,
                    browserDownloadId: id,
                });
                // id 是新建立的下载项的 id，使用它作为 key 保存数据
                dlData[id] = {
                    blobURLFront: msg.blobURL,
                    blobURLBack: _url.startsWith('blob:') ? _url : '',
                    id: msg.id,
                    tabId: tabId,
                    uuid: false,
                    diagnosticId: msg.diagnosticId,
                    browserDownloadId: id,
                };
            })
                .catch((error) => {
                _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__.downloadWorkerDiagnostics.enter(tabId, msg.diagnosticId, 'browser-download-create-rejected', {
                    workId: msg.id,
                    fileName: msg.fileName,
                    error: String(error),
                });
                console.error('downloads.download 失败', error);
                void persistDownloadWorkerIncident(tabId, 'browser-download-create-rejected', { workId: msg.id, fileName: msg.fileName, error: String(error) });
            });
        }
        else {
            _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__.downloadWorkerDiagnostics.enter(tabId, msg.diagnosticId, 'save-request-deduplicated', {
                workId: msg.id,
                fileName: msg.fileName,
                idListLength: idList[tabId].length,
            });
            await persistDownloadWorkerIncident(tabId, 'save-request-deduplicated', {
                workId: msg.id,
                fileName: msg.fileName,
                idListLength: idList[tabId].length,
            });
        }
    }
    // 有些文件本身不在抓取结果 store.result 里，所以也不会出现在下载进度条上
    // 对于这些文件直接下载，不需要返回下载结果
    if (msg.msg === 'no_reply' ||
        msg.msg === 'save_description_file' ||
        msg.msg === 'save_novel_cover_file' ||
        msg.msg === 'save_novel_embedded_image' ||
        msg.msg === 'save_novel_series_file') {
        const _url = await getFileURL(msg);
        webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().downloads
            .download({
            url: _url,
            filename: msg.fileName,
            conflictAction,
            saveAs: false,
        })
            .then((id) => {
            dlData[id] = {
                blobURLFront: msg.blobURL,
                blobURLBack: _url.startsWith('blob:') ? _url : '',
                id: msg.id,
                tabId: tabId,
                uuid: false,
                noReply: true,
            };
        });
    }
    // 使用 a.download 来下载文件时，不调用 downloads API，并且直接返回下载成功的模拟数据
    if (msg.msg === 'save_work_file_a_download') {
        const tabId = sender.tab.id;
        const data = {
            msg: 'downloaded',
            data: {
                url: '',
                id: msg.id,
                tabId,
                uuid: false,
                diagnosticId: msg.diagnosticId,
            },
            err: '',
        };
        _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__.downloadWorkerDiagnostics.enter(tabId, msg.diagnosticId, 'a-download-simulated-complete', { workId: msg.id, fileName: msg.fileName });
        deliverDownloadResult(tabId, data, { fileName: msg.fileName });
    }
    if (msg.msg === 'clearDownloadsTempData') {
        if (sender.tab?.id) {
            const tabId = sender.tab.id;
            delete idList[tabId];
            delete batchNo[tabId];
            setData({ batchNo, idList });
        }
    }
    return false;
});
const isFirefox = navigator.userAgent.includes('Firefox');
async function getFileURL(msg) {
    // 在 Chrome 的隐私窗口里，使用 dataURL
    if (msg.dataURL) {
        return msg.dataURL;
    }
    // 在 Firefox 里，使用 blob 并生成 blob URL
    if (isFirefox && msg.blob) {
        return URL.createObjectURL(msg.blob);
    }
    // 在 Chrome 的正常窗口里，使用 blob URL
    if (msg.blobURL) {
        return msg.blobURL;
    }
    console.error('没有找到可用的下载 URL 或数据');
    return '';
}
function revokeBlobURL(url) {
    if (url && url.startsWith('blob:')) {
        if (typeof URL !== 'undefined' &&
            typeof URL.revokeObjectURL === 'function') {
            URL.revokeObjectURL(url);
        }
    }
}
// 判断文件名是否变成了 UUID 格式。因为文件名处于整个绝对路径的中间，所以没加首尾标记 ^ $
const UUIDRegexp = /[0-9a-z]{8}-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{12}/;
// 监听下载变化事件
// 每个下载会触发两次 onChanged 事件
// Firefox Android 不支持 downloads API（注册监听器时会抛出 "Not implemented" 错误），所以不注册该监听器
if (!_Config__WEBPACK_IMPORTED_MODULE_6__.Config.downloadsAPIDisabled) {
    webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().downloads.onChanged.addListener(async function (detail) {
        // 根据 detail.id 取出保存的数据
        const _dlData = dlData[detail.id];
        if (_dlData) {
            let msg = '';
            let err = '';
            // 判断当前文件名是否正常。下载时必定会有一次 detail.filename.current 有值
            if (detail.filename && detail.filename.current) {
                const changedName = detail.filename.current;
                if (changedName.match(UUIDRegexp) !== null) {
                    // 文件名是 UUID
                    _dlData.uuid = true;
                }
                _dlData.browserSetFilename = changedName;
            }
            if (detail.state && detail.state.current === 'complete') {
                msg = 'downloaded';
                _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__.downloadWorkerDiagnostics.enter(_dlData.tabId, _dlData.diagnosticId, 'browser-download-complete', {
                    browserDownloadId: detail.id,
                    browserSetFilename: _dlData.browserSetFilename,
                });
            }
            if (detail.error && detail.error.current) {
                msg = 'download_err';
                err = detail.error.current;
                _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__.downloadWorkerDiagnostics.enter(_dlData.tabId, _dlData.diagnosticId, 'browser-download-error', { browserDownloadId: detail.id, error: err });
                // 当保存一个文件出错时，从任务记录列表里删除它，以便前台重试下载
                const list = idList[_dlData.tabId];
                const idIndex = list?.indexOf(_dlData.id) ?? -1;
                if (!_dlData.noReply && idIndex >= 0) {
                    list.splice(idIndex, 1);
                    setData({ idList });
                }
            }
            if (msg) {
                // 返回信息
                if (!_dlData.noReply) {
                    deliverDownloadResult(_dlData.tabId, { msg, data: _dlData, err });
                }
                else {
                    _DownloadWorkerDiagnostics__WEBPACK_IMPORTED_MODULE_7__.downloadWorkerDiagnostics.finish(_dlData.tabId, _dlData.diagnosticId, 'result-not-required', {
                        browserDownloadId: detail.id,
                        resultMessage: msg,
                        nativeError: err,
                    });
                }
                // 吊销前后台生成的 blob URL
                revokeBlobURL(_dlData?.blobURLFront);
                revokeBlobURL(_dlData?.blobURLBack);
                // 删除保存的数据
                delete dlData[detail.id];
            }
        }
    });
}
// 清除不需要的数据，避免数据体积越来越大
async function clearData() {
    for (const key of Object.keys(idList)) {
        const tabId = parseInt(key);
        try {
            await webextension_polyfill__WEBPACK_IMPORTED_MODULE_5___default().tabs.get(tabId);
        }
        catch (error) {
            // 如果建立下载任务的标签页已经不存在，则会触发错误，如：
            // Unchecked runtime.lastError: No tab with id: 1943988409.
            // 此时删除对应的数据
            delete idList[tabId];
            delete batchNo[tabId];
        }
    }
    setData({ batchNo, idList });
}
setInterval(() => {
    clearData();
}, 3600000);

})();

/******/ })()
;
//# sourceMappingURL=background.js.map