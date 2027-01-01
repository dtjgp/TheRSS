import { grouped, plural, type Words } from '../language'
import type * as zh from '../zh/library'
import { PAGE_NAMES } from './common'

/** The texts of the library page and of the list that the project pages share with it. */
export const workListCopy = {
  title: PAGE_NAMES.library,
  list: 'Library list',
  works: 'Items',
  loading: 'Loading the library',
  shown: (count: number, total: number) => `Showing ${grouped(count)} of ${grouped(total)}`,
  all: (total: number) => plural(total, '1 item', `${grouped(total)} items`),
  more: (count: number) => `Show ${grouped(count)} more`,
  moreFailed: 'Can’t load the rest of the list.',
  retry: 'Try again',
  stale: 'The list may have changed',
  notLocated: 'Can’t load the whole list, so the open paper is not found in it yet.',
  tabs: 'Library tabs',
  filters: 'Filters',
  type: 'Type',
  wiki: 'Knowledge base',
  noMatch: 'Nothing matches the filters',
  clearFilters: 'Clear filters'
} satisfies Words<typeof zh.workListCopy>

export const TAB_NAMES = {
  queued: 'Read later',
  saved: 'Saved',
  analyzed: 'Analyzed',
  dismissed: 'Dismissed'
} satisfies Words<typeof zh.TAB_NAMES>

export const TYPE_NAMES = {
  all: 'All',
  paper: 'Papers',
  code: 'Code and models',
  article: 'Articles'
} satisfies Words<typeof zh.TYPE_NAMES>

export const WIKI_NAMES = {
  all: 'All',
  recorded: 'In knowledge base',
  other: 'Not in it or not confirmed'
} satisfies Words<typeof zh.WIKI_NAMES>

const EMPTY = 'Nothing here yet'

export const emptyCopy = {
  queued: { heading: EMPTY, text: 'Select the clock icon of a paper to read it later.' },
  saved: { heading: EMPTY, text: 'Select the star of a paper to save it here.' },
  analyzed: { heading: EMPTY, text: 'Open a paper and start its first analysis in “Analysis”.' },
  dismissed: {
    heading: EMPTY,
    text: 'What you mark as not interested is kept here. You can restore it at any time.'
  }
} satisfies Words<typeof zh.emptyCopy>
