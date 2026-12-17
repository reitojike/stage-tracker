import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { AppBar } from './app-bar';

const meta: Meta<typeof AppBar> = {
  title: 'Components/AppBar',
  component: AppBar,
  args: {
    myPageHref: '/mypage',
    myPageInitial: 'S',
  },
};

export default meta;
type Story = StoryObj<typeof AppBar>;

export const Default: Story = {};

/** `/sign-in` 等の未認証面: アバター を非表示にする。 */
export const UnauthenticatedSurface: Story = {
  args: {
    showActions: false,
  },
};
