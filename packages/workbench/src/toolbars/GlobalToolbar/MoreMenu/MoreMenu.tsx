import type {$IntentionalAny} from '@dreamerbird/core/types/public'
import React from 'react'
import styled from 'styled-components'
import {env} from '@dreamerbird/workbench/env'
import {useT} from '@dreamerbird/workbench/i18n'

const Container = styled.div`
  width: 138px;
  border-radius: 2px;
  background-color: var(--theatre-ui-raised, rgba(42, 45, 50, 0.9));
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  box-shadow:
    0px 1px 1px var(--theatre-shadow-color),
    0px 2px 6px rgba(0, 0, 0, 0.15);
  backdrop-filter: blur(14px);
  pointer-events: auto;
  // makes the edges of the item highlights match the rounded corners
  overflow: hidden;

  @supports not (backdrop-filter: blur()) {
    background-color: var(--theatre-ui-raised, rgba(42, 45, 50, 0.98));
  }

  color: var(--theatre-ui-text, rgba(255, 255, 255, 0.9));

  & a {
    // Fix colors of links to not be default
    color: inherit;
  }
`

const Item = styled.div`
  position: relative;
  padding: 0px 12px;
  font-weight: 400;
  font-size: 11px;
  height: 32px;
  text-decoration: none;
  user-select: none;
  display: flex;
  flex-direction: row;
  align-items: center;
  cursor: default;
`

const Link = styled(Item)`
  &:before {
    position: absolute;
    display: block;
    content: ' ';
    inset: 3px;
    border-radius: 3px;
    background: var(--theatre-ui-border, rgba(255, 255, 255, 0.1));
    opacity: 0;
  }

  &.secondary {
    color: var(--theatre-ui-secondary, rgba(255, 255, 255, 0.5));
  }

  &:hover {
    /* background-color: #398995; */
    color: var(--theatre-text-primary) !important;
    &:before {
      opacity: 1;
    }
  }
`

const VersionContainer = styled(Item)`
  height: auto;
  min-height: 32px;
  padding-top: 12px;
  padding-bottom: 10px;
  flex-direction: column;
  justify-content: flex-start;
  align-items: stretch;
  gap: 8px;
  color: var(--theatre-ui-secondary, rgba(255, 255, 255, 0.5));
`

const VersionLabel = styled.div`
  font-weight: 600;
`

const VersionValueRow = styled.div`
  display: flex;
  flex-direction: row;
  justify-content: space-between;
`

const VersionValue = styled.div`
  margin-left: 2px;
`

const Divider = styled.div`
  height: 1px;
  margin: 0 2px;
  background: var(--theatre-ui-hover, rgba(255, 255, 255, 0.02));
`

const version: string = env.THEATRE_VERSION ?? '0.4.0'

const MoreMenu = React.forwardRef((props: {}, ref) => {
  const t = useT()
  return (
    <Container ref={ref as $IntentionalAny}>
      <Link
        as="a"
        href="https://www.theatrejs.com/docs/latest"
        className=""
        target="_blank"
      >
        {t('menu.docs')}
      </Link>

      <Link
        as="a"
        href={`https://www.theatrejs.com/docs/latest/releases`}
        className=""
        target="_blank"
      >
        {t('menu.changelog')}
      </Link>

      <Divider />
      <Link
        as="a"
        href="https://github.com/theatre-js/theatre"
        className=""
        target="_blank"
      >
        {t('menu.github')}
      </Link>
      <Link
        as="a"
        href="https://twitter.com/theatre_js"
        className=""
        target="_blank"
      >
        {t('menu.twitter')}
      </Link>
      <Link
        className=""
        as="a"
        href="https://discord.gg/bm9f8F9Y9N"
        target="_blank"
      >
        {t('menu.discord')}
      </Link>
      <Divider />
      <VersionContainer>
        <VersionLabel>{t('menu.version')}</VersionLabel>
        <VersionValueRow>
          <VersionValue>{version}</VersionValue>
        </VersionValueRow>
      </VersionContainer>
    </Container>
  )
})

export default MoreMenu
