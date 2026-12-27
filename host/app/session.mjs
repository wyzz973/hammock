import { randomUUID } from 'node:crypto'
import { NativeHelperClient } from '../native/native-helper.mjs'
import { createTracer } from '../lib/trace.mjs'

/**
 * 会话：屏幕上只有一个胶囊，主机里就只有这一个。忙不忙、收尾都从这里走。
 * @param {Object} [o]
 * @param {(busy:boolean)=>void} [o.onBusy]   手上从没有事变成有事、从有变成没有
 */
export function createSession({ onBusy = () => {} } = {}) {
  let busy = false
  return {
    nativeClient: new NativeHelperClient(),
    tracer: createTracer(randomUUID()),
    screen: null, // 背后做事的那一套，第一次用到才建（./screen-mode.mjs）

    /** 它开始做事了、做完了。 */
    setRunning(running) {
      if (running === busy) return
      busy = running
      onBusy(busy)
    },

    /** 手上的都停下，连接断开。 */
    close() {
      this.screen?.dispose()
      this.nativeClient.close()
    },
  }
}
