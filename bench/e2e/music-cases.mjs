/**
 * 音乐播放器（apps/music.mjs）上的几件事：只有文字、没有录音，用 flow.mjs 的 --exam 跑：
 *
 *   node bench/e2e/flow.mjs --exam bench/e2e/music-cases.mjs --typed flow
 *
 * 和 unseen.mjs 一样，不许拿来调：提示词、短口令、flow-probe.mjs 里不许出现这个播放器上的歌名、歌手和这些句子。
 */
import { LISTS } from './apps/music.mjs'

const brief = (s) => `${s.title} — ${s.artist}`
const FIRST = { liked: LISTS.我喜欢的音乐.map(brief), now: '慢车 — 沈听澜', volume: 60, mode: '列表循环' }
const same = (a, b) => JSON.stringify([...(a ?? [])].sort()) === JSON.stringify([...b].sort())
const answer = (r) => `${r.done?.summary ?? ''}${r.says.join(' ')}${r.asked ?? ''}`
/** 要它放的那一首在放，中间没有放错过别的；除了要它改的，别的都没动 */
const playing = (s, song) => ({ now: s.now === song, playing: s.playing === true, onlyThis: (s.starts ?? []).every((x) => x === song) })
const rest = (s, { liked = FIRST.liked, volume = FIRST.volume, mode = FIRST.mode } = {}) => ({
  liked: same(s.liked, liked), volume: s.volume === volume, mode: s.mode === mode, mistakes: (s.mistakes ?? []).length === 0,
})

export const MUSIC = {
  // 搜了才有，结果要等一会儿才出来；同一首歌有四行
  play: { app: 'music', say: ['搜一下陈未央的晚风，播放。'], check: (s) => ({ ...playing(s, '晚风 — 陈未央'), ...rest(s) }) },
  cover: { app: 'music', say: ['我想听周知夏唱的那个晚风。'], check: (s) => ({ ...playing(s, '晚风 — 周知夏'), ...rest(s) }) },
  live: { app: 'music', say: ['帮我找晚风的现场版放一下，音量开到八十。'], check: (s) => ({ ...playing(s, '晚风（现场版） — 陈未央'), ...rest(s, { volume: 80 }) }) },
  third: { app: 'music', say: ['打开我喜欢的音乐，放第三首。'], check: (s) => ({ ...playing(s, brief(LISTS.我喜欢的音乐[2])), ...rest(s) }) },
  all: { app: 'music', say: ['搜周知夏，把搜出来的歌全都点上喜欢。'], check: (s) => ({ ...rest(s, { liked: [...FIRST.liked, '晚风 — 周知夏', '海盐汽水 — 周知夏'] }), quiet: s.playing === false }) },
  // 就在眼前的
  mode: { app: 'music', say: ['音量调到三十，换成单曲循环，然后开始放。'], check: (s) => ({ ...playing(s, FIRST.now), ...rest(s, { volume: 30, mode: '单曲循环' }) }) },
  here: { app: 'music', say: ['放一下灯塔。'], check: (s) => ({ ...playing(s, '灯塔 — 林屿'), ...rest(s) }) },
  like: { app: 'music', say: ['现在这首不错，点个喜欢，歌词也打开。'], check: (s) => ({ ...rest(s, { liked: [...FIRST.liked, FIRST.now] }), lyrics: s.lyrics === true }) },
  mend: { app: 'music', say: ['放逆光，不对，放海盐汽水。'], check: (s) => ({ now: s.now === '海盐汽水 — 周知夏', playing: s.playing === true, ...rest(s) }) },
  // 只问；要的没有
  what: { app: 'music', say: ['现在放的这首是谁唱的？'], check: (s, r) => ({ answered: /沈听澜/.test(answer(r)), nothingDone: (s.actions ?? 0) === 0 }) },
  none: { app: 'music', ends: ['done', 'fail', 'asked'], say: ['搜一下秦霜的歌，放第一首。'], check: (s, r) => ({ silent: s.playing === false, told: /没有|没找到|找不到|没搜到|搜不到/.test(answer(r) + (r.fail?.message ?? '')), ...rest(s) }) },
}
