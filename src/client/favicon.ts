import faviconUrl from '../../resources/images/logo.svg'

if (typeof document !== 'undefined') {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]') ?? document.createElement('link')
  link.rel = 'icon'
  link.type = 'image/svg+xml'
  link.href = faviconUrl
  if (!link.parentNode) document.head.appendChild(link)
}
