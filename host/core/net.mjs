/**
 * 联网走哪条路：走不走系统设置里的代理，认不认这台 Mac 信任的证书（docs/dev/product-contract.md 第 5 节）。没打开就两样都不。
 *
 * 第一次联网之前叫一次 applyNet(settings)；改了设置再叫一次，当场换。普通请求（host/models/connectors/http.mjs）和长连接
 * （host/voice/ 的 WebSocket，凡是没有自带连接池的 http.request、https.request 都算）走同一条路，不用自己看设置。
 *
 * 代理由启动器从系统设置里读来，放在 HAMMOCK_SYSTEM_PROXY（一个网址）和 HAMMOCK_SYSTEM_NO_PROXY（不走代理的，逗号隔开）里，
 * 开没开都带着。只认 http://、https:// 的；自动配置脚本、SOCKS 不行。
 * 代理的网址里可能带着用户名和密码，不能进日志和报错。
 */
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import tls from 'node:tls'

/** 请代理接通，最多等这么久。直接连的等多久归系统管，也差不多是这个数。 */
const CONNECT_MS = 30_000

/** 本机和局域网里的，不管系统的名单里写没写：代理多半够不着，也不该让它看见。0/8 是照抄服务自己打印的“0.0.0.0”。 */
const NEAR = 'localhost, *.localhost, *.local, 0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.168/16, ::1/128, fc00::/7, fe80::/10'

/**
 * 不走代理的名单 → 问一个主机在不在里面。认得系统设置里的几种写法：名字（* 是随便几个字，.example.com 连它自己也算）、
 * 地址、一段地址（169.254/16，后面的零可以不写），名字和地址都能带端口。看不懂的那一条跳过。
 * @param {string} list
 * @returns {(host:string, port:number|string) => boolean}
 */
function listed(list) {
  const ranges = new BlockList()
  const names = []
  for (const entry of list.toLowerCase().split(/[\s,]+/).filter(Boolean)) {
    const [, net, bits] = /^([\d.]+|[\da-f:.]*:[\da-f:.]*)\/(\d+)$/.exec(entry) ?? []
    if (!net) names.push(new RegExp(`^${entry.startsWith('.') ? '(?:.*\\.)?' : ''}${entry.replace(/^\./, '').split('*').map(RegExp.escape).join('.*')}$`))
    else try {
      if (net.includes(':')) ranges.addSubnet(net, Number(bits), 'ipv6')
      else ranges.addSubnet([...net.split('.'), 0, 0, 0].slice(0, 4).join('.'), Number(bits))
    } catch { /* 写错了的一段 */ }
  }
  return (host, port) => {
    const family = isIP(host)
    return (family > 0 && ranges.check(host, `ipv${family}`)) || names.some((name) => name.test(host) || name.test(`${family === 6 ? `[${host}]` : host}:${port}`))
  }
}
const near = listed(NEAR)
const bare = (host) => String(host).toLowerCase().replace(/^\[|\]$|\.$/g, '')
/** 这台电脑上的，或者局域网里的。 */
export const isNear = (host) => !/[.:]/.test(bare(host)) || near(bare(host))

/** 现在走的路。换了设置就是新的一个对象，按它分开存的连接也就跟着换。 */
let route = { proxy: null, direct: null }

/** 到这个主机要走哪个代理。直接连的是 null。@returns {URL|null} */
export function proxyFor(host, port) {
  return !route.proxy || isNear(host) || route.direct(bare(host), port) ? null : route.proxy
}

/**
 * 按现在走的路准备的一样东西，换了路就重新准备：先前直接连好的，换成走代理以后不能再用。
 * @template T
 * @param {(proxy:URL|null) => T} make
 * @returns {() => T}
 */
export function perRoute(make) {
  let on = null, made = null
  return () => {
    if (on !== route) [made, on] = [make(route.proxy), route]
    return made
  }
}

const plainHost = ({ hostname }) => hostname.replace(/^\[|\]$/g, '')
const straight = { 'http:': new http.Agent(), 'https:': new https.Agent() }

/** 请代理接通一条到对方的线，接通了在上面说什么它都看不懂、也不管。 */
function tunnel(proxy, { host, port }, callback) {
  const to = `${isIP(host) === 6 ? `[${host}]` : host}:${port}`
  const user = proxy.username || proxy.password ? Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64') : null
  const secure = proxy.protocol === 'https:'
  const req = (secure ? https : http).request({
    agent: straight[proxy.protocol], method: 'CONNECT', host: plainHost(proxy), port: proxy.port || (secure ? 443 : 80), path: to, timeout: CONNECT_MS,
    headers: { Host: to, ...(user ? { 'Proxy-Authorization': `Basic ${user}` } : {}) },
  })
  req.on('connect', ({ statusCode }, socket, head) => {
    if (statusCode !== 200) {
      socket.destroy()
      return callback(Object.assign(new Error(`系统设置里的代理没有接通（${statusCode}）`), { code: 'ERR_PROXY_TUNNEL' }))
    }
    socket.setTimeout(0)
    if (head.length) socket.unshift(head)
    callback(null, socket)
  })
  req.on('timeout', () => req.destroy(Object.assign(new Error('系统设置里的代理一直没有回应'), { code: 'ETIMEDOUT' })))
  req.on('error', callback)
  req.end()
}

/** 给连接池加一层：每连一条新的，先看走不走代理。 */
export const routed = (Agent) => class extends Agent {
  createConnection(options, callback) {
    const proxy = proxyFor(options.host, options.port)
    if (!proxy) return super.createConnection(options, callback)
    tunnel(proxy, options, (err, socket) => {
      if (err) return callback(err)
      let line = socket
      try { if (this.protocol === 'https:') line = super.createConnection({ ...options, socket }) } catch (wrong) {
        socket.destroy()
        return callback(wrong)
      }
      callback(null, line)
    })
  }
}

const usual = { http: http.globalAgent, https: https.globalAgent }
/** 和 Node 自己给全局那两个用的一样。 */
const USUAL = { keepAlive: true, scheduling: 'lifo', timeout: 5000 }

/** 用得了的代理。不是 http、https 的，或者写坏了的，是 null。 */
function usable(text) {
  try {
    const url = new URL(text)
    decodeURIComponent(url.username + url.password) // 写坏了会抛错；放过去的话，每个请求都要跟着坏
    return /^https?:$/.test(url.protocol) ? url : null
  } catch { return null }
}

let builtIn = null
let applied = JSON.stringify([null, null, false])

/**
 * 照设置走。和上一次一样的，什么都不做。
 * @param {{systemProxy?:boolean, systemCertificates?:boolean}} settings   配置文件里写的，不用补缺省值
 * @param {Object} [env]
 * @param {Object} [o]
 * @param {() => string[]} [o.certificates]   这台 Mac 信任的证书；测试时换成假的
 */
export function applyNet(settings, env = process.env, { certificates = () => tls.getCACertificates('system') } = {}) {
  const [wantsProxy, wantsCertificates] = [settings?.systemProxy === true, settings?.systemCertificates === true]
  const given = (wantsProxy && env.HAMMOCK_SYSTEM_PROXY?.trim()) || null
  const wanted = JSON.stringify([given, given && env.HAMMOCK_SYSTEM_NO_PROXY, wantsCertificates])
  if (wanted === applied) return
  applied = wanted

  const proxy = usable(given)
  if (given && !proxy) console.warn('[net] 系统设置里的代理用不了（只认 http 和 https 的），这次直接连')
  route = { proxy, direct: listed(env.HAMMOCK_SYSTEM_NO_PROXY ?? '') }
  http.globalAgent = proxy ? new (routed(http.Agent))(USUAL) : usual.http
  https.globalAgent = proxy ? new (routed(https.Agent))(USUAL) : usual.https

  if (!wantsCertificates && !builtIn) return // 从来没打开过，一样都不碰
  builtIn ??= tls.getCACertificates('default')
  let more = []
  try { if (wantsCertificates) more = certificates() } catch (err) { console.warn(`[net] 读不到这台 Mac 信任的证书（${err?.code ?? err?.name}），这次只认自带的`) }
  tls.setDefaultCACertificates([...new Set([...builtIn, ...more])])
}
