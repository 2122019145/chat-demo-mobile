const warn = (message: string, ...args: unknown[]) => {
  // eslint-disable-next-line no-console
  console.warn(message, ...args)
}

const info = (message: string, ...args: unknown[]) => {
  // eslint-disable-next-line no-console
  console.info(message, ...args)
}

export const memoryLog = {
  warn,
  info,
}
