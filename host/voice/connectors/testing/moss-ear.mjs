/** 照 MOSS 那份档案接好的听写，给测试用：open、ask 可以换成假的。 */
import MOSS from '../../profiles/moss-ear.json' with { type: 'json' }
import { wiring } from '../cloud-ear.mjs'
import { CloudEarSession } from '../cloud-ear/session.mjs'
import * as upload from '../cloud-ear/upload.mjs'

export class MossEarSession extends CloudEarSession {
  constructor(o) { super({ ...wiring({ ...o, profile: MOSS }), ...o }) }
}
export const transcribe = (o) => upload.transcribe({ ...o, spec: MOSS.session.upload, name: MOSS.session.name })
