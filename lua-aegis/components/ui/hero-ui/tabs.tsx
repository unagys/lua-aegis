'use client'

// - heroui v3 tabs - \\

/*
 * how to use
 * ----------
 * import alias: @hui-component/tabs
 *
 *   import { Tabs } from '@hui-component/tabs'
 *
 *   <Tabs>
 *     <Tabs.ListContainer>
 *       <Tabs.List>
 *         <Tabs.Tab id="overview">Overview</Tabs.Tab>
 *         <Tabs.Tab id="settings">Settings</Tabs.Tab>
 *         <Tabs.Tab id="members">Members</Tabs.Tab>
 *         <Tabs.Indicator />
 *       </Tabs.List>
 *     </Tabs.ListContainer>
 *     <Tabs.Panel id="overview">overview content</Tabs.Panel>
 *     <Tabs.Panel id="settings">settings content</Tabs.Panel>
 *     <Tabs.Panel id="members">members content</Tabs.Panel>
 *   </Tabs>
 *
 *   variant:     'line' | 'enclosed' | 'soft'
 *   orientation: 'horizontal' | 'vertical'
 *
 *   controlled:
 *     selectedKey    — controlled selected tab id
 *     onSelectionChange — callback
 *
 *   Tabs.Separator — vertical separator between tabs
 */

// !!! RE-EXPORTS !!! \\

export { Tabs }            from '@heroui/react'
export { tabsVariants }    from '@heroui/react'
export type { TabsVariants } from '@heroui/react'

export type {
  TabsProps,
  TabsRootProps,
  TabListProps,
  TabProps,
  TabPanelProps,
  TabIndicatorProps,
  TabSeparatorProps,
} from '@heroui/react'
