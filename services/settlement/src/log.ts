export type Fields = Record<string, unknown>

export type Logger = {
  info: (msg: string, fields?: Fields) => void
  warn: (msg: string, fields?: Fields) => void
  error: (msg: string, fields?: Fields) => void
}

export function createLogger(write: (line: string) => void = (line) => process.stdout.write(`${line}\n`)): Logger {
  const emit = (level: 'info' | 'warn' | 'error') => (msg: string, fields: Fields = {}) =>
    write(JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields }))
  return { info: emit('info'), warn: emit('warn'), error: emit('error') }
}
