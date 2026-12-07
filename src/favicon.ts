import faviconUrl from '../docs/images/favicon-32x32.png'

if (typeof document !== 'undefined') {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]') ?? document.createElement('link')
  link.rel = 'icon'
  link.type = 'image/png'
  link.href = faviconUrl
  if (!link.parentNode) document.head.appendChild(link)
}
