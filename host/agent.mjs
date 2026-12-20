import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { runVisionOcr } from './cua-api.mjs'
import { buildDshSystemPrompt } from './guidance.mjs'

const CUA_RUN_CODE_TOOL = {
  type: 'function',
  function: {
    name: 'cua_run_code',
    description:
      'Execute a TypeScript program in the persistent Computer Use sandbox for this session. Globals: `cua` (macOS desktop automation API), `inspect(...values)` (return text, objects, or screenshots to observe), `sleep(ms)`. Top-level variables (e.g. `app`, `win`, `tree`) persist across calls. Prefer batching related discovery, filtering, actions, waits, and verification into one concise program.',
    parameters: {
      type: 'object',
      properties: {
        code: {
          type: 'string',
          description: 'TypeScript code to execute (top-level await supported). Call inspect(...) to observe outputs.',
        },
      },
      required: ['code'],
    },
  },
}

const MAX_TOOL_OUTPUT_CHARS = 28_000

async function formatInspectedOutput(runResult, { supportsImage }) {
  const textParts = []
  const imageItems = []

  for (const item of runResult.inspected) {
    if (item && typeof item === 'object' && item.__isCuaImage) {
      if (supportsImage) {
        textParts.push(
          `[Screenshot ${item.width}x${item.height}px | windowId=${item.windowId}${item.appName ? ` | app=${item.appName}` : ''} — pixel coordinates match ${item.width}x${item.height}px, or use [rx, ry] 0..999 with { relative: true }]`,
        )
        imageItems.push(item)
      } else {
        const ocr = await runVisionOcr(item.path)
        const header = `[Screenshot ${item.width}x${item.height}px | windowId=${item.windowId}${item.appName ? ` | app=${item.appName}` : ''}]`
        if (ocr && Array.isArray(ocr.boxes) && ocr.boxes.length > 0) {
          const lines = ocr.boxes.slice(0, 120).map((b) => {
            const px = Math.round(b.x + b.w / 2)
            const py = Math.round(b.y + b.h / 2)
            return `  - ${JSON.stringify(b.text)} @ rel=[${b.rx}, ${b.ry}] px=[${px}, ${py}]`
          })
          const extra = ocr.boxes.length > 120 ? `\n  ... (${ocr.boxes.length - 120} more OCR items omitted)` : ''
          textParts.push(
            `${header}\nApple Vision OCR readout (model is text-only; click with [rx, ry], { relative: true } or pixel [px, py]):\n${lines.join('\n')}${extra}`,
          )
        } else {
          textParts.push(`${header}\n(Current model is text-only; prefer win.getAccessibilityTree() for UI controls.)`)
        }
      }
    } else {
      textParts.push(String(item))
    }
  }

  if (runResult.logs.length > 0) {
    textParts.push('[console]\n' + runResult.logs.join('\n'))
  }

  if (textParts.length === 0 && runResult.returnValue !== undefined) {
    const rv = typeof runResult.returnValue === 'string'
      ? runResult.returnValue
      : JSON.stringify(runResult.returnValue, null, 2)
    textParts.push(rv)
  }

  let text = textParts.join('\n\n')
  if (!text) text = '(completed with no inspect() output)'
  if (text.length > MAX_TOOL_OUTPUT_CHARS) {
    text = text.slice(0, MAX_TOOL_OUTPUT_CHARS) +
      `\n\n...[truncated ${text.length - MAX_TOOL_OUTPUT_CHARS} chars; filter tree lines inside cua_run_code before calling inspect()]`
  }

  // Build native multimodal tool content array when the model supports image input (e.g. deepseek-flash)
  let toolContent = text
  if (supportsImage && imageItems.length > 0) {
    const blocks = [{ type: 'text', text }]
    for (const img of imageItems.slice(-4)) {
      try {
        const b64 = (await readFile(img.path)).toString('base64')
        blocks.push({
          type: 'image_url',
          image_url: { url: `data:image/png;base64,${b64}` },
        })
      } catch {}
    }
    if (blocks.length > 1) toolContent = blocks
  }

  return { text, toolContent }
}

/**
 * Stream one OpenAI-compatible Chat Completion (DeepSeek-V4.1-Flash multimodal + thinking + tools).
 */
async function streamChatCompletion({ baseUrl, apiKey, model, messages, tools, signal, onContentDelta, onReasoningDelta }) {
  const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`
  const body = {
    model,
    messages,
    tools,
    tool_choice: 'auto',
    stream: true,
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
    signal,
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`LLM API ${res.status}: ${errText.slice(0, 400) || res.statusText}`)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buf = ''
  let content = ''
  let reasoning = ''
  const toolCallsByIndex = new Map()
  let finishReason = null

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let idx
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim()
      buf = buf.slice(idx + 1)
      if (!line || !line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') continue
      let chunk
      try { chunk = JSON.parse(data) } catch { continue }
      const choice = chunk.choices?.[0]
      if (!choice) continue
      if (choice.finish_reason) finishReason = choice.finish_reason
      const delta = choice.delta || {}
      if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
        reasoning += delta.reasoning_content
        onReasoningDelta?.(delta.reasoning_content)
      }
      if (typeof delta.content === 'string' && delta.content) {
        content += delta.content
        onContentDelta?.(delta.content)
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const i = tc.index ?? 0
          let entry = toolCallsByIndex.get(i)
          if (!entry) {
            entry = { id: tc.id || `call_${randomUUID().slice(0, 8)}`, type: 'function', function: { name: '', arguments: '' } }
            toolCallsByIndex.set(i, entry)
          }
          if (tc.id) entry.id = tc.id
          if (tc.function?.name) entry.function.name += tc.function.name
          if (tc.function?.arguments) entry.function.arguments += tc.function.arguments
        }
      }
    }
  }

  const toolCalls = [...toolCallsByIndex.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, v]) => v)

  return { content, reasoning, toolCalls, finishReason }
}

/**
 * Run an unbounded DSH Computer Use turn (NO max_steps cap — stops on completion or user Stop!).
 */
export async function runAgentTurn({
  session,
  userText,
  settings,
  supportsImage,
  animator,
  signal,
  emit,
}) {
  if (!settings.api_key) {
    throw new Error('未配置 API Key，请先在「插件设置」中填写 DeepSeek API Key。')
  }
  if (settings.enabled === false) {
    throw new Error('自动电脑操作当前已关闭，请先在「插件设置」中开启。')
  }

  // Record user message in UI timeline + LLM history
  const userMsg = { id: randomUUID(), role: 'user', content: userText, createdAt: Date.now() }
  session.messages.push(userMsg)
  if (!session.title || session.title === '新会话') {
    session.title = userText.replace(/\s+/g, ' ').trim().slice(0, 28) || '新会话'
  }
  session.updatedAt = Date.now()
  emit('message:add', { sessionId: session.id, message: userMsg, title: session.title })

  session.llmHistory.push({ role: 'user', content: userText })

  const systemPrompt = buildDshSystemPrompt({
    systemInput: Boolean(settings.allowSystemInput),
    vision: Boolean(supportsImage),
  })

  try {
    // Unbounded loop matching DSH — never arbitrarily cuts off at 15 steps!
    while (!signal.aborted) {
      const assistantMsg = {
        id: randomUUID(),
        role: 'assistant',
        content: '',
        reasoning: '',
        toolCalls: [],
        streaming: true,
        createdAt: Date.now(),
      }
      session.messages.push(assistantMsg)
      emit('message:add', { sessionId: session.id, message: assistantMsg })

      const llmMessages = [{ role: 'system', content: systemPrompt }, ...session.llmHistory]
      const reply = await streamChatCompletion({
        baseUrl: settings.base_url,
        apiKey: settings.api_key,
        model: settings.model,
        messages: llmMessages,
        tools: [CUA_RUN_CODE_TOOL],
        signal,
        onContentDelta: (delta) => {
          assistantMsg.content += delta
          emit('message:delta', { sessionId: session.id, messageId: assistantMsg.id, field: 'content', delta })
        },
        onReasoningDelta: (delta) => {
          assistantMsg.reasoning += delta
          emit('message:delta', { sessionId: session.id, messageId: assistantMsg.id, field: 'reasoning', delta })
        },
      })

      assistantMsg.streaming = false
      emit('message:done', { sessionId: session.id, messageId: assistantMsg.id })

      const historyAssistant = {
        role: 'assistant',
        content: reply.content || null,
      }
      // DeepSeek thinking mode requires reasoning_content to be passed back on assistant tool_calls turns
      if (reply.reasoning || reply.toolCalls.length > 0) {
        historyAssistant.reasoning_content = reply.reasoning || ''
      }
      if (reply.toolCalls.length > 0) historyAssistant.tool_calls = reply.toolCalls
      session.llmHistory.push(historyAssistant)

      // No tool calls => turn is complete!
      if (reply.toolCalls.length === 0) break

      // Execute each cua_run_code call sequentially
      for (const tc of reply.toolCalls) {
        if (signal.aborted) break

        let parsedArgs = {}
        let parseError = null
        try {
          parsedArgs = JSON.parse(tc.function.arguments || '{}')
        } catch (err) {
          parseError = err
        }

        const code = typeof parsedArgs.code === 'string' ? parsedArgs.code : ''
        const callRecord = {
          id: tc.id,
          name: tc.function.name,
          code,
          status: 'running',
          actions: [],
          output: '',
          images: [],
          error: null,
          startedAt: Date.now(),
          finishedAt: null,
        }
        assistantMsg.toolCalls.push(callRecord)
        session.currentToolCall = callRecord
        emit('tool:start', { sessionId: session.id, messageId: assistantMsg.id, toolCall: callRecord })

        let toolContent = ''
        if (parseError || tc.function.name !== 'cua_run_code' || !code) {
          callRecord.status = 'error'
          callRecord.error = parseError
            ? `Invalid JSON arguments: ${parseError.message}`
            : `Unsupported tool or empty code: ${tc.function.name}`
          toolContent = `Error: ${callRecord.error}`
        } else {
          try {
            const runResult = await session.sandbox.run(code, { signal })
            const formatted = await formatInspectedOutput(runResult, { supportsImage: Boolean(supportsImage) })
            toolContent = formatted.toolContent
            callRecord.output = formatted.text
            callRecord.images = runResult.images.map((img) => ({
              attachmentId: img.attachmentId,
              url: img.url,
              width: img.width,
              height: img.height,
              bytes: img.bytes,
              windowId: img.windowId,
              appName: img.appName,
            }))
            callRecord.status = 'ok'

            // DSH held-inputs reminder after successful cua_run_code
            try {
              const held = await session.nativeClient.request('getHeldInputs', {}, { signal, timeoutMs: 2_000 })
              if (Array.isArray(held) && held.length > 0) {
                const reminder = `\n\n[System reminder] Held inputs still active: ${JSON.stringify(held)}. Release them explicitly when done.`
                if (Array.isArray(toolContent)) toolContent[0].text += reminder
                else toolContent += reminder
              }
            } catch {}
          } catch (err) {
            const cancelled = signal.aborted || err?.code === 'NATIVE_CANCELLED'
            callRecord.status = cancelled ? 'stopped' : 'error'
            callRecord.error = err?.message || String(err)
            toolContent = cancelled ? 'Stopped by user.' : `Error: ${callRecord.error}`
            await session.nativeClient.releaseHeldInputs()
          }
        }

        callRecord.finishedAt = Date.now()
        session.currentToolCall = null
        emit('tool:end', {
          sessionId: session.id,
          messageId: assistantMsg.id,
          toolCallId: callRecord.id,
          status: callRecord.status,
          output: callRecord.output,
          images: callRecord.images,
          error: callRecord.error,
          finishedAt: callRecord.finishedAt,
        })

        session.llmHistory.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: toolContent,
        })
      }
    }
  } finally {
    if (signal.aborted) {
      await session.nativeClient.releaseHeldInputs()
    }
    session.cuaRuntime.markAllFinished()
    await animator.clear(session.id)
    session.updatedAt = Date.now()
  }
}
