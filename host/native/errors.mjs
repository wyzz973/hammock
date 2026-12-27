export class NativeError extends Error {
  constructor(code, message, options) {
    super(`${code}: ${message}`, options)
    this.name = 'NativeError'
    this.code = code
    this.rawMessage = message
  }
}
