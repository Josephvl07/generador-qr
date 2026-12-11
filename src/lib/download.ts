import type { CloudRow } from './cloud'

export function pngFile(row: CloudRow, blob: Blob) {
  return new File([blob], row.storage_path.split('/').pop() || row.id + '.png', { type: 'image/png' })
}

export function isMobile() {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
    (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1)
}

export function canSharePng(file: File) {
  try {
    return typeof navigator.share === 'function' &&
      (!navigator.canShare || navigator.canShare({ files: [file] }))
  } catch { return false }
}

export function downloadPng(file: File) {
  const anchor = document.createElement('a')
  const url = URL.createObjectURL(file)
  anchor.href = url
  anchor.download = file.name
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 15_000)
}

export async function savePng(file: File): Promise<'shared' | 'downloaded' | 'cancelled'> {
  if (isMobile() && canSharePng(file)) {
    try {
      // El archivo se carga antes del toque para no perder la activación del usuario.
      await navigator.share({ files: [file] })
      return 'shared'
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return 'cancelled'
    }
  }
  downloadPng(file)
  return 'downloaded'
}
