import type { ReactNode } from 'react'

/**
 * Gives a part of the Mirror its name in GLOSSARY.md.
 *
 * Why it exists: with the setting `show UI term on hover` on, the HUD asks the page which part lies under the pointer
 * (hud/UITermLabel.swift reads the nearest `data-ui-term`), so that the user can call it by its name. Used where a part has
 * no element of its own to carry the attribute. It draws no box, so the layout stays as it is.
 *
 * @param props.name - The name as GLOSSARY.md writes it: `scripts/check` fails on another one.
 *
 * @example
 * ```tsx
 * <UITerm name="Prompt row"><PromptRow row={row} /></UITerm>
 * ```
 */
export function UITerm({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div data-ui-term={name} style={{ display: 'contents' }}>
      {children}
    </div>
  )
}
