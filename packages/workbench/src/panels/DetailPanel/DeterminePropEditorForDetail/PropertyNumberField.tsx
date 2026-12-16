import React from 'react'
import styled, {css} from 'styled-components'

export const animationFieldCSS = css`
  &[data-animation-state='animated'],
  &:has(+ .cs-dimension-key[data-animation-state='animated']) {
    --animation-fill: color-mix(in srgb, var(--theatre-input-bg), #58ac73 35%);
  }
  &[data-animation-state='keyed'],
  &:has(+ .cs-dimension-key[data-animation-state='keyed']) {
    --animation-fill: color-mix(
      in srgb,
      var(--theatre-input-bg),
      var(--theatre-ui-keyframe-selected, #e0c917) 39%
    );
  }
`

const Field = styled.div`
  ${animationFieldCSS};
  position: relative;
  display: flex;
  align-items: center;
  box-sizing: border-box;
  flex: 1;
  min-width: 0;
  height: var(--cs-control-height, 30px);
  overflow: hidden;
  border-radius: 5px;
  background: color-mix(
    in srgb,
    var(--animation-fill, var(--theatre-input-bg)),
    var(--theatre-text-primary) var(--field-tint, 5%)
  );

  &:hover:not(:has(input:disabled)),
  &:focus-within,
  &:has(.dragging) {
    --field-tint: 12%;
  }

  &:focus-within {
    outline: 1px solid var(--theatre-accent);
    outline-offset: -1px;
  }

  > div {
    min-width: 0;
  }
  > div::after {
    content: none;
  }
  input {
    font-variant-numeric: tabular-nums;
    min-width: 0;
    padding-inline: 8px;
    text-align: right;
  }
  &:has([data-axis]) input {
    padding-inline-start: 24px;
  }
`

const Axis = styled.span`
  position: absolute;
  left: 5px;
  z-index: 1;
  pointer-events: none;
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
  React.PropsWithChildren<{
    axis?: string
    animationState?: 'static' | 'animated' | 'keyed'
  }>
>(function PropertyNumberField({axis, children, animationState}, ref) {
  return (
    <Field ref={ref} data-animation-state={animationState}>
      {axis && (
        <Axis aria-hidden="true" data-axis={axis}>
          {axis.toUpperCase()}
        </Axis>
      )}
      {children}
    </Field>
  )
})
