import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findSound, soundsLike, toPinyin } from './pinyin.mjs'

/** “字 读音”连着写的一张表 → [[字, 读音], …] */
const pairs = (text) => [...text.matchAll(/(\p{Script=Han})\s*([a-z]+)/gu)].map(([, c, p]) => [c, p])

test('常用字的读音：姓氏、名字用字、界面用语（ICU 换了版本、排序变了，会先在这里露出来）', () => {
  const table = pairs(`
    赵zhao 钱qian 孙sun 李li 周zhou 吴wu 郑zheng 王wang 冯feng 陈chen 褚chu 卫wei 蒋jiang 韩han 杨yang 朱zhu 秦qin 许xu 何he 吕lv 张zhang 孔kong
    曹cao 严yan 金jin 魏wei 陶tao 姜jiang 谢xie 邹zou 苏su 潘pan 范fan 彭peng 鲁lu 马ma 方fang 袁yuan 柳liu 唐tang 罗luo 薛xue 雷lei 贺he 汤tang
    黄huang 萧xiao 姚yao 邵shao 毛mao 庞pang 熊xiong 董dong 梁liang 杜du 阮ruan 蓝lan 季ji 郭guo 林lin 钟zhong 徐xu 邱qiu 高gao 夏xia 蔡cai 田tian
    胡hu 凌ling 卢lu 莫mo 丁ding 邓deng 洪hong 崔cui 龚gong 程cheng 陆lu 翁weng 侯hou 段duan 焦jiao 牛niu 廖liao 聂nie 曲qu 欧ou 关guan 宋song
    桂gui 英ying 明ming 洋yang 阳yang 静jing 芳fang 娜na 秀xiu 敏min 强qiang 磊lei 军jun 勇yong 艳yan 杰jie 涛tao 超chao 霞xia 平ping 刚gang 辉hui
    玲ling 鹏peng 华hua 飞fei 鑫xin 波bo 斌bin 宇yu 浩hao 凯kai 俊jun 帆fan 雪xue 琳lin 晨chen 欣xin 梅mei 莉li 丽li 婷ting 雅ya 轩xuan 琪qi 瑞rui
    点dian 击ji 按an 选xuan 择ze 切qie 换huan 到dao 筛shai 审shen 批pi 通tong 过guo 驳bo 回hui 导dao 出chu 刷shua 新xin 上shang 下xia 页ye 返fan
    保bao 存cun 删shan 除chu 确que 定ding 关guan 闭bi 搜sou 索suo 设she 置zhi 发fa 送song 提ti 交jiao 金jin 额e 状zhuang 态tai 部bu 门men 备bei 注zhu
    儿er 女nv 略lve 虐nve 安an 昂ang 恩en 欧ou 约yue 云yun 用yong 鱼yu 五wu 一yi 二er 三san 四si 六liu 七qi 八ba 九jiu 十shi 百bai 千qian 万wan 零ling
  `)
  assert.ok(table.length > 200, `表里应该有两百多个字，实际 ${table.length}`)
  const wrong = table.filter(([c, p]) => toPinyin(c)[0] !== p).map(([c, p]) => `${c} 应该是 ${p}，读成了 ${toPinyin(c)[0]}`)
  assert.deepEqual(wrong, [])
})

test('每个字一项，不带声调；不是汉字的原样', () => {
  assert.deepEqual(toPinyin('冯洋 128.5a'), ['feng', 'yang', ' ', '1', '2', '8', '.', '5', 'a'])
  assert.deepEqual(toPinyin('张三，李四'), ['zhang', 'san', '，', 'li', 'si'])
  assert.deepEqual(toPinyin(''), [])
  assert.deepEqual(toPinyin(null), [])
  assert.deepEqual(toPinyin('〇'), ['ling'])
  // 不按拼音排序的生僻字读不出来，不能随便给一个音
  assert.deepEqual(toPinyin('鿔'), ['鿔'])
})

test('多音字作姓按姓来读，平常的词照平常读', () => {
  const names = { 曾国藩: 'zeng', 单雄信: 'shan', 解晓东: 'xie', 仇英: 'qiu', 查良镛: 'zha', 翟天临: 'zhai', 乐毅: 'yue', 盖叫天: 'ge', 朴树: 'piao', 区楚良: 'ou', 缪荃孙: 'miao', 覃海洋: 'qin' }
  for (const [name, surname] of Object.entries(names)) assert.equal(toPinyin(name)[0], surname, name)
  const words = { 曾经: 'ceng', 单价: 'dan', 解除: 'jie', 查看: 'cha', 乐观: 'le', 盖章: 'gai', 朴素: 'pu', 区域: 'qu' }
  for (const [word, first] of Object.entries(words)) assert.equal(toPinyin(word)[0], first, word)
  assert.deepEqual(toPinyin('尉迟恭'), ['yu', 'chi', 'gong'])
  assert.deepEqual(toPinyin('选择 单雄信').slice(3), ['shan', 'xiong', 'xin'])
})

test('同音：转写和本机听写真的写错过的，还有名字里常见的', () => {
  for (const [a, b] of [['冯洋', '冯阳'], ['下一页', '下一也'], ['赵桂英', '赵贵英'], ['郭明', '郭铭'], ['陈静', '陈婧'], ['李娜', '李那'], ['待审批', '代审批'], ['导出', '倒出'], ['撤销', '撤消'],
    // 多音字：两边只要有一个读音相同
    ['曾小贤', '增小贤'], ['单雄信', '山雄信'], ['解晓东', '谢晓东'], ['仇英', '邱英'], ['查良镛', '扎良镛'], ['翟志刚', '宅志刚'], ['乐毅', '岳毅'], ['重做', '虫做'], ['长度', '常度']]) {
    assert.equal(soundsLike(a, b), true, `${a} 和 ${b}`)
    assert.equal(soundsLike(b, a), true, `${b} 和 ${a}`)
  }
})

test('不同音的不能算：差一个音节、长短不同、前后鼻音和平翘舌、n 和 l', () => {
  for (const [a, b] of [['冯洋', '冯杨洋'], ['冯洋', '冯远'], ['赵桂英', '赵桂音'], ['陈静', '陈进'], ['张伟', '詹伟'], ['四', '是'], ['刘宁', '刘玲'], ['胡飞', '福飞'], ['上一页', '下一页'], ['驳回', '返回'], ['冯洋', ''], ['', '冯']]) {
    assert.equal(soundsLike(a, b), false, `${a} 和 ${b}`)
  }
})

test('不是汉字的原样比较', () => {
  assert.equal(soundsLike('订单 12', '定单 12'), true)
  assert.equal(soundsLike('订单 12', '定单 13'), false)
  assert.equal(soundsLike('abc', 'abc'), true)
  assert.equal(soundsLike('abc', 'abd'), false)
  assert.equal(soundsLike('冯洋', '冯洋 '), false)
  assert.equal(soundsLike('', ''), true)
})

test('loose：同一段声音的两份转写，前后鼻音和平翘舌也算一样；n/l、f/h 仍然不算', () => {
  const loose = { loose: true }
  for (const [a, b] of [['赵桂英', '赵桂音'], ['陈静', '陈进'], ['张伟', '詹伟'], ['四十', '是十'], ['曾小贤', '真小贤'], ['审批', '森批']]) assert.equal(soundsLike(a, b, loose), true, `${a} 和 ${b}`)
  for (const [a, b] of [['刘宁', '刘玲'], ['胡飞', '福飞'], ['江明', '坚明'], ['冯洋', '冯远']]) assert.equal(soundsLike(a, b, loose), false, `${a} 和 ${b}`)
})

test('在一段文字里找听起来一样的一段，给出从哪开始', () => {
  assert.equal(findSound('选择冯洋', '冯阳'), 2)
  assert.equal(findSound('冯洋的金额', '冯阳'), 0)
  assert.equal(findSound('选择冯洋', '冯远'), -1)
  assert.equal(findSound('冯', '冯阳'), -1)
  assert.equal(findSound('选择冯洋', ''), 0)
})
