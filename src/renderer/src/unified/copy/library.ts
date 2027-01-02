import type { LibraryListRequest } from '../../../../shared/library'
import * as en from './en/library'
import { live } from './language'
import * as zh from './zh/library'

export type LibraryTab = Extract<LibraryListRequest['view'], string>

export const { workListCopy, TAB_NAMES, TYPE_NAMES, WIKI_NAMES, emptyCopy } = live(zh, en)
