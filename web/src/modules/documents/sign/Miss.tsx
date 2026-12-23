/** The red line under a field that was sent empty. The field itself takes `status="error"`. */
export const Miss = ({ on, text }: { on: boolean; text: string }) => (on ? <span role="alert" className="ss-sign-wrong">{text}</span> : null);
