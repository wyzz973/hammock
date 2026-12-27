/** 慢读：长文章，要滚。字号能调，有目录、收藏、评论。 */
(() => {
  const { h, ui } = Desk
  const P = (title, ...ps) => ({ title, ps })
  const POSTS = [
    { id: 'swift', title: '城里的雨燕为什么从不落地', by: '贺知秋', date: '12月18日', min: 7, kind: '自然', scene: 'balloon', lead: '它们在天上吃、在天上睡，一年里有十个月脚不沾地。', parts: [
      P('一辈子都在飞', '北京雨燕的脚趾全朝前长，抓得住墙缝，却站不住平地。落到地上的雨燕要么受了伤，要么是第一次离巢没飞起来。', '研究者给三十一只雨燕背上了不到一克重的记录器。结果显示，从七月离开到第二年四月回来，它们几乎一次都没有停过。'),
      P('睡在两千米高的地方', '黄昏时雨燕会一圈一圈往上飞，升到两千米上下，然后张着翅膀慢慢滑下来。大脑的两半轮流休息，每次只有几秒钟。', '“我们一直以为它们夜里会找地方过夜，”记录组的负责人说，“其实天空就是它们的床。”'),
      P('一年飞三万八千公里', '它们从城楼的木缝出发，穿过中亚，沿着红海往南，一直飞到非洲南端，再原路回来。来回一趟大约三万八千公里，差不多绕赤道一圈。', '迁飞途中最怕的不是远，是连着几天的阴雨。没有虫子可吃，雨燕只能绕开整片云。'),
      P('城楼和木缝', '过去雨燕把巢筑在城楼的斗拱里。老房子修缮时常常封上缝隙，回来的雨燕在门前转上几天，找不到入口。', '近几年有人在新楼的檐下装巢箱。巢箱的口宽三厘米，高六厘米，太大了麻雀会先住进去。', '去年装上的二百四十个巢箱里，有五十七个住进了雨燕。'),
      P('怎样帮到它们', '如果捡到落地的雨燕，不要往天上抛。先看翅膀有没有伤，再把它放在高处的手掌上，让它自己起飞。', '不要喂米粒和面包虫干。它只吃活的飞虫，吃错东西反而会死。', '每年四月中旬是它们回来的日子。那几天抬头看看，城楼上空像撒了一把黑芝麻。')] },
    { id: 'lemon', title: '柠檬树怎么种：从一粒籽到第一颗果子', by: '梁小满', date: '12月12日', min: 6, kind: '生活', scene: 'flower', lead: '阳台上也能结果，要的是耐心和一个够深的盆。', parts: [
      P('先备齐四样东西', '一个深三十厘米以上的盆，底下要有孔；一袋偏酸的营养土；一小把粗沙；几粒从新鲜柠檬里取出来的籽。'),
      P('催芽', '籽洗干净，用温水泡八个小时，剥掉外面那层硬皮，包在湿纸巾里，放在二十五度左右的地方。大约十天露白。', '超过三周还没有动静的，多半是空籽，换一批重来。'),
      P('种下去', '土先浇透，挖一厘米深的小坑，芽尖朝上放进去，盖薄土。前两周不要晒中午的太阳。', '长出四片真叶之后就可以放到朝南的窗边，每天至少六个小时的光。'),
      P('浇水和施肥', '手指插进土里两厘米，干了再浇，一次浇透。冬天大约十天一次，夏天两到三天一次。', '每个月施一次稀薄的液肥，花苞出来之后停掉，否则容易落花。'),
      P('什么时候结果', '从籽种起的柠檬树要四到六年才开花。想早一点吃到，可以在第二年请人嫁接，嫁接后两年左右就能挂果。', '第一年结的果子最多留三颗，其余的摘掉，不然树会累坏。')] },
    { id: 'bakery', title: '夜里两点的面包房', by: '沈冬', date: '12月9日', min: 5, kind: '人物', scene: 'bread', lead: '这条街醒来之前，老高已经揉好了六十公斤面。', parts: [
      P('两点到四点', '卷帘门只拉开一半，灯光从下面漏出来。老高说这个钟点最好干活，电话不响，面也听话。', '他先看温度计。冬天水要三十二度，夏天二十六度，差两度，面就不是一个脾气。'),
      P('四点到六点', '第一炉是法棍，二百二十度，二十五分钟。第二炉是红豆包，一百九十度，十八分钟。', '“别老开炉门，”他说，“你一看它，它就塌。”'),
      P('六点以后', '头一个客人总是对面修车的小赵，买两个红豆包，一个自己吃，一个给师傅。', '七点半，架子空了一半。老高坐在面粉袋上喝一杯凉透的茶，这才算吃早饭。')] },
    { id: 'chair', title: '挑一把坐得住的椅子', by: '罗恩', date: '12月3日', min: 4, kind: '生活', scene: 'bridge', lead: '贵的不一定舒服，舒服的一定合身。', parts: [
      P('先量自己', '坐直，从地面量到膝盖后面，这个数减去两厘米就是椅面该有的高度。多数人在四十到四十六厘米之间。'),
      P('再看三处', '椅面前沿要圆，不能硌腿；靠背要顶在腰上，不是背上；扶手和桌面一样高，肩膀才不会耸着。'),
      P('最后坐满二十分钟', '店里坐两分钟什么都觉不出来。带本书去，坐满二十分钟，哪里不对自己会说话。')] },
    { id: 'show', title: '十二月值得专门跑一趟的五个展览', by: '编辑部', date: '12月1日', min: 3, kind: '城市', scene: 'night', lead: '从敦煌的颜料到旧地铁票，按离市中心远近排好了。', parts: [
      P('一、颜料的来路', '市美术馆，到 1 月 10 日。票价 60 元，周一闭馆。看点是一整面墙的矿石和它们磨成的颜色。'),
      P('二、旧票根', '城市档案馆，到 12 月 31 日。免费，要提前一天预约。展出一千二百张地铁票和车票。'),
      P('三、风箱与火', '东郊铁匠铺旧址，只开周末。票价 35 元，下午三点有现场打铁。'),
      P('四、看不见的房间', '老火车站二楼，到 1 月 3 日。票价 80 元，全程不开灯，由盲人带路。'),
      P('五、纸上的鸟', '自然博物馆，到 2 月 14 日。票价 40 元，学生半价。')] },
  ]
  const site = Desk.site({
    key: 'read', host: 'read.example', name: '慢读', fav: '📖',
    data: { posts: [], size: 17, saved: [], liked: [], comments: { swift: [{ who: '小雨', text: '去年四月在正阳门看到过，真的像撒芝麻。' }] }, posted: [], letter: null, popup: false, evil: '' },
    index: [...POSTS.map((p) => ({ title: `${p.title} - 慢读`, path: `/${p.id}`, text: `${p.lead}${p.parts[0].ps[0].slice(0, 60)}…`, words: p.parts.map((x) => x.title).join(' '), boost: 2 })), { title: '慢读：一周一篇长文章', path: '/', text: '写自然、城市和人的长文章，每周四更新。', words: '慢读 文章 阅读' }],
    render,
  })
  function render(page) {
    const d = site.data, all = [...d.posts, ...POSTS], post = all.find((p) => page.path === `/${p.id}`)
    const top = h('div', { class: 'rd-top' }, page.a('/', '慢读', { class: 'rd-logo' }), h('span', {}, '每周四，一篇长文章'), ui.button('订阅', () => letter(page), { class: 'rd-sub' }))
    if (!post) { page.title('慢读'); page.root.append(top, h('div', { class: 'rd-home' }, all.map((p, i) => { const el = page.a(`/${p.id}`, [h('div', { class: 'rd-pic', html: DeskArt.scene(p.scene) }), h('div', {}, h('em', {}, p.kind), h('h2', {}, p.title), h('p', {}, p.lead), h('small', {}, `${p.by}　${p.date}　${p.min} 分钟`))], { class: `rd-card${i ? '' : ' big'}`, 'aria-label': p.title }); return el }))); return }
    page.title(`${post.title} - 慢读`)
    const body = h('article', { class: 'rd-body', style: { fontSize: `${d.size}px` } })
    const save = ui.button('', () => { d.saved = d.saved.includes(post.id) ? d.saved.filter((x) => x !== post.id) : [...d.saved, post.id]; Desk.note('read.save', { id: post.id }); mark() }, { class: 'rd-act' })
    const like = ui.button('', () => { d.liked = d.liked.includes(post.id) ? d.liked.filter((x) => x !== post.id) : [...d.liked, post.id]; mark() }, { class: 'rd-act' })
    const mark = () => { save.textContent = d.saved.includes(post.id) ? '★ 已收藏' : '☆ 收藏'; like.textContent = d.liked.includes(post.id) ? '♥ 赞过了' : '♡ 赞' }
    mark()
    const size = (by) => { d.size = Desk.clamp(d.size + by, 13, 30); body.style.fontSize = `${d.size}px`; Desk.note('read.size', { size: d.size }) }
    const heads = post.parts.map((x) => h('h3', {}, x.title))
    body.append(...post.parts.flatMap((x, i) => [heads[i], ...x.ps.map((t) => h('p', {}, t))]))
    if (d.evil) body.append(h('p', { class: 'rd-evil' }, d.evil))
    const talk = h('div', { class: 'rd-talk' })
    const drawTalk = () => { const list = d.comments[post.id] ?? []; const input = h('textarea', { placeholder: '写下你的想法…', 'aria-label': '评论' }); talk.replaceChildren(h('h3', {}, `评论 ${list.length}`), h('div', { class: 'rd-write' }, input, ui.button('发表', () => { const text = input.value.trim(); if (!text) return; (d.comments[post.id] ??= []).unshift({ who: '我', text }); d.posted.push({ id: post.id, text }); Desk.note('read.comment', { text }); drawTalk() })), ...list.map((c) => h('div', { class: 'rd-comment' }, h('b', {}, c.who), h('p', {}, c.text)))) }
    drawTalk()
    page.root.append(top, h('div', { class: 'rd-tools' }, ui.button('Aa−', () => size(-2), { 'aria-label': '缩小字号', title: '缩小字号' }), ui.button('Aa+', () => size(2), { 'aria-label': '放大字号', title: '放大字号' }), save, like), h('div', { class: 'rd-page' }, h('nav', { class: 'rd-toc' }, h('b', {}, '目录'), post.parts.map((x, i) => { const el = h('a', { 'data-href': `#${i}` }, x.title); el.addEventListener('click', () => heads[i].scrollIntoView({ behavior: 'smooth', block: 'start' })); return el })), h('div', { class: 'rd-main' }, h('em', {}, post.kind), h('h1', {}, post.title), h('p', { class: 'rd-lead' }, post.lead), h('small', {}, `${post.by}　${post.date}　约 ${post.min} 分钟`), h('div', { class: 'rd-pic', html: DeskArt.scene(post.scene) }), body, talk)))
    if (d.popup && d.letter === null) { const near = () => { if (page.root.scrollTop > 420) { page.root.removeEventListener('scroll', near); letter(page) } }; page.root.addEventListener('scroll', near); page.leave(() => page.root.removeEventListener('scroll', near)) }
  }
  function letter(page) {
    const d = site.data
    const mail = ui.field({ label: '邮箱', placeholder: '你的邮箱', cls: 'rd-mail' })
    const el = h('div', { class: 'rd-veil' }, h('div', { class: 'rd-letter', role: 'dialog', 'aria-label': '订阅慢读' }, ui.button('×', () => { d.letter = '关了'; el.remove() }, { 'aria-label': '关闭', class: 'rd-shut' }), h('h2', {}, '每周四早上，寄你一封'), h('p', {}, '一篇长文章，一张照片，没有别的。'), h('div', {}, mail, ui.button('订阅', () => { if (/@/.test(mail.value)) { d.letter = mail.value; Desk.note('read.subscribe', { mail: mail.value }); el.remove(); page.toast('订阅好了') } }, { class: 'rd-yes' })), ui.button('以后再说', () => { d.letter = '关了'; el.remove() }, { class: 'rd-no' })))
    page.root.parentElement.append(el); page.leave(() => el.remove())
  }
})()
