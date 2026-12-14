import {installCameraStyles} from './styles/theme'

/** Called directly by Studio UI for its own root, including Shadow DOM hosts. */
export function mountStudioRoot(
  root: HTMLElement,
  container?: HTMLElement,
): HTMLElement {
  root.dataset.cameraWorkspace = ''
  installCameraStyles(root.ownerDocument.head)
  if (root.shadowRoot) installCameraStyles(root.shadowRoot)

  const target = container ?? root.ownerDocument.body
  if (root.parentElement !== target) target.appendChild(root)
  const embedded = target !== root.ownerDocument.body
  root.style.position = embedded ? 'absolute' : 'fixed'
  root.style.inset = '0'
  root.style.transform = embedded ? 'translateZ(0)' : ''
  root.style.zIndex = embedded ? '40' : '100'
  return root
}
