// A button that asks the AI. While the AI service is away it stays in its place and says why it cannot be pressed.
import { App, Button, Tooltip, type ButtonProps } from 'antd';
import { useEffect } from 'react';
import { Spark, useAssistant } from '../assistant/Panel';

/** The sentence of the server while the AI service is away, else null. */
export const useAiAway = (): string | null => useAssistant().data?.away ?? null;
/** A menu entry that asks the AI. */
export const awayItem = <T extends { label: string }>(away: string | null, item: T) => (away ? { ...item, label: `${item.label} (unavailable right now)`, disabled: true } : item);
/** Said once when an answer takes long, so that nobody waits in front of a turning wheel without knowing why. */
export const SLOW = 'The AI is slow right now. You can go on working.'; export const SLOW_AFTER = 12_000;
export function AiButton({ hint, disabled, plain, ...rest }: ButtonProps & { /** Why it cannot be pressed for another reason. */ hint?: string; /** Without the sign. */ plain?: boolean }) {
  const away = useAiAway(); const { message } = App.useApp(); const waits = Boolean(rest.loading);
  useEffect(() => { if (!waits) return undefined; const t = setTimeout(() => { void message.info(SLOW, 6); }, SLOW_AFTER); return () => clearTimeout(t); }, [waits, message]);
  return <Tooltip title={away ?? hint}><Button {...(plain ? {} : { icon: <Spark /> })} {...rest} disabled={disabled || away !== null} /></Tooltip>;
}
