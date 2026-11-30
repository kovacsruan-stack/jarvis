export async function readBoundedResponseText(response, maxBytes, providerName) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError('maxBytes deve ser um inteiro positivo.')
  }
  if (!response || typeof response.text !== 'function') {
    throw new TypeError('Resposta HTTP inválida.')
  }

  const label = String(providerName || 'serviço externo')
  const reader = response.body?.getReader?.()
  if (!reader) {
    const body = await response.text()
    if (Buffer.byteLength(body, 'utf8') > maxBytes) {
      throw new RangeError(`A resposta do ${label} excedeu o limite permitido.`)
    }
    return body
  }

  const decoder = new TextDecoder()
  const chunks = []
  let totalBytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel()
        } catch {
          // O limite já foi violado; falha de cancelamento não altera o resultado.
        }
        throw new RangeError(`A resposta do ${label} excedeu o limite permitido.`)
      }
      chunks.push(decoder.decode(value, { stream: true }))
    }
    chunks.push(decoder.decode())
    return chunks.join('')
  } finally {
    reader.releaseLock()
  }
}
