import React from 'react'
import styled from 'styled-components'

const Field = styled.div`
  display: flex;
  align-items: center;
  box-sizing: border-box;
  gap: 3px;
  flex: 1;
  min-width: 0;
  min-height: 30px;
  padding: 1px 4px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: color-mix(
    in srgb,
    var(--theatre-input-bg),
    var(--theatre-text-primary) 5%
  );

  &:focus-within {
    border-color: var(--theatre-accent);
  }

  > div {
    min-width: 0;
  }
  input {
    font-variant-numeric: tabular-nums;
    min-width: 0;
    padding-inline: 3px;
    text-align: right;
  }
`

const Axis = styled.span`
  flex: none;
  min-width: 13px;
  text-align: center;
  color: var(--theatre-text-muted);
  font-size: 11px;
  font-weight: 600;

  &[data-axis='x'] {
    color: var(--theatre-ui-axis-x, #d9a39c);
  }
  &[data-axis='y'] {
    color: var(--theatre-ui-axis-y, #a9c8a2);
  }
  &[data-axis='z'] {
    color: var(--theatre-ui-axis-z, #a3b8d6);
  }
`

export const PropertyNumberField = React.forwardRef<
  HTMLDivElement,
  React.PropsWithChildren<{axis?: string}>
>(function PropertyNumberField({axis, children}, ref) {
  return (
    <Field ref={ref}>
      {axis && (
        <Axis aria-hidden="true" data-axis={axis}>
          {axis.toUpperCase()}
        </Axis>
      )}
      {children}
    </Field>
  )
})
