const photos = import.meta.glob<string>('../assets/fondos/*/*.webp', {
  eager: true, query: '?url', import: 'default',
})

export const pack = Object.entries(photos).map(([path, url]) => {
  const [categoria, filename] = path.split('/').slice(-2)
  const slug = filename.slice(0, -5)
  return {
    asset_id: 'pack-' + categoria + '-' + slug,
    categoria, name: slug.charAt(0).toUpperCase() + slug.slice(1).replaceAll('-', ' '), url,
  }
})
