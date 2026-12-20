import React, {useState} from 'react'
import {Popover} from '@base-ui/react/popover'
import {DotsThree, Plus} from '@phosphor-icons/react'
import {useT} from '@dreamerbird/workbench/i18n'
import {Input} from '../ui/controls'

export type ModifierAction = {
  label: string
  disabled?: boolean
  run: () => void
}

export function ModifierMenu({
  actions,
  name,
  disabled,
}: {
  actions: ModifierAction[]
  name?: string
  disabled: boolean
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const items = actions.filter((a) =>
    a.label.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const title = name
    ? t('pg.modeling.moreActions') + ' ' + name
    : t('pg.modeling.addModifier')
  return (
    <Popover.Root
      open={open}
      onOpenChange={(v) => {
        setOpen(v)
        setQuery('')
      }}
    >
      <Popover.Trigger
        disabled={disabled}
        className={name ? 'cs-modifier-action' : 'cs-add-modifier'}
        aria-label={title}
      >
        {name ? (
          <DotsThree size={18} weight="bold" />
        ) : (
          <>
            <Plus size={14} />
            {title}
          </>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          className="cs-ui-positioner"
          align="end"
          sideOffset={4}
          collisionPadding={8}
        >
          <Popover.Popup
            aria-label={title}
            className="cs-ui-popup cs-modifier-menu"
          >
            {!name && (
              <Input
                aria-label={t('pg.modeling.searchModifier')}
                placeholder={t('pg.modeling.searchModifier')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
            {items.map((a) => (
              <button
                key={a.label}
                className="cs-ui-item"
                type="button"
                disabled={a.disabled}
                onClick={() => {
                  setOpen(false)
                  setQuery('')
                  a.run()
                }}
              >
                {a.label}
              </button>
            ))}
            {!items.length && (
              <div className="cs-model-hint">{t('pg.modeling.noModifier')}</div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
