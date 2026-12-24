// Catches a screen that fails to draw and shows an error screen in its place, so a page is never left blank.
import { useSpokenPage } from '../lib/spoken-page';
import { Button, Result, Spin } from 'antd';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { isChunkError, reloadOnce, reportError } from '../lib/crash';

interface Props { resetKey: string; children: ReactNode; whole?: boolean }
interface State { error: unknown; reloading: boolean }

class Boundary extends Component<Props, State> {
  state: State = { error: null, reloading: false };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    if (isChunkError(error)) {
      reportError('chunk', error);
      if (reloadOnce()) this.setState({ reloading: true });
      return;
    }
    reportError('render', error, info.componentStack ?? undefined);
  }

  componentDidUpdate(previous: Props): void {
    // Going to another screen clears the error, so one broken screen does not block the rest of the app.
    if (previous.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null, reloading: false });
  }

  render(): ReactNode {
    const { error, reloading } = this.state;
    if (!error) return this.props.children;
    const frame = this.props.whole ? 'ss-center-screen' : 'ss-center-block';
    if (reloading) return <div className={frame}><Spin size="large" /></div>;
    const stale = isChunkError(error);
    return (
      <div className={frame} role="alert">
        <Result
          status={stale ? 'info' : 'error'}
          title={stale ? 'Update available' : 'Something went wrong'}
          subTitle={stale ? 'Reload to get the latest version.' : 'This page couldn’t be displayed. The error was reported.'}
          extra={[
            <Button key="reload" type="primary" onClick={() => window.location.reload()}>Reload</Button>,
            <Button key="home" onClick={() => window.location.assign('/')}>Home</Button>,
          ]}
        />
      </div>
    );
  }
}

/** One per area of the app: the error replaces only that area, and moving to another address clears it. */
export function RouteBoundary({ children, whole }: { children: ReactNode; whole?: boolean }) {
  const location = useLocation(); useSpokenPage(`${location.pathname}${location.search}`);
  return <Boundary resetKey={location.pathname} whole={whole}>{children}</Boundary>;
}
