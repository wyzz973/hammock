/**
 * 模型为什么不行，归成约定第 4 节的代号（connectors/base.mjs 的 failureOf）。
 * 正文多半是照各家文档和公开的报错写的，没有都遇到过：遇到一条归错的，就把它加进来。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { ModelError, failureOf, httpError, openStream, whyFailed } from '../connectors/base.mjs'
import { ProviderError } from '../providers.mjs'

const http400 = (status, text) => httpError(new Response(typeof text === 'string' ? text : JSON.stringify(text), { status }))

test('HTTP 报错：先看正文说了什么，说不清的再看状态码', async () => {
  for (const [status, text, code] of [
    // 没钱：402 之外，好几家用 400、403、429 报
    [402, 'Insufficient Balance', 'no_money'],
    [403, { error: { code: 'insufficient_user_quota', message: 'user quota is not enough' } }, 'no_money'],
    [429, { error: { code: 'insufficient_quota', message: 'You exceeded your current quota, please check your plan and billing details.' } }, 'no_money'],
    [400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }, 'no_money'],
    [429, { error: { type: 'enforced_spend_limit_reached' } }, 'no_money'],
    [403, 'Your team has either used all available credits or reached its monthly spending limit.', 'no_money'],
    [400, { error: { code: 'Arrearage', message: 'Access denied, please make sure your account is in good standing.' } }, 'no_money'],
    [403, { error: { code: 'AccountOverdueError', message: 'the account has an overdue balance' } }, 'no_money'],
    [429, { error: { code: '1113', message: '您的账户已欠费，请充值后重试。' } }, 'no_money'],
    // 同样写着 quota，这一家说的是限流
    [429, { error: { status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota. Please retry in 21s.' } }, 'busy'],
    // 密钥
    [401, 'Unauthorized', 'bad_key'], [400, 'Incorrect API key provided: sk-***', 'bad_key'],
    [400, { error: { status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' } }, 'bad_key'],
    [401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 'bad_key'],
    // 地区、权限
    [403, { error: { code: 'unsupported_country_region_territory', message: 'Country, region, or territory not supported' } }, 'region'],
    [400, { error: { status: 'FAILED_PRECONDITION', message: 'User location is not supported for the API use.' } }, 'region'],
    [403, { error: { message: 'Your organization must be verified to use this model.' } }, 'no_access'],
    // 模型
    [404, { error: { code: 'model_not_found', message: 'The model `x` does not exist or you do not have access to it.' } }, 'no_model'],
    [404, 'model "qwen3-vl:32b" not found, try pulling it first', 'no_model'], [400, { error: { message: '模型不存在，请检查模型代码。' } }, 'no_model'], [404, '', 'no_model'],
    // 看不了图：有一家用 404 报，不能当成没有这个模型
    [404, 'No endpoints found that support image input', 'no_vision'], [400, 'Invalid content type. image_url is only supported by certain models.', 'no_vision'],
    [400, 'This model does not support image inputs', 'no_vision'], [400, 'unknown variant `image_url`, expected `text`', 'no_vision'], [400, '该模型不支持图片输入', 'no_vision'],
    [400, 'Unsupported image format: webp', 'bad_request'], [400, 'image size is not supported', 'bad_request'],
    // 太长
    [400, { error: { code: 'context_length_exceeded', message: "This model's maximum context length is 8192 tokens." } }, 'too_long'], [400, 'prompt is too long: 210000 tokens > 200000 maximum', 'too_long'], [413, '', 'too_long'],
    // 不肯
    [400, { error: { code: 'content_filter', message: 'The response was filtered.' } }, 'refused'], [400, { error: { code: 'data_inspection_failed' } }, 'refused'],
    // 忙、坏、慢、说不清
    [429, 'slow down', 'busy'], [529, 'Overloaded', 'busy'], [500, 'Insufficient Balance', 'down'], [503, '', 'down'], [504, '', 'slow'], [408, '', 'slow'], [400, 'Unknown parameter: foo', 'bad_request'], [422, '', 'bad_request'],
  ]) assert.equal(failureOf(await http400(status, text)), code, `${status} ${JSON.stringify(text)}`)
})

test('没有状态码的：没配密钥、连不上、证书、超时、流到一半报的错、不肯', () => {
  const net = (code) => new ModelError('连接模型接口失败', { code: 'NETWORK', cause: Object.assign(new Error('x'), { code }) })
  for (const [err, code] of [
    [new ProviderError('没有密钥', 'no_key'), 'no_key'],
    [net('ECONNREFUSED'), 'offline'], [net('ENOTFOUND'), 'offline'], [Object.assign(new Error('断了'), { code: 'ECONNRESET' }), 'offline'],
    [net('CERT_HAS_EXPIRED'), 'certificate'], [net('SELF_SIGNED_CERT_IN_CHAIN'), 'certificate'], [net('UNABLE_TO_VERIFY_LEAF_SIGNATURE'), 'certificate'], [net('ERR_TLS_CERT_ALTNAME_INVALID'), 'certificate'],
    [new ModelError('模型一直没有回应', { code: 'TIMEOUT' }), 'slow'], [AbortSignal.abort(new DOMException('x', 'TimeoutError')).reason, 'slow'],
    [new ModelError('模型接口在流中报错：overloaded_error Overloaded', { code: 'overloaded_error' }), 'busy'], [new ModelError('模型接口在流中报错：{"message":"insufficient balance"}', { code: 'STREAM_ERROR' }), 'no_money'],
    [new ModelError('模型不肯回答这一次', { code: 'REFUSED' }), 'refused'], [new ModelError('模型异常结束：SAFETY', { code: 'SAFETY' }), 'refused'],
    [new Error('别的'), null], [undefined, null],
  ]) assert.equal(failureOf(err), code, String(err))
})

test('没人听的端口：真的连一次，归成连不上；字幕上的那句不变', async () => {
  const server = http.createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  const err = await openStream({ url: `http://127.0.0.1:${port}/`, headers: {}, body: {} }).catch((e) => e)
  assert.deepEqual([failureOf(err), whyFailed(err)], ['offline', '无法连接'])
})
