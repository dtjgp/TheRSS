import type { WorkListSummary } from '../../library/WorkList'
import { libraryCopy, readerCopy, shellCopy } from './common'

/** The texts of the projects. Their names are texts of the user and stay as they are. */
export const projectCopy = {
  projects: shellCopy.projects,
  none: '还没有项目',
  /** They may exist, but they could not be read. */
  unknown: '读不到项目',
  /** They are shown, but something could not be read since. */
  mayBeOld: '项目可能不是最新的',
  retry: libraryCopy.retry,
  /** One work belongs to as many projects as it may. */
  full: libraryCopy.refused.projectLimit,
  gone: libraryCopy.refused.missingProject,
  toLibrary: '转到资料库',
  list: '项目中的内容',
  empty: { heading: '项目里还没有论文', text: '打开论文，用文件夹图标加入项目。' },
  /** Nothing while the total is unknown. Without the kinds of all works, the words fit every kind. */
  count: ({ total, kind }: WorkListSummary): string =>
    total === null ? '' : kind === 'papers' ? `${total} 篇论文` : `${total} 项内容`,
  more: readerCopy.more,

  create: '新建项目',
  rename: '改名',
  name: '项目名称',
  save: '保存',
  cancel: '取消',
  blank: '请输入项目名称',
  badCharacter: '名称中有不能保存的字符',

  remove: '删除项目',
  removeQuestion: (name: string): string => `删除项目“${name}”？`,
  removeText: '论文和摘记不会删除。',
  /** The question before had the old name. */
  renamed: '项目名称已改变，请重新确认。',
  /** Nothing was sent now, but an earlier request can have been stored. */
  unverified: '暂时无法确认项目的当前名称。请重试。',
  /** Nobody sees the question any more, so it is not asked again. */
  notRemoved: (name: string): string => `没有删除项目，它的名称已改为 ${name}`,
  removeNow: '删除'
}
