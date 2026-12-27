/**
 * 按键名到 CDP 按键事件。名字和驱动的 pressKey 一样（见 driver/ 的 KeyboardInput.swift）。
 */

/** 浏览器里没有 fn，认得，不起作用。约定里还列着 win，真驱动认不得它，这里也一样。 */
const MODS = { option: 1, alt: 1, control: 2, ctrl: 2, command: 4, cmd: 4, shift: 8, fn: 0 }

/** ['command', 'shift'] → CDP 的位。认不得的报错。 */
export function modifierBits(modifiers = []) {
  let bits = 0
  for (const m of modifiers ?? []) { const bit = MODS[String(m).toLowerCase()]; if (bit === undefined) throw new Error(`Unknown modifier: ${m}`); bits |= bit }
  return bits
}

/** 名字 → [key, code, 虚拟键码, 打出来的字] */
const NAMED = {
  return: ['Enter', 'Enter', 13, '\r'], enter: ['Enter', 'Enter', 13, '\r'], tab: ['Tab', 'Tab', 9], space: [' ', 'Space', 32, ' '],
  delete: ['Backspace', 'Backspace', 8], backspace: ['Backspace', 'Backspace', 8], escape: ['Escape', 'Escape', 27], esc: ['Escape', 'Escape', 27],
  del: ['Delete', 'Delete', 46], forward_delete: ['Delete', 'Delete', 46], home: ['Home', 'Home', 36], end: ['End', 'End', 35], pageup: ['PageUp', 'PageUp', 33], pagedown: ['PageDown', 'PageDown', 34],
  left: ['ArrowLeft', 'ArrowLeft', 37], right: ['ArrowRight', 'ArrowRight', 39], up: ['ArrowUp', 'ArrowUp', 38], down: ['ArrowDown', 'ArrowDown', 40],
  left_arrow: ['ArrowLeft', 'ArrowLeft', 37], right_arrow: ['ArrowRight', 'ArrowRight', 39], up_arrow: ['ArrowUp', 'ArrowUp', 38], down_arrow: ['ArrowDown', 'ArrowDown', 40],
  capslock: ['CapsLock', 'CapsLock', 20],
}
/** 单独按一下修饰键也行。 */
for (const [names, key, code, vk] of [['shift', 'Shift', 'ShiftLeft', 16], ['control ctrl', 'Control', 'ControlLeft', 17], ['option alt', 'Alt', 'AltLeft', 18], ['command cmd', 'Meta', 'MetaLeft', 91], ['fn', 'Fn', 'Fn', 0]]) for (const n of names.split(' ')) NAMED[n] = [key, code, vk]
/** 小键盘。 */
for (let i = 0; i <= 9; i++) NAMED[`kp_${i}`] = [String(i), `Numpad${i}`, 96 + i, String(i)]
Object.assign(NAMED, {
  kp_decimal: ['.', 'NumpadDecimal', 110, '.'], kp_multiply: ['*', 'NumpadMultiply', 106, '*'], kp_add: ['+', 'NumpadAdd', 107, '+'], kp_subtract: ['-', 'NumpadSubtract', 109, '-'], kp_divide: ['/', 'NumpadDivide', 111, '/'],
  kp_equal: ['=', 'NumpadEqual', 187, '='], kp_enter: ['Enter', 'NumpadEnter', 13, '\r'], kp_clear: ['Clear', 'NumLock', 12],
})
for (let i = 1; i <= 12; i++) NAMED[`f${i}`] = [`F${i}`, `F${i}`, 111 + i]
const PUNCT = { '=': ['Equal', 187, '+'], '-': ['Minus', 189, '_'], ']': ['BracketRight', 221, '}'], '[': ['BracketLeft', 219, '{'], "'": ['Quote', 222, '"'], ';': ['Semicolon', 186, ':'], '\\': ['Backslash', 220, '|'], ',': ['Comma', 188, '<'], '/': ['Slash', 191, '?'], '.': ['Period', 190, '>'], '`': ['Backquote', 192, '~'] }
const SHIFTED = { 1: '!', 2: '@', 3: '#', 4: '$', 5: '%', 6: '^', 7: '&', 8: '*', 9: '(', 0: ')' }

/** 在输入框里，这些组合键由系统翻译成编辑命令，网页自己不会；照着翻译好再发。 */
const EDITING = {
  'left+4': 'moveToLeftEndOfLine', 'right+4': 'moveToRightEndOfLine', 'up+4': 'moveToBeginningOfDocument', 'down+4': 'moveToEndOfDocument',
  'left+12': 'moveToLeftEndOfLineAndModifySelection', 'right+12': 'moveToRightEndOfLineAndModifySelection', 'up+12': 'moveToBeginningOfDocumentAndModifySelection', 'down+12': 'moveToEndOfDocumentAndModifySelection',
  'left+1': 'moveWordLeft', 'right+1': 'moveWordRight', 'left+9': 'moveWordLeftAndModifySelection', 'right+9': 'moveWordRightAndModifySelection',
  'delete+4': 'deleteToBeginningOfLine', 'delete+1': 'deleteWordBackward', 'home+0': 'moveToBeginningOfDocument', 'end+0': 'moveToEndOfDocument',
}

/**
 * @param {string} name 按键名，单个字母、数字、标点，或者 return、tab、escape、left……
 * @param {string[]} modifiers
 * @returns {{ down: object, up: object }} Input.dispatchKeyEvent 的参数
 */
export function keyEvent(name, modifiers = []) {
  const plain = String(name ?? '').toLowerCase()
  let bits = modifierBits(modifiers)
  let spec = NAMED[plain]
  if (!spec && /^[a-z]$/.test(plain)) { if (/^[A-Z]$/.test(name) && !bits) bits |= 8; spec = [bits & 8 ? plain.toUpperCase() : plain, `Key${plain.toUpperCase()}`, plain.toUpperCase().charCodeAt(0), bits & 8 ? plain.toUpperCase() : plain] }
  if (!spec && /^\d$/.test(plain)) { const c = bits & 8 ? SHIFTED[plain] : plain; spec = [c, `Digit${plain}`, plain.charCodeAt(0), c] }
  if (!spec && PUNCT[plain]) { const [code, vk, up] = PUNCT[plain]; const c = bits & 8 ? up : plain; spec = [c, code, vk, c] }
  if (!spec) throw new Error(`Unknown key name: ${name}`)
  const [key, code, vk, char] = spec
  const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: bits }
  const text = char && !(bits & 7) ? char : null
  const command = EDITING[`${plain.replace(/_arrow$/, '').replace('backspace', 'delete')}+${bits}`]
  return { down: { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text ? { text, unmodifiedText: text } : {}), ...(command ? { commands: [command] } : {}) }, up: { type: 'keyUp', ...base } }
}
