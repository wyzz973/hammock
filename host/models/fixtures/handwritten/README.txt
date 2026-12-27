按官方文档手写的流式样本（没有真实接口可录）。未经真实接口验证。
  anthropic.sse         Messages 流：思考（带签名）+ 文字
  anthropic-error.sse   HTTP 200 之后的 error 事件（overloaded_error）
  gemini.sse            streamGenerateContent?alt=sse：思考摘要 + 文字
依据：platform.claude.com 的 streaming 文档；aistudio.google.com/docs 的 text-generation 文档（2026-12-20/21 读取）。
