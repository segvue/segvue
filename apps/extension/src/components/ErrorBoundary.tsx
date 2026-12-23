import { Component, type ComponentChildren } from 'preact';
import { t } from '../lib/i18n';

interface State {
  error: unknown;
}

/**
 * Keeps a rendering error inside one section, so the rest of the page keeps
 * working. "Show again" tries the section once more.
 */
export class ErrorBoundary extends Component<{ children: ComponentChildren }, State> {
  override state: State = { error: null };

  static override getDerivedStateFromError(error: unknown): State {
    return { error };
  }

  override componentDidCatch(error: unknown): void {
    console.error('SegVue section error', error);
  }

  override render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div class="section-error" role="alert">
        <p>{t('panelError')}</p>
        <button type="button" class="small" onClick={() => this.setState({ error: null })}>
          {t('panelRetry')}
        </button>
      </div>
    );
  }
}
