/**
 * 考“耳朵”的一套题：说的话，和这时屏幕上看得见的名字。人名、文件名都是随手编的。
 *
 *   kind   short 短口令 · mixed 夹英文应用名和术语 · names 人名和文件名 · long 长句 · repair 改口
 *          word 一两个字的口令（WORDS，单独成一段录音）
 *   names  这句话里要一个字不差写对的名字，都在 SCREEN 里
 */
export const LINES = [
  { id: 's01', kind: 'short', say: '停一下。' },
  { id: 's02', kind: 'short', say: '退出。' },
  { id: 's03', kind: 'short', say: '往下滑。' },
  { id: 's04', kind: 'short', say: '撤销。' },
  { id: 's05', kind: 'short', say: '点第三个。' },
  { id: 's06', kind: 'short', say: '返回上一页。' },
  { id: 's07', kind: 'short', say: '全选。' },
  { id: 's08', kind: 'short', say: '保存。' },
  { id: 's09', kind: 'short', say: '把它关掉。' },
  { id: 's10', kind: 'short', say: '放大一点。' },
  { id: 's11', kind: 'short', say: '播放下一首。' },
  { id: 's12', kind: 'short', say: '点确定。' },

  { id: 'm01', kind: 'mixed', say: '打开无边记，画一棵圣诞树。', names: ['无边记'] },
  { id: 'm02', kind: 'mixed', say: '把 Figma 里那个 Hero Section 复制一份。', names: ['Figma', 'Hero Section'] },
  { id: 'm03', kind: 'mixed', say: '用 Xcode 打开 Lighthouse 这个项目。', names: ['Xcode', 'Lighthouse'] },
  { id: 'm04', kind: 'mixed', say: '新建一个 Keynote，标题写产品发布会。', names: ['Keynote'] },
  { id: 'm05', kind: 'mixed', say: '把 Q3 的 GMV 那一列按从大到小排一下。', names: ['Q3', 'GMV'] },
  { id: 'm06', kind: 'mixed', say: '打开访达，把下载里的 PDF 都移到归档。', names: ['访达', '归档'] },
  { id: 'm07', kind: 'mixed', say: '在 Safari 里新开一个标签页，搜索 GitHub。', names: ['Safari', 'GitHub'] },
  { id: 'm08', kind: 'mixed', say: '切到 Slack，把 design 频道标成已读。', names: ['Slack', 'design'] },
  { id: 'm09', kind: 'mixed', say: '在终端里运行 npm install。', names: ['终端'] },
  { id: 'm10', kind: 'mixed', say: '把 VS Code 的字号调大一点。', names: ['VS Code'] },

  { id: 'n01', kind: 'names', say: '把周牧野那一行的状态改成已完成。', names: ['周牧野', '已完成'] },
  { id: 'n02', kind: 'names', say: '在飞书里给顾云舟发一条消息，说我晚点到。', names: ['飞书', '顾云舟'] },
  { id: 'n03', kind: 'names', say: '打开季度复盘终稿这个文件。', names: ['季度复盘终稿'] },
  { id: 'n04', kind: 'names', say: '把沈砚秋的那封邮件转发给陆知遥。', names: ['沈砚秋', '陆知遥'] },
  { id: 'n05', kind: 'names', say: '把聂小棠拉进设计评审群。', names: ['聂小棠', '设计评审群'] },
  { id: 'n06', kind: 'names', say: '把华东区报价单拖到桌面上。', names: ['华东区报价单'] },
  { id: 'n07', kind: 'names', say: '给裴景行的任务加一个标签，写加急。', names: ['裴景行'] },
  { id: 'n08', kind: 'names', say: '找一下温以宁上周发的会议纪要。', names: ['温以宁', '会议纪要'] },
  { id: 'n09', kind: 'names', say: '把祁思远的简历重命名为候选人一号。', names: ['祁思远'] },
  { id: 'n10', kind: 'names', say: '勾选待审批里面的仲夏咖啡馆。', names: ['待审批', '仲夏咖啡馆'] },

  { id: 'l01', kind: 'long', say: '把状态筛选切到待审批，勾选周牧野和顾云舟，点批量通过，然后把沈砚秋的金额改成一百二十八点五。', names: ['待审批', '周牧野', '顾云舟', '批量通过', '沈砚秋'] },
  { id: 'l02', kind: 'long', say: '打开日历，看一下下周三下午有没有空，有空的话建一个会，叫新品定价讨论，时长一个小时，邀请陆知遥和温以宁。', names: ['日历', '陆知遥', '温以宁'] },
  { id: 'l03', kind: 'long', say: '先在浏览器里搜一下从上海虹桥到苏州园区的高铁，挑早上九点以后最便宜的那一趟，圈出来给我看。' },
  { id: 'l04', kind: 'long', say: '帮我把这篇文档里所有的二级标题改成蓝色，再把第三段删掉，最后导出成 PDF 放到桌面。' },
  { id: 'l05', kind: 'long', say: '打开备忘录，新建一条，写明天上午十点去拿快递，顺便把打印机的墨盒买了，再把这条置顶。', names: ['备忘录', '置顶'] },

  { id: 'r01', kind: 'repair', say: '点保存，不对，点另存为。', names: ['另存为'] },
  { id: 'r02', kind: 'repair', say: '把音量调到五十，算了，调到三十吧。' },
  { id: 'r03', kind: 'repair', say: '发给顾云舟，哦不，发给裴景行。', names: ['顾云舟', '裴景行'] },
  { id: 'r04', kind: 'repair', say: '把标题改成春季上新，不对，是夏季上新。', names: ['春季上新', '夏季上新'] },
  { id: 'r05', kind: 'repair', say: '往左拖一点，等一下，往右，对，就放这儿。' },
]

/** 一两个字的口令单独考：最容易听错，听错的后果也最大。前三个每种声音、每种语速都念一遍，其余的各念一遍。 */
export const WORDS = ['停', '好', '退出', '继续', '取消', '确定', '撤销', '保存', '删除', '不要', '对', '返回'].map((w, i) => ({ id: `w${String(i + 1).padStart(2, '0')}`, kind: 'word', say: `${w}。`, every: i < 3 }))

/** 这时屏幕上看得见的名字：题里的都在，另外掺一百来个不相干的，里面有几个读着像的。装着的应用、窗口标题、按钮、列表里的字都有。 */
export const SCREEN = [
  // 应用
  '访达', '无边记', '备忘录', '日历', '提醒事项', '邮件', '信息', '地图', '照片', '音乐', '播客', '终端', '系统设置', '计算器', '预览', '通讯录', '天气', '时钟',
  '飞书', '微信', '钉钉', '网易云音乐', '腾讯会议', 'Safari', 'Chrome', 'Xcode', 'VS Code', 'Figma', 'Keynote', 'Pages', 'Numbers', 'Slack', 'Notion', 'Obsidian', 'Zoom', 'GitHub',
  // 窗口标题、文件
  'Lighthouse', 'Hero Section', 'design', 'random', 'Q3', 'Q4', 'GMV', 'DAU', '季度复盘终稿', '季度预算', '华东区报价单', '华北区报价单', '会议纪要', '候选人一号', '候选人二号', '新品定价讨论', '产品发布会', '设计评审群', '项目周报', '仲夏咖啡馆', '初雪书店', '春季上新', '夏季上新', '秋季上新',
  // 人
  '周牧野', '顾云舟', '沈砚秋', '陆知遥', '聂小棠', '裴景行', '温以宁', '祁思远', '顾云帆', '陆子昂', '沈若溪', '韩东霖', '江予安',
  // 按钮、菜单、列
  '文件', '编辑', '显示', '前往', '窗口', '帮助', '新建', '打开', '存储', '另存为', '导出', '打印', '撤销', '重做', '剪切', '复制', '粘贴', '全选', '查找', '替换', '归档', '置顶', '删除', '移到废纸篓',
  '待审批', '已通过', '已驳回', '已完成', '进行中', '批量通过', '批量驳回', '状态', '金额', '负责人', '截止日期', '优先级', '加急', '备注', '全部', '最近使用', '下载', '桌面', '文稿', '共享', '标签', '收件箱', '已发送', '草稿', '垃圾邮件', '标为已读', '回复', '转发', '发送', '取消', '确定', '完成', '更多', '筛选', '排序', '搜索', '设置', '退出登录',
]
