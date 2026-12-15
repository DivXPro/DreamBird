import {useVal} from '@dreamerbird/react'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import React from 'react'
import styled from 'styled-components'
import {useT} from '@dreamerbird/workbench/i18n'

/**
 * Shown when persistence (IndexedDB) is unavailable and the studio degrades to
 * in-memory-only editing: nothing will be saved. Mirrors StateConflictRow's
 * red-accent styling.
 */
const Container = styled.div`
  padding: 8px 10px;
  position: relative;
  background-color: #6d232352;
  &:before {
    position: absolute;
    content: ' ';
    display: block;
    left: 0;
    top: 0;
    bottom: 0;
    width: 2px;
    background-color: #ff000070;
  }
`

export const PersistenceStatusBanner: React.FC = () => {
  const status = useVal(getWorkbench().ephemeralAtom.pointer.persistenceStatus)
  const t = useT()
  if (status !== 'degraded') return null
  return (
    <Container data-testid="persistence-banner" role="alert">
      {t('workspace.storageUnavailable')}
    </Container>
  )
}
