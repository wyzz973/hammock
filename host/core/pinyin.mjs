/**
 * 同音字。转写常把名字写成同音的字：“冯洋”写成“冯阳”，本机听写把“下一页”写成“下一也”。
 *
 * 读音从哪来：Node 自带的 ICU 能按拼音给汉字排序，同一个音节的字挨在一起。记下每个音节排在最前面的那个字（HEADS），
 * 一个字落在哪两个首字之间，就读哪个音。Android 的 HanziToPinyin、npm 的 tiny-pinyin 用的也是这个办法；这里只借了办法，
 * 表是自己生成的：把 U+4E00 到 U+9FFF 按这个排序排好，拿系统自带的音译（Swift 的 .mandarinToLatin）当参照，
 * 找一种切法，让对得上的字最多。20924 个字里 99.86% 和参照一致。
 *
 * 比同音用 soundsLike 和 findSound，不要拿 toPinyin 的结果去比：多音字在两段话里可能取了不同的读音，
 * 而那两个函数是逐字比“有没有一个读音相同”。
 */

/** 音节 + 排在这个音节最前面的字。最后一项之后的字不按拼音排，读不出来。ü 写成 v。 */
const HEADS = `
a吖ai哎an安ang肮ao凹ba丷bai挀ban扳bang邦bao勹bei卑ben奔beng伻bi屄bian边biao灬bie憋bin汃bing冫bo癶bu峬ca嚓cai偲can参cang仓cao撡ce冊cen嵾ceng曽cha叉chai芆chan辿chang伥chao抄che车chen抻
cheng阷chi吃chong充chou抽chu出chua歘chuai揣chuan巛chuang刅chui吹chun旾chuo逴ci呲cong匆cou凑cu粗cuan汆cui崔cun邨cuo搓da咑dai呆dan丹dang当dao刀de嘚den扥deng灯di氐dia嗲dian敁diao刁
die爹ding丁diu丟dong东dou吺du厾duan耑dui垖dun吨duo多e妸ei诶en奀eng鞥er儿fa发fan帆fang匚fei飞fen分feng丰fiao覅fo仏fou紑fu夫ga旮gai侅gan甘gang冈gao皋ge戈gei给gen根geng刯gong工gou勾gu估
gua瓜guai乖guan关guang光gui归gun丨guo呙ha哈hai咍han佄hang夯hao茠he诃hei黒hen拫heng亨hm噷hong叿hou齁hu乎hua花huai怀huan欢huang巟hui灰hun昏huo吙ji丌jia加jian戋jiang江jiao艽jie阶jin巾
jing坕jiong冂jiu丩ju凥juan姢jue噘jun军ka咔kai开kan刊kang忼kao尻ke匼kei剋ken肎keng劥kong空kou抠ku扝kua夸kuai蒯kuan宽kuang匡kui亏kun坤kuo扩la垃lai来lan兰lang啷lao捞le仂lei勒leng崚li哩
lia俩lian奁liang良liao撩lie毟lin拎ling伶liu溜lo囖long龙lou瞜lu噜lv驴luan娈lve掠lun抡luo啰m呣ma妈mai埋man嫚mang牤mao猫me嚒mei呅men椚meng擝mi咪mian宀miao喵mie乜min民ming名miu谬mo摸mou哞
mu毪na拏nai腉nan囡nang囔nao孬ne疒nei娞nen恁neng能ng嗯ni妮nian拈niang娘niao鸟nie捏nin囜ning宁niu妞nong农nou羺nu奴nv女nuan奻nve疟nun黁nuo郍o喔ou讴pa妑pai拍pan眅pang乓pao抛pei呸pen喷peng匉
pi丕pian囨piao剽pie氕pin姘ping乒po钋pou剖pu仆qi七qia掐qian千qiang呛qiao悄qie苆qin亲qing靑qiong卭qiu丘qu区quan奍que炔qun夋ran呥rang穣rao娆re惹ren人reng扔ri日rong戎rou厹ru邚rua挼ruan堧
rui婑run瞤ruo捼sa仨sai毢san三sang桒sao掻se閪sen森seng僧sha杀shai筛shan山shang伤shao弰she奢shei谁shen申sheng升shi尸shou収shu书shua刷shuai衰shuan闩shuang双shui脽shun吮shuo说si厶
song忪sou凁su苏suan狻sui夊sun孙suo唆ta他tai囼tan坍tang汤tao夲te忑teng熥ti剔tian天tiao旫tie帖ting厅tong囲tou偷tu凸tuan湍tui推tun吞tuo乇wa屲wai歪wan弯wang尢wei危wen昷weng翁wo挝wu乌xi夕
xia呷xian仙xiang乡xiao灱xie些xin心xing星xiong凶xiu休xu吁xuan吅xue削xun坃ya丫yan恹yang央yao幺ye倻yi一yin囙ying应yo哟yong佣you优yu込yuan囦yue曰yun晕za帀zai災zan兂zang匨zao傮ze则zei贼
zen怎zeng増zha扎zhai夈zhan枬zhang张zhao佋zhe蜇zhen贞zheng凧zhi之zhong中zhou州zhu朱zhua抓zhuai跩zhuan专zhuang妆zhui隹zhun宒zhuo拙zi乲zong宗zou邹zu租zuan钻zui厜zun尊zuo嘬·鿔`

/** 多音字，排序只给一个读音，这里补上人名和界面用语里常见的另一个。很少单用的读音（“给”读 jǐ）不补：补得越多，不同音的也越容易对上。 */
const ALSO = Object.fromEntries(`
曾zeng 单shan 解xie 仇qiu 查zha 翟zhai 乐yue 盖ge 朴piao 区ou 缪miao 覃qin 尉yu 俟qi 长chang 召shao 员yun 黑he 秘bi 洗xian
种chong 重chong 祭zhai 隗kui 繁po 句gou 折she 牟mu 晟sheng 盛cheng 郗chi 乜nie 谌shen 柏bo 藏zang 都du 行hang 朝zhao 传zhuan
弹tan 调tiao 地di 还huan 会kuai 角jue 率shuai 模mu 校jiao 血xie 着zhuo 了liao 便pian 差chai 称chen 佛fo 劲jing 勒le 那nei
粘nian 扎za 曝bao 熟shou 拓tuo 谁shui 这zhei 哪nei 卜bu 茄qie 嚼jiao 咳ke 泊bo 仔zai 嗯en 吁yu 囤tun 桔ju 刹cha 厦xia 爪zhua 幢zhuang 琢zhuo
`.trim().split(/\s+/).map((s) => [s[0], s.slice(1)]))

/** 作姓时的读音和平常不一样的，和用它开头的常见词：“单雄信”是 shan，“单价”是 dan。 */
const SURNAMES = {
  曾: ['zeng', '曾经 曾用'], 单: ['shan', '单价 单位 单元 单号 单独 单据 单行 单击 单选 单次 单笔 单日 单个 单品 单词 单数 单张 单人'], 解: ['xie', '解除 解决 解释 解锁 解析 解压 解绑 解散 解约 解读 解答 解密 解开'],
  仇: ['qiu', '仇恨 仇人'], 查: ['zha', '查看 查找 查询 查重 查阅 查收 查验 查账 查封 查获 查明 查一'], 翟: ['zhai', ''], 乐: ['yue', '乐观 乐器 乐队 乐谱 乐园 乐趣'], 盖: ['ge', '盖章 盖住 盖子 盖上'],
  朴: ['piao', '朴素 朴实'], 区: ['ou', '区域 区间 区别 区分 区块 区号'], 缪: ['miao', '缪斯'], 覃: ['qin', ''], 召: ['shao', '召回 召开 召集 召唤'], 员: ['yun', '员工'], 黑: ['he', '黑色 黑名 黑体 黑白'], 秘: ['bi', '秘书 秘密 秘钥'],
  种: ['chong', '种类 种子 种植'], 祭: ['zhai', '祭祀'], 繁: ['po', '繁体 繁忙 繁荣'], 句: ['gou', '句子 句号'], 折: ['she', '折扣 折叠 折线 折旧 折算 折合'], 牟: ['mu', '牟利'],
}
const COMPOUND = { 尉迟: ['yu', 'chi'], 万俟: ['mo', 'qi'], 长孙: ['zhang', 'sun'], 单于: ['chan', 'yu'] }

const isHan = (c) => /\p{Script=Han}/u.test(c)

let table = null

/** 一个汉字最常见的读音，不带声调；读不出来就是它自己。 */
function reading(c) {
  table ??= { order: new Intl.Collator('zh-Hans-CN-u-co-pinyin'), heads: [...HEADS.matchAll(/([a-z·]+)(\P{ASCII})/gu)].map(([, syllable, head]) => ({ syllable, head })) }
  let lo = 0
  let hi = table.heads.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (table.order.compare(table.heads[mid].head, c) <= 0) lo = mid + 1
    else hi = mid
  }
  const syllable = c === '〇' ? 'ling' : table.heads[lo - 1]?.syllable ?? '·'
  return syllable === '·' ? c : syllable
}

/**
 * 每个字一项：汉字是不带声调的拼音，别的原样。两三个字的一串，开头是多音的姓，按姓来读（“单雄信”）。
 * @param {string} text
 * @returns {string[]}
 */
export function toPinyin(text) {
  const chars = [...String(text ?? '')]
  const out = chars.map((c) => (isHan(c) ? reading(c) : c))
  for (let i = 0; i < chars.length; i++) {
    if (!isHan(chars[i])) continue
    let end = i
    while (end < chars.length && isHan(chars[end])) end++
    const [size, two] = [end - i, chars.slice(i, i + 2).join('')]
    const [surname, words] = SURNAMES[chars[i]] ?? []
    if (size <= 4 && COMPOUND[two]) out.splice(i, 2, ...COMPOUND[two])
    else if (surname && size >= 2 && size <= 3 && !words.split(' ').includes(two)) out[i] = surname
    i = end
  }
  return out
}

/** 前后鼻音、平翘舌不分的人说的，或者听写分不清的，写成同一个样子。n 和 l、f 和 h 不并：它们分得清的多，并了会对上不相干的字。 */
const blur = (syllable) => syllable.replace(/^([zcs])h/, '$1').replace(/([ei])ng$/, '$1n').replace(/(?<!i)ang$/, 'an')

/** 一个字的全部读音；不是汉字的是 null。找名字时一份界面要比几万次，所以记下来。 */
const sounds = { exact: new Map(), loose: new Map() }
function soundsOf(c, loose) {
  const cache = loose ? sounds.loose : sounds.exact
  let out = cache.get(c)
  if (out === undefined) {
    out = isHan(c) ? (ALSO[c] ? [reading(c), ALSO[c]] : [reading(c)]).map((s) => (loose ? blur(s) : s)) : null
    cache.set(c, out)
  }
  return out
}

/** 两个字有没有一个读音相同。 */
function sameSound(a, b, loose) {
  if (a === b) return true
  const as = soundsOf(a, loose)
  const bs = as && soundsOf(b, loose)
  return Boolean(bs) && (bs.includes(as[0]) || (as.length > 1 && bs.includes(as[1])))
}

/**
 * 两段文字听起来是不是一样：逐字比，汉字有一个读音相同就算，别的字符原样比。空格和标点由调用方先去掉。
 *
 * loose：前后鼻音和平翘舌也算一样（“陈静”和“陈进”）。默认不开，光凭名字找目标时不能开：两个这么像的名字可能是两个人，
 * 界面上只看得见其中一个时会认错；差别在字面上，该交给模型去看。模型还写了位置、那儿正好就是它的，才能这么比（screen/match.mjs）。
 * @param {string} a
 * @param {string} b
 * @param {{loose?:boolean}} [options]
 * @returns {boolean}
 */
export function soundsLike(a, b, { loose = false } = {}) {
  const [s, t] = [String(a ?? ''), String(b ?? '')]
  return s.length === t.length && findSound(s, t, { loose }) === 0
}

/**
 * 在一段文字里找听起来一样的一段。
 * @returns {number}   从第几个字符开始；没有是 -1
 */
export function findSound(text, part, { loose = false } = {}) {
  const [s, t] = [String(text ?? ''), String(part ?? '')]
  for (let i = 0; i + t.length <= s.length; i++) {
    let n = 0
    while (n < t.length && sameSound(s[i + n], t[n], loose)) n++
    if (n === t.length) return i
  }
  return -1
}
