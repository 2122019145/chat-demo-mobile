const LOCAL_FILE_PREFIX = 'local:'

export const toLocalFileId = (id: string) => `${LOCAL_FILE_PREFIX}${id}`

export const parseLocalFileId = (value: string | null | undefined): string | null =>
  value?.startsWith(LOCAL_FILE_PREFIX) ? value.slice(LOCAL_FILE_PREFIX.length) : null
