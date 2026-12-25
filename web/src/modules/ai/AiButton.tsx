// A button that asks the AI. While the AI service is away it stays in its place and says why it cannot be pressed.
import { Button, Tooltip, type ButtonProps } from 'antd';
import { Spark, useAssistant } from '../assistant/Panel';

/** The sentence of the server while the AI service is away, else null. */
export const useAiAway = (): string | null => useAssistant().data?.away ?? null;
/** A menu entry that asks the AI. */
export const awayItem = <T extends { label: string }>(away: string | null, item: T) => (away ? { ...item, label: `${item.label} (unavailable right now)`, disabled: true } : item);
export function AiButton({ hint, disabled, plain, ...rest }: ButtonProps & { /** Why it cannot be pressed for another reason. */ hint?: string; /** Without the sign. */ plain?: boolean }) {
  const away = useAiAway();
  return <Tooltip title={away ?? hint}><Button {...(plain ? {} : { icon: <Spark /> })} {...rest} disabled={disabled || away !== null} /></Tooltip>;
}
