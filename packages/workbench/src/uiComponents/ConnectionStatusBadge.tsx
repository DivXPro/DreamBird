import React from 'react'
import {HiOutlineStatusOffline} from 'react-icons/hi'
import {useT} from '@dreamerbird/workbench/i18n'
import styled from 'styled-components'

const Badge = styled.div`
  display: flex;
  align-self: flex-start;
  pointer-events: auto;
  position: relative;
  flex: none;
  align-items: center;
  gap: 6px;
  color: var(--theatre-text-primary);
  background: rgba(120, 120, 120, 0.35);
  border-radius: 4px;
  padding: 2px 8px;
  font-size: 12px;
  height: 28px;
  box-sizing: border-box;
  white-space: nowrap;

  :host([data-studio-workspace]) & {
    align-self: center;
    justify-content: center;
    width: 22px;
    background: transparent;
    color: var(--cs-color-warning, #dfb078);
    padding: 0;

    > span {
      display: none;
      position: absolute;
      top: calc(100% + 6px);
      right: 0;
      background: var(--theatre-panel-bg);
      color: var(--theatre-text-primary);
      border: 1px solid var(--theatre-panel-border);
      border-radius: 5px;
      padding: 6px 9px;
    }

    &:hover > span,
    &:focus-visible > span {
      display: block;
    }
  }
`

export default function ConnectionStatusBadge({
  status,
}: {
  status: 'connected' | 'reconnecting'
}) {
  const t = useT()
  if (status === 'connected') return null
  const label = t('workspace.reconnecting')
  return (
    <Badge
      data-testid="connection-status-badge"
      role="status"
      aria-label={label}
      tabIndex={0}
    >
      <HiOutlineStatusOffline aria-hidden="true" size={15} />
      <span>{label}</span>
    </Badge>
  )
}
