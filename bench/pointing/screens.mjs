/**
 * 随机界面：给一个种子，出一块开着几个窗口的桌面。配色、字体、疏密、图标的粗细大小、语言、摆法全都随机。
 * 量“看着图能不能点准”用：没有哪个应用、哪种布局是特意挑的，也就没法照着它写死规则。
 *
 * 每个能点的东西带 data-t（人会怎么叫它）和 data-k（字、图标、框、勾选……），位置由页面自己量。
 */

/** 同一个种子永远得出同一串数。 */
export function dice(seed) {
  let a = (seed * 0x9e3779b1) >>> 0
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const d = { next, in: (lo, hi) => lo + next() * (hi - lo), int: (lo, hi) => Math.floor(lo + next() * (hi - lo + 1)), pick: (list) => list[Math.floor(next() * list.length)], maybe: (p) => next() < p }
  d.some = (list, n) => { const left = [...list], out = []; while (out.length < n && left.length) out.push(left.splice(Math.floor(next() * left.length), 1)[0]); return out }
  return d
}

/** 图标：24×24，只有线。[英文, 路径] */
export const ICONS = {
  搜索: ['Search', '<circle cx="10.500" cy="10.500" r="6.500"/><path d="M15.500 15.500 21 21"/>'], 设置: ['Settings', '<circle cx="12" cy="12" r="3"/><path d="M12 2.500v4M12 17.500v4M2.500 12h4M17.500 12h4M5.300 5.300l2.800 2.800M15.900 15.900l2.800 2.800M5.300 18.700l2.800-2.800M15.900 8.100l2.800-2.800"/>'],
  删除: ['Delete', '<path d="M4 6.500h16M9 6.500V4h6v2.500M6 6.500 7 21h10l1-14.500M10 10.500v6.500M14 10.500v6.500"/>'], 添加: ['Add', '<path d="M12 4v16M4 12h16"/>'], 关闭: ['Close', '<path d="M5 5l14 14M19 5 5 19"/>'], 收藏: ['Favorite', '<path d="M12 3l2.700 5.800 6.300.8-4.600 4.300 1.200 6.200L12 17l-5.600 3.100 1.200-6.200L3 9.600l6.300-.8z"/>'],
  喜欢: ['Like', '<path d="M12 20.500C5 15.500 3 12 3 8.800A4.800 4.800 0 0 1 12 6.500a4.800 4.800 0 0 1 9 2.300c0 3.200-2 6.700-9 11.700z"/>'], 通知: ['Notifications', '<path d="M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 1.500h-15zM10 20.500h4"/>'], 主页: ['Home', '<path d="M3.500 11.500 12 4l8.500 7.500M6 9.500V20h12V9.500"/>'], 用户: ['Profile', '<circle cx="12" cy="8" r="4"/><path d="M4 20.500c.8-4.200 3.800-6 8-6s7.200 1.800 8 6"/>'],
  播放: ['Play', '<path d="M7 4.500v15l12-7.500z"/>'], 暂停: ['Pause', '<path d="M8 5v14M16 5v14"/>'], 下一个: ['Next', '<path d="M6 5v14l10-7zM18.500 5v14"/>'], 上一个: ['Previous', '<path d="M18 5v14L8 12zM5.500 5v14"/>'], 音量: ['Volume', '<path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4.500 4.500 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/>'],
  相机: ['Camera', '<path d="M3.500 7.500h4l1.500-2.500h6l1.500 2.500h4V19h-17z"/><circle cx="12" cy="13" r="3.500"/>'], 麦克风: ['Microphone', '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3"/>'], 分享: ['Share', '<path d="M12 15V3.500M8 7l4-3.500L16 7M6 11H5v9.500h14V11h-1"/>'], 链接: ['Link', '<path d="M9.500 14.500l5-5M8 11l-2.500 2.500a3.700 3.700 0 0 0 5.200 5.200L13 16.500M16 13l2.500-2.500a3.700 3.700 0 0 0-5.200-5.200L11 7.500"/>'],
  下载: ['Download', '<path d="M12 4v11M8 11.500l4 4 4-4M5 20h14"/>'], 上传: ['Upload', '<path d="M12 15.500V4.500M8 8l4-4 4 4M5 20h14"/>'], 编辑: ['Edit', '<path d="M4 20l1-4.500L16 4.500l3.500 3.500L8.500 19z"/>'], 日历: ['Calendar', '<rect x="4" y="5.500" width="16" height="15" rx="1.500"/><path d="M4 10h16M8.500 3v4M15.500 3v4"/>'], 时钟: ['Clock', '<circle cx="12" cy="12" r="8.500"/><path d="M12 7v5l3.500 2"/>'],
  锁: ['Lock', '<rect x="5" y="11" width="14" height="9.500" rx="1.500"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'], 文件夹: ['Folder', '<path d="M3.500 19V5.500h6l2 2.500h9V19z"/>'], 图片: ['Image', '<rect x="3.500" y="5" width="17" height="14" rx="1.500"/><circle cx="8.500" cy="10" r="1.500"/><path d="M5 18l5-5 3 3 3-4 4 5"/>'], 列表: ['List', '<path d="M8.500 6h12M8.500 12h12M8.500 18h12M4 6h.5M4 12h.5M4 18h.5"/>'], 网格: ['Grid', '<path d="M4 4h6.500v6.500H4zM13.500 4H20v6.500h-6.500zM4 13.500h6.500V20H4zM13.500 13.500H20V20h-6.500z"/>'],
  筛选: ['Filter', '<path d="M3.500 5h17l-6.500 8v6.500l-4-2V13z"/>'], 刷新: ['Refresh', '<path d="M19.500 8A8.300 8.300 0 1 0 20.500 13M20 3.500V8.500h-5"/>'], 撤销: ['Undo', '<path d="M8 5 4 9l4 4M4 9h10a5.500 5.500 0 0 1 0 11H9"/>'], 重做: ['Redo', '<path d="M16 5l4 4-4 4M20 9H10a5.500 5.500 0 0 0 0 11h5"/>'], 粗体: ['Bold', '<path d="M7 4.500h6a3.600 3.600 0 0 1 0 7.200H7zM7 11.700h7a3.900 3.900 0 0 1 0 7.800H7z"/>'], 斜体: ['Italic', '<path d="M10 4.500h7M7 19.500h7M14 4.500l-4 15"/>'],
  下划线: ['Underline', '<path d="M7 4v7.500a5 5 0 0 0 10 0V4M5.500 20.500h13"/>'], 放大: ['Zoom in', '<circle cx="10.500" cy="10.500" r="6.500"/><path d="M15.500 15.500 21 21M7.500 10.500h6M10.500 7.500v6"/>'], 缩小: ['Zoom out', '<circle cx="10.500" cy="10.500" r="6.500"/><path d="M15.500 15.500 21 21M7.500 10.500h6"/>'], 购物车: ['Cart', '<path d="M3 4.500h2.500L8 15.500h10l2.500-8H6.500"/><circle cx="9" cy="19.500" r="1.300"/><circle cx="17" cy="19.500" r="1.300"/>'], 位置: ['Location', '<path d="M12 21.500c-5-5.500-7-8.500-7-11.500a7 7 0 0 1 14 0c0 3-2 6-7 11.500z"/><circle cx="12" cy="10" r="2.500"/>'],
  电话: ['Call', '<path d="M5 4h4l1.500 5L8 10.500a12 12 0 0 0 5.500 5.500L15 13.500l5 1.500v4c-8 1.500-16.500-7-15-15z"/>'], 邮件: ['Mail', '<rect x="3" y="5.500" width="18" height="13.500" rx="1.500"/><path d="M3.500 7l8.500 6.500L20.500 7"/>'], 评论: ['Comment', '<path d="M4 5h16v11.500h-8.500L7 20.500v-4H4z"/>'], 预览: ['Preview', '<path d="M2.500 12C5 7.500 8 5.500 12 5.500s7 2 9.500 6.500c-2.500 4.500-5.500 6.500-9.500 6.500S5 16.500 2.500 12z"/><circle cx="12" cy="12" r="3"/>'], 标签: ['Tag', '<path d="M3.500 3.500h8L21 13l-8 8-9.500-9.500zM8 8h.5"/>'],
  图表: ['Chart', '<path d="M4 20.500h17M7 17v-5M12 17V5M17 17V9"/>'], 打印: ['Print', '<path d="M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6.500H7z"/>'], 帮助: ['Help', '<circle cx="12" cy="12" r="9"/><path d="M9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.7.400-1 .8-1 1.700M12 16.800v.2"/>'], 更多: ['More', '<path d="M5 12h.5M12 12h.5M19 12h.5"/>'], 菜单: ['Menu', '<path d="M4 6h16M4 12h16M4 18h16"/>'], 全屏: ['Full screen', '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'],
  发送: ['Send', '<path d="M3 11.500 21 3l-6 18-3.500-7.500z"/>'], 表情: ['Emoji', '<circle cx="12" cy="12" r="9"/><path d="M8.500 14.500a4.500 4.500 0 0 0 7 0M9 9.500h.1M15 9.500h.1"/>'], 附件: ['Attach', '<path d="M19 11.500l-7.500 7.500a4.500 4.500 0 0 1-6.500-6.500L13 5a3 3 0 0 1 4.300 4.300L10 16.500a1.500 1.500 0 0 1-2.200-2.200l6.200-6"/>'], 复制: ['Copy', '<rect x="8" y="8" width="12" height="12.500" rx="1.500"/><path d="M16 8V4H4v12h4"/>'], 太阳: ['Brightness', '<circle cx="12" cy="12" r="4"/><path d="M12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.500 5.500 7 7M17 17l1.500 1.500M5.500 18.500 7 17M17 7l1.500-1.500"/>'],
}
const ZH = {
  people: '林晚 赵子昂 苏黎 周牧野 沈知夏 何沐 江远 顾云舟 叶青 程锦 罗一舟 白露 唐果 许诺 秦川 杜若 温言 贺兰 方圆 邱泽'.split(' '),
  nouns: '季度总结 春游照片 预算草稿 会议纪要 装修清单 课程安排 旅行计划 读书笔记 产品说明 合同扫描件 菜谱 简历 发票 体检报告 播客脚本 设计稿 问卷结果 值班表 采购单 演讲稿 周末安排 数据备份 房租账单 健身记录 面试题 宣传海报 客户名单 测试用例 会员须知 活动方案'.split(' '),
  verbs: '保存 取消 提交 确定 登录 注册 导出 导入 立即购买 加入清单 查看详情 下一步 上一步 应用 重置 继续 开始试用 联系我们 了解更多 全部已读 邀请成员 新建项目 清空 归档 标为完成 切换账号 立即更新 稍后提醒 复制链接 打开文件夹'.split(' '),
  nav: '首页 动态 消息 任务 日程 文件 团队 报表 回收站 草稿箱 已发送 归档箱 账单 订单 优惠 地址 安全 隐私 外观 语言 键盘 网络 声音 显示器 电池 存储空间 关于 版本记录 帮助中心 招聘'.split(' '),
  settings: '自动更新 深色外观 消息提醒 显示农历 自动播放 省流量模式 夜间护眼 允许定位 同步到云端 显示未读数 开机启动 拼写检查 振动反馈 屏幕常亮 仅好友可见 记住密码 使用小号字体 显示缩略图'.split(' '),
  words: '这是一段随便写的说明文字，只是为了占地方，看起来像真的一样。'.split(''), menu: ['文件', '编辑', '显示', '插入', '格式', '窗口', '帮助'], search: '搜索', page: '第', row: (n, w) => `“${n}”那一行的${w}`, tab: (n) => `“${n}”标签上的关闭`, icon: (n) => `${n}图标`,
}
const EN = {
  people: 'Ava Stone|Liam Park|Noah Reyes|Mia Chen|Ethan Cole|Zoe Hart|Lucas Byrne|Ivy Lane|Owen Marsh|Nora Quinn|Eli Frost|Ruby West|Theo Grant|Isla Moore|Jude Hale|Cora Finch'.split('|'),
  nouns: 'Quarterly review|Trip photos|Budget draft|Meeting notes|Reading list|Course outline|Launch plan|Interview guide|Invoice 0412|Floor plan|Podcast script|Survey results|Shift roster|Order form|Keynote talk|Backup log|Rent receipt|Workout log|Test cases|Poster mockup|Client list|Member guide|Event brief|Recipe box'.split('|'),
  verbs: 'Save|Cancel|Submit|Confirm|Sign in|Sign up|Export|Import|Buy now|Add to list|View details|Next step|Go back|Apply|Reset|Continue|Start free trial|Contact us|Learn more|Mark all read|Invite people|New project|Clear all|Archive|Mark done|Switch account|Update now|Remind me later|Copy link|Open folder'.split('|'),
  nav: 'Overview|Activity|Messages|Tasks|Schedule|Files|Team|Reports|Trash|Drafts|Sent|Archive box|Billing|Orders|Coupons|Addresses|Security|Privacy|Appearance|Language|Keyboard|Network|Sound|Displays|Battery|Storage|About|Changelog|Help center|Careers'.split('|'),
  settings: 'Automatic updates|Dark appearance|Message alerts|Show week numbers|Autoplay|Low data mode|Night shift|Allow location|Sync to cloud|Unread badge|Launch at login|Check spelling|Haptic feedback|Keep screen on|Friends only|Remember password|Compact text|Show thumbnails'.split('|'),
  words: 'Some filler copy that only takes up room here so the page looks like a real one. '.split(''), menu: ['File', 'Edit', 'View', 'Insert', 'Format', 'Window', 'Help'], search: 'Search', page: 'Page', row: (n, w) => `${w} in the “${n}” row`, tab: (n) => `Close on the “${n}” tab`, icon: (n) => `${n} icon`,
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** @returns {{ html: string, width: number, height: number, lang: 'zh'|'en' }} */
export function randomScreen(seed) {
  const d = dice(seed)
  const [width, height] = d.pick([[1440, 900], [1512, 982], [1728, 1117], [1920, 1080], [2304, 1296], [2560, 1440]])
  const lang = d.maybe(0.62) ? 'zh' : 'en', W = lang === 'zh' ? ZH : EN
  const used = new Set()
  const fresh = (list) => { for (let i = 0; i < 40; i++) { const x = d.pick(list); if (!used.has(x)) { used.add(x); return x } } const x = `${d.pick(list)} ${d.int(2, 99)}`; used.add(x); return x }
  const iconNames = Object.keys(ICONS)
  /** 一个窗口一套样子。 */
  const theme = () => {
    const dark = d.maybe(0.42), hue = d.int(0, 359), sat = d.int(0, 26)
    const bg = dark ? `hsl(${hue} ${sat}% ${d.int(9, 17)}%)` : `hsl(${hue} ${sat}% ${d.int(94, 100)}%)`
    return { dark, bg, side: dark ? `hsl(${hue} ${sat}% ${d.int(12, 21)}%)` : `hsl(${hue} ${sat}% ${d.int(89, 96)}%)`, card: dark ? `hsl(${hue} ${sat}% ${d.int(18, 26)}%)` : '#fff', ink: dark ? `hsl(${hue} 12% ${d.int(80, 96)}%)` : `hsl(${hue} 14% ${d.int(8, 28)}%)`, soft: dark ? `hsl(${hue} 8% ${d.int(52, 68)}%)` : `hsl(${hue} 8% ${d.int(40, 58)}%)`,
      line: dark ? `hsl(${hue} 10% 28%)` : `hsl(${hue} 14% 86%)`, accent: `hsl(${d.int(0, 359)} ${d.int(55, 90)}% ${dark ? d.int(56, 68) : d.int(38, 52)}%)`, radius: d.pick([0, 3, 6, 8, 12, 18]), font: d.pick(['PingFang SC', 'Helvetica Neue', 'Hiragino Sans GB', 'Songti SC', 'Avenir Next', 'Arial']), size: d.int(11, 16), gap: d.int(4, 14), icon: d.int(12, 26), stroke: d.pick([1.2, 1.6, 2, 2.4]), border: d.maybe(0.5), shadow: d.maybe(0.5) }
  }
  const t = (name, kind, html, style = '', tag = 'div') => `<${tag} data-t="${esc(name)}" data-k="${kind}" style="${style}">${html}</${tag}>`
  const svg = (key, th, size = th.icon) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${th.stroke}" stroke-linecap="round" stroke-linejoin="round">${ICONS[key][1]}</svg>`
  const iconButton = (th, { size, pad, name, key } = {}) => {
    const k = key ?? d.pick(iconNames), word = lang === 'zh' ? k : ICONS[k][0], label = name ?? W.icon(word)
    if (!name) { if (used.has(label)) return ''; used.add(label) }
    const p = pad ?? d.int(2, 9)
    return t(label, 'icon', svg(k, th, size), `display:inline-flex;padding:${p}px;border-radius:${th.radius}px;color:${d.maybe(0.2) ? th.accent : th.ink};${d.maybe(0.2) ? `border:1px solid ${th.line};` : ''}flex:none`)
  }
  const icons = (th, n, o) => Array.from({ length: n }, () => iconButton(th, o)).join('')
  const button = (th, name = fresh(W.verbs)) => { const kind = d.int(0, 3); return t(name, 'text', esc(name), `display:inline-block;padding:${d.int(3, 10)}px ${d.int(8, 22)}px;border-radius:${th.radius}px;white-space:nowrap;${kind === 0 ? `background:${th.accent};color:#fff` : kind === 1 ? `border:1px solid ${th.line}` : kind === 2 ? `color:${th.accent}` : `background:${th.side};border:1px solid ${th.line}`}`) }
  const filler = (n) => { let s = ''; while (s.length < n) s += W.words.join(''); return esc(s.slice(0, n)) }
  const field = (th, w) => { const name = `${W.search}${lang === 'zh' ? '' : ' '}${fresh(W.nouns)}`; return t(name, 'field', `<span style="color:${th.soft}">${esc(name)}</span>`, `display:inline-flex;align-items:center;box-sizing:border-box;width:${w}px;padding:${d.int(3, 8)}px 9px;border:1px solid ${th.line};border-radius:${th.radius}px;background:${th.card};white-space:nowrap;overflow:hidden`) }
  const thumb = (h) => `<div style="height:${h}px;background:linear-gradient(${d.int(0, 359)}deg,hsl(${d.int(0, 359)} 60% 60%),hsl(${d.int(0, 359)} 60% 40%))"></div>`
  const row = (inner, s = '') => `<div style="display:flex;align-items:center;${s}">${inner}</div>`
  const side = (th, w) => `<div style="width:${w}px;flex:none;background:${th.side};padding:${th.gap}px;box-sizing:border-box;overflow:hidden">${d.some(W.nav, d.int(5, 14)).map((n) => { if (used.has(n)) return ''; used.add(n); return t(n, 'text', `${d.maybe(0.6) ? svg(d.pick(iconNames), th, Math.round(th.size * 1.1)) : ''}<span>${esc(n)}</span>`, `display:flex;gap:7px;align-items:center;padding:${d.int(2, 8)}px 8px;border-radius:${th.radius}px;white-space:nowrap`) }).join('')}</div>`

  const kinds = {
    table(th) {
      const rows = d.int(6, 18), h = d.int(22, 46), check = d.maybe(0.5), star = d.pick(['收藏', '删除', '更多', '下载', '编辑', null]), cols = d.some(W.nav, d.int(2, 4)).filter((c) => !used.has(c)); cols.forEach((c) => used.add(c))
      const word = star && (lang === 'zh' ? `${star}图标` : `${ICONS[star][0]} icon`)
      return row(side(th, d.int(130, 230)) + `<div style="flex:1;min-width:0;align-self:stretch;overflow:hidden">${row(`${icons(th, d.int(3, 8))}<span style="flex:1"></span>${field(th, d.int(130, 240))}${button(th)}`, `gap:${th.gap}px;padding:8px 12px;border-bottom:1px solid ${th.line}`)}
        ${row(cols.map((c) => t(c, 'text', esc(c), `flex:1;color:${th.soft};font-size:${th.size - 1}px`)).join(''), `padding:5px 16px;border-bottom:1px solid ${th.line}`)}
        ${Array.from({ length: rows }, () => { const n = fresh(W.nouns); return row(`${check ? t(W.row(n, lang === 'zh' ? '勾选框' : 'checkbox'), 'check', '', `width:${d.int(11, 15)}px;aspect-ratio:1;border:1.4px solid ${th.soft};border-radius:3px;margin-right:9px;flex:none`) : ''}${t(n, 'text', esc(n), 'flex:none')}<span style="flex:1"></span><span style="color:${th.soft}">${d.int(1, 12)}-${d.int(1, 28)}</span>${star ? iconButton(th, { name: W.row(n, word), key: star, size: Math.max(11, th.icon - 4), pad: 4 }) : ''}`, `height:${h}px;padding:0 16px;border-bottom:1px solid ${th.line};gap:6px`) }).join('')}</div>`, 'height:100%;align-items:stretch')
    },
    page(th) {
      const cols = d.int(2, 5), n = cols * d.int(1, 3)
      return `<div style="height:100%;overflow:hidden">${row(`<b style="font-size:${th.size + 6}px;color:${th.accent}">${esc(fresh(W.nouns))}</b>${d.some(W.nav, d.int(3, 7)).map((x) => { if (used.has(x)) return ''; used.add(x); return t(x, 'text', esc(x), 'white-space:nowrap') }).join('')}<span style="flex:1"></span>${field(th, d.int(140, 280))}${icons(th, d.int(1, 4))}${button(th)}`, `gap:${th.gap + 8}px;padding:10px 20px;border-bottom:1px solid ${th.line}`)}
        <div style="display:grid;grid-template-columns:repeat(${cols},1fr);gap:${th.gap + 8}px;padding:20px">${Array.from({ length: n }, () => { const name = fresh(W.nouns); return `<div style="background:${th.card};border-radius:${th.radius}px;overflow:hidden;${th.border ? `border:1px solid ${th.line}` : ''}">${thumb(d.int(50, 130))}<div style="padding:10px">${t(name, 'text', esc(name), 'display:inline-block;font-weight:600')}<div style="color:${th.soft};font-size:${th.size - 1}px;margin:4px 0 8px">${filler(d.int(18, 60))}</div>${row(`${t(W.row(name, lang === 'zh' ? '购买' : 'Buy'), 'text', lang === 'zh' ? '购买' : 'Buy', `padding:3px 10px;border-radius:${th.radius}px;background:${th.accent};color:#fff`)}<span style="flex:1"></span>${iconButton(th, { name: W.row(name, lang === 'zh' ? '喜欢图标' : 'Like icon'), key: '喜欢', size: d.int(12, 20), pad: 3 })}`)}</div></div>` }).join('')}</div>
        ${row(Array.from({ length: 8 }, (_, i) => t(lang === 'zh' ? `第 ${i + 1} 页` : `Page ${i + 1}`, 'text', String(i + 1), `padding:3px 9px;border:1px solid ${th.line};border-radius:${th.radius}px`)).join(''), 'gap:5px;justify-content:center;padding:4px')}</div>`
    },
    settings(th) {
      return row(side(th, d.int(140, 220)) + `<div style="flex:1;padding:16px 22px;overflow:hidden">${d.some(W.settings, d.int(7, 15)).map((s) => { if (used.has(s)) return ''; used.add(s); const on = d.maybe(0.5), kind = d.int(0, 3), tone = on ? th.accent : th.line
        const what = kind === 0 ? t(W.row(s, lang === 'zh' ? '开关' : 'switch'), 'check', `<i style="display:block;width:14px;height:14px;border-radius:9px;background:#fff;margin-left:${on ? 16 : 2}px"></i>`, `width:32px;height:18px;border-radius:9px;background:${tone};display:flex;align-items:center`) : kind === 1 ? t(W.row(s, lang === 'zh' ? '勾选框' : 'checkbox'), 'check', '', `width:14px;height:14px;border:1.500px solid ${th.soft};border-radius:3px;background:${on ? th.accent : 'transparent'}`) : kind === 2 ? t(W.row(s, lang === 'zh' ? '单选圆点' : 'radio button'), 'check', '', `width:13px;height:13px;border:1.500px solid ${th.soft};border-radius:9px`) : row(`${t(W.row(s, lang === 'zh' ? '减号' : 'minus'), 'icon', '−', `padding:0 6px;border:1px solid ${th.line}`)}<span style="padding:0 8px">${d.int(1, 40)}</span>${t(W.row(s, lang === 'zh' ? '加号' : 'plus'), 'icon', '+', `padding:0 6px;border:1px solid ${th.line}`)}`)
        return row(`<span>${esc(s)}</span><span style="flex:1"></span>${what}`, `height:${d.int(26, 44)}px;border-bottom:1px solid ${th.line}`) }).join('')}${row(`<span style="flex:1"></span>${button(th)}${button(th)}`, 'gap:10px;margin-top:16px')}</div>`, 'height:100%;align-items:stretch')
    },
    editor(th) {
      const tabs = Array.from({ length: d.int(3, 7) }, () => `${fresh(W.nouns)}`), shapes = d.some([['红', 'red', '#e5484d'], ['蓝', 'blue', '#3e63dd'], ['绿', 'green', '#30a46c'], ['黄', 'yellow', '#ffc53d'], ['紫', 'purple', '#8e4ec6'], ['橙', 'orange', '#f76b15']], d.int(3, 6))
      return `<div style="height:100%;display:flex;flex-direction:column">${row(tabs.map((n) => row(`<span>${esc(n)}</span>${t(W.tab(n), 'icon', svg('关闭', th, d.int(8, 12)), 'padding:3px;display:inline-flex')}`, `gap:6px;padding:5px 10px;border-right:1px solid ${th.line}`)).join(''), `background:${th.side}`)}
        ${row(icons(th, d.int(10, 20), { size: d.int(12, 20), pad: d.int(2, 6) }), `gap:${d.int(1, 6)}px;padding:4px 8px;border-bottom:1px solid ${th.line};flex-wrap:wrap`)}
        <div style="flex:1;display:flex;min-height:0"><div style="flex:1;position:relative;background:${th.card};margin:10px">${shapes.map(([zh, en, c]) => { const round = d.maybe(0.5), s = d.int(9, 90); return t(lang === 'zh' ? `${zh}色的${round ? '圆' : '方块'}` : `${en} ${round ? 'circle' : 'square'}`, 'shape', '', `position:absolute;left:${d.int(3, 88)}%;top:${d.int(4, 82)}%;width:${s}px;height:${s}px;background:${c};border-radius:${round ? '50%' : '2px'}`) }).join('')}</div>
        <div style="width:${d.int(150, 240)}px;padding:10px;border-left:1px solid ${th.line};overflow:hidden">${d.some(W.nav, 6).map((n) => { if (used.has(n)) return ''; used.add(n); return row(`<span style="color:${th.soft};flex:1">${esc(n)}</span>${t(W.row(n, lang === 'zh' ? '下拉箭头' : 'dropdown arrow'), 'icon', '▾', `padding:0 5px;border:1px solid ${th.line}`)}`, 'height:26px') }).join('')}${button(th)}</div></div>
        ${row(d.some(W.nav, 4).map((n) => { if (used.has(n)) return ''; used.add(n); return t(n, 'text', esc(n), `font-size:${d.int(9, 11)}px;color:${th.soft}`) }).join(''), `gap:16px;padding:3px 10px;background:${th.side}`)}</div>`
    },
    chat(th) {
      return row(`<div style="width:${d.int(170, 270)}px;flex:none;background:${th.side};overflow:hidden">${Array.from({ length: d.int(6, 13) }, () => { const n = fresh(W.people); return t(n, 'text', `<div style="width:30px;height:30px;border-radius:${th.radius}px;background:hsl(${d.int(0, 359)} 50% 60%);flex:none"></div><div style="overflow:hidden"><b>${esc(n)}</b><div style="color:${th.soft};font-size:${th.size - 2}px;white-space:nowrap">${filler(d.int(8, 22))}</div></div>`, `display:flex;gap:9px;padding:7px 10px;align-items:center`) }).join('')}</div>
        <div style="flex:1;display:flex;flex-direction:column;min-width:0">${row(`<b>${esc(fresh(W.people))}</b><span style="flex:1"></span>${icons(th, d.int(2, 5))}`, `padding:8px 14px;border-bottom:1px solid ${th.line}`)}<div style="flex:1;padding:14px;overflow:hidden">${Array.from({ length: d.int(3, 9) }, () => `<div style="max-width:62%;margin:7px 0 7px ${d.maybe(0.5) ? 'auto' : '0'};padding:7px 11px;border-radius:${th.radius}px;background:${th.card};border:1px solid ${th.line}">${filler(d.int(6, 70))}</div>`).join('')}</div>
        ${row(`${icons(th, d.int(2, 6))}<span style="flex:1"></span>${button(th)}`, `gap:4px;padding:8px 12px;border-top:1px solid ${th.line}`)}</div>`, 'height:100%;align-items:stretch')
    },
    month(th) {
      const m = d.int(1, 12), first = d.int(0, 6)
      return `<div style="height:100%;display:flex;flex-direction:column">${row(`<b style="font-size:${th.size + 5}px">${lang === 'zh' ? `${m} 月` : `Month ${m}`}</b><span style="flex:1"></span>${icons(th, 3)}${button(th)}`, 'padding:10px 14px;gap:6px')}<div style="flex:1;display:grid;grid-template-columns:repeat(7,1fr);grid-auto-rows:1fr;border-top:1px solid ${th.line}">${Array.from({ length: 35 }, (_, i) => { const day = i - first + 1, ok = day > 0 && day <= 30, ev = ok && d.maybe(0.2) ? fresh(W.nouns) : null; return `<div data-cell style="border:0 solid ${th.line};border-width:0 1px 1px 0;padding:4px;overflow:hidden">${ok ? t(lang === 'zh' ? `${m} 月 ${day} 日` : `day ${day} of month ${m}`, 'text', String(day), 'display:inline-block;padding:1px 4px') : ''}${ev ? t(ev, 'text', esc(ev), `background:${th.accent};color:#fff;border-radius:3px;padding:1px 5px;font-size:${th.size - 2}px;white-space:nowrap;overflow:hidden`) : ''}</div>` }).join('')}</div></div>`
    },
  }
  const windows = [], count = d.int(1, 4)
  for (let i = 0; i < count; i++) {
    const th = theme(), last = i === count - 1, w = d.int(Math.min(620, width * 0.4), width * (last ? 0.82 : 0.7)), h = d.int(Math.min(430, height * 0.4), height * 0.8), x = d.int(0, width - w), y = d.int(26, height - h - 4), kind = d.pick(Object.keys(kinds))
    windows.push(`<section style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:${th.bg};color:${th.ink};font:${th.size}px/1.35 '${th.font}','PingFang SC',sans-serif;border-radius:${d.pick([0, 8, 12])}px;${d.maybe(0.85) ? 'box-shadow:0 12px 40px #0006,0 0 0 .5px #0005' : `outline:1px solid ${th.line}`}">${kinds[kind](th)}</section>`)
  }
  if (d.maybe(0.35)) { // 压在上面的菜单或者对话框
    const th = theme(), menu = d.maybe(0.5), items = Array.from({ length: d.int(4, 11) }, () => fresh(W.verbs))
    windows.push(`<section style="left:${d.int(40, width - 400)}px;top:${d.int(60, height - 420)}px;width:${menu ? d.int(150, 260) : d.int(300, 440)}px;background:${th.card};color:${th.ink};font:${th.size}px/1.35 '${th.font}','PingFang SC',sans-serif;border-radius:${th.radius}px;box-shadow:0 8px 30px #0008,0 0 0 .5px #0006;padding:${menu ? 5 : 18}px">${menu ? items.map((n) => t(n, 'text', esc(n), `padding:${d.int(2, 7)}px 12px`)).join('') : `<b>${esc(fresh(W.nouns))}</b><p style="color:${th.soft}">${filler(d.int(20, 90))}</p>${row(`<span style="flex:1"></span>${button(th, items[0])}${button(th, items[1])}`, 'gap:9px')}`}</section>`)
  }
  const html = `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:linear-gradient(${d.int(0, 359)}deg,hsl(${d.int(0, 359)} 45% ${d.int(20, 70)}%),hsl(${d.int(0, 359)} 45% ${d.int(20, 70)}%))}section{position:absolute;overflow:hidden}nav{position:absolute;inset:0 0 auto;height:24px;background:#ffffffb8;color:#111;font:13px/24px 'PingFang SC';display:flex;gap:18px;padding:0 16px}</style><nav>${W.menu.map((m) => `<span>${m}</span>`).join('')}</nav>${windows.join('')}`
  return { html, width, height, lang }
}

/**
 * 在页面里跑：现在看得见、点得着的都在哪儿。名字重复的不要（说不清是哪一个），被盖住的不要。
 * 真网页也用它：没有 data-t 的，照看得见的字、aria-label、占位的字叫。
 */
export function collect() {
  const marked = document.querySelector('[data-t]')
  const all = [...document.querySelectorAll(marked ? '[data-t]' : 'a[href],button,[role=button],[role=link],[role=tab],[role=checkbox],[role=switch],[role=menuitem],[role=radio],input:not([type=hidden]),select,textarea,summary')]
  const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
  const seen = new Map(), out = []
  /** 名字里引用的那几个字要看得见，不然谁也说不清是哪一行。 */
  const readable = (el, words) => {
    for (let row = el.parentElement, k = 0; row && k < 6; k++, row = row.parentElement) {
      const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
      for (let node; (node = walk.nextNode());) if (clean(node.data) === words) {
        const range = document.createRange(); range.selectNodeContents(node)
        const r = range.getBoundingClientRect(), hits = [0.1, 0.5, 0.9].map((a) => document.elementFromPoint(r.left + r.width * a, r.top + r.height / 2))
        return hits.every((h) => h && (h === node.parentElement || node.parentElement.contains(h) || h.contains(node.parentElement) && h.closest('section') === row.closest('section')))
      }
    }
    return false
  }
  for (const el of all) {
    const r = el.getBoundingClientRect(), css = getComputedStyle(el)
    if (r.width < 6 || r.height < 6 || r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight || css.visibility === 'hidden' || Number(css.opacity) < 0.3) continue
    const spots = [[0.5, 0.5], [0.2, 0.3], [0.8, 0.7]].map(([a, b]) => document.elementFromPoint(r.left + r.width * a, r.top + r.height * b))
    if (!spots.every((s) => s && (s === el || el.contains(s)))) continue
    const text = clean(el.innerText), field = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !/^(submit|button|image|reset)$/.test(el.type)
    const name = marked ? el.dataset.t : clean(text || el.getAttribute('aria-label') || el.title || el.placeholder || (el.type === 'submit' ? el.value : '') || el.querySelector('img[alt]')?.alt)
    if (!name || name.length > 40 || !/[\p{L}\p{N}]/u.test(name)) continue
    const about = marked && /[“"]([^”"]+)[”"]/.exec(name)?.[1]
    if (about && !readable(el, about) || marked && el.dataset.k === 'field' && r.width < 90) continue
    seen.set(name, (seen.get(name) ?? 0) + 1)
    // 日历里的一天：点在那一格里哪儿都是它，不只那个小数字。格子里还有别的（日程）就不算
    const round = (b) => [b.left, b.top, b.width, b.height].map((v) => Math.round(v * 10) / 10), cell = el.closest('[data-cell]')
    out.push({ name, kind: marked ? el.dataset.k : field ? 'field' : text ? 'text' : 'icon', box: round(r), ...(cell && cell.querySelectorAll('[data-t]').length === 1 ? { area: round(cell.getBoundingClientRect()) } : {}) })
  }
  return out.filter((x) => seen.get(x.name) === 1)
}

/** 从一屏里挑 n 个：小的、图标、勾选框多挑一些，点偏的多半是它们。 */
export function sample(targets, n, seed) {
  const d = dice(seed + 7919), groups = new Map()
  for (const t of targets) { const g = `${t.kind === 'text' ? 'text' : t.kind}${Math.min(t.box[2], t.box[3]) < 18 ? '-s' : ''}`; groups.set(g, [...(groups.get(g) ?? []), t]) }
  const out = []
  for (let lists = [...groups.values()]; out.length < n && lists.some((l) => l.length);) for (const l of lists) if (l.length && out.length < n) out.push(l.splice(Math.floor(d.next() * l.length), 1)[0])
  return out
}
