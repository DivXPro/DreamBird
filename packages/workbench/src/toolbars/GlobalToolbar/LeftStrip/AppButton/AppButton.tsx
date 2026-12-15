import {pointerEventsAutoInNormalMode} from '@dreamerbird/workbench/css'
import useChordial from '@dreamerbird/workbench/uiComponents/chordial/useChodrial'
import React from 'react'
import styled from 'styled-components'
import DropdownChevron from '@dreamerbird/workbench/uiComponents/icons/DropdownChevron'
import BaseMenu from '@dreamerbird/workbench/uiComponents/simpleContextMenu/ContextMenu/BaseMenu'
import {useT} from '@dreamerbird/workbench/i18n'
import DreamBirdLogo from './DreamBirdLogo'

const Container = styled.div`
  height: 100%;
  width: 42px;
  display: flex;
  justify-content: center;
  align-items: center;
  position: relative;
  ${pointerEventsAutoInNormalMode};
  /* Chordial resolves menu targets from HTML elements. */
  & svg {
    pointer-events: none;
  }
  &:hover {
    --chevron-down: 1;
    background: var(--theatre-ui-hover, rgba(255, 255, 255, 0.08));
  }
`

const appButtonTitle = 'DreamBird Workbench'
const AppButton: React.FC<{}> = () => {
  const t = useT()
  const s = useChordial(() => {
    return {
      items: [],
      title: appButtonTitle,
      invoke: {
        type: 'popover',
        render: ({close}) => (
          <BaseMenu
            onRequestClose={close}
            items={[
              {label: t('menu.whatsNew'), callback: () => {}},
              {type: 'separator'},
              {label: t('menu.chatWithUs'), callback: () => {}},
              {label: t('menu.help'), callback: () => {}},
              {label: t('menu.changelog'), callback: () => {}},
              {type: 'separator'},
              {label: t('menu.github'), callback: () => {}},
              {label: t('menu.discord'), callback: () => {}},
              {label: t('menu.twitter'), callback: () => {}},
              {type: 'separator'},
              {label: t('menu.settings'), callback: () => {}},
            ]}
            displayName={appButtonTitle}
          />
        ),
      },
    }
  })
  return (
    <>
      <Container className="cs-studio-app-button" ref={s.targetRef}>
        <DreamBirdLogo />
        <DropdownChevron />
      </Container>
    </>
  )
}

export default AppButton
