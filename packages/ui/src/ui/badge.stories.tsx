import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { Badge } from './badge';

/**
 * 4-variant shape-based Badge (see `docs/ux-ui.md`). Variants are
 * not distinguished by color alone - see each story's usage note.
 */
const meta: Meta<typeof Badge> = {
  title: 'UI/Badge',
  component: Badge,
};

export default meta;
type Story = StoryObj<typeof Badge>;

/** 分類や低強調の補助情報（組 / 一般発売 / 不明 等）。 */
export const Outline: Story = {
  args: { variant: 'outline', children: '花組' },
};

/** 進行中・未完了の意思や文脈的な非終端状態。 */
export const Subtle: Story = {
  args: { variant: 'subtle', children: '受付中' },
};

/** まだ間に合う期限。 */
export const Deadline: Story = {
  args: { variant: 'deadline', children: '本日23:59締切' },
};

/** 終了・行動不可（例: 中止、受付終了）。 */
export const Terminal: Story = {
  args: { variant: 'terminal', children: '受付終了' },
};

/**
 * `/tickets` の優先順位 semantics are defined by Spec 008; exact Japanese
 * labels, Badge variants, and this rendered Storybook example are
 * 中止は受付終了に優先する。
 */
export const TicketPriorityExample: Story = {
  render: () => (
    <div className="flex flex-col items-start gap-2">
      <Badge variant="terminal">中止</Badge>
      <Badge variant="terminal">受付終了</Badge>
    </div>
  ),
};

export const AllVariantsSideBySide: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant="outline">outline</Badge>
      <Badge variant="subtle">subtle</Badge>
      <Badge variant="deadline">deadline</Badge>
      <Badge variant="terminal">terminal</Badge>
    </div>
  ),
};
