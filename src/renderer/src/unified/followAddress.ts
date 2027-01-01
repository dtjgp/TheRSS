import { currentLanguage, onLanguageChange, setLanguage } from './copy/language'

const NAME = 'lang'

/**
 * Before the first frame: takes the language that the main process wrote into the address, and keeps
 * the address up to date, so that the page also loads again in the last language. Contract:
 * M5_CONTRACT.md, section 1.
 */
export function followAddress(): () => void {
  setLanguage(new URLSearchParams(window.location.search).get(NAME) === 'en' ? 'en' : 'zh')
  return onLanguageChange(() => {
    const address = new URL(window.location.href)
    address.searchParams.set(NAME, currentLanguage())
    try {
      window.history.replaceState(window.history.state, '', address)
    } catch {
      // The confirmed language stays. The next load begins with the saved one all the same.
    }
  })
}
