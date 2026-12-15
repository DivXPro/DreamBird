import type Project from '@dreamerbird/core/projects/Project'
import React, {useCallback} from 'react'
import BaseItem from '@dreamerbird/workbench/panels/OutlinePanel/BaseItem'
import SheetsList from '@dreamerbird/workbench/panels/OutlinePanel/SheetsList/SheetsList'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {usePrism, useVal} from '@dreamerbird/react'
import {outlineSelection} from '@dreamerbird/workbench/selectors'
import {val} from '@dreamerbird/dataverse'
import styled from 'styled-components'
import {useCollapseStateInOutlinePanel} from '@dreamerbird/workbench/panels/OutlinePanel/outlinePanelUtils'
import useChordial from '@dreamerbird/workbench/uiComponents/chordial/useChodrial'
import {projectDisplayNameOf} from '@dreamerbird/workbench/panels/OutlinePanel/outlineOps/displayName'

const ConflictNotice = styled.div`
  color: var(--theatre-ui-danger, #ff6363);
  margin-left: 11px;
  background: var(--theatre-ui-danger-surface, #4c282d);
  padding: 2px 8px;
  border-radius: 2px;
  font-size: 10px;
  box-shadow: 0 2px 8px -4px black;
`

const ProjectListItem: React.FC<{
  depth: number
  project: Project
}> = ({depth, project}) => {
  const selection = useVal(outlineSelection)

  const hasConflict = usePrism(() => {
    const projectId = project.address.projectId
    const loadingState = val(
      getWorkbench().ephemeralAtom.pointer.coreByProject[projectId]
        .loadingState,
    )
    return loadingState?.type === 'browserStateIsNotBasedOnDiskState'
  }, [project])

  const select = useCallback(() => {
    getWorkbench().transaction(({stateEditors}) => {
      stateEditors.studio.historic.panels.outline.selection.set([
        {...project.address, type: 'Project'},
      ])
    })
  }, [project])

  const {collapsed, setCollapsed} = useCollapseStateInOutlinePanel(project)

  const {targetRef} = useChordial(() => {
    return {
      title: `Project: ${project.address.projectId}`,
      items: [],
    }
  })

  return (
    <BaseItem
      depth={depth}
      label={projectDisplayNameOf(project)}
      setIsCollapsed={setCollapsed}
      collapsed={collapsed}
      headerRef={targetRef}
      labelDecoration={
        hasConflict ? <ConflictNotice>Has Conflicts</ConflictNotice> : null
      }
      children={<SheetsList project={project} depth={depth + 1} />}
      selectionStatus={
        selection.includes(project)
          ? 'selected'
          : selection.some(
                (s) => s.address.projectId === project.address.projectId,
              )
            ? 'descendant-is-selected'
            : 'not-selected'
      }
      select={select}
    />
  )
}

export default ProjectListItem
