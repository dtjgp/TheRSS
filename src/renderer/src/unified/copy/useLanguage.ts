import { useSyncExternalStore } from 'react'
import type { UiLanguage } from '../../../../shared/unifiedSettings'
import { currentLanguage, onLanguageChange } from './language'

/** Draws the component again after every change of the language. */
export const useLanguage = (): UiLanguage => useSyncExternalStore(onLanguageChange, currentLanguage)
