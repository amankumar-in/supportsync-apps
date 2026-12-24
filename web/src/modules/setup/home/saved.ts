import { App } from 'antd';
/** Says that a change was saved, and that everybody has it within a minute: open windows ask for the mark of the setup (shell/SetupWatch.tsx). */
export const useSaved = () => { const { message } = App.useApp(); return (text: string) => void message.success(text); };
