import type { WorkListSummary } from '../../library/WorkList'
import { grouped, plural, type Words } from '../language'
import type * as zh from '../zh/projects'
import { libraryCopy, readerCopy, shellCopy } from './common'

/** The texts of the projects. Their names are texts of the user and stay as they are. */
export const projectCopy = {
  projects: shellCopy.projects,
  none: 'No projects yet',
  unknown: 'Can’t load the projects',
  mayBeOld: 'The projects may be out of date',
  retry: libraryCopy.retry,
  full: libraryCopy.refused.projectLimit,
  gone: libraryCopy.refused.missingProject,
  toLibrary: 'Go to library',
  list: 'Items in the project',
  empty: {
    heading: 'No papers in this project yet',
    text: 'Open a paper and add it with the folder icon.'
  },
  count: ({ total, kind }: WorkListSummary) => {
    if (total === null) return ''
    return kind === 'papers'
      ? plural(total, '1 paper', `${grouped(total)} papers`)
      : plural(total, '1 item', `${grouped(total)} items`)
  },
  more: readerCopy.more,

  create: 'New project',
  rename: 'Rename',
  name: 'Project name',
  save: 'Save',
  cancel: 'Cancel',
  blank: 'Enter a project name',
  badCharacter: 'The name has a character that can’t be saved',

  remove: 'Delete project',
  removeQuestion: (name: string) => `Delete the project “${name}”?`,
  removeText: 'Its papers and notes are not deleted.',
  renamed: 'The project has a new name. Confirm again.',
  unverified: 'Can’t check the current name of the project. Try again.',
  notRemoved: (name: string) => `The project was not deleted. Its name is now ${name}`,
  removeNow: 'Delete'
} satisfies Words<typeof zh.projectCopy>
