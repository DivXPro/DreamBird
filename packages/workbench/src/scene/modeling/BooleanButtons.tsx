import React from 'react'
import {BiMinusFront, BiUnite, BiIntersect} from 'react-icons/bi'
import {useT} from '@dreamerbird/workbench/i18n'
import {Radio} from '@base-ui/react/radio'
import {RadioGroup} from '@base-ui/react/radio-group'
import {Tooltip} from '../ui/tooltip'
import type {BooleanOp} from './document'

const operations = [
  ['difference', BiMinusFront],
  ['union', BiUnite],
  ['intersection', BiIntersect],
] as const

export function BooleanButtons({
  value,
  disabled,
  onChange,
}: {
  value: BooleanOp
  disabled: boolean
  onChange: (op: BooleanOp) => void
}) {
  const t = useT()
  return (
    <RadioGroup<BooleanOp>
      className="cs-modifier-axes cs-boolean-buttons"
      value={value}
      disabled={disabled}
      onValueChange={onChange}
      aria-label={t('pg.modeling.boolean')}
    >
      {operations.map(([op, Icon]) => (
        <Tooltip key={op} content={t('pg.modeling.hint.' + op)} side="top">
          <Radio.Root value={op} className="cs-modifier-axis">
            <Icon size={18} aria-hidden />
            {t('pg.modeling.' + op)}
          </Radio.Root>
        </Tooltip>
      ))}
    </RadioGroup>
  )
}
