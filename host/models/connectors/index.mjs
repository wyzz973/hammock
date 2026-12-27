/**
 * 连接器注册表。连接器按协议分；接口说明见 ./base.mjs。
 *
 * | 名字               | 协议                         | 验证情况 |
 * |--------------------|------------------------------|----------|
 * | openai-chat        | /chat/completions            | 已实测：反代的 OpenAI、xAI 模型，DeepSeek 直连 |
 * | openai-responses   | /responses                   | 已实测：反代的 OpenAI、xAI 模型 |
 * | anthropic-messages | /v1/messages                 | 未经真实接口验证（按文档手写样本测试） |
 * | gemini             | :streamGenerateContent?alt=sse | 未经真实接口验证（按文档手写样本测试） |
 */
import openaiChat from './openai-chat.mjs'
import openaiResponses from './openai-responses.mjs'
import anthropicMessages from './anthropic-messages.mjs'
import gemini from './gemini.mjs'

const CONNECTORS = {
  'openai-chat': openaiChat,
  'openai-responses': openaiResponses,
  'anthropic-messages': anthropicMessages,
  gemini,
}

/** @returns {import('./base.mjs').Connector} */
export function getConnector(name) {
  const c = CONNECTORS[name]
  if (!c) throw new Error(`未知的连接器：${name}（已知：${Object.keys(CONNECTORS).join('、')}）`)
  return c
}
