import Icon from './Icon';

// The handful of building blocks every screen uses. Before these existed each
// screen drew its own back button, banner and empty state with inline styles,
// so no two looked quite the same.

export function PageHeader({ title, sub, onBack, action }) {
  return (
    <header className="ph">
      {onBack && (
        <button className="icon-btn" onClick={onBack} aria-label="Go back">
          <Icon name="arrow_back" size={20} />
        </button>
      )}
      <div className="ph-text">
        <h1 className="ph-title">{title}</h1>
        {sub && <div className="ph-sub">{sub}</div>}
      </div>
      {action}
    </header>
  );
}

const STATUS = {
  done: { label: 'Saved', tone: 'success' },
  processing: { label: 'Reading…', tone: 'warning' },
  extracting: { label: 'Reading…', tone: 'warning' },
  failed: { label: 'Couldn’t read', tone: 'error' },
};

export function StatusPill({ status, onDark }) {
  const s = STATUS[status] || { label: status, tone: 'neutral' };
  return <span className={'pill pill-' + s.tone + (onDark ? ' on-dark' : '')}>{s.label}</span>;
}

export function EmptyState({ icon, title, children, action }) {
  return (
    <div className="empty">
      <div className="empty-icon"><Icon name={icon} size={28} /></div>
      <div className="empty-title">{title}</div>
      {children && <div className="empty-sub">{children}</div>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

export function CannotLoad({ onRetry }) {
  return (
    <EmptyState icon="cloud_off" title="Couldn't load these records"
      action={<button className="btn btn-primary" onClick={onRetry}>Try again</button>}>
      Check your connection. Nothing was lost.
    </EmptyState>
  );
}

export function LoadingPage() {
  return (
    <div className="page-loading" aria-busy="true" aria-label="Loading records">
      <div className="skeleton" style={{ width: '55%', height: 28 }} />
      <div className="skeleton-grid">{Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton" style={{ height: 92 }} />)}</div>
      {Array.from({ length: 3 }, (_, i) => <div key={i} className="skeleton" style={{ height: 56, marginTop: 12 }} />)}
    </div>
  );
}
