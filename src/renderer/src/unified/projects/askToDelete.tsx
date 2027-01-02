import type { Project } from '../../../../shared/library'
import type { UnifiedServices } from '../app/services'
import { projectCopy } from '../copy/projects'
import { DeleteProject } from './DeleteProject'

/**
 * Asks before this project is deleted. When it gets another name meanwhile, a yes to the old one is
 * no yes to the new one, so another question takes the place of this one.
 */
export function askToDelete(
  { openDialog }: Pick<UnifiedServices, 'openDialog'>,
  project: Project,
  isRenamed = false
): void {
  openDialog({
    label: () => projectCopy.removeQuestion(project.name),
    render: (close) => (
      <DeleteProject
        asked={project}
        isRenamed={isRenamed}
        onRenamed={(renamed) => askToDelete({ openDialog }, renamed, true)}
        onCancel={close}
      />
    )
  })
}
