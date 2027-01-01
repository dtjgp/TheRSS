import { ICON_PATHS, type IconName } from './paths'

/** A decorative icon in the current text color. The control around it carries the name. */
export function Icon({ name }: { readonly name: IconName }) {
  return (
    <svg className="tr-icon" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true">
      <path d={ICON_PATHS[name]} />
    </svg>
  )
}
