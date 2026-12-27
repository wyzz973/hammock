/**
 * 只听不说时（档案 on-device）没有语音模型，也不问判定：听到的都交给会话，由动手的模型看着画面判断是不是叫它做事。
 * 只有口头语不交（docs/dev/screen.md 第 4 节）。一直开着听，“嗯”“那个”一天有几百声，每声都交就是几百次看屏幕、问模型。
 */

/** 出个声、想词儿：什么时候都不是一件事。 */
const HUM = '[嗯呃啊哦噢喔唔诶欸哎唉呀哈嘿喂]|那个?|这个|就是|然后呢?|um+|uh+|erm?|hmm+|mm+|ah+|oh+'
/** 应一声：手上有事时是说给它听的，没事时是和别人说话带出来的。 */
const GOT_IT = '好[的吧啊呀嘞]?|行[吧啊]?|ok(?:ay)?|sure'
const NOD = `${GOT_IT}|对[了的啊吧]?|是[的啊]?|可以|没错|yes|yeah|yep|right`

const whole = (words) => new RegExp(`^(?:${words})+$`, 'iu')
const FILLER = whole(`${HUM}|${NOD}`)
const HUMS = whole(HUM)
const NODS = whole(`${HUM}|${GOT_IT}`)
const bare = (text) => String(text ?? '').normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '')

/**
 * 这几个字值不值得交给会话。
 * @param {string} text
 * @param {{ engaged?: boolean }} [ctx]   engaged：手上有事
 */
export function worthHanding(text, { engaged = false } = {}) {
  const said = bare(text)
  if (!said) return false
  return !FILLER.test(said) || (engaged && !HUMS.test(said))
}

/** 语音模型随口应的一声“好”“嗯”。“对”“是的”不算：可能是在答他的话。 */
export const justNods = (text) => NODS.test(bare(text))
